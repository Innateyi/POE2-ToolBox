<script setup lang="ts">
import { computed, onMounted, onUnmounted, shallowRef } from 'vue';
import { Button, buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  DISCORD_INVITE_URL,
  ISSUES_PAGE_URL,
  RELEASES_PAGE_URL,
  SUPPORT_PAGE_URL,
} from '@/utils/support-links';
import {
  Coins,
  Compass,
  ExternalLink,
  Heart,
  Info,
  MessageCircle,
  Newspaper,
  Play,
  RefreshCw,
} from '@lucide/vue';
import { usePageGuide } from './page-guide/usePageGuide';
import SettingsSection from './settings/SettingsSection.vue';
import { getPoeVersion, getTradeLeague } from '@/utils/trade-context';
import { extensionMessaging } from '@/utils/extension-protocol';
import { dispatchPoeEvent } from '@/utils/event-contracts';
import {
  normalizeEconomyLeague,
  normalizeEconomyRealm,
  type EconomyRateMetadata,
} from '@/utils/economy';
import {
  getEconomyProvider,
  isPriceConversionSupported,
  resolveTradeRealmId,
} from '@/utils/trade-realms';
import { getTradeRealmLabel } from '@/utils/trade-realm-labels';
import { formatMessage, t } from '@/utils/i18n';
import {
  formatAbsoluteTime,
  formatFutureRelativeTime,
  formatRelativeTime,
  formatTimeWithOptionalDate,
  shouldApplyEconomyMetadata,
} from './tools-pane-utils';

const startTour = () => usePageGuide().startTour();

const version = getPoeVersion();
const displayVersion = computed(() => (version === 'poe2' ? 'PoE 2' : 'PoE 1'));
const appVersion = computed(() => {
  try {
    const raw =
      typeof chrome !== 'undefined' && chrome.runtime?.getManifest
        ? chrome.runtime.getManifest().version
        : '';
    return raw ? `v${raw}` : '';
  } catch {
    return '';
  }
});

const priceConversionSupported = isPriceConversionSupported();
const currentRealmId = resolveTradeRealmId();
const economyProvider = getEconomyProvider();
const currentRealmLabel = computed(() =>
  typeof window !== 'undefined' ? getTradeRealmLabel(window.location.href) : undefined,
);

const currentLeague = shallowRef<string | undefined>(
  typeof window !== 'undefined'
    ? getTradeLeague(window.location.pathname, window.location.hostname)
    : undefined,
);

const economyMetadata = shallowRef<EconomyRateMetadata>({
  updatedAt: null,
  source: 'none',
  ttl: 0,
  hasData: false,
  isExpired: true,
});

const isRefreshingEconomy = shallowRef(false);
const economyError = shallowRef('');
const nowTimestamp = shallowRef(Date.now());
let timer: ReturnType<typeof setInterval> | null = null;

const dataScopeDisplay = computed(() => {
  const leagueText = currentLeague.value || t('tools.economy.noLeagueScope');
  return `${displayVersion.value} · ${leagueText}`;
});

const cacheStatusState = computed<'valid' | 'expired' | 'empty'>(() => {
  if (!economyMetadata.value.hasData || !economyMetadata.value.updatedAt) {
    return 'empty';
  }
  const expireTimestamp = economyMetadata.value.updatedAt + economyMetadata.value.ttl;
  if (economyMetadata.value.isExpired || nowTimestamp.value >= expireTimestamp) {
    return 'expired';
  }
  return 'valid';
});

const cacheStatusDotClass = computed(() => {
  if (cacheStatusState.value === 'valid') return 'bg-status-success';
  if (cacheStatusState.value === 'expired') return 'bg-status-warning';
  return 'bg-muted-foreground/50';
});

const cacheStatusTextClass = computed(() => {
  if (cacheStatusState.value === 'valid') return 'text-foreground';
  if (cacheStatusState.value === 'expired') return 'text-status-warning';
  return 'text-muted-foreground';
});

const cacheStatusDisplay = computed(() => {
  if (cacheStatusState.value === 'empty' || !economyMetadata.value.updatedAt) {
    return t('tools.economy.cacheNoData');
  }
  const expireTimestamp = economyMetadata.value.updatedAt + economyMetadata.value.ttl;
  if (cacheStatusState.value === 'expired') {
    return t('tools.economy.cacheExpired');
  }
  const relativeTime = formatFutureRelativeTime(expireTimestamp, nowTimestamp.value);
  const timeStr = formatTimeWithOptionalDate(expireTimestamp, nowTimestamp.value);
  return t('tools.economy.cacheValidUntil', {
    time: timeStr,
    relative: relativeTime,
  });
});

const lastUpdateDisplay = computed(() => {
  if (!economyMetadata.value.updatedAt) {
    return t('tools.economy.noData');
  }
  const timeStr = formatTimeWithOptionalDate(economyMetadata.value.updatedAt, nowTimestamp.value);
  const relativeStr = formatRelativeTime(economyMetadata.value.updatedAt, nowTimestamp.value);
  return t('tools.economy.timeWithRelative', {
    time: timeStr,
    relative: relativeStr,
  });
});

const lastUpdateTooltip = computed(() => {
  if (!economyMetadata.value.updatedAt) {
    return undefined;
  }
  return formatAbsoluteTime(economyMetadata.value.updatedAt);
});

const economySourceDescription = computed(() => {
  const ttl = economyMetadata.value.ttl;
  const isTwOfficial = economyProvider === 'tw-official';
  if (ttl && ttl > 0) {
    const minutes = Math.round(ttl / (60 * 1000));
    return t(isTwOfficial ? 'tools.economy.sourceTwWithTtl' : 'tools.economy.sourceWithTtl', {
      minutes,
    });
  }
  return t(isTwOfficial ? 'tools.economy.sourceTwDefault' : 'tools.economy.sourceDefault');
});

const applyEconomyMetadata = (incoming: EconomyRateMetadata): boolean => {
  if (!shouldApplyEconomyMetadata(economyMetadata.value, incoming)) {
    return false;
  }
  economyMetadata.value = incoming;
  return true;
};

const refreshEconomyMetadata = async () => {
  if (!priceConversionSupported) return;
  const league =
    typeof window !== 'undefined'
      ? getTradeLeague(window.location.pathname, window.location.hostname)
      : undefined;
  currentLeague.value = league;
  if (!league) {
    economyMetadata.value = {
      updatedAt: null,
      source: 'none',
      ttl: 0,
      hasData: false,
      isExpired: true,
    };
    return;
  }

  try {
    const meta = await extensionMessaging.sendMessage('economy:getRateMetadata', {
      version,
      league,
      ...(currentRealmId ? { realm: currentRealmId } : {}),
    });
    if (isUnmounted) return;
    if (meta) {
      applyEconomyMetadata(meta);
    }
  } catch {
    // safe fallback
  }
};

const handleForceRefreshEconomy = async () => {
  const league = currentLeague.value;
  if (!priceConversionSupported || !league) return;

  isRefreshingEconomy.value = true;
  economyError.value = '';

  try {
    const res = await extensionMessaging.sendMessage('economy:fetchCurrencyRates', {
      version,
      league,
      ...(currentRealmId ? { realm: currentRealmId } : {}),
      force: true,
    });

    if (res.success) {
      if (res.metadata) {
        applyEconomyMetadata(res.metadata);
      } else {
        await refreshEconomyMetadata();
      }
      dispatchPoeEvent('poexd-toast', {
        message: t('tools.economy.toastUpdated'),
      });
    } else {
      const errMsg = formatMessage(res.error, 'tools.economy.errorUpdateFailed');
      economyError.value = errMsg;
      dispatchPoeEvent('poexd-toast', {
        message: errMsg,
      });
    }
  } catch (err: any) {
    const errMsg = err?.message || t('tools.economy.errorUpdateFailed');
    economyError.value = errMsg;
    dispatchPoeEvent('poexd-toast', { message: errMsg });
  } finally {
    isRefreshingEconomy.value = false;
    nowTimestamp.value = Date.now();
  }
};

let isUnmounted = false;
let unhookEconomyChange: (() => void) | undefined;

onMounted(async () => {
  try {
    unhookEconomyChange = extensionMessaging.onMessage('economy:change', (message) => {
      if (!priceConversionSupported || !message?.data) return;
      const change = message.data;
      if (change.version !== version) return;
      if (normalizeEconomyRealm(change.realm) !== normalizeEconomyRealm(currentRealmId)) {
        return;
      }
      const activeClean = normalizeEconomyLeague(currentLeague.value || '');
      const changeClean = normalizeEconomyLeague(change.league || '');
      if (activeClean && changeClean && activeClean === changeClean) {
        if (applyEconomyMetadata(change.metadata)) {
          economyError.value = '';
          nowTimestamp.value = Date.now();
        }
      }
    });
  } catch {
    // 安全略過缺少 chrome.runtime.onMessage 的執行環境（例如單元測試環境）
  }

  timer = setInterval(() => {
    nowTimestamp.value = Date.now();
  }, 30000);
  await refreshEconomyMetadata();
});

onUnmounted(() => {
  isUnmounted = true;
  if (unhookEconomyChange) {
    unhookEconomyChange();
    unhookEconomyChange = undefined;
  }
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
});
</script>

<template>
  <div class="flex flex-col gap-[var(--pxd-section-gap)]">
    <!-- 使用導覽：隨時可以重看初始導覽 -->
    <SettingsSection
      section-id="tools-tour"
      :title="t('tools.tour.title')"
      :icon="Compass"
      :collapsible="false"
      :divided="false"
    >
      <p class="m-0 text-[length:var(--pxd-font-caption)] leading-[1.45] text-muted-foreground">
        {{ t('tools.tour.description') }}
      </p>
      <Button
        type="button"
        variant="outline"
        data-tools-action="start-tour"
        class="w-full"
        @click="startTour"
      >
        <Play aria-hidden="true" />
        {{ t('tools.tour.start') }}
      </Button>
    </SettingsSection>

    <!-- 價格換算資料 -->
    <SettingsSection
      section-id="tools-economy"
      :title="t('tools.economy.title')"
      :icon="Coins"
      :collapsible="false"
      :divided="false"
    >
      <!-- 尚未有公開匯率來源的網域（例如騰訊服）不提供價格換算，也不取得或更新資料 -->
      <p
        v-if="!priceConversionSupported"
        class="price-conversion-unsupported m-0 text-[length:var(--pxd-font-caption)] leading-[1.45] text-muted-foreground"
      >
        {{
          currentRealmLabel
            ? t('tools.economy.unsupportedRealmWithLabel', {
                realm: currentRealmLabel,
              })
            : t('tools.economy.unsupportedRealm', { realm: '' })
        }}
      </p>
      <template v-else>
        <dl data-tools-economy-status class="m-0 flex flex-col gap-[var(--pxd-space-sm)]">
          <div class="flex min-w-0 items-baseline justify-between gap-[var(--pxd-space-md)]">
            <dt class="shrink-0 text-[length:var(--pxd-font-caption)] text-muted-foreground">
              {{ t('tools.economy.dataScopeLabel') }}
            </dt>
            <dd
              class="m-0 min-w-0 truncate text-right text-[length:var(--pxd-font-caption)] font-medium text-foreground"
            >
              {{ dataScopeDisplay }}
            </dd>
          </div>
          <div class="flex min-w-0 items-baseline justify-between gap-[var(--pxd-space-md)]">
            <dt class="shrink-0 text-[length:var(--pxd-font-caption)] text-muted-foreground">
              {{ t('tools.economy.cacheStatusLabel') }}
            </dt>
            <dd
              :data-cache-state="cacheStatusState"
              class="m-0 flex min-w-0 items-center justify-end gap-1.5 text-right text-[length:var(--pxd-font-caption)] font-medium tabular-nums"
              :class="cacheStatusTextClass"
            >
              <span
                class="size-2 shrink-0 rounded-full"
                :class="cacheStatusDotClass"
                aria-hidden="true"
              ></span>
              <span class="min-w-0 truncate">{{ cacheStatusDisplay }}</span>
            </dd>
          </div>
          <div class="flex min-w-0 items-baseline justify-between gap-[var(--pxd-space-md)]">
            <dt class="shrink-0 text-[length:var(--pxd-font-caption)] text-muted-foreground">
              {{ t('tools.economy.lastUpdatedLabel') }}
            </dt>
            <dd
              :title="lastUpdateTooltip"
              class="m-0 min-w-0 text-right text-[length:var(--pxd-font-caption)] font-medium tabular-nums"
              :class="economyMetadata.updatedAt ? 'text-foreground' : 'text-muted-foreground'"
            >
              {{ lastUpdateDisplay }}
            </dd>
          </div>
        </dl>

        <div class="flex flex-col gap-[var(--pxd-space-xs)]">
          <Button
            variant="outline"
            size="default"
            class="w-full"
            :disabled="!currentLeague || isRefreshingEconomy"
            @click="handleForceRefreshEconomy"
          >
            <RefreshCw :class="{ 'animate-spin': isRefreshingEconomy }" aria-hidden="true" />
            {{ isRefreshingEconomy ? t('common.updating') : t('common.updateNow') }}
          </Button>
          <p v-if="economyError" class="m-0 text-[length:var(--pxd-font-caption)] text-destructive">
            {{ economyError }}
          </p>
        </div>

        <!-- 低權重說明 -->
        <div
          class="flex flex-col gap-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)] leading-[1.45] text-muted-foreground/80"
        >
          <p class="m-0">{{ economySourceDescription }}</p>
          <p class="m-0">{{ t('tools.economy.autoRefetchHint') }}</p>
        </div>
      </template>
    </SettingsSection>

    <!-- 關於與資源：整合改版資訊與支持開發 -->
    <SettingsSection
      section-id="tools-about"
      :title="t('tools.about.title')"
      :icon="Info"
      :collapsible="false"
      :divided="true"
    >
      <template v-if="appVersion" #aside>
        <span class="text-[length:var(--pxd-font-caption)] text-muted-foreground tabular-nums">
          {{ appVersion }}
        </span>
      </template>

      <!-- 改版資訊 -->
      <div class="flex flex-col gap-[var(--pxd-space-xs)]">
        <div
          class="flex flex-wrap items-center justify-between gap-x-[var(--pxd-space-sm)] gap-y-[var(--pxd-space-xs)]"
        >
          <span
            class="inline-flex items-center gap-[var(--pxd-space-xs)] text-[length:var(--pxd-font-secondary)] font-medium text-foreground"
          >
            <Newspaper
              class="size-[var(--control-icon-sm,14px)] shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            {{ t('tools.releases.title') }}
          </span>
          <a
            :href="RELEASES_PAGE_URL"
            data-releases-link="github-releases"
            target="_blank"
            rel="noopener noreferrer"
            :class="
              cn(
                buttonVariants({ variant: 'link', size: 'sm' }),
                'h-auto px-0 py-0 text-[length:var(--pxd-font-caption)]',
              )
            "
          >
            {{ t('tools.releases.linkLabel') }}
            <ExternalLink class="size-3.5" aria-hidden="true" />
          </a>
        </div>
        <p class="m-0 text-[length:var(--pxd-font-caption)] leading-[1.45] text-muted-foreground">
          {{ t('tools.releases.description') }}
        </p>
      </div>

      <!-- 社群與問題回報 -->
      <div class="flex flex-col gap-[var(--pxd-space-xs)]" data-community-section>
        <div
          class="flex flex-wrap items-center justify-between gap-x-[var(--pxd-space-sm)] gap-y-[var(--pxd-space-xs)]"
        >
          <span
            class="inline-flex items-center gap-[var(--pxd-space-xs)] text-[length:var(--pxd-font-secondary)] font-medium text-foreground"
          >
            <MessageCircle
              class="size-[var(--control-icon-sm,14px)] shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            {{ t('tools.community.title') }}
          </span>
          <div class="flex flex-wrap items-center gap-x-[var(--pxd-space-sm)]">
            <a
              v-if="DISCORD_INVITE_URL"
              :href="DISCORD_INVITE_URL"
              data-community-link="discord"
              target="_blank"
              rel="noopener noreferrer"
              :class="
                cn(
                  buttonVariants({ variant: 'link', size: 'sm' }),
                  'h-auto px-0 py-0 text-[length:var(--pxd-font-caption)]',
                )
              "
            >
              {{ t('tools.community.discordLabel') }}
              <ExternalLink class="size-3.5" aria-hidden="true" />
            </a>
            <a
              :href="ISSUES_PAGE_URL"
              data-community-link="github-issues"
              target="_blank"
              rel="noopener noreferrer"
              :class="
                cn(
                  buttonVariants({ variant: 'link', size: 'sm' }),
                  'h-auto px-0 py-0 text-[length:var(--pxd-font-caption)]',
                )
              "
            >
              {{ t('tools.community.issuesLabel') }}
              <ExternalLink class="size-3.5" aria-hidden="true" />
            </a>
          </div>
        </div>
        <p class="m-0 text-[length:var(--pxd-font-caption)] leading-[1.45] text-muted-foreground">
          {{
            DISCORD_INVITE_URL
              ? t('tools.community.description')
              : t('tools.community.descriptionIssuesOnly')
          }}
        </p>
      </div>

      <!-- 支持開發 -->
      <div class="flex flex-col gap-[var(--pxd-space-xs)]">
        <div
          class="flex flex-wrap items-center justify-between gap-x-[var(--pxd-space-sm)] gap-y-[var(--pxd-space-xs)]"
        >
          <span
            class="inline-flex items-center gap-[var(--pxd-space-xs)] text-[length:var(--pxd-font-secondary)] font-medium text-foreground"
          >
            <Heart
              class="size-[var(--control-icon-sm,14px)] shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            {{ t('tools.support.title') }}
          </span>
          <a
            :href="SUPPORT_PAGE_URL"
            data-support-link="support-page"
            target="_blank"
            rel="noopener noreferrer"
            :class="
              cn(
                buttonVariants({ variant: 'link', size: 'sm' }),
                'h-auto px-0 py-0 text-[length:var(--pxd-font-caption)]',
              )
            "
          >
            {{ t('tools.support.linkLabel') }}
            <ExternalLink class="size-3.5" aria-hidden="true" />
          </a>
        </div>
        <p class="m-0 text-[length:var(--pxd-font-caption)] leading-[1.45] text-muted-foreground">
          {{ t('tools.support.description') }}
        </p>
      </div>
    </SettingsSection>
  </div>
</template>

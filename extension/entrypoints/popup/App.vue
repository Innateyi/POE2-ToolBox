<script setup lang="ts">
import { shallowRef, computed, onMounted, onUnmounted, nextTick, useTemplateRef } from 'vue';
import { Separator } from '@/components/ui/separator';
import { getPreferences, type Preferences, type PreferencesModule } from '@/utils/preferences';
import { DEFAULT_PREFERENCES } from '@/utils/preferences-contract';
import { type PoeVersion } from '@/utils/trade-context';
import { buildTradeRootUrl, resolveQuickTradeRealms } from '@/utils/trade-realms';
import { bindDocumentLocaleMeta, setActiveDisplayLocalePreference, t } from '@/utils/i18n';
import { applyThemeFromPreferences } from '@/lib/theme/theme-runtime';
import { syncUiRuntimeTokens } from '@/lib/tokens/ui-contract';
import { extensionMessaging } from '@/utils/extension-protocol';
import { useMarketAnalyticsModuleSwitch } from '@/components/market-analytics/useMarketAnalyticsModuleSwitch';

const containerRef = useTemplateRef<HTMLElement>('containerRef');
const brandIconUrl =
  typeof chrome !== 'undefined' && chrome?.runtime?.getURL
    ? chrome.runtime.getURL('icon/48.png')
    : 'icon/48.png';
const extensionVersion =
  typeof chrome !== 'undefined' && chrome?.runtime?.getManifest
    ? chrome.runtime.getManifest().version
    : '';
function openOptionsPage() {
  if (typeof chrome !== 'undefined' && chrome?.runtime?.openOptionsPage) {
    void chrome.runtime.openOptionsPage();
  }
}
const preferencesState = shallowRef<Preferences>({ ...DEFAULT_PREFERENCES });
const loading = shallowRef(true);
// 兩個遊戲版本都關閉市集統計模組時不顯示入口
const { enabled: marketAnalyticsEnabled } = useMarketAnalyticsModuleSwitch();

const POE_VERSIONS: readonly PoeVersion[] = ['poe1', 'poe2'];

const visibleRealms = computed(() =>
  resolveQuickTradeRealms({ displayLocale: preferencesState.value.displayLocale }),
);

let isUnmounted = false;
let currentModule: PreferencesModule | null = null;
let stopSubscription: (() => void) | null = null;
let stopDocumentMeta: (() => void) | null = null;

function applyThemeAndTokens(snapshot: Readonly<Preferences>) {
  setActiveDisplayLocalePreference(snapshot.displayLocale, { hostname: '' });
  if (containerRef.value) {
    applyThemeFromPreferences(containerRef.value, snapshot);
    syncUiRuntimeTokens(containerRef.value, {
      scale: snapshot.fontSizeScale,
      density: snapshot.densityScale,
    });
  }
  if (typeof document !== 'undefined' && document.documentElement) {
    applyThemeFromPreferences(document.documentElement, snapshot);
    syncUiRuntimeTokens(document.documentElement, {
      scale: snapshot.fontSizeScale,
      density: snapshot.densityScale,
    });
  }
}

async function loadPreferences() {
  loading.value = true;
  stopSubscription?.();
  stopSubscription = null;

  try {
    const outcome = await getPreferences('poe1');
    if (isUnmounted) return;
    if (outcome.ok) {
      currentModule = outcome.value;
      const snapshot = currentModule.read();
      preferencesState.value = { ...snapshot };
      await nextTick();
      if (isUnmounted) return;
      applyThemeAndTokens(snapshot);

      stopSubscription = currentModule.subscribe((newSnapshot) => {
        if (isUnmounted) return;
        preferencesState.value = { ...newSnapshot };
        applyThemeAndTokens(newSnapshot);
      });
    }
  } catch (err) {
    console.error('[PoeXD Popup] 載入偏好設定失敗:', err);
  } finally {
    if (!isUnmounted) loading.value = false;
  }
}

function openTradePage(origin: string, version: PoeVersion) {
  openUrl(buildTradeRootUrl(origin, version));
}

function openUrl(url: string) {
  if (typeof chrome !== 'undefined' && chrome?.tabs?.create) {
    chrome.tabs.create({ url });
  } else if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

async function openMarketAnalytics() {
  try {
    await extensionMessaging.sendMessage('marketAnalytics:openPage', undefined);
    window.close();
  } catch (err) {
    console.error('[PoeXD Popup] 無法開啟市集統計:', err);
  }
}

onMounted(async () => {
  stopDocumentMeta = bindDocumentLocaleMeta(() => t('popup.documentTitle'));
  await loadPreferences();
});

onUnmounted(() => {
  isUnmounted = true;
  stopDocumentMeta?.();
  stopDocumentMeta = null;
  stopSubscription?.();
  stopSubscription = null;
});
</script>

<template>
  <div
    ref="containerRef"
    class="w-[300px] bg-background text-foreground p-[var(--pxd-pane-padding,16px)] flex flex-col gap-[var(--pxd-space-sm,6px)] font-sans select-none box-border"
  >
    <!-- Header -->
    <div class="flex items-center justify-between">
      <div class="flex items-center gap-[var(--pxd-space-sm,6px)]">
        <img
          :src="brandIconUrl"
          alt="POE2 全能助手"
          class="w-6 h-6 rounded shrink-0"
        />
        <div class="flex flex-col">
          <div class="flex items-center gap-1.5">
            <h1
              class="text-[length:var(--pxd-font-section-title,14px)] font-medium text-foreground leading-none"
            >
              POE2 全能助手
            </h1>
            <span class="text-[10px] text-muted-foreground leading-none">(PoeXD 内核)</span>
          </div>
          <p
            class="text-[length:var(--pxd-font-caption,12px)] text-muted-foreground mt-1 leading-none"
          >
            {{ t('popup.subtitle.notTrade') }}
          </p>
        </div>
      </div>
    </div>

    <!-- 非官網時僅提供前往網站連結 -->
    <div v-if="!loading" data-not-trade-view class="flex flex-col gap-2 pt-1">
      <Separator class="bg-border/60 mb-1" />
      <p
        class="text-[length:var(--pxd-font-caption,12px)] text-muted-foreground leading-normal m-0"
      >
        {{ t('popup.notTrade.notice') }}
      </p>
      <div class="flex flex-col gap-2.5 pt-0.5">
        <div
          v-for="realm in visibleRealms"
          :key="`${realm.id}:${realm.origin}`"
          :data-trade-realm-group="realm.id"
          class="flex flex-col gap-1.5"
        >
          <div class="flex items-center justify-between gap-2 px-0.5">
            <span class="text-[length:var(--pxd-font-caption,12px)] font-semibold text-foreground">
              {{ t(realm.labelKey) }}
            </span>
            <span class="text-[length:var(--pxd-font-micro,11px)] text-muted-foreground font-mono">
              {{ realm.hostLabel }}
            </span>
          </div>
          <div class="grid grid-cols-2 gap-1.5">
            <button
              v-for="version in POE_VERSIONS"
              :key="version"
              type="button"
              :data-open-realm="realm.id"
              :data-open-trade="version"
              :title="buildTradeRootUrl(realm.origin, version)"
              class="flex items-center justify-between gap-1 px-2.5 py-2 rounded-md border border-border/80 bg-card hover:bg-muted/60 hover:border-primary/50 text-foreground transition-colors cursor-pointer text-left select-none"
              @click="openTradePage(realm.origin, version)"
            >
              <span class="text-[length:var(--pxd-font-body,13px)] font-medium leading-tight">
                {{
                  t(
                    version === 'poe2'
                      ? 'popup.notTrade.poe2ShortTitle'
                      : 'popup.notTrade.poe1ShortTitle',
                  )
                }}
              </span>
              <span
                class="text-[length:var(--pxd-font-caption,12px)] text-primary font-medium shrink-0"
                >{{ t('popup.notTrade.openAction') }}</span
              >
            </button>
          </div>
          <button
            v-if="realm.poe2NewDomainUrl"
            type="button"
            data-open-poe2-new-domain
            :title="realm.poe2NewDomainUrl"
            class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-dashed border-border/80 hover:bg-muted/60 hover:border-primary/50 text-muted-foreground hover:text-foreground transition-colors cursor-pointer text-left select-none"
            @click="openUrl(realm.poe2NewDomainUrl)"
          >
            <span class="text-[length:var(--pxd-font-caption,12px)] font-medium leading-tight">
              {{ t('popup.notTrade.poe2NewDomain') }}
              <span class="text-[length:var(--pxd-font-micro,11px)] font-mono font-normal ml-1">
                pathofexile2.com
              </span>
            </span>
            <span
              class="text-[length:var(--pxd-font-caption,12px)] text-primary font-medium shrink-0"
              >{{ t('popup.notTrade.openAction') }}</span
            >
          </button>
        </div>
      </div>
      <template v-if="marketAnalyticsEnabled">
        <Separator class="bg-border/60 my-1" />
        <button
          type="button"
          data-open-market-analytics
          class="flex items-center justify-between gap-2 px-2.5 py-2 rounded-md border border-border/80 bg-card hover:bg-muted/60 hover:border-primary/50 text-foreground transition-colors cursor-pointer text-left select-none"
          @click="openMarketAnalytics"
        >
          <span class="flex flex-col gap-0.5">
            <span class="text-[length:var(--pxd-font-body,13px)] font-medium leading-tight">
              {{ t('marketAnalytics.entry.open') }}
            </span>
            <span
              class="text-[length:var(--pxd-font-micro,11px)] text-muted-foreground leading-tight"
            >
              {{ t('marketAnalytics.entry.description') }}
            </span>
          </span>
          <span
            class="text-[length:var(--pxd-font-caption,12px)] text-primary font-medium shrink-0"
            >{{ t('popup.notTrade.openAction') }}</span
          >
        </button>
      </template>
    </div>

    <!-- v3.2.4：版本展示与设置/更新入口 -->
    <div
      class="flex items-center justify-between gap-2 pt-2 mt-1 border-t border-border/60 text-[length:var(--pxd-font-micro,11px)] text-muted-foreground"
    >
      <span class="font-mono" data-extension-version>v{{ extensionVersion || '—' }}</span>
      <div class="flex items-center gap-2">
        <button
          type="button"
          data-open-options
          class="text-primary hover:underline cursor-pointer bg-transparent border-0 p-0"
          @click="openOptionsPage"
        >
          检查更新 / 导入导出设置
        </button>
      </div>
    </div>
  </div>
</template>

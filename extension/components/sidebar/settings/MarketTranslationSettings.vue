<script setup lang="ts">
import { computed, onUnmounted, shallowRef } from 'vue';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import SettingsRow from './SettingsRow.vue';
import SettingsSubgroup from './SettingsSubgroup.vue';
import {
  isMarketTranslationDisplayLocale,
  resolveMarketTranslationLocale,
} from '@/utils/market-translation';
import type { DisplayLocalePreference } from '@/utils/preferences-contract';
import type { PoeVersion } from '@/utils/trade-context';
import { extensionMessaging } from '@/utils/extension-protocol';
import { t } from '@/utils/i18n';

const {
  version,
  displayLocale,
  marketTranslation,
  marketTranslationBilingual,
  marketTranslationResultBilingual,
  marketTranslationPobbin = true,
  reloadRequired,
} = defineProps<{
  version: PoeVersion;
  displayLocale: DisplayLocalePreference;
  marketTranslation: boolean;
  marketTranslationBilingual: boolean;
  marketTranslationResultBilingual: boolean;
  marketTranslationPobbin?: boolean;
  reloadRequired: boolean;
}>();

const emit = defineEmits<{
  'update:marketTranslation': [value: boolean];
  'update:marketTranslationBilingual': [value: boolean];
  'update:marketTranslationResultBilingual': [value: boolean];
  'update:marketTranslationPobbin': [value: boolean];
  reload: [];
}>();

const marketTranslationLocaleMismatch = computed(
  () => marketTranslation && !isMarketTranslationDisplayLocale(displayLocale),
);
const marketTranslationTargetLocale = computed(() =>
  resolveMarketTranslationLocale({
    enabled: marketTranslation,
    displayLocale,
    hostname: 'www.pathofexile.com',
  }),
);

const marketTranslationRefreshing = shallowRef(false);
const marketTranslationRefreshStatus = shallowRef<'idle' | 'updated' | 'failed'>('idle');
const marketTranslationCacheUpdated = shallowRef(false);
const showMarketTranslationReload = computed(
  () => reloadRequired || marketTranslationCacheUpdated.value,
);

const refreshMarketTranslationCache = async () => {
  const locale = marketTranslationTargetLocale.value;
  if (!locale || marketTranslationRefreshing.value) return;
  marketTranslationRefreshing.value = true;
  marketTranslationRefreshStatus.value = 'idle';
  try {
    const outcome = await extensionMessaging.sendMessage('marketTranslation:refresh', {
      version,
      locale,
      force: true,
    });
    if (isUnmounted) return;
    if (outcome.ok) {
      marketTranslationRefreshStatus.value = 'updated';
      marketTranslationCacheUpdated.value = true;
    } else {
      marketTranslationRefreshStatus.value = 'failed';
    }
  } catch (error: unknown) {
    if (isUnmounted) return;
    console.error('[Settings] 無法強制更新市集漢化快取:', error);
    marketTranslationRefreshStatus.value = 'failed';
  } finally {
    if (!isUnmounted) {
      marketTranslationRefreshing.value = false;
    }
  }
};

let isUnmounted = false;

onUnmounted(() => {
  isUnmounted = true;
});
</script>

<template>
  <SettingsRow
    :label="t('settings.marketTranslation.label')"
    :details="t('settings.marketTranslation.tooltip')"
    :keywords="[
      t('popup.module.marketTranslation.description'),
      t('settings.marketTranslation.keywords'),
    ]"
    control-id="enable-market-translation"
  >
    <template #default="{ describedBy }">
      <Switch
        id="enable-market-translation"
        :model-value="marketTranslation"
        :aria-describedby="describedBy"
        @update:model-value="emit('update:marketTranslation', $event === true)"
      />
    </template>
  </SettingsRow>
  <template v-if="marketTranslation">
    <!-- 市集漢化子設定：中英並列、漢化資料快取與 pobb.in 漢化彼此平級，皆隸屬於市集漢化 -->
    <div class="flex flex-col gap-[var(--pxd-space-md)] pl-[var(--pxd-space-lg)]">
      <SettingsSubgroup
        data-settings-group="market-translation-bilingual"
        class="flex flex-col gap-[var(--pxd-space-sm)] border-l-2 border-border pl-[var(--pxd-space-md)]"
      >
        <p class="m-0 text-[length:var(--pxd-font-caption)] font-medium text-muted-foreground">
          {{ t('settings.marketTranslation.bilingualGroup') }}
        </p>
        <SettingsRow
          :label="t('settings.marketTranslationBilingual.label')"
          :details="t('settings.marketTranslationBilingual.tooltip')"
          :keywords="[t('settings.marketTranslation.bilingualGroup')]"
          control-id="enable-market-translation-bilingual"
        >
          <template #default="{ describedBy }">
            <Switch
              id="enable-market-translation-bilingual"
              :model-value="marketTranslationBilingual"
              :aria-describedby="describedBy"
              @update:model-value="emit('update:marketTranslationBilingual', $event === true)"
            />
          </template>
        </SettingsRow>
        <SettingsRow
          :label="t('settings.marketTranslationResultBilingual.label')"
          :details="t('settings.marketTranslationResultBilingual.tooltip')"
          :keywords="[t('settings.marketTranslation.bilingualGroup')]"
          control-id="enable-market-translation-result-bilingual"
          guide-target="result-mod-en"
          :guide-disabled="!marketTranslationResultBilingual"
        >
          <template #default="{ describedBy }">
            <Switch
              id="enable-market-translation-result-bilingual"
              :model-value="marketTranslationResultBilingual"
              :aria-describedby="describedBy"
              @update:model-value="emit('update:marketTranslationResultBilingual', $event === true)"
            />
          </template>
        </SettingsRow>
      </SettingsSubgroup>
      <div v-if="marketTranslationTargetLocale" class="flex flex-col gap-[var(--pxd-space-sm)]">
        <SettingsRow
          :label="t('settings.marketTranslation.refresh.label')"
          :details="t('settings.marketTranslation.refresh.tooltip')"
          :keywords="[
            t('settings.marketTranslation.label'),
            t('settings.marketTranslation.keywords'),
          ]"
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            class="shrink-0"
            data-test="market-translation-refresh-btn"
            :disabled="marketTranslationRefreshing"
            @click="refreshMarketTranslationCache"
          >
            {{ marketTranslationRefreshing ? t('common.updating') : t('common.updateNow') }}
          </Button>
        </SettingsRow>
        <p
          v-if="marketTranslationRefreshStatus === 'failed'"
          data-test="market-translation-refresh-error"
          role="status"
          class="m-0 rounded-md border border-destructive/40 bg-destructive/10 px-[var(--pxd-space-md)] py-[var(--pxd-space-sm)] text-[length:var(--pxd-font-caption)] text-destructive"
        >
          {{ t('settings.marketTranslation.refresh.failed') }}
        </p>
      </div>
      <div class="flex flex-col gap-[var(--pxd-space-sm)]">
        <SettingsRow
          :label="t('settings.marketTranslation.pobbin.label')"
          :details="t('settings.marketTranslation.pobbin.tooltip')"
          :keywords="[
            'pobb.in',
            'pob',
            t('settings.marketTranslation.label'),
            t('settings.marketTranslation.keywords'),
          ]"
          control-id="enable-market-translation-pobbin"
        >
          <template #default="{ describedBy }">
            <Switch
              id="enable-market-translation-pobbin"
              data-test="market-translation-pobbin-switch"
              :model-value="marketTranslationPobbin"
              :aria-describedby="describedBy"
              @update:model-value="emit('update:marketTranslationPobbin', $event === true)"
            />
          </template>
        </SettingsRow>
      </div>
    </div>
  </template>
  <p
    v-if="marketTranslationLocaleMismatch"
    data-test="market-translation-locale-hint"
    role="status"
    class="m-0 rounded-md border border-border bg-muted/50 px-[var(--pxd-space-md)] py-[var(--pxd-space-sm)] text-[length:var(--pxd-font-caption)] text-muted-foreground"
  >
    {{ t('settings.marketTranslation.localeHint') }}
  </p>
  <div
    v-if="showMarketTranslationReload"
    data-test="market-translation-reload"
    role="status"
    class="flex items-center justify-between gap-[var(--pxd-space-sm)] rounded-md border border-primary/40 bg-primary/10 px-[var(--pxd-space-md)] py-[var(--pxd-space-sm)] text-[length:var(--pxd-font-caption)] text-foreground"
  >
    <span>{{
      marketTranslationCacheUpdated && !reloadRequired
        ? t('settings.marketTranslation.refresh.updated')
        : t('common.reloadToApply')
    }}</span>
    <Button
      type="button"
      variant="outline"
      size="sm"
      class="shrink-0"
      data-test="market-translation-reload-btn"
      @click="emit('reload')"
    >
      {{ t('common.reload') }}
    </Button>
  </div>
</template>

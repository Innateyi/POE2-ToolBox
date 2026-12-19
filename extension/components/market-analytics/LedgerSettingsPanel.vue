<script setup lang="ts">
import { onScopeDispose, useTemplateRef } from 'vue';
import { Download, Upload } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { t } from '@/utils/i18n';
import {
  DEFAULT_SALE_POLLING_SETTINGS,
  SALE_POLLING_INTERVALS,
  type SalePollingInterval,
} from '@/utils/market-analytics/sale-ledger-coordinator';
import type { LedgerManagement } from './useLedgerManagement';
import { formatMegabytes } from './format';
import LedgerStoredList from './LedgerStoredList.vue';

/**
 * 同步與資料面板：收斂為「同步」與「帳本資料」兩張帳冊卡——
 * 「帳本資料」整合總用量、全域匯出／匯入、各聯盟與帳號的個別匯出／刪除，以及底部獨立的清空危險區。
 */
const props = defineProps<{ ledger: LedgerManagement }>();

// 抽屜開著（這個面板掛載中）才量各分區大小
onScopeDispose(props.ledger.trackSizes());

const fileInput = useTemplateRef<HTMLInputElement>('fileInput');

const onToggleAuto = (enabled: boolean) => {
  const current = props.ledger.settings.value;
  if (current) void props.ledger.updateSettings({ ...current, enabled });
};
const onInterval = (value: unknown) => {
  const interval = SALE_POLLING_INTERVALS.find((entry) => String(entry) === value);
  const current = props.ledger.settings.value;
  if (interval && current)
    void props.ledger.updateSettings({ ...current, intervalMinutes: interval });
};
const onFile = async (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) await props.ledger.importBackup(file);
};
const confirmClear = () => {
  if (window.confirm(t('marketAnalytics.settings.clearLedgerConfirm'))) {
    void props.ledger.clearLedger();
  }
};

const intervalLabel = (minutes: SalePollingInterval) =>
  minutes >= 60 && minutes % 60 === 0
    ? t('marketAnalytics.settings.intervalHours', { hours: minutes / 60 })
    : t('marketAnalytics.settings.intervalMinutes', { minutes });

const GROUP_HEADER = 'ma-panel-header flex items-center justify-between gap-3 px-4 py-2.5';
const GROUP_TITLE = 'ma-section-title m-0 text-[length:var(--pxd-font-section-title)]';
const HINT = 'm-0 text-[length:var(--pxd-font-caption)] leading-relaxed text-muted-foreground';
</script>

<template>
  <div data-ma-settings class="flex flex-col gap-5">
    <!-- 1. 同步設定 -->
    <section class="ma-panel flex flex-col">
      <header :class="GROUP_HEADER">
        <h3 :class="GROUP_TITLE">{{ t('marketAnalytics.settings.groupSync') }}</h3>
      </header>
      <div class="flex flex-col gap-3 p-4">
        <div class="flex items-center justify-between gap-3">
          <span class="font-medium text-[var(--pxd-o-title,var(--foreground))]">{{
            t('marketAnalytics.settings.autoSync')
          }}</span>
          <Switch
            :model-value="ledger.settings.value?.enabled ?? false"
            :disabled="!ledger.settings.value"
            :aria-label="t('marketAnalytics.settings.autoSync')"
            data-ma-auto-sync
            @update:model-value="onToggleAuto"
          />
        </div>
        <div
          class="flex flex-col gap-1.5 transition-opacity"
          :class="ledger.settings.value?.enabled ? '' : 'opacity-60'"
        >
          <span class="text-[length:var(--pxd-font-secondary)] text-muted-foreground">{{
            t('marketAnalytics.settings.interval')
          }}</span>
          <ToggleGroup
            :model-value="
              String(
                ledger.settings.value?.intervalMinutes ??
                  DEFAULT_SALE_POLLING_SETTINGS.intervalMinutes,
              )
            "
            type="single"
            variant="outline"
            size="sm"
            class="grid w-full grid-cols-5"
            :disabled="!ledger.settings.value?.enabled"
            @update:model-value="onInterval"
          >
            <ToggleGroupItem
              v-for="interval in SALE_POLLING_INTERVALS"
              :key="interval"
              :value="String(interval)"
              class="w-full justify-center px-1 tabular-nums"
            >
              {{ intervalLabel(interval) }}
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
        <p :class="HINT">{{ t('marketAnalytics.settings.autoSyncHint') }}</p>
      </div>
    </section>

    <!-- 2. 帳本資料（整合總用量、全域匯出／匯入、各聯盟與帳號的個別備份與刪除） -->
    <section class="ma-panel flex flex-col" data-ma-stored>
      <header :class="GROUP_HEADER">
        <h3 :class="GROUP_TITLE">{{ t('marketAnalytics.settings.groupStored') }}</h3>
        <span
          v-if="ledger.usageBytes.value !== null"
          class="text-[length:var(--pxd-font-caption)] tabular-nums text-muted-foreground"
        >
          {{
            t('marketAnalytics.settings.usage', {
              size: formatMegabytes(ledger.usageBytes.value),
            })
          }}
        </span>
      </header>

      <div
        class="flex flex-col gap-2.5 border-b border-[var(--pxd-o-divider-soft)] bg-[var(--pxd-o-base)] px-4 py-3"
      >
        <div class="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" data-ma-export-backup @click="ledger.exportBackup()">
            <Download class="size-3.5" aria-hidden="true" />
            {{ t('marketAnalytics.settings.backupExportAll') }}
          </Button>
          <Button variant="outline" size="sm" data-ma-import-backup @click="fileInput?.click()">
            <Upload class="size-3.5" aria-hidden="true" />
            {{ t('marketAnalytics.settings.backupImport') }}
          </Button>
          <input
            ref="fileInput"
            type="file"
            accept="application/json,.json"
            class="hidden"
            @change="onFile"
          />
        </div>
        <p :class="HINT">{{ t('marketAnalytics.settings.storedHint') }}</p>
      </div>

      <div class="flex flex-col gap-3 p-4">
        <LedgerStoredList
          :stored="ledger.stored.value"
          @export-league="ledger.exportLeague"
          @export-partition="ledger.exportPartition"
          @delete-league="ledger.deleteLeague"
          @delete-partition="ledger.deletePartition"
        />
      </div>

      <div
        class="flex items-center justify-between gap-3 border-t border-destructive/30 bg-destructive/5 px-4 py-3"
      >
        <span class="text-[length:var(--pxd-font-secondary)] text-muted-foreground">{{
          t('marketAnalytics.settings.clearLedgerLabel')
        }}</span>
        <Button variant="destructive" size="sm" data-ma-clear-ledger @click="confirmClear">
          {{ t('marketAnalytics.settings.clearLedger') }}
        </Button>
      </div>
    </section>
  </div>
</template>

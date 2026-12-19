<script setup lang="ts">
/**
 * 遊戲資料更新（Data Update，ADR-0022）的設定：開關、每個批次目前使用的資料來源
 * 與「立即檢查」。狀態向背景查詢，切換開關由設定頁的 Preference 流程儲存。
 */
import { computed, onMounted, onUnmounted, shallowRef, watch } from 'vue';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { t } from '@/utils/i18n';
import { extensionMessaging } from '@/utils/extension-protocol';
import type { BatchStatus } from '@/utils/data-update';
import type { DataUpdateCheckReport, DataUpdateStatusReport } from '@/utils/data-update-background';
import type { PoeVersion } from '@/utils/trade-context';
import SettingsRow from './SettingsRow.vue';

const {
  enabled,
  hydrated = true,
  gameVersion,
} = defineProps<{
  enabled: boolean;
  /** 偏好設定是否已完成初次載入；未載入前不把還原的 false 視為使用者主動關閉 */
  hydrated?: boolean;
  gameVersion?: PoeVersion;
}>();
const emit = defineEmits<{
  'update:enabled': [value: boolean];
  reload: [];
}>();

type Busy = 'idle' | 'checking' | 'resetting';
type ErrorKind = 'failed' | 'checkFailed' | null;
type ReloadReason = 'updated' | 'reverted' | null;

const batches = shallowRef<BatchStatus[]>([]);
const busy = shallowRef<Busy>('idle');
const errorKind = shallowRef<ErrorKind>(null);
const checkStatus = shallowRef<'idle' | 'up-to-date'>('idle');
const reloadReason = shallowRef<ReloadReason>(null);

const GAME_LABEL_KEYS = {
  'poe1/game': 'settings.dataUpdate.game.poe1',
  'poe2/game': 'settings.dataUpdate.game.poe2',
} as const;

function formatDate(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString();
}

function describe(batch: BatchStatus): string {
  const source =
    batch.source === 'update'
      ? t('settings.dataUpdate.source.update')
      : t('settings.dataUpdate.source.bundled');
  const details = [batch.patch, formatDate(batch.builtAt)].filter(Boolean).join(' · ');
  return details ? `${source}（${details}）` : source;
}

const needsExtensionUpdate = computed(() =>
  batches.value.some((batch) => batch.needsExtensionUpdate),
);
const hasUpdate = computed(() => batches.value.some((batch) => batch.source === 'update'));

/** 遞增序號：避免檢查中切換開關時，較晚返回的舊回應覆寫最新狀態 */
let requestSeq = 0;

async function loadStatus() {
  const seq = ++requestSeq;
  busy.value = 'idle';
  errorKind.value = null;
  try {
    const report: DataUpdateStatusReport | undefined =
      await extensionMessaging.sendMessage('dataUpdate:status');
    if (seq !== requestSeq) return;
    batches.value = Array.isArray(report?.batches) ? report.batches : [];
  } catch {
    if (seq !== requestSeq) return;
    errorKind.value = 'failed';
  }
}

async function checkNow() {
  const seq = ++requestSeq;
  busy.value = 'checking';
  errorKind.value = null;
  checkStatus.value = 'idle';
  try {
    const report: DataUpdateCheckReport | undefined = await extensionMessaging.sendMessage(
      'dataUpdate:checkNow',
      gameVersion ? { gameVersion } : undefined,
    );
    if (seq !== requestSeq) return;
    batches.value = Array.isArray(report?.batches) ? report.batches : [];
    const outcomes = report?.outcomes ? Object.values(report.outcomes) : [];
    const updated = outcomes.some((outcome) => outcome?.result === 'updated');
    const failed = outcomes.some((outcome) => outcome?.result === 'failed');
    if (updated) {
      reloadReason.value = 'updated';
    }
    if (failed) {
      errorKind.value = 'checkFailed';
    } else if (!updated && !needsExtensionUpdate.value && outcomes.length > 0) {
      checkStatus.value = 'up-to-date';
    }
  } catch {
    if (seq !== requestSeq) return;
    errorKind.value = 'failed';
  } finally {
    if (seq === requestSeq) {
      busy.value = 'idle';
    }
  }
}

async function resetOnDisable() {
  const seq = ++requestSeq;
  const wasUpdated = hasUpdate.value;
  busy.value = 'resetting';
  errorKind.value = null;
  checkStatus.value = 'idle';
  try {
    const report: DataUpdateStatusReport | undefined =
      await extensionMessaging.sendMessage('dataUpdate:reset');
    if (seq !== requestSeq) return;
    batches.value = Array.isArray(report?.batches) ? report.batches : [];
    if (wasUpdated) {
      reloadReason.value = 'reverted';
    }
  } catch {
    if (seq !== requestSeq) return;
    errorKind.value = 'failed';
  } finally {
    if (seq === requestSeq) {
      busy.value = 'idle';
    }
  }
}

onMounted(() => void loadStatus());
onUnmounted(() => {
  requestSeq += 1;
});
// 關閉時直接要求重設並用它回傳的狀態，不必等背景收到 Preference 變更；
// 僅在偏好已完成水合後的明確切換才觸發，避免初始載入已關閉的設定誤發 dataUpdate:reset。
watch(
  [() => enabled, () => hydrated],
  ([nextEnabled, nextHydrated], [prevEnabled, prevHydrated]) => {
    if (!nextHydrated || !prevHydrated || nextEnabled === prevEnabled) return;
    checkStatus.value = 'idle';
    if (nextEnabled) {
      void loadStatus();
    } else {
      void resetOnDisable();
    }
  },
);
</script>

<template>
  <div class="flex flex-col gap-[var(--pxd-space-sm)]" data-test="data-update-settings">
    <SettingsRow
      :label="t('settings.dataUpdate.label')"
      :details="t('settings.dataUpdate.tooltip')"
      :keywords="[t('settings.dataUpdate.keywords')]"
      control-id="enable-data-update"
    >
      <template #default="{ describedBy }">
        <Switch
          id="enable-data-update"
          :model-value="enabled"
          :aria-describedby="describedBy"
          @update:model-value="(value: boolean) => emit('update:enabled', value)"
        />
      </template>
    </SettingsRow>

    <ul
      v-if="batches.length > 0"
      class="m-0 flex list-none flex-col gap-[var(--pxd-space-xs)] p-0 text-[length:var(--pxd-font-caption)] text-muted-foreground"
      data-test="data-update-batches"
    >
      <li
        v-for="batch in batches"
        :key="batch.batch"
        class="flex justify-between gap-[var(--pxd-space-sm)]"
      >
        <span>{{ t(GAME_LABEL_KEYS[batch.batch]) }}</span>
        <span class="text-right text-foreground">{{ describe(batch) }}</span>
      </li>
    </ul>

    <p
      v-if="needsExtensionUpdate"
      role="status"
      class="m-0 text-[length:var(--pxd-font-caption)] text-muted-foreground"
      data-test="data-update-needs-extension-update"
    >
      {{ t('settings.dataUpdate.needsExtensionUpdate') }}
    </p>

    <div v-if="enabled" class="flex flex-wrap items-center gap-[var(--pxd-space-sm)]">
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-test="data-update-check-btn"
        :disabled="busy !== 'idle'"
        @click="checkNow"
      >
        {{
          busy === 'checking'
            ? t('settings.dataUpdate.checking')
            : t('settings.dataUpdate.checkNow')
        }}
      </Button>
      <span
        v-if="checkStatus === 'up-to-date'"
        role="status"
        class="text-[length:var(--pxd-font-caption)] text-muted-foreground"
        data-test="data-update-up-to-date"
      >
        {{ t('settings.dataUpdate.upToDate') }}
      </span>
    </div>

    <div
      v-if="reloadReason"
      data-test="data-update-reload"
      role="status"
      class="flex items-center justify-between gap-[var(--pxd-space-sm)] rounded-md border border-primary/40 bg-primary/10 px-[var(--pxd-space-md)] py-[var(--pxd-space-sm)] text-[length:var(--pxd-font-caption)] text-foreground"
    >
      <span>{{
        reloadReason === 'updated'
          ? t('settings.dataUpdate.updated')
          : t('settings.dataUpdate.reverted')
      }}</span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        class="shrink-0"
        data-test="data-update-reload-btn"
        @click="emit('reload')"
      >
        {{ t('common.reload') }}
      </Button>
    </div>

    <p
      v-if="errorKind"
      role="status"
      class="m-0 rounded-md border border-destructive/40 bg-destructive/10 px-[var(--pxd-space-md)] py-[var(--pxd-space-sm)] text-[length:var(--pxd-font-caption)] text-destructive"
      data-test="data-update-error"
    >
      {{
        errorKind === 'checkFailed'
          ? t('settings.dataUpdate.checkFailed')
          : t('settings.dataUpdate.failed')
      }}
    </p>
  </div>
</template>

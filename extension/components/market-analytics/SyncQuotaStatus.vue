<script setup lang="ts">
import { computed } from 'vue';
import { Info } from '@lucide/vue';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { t } from '@/utils/i18n';
import { formatSyncQuota, formatTime } from './format';
import type { SyncQuotaView } from './sync-quota';

/** 標題列的同步狀態：上次同步、3 小時額度與限速，旁邊的說明圖示講清楚額度規則 */
const props = defineProps<{ lastSyncAt: number | undefined; quota: SyncQuotaView }>();

const lastSync = computed(() =>
  props.lastSyncAt
    ? t('marketAnalytics.sync.lastSync', { time: formatTime(props.lastSyncAt) })
    : t('marketAnalytics.sync.never'),
);
const quotaText = computed(() => formatSyncQuota(props.quota));
const tone = computed(() =>
  props.quota.kind === 'locked'
    ? 'text-destructive'
    : props.quota.kind === 'exhausted' ||
        props.quota.kind === 'throttled' ||
        props.quota.kind === 'low'
      ? 'text-[var(--pxd-status-warning)]'
      : '',
);
</script>

<template>
  <span
    class="flex min-w-0 items-center gap-1.5 text-[length:var(--pxd-font-caption)] text-muted-foreground tabular-nums"
    data-ma-sync-summary
    :data-quota="quota.kind"
  >
    <span class="truncate">{{ lastSync }}</span>
    <template v-if="quotaText">
      <span aria-hidden="true" class="text-[var(--pxd-o-divider)]">·</span>
      <span class="truncate" :class="tone">{{ quotaText }}</span>
    </template>
    <Tooltip :delay-duration="150">
      <TooltipTrigger as-child>
        <button
          type="button"
          class="flex shrink-0 cursor-help items-center border-0 bg-transparent p-1 text-inherit transition-colors hover:text-[var(--pxd-o-title,var(--foreground))] focus-visible:outline focus-visible:outline-1 focus-visible:outline-ring"
          :aria-label="t('marketAnalytics.sync.quotaHelpLabel')"
          data-ma-quota-help
        >
          <Info class="size-3.5" aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="end" class="max-w-[320px] whitespace-pre-line">
        {{ t('marketAnalytics.sync.quotaHelp') }}
      </TooltipContent>
    </Tooltip>
  </span>
</template>

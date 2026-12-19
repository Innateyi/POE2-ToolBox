<script setup lang="ts">
import { computed } from 'vue';
import { STAT_GRID_NUMBER_CLASS } from '@/components/sidebar/item-preview/preview-classes';
import { t, type I18nKey } from '@/utils/i18n';
import type {
  SimilarBatchFilterRow,
  SimilarBatchFilterStatus,
  SimilarFilterBound,
  SimilarSearchDraft,
} from '@/utils/similar-item-search';
import { droppedStatLabels, type DraftLineTranslator } from './draft-rows';

/**
 * 「本批條件」展開區：每條帶入的詞綴與屬性在這一批的實際條件，跟執行當時的設定並排，
 * 標出放寬、拿掉或數值不同的地方。欄位：名稱｜設定｜本批｜狀態。
 */
const { rows, draft, translateLine } = defineProps<{
  rows: readonly SimilarBatchFilterRow[];
  draft?: SimilarSearchDraft;
  translateLine?: DraftLineTranslator;
}>();

const GRID = 'minmax(0,1fr) 6.5rem 6.5rem 4rem';

const STATUS_CLASS: Readonly<Record<SimilarBatchFilterStatus, string>> = {
  same: 'text-muted-foreground',
  changed: 'text-primary',
  relaxed: 'text-status-warning',
  weighted: 'text-muted-foreground',
  dropped: 'text-destructive',
};

const labelOf = (row: SimilarBatchFilterRow): string => {
  if (row.kind === 'property') return t(`similarSearch.property.${row.key}` as I18nKey);
  return droppedStatLabels([row.key], draft, translateLine)[0] ?? row.key;
};

function formatBound(bound: SimilarFilterBound | undefined): string {
  if (!bound) return '—';
  const { min, max } = bound;
  if (min !== undefined && max !== undefined) return `${min} – ${max}`;
  if (min !== undefined) return `≥ ${min}`;
  if (max !== undefined) return `≤ ${max}`;
  return t('similarSearch.batchFilter.any');
}

const view = computed(() =>
  rows.map((row) => ({
    row,
    label: labelOf(row),
    draft: formatBound(row.draft),
    batch: row.status === 'dropped' ? '—' : formatBound(row.batch),
  })),
);
</script>

<template>
  <div
    data-similar-batch-filters
    class="flex flex-col pb-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)]"
    :style="{ '--pxd-batch-grid': GRID }"
  >
    <div
      class="grid grid-cols-[var(--pxd-batch-grid)] gap-x-[var(--pxd-space-sm)] px-[var(--pxd-space-md)] pb-0.5 pt-[var(--pxd-space-xs)] text-[length:var(--pxd-font-micro)] text-muted-foreground"
    >
      <span aria-hidden="true" />
      <span :class="STAT_GRID_NUMBER_CLASS">{{ t('similarSearch.batchFilter.draft') }}</span>
      <span :class="STAT_GRID_NUMBER_CLASS">{{ t('similarSearch.batchFilter.batch') }}</span>
      <span class="text-right">{{ t('similarSearch.batchFilter.status') }}</span>
    </div>
    <div
      v-for="item in view"
      :key="`${item.row.kind}:${item.row.key}`"
      class="grid grid-cols-[var(--pxd-batch-grid)] items-baseline gap-x-[var(--pxd-space-sm)] px-[var(--pxd-space-md)] py-px"
      :data-batch-filter="item.row.key"
      :data-batch-filter-status="item.row.status"
    >
      <span
        class="min-w-0 truncate"
        :class="item.row.status === 'same' ? 'text-muted-foreground' : 'text-foreground'"
        :title="item.label"
        >{{ item.label }}</span
      >
      <span :class="[STAT_GRID_NUMBER_CLASS, 'text-muted-foreground']">{{ item.draft }}</span>
      <span
        :class="[
          STAT_GRID_NUMBER_CLASS,
          item.row.status === 'same' ? 'text-muted-foreground' : 'text-foreground',
        ]"
        >{{ item.batch }}</span
      >
      <span class="text-right" :class="STATUS_CLASS[item.row.status]">{{
        t(`similarSearch.batchFilter.status.${item.row.status}` as I18nKey)
      }}</span>
    </div>
  </div>
</template>

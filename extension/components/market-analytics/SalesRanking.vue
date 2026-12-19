<script setup lang="ts">
import { computed } from 'vue';
import { ChevronRight } from '@lucide/vue';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { t } from '@/utils/i18n';
import type { RankingRow, TargetKind } from './sales-workspace/sales-projections';
import CurrencyAmount from './CurrencyAmount.vue';
import InfoHint from './InfoHint.vue';
import SaleItemThumb from './SaleItemThumb.vue';
import { SALE_RARITY_COLOR } from './sale-item-view';

const props = defineProps<{
  rows: readonly RankingRow[];
  kind: 'all' | TargetKind;
  selected: string | null;
  /** 同時有傳奇與底材時才顯示分類切換 */
  showKinds: boolean;
  /** 有換算時才顯示營收與中位數（只能看原始通貨時依筆數排序） */
  showValue: boolean;
}>();
const emit = defineEmits<{
  'update:kind': [kind: 'all' | TargetKind];
  select: [key: string | null];
}>();

const KINDS = ['all', 'unique', 'base'] as const;
const onKind = (value: unknown) => {
  if (value === 'all' || value === 'unique' || value === 'base') emit('update:kind', value);
};

const maxMetric = computed(() => {
  let max = 0;
  for (const row of props.rows) {
    const metric = props.showValue ? row.revenue : row.count;
    if (metric > max) max = metric;
  }
  return max;
});

const sharePercent = (row: RankingRow) => {
  if (maxMetric.value <= 0) return 0;
  const metric = props.showValue ? row.revenue : row.count;
  return Math.max(3, Math.round((metric / maxMetric.value) * 100));
};
</script>

<template>
  <section data-ma-ranking class="flex min-h-0 min-w-0 flex-1 flex-col">
    <header class="ma-panel-header flex items-center justify-between gap-3 px-4 py-2.5">
      <h2
        class="ma-section-title m-0 flex items-center gap-1.5 text-[length:var(--pxd-font-section-title)]"
      >
        {{ t('marketAnalytics.ranking.title') }}
        <span
          class="font-sans text-[length:var(--pxd-font-caption)] tabular-nums text-muted-foreground"
        >
          {{ rows.length }}
        </span>
        <InfoHint
          :text="t('marketAnalytics.ranking.hint')"
          :label="t('marketAnalytics.ranking.hintLabel')"
        />
      </h2>
      <ToggleGroup
        v-if="showKinds"
        :model-value="kind"
        type="single"
        variant="outline"
        size="sm"
        @update:model-value="onKind"
      >
        <ToggleGroupItem v-for="value in KINDS" :key="value" :value="value">
          {{ t(`marketAnalytics.ranking.${value}`) }}
        </ToggleGroupItem>
      </ToggleGroup>
    </header>

    <p
      v-if="rows.length === 0"
      class="m-0 px-4 py-6 text-[length:var(--pxd-font-secondary)] text-muted-foreground"
    >
      {{ t('marketAnalytics.ranking.empty') }}
    </p>
    <ol v-else class="pxd-scrollbar m-0 list-none overflow-y-auto p-0 lg:max-h-[292px]">
      <li v-for="(row, index) in rows" :key="row.key">
        <button
          type="button"
          :data-ma-target="row.key"
          :aria-pressed="selected === row.key"
          class="ma-row group relative grid w-full cursor-pointer grid-cols-[20px_var(--control-height-default)_minmax(0,1fr)_auto_16px] items-center gap-3 border-0 px-4 py-2.5 text-left text-[length:var(--pxd-font-body)] text-foreground focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-[-1px] focus-visible:outline-ring"
          @click="emit('select', selected === row.key ? null : row.key)"
        >
          <span
            class="text-right text-[length:var(--pxd-font-caption)] tabular-nums text-muted-foreground"
            >{{ index + 1 }}</span
          >
          <SaleItemThumb :src="row.icon" data-ma-target-icon />
          <span class="min-w-0">
            <span
              class="block truncate font-medium leading-tight"
              :style="
                selected !== row.key && row.rarity
                  ? { color: SALE_RARITY_COLOR[row.rarity] }
                  : undefined
              "
            >
              {{ row.name }}
            </span>
            <span
              v-if="row.kind === 'unique' || showValue"
              class="mt-0.5 flex items-center gap-1.5 text-[length:var(--pxd-font-caption)] text-muted-foreground"
            >
              <span v-if="row.kind === 'unique'" class="truncate">{{ row.baseType }}</span>
              <span v-if="row.kind === 'unique' && showValue" aria-hidden="true">·</span>
              <span v-if="showValue" class="shrink-0 tabular-nums">{{
                t('marketAnalytics.ranking.count', { count: row.count })
              }}</span>
            </span>
          </span>
          <span v-if="showValue" class="flex shrink-0 flex-col items-end">
            <span class="font-medium leading-tight text-[var(--pxd-o-title,var(--foreground))]">
              <CurrencyAmount :amount="row.revenue" currency="divine" converted />
            </span>
            <span
              class="mt-0.5 flex items-center gap-1 text-[length:var(--pxd-font-micro)] text-muted-foreground"
            >
              {{ t('marketAnalytics.compare.medianLabel') }}
              <CurrencyAmount :amount="row.median" currency="divine" converted />
            </span>
          </span>
          <span v-else class="shrink-0 text-right tabular-nums text-muted-foreground">
            {{ t('marketAnalytics.ranking.count', { count: row.count }) }}
          </span>
          <ChevronRight
            class="size-4 text-muted-foreground opacity-40 transition-opacity group-hover:opacity-100"
            aria-hidden="true"
          />
          <!-- 細緻佔比條：首位以主色領銜，其餘沉靜呈現營收集中度 -->
          <span
            aria-hidden="true"
            class="pointer-events-none absolute bottom-0 left-0 h-[2px]"
            :style="{
              width: `${sharePercent(row)}%`,
              backgroundColor:
                index === 0
                  ? 'var(--pxd-o-mark, var(--primary))'
                  : 'var(--pxd-o-divider, var(--border))',
              opacity: index === 0 ? 0.85 : 0.7,
            }"
          />
        </button>
      </li>
    </ol>
  </section>
</template>

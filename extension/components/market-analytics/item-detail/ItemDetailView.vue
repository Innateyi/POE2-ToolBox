<script setup lang="ts">
import { computed, nextTick, useTemplateRef } from 'vue';
import { useElementSize } from '@vueuse/core';
import { ArrowLeft, Download, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { t } from '@/utils/i18n';
import type { SaleRecord } from '@/utils/market-analytics/sale-record';
import type { SaleTextLocalizer } from '@/utils/market-analytics/sale-text-localizer';
import type { SaleMod } from '../sales-workspace/mod-comparison';
import type {
  ItemDetail,
  ModFilters,
  ModPriceSeries,
  ModValueFilter,
} from '../sales-workspace/item-detail';
import type { RankingRow, SalesKpis } from '../sales-workspace/sales-projections';
import CurrencyAmount from '../CurrencyAmount.vue';
import SaleItemPopover from '../SaleItemPopover.vue';
import SaleItemThumb from '../SaleItemThumb.vue';
import { useSaleItemCard } from '../useSaleItemCard';
import { SALE_RARITY_COLOR } from '../sale-item-view';
import DetailCharts from './DetailCharts.vue';
import DetailModFilters from './DetailModFilters.vue';
import DetailSalesTable, { type DetailRow } from './DetailSalesTable.vue';

/**
 * 單一物品詳細檢視：精簡的固定標題列（返回＋物品身分＋操作）→ 獨立單品 KPI 帶 →
 * 主欄（雙散點圖左右並列＋單品售出明細表）與右側固定詞綴篩選欄。
 * 圖上的點與表格的列共用一張物品卡：滑過顯示、離開收起，點一下釘選；釘選後可點卡片上的詞綴改看它。
 */
const props = defineProps<{
  target: RankingRow;
  detail: ItemDetail;
  /** 這件物品在目前日期範圍內的營收（含實際收到的各通貨） */
  kpis: SalesKpis;
  rows: readonly DetailRow[];
  /** 物品卡可能顯示的售出（含圖上不符合篩選的點）與它們的詞綴 */
  sales: readonly { readonly record: SaleRecord; readonly mods: readonly SaleMod[] }[];
  filters: ModFilters;
  focusMod: string | null;
  focusSeries: ModPriceSeries;
  focusValues: ReadonlyMap<string, number>;
  localizer: SaleTextLocalizer;
  /** 趨勢圖點選的日期（也套用在詳細檢視） */
  dayFilter: string | null;
}>();
const emit = defineEmits<{
  close: [];
  focus: [key: string];
  setFilter: [key: string, filter: ModValueFilter | undefined];
  clearFilters: [];
  clearDay: [];
  exportCsv: [];
}>();

// 側欄固定在標題列下方：標題列高度用量的
const header = useTemplateRef<HTMLElement>('header');
const { height: headerHeight } = useElementSize(header, undefined, { box: 'border-box' });
const stickyTop = computed(() => ({ '--ma-sticky-top': `${Math.ceil(headerHeight.value)}px` }));
const isFiltered = computed(() => props.filters.size > 0 || props.dayFilter !== null);
const hasConversion = computed(() => props.kpis.total !== undefined);
const statsGridClass = computed(() => {
  if (hasConversion.value) {
    return isFiltered.value
      ? 'md:grid-cols-[minmax(0,1.6fr)_repeat(4,minmax(0,1fr))]'
      : 'md:grid-cols-[minmax(0,1.8fr)_repeat(3,minmax(0,1fr))]';
  }
  return isFiltered.value
    ? 'md:grid-cols-[minmax(0,1.8fr)_repeat(2,minmax(0,1fr))]'
    : 'md:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]';
});

// 實收的各通貨：全部都是神聖石時和換算後的營收一樣，就不重複列出
const showReceived = computed(() => {
  const { perCurrency, total } = props.kpis;
  if (perCurrency.length === 0) return false;
  return total === undefined || perCurrency.length > 1 || perCurrency[0].currency !== 'divine';
});

const card = useSaleItemCard({
  records: () => props.sales.map((sale) => sale.record),
  anchorSelector: '[data-ma-detail-row], [data-ma-detail-point]',
});
// 卡片上能點的詞綴：只有詞綴圖選得到的（有數值、至少兩筆）
const focusable = computed(
  () => new Set(props.detail.mods.filter((mod) => mod.valued >= 2).map((mod) => mod.key)),
);
const cardMods = computed(() => {
  const shown = card.shown.value;
  if (!shown) return [];
  const sale = props.sales.find((entry) => entry.record === shown.record);
  return (sale?.mods ?? []).filter((mod) => focusable.value.has(mod.key));
});

/** 用鍵盤（Enter）釘選時把焦點移到卡片上的第一個詞綴，卡片在頁面最後面，Tab 走不到 */
const onPin = (itemId: string, event: Event, summary?: () => readonly string[]) => {
  card.togglePin(itemId, event, summary);
  if (!(event instanceof KeyboardEvent) || card.pinnedId.value !== itemId) return;
  void nextTick(() =>
    document
      .querySelector<HTMLElement>(
        '[data-ma-item-popover] [data-ma-card-mod], [data-ma-item-popover-close]',
      )
      ?.focus(),
  );
};
// 換詞綴、篩選或日期後點會移動，物品卡跟著重新定位
const relayoutKey = computed(() => [props.focusMod, props.filters, props.dayFilter]);

const KPI_CELL = 'flex min-w-0 flex-col justify-start gap-2 px-5 py-4';
const KPI_LABEL = 'text-[length:var(--pxd-font-caption)] text-muted-foreground';
const KPI_VALUE =
  'text-[24px] leading-none font-medium tabular-nums text-[var(--pxd-o-title,var(--foreground))]';
</script>

<template>
  <section data-ma-detail class="flex min-w-0 flex-col gap-5" :style="stickyTop">
    <!-- 固定精簡標題列：返回 + 物品身分 + 匯出，不再把統計數字擠成 12px 單行 -->
    <header
      ref="header"
      class="ma-panel sticky top-0 z-(--pxd-z-sticky) flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5"
    >
      <Button variant="outline" size="sm" data-ma-detail-close @click="emit('close')">
        <ArrowLeft class="size-3.5" aria-hidden="true" />
        {{ t('marketAnalytics.detail.back') }}
      </Button>
      <span class="h-5 w-px bg-[var(--pxd-o-divider)]" aria-hidden="true" />
      <h2
        class="m-0 flex min-w-0 items-center gap-2.5 text-[length:var(--pxd-font-heading)] font-medium"
      >
        <SaleItemThumb v-if="target.icon" :src="target.icon" size="default" />
        <span class="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span
            data-ma-detail-name
            class="min-w-0 truncate"
            :style="target.rarity ? { color: SALE_RARITY_COLOR[target.rarity] } : undefined"
            >{{ target.name }}</span
          >
          <span
            v-if="target.kind === 'unique' && target.baseType !== target.name"
            class="truncate text-[length:var(--pxd-font-secondary)] font-normal text-muted-foreground"
            >{{ target.baseType }}</span
          >
        </span>
      </h2>

      <div class="ml-auto flex items-center gap-2">
        <button
          v-if="dayFilter"
          type="button"
          data-ma-detail-day
          data-active="true"
          :aria-label="t('marketAnalytics.trend.clearFilter', { date: dayFilter })"
          class="ma-chip inline-flex h-[var(--control-height-sm)] cursor-pointer items-center gap-1.5 px-2.5 text-[length:var(--pxd-font-caption)] tabular-nums"
          @click="emit('clearDay')"
        >
          {{ t('marketAnalytics.trend.filtered', { date: dayFilter }) }}
          <X class="size-3.5" aria-hidden="true" />
        </button>
        <Button variant="outline" size="sm" data-ma-export-csv @click="emit('exportCsv')">
          <Download class="size-3.5" aria-hidden="true" />
          {{ t('marketAnalytics.table.exportCsv') }}
        </Button>
      </div>
    </header>

    <!-- 獨立單品 KPI 帶：總營收、售出筆數、中位數、價格範圍，以及篩選後的即時對比格 -->
    <dl
      data-ma-detail-stats
      class="ma-panel m-0 grid grid-cols-2 divide-y divide-[var(--pxd-o-divider-soft)] md:divide-x md:divide-y-0"
      :class="statsGridClass"
    >
      <div :class="[KPI_CELL, 'ma-lead-accent col-span-2 md:col-span-1']" data-ma-detail-revenue>
        <dt :class="KPI_LABEL">{{ t('marketAnalytics.detail.stats.revenue') }}</dt>
        <dd class="m-0 flex flex-col gap-2">
          <span
            v-if="kpis.total !== undefined"
            class="text-[24px] leading-none font-medium tabular-nums text-[var(--pxd-o-title,var(--foreground))]"
          >
            <CurrencyAmount :amount="kpis.total" currency="divine" converted />
          </span>
          <span
            v-if="showReceived"
            class="flex flex-wrap items-center gap-1.5"
            :class="
              kpis.total !== undefined
                ? 'text-[length:var(--pxd-font-caption)] text-foreground'
                : 'text-[24px] leading-none font-medium tabular-nums text-[var(--pxd-o-title,var(--foreground))]'
            "
            data-ma-detail-received
          >
            <span
              v-for="entry in kpis.perCurrency"
              :key="entry.currency"
              :class="
                kpis.total !== undefined
                  ? 'border border-[var(--pxd-o-divider-soft)] bg-[var(--pxd-o-cell)] px-1.5 py-0.5'
                  : ''
              "
            >
              <CurrencyAmount :amount="entry.amount" :currency="entry.currency" />
            </span>
          </span>
        </dd>
      </div>

      <div :class="KPI_CELL">
        <dt :class="KPI_LABEL">{{ t('marketAnalytics.detail.stats.sales') }}</dt>
        <dd class="m-0" :class="KPI_VALUE">{{ detail.all.count }}</dd>
      </div>

      <div v-if="hasConversion" :class="KPI_CELL" data-ma-detail-median>
        <dt :class="KPI_LABEL">{{ t('marketAnalytics.detail.stats.median') }}</dt>
        <dd class="m-0" :class="KPI_VALUE">
          <CurrencyAmount :amount="detail.all.median" currency="divine" converted />
        </dd>
      </div>

      <div v-if="hasConversion" :class="KPI_CELL" data-ma-detail-range>
        <dt :class="KPI_LABEL">{{ t('marketAnalytics.detail.stats.range') }}</dt>
        <dd class="m-0 flex flex-wrap items-center gap-1.5" :class="KPI_VALUE">
          <CurrencyAmount :amount="detail.all.min" currency="divine" converted />
          <span class="text-muted-foreground">–</span>
          <CurrencyAmount :amount="detail.all.max" currency="divine" converted />
        </dd>
      </div>

      <div
        v-if="isFiltered"
        :class="[KPI_CELL, 'ma-lead-accent bg-[var(--pxd-o-selected)]']"
        data-ma-detail-matched
      >
        <dt
          class="text-[length:var(--pxd-font-caption)] font-medium text-[var(--pxd-o-tab-fg,var(--foreground))]"
        >
          {{ t('marketAnalytics.detail.stats.matched', { count: detail.matched.count }) }}
        </dt>
        <dd class="m-0 flex items-center gap-1.5" :class="KPI_VALUE">
          <CurrencyAmount
            v-if="hasConversion"
            :amount="detail.matched.median"
            currency="divine"
            converted
          />
          <template v-else>{{ detail.matched.count }}</template>
        </dd>
      </div>
    </dl>

    <!-- 主工作區：左側（雙圖並列＋明細表），右側固定詞綴篩選欄 -->
    <div
      class="grid items-start gap-6 [grid-template-areas:'charts'_'rail'_'table'] lg:grid-cols-[minmax(0,1fr)_328px] lg:[grid-template-areas:'charts_rail'_'table_rail']"
    >
      <DetailCharts
        class="[grid-area:charts]"
        :detail="detail"
        :focus-mod="focusMod"
        :focus-series="focusSeries"
        :focus-values="focusValues"
        :pinned="card.pinnedId.value"
        @focus="emit('focus', $event)"
        @enter="card.previewEnter"
        @leave="card.previewLeave"
        @pin="onPin"
      />
      <aside
        data-ma-detail-rail
        class="pxd-scrollbar flex min-w-0 flex-col gap-4 [grid-area:rail] lg:sticky lg:top-[calc(var(--ma-sticky-top)+16px)] lg:max-h-[calc(100vh-var(--ma-sticky-top)-32px)] lg:self-start lg:overflow-y-auto"
      >
        <DetailModFilters
          :mods="detail.mods"
          :filters="filters"
          :matched="detail.matched.count"
          :total="detail.all.count"
          @set="(key, filter) => emit('setFilter', key, filter)"
          @clear="emit('clearFilters')"
        />
      </aside>
      <DetailSalesTable
        class="[grid-area:table]"
        :rows="rows"
        :columns="detail.columns"
        :mods="detail.mods"
        :total-sales="detail.all.count"
        :pinned="card.pinnedId.value"
        @enter="card.previewEnter"
        @leave="card.previewLeave"
        @pin="onPin"
      />
    </div>

    <SaleItemPopover
      v-if="card.shown.value"
      :record="card.shown.value.record"
      :localizer="localizer"
      :anchor="card.shown.value.anchor"
      :pinned="card.shown.value.pinned"
      :summary="card.shown.value.summary"
      :pickable-mods="cardMods"
      :active-mod="focusMod"
      :hint="cardMods.length > 0 ? t('marketAnalytics.detail.cardHint') : undefined"
      :relayout-key="relayoutKey"
      @close="card.close"
      @detached="card.reanchor"
      @pick="emit('focus', $event)"
    />
  </section>
</template>

<script setup lang="ts">
import { computed, shallowRef, useTemplateRef, watch } from 'vue';
import { useElementSize } from '@vueuse/core';
import { ArrowDown, ArrowUp } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { t } from '@/utils/i18n';
import type { SaleMod } from '../sales-workspace/mod-comparison';
import { findUniversalStaticModKeys, type ModSummary } from '../sales-workspace/item-detail';
import type { ValuedSale } from '../sales-workspace/sales-projections';
import CurrencyAmount from '../CurrencyAmount.vue';
import SaleItemThumb from '../SaleItemThumb.vue';
import InfoHint from '../InfoHint.vue';
import { saleItemIcon } from '../sale-item-view';
import { formatDateTime } from '../format';
import { formatModValue } from './detail-format';

export interface DetailRow extends ValuedSale {
  readonly name: string;
  readonly mods: readonly SaleMod[];
}

/**
 * 單品售出明細表：每筆售出一列，多數售出都有的詞綴各自一欄（附推算階級或傳奇擲值），
 * 其餘詞綴列在物品名稱下方。表頭與左側時間、物品兩欄在獨立捲動框內固定，使用實色階梯不透字。
 */
const props = defineProps<{
  rows: readonly DetailRow[];
  columns: readonly string[];
  mods: readonly ModSummary[];
  /** 這件物品在目前日期範圍的總售出筆數（用來省略每筆都完全相同的靜態說明詞綴） */
  totalSales?: number;
  /** 物品卡釘選中的那一列 */
  pinned: string | null;
}>();
const emit = defineEmits<{
  enter: [itemId: string, event: Event];
  leave: [];
  pin: [itemId: string, event: Event];
}>();

type SortKey = 'soldAt' | 'value' | `mod:${string}`;
const sortKey = shallowRef<SortKey>('soldAt');
const descending = shallowRef(true);

const columnMods = computed(() =>
  props.columns.flatMap((key) => {
    const mod = props.mods.find((entry) => entry.key === key);
    return mod ? [mod] : [];
  }),
);
const columnKeys = computed(() => new Set(props.columns));

const sortValue = (row: DetailRow, key: SortKey): number | undefined => {
  if (key === 'soldAt') return row.record.soldAt;
  if (key === 'value') return row.value;
  const modKey = key.slice(4);
  return row.mods.find((mod) => mod.key === modKey)?.value;
};

const sorted = computed(() => {
  const key = sortKey.value;
  const sign = descending.value ? -1 : 1;
  return [...props.rows].sort((a, b) => {
    const va = sortValue(a, key);
    const vb = sortValue(b, key);
    if (va === undefined && vb === undefined) return b.record.soldAt - a.record.soldAt;
    if (va === undefined) return 1;
    if (vb === undefined) return -1;
    return (va - vb) * sign || b.record.soldAt - a.record.soldAt;
  });
});

const sortBy = (key: SortKey) => {
  if (sortKey.value === key) descending.value = !descending.value;
  else {
    sortKey.value = key;
    descending.value = true;
  }
};

const PAGE_SIZE = 100;
const visibleCount = shallowRef(PAGE_SIZE);
const visibleRows = computed(() => sorted.value.slice(0, visibleCount.value));
watch(
  () => props.rows,
  () => {
    visibleCount.value = PAGE_SIZE;
  },
);

const cellOf = (row: DetailRow, key: string) => row.mods.find((mod) => mod.key === key);
/** 每筆都出現且文字完全一致、無數值、非瓦詞的固定說明詞綴（如傳奇長篇效果文字）省略不重複佔滿每一列，懸停物品卡仍可完整檢視 */
const universalStaticKeys = computed(() =>
  findUniversalStaticModKeys(props.mods, props.rows, props.totalSales ?? props.rows.length),
);
const otherMods = (row: DetailRow) =>
  row.mods.filter(
    (mod) => !columnKeys.value.has(mod.key) && !universalStaticKeys.value.has(mod.key),
  );

// 物品欄固定在時間欄右邊，要知道時間欄的實際寬度（依語系的日期格式而不同）
const timeHeader = useTemplateRef<HTMLElement>('timeHeader');
const { width: timeWidth } = useElementSize(timeHeader, undefined, { box: 'border-box' });
const scrollStyle = computed(() => ({ '--ma-time-col': `${Math.ceil(timeWidth.value)}px` }));

const TH = 'ma-head px-3 py-2 text-left align-bottom font-normal';
const SORT_BUTTON =
  'inline-flex cursor-pointer gap-1 border-0 bg-transparent p-0 text-left text-inherit hover:text-[var(--pxd-o-title,var(--foreground))]';
const TD = 'px-3 py-2.5 align-top';
</script>

<template>
  <section class="ma-panel flex min-w-0 flex-col" data-ma-detail-table>
    <header class="ma-panel-header flex items-center justify-between gap-3 px-4 py-2.5">
      <h3
        class="ma-section-title m-0 flex items-center gap-1.5 text-[length:var(--pxd-font-section-title)]"
      >
        {{ t('marketAnalytics.detail.table.title') }}
        <span
          class="font-sans text-[length:var(--pxd-font-caption)] tabular-nums text-muted-foreground"
        >
          {{ rows.length }}
        </span>
        <InfoHint
          :text="t('marketAnalytics.detail.note')"
          :label="t('marketAnalytics.detail.table.hintLabel')"
        />
      </h3>
    </header>

    <div
      class="pxd-scrollbar isolate max-h-[calc(100vh-var(--ma-sticky-top,0px)-48px)] overflow-auto"
      :style="scrollStyle"
      data-ma-detail-scroll
    >
      <table class="w-full border-collapse text-[length:var(--pxd-font-secondary)]">
        <thead class="text-[length:var(--pxd-font-caption)] text-muted-foreground">
          <tr>
            <th ref="timeHeader" :class="[TH, 'ma-pin-time whitespace-nowrap']">
              <button
                type="button"
                :class="[SORT_BUTTON, 'items-center']"
                @click="sortBy('soldAt')"
              >
                {{ t('marketAnalytics.table.soldAt') }}
                <component
                  :is="descending ? ArrowDown : ArrowUp"
                  v-if="sortKey === 'soldAt'"
                  class="size-3 text-[var(--pxd-o-mark,var(--primary))]"
                  aria-hidden="true"
                />
              </button>
            </th>
            <th :class="[TH, 'ma-pin-item whitespace-nowrap']">
              {{ t('marketAnalytics.table.item') }}
            </th>
            <th
              v-for="mod in columnMods"
              :key="mod.key"
              :class="[TH, 'min-w-[84px]']"
              :title="mod.label"
            >
              <button
                type="button"
                :class="[SORT_BUTTON, 'max-w-[136px] items-end']"
                :style="
                  mod.domain === 'implicit' ? { color: 'var(--pxd-stat-implicit)' } : undefined
                "
                :data-ma-detail-sort="mod.key"
                @click="sortBy(`mod:${mod.key}`)"
              >
                <span class="line-clamp-2 break-words">{{ mod.label }}</span>
                <component
                  :is="descending ? ArrowDown : ArrowUp"
                  v-if="sortKey === `mod:${mod.key}`"
                  class="size-3 shrink-0 text-[var(--pxd-o-mark,var(--primary))]"
                  aria-hidden="true"
                />
              </button>
            </th>
            <th :class="[TH, 'whitespace-nowrap text-right']">
              {{ t('marketAnalytics.table.price') }}
            </th>
            <th :class="[TH, 'whitespace-nowrap text-right']">
              <button
                type="button"
                :class="[SORT_BUTTON, 'items-center']"
                data-ma-detail-sort="value"
                @click="sortBy('value')"
              >
                {{ t('marketAnalytics.table.value') }}
                <component
                  :is="descending ? ArrowDown : ArrowUp"
                  v-if="sortKey === 'value'"
                  class="size-3 text-[var(--pxd-o-mark,var(--primary))]"
                  aria-hidden="true"
                />
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="rows.length === 0">
            <td
              :colspan="columnMods.length + 4"
              class="px-4 py-8 text-center text-muted-foreground"
            >
              {{ t('marketAnalytics.detail.table.empty') }}
            </td>
          </tr>
          <tr
            v-for="row in visibleRows"
            :key="row.record.itemId"
            :data-ma-detail-row="row.record.itemId"
            tabindex="0"
            :aria-pressed="pinned === row.record.itemId"
            class="ma-detail-row cursor-pointer border-b border-[var(--pxd-o-divider-soft)] outline-none last:border-b-0"
            @mouseenter="emit('enter', row.record.itemId, $event)"
            @mouseleave="emit('leave')"
            @focus.self="emit('enter', row.record.itemId, $event)"
            @blur.self="emit('leave')"
            @click="emit('pin', row.record.itemId, $event)"
            @keydown.enter.self.prevent="emit('pin', row.record.itemId, $event)"
          >
            <td
              :class="[
                TD,
                'ma-pin-time whitespace-nowrap text-[length:var(--pxd-font-caption)] tabular-nums text-muted-foreground',
              ]"
            >
              {{ formatDateTime(row.record.soldAt) }}
            </td>
            <td :class="[TD, 'ma-pin-item min-w-[200px] max-w-[280px]']">
              <span class="flex items-start gap-2.5">
                <SaleItemThumb :src="saleItemIcon(row.record.item)" size="sm" />
                <span class="min-w-0">
                  <span
                    class="block truncate font-medium text-[var(--pxd-o-title,var(--foreground))]"
                    data-ma-detail-row-name
                    >{{ row.name }}</span
                  >
                  <span
                    v-for="mod in otherMods(row)"
                    :key="mod.key"
                    class="mt-0.5 block text-[length:var(--pxd-font-caption)] leading-snug text-muted-foreground"
                    ><span
                      v-if="mod.corruption"
                      class="mr-1 inline-block border border-[var(--pxd-corrupted)]/40 bg-[var(--pxd-corrupted)]/12 px-1 text-[length:var(--pxd-font-micro)] font-medium text-[var(--pxd-corrupted)]"
                      :title="t('marketAnalytics.table.corruptionBadge')"
                      >{{ t('marketAnalytics.table.corruptionShort') }}</span
                    >{{ mod.text }}</span
                  >
                </span>
              </span>
            </td>
            <td
              v-for="mod in columnMods"
              :key="mod.key"
              :class="[TD, 'whitespace-nowrap tabular-nums']"
              :title="cellOf(row, mod.key)?.text"
              :data-ma-detail-cell="mod.key"
            >
              <template v-if="cellOf(row, mod.key)">
                <span class="text-foreground">{{
                  formatModValue(cellOf(row, mod.key)?.value)
                }}</span>
                <span
                  v-if="cellOf(row, mod.key)?.tier !== undefined"
                  class="ml-1 text-[length:var(--pxd-font-micro)]"
                  :class="
                    cellOf(row, mod.key)?.tier === 1
                      ? 'font-medium text-[var(--pxd-o-mark,var(--primary))]'
                      : 'text-muted-foreground'
                  "
                  :title="
                    t('marketAnalytics.table.tierBadge', { tier: cellOf(row, mod.key)?.tier ?? '' })
                  "
                  >T{{ cellOf(row, mod.key)?.tier }}</span
                >
                <span
                  v-else-if="cellOf(row, mod.key)?.roll !== undefined"
                  class="ml-1 text-[length:var(--pxd-font-micro)]"
                  :class="
                    (cellOf(row, mod.key)?.roll ?? 0) >= 95
                      ? 'font-medium text-[var(--pxd-o-mark,var(--primary))]'
                      : 'text-muted-foreground'
                  "
                  :title="
                    t('marketAnalytics.table.rollBadge', { roll: cellOf(row, mod.key)?.roll ?? '' })
                  "
                  >{{ cellOf(row, mod.key)?.roll }}%</span
                >
              </template>
              <span v-else class="text-muted-foreground/60">—</span>
            </td>
            <td
              :class="[
                TD,
                'whitespace-nowrap text-right font-medium text-[var(--pxd-o-title,var(--foreground))]',
              ]"
            >
              <span class="inline-flex justify-end">
                <CurrencyAmount
                  v-if="row.record.price"
                  :amount="row.record.price.amount"
                  :currency="row.record.price.currency"
                />
                <template v-else>—</template>
              </span>
            </td>
            <td :class="[TD, 'whitespace-nowrap text-right']">
              <span
                class="inline-flex justify-end"
                :class="
                  row.record.price?.currency === 'divine'
                    ? 'text-muted-foreground'
                    : 'text-foreground'
                "
              >
                <CurrencyAmount :amount="row.value" currency="divine" converted />
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div
      v-if="rows.length > visibleCount"
      class="flex justify-center border-t border-[var(--pxd-o-divider-soft)] px-4 py-3"
    >
      <Button variant="outline" size="sm" @click="visibleCount += PAGE_SIZE">
        {{
          t('marketAnalytics.table.showMore', {
            count: Math.min(PAGE_SIZE, rows.length - visibleCount),
          })
        }}
      </Button>
    </div>
  </section>
</template>

<style scoped>
/* 捲動框有 isolate，這裡的疊層不會蓋過頁面的固定標題列；
   表頭與左側兩欄採用實色階梯，滑過與釘選切換至實心階梯色，不透出底層文字。 */
.ma-head {
  position: sticky;
  top: 0;
  z-index: var(--pxd-z-raised);
  background-color: var(--pxd-o-cell, var(--color-muted));
  box-shadow: inset 0 -1px 0 var(--pxd-o-divider, var(--color-border));
}

.ma-detail-row {
  background-color: var(--pxd-o-panel, var(--color-background));
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

.ma-pin-time,
.ma-pin-item {
  background-color: var(--pxd-o-panel, var(--color-background));
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

@media (min-width: 640px) {
  .ma-pin-time,
  .ma-pin-item {
    position: sticky;
    z-index: var(--pxd-z-raised);
  }
  .ma-pin-time {
    left: 0;
  }
  .ma-pin-item {
    left: var(--ma-time-col, 0px);
    box-shadow: inset -1px 0 0 var(--pxd-o-divider-soft, var(--color-border));
  }
  .ma-head.ma-pin-time,
  .ma-head.ma-pin-item {
    z-index: var(--pxd-z-sticky);
    background-color: var(--pxd-o-cell, var(--color-muted));
  }
  .ma-head.ma-pin-item {
    box-shadow:
      inset 0 -1px 0 var(--pxd-o-divider, var(--color-border)),
      inset -1px 0 0 var(--pxd-o-divider-soft, var(--color-border));
  }
}

.ma-detail-row:hover,
.ma-detail-row:focus-visible,
.ma-detail-row:hover > .ma-pin-time,
.ma-detail-row:hover > .ma-pin-item,
.ma-detail-row:focus-visible > .ma-pin-time,
.ma-detail-row:focus-visible > .ma-pin-item {
  background-color: var(--pxd-o-cell, var(--color-muted));
}

.ma-detail-row[aria-pressed='true'],
.ma-detail-row[aria-pressed='true'] > .ma-pin-time,
.ma-detail-row[aria-pressed='true'] > .ma-pin-item {
  background-color: var(--pxd-o-selected, var(--color-accent));
}

.ma-detail-row[aria-pressed='true'] > .ma-pin-time {
  box-shadow: inset 2px 0 0 var(--pxd-o-mark, var(--color-primary));
}

@media (prefers-reduced-motion: reduce) {
  .ma-detail-row,
  .ma-pin-time,
  .ma-pin-item {
    transition: none;
  }
}
</style>

<script setup lang="ts">
import { computed, nextTick, shallowRef, watch } from 'vue';
import { ChevronRight, Download, Search, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { t } from '@/utils/i18n';
import type { SaleRecord } from '@/utils/market-analytics/sale-record';
import type { SaleTextLocalizer } from '@/utils/market-analytics/sale-text-localizer';
import type { ValuedSale } from './sales-workspace/sales-projections';
import CurrencyAmount from './CurrencyAmount.vue';
import { useSaleCurrency } from './currency-context';
import SaleItemPopover from './SaleItemPopover.vue';
import SaleItemThumb from './SaleItemThumb.vue';
import InfoHint from './InfoHint.vue';
import { useSaleItemCard } from './useSaleItemCard';
import { SALE_RARITY_COLOR, saleItemIcon, saleItemRarity } from './sale-item-view';
import { accountLabel, formatDateTime } from './format';

export interface SalesTableRow extends ValuedSale {
  readonly name: string;
}

const props = defineProps<{
  rows: readonly SalesTableRow[];
  query: string;
  currency: string | null;
  currencies: readonly string[];
  highlighted: string | null;
  dayFilter: string | null;
  localizer: SaleTextLocalizer;
  /** 顯示換算欄 */
  showValue: boolean;
  /** 「全部帳號」時在物品名稱下標出是哪個帳號賣的 */
  showAccount?: boolean;
}>();
const emit = defineEmits<{
  'update:query': [query: string];
  'update:currency': [currency: string | null];
  open: [record: SaleRecord];
  clearDay: [];
  exportCsv: [];
}>();

const PAGE_SIZE = 100;
const visibleCount = shallowRef(PAGE_SIZE);
const visibleRows = computed(() => props.rows.slice(0, visibleCount.value));

watch(
  () => props.rows,
  () => {
    visibleCount.value = PAGE_SIZE;
  },
);

// 物品卡：滑過一列稍等一下就預覽、離開收起；點一列打開這件物品的詳細檢視
const card = useSaleItemCard({
  records: () => props.rows.map((row) => row.record),
  anchorSelector: '[data-ma-sale]',
});

// 跳到某筆售出：確保它在可見範圍內、捲到畫面中央並固定它的物品卡
watch(
  () => props.highlighted,
  async (itemId) => {
    if (!itemId) return;
    const index = props.rows.findIndex((row) => row.record.itemId === itemId);
    if (index < 0) return;
    visibleCount.value = Math.max(visibleCount.value, index + 1);
    await nextTick();
    const row = document.querySelector<HTMLElement>(`[data-ma-sale="${itemId}"]`);
    if (!row) return;
    row.scrollIntoView({ block: 'center' });
    card.pinAt(itemId, row);
  },
);

/** 沒有任何換算時（騰訊服或抓不到匯率）不顯示換算欄 */
const gridColumns = computed(() =>
  props.showValue
    ? 'grid-cols-[136px_minmax(0,1fr)_128px_108px_20px]'
    : 'grid-cols-[136px_minmax(0,1fr)_128px_20px]',
);

/** reka Select 不接受空字串，「所有通貨」用保留值表示 */
const ALL_CURRENCIES = '__all';
const rarityColor = (record: SaleRecord) => SALE_RARITY_COLOR[saleItemRarity(record.item)];
const currencyOf = useSaleCurrency();
const onCurrency = (value: unknown) => {
  if (typeof value !== 'string') return;
  emit('update:currency', value === ALL_CURRENCIES ? null : value);
};
</script>

<template>
  <section data-ma-table class="ma-panel flex min-w-0 flex-col">
    <header class="ma-panel-header flex flex-wrap items-center gap-3 px-5 py-3">
      <h2
        class="ma-section-title m-0 flex items-center gap-1.5 text-[length:var(--pxd-font-section-title)]"
      >
        {{ t('marketAnalytics.table.title') }}
        <span
          class="font-sans text-[length:var(--pxd-font-caption)] tabular-nums text-muted-foreground"
        >
          {{ rows.length }}
        </span>
        <InfoHint
          :text="t('marketAnalytics.table.pickHint')"
          :label="t('marketAnalytics.table.hintLabel')"
        />
      </h2>
      <button
        v-if="dayFilter"
        type="button"
        data-ma-table-day
        data-active="true"
        :aria-label="t('marketAnalytics.trend.clearFilter', { date: dayFilter })"
        class="ma-chip inline-flex h-[var(--control-height-sm)] cursor-pointer items-center gap-1.5 px-2.5 text-[length:var(--pxd-font-caption)] tabular-nums"
        @click="emit('clearDay')"
      >
        {{ t('marketAnalytics.trend.filtered', { date: dayFilter }) }}
        <X class="size-3.5" aria-hidden="true" />
      </button>

      <div class="ml-auto flex flex-wrap items-center gap-2">
        <div class="relative flex items-center">
          <Search
            class="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            :model-value="query"
            size="sm"
            class="w-[240px] pl-8 pr-7"
            :placeholder="t('marketAnalytics.table.search')"
            data-ma-table-search
            @update:model-value="emit('update:query', String($event))"
          />
          <button
            v-if="query"
            type="button"
            class="absolute right-1.5 inline-flex size-5 cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-muted-foreground hover:text-foreground"
            :aria-label="t('marketAnalytics.detail.filter.clear')"
            @click="emit('update:query', '')"
          >
            <X class="size-3.5" aria-hidden="true" />
          </button>
        </div>
        <!-- 只用過一種通貨時篩選沒有意義（已選了某種通貨時保留，才能取消） -->
        <Select
          v-if="currencies.length > 1 || currency !== null"
          :model-value="currency ?? ALL_CURRENCIES"
          @update:model-value="onCurrency"
        >
          <SelectTrigger
            size="sm"
            class="w-auto min-w-[132px]"
            data-ma-table-currency
            :aria-label="t('marketAnalytics.table.currency')"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem :value="ALL_CURRENCIES">{{
              t('marketAnalytics.table.allCurrencies')
            }}</SelectItem>
            <SelectItem v-for="entry in currencies" :key="entry" :value="entry">
              <span class="inline-flex items-center gap-1.5">
                <img
                  v-if="currencyOf(entry).icon"
                  :src="currencyOf(entry).icon"
                  alt=""
                  class="size-[1.2em] object-contain"
                  referrerpolicy="no-referrer"
                />
                {{ currencyOf(entry).name }}
              </span>
            </SelectItem>
          </SelectContent>
        </Select>
        <Button variant="outline" size="sm" data-ma-export-csv @click="emit('exportCsv')">
          <Download class="size-3.5" aria-hidden="true" />
          {{ t('marketAnalytics.table.exportCsv') }}
        </Button>
      </div>
    </header>

    <!-- 欄位標題在捲動時固定在畫面頂端 -->
    <div
      class="ma-table-head sticky top-0 z-(--pxd-z-sticky) grid items-center gap-3 px-5 py-2 text-[length:var(--pxd-font-caption)] text-muted-foreground"
      :class="gridColumns"
    >
      <span>{{ t('marketAnalytics.table.soldAt') }}</span>
      <span>{{ t('marketAnalytics.table.item') }}</span>
      <span class="text-right">{{ t('marketAnalytics.table.price') }}</span>
      <span v-if="showValue" class="text-right">{{ t('marketAnalytics.table.value') }}</span>
      <span aria-hidden="true" />
    </div>

    <p v-if="rows.length === 0" class="m-0 px-5 py-8 text-center text-muted-foreground">
      {{ t('marketAnalytics.table.empty') }}
    </p>
    <div
      v-for="row in visibleRows"
      :key="row.record.itemId"
      :data-ma-sale="row.record.itemId"
      :data-active="highlighted === row.record.itemId ? 'true' : undefined"
      tabindex="0"
      role="button"
      class="ma-row group grid cursor-pointer items-center gap-3 px-5 py-2.5 outline-none"
      :class="gridColumns"
      @mouseenter="card.previewEnter(row.record.itemId, $event)"
      @mouseleave="card.previewLeave"
      @focus.self="card.previewEnter(row.record.itemId, $event)"
      @blur.self="card.previewLeave"
      @click="emit('open', row.record)"
      @keydown.enter.self.prevent="emit('open', row.record)"
    >
      <span
        class="whitespace-nowrap text-[length:var(--pxd-font-caption)] tabular-nums text-muted-foreground"
      >
        {{ formatDateTime(row.record.soldAt) }}
      </span>
      <span data-ma-sale-item class="flex min-w-0 items-center gap-3">
        <SaleItemThumb :src="saleItemIcon(row.record.item)" data-ma-sale-icon />
        <span class="flex min-w-0 flex-col">
          <span
            data-ma-sale-name
            class="min-w-0 truncate font-medium"
            :style="{ color: rarityColor(row.record) }"
            >{{ row.name }}</span
          >
          <span
            v-if="showAccount"
            data-ma-sale-account
            class="min-w-0 truncate text-[length:var(--pxd-font-micro)] text-muted-foreground"
            >{{ accountLabel(row.record.account) }}</span
          >
        </span>
      </span>
      <span
        data-ma-sale-price
        class="flex justify-end font-medium text-[var(--pxd-o-title,var(--foreground))]"
      >
        <CurrencyAmount
          v-if="row.record.price"
          :amount="row.record.price.amount"
          :currency="row.record.price.currency"
        />
        <template v-else>—</template>
      </span>
      <span v-if="showValue" class="flex flex-col items-end">
        <span
          :class="
            row.record.price?.currency === 'divine' ? 'text-muted-foreground' : 'text-foreground'
          "
        >
          <CurrencyAmount :amount="row.value" currency="divine" converted />
        </span>
        <span
          v-if="row.value === undefined"
          class="text-[length:var(--pxd-font-micro)] text-muted-foreground"
        >
          {{ t('marketAnalytics.table.noRate') }}
        </span>
      </span>
      <ChevronRight
        class="size-4 justify-self-end text-muted-foreground opacity-0 transition-opacity group-hover:opacity-75 group-focus-visible:opacity-75"
        aria-hidden="true"
      />
    </div>
    <div
      v-if="rows.length > visibleCount"
      class="flex justify-center border-t border-[var(--pxd-o-divider-soft)] px-5 py-3"
    >
      <Button variant="outline" size="sm" @click="visibleCount += PAGE_SIZE">
        {{
          t('marketAnalytics.table.showMore', {
            count: Math.min(PAGE_SIZE, rows.length - visibleCount),
          })
        }}
      </Button>
    </div>

    <SaleItemPopover
      v-if="card.shown.value"
      :record="card.shown.value.record"
      :localizer="localizer"
      :anchor="card.shown.value.anchor"
      :pinned="card.shown.value.pinned"
      placement="row-channel"
      @close="card.close"
      @detached="card.reanchor"
    />
  </section>
</template>

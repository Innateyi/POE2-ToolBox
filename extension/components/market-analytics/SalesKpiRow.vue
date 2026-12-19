<script setup lang="ts">
import { computed } from 'vue';
import { ArrowUpRight } from '@lucide/vue';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { t } from '@/utils/i18n';
import type { SaleTextLocalizer } from '@/utils/market-analytics/sale-text-localizer';
import type { SalesKpis } from './sales-workspace/sales-projections';
import CurrencyAmount from './CurrencyAmount.vue';
import InfoHint from './InfoHint.vue';
import { useSaleCurrency } from './currency-context';
import { formatDivine } from './format';
import { SALE_RARITY_COLOR, saleItemRarity } from './sale-item-view';

/**
 * 總覽關鍵數字帶：以總營收為主卡（左標線＋大字階＋結構化實收通貨條），
 * 搭配成交筆數、中位數、平均與最高單筆四格次要指標；無法換算時只保留實收通貨合計與筆數。
 */
const { kpis, localizer } = defineProps<{ kpis: SalesKpis; localizer: SaleTextLocalizer }>();
const emit = defineEmits<{ jump: [itemId: string] }>();

const hasConversion = computed(() => kpis.total !== undefined);
const highestMeta = computed(() => {
  const highest = kpis.highest;
  if (!highest) return null;
  const { name, typeLine } = localizer.itemTitle(highest.record.item);
  const price = highest.record.price;
  return {
    itemId: highest.record.itemId,
    value: highest.value,
    label: name || typeLine,
    color: SALE_RARITY_COLOR[saleItemRarity(highest.record.item)],
    originalPrice: price && price.currency !== 'divine' ? price : null,
  };
});

const currencyOf = useSaleCurrency();
const currencyTip = (entry: SalesKpis['perCurrency'][number]) => {
  const detail =
    entry.value === undefined
      ? t('marketAnalytics.kpi.currencyCount', { count: entry.count })
      : t('marketAnalytics.kpi.currencyTip', {
          count: entry.count,
          value: formatDivine(entry.value),
        });
  return t('marketAnalytics.kpi.currencyLine', {
    currency: currencyOf(entry.currency).name,
    detail,
  });
};

const CELL = 'flex min-w-0 flex-col justify-start gap-2 px-5 py-4';
const LABEL =
  'flex min-h-5 items-center gap-1 text-[length:var(--pxd-font-caption)] text-muted-foreground';
const LEAD_VALUE =
  'text-[26px] leading-none font-medium tabular-nums text-[var(--pxd-o-title,var(--foreground))]';
const STAT_VALUE =
  'text-[24px] leading-none font-medium tabular-nums text-[var(--pxd-o-title,var(--foreground))]';
</script>

<template>
  <section
    data-ma-kpis
    class="ma-panel grid grid-cols-2 divide-y divide-[var(--pxd-o-divider-soft)] md:divide-x md:divide-y-0"
    :class="
      hasConversion
        ? 'md:grid-cols-[minmax(0,2.2fr)_repeat(4,minmax(0,1fr))]'
        : 'md:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]'
    "
  >
    <div :class="[CELL, 'ma-lead-accent col-span-2 md:col-span-1']">
      <span :class="LABEL">
        {{ t('marketAnalytics.kpi.revenue') }}
        <InfoHint
          :text="t('marketAnalytics.kpi.revenueHint')"
          :label="t('marketAnalytics.kpi.revenueHintLabel')"
        />
      </span>
      <span v-if="hasConversion" data-ma-kpi="revenue" :class="LEAD_VALUE">
        <CurrencyAmount :amount="kpis.total" currency="divine" converted />
      </span>
      <span v-else-if="kpis.perCurrency.length === 0" data-ma-kpi="revenue" :class="LEAD_VALUE"
        >—</span
      >

      <!-- 實際收到的各通貨；沒有換算時作為主要數字 -->
      <div
        v-if="kpis.perCurrency.length > 0"
        data-ma-kpi="received"
        class="mt-0.5 flex flex-wrap items-center gap-1.5"
        :class="hasConversion ? 'text-[length:var(--pxd-font-caption)]' : LEAD_VALUE"
      >
        <span v-if="hasConversion" class="mr-0.5 text-muted-foreground">
          {{ t('marketAnalytics.kpi.received') }}
        </span>
        <Tooltip v-for="entry in kpis.perCurrency" :key="entry.currency" :delay-duration="150">
          <TooltipTrigger as-child>
            <span
              tabindex="0"
              class="inline-flex cursor-default items-center outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-ring"
              :class="
                hasConversion
                  ? 'border border-[var(--pxd-o-divider-soft)] bg-[var(--pxd-o-cell)] px-1.5 py-0.5 text-foreground'
                  : ''
              "
              :data-ma-kpi-currency="entry.currency"
            >
              <CurrencyAmount :amount="entry.amount" :currency="entry.currency" bare />
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom">{{ currencyTip(entry) }}</TooltipContent>
        </Tooltip>
      </div>
      <span
        v-if="kpis.excluded > 0 && hasConversion"
        class="text-[length:var(--pxd-font-micro)] text-muted-foreground"
        data-ma-kpi-excluded
      >
        {{ t('marketAnalytics.kpi.excluded', { count: kpis.excluded }) }}
      </span>
    </div>

    <div :class="CELL">
      <span :class="LABEL">{{ t('marketAnalytics.kpi.count') }}</span>
      <span data-ma-kpi="count" :class="STAT_VALUE">{{ kpis.count }}</span>
    </div>

    <template v-if="hasConversion">
      <div :class="CELL">
        <span :class="LABEL">{{ t('marketAnalytics.kpi.median') }}</span>
        <span data-ma-kpi="median" :class="STAT_VALUE">
          <CurrencyAmount :amount="kpis.median" currency="divine" converted />
        </span>
      </div>
      <div :class="CELL">
        <span :class="LABEL">{{ t('marketAnalytics.kpi.average') }}</span>
        <span data-ma-kpi="average" :class="STAT_VALUE">
          <CurrencyAmount :amount="kpis.average" currency="divine" converted />
        </span>
      </div>
      <div :class="CELL">
        <span :class="LABEL">{{ t('marketAnalytics.kpi.highest') }}</span>
        <template v-if="highestMeta">
          <button
            type="button"
            data-ma-kpi="highest"
            :title="t('marketAnalytics.kpi.highestJump')"
            class="group m-0 inline-flex max-w-full cursor-pointer items-center gap-1 self-start border-0 bg-transparent p-0 text-left transition-colors hover:text-[var(--pxd-o-mark,var(--primary))] focus-visible:outline focus-visible:outline-1 focus-visible:outline-ring"
            :class="STAT_VALUE"
            @click="emit('jump', highestMeta.itemId)"
          >
            <CurrencyAmount :amount="highestMeta.value" currency="divine" converted />
            <ArrowUpRight
              class="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-[var(--pxd-o-mark,var(--primary))]"
              aria-hidden="true"
            />
          </button>
          <span
            class="flex min-w-0 items-center gap-1.5 text-[length:var(--pxd-font-caption)] text-muted-foreground"
          >
            <span
              class="min-w-0 truncate"
              :style="{ color: highestMeta.color }"
              :title="highestMeta.label"
              >{{ highestMeta.label }}</span
            >
            <CurrencyAmount
              v-if="highestMeta.originalPrice"
              :amount="highestMeta.originalPrice.amount"
              :currency="highestMeta.originalPrice.currency"
              class="shrink-0"
            />
          </span>
        </template>
        <span v-else :class="STAT_VALUE">—</span>
      </div>
    </template>
  </section>
</template>

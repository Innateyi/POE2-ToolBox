<script setup lang="ts">
/** 以通貨圖示呈現 `PriceTotal`（換算總價或分幣種加總） */
import { computed } from 'vue';
import { t } from '@/utils/i18n';
import {
  resolveReadableConvertedPrice,
  type ConversionCurrency,
  type CurrencyRateSnapshot,
} from '@/utils/price-comparison';
import type { PriceTotal } from '@/utils/result-board/board-projection';
import type { CurrencyDisplay } from '@/utils/result-board/board-session';
import { getPoeVersion } from '@/utils/trade-context';
import BoardCurrencyAmount from './BoardCurrencyAmount.vue';

const props = defineProps<{
  total: PriceTotal;
  currencies: Readonly<Record<string, CurrencyDisplay>>;
  rates?: CurrencyRateSnapshot;
  conversionCurrency?: ConversionCurrency;
}>();

const version = getPoeVersion();

const convertedTotal = computed(() => {
  if (props.total.kind !== 'converted') return undefined;
  return resolveReadableConvertedPrice(
    props.total.amount,
    props.total.currency,
    props.rates,
    version,
    props.conversionCurrency,
  );
});
</script>

<template>
  <span class="inline-flex flex-wrap items-center gap-1 tabular-nums">
    <template v-if="total.kind === 'converted'">
      <BoardCurrencyAmount
        :amount="convertedTotal?.amount ?? total.amount"
        :currency="convertedTotal?.currency ?? total.currency"
        :currencies="currencies"
        converted
      />
      <span v-if="total.unconverted > 0">{{
        t('resultBoard.total.unconverted', { count: total.unconverted })
      }}</span>
    </template>
    <template v-else-if="total.totals.length === 0">
      <span>{{ t('common.noPrice') }}</span>
    </template>
    <template v-else>
      <template v-for="(item, index) in total.totals" :key="item.currency">
        <span v-if="index > 0">+</span>
        <BoardCurrencyAmount
          :amount="item.amount"
          :currency="item.currency"
          :currencies="currencies"
        />
      </template>
    </template>
  </span>
</template>

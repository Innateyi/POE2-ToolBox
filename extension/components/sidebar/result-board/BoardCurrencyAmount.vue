<script setup lang="ts">
/** 行內金額＋通貨圖示（無圖示時回退顯示通貨代碼），供看板摘要與賣家總價／區間共用 */
import { computed } from 'vue';
import type { CurrencyDisplay } from '@/utils/result-board/board-session';
import { getPoeVersion } from '@/utils/trade-context';
import { currencyDisplayOf, formatAmount, formatConverted } from './result-board-format';

const props = defineProps<{
  amount: number;
  currency?: string;
  currencies: Readonly<Record<string, CurrencyDisplay>>;
  /** 換算後金額採有效數字格式，避免小於 1 的數值被捨成 0 */
  converted?: boolean;
}>();

const version = getPoeVersion();
const display = computed(() => currencyDisplayOf(props.currency, props.currencies, version));
const formattedAmount = computed(() =>
  props.converted ? formatConverted(props.amount) : formatAmount(props.amount),
);
</script>

<template>
  <span class="inline-flex items-center gap-1 tabular-nums">
    <span>{{ formattedAmount }}</span>
    <img
      v-if="display?.icon"
      :src="display.icon"
      :alt="currency"
      :title="display.name ?? currency"
      class="size-[var(--control-icon-default)] shrink-0 object-contain"
      referrerpolicy="no-referrer"
      draggable="false"
      data-board-currency-icon
    />
    <span v-else-if="currency">{{ currency }}</span>
  </span>
</template>

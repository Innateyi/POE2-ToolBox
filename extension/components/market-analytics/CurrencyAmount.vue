<script setup lang="ts">
/** 金額＋通貨圖示；沒有圖示的通貨顯示名稱。`divine` 為換算後的等值，採小額多留小數的格式 */
import { computed } from 'vue';
import { useSaleCurrency } from './currency-context';
import { formatAmount, formatDivineValue } from './format';

const props = defineProps<{
  amount: number | undefined;
  currency: string;
  /** 換算後的 divine 等值 */
  converted?: boolean;
  /** 外層已有說明提示框時不加圖示的原生提示，免得兩個提示疊在一起 */
  bare?: boolean;
}>();

const currencyOf = useSaleCurrency();
const display = computed(() => currencyOf(props.currency));
const text = computed(() =>
  props.converted || props.amount === undefined
    ? formatDivineValue(props.amount)
    : formatAmount(props.amount),
);
</script>

<template>
  <span v-if="text === '—'">—</span>
  <span
    v-else
    class="inline-flex items-center gap-[var(--pxd-space-xs)] tabular-nums"
    data-ma-amount
  >
    <span>{{ text }}</span>
    <img
      v-if="display.icon"
      :src="display.icon"
      :alt="display.name"
      :title="bare ? undefined : display.name"
      class="size-[1.25em] shrink-0 object-contain"
      referrerpolicy="no-referrer"
      draggable="false"
    />
    <span v-else class="text-muted-foreground">{{ display.name }}</span>
  </span>
</template>

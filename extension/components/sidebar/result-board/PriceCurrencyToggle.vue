<script setup lang="ts">
/**
 * 價格區間輸入框旁的通貨選擇器：
 * - 多個候選通貨時以精簡圖示分段按鈕呈現（PoE 1：混沌／神聖；PoE 2：崇高／混沌／神聖）
 * - 僅剩 1 種可用通貨時退回靜態圖示
 */
import type { PriceFilterCurrencyOption } from '@/utils/result-board/board-projection';
import type { CurrencyDisplay } from '@/utils/result-board/board-session';

const modelValue = defineModel<string>({ default: '' });

const {
  options = [],
  fallbackCurrency,
  fallbackCode,
} = defineProps<{
  options?: readonly PriceFilterCurrencyOption[];
  fallbackCurrency?: CurrencyDisplay;
  fallbackCode?: string;
}>();
</script>

<template>
  <div
    v-if="options.length > 1"
    role="group"
    class="inline-flex shrink-0 items-center gap-[2px] rounded-md border border-border/70 bg-muted/40 p-[2px]"
    data-board-price-currency-toggle
  >
    <button
      v-for="option in options"
      :key="option.code"
      type="button"
      class="inline-flex size-[22px] cursor-pointer items-center justify-center rounded-[4px] border border-transparent bg-transparent p-0 transition-colors"
      :class="
        modelValue === option.code
          ? 'border-primary/50 bg-background shadow-xs'
          : 'opacity-55 hover:bg-background/60 hover:opacity-100'
      "
      :aria-pressed="modelValue === option.code"
      :aria-label="option.display?.name ?? option.code"
      :title="option.display?.name ?? option.code"
      :data-board-price-currency-option="option.code"
      @click="modelValue = option.code"
    >
      <img
        v-if="option.display?.icon"
        :src="option.display.icon"
        :alt="option.code"
        class="size-[var(--control-icon-sm)] shrink-0 object-contain"
        referrerpolicy="no-referrer"
        draggable="false"
      />
      <span v-else class="text-[length:var(--pxd-font-micro)] leading-none text-foreground">{{
        option.code.slice(0, 1).toUpperCase()
      }}</span>
    </button>
  </div>
  <img
    v-else-if="fallbackCurrency?.icon"
    :src="fallbackCurrency.icon"
    :alt="fallbackCode"
    :title="fallbackCurrency.name ?? fallbackCode"
    class="size-[var(--control-icon-default)] shrink-0 object-contain"
    referrerpolicy="no-referrer"
    draggable="false"
  />
  <span
    v-else-if="fallbackCode"
    class="text-[length:var(--pxd-font-micro)] text-muted-foreground"
    >{{ fallbackCode }}</span
  >
</template>

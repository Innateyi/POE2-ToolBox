<script setup lang="ts">
/**
 * 看板物品清單的價格區間：工具列上的按鈕開啟彈出面板輸入最低／最高價（以主要通貨計）。
 * 有設定時按鈕高亮（看板另在工具列下方顯示可一鍵清除的標籤），平常不佔清單上方的高度。
 */
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue';
import { Coins, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { t } from '@/utils/i18n';
import type { PriceFilterCurrencyOption } from '@/utils/result-board/board-projection';
import type { CurrencyDisplay } from '@/utils/result-board/board-session';
import PriceCurrencyToggle from './PriceCurrencyToggle.vue';
import { parseBound } from './useResultBoard';

const min = defineModel<string>('min', { required: true });
const max = defineModel<string>('max', { required: true });

const { currency, currencyCode, currencyOptions } = defineProps<{
  /** 目前選用或自動預選的通貨 */
  currency?: CurrencyDisplay;
  currencyCode?: string;
  /** 可切換的通貨清單（PoE 1：混沌／神聖；PoE 2：崇高／混沌／神聖） */
  currencyOptions?: readonly PriceFilterCurrencyOption[];
}>();

const emit = defineEmits<{
  'update:currencyCode': [code: string];
}>();

const open = shallowRef(false);
const minInputRef = useTemplateRef<InstanceType<typeof Input>>('minInput');

const isActive = computed(
  () => parseBound(min.value) !== undefined || parseBound(max.value) !== undefined,
);

function clear(): void {
  min.value = '';
  max.value = '';
}

watch(open, async (isOpen) => {
  if (!isOpen) return;
  await nextTick();
  minInputRef.value?.focus();
});
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <Button
        :variant="isActive || open ? 'default' : 'outline'"
        size="icon-sm"
        class="shrink-0"
        :aria-expanded="open"
        :title="t('resultBoard.filter.priceRange')"
        :aria-label="t('resultBoard.filter.priceRange')"
        data-board-price-toggle
      >
        <Coins />
      </Button>
    </PopoverTrigger>
    <PopoverContent
      align="end"
      :side-offset="6"
      :collision-padding="8"
      class="flex w-auto flex-col gap-[var(--pxd-space-sm)] p-[var(--pxd-space-md)] text-[length:var(--pxd-font-caption)]"
      data-board-price-popover
      @keydown.enter.prevent="open = false"
    >
      <span class="font-medium text-foreground">{{ t('resultBoard.filter.priceRange') }}</span>
      <div class="flex items-center gap-[var(--pxd-space-xs)]">
        <Input
          ref="minInput"
          :model-value="min"
          size="sm"
          inputmode="decimal"
          class="w-[5.2em] tabular-nums"
          :placeholder="t('resultBoard.filter.priceMin')"
          data-board-price-min
          @update:model-value="min = String($event)"
        />
        <span class="text-muted-foreground">–</span>
        <Input
          :model-value="max"
          size="sm"
          inputmode="decimal"
          class="w-[5.2em] tabular-nums"
          :placeholder="t('resultBoard.filter.priceMax')"
          data-board-price-max
          @update:model-value="max = String($event)"
        />
        <PriceCurrencyToggle
          :model-value="currencyCode"
          :options="currencyOptions"
          :fallback-currency="currency"
          :fallback-code="currencyCode"
          @update:model-value="emit('update:currencyCode', $event)"
        />
        <Button
          v-if="isActive || min || max"
          variant="ghost"
          size="icon-sm"
          :aria-label="t('resultBoard.filter.clearPrice')"
          :title="t('resultBoard.filter.clearPrice')"
          data-board-price-clear
          @click="clear"
        >
          <X />
        </Button>
      </div>
    </PopoverContent>
  </Popover>
</template>

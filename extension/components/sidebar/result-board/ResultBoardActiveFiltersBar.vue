<script setup lang="ts">
/**
 * 搜尋結果看板的啟用中篩選標籤與快速核取列（價格區間、PoE 2 符文覆寫、鎖定賣家、直購／隱藏已售）。
 */
import { X } from '@lucide/vue';
import { Checkbox } from '@/components/ui/checkbox';
import { t } from '@/utils/i18n';
import type { CurrencyDisplay } from '@/utils/result-board/board-session';
import ResultBoardPriceChip from './ResultBoardPriceChip.vue';

const instantOnly = defineModel<boolean>('instantOnly', { required: true });

defineProps<{
  priceRangeText: string;
  priceCurrency?: CurrencyDisplay;
  priceCurrencyCode?: string;
  overrideChipText: string;
  selectedSellerAccount: string | null;
  isSellerMode: boolean;
  hasMixedInstantBuyout: boolean;
  hasSoldEntries: boolean;
  hideSold: boolean;
}>();

const emit = defineEmits<{
  clearPrice: [];
  clearOverride: [];
  clearSeller: [];
  'update:hideSold': [value: boolean | 'indeterminate'];
}>();
</script>

<template>
  <div
    v-if="
      priceRangeText ||
      overrideChipText ||
      (isSellerMode && selectedSellerAccount) ||
      hasMixedInstantBuyout ||
      hasSoldEntries
    "
    class="flex flex-wrap items-center gap-[var(--pxd-space-sm)]"
  >
    <ResultBoardPriceChip
      v-if="priceRangeText"
      :range="priceRangeText"
      :currency="priceCurrency"
      :currency-code="priceCurrencyCode"
      @clear="emit('clearPrice')"
    />
    <span
      v-if="overrideChipText"
      class="inline-flex h-[var(--control-height-sm)] items-center gap-[var(--pxd-space-xs)] rounded-md border border-primary/40 bg-primary/10 px-[var(--pxd-space-sm)] text-[length:var(--pxd-font-caption)] text-primary tabular-nums"
      data-board-override-chip
    >
      {{ overrideChipText }}
      <button
        type="button"
        class="inline-flex cursor-pointer items-center justify-center rounded-sm p-[2px] text-primary/80 hover:bg-primary/20 hover:text-primary"
        :title="t('common.clearSearch')"
        :aria-label="t('common.clearSearch')"
        data-board-override-chip-clear
        @click="emit('clearOverride')"
      >
        <X class="size-3.5" />
      </button>
    </span>
    <span
      v-if="isSellerMode && selectedSellerAccount"
      class="inline-flex h-[var(--control-height-sm)] items-center gap-[var(--pxd-space-xs)] rounded-md border border-primary/40 bg-primary/10 px-[var(--pxd-space-sm)] text-[length:var(--pxd-font-caption)] text-primary"
      data-board-selected-seller-chip
    >
      {{ t('common.filterTag.seller', { seller: selectedSellerAccount }) }}
      <button
        type="button"
        class="inline-flex cursor-pointer items-center justify-center rounded-sm p-[2px] text-primary/80 hover:bg-primary/20 hover:text-primary"
        :title="t('resultBoard.officialFilter.clearSelectedSeller')"
        :aria-label="t('resultBoard.officialFilter.clearSelectedSeller')"
        data-board-selected-seller-clear
        @click="emit('clearSeller')"
      >
        <X class="size-3.5" />
      </button>
    </span>
    <label
      v-if="hasMixedInstantBuyout"
      class="flex items-center gap-[var(--pxd-space-sm)] text-[length:var(--pxd-font-caption)] cursor-pointer select-none"
    >
      <Checkbox v-model="instantOnly" data-board-instant-only />
      {{ t('resultBoard.filter.instantOnly') }}
    </label>
    <label
      v-if="hasSoldEntries"
      class="flex items-center gap-[var(--pxd-space-sm)] text-[length:var(--pxd-font-caption)] cursor-pointer select-none"
    >
      <Checkbox
        :model-value="hideSold"
        data-board-hide-sold
        @update:model-value="emit('update:hideSold', $event)"
      />
      {{ t('resultBoard.filter.hideSold') }}
    </label>
  </div>
</template>

<script setup lang="ts">
/**
 * 官方結果數列快速篩選浮動面板的薄殼宿主 SFC：
 * 承載 Reka `ConfigProvider`、定位容器與兩種浮動面板切換，取代手寫 `h()` render function，
 * 讓模板編譯器快取事件處理函式並由 `vue-tsc` 完整檢查契約。
 */
import { computed } from 'vue';
import { ConfigProvider } from 'reka-ui';
import OfficialSecondaryFilterPopover from './OfficialSecondaryFilterPopover.vue';
import OfficialSellerCountPopover from './OfficialSellerCountPopover.vue';
import { useQuickFilterPopoverContext } from './quick-filter-overlay-context';

const overlay = useQuickFilterPopoverContext();
const { openPanel, portal, placement, secondaryView, sellerView } = overlay;

const wrapperStyle = computed(() => {
  const rect = placement.value;
  if (!rect) return undefined;
  return {
    position: 'fixed' as const,
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    pointerEvents: 'auto' as const,
  };
});
</script>

<template>
  <ConfigProvider
    v-if="openPanel && placement"
    :teleport-to="portal ?? undefined"
    :scroll-body="false"
  >
    <div :style="wrapperStyle">
      <OfficialSecondaryFilterPopover
        v-if="openPanel === 'secondary' && secondaryView"
        :keyword="secondaryView.keyword"
        :price-min="secondaryView.priceMin"
        :price-max="secondaryView.priceMax"
        :instant-only="secondaryView.instantOnly"
        :hide-sold="secondaryView.hideSold"
        :conversion-available="secondaryView.conversionAvailable"
        :has-mixed-instant-buyout="secondaryView.hasMixedInstantBuyout"
        :has-sold-entries="secondaryView.hasSoldEntries"
        :primary-currency="secondaryView.primaryCurrency"
        :currency-code="secondaryView.currencyCode"
        :currency-options="secondaryView.currencyOptions"
        :mod-picker-query="secondaryView.modPickerQuery"
        :mod-quick-filter="secondaryView.modQuickFilter"
        :mod-filter="secondaryView.modFilter"
        :matched-count="secondaryView.matchedCount"
        :total-count="secondaryView.totalCount"
        :active-secondary-count="secondaryView.activeSecondaryCount"
        :max-height="placement.maxHeight"
        @update:keyword="overlay.setKeyword"
        @update:price-min="overlay.setPriceMin"
        @update:price-max="overlay.setPriceMax"
        @update:currency-code="overlay.setPriceCurrency"
        @clear-price="overlay.clearPrice"
        @update:instant-only="overlay.setInstantOnly"
        @update:hide-sold="overlay.setHideSold"
        @update:mod-picker-query="overlay.setModPickerQuery"
        @update:mod-quick-filter="overlay.setModQuickFilter"
        @select-mod="overlay.selectMod"
        @toggle-mod="overlay.toggleMod"
        @remove-mod="overlay.removeMod"
        @clear-mods="overlay.clearMods"
        @reset-secondary="overlay.resetSecondary"
        @close="overlay.close"
      />
      <OfficialSellerCountPopover
        v-else-if="openPanel === 'seller-count' && sellerView"
        :min-count="sellerView.minCount"
        :active="sellerView.active"
        :seller-count="sellerView.sellerCount"
        :matched-count="sellerView.matchedCount"
        :total-count="sellerView.totalCount"
        @update:min-count="overlay.setOfficialSellerThreshold"
        @close="overlay.close"
      />
    </div>
  </ConfigProvider>
</template>

<script setup lang="ts">
/**
 * 官方結果數列「二次篩選」按鈕開啟的浮動面板：
 * 提供完整二次篩選（關鍵字、價格區間、只看可直購／隱藏已售出、必含獨立詞綴），
 * 狀態與側邊欄搜尋結果看板共用並直接以 CSS 過濾官方結果列。
 */
import { computed, nextTick, onMounted, useTemplateRef } from 'vue';
import { RotateCcw, Search, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import ResultBoardModFilterPanel from '@/components/sidebar/result-board/ResultBoardModFilterPanel.vue';
import PriceCurrencyToggle from '@/components/sidebar/result-board/PriceCurrencyToggle.vue';
import { t } from '@/utils/i18n';
import { runIfNotComposing } from '@/utils/ime';
import type {
  BoardModQuickFilter,
  BoardModTierCap,
  PriceFilterCurrencyOption,
} from '@/utils/result-board/board-projection';
import type { CurrencyDisplay } from '@/utils/result-board/board-session';
import type { BoardModFilterView } from './quick-filter-overlay-context';

const keyword = defineModel<string>('keyword', { required: true });
const priceMin = defineModel<string>('priceMin', { required: true });
const priceMax = defineModel<string>('priceMax', { required: true });
const instantOnly = defineModel<boolean>('instantOnly', { required: true });
const hideSold = defineModel<boolean>('hideSold', { required: true });
const modPickerQuery = defineModel<string>('modPickerQuery', { required: true });
const modQuickFilter = defineModel<BoardModQuickFilter>('modQuickFilter', { required: true });

const {
  conversionAvailable,
  hasMixedInstantBuyout,
  hasSoldEntries,
  primaryCurrency,
  currencyCode,
  currencyOptions,
  modFilter,
  matchedCount,
  totalCount,
  activeSecondaryCount,
  maxHeight,
} = defineProps<{
  conversionAvailable: boolean;
  hasMixedInstantBuyout: boolean;
  hasSoldEntries: boolean;
  primaryCurrency?: CurrencyDisplay;
  currencyCode?: string;
  currencyOptions?: readonly PriceFilterCurrencyOption[];
  modFilter: BoardModFilterView;
  matchedCount: number;
  totalCount: number;
  activeSecondaryCount: number;
  maxHeight: number;
}>();

const emit = defineEmits<{
  'update:currencyCode': [code: string];
  clearPrice: [];
  selectMod: [key: string, maxTier?: BoardModTierCap];
  toggleMod: [key: string];
  removeMod: [key: string];
  clearMods: [];
  resetSecondary: [];
  close: [];
}>();

const keywordInputRef = useTemplateRef<InstanceType<typeof Input>>('keywordInput');

const hasPriceInput = computed(() => Boolean(priceMin.value || priceMax.value));

const panelStyle = computed(() => ({
  maxHeight: `${Math.max(220, Math.floor(maxHeight))}px`,
}));

onMounted(async () => {
  await nextTick();
  keywordInputRef.value?.focus();
});
</script>

<template>
  <section
    class="flex w-[min(var(--pxd-result-board-secondary-popover-width,368px),calc(100vw-16px))] flex-col overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-xl"
    :style="panelStyle"
    role="dialog"
    :aria-label="t('resultBoard.officialFilter.secondary')"
    data-board-official-secondary-popover
  >
    <header
      class="flex shrink-0 items-center justify-between gap-[var(--pxd-space-sm)] border-b border-border px-[var(--pxd-space-md)] py-[var(--pxd-space-sm)]"
    >
      <div class="flex min-w-0 items-center gap-[var(--pxd-space-sm)]">
        <span class="truncate text-[length:var(--pxd-font-body)] font-semibold text-foreground">
          {{ t('resultBoard.officialFilter.secondary') }}
        </span>
        <span
          v-if="totalCount > 0"
          class="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-[length:var(--pxd-font-micro)] tabular-nums text-muted-foreground"
          data-board-official-matched-summary
        >
          {{
            t('resultBoard.officialFilter.matchedSummary', {
              matched: matchedCount,
              total: totalCount,
            })
          }}
        </span>
      </div>
      <div class="flex shrink-0 items-center gap-[var(--pxd-space-xs)]">
        <Button
          v-if="activeSecondaryCount > 0"
          variant="ghost"
          size="sm"
          class="text-muted-foreground"
          data-board-official-secondary-clear
          @click="emit('resetSecondary')"
        >
          <RotateCcw />
          {{ t('resultBoard.officialFilter.clearSecondary') }}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          class="text-muted-foreground"
          :title="t('resultBoard.officialFilter.close')"
          :aria-label="t('resultBoard.officialFilter.close')"
          data-board-official-popover-close
          @click="emit('close')"
        >
          <X />
        </Button>
      </div>
    </header>

    <ScrollArea class="min-h-0 flex-1" viewport-class="p-[var(--pxd-space-md)]">
      <div class="flex flex-col gap-[var(--pxd-space-sm)]">
        <p
          v-if="totalCount === 0"
          class="m-0 py-[var(--pxd-space-sm)] text-center text-[length:var(--pxd-font-caption)] text-muted-foreground"
          data-board-official-empty
        >
          {{ t('resultBoard.officialFilter.noResultsHint') }}
        </p>

        <template v-else>
          <!-- 關鍵字搜尋 -->
          <div class="relative flex items-center">
            <Search
              class="pointer-events-none absolute left-[var(--input-padding-x-sm)] size-[var(--control-icon-sm,14px)] text-muted-foreground"
            />
            <Input
              ref="keywordInput"
              :model-value="keyword"
              size="sm"
              :placeholder="t('resultBoard.filter.keyword')"
              class="w-full pl-[calc(var(--input-padding-x-sm)+var(--control-icon-sm,14px)+var(--pxd-space-sm))] pr-[calc(var(--control-height-sm)+var(--pxd-space-xs))]"
              data-board-official-keyword
              @update:model-value="keyword = String($event ?? '')"
              @keydown.esc="
                runIfNotComposing($event, () => emit('close'), { stop: true, prevent: true })
              "
            />
            <Button
              v-if="keyword"
              variant="ghost"
              size="icon-sm"
              class="absolute right-[var(--pxd-space-xs)]"
              :aria-label="t('common.clearSearch')"
              @click="keyword = ''"
            >
              <X />
            </Button>
          </div>

          <!-- 價格區間 -->
          <div
            v-if="conversionAvailable"
            class="flex items-center gap-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)]"
            data-board-official-price-row
          >
            <span class="shrink-0 text-muted-foreground">
              {{ t('resultBoard.filter.priceRange') }}
            </span>
            <Input
              :model-value="priceMin"
              size="sm"
              inputmode="decimal"
              class="w-[5.2em] tabular-nums"
              :placeholder="t('resultBoard.filter.priceMin')"
              data-board-official-price-min
              @update:model-value="priceMin = String($event ?? '')"
            />
            <span class="text-muted-foreground">–</span>
            <Input
              :model-value="priceMax"
              size="sm"
              inputmode="decimal"
              class="w-[5.2em] tabular-nums"
              :placeholder="t('resultBoard.filter.priceMax')"
              data-board-official-price-max
              @update:model-value="priceMax = String($event ?? '')"
            />
            <PriceCurrencyToggle
              :model-value="currencyCode"
              :options="currencyOptions"
              :fallback-currency="primaryCurrency"
              :fallback-code="currencyCode"
              @update:model-value="emit('update:currencyCode', $event)"
            />
            <Button
              v-if="hasPriceInput"
              variant="ghost"
              size="icon-sm"
              :aria-label="t('resultBoard.filter.clearPrice')"
              :title="t('resultBoard.filter.clearPrice')"
              data-board-official-price-clear
              @click="emit('clearPrice')"
            >
              <X />
            </Button>
          </div>

          <!-- 直購／已售出開關 -->
          <div
            v-if="hasMixedInstantBuyout || hasSoldEntries"
            class="flex flex-wrap items-center gap-[var(--pxd-space-md)]"
          >
            <label
              v-if="hasMixedInstantBuyout"
              class="flex cursor-pointer select-none items-center gap-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)]"
            >
              <Checkbox
                :model-value="instantOnly"
                data-board-official-instant-only
                @update:model-value="instantOnly = $event === true"
              />
              {{ t('resultBoard.filter.instantOnly') }}
            </label>
            <label
              v-if="hasSoldEntries"
              class="flex cursor-pointer select-none items-center gap-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)]"
            >
              <Checkbox
                :model-value="hideSold"
                data-board-official-hide-sold
                @update:model-value="hideSold = $event === true"
              />
              {{ t('resultBoard.filter.hideSold') }}
            </label>
          </div>

          <Separator />

          <!-- 必含獨立詞綴篩選 -->
          <div class="flex flex-col gap-[var(--pxd-space-xs)]">
            <span class="text-[length:var(--pxd-font-caption)] font-medium text-foreground">
              {{ t('resultBoard.modFilter.title') }}
            </span>
            <ResultBoardModFilterPanel
              v-model:query="modPickerQuery"
              v-model:quick-filter="modQuickFilter"
              open
              hide-close-button
              :options="modFilter.filteredOptions"
              :all-option-count="modFilter.options.length"
              :option-by-key="modFilter.optionByKey"
              :conditions="modFilter.conditions"
              @select="(key, maxTier) => emit('selectMod', key, maxTier)"
              @toggle="emit('toggleMod', $event)"
              @remove="emit('removeMod', $event)"
              @clear-all="emit('clearMods')"
              @close="emit('close')"
            />
          </div>
        </template>
      </div>
    </ScrollArea>
  </section>
</template>

<script setup lang="ts">
/**
 * 搜尋結果看板（GLOSSARY.md「Result Board」）：這次搜尋已取得的結果，以物品清單或賣家清單檢視。
 * 不改動官方結果列；載入更多透過官方按鈕（ADR-0018）。
 */
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue';
import {
  ArrowUpDown,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  LayoutList,
  ListFilter,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from '@lucide/vue';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { t } from '@/utils/i18n';
import { runIfNotComposing } from '@/utils/ime';
import { requestResultTranslation } from '@/utils/market-result-translation-request';
import { resolveReadableConvertedPrice } from '@/utils/price-comparison';
import {
  BOARD_OVERRIDE_METRIC_LABEL_KEYS,
  resolveEffectiveOverrideMetric,
} from '@/utils/result-board/board-override';
import {
  loadPresetLabel,
  triggerBoardLoad,
  type BoardLoadPreset,
} from '@/utils/result-board/board-load-preset';
import { MIN_OFFICIAL_SELLER_COUNT } from '@/utils/result-board/board-filter-store';
import { isPriceConversionSupported } from '@/utils/trade-realms';
import SidebarPane from '../layout/SidebarPane.vue';
import SidebarEmptyState from '../layout/SidebarEmptyState.vue';
import SidebarFilterEmptyState from '../layout/SidebarFilterEmptyState.vue';
import BoardCurrencyAmount from './BoardCurrencyAmount.vue';
import ResultBoardActiveFiltersBar from './ResultBoardActiveFiltersBar.vue';
import ResultBoardItemRow from './ResultBoardItemRow.vue';
import ResultBoardLoadControl from './ResultBoardLoadControl.vue';
import ResultBoardMinCountFilter from './ResultBoardMinCountFilter.vue';
import ResultBoardModFilterPanel from './ResultBoardModFilterPanel.vue';
import ResultBoardOverrideFilter from './ResultBoardOverrideFilter.vue';
import ResultBoardPriceFilter from './ResultBoardPriceFilter.vue';
import ResultBoardSellerRow from './ResultBoardSellerRow.vue';
import { BOARD_SORT_LABEL_KEYS, formatBoundRange } from './result-board-format';
import { provideResultBoardContext } from './result-board-context';
import { parseBound, useResultBoard } from './useResultBoard';

const { workspace: ws, view, models, edit } = useResultBoard();
const {
  keyword,
  modPickerQuery,
  modQuickFilter,
  instantOnly,
  priceMinText,
  priceMaxText,
  overrideMetric,
  overrideMinText,
  overrideMaxText,
  itemMinSellerCount,
} = models;
const version = ws.version;
const state = ws.state.session;
const filterState = ws.state.filters;
const loaderState = ws.state.loader;
const travelStates = ws.state.travelStates;
const rates = ws.state.rates;
const conversionCurrency = ws.state.conversionCurrency;
const isLiveMode = ws.state.isLiveMode;
const { canLoadMore, listedCount } = ws.loading;
const { sortMode, priceFilterModel, overrideTargetText, matchedModsById } = ws.projection;
const isSearchVisible = ws.prefs.searchVisible;
const {
  list: sellers,
  selectedAccount: selectedSellerAccount,
  instantCounts: sellerInstantCounts,
  pickStateByAccount: sellerPickStateByAccount,
  marksByAccount: sellerMarksByAccount,
  travelStatesByAccount: sellerTravelStatesByAccount,
} = ws.sellers;
const { hasAnyExpanded, canToggleExpandAll } = ws.expansion;

const entries = computed(() => state.value.ledger.entries);
const hideSold = computed(() => filterState.value.hideSold);
const modConditions = computed(() => filterState.value.modConditions);
const loadPreset = computed(() => filterState.value.loadPreset);
const sellerThreshold = computed(() => filterState.value.sellerThreshold);
const isSellerMode = computed(
  () => filterState.value.itemMinSellerCount >= MIN_OFFICIAL_SELLER_COUNT,
);
const syncOfficialFilter = computed(() => ws.official.mode.value !== 'none');
const sortModes = computed(() => view.value.sortModes);
const hasSoldEntries = computed(() => view.value.hasSoldEntries);
const hasMixedInstantBuyout = computed(() => view.value.hasMixedInstantBuyout);
const conversionAvailable = computed(() => view.value.conversionAvailable);
const hasActiveFilters = computed(() => view.value.hasActiveFilters);
const filteredEntries = computed(() => view.value.filteredEntries);
const modOptions = computed(() => view.value.modOptions);
const filteredModOptions = computed(() => view.value.filteredModOptions);
const modOptionByKey = computed(() => view.value.modOptionByKey);
const priceSummary = computed(() => view.value.priceSummary);
const availableOverrideMetrics = computed(() => view.value.availableOverrideMetrics);

const {
  toggleSellerFilter,
  setSellerThreshold,
  setPriceCurrency,
  clearPriceRange,
  clearOverrideFilter,
  setModCondition,
  toggleModOption,
  removeModCondition,
  clearModConditions,
} = edit;

const EMPTY_MODS: readonly string[] = [];
const EMPTY_RECORD = Object.freeze({}) as Readonly<Record<string, never>>;

const currencies = computed(() => state.value.currencies);

provideResultBoardContext({
  rates,
  conversionCurrency,
  currencies,
  isExpanded: ws.expansion.isExpanded,
  overrideSummary: ws.projection.overrideSummary,
  cardSnapshot: ws.expansion.cardSnapshot,
  stashRegexForEntries: ws.selection.stashRegexForEntries,
  stashCopy: ws.selection.stashCopy,
  hideSeller: ws.sellers.hide,
  travelSeller: ws.sellers.travel,
  travelEntries: ws.actions.travelEntries,
  togglePicked: ws.selection.togglePicked,
  toggleGroupPicked: ws.selection.toggleGroupPicked,
  toggleExpanded: ws.expansion.toggleExpanded,
  locate: ws.actions.locate,
  travel: ws.actions.travel,
  pin: ws.actions.pin,
  focusSeller,
  openSimilar: ws.actions.openSimilar,
});

/** 以 computed 快取每筆可見物品是否支援找相似，避免無關重繪時逐列讀取快取 */
const canFindSimilarById = computed(() => {
  const map = new Map<string, boolean>();
  for (const entry of filteredEntries.value) {
    map.set(entry.id, ws.actions.canFindSimilar(entry.id));
  }
  return map;
});

const priceConversionSupported = isPriceConversionSupported();

const readablePriceSummary = computed(() => {
  const summary = priceSummary.value;
  if (!summary) return undefined;
  return {
    min: resolveReadableConvertedPrice(
      summary.min,
      summary.currency,
      rates.value,
      version,
      conversionCurrency.value,
    ),
    median: resolveReadableConvertedPrice(
      summary.median,
      summary.currency,
      rates.value,
      version,
      conversionCurrency.value,
    ),
  };
});

const isSortMenuOpen = shallowRef(false);
const isModFilterOpen = shallowRef(false);
const searchInputRef = useTemplateRef<InstanceType<typeof Input>>('searchInput');
const itemsListRef = useTemplateRef<HTMLElement>('itemsList');
const sellersListRef = useTemplateRef<HTMLElement>('sellersList');

const setHideSold = (next: boolean | 'indeterminate') => ws.prefs.setHideSold(next === true);

function triggerLoad(preset: BoardLoadPreset = loadPreset.value): void {
  triggerBoardLoad(ws.loading, preset);
}

const selectLoadPreset = ws.loading.selectPreset;

watch(itemsListRef, (list) => {
  if (list) requestResultTranslation(list);
});
watch(sellersListRef, (list) => {
  if (list) requestResultTranslation(list);
});

async function toggleSearch(): Promise<void> {
  if (isSearchVisible.value) {
    closeSearch();
    return;
  }
  ws.prefs.setSearchVisible(true);
  await nextTick();
  searchInputRef.value?.focus();
}

function closeSearch(): void {
  ws.prefs.setSearchVisible(false);
  keyword.value = '';
}

function toggleModFilter(): void {
  isModFilterOpen.value = !isModFilterOpen.value;
  if (isModFilterOpen.value) {
    ws.projection.ensureModDictionary();
  }
}

function closeModFilter(): void {
  isModFilterOpen.value = false;
  modPickerQuery.value = '';
}

const summaryTokens = computed(() =>
  t('resultBoard.summary.price', { min: '\0min\0', median: '\0median\0' }).split('\0'),
);

const overrideChipText = computed(() => {
  const metric = resolveEffectiveOverrideMetric(
    overrideMetric.value,
    availableOverrideMetrics.value,
  );
  if (!metric) return '';
  const range = formatBoundRange(
    parseBound(overrideMinText.value),
    parseBound(overrideMaxText.value),
  );
  if (!range) return '';
  return `${t(BOARD_OVERRIDE_METRIC_LABEL_KEYS[metric])} ${range}`;
});

const activeBoardFilterLabels = computed(() => {
  const labels: string[] = [];
  const trimmedKeyword = keyword.value.trim();
  if (trimmedKeyword) {
    labels.push(t('common.filterTag.keyword', { query: trimmedKeyword }));
  }
  if (modConditions.value.length > 0) {
    labels.push(t('common.filterTag.mods', { count: modConditions.value.length }));
  }
  const min = parseBound(priceMinText.value);
  const max = parseBound(priceMaxText.value);
  if (conversionAvailable.value && (min !== undefined || max !== undefined)) {
    const range =
      min !== undefined && max !== undefined
        ? `${min}~${max}`
        : min !== undefined
          ? `${min}~`
          : `~${max}`;
    labels.push(t('common.filterTag.price', { range }));
  }
  if (overrideChipText.value) {
    labels.push(overrideChipText.value);
  }
  if (hasMixedInstantBuyout.value && instantOnly.value) {
    labels.push(t('resultBoard.filter.instantOnly'));
  }
  if (hasSoldEntries.value && hideSold.value) {
    labels.push(t('resultBoard.filter.hideSold'));
  }
  if (isSellerMode.value) {
    labels.push(t('common.filterTag.minSellerItems', { count: itemMinSellerCount.value }));
    if (selectedSellerAccount.value) {
      labels.push(t('common.filterTag.seller', { seller: selectedSellerAccount.value }));
    }
  }
  if (state.value.hiddenAccounts.size > 0) {
    labels.push(t('common.filterTag.hiddenSellers', { count: state.value.hiddenAccounts.size }));
  }
  return labels;
});

/** 賣家空狀態是否「僅啟用了賣家篩選（沒有其他次要條件）」：若為真，退回按鈕直接顯示「返回物品清單」 */
const isOnlySellerFilterActive = computed(() => {
  if (!isSellerMode.value) return false;
  const hasSecondary =
    keyword.value.trim().length > 0 ||
    modConditions.value.length > 0 ||
    (conversionAvailable.value &&
      (parseBound(priceMinText.value) !== undefined ||
        parseBound(priceMaxText.value) !== undefined)) ||
    Boolean(overrideChipText.value) ||
    (hasMixedInstantBuyout.value && instantOnly.value) ||
    (hasSoldEntries.value && hideSold.value) ||
    state.value.hiddenAccounts.size > 0 ||
    Boolean(selectedSellerAccount.value);
  return !hasSecondary;
});

/** 有已載入結果且套用了篩選卻為 0 筆時，於上方篩選列提供就近一鍵重設按鈕 */
const showZeroResultReset = computed(
  () =>
    entries.value.length > 0 &&
    activeBoardFilterLabels.value.length > 0 &&
    (isSellerMode.value ? sellers.value.length === 0 : filteredEntries.value.length === 0),
);

/** 價格區間標籤文字（`0.3–1`、`0.3–`、`–1`）；沒有匯率或沒有設定時為空 */
const priceRangeText = computed(() =>
  conversionAvailable.value
    ? formatBoundRange(parseBound(priceMinText.value), parseBound(priceMaxText.value))
    : '',
);

/** 「同賣家 ×N」：開啟賣家分組篩選、展開該賣家並捲到它 */
async function focusSeller(account: string): Promise<void> {
  ws.sellers.focus(account);
  await nextTick();
  const target = Array.from(
    sellersListRef.value?.querySelectorAll<HTMLElement>('[data-board-seller]') ?? [],
  ).find((el) => el.dataset.boardSeller === account);
  target?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

function resetAllFilters(): void {
  keyword.value = '';
  clearModConditions();
  priceMinText.value = '';
  priceMaxText.value = '';
  clearOverrideFilter();
  instantOnly.value = false;
  if (hideSold.value) {
    setHideSold(false);
  }
  itemMinSellerCount.value = 0;
  ws.sellers.select(null);
  if (state.value.hiddenAccounts.size > 0) {
    ws.sellers.showAll();
  }
}
</script>

<template>
  <SidebarPane data-pane="result-board" class="result-board-pane">
    <template #fixed>
      <div
        v-if="entries.length > 0 || state.searchId || loaderState.running"
        class="flex flex-col gap-[var(--pxd-space-xs)] pb-[var(--pxd-space-sm)]"
      >
        <ResultBoardLoadControl
          :retrieved-count="entries.length"
          :listed-count="listedCount"
          :has-search-id="Boolean(state.searchId)"
          :can-load-more="canLoadMore"
          :loader-state="loaderState"
          :load-preset="loadPreset"
          @load="triggerLoad"
          @select-preset="selectLoadPreset"
          @stop="ws.loading.stop"
        />
        <p
          v-if="readablePriceSummary"
          class="m-0 flex flex-wrap items-center gap-1 text-[length:var(--pxd-font-micro)] text-muted-foreground tabular-nums"
          data-board-price-summary
        >
          <template v-for="(token, index) in summaryTokens" :key="index">
            <BoardCurrencyAmount
              v-if="token === 'min'"
              :amount="readablePriceSummary.min.amount"
              :currency="readablePriceSummary.min.currency"
              :currencies="state.currencies"
              converted
            />
            <BoardCurrencyAmount
              v-else-if="token === 'median'"
              :amount="readablePriceSummary.median.amount"
              :currency="readablePriceSummary.median.currency"
              :currencies="state.currencies"
              converted
            />
            <span v-else-if="token">{{ token }}</span>
          </template>
        </p>
      </div>
      <Separator
        v-if="entries.length > 0 || state.searchId || loaderState.running"
        class="mb-[var(--pxd-space-sm)]"
      />

      <div class="flex flex-col gap-[var(--pxd-space-sm)] pb-[var(--pxd-space-sm)]">
        <div class="flex flex-wrap items-center gap-[var(--pxd-space-sm)]">
          <div class="order-1 shrink-0">
            <ResultBoardMinCountFilter
              :active="isSellerMode"
              :threshold="sellerThreshold"
              @toggle="toggleSellerFilter"
              @select-threshold="setSellerThreshold"
            />
          </div>

          <div
            class="order-2 ml-auto flex shrink-0 items-center gap-[var(--pxd-space-sm)] @[460px]:order-3"
          >
            <ResultBoardOverrideFilter
              v-if="version === 'poe2' && availableOverrideMetrics.length > 0"
              v-model:min="overrideMinText"
              v-model:max="overrideMaxText"
              :metric="overrideMetric"
              :available-metrics="availableOverrideMetrics"
              :active-target-text="overrideTargetText"
              @update:metric="overrideMetric = $event"
              @clear="clearOverrideFilter"
            />
            <ResultBoardPriceFilter
              v-if="conversionAvailable"
              v-model:min="priceMinText"
              v-model:max="priceMaxText"
              :currency="priceFilterModel.currency"
              :currency-code="priceFilterModel.currencyCode"
              :currency-options="priceFilterModel.options"
              @update:currency-code="setPriceCurrency"
            />
            <DropdownMenu v-if="!isSellerMode" v-model:open="isSortMenuOpen">
              <DropdownMenuTrigger as-child>
                <Button
                  :variant="sortMode !== 'official' ? 'default' : 'outline'"
                  size="icon-sm"
                  :title="t('resultBoard.sort.title')"
                  :aria-label="t('resultBoard.sort.title')"
                  data-board-sort
                >
                  <ArrowUpDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent v-if="isSortMenuOpen" align="end">
                <DropdownMenuItem
                  v-for="mode in sortModes"
                  :key="mode"
                  :data-board-sort-mode="mode"
                  class="justify-between gap-[var(--pxd-space-md)]"
                  @click="ws.projection.setSortMode(mode)"
                >
                  <span>{{ t(BOARD_SORT_LABEL_KEYS[mode]) }}</span>
                  <Check
                    v-if="sortMode === mode"
                    class="size-[var(--control-icon-sm)] text-primary"
                  />
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              :variant="syncOfficialFilter && hasActiveFilters ? 'default' : 'outline'"
              size="icon-sm"
              class="shrink-0"
              data-board-sync-official
              :disabled="!hasActiveFilters && !syncOfficialFilter"
              :aria-pressed="syncOfficialFilter && hasActiveFilters"
              :title="
                !hasActiveFilters && !syncOfficialFilter
                  ? t('resultBoard.syncOfficial.disabledHint')
                  : syncOfficialFilter
                    ? t('resultBoard.syncOfficial.active')
                    : t('resultBoard.syncOfficial.title')
              "
              :aria-label="
                syncOfficialFilter
                  ? t('resultBoard.syncOfficial.active')
                  : t('resultBoard.syncOfficial.title')
              "
              @click="ws.official.toggleSidebarSync"
            >
              <ListFilter />
            </Button>
            <Button
              :variant="isModFilterOpen || modConditions.length > 0 ? 'default' : 'outline'"
              size="icon-sm"
              class="relative shrink-0"
              data-board-mod-filter-toggle
              :aria-expanded="isModFilterOpen"
              :title="t('resultBoard.modFilter.title')"
              :aria-label="t('resultBoard.modFilter.title')"
              @click="toggleModFilter"
            >
              <SlidersHorizontal />
              <span
                v-if="modConditions.length > 0"
                class="absolute -top-1 -right-1 flex min-w-[1.25em] items-center justify-center rounded-full border border-background bg-primary px-1 py-px text-[length:var(--pxd-font-micro)] font-bold leading-none text-primary-foreground tabular-nums"
                data-board-mod-filter-count
              >
                {{ modConditions.length }}
              </span>
            </Button>
            <Button
              :variant="isSearchVisible || keyword.trim().length > 0 ? 'default' : 'outline'"
              size="icon-sm"
              class="shrink-0"
              data-board-search-toggle
              :aria-expanded="isSearchVisible"
              :title="
                isSearchVisible
                  ? t('bookmark.search.closeTooltip')
                  : t('resultBoard.filter.keyword')
              "
              :aria-label="
                isSearchVisible
                  ? t('bookmark.search.closeTooltip')
                  : t('resultBoard.filter.keyword')
              "
              @click="toggleSearch"
            >
              <Search />
            </Button>
            <Button
              v-if="!isSellerMode"
              variant="outline"
              size="icon-sm"
              class="shrink-0"
              data-board-expand-toggle
              :disabled="!canToggleExpandAll"
              :aria-pressed="hasAnyExpanded"
              :title="hasAnyExpanded ? t('common.collapseAll') : t('common.expandAll')"
              :aria-label="hasAnyExpanded ? t('common.collapseAll') : t('common.expandAll')"
              @click="ws.expansion.toggleExpandAll"
            >
              <ChevronsDownUp v-if="hasAnyExpanded" />
              <ChevronsUpDown v-else />
            </Button>
            <Button
              v-if="showZeroResultReset"
              type="button"
              variant="outline"
              size="icon-sm"
              class="shrink-0"
              data-board-filter-reset
              :title="t('common.resetFilters')"
              :aria-label="t('common.resetFilters')"
              @click="resetAllFilters"
            >
              <RotateCcw />
            </Button>
          </div>
        </div>

        <div v-if="isSearchVisible" class="relative flex items-center">
          <Search
            class="pointer-events-none absolute left-[var(--input-padding-x-sm)] size-[var(--control-icon-sm,14px)] text-muted-foreground"
          />
          <Input
            ref="searchInput"
            v-model="keyword"
            size="sm"
            :placeholder="t('resultBoard.filter.keyword')"
            class="w-full pl-[calc(var(--input-padding-x-sm)+var(--control-icon-sm,14px)+var(--pxd-space-sm))] pr-[calc(var(--control-height-sm)+var(--pxd-space-xs))]"
            data-board-keyword
            @keydown.esc="runIfNotComposing($event, closeSearch, { stop: true, prevent: true })"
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

        <ResultBoardModFilterPanel
          v-model:query="modPickerQuery"
          v-model:quick-filter="modQuickFilter"
          :open="isModFilterOpen"
          :options="filteredModOptions"
          :all-option-count="modOptions.length"
          :option-by-key="modOptionByKey"
          :conditions="modConditions"
          @select="setModCondition"
          @toggle="toggleModOption"
          @remove="removeModCondition"
          @clear-all="clearModConditions"
          @close="closeModFilter"
        />

        <ResultBoardActiveFiltersBar
          v-model:instant-only="instantOnly"
          :price-range-text="priceRangeText"
          :price-currency="priceFilterModel.currency"
          :price-currency-code="priceFilterModel.currencyCode"
          :override-chip-text="overrideChipText"
          :selected-seller-account="selectedSellerAccount"
          :is-seller-mode="isSellerMode"
          :has-mixed-instant-buyout="hasMixedInstantBuyout"
          :has-sold-entries="hasSoldEntries"
          :hide-sold="hideSold"
          @clear-price="clearPriceRange"
          @clear-override="clearOverrideFilter"
          @clear-seller="ws.sellers.select(null)"
          @update:hide-sold="setHideSold"
        />

        <p
          v-if="!priceConversionSupported && entries.length > 0"
          class="m-0 text-[length:var(--pxd-font-micro)] text-muted-foreground"
          data-board-no-conversion
        >
          {{ t('resultBoard.conversionUnavailable') }}
        </p>
        <Button
          v-if="state.hiddenAccounts.size > 0"
          variant="link"
          size="sm"
          class="h-auto self-start p-0"
          data-board-show-hidden
          @click="ws.sellers.showAll"
        >
          {{ t('resultBoard.hidden.restore', { count: state.hiddenAccounts.size }) }}
        </Button>
      </div>
    </template>

    <template #scroll>
      <SidebarEmptyState
        v-if="entries.length === 0"
        :message="t('resultBoard.empty')"
        :hint="isLiveMode ? t('resultBoard.liveModeHint') : undefined"
        data-board-empty
      >
        <template #icon><LayoutList /></template>
      </SidebarEmptyState>

      <template v-else-if="!isSellerMode">
        <SidebarFilterEmptyState
          v-if="filteredEntries.length === 0"
          :message="t('resultBoard.noMatch')"
          :active-filters="activeBoardFilterLabels"
          :show-reset="activeBoardFilterLabels.length > 0"
          data-board-no-match
          @reset="resetAllFilters"
        />
        <ul
          v-else
          ref="itemsList"
          class="m-0 list-none overflow-hidden rounded-md border border-border bg-card p-0"
          data-board-items
        >
          <ResultBoardItemRow
            v-for="entry in filteredEntries"
            :key="entry.id"
            :entry="entry"
            :mark="state.marks[entry.id]"
            :expanded="ws.expansion.isExpanded(entry.id)"
            :pinned="ws.actions.isPinned(entry.id)"
            :travel-state="travelStates[entry.id]"
            :matched-mods="matchedModsById.get(entry.id) ?? EMPTY_MODS"
            :same-seller-count="sellerInstantCounts.get(entry.seller.account)"
            :can-find-similar="canFindSimilarById.get(entry.id) ?? false"
          />
        </ul>
      </template>

      <template v-else>
        <SidebarFilterEmptyState
          v-if="sellers.length === 0"
          :message="t('resultBoard.noSellerMatchWithThreshold', { count: itemMinSellerCount })"
          :active-filters="activeBoardFilterLabels"
          :action-label="isOnlySellerFilterActive ? t('resultBoard.empty.backToItems') : undefined"
          :show-reset="activeBoardFilterLabels.length > 0"
          data-board-no-seller-match
          @reset="resetAllFilters"
        >
          <template
            v-if="
              (canLoadMore && Boolean(state.searchId) && !loaderState.running) ||
              itemMinSellerCount > MIN_OFFICIAL_SELLER_COUNT
            "
            #extra-actions
          >
            <Button
              v-if="canLoadMore && Boolean(state.searchId) && !loaderState.running"
              type="button"
              variant="default"
              size="sm"
              data-board-empty-load-more
              @click="triggerLoad()"
            >
              {{ loadPresetLabel(loadPreset) }}
            </Button>
            <Button
              v-if="itemMinSellerCount > MIN_OFFICIAL_SELLER_COUNT"
              type="button"
              variant="outline"
              size="sm"
              class="tabular-nums"
              data-board-empty-lower-min
              @click="setSellerThreshold(MIN_OFFICIAL_SELLER_COUNT)"
            >
              {{ t('resultBoard.filter.minCountShort', { count: MIN_OFFICIAL_SELLER_COUNT }) }}
            </Button>
          </template>
        </SidebarFilterEmptyState>
        <ul
          v-else
          ref="sellersList"
          class="m-0 flex list-none flex-col gap-[var(--pxd-space-sm)] p-0"
          data-board-sellers
        >
          <ResultBoardSellerRow
            v-for="seller in sellers"
            :key="seller.account"
            :seller="seller"
            :marks="sellerMarksByAccount.get(seller.account) ?? EMPTY_RECORD"
            :picked-entries="sellerPickStateByAccount.get(seller.account)!.pickedEntries"
            :picked-total="sellerPickStateByAccount.get(seller.account)!.pickedTotal"
            :travel-states="sellerTravelStatesByAccount.get(seller.account) ?? EMPTY_RECORD"
            :expanded="ws.expansion.isSellerExpanded(seller.account)"
            @update:expanded="ws.expansion.toggleSellerExpanded(seller.account)"
          />
        </ul>
      </template>
    </template>
  </SidebarPane>
</template>

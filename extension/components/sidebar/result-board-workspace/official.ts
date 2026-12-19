import { computed, readonly, watch, type Ref, type ShallowRef } from 'vue';
import type {
  OfficialSecondaryPopoverView,
  OfficialSellerCountPopoverView,
  OfficialSellerStripView,
} from '@/components/result-board-overlay/quick-filter-overlay-context';
import type {
  QuickFilterKind,
  TravelStateMap,
} from '@/entrypoints/content/logic/result-board-runtime';
import {
  countActiveSecondaryFilters,
  hasAnySecondaryFilterInput,
  MIN_OFFICIAL_SELLER_COUNT,
  type BoardFilterState,
} from '@/utils/result-board/board-filter-store';
import {
  buildOfficialFilterSyncPayload,
  triggerBoardLoad,
  type BoardLoadPreset,
} from '@/utils/result-board/board-load-preset';
import type { LoaderState } from '@/utils/result-board/board-loader';
import { boardSearchKey, type BoardState } from '@/utils/result-board/board-session';
import type { PoeVersion } from '@/utils/trade-context';
import type { ResultBoardWorkspaceHost } from './host';
import type { BoardProjection } from './projection';

export interface OfficialCoordinatorInput {
  host: ResultBoardWorkspaceHost;
  version: PoeVersion;
  session: Readonly<Ref<BoardState>>;
  filters: Readonly<Ref<BoardFilterState>>;
  loader: Readonly<Ref<LoaderState>>;
  travelStates: Readonly<Ref<TravelStateMap>>;
  similarBatchActive: Readonly<Ref<boolean>>;
  /** 目前開啟的官方快速篩選面板（由 Workspace 持有，投影是否啟用也看它） */
  openPanel: ShallowRef<QuickFilterKind | null>;
  projection: BoardProjection;
  selectPreset: (preset: BoardLoadPreset) => void;
}

/**
 * 官方頁過濾協調：`officialFilterMode`（none／direct／sidebar-sync）唯一的狀態機、
 * 官方結果數列快速篩選面板與內嵌賣家帶的檢視，以及按鈕徽章狀態。
 */
export function createOfficialCoordinator(input: OfficialCoordinatorInput) {
  const {
    host,
    version,
    session,
    filters,
    loader,
    travelStates,
    similarBatchActive,
    openPanel,
    projection,
  } = input;
  const { board } = host;
  const store = board.filters;

  const mode = computed(() => filters.value.officialFilterMode);

  /** 賣家數量篩選目前是否生效（官方結果列依賣家分組隱藏、內嵌賣家帶顯示） */
  const sellerFilterActive = computed(
    () =>
      filters.value.officialFilterMode !== 'none' &&
      filters.value.itemMinSellerCount >= MIN_OFFICIAL_SELLER_COUNT,
  );

  /** 官方工具列徽章的二次篩選數量；面板關閉且未同步時投影短路，不需要計算 */
  const activeSecondaryCount = computed(() => {
    const current = filters.value;
    if (!hasAnySecondaryFilterInput(current)) return 0;
    const view = projection.view.value;
    if (!view) return 0;
    return countActiveSecondaryFilters(current, {
      conversionAvailable: view.conversionAvailable,
      hasMixedInstantBuyout: view.hasMixedInstantBuyout,
      hasSoldEntries: view.hasSoldEntries,
      overrideAvailable: view.availableOverrideMetrics.length > 0,
    });
  });

  function showPanel(kind: QuickFilterKind): boolean {
    if (similarBatchActive.value) {
      closePanel();
      return false;
    }
    openPanel.value = kind;
    if (kind === 'secondary') {
      projection.ensureModDictionary();
      void projection.ensureRates();
    }
    return true;
  }

  function closePanel(): void {
    openPanel.value = null;
  }

  /** 官方「同賣家」開關：開啟或關閉官方直接模式的賣家數量篩選 */
  function toggleSellerFilter(): void {
    if (similarBatchActive.value) return;
    closePanel();
    store.toggleOfficialSellerFilter();
  }

  /** 側邊欄「同步到官方結果」開關 */
  function toggleSidebarSync(): void {
    if (filters.value.officialFilterMode !== 'none') {
      store.setOfficialFilterMode('none');
      return;
    }
    if (!projection.view.value?.hasActiveFilters) return;
    store.setOfficialFilterMode('sidebar-sync');
  }

  watch(similarBatchActive, (active) => {
    if (active) closePanel();
  });

  // 唯一的官方過濾同步路徑：離開同步時清除一次，同步中隨投影與載入狀態更新橫條，
  // 篩選全數清空時自動退回 none（關鍵字仍在防抖輸入中則先等待）。
  watch(
    [
      mode,
      projection.view,
      () => session.value.ledger.entries.length,
      () => session.value.searchId,
      () => loader.value.running,
      () => filters.value.loadPreset,
      projection.canLoadMore,
      projection.listedCount,
      () => activeSecondaryCount.value > 0,
      sellerFilterActive,
      projection.hasPendingKeyword,
    ],
    (
      [currentMode, view, totalCount, searchId, running, preset, canLoadMore, listedCount],
      previous,
    ) => {
      if (currentMode === 'none') {
        if (previous === undefined || previous[0] !== 'none') board.syncOfficialFilter(null);
        return;
      }
      if (!view) return;
      if (!view.hasActiveFilters) {
        if (projection.hasPendingKeyword.value) return;
        store.setOfficialFilterMode('none');
        return;
      }
      board.syncOfficialFilter(
        buildOfficialFilterSyncPayload({
          matchedIds: view.matchedIds,
          totalCount,
          hasSecondary: activeSecondaryCount.value > 0,
          hasSeller: sellerFilterActive.value,
          running,
          canLoadMore,
          hasSearchId: Boolean(searchId),
          preset,
          listedCount,
          onReset: () => store.handleOfficialBannerReset(),
          onClearSecondary: () => store.resetSecondaryFilters(),
          onClearSeller: () => store.resetSellerFilter(),
          onLoad: () => triggerBoardLoad(board, preset),
          onStop: () => board.stopLoading(),
          onSelectPreset: input.selectPreset,
        }),
      );
    },
    { immediate: true, flush: 'post' },
  );

  watch(
    [
      openPanel,
      activeSecondaryCount,
      sellerFilterActive,
      () => filters.value.sellerThreshold,
      mode,
    ],
    ([panel, secondaryCount, sellerActive, threshold, currentMode]) => {
      board.updateQuickFilterButtons({
        openPanel: panel,
        secondaryActiveCount: currentMode !== 'none' ? secondaryCount : 0,
        sellerFilterActive: sellerActive,
        sellerThreshold: threshold,
      });
    },
    { immediate: true },
  );

  const matchingSellerCount = computed(() => {
    const view = projection.view.value;
    if (!view) return 0;
    const accounts = new Set<string>();
    for (const entry of view.filteredEntries) accounts.add(entry.seller.account);
    return accounts.size;
  });

  const secondaryView = computed<OfficialSecondaryPopoverView | null>(() => {
    if (openPanel.value !== 'secondary') return null;
    const view = projection.view.value;
    if (!view) return null;
    const current = filters.value;
    const price = projection.priceFilterModel.value;
    return {
      keyword: current.keyword,
      priceMin: current.priceMinText,
      priceMax: current.priceMaxText,
      instantOnly: current.instantOnly,
      hideSold: current.hideSold,
      conversionAvailable: view.conversionAvailable,
      hasMixedInstantBuyout: view.hasMixedInstantBuyout,
      hasSoldEntries: view.hasSoldEntries,
      primaryCurrency: price.currency,
      currencyCode: price.currencyCode,
      currencyOptions: price.options,
      modPickerQuery: current.modPickerQuery,
      modQuickFilter: current.modQuickFilter,
      modFilter: {
        conditions: current.modConditions,
        options: view.modOptions,
        filteredOptions: view.filteredModOptions,
        optionByKey: view.modOptionByKey,
      },
      matchedCount: view.filteredEntries.length,
      totalCount: session.value.ledger.entries.length,
      activeSecondaryCount: activeSecondaryCount.value,
    };
  });

  const sellerView = computed<OfficialSellerCountPopoverView | null>(() => {
    if (openPanel.value !== 'seller-count') return null;
    const view = projection.view.value;
    if (!view) return null;
    const active = sellerFilterActive.value;
    return {
      minCount: filters.value.sellerThreshold,
      active,
      sellerCount: active ? view.itemSellers.length : matchingSellerCount.value,
      matchedCount: active ? view.qualifyingSellerItemCount : view.filteredEntries.length,
      totalCount: session.value.ledger.entries.length,
    };
  });

  /** 內嵌賣家帶：賣家數量篩選生效且不在找相似合成批次中（ADR-0020）時顯示 */
  const sellerStripView = computed<OfficialSellerStripView | null>(() => {
    if (similarBatchActive.value || !sellerFilterActive.value) return null;
    const view = projection.view.value;
    if (!view) return null;
    const current = filters.value;
    const state = session.value;
    return {
      version,
      searchKey: boardSearchKey(state),
      minCount: current.itemMinSellerCount,
      sellers: view.itemSellers,
      selectedSellerAccount: view.selectedSellerAccount,
      matchedCount: view.filteredEntries.length,
      totalCount: state.ledger.entries.length,
      rates: projection.rates.value,
      conversionCurrency: projection.conversionCurrency.value,
      currencies: state.currencies,
      marks: state.marks,
      unpickedIds: current.unpickedIds,
      travelStates: travelStates.value,
      hiddenSellerCount: state.hiddenAccounts.size,
    };
  });

  return {
    mode,
    openPanel: readonly(openPanel),
    showPanel,
    closePanel,
    toggleSellerFilter,
    toggleSidebarSync,
    sellerFilterActive,
    secondaryView,
    sellerView,
    sellerStripView,
  };
}

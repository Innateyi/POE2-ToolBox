/**
 * Result Board Workspace：每個 Trade 頁面一份，位於 `ResultBoardRuntime` 之上，
 * 由側邊欄看板（`attachSidebar`／`detachSidebar`）與官方快速篩選／內嵌賣家帶共用。
 * 只訂閱一次 runtime 的四條狀態流，只跑一份投影；沒有任何介面需要時投影、匯率與字典完全短路。
 */
import {
  computed,
  effectScope,
  onScopeDispose,
  readonly,
  shallowReadonly,
  shallowRef,
  watch,
} from 'vue';
import { useBoardExpansion } from '@/components/sidebar/result-board/useBoardExpansion';
import {
  sliceRecordBySeller,
  useBoardSelection,
} from '@/components/sidebar/result-board/useBoardSelection';
import type {
  QuickFilterKind,
  TravelStateMap,
} from '@/entrypoints/content/logic/result-board-runtime';
import type { BoardSortMode, BoardViewProjection } from '@/utils/result-board/board-projection';
import { boardSearchKey } from '@/utils/result-board/board-session';
import type { PoeVersion } from '@/utils/trade-context';
import { createBoardActions } from './actions';
import type { ResultBoardWorkspaceHost } from './host';
import { createOfficialCoordinator } from './official';
import { createBoardPrefs } from './prefs';
import { createBoardProjection } from './projection';

export interface ResultBoardWorkspaceOptions {
  version: PoeVersion;
}

const EMPTY_TRAVEL_STATES: TravelStateMap = Object.freeze({});
const EMPTY_SELLERS: BoardViewProjection['sellers'] = [];
const EMPTY_ENTRIES: BoardViewProjection['filteredEntries'] = [];
const EMPTY_COUNTS: ReadonlyMap<string, number> = new Map();

export function createResultBoardWorkspace(
  host: ResultBoardWorkspaceHost,
  options: ResultBoardWorkspaceOptions,
) {
  const { version } = options;
  const { board, sources, similar } = host;
  const store = board.filters;
  const scope = effectScope(true);
  const cleanups: (() => void)[] = [];
  let disposed = false;

  const session = shallowRef(board.session.getState());
  const filters = shallowRef(store.getState());
  const loader = shallowRef(board.loader.getState());
  const travelStates = shallowRef(board.getTravelStates());
  const similarBatchActive = shallowRef(similar.isBatchActive());
  const pinnedIds = shallowRef<ReadonlySet<string>>(new Set());
  const isLiveMode = shallowRef(sources.readPageMode() === 'live');
  const sidebarCount = shallowRef(0);
  const sortMode = shallowRef<BoardSortMode>('official');

  cleanups.push(
    board.session.subscribe((next) => {
      session.value = next;
    }),
    store.subscribe((next) => {
      filters.value = next;
    }),
    board.loader.subscribe((next) => {
      loader.value = next;
    }),
    board.subscribeTravelStates((next) => {
      travelStates.value = next;
    }),
    similar.subscribeBatchActive((active) => {
      similarBatchActive.value = active;
    }),
  );

  const built = scope.run(() => {
    const sidebarAttached = computed(() => sidebarCount.value > 0);
    const openPanel = shallowRef<QuickFilterKind | null>(null);

    const projection = createBoardProjection({
      host,
      version,
      session,
      filters,
      loader,
      sortMode,
      active: () =>
        sidebarAttached.value ||
        openPanel.value !== null ||
        filters.value.officialFilterMode !== 'none',
    });

    const prefs = createBoardPrefs({ host, filters, isDisposed: () => disposed });

    const official = createOfficialCoordinator({
      host,
      version,
      session,
      filters,
      loader,
      travelStates,
      similarBatchActive,
      openPanel,
      projection,
      selectPreset: prefs.selectPreset,
    });

    const view = projection.view;
    const sellers = computed(() => view.value?.sellers ?? EMPTY_SELLERS);
    const filteredEntries = computed(() => view.value?.filteredEntries ?? EMPTY_ENTRIES);
    const sellerInstantCounts = computed(() => view.value?.sellerInstantCounts ?? EMPTY_COUNTS);
    /** 經投影校驗後的有效鎖定賣家（賣家被隱藏或篩掉時自動收斂為 null） */
    const selectedSellerAccount = computed(() => view.value?.selectedSellerAccount ?? null);

    const selection = useBoardSelection({
      version,
      sellers,
      marks: () => session.value.marks,
      rates: projection.rates,
      unpickedIds: () => filters.value.unpickedIds,
      togglePickedId: (id) => store.togglePickedId(id),
      togglePickedIds: (ids) => store.togglePickedIds(ids),
      clearUnpickedIds: () => store.clearUnpickedIds(),
    });

    const expansion = useBoardExpansion({
      filteredEntries,
      captureCardSnapshot: (id) => board.captureCardSnapshot(id, version, projection.resolveLeague),
    });

    const actions = createBoardActions({
      host,
      version,
      session,
      filters,
      isPicked: selection.isPicked,
      sellerInstantCount: (account) => sellerInstantCounts.value.get(account) ?? 0,
      expandSeller: expansion.expandSeller,
    });

    const sellerTravelStatesByAccount = computed<ReadonlyMap<string, TravelStateMap>>((previous) =>
      sliceRecordBySeller(sellers.value, travelStates.value, previous, EMPTY_TRAVEL_STATES),
    );

    // 官方頁鎖定單一賣家時自動展開該賣家卡片，讓側邊欄打開即可見分頁與勾選
    watch(
      selectedSellerAccount,
      (account) => {
        if (account) expansion.expandSeller(account);
      },
      { immediate: true },
    );

    // 共用篩選條件的跨搜尋重設由 ResultBoardRuntime 負責；這裡重設各介面的暫時狀態
    const searchKey = computed(() => boardSearchKey(session.value));
    watch(searchKey, () => {
      selection.resetSelection();
      expansion.resetExpansion();
      official.closePanel();
      isLiveMode.value = sources.readPageMode() === 'live';
    });

    watch(
      () => view.value?.sortModes,
      (modes) => {
        if (modes && !modes.includes(sortMode.value)) sortMode.value = 'official';
      },
    );

    // 有介面顯示價格時才載入匯率（ensureRates 對同一聯盟只會請求一次）
    watch(
      [
        sidebarAttached,
        () => official.openPanel.value === 'secondary',
        () => official.sellerStripView.value !== null,
        () => filters.value.priceMinText !== '' || filters.value.priceMaxText !== '',
        () => session.value.ledger.entries.length,
        searchKey,
      ],
      ([sidebar, secondaryOpen, stripVisible, hasPriceBound, entryCount]) => {
        if (sidebar || (entryCount > 0 && (secondaryOpen || stripVisible || hasPriceBound))) {
          void projection.ensureRates();
        }
      },
      { immediate: true },
    );

    let stopPinned: (() => void) | undefined;
    onScopeDispose(() => stopPinned?.());

    function attachSidebar(): void {
      sidebarCount.value += 1;
      if (sidebarCount.value > 1) return;
      // 釘選狀態只在側邊欄顯示，沒打開時不監聽儲存變更
      stopPinned = sources.subscribePinnedIds((ids) => {
        pinnedIds.value = ids;
      });
      prefs.onSidebarAttached(true);
    }

    /** 側邊欄關閉：同步模式下解除鎖定賣家並退回 none（官方過濾只清除一次） */
    function detachSidebar(): void {
      if (sidebarCount.value === 0) return;
      sidebarCount.value -= 1;
      if (sidebarCount.value > 0) return;
      stopPinned?.();
      stopPinned = undefined;
      pinnedIds.value = new Set();
      prefs.onSidebarAttached(false);
      // 側邊欄重新打開時與以往一樣從官方排序、全部收合開始
      sortMode.value = 'official';
      expansion.resetExpansion();
      if (filters.value.officialFilterMode === 'sidebar-sync') {
        store.selectSellerAccount(null);
        store.setOfficialFilterMode('none');
      }
    }

    return {
      sidebarAttached,
      projection,
      prefs,
      official,
      view,
      sellers,
      filteredEntries,
      sellerInstantCounts,
      selectedSellerAccount,
      selection,
      expansion,
      actions,
      sellerTravelStatesByAccount,
      attachSidebar,
      detachSidebar,
    };
  })!;

  const { projection, prefs, official, selection, expansion, actions } = built;

  return {
    version,
    /** runtime 狀態流的唯讀快照 */
    state: {
      session: shallowReadonly(session),
      filters: shallowReadonly(filters),
      loader: shallowReadonly(loader),
      travelStates: shallowReadonly(travelStates),
      isLiveMode: readonly(isLiveMode),
      rates: projection.rates,
      conversionCurrency: projection.conversionCurrency,
    },
    surfaces: {
      attachSidebar: built.attachSidebar,
      detachSidebar: built.detachSidebar,
    },
    /** 篩選條件寫入一律經由 runtime 的 filter store（附來源 `sidebar`／`official`） */
    filters: {
      store,
      sellerFilterActive: official.sellerFilterActive,
    },
    projection: {
      view: projection.view,
      sortMode: readonly(sortMode),
      setSortMode(mode: BoardSortMode): void {
        sortMode.value = mode;
      },
      priceFilterModel: projection.priceFilterModel,
      overrideSummary: projection.overrideSummary,
      overrideTargetText: projection.overrideTargetText,
      matchedModsById: projection.matchedModsById,
      ensureModDictionary: projection.ensureModDictionary,
    },
    official: {
      mode: official.mode,
      toggleSidebarSync: official.toggleSidebarSync,
      openPanel: official.openPanel,
      showPanel: official.showPanel,
      closePanel: official.closePanel,
      toggleSellerFilter: official.toggleSellerFilter,
      similarBatchActive: shallowReadonly(similarBatchActive),
      secondaryView: official.secondaryView,
      sellerView: official.sellerView,
      sellerStripView: official.sellerStripView,
    },
    sellers: {
      list: built.sellers,
      selectedAccount: built.selectedSellerAccount,
      instantCounts: built.sellerInstantCounts,
      travelStatesByAccount: built.sellerTravelStatesByAccount,
      pickStateByAccount: selection.sellerPickStateByAccount,
      marksByAccount: selection.sellerMarksByAccount,
      select: (account: string | null) => store.selectSellerAccount(account),
      hide: actions.hideSeller,
      showAll: actions.showAllSellers,
      focus: actions.focusSeller,
      travel: actions.travelSeller,
    },
    selection: {
      isPicked: selection.isPicked,
      togglePicked: selection.togglePicked,
      toggleGroupPicked: selection.toggleGroupPicked,
      stashRegexForEntries: selection.stashRegexForEntries,
      stashCopy: actions.stashCopy,
    },
    expansion,
    loading: {
      canLoadMore: projection.canLoadMore,
      listedCount: projection.listedCount,
      selectPreset: prefs.selectPreset,
      loadNext: () => board.loadNext(),
      loadBatches: (batches: number) => board.loadBatches(batches),
      loadAll: () => board.loadAll(),
      stop: () => board.stopLoading(),
    },
    prefs: {
      searchVisible: prefs.searchVisible,
      setSearchVisible: prefs.setSearchVisible,
      setHideSold: prefs.setHideSold,
    },
    actions: {
      locate: actions.locate,
      pin: actions.pin,
      travel: actions.travel,
      travelEntries: actions.travelEntries,
      isPinned: (id: string) => pinnedIds.value.has(id),
      canFindSimilar: actions.canFindSimilar,
      openSimilar: actions.openSimilar,
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      scope.stop();
      cleanups.forEach((cleanup) => cleanup());
      cleanups.length = 0;
    },
  };
}

export type ResultBoardWorkspace = ReturnType<typeof createResultBoardWorkspace>;

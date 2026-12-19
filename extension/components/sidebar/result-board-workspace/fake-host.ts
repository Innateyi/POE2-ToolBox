import type {
  OfficialFilterSync,
  QuickFilterButtonStatus,
  TravelOutcome,
  TravelStateMap,
} from '@/entrypoints/content/logic/result-board-runtime';
import type { I18nKey } from '@/utils/i18n';
import type { PinnedItemSnapshot } from '@/utils/pinned-items';
import type { CurrencyRateSnapshot } from '@/utils/price-comparison';
import { ResultBoardFilterStore } from '@/utils/result-board/board-filter-store';
import { ResultBoardLoader } from '@/utils/result-board/board-loader';
import { boardSearchKey, ResultBoardSession } from '@/utils/result-board/board-session';
import { createRuneOverrideRuntime, type RuneOverrideRuntime } from '@/utils/rune-override-runtime';
import { createFakeRuneOverrideHost } from '@/utils/rune-override-runtime/fake-host';
import type { PoeVersion } from '@/utils/trade-context';
import type { TradePageMode } from '@/utils/trade-page-mode';
import { TradeResultCache, type TradeResultEntry } from '@/utils/trade-result-cache';
import type {
  ResultBoardPort,
  ResultBoardPrefKey,
  ResultBoardToastTone,
  ResultBoardWorkspaceHost,
} from './host';

export interface FakeResultBoardWorkspaceHostState {
  /** 已儲存的偏好（`loadPrefs` 讀這份；`savePref` 寫回） */
  storedPrefs: Partial<Record<ResultBoardPrefKey, unknown>>;
  /** 設為 true 時 `loadPrefs` 保持等待，直到呼叫 `resolvePrefs()` */
  deferPrefs: boolean;
  savedPrefs: Array<{ key: ResultBoardPrefKey; value: unknown }>;
  toasts: Array<{
    message: I18nKey;
    tone: ResultBoardToastTone;
    params?: Record<string, string | number>;
  }>;
  clipboard: string[];
  /** 設為 true 時剪貼簿寫入被拒絕 */
  clipboardRejects: boolean;
  rates: CurrencyRateSnapshot | undefined;
  rateRequests: Array<{ version: PoeVersion; league: string }>;
  dictionaryLoads: PoeVersion[];
  urlLeague: string | undefined;
  pageMode: TradePageMode;
  pinnedSubscriptions: number;
  similarBatchActive: boolean;
  similarOpened: Array<{ item: unknown; anchor: Element }>;
  officialSyncs: Array<OfficialFilterSync | null>;
  quickFilterButtons: QuickFilterButtonStatus[];
  locateResult: boolean;
  located: string[];
  pinResult: boolean;
  pinned: string[];
  travelOutcome: TravelOutcome;
  /** 前往時是否先觸發「連結過期、重新整理中」回呼 */
  travelRefreshes: boolean;
  travelled: string[];
  loads: Array<'next' | 'all' | { batches: number } | 'stop'>;
  complete: boolean;
  snapshots: string[];
}

export interface FakeResultBoardWorkspaceHost extends ResultBoardWorkspaceHost {
  readonly state: FakeResultBoardWorkspaceHostState;
  readonly cache: TradeResultCache;
  /** 模擬官方 search + fetch：寫入快取並讓看板接手這次搜尋 */
  ingest(entries: readonly TradeResultEntry[], searchId?: string): void;
  resolvePrefs(): void;
  setPinnedIds(ids: readonly string[]): void;
  setSimilarBatchActive(active: boolean): void;
  setTravelStates(states: TravelStateMap): void;
}

/**
 * In-memory fake adapter：Result Board Workspace 測試用，不碰 DOM、Shadow DOM、Chrome 或模組 mock。
 * 看板狀態沿用真正的 `ResultBoardSession`／`ResultBoardFilterStore`／`ResultBoardLoader`，
 * 官方頁動作（過濾橫條、定位、前往藏身處…）只記錄呼叫。
 */
export function createFakeResultBoardWorkspaceHost(
  overrides: Partial<FakeResultBoardWorkspaceHostState> = {},
  options: { version?: PoeVersion } = {},
): FakeResultBoardWorkspaceHost {
  const state: FakeResultBoardWorkspaceHostState = {
    storedPrefs: {},
    deferPrefs: false,
    savedPrefs: [],
    toasts: [],
    clipboard: [],
    clipboardRejects: false,
    rates: { primary: 'chaos', rates: { chaos: 1, divine: 200 } } as CurrencyRateSnapshot,
    rateRequests: [],
    dictionaryLoads: [],
    urlLeague: 'Standard',
    pageMode: 'search',
    pinnedSubscriptions: 0,
    similarBatchActive: false,
    similarOpened: [],
    officialSyncs: [],
    quickFilterButtons: [],
    locateResult: true,
    located: [],
    pinResult: true,
    pinned: [],
    travelOutcome: 'travelled',
    travelRefreshes: false,
    travelled: [],
    loads: [],
    complete: false,
    snapshots: [],
    ...overrides,
  };

  const cache = new TradeResultCache();
  const session = new ResultBoardSession((searchId) => cache.entriesForSearch(searchId));
  const filters = new ResultBoardFilterStore();
  const loader = new ResultBoardLoader({
    clickLoadMore: () => false,
    waitForBatch: async () => ({ kind: 'timeout' }),
    pause: async () => {},
    isComplete: () => state.complete,
    currentSearchId: () => session.getState().searchId,
  });

  let travelStates: TravelStateMap = {};
  const travelListeners = new Set<(states: TravelStateMap) => void>();
  const pinnedListeners = new Set<(ids: ReadonlySet<string>) => void>();
  const similarListeners = new Set<(active: boolean) => void>();
  const prefsGate = Promise.withResolvers<void>();
  if (!state.deferPrefs) prefsGate.resolve();

  // 與 ResultBoardRuntime 相同：換搜尋時由看板接線單一負責重設暫時篩選並清掉官方過濾
  let observed = boardSearchKey(session.getState());
  session.subscribe((next) => {
    const key = boardSearchKey(next);
    if (key === observed) return;
    observed = key;
    loader.reset();
    filters.resetForNewSearch();
    state.officialSyncs.push(null);
  });

  const board: ResultBoardPort = {
    session,
    filters,
    loader,
    getTravelStates: () => travelStates,
    subscribeTravelStates(listener) {
      travelListeners.add(listener);
      return () => travelListeners.delete(listener);
    },
    async travel(id, onRefreshing, onConfirmed) {
      state.travelled.push(id);
      if (state.travelRefreshes) onRefreshing?.();
      if (state.travelOutcome === 'travelled') onConfirmed?.();
      return state.travelOutcome;
    },
    locate(id) {
      state.located.push(id);
      return state.locateResult;
    },
    pin(id) {
      state.pinned.push(id);
      return state.pinResult;
    },
    hideSeller: (account) => session.hideSeller(account),
    showAllSellers: () => session.showAllSellers(),
    syncOfficialFilter(filter) {
      state.officialSyncs.push(filter);
    },
    updateQuickFilterButtons(status) {
      state.quickFilterButtons.push(status);
    },
    readEntryItem: (id) => cache.get(id)?.item,
    readEntrySearchLines: () => [],
    readEntryLeague: (id) => cache.get(id)?.league,
    captureCardSnapshot(id): PinnedItemSnapshot | undefined {
      state.snapshots.push(id);
      return undefined;
    },
    isComplete: () => state.complete,
    loadNext: () => void state.loads.push('next'),
    loadBatches: (batches) => void state.loads.push({ batches }),
    loadAll: () => void state.loads.push('all'),
    stopLoading: () => void state.loads.push('stop'),
  };

  let runeOverride: RuneOverrideRuntime | undefined;

  return {
    state,
    cache,
    board,
    storage: {
      async loadPrefs() {
        await prefsGate.promise;
        return { ...state.storedPrefs };
      },
      savePref(key, value) {
        state.savedPrefs.push({ key, value });
        state.storedPrefs[key] = value;
      },
    },
    feedback: {
      toast(message, tone, params) {
        state.toasts.push(params ? { message, tone, params } : { message, tone });
      },
      async writeClipboard(text) {
        if (state.clipboardRejects) throw new Error('clipboard rejected');
        state.clipboard.push(text);
      },
    },
    sources: {
      async loadRates(version, league) {
        state.rateRequests.push({ version, league });
        return state.rates;
      },
      async loadDictionaries(version) {
        state.dictionaryLoads.push(version);
      },
      readUrlLeague: () => state.urlLeague,
      readPageMode: () => state.pageMode,
      subscribePinnedIds(listener) {
        state.pinnedSubscriptions += 1;
        pinnedListeners.add(listener);
        return () => {
          state.pinnedSubscriptions -= 1;
          pinnedListeners.delete(listener);
        };
      },
      runeOverride: () =>
        (runeOverride ??= createRuneOverrideRuntime({
          version: options.version ?? 'poe1',
          host: createFakeRuneOverrideHost(),
        })),
    },
    similar: {
      isBatchActive: () => state.similarBatchActive,
      subscribeBatchActive(listener) {
        similarListeners.add(listener);
        return () => similarListeners.delete(listener);
      },
      canOpen: (item) => item !== undefined,
      open(item, anchor) {
        state.similarOpened.push({ item, anchor });
      },
    },
    ingest(entries, searchId = 'search-1') {
      session.setSummary({
        searchId,
        resultCount: entries.length,
        total: entries.length,
        inexact: false,
      });
      for (const entry of entries) {
        cache.ingestResult(
          { ...entry, sourceSearchId: searchId },
          { sourceSearchId: searchId, league: state.urlLeague },
        );
      }
      session.observeFetch(searchId);
    },
    resolvePrefs: () => prefsGate.resolve(),
    setPinnedIds(ids) {
      const set = new Set(ids);
      pinnedListeners.forEach((listener) => listener(set));
    },
    setSimilarBatchActive(active) {
      if (state.similarBatchActive === active) return;
      state.similarBatchActive = active;
      similarListeners.forEach((listener) => listener(active));
    },
    setTravelStates(next) {
      travelStates = next;
      travelListeners.forEach((listener) => listener(next));
    },
  };
}

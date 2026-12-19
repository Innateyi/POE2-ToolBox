/**
 * 官方結果頁的結果排序與 PoE 2 符文覆寫（Rune Override）協調模組（ADR-0027）。
 *
 * 由 `ResultEnhancementHost` 以單向方式驅動：每批結果、每次匯率更新、偏好變更、新搜尋與找相似暫停
 * 各只有一個進入點。模組內一次擁有搜尋狀態（原始順序、試算結果、存在性），並據此同步：
 * - 行內符文覆寫數值與懸停拆解卡（`result-item-normalizer-inline.ts`）
 * - 工具列與下拉選單（`result-sort-toolbar.ts`，符文覆寫部分由 `result-override-toolbar.ts` 投影）
 * - 「擴充排序中」橫條（`result-sort-banner.ts`）
 * - LIS 最小 DOM 重排與 MutationObserver 重入守衛（`result-row-reorder.ts`）
 *
 * 價格換算（`ResultPricePresenterAdapter`）是獨立的對等模組：本模組只透過 {@link SortPriceSource}
 * 讀取主要價格，匯率快照則由宿主主動推入。
 */
import { listenPoeEvent } from '@/utils/event-contracts';
import { t } from '@/utils/i18n';
import {
  computeRuneOverridePresence,
  evaluateRuneOverrideBatch,
  type RuneOverrideBatchEvaluation,
  type RuneOverrideEntryInput,
  type RuneOverrideEvaluation,
  type RuneOverrideMetricKey,
  type RuneOverridePresence,
} from '@/utils/poe2-item-normalizer';
import {
  isSameCurrencyRateSnapshot,
  type CurrencyRateSnapshot,
  type ListingPrice,
} from '@/utils/price-comparison';
import {
  getPageRuneOverrideRuntime,
  type RuneOverrideRuntime,
} from '@/utils/rune-override-runtime';
import type { PoeVersion } from '@/utils/trade-context';
import type { TradeResultCache } from '@/utils/trade-result-cache';
import { TRADE_RESULTS_SELECTOR } from '@/utils/trade-results-root';
import type { ResultFetchBatch } from './result-enhancement-host-port';
import {
  ensureResultEnhancementStyle,
  removeResultEnhancementStyle,
} from './result-enhancement-styles';
import { removeResultHoverCard } from './result-hover-card';
import { renderInlinePopupOverrides } from './result-item-normalizer-inline';
import { collectResultRows, resolveMappedRowId, resolveRowId } from './result-left-actions';
import {
  buildOverrideToolbarSpecs,
  getOverrideHiddenSortModes,
  getOverrideTargetSummary,
  projectOverrideToolbarStates,
  type OverrideToolbarView,
} from './result-override-toolbar';
import { ResultRowMover } from './result-row-reorder';
import { BANNER_SORT_SVG, removeSortBanner, upsertSortBanner } from './result-sort-banner';
import {
  formatSortOptionDisplay,
  getSortModeOptions,
  isPriceDependentSortMode,
  isPurePriceSortMode,
  isStatDependentSortMode,
  PRICE_DEPENDENT_SORT_MODES,
  toSortMenuOption,
  type SortMode,
  type SortPriceSource,
} from './result-sort-modes';
import {
  closeOpenPopovers,
  mountOrUpdateSortToolbar,
  removeSortToolbar,
  syncSortToolbarStates,
  syncToolbarCompactLabels,
  type ToolbarDropdownSpec,
  type ToolbarDropdownState,
} from './result-sort-toolbar';

const MISSING_ORIGINAL_INDEX = Number.MAX_SAFE_INTEGER;

/** 官方結果列上可點擊排序的欄位（詞綴、報價、物品等級等），點下去官方會帶新的 sort 重新查詢 */
const OFFICIAL_SORT_FIELD_SELECTOR = `${TRADE_RESULTS_SELECTOR} .row .s[data-field]`;

/** 符文覆寫注入在結果列上的元素（行內數值、鎖定標記、舊版徽章與自訂附加區塊） */
const INJECTED_OVERRIDE_SELECTOR =
  '.poexd-inline-override, .poexd-inline-lock, .poexd-additional, .poexd-left-badges, .poexd-stat-badges, .poexd-custom-additional';

const EMPTY_PRESENCE: RuneOverridePresence = computeRuneOverridePresence([]);

export interface ResultOrderingCoordinatorOptions {
  readonly version: PoeVersion;
  readonly doc: Document;
  readonly cache: TradeResultCache;
  readonly priceSource: SortPriceSource;
  /** PoE 2 符文覆寫執行期；省略時使用分頁共用的執行期（PoE 1 不建立） */
  readonly runtime?: RuneOverrideRuntime;
}

export interface ResultOrderingPreferences {
  /** `enableItemNormalizer`：是否在官方結果列顯示符文覆寫數值與相關排序（僅 PoE 2） */
  readonly itemNormalizer: boolean;
}

function toEntryInput(entry: unknown): RuneOverrideEntryInput | undefined {
  if (!entry || typeof entry !== 'object') return undefined;
  const { id, item, listing } = entry as { id?: unknown; item?: unknown; listing?: unknown };
  if (typeof id !== 'string' || !item) return undefined;
  const price = (listing as { price?: { amount?: unknown; currency?: unknown } } | undefined)
    ?.price;
  const listingPrice: ListingPrice | undefined =
    price && typeof price.amount === 'number' && typeof price.currency === 'string'
      ? { amount: price.amount, currency: price.currency }
      : undefined;
  return { id, item, listingPrice };
}

/** 數值比較；undefined（未定價、無法換算或無指標）一律排在最後 */
function compareOptionalNumbers(
  a: number | undefined,
  b: number | undefined,
  direction: 'asc' | 'desc',
): number {
  if (a === undefined && b === undefined) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  return direction === 'asc' ? a - b : b - a;
}

export class ResultOrderingCoordinator {
  private readonly version: PoeVersion;
  private readonly doc: Document;
  private readonly cache: TradeResultCache;
  private readonly priceSource: SortPriceSource;
  private readonly runtime?: RuneOverrideRuntime;
  private readonly mover = new ResultRowMover();
  private readonly disposers: (() => void)[] = [];
  private globalListenersCleanup: (() => void) | null = null;

  private disposed = false;
  private normalizerEnabled = true;
  private scopeActive = true;
  private paused = false;
  private rates?: CurrencyRateSnapshot;

  // 目前搜尋的狀態：官方原始順序與符文覆寫試算一起建立、一起重設
  private activeSearchId?: string;
  private originalOrder: string[] = [];
  private hasReorderedDom = false;
  private hasFetchedBatch = false;
  private evaluations: ReadonlyMap<string, RuneOverrideEvaluation> = new Map();
  private presence: RuneOverridePresence = EMPTY_PRESENCE;
  private sortMode: SortMode = 'default';

  constructor(options: ResultOrderingCoordinatorOptions) {
    this.version = options.version;
    this.doc = options.doc;
    this.cache = options.cache;
    this.priceSource = options.priceSource;
    if (this.version !== 'poe2') return;

    const runtime = options.runtime ?? getPageRuneOverrideRuntime('poe2');
    this.runtime = runtime;
    // 選擇或規格表／交易所對照更新時重算目前搜尋（同一分頁內與看板、釘選共用同一份執行期）；
    // 結果頁的模組開關由宿主透過 applyPreferences 推入，只有開關變動時不必重算
    let previous = runtime.getState();
    this.disposers.push(
      runtime.subscribe((state) => {
        const enabledOnly =
          state.selection === previous.selection &&
          state.socketables === previous.socketables &&
          state.currencyExchangeIds === previous.currencyExchangeIds;
        previous = state;
        if (enabledOnly || this.disposed) return;
        this.reevaluateActiveSearch();
        this.render();
      }),
    );
    runtime.activate();
  }

  /** DOM 重排進行中；宿主的 MutationObserver 應略過這段期間的變動 */
  get isReordering(): boolean {
    return this.mover.isReordering;
  }

  isRecentlyMovedRow(node: Node): boolean {
    return this.mover.isRecentlyMovedRow(node);
  }

  /** 新的一批官方結果：併入目前搜尋，以已快取的匯率試算並同步一次畫面 */
  onFetchBatch(batch: ResultFetchBatch, rates?: CurrencyRateSnapshot): void {
    if (!this.scopeActive) return;
    this.rates = rates;
    if (batch.isNewSearch || batch.searchId !== this.activeSearchId) {
      this.resetSearch(batch.searchId, true);
    }

    for (const res of batch.results) {
      const id = (res as { id?: unknown } | null)?.id;
      if (typeof id === 'string' && !this.originalOrder.includes(id)) this.originalOrder.push(id);
    }

    if (this.runtime) {
      this.hasFetchedBatch = true;
      const evaluated = this.evaluate(batch.results);
      if (this.evaluations.size === 0) {
        this.setEvaluations(evaluated.byId, evaluated.presence);
      } else {
        const merged = new Map(this.evaluations);
        for (const [id, evaluation] of evaluated.byId) merged.set(id, evaluation);
        this.setEvaluations(merged);
      }
    }
    this.render();
  }

  /** 匯率快照變了（宿主只在真的不同時呼叫）：重算補裝成本與性價比後同步一次畫面 */
  onRatesUpdated(rates?: CurrencyRateSnapshot): void {
    this.rates = rates;
    if (!this.scopeActive) return;
    if (this.evaluations.size > 0) this.reevaluateActiveSearch();
    this.render();
  }

  /**
   * 偏好或顯示語系變更：一次決定是否啟用、把失去依據的排序退回官方順序，並重繪工具列、橫條與行內數值。
   * `rates` 為宿主目前快取的匯率快照。
   */
  applyPreferences(preferences: ResultOrderingPreferences, rates?: CurrencyRateSnapshot): void {
    if (this.disposed) return;
    this.normalizerEnabled = preferences.itemNormalizer;
    const ratesChanged = !isSameCurrencyRateSnapshot(this.rates, rates);
    this.rates = rates;
    if (!this.isStatsActive()) this.removeInjectedElements();
    else if (ratesChanged && this.evaluations.size > 0) this.reevaluateActiveSearch();
    if (!this.paused) this.restoreIfSortLostBacking();
    this.render();
  }

  /** 真正的新一次 `/api/trade/search` 回應（即使與前一次同 searchId）：官方順序與試算一起重設 */
  handleNewSearch(searchId: string): void {
    if (!this.scopeActive) return;
    this.resetSearch(searchId, searchId !== this.activeSearchId);
  }

  onScopeActiveChange(active: boolean): void {
    if (active === this.scopeActive) return;
    if (!active) this.restoreOriginalOrderAndRemoveToolbar();
    this.scopeActive = active;
    if (!active) this.resetSearch(undefined, false);
  }

  /**
   * 顯示找相似的合成批次時暫停官方結果排序，避免 DOM 搬移覆蓋找相似的順序（ADR-0020）；
   * 保留使用者原本選定的排序模式與原始順序，切回使用者搜尋時自動恢復。
   */
  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    if (paused) {
      closeOpenPopovers(this.doc);
      removeSortToolbar(this.doc);
      return;
    }
    this.restoreIfSortLostBacking();
    this.render();
  }

  /** 宿主發現新的結果容器或列：補上行內數值並同步排序 */
  apply(container: Element): void {
    this.applyRows(collectResultRows(container));
  }

  applyBatch(rows: Element[]): void {
    if (rows.length > 0) this.applyRows(rows);
  }

  cleanup(): void {
    if (this.disposed) return;
    this.restoreOriginalOrderAndRemoveToolbar();
    this.disposed = true;
    for (const dispose of this.disposers.splice(0)) dispose();
    this.unregisterGlobalListeners();
    this.resetSearch(undefined, false);
    this.mover.reset(this.doc.querySelector(TRADE_RESULTS_SELECTOR));
    removeResultEnhancementStyle('sort-controls', this.doc);
    removeResultEnhancementStyle('item-normalizer', this.doc);
    removeResultEnhancementStyle('hover-card', this.doc);
  }

  private isStatsActive(): boolean {
    return Boolean(this.runtime) && !this.disposed && this.normalizerEnabled && this.scopeActive;
  }

  private isSortActive(): boolean {
    if (this.disposed || !this.scopeActive || this.paused) return false;
    return this.isStatsActive() || this.priceSource.isPriceAvailable();
  }

  /** 排序模式是否有依據：價格排序需要匯率換算，符文覆寫指標需要試算 */
  private canSortBy(mode: SortMode): boolean {
    if (isPriceDependentSortMode(mode) && !this.priceSource.isPriceAvailable()) return false;
    if (isStatDependentSortMode(mode) && !this.isStatsActive()) return false;
    return true;
  }

  /** 目前排序模式的選單項目（找不到時退回第一項 default） */
  private currentSortOption(hasStats: boolean) {
    const options = getSortModeOptions(hasStats);
    return { options, current: options.find((o) => o.key === this.sortMode) ?? options[0] };
  }

  private resetSearch(searchId: string | undefined, removeToolbar: boolean): void {
    this.activeSearchId = searchId;
    this.originalOrder = [];
    this.hasReorderedDom = false;
    this.hasFetchedBatch = false;
    this.setEvaluations(new Map());
    this.removeInjectedElements();
    if (removeToolbar) removeSortToolbar(this.doc);
  }

  /** `presence` 已由批次試算算好時直接沿用，否則依合併後的全部試算重算一次 */
  private setEvaluations(
    evaluations: ReadonlyMap<string, RuneOverrideEvaluation>,
    presence?: RuneOverridePresence,
  ): void {
    this.evaluations = evaluations;
    this.presence =
      evaluations.size === 0
        ? EMPTY_PRESENCE
        : (presence ??
          computeRuneOverridePresence(Array.from(evaluations.values(), (e) => e.stats)));
  }

  private evaluate(entries: Iterable<unknown>): RuneOverrideBatchEvaluation {
    if (!this.runtime) return { byId: new Map(), presence: EMPTY_PRESENCE };
    const state = this.runtime.getState();
    const inputs: RuneOverrideEntryInput[] = [];
    for (const entry of entries) {
      const input = toEntryInput(entry);
      if (input) inputs.push(input);
    }
    return evaluateRuneOverrideBatch(inputs, state.selection, {
      socketables: state.socketables,
      currencyExchangeIds: state.currencyExchangeIds,
      rates: this.rates,
    });
  }

  private reevaluateActiveSearch(): void {
    if (!this.runtime || !this.activeSearchId) return;
    const evaluated = this.evaluate(this.cache.entriesForSearch(this.activeSearchId));
    this.setEvaluations(evaluated.byId, evaluated.presence);
  }

  private applyRows(rows: Element[]): void {
    if (!this.scopeActive) {
      this.removeInjectedElements();
      removeSortToolbar(this.doc);
      return;
    }
    if (this.isReordering) return;
    this.renderOverrides(rows);
    this.syncOrdering(this.doc.querySelector(TRADE_RESULTS_SELECTOR));
  }

  /** 一次完整同步：所有結果列的行內數值、工具列、DOM 順序與橫條 */
  private render(): void {
    if (this.isReordering) return;
    const root = this.doc.querySelector(TRADE_RESULTS_SELECTOR);
    if (root) this.renderOverrides(collectResultRows(root));
    this.syncOrdering(root);
  }

  private renderOverrides(rows: readonly Element[]): void {
    if (!this.isStatsActive()) return;
    for (const row of rows) {
      const resultId = resolveMappedRowId(row, this.evaluations);
      const stats = resultId ? this.evaluations.get(resultId)?.stats : undefined;
      if (!stats) continue;
      row.querySelector('.poexd-left-badges')?.remove();
      row.querySelector('.poexd-stat-badges')?.remove();
      renderInlinePopupOverrides(this.doc, row, stats);
    }
    ensureResultEnhancementStyle('item-normalizer', this.doc);
  }

  private removeInjectedElements(): void {
    removeResultHoverCard(this.doc);
    this.doc.querySelectorAll(INJECTED_OVERRIDE_SELECTOR).forEach((el) => el.remove());
  }

  private syncOrdering(root: Element | null): void {
    if (!this.isSortActive()) {
      removeSortToolbar(this.doc);
      return;
    }
    const rows = root ? collectResultRows(root) : [];
    if (!root || rows.length === 0) {
      removeSortToolbar(this.doc);
      return;
    }
    ensureResultEnhancementStyle('sort-controls', this.doc);
    const controls = mountOrUpdateSortToolbar(this.doc, this.version, this.isStatsActive(), () =>
      this.buildToolbarSpecs(),
    );
    if (controls) this.registerGlobalListeners();
    this.syncToolbarStates();
    this.reorderRows(root, rows);
    this.syncSortBanner(rows.length);
  }

  private setSortMode(mode: SortMode): void {
    if (!this.isSortActive()) return;
    if (!this.canSortBy(mode)) return;
    this.sortMode = mode;
    this.syncToolbarStates();
    const root = this.doc.querySelector(TRADE_RESULTS_SELECTOR);
    if (root) {
      const rows = collectResultRows(root);
      this.reorderRows(root, rows);
      this.syncSortBanner(rows.length);
    } else {
      removeSortBanner(this.doc);
    }
  }

  /** 啟用條件或資料依據改變時，若目前排序已無法成立就退回官方原始順序 */
  private restoreIfSortLostBacking(): void {
    if (!this.isSortActive()) {
      this.restoreOriginalOrderAndRemoveToolbar();
      return;
    }
    if (!this.canSortBy(this.sortMode)) this.restoreOriginalOrder();
  }

  private restoreOriginalOrderAndRemoveToolbar(): void {
    this.restoreOriginalOrder();
    removeSortToolbar(this.doc);
  }

  private restoreOriginalOrder(): void {
    this.sortMode = 'default';
    removeSortBanner(this.doc);
    if (this.originalOrder.length === 0) return;
    const root = this.doc.querySelector(TRADE_RESULTS_SELECTOR);
    if (root) this.reorderRows(root, collectResultRows(root));
    this.originalOrder = [];
  }

  private toolbarView(): OverrideToolbarView | undefined {
    if (!this.runtime || !this.isStatsActive()) return undefined;
    const { selection, socketables } = this.runtime.getState();
    return {
      presence: this.presence,
      selection,
      socketables,
      hasFetchedBatch: this.hasFetchedBatch,
    };
  }

  private buildToolbarSpecs(): ToolbarDropdownSpec[] {
    const view = this.toolbarView();
    const runtime = this.runtime;
    const specs =
      view && runtime
        ? buildOverrideToolbarSpecs(
            () => this.toolbarView() ?? view,
            (patch) => runtime.updateSelection(patch),
          )
        : [];
    const { options: sortOptions, current: currentSortOpt } = this.currentSortOption(Boolean(view));
    specs.push({
      type: 'sort',
      icon: BANNER_SORT_SVG,
      title: t('normalizer.btn.sortTitle'),
      header: t('normalizer.btn.sortHeader'),
      buttonLabel: currentSortOpt.shortLabel,
      options: sortOptions.map((opt) => ({
        ...toSortMenuOption(opt),
        onSelect: () => this.setSortMode(opt.key),
      })),
    });
    return specs;
  }

  private syncToolbarStates(): void {
    const view = this.toolbarView();
    const states: ToolbarDropdownState[] = view ? projectOverrideToolbarStates(view) : [];
    const { options: sortOptions, current: currentSortOpt } = this.currentSortOption(Boolean(view));

    const hiddenSortKeys = new Set<string>();
    if (!this.priceSource.isPriceAvailable()) {
      for (const key of PRICE_DEPENDENT_SORT_MODES) hiddenSortKeys.add(key);
    }
    if (view) {
      for (const key of getOverrideHiddenSortModes(view)) {
        if (key !== this.sortMode) hiddenSortKeys.add(key);
      }
    }

    states.push({
      type: 'sort',
      currentKey: this.sortMode,
      options: sortOptions.map(toSortMenuOption),
      titleText: t('normalizer.activeSort', { label: formatSortOptionDisplay(currentSortOpt) }),
      headerText: t('normalizer.btn.sortHeader'),
      buttonLabel: currentSortOpt.shortLabel,
      isActive: this.sortMode !== 'default',
      hiddenKeys: hiddenSortKeys.size > 0 ? hiddenSortKeys : undefined,
    });
    syncSortToolbarStates(this.doc, states);
  }

  private syncSortBanner(rowCount: number): void {
    if (!this.isSortActive() || this.sortMode === 'default' || rowCount === 0) {
      removeSortBanner(this.doc);
      return;
    }
    const view = this.toolbarView();
    const baseTitle = t('normalizer.sortBanner.active', {
      label: formatSortOptionDisplay(this.currentSortOption(Boolean(view)).current),
    });
    const targetSummary = view ? getOverrideTargetSummary(this.sortMode, view) : undefined;
    upsertSortBanner(this.doc, {
      titleText: targetSummary
        ? `${baseTitle} · ${t('normalizer.sortBanner.target', { target: targetSummary })}`
        : baseTitle,
      scopeText: t('normalizer.sortBanner.scope', { count: rowCount }),
      resetLabel: t('normalizer.sortBanner.reset'),
      onReset: () => this.setSortMode('default'),
    });
  }

  /** 符文覆寫指標；`cp_ratio` 直接取批次試算的性價比（未定價或無法換算時 undefined） */
  private getSortMetric(id: string): number | undefined {
    const evaluation = this.evaluations.get(id);
    if (!evaluation) return undefined;
    if (this.sortMode === 'cp_ratio') return evaluation.cpRatio;
    return evaluation.metrics[this.sortMode as RuneOverrideMetricKey] ?? 0;
  }

  /** 依目前排序模式計算目標順序，再交給 LIS 搬移器做最小 DOM 移動 */
  private reorderRows(root: Element, rows: readonly Element[]): void {
    if (this.isReordering) return;
    if (!this.scopeActive && this.originalOrder.length === 0) return;
    if (!this.canSortBy(this.sortMode) || rows.length === 0) return;

    if (this.sortMode !== 'default' && this.originalOrder.length === 0) {
      for (const row of rows) {
        const id = resolveRowId(row);
        if (id && !this.originalOrder.includes(id)) this.originalOrder.push(id);
      }
    }

    let sortedRows: Element[];
    if (this.sortMode === 'default') {
      if (!this.hasReorderedDom) {
        this.mover.clearLegacyOrder(root, rows);
        return;
      }
      const orderIndexMap = new Map<string, number>();
      this.originalOrder.forEach((id, index) => orderIndexMap.set(id, index));
      sortedRows = rows
        .map((row) => ({
          row,
          idx: orderIndexMap.get(resolveRowId(row)) ?? MISSING_ORIGINAL_INDEX,
        }))
        .sort((a, b) => a.idx - b.idx)
        .map((i) => i.row);
      this.hasReorderedDom = false;
    } else if (isPurePriceSortMode(this.sortMode)) {
      this.hasReorderedDom = true;
      const direction = this.sortMode === 'price_asc' ? 'asc' : 'desc';
      sortedRows = rows
        .map((row) => {
          const price = this.priceSource.getPrimaryPrice(resolveRowId(row));
          const val =
            typeof price === 'number' && Number.isFinite(price) && price > 0 ? price : undefined;
          return { row, val };
        })
        .sort((a, b) => compareOptionalNumbers(a.val, b.val, direction))
        .map((i) => i.row);
    } else {
      this.hasReorderedDom = true;
      sortedRows = rows
        .map((row) => ({ row, val: this.getSortMetric(resolveRowId(row)) }))
        .sort((a, b) => compareOptionalNumbers(a.val, b.val, 'desc'))
        .map((i) => i.row);
    }
    this.mover.moveRows(root, rows, sortedRows);
  }

  private readonly globalClickHandler = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target?.closest('.poexd-btn-wrapper')) closeOpenPopovers(this.doc);
  };

  private readonly globalKeyDownHandler = (e: KeyboardEvent) => {
    if (e.key === 'Escape') closeOpenPopovers(this.doc);
  };

  /**
   * 使用者點官方排序欄位代表要改用官方排序：擴充排序退回 default，
   * 並清空原始順序，讓官方重新查詢後的 fetch 順序成為新的基準（searchId 可能不變）。
   */
  private readonly officialSortClickHandler = (e: MouseEvent) => {
    if (this.sortMode === 'default' || !this.isSortActive()) return;
    const target = e.target as Element | null;
    if (!target?.closest?.(OFFICIAL_SORT_FIELD_SELECTOR)) return;
    this.sortMode = 'default';
    this.originalOrder = [];
    removeSortBanner(this.doc);
    this.syncToolbarStates();
  };

  private readonly viewportChangeHandler = () => {
    syncToolbarCompactLabels(this.doc);
  };

  private registerGlobalListeners(): void {
    if (this.globalListenersCleanup || typeof this.doc.addEventListener !== 'function') return;
    const win = this.doc.defaultView;
    this.doc.addEventListener('click', this.globalClickHandler);
    this.doc.addEventListener('keydown', this.globalKeyDownHandler);
    this.doc.addEventListener('click', this.officialSortClickHandler, true);
    win?.addEventListener('resize', this.viewportChangeHandler);
    const stopWidthPreview = listenPoeEvent(
      'poexd-sidebar-width-preview',
      this.viewportChangeHandler,
    );
    const stopCollapsed = listenPoeEvent(
      'poexd-sidebar-collapsed-changed',
      this.viewportChangeHandler,
    );
    this.globalListenersCleanup = () => {
      this.doc.removeEventListener('click', this.globalClickHandler);
      this.doc.removeEventListener('keydown', this.globalKeyDownHandler);
      this.doc.removeEventListener('click', this.officialSortClickHandler, true);
      win?.removeEventListener('resize', this.viewportChangeHandler);
      stopWidthPreview();
      stopCollapsed();
    };
  }

  private unregisterGlobalListeners(): void {
    this.globalListenersCleanup?.();
    this.globalListenersCleanup = null;
  }
}

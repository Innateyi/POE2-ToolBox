/**
 * Similar Item Search（找相似，ADR-0020）在市集頁的工作階段：面板的狀態都在這裡。
 *
 * 從結果列開啟 → 依 Source Item 建立草稿 → 使用者按開始 → 執行搜尋，每一批結果交給
 * MAIN world 變成官方 store 的合成 search → 分頁切換批次 → 回到我的搜尋或關閉面板時移除合成 search。
 * 使用者按官方「搜尋」時停止執行，並移除剩下的合成 search。草稿不寫進儲存（ADR-0008）。
 */
import {
  basePriceReading,
  catalystOfItem,
  createSimilarSearchDraft,
  draftEquals,
  nextFieldSortDirection,
  orderByField,
  paretoChartForBatch,
  priceAxisSourcesOf,
  rankSimilarityBatch,
  runDeeperSimilarSearch,
  runSimilarSearch,
  relaxedSoftFloors,
  REFERENCE_TIER_LIMIT,
  withLadderTiers,
  type CandidateEvaluation,
  type CraftPlanner,
  type CurrencyConverter,
  type FetchedResult,
  type PriceAxisSources,
  type ParetoChartData,
  type ResultFieldSort,
  type SimilarBatch,
  type SimilarPriceAxis,
  type SimilarRunContinuation,
  type SimilarRunDeps,
  type SimilarRunResult,
  type SimilarSearchDraft,
  type SimilarSortMode,
} from '@/utils/similar-item-search';
import { SIMILAR_SEARCH_MISSING } from '@/utils/similar-search-rpc';
import type { SimilarSearchHost, SimilarSessionPreferences } from './similar-search-host';
import {
  batchOfKey,
  INITIAL_STATE,
  isRecord,
  nameOf,
  prefersCompareOff,
  weaponModePreferenceOf,
  withBatch,
  withoutKey,
  type SimilarPanelAnchor,
  type SimilarSessionState,
} from './similar-search-session-state';
import {
  HOME_BATCH_KEY,
  localIdOf,
  officialSortOf,
  SyntheticStorePresenter,
} from './similar-search-store-presenter';
import type { DisposableSimilarTransport } from './similar-search-transport';

export class SimilarSearchSession {
  private state: SimilarSessionState = INITIAL_STATE;
  private readonly listeners = new Set<(state: SimilarSessionState) => void>();
  private controller?: AbortController;
  private transport?: DisposableSimilarTransport;
  private englishStatText?: (statId: string) => string | undefined;
  private sourceLeague?: string;
  private runLeague?: string;
  private initialDraft?: SimilarSearchDraft;
  /** 目前面板的 Source Item（CraftPlanner 依它放寬局部武器 / 防具屬性下限） */
  private sourceItem?: Record<string, unknown>;
  /** 換算成神聖石的通貨換算 seam（沒有匯率時為 undefined） */
  private convertToDivine?: CurrencyConverter;
  /** 換算成官方基準通貨的通貨換算 seam（沒有匯率時為 undefined） */
  private convertToBase?: CurrencyConverter;
  /** 這次執行的 PoE 1 CraftPlanner（PoE 2 或載入失敗時為 undefined） */
  private craftPlanner?: CraftPlanner;
  /** 沒有匯率時，取回的帶價物品中過半的通貨（同幣別價格軸；判定後本次執行不再變動） */
  private sameCurrency?: string;
  private continuation?: SimilarRunContinuation;
  /** 這次執行依取得順序去重後的全部候選物品，切換排序模式時從同一份基準重排 */
  private readonly fetchedEntries = new Map<string, FetchedResult>();
  /** 最近一次執行經 CandidateEvaluator 的評估；切換排序模式時重用，不重新計分 */
  private evaluations: ReadonlyMap<string, CandidateEvaluation> = new Map();
  private runToken = 0;
  private draftToken = 0;
  /** 分離分頁切換與排序的遞增序號，避免快速連點時舊回應覆寫較新切換或中斷排序退回 */
  private activateToken = 0;
  private sortToken = 0;
  /** 初始草稿的「不比」是依物品自動判斷（不是偏好） */
  private initialPropertiesOffAuto = false;
  private committedSortMode: SimilarSortMode = 'similarity';
  private committedSimilarityBatch?: SimilarBatch;

  /** 批次寫進官方 store 的唯一路徑，也持有官方確認顯示中的分頁 */
  private readonly store: SyntheticStorePresenter;

  constructor(private readonly host: SimilarSearchHost) {
    this.store = new SyntheticStorePresenter(host.version, host.store);
  }

  getState(): SimilarSessionState {
    return this.state;
  }

  subscribe(listener: (state: SimilarSessionState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private setState(patch: Partial<SimilarSessionState>): void {
    this.state = { ...this.state, ...patch };
    this.store.syncActive(this.activeView() !== undefined);
    this.listeners.forEach((listener) => listener(this.state));
  }

  /** 正在顯示的批次與它的英文 stat 寫法（列標記用）；顯示使用者的搜尋時為 undefined */
  activeView() {
    const batch = this.state.batches.find((candidate) => candidate.key === this.state.activeKey);
    if (!batch || !this.state.draft || !this.englishStatText) return undefined;
    return { batch, draft: this.state.draft, englishStatText: this.englishStatText };
  }

  private async prepareSource(item: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!this.host.assets.prepareSource) return item;
    try {
      return await this.host.assets.prepareSource(item);
    } catch (error) {
      // 推算只是補強：失敗時照原物品找相似（武器沒有 DPS 可比）
      console.warn('[PoeXD] 無法推算來源物品的武器數值，改用原物品', error);
      return item;
    }
  }

  /** 從結果列開啟；物品不適用時提示並回傳 false */
  async open(resultId: string, anchor: SimilarPanelAnchor): Promise<boolean> {
    const cached = this.host.page.cache.get(resultId);
    return this.openItem(cached?.item, anchor, cached?.league);
  }

  /** 從釘選物品或結果看板開啟：直接用物品 JSON 當 Source Item */
  async openItem(raw: unknown, anchor: SimilarPanelAnchor, league?: string): Promise<boolean> {
    if (!isRecord(raw)) return false;
    await this.reset();
    const item = await this.prepareSource(raw);
    this.englishStatText ??= await this.host.assets.loadEnglishStats();
    const prefs = this.host.page.readPreferences();
    const status = await this.host.page.readStatus().catch(() => undefined);
    const modsTiers =
      this.host.version === 'poe1' && catalystOfItem(item) && this.host.assets.loadModsTiers
        ? await this.host.assets.loadModsTiers().catch(() => null)
        : undefined;
    const draft = createSimilarSearchDraft(item, {
      version: this.host.version,
      englishStatText: this.englishStatText,
      ...(modsTiers ? { modsTiers } : {}),
      tolerance: prefs.tolerance,
      scope: prefs.scope,
      ...(prefs.goal ? { goal: prefs.goal } : {}),
      weaponMode: prefs.weaponMode,
      ...(prefs.compareDefences !== undefined ? { compareDefences: prefs.compareDefences } : {}),
      ...(status ? { status } : {}),
    });
    if (!draft) {
      this.host.page.notify(this.host.page.translate('notEligible'), 'default');
      return false;
    }
    const itemLeague =
      typeof item.league === 'string' && item.league.trim() ? item.league : undefined;
    this.sourceLeague = league ?? itemLeague;
    this.runLeague = undefined;
    this.initialDraft = draft;
    this.initialPropertiesOffAuto =
      Boolean(draft.propertiesOff) && !prefersCompareOff(draft, prefs);
    this.sourceItem = item;
    this.convertToDivine = undefined;
    this.convertToBase = undefined;
    this.sameCurrency = undefined;
    this.continuation = undefined;
    this.store.commit(HOME_BATCH_KEY);
    this.committedSortMode = 'similarity';
    this.committedSimilarityBatch = undefined;
    this.fetchedEntries.clear();
    this.evaluations = new Map();
    this.setState({
      ...INITIAL_STATE,
      open: true,
      anchor,
      draft,
      draftModified: false,
      sourceName: nameOf(item),
    });
    const draftToken = ++this.draftToken;
    if (this.host.assets.loadTierLadders) {
      void this.host.assets
        .loadTierLadders(draft)
        .then((ladders) => {
          if (draftToken !== this.draftToken || !this.state.open) return;
          // PoB 裝備沒有詞綴階級：以階級表補上，並比照市集物品不帶入低階隨機詞綴（使用者還沒改過時才套用）
          const tiered = this.state.draft
            ? withLadderTiers(this.state.draft, ladders, REFERENCE_TIER_LIMIT[this.host.version])
            : undefined;
          if (
            tiered &&
            tiered !== this.state.draft &&
            !this.state.draftModified &&
            this.state.phase === 'editing'
          ) {
            this.initialDraft = tiered;
            this.setState({ tierLadders: ladders, draft: tiered });
          } else {
            this.setState({ tierLadders: ladders });
          }
        })
        .catch((error: unknown) => {
          // 階級表只是輔助：失敗時面板仍可手動輸入門檻
          console.warn('[PoeXD] 無法載入階級表，找相似改用手動門檻', error);
        });
    }
    return true;
  }

  updateDraft(update: (draft: SimilarSearchDraft) => SimilarSearchDraft): void {
    const prev = this.state.draft;
    if (!prev || this.state.phase === 'running') return;
    const next = update(prev);
    const draftModified = this.initialDraft ? !draftEquals(next, this.initialDraft) : false;
    this.continuation = undefined;
    this.setState({ draft: next, draftModified, canSearchDeeper: false });
    this.syncDraftPreferences(prev, next);
  }

  /** 將草稿還原成剛開啟此物品時的初始條件 */
  resetDraft(): void {
    if (!this.initialDraft || this.state.phase === 'running') return;
    const prev = this.state.draft;
    const next = this.initialDraft;
    this.continuation = undefined;
    this.setState({ draft: next, draftModified: false, canSearchDeeper: false });
    // 初始的「不比」是依物品自動判斷時不是使用者的選擇，重設不寫回比較偏好
    if (prev) this.syncDraftPreferences(prev, next, !this.initialPropertiesOffAuto);
  }

  private syncDraftPreferences(
    prev: SimilarSearchDraft,
    next: SimilarSearchDraft,
    syncComparison = true,
  ): void {
    const patch: Partial<SimilarSessionPreferences> = {};
    if (next.tolerance !== prev.tolerance) patch.tolerance = next.tolerance;
    if (next.scope !== prev.scope) patch.scope = next.scope;
    if (next.goal !== prev.goal) patch.goal = next.goal;
    if (syncComparison && next.weaponMode) {
      const mode = weaponModePreferenceOf(next);
      if (mode !== weaponModePreferenceOf(prev)) patch.weaponMode = mode;
    } else if (syncComparison && Boolean(next.propertiesOff) !== Boolean(prev.propertiesOff)) {
      patch.compareDefences = !next.propertiesOff;
    }
    if (Object.keys(patch).length > 0) this.host.page.savePreferences?.(patch);
  }

  /** 停止進行中的搜尋並保留已找到的批次（仍會彙整已取得的結果） */
  stop(): void {
    if (this.state.phase !== 'running') return;
    this.controller?.abort();
  }

  /** 新的一次執行：先移除上一次的合成 search */
  async start(): Promise<void> {
    const draft = this.state.draft;
    const league = this.host.page.getLeague() ?? this.sourceLeague;
    if (!draft || !league || this.state.phase === 'running' || !this.englishStatText) return;
    await this.removeBatches();
    const token = ++this.runToken;
    this.activateToken += 1;
    this.sortToken += 1;
    const controller = new AbortController();
    this.controller = controller;
    this.transport?.dispose();
    this.transport = this.host.transport.create(league);
    this.store.beginRun();
    this.runLeague = league;
    this.continuation = undefined;
    this.store.commit(HOME_BATCH_KEY);
    this.committedSimilarityBatch = undefined;
    this.fetchedEntries.clear();
    this.evaluations = new Map();
    this.sameCurrency = undefined;
    this.setState({
      phase: 'running',
      batches: [],
      fieldSorts: {},
      activeKey: HOME_BATCH_KEY,
      replaced: false,
      reason: undefined,
      dropped: [],
      progress: undefined,
      canSearchDeeper: false,
      paretoChart: undefined,
    });
    const englishStatText = this.englishStatText;
    const [convertToDivine, convertToBase, craftPlanner] = await Promise.all([
      this.host.assets.loadPriceInDivine?.(league).catch(() => undefined),
      this.host.assets.loadPriceInBase?.(league).catch(() => undefined),
      this.host.version === 'poe1'
        ? this.host.assets
            .loadCraftPlanner?.(draft, englishStatText, this.sourceItem)
            .catch((error: unknown) => {
              // 載入失敗只影響 Craft Plan：記錄後照常執行、不加工
              console.warn('[PoeXD] 無法載入 CraftPlanner，本次找相似不加工', error);
              return undefined;
            })
        : undefined,
    ]);
    if (token !== this.runToken) return;
    this.convertToDivine = convertToDivine;
    this.convertToBase = convertToBase;
    this.craftPlanner = craftPlanner;
    const priceOrderAvailable = Boolean(convertToDivine);
    const sortMode: SimilarSortMode = priceOrderAvailable ? this.state.sortMode : 'similarity';
    this.committedSortMode = sortMode;
    this.setState({ priceOrderAvailable, sortMode });
    await this.executeRun(token, league, sortMode, controller.signal, (deps) =>
      runSimilarSearch(draft, deps),
    );
  }

  /** 手動深入搜尋：保留既有批次，補查價位缺口或再放寬一階並更新彙整排序批次 */
  async searchDeeper(): Promise<void> {
    const draft = this.state.draft;
    const continuation = this.continuation;
    const league = this.currentLeague();
    if (
      !draft ||
      !continuation ||
      !league ||
      !this.englishStatText ||
      this.state.phase !== 'done' ||
      !this.state.canSearchDeeper
    ) {
      return;
    }
    const token = ++this.runToken;
    this.activateToken += 1;
    this.sortToken += 1;
    const controller = new AbortController();
    this.controller = controller;
    this.transport ??= this.host.transport.create(league);
    this.setState({
      phase: 'running',
      reason: undefined,
      progress: undefined,
      canSearchDeeper: false,
    });
    await this.executeRun(token, league, this.state.sortMode, controller.signal, (deps) =>
      runDeeperSimilarSearch(draft, continuation, deps),
    );
  }

  /** 共用的搜尋執行管線：處理快取寫入、進度事件、批次串列顯示與結束收尾 */
  private async executeRun(
    token: number,
    league: string,
    sortMode: SimilarSortMode,
    signal: AbortSignal,
    invoke: (deps: SimilarRunDeps) => Promise<SimilarRunResult>,
  ): Promise<void> {
    if (!this.transport || !this.englishStatText) return;
    let queue = Promise.resolve();
    const { divine, base } = this.pricing();
    const result = await invoke({
      transport: this.transport,
      englishStatText: this.englishStatText,
      sortMode,
      ...(divine ? { priceInDivine: divine.priceOf } : {}),
      ...(divine?.convert ? { convertToDivine: divine.convert } : {}),
      ...(base ? { priceInBase: base.priceOf } : {}),
      ...(this.craftPlanner ? { craftPlanner: this.craftPlanner } : {}),
      ...(this.state.draft && this.state.tierLadders
        ? { softFloors: relaxedSoftFloors(this.state.draft, this.state.tierLadders) }
        : {}),
      signal,
      ...(this.host.page.now ? { now: this.host.page.now } : {}),
      remember: (results, searchId) => {
        results.forEach((entry) => {
          if (!this.fetchedEntries.has(entry.id)) this.fetchedEntries.set(entry.id, entry);
        });
        this.host.page.cache.ingestBatch(results, {
          sourceSearchId: searchId,
          league,
          preserveExistingSourceSearchId: true,
        });
      },
      onEvent: (event) => {
        if (token !== this.runToken) return;
        if (event.type === 'searching') {
          this.setState({
            progress: {
              search: event.search,
              maxSearches: event.maxSearches,
              phase: event.phase,
              ...(event.priceMin !== undefined ? { priceMin: event.priceMin } : {}),
              ...(event.priceMax !== undefined ? { priceMax: event.priceMax } : {}),
            },
          });
        } else if (event.type === 'batch') {
          this.adoptPriceAxis(event.priceAxis);
          this.store.noteSearchId(event.batch.searchId);
          queue = queue.then(() => this.showBatch(event.batch, league, token));
        }
      },
    });
    await queue;
    if (token !== this.runToken) return;
    this.continuation = result.continuation;
    this.evaluations = result.evaluations;
    this.adoptPriceAxis(result.priceAxis);
    this.setState({
      phase: 'done',
      reason: result.reason,
      dropped: result.dropped.length > 0 ? result.dropped : this.state.dropped,
      progress: undefined,
      canSearchDeeper: result.canSearchDeeper,
    });
  }

  /** 切換彙整批次的排序方式（相似度／性價比／價格）；樂觀更新 UI，優先原地重排並於失敗時退回完整寫入 */
  async setSortMode(mode: SimilarSortMode): Promise<void> {
    if (
      (mode !== 'similarity' && !this.state.priceOrderAvailable) ||
      !this.state.draft ||
      !this.englishStatText ||
      this.state.phase === 'running'
    ) {
      return;
    }
    const existing = this.state.batches.find((batch) => batch.kind === 'similarity');
    const hasFieldSort = existing ? Object.hasOwn(this.state.fieldSorts, existing.key) : false;
    if (mode === this.state.sortMode && !hasFieldSort) {
      if (existing && this.state.activeKey !== existing.key) {
        await this.activate(existing.key);
      }
      return;
    }
    const league = this.currentLeague();
    if (!existing || !league) {
      this.setState({ sortMode: mode });
      return;
    }
    const baseEntries =
      this.fetchedEntries.size > 0
        ? [...this.fetchedEntries.values()]
        : existing.results.map((item) => item.entry);
    const results = this.rerank(this.state.draft, baseEntries, mode, this.englishStatText);
    if (!results) {
      this.host.page.notify(this.host.page.translate('renderFailed'), 'error');
      return;
    }
    const updated: SimilarBatch = { ...existing, results };
    const nextBatches = this.state.batches.map((batch) =>
      batch.key === updated.key ? updated : batch,
    );
    const previousFieldSorts = this.state.fieldSorts;
    const sortToken = ++this.sortToken;
    const activateToken = ++this.activateToken;
    // 在寫入官方 store 前先標記合成批次啟用，送出後立即樂觀更新面板狀態讓按鈕即時回饋
    this.store.markActive();
    const written = this.store.rewrite(updated, league, officialSortOf(undefined), {
      stillCurrent: () => sortToken === this.sortToken,
      // 使用者已切走分頁時不退回完整寫入，避免把官方顯示搶回這一批
      canFallBack: () => activateToken === this.activateToken,
    });
    this.setState({
      batches: nextBatches,
      activeKey: updated.key,
      sortMode: mode,
      fieldSorts: withoutKey(previousFieldSorts, updated.key),
      paretoChart: this.computeParetoForBatch(updated),
    });
    const ok = await written;
    if (ok === 'stale') return;
    if (ok) {
      this.committedSortMode = mode;
      this.committedSimilarityBatch = updated;
      if (activateToken === this.activateToken) {
        this.store.confirm(updated.key, this.activeView() !== undefined);
      }
      return;
    }
    // 失敗時以最後已確認狀態回滾（若使用者已切往其他分頁，不搶回 activeKey）
    const rolledBatches = this.committedSimilarityBatch
      ? this.state.batches.map((batch) =>
          batch.key === updated.key ? this.committedSimilarityBatch! : batch,
        )
      : this.state.batches;
    this.setState({
      batches: rolledBatches,
      sortMode: this.committedSortMode,
      fieldSorts: previousFieldSorts,
      ...(activateToken === this.activateToken ? this.committedViewPatch(rolledBatches) : {}),
    });
    this.host.page.notify(this.host.page.translate('renderFailed'), 'error');
  }

  /**
   * 沿用執行流程經 CandidateEvaluator 算好的評估（含 Craft Plan），只換排序方式。
   * 缺少評估代表執行流程與這裡的候選物品不一致（程式錯誤）：記錄後回傳 undefined，不重新計分。
   */
  private rerank(
    draft: SimilarSearchDraft,
    entries: readonly FetchedResult[],
    mode: SimilarSortMode,
    englishStatText: (statId: string) => string | undefined,
  ): SimilarBatch['results'] | undefined {
    try {
      return rankSimilarityBatch(draft, entries, {
        sortMode: mode,
        pricing: this.pricing(),
        evaluations: this.evaluations,
        englishStatText,
      });
    } catch (error) {
      console.error('[PoeXD] 找相似無法切換排序模式', error);
      return undefined;
    }
  }

  /**
   * 使用者點了結果列上的官方排序欄位（`data-field`）：不讓官方重新搜尋，改以已取得的物品 JSON
   * 在本地排序顯示中的合成批次，並把官方 `sort` 寫到合成 search 讓排序箭頭一致。
   * 同欄位再點一次反向；搜尋進行中或顯示使用者自己的搜尋時不處理。
   */
  async sortActiveByField(field: string): Promise<void> {
    if (this.state.phase === 'running') return;
    const batch = this.state.batches.find((candidate) => candidate.key === this.state.activeKey);
    const league = this.currentLeague();
    if (!batch || batch.results.length === 0 || !league) return;
    const fieldSort: ResultFieldSort = {
      field,
      direction: nextFieldSortDirection(field, this.state.fieldSorts[batch.key]),
    };
    const axis = basePriceReading(this.pricing());
    const results = orderByField(
      batch.results,
      (result) => result.entry,
      fieldSort,
      axis ? { priceOf: axis.priceOf } : {},
    );
    const updated: SimilarBatch = { ...batch, results };
    const previousBatches = this.state.batches;
    const previousFieldSorts = this.state.fieldSorts;
    const sortToken = ++this.sortToken;
    this.setState({
      batches: previousBatches.map((candidate) =>
        candidate.key === updated.key ? updated : candidate,
      ),
      fieldSorts: { ...previousFieldSorts, [batch.key]: fieldSort },
    });
    const ok = await this.store.rewrite(updated, league, officialSortOf(fieldSort), {
      stillCurrent: () => sortToken === this.sortToken,
    });
    if (ok === 'stale') return;
    if (ok) {
      if (updated.kind === 'similarity') this.committedSimilarityBatch = updated;
      return;
    }
    this.setState({ batches: previousBatches, fieldSorts: previousFieldSorts });
    this.host.page.notify(this.host.page.translate('renderFailed'), 'error');
  }

  /** 依目前檢視的批次決定是否提供 Pareto 散佈圖（規則見 Price Axis 的 `paretoChartForBatch`） */
  private computeParetoForBatch(batch: SimilarBatch | undefined): ParetoChartData | undefined {
    if (!this.state.draft) return undefined;
    return paretoChartForBatch(batch, this.state.draft, this.pricing());
  }

  /** 執行中或上次執行的聯盟；沒有時用頁面目前的聯盟，再退回 Source Item 的聯盟 */
  private currentLeague(): string | undefined {
    return this.runLeague ?? this.host.page.getLeague() ?? this.sourceLeague;
  }

  /** 這次執行的價格來源（Price Axis） */
  private pricing(): PriceAxisSources {
    return priceAxisSourcesOf({
      convertToDivine: this.convertToDivine,
      convertToBase: this.convertToBase,
      sameCurrency: this.sameCurrency,
    });
  }

  /**
   * 沿用執行流程判定的同幣別價格軸（與預算階梯的 `price.option` 同一種通貨），
   * 讓 Pareto 圖與價格排序在執行中就能使用。
   */
  private adoptPriceAxis(axis: SimilarPriceAxis | undefined): void {
    if (axis?.source !== 'same-currency' || this.sameCurrency === axis.currency) return;
    this.sameCurrency = axis.currency;
    if (!this.state.priceOrderAvailable) this.setState({ priceOrderAvailable: true });
  }

  private async showBatch(batch: SimilarBatch, league: string, token: number): Promise<void> {
    if (token !== this.runToken) return;
    this.store.markActive();
    const ok = await this.store.show(batch, league, {
      recordHomeIf: () => token === this.runToken,
    });
    if (token !== this.runToken) {
      this.store.syncActive(this.activeView() !== undefined);
      return;
    }
    if (!ok) {
      this.store.syncActive(this.activeView() !== undefined);
      this.host.page.notify(this.host.page.translate('renderFailed'), 'error');
      return;
    }
    this.store.commit(batch.key);
    if (batch.kind === 'similarity') {
      this.committedSimilarityBatch = batch;
      this.committedSortMode = this.state.sortMode;
    }
    this.setState({
      batches: withBatch(this.state.batches, batch),
      fieldSorts: withoutKey(this.state.fieldSorts, batch.key),
      activeKey: batch.key,
      paretoChart: this.computeParetoForBatch(batch),
    });
  }

  /** 點擊 Pareto 散佈圖上的裝備點：若目前顯示的批次未含此物品則切到彙整分頁，再捲動高亮該官方結果列 */
  async locateResult(id: string): Promise<void> {
    if (!id || !this.host.page.locateResult) return;
    const activeBatch = this.state.batches.find((batch) => batch.key === this.state.activeKey);
    const activeContainsId = activeBatch?.results.some((item) => item.id === id) ?? false;
    if (!activeContainsId) {
      const hasSimilarity = this.state.batches.some((batch) => batch.key === 'similarity');
      if (hasSimilarity && this.state.activeKey !== 'similarity') {
        await this.activate('similarity');
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
    }
    this.host.page.locateResult(id);
  }

  /**
   * 官方（清除、搜尋）移除了顯示中的合成 search：面板改回「我的搜尋」，結果看板不再當成找相似批次。
   * 批次與快取物品保留，之後切回該分頁時 `similar.activate` 回報不存在，改以快取物品重建。
   */
  handleSimilarSearchRemoved(localId: string): void {
    const removedKey = this.state.batches.find((batch) => localIdOf(batch.key) === localId)?.key;
    if (!removedKey || removedKey !== this.store.committedKey) return;
    this.activateToken += 1;
    this.store.commit(HOME_BATCH_KEY);
    this.setState({
      activeKey: HOME_BATCH_KEY,
      paretoChart: this.computeParetoForBatch(undefined),
    });
  }

  /**
   * 切換顯示中的批次；官方已在顯示這個分頁時不動作。
   * 被官方移除的批次 `similar.activate` 會回報不存在，改以快取物品重建。
   */
  async activate(key: string): Promise<void> {
    if (key === this.state.activeKey && key === this.store.committedKey) return;
    const targetBatch = batchOfKey(this.state.batches, key);
    if (key !== HOME_BATCH_KEY && !targetBatch) return;
    const runToken = this.runToken;
    const token = this.activateToken + 1;
    if (key !== HOME_BATCH_KEY) this.store.markActive();
    const pending = this.store.activate(key);
    if (!pending) return;
    this.activateToken = token;
    this.setState({
      activeKey: key,
      paretoChart: this.computeParetoForBatch(targetBatch),
    });
    let outcome: { ok: boolean; code?: string } = await pending;
    if (runToken !== this.runToken) return;
    if (
      !outcome.ok &&
      outcome.code === SIMILAR_SEARCH_MISSING &&
      targetBatch &&
      token === this.activateToken
    ) {
      outcome = { ok: await this.rebuildBatch(targetBatch) };
      if (runToken !== this.runToken) return;
      if (token !== this.activateToken) {
        // 重建期間已切到別的分頁：show 會把官方顯示切回重建的批次，改回目前選的分頁
        await this.reassertActive();
        return;
      }
    }
    if (outcome.ok) {
      this.store.confirm(key, this.activeView() !== undefined);
      return;
    }
    if (token !== this.activateToken) return;
    this.setState(this.committedViewPatch(this.state.batches));
  }

  /** 退回官方最後確認顯示的分頁（切換或重排失敗時） */
  private committedViewPatch(batches: readonly SimilarBatch[]): Partial<SimilarSessionState> {
    const key = this.store.committedKey;
    return { activeKey: key, paretoChart: this.computeParetoForBatch(batchOfKey(batches, key)) };
  }

  /** 讓官方顯示面板目前選的分頁（重建的 show 搶走顯示之後） */
  private async reassertActive(): Promise<void> {
    const key = this.state.activeKey;
    const token = this.activateToken;
    const outcome = await this.store.activate(key);
    if (outcome?.ok && token === this.activateToken) {
      this.store.confirm(key, this.activeView() !== undefined);
    }
  }

  /** 以快取的物品與目前順序重建已被官方移除的合成批次（沿用該批次的官方欄位排序箭頭） */
  private async rebuildBatch(batch: SimilarBatch): Promise<boolean> {
    const league = this.currentLeague();
    if (!league) return false;
    return this.store.show(batch, league, {
      sort: officialSortOf(this.state.fieldSorts[batch.key]),
    });
  }

  /** 回到我的搜尋：停止執行、移除合成 search，草稿保留可以再調整 */
  async backToMySearch(): Promise<void> {
    this.stopRun();
    await this.removeBatches();
    this.continuation = undefined;
    this.store.commit(HOME_BATCH_KEY);
    this.committedSimilarityBatch = undefined;
    this.setState({
      phase: 'editing',
      batches: [],
      fieldSorts: {},
      activeKey: HOME_BATCH_KEY,
      progress: undefined,
      reason: undefined,
      dropped: [],
      canSearchDeeper: false,
      paretoChart: undefined,
    });
  }

  async close(): Promise<void> {
    await this.reset();
    this.draftToken += 1;
    this.continuation = undefined;
    this.store.commit(HOME_BATCH_KEY);
    this.committedSortMode = 'similarity';
    this.committedSimilarityBatch = undefined;
    this.setState({ ...INITIAL_STATE });
  }

  /** 使用者按了官方「搜尋」：官方已移除顯示中的合成 search，停下並移除其餘的 */
  async handleOfficialSearch(): Promise<void> {
    if (this.state.phase !== 'running' && this.state.batches.length === 0) return;
    this.stopRun();
    const keys = this.state.batches.map((batch) => batch.key);
    this.continuation = undefined;
    this.store.commit(HOME_BATCH_KEY);
    this.committedSimilarityBatch = undefined;
    this.setState({
      phase: 'editing',
      batches: [],
      fieldSorts: {},
      activeKey: HOME_BATCH_KEY,
      replaced: true,
      progress: undefined,
      canSearchDeeper: false,
      paretoChart: undefined,
    });
    await this.store.discardBatches(keys);
  }

  dispose(): void {
    this.stopRun();
    this.transport?.dispose();
    this.store.dispose();
    this.listeners.clear();
  }

  private stopRun(): void {
    this.runToken += 1;
    this.activateToken += 1;
    this.sortToken += 1;
    this.controller?.abort();
    this.controller = undefined;
  }

  private async reset(): Promise<void> {
    this.stopRun();
    await this.removeBatches();
  }

  private async removeBatches(): Promise<void> {
    await this.store.removeBatches(this.state.batches.map((batch) => batch.key));
  }
}

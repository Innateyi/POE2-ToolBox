import type { PoeVersion } from '@/utils/trade-context';
import { t } from '@/utils/i18n';
import { DEFAULT_TRADE_ORIGIN } from '@/utils/trade-realms';
import {
  getTradeSearchCanonicalKey,
  isSameTradeSearchIdentity,
} from '@/utils/trade-search-identity';
import {
  createLiveSearchResultDisplay,
  type LiveSearchResultDisplay,
} from './live-search-result-display';
import {
  createLiveSearchSubscriptionFromUrl,
  validateSubscriptionIdentity,
  type LiveSearchDevInjectOutcome,
  type LiveSearchDevResultOwner,
  type LiveSearchDroppedGroup,
  type LiveSearchDroppedReason,
  type LiveSearchPrimaryController,
  type LiveSearchSubscription,
  type AddSubscriptionOutcome,
  type LiveSearchRetryOutcome,
  type LiveSearchPrimaryViewSnapshot,
} from '@/utils/live-search-contract';
import { buildFakeTradeResults, buildFallbackDevOwners } from './live-search-dev-fixtures';
import type { LiveSearchFetchOrder } from '@/utils/preferences-contract';
import {
  LiveSearchHostClient,
  type HostCommandOutcome,
  type ILiveSearchHostClient,
} from './live-search-host-client';
import {
  LiveSearchOpenScheduler,
  type ILiveSearchOpenScheduler,
} from './live-search-open-scheduler';
import {
  LiveSearchConnectionSession,
  type ILiveSearchConnectionSession,
  type LiveSearchConnectionSessionOptions,
  type LiveSearchConnectionSessionScheduler,
  type LiveSearchReconnectPolicy,
} from './live-search-connection-session';
import {
  LiveSearchFetchRateGate,
  type ILiveSearchFetchRateGate,
} from './live-search-fetch-rate-gate';
import {
  buildLiveSearchWebSocketUrl,
  fetchLiveSearchItem,
  readLiveSearchTokenExpiry,
  type LiveSearchItemFetchRequest,
  type LiveSearchItemFetchResult,
} from './live-search-trade-endpoint';

export interface LiveSearchPrimaryRuntimeOptions {
  hostClient?: ILiveSearchHostClient;
  webSocketFactory?: (url: string) => WebSocket;
  fetchClient?: (url: string, init?: RequestInit) => Promise<Response>;
  fetchRateGate?: ILiveSearchFetchRateGate;
  origin?: string;
  /** 開發模式注入假結果時，取得目前頁面聯盟的環境 seam（取代直接讀取瀏覽器全域） */
  getCurrentPageLeague?: () => string | undefined;
  displayLocalId?: string;
  openScheduler?: ILiveSearchOpenScheduler;
  reconnectPolicy?: Partial<LiveSearchReconnectPolicy>;
  sessionFactory?: (options: LiveSearchConnectionSessionOptions) => ILiveSearchConnectionSession;
  scheduler?: LiveSearchConnectionSessionScheduler;
  random?: () => number;
  /** 結果展示區最多保留筆數（每次渲染時讀取，可隨偏好設定即時變更） */
  getMaxDisplayedResults?: () => number | undefined;
  /** 速率受限排隊時的抓取順序（'newest' 最新優先 / 'oldest' 依序；預設 'newest'） */
  getFetchOrder?: () => LiveSearchFetchOrder | undefined;
  /** 待抓取物品的新鮮度上限（秒）；0 代表不丟棄（預設 3） */
  getTokenMaxAgeSec?: () => number | undefined;
  /** 取得目前時間戳（毫秒），預設 Date.now，供測試注入 */
  now?: () => number;
  resultDisplay?: LiveSearchResultDisplay;
  /**
   * 連線收到新的結果 token（通過 dedup、送進 /fetch 佇列之前）時呼叫。
   * 監聽者拋出的例外會被隔離，不影響 pipeline。
   */
  onResultTokenAccepted?: (event: LiveSearchResultTokenAcceptedEvent) => void;
  /**
   * 自動推播的結果實際完成 `/fetch` 並成功渲染進官方展示區後呼叫，供主控台音效與桌面通知使用。
   * 監聽者拋出的例外會被隔離，不影響 pipeline。
   */
  onResultDelivered?: (event: LiveSearchResultTokenAcceptedEvent) => void;
  /**
   * `/fetch` 取得結果、渲染進官方展示區之前呼叫，供共用結果快取（PoB 複製、釘選）使用。
   * 監聽者拋出的例外會被隔離，不影響 pipeline。
   */
  onResultFetched?: (event: LiveSearchResultFetchedEvent) => void;
}

export interface LiveSearchResultFetchedEvent {
  /** 官方 `/fetch` 回應 `result` 中的一筆（不可信輸入） */
  itemData: unknown;
  searchId: string;
  league: string;
}

export interface LiveSearchResultTokenAcceptedEvent {
  /** 結果所屬連線的 canonical key */
  ownerKey: string;
}

/** 開發用假結果：僅經由 Host Adapter 渲染，不建立 WebSocket、不呼叫 /fetch。 */
export interface SyntheticLiveSearchResult {
  itemData: { id: string } & Record<string, unknown>;
  sourceSearchId: string;
  /** 結果所屬連線的 canonical key（供依連線篩選） */
  ownerKey: string;
}

export interface SyntheticRenderOutcome {
  rendered: number;
  failed: number;
  error?: string;
}

interface SubscriptionContext {
  subscription: LiveSearchSubscription;
  session: ILiveSearchConnectionSession;
  pendingTokens: Set<string>;
  processedTokens: Set<string>;
  activeCancelWait?: () => void;
}

interface PipelineTask {
  subCtx: SubscriptionContext;
  token: string;
  epoch: number;
  receivedAt: number;
  rateLimitRetries?: number;
}

const MAX_PIPELINE_429_RETRIES = 1;

/**
 * 官方 `Date` 標頭只有秒精度、換算 token `exp` 時也有網路延遲；
 * 判斷 token 過期時多留這段寬限，寧可多抓一次也不誤丟還有效的 token。
 */
const TOKEN_EXPIRY_GRACE_MS = 1000;

const DEFAULT_FETCH_ORDER: LiveSearchFetchOrder = 'newest';
const DEFAULT_TOKEN_MAX_AGE_SEC = 1;

export type { AddSubscriptionOutcome, LiveSearchRetryOutcome };

/**
 * LiveSearch Primary Page 內唯一的 LiveSearch Runtime Owner
 *
 * 核心權責 (依據 LiveSearch Primary Contract)：
 * 1. 唯一擁有並維護 Subscriptions 與 Connection Sessions
 * 2. 唯一擁有並透過 LiveSearchFetchRateGate 發起官方 HTTP /fetch (帶 query 與 X-Requested-With)
 * 3. 獨立 Source-Scoped Pending & Processed Token Dedup (各 subscription 獨立，跨 reconnect 保留，絕不搞全局 Set)
 * 4. 序列化 FIFO Pipeline 呼叫 Main World Host Adapter 進行原子渲染注入
 * 5. Cumulative Total 累計與失敗防護
 * 6. 首個 subscription 鎖定 runtime league 並保留至 page teardown，嚴格禁止不同 league 混入
 * 7. gameVersion 為 Runtime immutable authority
 * 8. 純記憶體生命週期，嚴格遵守 ADR-0004，無持久化儲存
 */
export class LiveSearchPrimaryRuntime implements LiveSearchPrimaryController {
  private readonly hostClient: ILiveSearchHostClient;
  private readonly webSocketFactory: (url: string) => WebSocket;
  private readonly fetchRateGate: ILiveSearchFetchRateGate;
  private readonly origin: string;
  private readonly getCurrentPageLeague?: () => string | undefined;
  private readonly displayLocalId: string;
  public readonly injectDevResults?: (
    count: number,
    owners?: readonly LiveSearchDevResultOwner[],
  ) => Promise<LiveSearchDevInjectOutcome>;
  private readonly gameVersion: PoeVersion;
  private readonly openScheduler: ILiveSearchOpenScheduler;
  private readonly reconnectPolicy?: Partial<LiveSearchReconnectPolicy>;
  private readonly sessionFactory: (
    options: LiveSearchConnectionSessionOptions,
  ) => ILiveSearchConnectionSession;
  private readonly scheduler?: LiveSearchConnectionSessionScheduler;
  private readonly random?: () => number;
  private readonly getMaxDisplayedResults?: () => number | undefined;
  private readonly getFetchOrder?: () => LiveSearchFetchOrder | undefined;
  private readonly getTokenMaxAgeSec?: () => number | undefined;
  private readonly now: () => number;
  private readonly resultDisplay: LiveSearchResultDisplay;
  private readonly onResultTokenAccepted?: (event: LiveSearchResultTokenAcceptedEvent) => void;
  private readonly onResultDelivered?: (event: LiveSearchResultTokenAcceptedEvent) => void;
  private readonly onResultFetched?: (event: LiveSearchResultFetchedEvent) => void;

  private runtimeLeague: string | null = null;
  private activeTargetLeague: string | null = null;
  private lastContainerLeague: string | null = null;
  private cumulativeRenderedTotal = 0;
  private clearEpoch = 0;

  private subscriptions = new Map<string, SubscriptionContext>();
  private queue: PipelineTask[] = [];
  /** 官方時鐘減本地時鐘（由 /fetch 回應的 Date 標頭量得）；尚未量到前不以 token exp 判斷過期 */
  private serverClockOffsetMs: number | null = null;
  private droppedGroups = new Map<string, LiveSearchDroppedGroup>();
  private activeQueueWaitCancel?: () => void;
  private isProcessingQueue = false;
  private addSubscriptionMutex: Promise<unknown> = Promise.resolve();
  private disposed = false;
  private unsubRateGate: (() => void) | null = null;
  private listeners = new Set<(snapshot: Readonly<LiveSearchPrimaryViewSnapshot>) => void>();

  constructor(gameVersion: PoeVersion, options?: LiveSearchPrimaryRuntimeOptions) {
    this.gameVersion = gameVersion;
    this.hostClient = options?.hostClient ?? new LiveSearchHostClient();
    this.webSocketFactory =
      options?.webSocketFactory ??
      ((url: string) => {
        if (typeof WebSocket === 'undefined') {
          throw new Error('WebSocket is not supported in this environment');
        }
        return new WebSocket(url);
      });
    const fetchClient =
      options?.fetchClient ??
      ((url: string, init?: RequestInit) => {
        if (typeof fetch === 'undefined') {
          throw new Error('fetch is not supported in this environment');
        }
        return fetch(url, init);
      });
    this.fetchRateGate =
      options?.fetchRateGate ??
      new LiveSearchFetchRateGate({
        fetchClient,
      });
    this.unsubRateGate =
      this.fetchRateGate.subscribe?.(() => {
        if (!this.disposed) {
          this.notifyListeners();
        }
      }) ?? null;
    this.origin = options?.origin ?? DEFAULT_TRADE_ORIGIN;
    this.getCurrentPageLeague = options?.getCurrentPageLeague;
    this.displayLocalId = options?.displayLocalId?.trim() || 'poexd_live_display';
    if (import.meta.env.DEV) {
      this.injectDevResults = async (count, owners) => {
        const league =
          this.getSubscriptions()[0]?.league ??
          this.getCurrentPageLeague?.() ??
          this.getRuntimeLeague() ??
          '';
        if (!league) {
          return { rendered: 0, failed: 0, error: t('liveSearch.error.unableToDetectLeague') };
        }
        const gameVersion = this.getRuntimeGameVersion();
        const resolvedOwners =
          owners && owners.length > 0 ? owners : buildFallbackDevOwners(gameVersion, league);
        return this.renderSyntheticResults(
          league,
          buildFakeTradeResults(count, league, gameVersion, resolvedOwners),
        );
      };
    }
    this.openScheduler = options?.openScheduler ?? new LiveSearchOpenScheduler();
    this.reconnectPolicy = options?.reconnectPolicy;
    this.sessionFactory =
      options?.sessionFactory ??
      ((sessionOptions) => new LiveSearchConnectionSession(sessionOptions));
    this.scheduler = options?.scheduler;
    this.random = options?.random;
    this.getMaxDisplayedResults = options?.getMaxDisplayedResults;
    this.getFetchOrder = options?.getFetchOrder;
    this.getTokenMaxAgeSec = options?.getTokenMaxAgeSec;
    this.now = options?.now ?? (() => Date.now());
    this.resultDisplay =
      options?.resultDisplay ??
      createLiveSearchResultDisplay({
        onSelectOwner: (ownerKey) => {
          this.setResultFilter(this.getResultFilter() === ownerKey ? null : ownerKey);
        },
      });
    this.onResultTokenAccepted = options?.onResultTokenAccepted;
    this.onResultDelivered = options?.onResultDelivered;
    this.onResultFetched = options?.onResultFetched;
  }

  private readFetchOrder(): LiveSearchFetchOrder {
    try {
      const value = this.getFetchOrder?.();
      return value === 'oldest' || value === 'newest' ? value : DEFAULT_FETCH_ORDER;
    } catch {
      return DEFAULT_FETCH_ORDER;
    }
  }

  private readTokenMaxAgeMs(): number {
    try {
      const value = this.getTokenMaxAgeSec?.();
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
        return value * 1000;
      }
      return DEFAULT_TOKEN_MAX_AGE_SEC * 1000;
    } catch {
      return DEFAULT_TOKEN_MAX_AGE_SEC * 1000;
    }
  }

  /**
   * 這筆 token 最晚何時之前抓取才有意義（本地時鐘毫秒）：取使用者的新鮮度上限
   * （0 表示不限）與官方 JWT `exp`（換算成本地時間並加寬限）兩者較早者；都沒有時為 Infinity。
   */
  private tokenDeadlineMs(token: string, receivedAt: number): number {
    const maxAgeMs = this.readTokenMaxAgeMs();
    const freshnessDeadline = maxAgeMs > 0 ? receivedAt + maxAgeMs : Infinity;
    const expiry = readLiveSearchTokenExpiry(token);
    const expiryDeadline =
      expiry !== null && this.serverClockOffsetMs !== null
        ? expiry - this.serverClockOffsetMs + TOKEN_EXPIRY_GRACE_MS
        : Infinity;
    return Math.min(freshnessDeadline, expiryDeadline);
  }

  /** 以官方回應的 Date 標頭校正官方時鐘差 */
  private recordServerDate(serverDateMs: number | undefined): void {
    if (serverDateMs === undefined) return;
    this.serverClockOffsetMs = serverDateMs - this.now();
  }

  private readMaxDisplayedResults(): number | undefined {
    try {
      const value = this.getMaxDisplayedResults?.();
      return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
    } catch {
      return undefined;
    }
  }

  private static readItemId(itemData: unknown): string | null {
    const id =
      itemData && typeof itemData === 'object' ? (itemData as { id?: unknown }).id : undefined;
    return typeof id === 'string' && id.trim() ? id : null;
  }

  /**
   * 單筆結果渲染交易：計算官方上方應顯示的筆數（實際保留數；篩選中為該連線筆數），
   * 交由 Host Adapter 渲染並淘汰超出上限的最舊結果，成功後登記結果歸屬。
   */
  private async renderIntoHost(input: {
    batchId: string;
    sourceSearchId: string;
    token: string;
    itemData: unknown;
    ownerKey: string;
    expectedEpoch?: number;
  }): Promise<boolean> {
    if (input.expectedEpoch !== undefined && input.expectedEpoch !== this.clearEpoch) {
      return false;
    }
    const maxResults = this.readMaxDisplayedResults();
    const itemId = LiveSearchPrimaryRuntime.readItemId(input.itemData);
    // 同一 token 可能帶多件物品，以 token + itemId 區分展示區的每一格
    const entryKey = itemId ? `${input.token}#${itemId}` : input.token;
    const displayTotal = itemId
      ? this.resultDisplay.projectDisplayTotal(entryKey, input.ownerKey, maxResults)
      : this.resultDisplay.displayTotal();
    const outcome = await this.hostClient.renderResult({
      localId: this.displayLocalId,
      batchId: input.batchId,
      sourceSearchId: input.sourceSearchId,
      token: input.token,
      itemData: input.itemData,
      total: displayTotal,
      maxResults,
    });
    if (!outcome.success) return false;
    if (
      this.disposed ||
      (input.expectedEpoch !== undefined && input.expectedEpoch !== this.clearEpoch)
    ) {
      return false;
    }
    this.cumulativeRenderedTotal += 1;
    if (itemId) {
      this.resultDisplay.record(itemId, input.ownerKey, maxResults, entryKey);
    }
    return true;
  }

  /** 將官方上方顯示的筆數同步為目前實際應顯示的數量。 */
  private syncHostDisplayTotal(): void {
    if (this.disposed || typeof this.hostClient.syncTotal !== 'function') return;
    void this.hostClient
      .syncTotal({ localId: this.displayLocalId, total: this.resultDisplay.displayTotal() })
      .catch(() => {});
  }

  /** 僅顯示指定連線（canonical key）的結果；null 表示顯示全部。 */
  public setResultFilter(ownerKey: string | null): void {
    if (this.disposed) return;
    const next = typeof ownerKey === 'string' && ownerKey.trim() ? ownerKey.trim() : null;
    if (next === this.resultDisplay.getFilter()) return;
    this.resultDisplay.setFilter(next);
    this.syncHostDisplayTotal();
    this.notifyListeners();
  }

  /** 重置本地展示結果計數、篩選狀態與來源標籤（共用 clearResults 與 teardownAllSubscriptions） */
  private resetDisplayedResultsState(): void {
    this.cumulativeRenderedTotal = 0;
    this.resultDisplay.clear();
  }

  /**
   * 清空官方展示區的已渲染結果，但不停止任何監聽中的 WebSocket 連線或重設聯盟鎖定。
   * 須待 Host 重置成功後才清除本地計數、篩選與來源標籤，並遞增 clearEpoch 避免進行中任務回寫舊結果。
   */
  public async clearResults(): Promise<HostCommandOutcome> {
    if (this.disposed) {
      return { success: false, error: 'Runtime already disposed' };
    }

    const league = this.lastContainerLeague ?? this.runtimeLeague ?? this.activeTargetLeague;
    let outcome: HostCommandOutcome = { success: true };
    if (league) {
      const realm = this.gameVersion === 'poe2' ? 'poe2' : 'pc';
      outcome = await this.hostClient.ensureContainer({
        localId: this.displayLocalId,
        league,
        realm,
        resetResults: true,
      });
      if (!outcome.success || this.disposed) {
        return outcome;
      }
    }

    this.clearEpoch += 1;
    for (const queued of this.queue) {
      queued.subCtx.pendingTokens.delete(queued.token);
    }
    this.queue = [];
    this.resetDisplayedResultsState();
    this.notifyListeners();
    return outcome;
  }

  public getResultFilter(): string | null {
    return this.resultDisplay.getFilter();
  }

  public getRuntimeLeague(): string | null {
    return this.runtimeLeague;
  }

  public getRuntimeGameVersion(): PoeVersion {
    return this.gameVersion;
  }

  public getDisplayLocalId(): string {
    return this.displayLocalId;
  }

  public getCumulativeRenderedTotal(): number {
    return this.cumulativeRenderedTotal;
  }

  public getSubscriptions(): Readonly<LiveSearchSubscription>[] {
    return Array.from(this.subscriptions.values()).map((ctx) => ({ ...ctx.subscription }));
  }

  public getSubscription(id: string): Readonly<LiveSearchSubscription> | undefined {
    const ctx = this.subscriptions.get(id);
    return ctx ? { ...ctx.subscription } : undefined;
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  public read(): Readonly<LiveSearchPrimaryViewSnapshot> {
    return this.getSnapshot();
  }

  public getSnapshot(): Readonly<LiveSearchPrimaryViewSnapshot> {
    const resultFilterKey = this.resultDisplay.getFilter();
    const displayedResultCount = this.resultDisplay.totalCount();
    const resultCountsByOwner = this.resultDisplay.getOwnerCounts();
    return {
      gameVersion: this.gameVersion,
      runtimeLeague: this.runtimeLeague,
      cumulativeRenderedTotal: this.cumulativeRenderedTotal,
      subscriptions: this.getSubscriptions(),
      rateLimit: this.fetchRateGate.getStateSnapshot(),
      ...(this.droppedGroups.size > 0 ? { droppedGroups: this.readDroppedGroups() } : {}),
      ...(displayedResultCount > 0 ? { displayedResultCount } : {}),
      ...(displayedResultCount > 0 ? { resultCountsByOwner } : {}),
      ...(resultFilterKey ? { resultFilterKey } : {}),
    };
  }

  public subscribe(
    listener: (snapshot: Readonly<LiveSearchPrimaryViewSnapshot>) => void,
  ): () => void {
    if (this.disposed) {
      try {
        listener(this.getSnapshot());
      } catch (err) {
        console.error(
          '[PoeXD LiveSearch] Error in primary view listener on disposed subscribe:',
          err,
        );
      }
      return () => {};
    }

    this.listeners.add(listener);
    try {
      listener(this.getSnapshot());
    } catch (err) {
      console.error('[PoeXD LiveSearch] Error in primary view listener on initial subscribe:', err);
    }

    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyListeners(): void {
    const snapshot = this.getSnapshot();
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(snapshot);
      } catch (err) {
        console.error('[PoeXD LiveSearch] Error in primary view listener notification:', err);
      }
    }
  }

  /**
   * 透過官方 Trade 網址解析、驗證並建立訂閱（LiveSearchPrimaryController 入口）
   * 無效 URL 零 Host 介入、零 WebSocket 副作用
   */
  public async addFromUrl(
    url: string,
    options?: { name?: string; sourceBookmarkId?: string },
  ): Promise<AddSubscriptionOutcome> {
    if (typeof url !== 'string' || !url.trim()) {
      return { success: false, error: t('liveSearch.error.invalidUrlRequired') };
    }

    const subscription = createLiveSearchSubscriptionFromUrl(url.trim(), options);
    if (!subscription) {
      return {
        success: false,
        error: t('liveSearch.error.invalidUrlFormat'),
      };
    }

    return this.addSubscription(subscription);
  }

  /**
   * 手動重試訂閱（LiveSearchPrimaryController 入口）
   */
  public retry(subscriptionId: string): LiveSearchRetryOutcome {
    if (typeof subscriptionId === 'string' && subscriptionId.trim()) {
      return this.retrySubscription(subscriptionId.trim());
    }
    return { success: false, error: t('liveSearch.error.invalidSubscriptionId') };
  }

  /**
   * 移除訂閱（LiveSearchPrimaryController 入口）
   */
  public remove(subscriptionId: string): void {
    if (typeof subscriptionId === 'string' && subscriptionId.trim()) {
      this.removeSubscription(subscriptionId.trim());
    }
  }

  /**
   * 清空所有訂閱並解除聯盟鎖定（LiveSearchPrimaryController 入口）
   */
  public async teardownAll(options?: { targetLeague?: string }): Promise<void> {
    await this.teardownAllSubscriptions(options);
  }

  /**
   * 新增並啟動 LiveSearch 訂閱
   * 包含前置權威版本檢查與並發安全序列化 (Mutex)
   */
  public async addSubscription(
    subscription: LiveSearchSubscription,
  ): Promise<AddSubscriptionOutcome> {
    if (this.disposed) {
      return { success: false, error: 'Runtime already disposed' };
    }

    if (!subscription || typeof subscription !== 'object') {
      return { success: false, error: 'Invalid subscription: id and searchId are required' };
    }

    // Boundary snapshot: 防止 caller 在 validation 或 async 執行期間 mutate 原始物件
    const candidate: LiveSearchSubscription = { ...subscription };

    if (!candidate.id?.trim() || !candidate.searchId?.trim()) {
      return { success: false, error: 'Invalid subscription: id and searchId are required' };
    }

    if (!candidate.league?.trim()) {
      return { success: false, error: 'Invalid subscription: league is required' };
    }

    // 1. Subscription canonical identity 完整性驗證 (URL vs fields, id vs sourceBookmarkId)
    const validation = validateSubscriptionIdentity(candidate);
    if (!validation.valid) {
      return {
        success: false,
        error: validation.error || 'Invalid subscription identity',
      };
    }

    // 2. 嚴格在 Host side effect 前拒絕版本不符
    if (candidate.gameVersion !== this.gameVersion) {
      return {
        success: false,
        error: `Game version mismatch: primary page runtime is locked to '${this.gameVersion}', but subscription requested '${candidate.gameVersion}'`,
      };
    }

    const next = this.addSubscriptionMutex.then(() => this.internalAddSubscription(candidate));
    this.addSubscriptionMutex = next.catch(() => {});
    return next;
  }

  private async internalAddSubscription(
    subscription: LiveSearchSubscription,
  ): Promise<AddSubscriptionOutcome> {
    if (this.disposed) {
      return { success: false, error: 'Runtime already disposed' };
    }

    const subLeague = subscription.league.trim().toLowerCase();

    if (this.subscriptions.has(subscription.id)) {
      return { success: false, error: `Subscription with id '${subscription.id}' already exists` };
    }

    // 0. Canonical Search Identity Duplicate 權威驗證：同一 Search Identity 在同一 Runtime 內最多只能存在一個 subscription
    for (const ctx of this.subscriptions.values()) {
      if (
        isSameTradeSearchIdentity(
          {
            gameVersion: ctx.subscription.gameVersion,
            league: ctx.subscription.league,
            searchId: ctx.subscription.searchId,
          },
          {
            gameVersion: subscription.gameVersion,
            league: subscription.league,
            searchId: subscription.searchId,
          },
        )
      ) {
        return {
          success: false,
          error: `Duplicate subscription: search '${subscription.searchId}' in league '${subscription.league}' is already active`,
        };
      }
    }

    // 1. Session Scope & League 鎖定檢查
    if (this.activeTargetLeague !== null && this.activeTargetLeague !== subLeague) {
      return {
        success: false,
        error: `League mismatch: runtime target league is '${this.activeTargetLeague}', but subscription requested '${subLeague}'`,
      };
    }

    if (this.runtimeLeague === null) {
      // 第一個 subscription 鎖定 runtime league
      const realm = this.gameVersion === 'poe2' ? 'poe2' : 'pc';
      const ensureResult = await this.hostClient.ensureContainer({
        localId: this.displayLocalId,
        league: subscription.league.trim(),
        realm,
      });

      if (!ensureResult.success) {
        return {
          success: false,
          error: `Failed to ensure display container on host: ${ensureResult.error || 'Unknown error'}`,
        };
      }

      this.runtimeLeague = subLeague;
      this.lastContainerLeague = subscription.league.trim();
    } else {
      // 驗證後續 subscription 必須 league 完全一致
      if (this.runtimeLeague !== subLeague) {
        return {
          success: false,
          error: `League mismatch: runtime locked to '${this.runtimeLeague}', but subscription requested '${subLeague}'`,
        };
      }
    }

    // 2. 建立專屬 Connection Session 與 SubscriptionContext
    const wsUrl = buildLiveSearchWebSocketUrl(
      this.origin,
      subscription.gameVersion,
      subscription.league.trim(),
      subscription.searchId.trim(),
    );

    const subCtx: SubscriptionContext = {
      subscription: {
        ...subscription,
        league: subscription.league.trim(),
        status: 'connecting',
      },
      session: null as unknown as ILiveSearchConnectionSession,
      pendingTokens: new Set<string>(),
      processedTokens: new Set<string>(),
    };

    const session = this.sessionFactory({
      wsUrl,
      webSocketFactory: this.webSocketFactory,
      openScheduler: this.openScheduler,
      policy: this.reconnectPolicy,
      scheduler: this.scheduler,
      random: this.random,
      handlers: {
        onStatusChange: (status, metadata) => {
          subCtx.subscription.status = status;
          subCtx.subscription.errorMessage = metadata?.errorMessage;
          subCtx.subscription.reconnectInSeconds = metadata?.reconnectInSeconds;
          this.notifyListeners();
        },
        onToken: (token) => {
          this.handleReceivedToken(subCtx, token);
        },
      },
    });

    subCtx.session = session;
    this.subscriptions.set(subscription.id, subCtx);
    this.notifyListeners();

    // 3. 啟動 Connection Session (非同步進入 shared openScheduler)
    session.start();

    return { success: true };
  }

  /**
   * 手動重試已處於 terminal error 的訂閱項目
   * 嚴格保持同一 subscription entity, 同一 id, 同一 canonical identity 與同一 processedTokens
   */
  public retrySubscription(subscriptionId: string): LiveSearchRetryOutcome {
    if (this.disposed) {
      return { success: false, error: 'Runtime already disposed' };
    }

    const subCtx = this.subscriptions.get(subscriptionId);
    if (!subCtx) {
      return {
        success: false,
        error: t('liveSearch.error.subscriptionNotFound', { id: subscriptionId }),
      };
    }

    return subCtx.session.retry();
  }

  /**
   * 移除特定 subscription 並終止其連線 session
   * 注意：依據契約，即使 subscriptions 降為 0，已鎖定之 league scope 仍保留至 teardown
   */
  public removeSubscription(subscriptionId: string): void {
    const subCtx = this.subscriptions.get(subscriptionId);
    if (!subCtx) return;

    subCtx.subscription.status = 'closed';
    subCtx.activeCancelWait?.();
    subCtx.activeCancelWait = undefined;
    subCtx.pendingTokens.clear();
    subCtx.session.stop();
    this.subscriptions.delete(subscriptionId);
    this.notifyListeners();
  }

  /**
   * 系統性終止並清空目前 Runtime 的所有訂閱連線，並正式解除 runtimeLeague 鎖定
   * 用於 League Switch 領域操作，回到可由新聯盟首筆訂閱重新鎖定的純淨狀態
   */
  public async teardownAllSubscriptions(options?: { targetLeague?: string }): Promise<void> {
    if (this.disposed) return;

    const next = this.addSubscriptionMutex.then(async () => {
      if (this.disposed) return;

      for (const subCtx of this.subscriptions.values()) {
        subCtx.subscription.status = 'closed';
        subCtx.activeCancelWait?.();
        subCtx.activeCancelWait = undefined;
        subCtx.pendingTokens.clear();
        subCtx.session.stop();
      }
      this.subscriptions.clear();
      this.queue = [];
      this.activeQueueWaitCancel?.();
      this.activeQueueWaitCancel = undefined;
      this.droppedGroups = new Map();
      this.runtimeLeague = null;
      this.clearEpoch += 1;
      this.resetDisplayedResultsState();
      this.notifyListeners();

      const targetLeague = options?.targetLeague?.trim();
      if (targetLeague) {
        const realm = this.gameVersion === 'poe2' ? 'poe2' : 'pc';
        const ensureResult = await this.hostClient.ensureContainer({
          localId: this.displayLocalId,
          league: targetLeague,
          realm,
          resetResults: true,
        });
        if (!ensureResult.success) {
          throw new Error(
            `Failed to reset display container on host: ${ensureResult.error || 'Unknown error'}`,
          );
        }
        this.activeTargetLeague = targetLeague.toLowerCase();
        this.lastContainerLeague = targetLeague;
      }
    });
    this.addSubscriptionMutex = next.catch(() => {});
    return next;
  }

  /**
   * 開發測試用：直接以假資料呼叫 Host Adapter 渲染，驗證官方展示區在大量結果下的表現。
   * 絕不建立 WebSocket、不呼叫 /fetch；與真實結果共用同一條 render 序列語意（逐筆提交）。
   */
  public async renderSyntheticResults(
    league: string,
    items: readonly SyntheticLiveSearchResult[],
  ): Promise<SyntheticRenderOutcome> {
    if (this.disposed) return { rendered: 0, failed: items.length, error: 'Runtime disposed' };
    const targetLeague = league.trim();
    if (!targetLeague) return { rendered: 0, failed: items.length, error: 'League required' };
    if (this.runtimeLeague === null && this.activeTargetLeague === null) {
      const ensureResult = await this.hostClient.ensureContainer({
        localId: this.displayLocalId,
        league: targetLeague,
        realm: this.gameVersion === 'poe2' ? 'poe2' : 'pc',
      });
      if (!ensureResult.success) {
        return { rendered: 0, failed: items.length, error: ensureResult.error };
      }
      this.lastContainerLeague = targetLeague;
    }
    let rendered = 0;
    let failed = 0;
    for (const item of items) {
      if (this.disposed) break;
      try {
        const ok = await this.renderIntoHost({
          batchId: `dev_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
          sourceSearchId: item.sourceSearchId,
          token: `dev_${item.itemData.id}`,
          itemData: item.itemData,
          ownerKey: item.ownerKey,
        });
        if (!ok) {
          failed++;
          continue;
        }
        rendered++;
      } catch {
        failed++;
      }
    }
    this.notifyListeners();
    return { rendered, failed };
  }

  /**
   * 重置未讀計數提示
   */
  public async resetUnread(): Promise<HostCommandOutcome> {
    if (this.disposed) {
      return { success: false, error: 'Runtime already disposed' };
    }
    return this.hostClient.resetUnread({ localId: this.displayLocalId });
  }

  /**
   * 釋放 Runtime 所有資源 (WebSockets, Queue, RateGate, Subscriptions)
   */
  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.unsubRateGate?.();
    this.unsubRateGate = null;
    this.openScheduler.dispose();
    this.fetchRateGate.dispose();

    for (const subCtx of this.subscriptions.values()) {
      subCtx.subscription.status = 'closed';
      subCtx.activeCancelWait?.();
      subCtx.activeCancelWait = undefined;
      subCtx.pendingTokens.clear();
      subCtx.session.dispose();
    }
    this.subscriptions.clear();
    this.queue = [];
    this.activeQueueWaitCancel?.();
    this.activeQueueWaitCancel = undefined;
    this.droppedGroups = new Map();
    this.resultDisplay.dispose();
    this.hostClient.dispose();
    this.notifyListeners();
    this.listeners.clear();
  }

  /** 清除單一搜尋（canonical key）的已略過計數 */
  public dismissDroppedGroup(ownerKey: string): void {
    if (this.disposed || typeof ownerKey !== 'string') return;
    if (!this.droppedGroups.has(ownerKey)) return;
    const next = new Map(this.droppedGroups);
    next.delete(ownerKey);
    this.droppedGroups = next;
    this.notifyListeners();
  }

  /** 清除所有已略過計數 */
  public clearDroppedGroups(): void {
    if (this.disposed || this.droppedGroups.size === 0) return;
    this.droppedGroups = new Map();
    this.notifyListeners();
  }

  /** 最近略過者在前 */
  private readDroppedGroups(): Readonly<LiveSearchDroppedGroup>[] {
    return [...this.droppedGroups.values()]
      .sort((a, b) => b.lastDroppedAt - a.lastDroppedAt)
      .map((group) => ({ ...group, counts: { ...group.counts } }));
  }

  private countDroppedToken(input: {
    subCtx: SubscriptionContext;
    droppedAt: number;
    reason: LiveSearchDroppedReason;
  }): void {
    const { subscription } = input.subCtx;
    const ownerKey = getTradeSearchCanonicalKey({
      gameVersion: this.gameVersion,
      league: subscription.league,
      searchId: subscription.searchId,
    });
    const previous = this.droppedGroups.get(ownerKey);
    const counts = previous?.counts ?? { expired: 0, 'rate-limit-cooldown': 0 };
    const sourceName = subscription.name || previous?.sourceName;
    const next = new Map(this.droppedGroups);
    next.set(ownerKey, {
      ownerKey,
      searchId: subscription.searchId,
      league: subscription.league,
      gameVersion: subscription.gameVersion,
      ...(sourceName ? { sourceName } : {}),
      total: (previous?.total ?? 0) + 1,
      counts: { ...counts, [input.reason]: counts[input.reason] + 1 },
      lastDroppedAt: input.droppedAt,
    });
    this.droppedGroups = next;
  }

  /**
   * 這筆 token 現在還值不值得抓：已過期限回 'expired'；仍在冷卻且解禁時已過期限回
   * 'rate-limit-cooldown'（等不到，不必空等）；否則回 null。
   */
  private classifyStaleToken(
    token: string,
    receivedAt: number,
    nowMs: number,
    nextAllowedAtMs: number,
  ): LiveSearchDroppedReason | null {
    const deadline = this.tokenDeadlineMs(token, receivedAt);
    if (nowMs > deadline) return 'expired';
    if (nextAllowedAtMs > nowMs && nextAllowedAtMs > deadline) return 'rate-limit-cooldown';
    return null;
  }

  private pruneExpiredQueueTasks(nowMs: number, nextAllowedAtMs: number): void {
    if (this.queue.length === 0) return;

    let droppedAny = false;
    const kept: PipelineTask[] = [];

    for (const task of this.queue) {
      if (task.subCtx.subscription.status === 'closed' || task.epoch !== this.clearEpoch) {
        task.subCtx.pendingTokens.delete(task.token);
        continue;
      }

      const reason = this.classifyStaleToken(task.token, task.receivedAt, nowMs, nextAllowedAtMs);
      if (reason) {
        task.subCtx.pendingTokens.delete(task.token);
        this.countDroppedToken({
          subCtx: task.subCtx,
          droppedAt: nowMs,
          reason,
        });
        droppedAny = true;
        continue;
      }

      kept.push(task);
    }

    this.queue = kept;
    if (droppedAny) {
      this.notifyListeners();
    }
  }

  /**
   * 處理 Connection Session 交付之 Token
   * 執行 Source-Scoped Dedup (pendingTokens, processedTokens)
   * 若處於速率限制且剩餘冷卻已超過新鮮度上限，立即移入已丟棄清單讓使用者知悉
   */
  private handleReceivedToken(subCtx: SubscriptionContext, token: string): void {
    if (this.disposed || subCtx.subscription.status === 'closed') return;

    // Source-scoped dedup: 同一 subscription 內若仍在 pending 或已 processed 直接略過
    // 注意：processedTokens 屬於 SubscriptionContext，跨 WebSocket reconnect 始終保留！
    if (subCtx.pendingTokens.has(token) || subCtx.processedTokens.has(token)) {
      return;
    }

    const nowMs = this.now();
    const nextAllowedAtMs = this.fetchRateGate.getStateSnapshot().nextAllowedAtMs;
    const staleReason = this.classifyStaleToken(token, nowMs, nowMs, nextAllowedAtMs);
    if (staleReason) {
      this.countDroppedToken({
        subCtx,
        droppedAt: nowMs,
        reason: staleReason,
      });
      this.notifyListeners();
      return;
    }

    // 標記為 pending，避免在 in-flight 期間被重複推入佇列
    subCtx.pendingTokens.add(token);

    // 推入序列化 Pipeline Queue（記錄入佇列當下 clearEpoch 與 receivedAt）
    this.enqueueTask({
      subCtx,
      token,
      epoch: this.clearEpoch,
      receivedAt: nowMs,
    });

    this.emitResultTokenAccepted(subCtx);
  }

  private emitOwnerEvent(
    listener: ((event: LiveSearchResultTokenAcceptedEvent) => void) | undefined,
    subCtx: SubscriptionContext,
    label: string,
  ): void {
    if (!listener) return;
    try {
      listener({
        ownerKey: getTradeSearchCanonicalKey({
          gameVersion: this.gameVersion,
          league: subCtx.subscription.league,
          searchId: subCtx.subscription.searchId,
        }),
      });
    } catch (err) {
      console.error(
        `[PoeXD LiveSearch] ${label} listener failed:`,
        err instanceof Error ? err.name : 'unknown error',
      );
    }
  }

  private emitResultDelivered(subCtx: SubscriptionContext): void {
    this.emitOwnerEvent(this.onResultDelivered, subCtx, 'Result delivered');
  }

  private emitResultTokenAccepted(subCtx: SubscriptionContext): void {
    this.emitOwnerEvent(this.onResultTokenAccepted, subCtx, 'Result token');
  }

  private enqueueTask(task: PipelineTask): void {
    this.queue.push(task);
    void this.processQueue();
  }

  /**
   * 序列化處理佇列，手動補抓優先；一般任務先等 Rate Gate 解禁並清理過期項目，再依偏好（最新優先 LIFO 或依序 FIFO）取出執行
   */
  private async processQueue(): Promise<void> {
    if (this.isProcessingQueue || this.disposed) return;
    this.isProcessingQueue = true;

    try {
      while (this.queue.length > 0 && !this.disposed) {
        const nowBeforeWait = this.now();
        const nextAllowedBeforeWait = this.fetchRateGate.getStateSnapshot().nextAllowedAtMs;
        this.pruneExpiredQueueTasks(nowBeforeWait, nextAllowedBeforeWait);

        if (this.queue.length === 0) {
          break;
        }

        if (
          typeof this.fetchRateGate.waitForAdmission === 'function' &&
          nextAllowedBeforeWait > nowBeforeWait
        ) {
          const admitted = await this.fetchRateGate.waitForAdmission({
            shouldAbort: () => this.disposed || this.queue.length === 0,
            onRegisterCancel: (cancelWait) => {
              this.activeQueueWaitCancel = cancelWait;
            },
          });
          this.activeQueueWaitCancel = undefined;
          if (!admitted || this.disposed) {
            continue;
          }
          this.pruneExpiredQueueTasks(
            this.now(),
            this.fetchRateGate.getStateSnapshot().nextAllowedAtMs,
          );
        }

        if (this.queue.length === 0) {
          break;
        }

        const fetchOrder = this.readFetchOrder();
        const task = fetchOrder === 'oldest' ? this.queue.shift() : this.queue.pop();
        if (!task) break;

        // 若該 subscription 已被移除或關閉，跳過此任務並清理 pending 狀態
        if (task.subCtx.subscription.status === 'closed') {
          task.subCtx.pendingTokens.delete(task.token);
          continue;
        }

        await this.executePipelineTask(task);
      }
    } finally {
      this.activeQueueWaitCancel = undefined;
      this.isProcessingQueue = false;
    }
  }

  /** `/fetch` 抓取：順便以回應的 Date 標頭校正官方時鐘，成功時逐件通知 onResultFetched */
  private async fetchTradeItemPayload(
    input: LiveSearchItemFetchRequest & { league: string },
  ): Promise<LiveSearchItemFetchResult> {
    const fetched = await fetchLiveSearchItem(this.fetchRateGate, this.origin, input);
    this.recordServerDate(fetched.serverDateMs);
    if (!fetched.ok) return fetched;
    for (const itemData of fetched.items) {
      try {
        this.onResultFetched?.({ itemData, searchId: input.searchId, league: input.league });
      } catch (error) {
        console.error('[PoeXD LiveSearch] Error in result fetched listener:', error);
      }
    }
    return fetched;
  }

  /**
   * 一個推播 token 可能對應多件物品：逐件渲染，每件各自一個 batch。
   * 回傳成功渲染的件數；途中清空結果或關閉連線就停止。
   */
  private async renderFetchedItems(
    subCtx: SubscriptionContext,
    token: string,
    items: readonly object[],
    epoch: number,
  ): Promise<number> {
    const ownerKey = getTradeSearchCanonicalKey({
      gameVersion: this.gameVersion,
      league: subCtx.subscription.league,
      searchId: subCtx.subscription.searchId,
    });
    let rendered = 0;
    for (const itemData of items) {
      if (this.disposed || subCtx.subscription.status === 'closed') break;
      const ok = await this.renderIntoHost({
        batchId: `batch_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
        sourceSearchId: subCtx.subscription.searchId,
        token,
        itemData,
        ownerKey,
        expectedEpoch: epoch,
      });
      if (ok) rendered += 1;
      else if (epoch !== this.clearEpoch) break;
    }
    return rendered;
  }

  /**
   * 執行單一 Pipeline 任務:
   * 1. 透過 LiveSearchFetchRateGate 發送官方 HTTP /fetch（設 maxRateLimitRetries: 0，遇 429 交回排程器依新鮮度與優先權重算）
   * 2. 成功則計算 cumulative total，呼叫 Host Client 注入
   * 3. Host Client 回報成功後才遞增 total、移除 pending、標記 processed 並觸發 onResultDelivered
   * 4. 任何失敗均移除 pending 但不標記 processed，允許未來重試
   */
  private async executePipelineTask(task: PipelineTask): Promise<void> {
    const { subCtx, token, epoch: taskEpoch } = task;
    if (taskEpoch !== this.clearEpoch) {
      subCtx.pendingTokens.delete(token);
      return;
    }

    // 1. PoeXD 經由 FetchRateGate 發起 HTTP /fetch（429 不在 gate 內阻塞重試，交回 processQueue 統一排程）
    const fetched = await this.fetchTradeItemPayload({
      gameVersion: subCtx.subscription.gameVersion,
      token,
      searchId: subCtx.subscription.searchId,
      league: subCtx.subscription.league,
      shouldAbort: () => this.disposed || subCtx.subscription.status === 'closed',
      onRegisterCancel: (cancelWait) => {
        subCtx.activeCancelWait = cancelWait;
      },
      maxRateLimitRetries: 0,
    });
    subCtx.activeCancelWait = undefined;

    if (!fetched.ok) {
      // 官方判定 token 已過期（推播 token 只有數秒效期）：記入已略過，讓使用者知道漏了這筆
      if (
        fetched.kind === 'token-rejected' &&
        !this.disposed &&
        subCtx.subscription.status !== 'closed' &&
        taskEpoch === this.clearEpoch
      ) {
        subCtx.pendingTokens.delete(token);
        this.countDroppedToken({
          subCtx,
          droppedAt: this.now(),
          reason: 'expired',
        });
        this.notifyListeners();
        return;
      }

      if (
        fetched.status === 429 &&
        !this.disposed &&
        subCtx.subscription.status !== 'closed' &&
        taskEpoch === this.clearEpoch
      ) {
        const nowMs = this.now();
        const nextAllowedAtMs = this.fetchRateGate.getStateSnapshot().nextAllowedAtMs;
        const staleReason = this.classifyStaleToken(token, task.receivedAt, nowMs, nextAllowedAtMs);

        if (staleReason) {
          subCtx.pendingTokens.delete(token);
          this.countDroppedToken({
            subCtx,
            droppedAt: nowMs,
            reason: staleReason,
          });
          this.notifyListeners();
          return;
        }

        const retriesSoFar = task.rateLimitRetries ?? 0;
        if (retriesSoFar < MAX_PIPELINE_429_RETRIES) {
          this.queue.unshift({
            ...task,
            rateLimitRetries: retriesSoFar + 1,
          });
          return;
        }
      }

      // Fetch 被取消或失敗：移除 pending，不累積 total，不標記 processed (允許重試)
      subCtx.pendingTokens.delete(token);
      return;
    }

    if (this.disposed || subCtx.subscription.status === 'closed' || taskEpoch !== this.clearEpoch) {
      subCtx.pendingTokens.delete(token);
      return;
    }

    try {
      const rendered = await this.renderFetchedItems(subCtx, token, fetched.items, taskEpoch);
      if (rendered > 0) {
        // 唯有在 Host 回報成功後，才遞增 cumulative total、轉入 processedTokens 並通知已實際抓取渲染
        subCtx.pendingTokens.delete(token);
        subCtx.processedTokens.add(token);
        this.emitResultDelivered(subCtx);
        this.notifyListeners();
      } else {
        // Host 回報失敗：移除 pending，total 不變，允許重試
        subCtx.pendingTokens.delete(token);
      }
    } catch {
      // 例外發生：移除 pending，total 不變，允許重試
      subCtx.pendingTokens.delete(token);
    }
  }
}

/**
 * SaleLedgerCoordinator：Background 唯一的 Sale Record 帳本協調器（ADR-0025）。
 *
 * - 被動擷取：市集頁看到官方 history 回應時送進 `ingest`，以分區 + item_id 去重。
 * - 定時輪詢：每個 (gameVersion, realm) 只挑一個已登入的官方市集分頁，透過它送同源請求，
 *   多開分頁也不會重複送；限速剩餘次數 ≤ 5、官方懲罰或 429 期間一律跳過。
 *   間隔以 (gameVersion, realm) 計，分頁切換聯盟不會讓下一次輪詢提早。
 * - 同步來源：列出開著的市集分頁（版本、伺服器、帳號）與官方聯盟清單（快取）。
 * - 匯率：新紀錄依 `planValuation` 鎖定或回填，網路失敗不影響寫入，之後可再回填。
 */
import type { CurrencyRateSnapshot } from '../price-comparison';
import type { PoeVersion } from '../trade-context';
import type { TradeLeague } from '../trade-leagues';
import type { TradeRealmId } from '../trade-realms';
import {
  AUTO_SYNC_BUDGET,
  decideRateLimit,
  MANUAL_SYNC_BUDGET,
  readAccountRateLimit,
  type AccountRateLimitState,
  type RateLimitDecision,
  type RateLimitHeaders,
  type SyncBudget,
} from './rate-limit';
import type { SaleLedgerStore, SalePartitionSummary } from './ledger-store';
import {
  normalizeAccount,
  normalizeLeague,
  parseTradeHistoryEntries,
  UNIDENTIFIED_ACCOUNT,
  type LeagueKey,
  type SalePartition,
  type SaleRecord,
} from './sale-record';
import {
  isCompletedUtcDay,
  planValuation,
  valuationFromSnapshot,
  type SaleRateSource,
} from './sale-valuation';

export const SALE_POLLING_INTERVALS = [30, 60, 120, 180, 360] as const;
export type SalePollingInterval = (typeof SALE_POLLING_INTERVALS)[number];

export interface SalePollingSettings {
  readonly enabled: boolean;
  readonly intervalMinutes: SalePollingInterval;
}

export const DEFAULT_SALE_POLLING_SETTINGS: SalePollingSettings = {
  enabled: true,
  intervalMinutes: 60,
};

export interface SalePollingSettingsStore {
  get(): Promise<SalePollingSettings>;
  set(settings: SalePollingSettings): Promise<void>;
}

/** 每個 (gameVersion, realm) 最後一次送出 history 請求的時間（自動或手動） */
export interface SalePollScheduleStore {
  get(group: string): Promise<number | undefined>;
  set(group: string, at: number): Promise<void>;
}

/** 官方聯盟清單的快取時間：清單很少變動，不必每次開頁都重抓 */
export const SALE_LEAGUE_CACHE_MS = 60 * 60_000;

export interface SaleLeagueCacheEntry {
  readonly at: number;
  readonly leagues: readonly TradeLeague[];
}

export interface SaleLeagueCacheStore {
  get(group: string): Promise<SaleLeagueCacheEntry | undefined>;
  set(group: string, entry: SaleLeagueCacheEntry): Promise<void>;
}

/** 一個開著的官方市集分頁（由 content script 回報） */
export interface RelayTab {
  readonly tabId: number;
  readonly gameVersion: PoeVersion;
  readonly realm: TradeRealmId;
  /** 分頁目前的聯盟；無法得知時省略 */
  readonly league?: string;
  /** 頁面上讀到的登入帳號；未登入或讀不到時為 null */
  readonly account: string | null;
}

export interface RelayHistoryResponse {
  readonly status: number;
  readonly payload: unknown;
  readonly headers: RateLimitHeaders;
  readonly account: string | null;
}

/** 透過官方市集分頁送同源請求（避開 Background 直接請求遇到的 Cloudflare） */
export interface TradeTabRelay {
  listTabs(): Promise<RelayTab[]>;
  fetchHistory(tab: RelayTab, league: string): Promise<RelayHistoryResponse>;
  /** 官方聯盟清單；失敗時回傳空陣列 */
  fetchLeagues(tab: RelayTab): Promise<TradeLeague[]>;
}

/** 可同步的來源：一個 (gameVersion, realm) 的市集分頁與它的官方聯盟清單 */
export interface SaleSyncSource {
  readonly gameVersion: PoeVersion;
  readonly realm: TradeRealmId;
  /** 分頁上讀到的登入帳號；讀不到時為 null */
  readonly account: string | null;
  readonly leagues: readonly TradeLeague[];
}

export interface SaleLedgerCoordinatorDeps {
  readonly store: SaleLedgerStore;
  readonly relay: TradeTabRelay;
  readonly rates: SaleRateSource;
  readonly settings: SalePollingSettingsStore;
  readonly schedule?: SalePollScheduleStore;
  readonly leagueCache?: SaleLeagueCacheStore;
  readonly now?: () => number;
}

export interface SaleIngestRequest extends LeagueKey {
  readonly account: string | null;
  readonly entries: unknown;
  readonly status?: number;
  readonly headers?: RateLimitHeaders;
}

export type SaleIngestOutcome =
  | { readonly ok: true; readonly partition: SalePartition; readonly inserted: number }
  | { readonly ok: false; readonly reason: 'invalid-league' };

export type SaleSyncOutcome =
  | {
      readonly ok: true;
      readonly partition: SalePartition;
      readonly inserted: number;
      readonly rateLimit?: AccountRateLimitState;
    }
  | {
      readonly ok: false;
      readonly reason: 'no-tab' | 'busy' | 'http' | 'locked' | 'quota' | 'throttled';
      readonly status?: number;
      readonly retryAt?: number;
      readonly remaining?: number;
    };

export interface SaleSyncTarget {
  readonly gameVersion: PoeVersion;
  readonly realm: TradeRealmId;
  readonly league?: string;
}

export interface SaleLedgerStatus {
  readonly count: number;
  readonly lastSyncAt?: number;
  readonly rateLimit?: AccountRateLimitState;
  readonly autoSync: RateLimitDecision;
}

export type SaleLedgerChange =
  | { readonly type: 'records'; readonly partition: SalePartition; readonly inserted: number }
  | { readonly type: 'valuation'; readonly league: LeagueKey }
  | { readonly type: 'deleted'; readonly league: LeagueKey }
  | { readonly type: 'merged'; readonly to: SalePartition }
  | { readonly type: 'settings'; readonly settings: SalePollingSettings }
  | { readonly type: 'restored' };

export type SaleLedgerListener = (change: SaleLedgerChange) => void;

export function rateLimitAccountKey(realm: TradeRealmId, account: string): string {
  return `${realm}|${account}`;
}

const groupKey = (tab: Pick<RelayTab, 'gameVersion' | 'realm'>) =>
  `${tab.gameVersion}|${tab.realm}`;

export function createSaleLedgerCoordinator(deps: SaleLedgerCoordinatorDeps) {
  const { store, relay, rates, settings } = deps;
  const schedule = deps.schedule ?? createInMemorySalePollScheduleStore();
  const leagueCache = deps.leagueCache ?? createInMemorySaleLeagueCacheStore();
  const now = deps.now ?? Date.now;
  const listeners = new Set<SaleLedgerListener>();
  const inFlight = new Set<string>();
  const leagueRequests = new Map<string, Promise<readonly TradeLeague[]>>();

  const leaguesOf = (
    primary: RelayTab,
    groupTabs: readonly RelayTab[],
  ): Promise<readonly TradeLeague[]> => {
    const key = groupKey(primary);
    const pending = leagueRequests.get(key);
    if (pending) return pending;
    const task = (async (): Promise<readonly TradeLeague[]> => {
      const cached = await leagueCache.get(key);
      if (cached && cached.at + SALE_LEAGUE_CACHE_MS > now()) return cached.leagues;
      const leagues = await relay.fetchLeagues(primary).catch((error: unknown) => {
        console.warn('[MarketAnalytics] 無法取得聯盟清單:', error);
        return [];
      });
      if (leagues.length > 0) {
        await leagueCache.set(key, { at: now(), leagues });
        return leagues;
      }
      // 取得失敗時沿用過期快取；沒有快取再收集同組分頁上的聯盟（不寫入快取）
      if (cached && cached.leagues.length > 0) return cached.leagues;
      const seen = new Set<string>();
      const fallbacks: TradeLeague[] = [];
      for (const tab of groupTabs) {
        const league = normalizeLeague(tab.league);
        if (!league || seen.has(league.toLowerCase())) continue;
        seen.add(league.toLowerCase());
        fallbacks.push({ id: league, text: league });
      }
      return fallbacks;
    })();
    leagueRequests.set(key, task);
    return task.finally(() => leagueRequests.delete(key));
  };

  const emit = (change: SaleLedgerChange) => {
    for (const listener of listeners) {
      try {
        listener(change);
      } catch (error) {
        console.error('[MarketAnalytics] Listener failed:', error);
      }
    }
  };

  const recordRateLimit = async (
    realm: TradeRealmId,
    account: string,
    headers: RateLimitHeaders | undefined,
    status: number,
  ): Promise<AccountRateLimitState | undefined> => {
    // 未辨識帳號也照樣記錄：限速與 429 鎖定不能因為讀不到帳號而失效
    if (!headers) return undefined;
    const state = readAccountRateLimit(headers, status, now());
    if (state) await store.putRateLimit(rateLimitAccountKey(realm, account), state);
    return state;
  };

  /** 依序為紀錄找匯率；同一天的快照只取一次，結束的日子寫入快取 */
  const valuate = async (records: readonly SaleRecord[], observedAt: number) => {
    if (records.length === 0) return 0;
    const live = new Map<string, Promise<CurrencyRateSnapshot | undefined>>();
    const daily = new Map<string, CurrencyRateSnapshot | undefined>();
    let valued = 0;
    for (const record of records) {
      const plan = planValuation(record, observedAt);
      if (plan.kind === 'none' || !record.price) continue;
      try {
        let snapshot: CurrencyRateSnapshot | undefined;
        let source: 'poe-ninja' | 'currency-exchange-cdn';
        if (plan.kind === 'live') {
          source = 'poe-ninja';
          const liveKey = `${record.gameVersion}|${record.league}`;
          if (!live.has(liveKey)) live.set(liveKey, rates.fetchLive(record));
          snapshot = await live.get(liveKey);
        } else {
          source = 'currency-exchange-cdn';
          const bucketKey = { ...record, utcDay: plan.utcDay };
          const dayKey = `${record.gameVersion}|${record.realm}|${record.league}|${plan.utcDay}`;
          if (!daily.has(dayKey)) {
            let cached = await store.getRateBucket(bucketKey);
            if (!cached) {
              cached = await rates.fetchDaily(record, plan.utcDay);
              if (cached && isCompletedUtcDay(plan.utcDay, now())) {
                await store.putRateBucket({
                  gameVersion: record.gameVersion,
                  realm: record.realm,
                  league: record.league,
                  utcDay: plan.utcDay,
                  snapshot: cached,
                });
              }
            }
            daily.set(dayKey, cached);
          }
          snapshot = daily.get(dayKey);
        }
        if (!snapshot) continue;
        const valuation = valuationFromSnapshot(record, snapshot, source, now());
        if (!valuation) continue;
        await store.setValuation(record, record.itemId, valuation);
        valued += 1;
      } catch (error) {
        // 匯率失敗不影響帳本，之後 backfill 會再試
        console.warn('[MarketAnalytics] Valuation failed:', error);
      }
    }
    return valued;
  };

  const ingest = async (request: SaleIngestRequest): Promise<SaleIngestOutcome> => {
    const league = normalizeLeague(request.league);
    if (!league) return { ok: false, reason: 'invalid-league' };
    const partition: SalePartition = {
      gameVersion: request.gameVersion,
      realm: request.realm,
      league,
      account: normalizeAccount(request.account),
    };
    await recordRateLimit(
      partition.realm,
      partition.account,
      request.headers,
      request.status ?? 200,
    );
    const capturedAt = now();
    // 官方 history 頁的被動擷取（含切換聯盟）也算一次觀察，避免隨後輪詢馬上再打一次
    if (request.headers) await schedule.set(groupKey(partition), capturedAt);
    const entries = parseTradeHistoryEntries(request.entries);
    const existing = new Set((await store.listRecords(partition)).map((record) => record.itemId));
    const fresh: SaleRecord[] = entries
      .filter((entry) => !existing.has(entry.itemId))
      .map((entry) => ({ ...partition, ...entry, capturedAt }));
    const inserted = await store.insertRecords(fresh);
    if (inserted > 0) {
      emit({ type: 'records', partition, inserted });
      if ((await valuate(fresh, capturedAt)) > 0) emit({ type: 'valuation', league: partition });
    }
    return { ok: true, partition, inserted };
  };

  const pickTab = (tabs: readonly RelayTab[], target: SaleSyncTarget, requireAccount: boolean) => {
    const candidates = tabs.filter(
      (tab) =>
        tab.gameVersion === target.gameVersion &&
        tab.realm === target.realm &&
        (target.league ?? tab.league) !== undefined &&
        (!requireAccount || tab.account !== null),
    );
    const wanted = target.league?.toLowerCase();
    const matchesLeague = (tab: RelayTab) =>
      wanted !== undefined && tab.league?.toLowerCase() === wanted;
    // 優先選已登入且同聯盟的分頁（與 listSyncSources 一致，避免同網域開了未登入分頁時打到 401）
    return (
      candidates.find((tab) => tab.account !== null && matchesLeague(tab)) ??
      candidates.find((tab) => tab.account !== null) ??
      candidates.find(matchesLeague) ??
      candidates[0]
    );
  };

  const syncThrough = async (
    tab: RelayTab,
    league: string,
    budget: SyncBudget,
  ): Promise<SaleSyncOutcome> => {
    const key = groupKey(tab);
    const account = normalizeAccount(tab.account);
    // 限速是每個帳號一份：同一帳號（例如 PoE 1 與 PoE 2 分頁）一次只送一個請求，
    // 否則兩邊都讀到「還剩 1 次」就會一起送出而超過上限。先佔位再讀狀態，避免讀取期間又有人通過檢查
    const accountKey = rateLimitAccountKey(tab.realm, account);
    const accountLock = `account:${accountKey}`;
    if (inFlight.has(key) || inFlight.has(accountLock)) return { ok: false, reason: 'busy' };
    inFlight.add(key);
    inFlight.add(accountLock);
    try {
      const decision = decideRateLimit(await store.getRateLimit(accountKey), now(), budget);
      if (!decision.allowed) {
        const { allowed: _allowed, ...blocked } = decision;
        return { ok: false, ...blocked };
      }
      await schedule.set(key, now());
      const partition: SalePartition = {
        gameVersion: tab.gameVersion,
        realm: tab.realm,
        league,
        account,
      };
      const previous = await store.getSyncState(partition);
      await store.putSyncState(partition, { ...previous, lastAttemptAt: now() });
      const response = await relay.fetchHistory(tab, league);
      const responseAccount = normalizeAccount(response.account ?? tab.account);
      const rateLimit = await recordRateLimit(
        tab.realm,
        responseAccount,
        response.headers,
        response.status,
      );
      if (response.status < 200 || response.status >= 300) {
        return {
          ok: false,
          reason: response.status === 429 ? 'locked' : 'http',
          status: response.status,
          ...(rateLimit?.blockedUntil !== undefined ? { retryAt: rateLimit.blockedUntil } : {}),
        };
      }
      const outcome = await ingest({
        gameVersion: tab.gameVersion,
        realm: tab.realm,
        league,
        account: responseAccount,
        entries: response.payload,
      });
      if (!outcome.ok) return { ok: false, reason: 'http', status: response.status };
      const synced = await store.getSyncState(outcome.partition);
      await store.putSyncState(outcome.partition, {
        ...synced,
        lastAttemptAt: now(),
        lastSyncAt: now(),
      });
      return {
        ok: true,
        partition: outcome.partition,
        inserted: outcome.inserted,
        ...(rateLimit ? { rateLimit } : {}),
      };
    } finally {
      inFlight.delete(key);
      inFlight.delete(accountLock);
    }
  };

  return {
    ingest,

    async tick(): Promise<SaleSyncOutcome[]> {
      const current = await settings.get();
      if (!current.enabled) return [];
      const tabs = await relay.listTabs();
      const groups = new Map<string, RelayTab>();
      for (const tab of tabs) {
        if (tab.account === null || !tab.league || groups.has(groupKey(tab))) continue;
        groups.set(groupKey(tab), tab);
      }
      const outcomes: SaleSyncOutcome[] = [];
      for (const tab of groups.values()) {
        const league = normalizeLeague(tab.league);
        if (!league) continue;
        const lastAttemptAt = await schedule.get(groupKey(tab));
        const due =
          lastAttemptAt === undefined || lastAttemptAt + current.intervalMinutes * 60_000 <= now();
        if (!due) continue;
        outcomes.push(await syncThrough(tab, league, AUTO_SYNC_BUDGET));
      }
      return outcomes;
    },

    async syncNow(target: SaleSyncTarget): Promise<SaleSyncOutcome> {
      const tab = pickTab(await relay.listTabs(), target, false);
      const league = normalizeLeague(target.league ?? tab?.league);
      if (!tab || !league) return { ok: false, reason: 'no-tab' };
      return syncThrough(tab, league, MANUAL_SYNC_BUDGET);
    },

    /** 每個 (gameVersion, realm) 一筆；優先採用已登入且有聯盟資訊的分頁 */
    async listSyncSources(): Promise<SaleSyncSource[]> {
      const groups = new Map<string, RelayTab[]>();
      for (const tab of await relay.listTabs()) {
        const key = groupKey(tab);
        const list = groups.get(key);
        if (list) list.push(tab);
        else groups.set(key, [tab]);
      }
      return Promise.all(
        [...groups.values()].map(async (groupTabs) => {
          const primary =
            groupTabs.find((tab) => tab.account !== null && tab.league !== undefined) ??
            groupTabs.find((tab) => tab.account !== null) ??
            groupTabs.find((tab) => tab.league !== undefined) ??
            groupTabs[0];
          return {
            gameVersion: primary.gameVersion,
            realm: primary.realm,
            account: primary.account,
            leagues: await leaguesOf(primary, groupTabs),
          };
        }),
      );
    },

    async backfillValuations(): Promise<number> {
      const pending = (await store.listAllRecords()).filter((record) => !record.valuation);
      const valued = await valuate(pending, now());
      if (valued > 0) {
        for (const league of uniqueLeagues(pending)) emit({ type: 'valuation', league });
      }
      return valued;
    },

    listRecords: (partition: SalePartition) => store.listRecords(partition),
    listPartitions: (): Promise<SalePartitionSummary[]> => store.listPartitions(),

    async getStatus(partition: SalePartition): Promise<SaleLedgerStatus> {
      const [records, sync, rateLimit] = await Promise.all([
        store.listRecords(partition),
        store.getSyncState(partition),
        store.getRateLimit(rateLimitAccountKey(partition.realm, partition.account)),
      ]);
      return {
        count: records.length,
        ...(sync?.lastSyncAt !== undefined ? { lastSyncAt: sync.lastSyncAt } : {}),
        ...(rateLimit ? { rateLimit } : {}),
        autoSync: decideRateLimit(rateLimit, now(), AUTO_SYNC_BUDGET),
      };
    },

    async mergeUnidentified(league: LeagueKey, intoAccount: string): Promise<number> {
      const account = normalizeAccount(intoAccount);
      if (account === UNIDENTIFIED_ACCOUNT) return 0;
      const to = { ...league, account };
      const moved = await store.moveRecords({ ...league, account: UNIDENTIFIED_ACCOUNT }, to);
      emit({ type: 'merged', to });
      return moved;
    },

    async deleteLeague(league: LeagueKey): Promise<number> {
      const deleted = await store.deleteLeague(league);
      emit({ type: 'deleted', league });
      return deleted;
    },

    /** 刪除單一帳號在某聯盟的紀錄（資料抽屜逐帳號刪除） */
    async deletePartition(partition: SalePartition): Promise<number> {
      const deleted = await store.deletePartition(partition);
      const { gameVersion, realm, league } = partition;
      emit({ type: 'deleted', league: { gameVersion, realm, league } });
      return deleted;
    },

    /** 清空整個帳本：逐聯盟刪除，讓每個聯盟都廣播一次變動 */
    async clearLedger(): Promise<number> {
      let deleted = 0;
      for (const league of uniqueLeagues(await store.listPartitions())) {
        deleted += await store.deleteLeague(league);
        emit({ type: 'deleted', league });
      }
      return deleted;
    },

    getSettings: () => settings.get(),
    async setSettings(next: SalePollingSettings): Promise<SalePollingSettings> {
      const clean: SalePollingSettings = {
        enabled: Boolean(next.enabled),
        intervalMinutes: SALE_POLLING_INTERVALS.includes(next.intervalMinutes)
          ? next.intervalMinutes
          : DEFAULT_SALE_POLLING_SETTINGS.intervalMinutes,
      };
      await settings.set(clean);
      emit({ type: 'settings', settings: clean });
      return clean;
    },

    notifyRestored: () => emit({ type: 'restored' }),

    subscribe(listener: SaleLedgerListener): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type SaleLedgerCoordinator = ReturnType<typeof createSaleLedgerCoordinator>;

function uniqueLeagues(records: readonly LeagueKey[]): LeagueKey[] {
  const seen = new Map<string, LeagueKey>();
  for (const { gameVersion, realm, league } of records) {
    seen.set(`${gameVersion}|${realm}|${league}`, { gameVersion, realm, league });
  }
  return [...seen.values()];
}

function createInMemoryKeyedStore<V>() {
  const map = new Map<string, V>();
  return {
    get: async (group: string) => map.get(group),
    set: async (group: string, value: V) => {
      map.set(group, value);
    },
  };
}

export function createInMemorySalePollScheduleStore(): SalePollScheduleStore {
  return createInMemoryKeyedStore<number>();
}

export function createInMemorySaleLeagueCacheStore(): SaleLeagueCacheStore {
  return createInMemoryKeyedStore<SaleLeagueCacheEntry>();
}

export function createInMemorySalePollingSettingsStore(
  initial: SalePollingSettings = DEFAULT_SALE_POLLING_SETTINGS,
): SalePollingSettingsStore {
  let current = initial;
  return {
    get: async () => current,
    set: async (next) => {
      current = next;
    },
  };
}

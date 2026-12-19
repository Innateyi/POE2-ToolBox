/**
 * Market Analytics 的 Background 接線（ADR-0025）：IndexedDB 帳本、chrome.alarms 定時輪詢、
 * 透過官方市集分頁代送 history 請求、處理市集統計頁的指令並廣播變動。
 */
import { extensionMessaging } from '../extension-protocol';
import type { EconomyRateService } from '../economy';
import { loadCurrencyExchangeIdMap } from '../tw-currency-exchange';
import { detectTradeContextFromUrl, type PoeVersion } from '../trade-context';
import type { TradeLeague } from '../trade-leagues';
import { resolveTradeRealmId, TRADE_PAGE_MATCH_PATTERNS } from '../trade-realms';
import { MARKET_ANALYTICS_PAGE_PATH } from './background-constants';
import { exportSaleLedgerBackup, importSaleLedgerBackup } from './ledger-backup';
import type { SaleLedgerStore } from './ledger-store';
import { createIndexedDbSaleLedgerStore } from './indexeddb-ledger-store';
import { encodeFocusHash, focusFromTradeUrl, type MarketAnalyticsFocus } from './page-focus';
import {
  parseMarketAnalyticsCommand,
  type MarketAnalyticsChange,
  type MarketAnalyticsCommand,
  type MarketAnalyticsCommandOutcome,
  type MarketAnalyticsTabInfo,
} from './messaging';
import {
  createSaleLedgerCoordinator,
  DEFAULT_SALE_POLLING_SETTINGS,
  SALE_POLLING_INTERVALS,
  type RelayTab,
  type SaleLeagueCacheEntry,
  type SaleLeagueCacheStore,
  type SaleLedgerCoordinator,
  type SalePollingSettings,
  type SalePollingSettingsStore,
  type SalePollScheduleStore,
  type TradeTabRelay,
} from './sale-ledger-coordinator';
import { createDailySnapshotFetcher, type SaleRateSource } from './sale-valuation';
import { isMarketAnalyticsModuleEnabled } from './module-switch';

export const MARKET_ANALYTICS_POLL_ALARM = 'poexd-market-analytics-poll';
/** 鬧鐘每 5 分鐘醒一次；實際是否輪詢由協調器依使用者設定的間隔決定 */
const POLL_ALARM_PERIOD_MINUTES = 5;
const SETTINGS_STORAGE_KEY = 'poexdMarketAnalyticsSettingsV1';
/** 輪詢冷卻時間與官方聯盟清單快取（僅少量協調中繼資料，帳本與匯率本體仍存 IndexedDB） */
const SCHEDULE_STORAGE_KEY = 'poexdMarketAnalyticsPollScheduleV1';
const LEAGUE_CACHE_STORAGE_KEY = 'poexdMarketAnalyticsLeagueCacheV1';
const TAB_MESSAGE_TIMEOUT_MS = 3000;
const RELAY_TIMEOUT_MS = 20_000;

type Messenger = typeof extensionMessaging;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export function parseSalePollingSettings(value: unknown): SalePollingSettings {
  if (!value || typeof value !== 'object') return DEFAULT_SALE_POLLING_SETTINGS;
  const { enabled, intervalMinutes } = value as Record<string, unknown>;
  return {
    enabled: typeof enabled === 'boolean' ? enabled : DEFAULT_SALE_POLLING_SETTINGS.enabled,
    intervalMinutes:
      SALE_POLLING_INTERVALS.find((interval) => interval === intervalMinutes) ??
      DEFAULT_SALE_POLLING_SETTINGS.intervalMinutes,
  };
}

interface KeyValueArea {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export function createChromeSalePollingSettingsStore(
  area: KeyValueArea = chrome.storage.local,
): SalePollingSettingsStore {
  return {
    async get() {
      const stored = await area.get([SETTINGS_STORAGE_KEY]);
      return parseSalePollingSettings(stored[SETTINGS_STORAGE_KEY]);
    },
    async set(settings) {
      await area.set({ [SETTINGS_STORAGE_KEY]: { ...settings } });
    },
  };
}

/** 單一 storage key 的分組映射：讀寫同一把鎖，避免 poe1 / poe2 並發更新互相覆蓋 */
function createKeyedStorageMap<V>(
  area: KeyValueArea,
  storageKey: string,
  parseValue: (raw: unknown) => V | undefined,
) {
  let queue: Promise<void> = Promise.resolve();
  const read = async (): Promise<Record<string, V>> => {
    const stored = (await area.get([storageKey]))[storageKey];
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
    const out: Record<string, V> = {};
    for (const [key, raw] of Object.entries(stored)) {
      const parsed = parseValue(raw);
      if (parsed !== undefined) out[key] = parsed;
    }
    return out;
  };
  return {
    get: async (group: string) => (await read())[group],
    set(group: string, value: V): Promise<void> {
      const next = queue.then(async () => {
        await area.set({ [storageKey]: { ...(await read()), [group]: value } });
      });
      queue = next.catch(() => undefined);
      return next;
    },
  };
}

export function createChromeSalePollScheduleStore(
  area: KeyValueArea = chrome.storage.local,
): SalePollScheduleStore {
  return createKeyedStorageMap(area, SCHEDULE_STORAGE_KEY, (raw) =>
    typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined,
  );
}

function parseLeagueCacheEntry(raw: unknown): SaleLeagueCacheEntry | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const { at, leagues } = raw as Record<string, unknown>;
  if (typeof at !== 'number' || !Number.isFinite(at) || !Array.isArray(leagues)) return undefined;
  const parsed: TradeLeague[] = [];
  for (const item of leagues) {
    if (!item || typeof item !== 'object') continue;
    const { id, text } = item as Record<string, unknown>;
    if (typeof id === 'string' && id && typeof text === 'string' && text) {
      parsed.push({ id, text });
    }
  }
  return parsed.length > 0 ? { at, leagues: parsed } : undefined;
}

export function createChromeSaleLeagueCacheStore(
  area: KeyValueArea = chrome.storage.local,
): SaleLeagueCacheStore {
  return createKeyedStorageMap(area, LEAGUE_CACHE_STORAGE_KEY, parseLeagueCacheEntry);
}

export function createChromeTradeTabRelay(
  messenger: Messenger = extensionMessaging,
  isModuleEnabled: (version: PoeVersion) => Promise<boolean> = isMarketAnalyticsModuleEnabled,
): TradeTabRelay {
  return {
    async listTabs() {
      const tabs: Array<{ id?: number; url?: string; discarded?: boolean }> =
        await chrome.tabs.query({ url: [...TRADE_PAGE_MATCH_PATTERNS] });
      const enabledVersions = new Map<PoeVersion, Promise<boolean>>();
      const isEnabled = (version: PoeVersion) => {
        let pending = enabledVersions.get(version);
        if (!pending) {
          pending = isModuleEnabled(version);
          enabledVersions.set(version, pending);
        }
        return pending;
      };
      const described = await Promise.all(
        tabs.map(async (tab): Promise<RelayTab | undefined> => {
          if (tab.id === undefined || tab.discarded || !tab.url) return undefined;
          const realm = resolveTradeRealmId(new URL(tab.url).hostname);
          const context = detectTradeContextFromUrl(tab.url);
          if (!realm || !context.isTradePage) return undefined;
          // 模組關閉的版本不輪詢、不手動同步（這個版本的分頁也不會擷取售出紀錄）
          if (!(await isEnabled(context.version))) return undefined;
          const info = await withTimeout(
            messenger.sendMessage('marketAnalytics:describeTab', undefined, tab.id),
            TAB_MESSAGE_TIMEOUT_MS,
          ).catch(() => undefined);
          if (!info || info.gameVersion !== context.version) return undefined;
          return { tabId: tab.id, realm, ...readTabInfo(info) };
        }),
      );
      return described.filter((tab): tab is RelayTab => tab !== undefined);
    },
    async fetchHistory(tab, league) {
      const response = await withTimeout(
        messenger.sendMessage(
          'marketAnalytics:relayHistory',
          { gameVersion: tab.gameVersion, league },
          tab.tabId,
        ),
        RELAY_TIMEOUT_MS,
      );
      return (
        response ?? {
          status: 0,
          payload: undefined,
          headers: { account: null, accountState: null, retryAfter: null },
          account: tab.account,
        }
      );
    },
    async fetchLeagues(tab) {
      const leagues = await withTimeout(
        messenger.sendMessage(
          'marketAnalytics:relayLeagues',
          { gameVersion: tab.gameVersion },
          tab.tabId,
        ),
        TAB_MESSAGE_TIMEOUT_MS * 2,
      );
      return Array.isArray(leagues) ? leagues : [];
    },
  };
}

function readTabInfo(info: MarketAnalyticsTabInfo): Omit<RelayTab, 'tabId' | 'realm'> {
  const league = typeof info.league === 'string' && info.league.trim() ? info.league : undefined;
  const account = typeof info.account === 'string' && info.account.trim() ? info.account : null;
  return { gameVersion: info.gameVersion, ...(league ? { league } : {}), account };
}

export function createBackgroundSaleRateSource(economy: EconomyRateService): SaleRateSource {
  const fetchDaily = createDailySnapshotFetcher({ loadIdMap: loadCurrencyExchangeIdMap });
  return {
    async fetchLive(key) {
      const outcome = await economy.fetch({
        version: key.gameVersion,
        league: key.league,
        realm: key.realm,
      });
      return outcome.success ? outcome.data : undefined;
    },
    fetchDaily,
  };
}

export async function executeMarketAnalyticsCommand(
  coordinator: SaleLedgerCoordinator,
  store: SaleLedgerStore,
  command: MarketAnalyticsCommand,
  options: { now: () => number },
): Promise<unknown> {
  switch (command.type) {
    case 'syncNow':
      return coordinator.syncNow(command.request);
    case 'listSyncSources':
      return coordinator.listSyncSources();
    case 'status':
      return coordinator.getStatus(command.request);
    case 'listPartitions':
      return coordinator.listPartitions();
    case 'listRecords':
      return coordinator.listRecords(command.request);
    case 'mergeUnidentified':
      return coordinator.mergeUnidentified(command.request.league, command.request.account);
    case 'deleteLeague':
      return coordinator.deleteLeague(command.request);
    case 'deletePartition':
      return coordinator.deletePartition(command.request);
    case 'clearLedger':
      return coordinator.clearLedger();
    case 'getSettings':
      return coordinator.getSettings();
    case 'setSettings':
      return coordinator.setSettings(command.request);
    case 'exportBackup':
      return exportSaleLedgerBackup(store, options.now(), command.request);
    case 'importBackup': {
      const outcome = await importSaleLedgerBackup(store, command.request.backup);
      if (outcome.ok) coordinator.notifyRestored();
      return outcome;
    }
    case 'backfillValuations':
      return coordinator.backfillValuations();
    case 'usage':
      return { bytes: await store.estimateUsage() };
    case 'partitionSizes':
      return store.measurePartitions();
    case 'listRateBuckets':
      return store.listRateBuckets();
  }
}

/**
 * 開啟或切換到市集統計頁。有 `focus` 時放進網址 hash，讓頁面先選那個版本、伺服器與聯盟；
 * 頁面已開著時只改 hash，不會重新載入。
 */
export async function openMarketAnalyticsPage(focus?: MarketAnalyticsFocus): Promise<boolean> {
  const base = chrome.runtime.getURL(MARKET_ANALYTICS_PAGE_PATH);
  const url = focus ? `${base}${encodeFocusHash(focus)}` : base;
  const [existing] = await chrome.tabs.query({ url: `${base}*` });
  if (existing?.id !== undefined) {
    await chrome.tabs.update(existing.id, focus ? { active: true, url } : { active: true });
    if (existing.windowId !== undefined)
      await chrome.windows.update(existing.windowId, { focused: true });
    return true;
  }
  await chrome.tabs.create({ url });
  return true;
}

/**
 * 發出開啟的市集分頁網址：側邊欄與改版提示從分頁送出，用分頁本身；擴充功能彈窗沒有分頁，
 * 用它底下那個視窗的使用中分頁。
 */
async function openerTabUrl(senderTabUrl: string | undefined): Promise<string | undefined> {
  if (senderTabUrl) return senderTabUrl;
  try {
    const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return active?.url;
  } catch (error) {
    console.warn('[MarketAnalytics] 無法讀取使用中分頁:', error);
    return undefined;
  }
}

export function registerMarketAnalyticsBackground(options: {
  economy: EconomyRateService;
  listTradeTabIds: () => Promise<number[]>;
  messenger?: Messenger;
}): SaleLedgerCoordinator {
  const messenger = options.messenger ?? extensionMessaging;
  const store = createIndexedDbSaleLedgerStore();
  const rates = createBackgroundSaleRateSource(options.economy);
  const coordinator = createSaleLedgerCoordinator({
    store,
    relay: createChromeTradeTabRelay(messenger),
    rates,
    settings: createChromeSalePollingSettingsStore(),
    schedule: createChromeSalePollScheduleStore(),
    leagueCache: createChromeSaleLeagueCacheStore(),
  });

  const broadcast = async (change: MarketAnalyticsChange) => {
    const tabIds = await options.listTradeTabIds();
    await Promise.allSettled([
      ...tabIds.map((tabId) => messenger.sendMessage('marketAnalytics:change', change, tabId)),
      // 沒有開著的擴充頁時 runtime 訊息會失敗，屬正常情況
      messenger.sendMessage('marketAnalytics:change', change).catch(() => undefined),
    ]);
  };
  coordinator.subscribe((change) => {
    void broadcast(change).catch((error: unknown) =>
      console.error('[MarketAnalytics] Change broadcast failed:', error),
    );
  });

  messenger.onMessage('marketAnalytics:ingest', async ({ data, sender }) => {
    const url = sender?.tab?.url;
    const realm = url ? resolveTradeRealmId(new URL(url).hostname) : undefined;
    const context = detectTradeContextFromUrl(url);
    if (!realm || !context.isTradePage || context.version !== data?.gameVersion) {
      return { ok: false, reason: 'invalid-league' } as const;
    }
    return coordinator.ingest({
      gameVersion: context.version,
      realm,
      league: data.league,
      account: data.account,
      entries: data.entries,
      status: data.status,
      headers: data.headers,
    });
  });

  messenger.onMessage(
    'marketAnalytics:command',
    async ({ data, sender }): Promise<MarketAnalyticsCommandOutcome> => {
      // 只接受本擴充的頁面與 content script（官方市集分頁上的狀態列）
      const fromExtension = sender?.id === chrome.runtime.id;
      if (!fromExtension) return { ok: false, error: 'forbidden' };
      const command = parseMarketAnalyticsCommand(data);
      if (!command) return { ok: false, error: 'invalid-command' };
      try {
        const value = await executeMarketAnalyticsCommand(coordinator, store, command, {
          now: Date.now,
        });
        return { ok: true, value };
      } catch (error) {
        // 細節只留在 Background console；回給頁面的是固定代碼，不帶可能含網址或標頭的原始訊息
        console.error('[MarketAnalytics] Command failed:', command.type, error);
        return { ok: false, error: 'command-failed' };
      }
    },
  );

  messenger.onMessage('marketAnalytics:openPage', async ({ sender }) => {
    if (sender?.id !== chrome.runtime.id) return false;
    return openMarketAnalyticsPage(focusFromTradeUrl(await openerTabUrl(sender.tab?.url)));
  });

  chrome.alarms.create(MARKET_ANALYTICS_POLL_ALARM, {
    periodInMinutes: POLL_ALARM_PERIOD_MINUTES,
    delayInMinutes: 1,
  });
  chrome.alarms.onAlarm.addListener((alarm: { name: string }) => {
    if (alarm.name !== MARKET_ANALYTICS_POLL_ALARM) return;
    void coordinator
      .tick()
      .then((outcomes) => {
        if (outcomes.some((outcome) => outcome.ok)) return coordinator.backfillValuations();
      })
      .catch((error: unknown) => console.error('[MarketAnalytics] Poll failed:', error));
  });
  return coordinator;
}

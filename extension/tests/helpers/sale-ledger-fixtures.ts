import {
  createInMemorySaleLedgerStore,
  createInMemorySalePollingSettingsStore,
  createSaleLedgerCoordinator,
  type LeagueKey,
  type RelayHistoryResponse,
  type RelayTab,
  type SaleLedgerStore,
  type SalePollingSettings,
} from '@/utils/market-analytics';
import type { CurrencyRateSnapshot } from '@/utils/price-comparison';
import type { TradeLeague } from '@/utils/trade-leagues';

export const HOUR = 60 * 60 * 1000;
export const T0 = Date.parse('2026-12-10T12:00:00Z');

export function itemId(seed: string): string {
  return seed.repeat(64).slice(0, 64);
}

export function saleEntry(
  seed: string,
  overrides: {
    time?: string | number;
    amount?: number;
    currency?: string;
    item?: Record<string, unknown>;
  } = {},
) {
  return {
    item_id: itemId(seed),
    time: overrides.time ?? new Date(T0 - HOUR).toISOString(),
    item: overrides.item ?? { name: '', typeLine: 'Amethyst Ring', baseType: 'Amethyst Ring' },
    price: { amount: overrides.amount ?? 1, currency: overrides.currency ?? 'chaos' },
  };
}

export const RATE_HEADERS_FRESH = {
  account: '5:60:60,10:600:120,15:10800:3600',
  accountState: '1:60:0,1:600:0,1:10800:0',
};

/** 官方 history 的帳號限速標頭；`usedIn1m`、`usedIn10m` 是每分鐘、每 10 分鐘規則的已用次數 */
export function rateHeaders(usedIn3h: number, penaltySeconds = 0, usedIn1m = 1, usedIn10m = 1) {
  return {
    account: '5:60:60,10:600:120,15:10800:3600',
    accountState: `${usedIn1m}:60:0,${usedIn10m}:600:0,${usedIn3h}:10800:${penaltySeconds}`,
  };
}

export interface FakeRelay {
  tabs: RelayTab[];
  responses: RelayHistoryResponse[];
  calls: Array<{ tabId: number; league: string }>;
  leagues?: Record<string, TradeLeague[]>;
  leagueCalls: Array<{
    tabId: number;
    gameVersion: RelayTab['gameVersion'];
    realm: RelayTab['realm'];
  }>;
}

export interface LedgerSetupOptions {
  tabs?: RelayTab[];
  leagues?: Record<string, TradeLeague[]>;
  fetchLeagues?: (tab: RelayTab) => Promise<TradeLeague[]>;
  settings?: SalePollingSettings;
  live?: (key: LeagueKey) => CurrencyRateSnapshot | undefined;
  daily?: (key: LeagueKey, utcDay: string) => CurrencyRateSnapshot | undefined;
  store?: SaleLedgerStore;
}

export function setupLedger(options: LedgerSetupOptions = {}) {
  const clock = { now: T0 };
  const relay: FakeRelay = {
    tabs: options.tabs ?? [],
    responses: [],
    calls: [],
    leagues: options.leagues,
    leagueCalls: [],
  };
  const rateCalls = { live: [] as LeagueKey[], daily: [] as string[] };
  const store = options.store ?? createInMemorySaleLedgerStore();
  const settings = createInMemorySalePollingSettingsStore(options.settings);
  const coordinator = createSaleLedgerCoordinator({
    store,
    settings,
    now: () => clock.now,
    relay: {
      listTabs: async () => relay.tabs,
      fetchHistory: async (tab, league) => {
        relay.calls.push({ tabId: tab.tabId, league });
        const next = relay.responses.shift();
        if (!next) throw new Error('No fake history response queued');
        return next;
      },
      fetchLeagues: async (tab) => {
        relay.leagueCalls.push({
          tabId: tab.tabId,
          gameVersion: tab.gameVersion,
          realm: tab.realm,
        });
        if (options.fetchLeagues) return options.fetchLeagues(tab);
        const key = `${tab.gameVersion}|${tab.realm}`;
        if (relay.leagues && key in relay.leagues) return relay.leagues[key];
        return tab.league ? [{ id: tab.league, text: tab.league }] : [];
      },
    },
    rates: {
      fetchLive: async (key) => {
        rateCalls.live.push(key);
        return options.live?.(key);
      },
      fetchDaily: async (key, utcDay) => {
        rateCalls.daily.push(utcDay);
        return options.daily?.(key, utcDay);
      },
    },
  });
  return { coordinator, store, relay, clock, rateCalls };
}

export function historyResponse(
  entries: unknown[],
  overrides: Partial<RelayHistoryResponse> = {},
): RelayHistoryResponse {
  return {
    status: 200,
    payload: { result: entries },
    headers: RATE_HEADERS_FRESH,
    account: 'Exile#1234',
    ...overrides,
  };
}

export function tradeTab(overrides: Partial<RelayTab> = {}): RelayTab {
  return {
    tabId: 1,
    gameVersion: 'poe1',
    realm: 'international',
    league: 'Keepers',
    account: 'Exile#1234',
    ...overrides,
  };
}

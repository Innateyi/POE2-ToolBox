/**
 * Market Analytics 的擴充訊息合約（ADR-0025）。帳本只在 Background；市集統計頁、Popup、
 * 官方 history 頁的狀態列都經由 `marketAnalytics:command` 讀寫。
 */
import type { PoeVersion } from '../trade-context';
import type { TradeRealmId } from '../trade-realms';
import type {
  MarketAnalyticsBackup,
  MarketAnalyticsImportOutcome,
  SaleLedgerBackupScope,
} from './ledger-backup';
import type { RateBucketEntry, SalePartitionSummary } from './ledger-store';
import type { RateLimitHeaders } from './rate-limit';
import type {
  SaleIngestOutcome,
  SaleLedgerChange,
  SaleLedgerStatus,
  SalePollingSettings,
  SaleSyncOutcome,
  SaleSyncSource,
  SaleSyncTarget,
} from './sale-ledger-coordinator';
import { SALE_POLLING_INTERVALS } from './sale-ledger-coordinator';
import {
  normalizeAccount,
  parseGameRealm,
  parseLeagueKey,
  type LeagueKey,
  type SalePartition,
  type SaleRecord,
} from './sale-record';

export interface MarketAnalyticsTabInfo {
  readonly gameVersion: PoeVersion;
  readonly league?: string;
  readonly account: string | null;
}

export interface MarketAnalyticsRelayRequest {
  readonly gameVersion: PoeVersion;
  readonly league: string;
}

export interface MarketAnalyticsLeaguesRequest {
  readonly gameVersion: PoeVersion;
}

export interface MarketAnalyticsRelayResponse {
  readonly status: number;
  readonly payload: unknown;
  readonly headers: {
    readonly account: string | null;
    readonly accountState: string | null;
    readonly retryAfter: string | null;
  };
  readonly account: string | null;
}

/** 市集頁送來的擷取結果；realm 由 Background 依來源分頁網址判斷，不採用頁面送來的值 */
export interface MarketAnalyticsIngestRequest {
  readonly gameVersion: PoeVersion;
  readonly league: string;
  readonly account: string | null;
  readonly entries: unknown;
  readonly status: number;
  readonly headers: RateLimitHeaders;
}

export interface MarketAnalyticsCommandMap {
  syncNow: { request: SaleSyncTarget; result: SaleSyncOutcome };
  listSyncSources: { request: undefined; result: SaleSyncSource[] };
  status: { request: SalePartition; result: SaleLedgerStatus };
  listPartitions: { request: undefined; result: SalePartitionSummary[] };
  listRecords: { request: SalePartition; result: SaleRecord[] };
  mergeUnidentified: { request: { league: LeagueKey; account: string }; result: number };
  deleteLeague: { request: LeagueKey; result: number };
  deletePartition: { request: SalePartition; result: number };
  clearLedger: { request: undefined; result: number };
  getSettings: { request: undefined; result: SalePollingSettings };
  setSettings: { request: SalePollingSettings; result: SalePollingSettings };
  exportBackup: { request: SaleLedgerBackupScope | undefined; result: MarketAnalyticsBackup };
  importBackup: { request: { backup: unknown }; result: MarketAnalyticsImportOutcome };
  backfillValuations: { request: undefined; result: number };
  usage: { request: undefined; result: { bytes: number } };
  partitionSizes: { request: undefined; result: Record<string, number> };
  listRateBuckets: { request: undefined; result: RateBucketEntry[] };
}

export type MarketAnalyticsCommandName = keyof MarketAnalyticsCommandMap;

export type MarketAnalyticsCommand = {
  [K in MarketAnalyticsCommandName]: { type: K; request: MarketAnalyticsCommandMap[K]['request'] };
}[MarketAnalyticsCommandName];

/**
 * 訊息線上的指令外形：不在協議表展開完整聯集（型別過大），內容在 Background 以
 * `parseMarketAnalyticsCommand` 驗證後才執行。
 */
export interface MarketAnalyticsCommandWire {
  readonly type: string;
  readonly request?: unknown;
}

export type MarketAnalyticsCommandOutcome =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: string };

export type MarketAnalyticsChange = SaleLedgerChange;

export type { SaleIngestOutcome };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function parsePartition(value: unknown): SalePartition | undefined {
  const key = parseLeagueKey(value);
  if (!key || !isObject(value) || typeof value.account !== 'string') return undefined;
  return { ...key, account: normalizeAccount(value.account) };
}

function parseSyncTarget(value: unknown): SaleSyncTarget | undefined {
  if (!isObject(value)) return undefined;
  // 沒有聯盟時由 Background 挑一個符合的市集分頁
  if (value.league === undefined) return parseGameRealm(value);
  return parseLeagueKey(value);
}

function parsePollingSettings(value: unknown): SalePollingSettings | undefined {
  if (!isObject(value) || typeof value.enabled !== 'boolean') return undefined;
  const intervalMinutes = SALE_POLLING_INTERVALS.find((entry) => entry === value.intervalMinutes);
  return intervalMinutes ? { enabled: value.enabled, intervalMinutes } : undefined;
}

function parseBackupScope(value: unknown): SaleLedgerBackupScope | undefined {
  if (!isObject(value)) return undefined;
  if (value.kind === 'league') {
    const league = parseLeagueKey(value.league);
    return league ? { kind: 'league', league } : undefined;
  }
  if (value.kind === 'partition') {
    const partition = parsePartition(value.partition);
    return partition ? { kind: 'partition', partition } : undefined;
  }
  return undefined;
}

const NO_REQUEST = [
  'listPartitions',
  'listSyncSources',
  'getSettings',
  'backfillValuations',
  'usage',
  'partitionSizes',
  'listRateBuckets',
  'clearLedger',
] as const satisfies readonly MarketAnalyticsCommandName[];

/** 驗證來自訊息的指令；不認得或內容不符時回傳 undefined */
export function parseMarketAnalyticsCommand(wire: unknown): MarketAnalyticsCommand | undefined {
  if (!isObject(wire) || typeof wire.type !== 'string') return undefined;
  const { type, request } = wire;
  const noRequest = NO_REQUEST.find((name) => name === type);
  if (noRequest) return { type: noRequest, request: undefined } as MarketAnalyticsCommand;
  switch (type) {
    case 'syncNow': {
      const target = parseSyncTarget(request);
      return target ? { type, request: target } : undefined;
    }
    case 'status':
    case 'listRecords':
    case 'deletePartition': {
      const partition = parsePartition(request);
      return partition ? { type, request: partition } : undefined;
    }
    case 'deleteLeague': {
      const league = parseLeagueKey(request);
      return league ? { type, request: league } : undefined;
    }
    case 'mergeUnidentified': {
      if (!isObject(request) || typeof request.account !== 'string') return undefined;
      const league = parseLeagueKey(request.league);
      return league ? { type, request: { league, account: request.account } } : undefined;
    }
    case 'setSettings': {
      const settings = parsePollingSettings(request);
      return settings ? { type, request: settings } : undefined;
    }
    case 'exportBackup': {
      if (request === undefined) return { type, request: undefined };
      const scope = parseBackupScope(request);
      return scope ? { type, request: scope } : undefined;
    }
    case 'importBackup':
      return isObject(request) ? { type, request: { backup: request.backup } } : undefined;
    default:
      return undefined;
  }
}

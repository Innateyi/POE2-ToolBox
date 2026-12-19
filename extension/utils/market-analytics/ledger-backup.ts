/**
 * Market Analytics 專用的 JSON 備份（ADR-0025）：與擴充的輕量設定備份、Bookmark Transfer 分開，
 * 避免數 MB 的帳本塞進一般設定備份。還原時以分區 + item_id 去重合併，不覆蓋既有紀錄。
 */
import { parseCurrencyRateSnapshot } from '../price-comparison';
import type { RateBucketEntry, SaleLedgerStore } from './ledger-store';
import {
  isSameLeagueKey,
  parseLeagueKey,
  parseStoredSaleRecord,
  type LeagueKey,
  type SalePartition,
  type SaleRecord,
} from './sale-record';

export const MARKET_ANALYTICS_BACKUP_FORMAT = 'poexd-market-analytics';
export const MARKET_ANALYTICS_BACKUP_VERSION = 1;
const UTC_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** 匯出範圍：省略為全部帳本，或指定單一聯盟（所有帳號）／單一帳號分區，皆輸出相同備份格式 */
export type SaleLedgerBackupScope =
  | { readonly kind: 'league'; readonly league: LeagueKey }
  | { readonly kind: 'partition'; readonly partition: SalePartition };

export interface MarketAnalyticsBackup {
  readonly format: typeof MARKET_ANALYTICS_BACKUP_FORMAT;
  readonly version: typeof MARKET_ANALYTICS_BACKUP_VERSION;
  readonly exportedAt: number;
  readonly records: readonly SaleRecord[];
  readonly rateBuckets: readonly RateBucketEntry[];
}

export type MarketAnalyticsImportOutcome =
  | {
      readonly ok: true;
      readonly inserted: number;
      readonly skipped: number;
      readonly rateBuckets: number;
    }
  | { readonly ok: false; readonly reason: 'invalid-format' | 'unsupported-version' };

export async function exportSaleLedgerBackup(
  store: SaleLedgerStore,
  exportedAt: number,
  scope?: SaleLedgerBackupScope,
): Promise<MarketAnalyticsBackup> {
  const [allRecords, allBuckets] = await Promise.all([
    scope?.kind === 'partition' ? store.listRecords(scope.partition) : store.listAllRecords(),
    store.listRateBuckets(),
  ]);
  const records =
    scope?.kind === 'league'
      ? allRecords.filter((record) => isSameLeagueKey(record, scope.league))
      : allRecords;
  const leagueFilter =
    scope?.kind === 'league'
      ? scope.league
      : scope?.kind === 'partition'
        ? scope.partition
        : undefined;
  const rateBuckets = leagueFilter
    ? allBuckets.filter((bucket) => isSameLeagueKey(bucket, leagueFilter))
    : allBuckets;
  return {
    format: MARKET_ANALYTICS_BACKUP_FORMAT,
    version: MARKET_ANALYTICS_BACKUP_VERSION,
    exportedAt,
    records,
    rateBuckets,
  };
}

function parseRateBucket(value: unknown): RateBucketEntry | undefined {
  const key = parseLeagueKey(value);
  if (!key || typeof value !== 'object' || value === null) return undefined;
  const { utcDay, snapshot } = value as { utcDay?: unknown; snapshot?: unknown };
  const parsed = parseCurrencyRateSnapshot(snapshot);
  if (typeof utcDay !== 'string' || !UTC_DAY_PATTERN.test(utcDay) || !parsed) return undefined;
  return { ...key, utcDay, snapshot: parsed };
}

export async function importSaleLedgerBackup(
  store: SaleLedgerStore,
  value: unknown,
): Promise<MarketAnalyticsImportOutcome> {
  if (typeof value !== 'object' || value === null) return { ok: false, reason: 'invalid-format' };
  const backup = value as Record<string, unknown>;
  if (backup.format !== MARKET_ANALYTICS_BACKUP_FORMAT || !Array.isArray(backup.records)) {
    return { ok: false, reason: 'invalid-format' };
  }
  if (backup.version !== MARKET_ANALYTICS_BACKUP_VERSION) {
    return { ok: false, reason: 'unsupported-version' };
  }
  const records = backup.records.flatMap((entry) => {
    const parsed = parseStoredSaleRecord(entry);
    return parsed ? [parsed] : [];
  });
  const inserted = await store.insertRecords(records);
  const buckets = (Array.isArray(backup.rateBuckets) ? backup.rateBuckets : []).flatMap((entry) => {
    const parsed = parseRateBucket(entry);
    return parsed ? [parsed] : [];
  });
  for (const bucket of buckets) await store.putRateBucket(bucket);
  return {
    ok: true,
    inserted,
    skipped: backup.records.length - inserted,
    rateBuckets: buckets.length,
  };
}

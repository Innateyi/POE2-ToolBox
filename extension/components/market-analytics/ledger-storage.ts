import type { SalePartitionSummary } from '@/utils/market-analytics/ledger-store';
import {
  leagueKeyString,
  partitionKeyString,
  type LeagueKey,
  type SalePartition,
} from '@/utils/market-analytics/sale-record';
import {
  compareLedgerAccounts,
  ledgerSourceKey,
  type LedgerSource,
} from './sales-workspace/ledger-picker';

/**
 * 資料抽屜的「已存資料」：帳本裡每個版本（含伺服器）→ 聯盟 → 帳號存了幾筆售出與多大，
 * 每一層都能刪除。只列帳本裡真的有紀錄的分區。
 */

/** 各分區紀錄大小（位元組，以 partitionKeyString 為鍵）；還沒量過時整份是 null */
export type PartitionSizes = Readonly<Record<string, number>> | null;

interface StoredAmount {
  readonly count: number;
  /** 紀錄大小（位元組）；還沒量到時為 undefined */
  readonly bytes: number | undefined;
}

export interface StoredAccount extends StoredAmount {
  readonly partition: SalePartition;
}

export interface StoredLeague extends StoredAmount {
  readonly key: string;
  readonly league: LeagueKey;
  readonly accounts: readonly StoredAccount[];
}

export interface StoredSource extends StoredAmount, LedgerSource {
  readonly key: string;
  readonly leagues: readonly StoredLeague[];
}

interface Group<T> {
  readonly items: T[];
  count: number;
  lastSoldAt: number;
}

/** 底下任何一個分區還沒量到大小，總和就不顯示，避免少算 */
const sumBytes = (items: readonly { bytes: number | undefined }[]) =>
  items.every((item) => item.bytes !== undefined)
    ? items.reduce((total, item) => total + (item.bytes ?? 0), 0)
    : undefined;

const byRecent = <G extends { lastSoldAt: number }>(groups: Iterable<G>) =>
  [...groups].sort((a, b) => b.lastSoldAt - a.lastSoldAt);

/** 版本與聯盟依最近成交排序；帳號依筆數，未辨識排最後 */
export function groupStoredLedger(
  partitions: readonly SalePartitionSummary[],
  sizes: PartitionSizes = null,
): StoredSource[] {
  const sources = new Map<string, Group<SalePartitionSummary> & LedgerSource>();
  for (const entry of partitions) {
    if (entry.count <= 0) continue;
    const key = ledgerSourceKey(entry);
    const group = sources.get(key) ?? {
      gameVersion: entry.gameVersion,
      realm: entry.realm,
      items: [],
      count: 0,
      lastSoldAt: 0,
    };
    group.items.push(entry);
    group.count += entry.count;
    group.lastSoldAt = Math.max(group.lastSoldAt, entry.lastSoldAt);
    sources.set(key, group);
  }
  return byRecent(sources.values()).map((source) => {
    const leagues = groupLeagues(source.items, sizes);
    return {
      key: ledgerSourceKey(source),
      gameVersion: source.gameVersion,
      realm: source.realm,
      count: source.count,
      bytes: sumBytes(leagues),
      leagues,
    };
  });
}

function groupLeagues(
  entries: readonly SalePartitionSummary[],
  sizes: PartitionSizes,
): StoredLeague[] {
  const leagues = new Map<string, Group<SalePartitionSummary> & { league: LeagueKey }>();
  for (const entry of entries) {
    const key = leagueKeyString(entry);
    const group = leagues.get(key) ?? {
      league: { gameVersion: entry.gameVersion, realm: entry.realm, league: entry.league },
      items: [],
      count: 0,
      lastSoldAt: 0,
    };
    group.items.push(entry);
    group.count += entry.count;
    group.lastSoldAt = Math.max(group.lastSoldAt, entry.lastSoldAt);
    leagues.set(key, group);
  }
  return byRecent(leagues.values()).map((group) => {
    const accounts = [...group.items]
      .sort(compareLedgerAccounts)
      .map(({ gameVersion, realm, league, account, count }) => {
        const partition = { gameVersion, realm, league, account };
        return { partition, count, bytes: sizes?.[partitionKeyString(partition)] };
      });
    return {
      key: leagueKeyString(group.league),
      league: group.league,
      count: group.count,
      bytes: sumBytes(accounts),
      accounts,
    };
  });
}

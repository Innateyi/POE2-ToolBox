import type { SalePartitionSummary } from '@/utils/market-analytics/ledger-store';
import type { SaleSyncSource } from '@/utils/market-analytics/sale-ledger-coordinator';
import {
  leagueKeyString,
  normalizeAccount,
  UNIDENTIFIED_ACCOUNT,
  type LeagueKey,
  type SalePartition,
  type SaleRecord,
} from '@/utils/market-analytics/sale-record';
import type { PoeVersion } from '@/utils/trade-context';
import type { TradeRealmId } from '@/utils/trade-realms';

/**
 * 市集統計的帳本選單：版本（含伺服器）→ 聯盟 → 帳號。
 * 開著的官方市集分頁提供版本、帳號與官方聯盟清單（可同步）；帳本裡有紀錄、但不在官方清單或
 * 沒有對應分頁的聯盟（例如已結束的賽季）只能檢視。
 * 同一個聯盟有兩個以上帳號的紀錄時，帳號選單多一個「全部帳號」，把這些帳號的售出合在一起看。
 */

/**
 * 「全部帳號」：只存在畫面上的選項，不是帳本分區，不會送到 Background。
 * 帳號名稱只有英數字、底線與 `#` 編號，用 `*` 包住就不會跟真的帳號撞名。
 */
export const ALL_ACCOUNTS = '*all*';

export const isAllAccounts = (partition: Pick<SalePartition, 'account'>) =>
  partition.account === ALL_ACCOUNTS;

export interface LedgerSource {
  readonly gameVersion: PoeVersion;
  readonly realm: TradeRealmId;
}

export interface LedgerSourceOption extends LedgerSource {
  readonly key: string;
  /** 有開著的市集分頁，可以同步 */
  readonly open: boolean;
}

export interface LedgerLeagueOption {
  readonly league: string;
  readonly text: string;
  /** 在官方聯盟清單裡且有開著的分頁 */
  readonly syncable: boolean;
  readonly count: number;
}

export const ledgerSourceKey = (source: LedgerSource) => `${source.gameVersion}|${source.realm}`;

const sameSource = (a: LedgerSource, b: LedgerSource) =>
  a.gameVersion === b.gameVersion && a.realm === b.realm;

const leagueId = (league: string) => league.toLowerCase();

export function listSourceOptions(
  partitions: readonly SalePartitionSummary[],
  sources: readonly SaleSyncSource[],
): LedgerSourceOption[] {
  const options = new Map<string, LedgerSourceOption>();
  for (const source of sources) {
    const { gameVersion, realm } = source;
    options.set(ledgerSourceKey(source), {
      key: ledgerSourceKey(source),
      gameVersion,
      realm,
      open: true,
    });
  }
  for (const { gameVersion, realm } of partitions) {
    const key = ledgerSourceKey({ gameVersion, realm });
    if (!options.has(key)) options.set(key, { key, gameVersion, realm, open: false });
  }
  return [...options.values()];
}

/** 官方聯盟依官方順序在前，其餘有紀錄的聯盟依最近成交排在後面 */
export function listLeagueOptions(
  source: LedgerSource,
  partitions: readonly SalePartitionSummary[],
  sources: readonly SaleSyncSource[],
): LedgerLeagueOption[] {
  const counts = new Map<string, { league: string; count: number; lastSoldAt: number }>();
  for (const entry of partitions) {
    if (!sameSource(entry, source)) continue;
    const id = leagueId(entry.league);
    const current = counts.get(id);
    counts.set(id, {
      league: current?.league ?? entry.league,
      count: (current?.count ?? 0) + entry.count,
      lastSoldAt: Math.max(current?.lastSoldAt ?? 0, entry.lastSoldAt),
    });
  }
  const official = sources.find((entry) => sameSource(entry, source))?.leagues ?? [];
  const options: LedgerLeagueOption[] = official.map((league) => ({
    league: league.id,
    text: league.text,
    syncable: true,
    count: counts.get(leagueId(league.id))?.count ?? 0,
  }));
  const listed = new Set(options.map((option) => leagueId(option.league)));
  const viewOnly = [...counts.entries()]
    .filter(([id]) => !listed.has(id))
    .sort(([, a], [, b]) => b.lastSoldAt - a.lastSoldAt);
  for (const [, { league, count }] of viewOnly) {
    options.push({ league, text: league, syncable: false, count });
  }
  return options;
}

/** 分頁上的登入帳號在前（可同步且讀得到帳號時），其餘依紀錄筆數 */
export function listAccounts(
  league: LeagueKey,
  partitions: readonly SalePartitionSummary[],
  sources: readonly SaleSyncSource[],
): string[] {
  const key = leagueKeyString(league);
  const ledger = partitions
    .filter((entry) => leagueKeyString(entry) === key)
    .sort((a, b) => b.count - a.count)
    .map((entry) => entry.account);
  const source = sources.find((entry) => sameSource(entry, league));
  const syncable = source?.leagues.some((entry) => leagueId(entry.id) === leagueId(league.league));
  if (!source || !syncable) return [...new Set(ledger)];
  // 分頁讀不到登入帳號時，若有已辨識的帳本紀錄就沿用，不插一個空的未辨識分頁在前面
  const activeAccount = source.account ? normalizeAccount(source.account) : undefined;
  const accounts = activeAccount
    ? [activeAccount, ...ledger]
    : ledger.length > 0
      ? ledger
      : [UNIDENTIFIED_ACCOUNT];
  return [...new Set(accounts)];
}

/** 帳本帳號的排序：已辨識的依筆數在前，未辨識的排最後（帳號選單與已存資料清單共用） */
export const compareLedgerAccounts = (
  a: Pick<SalePartitionSummary, 'account' | 'count'>,
  b: Pick<SalePartitionSummary, 'account' | 'count'>,
) =>
  Number(a.account === UNIDENTIFIED_ACCOUNT) - Number(b.account === UNIDENTIFIED_ACCOUNT) ||
  b.count - a.count;

/** 這個聯盟在帳本裡有紀錄的帳號：已辨識的依筆數在前，未辨識的排最後 */
export function listLedgerAccounts(
  league: LeagueKey,
  partitions: readonly SalePartitionSummary[],
): string[] {
  const key = leagueKeyString(league);
  const accounts = partitions
    .filter((entry) => leagueKeyString(entry) === key)
    .sort(compareLedgerAccounts)
    .map((entry) => entry.account);
  return [...new Set(accounts)];
}

/** 帳號選單：帳本裡有兩個以上帳號的紀錄時，最前面多一個「全部帳號」 */
export function listAccountOptions(
  league: LeagueKey,
  partitions: readonly SalePartitionSummary[],
  sources: readonly SaleSyncSource[],
): string[] {
  const accounts = listAccounts(league, partitions, sources);
  return listLedgerAccounts(league, partitions).length > 1 ? [ALL_ACCOUNTS, ...accounts] : accounts;
}

/**
 * 「全部帳號」的售出：依 `listLedgerAccounts` 的順序合併各帳號的紀錄。
 * 同一個物品 ID、同一個售出時間只算一次（未辨識帳號與已辨識帳號可能擷取到同一筆，保留已辨識的）；
 * 物品 ID 相同但售出時間不同是兩次真的售出（例如在自己的帳號之間轉手），畫面用的 ID 加上帳號與時間區分；
 * 匯出時用 `officialItemId` 還原。
 */
const VIEW_ID_SEPARATOR = ':';

/** 官方物品 ID（去掉「全部帳號」為了區分轉手而加上的部分） */
export const officialItemId = (record: Pick<SaleRecord, 'itemId'>) =>
  record.itemId.split(VIEW_ID_SEPARATOR, 1)[0];

export function combineAccountRecords(lists: readonly (readonly SaleRecord[])[]): SaleRecord[] {
  const seen = new Map<string, Set<number>>();
  const combined: SaleRecord[] = [];
  for (const list of lists) {
    for (const record of list) {
      const soldAt = seen.get(record.itemId);
      if (soldAt?.has(record.soldAt)) continue;
      if (soldAt) {
        soldAt.add(record.soldAt);
        combined.push({
          ...record,
          itemId: `${record.itemId}${VIEW_ID_SEPARATOR}${record.account}:${record.soldAt}`,
        });
        continue;
      }
      seen.set(record.itemId, new Set([record.soldAt]));
      combined.push(record);
    }
  }
  return combined;
}

/**
 * 選定版本或聯盟後要顯示的分區：沿用想要的聯盟與帳號（還在選項裡時），
 * 否則選這個版本最近有成交的聯盟，再退回官方清單的第一個。
 */
export function resolvePartition(
  source: LedgerSource,
  partitions: readonly SalePartitionSummary[],
  sources: readonly SaleSyncSource[],
  wanted: { league?: string; account?: string } = {},
): SalePartition | null {
  const leagues = listLeagueOptions(source, partitions, sources);
  const recent = partitions
    .filter((entry) => sameSource(entry, source))
    .sort((a, b) => b.lastSoldAt - a.lastSoldAt)[0];
  const league =
    leagues.find(
      (option) => wanted.league && leagueId(option.league) === leagueId(wanted.league),
    ) ??
    leagues.find((option) => recent && leagueId(option.league) === leagueId(recent.league)) ??
    leagues[0];
  if (!league) return null;
  const key = { gameVersion: source.gameVersion, realm: source.realm, league: league.league };
  const accounts = listAccountOptions(key, partitions, sources);
  const account =
    accounts.find((entry) => entry === wanted.account) ??
    accounts.find((entry) => entry !== ALL_ACCOUNTS);
  return account ? { ...key, account } : null;
}

/** 這個分區還在選單裡（帳本有紀錄，或是開著分頁的官方聯盟） */
export function isSelectable(
  partition: SalePartition,
  partitions: readonly SalePartitionSummary[],
  sources: readonly SaleSyncSource[],
): boolean {
  return listAccountOptions(partition, partitions, sources).includes(partition.account);
}

export type PartitionSyncability =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'view-only' }
  | { readonly ok: false; readonly reason: 'account-mismatch'; readonly openAccount: string };

/** 判斷這個分區目前是否能手動同步，不能時區分「沒有對應分頁／聯盟」與「分頁登入的是其他帳號」 */
export function describePartitionSyncability(
  partition: SalePartition,
  sources: readonly SaleSyncSource[],
): PartitionSyncability {
  const source = sources.find((entry) => sameSource(entry, partition));
  if (!source) return { ok: false, reason: 'view-only' };
  const official = source.leagues.some(
    (entry) => leagueId(entry.id) === leagueId(partition.league),
  );
  if (!official) return { ok: false, reason: 'view-only' };
  if (source.account === null || partition.account === UNIDENTIFIED_ACCOUNT) return { ok: true };
  const openAccount = normalizeAccount(source.account);
  return partition.account === openAccount
    ? { ok: true }
    : { ok: false, reason: 'account-mismatch', openAccount };
}

/** 取得目前同版本分頁讀到的登入帳號（正規化後） */
export function findOpenAccount(
  target: LedgerSource,
  sources: readonly SaleSyncSource[],
): string | undefined {
  const raw = sources.find((entry) => sameSource(entry, target))?.account;
  return raw ? normalizeAccount(raw) : undefined;
}

/**
 * 同步狀態、額度與「立即同步」看的分區：一般就是正在看的帳號；看「全部帳號」時是這個版本分頁上
 * 登入的帳號（讀不到時為未辨識），這個聯盟不能同步時為 null。
 */
export function resolveSyncPartition(
  partition: SalePartition,
  sources: readonly SaleSyncSource[],
): SalePartition | null {
  if (!isAllAccounts(partition)) return partition;
  const account = findOpenAccount(partition, sources) ?? UNIDENTIFIED_ACCOUNT;
  const target = { ...partition, account };
  return describePartitionSyncability(target, sources).ok ? target : null;
}

/** 沒有目前選取時挑選起始版本與分區：先看最近有成交的帳本，再選第一個有聯盟的開著分頁 */
export function pickDefaultSelection(
  partitions: readonly SalePartitionSummary[],
  sources: readonly SaleSyncSource[],
): { source: LedgerSource | null; partition: SalePartition | null } {
  const recent = partitions[0];
  if (recent) {
    return {
      source: { gameVersion: recent.gameVersion, realm: recent.realm },
      partition: resolvePartition(recent, partitions, sources, {
        league: recent.league,
        account: recent.account,
      }),
    };
  }
  const usable =
    sources.find((candidate) => resolvePartition(candidate, partitions, sources) !== null) ??
    sources[0];
  if (!usable) return { source: null, partition: null };
  return {
    source: { gameVersion: usable.gameVersion, realm: usable.realm },
    partition: resolvePartition(usable, partitions, sources),
  };
}

/**
 * Market Analytics 帳本的儲存介面（ADR-0025）。正式環境由 Background 擁有的 IndexedDB 實作
 * （`indexeddb-ledger-store.ts`），測試使用這裡的記憶體實作；兩者行為必須一致。
 */
import type { CurrencyRateSnapshot } from '../price-comparison';
import {
  isSameLeagueKey,
  leagueKeyString,
  partitionKeyString,
  type LeagueKey,
  type SalePartition,
  type SaleRecord,
  type SaleValuation,
} from './sale-record';
import type { AccountRateLimitState } from './rate-limit';

/** 每個帳本分區的同步狀態 */
export interface SaleSyncState {
  readonly lastSyncAt?: number;
  readonly lastAttemptAt?: number;
}

export interface RateBucketKey extends LeagueKey {
  /** UTC 日期 `YYYY-MM-DD` */
  readonly utcDay: string;
}

export interface RateBucketEntry extends RateBucketKey {
  readonly snapshot: CurrencyRateSnapshot;
}

export interface SalePartitionSummary extends SalePartition {
  readonly count: number;
  readonly lastSoldAt: number;
}

export interface SaleLedgerStore {
  /** 寫入不存在的紀錄（以分區 + itemId 去重），回傳實際新增的筆數 */
  insertRecords(records: readonly SaleRecord[]): Promise<number>;
  listRecords(partition: SalePartition): Promise<SaleRecord[]>;
  listAllRecords(): Promise<SaleRecord[]>;
  listPartitions(): Promise<SalePartitionSummary[]>;
  setValuation(partition: SalePartition, itemId: string, valuation: SaleValuation): Promise<void>;
  /** 搬移分區（合併未辨識帳號）：目標已有的 itemId 保留目標那筆；回傳搬入筆數 */
  moveRecords(from: SalePartition, to: SalePartition): Promise<number>;
  /** 刪除整個聯盟（所有帳號）的紀錄與同步狀態，回傳刪除筆數 */
  deleteLeague(key: LeagueKey): Promise<number>;
  /** 刪除單一帳號在這個聯盟的紀錄與同步狀態（帳號的官方額度狀態保留），回傳刪除筆數 */
  deletePartition(partition: SalePartition): Promise<number>;
  getSyncState(partition: SalePartition): Promise<SaleSyncState | undefined>;
  putSyncState(partition: SalePartition, state: SaleSyncState): Promise<void>;
  getRateLimit(accountKey: string): Promise<AccountRateLimitState | undefined>;
  putRateLimit(accountKey: string, state: AccountRateLimitState): Promise<void>;
  getRateBucket(key: RateBucketKey): Promise<CurrencyRateSnapshot | undefined>;
  putRateBucket(entry: RateBucketEntry): Promise<void>;
  listRateBuckets(): Promise<RateBucketEntry[]>;
  /** 估計佔用位元組數（UI 顯示用） */
  estimateUsage(): Promise<number>;
  /** 每個分區的售出紀錄大小（位元組，以 partitionKeyString 為鍵；只算紀錄本身，不含索引） */
  measurePartitions(): Promise<Record<string, number>>;
}

const encoder = new TextEncoder();
/** 一筆存檔資料序列化成 UTF-8 JSON 的位元組數（資料抽屜估計各分區大小用） */
export const storedByteSize = (value: unknown) => encoder.encode(JSON.stringify(value)).byteLength;

const rateBucketKeyString = (key: RateBucketKey) => `${leagueKeyString(key)}|${key.utcDay}`;

export function createInMemorySaleLedgerStore(): SaleLedgerStore {
  const records = new Map<string, Map<string, SaleRecord>>();
  const syncStates = new Map<string, SaleSyncState>();
  const rateLimits = new Map<string, AccountRateLimitState>();
  const buckets = new Map<string, RateBucketEntry>();

  const partitionOf = (partition: SalePartition, create: boolean) => {
    const key = partitionKeyString(partition);
    let map = records.get(key);
    if (!map && create) {
      map = new Map();
      records.set(key, map);
    }
    return map;
  };

  return {
    async insertRecords(next) {
      let inserted = 0;
      for (const record of next) {
        const map = partitionOf(record, true)!;
        if (map.has(record.itemId)) continue;
        map.set(record.itemId, record);
        inserted += 1;
      }
      return inserted;
    },
    async listRecords(partition) {
      return [...(partitionOf(partition, false)?.values() ?? [])];
    },
    async listAllRecords() {
      return [...records.values()].flatMap((map) => [...map.values()]);
    },
    async listPartitions() {
      return [...records.values()].flatMap((map) => {
        const list = [...map.values()];
        if (list.length === 0) return [];
        const { gameVersion, realm, league, account } = list[0];
        return [
          {
            gameVersion,
            realm,
            league,
            account,
            count: list.length,
            lastSoldAt: Math.max(...list.map((record) => record.soldAt)),
          },
        ];
      });
    },
    async setValuation(partition, itemId, valuation) {
      const map = partitionOf(partition, false);
      const existing = map?.get(itemId);
      if (map && existing) map.set(itemId, { ...existing, valuation });
    },
    async moveRecords(from, to) {
      const source = partitionOf(from, false);
      if (!source) return 0;
      const target = partitionOf(to, true)!;
      let moved = 0;
      for (const record of source.values()) {
        if (target.has(record.itemId)) continue;
        target.set(record.itemId, { ...record, account: to.account });
        moved += 1;
      }
      records.delete(partitionKeyString(from));
      syncStates.delete(partitionKeyString(from));
      return moved;
    },
    async deleteLeague(key) {
      let deleted = 0;
      for (const [mapKey, map] of [...records.entries()]) {
        const sample = map.values().next().value;
        if (!sample || !isSameLeagueKey(sample, key)) continue;
        deleted += map.size;
        records.delete(mapKey);
      }
      const prefix = `${leagueKeyString(key)}|`;
      for (const stateKey of [...syncStates.keys()]) {
        if (stateKey.startsWith(prefix)) syncStates.delete(stateKey);
      }
      return deleted;
    },
    async deletePartition(partition) {
      const key = partitionKeyString(partition);
      const deleted = records.get(key)?.size ?? 0;
      records.delete(key);
      syncStates.delete(key);
      return deleted;
    },
    async getSyncState(partition) {
      return syncStates.get(partitionKeyString(partition));
    },
    async putSyncState(partition, state) {
      syncStates.set(partitionKeyString(partition), state);
    },
    async getRateLimit(accountKey) {
      return rateLimits.get(accountKey);
    },
    async putRateLimit(accountKey, state) {
      rateLimits.set(accountKey, state);
    },
    async getRateBucket(key) {
      return buckets.get(rateBucketKeyString(key))?.snapshot;
    },
    async putRateBucket(entry) {
      buckets.set(rateBucketKeyString(entry), entry);
    },
    async listRateBuckets() {
      return [...buckets.values()];
    },
    async estimateUsage() {
      const all = [...records.values()].flatMap((map) => [...map.values()]);
      return JSON.stringify(all).length + JSON.stringify([...buckets.values()]).length;
    },
    async measurePartitions() {
      const sizes: Record<string, number> = {};
      for (const [key, map] of records) {
        let bytes = 0;
        for (const record of map.values()) bytes += storedByteSize(record);
        if (map.size > 0) sizes[key] = bytes;
      }
      return sizes;
    },
  };
}

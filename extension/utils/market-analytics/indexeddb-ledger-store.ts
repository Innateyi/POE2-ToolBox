/**
 * Background 擁有的 Market Analytics IndexedDB（ADR-0025），不放 `chrome.storage.local`。
 *
 * 物件儲存區：
 * - `saleRecords`：主鍵 `分區|itemId`，索引 `partitionSoldAt`（分區 + 售出時間）、`leagueKey`、`itemId`。
 * - `historicalRateBuckets`：主鍵 `聯盟|UTC 日`，快取已解出的每日匯率。
 * - `syncState`：每個分區的同步時間；`rateLimits`：每個 (realm, account) 的限速狀態。
 * Phase 2 的 Price Watch 會在下一個資料庫版本新增 `priceWatches`、`priceSamples`。
 */
import type { CurrencyRateSnapshot } from '../price-comparison';
import {
  storedByteSize,
  type RateBucketEntry,
  type RateBucketKey,
  type SaleLedgerStore,
  type SalePartitionSummary,
  type SaleSyncState,
} from './ledger-store';
import type { AccountRateLimitState } from './rate-limit';
import {
  leagueKeyString,
  normalizeAccount,
  parseStoredSaleRecord,
  partitionKeyString,
  type SalePartition,
  type SaleRecord,
} from './sale-record';

export const MARKET_ANALYTICS_DB_NAME = 'poexd-market-analytics';
export const MARKET_ANALYTICS_DB_VERSION = 2;
/** 保留給 Phase 2（ADR-0026），本版不建立 */
export const RESERVED_PRICE_WATCH_STORES = ['priceWatches', 'priceSamples'] as const;

const RECORDS = 'saleRecords';
const BUCKETS = 'historicalRateBuckets';
const SYNC = 'syncState';
const RATE_LIMITS = 'rateLimits';

interface StoredRecord extends SaleRecord {
  key: string;
  partitionKey: string;
  leagueKey: string;
}

interface StoredSyncState extends SaleSyncState {
  partitionKey: string;
  leagueKey: string;
}

interface StoredRateLimit extends AccountRateLimitState {
  accountKey: string;
}

export interface StoreMigrationPlan<T> {
  readonly deletes: readonly string[];
  readonly puts: readonly T[];
}

const maxDefined = (a: number | undefined, b: number | undefined): number | undefined => {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.max(a, b);
};

function mergeStoredRecords(existing: StoredRecord, incoming: StoredRecord): StoredRecord {
  const valuation =
    existing.valuation && incoming.valuation
      ? incoming.valuation.lockedAt > existing.valuation.lockedAt
        ? incoming.valuation
        : existing.valuation
      : (existing.valuation ?? incoming.valuation);
  const userMeta = existing.userMeta ?? incoming.userMeta;
  return {
    ...existing,
    capturedAt: Math.min(existing.capturedAt, incoming.capturedAt),
    ...(valuation ? { valuation } : {}),
    ...(userMeta ? { userMeta } : {}),
  };
}

function planStoreKeyMigration<Row>(
  rows: readonly Row[],
  options: {
    readonly normalize: (row: Row) =>
      | {
          readonly oldKey: string;
          readonly nextKey: string;
          readonly canonical: Row;
          readonly changed: boolean;
        }
      | undefined;
    readonly merge: (existing: Row, incoming: Row) => Row;
  },
): StoreMigrationPlan<Row> {
  const byTarget = new Map<string, Row>();
  const deletes: string[] = [];
  const touched = new Set<string>();
  for (const row of rows) {
    const mapped = options.normalize(row);
    if (!mapped) continue;
    const { oldKey, nextKey, canonical, changed } = mapped;
    if (oldKey !== nextKey) deletes.push(oldKey);
    if (changed) touched.add(nextKey);
    const existing = byTarget.get(nextKey);
    if (existing) {
      byTarget.set(nextKey, options.merge(existing, canonical));
      touched.add(nextKey);
    } else {
      byTarget.set(nextKey, canonical);
    }
  }
  const puts: Row[] = [];
  for (const key of touched) {
    const merged = byTarget.get(key);
    if (merged) puts.push(merged);
  }
  return { deletes, puts };
}

/** v1 → v2 遷移規劃：把舊版頁框 URL slug（`name-1234`）正規化為 `name#1234` 並依分區 + itemId 去重合併 */
export function planSaleRecordAccountMigration(
  rows: readonly StoredRecord[],
): StoreMigrationPlan<StoredRecord> {
  return planStoreKeyMigration(rows, {
    normalize(row) {
      if (
        !row ||
        typeof row.key !== 'string' ||
        typeof row.account !== 'string' ||
        typeof row.gameVersion !== 'string' ||
        typeof row.realm !== 'string' ||
        typeof row.league !== 'string' ||
        !row.league.trim() ||
        typeof row.itemId !== 'string' ||
        !row.itemId
      ) {
        return undefined;
      }
      const account = normalizeAccount(row.account);
      const canonical = toStored({ ...row, account });
      return {
        oldKey: row.key,
        nextKey: canonical.key,
        canonical,
        changed:
          row.key !== canonical.key ||
          row.account !== canonical.account ||
          row.partitionKey !== canonical.partitionKey,
      };
    },
    merge: mergeStoredRecords,
  });
}

/** v1 → v2 遷移規劃：合併 `syncState` 的 `name-1234` 與 `name#1234`（保留較新的同步時間） */
export function planSyncStateAccountMigration(
  rows: readonly StoredSyncState[],
): StoreMigrationPlan<StoredSyncState> {
  return planStoreKeyMigration(rows, {
    normalize(row) {
      if (
        !row ||
        typeof row.partitionKey !== 'string' ||
        typeof row.leagueKey !== 'string' ||
        !row.partitionKey.startsWith(`${row.leagueKey}|`)
      ) {
        return undefined;
      }
      const rawAccount = row.partitionKey.slice(row.leagueKey.length + 1);
      const account = normalizeAccount(rawAccount);
      const nextKey = `${row.leagueKey}|${account}`;
      return {
        oldKey: row.partitionKey,
        nextKey,
        canonical: { ...row, partitionKey: nextKey },
        changed: row.partitionKey !== nextKey,
      };
    },
    merge(existing, incoming) {
      const lastSyncAt = maxDefined(existing.lastSyncAt, incoming.lastSyncAt);
      const lastAttemptAt = maxDefined(existing.lastAttemptAt, incoming.lastAttemptAt);
      return {
        partitionKey: existing.partitionKey,
        leagueKey: existing.leagueKey,
        ...(lastSyncAt !== undefined ? { lastSyncAt } : {}),
        ...(lastAttemptAt !== undefined ? { lastAttemptAt } : {}),
      };
    },
  });
}

/** v1 → v2 遷移規劃：合併 `rateLimits` 的 `realm|name-1234` 與 `realm|name#1234`（保留較新的觀察時間） */
export function planRateLimitAccountMigration(
  rows: readonly StoredRateLimit[],
): StoreMigrationPlan<StoredRateLimit> {
  return planStoreKeyMigration(rows, {
    normalize(row) {
      if (!row || typeof row.accountKey !== 'string') return undefined;
      const sep = row.accountKey.indexOf('|');
      if (sep <= 0) return undefined;
      const realm = row.accountKey.slice(0, sep);
      const account = normalizeAccount(row.accountKey.slice(sep + 1));
      const nextKey = `${realm}|${account}`;
      return {
        oldKey: row.accountKey,
        nextKey,
        canonical: { ...row, accountKey: nextKey },
        changed: row.accountKey !== nextKey,
      };
    },
    merge: (existing, incoming) =>
      incoming.observedAt >= existing.observedAt ? incoming : existing,
  });
}

function migrateStore<Row>(
  tx: IDBTransaction,
  storeName: string,
  plan: (rows: readonly Row[]) => StoreMigrationPlan<Row>,
): void {
  const store = tx.objectStore(storeName);
  store.getAll().onsuccess = (event) => {
    const rows = (event.target as IDBRequest<Row[]>).result;
    const { deletes, puts } = plan(rows);
    for (const key of deletes) store.delete(key);
    for (const value of puts) store.put(value);
  };
}

function migrateAccountDiscriminators(tx: IDBTransaction): void {
  migrateStore<StoredRecord>(tx, RECORDS, planSaleRecordAccountMigration);
  migrateStore<StoredSyncState>(tx, SYNC, planSyncStateAccountMigration);
  migrateStore<StoredRateLimit>(tx, RATE_LIMITS, planRateLimitAccountMigration);
}

const recordKey = (partition: SalePartition, itemId: string) =>
  `${partitionKeyString(partition)}|${itemId}`;
const bucketKey = (key: RateBucketKey) => `${leagueKeyString(key)}|${key.utcDay}`;

function toStored(record: SaleRecord): StoredRecord {
  return {
    ...record,
    key: recordKey(record, record.itemId),
    partitionKey: partitionKeyString(record),
    leagueKey: leagueKeyString(record),
  };
}

function fromStored(value: unknown): SaleRecord | undefined {
  return parseStoredSaleRecord(value);
}

function promisify<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export function openMarketAnalyticsDatabase(factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(MARKET_ANALYTICS_DB_NAME, MARKET_ANALYTICS_DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (!db.objectStoreNames.contains(RECORDS)) {
        const records = db.createObjectStore(RECORDS, { keyPath: 'key' });
        records.createIndex('partitionSoldAt', ['partitionKey', 'soldAt']);
        records.createIndex('partitionKey', 'partitionKey');
        records.createIndex('leagueKey', 'leagueKey');
        records.createIndex('itemId', 'itemId');
      }
      if (!db.objectStoreNames.contains(BUCKETS)) {
        db.createObjectStore(BUCKETS, { keyPath: 'key' }).createIndex('leagueKey', 'leagueKey');
      }
      if (!db.objectStoreNames.contains(SYNC)) {
        db.createObjectStore(SYNC, { keyPath: 'partitionKey' }).createIndex(
          'leagueKey',
          'leagueKey',
        );
      }
      if (!db.objectStoreNames.contains(RATE_LIMITS)) {
        db.createObjectStore(RATE_LIMITS, { keyPath: 'accountKey' });
      }
      if (event.oldVersion > 0 && event.oldVersion < 2 && request.transaction) {
        migrateAccountDiscriminators(request.transaction);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Market Analytics database upgrade blocked'));
  });
}

export function createIndexedDbSaleLedgerStore(
  openDb: () => Promise<IDBDatabase> = () => openMarketAnalyticsDatabase(),
): SaleLedgerStore {
  let dbPromise: Promise<IDBDatabase> | undefined;
  const db = () => {
    dbPromise ??= openDb().catch((error: unknown) => {
      dbPromise = undefined;
      throw error;
    });
    return dbPromise;
  };

  const readAll = async <T>(storeName: string, index?: string, query?: IDBValidKey) => {
    const tx = (await db()).transaction(storeName, 'readonly');
    const source = index ? tx.objectStore(storeName).index(index) : tx.objectStore(storeName);
    return (await promisify(source.getAll(query))) as T[];
  };

  const records = (values: unknown[]) =>
    values.flatMap((value) => {
      const parsed = fromStored(value);
      return parsed ? [parsed] : [];
    });

  return {
    async insertRecords(next) {
      if (next.length === 0) return 0;
      const tx = (await db()).transaction(RECORDS, 'readwrite');
      const store = tx.objectStore(RECORDS);
      let inserted = 0;
      for (const record of next) {
        const request = store.add(toStored(record));
        request.onsuccess = () => {
          inserted += 1;
        };
        // 已存在（ConstraintError）時略過，不讓整個交易中止
        request.onerror = (event) => {
          event.preventDefault();
          event.stopPropagation();
        };
      }
      await done(tx);
      return inserted;
    },

    async listRecords(partition) {
      return records(await readAll(RECORDS, 'partitionKey', partitionKeyString(partition)));
    },

    async listAllRecords() {
      return records(await readAll(RECORDS));
    },

    async listPartitions() {
      const tx = (await db()).transaction(RECORDS, 'readonly');
      const index = tx.objectStore(RECORDS).index('partitionSoldAt');
      const summaries = new Map<string, { count: number; lastSoldAt: number; key: IDBValidKey }>();
      await new Promise<void>((resolve, reject) => {
        const cursorRequest = index.openKeyCursor();
        cursorRequest.onerror = () => reject(cursorRequest.error);
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor) return resolve();
          const [partitionKey, soldAt] = cursor.key as [string, number];
          const current = summaries.get(partitionKey);
          summaries.set(partitionKey, {
            count: (current?.count ?? 0) + 1,
            lastSoldAt: Math.max(current?.lastSoldAt ?? 0, soldAt),
            key: current?.key ?? cursor.primaryKey,
          });
          cursor.continue();
        };
      });
      const store = tx.objectStore(RECORDS);
      const result: SalePartitionSummary[] = [];
      for (const summary of summaries.values()) {
        const sample = fromStored(await promisify(store.get(summary.key)));
        if (!sample) continue;
        const { gameVersion, realm, league, account } = sample;
        result.push({
          gameVersion,
          realm,
          league,
          account,
          count: summary.count,
          lastSoldAt: summary.lastSoldAt,
        });
      }
      return result;
    },

    async setValuation(partition, itemId, valuation) {
      const tx = (await db()).transaction(RECORDS, 'readwrite');
      const store = tx.objectStore(RECORDS);
      const existing = (await promisify(store.get(recordKey(partition, itemId)))) as
        | StoredRecord
        | undefined;
      if (existing) store.put({ ...existing, valuation });
      await done(tx);
    },

    async moveRecords(from, to) {
      const tx = (await db()).transaction([RECORDS, SYNC], 'readwrite');
      const store = tx.objectStore(RECORDS);
      const source = (await promisify(
        store.index('partitionKey').getAll(partitionKeyString(from)),
      )) as StoredRecord[];
      let moved = 0;
      for (const stored of source) {
        const targetKey = recordKey(to, stored.itemId);
        const exists = await promisify(store.count(targetKey));
        if (exists === 0) {
          store.put(toStored({ ...stored, account: to.account }));
          moved += 1;
        }
        store.delete(stored.key);
      }
      tx.objectStore(SYNC).delete(partitionKeyString(from));
      await done(tx);
      return moved;
    },

    async deleteLeague(key) {
      const tx = (await db()).transaction([RECORDS, SYNC], 'readwrite');
      const leagueKey = leagueKeyString(key);
      const recordKeys = await promisify(
        tx.objectStore(RECORDS).index('leagueKey').getAllKeys(leagueKey),
      );
      for (const primaryKey of recordKeys) tx.objectStore(RECORDS).delete(primaryKey);
      const syncKeys = await promisify(
        tx.objectStore(SYNC).index('leagueKey').getAllKeys(leagueKey),
      );
      for (const primaryKey of syncKeys) tx.objectStore(SYNC).delete(primaryKey);
      await done(tx);
      return recordKeys.length;
    },

    async deletePartition(partition) {
      const tx = (await db()).transaction([RECORDS, SYNC], 'readwrite');
      const partitionKey = partitionKeyString(partition);
      const recordKeys = await promisify(
        tx.objectStore(RECORDS).index('partitionKey').getAllKeys(partitionKey),
      );
      for (const primaryKey of recordKeys) tx.objectStore(RECORDS).delete(primaryKey);
      tx.objectStore(SYNC).delete(partitionKey);
      await done(tx);
      return recordKeys.length;
    },

    async getSyncState(partition) {
      const tx = (await db()).transaction(SYNC, 'readonly');
      const value = (await promisify(tx.objectStore(SYNC).get(partitionKeyString(partition)))) as
        | (SaleSyncState & { partitionKey: string })
        | undefined;
      if (!value) return undefined;
      const { lastSyncAt, lastAttemptAt } = value;
      return {
        ...(typeof lastSyncAt === 'number' ? { lastSyncAt } : {}),
        ...(typeof lastAttemptAt === 'number' ? { lastAttemptAt } : {}),
      };
    },

    async putSyncState(partition, state) {
      const tx = (await db()).transaction(SYNC, 'readwrite');
      tx.objectStore(SYNC).put({
        ...state,
        partitionKey: partitionKeyString(partition),
        leagueKey: leagueKeyString(partition),
      });
      await done(tx);
    },

    async getRateLimit(accountKey) {
      const tx = (await db()).transaction(RATE_LIMITS, 'readonly');
      const value = (await promisify(tx.objectStore(RATE_LIMITS).get(accountKey))) as
        | (AccountRateLimitState & { accountKey: string })
        | undefined;
      if (!value || typeof value.observedAt !== 'number') return undefined;
      const { accountKey: _key, ...state } = value;
      return state;
    },

    async putRateLimit(accountKey, state) {
      const tx = (await db()).transaction(RATE_LIMITS, 'readwrite');
      tx.objectStore(RATE_LIMITS).put({ ...state, accountKey });
      await done(tx);
    },

    async getRateBucket(key) {
      const tx = (await db()).transaction(BUCKETS, 'readonly');
      const value = (await promisify(tx.objectStore(BUCKETS).get(bucketKey(key)))) as
        | { snapshot?: CurrencyRateSnapshot }
        | undefined;
      return value?.snapshot;
    },

    async putRateBucket(entry) {
      const tx = (await db()).transaction(BUCKETS, 'readwrite');
      tx.objectStore(BUCKETS).put({
        ...entry,
        key: bucketKey(entry),
        leagueKey: leagueKeyString(entry),
      });
      await done(tx);
    },

    async listRateBuckets() {
      const values = await readAll<RateBucketEntry & { key?: string; leagueKey?: string }>(BUCKETS);
      return values.map(({ key: _key, leagueKey: _leagueKey, ...entry }) => entry);
    },

    async measurePartitions() {
      const tx = (await db()).transaction(RECORDS, 'readonly');
      const sizes: Record<string, number> = {};
      await new Promise<void>((resolve, reject) => {
        const cursorRequest = tx.objectStore(RECORDS).openCursor();
        cursorRequest.onerror = () => reject(cursorRequest.error);
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor) return resolve();
          // 只算紀錄本身，不含存檔時加上的索引欄位（與記憶體版一致）
          const {
            key: _key,
            partitionKey,
            leagueKey: _leagueKey,
            ...record
          } = cursor.value as Partial<StoredRecord>;
          if (typeof partitionKey === 'string') {
            sizes[partitionKey] = (sizes[partitionKey] ?? 0) + storedByteSize(record);
          }
          cursor.continue();
        };
      });
      return sizes;
    },

    async estimateUsage() {
      try {
        const estimate = (await navigator.storage?.estimate?.()) as
          | (StorageEstimate & { usageDetails?: { indexedDB?: number } })
          | undefined;
        // Chromium 的 usage 包含擴充 Service Worker 註冊檔（約 1 MB），且 0 byte 時會省略 indexedDB 鍵
        if (estimate?.usageDetails) return estimate.usageDetails.indexedDB ?? 0;
        return estimate?.usage ?? 0;
      } catch {
        return 0;
      }
    },
  };
}

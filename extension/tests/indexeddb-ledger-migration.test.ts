import { describe, expect, it } from 'vitest';
import {
  openMarketAnalyticsDatabase,
  planRateLimitAccountMigration,
  planSaleRecordAccountMigration,
  planSyncStateAccountMigration,
} from '@/utils/market-analytics/indexeddb-ledger-store';
import { normalizeAccount, UNIDENTIFIED_ACCOUNT } from '@/utils/market-analytics/sale-record';
import { itemId, T0 } from './helpers/sale-ledger-fixtures';

type StoredSaleRow = Parameters<typeof planSaleRecordAccountMigration>[0][number];
type StoredSyncRow = Parameters<typeof planSyncStateAccountMigration>[0][number];
type StoredRateLimitRow = Parameters<typeof planRateLimitAccountMigration>[0][number];

function storedRecord(
  account: string,
  seed: string,
  extra: Partial<StoredSaleRow> = {},
): StoredSaleRow {
  const base = {
    gameVersion: 'poe2' as const,
    realm: 'international' as const,
    league: 'Conquerors of Wraeclast',
    account,
    itemId: itemId(seed),
    soldAt: T0 - 10_000,
    capturedAt: T0,
    item: { name: 'Test', typeLine: 'Sword', baseType: 'Sword' },
    price: { amount: 1, currency: 'divine' },
    ...extra,
  };
  const partitionKey = `${base.gameVersion}|${base.realm}|${base.league.toLowerCase()}|${base.account}`;
  return {
    ...base,
    partitionKey,
    leagueKey: `${base.gameVersion}|${base.realm}|${base.league.toLowerCase()}`,
    key: `${partitionKey}|${base.itemId}`,
  };
}

function createStubUpgradeFactory(seed: {
  saleRecords: StoredSaleRow[];
  syncState: StoredSyncRow[];
  rateLimits: StoredRateLimitRow[];
}) {
  const stores: Record<string, { keyPath: string; rows: Map<string, Record<string, unknown>> }> = {
    saleRecords: {
      keyPath: 'key',
      rows: new Map(
        seed.saleRecords.map((row) => [row.key, row as unknown as Record<string, unknown>]),
      ),
    },
    historicalRateBuckets: { keyPath: 'key', rows: new Map() },
    syncState: {
      keyPath: 'partitionKey',
      rows: new Map(
        seed.syncState.map((row) => [row.partitionKey, row as unknown as Record<string, unknown>]),
      ),
    },
    rateLimits: {
      keyPath: 'accountKey',
      rows: new Map(
        seed.rateLimits.map((row) => [row.accountKey, row as unknown as Record<string, unknown>]),
      ),
    },
  };

  const makeObjectStore = (name: string) => {
    const bucket = stores[name];
    return {
      getAll() {
        const req: { result: unknown[]; onsuccess?: (event: { target: unknown }) => void } = {
          result: [...bucket.rows.values()],
        };
        queueMicrotask(() => req.onsuccess?.({ target: req }));
        return req;
      },
      delete(key: string) {
        bucket.rows.delete(key);
      },
      put(value: Record<string, unknown>) {
        bucket.rows.set(String(value[bucket.keyPath]), value);
      },
    };
  };

  const db = {
    objectStoreNames: { contains: (name: string) => name in stores },
  } as unknown as IDBDatabase;

  const factory = {
    open(_name: string, version: number) {
      const request = {
        result: db,
        transaction: { objectStore: makeObjectStore },
        onupgradeneeded: null as ((event: IDBVersionChangeEvent) => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      };
      queueMicrotask(() => {
        request.onupgradeneeded?.({ oldVersion: 1, newVersion: version } as IDBVersionChangeEvent);
        queueMicrotask(() => request.onsuccess?.());
      });
      return request as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  return { factory, stores };
}

describe('normalizeAccount', () => {
  it('normalizes legacy profile URL hyphen discriminators to #1234', () => {
    expect(normalizeAccount('Exile-1234')).toBe('Exile#1234');
    expect(normalizeAccount('Trader-5678')).toBe('Trader#5678');
    expect(normalizeAccount('Wanderer-9012')).toBe('Wanderer#9012');
    expect(normalizeAccount('  Exile-1234  ')).toBe('Exile#1234');
  });

  it('preserves canonical accounts, unidentified sentinel, and non-4-digit names', () => {
    expect(normalizeAccount('Exile#1234')).toBe('Exile#1234');
    expect(normalizeAccount('Foo-Bar#1234')).toBe('Foo-Bar#1234');
    expect(normalizeAccount('Foo-12')).toBe('Foo-12');
    expect(normalizeAccount(UNIDENTIFIED_ACCOUNT)).toBe(UNIDENTIFIED_ACCOUNT);
    expect(normalizeAccount('')).toBe(UNIDENTIFIED_ACCOUNT);
    expect(normalizeAccount(null)).toBe(UNIDENTIFIED_ACCOUNT);
  });
});

describe('IndexedDB v1 -> v2 account discriminator migration', () => {
  it('merges overlapping hyphenated and canonical sale records without duplicates regardless of order', () => {
    const newerValuation = {
      source: 'poe-ninja' as const,
      primary: 'divine',
      currencyRate: 1,
      divineRate: 1,
      lockedAt: T0 + 5000,
    };
    const olderValuation = { ...newerValuation, lockedAt: T0 + 1000 };

    const dashOnly = storedRecord('Exile-1234', 'a', { capturedAt: T0 - 5000 });
    const dashDup = storedRecord('Exile-1234', 'b', {
      capturedAt: T0 - 8000,
      valuation: newerValuation,
    });
    const hashDup = storedRecord('Exile#1234', 'b', {
      capturedAt: T0 - 2000,
      valuation: olderValuation,
      userMeta: { note: 'keep' },
    });
    const hashUntouched = storedRecord('Exile#1234', 'c');

    for (const rows of [
      [dashOnly, dashDup, hashDup, hashUntouched],
      [hashUntouched, hashDup, dashDup, dashOnly],
    ]) {
      const plan = planSaleRecordAccountMigration(rows);
      expect(plan.deletes).toEqual(expect.arrayContaining([dashOnly.key, dashDup.key]));
      expect(plan.deletes).toHaveLength(2);
      expect(plan.puts).toHaveLength(2);

      const mergedB = plan.puts.find((r) => r.itemId === itemId('b'))!;
      expect(mergedB.account).toBe('Exile#1234');
      expect(mergedB.partitionKey).toBe('poe2|international|conquerors of wraeclast|Exile#1234');
      expect(mergedB.capturedAt).toBe(T0 - 8000);
      expect(mergedB.valuation).toEqual(newerValuation);
      expect(mergedB.userMeta).toEqual({ note: 'keep' });
    }
  });

  it('skips malformed sale records without throwing during upgrade', () => {
    const valid = storedRecord('Exile-1234', 'a');
    const missingLeague = {
      ...storedRecord('Exile-1234', 'b'),
      league: undefined,
    } as unknown as StoredSaleRow;
    const emptyItemId = {
      ...storedRecord('Exile-1234', 'c'),
      itemId: '',
    } as unknown as StoredSaleRow;

    const plan = planSaleRecordAccountMigration([missingLeague, emptyItemId, valid]);
    expect(plan.deletes).toEqual([valid.key]);
    expect(plan.puts).toHaveLength(1);
    expect(plan.puts[0]?.account).toBe('Exile#1234');
  });

  it('produces an empty migration plan when all records are already canonical', () => {
    const plan = planSaleRecordAccountMigration([storedRecord('Exile#1234', 'a')]);
    expect(plan).toEqual({ deletes: [], puts: [] });
  });

  it('merges syncState entries keeping the latest timestamps', () => {
    const leagueKey = 'poe2|international|conquerors of wraeclast';
    const plan = planSyncStateAccountMigration([
      {
        partitionKey: `${leagueKey}|Exile-1234`,
        leagueKey,
        lastSyncAt: 200,
        lastAttemptAt: 250,
      },
      {
        partitionKey: `${leagueKey}|Exile#1234`,
        leagueKey,
        lastSyncAt: 100,
        lastAttemptAt: 300,
      },
      {
        partitionKey: 'poe2|garena-tw|瓦爾克拉斯征服者|Trader-5678',
        leagueKey: 'poe2|garena-tw|瓦爾克拉斯征服者',
        lastSyncAt: 50,
      },
    ]);

    expect(plan.deletes).toEqual([
      `${leagueKey}|Exile-1234`,
      'poe2|garena-tw|瓦爾克拉斯征服者|Trader-5678',
    ]);
    expect(plan.puts).toEqual(
      expect.arrayContaining([
        {
          partitionKey: `${leagueKey}|Exile#1234`,
          leagueKey,
          lastSyncAt: 200,
          lastAttemptAt: 300,
        },
        {
          partitionKey: 'poe2|garena-tw|瓦爾克拉斯征服者|Trader#5678',
          leagueKey: 'poe2|garena-tw|瓦爾克拉斯征服者',
          lastSyncAt: 50,
        },
      ]),
    );
  });

  it('merges rateLimits entries keeping the freshest observation', () => {
    const plan = planRateLimitAccountMigration([
      {
        accountKey: 'international|Exile-1234',
        remaining: 14,
        limit: 15,
        resetAt: 2000,
        rules: [],
        observedAt: 1500,
      },
      {
        accountKey: 'international|Exile#1234',
        remaining: 8,
        limit: 15,
        resetAt: 1800,
        rules: [],
        observedAt: 1000,
      },
    ]);

    expect(plan.deletes).toEqual(['international|Exile-1234']);
    expect(plan.puts).toEqual([
      expect.objectContaining({
        accountKey: 'international|Exile#1234',
        remaining: 14,
        observedAt: 1500,
      }),
    ]);
  });

  it('runs the v1 -> v2 upgrade inside openMarketAnalyticsDatabase across all three stores', async () => {
    const leagueKey = 'poe2|international|conquerors of wraeclast';
    const { factory, stores } = createStubUpgradeFactory({
      saleRecords: [
        storedRecord('Exile-1234', 'a', { capturedAt: T0 - 4000 }),
        storedRecord('Exile-1234', 'b', { capturedAt: T0 - 5000 }),
        storedRecord('Exile#1234', 'b', { capturedAt: T0 - 1000 }),
      ],
      syncState: [
        { partitionKey: `${leagueKey}|Exile-1234`, leagueKey, lastSyncAt: 200 },
        { partitionKey: `${leagueKey}|Exile#1234`, leagueKey, lastSyncAt: 100 },
      ],
      rateLimits: [
        {
          accountKey: 'international|Exile-1234',
          remaining: 14,
          limit: 15,
          resetAt: 2000,
          rules: [],
          observedAt: 1500,
        },
        {
          accountKey: 'international|Exile#1234',
          remaining: 8,
          limit: 15,
          resetAt: 1800,
          rules: [],
          observedAt: 1000,
        },
      ],
    });

    await openMarketAnalyticsDatabase(factory);

    expect([...stores.saleRecords.rows.keys()].sort()).toEqual([
      `${leagueKey}|Exile#1234|${itemId('a')}`,
      `${leagueKey}|Exile#1234|${itemId('b')}`,
    ]);
    expect(stores.syncState.rows.get(`${leagueKey}|Exile#1234`)).toMatchObject({
      lastSyncAt: 200,
    });
    expect([...stores.syncState.rows.keys()]).toEqual([`${leagueKey}|Exile#1234`]);
    expect(stores.rateLimits.rows.get('international|Exile#1234')).toMatchObject({
      remaining: 14,
      observedAt: 1500,
    });
    expect([...stores.rateLimits.rows.keys()]).toEqual(['international|Exile#1234']);
  });
});

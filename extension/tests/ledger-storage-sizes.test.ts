import { beforeEach, describe, expect, it } from 'vitest';
import { formatMegabytes } from '@/components/market-analytics/format';
import { groupStoredLedger } from '@/components/market-analytics/ledger-storage';
import {
  createInMemorySaleLedgerStore,
  storedByteSize,
} from '@/utils/market-analytics/ledger-store';
import { parseMarketAnalyticsCommand } from '@/utils/market-analytics/messaging';
import { partitionKeyString } from '@/utils/market-analytics/sale-record';
import { resetSaleSeq, sale } from './helpers/sales-workspace-fixtures';

beforeEach(() => resetSaleSeq());

const MB = 1024 * 1024;
const KEEPERS = {
  gameVersion: 'poe1',
  realm: 'international',
  league: 'Keepers',
  account: 'Main#1',
} as const;

describe('formatMegabytes', () => {
  it('shows every size in MB with two decimals and never shows stored data as empty', () => {
    expect(formatMegabytes(0)).toBe('0 MB');
    expect(formatMegabytes(512)).toBe('< 0.01 MB');
    expect(formatMegabytes(MB / 2)).toBe('0.50 MB');
    expect(formatMegabytes(12.345 * MB)).toBe('12.35 MB');
    expect(formatMegabytes(2048 * MB)).toBe('2048.00 MB');
  });
});

describe('measurePartitions', () => {
  it('adds up the serialized size of every record per account partition', async () => {
    const store = createInMemorySaleLedgerStore();
    const main = [sale({ account: 'Main#1' }), sale({ account: 'Main#1', daysAgo: 2 })];
    const alt = sale({ account: 'Alt#2', item: { name: '凜冬之握', typeLine: 'Wool Gloves' } });
    await store.insertRecords([...main, alt]);

    expect(await store.measurePartitions()).toEqual({
      [partitionKeyString(KEEPERS)]: storedByteSize(main[0]) + storedByteSize(main[1]),
      [partitionKeyString({ ...KEEPERS, account: 'Alt#2' })]: storedByteSize(alt),
    });
    // 中文字算 UTF-8 的 3 個位元組，不是字串長度
    expect(storedByteSize(alt)).toBeGreaterThan(JSON.stringify(alt).length);

    await store.deletePartition({ ...KEEPERS, account: 'Alt#2' });
    expect(Object.keys(await store.measurePartitions())).toEqual([partitionKeyString(KEEPERS)]);
  });

  it('is a command the page can send without a request', () => {
    expect(parseMarketAnalyticsCommand({ type: 'partitionSizes' })).toEqual({
      type: 'partitionSizes',
      request: undefined,
    });
  });
});

describe('groupStoredLedger sizes', () => {
  const partitions = [
    { ...KEEPERS, count: 2, lastSoldAt: 2 },
    { ...KEEPERS, account: 'Alt#2', count: 1, lastSoldAt: 1 },
    { ...KEEPERS, league: 'Standard', count: 1, lastSoldAt: 0 },
  ];

  it('gives each account its size and sums it up per league and version', () => {
    const [source] = groupStoredLedger(partitions, {
      [partitionKeyString(KEEPERS)]: 300,
      [partitionKeyString({ ...KEEPERS, account: 'Alt#2' })]: 100,
      [partitionKeyString({ ...KEEPERS, league: 'Standard' })]: 50,
    });

    expect(source?.bytes).toBe(450);
    expect(source?.leagues.map((league) => league.bytes)).toEqual([400, 50]);
    expect(source?.leagues[0]?.accounts.map((account) => account.bytes)).toEqual([300, 100]);
  });

  it('leaves totals out while any account under them has not been measured', () => {
    const [unmeasured] = groupStoredLedger(partitions);
    expect(unmeasured?.bytes).toBeUndefined();

    const [partly] = groupStoredLedger(partitions, { [partitionKeyString(KEEPERS)]: 300 });
    expect(partly?.bytes).toBeUndefined();
    expect(partly?.leagues[0]?.bytes).toBeUndefined();
    expect(partly?.leagues[0]?.accounts[0]?.bytes).toBe(300);
  });
});

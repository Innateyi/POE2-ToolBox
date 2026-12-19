import { beforeEach, describe, expect, it } from 'vitest';
import { groupStoredLedger } from '@/components/market-analytics/ledger-storage';
import { createFakeSalesHost } from '@/components/market-analytics/sales-workspace/fake-host';
import {
  ALL_ACCOUNTS,
  combineAccountRecords,
  resolveSyncPartition,
} from '@/components/market-analytics/sales-workspace/ledger-picker';
import {
  salesToCsv,
  valueSales,
} from '@/components/market-analytics/sales-workspace/sales-projections';
import {
  FALLBACK_SALE_MOD_ANALYZER,
  type SaleModAnalyzer,
} from '@/components/market-analytics/sales-workspace/sale-mod-analyzer';
import { createSalesAnalyticsWorkspace } from '@/components/market-analytics/sales-workspace/workspace';
import { resetI18nStateForTests } from '@/utils/i18n';
import type { SaleSyncSource } from '@/utils/market-analytics/sale-ledger-coordinator';
import { UNIDENTIFIED_ACCOUNT, type SaleRecord } from '@/utils/market-analytics/sale-record';
import { DAY, NOW, resetSaleSeq, sale, utcDayKey } from './helpers/sales-workspace-fixtures';

beforeEach(() => {
  resetSaleSeq();
  resetI18nStateForTests('en');
});

const KEEPERS = { gameVersion: 'poe1', realm: 'international', league: 'Keepers' } as const;

const tab = (account: string | null, leagues = ['Keepers']): SaleSyncSource => ({
  gameVersion: 'poe1',
  realm: 'international',
  account,
  leagues: leagues.map((id) => ({ id, text: id })),
});

async function open(records: SaleRecord[], sources: SaleSyncSource[] = [tab('Main#1')]) {
  const fake = createFakeSalesHost(records, { now: NOW, sources });
  const workspace = createSalesAnalyticsWorkspace(fake.host, { dayKey: utcDayKey });
  await workspace.start();
  return { workspace, fake };
}

describe('All accounts view', () => {
  it('offers All accounts only when a league holds sales from two or more accounts', async () => {
    const { workspace } = await open([
      sale({ account: 'Main#1', amount: 4 }),
      sale({ account: 'Alt#2', amount: 6 }),
      sale({ league: 'Standard', account: 'Main#1' }),
    ]);

    expect(workspace.accountOptions.value).toEqual([ALL_ACCOUNTS, 'Main#1', 'Alt#2']);
    // 預設仍是分頁上登入的帳號，不會自動換成全部帳號
    expect(workspace.partition.value?.account).toBe('Main#1');

    await workspace.selectLeague('Standard');
    expect(workspace.accountOptions.value).toEqual(['Main#1']);
  });

  it('prepares game data once per load even when All accounts reads several accounts', async () => {
    const prepared: string[] = [];
    const analyzer: SaleModAnalyzer = {
      prepare(gameVersion, realm, displayLocale) {
        prepared.push(`${gameVersion}|${realm}|${displayLocale}`);
        return FALLBACK_SALE_MOD_ANALYZER.prepare(gameVersion, realm, displayLocale);
      },
    };
    const fake = createFakeSalesHost(
      [
        sale({ account: 'Main#1' }),
        sale({ account: 'Alt#2' }),
        sale({ account: UNIDENTIFIED_ACCOUNT }),
      ],
      { now: NOW, sources: [tab('Main#1')] },
    );
    const workspace = createSalesAnalyticsWorkspace(fake.host, {
      dayKey: utcDayKey,
      analyzer,
      displayLocale: () => 'zh-TW',
    });
    await workspace.start();
    prepared.length = 0;

    await workspace.selectAccount(ALL_ACCOUNTS);

    expect(workspace.records.value).toHaveLength(3);
    expect(prepared).toEqual(['poe1|international|zh-TW']);
  });

  it('combines every account of the league into one set of figures', async () => {
    const { workspace } = await open([
      sale({ account: 'Main#1', amount: 4 }),
      sale({ account: 'Alt#2', amount: 6, daysAgo: 2 }),
      sale({ account: UNIDENTIFIED_ACCOUNT, amount: 1, daysAgo: 3 }),
      sale({ league: 'Standard', account: 'Alt#2', amount: 100 }),
    ]);

    await workspace.selectAccount(ALL_ACCOUNTS);

    expect(workspace.showsAllAccounts.value).toBe(true);
    expect(workspace.records.value.map((record) => record.account)).toEqual([
      'Main#1',
      'Alt#2',
      UNIDENTIFIED_ACCOUNT,
    ]);
    expect(workspace.kpis.value.count).toBe(3);
    expect(workspace.tableRows.value).toHaveLength(3);

    workspace.query.value = 'alt#2';
    expect(workspace.tableRows.value.map((row) => row.record.account)).toEqual(['Alt#2']);
  });

  it('keeps All accounts when switching to another league that also has several accounts', async () => {
    const { workspace } = await open(
      [
        sale({ account: 'Main#1' }),
        sale({ account: 'Alt#2' }),
        sale({ league: 'Standard', account: 'Main#1' }),
        sale({ league: 'Standard', account: 'Alt#2' }),
        sale({ league: 'Event', account: 'Main#1' }),
      ],
      [tab('Main#1', ['Keepers', 'Standard', 'Event'])],
    );
    await workspace.selectAccount(ALL_ACCOUNTS);

    await workspace.selectLeague('Standard');
    expect(workspace.partition.value).toMatchObject({ league: 'Standard', account: ALL_ACCOUNTS });
    expect(workspace.records.value).toHaveLength(2);

    await workspace.selectLeague('Event');
    expect(workspace.partition.value).toMatchObject({ league: 'Event', account: 'Main#1' });
  });

  it('syncs and shows quota for the account signed in on the Trade tab while viewing all accounts', async () => {
    const { workspace, fake } = await open([
      sale({ account: 'Main#1' }),
      sale({ account: 'Alt#2' }),
    ]);
    await workspace.selectAccount(ALL_ACCOUNTS);

    expect(workspace.syncPartition.value).toEqual({ ...KEEPERS, account: 'Main#1' });
    expect(workspace.canSync.value).toBe(true);

    fake.state.sources = [tab('Main#1', ['Standard'])];
    await workspace.refreshSources();
    expect(workspace.syncPartition.value).toBeNull();
    expect(workspace.canSync.value).toBe(false);
  });

  it('falls back to a single account once only one account is left in the league', async () => {
    const { workspace, fake } = await open([
      sale({ account: 'Main#1' }),
      sale({ account: 'Alt#2' }),
    ]);
    await workspace.selectAccount(ALL_ACCOUNTS);

    fake.state.records = fake.state.records.filter((record) => record.account !== 'Alt#2');
    await workspace.refreshPartitions();

    expect(workspace.partition.value?.account).toBe('Main#1');
    expect(workspace.records.value).toHaveLength(1);
  });

  it('stays in the same league when deleting an account leaves All accounts with one account', async () => {
    const { workspace, fake } = await open(
      [
        sale({ account: 'Main#1', daysAgo: 3 }),
        sale({ account: 'Alt#2', daysAgo: 3 }),
        sale({ league: 'Standard', account: 'Main#1', daysAgo: 1 }),
      ],
      [tab('Main#1', ['Keepers', 'Standard'])],
    );
    await workspace.selectLeague('Keepers');
    await workspace.selectAccount(ALL_ACCOUNTS);

    fake.state.records = fake.state.records.filter((record) => record.account !== 'Alt#2');
    await workspace.refreshPartitions();

    expect(workspace.partition.value).toMatchObject({ league: 'Keepers', account: 'Main#1' });
  });

  it('searches the unidentified account by its shown name in All accounts', async () => {
    const { workspace } = await open([
      sale({ account: 'Main#1' }),
      sale({ account: UNIDENTIFIED_ACCOUNT, daysAgo: 2 }),
    ]);
    await workspace.selectAccount(ALL_ACCOUNTS);

    workspace.query.value = 'unidentified';
    expect(workspace.tableRows.value.map((row) => row.record.account)).toEqual([
      UNIDENTIFIED_ACCOUNT,
    ]);
    // 內部代號的底線不會讓未辨識的紀錄都符合
    workspace.query.value = '__';
    expect(workspace.tableRows.value).toEqual([]);
  });

  it('opens an old league with every sale outside the default range on All time', async () => {
    const { workspace } = await open(
      [
        sale({ account: 'Main#1', daysAgo: 1 }),
        sale({ league: 'Settlers', account: 'Main#1', daysAgo: 200 }),
        sale({ league: 'Settlers', account: 'Alt#2', daysAgo: 120 }),
      ],
      [tab('Main#1')],
    );
    await workspace.selectLeague('Settlers');
    await workspace.selectAccount(ALL_ACCOUNTS);

    expect(workspace.rangePreset.value).toBe('all');
    expect(workspace.kpis.value.count).toBe(2);
  });
});

describe('combineAccountRecords', () => {
  it('counts one sale captured under the unidentified and an identified account only once', () => {
    const identified = sale({ account: 'Main#1' });
    const duplicate = { ...identified, account: UNIDENTIFIED_ACCOUNT };
    expect(combineAccountRecords([[identified], [duplicate]])).toEqual([identified]);
  });

  it('keeps a resale of the same item between own accounts as a separate sale with its own key', () => {
    const first = sale({ account: 'Main#1', daysAgo: 5 });
    const resale = { ...first, account: 'Alt#2', soldAt: first.soldAt + DAY };
    const combined = combineAccountRecords([[first], [resale]]);

    expect(combined).toHaveLength(2);
    expect(new Set(combined.map((record) => record.itemId)).size).toBe(2);
    expect(combined[1]).toMatchObject({ account: 'Alt#2', soldAt: resale.soldAt });
    // 匯出時寫回官方物品 ID
    const csv = salesToCsv(valueSales(combined), () => []);
    expect(
      csv
        .split('\r\n')
        .slice(1)
        .every((line) => line.includes(`,${first.itemId},`)),
    ).toBe(true);
  });
});

describe('resolveSyncPartition', () => {
  it('uses the viewed account unless the view is All accounts', () => {
    const viewed = { ...KEEPERS, account: 'Alt#2' };
    expect(resolveSyncPartition(viewed, [tab('Main#1')])).toBe(viewed);
    expect(resolveSyncPartition({ ...KEEPERS, account: ALL_ACCOUNTS }, [tab(null)])).toEqual({
      ...KEEPERS,
      account: UNIDENTIFIED_ACCOUNT,
    });
    expect(resolveSyncPartition({ ...KEEPERS, account: ALL_ACCOUNTS }, [])).toBeNull();
  });
});

describe('groupStoredLedger', () => {
  it('lists every version, league and account with counts, newest league first and unidentified last', () => {
    const summary = (overrides: Partial<Parameters<typeof groupStoredLedger>[0][number]>) => ({
      ...KEEPERS,
      account: 'Main#1',
      count: 1,
      lastSoldAt: NOW,
      ...overrides,
    });
    const stored = groupStoredLedger([
      summary({ league: 'Settlers', count: 7, lastSoldAt: NOW - 100 * DAY }),
      summary({ account: UNIDENTIFIED_ACCOUNT, count: 9 }),
      summary({ account: 'Main#1', count: 2 }),
      summary({ account: 'Alt#2', count: 5 }),
      summary({ gameVersion: 'poe2', league: 'Dawn', count: 3, lastSoldAt: NOW - DAY }),
    ]);

    expect(stored.map((source) => [source.key, source.count])).toEqual([
      ['poe1|international', 23],
      ['poe2|international', 3],
    ]);
    const [keepers, settlers] = stored[0].leagues;
    expect(keepers.count).toBe(16);
    expect(keepers.accounts.map((entry) => [entry.partition.account, entry.count])).toEqual([
      ['Alt#2', 5],
      ['Main#1', 2],
      [UNIDENTIFIED_ACCOUNT, 9],
    ]);
    expect(settlers.league).toEqual({ ...KEEPERS, league: 'Settlers' });
  });
});

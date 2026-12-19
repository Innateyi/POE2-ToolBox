import { beforeEach, describe, expect, it } from 'vitest';
import { createFakeSalesHost } from '@/components/market-analytics/sales-workspace/fake-host';
import { createSalesAnalyticsWorkspace } from '@/components/market-analytics/sales-workspace/workspace';
import { resetI18nStateForTests } from '@/utils/i18n';
import { UNIDENTIFIED_ACCOUNT } from '@/utils/market-analytics/sale-record';
import { NOW, resetSaleSeq, sale, utcDayKey } from './helpers/sales-workspace-fixtures';

beforeEach(() => {
  resetSaleSeq();
  resetI18nStateForTests('en');
});

describe('SalesAnalyticsWorkspace version and league picker', () => {
  it('lets the user pick an open PoE version and official league without records, while marking retired leagues view-only', async () => {
    const fake = createFakeSalesHost(
      [
        sale({ gameVersion: 'poe1', league: 'Settlers', daysAgo: 120 }),
        sale({ gameVersion: 'poe1', league: 'Keepers', daysAgo: 2 }),
      ],
      {
        now: NOW,
        sources: [
          {
            gameVersion: 'poe1',
            realm: 'international',
            account: 'Exile#1234',
            leagues: [
              { id: 'Keepers', text: 'Keepers' },
              { id: 'Standard', text: 'Standard' },
            ],
          },
          {
            gameVersion: 'poe2',
            realm: 'international',
            account: 'Exile#1234',
            leagues: [{ id: 'Dawn', text: 'Dawn of the Hunt' }],
          },
        ],
      },
    );
    const workspace = createSalesAnalyticsWorkspace(fake.host, { dayKey: utcDayKey });
    await workspace.start();

    // 預設選最近有紀錄的 Keepers（PoE1）；官方聯盟在前、已停用聯盟（Settlers）在後且僅供檢視
    expect(workspace.partition.value).toMatchObject({ gameVersion: 'poe1', league: 'Keepers' });
    expect(workspace.canSync.value).toBe(true);
    expect(workspace.leagueOptions.value).toEqual([
      { league: 'Keepers', text: 'Keepers', syncable: true, count: 1 },
      { league: 'Standard', text: 'Standard', syncable: true, count: 0 },
      { league: 'Settlers', text: 'Settlers', syncable: false, count: 1 },
    ]);

    // 切換到空的官方聯盟（Standard）：可同步，但尚未同步前顯示 0 筆
    await workspace.selectLeague('Standard');
    expect(workspace.partition.value).toMatchObject({ league: 'Standard', account: 'Exile#1234' });
    expect(workspace.records.value).toHaveLength(0);
    expect(workspace.canSync.value).toBe(true);

    // 切換到已停用聯盟（Settlers）：可檢視歷史紀錄，不能同步
    await workspace.selectLeague('Settlers');
    expect(workspace.records.value).toHaveLength(1);
    expect(workspace.canSync.value).toBe(false);

    // 切換到開著的 PoE2 分頁（尚無帳本紀錄）：仍可選到 Dawn 並準備手動同步
    await workspace.selectSource('poe2|international');
    expect(workspace.partition.value).toEqual({
      gameVersion: 'poe2',
      realm: 'international',
      league: 'Dawn',
      account: 'Exile#1234',
    });
    expect(workspace.canSync.value).toBe(true);
  });

  it('keeps existing ledger accounts when the open tab is logged out, and refreshes open sources on focus', async () => {
    const fake = createFakeSalesHost([sale({ league: 'Keepers', account: 'Exile#1234' })], {
      now: NOW,
      sources: [
        {
          gameVersion: 'poe1',
          realm: 'international',
          account: null,
          leagues: [
            { id: 'Keepers', text: 'Keepers' },
            { id: 'Standard', text: 'Standard' },
          ],
        },
      ],
    });
    const workspace = createSalesAnalyticsWorkspace(fake.host, { dayKey: utcDayKey });
    await workspace.start();

    expect(workspace.accountOptions.value).toEqual(['Exile#1234']);
    expect(workspace.partition.value?.account).toBe('Exile#1234');
    expect(workspace.canSync.value).toBe(true);

    // 切到空的 Standard（未登入分頁）會暫用 _unidentified，分頁登入並回到視窗後自動升級為帳號名稱
    await workspace.selectLeague('Standard');
    expect(workspace.partition.value?.account).toBe(UNIDENTIFIED_ACCOUNT);
    fake.state.sources = [
      {
        gameVersion: 'poe1',
        realm: 'international',
        account: 'Exile#1234',
        leagues: [
          { id: 'Keepers', text: 'Keepers' },
          { id: 'Standard', text: 'Standard' },
        ],
      },
    ];
    await workspace.refreshSources();
    expect(workspace.partition.value?.account).toBe('Exile#1234');

    // 關掉官方分頁並回到視窗：有紀錄的聯盟仍保留但變成唯讀，空的聯盟改選其他有紀錄的聯盟
    fake.state.sources = [];
    await workspace.refreshSources();
    expect(workspace.partition.value?.league).toBe('Keepers');
    expect(workspace.canSync.value).toBe(false);
  });

  it('treats historical accounts as view-only when another account is logged in on the Trade tab', async () => {
    const fake = createFakeSalesHost(
      [
        sale({ league: 'Keepers', account: 'OldAccount#1', amount: 1, daysAgo: 5 }),
        sale({ league: 'Keepers', account: 'Active#2', amount: 5, daysAgo: 1 }),
      ],
      {
        now: NOW,
        sources: [
          {
            gameVersion: 'poe1',
            realm: 'international',
            account: 'Active#2',
            leagues: [{ id: 'Keepers', text: 'Keepers' }],
          },
        ],
      },
    );
    const workspace = createSalesAnalyticsWorkspace(fake.host, { dayKey: utcDayKey });
    await workspace.start();

    expect(workspace.partition.value?.account).toBe('Active#2');
    expect(workspace.canSync.value).toBe(true);

    await workspace.selectAccount('OldAccount#1');
    expect(workspace.partition.value?.account).toBe('OldAccount#1');
    expect(workspace.canSync.value).toBe(false);
    expect(workspace.syncability.value).toEqual({
      ok: false,
      reason: 'account-mismatch',
      openAccount: 'Active#2',
    });
  });

  it('guards rapid switches and overlapping refreshSources calls against stale async completion', async () => {
    const fake = createFakeSalesHost(
      [sale({ league: 'Keepers', amount: 2 }), sale({ league: 'Standard', amount: 9 })],
      {
        now: NOW,
        sources: [
          {
            gameVersion: 'poe1',
            realm: 'international',
            account: 'Exile#1234',
            leagues: [
              { id: 'Keepers', text: 'Keepers' },
              { id: 'Standard', text: 'Standard' },
            ],
          },
        ],
      },
    );
    const origListRecords = fake.host.listRecords.bind(fake.host);
    const resolvers: Record<string, () => void> = {};
    fake.host.listRecords = (partition) =>
      new Promise((resolve) => {
        resolvers[partition.league] = () => void origListRecords(partition).then(resolve);
      });

    const workspace = createSalesAnalyticsWorkspace(fake.host, { dayKey: utcDayKey });
    const startPromise = workspace.start();
    await new Promise((r) => setTimeout(r, 0));
    resolvers.Keepers?.();
    await startPromise;

    // 切到 Standard 後馬上切回 Keepers：較慢的 Standard 完成與 finally 不得提早關閉 loading
    const pStandard = workspace.selectLeague('Standard');
    const pKeepers = workspace.selectLeague('Keepers');
    expect(workspace.isLoading.value).toBe(true);
    await new Promise((r) => setTimeout(r, 0));

    resolvers.Standard?.();
    await pStandard;
    expect(workspace.isLoading.value).toBe(true);
    expect(workspace.partition.value?.league).toBe('Keepers');

    resolvers.Keepers?.();
    await pKeepers;
    expect(workspace.isLoading.value).toBe(false);
    expect(workspace.records.value[0]?.league).toBe('Keepers');

    // 重疊的 refreshSources：舊的先送出但後回來，不得覆蓋較新的 sources
    let finishFirstSources!: (s: typeof fake.state.sources) => void;
    let callCount = 0;
    fake.host.listSyncSources = () => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise((resolve) => {
          finishFirstSources = resolve;
        });
      }
      return Promise.resolve([
        {
          gameVersion: 'poe1',
          realm: 'international',
          account: 'Exile#1234',
          leagues: [
            { id: 'Keepers', text: 'Keepers' },
            { id: 'Event', text: 'Event' },
          ],
        },
      ]);
    };

    const staleRefresh = workspace.refreshSources();
    const freshRefresh = workspace.refreshSources();
    await freshRefresh;
    finishFirstSources([]);
    await staleRefresh;

    expect(workspace.sources.value[0]?.leagues.map((l) => l.id)).toEqual(['Keepers', 'Event']);
    expect(workspace.canSync.value).toBe(true);
  });
});

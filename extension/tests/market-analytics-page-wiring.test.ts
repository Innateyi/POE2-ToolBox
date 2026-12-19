// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computed, createApp, effectScope, h, nextTick, shallowRef, type App } from 'vue';

const callMarketAnalytics = vi.fn();
vi.mock('@/utils/market-analytics/client', () => ({
  callMarketAnalytics: (...args: unknown[]) => callMarketAnalytics(...args),
}));
vi.mock('@/utils/extension-protocol', () => ({
  extensionMessaging: { onMessage: () => () => {}, sendMessage: vi.fn() },
}));
vi.mock('@/utils/extension-json-cache', () => ({
  loadExtensionJson: vi.fn(async () => ({})),
}));

import { TooltipProvider } from '@/components/ui/tooltip';
import MarketAnalyticsApp from '@/entrypoints/market-analytics/App.vue';
import { selectRekaOption } from './helpers/vue-test';
import { t } from '@/utils/i18n';

import SidebarNavRail from '@/components/sidebar/layout/SidebarNavRail.vue';
import { computeVisibleUpperCount } from '@/components/sidebar/layout/nav-rail-overflow';
import LedgerSettingsPanel from '@/components/market-analytics/LedgerSettingsPanel.vue';
import {
  useLedgerManagement,
  type LedgerHostPort,
  type LedgerManagement,
  type LedgerWorkspacePort,
} from '@/components/market-analytics/useLedgerManagement';
import { groupStoredLedger } from '@/components/market-analytics/ledger-storage';
import { ALL_ACCOUNTS } from '@/components/market-analytics/sales-workspace/ledger-picker';
import {
  partitionKeyString,
  UNIDENTIFIED_ACCOUNT,
  type SalePartition,
} from '@/utils/market-analytics/sale-record';

const MB = 1024 * 1024;

const PARTITION = {
  gameVersion: 'poe1',
  realm: 'international',
  league: 'Mercenaries',
  account: 'seller#1234',
} as const;

let app: App | undefined;
afterEach(() => {
  app?.unmount();
  app = undefined;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  callMarketAnalytics.mockReset();
});

function fakeLedger() {
  const ledger = {
    settings: shallowRef({ enabled: true, intervalMinutes: 30 as const }),
    usageBytes: shallowRef<number | null>(1024),
    updateSettings: vi.fn(),
    exportBackup: vi.fn(),
    exportLeague: vi.fn(),
    exportPartition: vi.fn(),
    importBackup: vi.fn(),
    deleteLeague: vi.fn(),
    deletePartition: vi.fn(),
    clearLedger: vi.fn(),
    stopSizes: vi.fn(),
    trackSizes: vi.fn((): (() => void) => ledger.stopSizes),
    stored: shallowRef(
      groupStoredLedger(
        [
          { ...PARTITION, count: 3, lastSoldAt: 2 },
          { ...PARTITION, account: UNIDENTIFIED_ACCOUNT, count: 1, lastSoldAt: 2 },
          { ...PARTITION, league: 'Standard', count: 4, lastSoldAt: 1 },
          { ...PARTITION, gameVersion: 'poe2' as const, league: 'Dawn', count: 2, lastSoldAt: 0 },
        ],
        {
          [partitionKeyString(PARTITION)]: 3 * MB,
          [partitionKeyString({ ...PARTITION, account: UNIDENTIFIED_ACCOUNT })]: 2048,
          [partitionKeyString({ ...PARTITION, league: 'Standard' })]: MB / 2,
        },
      ),
    ),
  };
  return ledger;
}

async function mountPanel(ledger: ReturnType<typeof fakeLedger>) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  app = createApp({
    render: () =>
      h(LedgerSettingsPanel, {
        ledger: ledger as unknown as LedgerManagement,
      }),
  });
  app.mount(container);
  await nextTick();
  return container;
}

describe('Ledger settings panel wiring', () => {
  it('clears the ledger only after the user confirms', async () => {
    const ledger = fakeLedger();
    const view = await mountPanel(ledger);
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    view.querySelector<HTMLButtonElement>('[data-ma-clear-ledger]')?.click();
    expect(ledger.clearLedger).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    view.querySelector<HTMLButtonElement>('[data-ma-clear-ledger]')?.click();
    expect(ledger.clearLedger).toHaveBeenCalledTimes(1);
  });

  it('uses browser default scrollbar on the outermost market-analytics html element', () => {
    const html = readFileSync(
      resolve(process.cwd(), 'entrypoints/market-analytics/index.html'),
      'utf8',
    );
    expect(html).toMatch(/<html\b[^>]*>/);
    const htmlTag = html.match(/<html\b[^>]*>/)?.[0] ?? '';
    expect(htmlTag).not.toContain('pxd-scrollbar');
  });
});

describe('Ledger settings stored data', () => {
  it('shows each league and account size in MB and measures sizes only while the drawer is open', async () => {
    const ledger = fakeLedger();
    const view = await mountPanel(ledger);
    expect(ledger.trackSizes).toHaveBeenCalledTimes(1);

    const amounts = [...view.querySelectorAll('[data-ma-stored-amount]')].map((node) =>
      node.textContent?.trim(),
    );
    expect(amounts).toEqual([
      '8 筆 · 3.50 MB',
      '4 筆 · 3.00 MB',
      '3 筆 · 3.00 MB',
      '1 筆 · < 0.01 MB',
      '4 筆 · 0.50 MB',
      '4 筆 · 0.50 MB',
      // 還沒量到大小的只顯示筆數
      '2 筆',
      '2 筆',
      '2 筆',
    ]);
    expect(view.textContent).toContain('本機儲存用量：< 0.01 MB');

    app?.unmount();
    app = undefined;
    expect(ledger.stopSizes).toHaveBeenCalledTimes(1);
  });

  it('lists every league and account with its record count', async () => {
    const view = await mountPanel(fakeLedger());

    const sources = [...view.querySelectorAll('[data-ma-stored-source]')];
    expect(sources.map((source) => source.querySelector('span')?.textContent?.trim())).toEqual([
      expect.stringContaining('PoE 1'),
      expect.stringContaining('PoE 2'),
    ]);
    const leagues = [...view.querySelectorAll('[data-ma-stored-league]')];
    expect(leagues.map((league) => league.textContent)).toEqual([
      expect.stringMatching(/Mercenaries.*4.*seller#1234.*3.*1/s),
      expect.stringMatching(/Standard.*4/s),
      expect.stringMatching(/Dawn.*2/s),
    ]);
  });

  it('deletes one account or a whole league only after the user confirms', async () => {
    const ledger = fakeLedger();
    const view = await mountPanel(ledger);
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    const accountButtons = view.querySelectorAll<HTMLButtonElement>('[data-ma-delete-account]');
    const leagueButtons = view.querySelectorAll<HTMLButtonElement>('[data-ma-delete-league]');

    accountButtons[1]?.click();
    expect(ledger.deletePartition).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    accountButtons[1]?.click();
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('Mercenaries'));
    expect(ledger.deletePartition).toHaveBeenCalledWith({
      ...PARTITION,
      account: UNIDENTIFIED_ACCOUNT,
    });

    leagueButtons[1]?.click();
    expect(ledger.deleteLeague).toHaveBeenCalledWith({
      gameVersion: 'poe1',
      realm: 'international',
      league: 'Standard',
    });
  });

  it('exports a single league or a single account without confirmation', async () => {
    const ledger = fakeLedger();
    const view = await mountPanel(ledger);

    view.querySelectorAll<HTMLButtonElement>('[data-ma-export-league]')[1]?.click();
    expect(ledger.exportLeague).toHaveBeenCalledWith({
      gameVersion: 'poe1',
      realm: 'international',
      league: 'Standard',
    });

    view.querySelectorAll<HTMLButtonElement>('[data-ma-export-account]')[1]?.click();
    expect(ledger.exportPartition).toHaveBeenCalledWith({
      ...PARTITION,
      account: UNIDENTIFIED_ACCOUNT,
    });
  });
});

describe('Ledger storage measurement', () => {
  function setup(partition: SalePartition = PARTITION) {
    const workspace: LedgerWorkspacePort = {
      partition: shallowRef(partition),
      syncPartition: computed(() => partition),
      partitions: shallowRef([]),
      reload: vi.fn(async () => undefined),
      refreshPartitions: vi.fn(async () => undefined),
      selectPartition: vi.fn(async () => undefined),
    };
    const host: LedgerHostPort = { toast: vi.fn(), now: () => 0, downloadText: vi.fn() };
    const scope = effectScope();
    const ledger = scope.run(() => useLedgerManagement(workspace, host))!;
    return { ledger, workspace, host, scope };
  }

  it('measures partition sizes only while the stored list is tracking them', async () => {
    const { ledger, workspace, scope } = setup();
    (workspace.partitions as { value: unknown }).value = [
      { ...PARTITION, count: 1, lastSoldAt: 0 },
    ];
    callMarketAnalytics.mockImplementation(async (cmd: string) =>
      cmd === 'partitionSizes' ? { [partitionKeyString(PARTITION)]: MB } : null,
    );
    const accountBytes = () => ledger.stored.value[0]?.leagues[0]?.accounts[0]?.bytes;
    const sizeCalls = () =>
      callMarketAnalytics.mock.calls.filter(([cmd]) => cmd === 'partitionSizes').length;

    await ledger.refreshAll();
    expect(sizeCalls()).toBe(0);

    const stop = ledger.trackSizes();
    await vi.waitFor(() => expect(sizeCalls()).toBe(1));
    await ledger.refreshAll();
    expect(sizeCalls()).toBe(2);
    expect(accountBytes()).toBe(MB);

    stop();
    stop();
    // 抽屜關掉後不留舊的大小
    expect(accountBytes()).toBeUndefined();
    await ledger.refreshAll();
    expect(sizeCalls()).toBe(2);
    scope.stop();
  });

  it('upgrades _unidentified after manual sync without switching away from another identified account', async () => {
    const unidentified = {
      gameVersion: 'poe2' as const,
      realm: 'international' as const,
      league: 'Dawn',
      account: UNIDENTIFIED_ACCOUNT,
    };
    const syncedPartition = { ...unidentified, account: 'Exile#2' };
    callMarketAnalytics.mockImplementation(async (cmd: string) => {
      if (cmd === 'syncNow') return { ok: true, partition: syncedPartition, inserted: 0 };
      if (cmd === 'status') return { count: 0, autoSync: { allowed: true, remaining: 15 } };
      return null;
    });

    const anon = setup(unidentified);
    await anon.ledger.syncNow();
    expect(callMarketAnalytics).toHaveBeenCalledWith('syncNow', {
      gameVersion: 'poe2',
      realm: 'international',
      league: 'Dawn',
    });
    expect(anon.workspace.selectPartition).toHaveBeenCalledWith(syncedPartition);
    anon.scope.stop();

    const other = setup({ ...unidentified, account: 'OldAccount#1' });
    await other.ledger.syncNow();
    expect(other.workspace.selectPartition).not.toHaveBeenCalled();
    other.scope.stop();
  });
});

describe('Market Analytics page version/league selectors and manual sync', () => {
  async function mountMarketAnalyticsPage(
    overrides: Partial<Record<string, (req: unknown) => unknown>> = {},
    ready = '[data-ma-no-records]',
  ) {
    callMarketAnalytics.mockImplementation(async (cmd: string, req?: unknown) => {
      if (cmd in overrides) return overrides[cmd]!(req);
      switch (cmd) {
        case 'listPartitions':
          return [];
        case 'listSyncSources':
          return [];
        case 'listRecords':
          return [];
        case 'status':
          return { count: 0, autoSync: { allowed: true, remaining: 15 } };
        case 'getSettings':
          return { enabled: true, intervalMinutes: 30 };
        case 'usage':
          return { bytes: 0 };
        case 'hasHistoricalPermission':
          return false;
        default:
          return null;
      }
    });
    const container = document.createElement('div');
    document.body.appendChild(container);
    app = createApp({
      render: () => h(TooltipProvider, null, () => h(MarketAnalyticsApp)),
    });
    app.mount(container);
    await vi.waitFor(() => {
      expect(container.querySelector(ready)).not.toBeNull();
    });
    return container;
  }

  it('switches versions, leagues and accounts without hitting history, and syncs only on button click', async () => {
    const view = await mountMarketAnalyticsPage({
      listPartitions: () => [
        {
          gameVersion: 'poe1',
          realm: 'international',
          league: 'Settlers',
          account: 'Exile#1',
          count: 3,
          lastSoldAt: 1_700_000_000_000,
        },
        {
          gameVersion: 'poe1',
          realm: 'international',
          league: 'Keepers',
          account: 'OldAccount#1',
          count: 2,
          lastSoldAt: 1_700_000_000_000,
        },
      ],
      listSyncSources: () => [
        {
          gameVersion: 'poe1',
          realm: 'international',
          account: 'Exile#1',
          leagues: [{ id: 'Keepers', text: 'Keepers' }],
        },
        {
          gameVersion: 'poe2',
          realm: 'international',
          account: 'Exile#2',
          leagues: [
            { id: 'Dawn', text: 'Dawn of the Hunt' },
            { id: 'Standard', text: 'Standard' },
          ],
        },
      ],
      syncNow: () => ({
        ok: true,
        partition: {
          gameVersion: 'poe2',
          realm: 'international',
          league: 'Standard',
          account: 'Exile#2',
        },
        inserted: 2,
      }),
    });

    const sourceTrigger = () => view.querySelector<HTMLButtonElement>('[data-ma-source]')!;
    const leagueTrigger = () => view.querySelector<HTMLButtonElement>('[data-ma-league]')!;
    const accountTrigger = () => view.querySelector<HTMLButtonElement>('[data-ma-account]')!;
    const syncBtn = () => view.querySelector<HTMLButtonElement>('[data-ma-sync-now]')!;

    // 預設顯示最近有紀錄的 Settlers（已停用聯盟，僅檢視）：同步鈕停用
    expect(syncBtn().disabled).toBe(true);

    // 切換到 PoE1 的官方聯盟 Keepers 與舊帳號，檢視僅檢視狀態與讀本機紀錄
    await selectRekaOption(leagueTrigger(), 'Keepers');
    await vi.waitFor(() => expect(syncBtn().disabled).toBe(false));
    await selectRekaOption(accountTrigger(), 'OldAccount#1');
    await vi.waitFor(() => expect(syncBtn().disabled).toBe(true));
    expect(syncBtn().title).toContain('Exile#1');

    // 切換到 PoE2 的 Dawn 與 Standard（尚無紀錄）：不自動打 syncNow
    await selectRekaOption(sourceTrigger(), 'poe2|international');
    await vi.waitFor(() => expect(syncBtn().disabled).toBe(false));
    await selectRekaOption(leagueTrigger(), 'Standard');
    await vi.waitFor(() =>
      expect(callMarketAnalytics).toHaveBeenCalledWith('listRecords', {
        gameVersion: 'poe2',
        realm: 'international',
        league: 'Standard',
        account: 'Exile#2',
      }),
    );
    expect(callMarketAnalytics.mock.calls.some(([cmd]) => cmd === 'syncNow')).toBe(false);

    // 手動點擊同步後才打 syncNow，並等到 toast 與按鈕恢復待機狀態
    syncBtn().click();
    await vi.waitFor(() => {
      expect(callMarketAnalytics).toHaveBeenCalledWith('syncNow', {
        gameVersion: 'poe2',
        realm: 'international',
        league: 'Standard',
      });
      expect(view.querySelector('[role="status"]')?.textContent).toContain('2');
      expect(syncBtn().disabled).toBe(false);
    });
  });

  it('views all accounts of a league together and syncs the account signed in on the tab', async () => {
    const records = (account: string, id: string) => [
      {
        gameVersion: 'poe1',
        realm: 'international',
        league: 'Keepers',
        account,
        itemId: id.repeat(64),
        soldAt: Date.now() - 60_000,
        capturedAt: Date.now() - 60_000,
        item: { name: '', typeLine: `Ring ${id}`, baseType: 'Amethyst Ring' },
        price: { amount: 1, currency: 'divine' },
      },
    ];
    const view = await mountMarketAnalyticsPage(
      {
        listPartitions: () =>
          ['Exile#1', 'Alt#2'].map((account) => ({
            gameVersion: 'poe1',
            realm: 'international',
            league: 'Keepers',
            account,
            count: 1,
            lastSoldAt: Date.now() - 60_000,
          })),
        listSyncSources: () => [
          {
            gameVersion: 'poe1',
            realm: 'international',
            account: 'Exile#1',
            leagues: [{ id: 'Keepers', text: 'Keepers' }],
          },
        ],
        listRecords: (req) => {
          const { account } = req as SalePartition;
          return account === 'Exile#1' ? records(account, 'a') : records(account, 'b');
        },
      },
      '[data-ma-sale]',
    );

    await selectRekaOption(
      view.querySelector<HTMLButtonElement>('[data-ma-account]')!,
      ALL_ACCOUNTS,
    );
    expect(view.querySelector('[data-ma-account]')?.textContent).toContain(
      t('marketAnalytics.account.all'),
    );

    await vi.waitFor(() => {
      expect(view.querySelectorAll('[data-ma-sale]')).toHaveLength(2);
    });
    expect(
      [...view.querySelectorAll('[data-ma-sale-account]')].map((el) => el.textContent),
    ).toEqual(expect.arrayContaining(['Exile#1', 'Alt#2']));
    const syncBtn = view.querySelector<HTMLButtonElement>('[data-ma-sync-now]')!;
    expect(syncBtn.disabled).toBe(false);
    expect(syncBtn.title).toContain('Exile#1');
    const accountsSent = callMarketAnalytics.mock.calls
      .filter(([cmd]) => cmd === 'listRecords' || cmd === 'status')
      .map(([, req]) => (req as SalePartition).account);
    expect(accountsSent).not.toContain(ALL_ACCOUNTS);
  });

  it('enables manual sync when the ledger is empty and an open Trade tab provides leagues', async () => {
    const view = await mountMarketAnalyticsPage({
      listSyncSources: () => [
        {
          gameVersion: 'poe2',
          realm: 'international',
          account: 'Exile#2',
          leagues: [{ id: 'Dawn', text: 'Dawn of the Hunt' }],
        },
      ],
    });

    expect(view.querySelector<HTMLButtonElement>('[data-ma-source]')?.disabled).toBe(false);
    expect(view.querySelector<HTMLButtonElement>('[data-ma-league]')?.disabled).toBe(false);
    expect(view.querySelector<HTMLButtonElement>('[data-ma-sync-now]')?.disabled).toBe(false);
    expect(callMarketAnalytics.mock.calls.some(([cmd]) => cmd === 'syncNow')).toBe(false);
  });
});

describe('SidebarNavRail Market Analytics action', () => {
  async function mountNavRail(options: {
    liveSearchEnabled: boolean;
    marketAnalyticsEnabled: boolean;
    onOpenMarketAnalytics?: () => void;
  }) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    app = createApp({
      render: () =>
        h(SidebarNavRail, {
          pageRole: 'normal',
          activeTab: 'bookmark',
          primaryActiveTab: 'connections',
          navModuleTabs: [{ id: 'bookmark', name: 'Bookmarks', icon: () => null }],
          liveSearchEnabled: options.liveSearchEnabled,
          marketAnalyticsEnabled: options.marketAnalyticsEnabled,
          pinnedItemsEnabled: true,
          onOpenMarketAnalytics: options.onOpenMarketAnalytics,
        }),
    });
    app.mount(container);
    await nextTick();
    return container;
  }

  it('shows the divider and Market Analytics button even when Live Search is disabled, and emits on click', async () => {
    const onOpen = vi.fn();
    const view = await mountNavRail({
      liveSearchEnabled: false,
      marketAnalyticsEnabled: true,
      onOpenMarketAnalytics: onOpen,
    });

    expect(view.querySelector('.nav-divider')).not.toBeNull();
    const btn = view.querySelector<HTMLButtonElement>(
      '[data-sidebar-action="open-market-analytics"]',
    );
    expect(btn).not.toBeNull();
    expect(btn?.hasAttribute('aria-pressed')).toBe(false);
    btn?.click();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('hides both the divider and Market Analytics button when all action modules are disabled', async () => {
    const view = await mountNavRail({
      liveSearchEnabled: false,
      marketAnalyticsEnabled: false,
    });

    expect(view.querySelector('.nav-divider')).toBeNull();
    expect(view.querySelector('[data-sidebar-action="open-market-analytics"]')).toBeNull();
  });
});

describe('SidebarNavRail compact height overflow popover', () => {
  it('computes visible upper items from available height and keeps fixed bottom tabs', () => {
    const base = {
      paddingY: 16,
      gap: 8,
      itemHeight: 40,
      dividerHeight: 1,
      moduleTabCount: 6,
      actionCount: 2,
      fixedTabCount: 2,
    };

    // 未量測（0）或足夠容納 10 顆鈕 + 分隔線（481 + 16 = 497）時不收進選單
    expect(computeVisibleUpperCount({ ...base, availableHeight: 0 })).toBe(8);
    expect(computeVisibleUpperCount({ ...base, availableHeight: 497 })).toBe(8);

    // 高度緊縮到放不下全部分頁與入口時，先收起外部入口，仍保留頂部分頁與底部固定分頁
    expect(computeVisibleUpperCount({ ...base, availableHeight: 440 })).toBe(6);

    // 再更矮（例如 344px = 4 + 1 + 2 = 7 顆鈕 328 + 16 padding）時，連尾端模組分頁也進選單
    expect(computeVisibleUpperCount({ ...base, availableHeight: 344 })).toBe(4);
  });

  it('moves overflowing buttons into a menu popover on short viewports and restores them when space returns', async () => {
    let navBodyHeight = 344;
    const heightSpy = vi
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute('data-sidebar-nav-body') ||
          this.className.includes('py-[var(--pxd-space-md)]')
          ? navBodyHeight
          : 0;
      });
    const styleSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation(
      () =>
        ({
          paddingTop: '8px',
          paddingBottom: '8px',
          rowGap: '8px',
          gap: '8px',
          getPropertyValue: (prop: string) => (prop === '--control-height-lg' ? '40px' : ''),
        }) as unknown as CSSStyleDeclaration,
    );

    const onSelectTab = vi.fn();
    const onOpenLiveSearch = vi.fn();
    const onOpenMarketAnalytics = vi.fn();
    const tabs = [
      { id: 'bookmark', name: 'Bookmarks', icon: () => null },
      { id: 'history', name: 'History', icon: () => null },
      { id: 'stat-group-template', name: 'Stat Groups', icon: () => null },
      { id: 'pob-build', name: 'PoB', icon: () => null },
      { id: 'pinned-items', name: 'Pinned', icon: () => null },
      { id: 'result-board', name: 'Board', icon: () => null },
    ];

    try {
      const container = document.createElement('div');
      document.body.appendChild(container);
      app = createApp({
        render: () =>
          h(SidebarNavRail, {
            pageRole: 'normal',
            activeTab: 'result-board',
            primaryActiveTab: 'connections',
            navModuleTabs: tabs,
            toolsTab: { id: 'tools', name: 'Tools', icon: () => null },
            settingsTab: { id: 'settings', name: 'Settings', icon: () => null },
            liveSearchEnabled: true,
            marketAnalyticsEnabled: true,
            pinnedItemsEnabled: true,
            sidebarPosition: 'left',
            onSelectTab,
            onOpenLiveSearch,
            onOpenMarketAnalytics,
          }),
      });
      app.mount(container);
      await nextTick();

      // 344px 只放得下前 4 個模組分頁 + 更多功能鈕 + tools + settings
      expect(
        Array.from(container.querySelectorAll('.sidebar-nav [data-sidebar-tab]')).map((el) =>
          el.getAttribute('data-sidebar-tab'),
        ),
      ).toEqual(['bookmark', 'history', 'stat-group-template', 'pob-build', 'tools', 'settings']);
      expect(container.querySelector('[data-sidebar-action="open-live-search"]')).toBeNull();
      expect(container.querySelector('[data-sidebar-action="open-market-analytics"]')).toBeNull();

      const moreBtn = container.querySelector<HTMLButtonElement>(
        '[data-sidebar-action="more-nav"]',
      );
      expect(moreBtn).not.toBeNull();
      expect(moreBtn?.hasAttribute('aria-pressed')).toBe(false);

      // 開啟選單 Popover，應包含被收起的 2 個分頁與 2 個外部入口按鈕
      const flushPopover = async () => {
        await nextTick();
        await new Promise((resolve) => setTimeout(resolve, 20));
        await nextTick();
      };
      moreBtn?.click();
      await flushPopover();
      const popover = document.body.querySelector<HTMLElement>(
        '[data-sidebar-nav-overflow-popover]',
      );
      expect(popover).not.toBeNull();
      expect(popover?.querySelector('[data-sidebar-overflow-tab="pinned-items"]')).not.toBeNull();
      const overflowBoardBtn = popover?.querySelector<HTMLButtonElement>(
        '[data-sidebar-overflow-tab="result-board"]',
      );
      expect(overflowBoardBtn?.getAttribute('aria-pressed')).toBe('true');

      // 點擊選單中的市集統計入口應觸發事件並關閉 Popover
      popover
        ?.querySelector<HTMLButtonElement>('[data-sidebar-overflow-action="open-market-analytics"]')
        ?.click();
      await flushPopover();
      expect(onOpenMarketAnalytics).toHaveBeenCalledTimes(1);
      expect(document.body.querySelector('[data-sidebar-nav-overflow-popover]')).toBeNull();

      // 再開啟選單點擊分頁也會觸發切換並關閉 Popover
      moreBtn?.click();
      await flushPopover();
      document.body
        .querySelector<HTMLButtonElement>('[data-sidebar-overflow-tab="pinned-items"]')
        ?.click();
      await flushPopover();
      expect(onSelectTab).toHaveBeenCalledWith('pinned-items');
      expect(document.body.querySelector('[data-sidebar-nav-overflow-popover]')).toBeNull();

      // 視窗拉高到足夠容納全部按鈕時，直接恢復到導覽列且移除更多鈕
      navBodyHeight = 600;
      window.dispatchEvent(new Event('resize'));
      await flushPopover();
      expect(container.querySelector('[data-sidebar-action="more-nav"]')).toBeNull();
      expect(
        container.querySelector('[data-sidebar-action="open-market-analytics"]'),
      ).not.toBeNull();
      expect(container.querySelector('[data-sidebar-tab="result-board"]')).not.toBeNull();
    } finally {
      heightSpy.mockRestore();
      styleSpy.mockRestore();
    }
  });
});

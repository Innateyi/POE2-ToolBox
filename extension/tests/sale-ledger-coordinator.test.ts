import { describe, expect, it } from 'vitest';
import { SALE_LEAGUE_CACHE_MS, UNIDENTIFIED_ACCOUNT } from '@/utils/market-analytics';
import {
  createChromeSaleLeagueCacheStore,
  createChromeSalePollScheduleStore,
} from '@/utils/market-analytics/background';
import {
  HOUR,
  T0,
  historyResponse,
  itemId,
  rateHeaders,
  saleEntry,
  setupLedger,
  tradeTab,
} from './helpers/sale-ledger-fixtures';

const partition = {
  gameVersion: 'poe1',
  realm: 'international',
  league: 'Keepers',
  account: 'Exile#1234',
} as const;

describe('SaleLedgerCoordinator ingestion', () => {
  it('archives captured sales and deduplicates them by item id', async () => {
    const { coordinator } = setupLedger();
    const first = await coordinator.ingest({
      ...partition,
      entries: [saleEntry('a'), saleEntry('b')],
    });
    const second = await coordinator.ingest({
      ...partition,
      entries: [saleEntry('b'), saleEntry('c')],
    });

    expect(first).toMatchObject({ ok: true, inserted: 2 });
    expect(second).toMatchObject({ ok: true, inserted: 1 });
    const records = await coordinator.listRecords(partition);
    expect(records.map((record) => record.itemId).sort()).toEqual([
      'a'.repeat(64),
      'b'.repeat(64),
      'c'.repeat(64),
    ]);
  });

  it('keeps game versions, realms, leagues and accounts in separate ledgers', async () => {
    const { coordinator } = setupLedger();
    await coordinator.ingest({ ...partition, entries: [saleEntry('a')] });
    await coordinator.ingest({ ...partition, gameVersion: 'poe2', entries: [saleEntry('a')] });
    await coordinator.ingest({ ...partition, realm: 'garena-tw', entries: [saleEntry('a')] });
    await coordinator.ingest({ ...partition, league: 'Standard', entries: [saleEntry('a')] });
    await coordinator.ingest({ ...partition, account: 'Alt#9', entries: [saleEntry('a')] });

    const partitions = await coordinator.listPartitions();
    expect(partitions).toHaveLength(5);
    expect(partitions.every((summary) => summary.count === 1)).toBe(true);
  });

  it('drops malformed entries and keeps the full item snapshot of valid ones', async () => {
    const { coordinator } = setupLedger();
    const item = { name: "Watcher's Eye", typeLine: 'Prismatic Jewel', explicitMods: ['+1 to x'] };
    const outcome = await coordinator.ingest({
      ...partition,
      entries: [
        saleEntry('a', { item }),
        { item_id: 'not-hex', time: new Date(T0).toISOString(), item },
        { item_id: itemId('b'), time: 'yesterday', item },
        { item_id: itemId('c'), time: new Date(T0).toISOString(), item: 'oops' },
      ],
    });

    expect(outcome).toMatchObject({ ok: true, inserted: 1 });
    const [record] = await coordinator.listRecords(partition);
    expect(record).toMatchObject({
      itemId: itemId('a'),
      soldAt: T0 - HOUR,
      capturedAt: T0,
      item,
      price: { amount: 1, currency: 'chaos' },
    });
  });

  it('files sales from an unreadable account under the unidentified bucket and merges them later', async () => {
    const { coordinator } = setupLedger();
    await coordinator.ingest({ ...partition, account: 'Exile#1234', entries: [saleEntry('a')] });
    await coordinator.ingest({
      ...partition,
      account: null,
      entries: [saleEntry('a'), saleEntry('b')],
    });
    const unidentified = { ...partition, account: UNIDENTIFIED_ACCOUNT };
    expect(await coordinator.listRecords(unidentified)).toHaveLength(2);

    const moved = await coordinator.mergeUnidentified(partition, 'Exile#1234');

    expect(moved).toBe(1);
    expect(await coordinator.listRecords(unidentified)).toHaveLength(0);
    expect((await coordinator.listRecords(partition)).map((r) => r.itemId).sort()).toEqual([
      itemId('a'),
      itemId('b'),
    ]);
  });

  it('deletes one league across accounts without touching other leagues', async () => {
    const { coordinator } = setupLedger();
    await coordinator.ingest({ ...partition, entries: [saleEntry('a'), saleEntry('b')] });
    await coordinator.ingest({ ...partition, account: null, entries: [saleEntry('c')] });
    await coordinator.ingest({ ...partition, league: 'Standard', entries: [saleEntry('a')] });

    expect(await coordinator.deleteLeague(partition)).toBe(3);
    const remaining = await coordinator.listPartitions();
    expect(remaining.map((summary) => summary.league)).toEqual(['Standard']);
  });

  it('deletes one account of a league and keeps the other accounts and leagues', async () => {
    const { coordinator, store } = setupLedger();
    await coordinator.ingest({ ...partition, entries: [saleEntry('a'), saleEntry('b')] });
    await coordinator.ingest({ ...partition, account: 'Alt#2', entries: [saleEntry('c')] });
    await coordinator.ingest({ ...partition, league: 'Standard', entries: [saleEntry('d')] });
    await store.putSyncState(partition, { lastSyncAt: 1 });
    const changes: unknown[] = [];
    coordinator.subscribe((change) => changes.push(change));

    expect(await coordinator.deletePartition(partition)).toBe(2);

    const remaining = await coordinator.listPartitions();
    expect(remaining.map((summary) => `${summary.league}|${summary.account}`).sort()).toEqual([
      'Keepers|Alt#2',
      'Standard|Exile#1234',
    ]);
    expect(await store.getSyncState(partition)).toBeUndefined();
    expect(changes).toEqual([
      {
        type: 'deleted',
        league: { gameVersion: 'poe1', realm: 'international', league: 'Keepers' },
      },
    ]);
  });

  it('clears the whole ledger across leagues, realms and game versions', async () => {
    const { coordinator } = setupLedger();
    await coordinator.ingest({ ...partition, entries: [saleEntry('a')] });
    await coordinator.ingest({ ...partition, league: 'Standard', entries: [saleEntry('b')] });
    await coordinator.ingest({ ...partition, gameVersion: 'poe2', entries: [saleEntry('c')] });
    await coordinator.ingest({ ...partition, realm: 'garena-tw', entries: [saleEntry('d')] });

    expect(await coordinator.clearLedger()).toBe(4);
    expect(await coordinator.listPartitions()).toEqual([]);
  });
});

describe('SaleLedgerCoordinator polling', () => {
  it('polls the active league once per interval through a single tab even with many tabs open', async () => {
    const { coordinator, relay, clock } = setupLedger({
      tabs: [tradeTab({ tabId: 1 }), tradeTab({ tabId: 2 }), tradeTab({ tabId: 3 })],
    });
    relay.responses.push(historyResponse([saleEntry('a')]), historyResponse([saleEntry('b')]));

    await coordinator.tick();
    await coordinator.tick();
    clock.now += 59 * 60_000;
    await coordinator.tick();
    expect(relay.calls).toEqual([{ tabId: 1, league: 'Keepers' }]);

    clock.now += 60_000;
    await coordinator.tick();
    expect(relay.calls).toHaveLength(2);
    expect(await coordinator.listRecords(partition)).toHaveLength(2);
    expect((await coordinator.getStatus(partition)).lastSyncAt).toBe(clock.now);
  });

  it('polls each game version and realm separately but skips tabs without a logged-in account', async () => {
    const { coordinator, relay } = setupLedger({
      tabs: [
        tradeTab({ tabId: 1, account: null }),
        tradeTab({ tabId: 2, gameVersion: 'poe2', league: 'Dawn' }),
        tradeTab({ tabId: 3, realm: 'garena-tw' }),
      ],
    });
    relay.responses.push(historyResponse([]), historyResponse([]));

    await coordinator.tick();

    expect(relay.calls.map((call) => call.tabId)).toEqual([2, 3]);
  });

  it('does not poll when automatic polling is turned off, and honours a custom interval', async () => {
    const off = setupLedger({
      tabs: [tradeTab()],
      settings: { enabled: false, intervalMinutes: 60 },
    });
    await off.coordinator.tick();
    expect(off.relay.calls).toHaveLength(0);

    const twoHourly = setupLedger({
      tabs: [tradeTab()],
      settings: { enabled: true, intervalMinutes: 120 },
    });
    twoHourly.relay.responses.push(historyResponse([]), historyResponse([]));
    await twoHourly.coordinator.tick();
    twoHourly.clock.now += 90 * 60_000;
    await twoHourly.coordinator.tick();
    expect(twoHourly.relay.calls).toHaveLength(1);
    twoHourly.clock.now += 30 * 60_000;
    await twoHourly.coordinator.tick();
    expect(twoHourly.relay.calls).toHaveLength(2);
  });

  it('backs off automatic polling once five or fewer requests remain in the 3-hour quota', async () => {
    const { coordinator, relay, clock } = setupLedger({ tabs: [tradeTab()] });
    relay.responses.push(historyResponse([], { headers: rateHeaders(10) }));
    await coordinator.tick();

    clock.now += 61 * 60_000;
    expect(await coordinator.tick()).toEqual([
      expect.objectContaining({ ok: false, reason: 'quota', remaining: 5 }),
    ]);
    expect(relay.calls).toHaveLength(1);

    // 3 小時後配額回補
    clock.now += 3 * HOUR;
    relay.responses.push(historyResponse([]));
    await coordinator.tick();
    expect(relay.calls).toHaveLength(2);
  });

  it('counts quota spent by the user browsing the history page', async () => {
    const { coordinator, relay } = setupLedger({ tabs: [tradeTab()] });
    await coordinator.ingest({ ...partition, entries: [], headers: rateHeaders(11) });

    await coordinator.tick();

    expect(relay.calls).toHaveLength(0);
    expect((await coordinator.getStatus(partition)).rateLimit).toMatchObject({ remaining: 4 });
  });

  it('locks out every request after HTTP 429 until the penalty ends', async () => {
    const { coordinator, relay, clock } = setupLedger({ tabs: [tradeTab()] });
    relay.responses.push(
      historyResponse([], {
        status: 429,
        headers: { ...rateHeaders(15, 3600), retryAfter: '3600' },
      }),
    );
    expect(
      await coordinator.syncNow({ gameVersion: 'poe1', realm: 'international' }),
    ).toMatchObject({
      ok: false,
      reason: 'locked',
      retryAt: T0 + HOUR,
    });

    clock.now += 31 * 60_000;
    await coordinator.tick();
    expect(
      await coordinator.syncNow({ gameVersion: 'poe1', realm: 'international' }),
    ).toMatchObject({
      ok: false,
      reason: 'locked',
    });
    expect(relay.calls).toHaveLength(1);
  });

  it('keeps the 429 lockout when the logged-in account cannot be read', async () => {
    const { coordinator, relay } = setupLedger({ tabs: [tradeTab({ account: null })] });
    relay.responses.push(
      historyResponse([], {
        status: 429,
        headers: { ...rateHeaders(15, 3600), retryAfter: '3600' },
        account: null,
      }),
    );
    await coordinator.syncNow({ gameVersion: 'poe1', realm: 'international' });

    expect(
      await coordinator.syncNow({ gameVersion: 'poe1', realm: 'international' }),
    ).toMatchObject({ ok: false, reason: 'locked', retryAt: T0 + HOUR });
    expect(relay.calls).toHaveLength(1);
  });

  it('lets a manual sync use every request left in the 3-hour quota', async () => {
    const { coordinator, relay } = setupLedger({ tabs: [tradeTab()] });
    await coordinator.ingest({ ...partition, entries: [], headers: rateHeaders(12) });
    relay.responses.push(historyResponse([saleEntry('a')], { headers: rateHeaders(13) }));

    const outcome = await coordinator.syncNow({ gameVersion: 'poe1', realm: 'international' });

    expect(outcome).toMatchObject({ ok: true, inserted: 1, rateLimit: { remaining: 2 } });
    relay.responses.push(historyResponse([], { headers: rateHeaders(14) }));
    relay.responses.push(historyResponse([], { headers: rateHeaders(15) }));
    await coordinator.syncNow({ gameVersion: 'poe1', realm: 'international' });
    expect(
      await coordinator.syncNow({ gameVersion: 'poe1', realm: 'international' }),
    ).toMatchObject({ ok: true, rateLimit: { remaining: 0 } });
    expect(
      await coordinator.syncNow({ gameVersion: 'poe1', realm: 'international' }),
    ).toMatchObject({
      ok: false,
      reason: 'quota',
      remaining: 0,
      retryAt: T0 + 3 * HOUR,
    });
    expect(relay.calls).toHaveLength(3);
  });

  it('holds a manual sync while the per-minute limit is full, then lets it through', async () => {
    const { coordinator, relay, clock } = setupLedger({ tabs: [tradeTab()] });
    await coordinator.ingest({ ...partition, entries: [], headers: rateHeaders(5, 0, 5, 5) });

    expect(
      await coordinator.syncNow({ gameVersion: 'poe1', realm: 'international' }),
    ).toMatchObject({ ok: false, reason: 'throttled', retryAt: T0 + 60_000, remaining: 10 });
    expect(relay.calls).toHaveLength(0);

    clock.now += 60_000;
    relay.responses.push(historyResponse([], { headers: rateHeaders(6, 0, 1, 6) }));
    expect(
      await coordinator.syncNow({ gameVersion: 'poe1', realm: 'international' }),
    ).toMatchObject({ ok: true });
  });

  it('holds a manual sync while the 10-minute limit is full', async () => {
    const { coordinator, relay } = setupLedger({ tabs: [tradeTab()] });
    await coordinator.ingest({ ...partition, entries: [], headers: rateHeaders(10, 0, 2, 10) });

    expect(
      await coordinator.syncNow({ gameVersion: 'poe1', realm: 'international' }),
    ).toMatchObject({ ok: false, reason: 'throttled', retryAt: T0 + 600_000 });
    expect(relay.calls).toHaveLength(0);
  });

  it('keeps one request of each short limit free from automatic polling', async () => {
    const { coordinator, relay } = setupLedger({ tabs: [tradeTab()] });
    await coordinator.ingest({ ...partition, entries: [], headers: rateHeaders(9, 0, 1, 9) });

    expect((await coordinator.getStatus(partition)).autoSync).toEqual({
      allowed: false,
      reason: 'throttled',
      retryAt: T0 + 600_000,
      remaining: 6,
    });
    relay.responses.push(historyResponse([], { headers: rateHeaders(10, 0, 2, 10) }));
    expect(
      await coordinator.syncNow({ gameVersion: 'poe1', realm: 'international' }),
    ).toMatchObject({ ok: true });
  });

  it('sends one request at a time per account, even from PoE 1 and PoE 2 tabs', async () => {
    const { coordinator, relay } = setupLedger({
      tabs: [tradeTab({ tabId: 1 }), tradeTab({ tabId: 2, gameVersion: 'poe2', league: 'Dawn' })],
    });
    relay.responses.push(historyResponse([], { headers: rateHeaders(5, 0, 5) }));

    const outcomes = await Promise.all([
      coordinator.syncNow({ gameVersion: 'poe1', realm: 'international' }),
      coordinator.syncNow({ gameVersion: 'poe2', realm: 'international' }),
    ]);

    expect(outcomes.map((outcome) => (outcome.ok ? 'ok' : outcome.reason))).toEqual(['ok', 'busy']);
    expect(relay.calls).toHaveLength(1);
  });

  it('reports a missing Trade tab instead of failing a manual sync', async () => {
    const { coordinator } = setupLedger({ tabs: [tradeTab({ realm: 'garena-tw' })] });
    expect(await coordinator.syncNow({ gameVersion: 'poe1', realm: 'international' })).toEqual({
      ok: false,
      reason: 'no-tab',
    });
  });

  it('does not poll early when a Trade tab switches leagues inside the polling interval', async () => {
    const { coordinator, relay, clock } = setupLedger({
      tabs: [tradeTab({ tabId: 1, league: 'Keepers' })],
    });
    relay.responses.push(historyResponse([saleEntry('a')]), historyResponse([saleEntry('b')]));

    await coordinator.tick();
    expect(relay.calls).toEqual([{ tabId: 1, league: 'Keepers' }]);

    // 分頁切換到另一個從未同步過的聯盟，未滿設定間隔前不應立刻打 history
    relay.tabs[0] = tradeTab({ tabId: 1, league: 'Standard' });
    clock.now += 20 * 60_000;
    await coordinator.tick();
    expect(relay.calls).toHaveLength(1);

    clock.now += 40 * 60_000;
    await coordinator.tick();
    expect(relay.calls).toEqual([
      { tabId: 1, league: 'Keepers' },
      { tabId: 1, league: 'Standard' },
    ]);
  });

  it('treats passive history captures (including league switches) as poll cooldown', async () => {
    const { coordinator, relay, clock } = setupLedger({
      tabs: [tradeTab({ tabId: 1, league: 'Standard' })],
    });
    relay.responses.push(historyResponse([]));

    // 使用者在官網 history 頁切換聯盟觸發被動擷取
    await coordinator.ingest({
      ...partition,
      league: 'Standard',
      entries: [],
      headers: rateHeaders(1),
    });

    clock.now += 30 * 60_000;
    await coordinator.tick();
    expect(relay.calls).toHaveLength(0);

    clock.now += 30 * 60_000;
    await coordinator.tick();
    expect(relay.calls).toEqual([{ tabId: 1, league: 'Standard' }]);
  });
});

describe('SaleLedgerCoordinator sync sources and league cache', () => {
  it('picks a logged-in tab per version/realm and caches official leagues across calls', async () => {
    const { coordinator, relay, clock } = setupLedger({
      tabs: [
        tradeTab({ tabId: 1, gameVersion: 'poe1', account: null }),
        tradeTab({ tabId: 2, gameVersion: 'poe1', account: 'Exile#1234' }),
        tradeTab({ tabId: 3, gameVersion: 'poe2', league: 'Dawn', account: 'Exile#2' }),
      ],
      leagues: {
        'poe1|international': [
          { id: 'Keepers', text: 'Keepers' },
          { id: 'Standard', text: 'Standard' },
        ],
        'poe2|international': [{ id: 'Dawn', text: 'Dawn of the Hunt' }],
      },
    });

    const first = await coordinator.listSyncSources();
    expect(first).toEqual([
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
        account: 'Exile#2',
        leagues: [{ id: 'Dawn', text: 'Dawn of the Hunt' }],
      },
    ]);
    expect(relay.leagueCalls.map((call) => call.tabId)).toEqual([2, 3]);

    // 快取時間內再次查詢不會重打聯盟 API
    clock.now += SALE_LEAGUE_CACHE_MS - 1000;
    await coordinator.listSyncSources();
    expect(relay.leagueCalls).toHaveLength(2);

    // 超過快取時間後才重新抓取
    clock.now += 1000;
    await coordinator.listSyncSources();
    expect(relay.leagueCalls).toHaveLength(4);
  });

  it('falls back to expired cache or sibling tab leagues when fetching official leagues fails', async () => {
    let fail = false;
    const { coordinator, relay, clock } = setupLedger({
      tabs: [tradeTab({ tabId: 1, league: undefined }), tradeTab({ tabId: 2, league: 'Keepers' })],
      fetchLeagues: async () => {
        if (fail) throw new Error('network down');
        return [
          { id: 'Keepers', text: 'Keepers' },
          { id: 'Standard', text: 'Standard' },
        ];
      },
    });

    // 優先選帶 league 的已登入分頁，快取過期後若抓取失敗仍保留先前抓到的官方清單
    const initial = await coordinator.listSyncSources();
    expect(initial[0]?.leagues).toEqual([
      { id: 'Keepers', text: 'Keepers' },
      { id: 'Standard', text: 'Standard' },
    ]);
    expect(relay.leagueCalls.map((call) => call.tabId)).toEqual([2]);

    fail = true;
    clock.now += SALE_LEAGUE_CACHE_MS + 1;
    const stale = await coordinator.listSyncSources();
    expect(stale[0]?.leagues).toEqual([
      { id: 'Keepers', text: 'Keepers' },
      { id: 'Standard', text: 'Standard' },
    ]);
    expect(relay.leagueCalls).toHaveLength(2);
  });

  it('collects leagues from sibling tabs when no league cache exists and fetch fails', async () => {
    const { coordinator } = setupLedger({
      tabs: [
        tradeTab({ tabId: 1, league: undefined }),
        tradeTab({ tabId: 2, league: 'Keepers' }),
        tradeTab({ tabId: 3, league: 'Standard' }),
      ],
      fetchLeagues: async () => {
        throw new Error('network down');
      },
    });

    const fallback = await coordinator.listSyncSources();
    expect(fallback[0]?.leagues).toEqual([
      { id: 'Keepers', text: 'Keepers' },
      { id: 'Standard', text: 'Standard' },
    ]);
  });

  it('persists poll schedule and league cache without concurrent write loss', async () => {
    let data: Record<string, unknown> = {};
    const area = {
      get: async (keys: string[]) => {
        await Promise.resolve();
        return Object.fromEntries(keys.map((key) => [key, data[key]]));
      },
      set: async (items: Record<string, unknown>) => {
        await Promise.resolve();
        data = { ...data, ...items };
      },
    };
    const schedule = createChromeSalePollScheduleStore(area);
    const cache = createChromeSaleLeagueCacheStore(area);

    await Promise.all([
      schedule.set('poe1|international', 1000),
      schedule.set('poe2|international', 2000),
      cache.set('poe1|international', {
        at: 1000,
        leagues: [{ id: 'Keepers', text: 'Keepers' }],
      }),
      cache.set('poe2|international', {
        at: 2000,
        leagues: [{ id: 'Dawn', text: 'Dawn' }],
      }),
    ]);

    expect(await schedule.get('poe1|international')).toBe(1000);
    expect(await schedule.get('poe2|international')).toBe(2000);
    expect(await cache.get('poe1|international')).toEqual({
      at: 1000,
      leagues: [{ id: 'Keepers', text: 'Keepers' }],
    });
    expect(await cache.get('poe2|international')).toEqual({
      at: 2000,
      leagues: [{ id: 'Dawn', text: 'Dawn' }],
    });
  });

  it('prefers a logged-in tab over an earlier logged-out tab in the same league on syncNow', async () => {
    const { coordinator, relay } = setupLedger({
      tabs: [
        tradeTab({ tabId: 1, gameVersion: 'poe2', league: 'Dawn', account: null }),
        tradeTab({ tabId: 2, gameVersion: 'poe2', league: 'Dawn', account: 'Exile#1234' }),
      ],
    });
    relay.responses.push(historyResponse([], { account: 'Exile#1234' }));

    const outcome = await coordinator.syncNow({
      gameVersion: 'poe2',
      realm: 'international',
      league: 'Dawn',
    });

    expect(outcome.ok).toBe(true);
    expect(relay.calls).toEqual([{ tabId: 2, league: 'Dawn' }]);
  });
});

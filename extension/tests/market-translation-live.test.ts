import { describe, expect, it, vi } from 'vitest';
import {
  createMarketTranslationLiveService,
  type MarketLiveHttpClient,
} from '@/utils/market-translation-live';
import {
  MARKET_LIVE_ERROR_COOLDOWN_MS,
  MARKET_LIVE_TTL_MS,
  createMarketLiveCache,
  type MarketLiveCacheStorage,
} from '@/utils/market-live-cache';

function buildStatsResponse(
  count = 510,
  label = '偽屬性',
  options: { prefix?: string; dupCount?: number; extraGroups?: unknown[] } = {},
) {
  const prefix = options.prefix ?? '詞綴';
  const dupCount = options.dupCount ?? 2;
  const entries = [
    { id: 'pseudo.pseudo_total_life', text: '+# 最大生命', type: 'pseudo' },
    {
      id: 'pseudo.pseudo_searing_implicit_tier',
      text: '灼烙總督固定詞綴階級',
      type: 'pseudo',
      option: { options: [{ id: 1, text: '低階' }] },
    },
  ];
  const explicitEntries = Array.from({ length: dupCount }, (_, i) => ({
    id: 'explicit.stat_dup',
    text: i === 0 ? '魔法怪物增加 #%' : `增加 #% 地圖中魔法怪物數量 (${i})`,
    type: 'explicit',
  }));
  for (let i = 0; i < count; i += 1) {
    explicitEntries.push({ id: `explicit.stat_${i}`, text: `${prefix} ${i}`, type: 'explicit' });
  }
  return {
    result: [
      { id: 'pseudo', label, entries },
      { id: 'explicit', label: '隨機屬性', entries: explicitEntries },
      ...(options.extraGroups ?? []),
    ],
  };
}

function buildEnglishStatsResponse(count = 510) {
  const entries = [
    { id: 'pseudo.pseudo_total_life', text: '+# to maximum Life', type: 'pseudo' },
    {
      id: 'pseudo.pseudo_searing_implicit_tier',
      text: 'Searing Exarch Implicit Modifier Tier',
      type: 'pseudo',
      option: { options: [{ id: 1, text: 'Lesser' }] },
    },
  ];
  const explicitEntries = [
    { id: 'explicit.stat_dup', text: '#% increased Magic Monsters', type: 'explicit' },
    { id: 'explicit.stat_dup', text: '#% increased Magic Monsters in Area', type: 'explicit' },
  ];
  for (let i = 0; i < count; i += 1) {
    explicitEntries.push({ id: `explicit.stat_${i}`, text: `Mod ${i}`, type: 'explicit' });
  }
  return {
    result: [
      { id: 'pseudo', label: 'Pseudo', entries },
      { id: 'explicit', label: 'Explicit', entries: explicitEntries },
    ],
  };
}

function buildEnglishFiltersResponse() {
  const filters = Array.from({ length: 10 }, (_, i) => ({ id: `field_${i}`, text: `Field ${i}` }));
  return {
    result: [
      {
        id: 'type_filters',
        title: 'Type Filters',
        filters: [
          {
            id: 'sale_type',
            text: 'Sale Type',
            option: { options: [{ id: null, text: 'Buyout' }] },
          },
          ...filters,
        ],
      },
    ],
  };
}

function buildStaticResponse() {
  const entries = Array.from({ length: 20 }, (_, i) => ({ id: `curr_${i}`, text: `通貨 ${i}` }));
  return {
    result: [
      { id: 'Currency', label: '通貨', entries: [{ id: 'sep', text: '分隔標題' }, ...entries] },
      { id: 'Fragments', label: '碎片', entries: [{ id: 'frag', text: '碎片' }] },
      { id: 'Cards', label: '命運卡', entries: [{ id: 'card', text: '命運卡' }] },
    ],
  };
}

function buildFiltersResponse(options: { fieldPrefix?: string; groupTitle?: string } = {}) {
  const fieldPrefix = options.fieldPrefix ?? '欄位';
  const groupTitle = options.groupTitle ?? '類別過濾';
  const filters = Array.from({ length: 10 }, (_, i) => ({
    id: `field_${i}`,
    text: `${fieldPrefix} ${i}`,
  }));
  return {
    result: [
      {
        id: 'type_filters',
        title: groupTitle,
        filters: [
          {
            id: 'sale_type',
            text: '販售類型',
            option: { options: [{ id: null, text: '直購價' }] },
          },
          ...filters,
        ],
      },
    ],
  };
}

function buildItemsResponse() {
  return {
    result: [
      {
        id: 'map',
        entries: [
          {
            type: 'Crit1HShadowPhysSpell',
            text: '傭兵委任狀（刃法師）',
            disc: 'mercenary_warrant',
          },
          {
            type: '金光戒指',
            name: '貪慾之記',
            text: '貪慾之記 金光戒指 (舊版)',
            disc: 'legacy',
          },
          {
            type: '靈體投擲',
            text: '靈體投擲：特拉圖斯',
            disc: 'alt_x',
          },
        ],
      },
    ],
  };
}

function buildEnglishItemsResponse() {
  return {
    result: [
      {
        id: 'map',
        entries: [
          {
            type: 'Crit1HShadowPhysSpell',
            text: 'Mercenary Warrant (Bladecaster)',
            disc: 'mercenary_warrant',
          },
          {
            type: 'Gold Ring',
            name: 'Andvarius',
            text: 'Andvarius Gold Ring (Legacy)',
            disc: 'legacy',
          },
          {
            type: 'Spectral Throw',
            text: 'Spectral Throw of Trarthus',
            disc: 'alt_x',
          },
        ],
      },
    ],
  };
}

function createMemoryStorage(initial: Record<string, unknown> = {}) {
  const store: Record<string, unknown> = { ...initial };
  const storage: MarketLiveCacheStorage = {
    get: vi.fn(async (keys) => {
      const result: Record<string, unknown> = {};
      for (const k of keys) {
        if (k in store) result[k] = store[k];
      }
      return result;
    }),
    set: vi.fn(async (items) => {
      Object.assign(store, items);
    }),
    remove: vi.fn(async (keys) => {
      for (const k of keys) {
        delete store[k];
      }
    }),
  };
  return { store, storage };
}

function okResponse(body: unknown): Pick<Response, 'ok' | 'status' | 'text' | 'json'> {
  return {
    ok: true,
    status: 200,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    json: async () => body,
  };
}

function failResponse(status = 503): Pick<Response, 'ok' | 'status' | 'text' | 'json'> {
  return {
    ok: false,
    status,
    text: async () => '',
    json: async () => ({}),
  };
}

function createTwHttp(overrides: Partial<Record<string, unknown>> = {}) {
  const defaults: Record<string, unknown> = {
    'https://pathofexile.tw/api/trade/data/stats': buildStatsResponse(),
    'https://pathofexile.tw/api/trade/data/static': buildStaticResponse(),
    'https://pathofexile.tw/api/trade/data/filters': buildFiltersResponse(),
    'https://pathofexile.tw/api/trade/data/items': buildItemsResponse(),
    'https://www.pathofexile.com/api/trade/data/stats': buildEnglishStatsResponse(),
    'https://www.pathofexile.com/api/trade/data/filters': buildEnglishFiltersResponse(),
    'https://www.pathofexile.com/api/trade/data/items': buildEnglishItemsResponse(),
  };
  const responses = { ...defaults, ...overrides };
  return vi.fn<MarketLiveHttpClient>(async (url) => {
    if (url in responses) return okResponse(responses[url]);
    throw new Error(`unexpected ${url}`);
  });
}

describe('createMarketTranslationLiveService', () => {
  it('只向各服 data API 刷新，不再抓取已凍結的官方 translate.js 介面字典', async () => {
    const { store, storage } = createMemoryStorage();
    const cache = createMarketLiveCache({ storage, now: () => 1_000_000 });
    const http = createTwHttp();

    const outcome = await createMarketTranslationLiveService({ cache, http }).refresh({
      version: 'poe1',
      locale: 'zh-TW',
    });

    expect(outcome.ok && outcome.sources).not.toContain('ui');
    const urls = http.mock.calls.map(([u]) => u);
    expect(urls).toHaveLength(7);
    expect(urls.every((u) => u.includes('/api/trade/data/'))).toBe(true);
    expect(store).not.toHaveProperty('poexd_market_live_ui_zh-TW');
  });

  it('解析並依國際服英文對齊 stats：保留同次數重複 id 與選項、略過次數不符或單服 id、拒絕退回英文回應', async () => {
    // 1) 同次數重複 id 與選項、非中文群組標題仍通過，且 static 略過 sep 分隔列
    const baseCache = createMarketLiveCache({
      storage: createMemoryStorage().storage,
      now: () => 1_000_000,
    });
    await createMarketTranslationLiveService({
      cache: baseCache,
      http: createTwHttp({
        'https://pathofexile.tw/api/trade/data/stats': buildStatsResponse(510, 'Pseudo'),
      }),
    }).refresh({ version: 'poe1', locale: 'zh-TW' });
    const baseData = (await baseCache.readData('poe1', 'zh-TW')).entry;
    expect(baseData?.stats?.stats['pseudo.pseudo_total_life']).toBe('+# 最大生命');
    expect(baseData?.stats?.stats['explicit.stat_dup']).toEqual([
      '魔法怪物增加 #%',
      '增加 #% 地圖中魔法怪物數量 (1)',
    ]);
    expect(baseData?.stats?.options['pseudo.pseudo_searing_implicit_tier']).toEqual({
      '1': '低階',
    });
    expect(baseData?.static?.entries.Currency.curr_0).toBe('通貨 0');
    expect(baseData?.static?.entries.Currency.sep).toBeUndefined();

    // 2) 重複 id 次數不同 (1 vs 2) 與不存在於國際服的 id 皆略過
    const mismatchCache = createMarketLiveCache({
      storage: createMemoryStorage().storage,
      now: () => 1_000_000,
    });
    await createMarketTranslationLiveService({
      cache: mismatchCache,
      http: createTwHttp({
        'https://pathofexile.tw/api/trade/data/stats': buildStatsResponse(510, '偽屬性', {
          dupCount: 1,
          extraGroups: [
            { id: 'extra', label: '額外', entries: [{ id: 'realm.only', text: '僅此服存在' }] },
          ],
        }),
      }),
    }).refresh({ version: 'poe1', locale: 'zh-TW' });
    const mismatchStats = (await mismatchCache.readData('poe1', 'zh-TW')).entry?.stats?.stats;
    expect(mismatchStats?.['explicit.stat_dup']).toBeUndefined();
    expect(mismatchStats?.['realm.only']).toBeUndefined();
    expect(mismatchStats?.['pseudo.pseudo_total_life']).toBe('+# 最大生命');

    // 3) 與英文完全相同超過 50% 或純英文 stats 整份拒絕
    for (const badStats of [
      buildStatsResponse(510, 'Pseudo', { prefix: 'Mod' }),
      {
        result: [
          {
            id: 'pseudo',
            label: 'Pseudo',
            entries: Array.from({ length: 500 }, (_, i) => ({ id: `p${i}`, text: `Stat ${i}` })),
          },
        ],
      },
    ]) {
      const badCache = createMarketLiveCache({
        storage: createMemoryStorage().storage,
        now: () => 1_000_000,
      });
      const res = await createMarketTranslationLiveService({
        cache: badCache,
        http: createTwHttp({ 'https://pathofexile.tw/api/trade/data/stats': badStats }),
      }).refresh({ version: 'poe1', locale: 'zh-TW' });
      expect(res.ok && res.sources).not.toContain('stats');
      expect((await badCache.readData('poe1', 'zh-TW')).entry?.stats).toBeUndefined();
    }
  });

  it('解析 filters 並拒絕純英文或超過半數與英文相同的回應', async () => {
    const validCache = createMarketLiveCache({
      storage: createMemoryStorage().storage,
      now: () => 1_000_000,
    });
    await createMarketTranslationLiveService({
      cache: validCache,
      http: createTwHttp(),
    }).refresh({ version: 'poe1', locale: 'zh-TW' });
    const filters = (await validCache.readData('poe1', 'zh-TW')).entry?.filters;
    expect(filters?.groups.type_filters).toBe('類別過濾');
    expect(filters?.options.sale_type).toEqual({ priced: '直購價' });

    const pureEnglishFilters = {
      result: [
        {
          id: 'type_filters',
          title: 'Type Filters',
          filters: Array.from({ length: 10 }, (_, i) => ({ id: `field_${i}`, text: `Field ${i}` })),
        },
      ],
    };
    const mostlyEnglishFilters = buildFiltersResponse({
      fieldPrefix: 'Field',
      groupTitle: '類別過濾',
    });

    for (const badFilters of [pureEnglishFilters, mostlyEnglishFilters]) {
      const badCache = createMarketLiveCache({
        storage: createMemoryStorage().storage,
        now: () => 1_000_000,
      });
      const res = await createMarketTranslationLiveService({
        cache: badCache,
        http: createTwHttp({ 'https://pathofexile.tw/api/trade/data/filters': badFilters }),
      }).refresh({ version: 'poe1', locale: 'zh-TW' });
      expect(res.ok && res.sources).not.toContain('filters');
      expect((await badCache.readData('poe1', 'zh-TW')).entry?.filters).toBeUndefined();
    }
  });

  it('依英文比對 items 的 disc 群組與已翻譯後綴，拒絕退回英文的項目與後綴', async () => {
    // 1) 完整 items：保留跨服代碼 discEntries 與 legacy 後綴
    const fullCache = createMarketLiveCache({
      storage: createMemoryStorage().storage,
      now: () => 1_000_000,
    });
    await createMarketTranslationLiveService({
      cache: fullCache,
      http: createTwHttp(),
    }).refresh({ version: 'poe1', locale: 'zh-TW' });
    expect((await fullCache.readData('poe1', 'zh-TW')).entry?.tradeItems).toEqual({
      discEntries: { mercenary_warrant: { Crit1HShadowPhysSpell: '傭兵委任狀（刃法師）' } },
      discSuffixes: { legacy: ' (舊版)' },
    });

    // 2) PoE 2 僅有 legacy 後綴而無跨服代碼 discEntries，且過濾退回英文的 alt_x 後綴
    const suffixOnlyCache = createMarketLiveCache({
      storage: createMemoryStorage().storage,
      now: () => 1_000_000,
    });
    await createMarketTranslationLiveService({
      cache: suffixOnlyCache,
      http: createTwHttp({
        'https://pathofexile.tw/api/trade/data/items': {
          result: [
            {
              id: 'accessory',
              entries: [
                {
                  type: '金光戒指',
                  name: '貪慾之記',
                  text: '貪慾之記 金光戒指 (舊版)',
                  disc: 'legacy',
                },
                {
                  type: '寶石',
                  name: '技能',
                  text: '技能 寶石 (Alternate)',
                  disc: 'alt_x',
                },
              ],
            },
          ],
        },
      }),
    }).refresh({ version: 'poe1', locale: 'zh-TW' });
    expect((await suffixOnlyCache.readData('poe1', 'zh-TW')).entry?.tradeItems).toEqual({
      discEntries: {},
      discSuffixes: { legacy: ' (舊版)' },
    });

    // 3) 目標網域退回英文（純英文或 legacy 後綴退回英文）時拒絕更新 items
    for (const badItems of [
      buildEnglishItemsResponse(),
      {
        result: [
          {
            id: 'map',
            entries: [
              {
                type: '金光戒指',
                name: '貪慾之記',
                text: '貪慾之記 金光戒指 (Legacy)',
                disc: 'legacy',
              },
            ],
          },
        ],
      },
    ]) {
      const badCache = createMarketLiveCache({
        storage: createMemoryStorage().storage,
        now: () => 1_000_000,
      });
      const res = await createMarketTranslationLiveService({
        cache: badCache,
        http: createTwHttp({ 'https://pathofexile.tw/api/trade/data/items': badItems }),
      }).refresh({ version: 'poe1', locale: 'zh-TW' });
      expect(res.ok && res.sources).not.toContain('items');
      expect((await badCache.readData('poe1', 'zh-TW')).entry?.tradeItems).toBeUndefined();
    }
  });

  it('英文資料另存獨立槽位：頁面啟動讀的 data 快取不含英文欄位，英文槽位延遲可讀', async () => {
    const { storage } = createMemoryStorage();
    const cache = createMarketLiveCache({ storage, now: () => 1_000_000 });
    const service = createMarketTranslationLiveService({ cache, http: createTwHttp() });

    await service.refresh({ version: 'poe1', locale: 'zh-TW' });

    const dataRead = await cache.readData('poe1', 'zh-TW');
    expect(dataRead.isLegacy).toBe(false);
    expect(dataRead.fresh).toBe(true);
    expect(dataRead.entry?.stats).toBeDefined();
    expect(dataRead.entry?.enStats).toBeUndefined();
    expect(dataRead.entry?.enFields).toBeUndefined();
    expect(dataRead.entry?.enItems).toBeUndefined();

    const enData = await cache.readEnglish('poe1', 'zh-TW', dataRead.entry);
    expect(enData?.stats?.['pseudo.pseudo_total_life']).toBe('+# to maximum Life');
    expect(enData?.fields?.sale_type).toBe('Sale Type');
  });

  it('舊格式快取在 TTL 內也會拆開存放，不重抓官方 API 且保留英文資料', async () => {
    const nowMs = 1_000_000;
    // 先透過服務產出一份完整快取，再將其合併回舊版單筆格式
    const seedMem = createMemoryStorage();
    const seedCache = createMarketLiveCache({ storage: seedMem.storage, now: () => nowMs });
    await createMarketTranslationLiveService({
      cache: seedCache,
      http: createTwHttp(),
    }).refresh({ version: 'poe1', locale: 'zh-TW' });

    const englishSlot = seedMem.store['poexd_market_live_en_poe1_zh-TW'] as Record<string, unknown>;
    const legacyMem = createMemoryStorage({
      'poexd_market_live_data_poe1_zh-TW': {
        ...(seedMem.store['poexd_market_live_data_poe1_zh-TW'] as Record<string, unknown>),
        enStats: englishSlot.enStats,
        enFields: englishSlot.enFields,
        enItems: englishSlot.enItems,
      },
    });
    const cache = createMarketLiveCache({ storage: legacyMem.storage, now: () => nowMs + 1000 });
    const http = createTwHttp();

    const outcome = await createMarketTranslationLiveService({ cache, http }).refresh({
      version: 'poe1',
      locale: 'zh-TW',
    });

    expect(outcome).toEqual({ ok: true, updated: false, sources: [] });
    expect(http).not.toHaveBeenCalled();

    const afterData = await cache.readData('poe1', 'zh-TW');
    expect(afterData.isLegacy).toBe(false);
    expect(afterData.fresh).toBe(true);
    expect(await cache.readEnglish('poe1', 'zh-TW', afterData.entry)).toEqual({
      stats: englishSlot.enStats,
      fields: englishSlot.enFields,
    });
  });

  it('data 仍新鮮時也會移除舊版留下的介面字典槽位，且不發任何請求', async () => {
    const nowMs = 1_000_000;
    const seedMem = createMemoryStorage();
    const seedCache = createMarketLiveCache({ storage: seedMem.storage, now: () => nowMs });
    await createMarketTranslationLiveService({
      cache: seedCache,
      http: createTwHttp(),
    }).refresh({ version: 'poe1', locale: 'zh-TW' });

    const legacyMem = createMemoryStorage({
      ...seedMem.store,
      'poexd_market_live_ui_zh-TW': {
        schemaVersion: 1,
        locale: 'zh-TW',
        updatedAt: nowMs,
        strings: { 'Search Listed Items': '搜尋道具' },
      },
    });
    const cache = createMarketLiveCache({ storage: legacyMem.storage, now: () => nowMs + 1000 });
    const http = createTwHttp();

    const outcome = await createMarketTranslationLiveService({ cache, http }).refresh({
      version: 'poe1',
      locale: 'zh-TW',
    });

    expect(outcome).toEqual({ ok: true, updated: false, sources: [] });
    expect(http).not.toHaveBeenCalled();
    expect(legacyMem.store).not.toHaveProperty('poexd_market_live_ui_zh-TW');
    expect((await cache.readData('poe1', 'zh-TW')).fresh).toBe(true);
  });

  it('只重抓在地化端點時沿用既有英文快取對齊，英文快取保持不變', async () => {
    let nowMs = 1_000_000;
    const { storage } = createMemoryStorage();
    const cache = createMarketLiveCache({ storage, now: () => nowMs });
    const http = createTwHttp();
    const service = createMarketTranslationLiveService({ cache, http });

    await service.refresh({ version: 'poe1', locale: 'zh-TW' });
    const beforeEn = await cache.readEnglish('poe1', 'zh-TW');

    // 英文端點全部失敗：重抓的 stats 仍用既有英文快取對齊
    http.mockImplementation(async (url) => {
      if (url.startsWith('https://www.pathofexile.com/')) throw new Error('down');
      return createTwHttp()(url);
    });
    nowMs += MARKET_LIVE_TTL_MS + 1000;
    const outcome = await service.refresh({ version: 'poe1', locale: 'zh-TW', force: true });

    expect(outcome).toMatchObject({ ok: true, updated: true });
    expect(outcome.ok && outcome.sources).toContain('stats');
    expect(await cache.readEnglish('poe1', 'zh-TW')).toEqual(beforeEn);
  });

  it('抓取台服官方 API 並寫入快取，TTL 內不重抓、過期後重抓', async () => {
    let nowMs = 1_000_000;
    const { storage } = createMemoryStorage();
    const cache = createMarketLiveCache({ storage, now: () => nowMs });
    const http = createTwHttp();
    const service = createMarketTranslationLiveService({ cache, http });

    const first = await service.refresh({ version: 'poe1', locale: 'zh-TW' });
    expect(first).toEqual({
      ok: true,
      updated: true,
      sources: ['stats', 'static', 'filters', 'items', 'enStats', 'enFilters', 'enItems'],
    });
    expect((await cache.readData('poe1', 'zh-TW')).entry?.filters?.groups.type_filters).toBe(
      '類別過濾',
    );

    // TTL 內不再發請求
    http.mockClear();
    nowMs += MARKET_LIVE_TTL_MS - 1000;
    const second = await service.refresh({ version: 'poe1', locale: 'zh-TW' });
    expect(second).toEqual({ ok: true, updated: false, sources: [] });
    expect(http).not.toHaveBeenCalled();

    // 超過 TTL 重新抓取
    nowMs += 2000;
    await service.refresh({ version: 'poe1', locale: 'zh-TW' });
    expect(http).toHaveBeenCalled();
  });

  it('簡中 PoE 2 向 poe.game.qq.com 的 trade2 data API 刷新，並合併並發請求', async () => {
    const { storage } = createMemoryStorage();
    const cache = createMarketLiveCache({ storage, now: () => 5_000_000 });
    const http = vi.fn<MarketLiveHttpClient>(async (url) => {
      if (url === 'https://poe.game.qq.com/api/trade2/data/stats')
        return okResponse(buildStatsResponse());
      if (url === 'https://poe.game.qq.com/api/trade2/data/static')
        return okResponse(buildStaticResponse());
      if (url === 'https://poe.game.qq.com/api/trade2/data/filters')
        return okResponse(buildFiltersResponse());
      if (url === 'https://poe.game.qq.com/api/trade2/data/items')
        return okResponse(buildItemsResponse());
      if (url === 'https://www.pathofexile.com/api/trade2/data/stats')
        return okResponse(buildEnglishStatsResponse());
      if (url === 'https://www.pathofexile.com/api/trade2/data/filters')
        return okResponse(buildEnglishFiltersResponse());
      if (url === 'https://www.pathofexile.com/api/trade2/data/items')
        return okResponse(buildEnglishItemsResponse());
      throw new Error(`unexpected ${url}`);
    });
    const service = createMarketTranslationLiveService({ cache, http });

    const [a, b] = await Promise.all([
      service.refresh({ version: 'poe2', locale: 'zh-CN' }),
      service.refresh({ version: 'poe2', locale: 'zh-CN' }),
    ]);
    expect(a).toEqual(b);
    expect(a).toMatchObject({ ok: true, updated: true });
    expect(http.mock.calls.filter(([u]) => u.includes('/api/trade2/data/stats'))).toHaveLength(2);
  });

  it('全部端點失敗時進入冷卻期不再重複請求', async () => {
    let nowMs = 10_000_000;
    const { storage } = createMemoryStorage();
    const cache = createMarketLiveCache({ storage, now: () => nowMs });
    const http = vi.fn<MarketLiveHttpClient>(async () => failResponse(503));
    const service = createMarketTranslationLiveService({ cache, http });

    const failed = await service.refresh({ version: 'poe1', locale: 'zh-TW' });
    expect(failed.ok).toBe(false);

    http.mockClear();
    nowMs += MARKET_LIVE_ERROR_COOLDOWN_MS - 1000;
    const cooled = await service.refresh({ version: 'poe1', locale: 'zh-TW' });
    expect(cooled).toEqual({ ok: true, updated: false, sources: [] });
    expect(http).not.toHaveBeenCalled();
  });

  it('部分端點失敗時只冷卻失敗端點並在冷卻後單獨重試，不凍結 6 小時也不重抓已成功端點', async () => {
    let nowMs = 20_000_000;
    let failStatic = true;
    const { storage } = createMemoryStorage();
    const cache = createMarketLiveCache({ storage, now: () => nowMs });
    const baseHttp = createTwHttp();
    const http = vi.fn<MarketLiveHttpClient>(async (url, init) => {
      if (url === 'https://pathofexile.tw/api/trade/data/static' && failStatic) {
        return failResponse(503);
      }
      return baseHttp(url, init);
    });
    const service = createMarketTranslationLiveService({ cache, http });

    const first = await service.refresh({ version: 'poe1', locale: 'zh-TW' });
    expect(first).toEqual({
      ok: true,
      updated: true,
      sources: ['stats', 'filters', 'items', 'enStats', 'enFilters', 'enItems'],
    });

    // 冷卻期內不應重複發請求
    http.mockClear();
    nowMs += MARKET_LIVE_ERROR_COOLDOWN_MS - 1000;
    const withinCooldown = await service.refresh({ version: 'poe1', locale: 'zh-TW' });
    expect(withinCooldown).toEqual({ ok: true, updated: false, sources: [] });
    expect(http).not.toHaveBeenCalled();

    // 冷卻過後只單獨補抓之前失敗的 static
    failStatic = false;
    nowMs += 2000;
    const retry = await service.refresh({ version: 'poe1', locale: 'zh-TW' });
    expect(retry).toEqual({ ok: true, updated: true, sources: ['static'] });
    expect(http.mock.calls.map(([u]) => u)).toEqual([
      'https://pathofexile.tw/api/trade/data/static',
    ]);

    // 之後 6 小時內不再重抓任何端點
    http.mockClear();
    nowMs += MARKET_LIVE_TTL_MS - MARKET_LIVE_ERROR_COOLDOWN_MS - 5000;
    const settled = await service.refresh({ version: 'poe1', locale: 'zh-TW' });
    expect(settled).toEqual({ ok: true, updated: false, sources: [] });
    expect(http).not.toHaveBeenCalled();
  });

  it('補抓到 enStats 時會一併修剪既有尚未對齊的 stats 快取', async () => {
    let nowMs = 30_000_000;
    let failEnStats = true;
    const { storage } = createMemoryStorage();
    const cache = createMarketLiveCache({ storage, now: () => nowMs });
    const baseHttp = createTwHttp({
      'https://pathofexile.tw/api/trade/data/stats': buildStatsResponse(510, '偽屬性', {
        dupCount: 1,
        extraGroups: [
          { id: 'extra', label: '額外', entries: [{ id: 'realm.only', text: '僅此服存在' }] },
        ],
      }),
    });
    const http = vi.fn<MarketLiveHttpClient>(async (url, init) => {
      if (url === 'https://www.pathofexile.com/api/trade/data/stats' && failEnStats) {
        return failResponse(503);
      }
      return baseHttp(url, init);
    });
    const service = createMarketTranslationLiveService({ cache, http });

    // 第一次抓取時 enStats 失敗，stats 先保留未對齊條目
    await service.refresh({ version: 'poe1', locale: 'zh-TW' });
    expect((await cache.readData('poe1', 'zh-TW')).entry?.stats?.stats['realm.only']).toBe(
      '僅此服存在',
    );

    // 冷卻過後補抓 enStats，既有 stats 自動修剪掉不對齊與單服條目
    failEnStats = false;
    nowMs += MARKET_LIVE_ERROR_COOLDOWN_MS + 1000;
    const retry = await service.refresh({ version: 'poe1', locale: 'zh-TW' });
    expect(retry).toEqual({ ok: true, updated: true, sources: ['enStats'] });
    const prunedStats = (await cache.readData('poe1', 'zh-TW')).entry?.stats?.stats;
    expect(prunedStats?.['realm.only']).toBeUndefined();
    expect(prunedStats?.['explicit.stat_dup']).toBeUndefined();
    expect(prunedStats?.['pseudo.pseudo_total_life']).toBe('+# 最大生命');
  });
});

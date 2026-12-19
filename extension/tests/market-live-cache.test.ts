import { describe, expect, it, vi } from 'vitest';
import {
  MARKET_LIVE_ERROR_COOLDOWN_MS,
  MARKET_LIVE_TTL_MS,
  createMarketLiveCache,
  type MarketLiveCacheStorage,
} from '@/utils/market-live-cache';

function createMemoryStorage(initial: Record<string, unknown> = {}) {
  const store: Record<string, unknown> = { ...initial };
  const get = vi.fn(async (keys: string[]) => {
    const result: Record<string, unknown> = {};
    for (const key of keys) {
      if (key in store) result[key] = store[key];
    }
    return result;
  });
  const set = vi.fn(async (items: Record<string, unknown>) => {
    Object.assign(store, items);
  });
  const remove = vi.fn(async (keys: string[]) => {
    for (const key of keys) {
      delete store[key];
    }
  });
  const storage: MarketLiveCacheStorage = { get, set, remove };
  return { store, storage, get, set, remove };
}

describe('MarketLiveCache', () => {
  it('讀取 Data 快取只讀自己的槽位，並正確回報 6 小時 TTL 新鮮度', async () => {
    let nowMs = 1_000_000;
    const { storage, get } = createMemoryStorage();
    const cache = createMarketLiveCache({ storage, now: () => nowMs });

    await cache.writeRefresh('poe1', 'zh-TW', {
      data: {
        stats: {
          labels: { explicit: '隨機屬性' },
          stats: { 'explicit.stat_1': '增加 #% 生命' },
          options: {},
        },
        enStats: { 'explicit.stat_1': '#% increased Life' },
      },
    });

    get.mockClear();
    const dataRead = await cache.readData('poe1', 'zh-TW');
    expect(dataRead.fresh).toBe(true);
    expect(dataRead.isLegacy).toBe(false);
    expect(dataRead.needsRefresh).toBe(false);
    expect(dataRead.entry?.stats?.stats['explicit.stat_1']).toBe('增加 #% 生命');
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(['poexd_market_live_data_poe1_zh-TW']);

    // 超過 6 小時 TTL 後標記為過期並需要刷新
    nowMs += MARKET_LIVE_TTL_MS;
    const staleData = await cache.readData('poe1', 'zh-TW');
    expect(staleData.fresh).toBe(false);
    expect(staleData.needsRefresh).toBe(true);
  });

  it('延遲讀取英文快取：優先讀取獨立英文槽位，缺少時退回舊格式合併資料欄位', async () => {
    const nowMs = 2_000_000;
    const { storage, get } = createMemoryStorage({
      poexd_market_live_data_poe2_zh_TW_unused: {},
      'poexd_market_live_data_poe2_zh-TW': {
        schemaVersion: 1,
        version: 'poe2',
        locale: 'zh-TW',
        updatedAt: nowMs - 1000,
        enStats: { 'explicit.stat_legacy': 'Legacy Stat' },
        enFields: { ilvl: 'Legacy Item Level' },
      },
    });
    const cache = createMarketLiveCache({ storage, now: () => nowMs });

    // 1) 只有舊格式合併快取時，readData 標記 isLegacy 且 readEnglish 可退回舊欄位
    const legacyRead = await cache.readData('poe2', 'zh-TW');
    expect(legacyRead.fresh).toBe(true);
    expect(legacyRead.isLegacy).toBe(true);
    expect(legacyRead.needsRefresh).toBe(true);

    get.mockClear();
    const fromLegacyWithFallback = await cache.readEnglish('poe2', 'zh-TW', legacyRead.entry);
    expect(fromLegacyWithFallback).toEqual({
      stats: { 'explicit.stat_legacy': 'Legacy Stat' },
      fields: { ilvl: 'Legacy Item Level' },
    });
    // 傳入既有 dataRead.entry 時只讀英文槽位，不重讀 data 槽位
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(['poexd_market_live_en_poe2_zh-TW']);

    // 獨立呼叫 readEnglish（未傳入 fallback）時，英文槽位缺失會自動退回讀 data 槽位
    expect(await cache.readEnglish('poe2', 'zh-TW')).toEqual({
      stats: { 'explicit.stat_legacy': 'Legacy Stat' },
      fields: { ilvl: 'Legacy Item Level' },
    });

    // 2) 英文槽位存在時優先於舊格式欄位（逐欄合併）
    await storage.set!({
      'poexd_market_live_en_poe2_zh-TW': {
        schemaVersion: 1,
        version: 'poe2',
        locale: 'zh-TW',
        enStats: { 'explicit.stat_new': 'New Stat' },
      },
    });
    expect(await cache.readEnglish('poe2', 'zh-TW', legacyRead.entry)).toEqual({
      stats: { 'explicit.stat_new': 'New Stat' },
      fields: { ilvl: 'Legacy Item Level' },
    });
  });

  it('拒絕損壞或 schemaVersion／語系／版本不符的快取資料', async () => {
    const nowMs = 3_000_000;
    const { storage } = createMemoryStorage({
      'poexd_market_live_data_poe1_zh-TW': {
        schemaVersion: 1,
        version: 'poe2',
        locale: 'zh-TW',
        updatedAt: nowMs,
      },
      'poexd_market_live_en_poe1_zh-TW': {
        schemaVersion: 1,
        version: 'poe1',
        locale: 'zh-CN',
        enStats: { a: 'A' },
      },
    });
    const cache = createMarketLiveCache({ storage, now: () => nowMs });

    expect(await cache.readData('poe1', 'zh-TW')).toEqual({
      entry: null,
      fresh: false,
      isLegacy: false,
      needsRefresh: true,
    });
    expect(await cache.readEnglish('poe1', 'zh-TW')).toBeUndefined();
  });

  it('偵測舊格式合併快取並能拆成 data 與英文兩筆槽位而不重抓', async () => {
    const nowMs = 4_000_000;
    const { store, storage } = createMemoryStorage({
      'poexd_market_live_data_poe1_zh-TW': {
        schemaVersion: 1,
        version: 'poe1',
        locale: 'zh-TW',
        updatedAt: nowMs - 1000,
        stats: { labels: {}, stats: { s1: '詞綴' }, options: {} },
        static: { labels: {}, entries: {} },
        filters: { groups: {}, fields: {}, options: {} },
        tradeItems: { discEntries: {}, discSuffixes: {} },
        enStats: { s1: 'Stat' },
        enFields: { f1: 'Field' },
        enItems: { byDisc: {} },
      },
    });
    const cache = createMarketLiveCache({ storage, now: () => nowMs });

    const state = await cache.readRefreshState('poe1', 'zh-TW');
    expect(state.sourcesToFetch).toEqual([]);
    expect(state.isLegacyData).toBe(true);

    await cache.writeRefresh('poe1', 'zh-TW', { previous: state, migrateLegacy: true });

    expect(store['poexd_market_live_data_poe1_zh-TW']).not.toHaveProperty('enStats');
    expect(store['poexd_market_live_data_poe1_zh-TW']).not.toHaveProperty('enFields');
    expect(store['poexd_market_live_data_poe1_zh-TW']).not.toHaveProperty('enItems');
    expect(store['poexd_market_live_en_poe1_zh-TW']).toMatchObject({
      schemaVersion: 1,
      version: 'poe1',
      locale: 'zh-TW',
      enStats: { s1: 'Stat' },
      enFields: { f1: 'Field' },
      enItems: { byDisc: {} },
    });

    const after = await cache.readData('poe1', 'zh-TW');
    expect(after.fresh).toBe(true);
    expect(after.isLegacy).toBe(false);
    expect(after.needsRefresh).toBe(false);
  });

  it('只清舊槽位或拆分舊格式而沒有抓取時，保留仍在冷卻中的錯誤紀錄', async () => {
    const nowMs = 4_200_000;
    const errorRecord = { failedAt: nowMs - 1000, failedSources: ['static'] };
    const { store, storage } = createMemoryStorage({
      'poexd_market_live_ui_zh-TW': {
        schemaVersion: 1,
        locale: 'zh-TW',
        updatedAt: 1,
        strings: {},
      },
      'poexd_market_live_error_poe1_zh-TW': errorRecord,
    });
    const cache = createMarketLiveCache({ storage, now: () => nowMs });

    const state = await cache.readRefreshState('poe1', 'zh-TW');
    expect(state.hasErrorRecord).toBe(true);
    await cache.writeRefresh('poe1', 'zh-TW', { previous: state, migrateLegacy: false });

    expect(store).not.toHaveProperty('poexd_market_live_ui_zh-TW');
    expect(store['poexd_market_live_error_poe1_zh-TW']).toEqual(errorRecord);
    expect((await cache.readRefreshState('poe1', 'zh-TW')).sourcesToFetch).not.toContain('static');
  });

  it('回報並在下次寫入時移除舊版的介面字典槽位，且不再排入 ui 來源', async () => {
    const nowMs = 4_500_000;
    const { store, storage } = createMemoryStorage({
      'poexd_market_live_ui_zh-TW': {
        schemaVersion: 1,
        locale: 'zh-TW',
        updatedAt: nowMs - 1000,
        strings: { Any: '任何' },
      },
      // 舊版留下、仍在冷卻中的 ui 失敗紀錄不影響資料來源排程
      'poexd_market_live_error_poe1_zh-TW': { failedAt: nowMs - 1000, failedSources: ['ui'] },
    });
    const cache = createMarketLiveCache({ storage, now: () => nowMs });

    const state = await cache.readRefreshState('poe1', 'zh-TW');
    expect(state.hasLegacyUi).toBe(true);
    expect(state.sourcesToFetch).not.toContain('ui');
    expect(state.sourcesToFetch).toHaveLength(7);

    await cache.writeRefresh('poe1', 'zh-TW', { previous: state });
    expect(store).not.toHaveProperty('poexd_market_live_ui_zh-TW');

    const after = await cache.readRefreshState('poe1', 'zh-TW');
    expect(after.hasLegacyUi).toBe(false);
  });

  it('追蹤 5 分鐘逐來源錯誤冷卻，force 模式可略過冷卻與 TTL，成功後清除錯誤紀錄', async () => {
    let nowMs = 5_000_000;
    const { storage } = createMemoryStorage();
    const cache = createMarketLiveCache({ storage, now: () => nowMs });

    const initial = await cache.readRefreshState('poe1', 'zh-TW');
    expect(initial.sourcesToFetch).toEqual([
      'stats',
      'static',
      'filters',
      'items',
      'enStats',
      'enFilters',
      'enItems',
    ]);

    // 寫入除 static 外全部成功，static 失敗進入 5 分鐘冷卻
    await cache.writeRefresh('poe1', 'zh-TW', {
      previous: initial,
      data: {
        stats: { labels: {}, stats: { s1: '詞綴' }, options: {} },
        filters: { groups: {}, fields: {}, options: {} },
        tradeItems: { discEntries: {}, discSuffixes: {} },
        enStats: { s1: 'Stat' },
        enFields: {},
        enItems: { byDisc: {} },
      },
      updatedDataSources: ['stats', 'filters', 'items', 'enStats', 'enFilters', 'enItems'],
      failedSources: ['static'],
    });

    // 缺少 static 時整體 data updatedAt 為 0（即使時鐘小於 TTL 仍判定為不新鮮），冷卻期內不重抓 static
    const partialData = await cache.readData('poe1', 'zh-TW');
    expect(partialData.fresh).toBe(false);
    expect(partialData.needsRefresh).toBe(true);

    nowMs += MARKET_LIVE_ERROR_COOLDOWN_MS - 1000;
    const duringCooldown = await cache.readRefreshState('poe1', 'zh-TW');
    expect(duringCooldown.sourcesToFetch).toEqual([]);
    expect(duringCooldown.hasErrorRecord).toBe(true);

    // force 模式忽略冷卻與 TTL
    const forced = await cache.readRefreshState('poe1', 'zh-TW', { force: true });
    expect(forced.sourcesToFetch).toHaveLength(7);

    // 冷卻期滿後只補抓 static
    nowMs += 2000;
    const afterCooldown = await cache.readRefreshState('poe1', 'zh-TW');
    expect(afterCooldown.sourcesToFetch).toEqual(['static']);

    // static 成功後清除錯誤紀錄，所有來源皆新鮮
    await cache.writeRefresh('poe1', 'zh-TW', {
      previous: afterCooldown,
      data: {
        ...afterCooldown.data,
        static: { labels: { Currency: '通貨' }, entries: {} },
      },
      updatedDataSources: ['static'],
      failedSources: [],
    });
    const settled = await cache.readRefreshState('poe1', 'zh-TW');
    expect(settled.sourcesToFetch).toEqual([]);
    expect((await cache.readData('poe1', 'zh-TW')).fresh).toBe(true);
  });

  it('以即時快取覆蓋打包 Trade 字典同 id 條目，並保留未被覆蓋的打包內容', async () => {
    const { storage } = createMemoryStorage();
    const cache = createMarketLiveCache({ storage, now: () => 1_000_000 });

    await cache.writeRefresh('poe1', 'zh-TW', {
      data: {
        filters: {
          groups: { type_filters: '新群組', map_filters: '地圖篩選' },
          fields: { map_bonus: '輿圖掉落' },
          options: { category: { weapon: '新武器' } },
          tips: { ar: '新護甲提示', map_iir: '物品稀有度增加' },
        },
        tradeItems: {
          discEntries: { mercenary_warrant: { Crit1HShadowPhysSpell: '傭兵委任狀（刃法師）' } },
          discSuffixes: { legacy: ' (舊版)' },
        },
      },
    });
    const { entry } = await cache.readData('poe1', 'zh-TW');
    const merged = cache.mergeTradeDictionary(
      {
        filters: {
          groups: { type_filters: '舊群組', keep_group: '保留群組' },
          fields: { category: '舊欄位' },
          options: { category: { weapon: '武器', gem: '寶石' } },
          tips: { ar: '舊護甲提示', block: '包含基礎值和區域詞綴' },
        },
        items: { 'gold ring': '金光戒指' },
        tradeItems: {
          discEntries: {
            mercenary_warrant: { Crit1HShadowPhysSpell: '舊委任狀' },
            chart: { AbyssalPlain: '深淵平原星圖' },
          },
          discSuffixes: { legacy: ' (舊版)' },
        },
      },
      entry,
    );

    expect(merged.filters?.groups).toEqual({
      type_filters: '新群組',
      keep_group: '保留群組',
      map_filters: '地圖篩選',
    });
    expect(merged.filters?.options.category).toEqual({ weapon: '新武器', gem: '寶石' });
    expect(merged.filters?.tips).toEqual({
      ar: '新護甲提示',
      block: '包含基礎值和區域詞綴',
      map_iir: '物品稀有度增加',
    });
    expect(merged.items).toEqual({ 'gold ring': '金光戒指' });
    expect(merged.tradeItems?.discEntries).toEqual({
      mercenary_warrant: { Crit1HShadowPhysSpell: '傭兵委任狀（刃法師）' },
      chart: { AbyssalPlain: '深淵平原星圖' },
    });
  });

  it('依 (version, locale) 比對 data 槽位變更鍵，並能透過 clearAll() 清除所有快取且不動其他偏好', async () => {
    const { store, storage, remove } = createMemoryStorage({
      unrelatedUserPref: 'keep-me',
      // 舊版擴充留下的介面字典槽位也要一併清掉
      'poexd_market_live_ui_zh-CN': {
        schemaVersion: 1,
        locale: 'zh-CN',
        updatedAt: 1,
        strings: {},
      },
    });
    const cache = createMarketLiveCache({ storage, now: () => 1_000_000 });

    await cache.writeRefresh('poe1', 'zh-TW', {
      data: {
        stats: { labels: {}, stats: { s1: '詞綴' }, options: {} },
        enStats: { s1: 'Stat' },
      },
      failedSources: ['static'],
    });
    await cache.writeRefresh('poe2', 'zh-CN', {
      data: {
        stats: { labels: {}, stats: { s1: '词缀' }, options: {} },
      },
    });

    expect(cache.matchesDataChange(['poexd_market_live_data_poe1_zh-TW'], 'poe1', 'zh-TW')).toBe(
      true,
    );
    expect(cache.matchesDataChange(['poexd_market_live_data_poe2_zh-TW'], 'poe1', 'zh-TW')).toBe(
      false,
    );
    expect(cache.matchesDataChange(['poexd_market_live_data_poe1_zh-CN'], 'poe1', 'zh-TW')).toBe(
      false,
    );
    expect(cache.matchesDataChange(['unrelatedUserPref'], 'poe1', 'zh-TW')).toBe(false);

    await cache.clearAll();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(store).toEqual({ unrelatedUserPref: 'keep-me' });
  });
});

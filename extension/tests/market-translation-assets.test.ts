import { describe, expect, it, vi } from 'vitest';
import { publishedLines } from './helpers/game-data-fixtures';
import {
  loadMarketTradeDictionary,
  loadPobbinGameDataBundle,
  loadResultTranslatorData,
  parseMarketUiAsset,
} from '@/utils/market-translation-assets';

const ASSETS: Record<string, unknown> = {
  'json/poe2/locales/zh-TW/trade-stats.json': {
    schemaVersion: 1,
    gameVersion: 'poe2',
    locale: 'zh-TW',
    labels: { explicit: '隨機屬性' },
    stats: { 'explicit.stat_1': '增加#%能力值需求' },
    options: {},
  },
  'json/poe2/locales/zh-TW/trade-static.json': {
    schemaVersion: 1,
    gameVersion: 'poe2',
    locale: 'zh-TW',
    labels: { Currency: '通貨' },
    entries: { Currency: { wisdom: '知識卷軸' } },
  },
  'json/poe2/locales/zh-TW/trade-filters.json': {
    groups: { type_filters: '類別過濾' },
    fields: { category: '道具分類' },
    options: { category: { weapon: '武器' } },
  },
  'json/poe2/locales/en/items.json': {
    patch: '0.5.5.8',
    items: ['Gold Ring', 'Andvarius', ''],
  },
  'json/poe2/locales/zh-TW/items.json': {
    patch: '0.5.5.8',
    items: ['金光戒指', '貪慾之記', ''],
  },
  'json/poe2/locales/zh-TW/trade-items.json': {
    schemaVersion: 1,
    gameVersion: 'poe2',
    locale: 'zh-TW',
    discEntries: { mercenary_warrant: { Crit1HShadowPhysSpell: '傭兵委任狀（刃法師）' } },
    discSuffixes: { legacy: ' (舊版)' },
  },
};

const loader = (assets: Record<string, unknown>) =>
  vi.fn(async (path: string) => {
    if (!(path in assets)) throw new Error(`404 ${path}`);
    return assets[path];
  });

describe('loadMarketTradeDictionary', () => {
  it('載入四類分片並組成字典；物品以英文名（小寫）對應譯名', async () => {
    const dictionary = await loadMarketTradeDictionary(loader(ASSETS), {
      version: 'poe2',
      locale: 'zh-TW',
    });
    expect(dictionary.stats?.stats['explicit.stat_1']).toBe('增加#%能力值需求');
    expect(dictionary.stats?.labels.explicit).toBe('隨機屬性');
    expect(dictionary.static?.entries.Currency.wisdom).toBe('知識卷軸');
    expect(dictionary.filters?.groups.type_filters).toBe('類別過濾');
    expect(dictionary.items).toEqual({
      'gold ring': '金光戒指',
      andvarius: '貪慾之記',
    });
    expect(dictionary.tradeItems).toEqual({
      discEntries: { mercenary_warrant: { Crit1HShadowPhysSpell: '傭兵委任狀（刃法師）' } },
      discSuffixes: { legacy: ' (舊版)' },
    });
  });

  it('單一分片失敗或格式不符時只略過那一類，其他照常翻譯', async () => {
    const assets = {
      ...ASSETS,
      'json/poe2/locales/zh-TW/trade-stats.json': {
        schemaVersion: 1,
        locale: 'zh-CN',
        stats: {},
      },
      'json/poe2/locales/zh-TW/trade-items.json': { schemaVersion: 1, locale: 'zh-CN' },
      'json/poe2/locales/zh-TW/items.json': { items: ['金光戒指'] },
    };
    delete (assets as Record<string, unknown>)['json/poe2/locales/zh-TW/trade-static.json'];
    const dictionary = await loadMarketTradeDictionary(loader(assets), {
      version: 'poe2',
      locale: 'zh-TW',
    });
    expect(dictionary.stats).toBeUndefined();
    expect(dictionary.static).toBeUndefined();
    expect(dictionary.tradeItems).toBeUndefined();
    // 物品分片長度與英文不同：索引對不齊，不採用
    expect(dictionary.items).toBeUndefined();
    expect(dictionary.filters?.fields.category).toBe('道具分類');
  });

  it('trade-filters.json 含有效 tips 時予以保留，格式異常時安全忽略', async () => {
    const withTips = await loadMarketTradeDictionary(
      loader({
        ...ASSETS,
        'json/poe2/locales/zh-TW/trade-filters.json': {
          groups: { equipment_filters: '裝備篩選器' },
          fields: { ar: '護甲' },
          options: {},
          tips: { ar: '包含基礎值、區域詞綴和最大品質' },
        },
      }),
      { version: 'poe2', locale: 'zh-TW' },
    );
    expect(withTips.filters?.tips).toEqual({ ar: '包含基礎值、區域詞綴和最大品質' });

    const withBadTips = await loadMarketTradeDictionary(
      loader({
        ...ASSETS,
        'json/poe2/locales/zh-TW/trade-filters.json': {
          groups: { equipment_filters: '裝備篩選器' },
          fields: { ar: '護甲' },
          options: {},
          tips: { ar: 123 },
        },
      }),
      { version: 'poe2', locale: 'zh-TW' },
    );
    expect(withBadTips.filters?.fields.ar).toBe('護甲');
    expect(withBadTips.filters?.tips).toBeUndefined();
  });
});

describe('loadResultTranslatorData', () => {
  const MOD_LINES = publishedLines(
    { 'zh-TW': { '1': [['{0:d}% increased Spirit', '增加 {0:d}% 精魂']] } },
    '0.5.5.8',
  );
  const RESULT_ASSETS: Record<string, unknown> = {
    'json/poe2/locales/en/mod-lines.json': MOD_LINES.en,
    'json/poe2/locales/zh-TW/mod-lines.json': MOD_LINES['zh-TW'],
    'json/poe2/locales/en/trade-stats.json': {
      schemaVersion: 1,
      locale: 'en',
      labels: {},
      stats: { 'explicit.stat_1': '#% increased Spirit' },
      options: {},
    },
    'json/poe2/locales/en/trade-filters.json': {
      groups: {},
      fields: { ilvl: 'Item Level', quality: 'Item Quality' },
    },
    'json/poe2/locales/zh-TW/result-labels.json': {
      schemaVersion: 1,
      patch: '0.5.5.8',
      locale: 'zh-TW',
      labels: { 'Item Level': '物品等級（遊戲）', Quarterstaff: '細杖' },
      templates: [['Lasts {0} Seconds', '持續 {0} 秒']],
      names: {
        first: { Velessa: '維勒莎' },
        suffix: { ', the Bardiyan-Born': '．巴迪亞家族子嗣' },
      },
    },
  };
  const dictionary = {
    stats: {
      labels: {},
      stats: { 'explicit.stat_1': '增加 #% 精魂' },
      options: {},
    },
    filters: {
      groups: {},
      fields: { ilvl: '物品等級', quality: '物品品質' },
      options: {},
    },
    items: { 'gold ring': '金光戒指' },
  };

  it('組合遊戲寫法變體、市集寫法備援、物品名與屬性標籤（介面字典優先）', async () => {
    const data = await loadResultTranslatorData(loader(RESULT_ASSETS), {
      version: 'poe2',
      locale: 'zh-TW',
      dictionary,
      ui: { 'Item Level': '道具等級', Requires: '需求' },
    });
    expect(data.modLines['1']).toEqual([['{0:d}% increased Spirit', '增加 {0:d}% 精魂']]);
    expect(data.tradeStats?.en['explicit.stat_1']).toBe('#% increased Spirit');
    expect(data.tradeStats?.localized['explicit.stat_1']).toBe('增加 #% 精魂');
    expect(data.items).toEqual({ 'gold ring': '金光戒指' });
    // 遊戲資料表的標籤優先序最低：介面字典 > 篩選器欄位名稱 > 遊戲標籤
    expect(data.labels).toEqual({
      'Item Level': '道具等級',
      'Item Quality': '物品品質',
      Quarterstaff: '細杖',
      Requires: '需求',
    });
    expect(data.templates).toEqual([['Lasts {0} Seconds', '持續 {0} 秒']]);
    expect(data.names?.first.Velessa).toBe('維勒莎');
    expect(data.locale).toBe('zh-TW');
  });

  it('解析 result-labels.json 的 affixes 與 rareNames：鍵名轉小寫、略過無效值、空表或畸形回傳 undefined', async () => {
    const withMaps = {
      ...RESULT_ASSETS,
      'json/poe2/locales/zh-TW/result-labels.json': {
        ...(RESULT_ASSETS['json/poe2/locales/zh-TW/result-labels.json'] as Record<string, unknown>),
        affixes: {
          prefix: { "Rhex's": '雛鳥的', Empty: '', Bad: 123 },
          suffix: { 'Of The Troll': '食人之' },
        },
        rareNames: {
          prefix: { Storm: '暴風' },
          suffix: { Nail: '寶戒', Bad: null },
        },
      },
    };
    const parsed = await loadResultTranslatorData(loader(withMaps), {
      version: 'poe2',
      locale: 'zh-TW',
      dictionary,
      ui: {},
    });
    expect(parsed.affixes).toEqual({
      prefix: { "rhex's": '雛鳥的' },
      suffix: { 'of the troll': '食人之' },
    });
    expect(parsed.rareNames).toEqual({
      prefix: { storm: '暴風' },
      suffix: { nail: '寶戒' },
    });

    const malformed = {
      ...RESULT_ASSETS,
      'json/poe2/locales/zh-TW/result-labels.json': {
        ...(RESULT_ASSETS['json/poe2/locales/zh-TW/result-labels.json'] as Record<string, unknown>),
        affixes: { prefix: {}, suffix: { Bad: '' } },
        rareNames: 'invalid',
      },
    };
    const fallback = await loadResultTranslatorData(loader(malformed), {
      version: 'poe2',
      locale: 'zh-TW',
      dictionary,
      ui: {},
    });
    expect(fallback.affixes).toBeUndefined();
    expect(fallback.rareNames).toBeUndefined();
  });

  it('以 liveEn 覆蓋或補齊即時官方英文詞綴與篩選欄位', async () => {
    const data = await loadResultTranslatorData(loader(RESULT_ASSETS), {
      version: 'poe2',
      locale: 'zh-TW',
      dictionary: {
        ...dictionary,
        stats: {
          labels: {},
          stats: {
            'explicit.stat_1': '增加 #% 精魂',
            'explicit.stat_330': '新 3.30 詞綴',
          },
          options: {},
        },
        filters: {
          groups: {},
          fields: { ilvl: '物品等級', map_bonus: '輿圖掉落' },
          options: {},
        },
      },
      ui: {},
      liveEn: {
        stats: { 'explicit.stat_330': 'New 3.30 stat' },
        fields: { map_bonus: 'Atlas Drops' },
      },
    });
    expect(data.tradeStats?.en['explicit.stat_330']).toBe('New 3.30 stat');
    expect(data.labels['Atlas Drops']).toBe('輿圖掉落');
  });

  it('分片缺少或語系不符時該部分為空', async () => {
    const assets = {
      ...RESULT_ASSETS,
      'json/poe2/locales/zh-TW/mod-lines.json': { ...MOD_LINES['zh-TW'], locale: 'zh-CN' },
      'json/poe2/locales/zh-TW/result-labels.json': {
        schemaVersion: 1,
        locale: 'zh-TW',
        labels: [],
      },
    };
    const loadJson = loader(assets);
    const data = await loadResultTranslatorData(loadJson, {
      version: 'poe2',
      locale: 'zh-TW',
      dictionary: {},
      ui: {},
    });
    expect(data.modLines).toEqual({});
    expect(data.tradeStats).toBeUndefined();
    expect(data.items).toEqual({});
    expect(data.templates).toEqual([]);
    // dictionary 缺少 stats / filters 時不可回頭重抓在地化分片或 trade-ui
    const requestedPaths = loadJson.mock.calls.map(([path]) => path);
    expect(requestedPaths).not.toContain('json/poe2/locales/zh-TW/trade-stats.json');
    expect(requestedPaths).not.toContain('json/poe2/locales/zh-TW/trade-filters.json');
    expect(requestedPaths).not.toContain('json/locales/zh-TW/trade-ui.json');
  });

  it('載入 stat-text-items、stat-text-passives 與天賦名稱（市集抽出名優先於 passive-names.json）', async () => {
    const itemLines = publishedLines(
      {
        'zh-TW': { '10': [['Deals {0:d} to {1:d} Chaos Damage', '造成 {0:d} 至 {1:d} 混沌傷害']] },
      },
      '0.5.5.8',
    );
    const passiveLines = publishedLines(
      { 'zh-TW': { '20': [['Ignore Attribute Requirements', '無視能力值需求']] } },
      '0.5.5.8',
    );
    const modLines = publishedLines(
      { 'zh-TW': { '30': [['1 Added Passive Skill is Non-Flammable', '1 個附加的天賦為非易燃']] } },
      '0.5.5.8',
    );
    const data = await loadResultTranslatorData(
      loader({
        ...RESULT_ASSETS,
        'json/poe2/locales/en/mod-lines.json': modLines.en,
        'json/poe2/locales/zh-TW/mod-lines.json': modLines['zh-TW'],
        'json/poe2/locales/en/stat-text-items.json': itemLines.en,
        'json/poe2/locales/zh-TW/stat-text-items.json': itemLines['zh-TW'],
        'json/poe2/locales/en/stat-text-passives.json': passiveLines.en,
        'json/poe2/locales/zh-TW/stat-text-passives.json': passiveLines['zh-TW'],
        'json/poe2/locales/zh-TW/passive-names.json': {
          schemaVersion: 1,
          patch: '0.5.5.8',
          locale: 'zh-TW',
          names: {
            'Non-Flammable': '舊版非易燃',
            'Secrets of Suffering': '苦難之秘',
          },
        },
      }),
      { version: 'poe2', locale: 'zh-TW', dictionary, ui: {} },
    );
    expect(data.extraModLines?.['10']).toEqual([
      ['Deals {0:d} to {1:d} Chaos Damage', '造成 {0:d} 至 {1:d} 混沌傷害'],
    ]);
    expect(data.extraModLines?.['20']).toEqual([
      ['Ignore Attribute Requirements', '無視能力值需求'],
    ]);
    expect(data.passives).toEqual({
      'non-flammable': '非易燃',
      'secrets of suffering': '苦難之秘',
    });
  });

  it('簡中缺少 passive-names.json 時靜默略過，仍從 mod-lines 與 trade-stats 抽出星團天賦名', async () => {
    const modLines = publishedLines(
      { 'zh-CN': { '30': [['1 Added Passive Skill is Non-Flammable', '1 个附加天赋为不易燃']] } },
      '0.5.5.8',
    );
    const loadJson = loader({
      'json/poe2/locales/en/mod-lines.json': modLines.en,
      'json/poe2/locales/zh-CN/mod-lines.json': modLines['zh-CN'],
      'json/poe2/locales/en/trade-stats.json': {
        schemaVersion: 1,
        locale: 'en',
        labels: {},
        stats: { 'enchant.stat_1': 'Allocates Beef' },
        options: {},
      },
    });
    const data = await loadResultTranslatorData(loadJson, {
      version: 'poe2',
      locale: 'zh-CN',
      dictionary: {
        stats: { labels: {}, stats: { 'enchant.stat_1': '配置 强健' }, options: {} },
      },
      ui: {},
    });
    expect(loadJson.mock.calls.some(([path]) => path.endsWith('zh-CN/passive-names.json'))).toBe(
      true,
    );
    expect(data.passives).toEqual({
      'non-flammable': '不易燃',
      beef: '强健',
    });
  });

  it('stat-text-skills.json 初始不載入，呼叫 loadSkillModLines 時才按需載入並快取', async () => {
    const skillLines = publishedLines(
      { 'zh-TW': { '99': [['Base radius is {0:d} metres', '基礎範圍為 {0:d} 公尺']] } },
      '0.5.5.8',
    );
    const loadJson = loader({
      ...RESULT_ASSETS,
      'json/poe2/locales/en/stat-text-skills.json': skillLines.en,
      'json/poe2/locales/zh-TW/stat-text-skills.json': skillLines['zh-TW'],
    });
    const data = await loadResultTranslatorData(loadJson, {
      version: 'poe2',
      locale: 'zh-TW',
      dictionary,
      ui: {},
    });
    expect(loadJson.mock.calls.some(([path]) => path.endsWith('stat-text-skills.json'))).toBe(
      false,
    );
    const loaded1 = await data.loadSkillModLines?.();
    const loaded2 = await data.loadSkillModLines?.();
    expect(loaded1).toEqual({ '99': [['Base radius is {0:d} metres', '基礎範圍為 {0:d} 公尺']] });
    expect(loaded2).toBe(loaded1);
    expect(
      loadJson.mock.calls.filter(([path]) => path.endsWith('stat-text-skills.json')),
    ).toHaveLength(2);
  });
});

describe('parseMarketUiAsset', () => {
  const uiAsset = {
    schemaVersion: 1,
    locale: 'zh-TW',
    source: 'https://webtw.poecdn.com/js/translate.zh_TW.js',
    strings: { 'Search Listed Items': '搜尋道具' },
  };

  it('驗證並取出 trade-ui.json 字串表，格式或語系不符時拋出錯誤', () => {
    expect(parseMarketUiAsset(uiAsset, 'zh-TW')).toEqual({ 'Search Listed Items': '搜尋道具' });
    expect(() => parseMarketUiAsset({ ...uiAsset, locale: 'zh-CN' }, 'zh-TW')).toThrow();
    expect(() => parseMarketUiAsset({ ...uiAsset, schemaVersion: 2 }, 'zh-TW')).toThrow();
    expect(() => parseMarketUiAsset({ ...uiAsset, strings: { a: 1 } }, 'zh-TW')).toThrow();
    expect(() => parseMarketUiAsset(null, 'zh-TW')).toThrow();
  });
});

describe('loadPobbinGameDataBundle', () => {
  const modLines = publishedLines(
    {
      'zh-TW': {
        '1': [['{0:+d} to maximum Life', '{0:+d} 最大生命']],
        '30': [['1 Added Passive Skill is Fuel the Fight', '1 個附加的天賦為刺激戰鬥']],
      },
      'zh-CN': {
        '1': [['{0:+d} to maximum Life', '{0:+d} 最大生命']],
      },
    },
    '3.30',
  );
  const itemLines = publishedLines(
    { 'zh-TW': { '10': [['Cannot be Stunned', '不會被暈眩']] } },
    '3.30',
  );
  const passiveLines = publishedLines(
    { 'zh-TW': { '10': [['Passive Variant', '天賦變體']] } },
    '3.30',
  );

  const POBBIN_ASSETS: Record<string, unknown> = {
    'json/poe1/locales/en/mod-lines.json': modLines.en,
    'json/poe1/locales/zh-TW/mod-lines.json': modLines['zh-TW'],
    'json/poe1/locales/en/stat-text-items.json': itemLines.en,
    'json/poe1/locales/zh-TW/stat-text-items.json': itemLines['zh-TW'],
    'json/poe1/locales/en/stat-text-passives.json': passiveLines.en,
    'json/poe1/locales/zh-TW/stat-text-passives.json': passiveLines['zh-TW'],
    'json/poe1/locales/en/items.json': { items: ['Gold Ring', 'Herald of Ash'] },
    'json/poe1/locales/zh-TW/items.json': { items: ['金光戒指', '灰燼之捷'] },
    'json/poe1/locales/en/trade-stats.json': {
      schemaVersion: 1,
      locale: 'en',
      stats: { 'enchant.stat_1': 'Allocates Exceptional Performance' },
    },
    'json/poe1/locales/zh-TW/trade-stats.json': {
      schemaVersion: 1,
      locale: 'zh-TW',
      stats: { 'enchant.stat_1': '配置 卓越的表現' },
    },
    'json/poe1/locales/en/trade-filters.json': {
      groups: {},
      fields: { ilvl: 'Item Level', quality: 'Item Quality' },
    },
    'json/poe1/locales/zh-TW/trade-filters.json': {
      groups: {},
      fields: { ilvl: '物品等級（篩選）', quality: '物品品質（篩選）' },
    },
    'json/poe1/locales/zh-TW/result-labels.json': {
      schemaVersion: 1,
      locale: 'zh-TW',
      labels: {
        'Item Level': '物品等級（遊戲）',
        'Item Quality': '物品品質（遊戲）',
        Armour: '護甲（遊戲）',
      },
      templates: [['Act {0}', '第 {0} 章']],
      names: { first: { Nessa: '奈莎' }, suffix: {} },
    },
    'json/poe1/locales/zh-TW/passive-names.json': {
      names: {
        'Chaos Inoculation': '異靈之體',
        'Exceptional Performance': '舊版譯名',
      },
    },
    'json/locales/zh-TW/trade-ui.json': {
      schemaVersion: 1,
      locale: 'zh-TW',
      strings: { 'Item Level': '道具等級（介面）', Requires: '需求' },
    },
  };

  it('嚴格對齊 items 陣列、依序合併 stat-text、抽出天賦名，並套用三層標籤優先序 (result-labels < fieldLabels < ui)', async () => {
    const bundle = await loadPobbinGameDataBundle(loader(POBBIN_ASSETS), {
      version: 'poe1',
      locale: 'zh-TW',
    });

    expect(bundle.englishItems).toEqual(['Gold Ring', 'Herald of Ash']);
    expect(bundle.localizedItems).toEqual(['金光戒指', '灰燼之捷']);
    expect(bundle.items).toEqual({
      'gold ring': '金光戒指',
      'herald of ash': '灰燼之捷',
    });
    expect(bundle.exactItems.get('Gold Ring')).toBe('金光戒指');
    // 同 hash 下 stat-text-items 排在 stat-text-passives 前面
    expect(bundle.extraModLines?.['10']).toEqual([
      ['Cannot be Stunned', '不會被暈眩'],
      ['Passive Variant', '天賦變體'],
    ]);
    // 市集／mod-lines 抽出的天賦名優先於 passive-names.json
    expect(bundle.passives).toEqual({
      'chaos inoculation': '異靈之體',
      'exceptional performance': '卓越的表現',
      'fuel the fight': '刺激戰鬥',
    });
    // 三層標籤優先序：result-labels < fieldLabels < ui
    expect(bundle.labels).toEqual({
      Armour: '護甲（遊戲）',
      'Item Quality': '物品品質（篩選）',
      'Item Level': '道具等級（介面）',
      Requires: '需求',
    });
    expect(bundle.templates).toEqual([['Act {0}', '第 {0} 章']]);
    expect(bundle.names?.first.Nessa).toBe('奈莎');
  });

  it('mod-lines 缺失或 items.json 無法對齊／為空時嚴格拋出錯誤', async () => {
    const noModLines = { ...POBBIN_ASSETS };
    delete noModLines['json/poe1/locales/zh-TW/mod-lines.json'];
    await expect(
      loadPobbinGameDataBundle(loader(noModLines), { version: 'poe1', locale: 'zh-TW' }),
    ).rejects.toThrow();

    await expect(
      loadPobbinGameDataBundle(
        loader({ ...POBBIN_ASSETS, 'json/poe1/locales/zh-TW/items.json': { items: ['只有一筆'] } }),
        { version: 'poe1', locale: 'zh-TW' },
      ),
    ).rejects.toThrow('items.json 索引無法對齊');

    await expect(
      loadPobbinGameDataBundle(
        loader({
          ...POBBIN_ASSETS,
          'json/poe1/locales/en/items.json': { items: [] },
          'json/poe1/locales/zh-TW/items.json': { items: [] },
        }),
        { version: 'poe1', locale: 'zh-TW' },
      ),
    ).rejects.toThrow('items.json 索引無法對齊');
  });

  it('簡中載入 passive-names.json，存在時納入天賦名對照', async () => {
    const loadJson = loader({
      'json/poe1/locales/en/mod-lines.json': modLines.en,
      'json/poe1/locales/zh-CN/mod-lines.json': modLines['zh-CN'],
      'json/poe1/locales/en/items.json': { items: ['Gold Ring'] },
      'json/poe1/locales/zh-CN/items.json': { items: ['金光戒指'] },
      'json/poe1/locales/zh-CN/passive-names.json': {
        schemaVersion: 1,
        locale: 'zh-CN',
        names: { 'Chaos Inoculation': '异灵之体' },
      },
    });
    const bundle = await loadPobbinGameDataBundle(loadJson, { version: 'poe1', locale: 'zh-CN' });
    expect(loadJson.mock.calls.some(([path]) => path.endsWith('zh-CN/passive-names.json'))).toBe(
      true,
    );
    expect(bundle.passives['chaos inoculation']).toBe('异灵之体');
  });
});

import { describe, expect, it } from 'vitest';
import {
  expandKnownItemFilters,
  extractStatCategoryUiStrings,
  getTradeDataKind,
  localizeTradeData,
  type MarketTradeDictionary,
} from '@/utils/market-translation-data';

// 取自 2026-11-12 國際服 API 回應與台服分片的實際片段
const DICTIONARY: MarketTradeDictionary = {
  stats: {
    labels: { pseudo: '偽屬性', explicit: '隨機屬性' },
    stats: {
      'pseudo.pseudo_total_cold_resistance': '+#% 冰冷抗性',
      'explicit.stat_3639275092': '增加#%能力值需求',
      'explicit.stat_1821565133': ['魔法怪物增加 #%', '增加 #% 地圖中魔法怪物數量'],
      'explicit.stat_untranslated': '#% increased Spirit',
    },
    options: { 'pseudo.pseudo_searing_implicit_tier': { '1': '低階', '2': '高階' } },
  },
  static: {
    labels: { Currency: '通貨' },
    entries: { Currency: { wisdom: '知識卷軸', transmute: '蛻變石' } },
  },
  filters: {
    groups: { type_filters: '類別過濾' },
    fields: { category: '道具分類' },
    options: { category: { weapon: '武器' } },
  },
  items: { 'gold ring': '金光戒指', andvarius: '貪慾之記', 'crimson amulet': '赤紅項鍊' },
  ui: { Any: '任何' },
};

const STATS_RESPONSE = {
  result: [
    {
      id: 'pseudo',
      label: 'Pseudo',
      entries: [
        {
          id: 'pseudo.pseudo_total_cold_resistance',
          text: '+#% total to Cold Resistance',
          type: 'pseudo',
        },
        {
          id: 'pseudo.pseudo_searing_implicit_tier',
          text: 'Searing Exarch Implicit Modifier Tier',
          type: 'pseudo',
          option: {
            options: [
              { id: 1, text: 'Lesser' },
              { id: 2, text: 'Greater' },
            ],
          },
        },
      ],
    },
    {
      id: 'explicit',
      label: 'Explicit',
      entries: [
        {
          id: 'explicit.stat_3639275092',
          text: '#% increased Attribute Requirements',
          type: 'explicit',
        },
        { id: 'explicit.stat_1821565133', text: '#% increased Magic Monsters', type: 'explicit' },
        {
          id: 'explicit.stat_1821565133',
          text: '#% increased number of Magic Monsters in your Maps',
          type: 'explicit',
        },
        { id: 'explicit.stat_untranslated', text: '#% increased Spirit', type: 'explicit' },
        { id: 'explicit.stat_missing', text: 'Some new stat', type: 'explicit' },
      ],
    },
  ],
};

describe('getTradeDataKind', () => {
  it('只辨識四份 data API', () => {
    expect(getTradeDataKind('/api/trade2/data/stats')).toBe('stats');
    expect(getTradeDataKind('/api/trade/data/items')).toBe('items');
    expect(getTradeDataKind('/api/trade/data/static')).toBe('static');
    expect(getTradeDataKind('/api/trade2/data/filters')).toBe('filters');
    expect(getTradeDataKind('/api/trade2/search/poe2')).toBeNull();
    expect(getTradeDataKind('/api/trade2/data/leagues')).toBeNull();
  });
});

describe('localizeTradeData（data API 改寫）', () => {
  it('stats：依 id 換掉 text，同一 id 多次出現時依順序對應；id 與 type 不變', () => {
    const result = localizeTradeData('stats', STATS_RESPONSE, DICTIONARY, {
      bilingual: false,
    }) as typeof STATS_RESPONSE;
    const [pseudo, explicit] = result.result;
    expect(pseudo.label).toBe('偽屬性');
    expect(pseudo.entries[0]).toEqual({
      id: 'pseudo.pseudo_total_cold_resistance',
      text: '+#% 冰冷抗性',
      type: 'pseudo',
    });
    expect(pseudo.entries[1].option?.options).toEqual([
      { id: 1, text: '低階' },
      { id: 2, text: '高階' },
    ]);
    expect(explicit.entries.map((entry) => entry.text)).toEqual([
      '增加#%能力值需求',
      '魔法怪物增加 #%',
      '增加 #% 地圖中魔法怪物數量',
      '#% increased Spirit',
      'Some new stat',
    ]);
    expect(explicit.entries.map((entry) => entry.id)).toEqual(
      STATS_RESPONSE.result[1].entries.map((entry) => entry.id),
    );
  });

  it('雙語：可搜尋的文字變成「中文 (English)」，查不到或相同的維持英文；不改動原物件', () => {
    const snapshot = JSON.stringify(STATS_RESPONSE);
    const result = localizeTradeData('stats', STATS_RESPONSE, DICTIONARY, {
      bilingual: true,
    }) as typeof STATS_RESPONSE;
    const explicit = result.result[1];
    expect(explicit.entries[0].text).toBe('增加#%能力值需求 (#% increased Attribute Requirements)');
    expect(explicit.entries[3].text).toBe('#% increased Spirit');
    expect(explicit.entries[4].text).toBe('Some new stat');
    // 群組名稱與選項不加英文
    expect(result.result[0].label).toBe('偽屬性');
    expect(result.result[0].entries[1].option?.options[0].text).toBe('低階');
    expect(JSON.stringify(STATS_RESPONSE)).toBe(snapshot);
  });

  it('static：依群組與 id 換掉 text，保留圖片等其他欄位', () => {
    const response = {
      result: [
        {
          id: 'Currency',
          label: 'Currency',
          entries: [
            { id: 'wisdom', text: 'Scroll of Wisdom', image: '/gen/image/wisdom.png' },
            { id: 'unknown', text: 'Unknown Orb' },
          ],
        },
      ],
    };
    const result = localizeTradeData('static', response, DICTIONARY, { bilingual: true }) as any;
    expect(result.result[0].label).toBe('通貨');
    expect(result.result[0].entries[0]).toEqual({
      id: 'wisdom',
      text: '知識卷軸 (Scroll of Wisdom)',
      image: '/gen/image/wisdom.png',
    });
    expect(result.result[0].entries[1].text).toBe('Unknown Orb');
  });

  it('filters：群組標題、欄位與選項只換中文（不加英文），null 選項改查介面字典', () => {
    const response = {
      result: [
        {
          id: 'type_filters',
          title: 'Type Filters',
          filters: [
            {
              id: 'category',
              text: 'Item Category',
              fullSpan: true,
              option: {
                options: [
                  { id: null, text: 'Any' },
                  { id: 'weapon', text: 'Any Weapon' },
                  { id: 'weapon.claw', text: 'Claw' },
                ],
              },
            },
          ],
        },
        { id: 'status_filters', filters: [{ id: 'status' }] },
      ],
    };
    const result = localizeTradeData('filters', response, DICTIONARY, { bilingual: true }) as any;
    const group = result.result[0];
    expect(group.title).toBe('類別過濾');
    expect(group.filters[0].text).toBe('道具分類');
    expect(group.filters[0].fullSpan).toBe(true);
    expect(group.filters[0].option.options).toEqual([
      { id: null, text: '任何' },
      { id: 'weapon', text: '武器' },
      { id: 'weapon.claw', text: 'Claw' },
    ]);
    expect(result.result[1]).toEqual({ id: 'status_filters', filters: [{ id: 'status' }] });
  });

  it('filters：price 的 null 預設選項優先取 filters.options.price.equivalent，缺少時退回介面字典', () => {
    const response = {
      result: [
        {
          id: 'trade_filters',
          title: 'Trade Filters',
          filters: [
            {
              id: 'price',
              text: 'Buyout Price',
              option: {
                options: [
                  { id: null, text: 'Exalted Orb Equivalent' },
                  { id: 'exalted', text: 'Exalted Orb' },
                ],
              },
            },
          ],
        },
      ],
    };
    const withEquivalent: MarketTradeDictionary = {
      filters: {
        groups: { trade_filters: '交易過濾' },
        fields: { price: '直購價' },
        options: { price: { equivalent: '等同崇高石', exalted: '崇高石' } },
      },
      ui: {},
    };
    const localized = localizeTradeData('filters', response, withEquivalent, {
      bilingual: true,
    }) as any;
    expect(localized.result[0].filters[0].option.options).toEqual([
      { id: null, text: '等同崇高石' },
      { id: 'exalted', text: '崇高石' },
    ]);

    const poe1FallbackResponse = {
      result: [
        {
          id: 'trade_filters',
          title: 'Trade Filters',
          filters: [
            {
              id: 'price',
              text: 'Buyout Price',
              option: { options: [{ id: null, text: 'Chaos Orb Equivalent' }] },
            },
          ],
        },
      ],
    };
    const withoutEquivalent: MarketTradeDictionary = {
      filters: {
        groups: { trade_filters: '交易過濾' },
        fields: { price: '直購價' },
        options: { price: { chaos: '混沌石' } },
      },
      ui: { 'Chaos Orb Equivalent': '與混沌石等值' },
    };
    const fallback = localizeTradeData('filters', poe1FallbackResponse, withoutEquivalent, {
      bilingual: false,
    }) as any;
    expect(fallback.result[0].filters[0].option.options).toEqual([
      { id: null, text: '與混沌石等值' },
    ]);
  });

  it('filters：有 tips 字典與 ui 字典時一併改寫 filter.tip 與 input.placeholder，缺鍵保留原文', () => {
    const dict: MarketTradeDictionary = {
      filters: {
        groups: { equipment_filters: '裝備篩選器', trade_filters: '交易過濾' },
        fields: { ar: '護甲', ev: '閃避', account: '賣家帳號' },
        options: {},
        tips: { ar: '包含基礎值、區域詞綴和最大品質' },
      },
      ui: { 'Enter account name...': '輸入帳號名稱...' },
    };
    const response = {
      result: [
        {
          id: 'equipment_filters',
          title: 'Equipment Filters',
          filters: [
            {
              id: 'ar',
              text: 'Armour',
              tip: 'Includes base value, local modifiers, and maximum quality',
            },
            {
              id: 'ev',
              text: 'Evasion',
              tip: 'Includes base value, local modifiers, and maximum quality',
            },
          ],
        },
        {
          id: 'trade_filters',
          title: 'Trade Filters',
          filters: [
            {
              id: 'account',
              text: 'Seller Account',
              input: { placeholder: 'Enter account name...' },
            },
          ],
        },
      ],
    };
    const localized = localizeTradeData('filters', response, dict, { bilingual: false }) as any;
    expect(localized.result[0].filters[0].tip).toBe('包含基礎值、區域詞綴和最大品質');
    expect(localized.result[0].filters[1].tip).toBe(
      'Includes base value, local modifiers, and maximum quality',
    );
    expect(localized.result[1].filters[0].input.placeholder).toBe('輸入帳號名稱...');
  });

  it('filters：price 存在明確 equivalent 或多個 null 選項時不誤套 equivalent 譯文', () => {
    const dict: MarketTradeDictionary = {
      filters: {
        groups: { trade_filters: '交易過濾' },
        fields: { price: '直購價' },
        options: { price: { equivalent: '等同崇高石' } },
      },
      ui: { Any: '任何' },
    };

    const explicitResponse = {
      result: [
        {
          id: 'trade_filters',
          title: 'Trade Filters',
          filters: [
            {
              id: 'price',
              text: 'Buyout Price',
              option: {
                options: [
                  { id: null, text: 'Any' },
                  { id: 'equivalent', text: 'Exalted Orb Equivalent' },
                ],
              },
            },
          ],
        },
      ],
    };
    const explicitResult = localizeTradeData('filters', explicitResponse, dict, {
      bilingual: false,
    }) as any;
    expect(explicitResult.result[0].filters[0].option.options).toEqual([
      { id: null, text: '任何' },
      { id: 'equivalent', text: '等同崇高石' },
    ]);

    const multiNullResponse = {
      result: [
        {
          id: 'trade_filters',
          title: 'Trade Filters',
          filters: [
            {
              id: 'price',
              text: 'Buyout Price',
              option: {
                options: [
                  { id: null, text: 'Any' },
                  { id: null, text: 'Exalted Orb Equivalent' },
                ],
              },
            },
          ],
        },
      ],
    };
    const multiNullResult = localizeTradeData('filters', multiNullResponse, dict, {
      bilingual: false,
    }) as any;
    expect(multiNullResult.result[0].filters[0].option.options).toEqual([
      { id: null, text: '任何' },
      { id: null, text: 'Exalted Orb Equivalent' },
    ]);
  });

  it('items：基底新增 text、傳奇改寫 text；type 與 name 位元組不變', () => {
    const response = {
      result: [
        {
          id: 'accessory',
          label: 'Accessories',
          entries: [
            { type: 'Crimson Amulet' },
            {
              type: 'Gold Ring',
              text: 'Andvarius Gold Ring',
              name: 'Andvarius',
              flags: { unique: true },
            },
            { type: 'Unknown Base' },
          ],
        },
      ],
    };
    const result = localizeTradeData('items', response, DICTIONARY, { bilingual: true }) as any;
    const [base, unique, unknown] = result.result[0].entries;
    expect(base).toEqual({ type: 'Crimson Amulet', text: '赤紅項鍊 (Crimson Amulet)' });
    expect(unique).toEqual({
      type: 'Gold Ring',
      text: '貪慾之記 金光戒指 (Andvarius Gold Ring)',
      name: 'Andvarius',
      flags: { unique: true },
    });
    expect(unknown).toEqual({ type: 'Unknown Base' });

    const mono = localizeTradeData('items', response, DICTIONARY, { bilingual: false }) as any;
    expect(mono.result[0].entries[0].text).toBe('赤紅項鍊');
    expect(mono.result[0].entries[1].text).toBe('貪慾之記 金光戒指');
  });

  it('items：支援 disc 跨服代碼、舊版後綴、變異寶石與尾端空白正規化', () => {
    const dict: MarketTradeDictionary = {
      items: {
        ...DICTIONARY.items,
        'animate weapon': '幻化武器',
        'animate weapon of ranged arms': '幻化武器：遠程兵器',
        'vaal cleave': '瓦爾．劈砍',
        'cleave of rage': '劈砍：盛怒',
        'blood stasis': '鮮血停滯',
      },
      tradeItems: {
        discEntries: {
          mercenary_warrant: { Crit1HShadowPhysSpell: '傭兵委任狀（刃法師）' },
          scrying_orb: { '10021': '占卜之球：古墓' },
          blighted: { '10021': '凋落的：古墓' },
          uberblighted: { '10021': '凋落蔓延的：古墓' },
          chart: { AbyssalPlain: '深淵平原星圖' },
        },
        discSuffixes: { legacy: ' (舊版)' },
      },
    };
    const response = {
      result: [
        {
          id: 'map',
          label: 'Maps',
          entries: [
            {
              type: 'Crit1HShadowPhysSpell',
              text: 'Mercenary Warrant (Bladecaster)',
              disc: 'mercenary_warrant',
            },
            { type: '10021', text: 'Scrying Orb (Burial Chambers)', disc: 'scrying_orb' },
            { type: '10021', text: 'Blighted Burial Chambers Map', disc: 'blighted' },
            { type: '10021', text: 'Blight-ravaged Burial Chambers Map', disc: 'uberblighted' },
            { type: 'AbyssalPlain', text: 'Chart (Abyssal Plain)', disc: 'chart' },
            {
              type: 'Gold Ring',
              text: 'Andvarius Gold Ring (Legacy)',
              name: 'Andvarius',
              disc: 'legacy',
              flags: { unique: true },
            },
            {
              type: 'Animate Weapon',
              text: 'Animate Weapon of Ranged Arms',
              disc: 'alt_x',
            },
            {
              type: 'Vaal Cleave',
              text: 'Vaal Cleave (Cleave of Rage)',
              disc: 'alt_x',
            },
            {
              type: 'Animate Weapon',
              text: 'Animate Weapon of Unknown',
              disc: 'alt_x',
            },
            { type: 'Blood Stasis ' },
          ],
        },
      ],
    };

    const result = localizeTradeData('items', response, dict, { bilingual: false }) as any;
    expect(result.result[0].entries.map((entry: any) => entry.text)).toEqual([
      '傭兵委任狀（刃法師）',
      '占卜之球：古墓',
      '凋落的：古墓',
      '凋落蔓延的：古墓',
      '深淵平原星圖',
      '貪慾之記 金光戒指 (舊版)',
      '幻化武器：遠程兵器',
      '瓦爾．劈砍 (劈砍：盛怒)',
      'Animate Weapon of Unknown',
      '鮮血停滯',
    ]);

    const withoutTradeItems = localizeTradeData(
      'items',
      {
        result: [
          {
            id: 'acc',
            label: 'Acc',
            entries: [
              {
                type: 'Gold Ring',
                text: 'Andvarius Gold Ring (Legacy)',
                name: 'Andvarius',
                disc: 'legacy',
              },
            ],
          },
        ],
      },
      { items: DICTIONARY.items },
      { bilingual: false },
    ) as any;
    expect(withoutTradeItems.result[0].entries[0].text).toBe('貪慾之記 金光戒指 (Legacy)');
  });

  it('形狀不符或缺少該類字典時原樣回傳', () => {
    const weird = { notResult: true };
    expect(localizeTradeData('stats', weird, DICTIONARY, { bilingual: false })).toBe(weird);
    expect(localizeTradeData('stats', STATS_RESPONSE, {}, { bilingual: false })).toBe(
      STATS_RESPONSE,
    );
  });
});

// 取自 2026-11-12 台服 filters API（最後通牒）與國際服 items API 的形狀
describe('expandKnownItemFilters', () => {
  const FILTERS = {
    result: [
      {
        id: 'ultimatum_filters',
        title: '最後通牒',
        filters: [
          {
            id: 'ultimatum_reward',
            text: '獎勵類型',
            option: {
              options: [
                { id: null, text: '任何' },
                { id: 'ExchangeUnique', text: '傳奇物品' },
              ],
            },
          },
          {
            id: 'ultimatum_input',
            text: '需求物品',
            fullSpan: true,
            option: { knownItem: { uniques: true, cards: true, currency: true } },
          },
          {
            id: 'ultimatum_output',
            text: '傳奇獎勵',
            fullSpan: true,
            option: { knownItem: { uniques: true } },
          },
        ],
      },
    ],
  };
  const ITEMS = {
    result: [
      {
        id: 'accessory',
        entries: [
          {
            name: "Abberath's Horn",
            type: 'Goat Horn',
            text: "Abberath's Horn Goat Horn",
            flags: { unique: true },
          },
          { name: "Abberath's Horn", type: 'Goat Horn', flags: { unique: true } },
          { type: 'Goat Horn' },
          { name: 'Actum', type: 'Butcher Axe', flags: { unique: true } },
        ],
      },
      { id: 'card', entries: [{ type: 'The Doctor' }] },
      { id: 'currency', entries: [{ type: 'Chaos Orb', text: 'Chaos Orb' }] },
    ],
  };
  const DICT: MarketTradeDictionary = {
    items: { "abberath's horn": '艾貝拉斯之角', 'the doctor': '醫生', 'chaos orb': '混沌石' },
    ui: { Any: '任何' },
  };

  it('傳奇以英文 name 為 id、顯示譯名；命運卡與通貨以 type 為 id；開頭補「任何」', () => {
    const result = expandKnownItemFilters(FILTERS, ITEMS, DICT, { bilingual: false }) as any;
    const [reward, input, output] = result.result[0].filters;
    expect(reward).toBe(FILTERS.result[0].filters[0]);
    expect(output.option).toEqual({
      options: [
        { id: null, text: '任何' },
        { id: "Abberath's Horn", text: '艾貝拉斯之角' },
        { id: 'Actum', text: 'Actum' },
      ],
    });
    expect(output.fullSpan).toBe(true);
    expect(input.option.options.map((option: any) => option.id)).toEqual([
      null,
      "Abberath's Horn",
      'Actum',
      'The Doctor',
      'Chaos Orb',
    ]);
    expect(input.option.options.slice(3).map((option: any) => option.text)).toEqual([
      '醫生',
      '混沌石',
    ]);
    expect(FILTERS.result[0].filters[2].option).toEqual({ knownItem: { uniques: true } });
  });

  it('雙語時顯示「中文 (English)」', () => {
    const result = expandKnownItemFilters(FILTERS, ITEMS, DICT, { bilingual: true }) as any;
    expect(result.result[0].filters[2].option.options[1].text).toBe(
      "艾貝拉斯之角 (Abberath's Horn)",
    );
  });

  it('items 形狀不符時原樣回傳', () => {
    expect(expandKnownItemFilters(FILTERS, null, DICT, { bilingual: false })).toBe(FILTERS);
    expect(expandKnownItemFilters(FILTERS, { result: [] }, DICT, { bilingual: false })).toBe(
      FILTERS,
    );
  });
});

describe('extractStatCategoryUiStrings', () => {
  it('從官方 /data/stats 群組標題與條目 type 推導 PoE 2 詞綴分類小寫標籤（如 augment / desecrated / sanctum / skill）', () => {
    const response = {
      result: [
        {
          id: 'rune',
          label: 'Augment',
          entries: [{ id: 'rune.stat_1', text: 'Adds # to # Chaos damage', type: 'augment' }],
        },
        {
          id: 'desecrated',
          label: 'Desecrated',
          entries: [{ id: 'desecrated.stat_1', text: 'Test', type: 'desecrated' }],
        },
        {
          id: 'sanctum',
          label: 'Sanctum',
          entries: [{ id: 'sanctum.stat_1', text: 'Test', type: 'sanctum' }],
        },
        {
          id: 'skill',
          label: 'Skill',
          entries: [{ id: 'skill.stat_1', text: 'Test', type: 'skill' }],
        },
      ],
    };
    const dict: NonNullable<MarketTradeDictionary['stats']> = {
      labels: { rune: '增幅', desecrated: '褻瀆', sanctum: '聖域', skill: '技能' },
      stats: {},
      options: {},
    };
    expect(extractStatCategoryUiStrings(response, dict)).toEqual({
      rune: '增幅',
      augment: '增幅',
      desecrated: '褻瀆',
      sanctum: '聖域',
      skill: '技能',
    });
  });
});

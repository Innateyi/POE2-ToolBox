import { existsSync, readFileSync, statSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  extractSocketFilterColors,
  formatFilterValue,
  setMockDictionaries,
  setMockItemShards,
  translateItemName,
  translateStatLines,
} from '../utils/trade-stat-dictionary';
import { resetI18nStateForTests, setActiveDisplayLocale } from '../utils/i18n';
import {
  resetTradeLabelsForTests,
  setTradeLabelTestData,
  translateFilterGroup,
  translateFilterKey,
  translateStat,
} from '@/utils/trade-label-resolver';

describe('trade-stat-dictionary (extension)', () => {
  afterEach(() => {
    resetI18nStateForTests('zh-TW');
    setMockDictionaries('poe1', null, null, null);
    setMockDictionaries('poe2', null, null, null);
    setMockItemShards('poe1', null);
    setMockItemShards('poe2', null);
    resetTradeLabelsForTests();
  });

  describe('translateFilterGroup', () => {
    it('能正確解析 PoE1 與 PoE2 的官方群組名稱', () => {
      // PoE1
      expect(translateFilterGroup('type_filters', 'poe1')).toBe('類別過濾');
      expect(translateFilterGroup('weapon_filters', 'poe1')).toBe('武器篩選');
      expect(translateFilterGroup('armour_filters', 'poe1')).toBe('護甲篩選');
      expect(translateFilterGroup('req_filters', 'poe1')).toBe('物品需求');
      // 3.30 起台服市集才翻譯此群組（之前為英文 Map/Chart Filters），以官方為準
      expect(translateFilterGroup('map_filters', 'poe1')).toBe('地圖篩選');
      expect(translateFilterGroup('trade_filters', 'poe1')).toBe('交易過濾');
      expect(translateFilterGroup('misc_filters', 'poe1')).toBe('其它');

      // PoE2
      expect(translateFilterGroup('type_filters', 'poe2')).toBe('類別過濾');
      expect(translateFilterGroup('equipment_filters', 'poe2')).toBe('裝備篩選器');
      expect(translateFilterGroup('map_filters', 'poe2')).toBe('終局篩選器');
      expect(translateFilterGroup('trade_filters', 'poe2')).toBe('交易過濾');
      expect(translateFilterGroup('misc_filters', 'poe2')).toBe('其它');
    });

    it('查不到時安全回傳 groupKey 原文', () => {
      expect(translateFilterGroup('non_existent_group', 'poe1')).toBe('non_existent_group');
    });

    it('優先使用快取的 mock filters 字典', () => {
      setMockDictionaries('poe1', null, {
        groups: {
          custom_group: '自訂群組名稱',
        },
      });
      expect(translateFilterGroup('custom_group', 'poe1')).toBe('自訂群組名稱');
    });
  });

  describe('translateFilterKey', () => {
    it('優先使用 trade-filters 字典的欄位與群組翻譯', () => {
      setMockDictionaries('poe1', null, {
        fields: {
          price: '直購價',
          category: '物品種類',
        },
        groups: {
          misc_filters: '其它',
        },
      });
      expect(translateFilterKey('trade_filters.price', 'poe1')).toBe('直購價');
      expect(translateFilterKey('type_filters.category', 'poe1')).toBe('物品種類');
      expect(translateFilterKey('misc_filters', 'poe1')).toBe('其它');
    });

    it('查不到時使用欄位名稱', () => {
      expect(translateFilterKey('misc_filters.unknown_key', 'poe1')).toBe('unknown_key');
    });
  });

  describe('formatFilterValue', () => {
    it('透過 trade-filters 的 options 格式化通貨單位與數值範圍', () => {
      setMockDictionaries('poe1', null, {
        options: {
          price: {
            divine: '神聖石',
            chaos: '混沌石',
          },
        },
      });
      expect(formatFilterValue({ min: 10, max: 50, option: 'divine' }, 'price', 'poe1')).toBe(
        '10 ~ 50 神聖石',
      );
      expect(formatFilterValue({ min: 100, option: 'chaos' }, 'price', 'poe1')).toBe(
        '≥ 100 混沌石',
      );
      expect(formatFilterValue({ max: 5 }, 'price', 'poe1')).toBe('≤ 5');
    });

    it('正確格式化布林選項', () => {
      expect(formatFilterValue({ option: 'true' })).toBe('是');
      expect(formatFilterValue({ option: false })).toBe('否');
    });

    it('若在 options 找不到，使用既有 typeNamesPoe1 對照表解析裝備種類', () => {
      expect(formatFilterValue({ option: 'staff' }, 'category', 'poe1')).toBe('長杖');
    });

    it('當輸入為純字串時，亦能正確解析對應 options', () => {
      setMockDictionaries('poe1', null, {
        options: {
          category: {
            'weapon.staff': '任一長杖',
          },
        },
      });
      expect(formatFilterValue('weapon.staff', 'category', 'poe1')).toBe('任一長杖');
    });

    it('正確解析並格式化 enabled 巢狀 option，絕不顯示 [object Object]', () => {
      // 巢狀字串 option
      expect(
        formatFilterValue({ option: { option: '20', disabled: false } }, 'gem_level', 'poe1'),
      ).toBe('20');

      // 巢狀布林 option
      expect(
        formatFilterValue({ option: { option: 'true', disabled: false } }, 'corrupted', 'poe1'),
      ).toBe('是');
      expect(
        formatFilterValue({ option: { option: false, disabled: false } }, 'corrupted', 'poe1'),
      ).toBe('否');

      // 巢狀帶有翻譯的 option + min/max
      setMockDictionaries('poe1', null, {
        options: {
          price: {
            divine: '神聖石',
          },
        },
      });
      expect(
        formatFilterValue(
          { min: 5, option: { option: 'divine', disabled: false } },
          'price',
          'poe1',
        ),
      ).toBe('≥ 5 神聖石');

      // disabled 巢狀 option 返回空字串（或僅保留未停用數值）
      expect(
        formatFilterValue({ option: { option: '20', disabled: true } }, 'gem_level', 'poe1'),
      ).toBe('');
      expect(
        formatFilterValue(
          { min: 10, option: { option: 'divine', disabled: true } },
          'price',
          'poe1',
        ),
      ).toBe('≥ 10');
    });

    it('正確提取並格式化插槽顏色數量（r/g/b/w/a/d）與總數範圍', () => {
      expect(
        extractSocketFilterColors({
          r: 2,
          g: 3,
          b: 4,
          w: 5,
          a: null,
          d: null,
          min: null,
          max: 7,
        }),
      ).toEqual([
        { color: 'r', count: 2 },
        { color: 'g', count: 3 },
        { color: 'b', count: 4 },
        { color: 'w', count: 5 },
      ]);
      expect(extractSocketFilterColors({ r: 0, b: 2 })).toEqual([
        { color: 'r', count: 0 },
        { color: 'b', count: 2 },
      ]);
      expect(extractSocketFilterColors({ min: 6 })).toEqual([]);

      expect(
        formatFilterValue(
          { r: 2, g: 3, b: 4, w: 5, a: null, d: null, min: null, max: 7 },
          'sockets',
          'poe1',
        ),
      ).toBe('R2 G3 B4 W5 ≤ 7');
      expect(formatFilterValue({ r: 3 }, 'sockets', 'poe1')).toBe('R3');
      expect(formatFilterValue({ r: 1, g: 2, min: 4, max: 6 }, 'links', 'poe1')).toBe(
        'R1 G2 4 ~ 6',
      );
      expect(formatFilterValue({ r: 2, min: '', max: 7 }, 'sockets', 'poe1')).toBe('R2 ≤ 7');
      expect(formatFilterValue({ min: 6 }, 'links', 'poe1')).toBe('≥ 6');
      // 非插槽欄位不應將 r/g/b/w 鍵當成插槽顏色
      expect(formatFilterValue({ r: 2, option: 'rare' }, 'rarity', 'poe1')).toBe('稀有');
    });

    it('正確格式化文字輸入型篩選（如 trade_filters.account 的 input）', () => {
      expect(formatFilterValue({ input: 'ExileTrader#1234' }, 'account', 'poe1')).toBe(
        'ExileTrader#1234',
      );
      expect(formatFilterValue({ input: '   ' }, 'account', 'poe1')).toBe('');
    });
  });

  describe('translateItemName', () => {
    it('能將英文物品名稱與基底名稱轉換為繁中', () => {
      setMockDictionaries(
        'poe1',
        null,
        null,
        new Map([
          ['headhunter', '獵首'],
          ['leather belt', '皮革腰帶'],
        ]),
      );
      expect(translateItemName('Headhunter', 'poe1')).toBe('獵首');
      expect(translateItemName('Leather Belt', 'poe1')).toBe('皮革腰帶');
    });

    it('中文名稱保持不變', () => {
      expect(translateItemName('獵首', 'poe1')).toBe('獵首');
    });

    it('未命中字典時安全返回原文', () => {
      expect(translateItemName('Unknown Item Name', 'poe1')).toBe('Unknown Item Name');
    });

    it('支援跨語系雙向轉換 (en <-> zh-TW <-> zh-CN) 並依當前 Display Locale 輸出', () => {
      setMockItemShards('poe1', {
        en: { items: ['Headhunter', 'Leather Belt', 'Mageblood'] },
        'zh-TW': { items: ['獵首', '皮革腰帶', '魔血'] },
        'zh-CN': { items: ['猎首', '皮革腰带', '魔血'] },
      });

      setActiveDisplayLocale('zh-TW');
      expect(translateItemName('Headhunter', 'poe1')).toBe('獵首');
      expect(translateItemName('猎首', 'poe1')).toBe('獵首');
      expect(translateItemName('Leather Belt', 'poe1')).toBe('皮革腰帶');

      setActiveDisplayLocale('zh-CN');
      expect(translateItemName('Headhunter', 'poe1')).toBe('猎首');
      expect(translateItemName('獵首', 'poe1')).toBe('猎首');
      expect(translateItemName('皮革腰帶', 'poe1')).toBe('皮革腰带');

      setActiveDisplayLocale('en');
      expect(translateItemName('獵首', 'poe1')).toBe('Headhunter');
      expect(translateItemName('猎首', 'poe1')).toBe('Headhunter');
      expect(translateItemName('皮革腰帶', 'poe1')).toBe('Leather Belt');
      expect(translateItemName('皮革腰带', 'poe1')).toBe('Leather Belt');
      expect(translateItemName('headhunter', 'poe1')).toBe('Headhunter');
    });

    it('驗證緊湊語系物品分片 (locales/{locale}/items.json) 無 icon 且體積縮減 >90%，並移除舊版 items_translate.json', () => {
      const legacyPoe1Bytes = 1_924_805; // 1.88 MB legacy poe1/items_translate.json baseline
      for (const version of ['poe1', 'poe2'] as const) {
        const legacyPath = new URL(
          `../public/json/${version}/items_translate.json`,
          import.meta.url,
        );
        expect(existsSync(legacyPath), `${version}/items_translate.json should be removed`).toBe(
          false,
        );

        for (const locale of ['en', 'zh-TW', 'zh-CN'] as const) {
          const shardUrl = new URL(
            `../public/json/${version}/locales/${locale}/items.json`,
            import.meta.url,
          );
          expect(existsSync(shardUrl), `${version} ${locale} items.json should exist`).toBe(true);
          const raw = readFileSync(shardUrl, 'utf8');
          const sizeBytes = statSync(shardUrl).size;
          expect(raw.includes('"icon"')).toBe(false);
          expect(sizeBytes).toBeLessThan(legacyPoe1Bytes * 0.1);
          const parsed = JSON.parse(raw);
          expect(Array.isArray(parsed.items)).toBe(true);
          expect(parsed.items.length).toBeGreaterThan(1000);
        }
      }

      const wxtConfig = readFileSync(new URL('../wxt.config.ts', import.meta.url), 'utf8');
      expect(wxtConfig.includes('items_translate.json')).toBe(false);
      expect(wxtConfig.includes('locales/*/items.json')).toBe(true);
    });
  });

  describe('multi-locale non-stat trade filters (zh-TW / zh-CN / en)', () => {
    it('依當前 Display Locale 輸出群組、欄位、選項與布林值', () => {
      setMockDictionaries('poe1', null, null);
      setMockDictionaries('poe2', null, null);

      setActiveDisplayLocale('zh-TW');
      expect(translateFilterGroup('type_filters', 'poe1')).toBe('類別過濾');
      expect(translateFilterKey('trade_filters.price', 'poe1')).toBe('直購價');
      expect(formatFilterValue({ option: 'true' }, 'corrupted', 'poe1')).toBe('是');
      expect(formatFilterValue({ option: false }, 'corrupted', 'poe1')).toBe('否');
      expect(formatFilterValue({ min: 10, option: 'divine' }, 'price', 'poe1')).toBe('≥ 10 神聖石');

      setActiveDisplayLocale('zh-CN');
      expect(translateFilterGroup('type_filters', 'poe1')).toBe('类型过滤器');
      expect(translateFilterGroup('equipment_filters', 'poe2')).toBe('装备过滤器');
      expect(translateFilterKey('trade_filters.price', 'poe1')).toBe('一口价');
      expect(formatFilterValue({ option: 'true' }, 'corrupted', 'poe1')).toBe('是');
      expect(formatFilterValue({ option: false }, 'corrupted', 'poe1')).toBe('否');
      expect(formatFilterValue({ min: 10, option: 'divine' }, 'price', 'poe1')).toBe('≥ 10 神圣石');
      expect(formatFilterValue({ option: 'staff' }, 'category', 'poe1')).toBe('长杖');

      setActiveDisplayLocale('en');
      expect(translateFilterGroup('type_filters', 'poe1')).toBe('Type Filters');
      expect(translateFilterGroup('equipment_filters', 'poe2')).toBe('Equipment Filters');
      expect(translateFilterKey('trade_filters.price', 'poe1')).toBe('Buyout Price');
      expect(translateFilterKey('misc_filters.ilvl', 'poe1')).toBe('Item Level');
      expect(formatFilterValue({ option: 'true' }, 'corrupted', 'poe1')).toBe('Yes');
      expect(formatFilterValue({ option: false }, 'corrupted', 'poe1')).toBe('No');
      expect(formatFilterValue({ min: 10, option: 'divine' }, 'price', 'poe1')).toBe(
        '≥ 10 Divine Orb',
      );
      expect(formatFilterValue({ option: 'staff' }, 'category', 'poe1')).toBe('Staff');
    });
  });

  describe('translateStat', () => {
    it('優先採用官方市集的寫法（正負向跟市集一致），查不到才用詞綴字典', () => {
      setMockDictionaries('poe2', {
        'explicit.stat_3639275092': [{ displayTemplate: '減少 #% 能力值需求' }],
        'explicit.stat_only_game': [{ displayTemplate: '遊戲詞綴' }],
      });
      setTradeLabelTestData({ version: 'poe2', officialStats: { en: { stats: {} } } });
      setTradeLabelTestData({
        version: 'poe2',
        officialStats: { 'zh-TW': { stats: { 'explicit.stat_3639275092': '增加#%能力值需求' } } },
      });

      expect(translateStat('explicit.stat_3639275092', 'poe2')).toBe('增加#%能力值需求');
      expect(translateStat('fractured.stat_3639275092', 'poe2')).toBe('增加#%能力值需求');
      expect(translateStat('explicit.stat_only_game', 'poe2')).toBe('遊戲詞綴');
    });

    it('支援直接查詢與 fractured / desecrated / enchant / rune fallback 至 explicit', () => {
      setMockDictionaries('poe2', {
        'explicit.stat_1234': [{ displayTemplate: '智慧提高 #%' }],
        'enchant.stat_direct': [{ displayTemplate: '已汙染附魔詞綴' }],
      });

      // 1. 直接命中
      expect(translateStat('enchant.stat_direct', 'poe2')).toBe('已汙染附魔詞綴');
      expect(translateStat('explicit.stat_1234', 'poe2')).toBe('智慧提高 #%');

      // 2. enchant fallback 至 explicit
      expect(translateStat('enchant.stat_1234', 'poe2')).toBe('智慧提高 #%');

      // 3. rune fallback 至 explicit
      expect(translateStat('rune.stat_1234', 'poe2')).toBe('智慧提高 #%');

      // 4. desecrated fallback 至 explicit
      expect(translateStat('desecrated.stat_1234', 'poe2')).toBe('智慧提高 #%');

      // 5. fractured fallback 至 explicit
      expect(translateStat('fractured.stat_1234', 'poe2')).toBe('智慧提高 #%');

      // 6. 未命中字典時移除前綴
      expect(translateStat('explicit.stat_unknown', 'poe2')).toBe('stat_unknown');
      expect(translateStat('enchant.stat_unknown', 'poe2')).toBe('stat_unknown');
    });
  });

  describe('translateStatLines', () => {
    it('只依 ||||| 將混合詞綴拆成多行，並把單一詞綴內的換行壓成空白維持單句完整', () => {
      setMockDictionaries('poe2', {
        'explicit.stat_hybrid': [{ displayTemplate: '增加 #% 物理傷害|||||+# 命中值' }],
        'explicit.stat_single': [{ displayTemplate: '智慧提高 #%' }],
        'explicit.stat_multiline': [
          { displayTemplate: '效果持續時間免疫點燃\\n使用時移除燃燒狀態' },
        ],
        'explicit.stat_official_wrap': [
          {
            displayTemplate:
              '每個此珠寶插槽和你職業起始位置間\n已配置的天賦點，增加此珠寶插槽 #% 效果。',
          },
        ],
      });
      expect(translateStatLines('explicit.stat_hybrid', 'poe2')).toEqual([
        '增加 #% 物理傷害',
        '+# 命中值',
      ]);
      expect(translateStatLines('explicit.stat_single', 'poe2')).toEqual(['智慧提高 #%']);
      expect(translateStatLines('explicit.stat_multiline', 'poe2')).toEqual([
        '效果持續時間免疫點燃 使用時移除燃燒狀態',
      ]);
      expect(translateStatLines('explicit.stat_official_wrap', 'poe2')).toEqual([
        '每個此珠寶插槽和你職業起始位置間 已配置的天賦點，增加此珠寶插槽 #% 效果。',
      ]);
      expect(translateStatLines('explicit.stat_missing', 'poe2')).toEqual(['stat_missing']);
    });
  });
});

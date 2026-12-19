import { beforeEach, describe, expect, it } from 'vitest';
import { readPublicJson } from './helpers/sales-workspace-fixtures';
import { createSaleModAnalyzer } from '@/components/market-analytics/sales-workspace/sale-mod-analyzer';
import type { SaleRecord } from '@/utils/market-analytics/sale-record';
import {
  implicitStatKeysOf,
  isUniquesArtifact,
  rollPercent,
  rollRangesOf,
  type EnglishStatMatch,
  type UniqueEntry,
} from '@/utils/market-analytics/unique-rolls';

const loadJson = readPublicJson;

const NOW = Date.parse('2026-12-10T12:00:00Z');

let seq = 0;
function sale(
  item: Record<string, unknown>,
  amount: number,
  realm: SaleRecord['realm'] = 'international',
): SaleRecord {
  seq += 1;
  return {
    gameVersion: 'poe1',
    realm,
    league: 'Keepers',
    account: 'Exile#1234',
    itemId: seq.toString(16).padStart(64, '0'),
    soldAt: NOW,
    capturedAt: NOW,
    item,
    price: { amount, currency: 'divine' },
    valuation: {
      source: 'poe-ninja',
      primary: 'chaos',
      currencyRate: 200,
      divineRate: 200,
      lockedAt: NOW,
    },
  };
}

beforeEach(() => {
  seq = 0;
});

/** 假的英文比對器：`#% increased Damage` 一類句型，`reduced` 轉成負數，兩個數值取平均 */
const fakeMatch: EnglishStatMatch = (text) => {
  const numbers = [...text.matchAll(/-?\d+(?:\.\d+)?/g)].map((match) => Number(match[0]));
  if (numbers.length === 0) return undefined;
  const sign = /reduced/.test(text) ? -1 : 1;
  const template = text.replace(/-?\d+(?:\.\d+)?/g, '#').replace('reduced', 'increased');
  return {
    statId: `explicit.${template}`,
    value: (sign * numbers.reduce((sum, n) => sum + n, 0)) / numbers.length,
  };
};

const line = (text: string, ranges: Array<[number, number]>, variants?: number[]) => ({
  text,
  template: text.replace(/\(-?[\d.]+--?[\d.]+\)|-?\d+(?:\.\d+)?/g, '#'),
  ranges,
  ...(variants ? { variants } : {}),
});

describe('傳奇詞綴擲值的範圍與百分比', () => {
  const entry: UniqueEntry = {
    name: 'Test Unique',
    base: 'Leather Cap',
    variants: ['Pre 3.0.0', 'Current'],
    implicits: [],
    explicits: [
      line('(10-20)% increased Damage', [[10, 20]], [1]),
      line('(30-40)% increased Damage', [[30, 40]], [2]),
      line('(10-20)% reduced Mana Cost', [[10, 20]]),
      line('Adds (1-3) to (10-14) Fire Damage', [
        [1, 3],
        [10, 14],
      ]),
      line('+10% to Item Rarity', [[10, 10]]),
    ],
  };
  const ranges = rollRangesOf([entry], fakeMatch);

  it('固定數值不列入；每條範圍記下兩端數值與是否為目前版本', () => {
    expect(ranges.map((range) => [range.statKey, range.low, range.high, range.current])).toEqual([
      ['#% increased Damage', 10, 20, false],
      ['#% increased Damage', 30, 40, true],
      ['#% increased Mana Cost', -10, -20, true],
      ['Adds # to # Fire Damage', 5.5, 8.5, true],
    ]);
  });

  it('只用目前版本的範圍：舊版數值與範圍外都不猜', () => {
    expect(rollPercent(ranges, 'explicit', 'explicit.#% increased Damage', 35)).toBe(50);
    expect(rollPercent(ranges, 'explicit', 'explicit.#% increased Damage', 20)).toBeUndefined();
    expect(rollPercent(ranges, 'explicit', 'explicit.#% increased Damage', 25)).toBeUndefined();
    expect(rollPercent(ranges, 'implicit', 'explicit.#% increased Damage', 35)).toBeUndefined();
  });

  it('同時存在的選項變體（不是舊版）都算目前版本', () => {
    const options: UniqueEntry = {
      name: 'Options',
      base: 'Onyx Amulet',
      variants: ['Physical', 'Fire', 'Legacy of Amethyst'],
      implicits: [],
      explicits: [
        line('(10-20)% increased Damage', [[10, 20]], [1]),
        line('(30-40)% increased Damage', [[30, 40]], [2]),
        line('(50-60)% increased Damage', [[50, 60]], [3]),
      ],
    };
    const optionRanges = rollRangesOf([options], fakeMatch);
    expect(optionRanges.map((range) => range.current)).toEqual([true, true, true]);
    expect(rollPercent(optionRanges, 'explicit', 'explicit.#% increased Damage', 15)).toBe(50);
  });

  it('括號內 (Pre x.y)、尾段 Pre x.y、Pre.x.y 與純版號變體都視為舊版', () => {
    const legacyShapes: UniqueEntry = {
      name: 'Legacy Shapes',
      base: 'Composite Bow',
      variants: [
        '0.2.0',
        '0.2.0b',
        'Pre.3.19.0',
        'Fire (Pre 0.2.1 )',
        'Avoid Elemental Damage Pre 3.26.0',
        'Current',
        'Fire',
      ],
      implicits: [],
      explicits: [
        line('(10-20)% increased Damage', [[10, 20]], [1]),
        line('(20-30)% increased Damage', [[20, 30]], [2]),
        line('(30-40)% increased Damage', [[30, 40]], [3]),
        line('(40-50)% increased Damage', [[40, 50]], [4]),
        line('(50-60)% increased Damage', [[50, 60]], [5]),
        line('(60-70)% increased Damage', [[60, 70]], [6]),
        line('(70-80)% increased Damage', [[70, 80]], [7]),
      ],
    };
    const shapeRanges = rollRangesOf([legacyShapes], fakeMatch);
    expect(shapeRanges.map((range) => range.current)).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
      true,
    ]);
    expect(
      rollPercent(shapeRanges, 'explicit', 'explicit.#% increased Damage', 15),
    ).toBeUndefined();
    expect(rollPercent(shapeRanges, 'explicit', 'explicit.#% increased Damage', 65)).toBe(50);
  });

  it('範圍跨過 0 的詞綴：負的那端改成相反寫法再比對', () => {
    const crossing: UniqueEntry = {
      name: 'Crossing',
      base: 'Silver Flask',
      implicits: [],
      explicits: [line('(-10-10)% reduced Charges per use', [[-10, 10]])],
    };
    const crossingRanges = rollRangesOf([crossing], fakeMatch);
    expect(crossingRanges.map((range) => [range.low, range.high])).toEqual([[10, -10]]);
    // 5% increased = 數值 5，落在 10（最小值端）到 -10（最大值端）的 25%
    expect(
      rollPercent(crossingRanges, 'explicit', 'explicit.#% increased Charges per use', 5),
    ).toBe(25);
  });

  it('負向詞綴與兩個數值的詞綴依寫法的最小值到最大值計算', () => {
    expect(rollPercent(ranges, 'explicit', 'explicit.#% increased Mana Cost', -18)).toBe(80);
    expect(rollPercent(ranges, 'explicit', 'fractured.Adds # to # Fire Damage', 7)).toBe(50);
  });

  it('只接受有 uniques 陣列且詞綴格式正確的資料', () => {
    expect(isUniquesArtifact({ uniques: [entry] })).toBe(true);
    expect(
      isUniquesArtifact({
        uniques: [{ name: 'X', implicits: [], explicits: [{}] }],
      }),
    ).toBe(false);
    expect(isUniquesArtifact({})).toBe(false);
  });
});

const HELMET_ICON =
  'https://web.poecdn.com/gen/image/' +
  btoa(JSON.stringify([25, 14, { f: '2DItems/Armours/Helmets/HelmetDex1' }]))
    .replace(/\+/g, '-')
    .replace(/\//g, '_') +
  '/abc/Item.png';

const analyzer = createSaleModAnalyzer(loadJson);

/** 以真實遊戲資料分析一筆售出（顯示語言英文，不翻譯） */
async function analyze(record: SaleRecord) {
  const prepared = await analyzer.prepare(record.gameVersion, record.realm, 'en');
  return prepared.analyze(record);
}

const goldrim = (explicitMods: string[]) => ({
  name: 'Goldrim',
  typeLine: 'Leather Cap',
  baseType: 'Leather Cap',
  rarity: 'Unique',
  frameType: 3,
  icon: HELMET_ICON,
  explicitMods,
});

describe('傳奇詞綴擲值（真實 uniques.json 與遊戲資料）', () => {
  it('國際服：依 PoB 範圍算出擲值，固定數值與範圍外的不標', async () => {
    // Goldrim：+(30-50) to Evasion Rating、+10% to Item Rarity、+(30-40)% to all Elemental Resistances
    const mods = await analyze(
      sale(
        goldrim([
          '+40 to Evasion Rating',
          '+10% to Item Rarity',
          '+38% to all Elemental Resistances',
        ]),
        1,
      ),
    );
    expect(mods.map((mod) => [mod.text, mod.value, mod.roll])).toEqual([
      ['+40 to Evasion Rating', 40, 50],
      ['+10% to Item Rarity', 10, undefined],
      ['+38% to all Elemental Resistances', 38, 80],
    ]);

    const outOfRange = await analyze(sale(goldrim(['+60 to Evasion Rating']), 1));
    expect(outOfRange[0].roll).toBeUndefined();
  });

  it('台服：中文傳奇名稱先換回英文再查範圍', async () => {
    // 獸腹（Belly of the Beast）：(30-40)% increased maximum Life、+(10-15)% to all Elemental Resistances
    const mods = await analyze(
      sale(
        {
          name: '獸腹',
          typeLine: '龍鱗全甲',
          rarity: 'Unique',
          frameType: 3,
          explicitMods: ['增加 40% 最大生命', '+10% 全部元素抗性'],
        },
        1,
        'garena-tw',
      ),
    );
    expect(mods.map((mod) => mod.roll)).toEqual([100, 0]);
  });

  it('台服：中文名稱同時是命運卡與傳奇時，挑 PoB 有的那個（王者之刃＝Kingmaker）', async () => {
    // Kingmaker 目前版本：(300-360)% increased Physical Damage、(7-12)% increased Attack Speed
    const mods = await analyze(
      sale(
        {
          name: '王者之刃',
          typeLine: '暴君之斧',
          rarity: 'Unique',
          frameType: 3,
          explicitMods: ['增加 330% 物理傷害', '增加 12% 攻擊速度'],
        },
        1,
        'garena-tw',
      ),
    );
    expect(mods.map((mod) => mod.roll)).toEqual([50, 100]);
  });

  it('非傳奇物品不算擲值', async () => {
    const mods = await analyze(
      sale({ ...goldrim(['+40 to Evasion Rating']), rarity: 'Rare', frameType: 2 }, 1),
    );
    expect(mods[0].roll).toBeUndefined();
  });
});

describe('瓦詞', () => {
  it('PoB 記錄的固定詞綴（含固定數值）都列入原本的固定詞綴', () => {
    const entry: UniqueEntry = {
      name: 'Implicit Unique',
      base: 'Onyx Amulet',
      implicits: [
        line('+(10-16) to all Attributes', [[10, 16]]),
        line('+10% to Item Rarity', [[10, 10]]),
      ],
      explicits: [line('(10-20)% increased Damage', [[10, 20]])],
    };
    expect([...(implicitStatKeysOf([entry], fakeMatch) ?? [])]).toEqual([
      '+# to all Attributes',
      '+#% to Item Rarity',
    ]);
    // 有一條原本的固定詞綴對不到代碼時無法判斷，不回傳清單
    const unmatched: EnglishStatMatch = (text, group) =>
      text.includes('Rarity') ? undefined : fakeMatch(text, group);
    expect(implicitStatKeysOf([entry], unmatched)).toBeUndefined();
  });

  it('真實資料：腐化 Astramentis 上 PoB 沒有的固定詞綴才標成瓦詞，沒腐化的不標', async () => {
    const astramentis = (implicitMods: string[], corrupted: boolean) => ({
      name: 'Astramentis',
      typeLine: 'Onyx Amulet',
      baseType: 'Onyx Amulet',
      rarity: 'Unique',
      frameType: 3,
      implicitMods,
      explicitMods: ['+90 to all Attributes'],
      ...(corrupted ? { corrupted: true } : {}),
    });
    const corruptionOf = async (item: Record<string, unknown>) =>
      (await analyze(sale(item, 1))).map((mod) => [mod.domain, mod.corruption ?? false]);
    expect(await corruptionOf(astramentis(['+12 to all Attributes'], true))).toEqual([
      ['implicit', false],
      ['explicit', false],
    ]);
    expect(await corruptionOf(astramentis(['+1 to Maximum Power Charges'], true))).toEqual([
      ['implicit', true],
      ['explicit', false],
    ]);
    expect(await corruptionOf(astramentis(['+1 to Maximum Power Charges'], false))).toEqual([
      ['implicit', false],
      ['explicit', false],
    ]);
  });
});

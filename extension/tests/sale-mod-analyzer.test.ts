import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSaleModAnalyzer } from '@/components/market-analytics/sales-workspace/sale-mod-analyzer';
import type { SaleRecord } from '@/utils/market-analytics/sale-record';
import {
  getLocaleItemsAssetPath,
  getLocaleTradeStatsAssetPath,
  getModsTiersAssetPath,
  getStatAliasesAssetPath,
  getUniquesAssetPath,
} from '@/utils/trade-context';
import { readPublicJson, resetSaleSeq, sale } from './helpers/sales-workspace-fixtures';

/** 以真實資料回應，並記錄每個路徑讀了幾次；`failOnce` 裡的路徑第一次讀取失敗 */
function countingLoader(failOnce: readonly string[] = []) {
  const counts = new Map<string, number>();
  const pendingFailures = new Set(failOnce);
  const loadJson = async (path: string) => {
    counts.set(path, (counts.get(path) ?? 0) + 1);
    if (pendingFailures.delete(path)) throw new Error(`暫時讀不到 ${path}`);
    return readPublicJson(path);
  };
  return { loadJson, countOf: (path: string) => counts.get(path) ?? 0 };
}

const HELMET_ICON =
  'https://web.poecdn.com/gen/image/' +
  btoa(JSON.stringify([25, 14, { f: '2DItems/Armours/Helmets/HelmetStr1' }]))
    .replace(/\+/g, '-')
    .replace(/\//g, '_') +
  '/abc/Item.png';

/** PoE 1 頭盔：生命 +95 是 T4（85–99） */
const rareHelmet = () =>
  sale({
    item: {
      name: 'Doom Visor',
      typeLine: 'Royal Burgonet',
      baseType: 'Royal Burgonet',
      rarity: 'Rare',
      frameType: 2,
      icon: HELMET_ICON,
      explicitMods: ['+95 to maximum Life'],
    },
  });

/** Goldrim：+(30-50) to Evasion Rating，+40 是 50% */
const goldrim = (realm: SaleRecord['realm'] = 'international') =>
  sale({
    realm,
    item:
      realm === 'international'
        ? {
            name: 'Goldrim',
            typeLine: 'Leather Cap',
            rarity: 'Unique',
            frameType: 3,
            explicitMods: ['+40 to Evasion Rating'],
          }
        : // 獸腹（Belly of the Beast）：(30-40)% increased maximum Life
          {
            name: '獸腹',
            typeLine: '龍鱗全甲',
            rarity: 'Unique',
            frameType: 3,
            explicitMods: ['增加 40% 最大生命'],
          },
  });

beforeEach(() => {
  resetSaleSeq();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Sale Mod Analyzer：遊戲資料分片', () => {
  it('中文傳奇查詢與顯示翻譯共用同一份 items.json 對照', async () => {
    const { loadJson, countOf } = countingLoader();
    const analyzer = createSaleModAnalyzer(loadJson);

    const taiwan = await analyzer.prepare('poe1', 'garena-tw', 'zh-TW');
    const international = await analyzer.prepare('poe1', 'international', 'zh-TW');

    expect(taiwan.analyze(goldrim('garena-tw'))[0].roll).toBe(100);
    expect(international.localizer.name("Watcher's Eye")).toBe('看守之眼');
    expect(countOf(getLocaleItemsAssetPath('poe1', 'zh-TW'))).toBe(1);
    expect(countOf(getLocaleItemsAssetPath('poe1', 'en'))).toBe(1);
  });

  it('跨繁中與簡中伺服器對齊時，英文 items.json 只讀一次', async () => {
    const { loadJson, countOf } = countingLoader();
    const analyzer = createSaleModAnalyzer(loadJson);

    await analyzer.prepare('poe1', 'garena-tw', 'zh-TW');
    await analyzer.prepare('poe1', 'tencent', 'zh-CN');

    expect(countOf(getLocaleItemsAssetPath('poe1', 'en'))).toBe(1);
    expect(countOf(getLocaleItemsAssetPath('poe1', 'zh-TW'))).toBe(1);
    expect(countOf(getLocaleItemsAssetPath('poe1', 'zh-CN'))).toBe(1);
  });

  it('台服的帳本不翻譯；國際服只在中文顯示語言時翻譯', async () => {
    const analyzer = createSaleModAnalyzer(readPublicJson);
    const taiwan = await analyzer.prepare('poe1', 'garena-tw', 'zh-TW');
    const english = await analyzer.prepare('poe1', 'international', 'en');
    expect(taiwan.localizer.name("Watcher's Eye")).toBe("Watcher's Eye");
    expect(english.localizer.name("Watcher's Eye")).toBe("Watcher's Eye");
  });

  it('階級表讀取失敗只少了階級，下一次 prepare 會重試', async () => {
    const tiers = getModsTiersAssetPath('poe1');
    const { loadJson, countOf } = countingLoader([tiers]);
    const analyzer = createSaleModAnalyzer(loadJson);

    const first = await analyzer.prepare('poe1', 'international', 'en');
    const degraded = first.analyze(rareHelmet());
    expect(degraded).toMatchObject([{ key: 'explicit:stat_3299347043', value: 95 }]);
    expect(degraded[0].tier).toBeUndefined();
    expect(first.analyze(goldrim())[0].roll).toBe(50);

    const second = await analyzer.prepare('poe1', 'international', 'en');
    expect(second.analyze(rareHelmet())[0].tier).toBe(4);
    expect(countOf(tiers)).toBe(2);
  });

  it('比對器讀取失敗時改用數字換成 # 的句型分組，下一次 prepare 會重試', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const stats = getLocaleTradeStatsAssetPath('poe1', 'en');
    const { loadJson } = countingLoader([stats]);
    const analyzer = createSaleModAnalyzer(loadJson);

    const degraded = (await analyzer.prepare('poe1', 'international', 'en')).analyze(rareHelmet());
    expect(degraded).toEqual([
      {
        key: 'explicit:# to maximum life',
        domain: 'explicit',
        label: '# to maximum Life',
        text: '+95 to maximum Life',
        value: 95,
      },
    ]);
    expect(warn).toHaveBeenCalledTimes(1);

    const recovered = (await analyzer.prepare('poe1', 'international', 'en')).analyze(rareHelmet());
    expect(recovered).toMatchObject([{ key: 'explicit:stat_3299347043', tier: 4 }]);
  });

  it('傳奇範圍讀取失敗只少了擲值，下一次 prepare 會重試', async () => {
    const { loadJson } = countingLoader([getUniquesAssetPath('poe1')]);
    const analyzer = createSaleModAnalyzer(loadJson);

    const first = await analyzer.prepare('poe1', 'international', 'en');
    expect(first.analyze(goldrim())).toMatchObject([
      { key: 'explicit:stat_2144192055', value: 40 },
    ]);
    expect(first.analyze(goldrim())[0].roll).toBeUndefined();
    expect(first.analyze(rareHelmet())[0].tier).toBe(4);

    const second = await analyzer.prepare('poe1', 'international', 'en');
    expect(second.analyze(goldrim())[0].roll).toBe(50);
  });

  it('物品譯名讀取失敗時顯示原文，詞綴分析照常，下一次 prepare 會重試', async () => {
    const { loadJson } = countingLoader([getLocaleItemsAssetPath('poe1', 'zh-TW')]);
    const analyzer = createSaleModAnalyzer(loadJson);

    const first = await analyzer.prepare('poe1', 'international', 'zh-TW');
    expect(first.localizer.name("Watcher's Eye")).toBe("Watcher's Eye");
    expect(first.analyze(rareHelmet())).toMatchObject([{ text: '+95 to maximum Life', tier: 4 }]);

    const second = await analyzer.prepare('poe1', 'international', 'zh-TW');
    expect(second.localizer.name("Watcher's Eye")).toBe('看守之眼');
  });

  it('詞綴譯文補強分片暫時失敗時仍保留可用翻譯，且不留快取讓下次 prepare 重試', async () => {
    const aliases = getStatAliasesAssetPath('poe1');
    const { loadJson, countOf } = countingLoader([aliases]);
    const analyzer = createSaleModAnalyzer(loadJson);

    const first = await analyzer.prepare('poe1', 'international', 'zh-TW');
    expect(first.localizer.name("Watcher's Eye")).toBe('看守之眼');
    expect(first.analyze(rareHelmet())).toMatchObject([{ text: '+95 最大生命', tier: 4 }]);
    expect(countOf(aliases)).toBe(1);

    const second = await analyzer.prepare('poe1', 'international', 'zh-TW');
    expect(second).not.toBe(first);
    expect(countOf(aliases)).toBe(2);

    const third = await analyzer.prepare('poe1', 'international', 'zh-TW');
    expect(third).toBe(second);
    expect(countOf(aliases)).toBe(2);
  });

  it('同一個準備好的分析器對同一筆紀錄回傳同一份結果', async () => {
    const prepared = await createSaleModAnalyzer(readPublicJson).prepare(
      'poe1',
      'international',
      'en',
    );
    const record = rareHelmet();
    expect(prepared.analyze(record)).toBe(prepared.analyze(record));
  });

  it('資料齊全時，同一帳本再次載入會沿用上次的結果；缺資料的載入不沿用', async () => {
    const tiers = getModsTiersAssetPath('poe1');
    const { loadJson } = countingLoader([tiers]);
    const analyzer = createSaleModAnalyzer(loadJson);
    const record = rareHelmet();

    const degraded = await analyzer.prepare('poe1', 'international', 'en');
    const complete = await analyzer.prepare('poe1', 'international', 'en');
    expect(complete).not.toBe(degraded);
    expect(complete.analyze(record)[0]?.tier).toBe(4);

    const again = await analyzer.prepare('poe1', 'international', 'en');
    expect(again).toBe(complete);
    expect(again.analyze(record)).toBe(complete.analyze(record));
    // 換了顯示語言就是另一份準備
    expect(await analyzer.prepare('poe1', 'international', 'zh-TW')).not.toBe(complete);
  });
});

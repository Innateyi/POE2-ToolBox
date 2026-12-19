import { describe, expect, it } from 'vitest';
import {
  anchorTierOf,
  combineStatWeights,
  computeMarketWeights,
  tierWeightOf,
} from '@/utils/similar-item-search';
import {
  chestDraft,
  chestResult,
  englishStatText,
  referenceStat,
} from './helpers/similar-search-fixtures';

describe('similar-item-search weights', () => {
  it('tierWeightOf 依階級遞減，無階級回傳中性權重 1', () => {
    expect(tierWeightOf(1)).toBe(1.3);
    expect(tierWeightOf(2)).toBe(1.15);
    expect(tierWeightOf(3)).toBe(1.0);
    expect(tierWeightOf(4)).toBe(0.6);
    expect(tierWeightOf(9)).toBe(0.6);
    expect(tierWeightOf(undefined)).toBe(1.0);
  });

  it('anchorTierOf 只在參考詞綴出現 T1 或 T2 時回傳最佳階級，忽略非參考與 T3+', () => {
    const t1Stat = referenceStat('explicit.stat_a', 100);
    const t2Stat = { ...referenceStat('explicit.stat_b', 100), tier: 2 };
    const t3Stat = { ...referenceStat('explicit.stat_c', 100), tier: 3 };
    const reqT1 = { ...referenceStat('explicit.stat_req', 100), role: 'required' as const };
    const ignT1 = { ...referenceStat('explicit.stat_ign', 100), role: 'ignored' as const };

    expect(anchorTierOf([t3Stat, t2Stat, t1Stat])).toBe(1);
    expect(anchorTierOf([reqT1, ignT1, t3Stat, t2Stat])).toBe(2);
    expect(anchorTierOf([reqT1, t3Stat])).toBeUndefined();
    expect(anchorTierOf([{ ...t1Stat, tier: undefined }])).toBeUndefined();
  });

  it('computeMarketWeights 依達標／未達標樣本中位價比計算對數權重並夾限於 [1, 4]', () => {
    const draft = chestDraft();
    // 生命達標（≥50%）的樣本中位價為 100c，未達標（<50%）為 10c → 1 + ln(10) ≈ 3.303
    // 抗性在兩組都有高有低（中位價相等）→ 1
    // 閃避全部樣本都有 → 單側不足 3 筆 → 1
    const samples = [
      { item: chestResult('h1', { life: 95, fire: 80, evasion: 50 }).item, price: 80 },
      { item: chestResult('h2', { life: 90, fire: 20, evasion: 50 }).item, price: 100 },
      { item: chestResult('h3', { life: 85, fire: 85, evasion: 50 }).item, price: 120 },
      { item: chestResult('l1', { life: 10, fire: 90, evasion: 50 }).item, price: 8 },
      { item: chestResult('l2', { life: 0, fire: 10, evasion: 50 }).item, price: 10 },
      { item: chestResult('l3', { life: 20, fire: 15, evasion: 50 }).item, price: 12 },
    ];
    const weights = computeMarketWeights(draft, samples, { englishStatText });
    expect(weights['pseudo.pseudo_total_life']).toBeCloseTo(1 + Math.log(10), 3);
    expect(weights['explicit.stat_124859000']).toBe(1);

    // 極端價差（10000x）上限夾在 4
    const extreme = [
      { item: chestResult('e1', { life: 100 }).item, price: 10000 },
      { item: chestResult('e2', { life: 100 }).item, price: 10000 },
      { item: chestResult('e3', { life: 100 }).item, price: 10000 },
      { item: chestResult('c1', { life: 0 }).item, price: 1 },
      { item: chestResult('c2', { life: 0 }).item, price: 1 },
      { item: chestResult('c3', { life: 0 }).item, price: 1 },
    ];
    expect(
      computeMarketWeights(draft, extreme, { englishStatText })['pseudo.pseudo_total_life'],
    ).toBe(4);
  });

  it('combineStatWeights 將 Tier 權重與市場權重相乘', () => {
    const stats = [
      { ...referenceStat('a', 100), tier: 1 },
      { ...referenceStat('b', 100), tier: 3 },
      { ...referenceStat('c', 100), role: 'required' as const },
    ];
    expect(combineStatWeights(stats, { a: 2, b: 1.5 })).toEqual({
      a: 2.6,
      b: 1.5,
    });
  });
});

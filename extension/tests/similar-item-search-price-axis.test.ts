import { describe, expect, it } from 'vitest';
import {
  basePriceReading,
  draftEquals,
  orderingPriceReading,
  paretoChartForBatch,
  priceAxisSourcesOf,
  rankSimilarityBatch,
  type CandidateEvaluation,
  type FetchedResult,
  type SimilarBatch,
} from '@/utils/similar-item-search';
import { chestDraft, englishStatText, referenceStat } from './helpers/similar-search-fixtures';

const priced = (id: string, amount: number, currency = 'chaos'): FetchedResult => ({
  id,
  item: { id, name: id, typeLine: 'Eelskin Tunic' },
  listing: { price: { amount, currency } },
});

const evaluation = (similarity: number): CandidateEvaluation => ({
  similarity,
  excess: 0,
  marks: {},
});

const toDivine = (currency: string, amount: number) =>
  currency === 'divine' ? amount : currency === 'chaos' ? amount / 100 : undefined;
const toChaos = (currency: string, amount: number) =>
  currency === 'chaos' ? amount : currency === 'divine' ? amount * 100 : undefined;

describe('Price Axis：各用途挑哪一條價格軸', () => {
  it('排序用神聖石優先，欄位排序與 Pareto 用官方基準通貨優先', () => {
    const sources = priceAxisSourcesOf({
      convertToDivine: toDivine,
      convertToBase: toChaos,
      sameCurrency: 'exalted',
    });
    const entry = priced('a', 200);
    expect(orderingPriceReading(sources)?.priceOf(entry)).toBe(2);
    expect(basePriceReading(sources)?.priceOf(entry)).toBe(200);
  });

  it('沒有匯率時兩種用途都退回同幣別，其他通貨換算不了', () => {
    const sources = priceAxisSourcesOf({ sameCurrency: 'divine' });
    expect(orderingPriceReading(sources)?.priceOf(priced('a', 3, 'divine'))).toBe(3);
    expect(basePriceReading(sources)?.priceOf(priced('b', 3, 'chaos'))).toBeUndefined();
    expect(basePriceReading(sources)?.convert?.('divine', 2)).toBe(2);
  });

  it('沒有任何價格來源時沒有價格軸', () => {
    expect(orderingPriceReading({})).toBeUndefined();
    expect(basePriceReading({})).toBeUndefined();
  });
});

describe('paretoChartForBatch', () => {
  const draft = chestDraft();
  const batchOf = (kind: SimilarBatch['kind'], prices: number[]): SimilarBatch => ({
    key: kind,
    kind,
    total: prices.length,
    inexact: false,
    results: prices.map((price, index) => ({
      id: `r${index}`,
      entry: priced(`r${index}`, price),
      similarity: 0.5 + index * 0.1,
      excess: 0,
      marks: {},
    })),
  });
  const sources = priceAxisSourcesOf({ convertToBase: toChaos });

  it('我的搜尋（沒有批次）不提供', () => {
    expect(paretoChartForBatch(undefined, draft, sources)).toBeUndefined();
  });

  it('彙整批次同價也提供，單一批次沒有實質價差時不提供', () => {
    expect(paretoChartForBatch(batchOf('similarity', [10, 10]), draft, sources)).toBeDefined();
    expect(paretoChartForBatch(batchOf('strict', [10, 10.4]), draft, sources)).toBeUndefined();
    expect(paretoChartForBatch(batchOf('strict', [10, 20]), draft, sources)).toBeDefined();
  });
});

describe('rankSimilarityBatch：重用 CandidateEvaluator 的評估', () => {
  const draft = chestDraft();
  const entries = [priced('cheap', 10), priced('close', 100)];
  const evaluations = new Map([
    ['cheap', evaluation(0.7)],
    ['close', evaluation(0.95)],
  ]);

  it('依相似度排序時只看評估分數', () => {
    const ranked = rankSimilarityBatch(draft, entries, {
      sortMode: 'similarity',
      pricing: {},
      evaluations,
      englishStatText,
    });
    expect(ranked.map((result) => result.id)).toEqual(['close', 'cheap']);
    expect(ranked[0].similarity).toBe(0.95);
  });

  it('依價格排序時使用 Price Axis 的排序軸', () => {
    const ranked = rankSimilarityBatch(draft, entries, {
      sortMode: 'price',
      pricing: priceAxisSourcesOf({ convertToDivine: toDivine }),
      evaluations,
      englishStatText,
    });
    expect(ranked.map((result) => result.id)).toEqual(['cheap', 'close']);
  });

  it('缺少任一件的評估時拋錯，不默默重新計分', () => {
    expect(() =>
      rankSimilarityBatch(draft, entries, {
        pricing: {},
        evaluations: new Map([['cheap', evaluation(0.7)]]),
        englishStatText,
      }),
    ).toThrow(/close/);
  });
});

describe('draftEquals', () => {
  it('內容相同的兩份草稿相等', () => {
    expect(draftEquals(chestDraft(), chestDraft())).toBe(true);
  });

  it('容許值、預算、stat 門檻或屬性開關不同時不相等', () => {
    const base = chestDraft();
    expect(draftEquals(base, chestDraft({ tolerance: 70 }))).toBe(false);
    expect(draftEquals(base, chestDraft({ budget: { max: 5, currency: 'divine' } }))).toBe(false);
    const lowerLife = [referenceStat('pseudo.pseudo_total_life', 100, 70), ...base.stats.slice(1)];
    expect(draftEquals(base, chestDraft({ stats: lowerLife }))).toBe(false);
    const withProperty = chestDraft({
      properties: [{ id: 'ar', value: 100, enabled: true, threshold: 80, customized: false }],
    });
    const disabled = chestDraft({
      properties: [{ ...withProperty.properties[0], enabled: false }],
    });
    expect(draftEquals(withProperty, disabled)).toBe(false);
  });
});

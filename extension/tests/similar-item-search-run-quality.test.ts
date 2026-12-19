import { describe, expect, it } from 'vitest';
import {
  orderBySimilarity,
  runSimilarSearch,
  type CandidateEvaluator,
  type FetchedResult,
  type SimilarTradeTransport,
  type TransportOutcome,
  type WeightProvider,
} from '@/utils/similar-item-search';
import { chestDraft, chestResult, englishStatText } from './helpers/similar-search-fixtures';

type Filter = { id: string; value?: Record<string, number> };
type Query = {
  stats: { type: string; filters: Filter[]; value?: { min?: number } }[];
  filters?: {
    trade_filters?: { filters?: { price?: { min?: number; max?: number; option?: string } } };
  };
};

interface ScriptedSearch {
  total: number;
  ids?: string[];
}

function scriptedTransport(script: ScriptedSearch[], items: Record<string, FetchedResult> = {}) {
  const searches: { query: Query; sort: Record<string, string> }[] = [];
  let index = 0;
  const transport: SimilarTradeTransport = {
    async search(body): Promise<TransportOutcome<{ id: string; result: string[]; total: number }>> {
      searches.push({ query: body.query as Query, sort: body.sort as Record<string, string> });
      const step = script[index++];
      if (!step) throw new Error(`unexpected search #${index}`);
      const ids =
        step.ids ??
        Array.from({ length: Math.min(step.total, 100) }, (_, n) => `s${index}_${n + 1}`);
      return { ok: true, data: { id: `q${index}`, result: ids, total: step.total } };
    },
    async fetch(ids) {
      return {
        ok: true,
        data: ids.map((id) => items[id] ?? chestResult(id, { life: 100, fire: 90, evasion: 50 })),
      };
    },
  };
  return { transport, searches };
}

const groupOf = (entry: { query: Query }, type: string) =>
  entry.query.stats.find((group) => group.type === type);
const hasSoftFloors = (entry: { query: Query }) =>
  groupOf(entry, 'count')?.filters.some((filter) => Object.keys(filter.value ?? {}).length > 0) ??
  false;
const priceOf = (entry: { query: Query }) => entry.query.filters?.trade_filters?.filters?.price;

const priced = (
  id: string,
  lines: Parameters<typeof chestResult>[1],
  amount: number | undefined,
  currency = 'chaos',
): FetchedResult => ({
  ...chestResult(id, lines),
  listing:
    amount === undefined
      ? { hideout_token: `token-${id}` }
      : { price: { amount, currency }, hideout_token: `token-${id}` },
});

describe('放寬 count 群組的軟下限與 0 筆重試', () => {
  it('軟下限的 count 查無結果時，先以同一個 countMin 不帶數值重查，再降 countMin', async () => {
    const { transport, searches } = scriptedTransport([
      { total: 0 }, // strict
      { total: 0 }, // floor count(2) 軟下限
      { total: 0 }, // floor count(2) 不帶數值
      { total: 8 }, // floor count(1)
    ]);
    const result = await runSimilarSearch(chestDraft(), { transport, englishStatText });
    expect(result.reason).toBe('enough');
    expect(searches.slice(1).map((entry) => groupOf(entry, 'count')?.value?.min)).toEqual([
      2, 2, 1,
    ]);
    expect(searches.slice(1).map(hasSoftFloors)).toEqual([true, false, false]);
  });

  it('軟下限有結果時，ceiling 與階梯沿用軟下限', async () => {
    const floorIds = Array.from({ length: 10 }, (_, n) => `f${n}`);
    const ceilingIds = Array.from({ length: 10 }, (_, n) => `c${n}`);
    const items: Record<string, FetchedResult> = {};
    floorIds.forEach((id) => (items[id] = priced(id, { life: 60, fire: 50, evasion: 30 }, 5)));
    ceilingIds.forEach((id) => (items[id] = priced(id, { life: 100, fire: 90, evasion: 50 }, 500)));
    const { transport, searches } = scriptedTransport(
      [
        { total: 0 },
        { total: 300, ids: floorIds },
        { total: 300, ids: ceilingIds },
        { total: 50 },
        { total: 50 },
        { total: 50 },
      ],
      items,
    );
    await runSimilarSearch(chestDraft(), {
      transport,
      englishStatText,
      priceInBase: (entry) =>
        (entry.listing as { price?: { amount?: number } } | undefined)?.price?.amount,
    });
    expect(searches.length).toBeGreaterThan(3);
    expect(searches.slice(1).every(hasSoftFloors)).toBe(true);
  });
});

describe('可注入的 WeightProvider 與 CandidateEvaluator', () => {
  it('自訂 WeightProvider 的倍率與分母直接進入伺服器端 weight 群組', async () => {
    const calls: number[] = [];
    const weightProvider: WeightProvider = {
      weigh: ({ draft, samples }) => {
        calls.push(samples.length);
        return {
          multipliers: Object.fromEntries(
            draft.stats.filter((stat) => stat.role === 'reference').map((stat) => [stat.key, 3]),
          ),
          divisors: { 'pseudo.pseudo_total_life': 200 },
          usedMarketWeights: true,
        };
      },
    };
    const { transport, searches } = scriptedTransport([{ total: 25 }]);
    const result = await runSimilarSearch(chestDraft({ goal: 'upgrade' }), {
      transport,
      englishStatText,
      weightProvider,
    });
    const weights = Object.fromEntries(
      groupOf(searches[0], 'weight')!.filters.map((filter) => [filter.id, filter.value?.weight]),
    );
    expect(weights['pseudo.pseudo_total_life']).toBeCloseTo(3 / 200, 6);
    expect(weights['explicit.stat_124859000']).toBeCloseTo(3 / 50, 6);
    expect(calls.length).toBeGreaterThan(0);
    expect(
      result.batches.find((batch) => batch.kind === 'strict')?.criteria?.usedMarketWeights,
    ).toBe(true);
  });

  it('自訂 CandidateEvaluator（可為 async）決定每批與彙整批次的 Similarity 與排序', async () => {
    const candidateEvaluator: CandidateEvaluator = {
      evaluate: async (_draft, entry) => ({
        similarity: entry.id.endsWith('_3') ? 0.99 : 0.5,
        excess: 0,
        marks: { custom: 'met' },
      }),
    };
    const { transport } = scriptedTransport([{ total: 12 }]);
    const result = await runSimilarSearch(chestDraft(), {
      transport,
      englishStatText,
      candidateEvaluator,
    });
    const strict = result.batches.find((batch) => batch.kind === 'strict');
    expect(strict?.results.find((item) => item.id === 's1_3')?.similarity).toBe(0.99);
    expect(strict?.results[0].marks).toEqual({ custom: 'met' });
    const similarity = result.batches.find((batch) => batch.kind === 'similarity');
    expect(similarity?.results[0].id).toBe('s1_3');
  });
});

describe('性價比排序：批次相對的對數價格', () => {
  const draft = chestDraft();
  const perfect = { life: 100, fire: 90, evasion: 50 };

  it('同 Similarity 時沒有標價的物品不會排在 1 神聖石以上的帶價物品前面', () => {
    const entries = [
      priced('unpriced', perfect, undefined),
      priced('fiveDivine', perfect, 5),
      priced('oneDivine', perfect, 1),
    ];
    const prices: Record<string, number> = { fiveDivine: 5, oneDivine: 1 };
    const ordered = orderBySimilarity(draft, entries, {
      englishStatText,
      sortMode: 'value',
      priceInDivine: (entry) => prices[entry.id],
    });
    expect(ordered.map((entry) => entry.id)).toEqual(['oneDivine', 'fiveDivine', 'unpriced']);
  });

  it('價格懲罰只看批次內的價格跨度，與價格的絕對量級無關', () => {
    const near = { life: 95, fire: 90, evasion: 50 };
    const build = (scale: number) =>
      orderBySimilarity(draft, [priced('perfect', perfect, 1), priced('near', near, 1)], {
        englishStatText,
        sortMode: 'value',
        priceInDivine: (entry) => (entry.id === 'perfect' ? 3 * scale : scale),
      }).map((entry) => entry.id);
    expect(build(0.01)).toEqual(build(100));
  });
});

describe('沒有匯率時的同幣別退路', () => {
  it('多數帶價樣本是同一種通貨時，以該通貨作價格軸：動態權重、預算階梯與排序照常運作', async () => {
    const floorIds = Array.from({ length: 10 }, (_, n) => `f${n}`);
    const ceilingIds = Array.from({ length: 10 }, (_, n) => `c${n}`);
    const items: Record<string, FetchedResult> = {};
    floorIds.forEach(
      (id, n) =>
        (items[id] = priced(id, { life: 40, fire: 90, evasion: 50 }, 1 + n * 0.1, 'divine')),
    );
    ceilingIds.forEach(
      (id) => (items[id] = priced(id, { life: 100, fire: 90, evasion: 50 }, 80, 'divine')),
    );
    items.f9 = priced('f9', { life: 40, fire: 90, evasion: 50 }, 30, 'chaos');
    const { transport, searches } = scriptedTransport(
      [
        { total: 0 },
        { total: 300, ids: floorIds },
        { total: 300, ids: ceilingIds },
        { total: 50 },
        { total: 50 },
        { total: 50 },
      ],
      items,
    );
    const result = await runSimilarSearch(chestDraft(), {
      transport,
      englishStatText,
      sortMode: 'value',
    });

    expect(result.priceAxis).toEqual({ currency: 'divine', source: 'same-currency' });
    const staircase = result.batches.filter((batch) => batch.kind === 'staircase');
    expect(staircase.length).toBeGreaterThan(0);
    expect(staircase.every((batch) => batch.priceCurrency === 'divine')).toBe(true);
    const staircasePrices = searches.slice(3).map(priceOf);
    expect(staircasePrices.every((price) => price?.option === 'divine')).toBe(true);
    expect(staircasePrices.every((price) => (price?.max ?? 0) > 1 && (price?.max ?? 0) < 80)).toBe(
      true,
    );
    expect(result.marketWeights?.['pseudo.pseudo_total_life']).toBeGreaterThan(1);
    expect(result.batches.at(-1)?.results[0].entry.listing).toMatchObject({
      price: { currency: 'divine' },
    });
  });

  it('沒有任何通貨過半時不啟用價格軸，退回只靠相似度', async () => {
    const ids = ['a', 'b', 'c', 'd'];
    const items: Record<string, FetchedResult> = {
      a: priced('a', { life: 100 }, 1, 'divine'),
      b: priced('b', { life: 100 }, 1, 'chaos'),
      c: priced('c', { life: 100 }, 1, 'exalted'),
      d: priced('d', { life: 100 }, 1, 'divine'),
    };
    const { transport } = scriptedTransport(
      [
        { total: 4, ids },
        { total: 4, ids },
      ],
      items,
    );
    const result = await runSimilarSearch(chestDraft(), { transport, englishStatText });
    expect(result.priceAxis).toBeUndefined();
  });
});

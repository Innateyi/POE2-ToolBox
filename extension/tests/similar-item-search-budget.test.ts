import { describe, expect, it } from 'vitest';
import {
  SIMILAR_BUDGET_CURRENCIES,
  buildSimilarSearchQuery,
  runDeeperSimilarSearch,
  runSimilarSearch,
  setBudget,
  type FetchedResult,
  type SimilarBudget,
  type SimilarTradeTransport,
  type TransportOutcome,
} from '@/utils/similar-item-search';
import { chestDraft, chestResult, englishStatText } from './helpers/similar-search-fixtures';

type PriceFilter = { min?: number; max?: number; option?: string };
type Query = { filters?: { trade_filters?: { filters?: { price?: PriceFilter } } } };

const priceOf = (body: Record<string, unknown>): PriceFilter | undefined =>
  (body.query as Query).filters?.trade_filters?.filters?.price;

const budgetDraft = (budget: SimilarBudget | undefined) => setBudget(chestDraft(), budget);

interface ScriptedSearch {
  total: number;
  ids?: string[];
}

function scriptedTransport(script: ScriptedSearch[], items: Record<string, FetchedResult> = {}) {
  const searches: Record<string, unknown>[] = [];
  let index = 0;
  const transport: SimilarTradeTransport = {
    async search(body): Promise<TransportOutcome<{ id: string; result: string[]; total: number }>> {
      searches.push(body);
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

const priced = (
  id: string,
  lines: Parameters<typeof chestResult>[1],
  amount: number,
  currency = 'chaos',
): FetchedResult => ({
  ...chestResult(id, lines),
  listing: { price: { amount, currency }, hideout_token: `token-${id}` },
});

const chaosPrice = (entry: FetchedResult): number | undefined => {
  const price = (entry.listing as { price?: { amount?: number; currency?: string } } | undefined)
    ?.price;
  if (!price?.amount) return undefined;
  return price.currency === 'divine' ? price.amount * 200 : price.amount;
};

describe('預算上限：幣別選項與草稿編輯', () => {
  it('每個版本提供官方「與基準通貨等值」、組合與主要通貨選項', () => {
    expect(SIMILAR_BUDGET_CURRENCIES.poe1).toEqual([
      'equivalent',
      'chaos_divine',
      'chaos',
      'divine',
    ]);
    expect(SIMILAR_BUDGET_CURRENCIES.poe2).toEqual([
      'equivalent',
      'exalted_divine',
      'exalted',
      'divine',
      'chaos',
    ]);
  });

  it('setBudget 回傳新草稿；無效金額或不屬於該版本的幣別不變，undefined 清除預算', () => {
    const draft = chestDraft();
    const next = setBudget(draft, { max: 150, currency: 'equivalent' });
    expect(next).not.toBe(draft);
    expect(draft.budget).toBeUndefined();
    expect(next.budget).toEqual({ max: 150, currency: 'equivalent' });
    expect(setBudget(next, { max: 0, currency: 'chaos' })).toBe(next);
    expect(setBudget(next, { max: Number.NaN, currency: 'chaos' })).toBe(next);
    expect(setBudget(next, { max: 5, currency: 'exalted_divine' })).toBe(next);
    expect(setBudget(next, undefined).budget).toBeUndefined();
  });
});

describe('預算上限：查詢的 price 篩選', () => {
  it('與基準通貨等值：每個階段都帶 price.max，不帶 option', () => {
    const draft = budgetDraft({ max: 150.4, currency: 'equivalent' });
    expect(priceOf(buildSimilarSearchQuery(draft, { phase: 'strict' }).body)).toEqual({
      max: 150.4,
    });
  });

  it('小數預算不進位：保留兩位小數並捨去，上限不超過預算', () => {
    const half = budgetDraft({ max: 0.5, currency: 'divine' });
    expect(priceOf(buildSimilarSearchQuery(half, { phase: 'strict' }).body)).toEqual({
      max: 0.5,
      option: 'divine',
    });
    const fine = budgetDraft({ max: 1.239, currency: 'divine' });
    expect(priceOf(buildSimilarSearchQuery(fine, { phase: 'strict' }).body)).toEqual({
      max: 1.23,
      option: 'divine',
    });
  });

  it('執行流程自己的上限比預算低時用較低者，比預算高時夾到預算', () => {
    const draft = budgetDraft({ max: 150, currency: 'equivalent' });
    const lower = buildSimilarSearchQuery(draft, { phase: 'staircase', countMin: 2, priceMax: 40 });
    expect(priceOf(lower.body)).toEqual({ max: 40 });
    const higher = buildSimilarSearchQuery(draft, {
      phase: 'staircase',
      countMin: 2,
      priceMax: 900,
    });
    expect(priceOf(higher.body)).toEqual({ max: 150 });
    const sweep = buildSimilarSearchQuery(draft, {
      phase: 'deeper',
      countMin: 2,
      priceMin: 60,
      sort: 'price',
    });
    expect(priceOf(sweep.body)).toEqual({ min: 60, max: 150 });
  });

  it('指定通貨或組合時帶官方 option，並蓋過同幣別退路的 priceCurrency', () => {
    const divine = budgetDraft({ max: 3, currency: 'divine' });
    expect(
      priceOf(buildSimilarSearchQuery(divine, { phase: 'strict', priceCurrency: 'chaos' }).body),
    ).toEqual({ max: 3, option: 'divine' });
    const combo = budgetDraft({ max: 300, currency: 'chaos_divine' });
    expect(priceOf(buildSimilarSearchQuery(combo, { phase: 'strict' }).body)).toEqual({
      max: 300,
      option: 'chaos_divine',
    });
  });

  it('沒有預算時維持原本行為', () => {
    expect(
      priceOf(buildSimilarSearchQuery(chestDraft(), { phase: 'strict' }).body),
    ).toBeUndefined();
  });
});

describe('預算上限：執行流程', () => {
  it('等值預算：所有搜尋都不超過預算，階梯上界取頂配價與預算的較低者', async () => {
    const items: Record<string, FetchedResult> = {
      f1: priced('f1', { fire: 80, evasion: 45 }, 10),
      f2: priced('f2', { fire: 85, evasion: 40 }, 12),
      c1: priced('c1', { life: 98, fire: 88, evasion: 48 }, 180),
      m1: priced('m1', { life: 80, fire: 80, evasion: 40 }, 30),
      m2: priced('m2', { life: 90, fire: 85, evasion: 45 }, 90),
    };
    const { transport, searches } = scriptedTransport(
      [
        { total: 0 }, // strict
        { total: 80, ids: ['f1', 'f2'] }, // floor
        { total: 40, ids: ['c1'] }, // ceiling（預算內最強）
        { total: 20, ids: ['m1'] },
        { total: 30, ids: ['m2'] },
        { total: 35, ids: [] },
      ],
      items,
    );
    const result = await runSimilarSearch(budgetDraft({ max: 200, currency: 'equivalent' }), {
      transport,
      englishStatText,
      priceInBase: chaosPrice,
    });
    const maxima = searches.map((body) => priceOf(body)?.max);
    expect(maxima.every((max) => max !== undefined && max <= 200)).toBe(true);
    expect(maxima.slice(0, 3)).toEqual([200, 200, 200]);
    expect(searches.every((body) => priceOf(body)?.option === undefined)).toBe(true);
    expect(result.priceAxis).toEqual({ currency: 'chaos', source: 'rates' });
  });

  it('指定通貨：即使有匯率也鎖定為同幣別價格軸，每次搜尋都帶該通貨 option', async () => {
    const items: Record<string, FetchedResult> = {
      a: priced('a', { life: 90, fire: 85, evasion: 45 }, 1, 'divine'),
    };
    const { transport, searches } = scriptedTransport([{ total: 25, ids: ['a'] }], items);
    const result = await runSimilarSearch(budgetDraft({ max: 4, currency: 'divine' }), {
      transport,
      englishStatText,
      priceInBase: chaosPrice,
    });
    expect(searches.map(priceOf)).toEqual([{ max: 4, option: 'divine' }]);
    expect(result.priceAxis).toEqual({ currency: 'divine', source: 'same-currency' });
    // 嚴格批次的條件摘要也顯示預算上限
    expect(result.batches[0]).toMatchObject({
      kind: 'strict',
      priceMax: 4,
      priceCurrency: 'divine',
    });
  });

  it('等值預算但沒有匯率：不改用過半通貨當價格軸，避免階梯與預算單位不一致', async () => {
    const items = Object.fromEntries(
      ['a', 'b', 'c', 'd'].map((id) => [id, priced(id, { life: 90, fire: 85 }, 2, 'divine')]),
    );
    const { transport, searches } = scriptedTransport(
      [{ total: 25, ids: ['a', 'b', 'c', 'd'] }],
      items,
    );
    const result = await runSimilarSearch(budgetDraft({ max: 500, currency: 'equivalent' }), {
      transport,
      englishStatText,
    });
    expect(searches.map(priceOf)).toEqual([{ max: 500 }]);
    expect(result.priceAxis).toBeUndefined();
  });

  it('深入外掃的 price.min 游標已達預算時不再外掃', async () => {
    const draft = budgetDraft({ max: 100, currency: 'equivalent' });
    const { transport, searches } = scriptedTransport([]);
    const result = await runDeeperSimilarSearch(
      draft,
      {
        fetchedEntries: [],
        probes: [],
        countMin: 1,
        strictStoppedEarly: false,
        floorPrice: 50,
        ceilingPrice: 900,
        sweepPriceMin: 100,
        deeperCount: 0,
        relaxedCount: 0,
        staircaseCount: 0,
      },
      { transport, englishStatText, priceInBase: chaosPrice },
    );
    expect(searches).toHaveLength(0);
    expect(result.canSearchDeeper).toBe(false);
  });
});

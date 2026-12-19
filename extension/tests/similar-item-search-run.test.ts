import { describe, expect, it, vi } from 'vitest';
import {
  computeStaircaseCaps,
  pickDeeperCaps,
  runDeeperSimilarSearch,
  runSimilarSearch,
  setStatRole,
  setStatThreshold,
  type FetchedResult,
  type SimilarRunEvent,
  type SimilarTradeTransport,
  type TransportOutcome,
} from '@/utils/similar-item-search';
import { TradeResultCache } from '@/utils/trade-result-cache';
import { chestDraft, chestResult, englishStatText } from './helpers/similar-search-fixtures';

type Query = {
  stats: {
    type: string;
    filters: { id: string; value?: Record<string, number> }[];
    value?: { min?: number };
  }[];
  filters?: { trade_filters?: { filters?: { price?: { min?: number; max?: number } } } };
};

interface ScriptedSearch {
  total: number;
  ids?: string[];
  fail?: 'rate-limited' | 'error';
}

/** 依序回應的假官方 API：每次搜尋取下一個腳本，fetch 從物品表取 */
function scriptedTransport(script: ScriptedSearch[], items: Record<string, FetchedResult> = {}) {
  const searches: { query: Query; sort: Record<string, string> }[] = [];
  const fetches: { ids: string[]; searchId: string }[] = [];
  let index = 0;
  const transport: SimilarTradeTransport = {
    async search(body): Promise<TransportOutcome<{ id: string; result: string[]; total: number }>> {
      searches.push({
        query: body.query as Query,
        sort: body.sort as Record<string, string>,
      });
      const step = script[index++];
      if (!step) throw new Error(`unexpected search #${index}`);
      if (step.fail)
        return { ok: false, rateLimited: step.fail === 'rate-limited', error: step.fail };
      const ids =
        step.ids ??
        Array.from({ length: Math.min(step.total, 100) }, (_, n) => `s${index}_${n + 1}`);
      return { ok: true, data: { id: `q${index}`, result: ids, total: step.total } };
    },
    async fetch(ids, searchId) {
      fetches.push({ ids: [...ids], searchId });
      return {
        ok: true,
        data: ids.map((id) => items[id] ?? chestResult(id, { life: 100, fire: 90, evasion: 50 })),
      };
    },
  };
  return { transport, searches, fetches };
}

const weightMinOf = (entry: { query: Query }) =>
  entry.query.stats.find((group) => group.type === 'weight')?.value?.min;
const countMinOf = (entry: { query: Query }) =>
  entry.query.stats.find((group) => group.type === 'count')?.value?.min;
const andIdsOf = (entry: { query: Query }) =>
  entry.query.stats.find((group) => group.type === 'and')?.filters.map((filter) => filter.id) ?? [];
const priceMinOf = (entry: { query: Query }) =>
  entry.query.filters?.trade_filters?.filters?.price?.min;
const priceMaxOf = (entry: { query: Query }) =>
  entry.query.filters?.trade_filters?.filters?.price?.max;

const pricedChest = (
  id: string,
  lines: Parameters<typeof chestResult>[1],
  amount: number,
  currency = 'chaos',
): FetchedResult => ({
  ...chestResult(id, lines),
  listing: { price: { amount, currency }, hideout_token: `token-${id}` },
});

const chaosPrice = (entry: FetchedResult): number | undefined =>
  (entry.listing as { price?: { amount?: number } } | undefined)?.price?.amount;

const run = (
  transport: SimilarTradeTransport,
  extra: Partial<Parameters<typeof runSimilarSearch>[1]> = {},
) => runSimilarSearch(chestDraft(), { transport, englishStatText, ...extra });

describe('computeStaircaseCaps 與 pickDeeperCaps', () => {
  it('computeStaircaseCaps 在地板價與天花板價之間等比切出預算上限，價差過窄時回傳空陣列', () => {
    expect(computeStaircaseCaps(10, 18, 3)).toEqual([]);
    expect(computeStaircaseCaps(10, 1000, 3)).toEqual([32, 100, 317]);
    expect(computeStaircaseCaps(10, 100, 3)).toEqual([22, 47]);
    expect(computeStaircaseCaps(10, 25, 3)).toEqual([16]);
  });

  it('pickDeeperCaps 優先挑出相鄰價位帶中相似度跳躍最大的區間幾何中點', () => {
    const caps = pickDeeperCaps(
      [
        { cap: 10, bestSimilarity: 0.45 },
        { cap: 40, bestSimilarity: 0.5 }, // gap 0.05
        { cap: 160, bestSimilarity: 0.92 }, // gap 0.42（最大跳躍！）
        { cap: 640, bestSimilarity: 0.95 }, // gap 0.03
      ],
      2,
    );
    expect(caps).toEqual([Math.ceil(Math.sqrt(40 * 160)), Math.ceil(Math.sqrt(10 * 40))]);
  });
});

describe('runSimilarSearch', () => {
  it('嚴格搜尋找到 10 筆以上就結束：取前 10 筆，並標記可深入搜尋探索更便宜近似裝', async () => {
    const { transport, searches, fetches } = scriptedTransport([{ total: 25 }]);
    const result = await run(transport);

    expect(result.reason).toBe('enough');
    expect(result.canSearchDeeper).toBe(true);
    expect(searches).toHaveLength(1);
    expect(andIdsOf(searches[0])).toHaveLength(3);
    expect(fetches).toEqual([
      { ids: Array.from({ length: 10 }, (_, n) => `s1_${n + 1}`), searchId: 'q1' },
    ]);
    expect(result.batches.map((batch) => [batch.kind, batch.results.length])).toEqual([
      ['strict', 10],
      ['similarity', 10],
    ]);
    expect(result.batches[0]).toMatchObject({ searchId: 'q1', total: 25 });
    expect(result.batches[0].results[0]).toMatchObject({ id: 's1_1', similarity: 1 });
  });

  it('同級模式嚴格不足 10 筆時執行完整階梯策略：floor → ceiling → 動態市場權重 → 等比 price.max 階梯', async () => {
    const items: Record<string, FetchedResult> = {
      // floor：缺生命（低價 10c）
      f1: pricedChest('f1', { fire: 80, evasion: 45 }, 10),
      f2: pricedChest('f2', { fire: 85, evasion: 40 }, 12),
      f3: pricedChest('f3', { fire: 70, evasion: 45 }, 14),
      // ceiling：有生命（高價 1000c）
      c1: pricedChest('c1', { life: 98, fire: 88, evasion: 48 }, 900),
      c2: pricedChest('c2', { life: 96, fire: 85, evasion: 46 }, 1000),
      c3: pricedChest('c3', { life: 95, fire: 82, evasion: 45 }, 1100),
      // staircase 中段命中
      m1: pricedChest('m1', { life: 80, fire: 80, evasion: 40 }, 30),
      m2: pricedChest('m2', { life: 90, fire: 85, evasion: 45 }, 95),
      m3: pricedChest('m3', { life: 95, fire: 88, evasion: 46 }, 300),
    };
    const { transport, searches } = scriptedTransport(
      [
        { total: 0 }, // strict
        { total: 80, ids: ['f1', 'f2', 'f3'] }, // floor (10c)
        { total: 80, ids: ['c1', 'c2', 'c3'] }, // ceiling (1000c)
        { total: 20, ids: ['m1'] }, // staircase 1 (≤ 32c)
        { total: 35, ids: ['m2'] }, // staircase 2 (≤ 100c)
        { total: 50, ids: ['m3'] }, // staircase 3 (≤ 317c)
      ],
      items,
    );
    const result = await run(transport, { priceInBase: chaosPrice });

    expect(result.reason).toBe('enough');
    expect(searches).toHaveLength(6);
    // floor：count(N-1=2) + price asc
    expect(countMinOf(searches[1])).toBe(2);
    expect(searches[1].sort).toEqual({ price: 'asc' });
    // ceiling：weight + count(2) + statgroup.0 desc
    expect(countMinOf(searches[2])).toBe(2);
    expect(searches[2].sort).toEqual({ 'statgroup.0': 'desc' });
    // staircase：等比 price.max 階梯 [32, 100, 317] + 市場權重已拉高生命權重
    expect(searches.slice(3).map(priceMaxOf)).toEqual([32, 100, 317]);
    expect(result.marketWeights?.['pseudo.pseudo_total_life']).toBeGreaterThan(3);
    const lifeWeightInCeiling = searches[2].query.stats[0].filters.find(
      (f) => f.id === 'pseudo.pseudo_total_life',
    )?.value?.weight;
    const lifeWeightInStaircase = searches[3].query.stats[0].filters.find(
      (f) => f.id === 'pseudo.pseudo_total_life',
    )?.value?.weight;
    expect(lifeWeightInStaircase!).toBeGreaterThan(lifeWeightInCeiling! * 2);
    expect(result.batches.map((b) => b.key)).toEqual([
      'floor',
      'ceiling',
      'staircase-1',
      'staircase-2',
      'staircase-3',
      'similarity',
    ]);
    expect(result.batches[2]).toMatchObject({ priceMax: 32, priceCurrency: 'chaos' });
  });

  it('同級模式 floor 只有 ≤ 10 筆時已撈完全市場，略過多餘的 ceiling 與階梯查詢', async () => {
    const { transport, searches } = scriptedTransport([{ total: 1 }, { total: 6 }]);
    const result = await run(transport);
    expect(result.reason).toBe('enough');
    expect(searches).toHaveLength(2);
    expect(result.batches.map((b) => b.kind)).toEqual(['strict', 'floor', 'similarity']);
  });

  it('同級模式 floor 在 count(N-1) 軟下限與不帶數值都查無結果時，自動降為 count(N-2) 重試', async () => {
    const { transport, searches } = scriptedTransport([
      { total: 0 },
      { total: 0 },
      { total: 0 },
      { total: 8 },
    ]);
    const result = await run(transport);
    expect(result.reason).toBe('enough');
    expect(searches.map(countMinOf)).toEqual([undefined, 2, 2, 1]);
  });

  it('同級模式 ceiling 被截在 10000 筆時先拉高 weightMin 防截斷再取頂配', async () => {
    const { transport, searches } = scriptedTransport([
      { total: 0 }, // strict
      { total: 500 }, // floor
      { total: 10000 }, // ceiling clipped!
      { total: 120 }, // ceiling unclipped with weightMin
    ]);
    const result = await run(transport);
    expect(result.reason).toBe('enough');
    expect(searches).toHaveLength(4);
    // 3 條 T1 權重總和 3.9 × 80% × (2/3) = 2.08
    expect(weightMinOf(searches[3])).toBe(2.08);
    expect(result.batches.map((b) => b.kind)).toEqual(['floor', 'ceiling', 'similarity']);
    // 地板價批次：三條參考詞綴都改成「至少符合 N 條」的放寬群組
    expect(result.batches[0].criteria?.filterRows?.map((row) => row.status)).toEqual([
      'relaxed',
      'relaxed',
      'relaxed',
    ]);
    expect(result.batches[0].criteria).toMatchObject({
      sort: 'price',
      keptReferenceCount: 3,
      requiredCount: 0,
      strictThresholds: false,
      propertyCount: 0,
      usedMarketWeights: false,
      droppedCount: 0,
    });
    expect(result.batches[1].criteria).toMatchObject({
      sort: 'weight',
      keptReferenceCount: 3,
      requiredCount: 0,
      strictThresholds: false,
      propertyCount: 0,
      usedMarketWeights: false,
      droppedCount: 0,
    });
    expect(result.batches[2].criteria).toBeUndefined();
  });

  it('升級模式嚴格與放寬搜尋：使用 Tier 加權總和防 10000 筆截斷並附帶 count 門檻', async () => {
    const upgradeDraft = chestDraft({ goal: 'upgrade' });
    // 3 條 T1 總權重 3.9，80% 為 3.12，raise 1.25 → 3.9
    const strictBisect = scriptedTransport([{ total: 10000 }, { total: 3 }, { total: 45 }]);
    const strictRes = await runSimilarSearch(upgradeDraft, {
      transport: strictBisect.transport,
      englishStatText,
    });
    expect(strictBisect.searches.map(weightMinOf)).toEqual([undefined, 3.9, 3.51]);
    expect(strictRes.reason).toBe('enough');
    expect(strictRes.batches[0]).toMatchObject({ kind: 'strict', total: 45, weightMin: 3.51 });

    // 放寬：附帶 count(2)，截斷時往上升 1.5x（3.12 → 4.68）
    const relaxed = scriptedTransport([{ total: 2 }, { total: 10000 }, { total: 50 }]);
    const relaxedRes = await runSimilarSearch(upgradeDraft, {
      transport: relaxed.transport,
      englishStatText,
    });
    expect(relaxed.searches.map(countMinOf)).toEqual([undefined, 2, 2]);
    expect(relaxed.searches.map(weightMinOf)).toEqual([undefined, 3.12, 4.68]);
    expect(relaxedRes.reason).toBe('enough');
  });

  it('升級模式嚴格搜尋連續截斷達 6 次上限時回報 search-limit 並保留最後一批截斷結果', async () => {
    const { transport, searches } = scriptedTransport(
      Array.from({ length: 6 }, () => ({ total: 10000 })),
    );
    const result = await runSimilarSearch(chestDraft({ goal: 'upgrade' }), {
      transport,
      englishStatText,
    });
    expect(searches).toHaveLength(6);
    expect(result.reason).toBe('search-limit');
    expect(result.batches[0]).toMatchObject({ kind: 'strict', searchId: 'q6', total: 10000 });
  });

  it('去重機制：重複的 id 不再重複 fetch，跨批次保留已取回物品', async () => {
    const shared = ['a', 'b', 'c', 'd', 'e'];
    const ids = (prefix: string) => [
      ...shared,
      ...Array.from({ length: 20 }, (_, n) => `${prefix}${n}`),
    ];
    const { transport, fetches } = scriptedTransport([
      { total: 0 },
      { total: 100, ids: ids('f') },
      { total: 100, ids: ids('c') },
    ]);
    const result = await run(transport);
    expect(fetches).toHaveLength(2);
    expect(fetches[0].ids).toHaveLength(10);
    expect(fetches[1].ids).not.toContain('a');
    expect(fetches[1].ids).toHaveLength(10);
    expect(result.fetched).toBe(20);
  });

  it('深入搜尋（runDeeperSimilarSearch）：在嚴格提早結束後可探地板價與低價階梯，在階梯後可補查相似度跳躍區間中點', async () => {
    // 1. 嚴格提早結束（10 筆皆 200c）→ 深入搜尋補查地板價（20c）與中段預算（64c）
    const strictItems: Record<string, FetchedResult> = Object.fromEntries(
      Array.from({ length: 10 }, (_, i) => [
        `s1_${i + 1}`,
        pricedChest(`s1_${i + 1}`, { life: 100, fire: 90, evasion: 50 }, 200),
      ]),
    );
    const initialTransport = scriptedTransport([{ total: 15 }], strictItems);
    const initial = await run(initialTransport.transport, { priceInBase: chaosPrice });
    expect(initial.canSearchDeeper).toBe(true);

    const deeperItems: Record<string, FetchedResult> = {
      d_floor: pricedChest('d_floor', { fire: 85, evasion: 45 }, 20),
      d_mid1: pricedChest('d_mid1', { life: 85, fire: 85, evasion: 45 }, 50),
      d_mid2: pricedChest('d_mid2', { life: 92, fire: 88, evasion: 48 }, 100),
    };
    const deeperTransport = scriptedTransport(
      [
        { total: 40, ids: ['d_floor'] },
        { total: 20, ids: ['d_mid1'] },
        { total: 15, ids: ['d_mid2'] },
      ],
      deeperItems,
    );
    const deeper = await runDeeperSimilarSearch(chestDraft(), initial.continuation!, {
      transport: deeperTransport.transport,
      englishStatText,
      priceInBase: chaosPrice,
    });
    expect(deeper.reason).toBe('enough');
    expect(deeperTransport.searches[0].sort).toEqual({ price: 'asc' });
    expect(deeperTransport.searches.slice(1).map(priceMaxOf)).toEqual([44, 93]);
    expect(deeper.batches.map((b) => b.key)).toEqual([
      'deeper-1',
      'deeper-2',
      'deeper-3',
      'similarity',
    ]);
    // 彙整批次包含原本嚴格的 10 筆 + 新增的 3 筆，且不會重複 fetch 嚴格 id
    expect(deeper.fetched).toBe(13);
    expect(deeperTransport.fetches.flatMap((call) => call.ids)).not.toContain('s1_1');

    // 2. 深入搜尋（strictStoppedEarly）地板價總數 ≤ 10 時應立即結束，不浪費額外階梯查詢
    const smallFloorTransport = scriptedTransport([{ total: 5, ids: ['d_small'] }], {
      d_small: pricedChest('d_small', { fire: 85, evasion: 45 }, 20),
    });
    const smallDeeper = await runDeeperSimilarSearch(chestDraft(), initial.continuation!, {
      transport: smallFloorTransport.transport,
      englishStatText,
      priceInBase: chaosPrice,
    });
    expect(smallDeeper.reason).toBe('enough');
    expect(smallFloorTransport.searches).toHaveLength(1);

    // 3. 深入搜尋降 countMin - 1 時若被截在 10000 筆，會拉高 weightMin 防截斷
    const clipTransport = scriptedTransport([{ total: 10000 }, { total: 60 }]);
    const clippedDeeper = await runDeeperSimilarSearch(
      chestDraft(),
      {
        fetchedEntries: [],
        probes: [],
        countMin: 2,
        strictStoppedEarly: false,
        deeperCount: 0,
        relaxedCount: 0,
        staircaseCount: 0,
      },
      { transport: clipTransport.transport, englishStatText },
    );
    expect(clippedDeeper.reason).toBe('enough');
    expect(clipTransport.searches).toHaveLength(2);
    expect(countMinOf(clipTransport.searches[0])).toBe(1);
    expect(weightMinOf(clipTransport.searches[1])).toBe(1.04);

    // 4. 深入搜尋無相似度跳躍缺口時改用 price.min 往高價位外掃未看過的商品，
    //    即使 response.result 後段混入先前已抓過的高價裝（ceiling 500c），游標也只依本頁新抓最高價推進
    const sweepItems: Record<string, FetchedResult> = {
      already_expensive: pricedChest('already_expensive', { life: 98, fire: 88, evasion: 48 }, 500),
      sw1: pricedChest('sw1', { life: 82, fire: 80 }, 15),
      sw2: pricedChest('sw2', { life: 84, fire: 82 }, 22),
      sw3: pricedChest('sw3', { life: 85, fire: 85 }, 40),
    };
    const sweepTransport = scriptedTransport(
      [
        { total: 30, ids: ['sw1', 'sw2', 'already_expensive'] }, // price.min = 11 → 新抓 max 22 → cursor 23（不被 500c 拉跳！）
        { total: 8, ids: ['sw3'] }, // price.min = 23 → total <= 10 → 掃完結束
      ],
      sweepItems,
    );
    const swept = await runDeeperSimilarSearch(
      chestDraft(),
      {
        fetchedEntries: [sweepItems.already_expensive],
        probes: [
          { cap: 10, bestSimilarity: 0.7 },
          { cap: 500, bestSimilarity: 0.7 }, // 沒有相似度跳躍，直接走 price.min 外掃
        ],
        countMin: 2,
        strictStoppedEarly: false,
        floorPrice: 10,
        ceilingPrice: 500,
        sweepPriceMin: 11,
        deeperCount: 0,
        relaxedCount: 0,
        staircaseCount: 0,
      },
      { transport: sweepTransport.transport, englishStatText, priceInBase: chaosPrice },
    );
    expect(swept.reason).toBe('enough');
    expect(sweepTransport.searches).toHaveLength(2);
    expect(sweepTransport.searches.map(priceMinOf)).toEqual([11, 23]);
    expect(sweepTransport.searches.every((call) => call.sort.price === 'asc')).toBe(true);
    expect(swept.batches[0]).toMatchObject({ priceMin: 11, priceCurrency: 'chaos' });
    expect(swept.batches[1]).toMatchObject({ priceMin: 23, priceCurrency: 'chaos' });
    expect(swept.continuation?.sweepExhausted).toBe(true);
  });

  it('升級模式放寬二分法於迴圈前鎖定動態市場權重尺度，並於升級嚴格搜尋記錄探點', async () => {
    const upgradeDraft = chestDraft({ goal: 'upgrade' });
    // 嚴格取得 6 筆帶價樣本（生命達標 3 筆 100c、未達標 3 筆 10c）→ 放寬二分前一次算出市場權重，迴圈內不漂移
    const strictItems: Record<string, FetchedResult> = {
      u1: pricedChest('u1', { life: 95, fire: 85, evasion: 45 }, 80),
      u2: pricedChest('u2', { life: 90, fire: 80, evasion: 45 }, 100),
      u3: pricedChest('u3', { life: 85, fire: 80, evasion: 45 }, 120),
      u4: pricedChest('u4', { life: 10, fire: 85, evasion: 45 }, 8),
      u5: pricedChest('u5', { life: 0, fire: 80, evasion: 45 }, 10),
      u6: pricedChest('u6', { life: 20, fire: 80, evasion: 45 }, 12),
    };
    const { transport, searches } = scriptedTransport(
      [
        { total: 6, ids: Object.keys(strictItems) }, // strict (<10)
        { total: 10000 }, // relaxed clipped
        { total: 40 }, // relaxed unclipped
      ],
      strictItems,
    );
    const res = await runSimilarSearch(upgradeDraft, {
      transport,
      englishStatText,
      priceInBase: chaosPrice,
    });
    expect(res.reason).toBe('enough');
    // 兩次 relaxed 查詢的 weight 權重表完全一致（未在二分途中漂移），且 weightMin 按同一尺度放大 1.5x
    expect(searches[1].query.stats[0].filters).toEqual(searches[2].query.stats[0].filters);
    expect(weightMinOf(searches[2])).toBeCloseTo(weightMinOf(searches[1])! * 1.5, 1);
    // 嚴格搜尋已記錄探點供後續深入搜尋使用
    expect(res.continuation?.probes.some((probe) => probe.cap === 8)).toBe(true);
  });

  it('429 結束這次執行並保留已找到的結果，且停用深入搜尋', async () => {
    const { transport, searches } = scriptedTransport([
      { total: 4 },
      { total: 0, fail: 'rate-limited' },
    ]);
    const events: SimilarRunEvent[] = [];
    const result = await run(transport, { onEvent: (event) => events.push(event) });

    expect(result.reason).toBe('rate-limited');
    expect(result.canSearchDeeper).toBe(false);
    expect(searches).toHaveLength(2);
    expect(result.batches.map((batch) => batch.kind)).toEqual(['strict', 'similarity']);
    expect(events.at(-1)).toMatchObject({ type: 'stopped', reason: 'rate-limited' });
  });

  it('使用者開始官方搜尋（中止訊號）時立刻停下', async () => {
    const controller = new AbortController();
    const { transport, searches } = scriptedTransport([{ total: 4 }, { total: 40 }]);
    const result = await run(transport, {
      signal: controller.signal,
      onEvent: (event) => {
        if (event.type === 'batch') controller.abort();
      },
    });
    expect(result.reason).toBe('aborted');
    expect(searches).toHaveLength(1);
  });

  it('依序回報搜尋進度與每一批，時間取自注入的時鐘', async () => {
    const { transport } = scriptedTransport([{ total: 3 }, { total: 8 }]);
    const events: SimilarRunEvent[] = [];
    let clock = 1000;
    await run(transport, {
      now: () => (clock += 10),
      onEvent: (event) => events.push(event),
    });
    expect(events.map((event) => event.type)).toEqual([
      'searching',
      'batch',
      'searching',
      'batch',
      'batch',
      'stopped',
    ]);
    expect(events[0]).toMatchObject({ phase: 'strict', search: 1, maxSearches: 6 });
    expect(events[2]).toMatchObject({ phase: 'floor', search: 2, maxSearches: 6, countMin: 2 });
    expect(events.every((event) => event.at > 1000)).toBe(true);
  });

  it('取得的物品寫進結果快取，來源搜尋 id 是這次的搜尋', async () => {
    const cache = new TradeResultCache();
    const { transport } = scriptedTransport([{ total: 12 }]);
    await run(transport, {
      remember: (results, searchId) => cache.ingestBatch(results, { sourceSearchId: searchId }),
    });
    expect(cache.get('s1_1')).toMatchObject({
      sourceSearchId: 'q1',
      listing: { hideout_token: 'token-s1_1' },
    });
    expect(cache.entriesForSearch('q1')).toHaveLength(10);
  });

  it('搜尋失敗時以 error 結束；中途 fetch 失敗也保留之前的批次', async () => {
    const failed = scriptedTransport([{ total: 0, fail: 'error' }]);
    expect(await run(failed.transport)).toMatchObject({ reason: 'error', batches: [] });

    const { transport } = scriptedTransport([{ total: 3 }, { total: 40 }]);
    const fetchSpy = vi
      .spyOn(transport, 'fetch')
      .mockResolvedValueOnce({ ok: true, data: [chestResult('s1_1', { life: 100 })] })
      .mockResolvedValueOnce({ ok: false, rateLimited: false, error: 'boom' });
    const result = await run(transport);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(result.reason).toBe('error');
    expect(result.batches.map((batch) => batch.kind)).toEqual(['strict', 'similarity']);
  });
});

describe('放寬條件跟嚴格一樣時不重複搜尋', () => {
  const RES = 'pseudo.pseudo_total_elemental_resistance';
  /** 只比抗性、門檻 120 是使用者親手設的：地板價查詢會跟嚴格一模一樣 */
  const singleStatDraft = () =>
    setStatThreshold(
      setStatRole(
        setStatRole(chestDraft(), 'pseudo.pseudo_total_life', 'ignored'),
        'explicit.stat_124859000',
        'ignored',
      ),
      RES,
      120,
    );

  it('嚴格不足 10 筆時不送出相同的地板價查詢', async () => {
    const { transport, searches } = scriptedTransport([{ total: 4 }]);
    const result = await runSimilarSearch(singleStatDraft(), { transport, englishStatText });
    expect(searches).toHaveLength(1);
    expect(result.batches.map((batch) => batch.key)).toEqual(['strict', 'similarity']);
  });

  it('深入改往後取嚴格結果清單：不再搜尋，一次補 20 筆', async () => {
    const initialTransport = scriptedTransport([{ total: 70 }]);
    const initial = await runSimilarSearch(singleStatDraft(), {
      transport: initialTransport.transport,
      englishStatText,
    });
    expect(initial.canSearchDeeper).toBe(true);

    const deeperTransport = scriptedTransport([]);
    const deeper = await runDeeperSimilarSearch(singleStatDraft(), initial.continuation!, {
      transport: deeperTransport.transport,
      englishStatText,
    });
    expect(deeperTransport.searches).toHaveLength(0);
    expect(deeperTransport.fetches.map((call) => call.ids)).toEqual([
      Array.from({ length: 10 }, (_, n) => `s1_${n + 11}`),
      Array.from({ length: 10 }, (_, n) => `s1_${n + 21}`),
    ]);
    expect(deeperTransport.fetches.every((call) => call.searchId === 'q1')).toBe(true);
    const batch = deeper.batches.find((entry) => entry.key === 'deeper-1');
    expect(batch?.results).toHaveLength(30);
    expect(deeper.canSearchDeeper).toBe(true);
  });

  it('嚴格清單取完就不能再深入', async () => {
    const initial = await runSimilarSearch(singleStatDraft(), {
      transport: scriptedTransport([{ total: 25 }]).transport,
      englishStatText,
    });
    const deeper = await runDeeperSimilarSearch(singleStatDraft(), initial.continuation!, {
      transport: scriptedTransport([]).transport,
      englishStatText,
    });
    expect(deeper.fetched).toBe(25);
    expect(deeper.canSearchDeeper).toBe(false);
    // 有價格的情況下也不會再用同樣條件換價位帶搜尋
    const priced = Object.fromEntries(
      Array.from({ length: 25 }, (_, n) => [
        `s1_${n + 1}`,
        pricedChest(`s1_${n + 1}`, { fire: 130 }, 10 + n * 20),
      ]),
    );
    const pricedInitial = await runSimilarSearch(singleStatDraft(), {
      transport: scriptedTransport([{ total: 25 }], priced).transport,
      englishStatText,
      priceInBase: chaosPrice,
    });
    const paged = await runDeeperSimilarSearch(singleStatDraft(), pricedInitial.continuation!, {
      transport: scriptedTransport([], priced).transport,
      englishStatText,
      priceInBase: chaosPrice,
    });
    expect(paged.canSearchDeeper).toBe(false);
    const again = scriptedTransport([], priced);
    const exhausted = await runDeeperSimilarSearch(singleStatDraft(), paged.continuation!, {
      transport: again.transport,
      englishStatText,
      priceInBase: chaosPrice,
    });
    expect(exhausted.reason).toBe('exhausted');
    expect(again.searches).toHaveLength(0);
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildParetoChart,
  craftCostIn,
  createCraftPlanner,
  effectiveCostOf,
  listingPriceIn,
  orderBySimilarity,
  sameCurrencyConverter,
  type CurrencyConverter,
  type CraftPlan,
  type FetchedResult,
  type ScoredResult,
} from '@/utils/similar-item-search';
import {
  CHEST_TYPES,
  STAT,
  chestBenchArtifact,
  craftCandidate,
} from './helpers/craft-bench-fixtures';
import { chestDraft, chestResult, englishStatText } from './helpers/similar-search-fixtures';

/** 1 神聖石 = 150 混沌石；其他通貨沒有匯率 */
const toChaos: CurrencyConverter = (currency, amount) =>
  currency === 'chaos' ? amount : currency === 'divine' ? amount * 150 : undefined;
const priceInChaos = listingPriceIn(toChaos);

const plan = (cost: CraftPlan['cost']): CraftPlan => ({
  steps: [{ kind: 'bench', statId: 'explicit.stat_3299347043', affix: 'prefix', value: 85, cost }],
  cost,
  projection: { stats: {}, properties: {}, baseline: { stats: {}, properties: {} } },
});

function listed(id: string, amount: number, currency = 'chaos'): FetchedResult {
  const result = chestResult(id, { life: 100 });
  return { ...result, listing: { ...result.listing, price: { amount, currency } } };
}

const draft = chestDraft();

describe('Effective Cost（落地總成本）', () => {
  it('= 標價 + Craft Plan 成本（換算成同一種通貨）；直接可用的物品就是標價', () => {
    expect(
      effectiveCostOf(
        listed('a', 30),
        plan([{ currency: 'divine', amount: 1 }]),
        priceInChaos,
        toChaos,
      ),
    ).toBe(180);
    expect(effectiveCostOf(listed('b', 30), undefined, priceInChaos, toChaos)).toBe(30);
    expect(
      effectiveCostOf(listed('c', 1, 'mirror'), undefined, priceInChaos, toChaos),
    ).toBeUndefined();
  });

  it('價格排序依 Effective Cost：標價便宜但要 1 神聖石工藝的物品排在 100c 成品後面', () => {
    const direct = listed('direct', 100);
    const craftable = listed('craftable', 2);
    const plans: Record<string, CraftPlan | undefined> = {
      craftable: plan([{ currency: 'divine', amount: 1 }]),
    };
    const ordered = orderBySimilarity(draft, [craftable, direct], {
      englishStatText,
      sortMode: 'price',
      priceOf: priceInChaos,
      convertCost: toChaos,
      evaluate: (entry) => ({
        similarity: 1,
        excess: 0,
        marks: {},
        ...(plans[entry.id] ? { craftPlan: plans[entry.id] } : {}),
      }),
    });
    expect(ordered.map((item) => item.id)).toEqual(['direct', 'craftable']);
    expect(ordered[1].craftPlan).toEqual(plans.craftable);
  });

  it.each(['value', 'price', 'similarity'] as const)(
    '%s 排序：Effective Cost 與 Similarity 都相同時，直接可用的物品排在需要加工的前面',
    (sortMode) => {
      const craftable = listed('craftable', 6);
      const direct = listed('direct', 10);
      const ordered = orderBySimilarity(draft, [craftable, direct], {
        englishStatText,
        sortMode,
        priceOf: priceInChaos,
        convertCost: toChaos,
        evaluate: (entry) => ({
          similarity: 0.9,
          excess: 0,
          marks: {},
          ...(entry.id === 'craftable'
            ? { craftPlan: plan([{ currency: 'chaos', amount: 4 }]) }
            : {}),
        }),
      });
      expect(ordered.map((item) => item.id)).toEqual(['direct', 'craftable']);
    },
  );
});

describe('Craft Plan 成本有換算不了的通貨時（#47：退回只當決勝）', () => {
  /** 1 神聖石換得了，Armourer's Scrap 沒有匯率 */
  const partialPlan = plan([
    { currency: 'divine', amount: 1 },
    { currency: 'scrap', amount: 2 },
  ]);

  it('不加部分成本：加工成本視為未知，Effective Cost 停在標價', () => {
    expect(craftCostIn(partialPlan, toChaos)).toEqual({ amount: 0, unpriced: true });
    expect(effectiveCostOf(listed('partial', 30), partialPlan, priceInChaos, toChaos)).toBe(30);
  });

  it.each(['value', 'price'] as const)(
    '%s 排序：成本未知的加工品不會比同標價的直接可用物品或已知成本的加工品便宜',
    (sortMode) => {
      const unknown = listed('unknown', 30);
      const known = listed('known', 26);
      const direct = listed('direct', 30);
      const plans: Record<string, CraftPlan | undefined> = {
        unknown: partialPlan,
        known: plan([{ currency: 'chaos', amount: 4 }]),
      };
      const ordered = orderBySimilarity(draft, [unknown, known, direct], {
        englishStatText,
        sortMode,
        priceOf: priceInChaos,
        convertCost: toChaos,
        evaluate: (entry) => ({
          similarity: 1,
          excess: 0,
          marks: {},
          ...(plans[entry.id] ? { craftPlan: plans[entry.id] } : {}),
        }),
      });
      expect(ordered.map((item) => item.id)).toEqual(['direct', 'known', 'unknown']);
    },
  );

  it('沒有換算 seam 時任何加工成本都是未知，價格排序只用標價、同價時直接可用優先', () => {
    const craft = listed('craft', 10);
    const direct = listed('direct', 10);
    const pricey = listed('pricey', 40);
    const ordered = orderBySimilarity(draft, [craft, pricey, direct], {
      englishStatText,
      sortMode: 'price',
      priceOf: priceInChaos,
      evaluate: (entry) => ({
        similarity: 1,
        excess: 0,
        marks: {},
        ...(entry.id === 'craft' ? { craftPlan: plan([{ currency: 'chaos', amount: 4 }]) } : {}),
      }),
    });
    expect(ordered.map((item) => item.id)).toEqual(['direct', 'craft', 'pricey']);
  });

  it('Pareto 圖：成本未知的加工點以標價定位並標示 craftCostUnknown，同價同分時前緣取直接可用的點', () => {
    const results: ScoredResult<FetchedResult>[] = [
      {
        id: 'unknown',
        entry: listed('unknown', 30),
        similarity: 1,
        excess: 0,
        marks: {},
        craftPlan: partialPlan,
      },
      { id: 'direct', entry: listed('direct', 30), similarity: 1, excess: 0, marks: {} },
      { id: 'cheap', entry: listed('cheap', 5), similarity: 0.5, excess: 0, marks: {} },
    ];
    const chart = buildParetoChart(results, {
      baseCurrency: 'chaos',
      priceInBase: priceInChaos,
      convertToBase: toChaos,
    });
    const byId = Object.fromEntries((chart?.points ?? []).map((point) => [point.id, point]));
    expect(byId.unknown).toMatchObject({
      craftable: true,
      craftCostUnknown: true,
      basePrice: 30,
      onFrontier: false,
    });
    expect(byId.direct).toMatchObject({ onFrontier: true });
    expect(byId.direct.craftCostUnknown).toBeUndefined();
  });
});

describe('官方工藝台成本進入 Effective Cost', () => {
  const planner = createCraftPlanner({
    artifact: chestBenchArtifact({
      craftCost: {
        EinharMasterIncreasedLife5_: { divine: 1 },
        // 缺雷抗 7 才到門檻：保證 16 的 16–20 就夠，成本 4 混沌石
        HelenaMasterLightningResist1: { chaos: 4 },
      },
    }),
    allowedTypes: CHEST_TYPES,
    englishStatText,
  })!;
  /** 1.5 神聖石、缺生命：要做 1 神聖石的最高階生命 */
  const divineCraft = craftCandidate(
    'divine-craft',
    [
      { stat: STAT.evasion, value: 50, tier: 'P1' },
      { stat: STAT.fire, value: 45, tier: 'S1' },
      { stat: STAT.cold, value: 45, tier: 'S2' },
    ],
    { price: { amount: 1.5, currency: 'divine' } },
  );
  /** 2 神聖石、缺雷抗：要做 4 混沌石的雷抗 */
  const chaosCraft = craftCandidate(
    'chaos-craft',
    [
      { stat: STAT.life, value: 100, tier: 'P1' },
      { stat: STAT.evasion, value: 50, tier: 'P2' },
      { stat: STAT.fire, value: 45, tier: 'S1' },
      { stat: STAT.cold, value: 20, tier: 'S5' },
    ],
    { price: { amount: 2, currency: 'divine' } },
  );

  it('1 神聖石與 4 混沌石的工藝分得出來：標價較便宜的 1.5 div 落地成本反而較高', () => {
    const divinePlan = planner.plan(draft, divineCraft);
    const chaosPlan = planner.plan(draft, chaosCraft);
    expect(divinePlan?.cost).toEqual([{ currency: 'divine', amount: 1 }]);
    expect(chaosPlan?.cost).toEqual([{ currency: 'chaos', amount: 4 }]);
    expect(effectiveCostOf(divineCraft, divinePlan, priceInChaos, toChaos)).toBe(375);
    expect(effectiveCostOf(chaosCraft, chaosPlan, priceInChaos, toChaos)).toBe(304);

    const ordered = orderBySimilarity(draft, [divineCraft, chaosCraft], {
      englishStatText,
      sortMode: 'price',
      priceOf: priceInChaos,
      convertCost: toChaos,
      evaluate: (entry) => ({
        similarity: 1,
        excess: 0,
        marks: {},
        craftPlan: planner.plan(draft, entry),
      }),
    });
    expect(ordered.map((item) => item.id)).toEqual(['chaos-craft', 'divine-craft']);
  });

  it('沒有匯率（同幣別價格軸換算不了加工通貨）時，加工成本只用來決定同分時直接可用的優先', () => {
    /** 沒有 poe.ninja 匯率：同幣別 fallback 以神聖石為價格軸，混沌石換算不了 */
    const divineCurrency = sameCurrencyConverter('divine');
    const divineAxis = listingPriceIn(divineCurrency);
    const chaosPlan = planner.plan(draft, chaosCraft);
    expect(effectiveCostOf(chaosCraft, chaosPlan, divineAxis, divineCurrency)).toBe(2);
    const direct = {
      ...chestResult('direct', { life: 100 }),
      listing: { price: { amount: 2, currency: 'divine' } },
    };
    const ordered = orderBySimilarity(draft, [chaosCraft, direct], {
      englishStatText,
      sortMode: 'price',
      priceOf: divineAxis,
      convertCost: divineCurrency,
      evaluate: (entry) => ({
        similarity: 1,
        excess: 0,
        marks: {},
        ...(entry.id === 'chaos-craft' ? { craftPlan: chaosPlan } : {}),
      }),
    });
    expect(ordered.map((item) => item.id)).toEqual(['direct', 'chaos-craft']);
  });
});

describe('Pareto 圖以 Effective Cost 為 X 軸並區分加工品', () => {
  it('需要加工的點標記 craftable、價格含加工成本；直接可用的點不標記', () => {
    const results: ScoredResult<FetchedResult>[] = [
      { id: 'direct', entry: listed('direct', 50), similarity: 0.9, excess: 0, marks: {} },
      {
        id: 'craftable',
        entry: listed('craftable', 10),
        similarity: 1,
        excess: 0,
        marks: {},
        craftPlan: plan([{ currency: 'chaos', amount: 20 }]),
      },
    ];
    const chart = buildParetoChart(results, {
      baseCurrency: 'chaos',
      priceInBase: priceInChaos,
      convertToBase: toChaos,
    });
    const byId = Object.fromEntries((chart?.points ?? []).map((point) => [point.id, point]));
    expect(byId.direct).toMatchObject({ craftable: false, axisPrice: 50, basePrice: 50 });
    expect(byId.craftable).toMatchObject({
      craftable: true,
      axisPrice: 30,
      basePrice: 30,
      listedBasePrice: 10,
    });
    expect(byId.craftable.craftPlan).toEqual(results[1].craftPlan);
  });
});

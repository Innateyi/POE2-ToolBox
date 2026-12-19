import { describe, expect, it } from 'vitest';
import {
  buildSimilarSearchQuery,
  slotSoftCapOf,
  type DraftStat,
  type SimilarSearchDraft,
} from '@/utils/similar-item-search';
import { chestDraft, referenceStat } from './helpers/similar-search-fixtures';

type Group = {
  type: string;
  filters: { id: string; value: Record<string, number> }[];
  value?: { min?: number };
};

const groupsOf = (
  draft: SimilarSearchDraft,
  options: Parameters<typeof buildSimilarSearchQuery>[1],
) => (buildSimilarSearchQuery(draft, options).body.query as { stats: Group[] }).stats;

const groupOf = (groups: Group[], type: string) => groups.find((group) => group.type === type);

/** 戒指：抗性總和只有 30（偏低），另有 T1 生命 60 與 T1 攻速 */
function ringDraft(stats: DraftStat[] = []): SimilarSearchDraft {
  return chestDraft({
    category: 'accessory.ring',
    baseType: 'Two-Stone Ring',
    stats: [
      referenceStat('pseudo.pseudo_total_life', 60),
      referenceStat('pseudo.pseudo_total_elemental_resistance', 30),
      referenceStat('pseudo.pseudo_total_attack_speed', 7, 5),
      ...stats,
    ],
  });
}

describe('放寬查詢的 count 群組：每條參考詞綴 70% 軟下限', () => {
  it('正向詞取 70% 為下限、負向詞取 70% 為上限，沒有數字的詞綴不設', () => {
    const draft = chestDraft({
      stats: [
        referenceStat('pseudo.pseudo_total_life', 100),
        { ...referenceStat('explicit.stat_1256719186', -30, -24), tier: 2 },
        { ...referenceStat('explicit.stat_3', 1), valueless: true, threshold: undefined },
      ],
    });
    const count = groupOf(groupsOf(draft, { phase: 'floor', countMin: 2 }), 'count');
    expect(count?.filters).toEqual([
      { id: 'pseudo.pseudo_total_life', value: { min: 70 } },
      { id: 'explicit.stat_1256719186', value: { max: -21 } },
      { id: 'explicit.stat_3', value: {} },
    ]);
  });

  it('使用者把門檻調得比 70% 更低時，軟下限跟著放寬到門檻', () => {
    const draft = chestDraft({
      stats: [
        referenceStat('pseudo.pseudo_total_life', 100, 40),
        referenceStat('pseudo.pseudo_total_mana', 50),
      ],
    });
    const count = groupOf(groupsOf(draft, { phase: 'floor', countMin: 2 }), 'count');
    expect(count?.filters[0]).toEqual({ id: 'pseudo.pseudo_total_life', value: { min: 40 } });
  });

  it('`countFloor: none` 退回不帶數值的 count 群組', () => {
    const count = groupOf(
      groupsOf(chestDraft(), { phase: 'floor', countMin: 2, countFloor: 'none' }),
      'count',
    );
    expect(count?.filters.every((filter) => Object.keys(filter.value).length === 0)).toBe(true);
  });
});

describe('伺服器端 weight：以欄位軟上限正規化分母', () => {
  it('抗性總和偏低時分母用軟上限，避免三抗裝在加權總和裡壓過均衡裝', () => {
    const draft = ringDraft();
    const weight = groupOf(groupsOf(draft, { phase: 'ceiling', countMin: 2 }), 'weight');
    const weights = Object.fromEntries(weight!.filters.map((f) => [f.id, f.value.weight]));
    const cap = slotSoftCapOf('pseudo.pseudo_total_elemental_resistance', 'accessory.ring')!;
    expect(cap).toBeGreaterThan(30);
    expect(weights['pseudo.pseudo_total_elemental_resistance']).toBeCloseTo(1.3 / cap, 6);
    expect(weights['pseudo.pseudo_total_life']).toBeCloseTo(1.3 / 60, 6);

    // 三抗 120、生命 0、攻速 0 的偏科戒指 vs. 生命 60、抗性 30、攻速 7 的均衡戒指
    const sum = (values: Record<string, number>) =>
      Object.entries(values).reduce((total, [id, value]) => total + weights[id] * value, 0);
    const lopsided = sum({ 'pseudo.pseudo_total_elemental_resistance': 120 });
    const balanced = sum({
      'pseudo.pseudo_total_life': 60,
      'pseudo.pseudo_total_elemental_resistance': 30,
      'pseudo.pseudo_total_attack_speed': 7,
    });
    expect(balanced).toBeGreaterThan(lopsided);
  });

  it('來源數值已超過軟上限時照舊以來源數值為分母；沒有軟上限的詞綴不受影響', () => {
    const draft = chestDraft();
    const weight = groupOf(groupsOf(draft, { phase: 'ceiling' }), 'weight');
    const weights = Object.fromEntries(weight!.filters.map((f) => [f.id, f.value.weight]));
    expect(weights['pseudo.pseudo_total_elemental_resistance']).toBeCloseTo(1.3 / 90, 6);
    expect(weights['explicit.stat_124859000']).toBeCloseTo(1.3 / 50, 6);
  });

  it('外部提供的分母（WeightProvider）優先於預設軟上限', () => {
    const weight = groupOf(
      groupsOf(ringDraft(), {
        phase: 'ceiling',
        statWeights: { 'pseudo.pseudo_total_elemental_resistance': 2 },
        statDivisors: { 'pseudo.pseudo_total_elemental_resistance': 40 },
      }),
      'weight',
    );
    const filter = weight!.filters.find((f) => f.id === 'pseudo.pseudo_total_elemental_resistance');
    expect(filter?.value.weight).toBeCloseTo(2 / 40, 6);
  });
});

describe('同幣別價格篩選', () => {
  it('指定 priceCurrency 時，價格篩選帶上官方的通貨選項', () => {
    const body = buildSimilarSearchQuery(chestDraft(), {
      phase: 'staircase',
      countMin: 2,
      priceMax: 3,
      priceCurrency: 'divine',
    }).body as { query: { filters: { trade_filters: { filters: { price: unknown } } } } };
    expect(body.query.filters.trade_filters.filters.price).toEqual({ max: 3, option: 'divine' });
  });
});

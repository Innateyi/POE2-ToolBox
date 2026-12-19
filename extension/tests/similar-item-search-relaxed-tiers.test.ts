import { describe, expect, it } from 'vitest';
import {
  buildSimilarSearchQuery,
  relaxedSoftFloors,
  withLadderTiers,
  type DraftStat,
  type SimilarSearchDraft,
  type TierLadder,
} from '@/utils/similar-item-search';
import { chestDraft, referenceStat } from './helpers/similar-search-fixtures';

const APS = 'explicit.stat_210067635';
const LIFE = 'explicit.stat_3299347043';
const ACC = 'explicit.stat_803737631';

/** 攻速 T1 25–27、T2 20–24、T3 16–19、T4 11–15、T5 5–10 */
const apsLadder: TierLadder = {
  steps: [
    { tier: 1, lo: 25, hi: 27, floor: 25 },
    { tier: 2, lo: 20, hi: 24, floor: 20 },
    { tier: 3, lo: 16, hi: 19, floor: 16 },
    { tier: 4, lo: 11, hi: 15, floor: 11 },
    { tier: 5, lo: 5, hi: 10, floor: 5 },
  ],
};
const lifeLadder: TierLadder = {
  steps: [
    { tier: 1, lo: 100, hi: 109, floor: 100 },
    { tier: 2, lo: 90, hi: 99, floor: 90 },
    { tier: 3, lo: 80, hi: 89, floor: 80 },
  ],
};

const untiered = (stat: DraftStat): DraftStat => {
  const { tier: _tier, ...rest } = stat;
  return rest;
};

type Group = { type: string; value?: { min?: number }; filters: { id: string; value: unknown }[] };
const groupsOf = (draft: SimilarSearchDraft, countMin: number) =>
  (buildSimilarSearchQuery(draft, { phase: 'floor', countMin }).body.query as { stats: Group[] })
    .stats;

describe('relaxedSoftFloors：放寬到來源往下兩階', () => {
  it('T1 攻速放寬到 T3 下限；階級表最後一階為止；沒有階級表的詞綴不列', () => {
    const draft = chestDraft({
      stats: [
        referenceStat(APS, 27),
        { ...referenceStat(LIFE, 92), tier: 2 },
        referenceStat('pseudo.pseudo_total_life', 100),
      ],
    });
    expect(relaxedSoftFloors(draft, { [APS]: apsLadder, [LIFE]: lifeLadder })).toEqual({
      [APS]: 16,
      [LIFE]: 80,
    });
  });

  it('忽略、沒有數值與催化劑基準的詞綴不設', () => {
    const draft = chestDraft({
      stats: [
        { ...referenceStat(APS, 27), role: 'ignored' },
        { ...referenceStat(LIFE, 100), baselineValue: 80 },
      ],
    });
    expect(relaxedSoftFloors(draft, { [APS]: apsLadder, [LIFE]: lifeLadder })).toEqual({});
  });

  it('softFloors 與預設 70% 取較嚴者：階距寬的詞綴不會放到一半', () => {
    const draft = chestDraft({
      stats: [
        referenceStat(APS, 27),
        referenceStat(LIFE, 100),
        { ...referenceStat('explicit.stat_1256719186', -30, -24), tier: 2 },
      ],
    });
    const { body } = buildSimilarSearchQuery(draft, {
      phase: 'floor',
      countMin: 2,
      softFloors: { [APS]: 16, [LIFE]: 80, 'explicit.stat_1256719186': -28 },
    });
    const count = (body.query as { stats: Group[] }).stats.find((g) => g.type === 'count')!;
    expect(count.filters).toEqual([
      // 往下兩階 16 比 70%（18）鬆：守住 70%
      { id: APS, value: { min: 18 } },
      // 往下兩階 80 比 70% 緊：用階級表
      { id: LIFE, value: { min: 80 } },
      // 負向詞的上限同樣取較嚴（較負）者，但不超過使用者門檻
      { id: 'explicit.stat_1256719186', value: { max: -24 } },
    ]);
  });
});

describe('放寬查詢：少數 T1／T2 詞綴一定要有', () => {
  it('核心詞綴放進 and 群組，count 群組只數其餘詞綴', () => {
    const draft = chestDraft({
      stats: [
        referenceStat(APS, 27),
        { ...referenceStat(LIFE, 85), tier: 3 },
        { ...referenceStat(ACC, 300), tier: 4 },
        { ...referenceStat('pseudo.pseudo_total_mana', 60), tier: 5 },
      ],
    });
    const groups = groupsOf(draft, 3);
    const and = groups.find((g) => g.type === 'and')!;
    expect(and.filters).toContainEqual({ id: APS, value: { min: 18 } });
    const count = groups.find((g) => g.type === 'count')!;
    expect(count.value).toEqual({ min: 2 });
    expect(count.filters.map((f) => f.id)).toEqual([LIFE, ACC, 'pseudo.pseudo_total_mana']);
  });

  it('核心詞綴多到 count 群組容不下時不強制任何一條', () => {
    const groups = groupsOf(chestDraft(), 2);
    const count = groups.find((g) => g.type === 'count')!;
    expect(count.value).toEqual({ min: 2 });
    expect(count.filters).toHaveLength(chestDraft().stats.length);
  });
});

describe('withLadderTiers：沒有階級的來源以數值推算', () => {
  it('補上階級，超過參考上限的隨機詞綴改為不帶入，工藝詞綴照常', () => {
    const draft = chestDraft({
      stats: [
        untiered(referenceStat(APS, 26)),
        untiered(referenceStat(LIFE, 82)),
        { ...untiered(referenceStat(ACC, 12)), crafted: true },
      ],
    });
    const tiered = withLadderTiers(
      draft,
      { [APS]: apsLadder, [LIFE]: lifeLadder, [ACC]: apsLadder },
      2,
    );
    expect(tiered.stats.map((s) => [s.tier, s.role])).toEqual([
      [1, 'reference'],
      [3, 'ignored'],
      [4, 'reference'],
    ]);
  });

  it('已有任何階級資料時原樣回傳', () => {
    const draft = chestDraft();
    expect(withLadderTiers(draft, { [APS]: apsLadder }, 2)).toBe(draft);
  });
});

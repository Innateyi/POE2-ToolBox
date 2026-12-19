import { describe, expect, it } from 'vitest';
import {
  batchFilterRows,
  batchFiltersOf,
  buildSimilarSearchQuery,
  scoreSimilarity,
  setStatLimit,
  setStatRole,
  setStatThreshold,
  similarityPercent,
  type SimilarSearchDraft,
} from '@/utils/similar-item-search';
import { chestDraft, chestResult, englishStatText } from './helpers/similar-search-fixtures';

const RES = 'pseudo.pseudo_total_elemental_resistance';
const LIFE = 'pseudo.pseudo_total_life';
const EVASION = 'explicit.stat_124859000';

/** 只比抗性：來源 90，使用者要求 ≥ 120（在找升級） */
const raisedDraft = (): SimilarSearchDraft =>
  setStatThreshold(
    setStatRole(setStatRole(chestDraft(), LIFE, 'ignored'), EVASION, 'ignored'),
    RES,
    120,
  );

type Group = { type: string; filters: { id: string; value: unknown }[] };
const countFilterOf = (
  draft: SimilarSearchDraft,
  options: Parameters<typeof buildSimilarSearchQuery>[1],
  id: string,
) =>
  (buildSimilarSearchQuery(draft, options).body.query as { stats: Group[] }).stats
    .find((group) => group.type === 'count')
    ?.filters.find((filter) => filter.id === id)?.value;

describe('使用者親手調的門檻是硬條件', () => {
  it('放寬與深入的 count 群組照樣要求使用者門檻，不放到來源的 70%', () => {
    expect(countFilterOf(raisedDraft(), { phase: 'floor', countMin: 1 }, RES)).toEqual({
      min: 120,
    });
    expect(
      countFilterOf(raisedDraft(), { phase: 'deeper', countMin: 1, countFloor: 'none' }, RES),
    ).toEqual({ min: 120 });
  });

  it('只剩一條詞綴、門檻沒變的深入批次在條件明細顯示「相同」', () => {
    const draft = raisedDraft();
    const filters = batchFiltersOf(
      buildSimilarSearchQuery(draft, { phase: 'deeper', countMin: 1 }).body,
    );
    expect(batchFilterRows(draft, filters).find((row) => row.key === RES)?.status).toBe('same');
  });

  it('只改上限時門檻仍跟著容忍度，照常套軟下限', () => {
    const draft = setStatLimit(chestDraft(), LIFE, 150);
    expect(countFilterOf(draft, { phase: 'floor', countMin: 2 }, LIFE)).toEqual({
      min: 70,
      max: 150,
    });
  });
});

describe('相似度以使用者門檻為目標（門檻比來源嚴時）', () => {
  const score = (fire: number) =>
    scoreSimilarity(raisedDraft(), chestResult('x', { fire }).item, { englishStatText });

  it('跟來源一樣的抗性不再是 100%，達到門檻才是', () => {
    expect(score(90).similarity).toBeLessThan(0.8);
    expect(score(90).marks[RES]).not.toBe('met');
    expect(score(125).similarity).toBe(1);
  });

  it('容忍度算出的門檻（低於來源）仍以來源數值為目標', () => {
    const partial = scoreSimilarity(
      chestDraft(),
      chestResult('x', { life: 100, fire: 80, evasion: 50 }).item,
      {
        englishStatText,
      },
    );
    expect(partial.similarity).toBeLessThan(1);
    expect(partial.similarity).toBeGreaterThan(0.9);
  });
});

describe('similarityPercent', () => {
  it('無條件捨去，100% 只留給全部達標', () => {
    expect(similarityPercent(1)).toBe(100);
    expect(similarityPercent(0.998)).toBe(99);
    expect(similarityPercent(0.555)).toBe(55);
    expect(similarityPercent(0)).toBe(0);
    expect(similarityPercent(Number.NaN)).toBe(0);
  });
});

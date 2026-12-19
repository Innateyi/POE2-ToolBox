import { describe, expect, it } from 'vitest';
import {
  buildSimilarSearchQuery,
  resetPropertyThreshold,
  resetStatThreshold,
  setPropertyLimit,
  setStatLimit,
  setStatThreshold,
  type DraftProperty,
  type SimilarSearchDraft,
} from '@/utils/similar-item-search';
import { statBoundField, statBoundValue } from '@/components/similar-search/draft-rows';
import { chestDraft, referenceStat } from './helpers/similar-search-fixtures';

type StatGroup = {
  type: string;
  filters: { id: string; value: Record<string, number> }[];
};
const statGroupsOf = (draft: SimilarSearchDraft, phase: 'strict' | 'floor') =>
  (
    buildSimilarSearchQuery(draft, { phase, ...(phase === 'floor' ? { countMin: 2 } : {}) }).body
      .query as { stats: StatGroup[] }
  ).stats;
const filterOf = (groups: StatGroup[], type: string, id: string) =>
  groups.find((group) => group.type === type)?.filters.find((filter) => filter.id === id)?.value;

const LIFE = 'pseudo.pseudo_total_life';
const REDUCED_REQ = 'explicit.stat_3639275092';

/** 胸甲草稿加一條負數詞綴（降低能力值需求 18%，門檻 ≤ -14） */
const draftWithNegative = (): SimilarSearchDraft => ({
  ...chestDraft(),
  stats: [...chestDraft().stats, { ...referenceStat(REDUCED_REQ, -18, -14), pseudo: false }],
});

const evasion = (overrides: Partial<DraftProperty> = {}): DraftProperty => ({
  id: 'ev',
  value: 602,
  enabled: true,
  threshold: 481,
  customized: false,
  ...overrides,
});

describe('找相似的最小／最大值', () => {
  it('一般詞綴的上限帶進 and 群組的 max，與門檻下限並存；改上限算使用者自訂', () => {
    const draft = setStatLimit(chestDraft(), LIFE, 120);
    expect(draft.stats.find((stat) => stat.key === LIFE)).toMatchObject({
      threshold: 80,
      limit: 120,
      customized: true,
    });
    expect(filterOf(statGroupsOf(draft, 'strict'), 'and', LIFE)).toEqual({ min: 80, max: 120 });
  });

  it('負數詞綴：門檻是上限、另一側是下限', () => {
    const draft = setStatLimit(draftWithNegative(), REDUCED_REQ, -30);
    expect(filterOf(statGroupsOf(draft, 'strict'), 'and', REDUCED_REQ)).toEqual({
      max: -14,
      min: -30,
    });
  });

  it('放寬的 count 群組保留使用者上限（軟下限照算）', () => {
    const draft = setStatLimit(chestDraft(), LIFE, 120);
    expect(filterOf(statGroupsOf(draft, 'floor'), 'count', LIFE)).toEqual({ min: 70, max: 120 });
  });

  it('只清掉門檻時仍保留上限；還原詞綴時連上限一起清掉', () => {
    const limited = setStatLimit(chestDraft(), LIFE, 120);
    const cleared = setStatThreshold(limited, LIFE, undefined);
    expect(filterOf(statGroupsOf(cleared, 'strict'), 'and', LIFE)).toEqual({ max: 120 });
    const reset = resetStatThreshold(limited, LIFE);
    expect(reset.stats.find((stat) => stat.key === LIFE)).toMatchObject({
      threshold: 80,
      customized: false,
    });
    expect(reset.stats.find((stat) => stat.key === LIFE)).not.toHaveProperty('limit');
  });

  it('不接受非有限數值；調整不改動原本的草稿', () => {
    const original = chestDraft();
    expect(setStatLimit(original, LIFE, Number.NaN)).toBe(original);
    setStatLimit(original, LIFE, 120);
    expect(original.stats.find((stat) => stat.key === LIFE)).not.toHaveProperty('limit');
  });

  it('屬性的上限帶進官方屬性篩選，還原時清掉', () => {
    const draft = setPropertyLimit(chestDraft({ properties: [evasion()] }), 'ev', 700);
    const filters = buildSimilarSearchQuery(draft, { phase: 'strict' }).body.query as {
      filters: Record<string, { filters: Record<string, unknown> }>;
    };
    expect(filters.filters.armour_filters.filters.ev).toEqual({ min: 481, max: 700 });
    expect(resetPropertyThreshold(draft, 'ev').properties[0]).not.toHaveProperty('limit');
  });
});

describe('statBoundField／statBoundValue（最小／最大欄對應草稿欄位）', () => {
  it('一般詞綴：最小是門檻、最大是上限', () => {
    const stat = { ...referenceStat(LIFE, 100, 80), limit: 120 };
    expect(statBoundField(stat, 'min')).toBe('threshold');
    expect(statBoundField(stat, 'max')).toBe('limit');
    expect(statBoundValue(stat, 'min')).toBe(80);
    expect(statBoundValue(stat, 'max')).toBe(120);
  });

  it('負數詞綴：最大是門檻、最小是下限；無數值詞綴沒有欄位', () => {
    const negative = referenceStat(REDUCED_REQ, -18, -14);
    expect(statBoundField(negative, 'max')).toBe('threshold');
    expect(statBoundValue(negative, 'max')).toBe(-14);
    expect(statBoundValue(negative, 'min')).toBeUndefined();
    const valueless = { ...referenceStat('explicit.stat_frozen', 0), valueless: true };
    expect(statBoundField(valueless, 'min')).toBeNull();
  });
});

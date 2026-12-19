import { describe, expect, it } from 'vitest';
import {
  filterBySmartSearch,
  planSmartSearch,
  smartSearchHighlightRanges,
} from '@/utils/smart-search';

const STAT_LABELS = [
  '+# 最大生命',
  '若其它裝備的物品沒有生命詞綴，+# 最大生命',
  '最大能量護盾增加 #%，生命回復',
  '+#% 火焰抗性',
  '+#% 冰冷抗性',
  '#% 增加移動速度',
];

const filter = (query: string, labels: readonly string[] = STAT_LABELS) =>
  filterBySmartSearch(query, labels, (label) => label);

describe('Smart Search', () => {
  it('shows only contiguous matches when the query appears as typed', () => {
    expect(filter('最大生命')).toEqual([
      '+# 最大生命',
      '若其它裝備的物品沒有生命詞綴，+# 最大生命',
    ]);
  });

  it('falls back to space-separated words in any order when nothing matches contiguously', () => {
    expect(filter('生命 最大')).toEqual([
      '+# 最大生命',
      '若其它裝備的物品沒有生命詞綴，+# 最大生命',
      '最大能量護盾增加 #%，生命回復',
    ]);
  });

  it('matches every Chinese character in any order when no word tier matches', () => {
    expect(filter('火抗')).toEqual(['+#% 火焰抗性']);
    expect(filter('生命最大')).toEqual([
      '+# 最大生命',
      '若其它裝備的物品沒有生命詞綴，+# 最大生命',
      '最大能量護盾增加 #%，生命回復',
    ]);
  });

  it('keeps the official meaning for a query starting with ~ and never loosens it', () => {
    expect(filter('~生命 最大')).toEqual([
      '+# 最大生命',
      '若其它裝備的物品沒有生命詞綴，+# 最大生命',
      '最大能量護盾增加 #%，生命回復',
    ]);
    expect(filter('~生命最大')).toEqual([]);
  });

  it('shows every option for an empty query', () => {
    expect(filter('   ')).toEqual(STAT_LABELS);
  });

  it('ignores case and surrounding spaces', () => {
    expect(filter('  LIFE ', ['Life 回復', 'Mana'])).toEqual(['Life 回復']);
  });

  it('matches an item when any of its texts matches, deciding the tier over all texts', () => {
    const mods = [
      { id: 'life', texts: ['+# 最大生命', '+# to maximum Life'] },
      { id: 'es', texts: ['最大能量護盾增加 #%，生命回復', '#% increased maximum Energy Shield'] },
    ];
    const byTexts = (query: string) =>
      filterBySmartSearch(query, mods, (mod) => mod.texts).map((mod) => mod.id);
    expect(byTexts('maximum life')).toEqual(['life']);
    // 每個詞可以落在不同段文字（中文顯示文字與英文 key 混打）
    expect(byTexts('life 最大')).toEqual(['life']);
    expect(byTexts('生命最大')).toEqual(['life', 'es']);
  });

  it('keeps ASCII words whole in the character tier', () => {
    const labels = ['Life 回復', 'Mana 回復每秒', 'Leech 生命'];
    expect(filter('復life', labels)).toEqual(['Life 回復']);
    expect(filter('復l', labels)).toEqual(['Life 回復']);
  });

  describe('highlight ranges', () => {
    const ranges = (query: string, label: string) =>
      smartSearchHighlightRanges(planSmartSearch(query, [label]), label);

    it('marks the contiguous run for a contiguous match', () => {
      expect(ranges('最大生命', '+# 最大生命')).toEqual([[3, 7]]);
    });

    it('marks each matched character, merged and in text order', () => {
      expect(ranges('抗火', '+#% 火焰抗性')).toEqual([
        [4, 5],
        [6, 7],
      ]);
      expect(ranges('生命最大', '+# 最大生命')).toEqual([[3, 7]]);
    });

    it('marks each word of an official ~ query, ignoring case', () => {
      expect(ranges('~LIFE 回', 'Life 回復')).toEqual([
        [0, 4],
        [5, 6],
      ]);
    });

    it('marks nothing for an empty query or a label that does not match', () => {
      expect(ranges('', '+# 最大生命')).toEqual([]);
      expect(
        smartSearchHighlightRanges(planSmartSearch('火抗', ['+#% 火焰抗性']), '+# 最大生命'),
      ).toEqual([]);
    });
  });
});

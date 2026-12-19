// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick } from 'vue';
import { useAffixFilter } from '@/components/sidebar/composables/useAffixFilter';
import { useFilterData } from '@/components/sidebar/composables/useFilterData';
import type { ModTier } from '@/components/sidebar/types';
import { createPhoneticIndex, parsePinyinTable } from '@/utils/smart-search-phonetic';

const PINYIN_TABLE = parsePinyinTable({
  schemaVersion: 1,
  readings: {
    最: ['zui'],
    大: ['da', 'dai'],
    生: ['sheng'],
    命: ['ming'],
    火: ['huo'],
    焰: ['yan'],
  },
})!;

const mod = (key: string, displayKey: string, officialId: string, generation = '1'): ModTier => ({
  affinities: ['normal'],
  generation_type: generation,
  key,
  displayKey,
  displayTemplate: displayKey,
  level: '1',
  values: [['10', '20']],
  types: ['Ring'],
  officialId,
  tags: [],
});

/** 與實際資料相同：外層鍵是英文詞綴文字，成為詞綴分組的 key */
const RAW_MODS: Record<string, ModTier[]> = {
  '+# to maximum Life': [mod('+# to maximum Life', '+# 最大生命', 'explicit.life')],
  '#% increased maximum Energy Shield': [
    mod('#% increased maximum Energy Shield', '最大能量護盾增加 #%，生命回復', 'explicit.es'),
  ],
  '+#% to Fire Resistance': [mod('+#% to Fire Resistance', '+#% 火焰抗性', 'explicit.fire', '2')],
  '+# Flare Rating': [mod('+# Flare Rating', '+# 光焰性能', 'explicit.flare')],
};

describe('affix selector Smart Search', () => {
  let scope: ReturnType<typeof effectScope>;
  let filter: ReturnType<typeof useAffixFilter>;

  beforeEach(() => {
    vi.useFakeTimers();
    scope = effectScope();
    scope.run(() => {
      const data = useFilterData('poe1', () => 'Ring', { initialModsData: RAW_MODS });
      filter = useAffixFilter({
        rawModsData: () => data.rawModsData.value,
        currentTypeGroups: () => data.currentTypeGroups.value,
        getCategoryLabel: () => '一般',
        getCategoryPriority: () => 0,
        loadPinyinTable: async () => ({
          table: PINYIN_TABLE,
          index: createPhoneticIndex(PINYIN_TABLE),
        }),
      });
    });
  });

  afterEach(() => {
    scope.stop();
    vi.useRealTimers();
  });

  const search = async (query: string) => {
    filter.searchQuery.value = query;
    await nextTick();
    vi.runAllTimers();
    await nextTick();
    // 等拼音對照表載入完成再讀結果
    await Promise.resolve();
    await nextTick();
    return filter.filteredModTotalCount.value;
  };

  it('uses Match Tiers: contiguous text stays precise, reordered or shorthand Chinese still finds mods', async () => {
    expect(await search('最大生命')).toBe(1);
    expect(await search('生命最大')).toBe(2);
    expect(await search('火抗')).toBe(1);
  });

  it('still matches the English key in a Chinese interface', async () => {
    expect(await search('maximum life')).toBe(1);
  });

  it('decides the tier only among mods left by the prefix/suffix filter', async () => {
    filter.generationFilter.value = 'suffix';
    // 被前綴篩掉的「光焰性能」連續命中，不應把級別鎖在第 1 級而讓後綴清單變空
    expect(await search('焰性')).toBe(1);
  });

  it('finds mods by pinyin and Zhuyin keys after the other filters', async () => {
    expect(await search('zdsm')).toBe(1);
    expect(await search('yjo284g/au/')).toBe(1);
    filter.generationFilter.value = 'suffix';
    expect(await search('zdsm')).toBe(0);
    expect(await search('hy')).toBe(1);
  });
});

import {
  computed,
  readonly,
  shallowReadonly,
  shallowRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
} from 'vue';
import { filterModGroupsByItemLevel, parseItemLevelFilter } from '../utils';
import type { CategoryGroup, ModGroup } from '../types';
import { unescapeAffixNewlines } from '@/utils/affix-lexicon';
import { getActiveDisplayLocale } from '@/utils/i18n';
import {
  collectAvailableModTagGroups,
  modMatchesSelectedTags,
  type TagMatchMode,
} from '@/utils/mod-tag-catalog';
import { orderModsByMutexCluster } from '@/utils/mod-mutex';
import { filterBySmartSearch } from '@/utils/smart-search';
import type { PhoneticIndex } from '@/utils/smart-search-phonetic';
import {
  loadSmartSearchPinyinTable,
  type LoadedPinyinTable,
} from '@/utils/smart-search-pinyin-loader';
import { useDebouncedRef } from './useDebouncedSearch';

export type GenerationFilter = 'all' | 'prefix' | 'suffix';

export interface UseAffixFilterOptions {
  /** 原始詞綴資料；尚未載入（空物件）時不分組 */
  rawModsData: MaybeRefOrGetter<Readonly<Record<string, unknown>> | null | undefined>;
  /** 目前物品類別的完整詞綴清單 */
  currentTypeGroups: MaybeRefOrGetter<readonly ModGroup[]>;
  /** 目前選取的物品類別；切換時於單一 watcher 內重設並自動展開新類別大類，無需 flush: 'sync' */
  selectedType?: MaybeRefOrGetter<string>;
  getCategoryLabel: (affinity: string) => string;
  getCategoryPriority: (affinity: string) => number;
  /** 載入 Smart Search 拼音對照表（第 4 級）；預設與官方下拉共用同一份 */
  loadPinyinTable?: () => Promise<LoadedPinyinTable | null>;
}

/**
 * 詞綴的可搜尋文字：換行視為空白（英文字詞邊界），也提供換行直接拿掉後的連續文字
 * （中文關鍵字跨越描述檔折行時仍能命中）。中文與英文介面也比對英文 key。
 */
const searchableTexts = (mod: ModGroup, includeEnglishKey: boolean): string[] => {
  const sources = [mod.displayKey, mod.displayTemplate];
  if (includeEnglishKey || (!mod.displayKey && !mod.displayTemplate)) sources.push(mod.key);
  return sources.flatMap((text) => {
    if (!text) return [];
    const lines = unescapeAffixNewlines(text).split('\n');
    return [lines.join(' '), lines.join('')];
  });
};

/**
 * 詞綴選擇器的篩選狀態：關鍵字、物品等級區間、前／後綴切換，
 * 以及據此分組後的大類清單與大類展開／收合狀態。
 */
export function useAffixFilter({
  rawModsData,
  currentTypeGroups,
  selectedType,
  getCategoryLabel,
  getCategoryPriority,
  loadPinyinTable = loadSmartSearchPinyinTable,
}: UseAffixFilterOptions) {
  const searchQuery = shallowRef('');
  const debouncedSearchQuery = useDebouncedRef(searchQuery);
  // 第一次輸入關鍵字時才載入拼音對照表；載入前第 4 級略過
  const phonetic = shallowRef<PhoneticIndex | null>(null);
  const stopPinyinWatch = watch(debouncedSearchQuery, (query) => {
    if (!query.trim()) return;
    stopPinyinWatch();
    void loadPinyinTable().then((loaded) => {
      if (loaded) phonetic.value = loaded.index;
    });
  });
  const clearSearchQuery = () => {
    searchQuery.value = '';
  };

  const itemLevelMin = shallowRef('');
  const itemLevelMax = shallowRef('');
  const itemLevelRange = computed(() => ({
    min: parseItemLevelFilter(itemLevelMin.value),
    max: parseItemLevelFilter(itemLevelMax.value),
  }));
  const hasItemLevelFilter = computed(
    () =>
      String(itemLevelMin.value ?? '').trim() !== '' ||
      String(itemLevelMax.value ?? '').trim() !== '',
  );
  const hasActiveItemLevelRange = computed(
    () => itemLevelRange.value.min !== null || itemLevelRange.value.max !== null,
  );
  const isInvalidItemLevelRange = computed(
    () =>
      itemLevelRange.value.min !== null &&
      itemLevelRange.value.max !== null &&
      itemLevelRange.value.min > itemLevelRange.value.max,
  );
  const clearItemLevelFilter = () => {
    itemLevelMin.value = '';
    itemLevelMax.value = '';
  };

  const generationFilter = shallowRef<GenerationFilter>('all');
  // ToggleGroup 再次點擊已選項目會送出空值，維持原選項
  watch(generationFilter, (val, oldVal) => {
    if (!val && oldVal) {
      generationFilter.value = oldVal;
    }
  });

  const selectedTags = shallowRef<string[]>([]);
  const excludedTags = shallowRef<string[]>([]);
  const tagMatchMode = shallowRef<TagMatchMode>('all');
  const hasTagFilter = computed(
    () => selectedTags.value.length > 0 || excludedTags.value.length > 0,
  );
  const toggleTagFilter = (tag: string) => {
    if (!tag) return;
    if (selectedTags.value.includes(tag)) {
      selectedTags.value = selectedTags.value.filter((t) => t !== tag);
    } else if (excludedTags.value.includes(tag)) {
      excludedTags.value = excludedTags.value.filter((t) => t !== tag);
    } else {
      selectedTags.value = [...selectedTags.value, tag];
    }
  };
  const toggleExcludeTagFilter = (tag: string) => {
    if (!tag) return;
    if (excludedTags.value.includes(tag)) {
      excludedTags.value = excludedTags.value.filter((t) => t !== tag);
    } else {
      if (selectedTags.value.includes(tag)) {
        selectedTags.value = selectedTags.value.filter((t) => t !== tag);
      }
      excludedTags.value = [...excludedTags.value, tag];
    }
  };
  const clearTagFilter = () => {
    selectedTags.value = [];
    excludedTags.value = [];
  };

  // 套用物品等級、前／後綴世代與關鍵字篩選後的中間池（供動態標籤計數與大類分組共用）
  const nonTagFilteredMods = computed(() => {
    let filtered = filterModGroupsByItemLevel(
      [...toValue(currentTypeGroups)],
      itemLevelRange.value,
      {
        includeHigherTiersAboveMax: true,
      },
    );

    if (generationFilter.value === 'prefix') {
      filtered = filtered.filter((m) => String(m.generation_type) === '1');
    } else if (generationFilter.value === 'suffix') {
      filtered = filtered.filter((m) => String(m.generation_type) === '2');
    }

    if (debouncedSearchQuery.value.trim()) {
      const displayLocale = getActiveDisplayLocale();
      const includeEnglishKey =
        displayLocale === 'zh-TW' || displayLocale === 'zh-CN' || displayLocale === 'en';
      // 與官方下拉共用 Smart Search（ADR-0024），級別依其他條件篩完後仍可見的詞綴決定
      filtered = filterBySmartSearch(
        debouncedSearchQuery.value,
        filtered,
        (m) => searchableTexts(m, includeEnglishKey),
        { phonetic: phonetic.value },
      );
    }

    return filtered;
  });

  const availableTagGroups = computed(() =>
    collectAvailableModTagGroups([...toValue(currentTypeGroups)], {
      filteredMods: nonTagFilteredMods.value,
      selectedTags: selectedTags.value,
      excludedTags: excludedTags.value,
      tagMatchMode: tagMatchMode.value,
    }),
  );

  // 依據目前選取種類進行大類分組與排序，並套用搜尋篩選
  const groupedAffixes = computed(() => {
    const rawMods = toValue(rawModsData);
    if (!rawMods || Object.keys(rawMods).length === 0) return [];

    let filtered = nonTagFilteredMods.value;
    if (hasTagFilter.value) {
      const activeTags = selectedTags.value;
      const excluded = excludedTags.value;
      const mode = tagMatchMode.value;
      filtered = filtered.filter((m) => modMatchesSelectedTags(m, activeTags, mode, excluded));
    }

    const categoriesMap: Record<string, CategoryGroup> = {};
    // 每個大類已加入的詞綴 id；用 Set 查重，避免上千筆詞綴時逐一比對成 O(n²)
    const seenIdsByAffinity = new Map<string, Set<string>>();

    filtered.forEach((mod) => {
      const affinities = mod.affinities && mod.affinities.length > 0 ? mod.affinities : ['normal'];

      affinities.forEach((affKey) => {
        if (!categoriesMap[affKey]) {
          categoriesMap[affKey] = {
            affinity: affKey,
            label: getCategoryLabel(affKey),
            prefixes: [],
            suffixes: [],
            all: [],
            hasSplit: false,
            priority: getCategoryPriority(affKey),
          };
        }

        const cat = categoriesMap[affKey];
        let seenIds = seenIdsByAffinity.get(affKey);
        if (!seenIds) {
          seenIds = new Set();
          seenIdsByAffinity.set(affKey, seenIds);
        }

        if (!seenIds.has(mod.id)) {
          seenIds.add(mod.id);
          if (String(mod.generation_type) === '1') {
            cat.prefixes.push(mod);
          } else if (String(mod.generation_type) === '2') {
            cat.suffixes.push(mod);
          } else {
            cat.all.push(mod);
          }
        }
      });
    });

    // 只要該類別含有前綴 (generation_type === '1') 或後綴 (generation_type === '2') 就顯示前／後綴分欄；
    // 固定詞上綴、腐化、附魔等非前後綴世代則維持不分前後綴的單欄顯示。
    for (const key in categoriesMap) {
      const cat = categoriesMap[key];

      // 依據世代類型篩選 Tab 過濾
      if (generationFilter.value === 'prefix') {
        cat.suffixes = [];
        cat.all = [];
      } else if (generationFilter.value === 'suffix') {
        cat.prefixes = [];
        cat.all = [];
      }

      const hasPrefix = cat.prefixes.length > 0;
      const hasSuffix = cat.suffixes.length > 0;

      if (hasPrefix || hasSuffix) {
        cat.prefixes = orderModsByMutexCluster(cat.prefixes);
        cat.suffixes = orderModsByMutexCluster(cat.suffixes);
        cat.hasBothSplit = hasPrefix && hasSuffix;
        cat.hasOnlyPrefix = hasPrefix && !hasSuffix;
        cat.hasOnlySuffix = !hasPrefix && hasSuffix;
        cat.hasSplit = true;
      } else {
        cat.all = [...cat.prefixes, ...cat.suffixes, ...cat.all];
        cat.prefixes = [];
        cat.suffixes = [];
        cat.hasBothSplit = false;
        cat.hasOnlyPrefix = false;
        cat.hasOnlySuffix = false;
        cat.hasSplit = false;
      }
    }

    return Object.values(categoriesMap)
      .filter((c) => c.prefixes.length > 0 || c.suffixes.length > 0 || c.all.length > 0)
      .sort((a, b) => a.priority - b.priority);
  });

  const isEmpty = computed(() => groupedAffixes.value.length === 0);

  const filteredModTotalCount = computed(() =>
    groupedAffixes.value.reduce(
      (sum, cat) => sum + cat.prefixes.length + cat.suffixes.length + cat.all.length,
      0,
    ),
  );
  const canSelectAllFiltered = computed(
    () =>
      (Boolean(searchQuery.value.trim()) || hasTagFilter.value) && filteredModTotalCount.value > 0,
  );

  const expandedCategories = shallowRef<Set<string>>(new Set());

  const expandAll = (groups: CategoryGroup[]) => {
    const next = new Set(expandedCategories.value);
    let changed = false;
    groups.forEach((g) => {
      if (!next.has(g.label)) {
        next.add(g.label);
        changed = true;
      }
    });
    if (changed) expandedCategories.value = next;
  };

  // 切換物品類別、搜尋中、有標籤篩選、有等級區間或尚未有任何展開狀態時，自動展開所有命中的大類
  let lastObservedType = selectedType !== undefined ? toValue(selectedType) : undefined;
  watch(
    [
      () => (selectedType !== undefined ? toValue(selectedType) : undefined),
      groupedAffixes,
    ] as const,
    ([currentType, newGroups]) => {
      const typeChanged = currentType !== lastObservedType;
      lastObservedType = currentType;
      if (typeChanged) {
        expandedCategories.value = new Set(newGroups.map((g) => g.label));
        return;
      }
      if (
        searchQuery.value.trim() ||
        hasTagFilter.value ||
        hasActiveItemLevelRange.value ||
        expandedCategories.value.size === 0
      ) {
        expandAll(newGroups);
      }
    },
    { immediate: true },
  );

  const expandCategory = (label: string) => {
    if (expandedCategories.value.has(label)) return;
    const next = new Set(expandedCategories.value);
    next.add(label);
    expandedCategories.value = next;
  };

  const clearExpandedCategories = () => {
    if (expandedCategories.value.size === 0) return;
    expandedCategories.value = new Set();
  };

  const toggleCategory = (label: string) => {
    const next = new Set(expandedCategories.value);
    if (next.has(label)) {
      next.delete(label);
    } else {
      next.add(label);
    }
    expandedCategories.value = next;
  };

  const hasAnyExpandedCategory = computed(() =>
    groupedAffixes.value.some((g) => expandedCategories.value.has(g.label)),
  );

  const toggleAllCategories = () => {
    if (hasAnyExpandedCategory.value) {
      clearExpandedCategories();
    } else {
      expandAll(groupedAffixes.value);
    }
  };

  return {
    searchQuery,
    clearSearchQuery,
    itemLevelMin,
    itemLevelMax,
    itemLevelRange,
    hasItemLevelFilter,
    isInvalidItemLevelRange,
    clearItemLevelFilter,
    generationFilter,
    selectedTags: readonly(selectedTags),
    excludedTags: readonly(excludedTags),
    tagMatchMode,
    hasTagFilter,
    toggleTagFilter,
    toggleExcludeTagFilter,
    clearTagFilter,
    availableTagGroups,
    groupedAffixes,
    isEmpty,
    filteredModTotalCount,
    canSelectAllFiltered,
    expandedCategories: shallowReadonly(expandedCategories) as Readonly<
      import('vue').ShallowRef<ReadonlySet<string>>
    >,
    expandCategory,
    clearExpandedCategories,
    toggleCategory,
    hasAnyExpandedCategory,
    toggleAllCategories,
  };
}

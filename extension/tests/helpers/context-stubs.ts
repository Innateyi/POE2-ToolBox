import { shallowRef, toRef, type MaybeRefOrGetter } from 'vue';
import {
  provideFilterAffixListContext,
  type FilterAffixListContext,
} from '@/components/sidebar/filter-affix-context';
import type { GenerationFilter } from '@/components/sidebar/composables/useAffixFilter';
import {
  provideResultBoardContext,
  type ResultBoardContext,
} from '@/components/sidebar/result-board/result-board-context';

export interface StubFilterAffixListContextOptions extends Partial<
  Omit<
    FilterAffixListContext,
    | 'generationFilter'
    | 'searchQuery'
    | 'expandedKeys'
    | 'itemLevelMax'
    | 'conflictsByModId'
    | 'selectedTagSet'
    | 'excludedTagSet'
    | 'showModTags'
  >
> {
  generationFilter?: MaybeRefOrGetter<GenerationFilter>;
  searchQuery?: MaybeRefOrGetter<string>;
  expandedKeys?: MaybeRefOrGetter<ReadonlySet<string>>;
  itemLevelMax?: MaybeRefOrGetter<number | null>;
  conflictsByModId?: MaybeRefOrGetter<ReadonlyMap<string, readonly string[]>>;
  selectedTagSet?: MaybeRefOrGetter<ReadonlySet<string>>;
  excludedTagSet?: MaybeRefOrGetter<ReadonlySet<string>>;
  showModTags?: MaybeRefOrGetter<boolean>;
}

export function provideStubFilterAffixListContext(
  overrides: StubFilterAffixListContextOptions = {},
): FilterAffixListContext {
  const {
    generationFilter = 'all',
    searchQuery = '',
    expandedKeys = new Set<string>(),
    itemLevelMax = null,
    conflictsByModId = new Map<string, readonly string[]>(),
    selectedTagSet = new Set<string>(),
    excludedTagSet = new Set<string>(),
    showModTags = true,
    ...rest
  } = overrides;
  return provideFilterAffixListContext({
    generationFilter: toRef(generationFilter),
    searchQuery: toRef(searchQuery),
    expandedKeys: toRef(expandedKeys),
    itemLevelMax: toRef(itemLevelMax),
    conflictsByModId: toRef(conflictsByModId),
    selectedTagSet: toRef(selectedTagSet),
    excludedTagSet: toRef(excludedTagSet),
    showModTags: toRef(showModTags),
    isModSelected: () => false,
    isTierSelected: () => false,
    getTierNumber: (_tier, idx, mod) => Math.max(1, (mod.tiers?.length ?? 1) - idx),
    toggleCategory: () => {},
    toggleExpand: () => {},
    toggleSelect: () => {},
    toggleTierSelect: () => {},
    addFilter: () => {},
    addTierFilter: () => {},
    toggleTag: () => {},
    toggleExcludeTag: () => {},
    ...rest,
  });
}

export function provideStubResultBoardContext(
  overrides: Partial<ResultBoardContext> = {},
): ResultBoardContext {
  return provideResultBoardContext({
    rates: shallowRef(undefined),
    conversionCurrency: shallowRef('auto'),
    currencies: shallowRef({}),
    isExpanded: () => false,
    cardSnapshot: () => undefined,
    stashRegexForEntries: () => ({ parts: [], ambiguousIds: [], unpricedIds: [], tooLongIds: [] }),
    stashCopy: { copied: shallowRef(null), copy: async () => true },
    hideSeller: () => {},
    travelSeller: () => {},
    travelEntries: () => {},
    togglePicked: () => {},
    toggleGroupPicked: () => {},
    toggleExpanded: () => {},
    locate: () => {},
    travel: () => {},
    pin: () => {},
    focusSeller: () => {},
    openSimilar: () => {},
    ...overrides,
  });
}

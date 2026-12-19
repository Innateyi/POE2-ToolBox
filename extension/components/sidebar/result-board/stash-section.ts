import { computed, type Ref } from 'vue';
import type { TravelStateMap } from '@/entrypoints/content/logic/result-board-runtime';
import { t } from '@/utils/i18n';
import type { CurrencyRateSnapshot } from '@/utils/price-comparison';
import type { StashRegexCopiedEvent } from '@/utils/result-board/board-actions';
import type { BoardEntry } from '@/utils/result-board/board-entry';
import {
  projectSellerStashGroups,
  type SellerStashGroup,
  type SellerSummary,
} from '@/utils/result-board/board-projection';
import type { BoardMark } from '@/utils/result-board/board-session';
import {
  buildStashRegex,
  STASH_SEARCH_MAX_LENGTH,
  type StashRegexResult,
} from '@/utils/result-board/stash-regex';
import type { PoeVersion } from '@/utils/trade-context';

/** 賣家展開區的一個倉庫分頁：分區資料加上整頁勾選狀態與該頁的倉庫搜尋 regex */
export interface StashSection extends SellerStashGroup {
  pickState: boolean | 'indeterminate';
  regex?: StashRegexResult;
}

/** 依賣家、匯率、已售出標記與勾選函式一次組出各倉庫分頁的勾選狀態與搜尋 Regex */
export function buildSellerStashSections(input: {
  seller: SellerSummary;
  rates?: CurrencyRateSnapshot;
  marks: Readonly<Record<string, BoardMark>>;
  isPicked: (entry: BoardEntry) => boolean;
  regexForEntries: (entries: readonly BoardEntry[]) => StashRegexResult;
}): StashSection[] {
  const { seller, rates, marks, isPicked, regexForEntries } = input;
  const soldIds = new Set<string>();
  for (const entry of seller.entries) {
    if (marks[entry.id] === 'sold') soldIds.add(entry.id);
  }
  return projectSellerStashGroups(seller, rates, soldIds).map((group) => {
    const buyable = group.entries.filter((entry) => entry.instantBuyout && !soldIds.has(entry.id));
    const pickedCount = buyable.filter(isPicked).length;
    const pickState: boolean | 'indeterminate' =
      buyable.length === 0 || pickedCount === 0
        ? false
        : pickedCount === buyable.length
          ? true
          : 'indeterminate';
    return {
      ...group,
      pickState,
      regex: group.instantBuyoutCount > 0 ? regexForEntries(group.entries) : undefined,
    };
  });
}

/** 為單一倉庫分頁的已勾選物品產生搜尋 Regex（排除已售出） */
export function buildGroupStashRegex(
  groupEntries: readonly BoardEntry[],
  marks: Readonly<Record<string, BoardMark>>,
  isPicked: (entry: BoardEntry) => boolean,
  version: PoeVersion,
): StashRegexResult {
  const active = groupEntries.filter((entry) => marks[entry.id] !== 'sold');
  const picked = active.filter(isPicked);
  const pickedIds = new Set(picked.map((entry) => entry.id));
  return buildStashRegex({
    picked,
    others: active.filter((entry) => !pickedIds.has(entry.id)),
    maxLength: STASH_SEARCH_MAX_LENGTH[version],
  });
}

/**
 * 倉庫搜尋字串的複製與「已複製」回饋，由 Result Board Workspace 持有（官方內嵌賣家帶與側邊欄共用），
 * 前往藏身處後的自動複製也會點亮同一份狀態。
 */
export interface StashCopyFeedback {
  readonly copied: Readonly<Ref<StashRegexCopiedEvent | null>>;
  readonly copy: (text: string, target: StashRegexCopiedEvent) => Promise<boolean>;
}

/**
 * 倉庫分頁列共用的衍生狀態（官方內嵌賣家帶與側邊欄共用）。
 * 「已複製」只在剪貼簿實際寫入成功後亮起，來源是 Workspace 的複製回饋狀態。
 */
export function useStashSectionView(input: {
  group: () => StashSection;
  marks: () => Readonly<Record<string, BoardMark>>;
  isPicked: () => (entry: BoardEntry) => boolean;
  travelStates: () => TravelStateMap;
  stashCopy: StashCopyFeedback;
}) {
  const copiedKey = computed(() => {
    const copied = input.stashCopy.copied.value;
    if (!copied) return null;
    return input.group().entries.some((entry) => entry.id === copied.entryId)
      ? copied.partKey
      : null;
  });

  function handleCopy(text: string, partKey: string): void {
    const entryId = input.group().entries[0]?.id;
    if (!entryId) return;
    void input.stashCopy.copy(text, { entryId, partKey });
  }

  const parts = computed(() => input.group().regex?.parts ?? []);

  const pickedCount = computed(() => {
    const marks = input.marks();
    const isPicked = input.isPicked();
    return input
      .group()
      .entries.filter(
        (entry) => entry.instantBuyout && marks[entry.id] !== 'sold' && isPicked(entry),
      ).length;
  });

  const tabBusy = computed(() => {
    const states = input.travelStates();
    return input.group().entries.some((entry) => Boolean(states[entry.id]));
  });

  const tabVisited = computed(() => {
    const marks = input.marks();
    return input.group().entries.some((entry) => marks[entry.id] === 'visited');
  });

  const warnings = computed(() => {
    const regex = input.group().regex;
    if (!regex) return [];
    return [
      regex.ambiguousIds.length > 0
        ? t('resultBoard.regex.ambiguous', { count: regex.ambiguousIds.length })
        : '',
      regex.unpricedIds.length > 0
        ? t('resultBoard.regex.unpriced', { count: regex.unpricedIds.length })
        : '',
      regex.tooLongIds.length > 0
        ? t('resultBoard.regex.tooLong', { count: regex.tooLongIds.length })
        : '',
    ].filter(Boolean);
  });

  return {
    copiedKey,
    handleCopy,
    parts,
    pickedCount,
    tabBusy,
    tabVisited,
    warnings,
  };
}

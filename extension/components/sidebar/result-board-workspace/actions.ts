import { getCurrentScope, onScopeDispose, readonly, shallowRef, type Ref } from 'vue';
import {
  buildGroupStashRegex,
  type StashCopyFeedback,
} from '@/components/sidebar/result-board/stash-section';
import {
  pickBoardTravelTarget,
  resolveStashRegexAutoCopy,
  TRAVEL_FAILURE_MESSAGES,
  type StashRegexCopiedEvent,
} from '@/utils/result-board/board-actions';
import type { BoardEntry } from '@/utils/result-board/board-entry';
import {
  MIN_OFFICIAL_SELLER_COUNT,
  type BoardFilterState,
} from '@/utils/result-board/board-filter-store';
import type { SellerSummary } from '@/utils/result-board/board-projection';
import type { BoardState } from '@/utils/result-board/board-session';
import type { StashRegexResult } from '@/utils/result-board/stash-regex';
import type { PoeVersion } from '@/utils/trade-context';
import type { ResultBoardWorkspaceHost } from './host';

/** 「已複製」勾選維持的時間 */
export const STASH_COPY_FEEDBACK_MS = 1_500;

export interface BoardActionsInput {
  host: ResultBoardWorkspaceHost;
  version: PoeVersion;
  session: Readonly<Ref<BoardState>>;
  filters: Readonly<Ref<BoardFilterState>>;
  isPicked: (entry: BoardEntry) => boolean;
  /** 賣家目前可直購件數（投影結果；未投影時為空） */
  sellerInstantCount: (account: string) => number;
  expandSeller: (account: string) => void;
}

/**
 * 側邊欄與官方內嵌賣家帶共用的結果／賣家動作：定位、釘選、前往藏身處（成功後自動複製倉庫搜尋字串）、
 * 手動複製與「已複製」回饋、隱藏賣家與跳到賣家。所有提示與剪貼簿都經由 host。
 */
export function createBoardActions(input: BoardActionsInput) {
  const { host, version, session, filters, isPicked } = input;
  const { board, feedback } = host;
  const store = board.filters;

  const copiedStash = shallowRef<StashRegexCopiedEvent | null>(null);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;

  function markCopied(event: StashRegexCopiedEvent): void {
    copiedStash.value = event;
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      copiedStash.value = null;
      copiedTimer = undefined;
    }, STASH_COPY_FEEDBACK_MS);
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      if (copiedTimer) clearTimeout(copiedTimer);
    });
  }

  /** 手動複製一段搜尋字串；只有剪貼簿真的寫入成功才亮起「已複製」 */
  async function copyStashRegex(text: string, target: StashRegexCopiedEvent): Promise<boolean> {
    try {
      await feedback.writeClipboard(text);
    } catch {
      feedback.toast('resultBoard.regex.copyFailed', 'error');
      return false;
    }
    markCopied(target);
    feedback.toast('resultBoard.regex.copied', 'success');
    return true;
  }

  async function autoCopy(entryId: string, regex: StashRegexResult | undefined): Promise<void> {
    const copy = resolveStashRegexAutoCopy(regex);
    if (!copy) return;
    try {
      await feedback.writeClipboard(copy.text);
    } catch {
      // 前往藏身處時視窗常失去焦點，剪貼簿會拒絕；改提示手動複製
      feedback.toast('resultBoard.regex.autoCopyFocusHint', 'default');
      return;
    }
    markCopied({ entryId, partKey: copy.partKey });
    feedback.toast(copy.successMessage, 'success', copy.successParams);
  }

  async function travelTo(id: string, onConfirmed?: () => void): Promise<void> {
    const outcome = await board.travel(
      id,
      () => feedback.toast('resultBoard.travelRefreshing', 'default'),
      onConfirmed,
    );
    if (outcome !== 'travelled' && outcome !== 'in-progress') {
      feedback.toast(TRAVEL_FAILURE_MESSAGES[outcome], 'error');
    }
  }

  /** 從一組物品挑一筆前往藏身處；確認抵達後自動複製 `regexFor(target)` 的搜尋字串 */
  async function travelGroup(
    entries: readonly BoardEntry[],
    regexFor: (target: BoardEntry) => StashRegexResult,
  ): Promise<void> {
    const target = pickBoardTravelTarget(entries, session.value.marks, isPicked);
    if (!target) {
      feedback.toast('resultBoard.travelUnavailable', 'error');
      return;
    }
    await travelTo(target.id, () => {
      void autoCopy(target.id, regexFor(target));
    });
  }

  const regexFor = (entries: readonly BoardEntry[]): StashRegexResult =>
    buildGroupStashRegex(entries, session.value.marks, isPicked, version);

  /** 倉庫分頁「前往分頁」：抵達後複製這個分頁的搜尋字串 */
  function travelEntries(entries: readonly BoardEntry[]): Promise<void> {
    return travelGroup(entries, () => regexFor(entries));
  }

  /** 賣家「前往藏身處」：抵達後複製目標物品所在分頁的搜尋字串 */
  function travelSeller(seller: SellerSummary): Promise<void> {
    return travelGroup(seller.entries, (target) => {
      const targetTab = target.stash?.name ?? '';
      const tabEntries = seller.entries.filter((entry) => (entry.stash?.name ?? '') === targetTab);
      return regexFor(tabEntries.length > 0 ? tabEntries : seller.entries);
    });
  }

  function locate(id: string): void {
    if (!board.locate(id)) feedback.toast('resultBoard.locateFailed', 'error');
  }

  function pin(id: string): void {
    if (!board.pin(id)) feedback.toast('resultBoard.pinUnavailable', 'error');
  }

  /** 隱藏賣家；若正好是鎖定中的賣家一併解除鎖定，避免內嵌賣家帶卡在已隱藏的賣家 */
  function hideSeller(account: string): void {
    board.hideSeller(account);
    if (filters.value.selectedSellerAccount === account) store.selectSellerAccount(null);
  }

  /**
   * 從物品清單跳到某位賣家：開啟賣家分組篩選並展開該賣家。
   * 賣家件數低於目前記憶門檻時自動調降（最低 2）並以 toast 告知，確保切過去看得到。
   */
  function focusSeller(account: string): void {
    const count = input.sellerInstantCount(account);
    const current = filters.value.sellerThreshold;
    const target = count >= MIN_OFFICIAL_SELLER_COUNT && current > count ? count : current;
    if (target < current) {
      feedback.toast('resultBoard.minCountLowered', 'default', { count: target });
    }
    store.setSellerThreshold(target, 'sidebar');
    input.expandSeller(account);
  }

  return {
    locate,
    pin,
    travel: (id: string) => travelTo(id),
    travelEntries,
    travelSeller,
    hideSeller,
    showAllSellers: () => board.showAllSellers(),
    focusSeller,
    stashCopy: { copied: readonly(copiedStash), copy: copyStashRegex } satisfies StashCopyFeedback,
    canFindSimilar: (id: string) => host.similar.canOpen(board.readEntryItem(id)),
    openSimilar: (id: string, anchor: Element) =>
      host.similar.open(board.readEntryItem(id), anchor),
  };
}

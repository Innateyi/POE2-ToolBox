import { computed, toValue, type MaybeRefOrGetter } from 'vue';
import type { CurrencyRateSnapshot } from '@/utils/price-comparison';
import type { BoardEntry } from '@/utils/result-board/board-entry';
import {
  sumPrices,
  type PriceTotal,
  type SellerSummary,
} from '@/utils/result-board/board-projection';
import type { BoardMark } from '@/utils/result-board/board-session';
import type { StashRegexResult } from '@/utils/result-board/stash-regex';
import type { PoeVersion } from '@/utils/trade-context';
import { buildGroupStashRegex } from './stash-section';

export interface SellerPickState {
  readonly pickedEntries: readonly BoardEntry[];
  readonly pickedTotal: PriceTotal;
}

export interface UseBoardSelectionOptions {
  version: PoeVersion;
  sellers: MaybeRefOrGetter<readonly SellerSummary[]>;
  marks: MaybeRefOrGetter<Readonly<Record<string, BoardMark>>>;
  rates: MaybeRefOrGetter<CurrencyRateSnapshot | undefined>;
  unpickedIds: MaybeRefOrGetter<ReadonlySet<string>>;
  togglePickedId: (id: string) => void;
  togglePickedIds: (ids: readonly string[]) => void;
  clearUnpickedIds: () => void;
}

export interface StashRegexOverrides {
  marks?: Readonly<Record<string, BoardMark>>;
  isPicked?: (entry: BoardEntry) => boolean;
}

export const EMPTY_SELLER_MARKS: Readonly<Record<string, BoardMark>> = Object.freeze({});

/** 比較兩份扁平鍵值表是否擁有相同的鍵與值 */
function sameRecordValues<T>(
  left: Readonly<Record<string, T>>,
  right: Readonly<Record<string, T>>,
): boolean {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (left[key] !== right[key]) return false;
  }
  return true;
}

/**
 * 由全域鍵值表抽出單一賣家條目的子集；內容與前次快照相同時沿用舊參考（純函式，搭配 computed previous）。
 */
export function sliceEntriesRecord<T>(
  entries: readonly BoardEntry[],
  source: Readonly<Record<string, T>>,
  previous: Readonly<Record<string, T>> | undefined,
  emptyRecord: Readonly<Record<string, T>>,
): Readonly<Record<string, T>> {
  let local: Record<string, T> | null = null;
  for (const entry of entries) {
    const value = source[entry.id];
    if (value !== undefined) {
      local ??= {};
      local[entry.id] = value;
    }
  }
  const resolved: Readonly<Record<string, T>> = local ?? emptyRecord;
  return previous !== undefined && sameRecordValues(previous, resolved) ? previous : resolved;
}

/** 按賣家切分鍵值表並沿用未變動賣家的物件參考（純函式，搭配 computed previous）。 */
export function sliceRecordBySeller<T>(
  sellers: readonly SellerSummary[],
  source: Readonly<Record<string, T>>,
  previous: ReadonlyMap<string, Readonly<Record<string, T>>> | undefined,
  emptyRecord: Readonly<Record<string, T>>,
): ReadonlyMap<string, Readonly<Record<string, T>>> {
  const next = new Map<string, Readonly<Record<string, T>>>();
  for (const seller of sellers) {
    next.set(
      seller.account,
      sliceEntriesRecord(seller.entries, source, previous?.get(seller.account), emptyRecord),
    );
  }
  return next;
}

interface PickStateSnapshot {
  readonly rates: CurrencyRateSnapshot | undefined;
  readonly byAccount: ReadonlyMap<string, SellerPickState>;
}

/**
 * 賣家檢視的勾選狀態（預設全選可直購且未售出物品，與官方內嵌賣家列共用存放區）、小計快取與倉庫搜尋 regex。
 */
export function useBoardSelection({
  version,
  sellers,
  marks,
  rates,
  unpickedIds,
  togglePickedId,
  togglePickedIds,
  clearUnpickedIds,
}: UseBoardSelectionOptions) {
  const isPicked = (entry: BoardEntry): boolean =>
    entry.instantBuyout &&
    toValue(marks)[entry.id] !== 'sold' &&
    !toValue(unpickedIds).has(entry.id);

  function togglePicked(entry: BoardEntry): void {
    if (!entry.instantBuyout || toValue(marks)[entry.id] === 'sold') return;
    togglePickedId(entry.id);
  }

  /** 切換同一個倉庫分頁內所有可直購且未售出物品的勾選狀態 */
  function toggleGroupPicked(groupEntries: readonly BoardEntry[]): void {
    const currentMarks = toValue(marks);
    const buyableIds = groupEntries
      .filter((entry) => entry.instantBuyout && currentMarks[entry.id] !== 'sold')
      .map((entry) => entry.id);
    if (buyableIds.length === 0) return;
    togglePickedIds(buyableIds);
  }

  /**
   * 一次計算每位可見賣家的已勾選物品與價格小計，並透過 Vue 3.5 computed `previous` 對未變動賣家沿用先前物件參考，
   * 避免單一物品切換勾選或標記時跨賣家重算 `sumPrices()` 並觸發無關賣家列重繪。
   */
  const pickStateSnapshot = computed<PickStateSnapshot>((previous) => {
    const byAccount = new Map<string, SellerPickState>();
    const currentRates = toValue(rates);
    const currentMarks = toValue(marks);
    const currentUnpicked = toValue(unpickedIds);
    const ratesUnchanged = previous !== undefined && previous.rates === currentRates;
    for (const seller of toValue(sellers)) {
      const pickedEntries = seller.entries.filter(
        (entry) =>
          entry.instantBuyout &&
          currentMarks[entry.id] !== 'sold' &&
          !currentUnpicked.has(entry.id),
      );
      const prior = ratesUnchanged ? previous.byAccount.get(seller.account) : undefined;
      const unchanged =
        prior !== undefined &&
        prior.pickedEntries.length === pickedEntries.length &&
        prior.pickedEntries.every((entry, index) => entry === pickedEntries[index]);
      byAccount.set(
        seller.account,
        unchanged
          ? prior
          : {
              pickedEntries,
              pickedTotal: sumPrices(
                pickedEntries.map((entry) => entry.price),
                currentRates,
              ),
            },
      );
    }
    return { rates: currentRates, byAccount };
  });

  const sellerPickStateByAccount = computed<ReadonlyMap<string, SellerPickState>>(
    () => pickStateSnapshot.value.byAccount,
  );

  /** 按賣家切分標記表並沿用未變動賣家的物件參考，避免其他賣家標記變動時重繪整份賣家清單 */
  const sellerMarksByAccount = computed<ReadonlyMap<string, Readonly<Record<string, BoardMark>>>>(
    (previous) =>
      sliceRecordBySeller(toValue(sellers), toValue(marks), previous, EMPTY_SELLER_MARKS),
  );

  /** 勾選物品的倉庫搜尋 regex；排除已售出，只和同一群組其他未售出的已載入結果區分 */
  function stashRegexForEntries(
    groupEntries: readonly BoardEntry[],
    overrides?: StashRegexOverrides,
  ): StashRegexResult {
    return buildGroupStashRegex(
      groupEntries,
      overrides?.marks ?? toValue(marks),
      overrides?.isPicked ?? isPicked,
      version,
    );
  }

  function resetSelection(): void {
    clearUnpickedIds();
  }

  return {
    isPicked,
    togglePicked,
    toggleGroupPicked,
    sellerPickStateByAccount,
    sellerMarksByAccount,
    stashRegexForEntries,
    resetSelection,
  };
}

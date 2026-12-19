/**
 * 搜尋結果看板的統一投影介面（單一外部 seam）：
 * - 以同一套過濾通道（關鍵字、詞綴、價格區間、隱藏已售出、只看可直購、隱藏賣家）同時驅動物品清單、賣家分組與官方頁快速篩選
 * - 關閉賣家篩選（`itemMinSellerCount === 0`）時呈現物品清單；開啟賣家篩選（`itemMinSellerCount >= 2`）時轉為賣家分組模式
 * - 展開賣家卡片時按需計算倉庫分頁分組與價格排序
 */
import {
  convertPrice,
  getPriceFilterCurrencyOptions,
  resolveDefaultPriceFilterCurrency,
  type ConversionCurrency,
  type CurrencyRateSnapshot,
} from '@/utils/price-comparison';
import type { PoeVersion } from '@/utils/trade-context';
import type { BoardEntry } from './board-entry';
import {
  BOARD_MOD_QUICK_FILTERS,
  BOARD_MOD_TIER_CAPS,
  aggregateBoardModOptions,
  describeMatchedMods,
  filterModOptions,
  matchesModConditions,
  type BoardModAffixKind,
  type BoardModCondition,
  type BoardModOption,
  type BoardModQuickFilter,
  type BoardModRoll,
  type BoardModTierCap,
} from './board-mods';
import {
  availableSortModes,
  filterEntries,
  matchesBoardEntry,
  parseSearchTokens,
  sortEntries,
  type BoardSortMode,
} from './board-query';
import {
  isOverrideFilterActive,
  matchesBoardOverrideFilter,
  type BoardOverrideFilter,
  type BoardOverrideMetricKey,
  type BoardOverrideMetricsResult,
} from './board-override';
import {
  aggregateSellers,
  filterSellers,
  groupSellerEntriesByStash,
  sortSellers,
  sumPrices,
  type PriceRange,
  type PriceTotal,
  type SellerStashGroup,
  type SellerSummary,
} from './board-sellers';
import type { BoardMark, CurrencyDisplay } from './board-session';

export {
  BOARD_MOD_QUICK_FILTERS,
  BOARD_MOD_TIER_CAPS,
  availableSortModes,
  describeMatchedMods,
  sumPrices,
  type BoardModAffixKind,
  type BoardModCondition,
  type BoardModOption,
  type BoardModQuickFilter,
  type BoardModRoll,
  type BoardModTierCap,
  type BoardOverrideFilter,
  type BoardOverrideMetricKey,
  type BoardOverrideMetricsResult,
  type BoardSortMode,
  type PriceRange,
  type PriceTotal,
  type SellerStashGroup,
  type SellerSummary,
};

/** 輸入框的字串 → 數值；空白或非正數時視為沒有設定 */
export function parsePriceBound(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

export interface PriceSummary {
  /** 匯率快照的主通貨 */
  currency: string;
  min: number;
  median: number;
  /** 參與計算（能換算）的件數 */
  count: number;
}

export interface PriceFilterCurrencyOption {
  readonly code: string;
  readonly display?: CurrencyDisplay;
}

export interface ResolvedBoardPriceFilterModel {
  readonly currencyCode?: string;
  readonly currency?: CurrencyDisplay;
  readonly options: readonly PriceFilterCurrencyOption[];
}

/**
 * 統一解析看板與官方二次篩選的價格區間幣別：
 * - 尚未手動鎖定（`selectedCurrency === null`）時，依目前搜尋結果的中位價套用換算階梯自動預選
 * - 已手動選定且在目前快照內有效時沿用所選幣別
 */
export function resolveBoardPriceFilterModel(input: {
  version: PoeVersion;
  rates: CurrencyRateSnapshot | undefined;
  entries: readonly BoardEntry[];
  selectedCurrency: string | null;
  resolveCurrencyDisplay: (code: string | undefined) => CurrencyDisplay | undefined;
  /** 換算單位為固定幣別時作為預設幣別 */
  conversionCurrency?: ConversionCurrency;
}): ResolvedBoardPriceFilterModel {
  const { version, rates, entries, selectedCurrency, resolveCurrencyDisplay } = input;
  if (!rates) return { options: [] };
  const optionCodes = getPriceFilterCurrencyOptions(version, rates);
  const options: PriceFilterCurrencyOption[] = optionCodes.map((code) => ({
    code,
    display: resolveCurrencyDisplay(code),
  }));

  let currencyCode: string | undefined;
  if (selectedCurrency && optionCodes.includes(selectedCurrency as (typeof optionCodes)[number])) {
    currencyCode = selectedCurrency;
  } else {
    const median = summarizePrices(entries, rates)?.median;
    currencyCode = resolveDefaultPriceFilterCurrency(
      version,
      rates,
      median,
      input.conversionCurrency,
    );
  }

  return {
    currencyCode,
    currency: resolveCurrencyDisplay(currencyCode),
    options,
  };
}

export interface BoardViewProjectionInput {
  entries: readonly BoardEntry[];
  marks: Readonly<Record<string, BoardMark>>;
  hiddenAccounts: ReadonlySet<string>;
  sortMode: BoardSortMode;
  instantOnly: boolean;
  hideSold: boolean;
  keyword: string;
  priceMin?: number;
  priceMax?: number;
  /** `priceMin`／`priceMax` 所使用的通貨代碼；省略時以 `rates.primary` 解讀 */
  priceCurrency?: string;
  /** 賣家分組篩選的「至少可直購 N 件」門檻（0 表示關閉、顯示物品清單；>= 2 表示開啟賣家分組模式） */
  itemMinSellerCount?: number;
  /** 官方頁賣家列鎖定的單一賣家帳號（null／未設表示顯示全部符合門檻的賣家） */
  selectedSellerAccount?: string | null;
  modConditions: readonly BoardModCondition[];
  modPickerQuery: string;
  modQuickFilter: BoardModQuickFilter;
  /** PoE 2 符文覆寫動態指標篩選與預先算好的覆寫指標表 */
  overrideFilter?: BoardOverrideFilter;
  overrideMetrics?: BoardOverrideMetricsResult;
  rates: CurrencyRateSnapshot | undefined;
  extraSearchLines?: (entry: BoardEntry) => readonly string[];
  resolveStatLabel: (hash: string) => string;
}

export interface BoardViewProjection {
  soldIds: ReadonlySet<string>;
  hasSoldEntries: boolean;
  hasMixedInstantBuyout: boolean;
  conversionAvailable: boolean;
  sortModes: readonly BoardSortMode[];
  filteredEntries: readonly BoardEntry[];
  /** 套用所有二次篩選後、套用 `itemMinSellerCount` 前，每位賣家的可直購件數 */
  filteredSellerInstantCounts: ReadonlyMap<string, number>;
  /** 依目前條件與 `itemMinSellerCount` 聚合出的全部符合賣家（不受 `selectedSellerAccount` 鎖定影響，供官方頁賣家晶片列切換使用） */
  itemSellers: readonly SellerSummary[];
  /** 賣家分組列表（套用 `itemMinSellerCount` 與 `selectedSellerAccount` 鎖定後的最終賣家列表） */
  sellers: readonly SellerSummary[];
  /** 經目前 `itemSellers` 校驗後的有效鎖定賣家帳號（過期或不存在時自動收斂為 null） */
  selectedSellerAccount: string | null;
  /** 符合 `itemMinSellerCount` 門檻的總物品數（不受單一賣家鎖定影響，與 `itemSellers.length` 同口徑） */
  qualifyingSellerItemCount: number;
  /**
   * 每位賣家在目前過濾通道結果中的可直購件數；
   * 物品清單用來標示「同賣家 ×N」
   */
  sellerInstantCounts: ReadonlyMap<string, number>;
  modOptions: readonly BoardModOption[];
  filteredModOptions: readonly BoardModOption[];
  modOptionByKey: ReadonlyMap<string, BoardModOption>;
  priceSummary: PriceSummary | undefined;
  /** 目前看板結果批次中實際存在的 PoE 2 符文覆寫指標（無可用裝備時為空陣列） */
  availableOverrideMetrics: readonly BoardOverrideMetricKey[];
  hasActiveFilters: boolean;
  matchedIds: ReadonlySet<string>;
}

/** 看板頂端的價格摘要：已取得結果中的最低價與中位數（僅能換算的服） */
function summarizePrices(
  entries: readonly BoardEntry[],
  rates: CurrencyRateSnapshot | undefined,
): PriceSummary | undefined {
  if (!rates) return undefined;
  const values = entries
    .map((entry) => convertPrice(entry.price, rates))
    .filter((value): value is number => value !== undefined)
    .sort((a, b) => a - b);
  if (values.length === 0) return undefined;
  const middle = Math.floor(values.length / 2);
  const median =
    values.length % 2 === 1 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
  return { currency: rates.primary, min: values[0], median, count: values.length };
}

function detectMixedInstantBuyout(entries: readonly BoardEntry[]): boolean {
  let hasInstant = false;
  let hasWhisperOnly = false;
  for (const entry of entries) {
    if (entry.instantBuyout) hasInstant = true;
    else hasWhisperOnly = true;
    if (hasInstant && hasWhisperOnly) return true;
  }
  return false;
}

/**
 * 一次計算看板所有衍生檢視狀態：
 * - 官方頁與側邊欄共用單一過濾通道（關鍵字、詞綴、價格區間、隱藏已售出、只看可直購、隱藏賣家、賣家門檻與單一賣家鎖定）
 * - 預設 `hideSold = false` 時保留已售出結果，維持逛藏身處買掉一件時卡片不突然消失的穩定性；明確開啟 `hideSold` 時兩端一致排除
 */
export function projectBoardView(input: BoardViewProjectionInput): BoardViewProjection {
  const {
    entries,
    marks,
    hiddenAccounts,
    sortMode,
    instantOnly,
    hideSold,
    keyword,
    priceMin,
    priceMax,
    priceCurrency,
    itemMinSellerCount = 0,
    selectedSellerAccount = null,
    modConditions,
    modPickerQuery,
    modQuickFilter,
    overrideFilter,
    overrideMetrics,
    rates,
    extraSearchLines,
    resolveStatLabel,
  } = input;

  const soldIds = new Set<string>();
  for (const [id, mark] of Object.entries(marks)) {
    if (mark === 'sold') soldIds.add(id);
  }
  const hasSoldEntries = soldIds.size > 0;
  const hasMixedInstantBuyout = detectMixedInstantBuyout(entries);
  const conversionAvailable = rates !== undefined;
  const availableOverrideMetrics = overrideMetrics?.availableMetrics ?? [];
  const hasOverrideFilter = isOverrideFilterActive(overrideFilter, availableOverrideMetrics);
  const sortModes = availableSortModes(conversionAvailable, availableOverrideMetrics);

  const visibleEntries =
    hasSoldEntries && hideSold ? entries.filter((entry) => !soldIds.has(entry.id)) : entries;

  const tokens = parseSearchTokens(keyword);
  const hasTokens = tokens.include.length > 0 || tokens.exclude.length > 0;
  const hasMods = modConditions.length > 0;

  // 單一共同過濾通道：關鍵字、獨立詞綴與 PoE 2 符文覆寫門檻對每筆結果只計算一次
  const sharedEntries =
    hasTokens || hasMods || hasOverrideFilter
      ? entries.filter(
          (entry) =>
            (!hasTokens || matchesBoardEntry(entry, tokens, extraSearchLines?.(entry))) &&
            matchesModConditions(entry, modConditions) &&
            (!hasOverrideFilter ||
              matchesBoardOverrideFilter(overrideMetrics?.byId.get(entry.id), overrideFilter)),
        )
      : entries;

  const itemSourceEntries =
    hasSoldEntries && hideSold
      ? sharedEntries.filter((entry) => !soldIds.has(entry.id))
      : sharedEntries;

  const baseFilteredItems = filterEntries(
    itemSourceEntries,
    {
      instantBuyoutOnly: hasMixedInstantBuyout && instantOnly,
      hiddenAccounts,
      priceMin,
      priceMax,
      priceCurrency,
    },
    rates,
  );

  const effectiveItemMinSellerCount =
    Number.isFinite(itemMinSellerCount) && itemMinSellerCount > 0
      ? Math.floor(itemMinSellerCount)
      : 0;

  const allSellers = aggregateSellers(baseFilteredItems, rates, soldIds);
  const sortedAllSellers = sortSellers(allSellers);
  const sellerInstantCounts = new Map(
    allSellers.map((seller) => [seller.account, seller.totalInstantBuyoutCount] as const),
  );
  const filteredSellerInstantCounts = new Map<string, number>();
  for (const seller of allSellers) {
    if (seller.totalInstantBuyoutCount > 0) {
      filteredSellerInstantCounts.set(seller.account, seller.totalInstantBuyoutCount);
    }
  }

  const itemSellers =
    effectiveItemMinSellerCount > 0
      ? filterSellers(sortedAllSellers, {
          minInstantBuyout: effectiveItemMinSellerCount,
          hiddenAccounts,
        })
      : [];

  const validSelectedSeller =
    effectiveItemMinSellerCount > 0 &&
    selectedSellerAccount &&
    itemSellers.some((seller) => seller.account === selectedSellerAccount)
      ? selectedSellerAccount
      : null;

  const sellers =
    effectiveItemMinSellerCount > 0
      ? validSelectedSeller !== null
        ? itemSellers.filter((seller) => seller.account === validSelectedSeller)
        : itemSellers
      : filterSellers(sortedAllSellers, {
          minInstantBuyout: 0,
          hiddenAccounts,
        });

  const qualifyingSellerItems =
    effectiveItemMinSellerCount > 0
      ? baseFilteredItems.filter(
          (entry) =>
            (filteredSellerInstantCounts.get(entry.seller.account) ?? 0) >=
            effectiveItemMinSellerCount,
        )
      : baseFilteredItems;

  const sellerCountFilteredItems =
    validSelectedSeller !== null
      ? qualifyingSellerItems.filter((entry) => entry.seller.account === validSelectedSeller)
      : qualifyingSellerItems;

  const filteredEntries = sortEntries(
    sellerCountFilteredItems,
    sortMode,
    rates,
    overrideMetrics?.byId,
  );

  const modOptions = aggregateBoardModOptions(visibleEntries, resolveStatLabel, modConditions);
  const selectedModKeys = new Set(modConditions.map((cond) => cond.key));
  const filteredModOptions = filterModOptions(
    modOptions,
    modPickerQuery,
    modQuickFilter,
    selectedModKeys,
  );
  const modOptionByKey = new Map<string, BoardModOption>();
  for (const option of modOptions) modOptionByKey.set(option.key, option);

  const priceSummary = summarizePrices(entries, rates);

  const hasActiveFilters =
    hasMods ||
    hasOverrideFilter ||
    keyword.trim().length > 0 ||
    hiddenAccounts.size > 0 ||
    (conversionAvailable && (priceMin !== undefined || priceMax !== undefined)) ||
    (hasMixedInstantBuyout && instantOnly) ||
    (hasSoldEntries && hideSold) ||
    effectiveItemMinSellerCount > 0;

  const matchedIds = new Set(filteredEntries.map((entry) => entry.id));

  return {
    soldIds,
    hasSoldEntries,
    hasMixedInstantBuyout,
    conversionAvailable,
    sortModes,
    filteredEntries,
    filteredSellerInstantCounts,
    itemSellers,
    sellers,
    selectedSellerAccount: validSelectedSeller,
    qualifyingSellerItemCount: qualifyingSellerItems.length,
    sellerInstantCounts,
    modOptions,
    filteredModOptions,
    modOptionByKey,
    priceSummary,
    availableOverrideMetrics,
    hasActiveFilters,
    matchedIds,
  };
}

/** 展開賣家卡片時按需依價格由低到高（無匯率維持官方順序）排序並依倉庫分頁分區，已售出沉底 */
export function projectSellerStashGroups(
  seller: SellerSummary,
  rates: CurrencyRateSnapshot | undefined,
  soldIds: ReadonlySet<string>,
): SellerStashGroup[] {
  const ordered = sortEntries(seller.entries, rates ? 'price-asc' : 'official', rates);
  return groupSellerEntriesByStash(ordered, soldIds);
}

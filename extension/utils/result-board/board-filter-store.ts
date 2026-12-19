/**
 * 搜尋結果看板與官方結果頁快速篩選共用的篩選條件存放區（純 TS，不依賴 Vue）。
 *
 * - 掛在 `ResultBoardRuntime` 上，即使側邊欄從未開啟，官方結果數列的二次篩選與賣家數量篩選也能獨立運作並同步過濾官方結果列。
 * - 當側邊欄的「搜尋結果看板」開啟時，兩邊讀寫同一份狀態，條件即時同步。
 */
import { DEFAULT_LOAD_PRESET, isBoardLoadPreset, type BoardLoadPreset } from './board-load-preset';
import type { BoardOverrideMetricKey } from './board-override';
import {
  parsePriceBound,
  type BoardModCondition,
  type BoardModQuickFilter,
  type BoardModTierCap,
} from './board-projection';

export const MIN_OFFICIAL_SELLER_COUNT = 2;
export const DEFAULT_MIN_SELLER_COUNT = MIN_OFFICIAL_SELLER_COUNT;

const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

export type FilterUpdateSource = 'official' | 'sidebar';

/**
 * 官方結果列 CSS 過濾的啟用模式：
 * - `none`：不隱藏任何官方結果列
 * - `direct`：由官方結果數列的快速篩選按鈕直接啟用；按頂部橫條「恢復官方結果」會清除直接篩選條件
 * - `sidebar-sync`：由側邊欄手動開啟「同步過濾左側官方列表」；按頂部橫條「恢復官方結果」僅關閉同步，保留側邊欄條件
 */
export type OfficialFilterMode = 'none' | 'direct' | 'sidebar-sync';

export interface BoardFilterState {
  readonly keyword: string;
  readonly modConditions: readonly BoardModCondition[];
  readonly modPickerQuery: string;
  readonly modQuickFilter: BoardModQuickFilter;
  readonly priceMinText: string;
  readonly priceMaxText: string;
  /** 使用者選定或輸入時鎖定的價格區間幣別；`null` 代表尚未鎖定，自動跟隨目前結果中位價 */
  readonly priceCurrency: string | null;
  /** PoE 2 符文覆寫動態指標篩選（`null` 代表自動預選目前批次第一個可用指標） */
  readonly overrideMetric: BoardOverrideMetricKey | null;
  readonly overrideMinText: string;
  readonly overrideMaxText: string;
  readonly instantOnly: boolean;
  readonly hideSold: boolean;
  /** 官方結果列與側邊欄看板共用的「賣家至少可直購 N 件」門檻（0 = 關閉／一般物品清單；>= 2 = 開啟／賣家分組模式） */
  readonly itemMinSellerCount: number;
  /** 賣家數量開關記住的門檻（最低 2），供一鍵開關使用 */
  readonly sellerThreshold: number;
  /** 官方頁賣家列鎖定的單一賣家帳號（null = 顯示所有符合門檻的賣家） */
  readonly selectedSellerAccount: string | null;
  /** 使用者取消勾選的結果 id（賣家倉庫搜尋 regex 預設全勾；側邊欄與官方賣家列共用） */
  readonly unpickedIds: ReadonlySet<string>;
  readonly officialFilterMode: OfficialFilterMode;
  /** 看板與官方頁快速篩選共用的每次載入筆數預設（10 / 20 / 30 / 50 / all） */
  readonly loadPreset: BoardLoadPreset;
}

export type BoardFilterListener = (state: BoardFilterState) => void;

function normalizeSellerThreshold(count: number): number {
  const parsed = Math.floor(Number(count));
  return Number.isFinite(parsed) && parsed >= MIN_OFFICIAL_SELLER_COUNT
    ? parsed
    : MIN_OFFICIAL_SELLER_COUNT;
}

/** 快速檢查目前是否存在任何二次篩選條件輸入（不含賣家數量門檻），供短路能力檢查使用 */
export function hasAnySecondaryFilterInput(state: BoardFilterState): boolean {
  return (
    state.modConditions.length > 0 ||
    state.keyword.trim().length > 0 ||
    state.priceMinText.length > 0 ||
    state.priceMaxText.length > 0 ||
    state.overrideMinText.length > 0 ||
    state.overrideMaxText.length > 0 ||
    state.instantOnly ||
    state.hideSold
  );
}

/** 計算目前啟用中的「二次篩選」條件數量（不含賣家數量門檻），供官方工具列徽章顯示 */
export function countActiveSecondaryFilters(
  state: BoardFilterState,
  capabilities: {
    conversionAvailable: boolean;
    hasMixedInstantBuyout: boolean;
    hasSoldEntries: boolean;
    overrideAvailable?: boolean;
  },
): number {
  if (!hasAnySecondaryFilterInput(state)) return 0;
  let count = state.modConditions.length;
  if (state.keyword.trim().length > 0) count += 1;
  if (
    capabilities.conversionAvailable &&
    (parsePriceBound(state.priceMinText) !== undefined ||
      parsePriceBound(state.priceMaxText) !== undefined)
  ) {
    count += 1;
  }
  if (
    capabilities.overrideAvailable &&
    state.overrideMetric !== null &&
    (parsePriceBound(state.overrideMinText) !== undefined ||
      parsePriceBound(state.overrideMaxText) !== undefined)
  ) {
    count += 1;
  }
  if (capabilities.hasMixedInstantBuyout && state.instantOnly) count += 1;
  if (capabilities.hasSoldEntries && state.hideSold) count += 1;
  return count;
}

export function createInitialBoardFilterState(): BoardFilterState {
  return {
    keyword: '',
    modConditions: [],
    modPickerQuery: '',
    modQuickFilter: 'all',
    priceMinText: '',
    priceMaxText: '',
    priceCurrency: null,
    overrideMetric: null,
    overrideMinText: '',
    overrideMaxText: '',
    instantOnly: false,
    hideSold: false,
    itemMinSellerCount: 0,
    sellerThreshold: MIN_OFFICIAL_SELLER_COUNT,
    selectedSellerAccount: null,
    unpickedIds: EMPTY_STRING_SET,
    officialFilterMode: 'none',
    loadPreset: DEFAULT_LOAD_PRESET,
  };
}

export class ResultBoardFilterStore {
  private state: BoardFilterState = createInitialBoardFilterState();
  private readonly listeners = new Set<BoardFilterListener>();

  getState(): BoardFilterState {
    return this.state;
  }

  subscribe(listener: BoardFilterListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setKeyword(value: string, source: FilterUpdateSource = 'sidebar'): void {
    this.patchFrom(source, { keyword: value }, value.trim().length > 0);
  }

  setModCondition(
    key: string,
    maxTier?: BoardModTierCap,
    source: FilterUpdateSource = 'sidebar',
  ): void {
    const existing = this.state.modConditions.find((cond) => cond.key === key);
    let nextConditions: readonly BoardModCondition[];
    let activated = true;
    if (existing && existing.maxTier === maxTier) {
      nextConditions = this.state.modConditions.filter((cond) => cond.key !== key);
      activated = false;
    } else {
      const next: BoardModCondition = maxTier === undefined ? { key } : { key, maxTier };
      nextConditions = existing
        ? this.state.modConditions.map((cond) => (cond.key === key ? next : cond))
        : [...this.state.modConditions, next];
    }
    this.patchFrom(source, { modConditions: nextConditions }, activated);
  }

  toggleModOption(key: string, source: FilterUpdateSource = 'sidebar'): void {
    if (this.state.modConditions.some((cond) => cond.key === key)) {
      this.removeModCondition(key, source);
    } else {
      this.setModCondition(key, undefined, source);
    }
  }

  removeModCondition(key: string, source: FilterUpdateSource = 'sidebar'): void {
    const nextConditions = this.state.modConditions.filter((cond) => cond.key !== key);
    if (nextConditions.length === this.state.modConditions.length) return;
    this.patchFrom(source, { modConditions: nextConditions }, false);
  }

  clearModConditions(source: FilterUpdateSource = 'sidebar'): void {
    if (this.state.modConditions.length === 0) return;
    this.patchFrom(source, { modConditions: [] }, false);
  }

  setModPickerQuery(value: string): void {
    this.patch({ modPickerQuery: value });
  }

  setModQuickFilter(value: BoardModQuickFilter): void {
    this.patch({ modQuickFilter: value });
  }

  setPriceMinText(
    value: string,
    source: FilterUpdateSource = 'sidebar',
    lockCurrency?: string,
  ): void {
    const hasBound = parsePriceBound(value) !== undefined;
    const nextCurrency =
      this.state.priceCurrency === null && hasBound && lockCurrency
        ? { priceCurrency: lockCurrency }
        : {};
    this.patchFrom(source, { priceMinText: value, ...nextCurrency }, hasBound);
  }

  setPriceMaxText(
    value: string,
    source: FilterUpdateSource = 'sidebar',
    lockCurrency?: string,
  ): void {
    const hasBound = parsePriceBound(value) !== undefined;
    const nextCurrency =
      this.state.priceCurrency === null && hasBound && lockCurrency
        ? { priceCurrency: lockCurrency }
        : {};
    this.patchFrom(source, { priceMaxText: value, ...nextCurrency }, hasBound);
  }

  setPriceCurrency(currency: string | null): void {
    this.patch({ priceCurrency: currency });
  }

  clearPriceRange(source: FilterUpdateSource = 'sidebar'): void {
    if (!this.state.priceMinText && !this.state.priceMaxText && this.state.priceCurrency === null) {
      return;
    }
    this.patchFrom(source, { priceMinText: '', priceMaxText: '', priceCurrency: null }, false);
  }

  setOverrideMetric(
    metric: BoardOverrideMetricKey | null,
    source: FilterUpdateSource = 'sidebar',
  ): void {
    const hasBound =
      parsePriceBound(this.state.overrideMinText) !== undefined ||
      parsePriceBound(this.state.overrideMaxText) !== undefined;
    this.patchFrom(source, { overrideMetric: metric }, metric !== null && hasBound);
  }

  setOverrideMinText(
    value: string,
    source: FilterUpdateSource = 'sidebar',
    fallbackMetric?: BoardOverrideMetricKey,
  ): void {
    const hasBound = parsePriceBound(value) !== undefined;
    const nextMetric =
      this.state.overrideMetric === null && hasBound && fallbackMetric
        ? { overrideMetric: fallbackMetric }
        : {};
    this.patchFrom(source, { overrideMinText: value, ...nextMetric }, hasBound);
  }

  setOverrideMaxText(
    value: string,
    source: FilterUpdateSource = 'sidebar',
    fallbackMetric?: BoardOverrideMetricKey,
  ): void {
    const hasBound = parsePriceBound(value) !== undefined;
    const nextMetric =
      this.state.overrideMetric === null && hasBound && fallbackMetric
        ? { overrideMetric: fallbackMetric }
        : {};
    this.patchFrom(source, { overrideMaxText: value, ...nextMetric }, hasBound);
  }

  clearOverrideFilter(source: FilterUpdateSource = 'sidebar'): void {
    if (
      !this.state.overrideMinText &&
      !this.state.overrideMaxText &&
      this.state.overrideMetric === null
    ) {
      return;
    }
    this.patchFrom(
      source,
      { overrideMetric: null, overrideMinText: '', overrideMaxText: '' },
      false,
    );
  }

  setInstantOnly(value: boolean, source: FilterUpdateSource = 'sidebar'): void {
    this.patchFrom(source, { instantOnly: value }, value);
  }

  setHideSold(value: boolean, source: FilterUpdateSource = 'sidebar'): void {
    this.patchFrom(source, { hideSold: value }, value);
  }

  /** 賣家分割按鈕左側主開關：一鍵開啟／關閉賣家分組篩選（使用記住的門檻，最低 2） */
  toggleSellerFilter(source: FilterUpdateSource = 'sidebar'): void {
    const isActive =
      source === 'official'
        ? this.state.officialFilterMode !== 'none' &&
          this.state.itemMinSellerCount >= MIN_OFFICIAL_SELLER_COUNT
        : this.state.itemMinSellerCount >= MIN_OFFICIAL_SELLER_COUNT;
    if (isActive) {
      this.patch({
        itemMinSellerCount: 0,
        selectedSellerAccount: null,
      });
      return;
    }
    const threshold = normalizeSellerThreshold(this.state.sellerThreshold);
    this.patch({
      sellerThreshold: threshold,
      itemMinSellerCount: threshold,
      ...(source === 'official' ? { officialFilterMode: 'direct' } : {}),
    });
  }

  /** 設定賣家數量門檻（最低 2），設定同時立即啟用賣家分組篩選 */
  setSellerThreshold(count: number, source: FilterUpdateSource = 'sidebar'): void {
    const threshold = normalizeSellerThreshold(count);
    this.patch({
      sellerThreshold: threshold,
      itemMinSellerCount: threshold,
      ...(source === 'official' ? { officialFilterMode: 'direct' } : {}),
    });
  }

  /** 官方賣家分割按鈕左側主開關 */
  toggleOfficialSellerFilter(): void {
    this.toggleSellerFilter('official');
  }

  /** 從官方賣家門檻彈出面板設定門檻（最低 2），設定同時立即啟用官方賣家篩選 */
  setOfficialSellerThreshold(count: number): void {
    this.setSellerThreshold(count, 'official');
  }

  /** 在官方賣家列點選／取消鎖定某位賣家 */
  selectSellerAccount(account: string | null): void {
    if (account === null) {
      this.patch({ selectedSellerAccount: null });
      return;
    }
    const next = this.state.selectedSellerAccount === account ? null : account;
    this.patch({ selectedSellerAccount: next });
  }

  /** 切換單筆物品的勾選狀態（側邊欄賣家清單與官方內嵌賣家列共用） */
  togglePickedId(id: string): void {
    const next = new Set(this.state.unpickedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.patch({ unpickedIds: next });
  }

  /** 整組切換（例如同一個倉庫分頁內的可直購物品） */
  togglePickedIds(ids: readonly string[]): void {
    if (ids.length === 0) return;
    const allPicked = ids.every((id) => !this.state.unpickedIds.has(id));
    const next = new Set(this.state.unpickedIds);
    for (const id of ids) {
      if (allPicked) next.add(id);
      else next.delete(id);
    }
    this.patch({ unpickedIds: next });
  }

  /** 清空取消勾選紀錄（全部恢復預設勾選） */
  clearUnpickedIds(): void {
    if (this.state.unpickedIds.size === 0) return;
    this.patch({ unpickedIds: EMPTY_STRING_SET });
  }

  setItemMinSellerCount(count: number, source: FilterUpdateSource = 'sidebar'): void {
    const parsed = Math.floor(Number(count));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      this.patchFrom(source, { itemMinSellerCount: 0, selectedSellerAccount: null }, false);
      return;
    }
    const threshold = normalizeSellerThreshold(parsed);
    this.patchFrom(source, { itemMinSellerCount: threshold, sellerThreshold: threshold }, true);
  }

  setOfficialFilterMode(mode: OfficialFilterMode): void {
    this.patch({ officialFilterMode: mode });
  }

  setLoadPreset(preset: unknown): void {
    if (!isBoardLoadPreset(preset)) return;
    this.patch({ loadPreset: preset });
  }

  /** 清除賣家數量門檻與鎖定賣家（保留二次篩選條件） */
  resetSellerFilter(): void {
    this.patch({
      itemMinSellerCount: 0,
      selectedSellerAccount: null,
    });
  }

  /** 清除二次篩選條件（保留賣家數量門檻與官方同步狀態，由投影自動判斷是否還有其他條件生效） */
  resetSecondaryFilters(): void {
    this.patch({
      keyword: '',
      modConditions: [],
      modPickerQuery: '',
      modQuickFilter: 'all',
      priceMinText: '',
      priceMaxText: '',
      priceCurrency: null,
      overrideMetric: null,
      overrideMinText: '',
      overrideMaxText: '',
      instantOnly: false,
      hideSold: false,
    });
  }

  /** 清除全部篩選條件（例如側邊欄「重設篩選」或官方橫條「恢復官方結果」在直接篩選模式時） */
  resetAllFilters(): void {
    this.patch({
      keyword: '',
      modConditions: [],
      modPickerQuery: '',
      modQuickFilter: 'all',
      priceMinText: '',
      priceMaxText: '',
      priceCurrency: null,
      overrideMetric: null,
      overrideMinText: '',
      overrideMaxText: '',
      instantOnly: false,
      hideSold: false,
      itemMinSellerCount: 0,
      selectedSellerAccount: null,
      officialFilterMode: 'none',
    });
  }

  /** 按下官方結果列頂部橫條的「恢復官方結果」 */
  handleOfficialBannerReset(): void {
    if (this.state.officialFilterMode === 'direct') {
      this.resetAllFilters();
    } else {
      this.setOfficialFilterMode('none');
    }
  }

  /** 換新搜尋時重設不應跨搜尋沿用的條件與官方過濾狀態（ADR-0018） */
  resetForNewSearch(): void {
    const wasDirect = this.state.officialFilterMode === 'direct';
    const hasPriceBounds = Boolean(this.state.priceMinText || this.state.priceMaxText);
    this.patch({
      ...(wasDirect
        ? {
            keyword: '',
            priceMinText: '',
            priceMaxText: '',
            priceCurrency: null,
            instantOnly: false,
            hideSold: false,
          }
        : !hasPriceBounds
          ? { priceCurrency: null }
          : {}),
      modConditions: [],
      modPickerQuery: '',
      modQuickFilter: 'all',
      overrideMetric: null,
      overrideMinText: '',
      overrideMaxText: '',
      itemMinSellerCount: 0,
      selectedSellerAccount: null,
      unpickedIds: EMPTY_STRING_SET,
      officialFilterMode: 'none',
    });
  }

  /**
   * 依更新來源寫入條件；只有從官方快速篩選啟用具體條件時才會自動進入 `direct` 模式，
   * 清除條件或點選「不限 (0)」絕不會意外把原本僅在側邊欄生效的條件套到官方結果列。
   */
  private patchFrom(
    source: FilterUpdateSource,
    update: Partial<BoardFilterState>,
    activateDirect: boolean,
  ): void {
    this.patch({
      ...update,
      ...(source === 'official' && activateDirect ? { officialFilterMode: 'direct' } : {}),
    });
  }

  private patch(update: Partial<BoardFilterState>): void {
    const next: BoardFilterState = { ...this.state, ...update };
    const changed = (Object.keys(update) as (keyof BoardFilterState)[]).some(
      (key) => next[key] !== this.state[key],
    );
    if (!changed) return;
    this.state = next;
    this.listeners.forEach((listener) => listener(this.state));
  }
}

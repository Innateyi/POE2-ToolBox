/**
 * 找相似工作階段（`SimilarSearchSession`）對面板公開的狀態，以及只依賴狀態與草稿的純輔助函式。
 */
import type {
  ParetoChartData,
  ResultFieldSort,
  SimilarBatch,
  SimilarSearchDraft,
  SimilarSearchPhase,
  SimilarSortMode,
  SimilarStopReason,
  TierLadder,
  WeaponModePreference,
} from '@/utils/similar-item-search';
import type { SimilarSessionPreferences } from './similar-search-host';
import { HOME_BATCH_KEY } from './similar-search-store-presenter';

export type SimilarSessionPhase = 'editing' | 'running' | 'done';

export interface SimilarPanelAnchor {
  top: number;
  left: number;
  bottom: number;
  right: number;
  /** 觸發來源位於側邊欄時貼齊側邊欄外側（ADR-0020）；預設為結果列上下展開 */
  placement?: 'row' | 'sidebar';
}

export interface SimilarSessionState {
  open: boolean;
  anchor?: SimilarPanelAnchor;
  sourceName?: string;
  draft?: SimilarSearchDraft;
  /** 草稿是否已偏離初始推導狀態（供顯示「重設條件」） */
  draftModified: boolean;
  phase: SimilarSessionPhase;
  progress?: {
    search: number;
    maxSearches: number;
    phase: SimilarSearchPhase;
    priceMin?: number;
    priceMax?: number;
  };
  batches: SimilarBatch[];
  /** 顯示中的批次；`home` 是使用者自己的搜尋 */
  activeKey: string;
  reason?: SimilarStopReason;
  /** 官方搜尋取代了找相似的結果 */
  replaced: boolean;
  dropped: string[];
  /** 是否提供性價比／價格排序（國際服且匯率可用時提供，與結果列價格換算設定解綁） */
  priceOrderAvailable: boolean;
  /** 彙整批次的排序方式（相似度／性價比／價格） */
  sortMode: SimilarSortMode;
  /** 各批次目前套用的官方欄位排序（點結果列上的官方排序欄位，本地排序）；沒有時依批次預設順序 */
  fieldSorts: Readonly<Record<string, ResultFieldSort>>;
  /** 是否有值得補查的價位缺口或放寬空間，供面板顯示「深入搜尋」 */
  canSearchDeeper: boolean;
  /** 2D 價格 vs 相似度散佈圖與 Pareto 前緣資料（帶價結果 ≥ 2 筆時提供） */
  paretoChart?: ParetoChartData;
  /** 草稿詞綴的階級表（由 mods-tiers.json 非同步推導），供面板的階級選單使用 */
  tierLadders: Readonly<Record<string, TierLadder>>;
}

export const INITIAL_STATE: SimilarSessionState = {
  open: false,
  draftModified: false,
  phase: 'editing',
  batches: [],
  activeKey: HOME_BATCH_KEY,
  replaced: false,
  dropped: [],
  priceOrderAvailable: false,
  // 買家通常要「夠像又便宜」：預設性價比；沒有匯率時開始搜尋會退回純相似度
  sortMode: 'value',
  fieldSorts: {},
  canSearchDeeper: false,
  tierLadders: {},
};

export function withoutKey<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  if (!Object.hasOwn(record, key)) return { ...record };
  return Object.fromEntries(Object.entries(record).filter(([candidate]) => candidate !== key));
}

/** 以同 key 的新批次取代舊的；沒有同 key 時加在最後 */
export function withBatch(batches: readonly SimilarBatch[], batch: SimilarBatch): SimilarBatch[] {
  return batches.some((candidate) => candidate.key === batch.key)
    ? batches.map((candidate) => (candidate.key === batch.key ? batch : candidate))
    : [...batches, batch];
}

/** 分頁 key 對應的批次；home（使用者自己的搜尋）沒有批次 */
export const batchOfKey = (
  batches: readonly SimilarBatch[],
  key: string,
): SimilarBatch | undefined =>
  key === HOME_BATCH_KEY ? undefined : batches.find((batch) => batch.key === key);

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function nameOf(item: unknown): string {
  if (!isRecord(item)) return '';
  return [item.name, item.typeLine]
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .join(' ');
}

/** 草稿目前的武器比較偏好：不比較時是 `none` */
export const weaponModePreferenceOf = (
  draft: SimilarSearchDraft,
): WeaponModePreference | undefined => (draft.propertiesOff ? 'none' : draft.weaponMode);

/** 開啟時的偏好是否本來就要求不比較（武器 `none`、防具 `compareDefences: false`） */
export const prefersCompareOff = (
  draft: SimilarSearchDraft,
  prefs: Pick<SimilarSessionPreferences, 'weaponMode' | 'compareDefences'>,
): boolean => (draft.weaponMode ? prefs.weaponMode === 'none' : prefs.compareDefences === false);

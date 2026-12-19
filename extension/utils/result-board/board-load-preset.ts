/**
 * 搜尋結果看板與官方頁快速篩選共用的批次載入預設值、進度計算與官方橫條 payload 組裝（純函式）。
 * 預設值的持久化由 Result Board Workspace 經 host 負責。
 */
import { t } from '@/utils/i18n';

export const LOAD_PRESETS = [10, 20, 30, 50, 'all'] as const;
export type BoardLoadPreset = (typeof LOAD_PRESETS)[number];
export const DEFAULT_LOAD_PRESET: BoardLoadPreset = 10;
export const ITEMS_PER_BATCH = 10;

/** 載入新批次時筆數強調與 `+N` 增量徽記的顯示時間（看板與官方橫條共用） */
export const BOARD_COUNT_PULSE_MS = 520;
export const BOARD_DELTA_HOLD_MS = 1_400;

/** 篩選中橫條上的批次載入／停止按鈕狀態 */
export interface OfficialFilterBannerLoadAction {
  running: boolean;
  canLoadMore: boolean;
  preset?: BoardLoadPreset;
  listedCount?: number;
  label: string;
  stopLabel: string;
  onLoad: () => void;
  onStop: () => void;
  onSelectPreset?: (preset: BoardLoadPreset) => void;
}

/** 看板同步過濾左側官方結果列的狀態（顯式 opt-in，純 CSS 隱藏不改動官方排序） */
export interface OfficialFilterSync {
  matchedIds: ReadonlySet<string>;
  totalCount: number;
  onReset: () => void;
  onClearSecondary?: () => void;
  onClearSeller?: () => void;
  loadAction?: OfficialFilterBannerLoadAction;
}

/** 儲存的值不可信：只接受已知的載入預設 */
export function isBoardLoadPreset(value: unknown): value is BoardLoadPreset {
  return (LOAD_PRESETS as readonly unknown[]).includes(value);
}

export function loadPresetLabel(preset: BoardLoadPreset): string {
  return preset === 'all'
    ? t('resultBoard.load.all')
    : t('resultBoard.load.batch', { count: preset });
}

export function triggerBoardLoad(
  loader: { loadAll(): void; loadBatches(batches: number): void },
  preset: BoardLoadPreset,
): void {
  if (preset === 'all') loader.loadAll();
  else loader.loadBatches(preset / ITEMS_PER_BATCH);
}

/** 計算載入進度條的 `scaleX` 比例（最小 0.06 讓使用者立即感知已啟動） */
export function computeLoadProgressRatio(retrieved: number, listed?: number): number | null {
  if (!listed || listed <= 0) return null;
  return Math.min(1, Math.max(0.06, retrieved / listed));
}

export function buildBannerLoadAction(input: {
  running: boolean;
  canLoadMore: boolean;
  hasSearchId: boolean;
  preset: BoardLoadPreset;
  listedCount?: number;
  onLoad: () => void;
  onStop: () => void;
  onSelectPreset?: (preset: BoardLoadPreset) => void;
}) {
  return {
    running: input.running,
    canLoadMore: input.canLoadMore && input.hasSearchId,
    preset: input.preset,
    listedCount: input.listedCount,
    label: loadPresetLabel(input.preset),
    stopLabel: t('resultBoard.load.stop'),
    onLoad: input.onLoad,
    onStop: input.onStop,
    onSelectPreset: input.onSelectPreset,
  };
}

/** 統一組裝「看板篩選中」官方橫條 payload（側邊欄同步模式與官方直接模式共用） */
export function buildOfficialFilterSyncPayload(input: {
  matchedIds: ReadonlySet<string>;
  totalCount: number;
  hasSecondary: boolean;
  hasSeller: boolean;
  running: boolean;
  canLoadMore: boolean;
  hasSearchId: boolean;
  preset: BoardLoadPreset;
  listedCount?: number;
  onReset: () => void;
  onClearSecondary: () => void;
  onClearSeller: () => void;
  onLoad: () => void;
  onStop: () => void;
  onSelectPreset: (preset: BoardLoadPreset) => void;
}): OfficialFilterSync {
  return {
    matchedIds: input.matchedIds,
    totalCount: input.totalCount,
    onReset: input.onReset,
    onClearSecondary: input.hasSecondary ? input.onClearSecondary : undefined,
    onClearSeller: input.hasSeller ? input.onClearSeller : undefined,
    loadAction: buildBannerLoadAction({
      running: input.running,
      canLoadMore: input.canLoadMore,
      hasSearchId: input.hasSearchId,
      preset: input.preset,
      listedCount: input.listedCount,
      onLoad: input.onLoad,
      onStop: input.onStop,
      onSelectPreset: input.onSelectPreset,
    }),
  };
}

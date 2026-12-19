import type { ResultBoardRuntime } from '@/entrypoints/content/logic/result-board-runtime';
import type { I18nKey } from '@/utils/i18n';
import type { CurrencyRateSnapshot } from '@/utils/price-comparison';
import type { RuneOverrideRuntime } from '@/utils/rune-override-runtime';
import type { PoeVersion } from '@/utils/trade-context';
import type { TradePageMode } from '@/utils/trade-page-mode';

/**
 * Workspace 使用的 `ResultBoardRuntime` 能力：官方結果列 DOM（定位、釘選、過濾橫條、快速篩選按鈕）、
 * 結果快取讀取、官方「載入更多」與前往藏身處。正式環境直接傳入本頁的 runtime。
 */
export type ResultBoardPort = Pick<
  ResultBoardRuntime,
  | 'session'
  | 'filters'
  | 'loader'
  | 'getTravelStates'
  | 'subscribeTravelStates'
  | 'travel'
  | 'locate'
  | 'pin'
  | 'hideSeller'
  | 'showAllSellers'
  | 'syncOfficialFilter'
  | 'updateQuickFilterButtons'
  | 'readEntryItem'
  | 'readEntrySearchLines'
  | 'readEntryLeague'
  | 'captureCardSnapshot'
  | 'isComplete'
  | 'loadNext'
  | 'loadBatches'
  | 'loadAll'
  | 'stopLoading'
>;

/** 看板的三項本機偏好（版本化儲存鍵） */
export type ResultBoardPrefKey = 'loadPreset' | 'hideSold' | 'searchVisible';

export interface ResultBoardStorageHost {
  /** 讀回已儲存的偏好；值未經驗證，由 Workspace 判斷是否可用 */
  loadPrefs(): Promise<Partial<Record<ResultBoardPrefKey, unknown>>>;
  savePref(key: ResultBoardPrefKey, value: unknown): void;
}

export type ResultBoardToastTone = 'default' | 'success' | 'error';

export interface ResultBoardFeedbackHost {
  toast(
    message: I18nKey,
    tone: ResultBoardToastTone,
    params?: Record<string, string | number>,
  ): void;
  /** 寫入剪貼簿；被拒絕（例如視窗失焦）時 reject */
  writeClipboard(text: string): Promise<void>;
}

export interface ResultBoardSourcesHost {
  loadRates(version: PoeVersion, league: string): Promise<CurrencyRateSnapshot | undefined>;
  loadDictionaries(version: PoeVersion): Promise<void>;
  /** 網址上的聯盟；新頁面（`/trade`）尚未搜尋時為 undefined */
  readUrlLeague(): string | undefined;
  readPageMode(): TradePageMode;
  /** 訂閱已釘選物品 id；回傳取消訂閱 */
  subscribePinnedIds(listener: (ids: ReadonlySet<string>) => void): () => void;
  /** 本頁共用的 Rune Override 執行期（ADR-0027） */
  runeOverride(): RuneOverrideRuntime;
}

/** 找相似（ADR-0020）：合成批次顯示中時暫停官方過濾浮層 */
export interface ResultBoardSimilarHost {
  isBatchActive(): boolean;
  subscribeBatchActive(listener: (active: boolean) => void): () => void;
  canOpen(item: unknown): boolean;
  open(item: unknown, anchor: Element): void;
}

/**
 * Result Board Workspace 與官方頁、瀏覽器儲存、剪貼簿、Toast、匯率與字典來源互動的唯一出口，依職責分組。
 */
export interface ResultBoardWorkspaceHost {
  board: ResultBoardPort;
  storage: ResultBoardStorageHost;
  feedback: ResultBoardFeedbackHost;
  sources: ResultBoardSourcesHost;
  similar: ResultBoardSimilarHost;
}

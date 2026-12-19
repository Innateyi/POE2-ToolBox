/**
 * 搜尋結果看板與官方頁內嵌賣家帶共用的純動作規則（前往藏身處目標挑選、失敗訊息、倉庫搜尋 Regex 自動複製段落）。
 * Toast、剪貼簿與官方按鈕等副作用由 Result Board Workspace 經 host 執行。
 */
import type { I18nKey } from '@/utils/i18n';
import type { BoardEntry } from './board-entry';
import type { BoardMark } from './board-session';
import type { StashRegexResult } from './stash-regex';

/** 前往藏身處未成功的結果（`travelled`／`in-progress` 以外） */
export type BoardTravelFailure = 'unavailable' | 'busy' | 'refresh-failed';

export const TRAVEL_FAILURE_MESSAGES: Readonly<Record<BoardTravelFailure, I18nKey>> = {
  unavailable: 'resultBoard.travelUnavailable',
  busy: 'resultBoard.travelBusy',
  'refresh-failed': 'resultBoard.travelRefreshFailed',
};

/** 一次成功的搜尋字串複製（手動或前往藏身處後自動），供對應分頁列亮起「已複製」 */
export interface StashRegexCopiedEvent {
  readonly entryId: string;
  /** 分頁列上的複製鈕：單段為 `single`，多段依序為 `part-0`、`part-1`… */
  readonly partKey: string;
}

/** 從一組物品（整個賣家或單一倉庫分頁）挑選要前往的那一筆：第一筆已勾選者，否則第一筆未售出的直購品 */
export function pickBoardTravelTarget(
  entries: readonly BoardEntry[],
  marks: Readonly<Record<string, BoardMark>>,
  isPicked: (entry: BoardEntry) => boolean,
): BoardEntry | undefined {
  return (
    entries.find(isPicked) ??
    entries.find((entry) => entry.instantBuyout && marks[entry.id] !== 'sold')
  );
}

export interface StashRegexAutoCopy {
  readonly text: string;
  readonly partKey: 'single' | 'part-0';
  /** 自動複製成功時的提示（多段時提醒還有其他段） */
  readonly successMessage: I18nKey;
  readonly successParams?: Record<string, string | number>;
}

/** 前往藏身處成功後要自動複製的段落：單段直接複製，多段複製第 1 段 */
export function resolveStashRegexAutoCopy(
  regex: StashRegexResult | undefined,
): StashRegexAutoCopy | undefined {
  if (!regex || regex.parts.length === 0) return undefined;
  const text = regex.parts[0];
  return regex.parts.length === 1
    ? { text, partKey: 'single', successMessage: 'resultBoard.regex.autoCopied' }
    : {
        text,
        partKey: 'part-0',
        successMessage: 'resultBoard.regex.autoCopiedPart',
        successParams: { count: regex.parts.length },
      };
}

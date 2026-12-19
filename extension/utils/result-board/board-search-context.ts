/**
 * 搜尋結果看板（側邊欄）與官方頁快速篩選宿主共用的搜尋行組裝與聯盟解析輔助函式。
 */
import type { PoeVersion } from '@/utils/trade-context';
import { translateItemName, translateStatLines } from '@/utils/trade-stat-dictionary';
import type { BoardEntry } from './board-entry';

export interface BoardSearchRuntimeReader {
  readEntrySearchLines(id: string): readonly string[];
  readEntryLeague(id: string): string | undefined;
}

/** 組合單筆結果可供關鍵字搜尋的額外行（官方結果列顯示文字＋翻譯後的品名、基底與詞綴） */
export function buildBoardEntrySearchLines(
  entry: BoardEntry,
  runtime: Pick<BoardSearchRuntimeReader, 'readEntrySearchLines'>,
  version: PoeVersion,
): readonly string[] {
  const lines = [...runtime.readEntrySearchLines(entry.id)];
  const translatedName = entry.name ? translateItemName(entry.name, version) : '';
  if (translatedName && translatedName !== entry.name) lines.push(translatedName);
  const translatedType = entry.typeLine ? translateItemName(entry.typeLine, version) : '';
  if (translatedType && translatedType !== entry.typeLine) lines.push(translatedType);
  const translatedBase = entry.baseType ? translateItemName(entry.baseType, version) : '';
  if (translatedBase && translatedBase !== entry.baseType) lines.push(translatedBase);
  if (entry.modRolls) {
    for (const roll of entry.modRolls) {
      for (const hash of roll.hashes) {
        for (const line of translateStatLines(hash, version)) {
          if (line && line !== hash) lines.push(line);
        }
      }
    }
  }
  return lines;
}

/** 新頁面（`/trade`）掛載時網址尚無聯盟，依網址 → 指定聯盟 → 已快取結果順序動態解析 */
export function resolveBoardLeague(
  entries: readonly BoardEntry[],
  runtime: Pick<BoardSearchRuntimeReader, 'readEntryLeague'>,
  urlLeague: string | undefined,
  entryLeague?: string,
): string | undefined {
  if (urlLeague) return urlLeague;
  if (entryLeague) return entryLeague;
  for (const entry of entries) {
    const cached = runtime.readEntryLeague(entry.id);
    if (cached) return cached;
  }
  return undefined;
}

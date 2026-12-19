import { loadExtensionJson } from './extension-json-cache';
import {
  createPhoneticIndex,
  parsePinyinTable,
  type PhoneticIndex,
  type PinyinTable,
} from './smart-search-phonetic';

/** poexd-data 產出的 Smart Search 拼音對照表（market 批次，可由資料更新覆蓋） */
export const PINYIN_TABLE_PATH = 'json/locales/pinyin.json';

export interface LoadedPinyinTable {
  readonly table: PinyinTable;
  readonly index: PhoneticIndex;
}

let pending: Promise<LoadedPinyinTable | null> | null = null;

/**
 * 載入拼音對照表；同一個頁面只載入一次。
 * 載入或驗證失敗時記錄一次錯誤並回傳 null，第 4 級在這個頁面停用，第 1–3 級不受影響。
 */
export function loadSmartSearchPinyinTable(
  load: (path: string) => Promise<unknown> = loadExtensionJson,
): Promise<LoadedPinyinTable | null> {
  pending ??= load(PINYIN_TABLE_PATH)
    .then((data) => {
      const table = parsePinyinTable(data);
      if (!table) throw new Error(`${PINYIN_TABLE_PATH} 格式或版本不符`);
      return { table, index: createPhoneticIndex(table) };
    })
    .catch((error: unknown) => {
      console.error('[PoeXD] Smart Search 拼音對照表載入失敗，停用拼音／注音比對:', error);
      return null;
    });
  return pending;
}

/** 測試用：清除已載入的對照表 */
export function resetSmartSearchPinyinTableForTests(): void {
  pending = null;
}

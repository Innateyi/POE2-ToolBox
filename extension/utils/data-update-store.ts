/**
 * Data Update 的儲存格式（ADR-0022）：背景的 Data Update 模組寫入，`loadExtensionJson` 讀取。
 *
 * - `dataUpdate:index`：啟用中的批次，每個批次記錄來自哪次發布與「發布路徑 → sha256」。
 *   只在批次的所有檔案都已存好並通過檢查後才寫入，所以讀到的批次一定完整。
 * - `dataUpdate:blob:<sha256>`：檔案原文（JSON 字串）。內容定址，不同發布間沒變的檔案共用。
 * - `dataUpdate:state`：上次檢查時間、已存的 blob 清單等背景自己用的狀態。
 */

export const DATA_UPDATE_INDEX_KEY = 'dataUpdate:index';
export const DATA_UPDATE_STATE_KEY = 'dataUpdate:state';
export const DATA_UPDATE_INDEX_VERSION = 1;

export const blobStorageKey = (sha256: string): string => `dataUpdate:blob:${sha256}`;

export interface ActiveBatch {
  builtAt: string;
  patch?: string;
  schemaVersion: number;
  /** 來源鏡像站的 origin */
  mirror: string;
  /** 發布路徑（例如 `poe1/locales/zh-TW/stats.json`）→ sha256 */
  files: Record<string, string>;
}

export interface DataUpdateIndex {
  version: typeof DATA_UPDATE_INDEX_VERSION;
  batches: Record<string, ActiveBatch>;
}

export const SHA256 = /^[0-9a-f]{64}$/;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function parseActiveBatch(value: unknown): ActiveBatch | null {
  if (!isRecord(value) || !isRecord(value.files)) return null;
  if (typeof value.builtAt !== 'string' || typeof value.mirror !== 'string') return null;
  if (!Number.isInteger(value.schemaVersion)) return null;
  const files: Record<string, string> = {};
  for (const [path, hash] of Object.entries(value.files)) {
    if (typeof hash !== 'string' || !SHA256.test(hash)) return null;
    files[path] = hash;
  }
  return {
    builtAt: value.builtAt,
    ...(typeof value.patch === 'string' ? { patch: value.patch } : {}),
    schemaVersion: value.schemaVersion as number,
    mirror: value.mirror,
    files,
  };
}

/** 解析儲存的 index；格式不符時視為沒有任何 Data Update（讀 Bundled Data） */
export function parseDataUpdateIndex(value: unknown): DataUpdateIndex {
  const empty: DataUpdateIndex = { version: DATA_UPDATE_INDEX_VERSION, batches: {} };
  if (!isRecord(value) || value.version !== DATA_UPDATE_INDEX_VERSION || !isRecord(value.batches)) {
    return empty;
  }
  const batches: Record<string, ActiveBatch> = {};
  for (const [batchId, entry] of Object.entries(value.batches)) {
    const parsed = parseActiveBatch(entry);
    if (parsed) batches[batchId] = parsed;
  }
  return { version: DATA_UPDATE_INDEX_VERSION, batches };
}

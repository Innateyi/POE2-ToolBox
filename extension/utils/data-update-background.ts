/**
 * Data Update 的背景接線（ADR-0022）：把 Data Update 模組接上 chrome.storage、fetch、
 * 打包的 data-source.json 與擴充訊息。檢查只在市集頁初次載入完成後（或按「立即檢查」）觸發，
 * 沒有定時器；Service Worker 啟動時只清掉被新版 Bundled Data 取代的資料與過期檔案。
 * `enableDataUpdate` 關閉時不發任何請求，並回到 Bundled Data。
 */
import { extensionMessaging } from './extension-protocol';
import {
  DATA_UPDATE_BATCHES,
  createDataUpdate,
  type BatchStatus,
  type BundledBatchInfo,
  type CheckOutcomes,
  type DataUpdate,
  type DataUpdateStorage,
} from './data-update';
import { isRecord } from './data-update-store';
import type { PoeVersion } from './trade-context';

/** 主要來源在前；兩邊的檔案結構相同 */
export const DATA_UPDATE_MIRRORS = Object.freeze([
  'https://poexd-data.poexd.workers.dev',
  'https://yehshune.github.io/poexd-data-dist',
]);

/** 單一請求的逾時：卡住的連線不能擋住排在後面的狀態查詢與重設 */
const FETCH_TIMEOUT_MS = 30_000;

const ENABLE_KEY = 'enableDataUpdate';
const GAME_VERSIONS_KEY = 'dataUpdate:gameVersions';
const POE_VERSIONS: readonly PoeVersion[] = ['poe1', 'poe2'];

export interface DataUpdateStatusReport {
  enabled: boolean;
  batches: BatchStatus[];
}

export interface DataUpdateCheckReport extends DataUpdateStatusReport {
  outcomes: CheckOutcomes;
}

const stringField = (record: Record<string, unknown>, key: string): string | undefined =>
  typeof record[key] === 'string' ? record[key] : undefined;

/** 打包的 data-source.json 記錄每個批次的建置時間與 patch（`pnpm data:sync` 寫入） */
async function readBundledBatches(): Promise<Partial<Record<string, BundledBatchInfo>>> {
  try {
    const response = await fetch(chrome.runtime.getURL('/json/data-source.json'));
    const source = (await response.json()) as unknown;
    if (!isRecord(source)) return {};
    // 舊的 data-source.json 沒有批次紀錄：發布時間不早於批次建置時間，比較時偏保守
    const fallback = stringField(source, 'generatedAt');
    const batches = isRecord(source.batches) ? source.batches : {};
    return Object.fromEntries(
      DATA_UPDATE_BATCHES.map((batchId) => {
        const record = isRecord(batches[batchId]) ? batches[batchId] : {};
        const builtAt = stringField(record, 'builtAt') ?? fallback;
        const patch = stringField(record, 'patch');
        return [batchId, { ...(builtAt ? { builtAt } : {}), ...(patch ? { patch } : {}) }];
      }),
    );
  } catch {
    return {};
  }
}

function chromeStorage(): DataUpdateStorage {
  return {
    get: (keys) => chrome.storage.local.get([...keys]),
    set: (items) => chrome.storage.local.set(items),
    remove: (keys) => chrome.storage.local.remove([...keys]),
  };
}

async function isEnabled(): Promise<boolean> {
  const stored = await chrome.storage.local.get([ENABLE_KEY]);
  return stored[ENABLE_KEY] !== false;
}

/** 讀取擴充打包內的 JSON 原始位元組，供 Data Update 比對 sha256 略過未變動檔案 */
async function readBundledFile(publishedPath: string): Promise<ArrayBuffer | null> {
  try {
    const response = await fetch(chrome.runtime.getURL(`/json/${publishedPath}`));
    return response.ok ? await response.arrayBuffer() : null;
  } catch {
    return null;
  }
}

export function createChromeDataUpdate(): DataUpdate {
  return createDataUpdate({
    fetch: (url) =>
      fetch(url, {
        credentials: 'omit',
        // manifest.json 需即時檢查新版；內容定址的 /blobs/<sha256>.json 不可變，允許沿用 HTTP 快取
        cache: url.endsWith('/manifest.json') ? 'no-cache' : 'default',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      }),
    storage: chromeStorage(),
    now: () => Date.now(),
    mirrors: DATA_UPDATE_MIRRORS,
    extensionVersion: chrome.runtime.getManifest().version,
    readBundledBatches,
    readBundledFile,
    isEnabled,
  });
}

async function readGameVersions(): Promise<PoeVersion[]> {
  const stored = await chrome.storage.local.get([GAME_VERSIONS_KEY]);
  const value = stored[GAME_VERSIONS_KEY];
  return Array.isArray(value) ? POE_VERSIONS.filter((version) => value.includes(version)) : [];
}

/** 記下開過市集頁的遊戲版本，「立即檢查」只檢查這些 */
async function rememberGameVersion(version: PoeVersion): Promise<void> {
  const known = await readGameVersions();
  if (!known.includes(version)) {
    await chrome.storage.local.set({ [GAME_VERSIONS_KEY]: [...known, version] });
  }
}

export function registerDataUpdateBackgroundHandlers(
  dataUpdate: DataUpdate = createChromeDataUpdate(),
): DataUpdate {
  const report = async (): Promise<DataUpdateStatusReport> => ({
    enabled: await isEnabled(),
    batches: await dataUpdate.status(),
  });
  const logFailure = (error: unknown) => console.warn('[DataUpdate] 失敗:', error);

  extensionMessaging.onMessage('dataUpdate:tradePageOpened', ({ data }) => {
    const gameVersion = data?.gameVersion;
    if (!gameVersion || !POE_VERSIONS.includes(gameVersion)) return;
    void (async () => {
      await rememberGameVersion(gameVersion);
      await dataUpdate.check({ gameVersion });
    })().catch(logFailure);
  });
  extensionMessaging.onMessage('dataUpdate:status', () => report());
  extensionMessaging.onMessage('dataUpdate:checkNow', async ({ data }) => {
    const requested = data?.gameVersion;
    if (requested && POE_VERSIONS.includes(requested)) {
      await rememberGameVersion(requested);
    }
    const known = await readGameVersions();
    const outcomes: CheckOutcomes =
      known.length === 0
        ? {}
        : known.length === 1
          ? await dataUpdate.check({ gameVersion: known[0], force: true })
          : await dataUpdate.check({ gameVersions: known, force: true });
    return { ...(await report()), outcomes };
  });
  extensionMessaging.onMessage('dataUpdate:reset', async () => {
    await dataUpdate.reset();
    return report();
  });

  chrome.storage.onChanged.addListener(
    (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'local' && changes[ENABLE_KEY]?.newValue === false) {
        void dataUpdate.reset().catch(logFailure);
      }
    },
  );

  void dataUpdate.prune().catch(logFailure);
  return dataUpdate;
}

import { fetchCurrencyRates } from '@/entrypoints/content/logic/result-enhancement-host-port';
import { dispatchPoeEvent } from '@/utils/event-contracts';
import { t } from '@/utils/i18n';
import { createPinnedItemClient } from '@/utils/pinned-item-client';
import { getPageRuneOverrideRuntime } from '@/utils/rune-override-runtime';
import { canFindSimilar, findSimilar } from '@/utils/similar-search-entry';
import { isSimilarBatchActive, subscribeSimilarBatchActive } from '@/utils/similar-search-ids';
import { createVersionedStorageKeys } from '@/utils/storage-contracts';
import { getTradeLeague, type PoeVersion } from '@/utils/trade-context';
import { getTradePageMode } from '@/utils/trade-page-mode';
import { loadTradeDictionaries } from '@/utils/trade-stat-dictionary';
import type {
  ResultBoardPort,
  ResultBoardPrefKey,
  ResultBoardSourcesHost,
  ResultBoardWorkspaceHost,
} from './host';

export interface ChromeResultBoardWorkspaceHostOptions {
  /** 測試或宿主可替換匯率與字典來源 */
  loadRates?: ResultBoardSourcesHost['loadRates'];
  loadDictionaries?: ResultBoardSourcesHost['loadDictionaries'];
}

function storageLocal() {
  return typeof chrome !== 'undefined' ? chrome.storage?.local : undefined;
}

/** 正式環境 adapter：本頁的 `ResultBoardRuntime`、`chrome.storage.local`、剪貼簿與頁面事件。 */
export function createChromeResultBoardWorkspaceHost(
  board: ResultBoardPort,
  version: PoeVersion,
  options: ChromeResultBoardWorkspaceHostOptions = {},
): ResultBoardWorkspaceHost {
  const keys = createVersionedStorageKeys(version);
  const storageKeys: Record<ResultBoardPrefKey, string> = {
    loadPreset: keys.resultBoardLoadPreset,
    hideSold: keys.resultBoardHideSold,
    searchVisible: keys.resultBoardSearchVisible,
  };
  const prefKeys = Object.keys(storageKeys) as ResultBoardPrefKey[];

  return {
    board,
    storage: {
      async loadPrefs() {
        const storage = storageLocal();
        if (!storage?.get) return {};
        const data: Record<string, unknown> = await storage.get(Object.values(storageKeys));
        const prefs: Partial<Record<ResultBoardPrefKey, unknown>> = {};
        for (const key of prefKeys) {
          if (data?.[storageKeys[key]] !== undefined) prefs[key] = data[storageKeys[key]];
        }
        return prefs;
      },
      savePref(key, value) {
        const storage = storageLocal();
        if (!storage?.set) return;
        void storage.set({ [storageKeys[key]]: value }).catch(() => {});
      },
    },
    feedback: {
      toast(message, tone, params) {
        dispatchPoeEvent('poexd-toast', { message: t(message, params), tone });
      },
      writeClipboard: (text) => navigator.clipboard.writeText(text),
    },
    sources: {
      loadRates: options.loadRates ?? fetchCurrencyRates,
      loadDictionaries: options.loadDictionaries ?? loadTradeDictionaries,
      readUrlLeague: () => getTradeLeague(),
      readPageMode: () => getTradePageMode(),
      subscribePinnedIds(listener) {
        const storage = storageLocal();
        if (!storage) return () => {};
        const client = createPinnedItemClient(version);
        let active = true;
        let changed = false;
        const emit = (items: readonly { id: string }[]) => {
          if (active) listener(new Set(items.map((item) => item.id)));
        };
        const unsubscribe =
          typeof chrome !== 'undefined' && chrome.storage.onChanged?.addListener
            ? client.subscribe((items) => {
                changed = true;
                emit(items);
              })
            : undefined;
        // 初次讀取晚於儲存變更通知時不可覆寫較新的釘選清單
        void client
          .list()
          .then((items) => {
            if (!changed) emit(items);
          })
          .catch(() => {});
        return () => {
          active = false;
          unsubscribe?.();
        };
      },
      runeOverride: () => getPageRuneOverrideRuntime(version),
    },
    similar: {
      isBatchActive: isSimilarBatchActive,
      subscribeBatchActive: subscribeSimilarBatchActive,
      canOpen: (item) => canFindSimilar(item),
      open(item, anchor) {
        findSimilar(item, anchor);
      },
    },
  };
}

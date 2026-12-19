/**
 * 正式環境的 Rune Override host：`chrome.storage.local`、偏好設定模組與擴充內建 JSON。
 */
import { loadPoE2Socketables } from '@/utils/poe2-item-normalizer';
import { getPreferences } from '@/utils/preferences';
import { createVersionedStorageKeys } from '@/utils/storage-contracts';
import type { PoeVersion } from '@/utils/trade-context';
import { loadTradeDictionaries } from '@/utils/trade-stat-dictionary';
import { loadCurrencyExchangeIdMap } from '@/utils/tw-currency-exchange';
import type { RuneOverrideHost } from './host';

function storageLocal() {
  return typeof chrome !== 'undefined' ? chrome.storage?.local : undefined;
}

function hasExtensionRuntime(): boolean {
  return typeof (globalThis as { chrome?: typeof chrome }).chrome?.runtime?.getURL === 'function';
}

export function createChromeRuneOverrideHost(version: PoeVersion): RuneOverrideHost {
  const storageKey = createVersionedStorageKeys(version).itemNormalizerRunes;
  return {
    async loadSelection() {
      const local = storageLocal();
      if (!local?.get) return null;
      const data = await local.get([storageKey]);
      return data?.[storageKey] ?? null;
    },
    async saveSelection(selection) {
      const local = storageLocal();
      if (!local?.set) return;
      await local.set({ [storageKey]: selection });
    },
    subscribeEnabled(listener) {
      let disposed = false;
      let unsubscribe: (() => void) | undefined;
      void getPreferences(version)
        .then((outcome) => {
          if (disposed || !outcome.ok) return;
          unsubscribe = outcome.value.subscribe((snapshot) => {
            listener(snapshot.enableItemNormalizer !== false);
          });
        })
        .catch(() => undefined);
      return () => {
        disposed = true;
        unsubscribe?.();
      };
    },
    loadSocketables: () => loadPoE2Socketables(),
    async loadCurrencyExchangeIds() {
      return loadCurrencyExchangeIdMap(version);
    },
    async loadTradeDictionaries() {
      if (hasExtensionRuntime()) await loadTradeDictionaries(version);
    },
  };
}

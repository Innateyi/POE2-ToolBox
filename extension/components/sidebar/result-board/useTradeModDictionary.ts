import { getCurrentScope, onScopeDispose, readonly, shallowRef } from 'vue';
import type { PoeVersion } from '@/utils/trade-context';
import { loadTradeDictionaries } from '@/utils/trade-stat-dictionary';

/**
 * 懶載入市集詞綴／物品名稱字典並在載入完成後遞增版本訊號，
 * 讓依賴翻譯文字的 `computed` 重新計算；支援元件 setup 與獨立 `effectScope()`。
 */
export function useTradeModDictionary(
  version: PoeVersion,
  loadDictionaries: (version: PoeVersion) => Promise<void> = loadTradeDictionaries,
) {
  const tick = shallowRef(0);
  let loading = false;
  let disposed = false;

  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true;
    });
  }

  function ensureModDictionary(): void {
    if (loading || disposed) return;
    loading = true;
    void loadDictionaries(version)
      .then(() => {
        if (!disposed) tick.value += 1;
      })
      .catch(() => {
        loading = false;
      });
  }

  return {
    modDictTick: readonly(tick),
    ensureModDictionary,
  };
}

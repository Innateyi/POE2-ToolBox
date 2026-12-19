import {
  computed,
  getCurrentInstance,
  getCurrentScope,
  onMounted,
  onScopeDispose,
  shallowRef,
} from 'vue';
import { fetchCurrencyRates } from '@/entrypoints/content/logic/result-enhancement-host-port';
import type { CurrencyRateSnapshot } from '@/utils/price-comparison';
import type { PoeVersion } from '@/utils/trade-context';
import { isPriceConversionSupported } from '@/utils/trade-realms';

export interface UseCurrencyRatesOptions {
  version: PoeVersion;
  resolveLeague: () => string | undefined;
  /** 是否在掛載／初始化時立即嘗試載入匯率（預設 true） */
  immediate?: boolean;
  /** 供測試或宿主注入自訂匯率載入函式 */
  loadRates?: (version: PoeVersion, league: string) => Promise<CurrencyRateSnapshot | undefined>;
}

/**
 * 依目前聯盟載入通貨匯率快照（國際服一律啟用），
 * 具備聯盟切換失效與請求世代 (requestId) 防競態保護，
 * 同時支援元件 setup 與獨立 `effectScope()`（Result Board、快速篩選浮層與 Pinned Item 共用）。
 */
export function useCurrencyRates({
  version,
  resolveLeague,
  immediate = true,
  loadRates = fetchCurrencyRates,
}: UseCurrencyRatesOptions) {
  const loadedRates = shallowRef<CurrencyRateSnapshot | undefined>(undefined);
  const rates = computed(() => loadedRates.value);

  let loadedRatesLeague: string | undefined;
  let loadingRatesLeague: string | undefined;
  let ratesLoading = false;
  let ratesRequestId = 0;
  let disposed = false;

  async function ensureRates(): Promise<void> {
    const currentLeague = resolveLeague();
    if (!currentLeague || !isPriceConversionSupported()) {
      return;
    }
    if (loadedRates.value && loadedRatesLeague === currentLeague) return;
    if (ratesLoading && loadingRatesLeague === currentLeague) return;
    if (loadedRatesLeague && loadedRatesLeague !== currentLeague) {
      loadedRates.value = undefined;
      loadedRatesLeague = undefined;
    }
    const requestId = ++ratesRequestId;
    ratesLoading = true;
    loadingRatesLeague = currentLeague;
    try {
      const loaded = await loadRates(version, currentLeague);
      if (
        !disposed &&
        requestId === ratesRequestId &&
        loaded &&
        resolveLeague() === currentLeague
      ) {
        loadedRates.value = loaded;
        loadedRatesLeague = currentLeague;
      }
    } catch {
      // 無法取得匯率時僅隱藏價格換算功能，不中斷其他操作
    } finally {
      if (requestId === ratesRequestId) {
        ratesLoading = false;
        loadingRatesLeague = undefined;
      }
    }
  }

  if (immediate) {
    if (getCurrentInstance()) {
      onMounted(() => {
        void ensureRates();
      });
    } else {
      void ensureRates();
    }
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true;
    });
  }

  return {
    rates,
    ensureRates,
  };
}

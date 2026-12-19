import { getCurrentScope, onScopeDispose, shallowRef, type Ref } from 'vue';
import { getPreferences, type PreferencesLoadOutcome } from '@/utils/preferences';
import type { ConversionCurrency } from '@/utils/price-comparison';
import type { PoeVersion } from '@/utils/trade-context';

/**
 * 訂閱目前遊戲版本的換算單位（Conversion Currency，見 GLOSSARY.md）；
 * 偏好尚未載入或載入失敗時維持 `auto`。支援元件 setup 與獨立 `effectScope()`。
 */
export function useConversionCurrency(
  version: PoeVersion,
  loadPreferences: (version: PoeVersion) => Promise<PreferencesLoadOutcome> = getPreferences,
): Readonly<Ref<ConversionCurrency>> {
  const conversionCurrency = shallowRef<ConversionCurrency>('auto');
  let disposed = false;
  let unsubscribe: (() => void) | undefined;

  void loadPreferences(version)
    .then((outcome) => {
      if (disposed || !outcome.ok) return;
      unsubscribe = outcome.value.subscribe((snapshot) => {
        conversionCurrency.value = snapshot.priceConversionCurrency;
      });
    })
    .catch(() => {
      // 讀不到偏好時沿用自動換算
    });

  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true;
      unsubscribe?.();
    });
  }

  return conversionCurrency;
}

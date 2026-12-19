import { inject, provide, type InjectionKey, type Ref } from 'vue';
import { t } from '@/utils/i18n';
import {
  getPriceComparisonCurrency,
  PRICE_COMPARISON_CURRENCIES,
  type PriceComparison,
} from '@/utils/price-comparison';
import type { PoeVersion } from '@/utils/trade-context';

export interface SaleCurrencyDisplay {
  readonly name: string;
  readonly icon?: string;
}

export interface SaleCurrencyContext {
  readonly version: Readonly<Ref<PoeVersion>>;
  /** 市集通貨代碼 → 官方譯名；查不到時 undefined */
  readonly localizedName: (code: string) => string | undefined;
}

const KEY: InjectionKey<SaleCurrencyContext> = Symbol('sale-currency');

export function provideSaleCurrency(context: SaleCurrencyContext): void {
  provide(KEY, context);
}

/**
 * 通貨的名稱與圖示：chaos、divine、exalted 用各遊戲版本內建的圖示（與看板、釘選相同），
 * 其他通貨顯示官方譯名，沒有譯名時顯示代碼。
 */
export function useSaleCurrency() {
  const context = inject(KEY, null);
  return (code: string): SaleCurrencyDisplay => {
    const version = context?.version.value ?? 'poe1';
    if (Object.hasOwn(PRICE_COMPARISON_CURRENCIES, code)) {
      const unit = getPriceComparisonCurrency(code as PriceComparison['currency'], version);
      return { name: t(unit.labelKey), icon: unit.icon };
    }
    return { name: context?.localizedName(code) ?? code };
  };
}

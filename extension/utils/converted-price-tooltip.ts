import {
  formatConvertedAmount,
  getPriceComparisonCurrency,
  listMainCurrencyPrices,
  type CurrencyRateSnapshot,
  type ListingPrice,
  type PriceComparison,
} from './price-comparison';
import type { PoeVersion } from './trade-context';
import { getEconomyProvider } from './trade-realms';

export type ConvertedPriceTooltipKey =
  | 'pricePresenter.currency.chaos'
  | 'pricePresenter.currency.divine'
  | 'pricePresenter.currency.exalted'
  | 'pricePresenter.rateSource'
  | 'pricePresenter.rateSourceTw';

export type ConvertedPriceTooltipTranslate = (
  key: ConvertedPriceTooltipKey,
  params?: Record<string, string | number>,
) => string;

export interface ConvertedPriceBreakdownRow {
  currency: PriceComparison['currency'];
  /** 已依語系格式化的金額 */
  amount: string;
  label: string;
  /** 通貨圖示（PoE CDN 網址） */
  icon: string;
}

/** 懸停換算價（Converted Price）時顯示的對照卡內容 */
export interface ConvertedPriceBreakdown {
  rows: ConvertedPriceBreakdownRow[];
  /** 匯率來源說明 */
  source: string;
}

/**
 * 標價在此版本其他每種主要通貨的金額，加上匯率來源說明
 * （官方結果列、釘選與看板共用）；無法換算時回傳 undefined。
 */
export function resolveConvertedPriceBreakdown(
  version: PoeVersion,
  rates: CurrencyRateSnapshot | undefined,
  price: ListingPrice,
  locale: string,
  translate: ConvertedPriceTooltipTranslate,
): ConvertedPriceBreakdown | undefined {
  const prices = listMainCurrencyPrices(version, rates, price);
  if (prices.length === 0) return undefined;
  const rows = prices.map(({ amount, currency }) => {
    const meta = getPriceComparisonCurrency(currency, version);
    return {
      currency,
      amount: formatConvertedAmount(amount, locale),
      label: translate(meta.labelKey),
      icon: meta.icon,
    };
  });
  const sourceKey =
    getEconomyProvider() === 'tw-official'
      ? 'pricePresenter.rateSourceTw'
      : 'pricePresenter.rateSource';
  return { rows, source: translate(sourceKey) };
}

/** 兩份對照卡內容是否相同，供呼叫端保持穩定參考、避免重繪 */
export function isSameConvertedPriceBreakdown(
  a: ConvertedPriceBreakdown | undefined,
  b: ConvertedPriceBreakdown | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.source !== b.source || a.rows.length !== b.rows.length) return false;
  return a.rows.every((row, i) => {
    const other = b.rows[i];
    return (
      row.currency === other.currency &&
      row.amount === other.amount &&
      row.label === other.label &&
      row.icon === other.icon
    );
  });
}

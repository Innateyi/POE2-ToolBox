/**
 * 沒有 poe.ninja 匯率（例如台服、國服）時的同幣別價格軸：
 * 本次取回的帶價樣本中有一種通貨過半時，直接以該通貨的標價數字當價格軸，
 * 讓動態市場權重、預算階梯、性價比排序與 Pareto 圖不必整個關掉。
 */
import type { FetchedResult } from './run-types';
import { isRecord } from './guards';

/** 判定主要通貨所需的最少帶價樣本數 */
const MIN_DOMINANT_SAMPLES = 3;
/** 通貨代碼會原樣寫進官方查詢的 `price.option`，只接受官方代碼的字元 */
const CURRENCY_CODE = /^[a-z0-9-]{1,40}$/i;

/** 讀出一筆 `/fetch` 結果的標價；沒有標價或格式不對時回傳 undefined */
export function listingPriceOf(
  entry: FetchedResult,
): { amount: number; currency: string } | undefined {
  const listing = isRecord(entry.listing) ? entry.listing : undefined;
  const price = listing && isRecord(listing.price) ? listing.price : undefined;
  const amount = price?.amount;
  const currency = price?.currency;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) return undefined;
  if (typeof currency !== 'string' || !CURRENCY_CODE.test(currency)) return undefined;
  return { amount, currency };
}

/** 帶價樣本中過半（且至少 3 筆）的通貨；沒有時回傳 undefined */
export function dominantListingCurrency(entries: Iterable<FetchedResult>): string | undefined {
  const counts = new Map<string, number>();
  let priced = 0;
  for (const entry of entries) {
    const price = listingPriceOf(entry);
    if (!price) continue;
    priced += 1;
    counts.set(price.currency, (counts.get(price.currency) ?? 0) + 1);
  }
  if (priced < MIN_DOMINANT_SAMPLES) return undefined;
  for (const [currency, count] of counts) {
    if (count * 2 > priced) return currency;
  }
  return undefined;
}

/**
 * 通貨換算 seam：把「某種通貨 × 數量」換成價格軸上的數字（匯率換算或同幣別）；換算不了時回傳 undefined。
 * 標價與 Craft Plan 成本共用同一個換算，Effective Cost 才會在同一種通貨上相加。
 */
export type CurrencyConverter = (currency: string, amount: number) => number | undefined;

/** 以換算 seam 讀出一筆 `/fetch` 結果的標價；沒有標價或換算不了時回傳 undefined */
export function listingPriceIn(
  convert: CurrencyConverter,
): (entry: FetchedResult) => number | undefined {
  return (entry) => {
    const price = listingPriceOf(entry);
    return price ? convert(price.currency, price.amount) : undefined;
  };
}

/** 同幣別價格軸的換算：只有這種通貨換算得了（數字原樣），其他通貨視為無法換算 */
export function sameCurrencyConverter(currency: string): CurrencyConverter {
  return (from, amount) => (from === currency ? amount : undefined);
}

/** 以單一通貨為價格軸的換算：標價是這種通貨時回傳數字，其他通貨視為無法換算 */
export function sameCurrencyPriceOf(
  currency: string,
): (entry: FetchedResult) => number | undefined {
  return listingPriceIn(sameCurrencyConverter(currency));
}

import {
  resolveConvertedPriceBreakdown,
  type ConvertedPriceBreakdown,
  type ConvertedPriceTooltipKey,
} from '@/utils/converted-price-tooltip';
import type { PinnedItemSnapshot } from '@/utils/pinned-items';
import {
  compareListingPrice,
  convertPrice,
  formatConvertedAmount,
  getPriceComparisonCurrency,
  type ConversionCurrency,
  type CurrencyRateSnapshot,
  type PriceComparison,
} from '@/utils/price-comparison';
import type { PoeVersion } from '@/utils/trade-context';

export const PINNED_SORT_MODES = ['custom', 'newest', 'price-asc', 'price-desc'] as const;
export type PinnedSortMode = (typeof PINNED_SORT_MODES)[number];

function resolveSortablePrice(
  item: PinnedItemSnapshot,
  rates: CurrencyRateSnapshot | undefined,
): number | undefined {
  const price = item.listing.price;
  if (!price || !Number.isFinite(price.amount) || price.amount <= 0) return undefined;
  if (rates) return convertPrice({ amount: price.amount, currency: price.currency }, rates);
  return price.amount;
}

/**
 * 依指定排序模式排列釘選物品；價格排序時若有匯率則先換算為主通貨，
 * 無法換算或未標價的項目固定排在最後。
 */
export function sortPinnedItems(
  items: readonly PinnedItemSnapshot[],
  mode: PinnedSortMode,
  rates: CurrencyRateSnapshot | undefined,
): PinnedItemSnapshot[] {
  if (mode === 'custom') return [...items];
  const copy = [...items];
  if (mode === 'newest') {
    return copy.sort((a, b) => b.pinnedAt - a.pinnedAt);
  }
  const direction = mode === 'price-asc' ? 1 : -1;
  return copy.sort((a, b) => {
    const priceA = resolveSortablePrice(a, rates);
    const priceB = resolveSortablePrice(b, rates);
    if (priceA === undefined && priceB === undefined) return 0;
    if (priceA === undefined) return 1;
    if (priceB === undefined) return -1;
    return (priceA - priceB) * direction;
  });
}

/** 標價旁的 `≈` 換算價 */
export interface PinnedConvertedPrice {
  amount: string;
  currency: PriceComparison['currency'];
  currencyName: string;
  icon: string;
}

export interface PinnedPriceComparison {
  /** 標價已是換算單位時沒有 */
  converted?: PinnedConvertedPrice;
  /** 懸停換算價（或沒有換算價時懸停標價）的對照卡內容 */
  breakdown?: ConvertedPriceBreakdown;
}

export type PinnedPriceComparisonTranslateKey = ConvertedPriceTooltipKey;

export function isSamePinnedConvertedPrice(
  a: PinnedConvertedPrice | undefined,
  b: PinnedConvertedPrice | undefined,
): boolean {
  if (a === b) return true;
  return Boolean(
    a &&
    b &&
    a.amount === b.amount &&
    a.currency === b.currency &&
    a.currencyName === b.currencyName &&
    a.icon === b.icon,
  );
}

/**
 * 依目前伺服器匯率與換算單位算出標價旁的換算價與懸停對照卡內容；
 * 標價已是換算單位時只有對照卡，兩者皆無（無標價或無匯率）時回傳 undefined。
 */
export function resolvePinnedPriceComparison(
  item: PinnedItemSnapshot,
  version: PoeVersion,
  rates: CurrencyRateSnapshot | undefined,
  locale: string,
  translate: (
    key: PinnedPriceComparisonTranslateKey,
    params?: Record<string, string | number>,
  ) => string,
  conversion: ConversionCurrency = 'auto',
): PinnedPriceComparison | undefined {
  const price = item.listing.price;
  if (!price || !rates) return undefined;
  const listingPrice = { amount: price.amount, currency: price.currency };
  const comparison = compareListingPrice(version, rates, listingPrice, conversion);
  const breakdown = resolveConvertedPriceBreakdown(version, rates, listingPrice, locale, translate);
  if (!comparison && !breakdown) return undefined;
  if (!comparison) return { breakdown };
  const currencyMeta = getPriceComparisonCurrency(comparison.currency, version);
  return {
    converted: {
      amount: formatConvertedAmount(comparison.amount, locale),
      currency: comparison.currency,
      currencyName: translate(currencyMeta.labelKey),
      icon: currencyMeta.icon,
    },
    breakdown,
  };
}

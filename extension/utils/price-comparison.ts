import type { PoeVersion } from './trade-context';

export interface CurrencyRateSnapshot {
  primary: string;
  rates: Record<string, number>;
}

export interface ListingPrice {
  amount: number;
  currency: string;
}

export type PriceComparisonCurrency = 'chaos' | 'divine' | 'exalted';

export interface PriceComparison {
  amount: number;
  currency: PriceComparisonCurrency;
}

/**
 * 換算價（Converted Price）的換算單位（Conversion Currency，見 GLOSSARY.md）：
 * `auto` 依金額挑選最易讀的幣別，其餘固定為該主要通貨（PoE 1 沒有崇高石選項）。
 */
export const CONVERSION_CURRENCY_VALUES = ['auto', 'exalted', 'chaos', 'divine'] as const;
export type ConversionCurrency = (typeof CONVERSION_CURRENCY_VALUES)[number];

/** 各遊戲版本的主要通貨，由低到高排列 */
const MAIN_CURRENCIES_BY_VERSION: Readonly<Record<PoeVersion, readonly PriceComparisonCurrency[]>> =
  Object.freeze({
    poe1: ['chaos', 'divine'],
    poe2: ['exalted', 'chaos', 'divine'],
  });

/** 設定介面可選的換算單位：自動加上該版本的主要通貨 */
export function getConversionCurrencyOptions(version: PoeVersion): readonly ConversionCurrency[] {
  return ['auto', ...MAIN_CURRENCIES_BY_VERSION[version]];
}

/** PoE 2 混沌石相對於崇高石的匯率達到此倍率以上時，中價位（< 1 D 且 ≥ 1 C）改以混沌石為換算基準 */
export const POE2_CHAOS_TIER_EXALTED_RATIO = 10;

export interface PriceComparisonCurrencyUnit {
  labelKey:
    | 'pricePresenter.currency.chaos'
    | 'pricePresenter.currency.divine'
    | 'pricePresenter.currency.exalted';
  icon: string;
}

const POE1_COMPARISON_CURRENCIES: Readonly<
  Record<PriceComparison['currency'], PriceComparisonCurrencyUnit>
> = Object.freeze({
  chaos: {
    labelKey: 'pricePresenter.currency.chaos',
    icon: 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lSZXJvbGxSYXJlIiwic2NhbGUiOjF9XQ/46a2347805/CurrencyRerollRare.png',
  },
  divine: {
    labelKey: 'pricePresenter.currency.divine',
    icon: 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lNb2RWYWx1ZXMiLCJzY2FsZSI6MX1d/ec48896769/CurrencyModValues.png',
  },
  exalted: {
    labelKey: 'pricePresenter.currency.exalted',
    icon: 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lBZGRNb2RUb1JhcmUiLCJzY2FsZSI6MX1d/33f2656aea/CurrencyAddModToRare.png',
  },
});

const POE2_COMPARISON_CURRENCIES: Readonly<
  Record<PriceComparison['currency'], PriceComparisonCurrencyUnit>
> = Object.freeze({
  chaos: {
    labelKey: 'pricePresenter.currency.chaos',
    icon: 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lSZXJvbGxSYXJlIiwic2NhbGUiOjEsInJlYWxtIjoicG9lMiJ9XQ/c0ca392a78/CurrencyRerollRare.png',
  },
  divine: {
    labelKey: 'pricePresenter.currency.divine',
    icon: 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lNb2RWYWx1ZXMiLCJzY2FsZSI6MSwicmVhbG0iOiJwb2UyIn1d/2986e220b3/CurrencyModValues.png',
  },
  exalted: {
    labelKey: 'pricePresenter.currency.exalted',
    icon: 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lBZGRNb2RUb1JhcmUiLCJzY2FsZSI6MSwicmVhbG0iOiJwb2UyIn1d/ad7c366789/CurrencyAddModToRare.png',
  },
});

/** 各遊戲版本換算後顯示的目標通貨名稱鍵與官方 CDN 圖示，供結果列表、釘選物品與看板共用 */
const PRICE_COMPARISON_CURRENCIES_BY_VERSION: Readonly<
  Record<PoeVersion, Readonly<Record<PriceComparison['currency'], PriceComparisonCurrencyUnit>>>
> = Object.freeze({
  poe1: POE1_COMPARISON_CURRENCIES,
  poe2: POE2_COMPARISON_CURRENCIES,
});

/** 換算後顯示的目標通貨名稱鍵與官方 CDN 圖示（預設 PoE 1；分版本請使用 `getPriceComparisonCurrency`） */
export const PRICE_COMPARISON_CURRENCIES: Readonly<
  Record<PriceComparison['currency'], PriceComparisonCurrencyUnit>
> = PRICE_COMPARISON_CURRENCIES_BY_VERSION.poe1;

export function getPriceComparisonCurrency(
  currency: PriceComparison['currency'],
  version: PoeVersion = 'poe1',
): PriceComparisonCurrencyUnit {
  return PRICE_COMPARISON_CURRENCIES_BY_VERSION[version][currency];
}

/** 兩份匯率快照內容是否相同（同一物件、皆無或主幣與各幣匯率皆相等） */
export function isSameCurrencyRateSnapshot(
  a: CurrencyRateSnapshot | undefined,
  b: CurrencyRateSnapshot | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.primary !== b.primary) return false;
  const keys = Object.keys(a.rates);
  if (keys.length !== Object.keys(b.rates).length) return false;
  return keys.every((key) => Object.is(a.rates[key], b.rates[key]));
}

export function parseCurrencyRateSnapshot(value: unknown): CurrencyRateSnapshot | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const normalized = value as { primary?: unknown; rates?: unknown };
  if (
    typeof normalized.primary === 'string' &&
    normalized.rates &&
    typeof normalized.rates === 'object'
  ) {
    return {
      primary: normalized.primary,
      rates: sanitizeRates(normalized.rates as Record<string, unknown>),
    };
  }

  const overview = value as { core?: { primary?: unknown }; lines?: unknown };
  if (typeof overview.core?.primary !== 'string' || !Array.isArray(overview.lines))
    return undefined;

  const rates: Record<string, number> = {};
  overview.lines.forEach((line) => {
    if (!line || typeof line !== 'object') return;
    const { id, primaryValue } = line as { id?: unknown; primaryValue?: unknown };
    if (
      typeof id === 'string' &&
      typeof primaryValue === 'number' &&
      Number.isFinite(primaryValue) &&
      primaryValue > 0
    ) {
      rates[id] = primaryValue;
    }
  });

  return { primary: overview.core.primary, rates };
}

function sanitizeRates(value: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, number] =>
        typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] > 0,
    ),
  );
}

/** 換算成匯率快照的主通貨；無法換算時為 undefined */
export function convertPrice(
  price: ListingPrice | undefined,
  rates: CurrencyRateSnapshot | undefined,
): number | undefined {
  if (!price || !rates) return undefined;
  // 通貨名稱來自不可信輸入：只讀自有屬性，避免 `constructor` 等原型屬性
  if (!Object.hasOwn(rates.rates, price.currency)) return undefined;
  const rate = rates.rates[price.currency];
  if (!Number.isFinite(rate) || rate <= 0) return undefined;
  const value = price.amount * rate;
  return Number.isFinite(value) ? value : undefined;
}

function rateOf(snapshot: CurrencyRateSnapshot | undefined, currency: string): number | undefined {
  if (!snapshot) return undefined;
  if (Object.hasOwn(snapshot.rates, currency)) {
    const rate = snapshot.rates[currency];
    return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : undefined;
  }
  return snapshot.primary === currency ? 1 : undefined;
}

/** PoE 2 目前是否進入「混沌石中層階梯」（1 chaos ≥ 10 exalted，或快照缺少 exalted 匯率） */
export function isPoe2ChaosTierActive(snapshot: CurrencyRateSnapshot | undefined): boolean {
  const chaosRate = rateOf(snapshot, 'chaos');
  if (!chaosRate) return false;
  const exaltedRate = rateOf(snapshot, 'exalted');
  return !exaltedRate || chaosRate / exaltedRate >= POE2_CHAOS_TIER_EXALTED_RATIO;
}

/** 固定的換算單位在此版本有效且快照有匯率時回傳該幣別，否則 undefined（退回自動） */
function resolveFixedConversionCurrency(
  version: PoeVersion,
  conversion: ConversionCurrency,
  snapshot: CurrencyRateSnapshot,
): PriceComparisonCurrency | undefined {
  if (conversion === 'auto') return undefined;
  if (!MAIN_CURRENCIES_BY_VERSION[version].includes(conversion)) return undefined;
  return rateOf(snapshot, conversion) ? conversion : undefined;
}

/**
 * 依遊戲版本與商品折合主通貨的價值，選出最適合呈現／比價的目標通貨。
 * 換算單位為固定幣別且可用時一律採用它；否則依自動階梯：
 * - PoE 1：`≥ 1 divine` → `divine`，其餘 → `chaos`
 * - PoE 2：`≥ 1 divine` → `divine`；中後期（`1 chaos ≥ 10 exalted` 或缺 `exalted`）`≥ 1 chaos` → `chaos`；
 *   其餘（開季初崇高本位或 `< 1 chaos` 零錢）→ `exalted`（無 `exalted` 時退回 `chaos`／`divine`）
 */
export function resolveTargetPriceCurrency(
  version: PoeVersion,
  amountInPrimary: number,
  snapshot: CurrencyRateSnapshot | undefined,
  conversion: ConversionCurrency = 'auto',
): PriceComparisonCurrency | undefined {
  if (!snapshot || !Number.isFinite(amountInPrimary) || amountInPrimary <= 0) return undefined;
  const fixed = resolveFixedConversionCurrency(version, conversion, snapshot);
  if (fixed) return fixed;
  const divineRate = rateOf(snapshot, 'divine');
  const chaosRate = rateOf(snapshot, 'chaos');
  if (divineRate && amountInPrimary >= divineRate) return 'divine';

  if (version === 'poe1') {
    if (chaosRate) return 'chaos';
    return divineRate ? 'divine' : undefined;
  }

  const exaltedRate = rateOf(snapshot, 'exalted');
  if (isPoe2ChaosTierActive(snapshot) && chaosRate && amountInPrimary >= chaosRate) {
    return 'chaos';
  }
  if (exaltedRate) return 'exalted';
  if (chaosRate) return 'chaos';
  return divineRate ? 'divine' : undefined;
}

/** 看板／二次篩選價格區間可選通貨（PoE 1：混沌／神聖；PoE 2：崇高／混沌／神聖，僅保留快照內有效幣別） */
export function getPriceFilterCurrencyOptions(
  version: PoeVersion,
  rates: CurrencyRateSnapshot | undefined,
): PriceComparisonCurrency[] {
  if (!rates) return [];
  const candidates: readonly PriceComparisonCurrency[] =
    version === 'poe2' ? ['exalted', 'chaos', 'divine'] : ['chaos', 'divine'];
  return candidates.filter((currency) => rateOf(rates, currency) !== undefined);
}

/**
 * 決定價格區間的預設幣別：換算單位為固定幣別且可用時採用它；
 * 否則依目前搜尋結果中位價（與換算階梯共用規則），
 * 尚無帶價結果時，PoE 1 預設混沌石，PoE 2 依賽季階段預設崇高石或混沌石。
 */
export function resolveDefaultPriceFilterCurrency(
  version: PoeVersion,
  rates: CurrencyRateSnapshot | undefined,
  medianInPrimary?: number,
  conversion: ConversionCurrency = 'auto',
): string | undefined {
  if (!rates) return undefined;
  const options = getPriceFilterCurrencyOptions(version, rates);
  const fixed = resolveFixedConversionCurrency(version, conversion, rates);
  if (fixed && options.includes(fixed)) return fixed;
  if (medianInPrimary !== undefined && Number.isFinite(medianInPrimary) && medianInPrimary > 0) {
    const suggested = resolveTargetPriceCurrency(version, medianInPrimary, rates);
    if (suggested && options.includes(suggested)) return suggested;
  }
  if (version === 'poe1') {
    if (options.includes('chaos')) return 'chaos';
    return options[0] ?? rates.primary;
  }
  if (isPoe2ChaosTierActive(rates) && options.includes('chaos')) return 'chaos';
  if (options.includes('exalted')) return 'exalted';
  if (options.includes('chaos')) return 'chaos';
  return options[0] ?? rates.primary;
}

/** 將使用者以指定幣別輸入的價格區間上下界換算成 `rates.primary` 單位 */
export function convertPriceBoundToPrimary(
  bound: number | undefined,
  currency: string | undefined,
  rates: CurrencyRateSnapshot | undefined,
): number | undefined {
  if (bound === undefined || !Number.isFinite(bound) || !rates) return bound;
  if (!currency || currency === rates.primary) return bound;
  const rate = rateOf(rates, currency);
  if (!rate) return undefined;
  const converted = bound * rate;
  return Number.isFinite(converted) ? converted : undefined;
}

/** 換算價：以換算單位表示標價；標價已是目標幣別或無法換算時回傳 null */
export function compareListingPrice(
  version: PoeVersion,
  snapshot: CurrencyRateSnapshot | undefined,
  price: ListingPrice,
  conversion: ConversionCurrency = 'auto',
): PriceComparison | null {
  if (!snapshot || !Number.isFinite(price.amount) || price.amount <= 0) return null;
  const sourceRate = rateOf(snapshot, price.currency);
  if (!sourceRate) return null;

  const amountInPrimary = price.amount * sourceRate;
  const targetCurrency = resolveTargetPriceCurrency(version, amountInPrimary, snapshot, conversion);
  if (!targetCurrency || price.currency === targetCurrency) return null;
  const targetRate = rateOf(snapshot, targetCurrency);
  if (!targetRate) return null;
  return {
    amount: amountInPrimary / targetRate,
    currency: targetCurrency,
  };
}

/** 懸停換算價時的對照：標價在此版本其他每種主要通貨的金額（由低到高，缺匯率者略過） */
export function listMainCurrencyPrices(
  version: PoeVersion,
  snapshot: CurrencyRateSnapshot | undefined,
  price: ListingPrice,
): PriceComparison[] {
  if (!snapshot || !Number.isFinite(price.amount) || price.amount <= 0) return [];
  const sourceRate = rateOf(snapshot, price.currency);
  if (!sourceRate) return [];
  const amountInPrimary = price.amount * sourceRate;
  return MAIN_CURRENCIES_BY_VERSION[version].flatMap((currency) => {
    if (currency === price.currency) return [];
    const rate = rateOf(snapshot, currency);
    return rate ? [{ amount: amountInPrimary / rate, currency }] : [];
  });
}

export function createResultPriceComparisons(
  version: PoeVersion,
  snapshot: CurrencyRateSnapshot | undefined,
  results: unknown,
  conversion: ConversionCurrency = 'auto',
) {
  if (!Array.isArray(results)) return {};
  const comparisons: Record<string, PriceComparison> = {};
  results.forEach((result) => {
    if (!result || typeof result !== 'object') return;
    const { id, listing } = result as { id?: unknown; listing?: { price?: Partial<ListingPrice> } };
    const price = listing?.price;
    if (
      typeof id !== 'string' ||
      typeof price?.amount !== 'number' ||
      typeof price.currency !== 'string'
    )
      return;
    const comparison = compareListingPrice(
      version,
      snapshot,
      { amount: price.amount, currency: price.currency },
      conversion,
    );
    if (comparison) comparisons[id] = comparison;
  });
  return comparisons;
}

/**
 * 換算後金額的顯示格式（官方結果列、釘選、看板共用），依金額大小決定精度：
 * - 100 以上不留小數（`12,346`），大金額的小數只是雜訊
 * - 1 到 100 最多兩位小數（`1.26`）
 * - 小於 1 保留兩位有效數字（`0.11`、`0.0043`），避免被捨成 0
 */
export function formatConvertedAmount(amount: number, locale: string): string {
  const magnitude = Math.abs(amount);
  const options: Intl.NumberFormatOptions =
    magnitude >= 100
      ? { maximumFractionDigits: 0 }
      : magnitude >= 1 || amount === 0
        ? { maximumFractionDigits: 2 }
        : { maximumSignificantDigits: 2 };
  return new Intl.NumberFormat(locale, options).format(amount);
}

/**
 * 將主通貨換算後的金額轉為適合呈現的通貨單位：
 * 換算單位為固定幣別且可用時一律轉成該幣別；
 * 自動時 PoE 2 依三層階梯（神聖石 → 混沌石 → 崇高石）轉成最易讀的幣別，
 * 避免看板摘要與賣家總價出現 `0.00027 divine` 或中後期 `418 exalted` 這類難以判讀的數值；
 * 其餘情況原樣回傳傳入的金額與通貨。
 */
export function resolveReadableConvertedPrice(
  amount: number,
  currency: string,
  rates: CurrencyRateSnapshot | undefined,
  version: PoeVersion,
  conversion: ConversionCurrency = 'auto',
): ListingPrice {
  if (rates && Number.isFinite(amount) && currency === rates.primary && amount > 0) {
    const fixed = resolveFixedConversionCurrency(version, conversion, rates);
    if (!fixed && version !== 'poe2') return { amount, currency };
    const targetCurrency = fixed ?? resolveTargetPriceCurrency('poe2', amount, rates);
    if (targetCurrency && targetCurrency !== currency) {
      const targetRate = rateOf(rates, targetCurrency);
      if (targetRate) {
        const converted = amount / targetRate;
        if (Number.isFinite(converted)) {
          return { amount: converted, currency: targetCurrency };
        }
      }
    }
  }
  return { amount, currency };
}

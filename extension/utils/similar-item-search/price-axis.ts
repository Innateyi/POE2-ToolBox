/**
 * Price Axis（價格軸）：Similar Item Search 讀價格的唯一規則（ADR-0020）。
 *
 * 一次執行最多有三種價格來源：神聖石匯率、官方相對基準通貨（PoE 1 混沌石／PoE 2 崇高石）匯率，
 * 以及沒有匯率時從帶價樣本判定出的過半通貨（同幣別）。不同用途依固定順位挑一條軸：
 * - 性價比／價格排序：神聖石優先，否則同幣別。
 * - 欄位排序與 Pareto 散佈圖：官方基準通貨優先，否則同幣別；Pareto 另外附上神聖石價格供提示。
 * 標價與 Craft Plan 成本一律用同一條軸的通貨換算 seam，Effective Cost 才會在同一種通貨上相加。
 */
import { listingPriceIn, sameCurrencyConverter, type CurrencyConverter } from './currency';
import { buildParetoChart, type ParetoChartData } from './pareto';
import { baseCurrencyOf } from './query';
import type { FetchedResult, SimilarBatch } from './run-types';
import type { SimilarSearchDraft } from './types';

/** 一條價格軸上的讀法：標價與 Craft Plan 成本的換算 */
export interface PriceReading {
  priceOf: (entry: FetchedResult) => number | undefined;
  /** Craft Plan 成本換算到同一條軸；省略時加工成本視為換算不了 */
  convert?: CurrencyConverter;
}

/** 一次執行可用的價格來源；都省略時沒有價格軸 */
export interface PriceAxisSources {
  /** 換算成神聖石 */
  divine?: PriceReading;
  /** 換算成官方相對基準通貨 */
  base?: PriceReading;
  /** 沒有匯率時判定出的同幣別（官方通貨代碼） */
  sameCurrency?: string;
}

/** 由通貨換算 seam 建立價格讀法（標價與加工成本共用同一個換算） */
export function priceReadingOf(convert: CurrencyConverter): PriceReading {
  return { priceOf: listingPriceIn(convert), convert };
}

/** 由通貨換算 seam 組出價格來源（頁面端持有換算器時用） */
export function priceAxisSourcesOf(input: {
  convertToDivine?: CurrencyConverter | undefined;
  convertToBase?: CurrencyConverter | undefined;
  sameCurrency?: string | undefined;
}): PriceAxisSources {
  return {
    ...(input.convertToDivine ? { divine: priceReadingOf(input.convertToDivine) } : {}),
    ...(input.convertToBase ? { base: priceReadingOf(input.convertToBase) } : {}),
    ...(input.sameCurrency ? { sameCurrency: input.sameCurrency } : {}),
  };
}

const sameCurrencyReading = (currency: string | undefined): PriceReading | undefined =>
  currency ? priceReadingOf(sameCurrencyConverter(currency)) : undefined;

/** 性價比與價格排序用的價格軸：神聖石優先，否則同幣別 */
export function orderingPriceReading(sources: PriceAxisSources): PriceReading | undefined {
  return sources.divine ?? sameCurrencyReading(sources.sameCurrency);
}

/** 欄位排序與 Pareto 用的價格軸：官方基準通貨優先，否則同幣別 */
export function basePriceReading(sources: PriceAxisSources): PriceReading | undefined {
  return sources.base ?? sameCurrencyReading(sources.sameCurrency);
}

/** 單一批次的 Pareto 散佈圖至少要有這個價差（max > min × 1.05），避免同價地板畫成垂直線 */
const SINGLE_BATCH_MIN_SPREAD = 1.05;

/**
 * 依批次決定是否提供 Pareto 散佈圖：
 * - 「依相似度」彙整批次：帶價結果 ≥ 2 筆即提供全局總覽。
 * - 單一批次：另外要求實質價差，且只包含該批次自己的商品，確保點擊必可定位。
 * - 沒有批次（我的搜尋）：不提供。
 */
export function paretoChartForBatch(
  batch: SimilarBatch | undefined,
  draft: Pick<SimilarSearchDraft, 'version'>,
  sources: PriceAxisSources,
): ParetoChartData | undefined {
  if (!batch) return undefined;
  const axis = basePriceReading(sources);
  const chart = buildParetoChart(batch.results, {
    baseCurrency: sources.sameCurrency ?? baseCurrencyOf(draft.version),
    ...(axis ? { priceInBase: axis.priceOf } : {}),
    ...(axis?.convert ? { convertToBase: axis.convert } : {}),
    ...(sources.divine ? { priceInDivine: sources.divine.priceOf } : {}),
    ...(sources.divine?.convert ? { convertToDivine: sources.divine.convert } : {}),
  });
  if (!chart) return undefined;
  if (
    batch.kind !== 'similarity' &&
    chart.maxAxisPrice <= chart.minAxisPrice * SINGLE_BATCH_MIN_SPREAD
  ) {
    return undefined;
  }
  return chart;
}

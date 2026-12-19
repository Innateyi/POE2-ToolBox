/**
 * 2D Effective Cost vs 相似度散佈圖與 Pareto 前緣（非支配最佳性價比曲線）純函式。
 *
 * - 價格一律是 Effective Cost（標價 + Craft Plan 成本）；需要加工的點標記 `craftable`（畫成空心菱形）。
 * - X 軸採對數價格刻度（`log10(price)`），同時涵蓋幾混沌石到數百神聖石的跨度而不擠成一團。
 * - Y 軸為本地 Similarity（0..1），自動縮放到實際區間以突顯差異。
 * - Pareto 前緣：由低價到高價掃描，只在相似度嚴格高於目前最佳者時收錄，凸顯「每多花一階預算能買到最接近目標」的拐點裝。
 */
import type { CraftPlan } from './craft-types';
import type { CurrencyConverter } from './currency';
import { craftCostIn, craftTieRank, effectiveCostOf, needsCraft } from './effective-cost';
import type { FetchedResult, SimilarPriceCurrency } from './run-types';
import type { ScoredResult } from './similarity';
import { isRecord } from './guards';

export interface ParetoPoint {
  id: string;
  label: string;
  /** 用於對數 X 軸定位的統一價格值（優先官方基準通貨，否則神聖石） */
  axisPrice: number;
  /** Effective Cost（官方基準通貨或同幣別） */
  basePrice?: number;
  /** Effective Cost（神聖石） */
  divinePrice?: number;
  /** 標價本身（需要加工時才提供，供提示拆分成本） */
  listedBasePrice?: number;
  listedDivinePrice?: number;
  similarity: number;
  excess: number;
  /** 需要加工才達到這個 Similarity（PoE 1 Craft Plan） */
  craftable: boolean;
  /** 加工成本有換算不了的通貨：價格只有標價（不含加工），同價時排在直接可用的點後面 */
  craftCostUnknown?: boolean;
  craftPlan?: CraftPlan;
  onFrontier: boolean;
  /** 歸一化座標（0..1），供 SVG 繪製 */
  x: number;
  y: number;
}

export interface ParetoChartData {
  points: ParetoPoint[];
  frontier: ParetoPoint[];
  minAxisPrice: number;
  midAxisPrice: number;
  maxAxisPrice: number;
  minY: number;
  maxY: number;
  axisCurrency: SimilarPriceCurrency | 'divine';
  /** 價格軸通貨：官方相對基準通貨，或沒有匯率時的同幣別 */
  baseCurrency: SimilarPriceCurrency;
  unpricedCount: number;
}

export interface BuildParetoChartOptions {
  baseCurrency: SimilarPriceCurrency;
  priceInBase?: (result: FetchedResult) => number | undefined;
  priceInDivine?: (result: FetchedResult) => number | undefined;
  /** Craft Plan 成本換算成 `priceInBase` 的價格軸；省略時加工成本視為換算不了 */
  convertToBase?: CurrencyConverter;
  /** Craft Plan 成本換算成神聖石；省略時加工成本視為換算不了 */
  convertToDivine?: CurrencyConverter;
}

const FRONTIER_EPSILON = 1e-6;
const MIN_POINTS = 2;

const validPrice = (value: number | undefined): number | undefined =>
  value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;

function itemLabelOf(item: unknown): string {
  if (!isRecord(item)) return '';
  return [item.name, item.typeLine]
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .join(' ');
}

/** 建立 2D 價格 vs 相似度散佈圖資料；有效帶價點少於 2 筆時回傳 null */
export function buildParetoChart(
  results: readonly ScoredResult<FetchedResult>[],
  options: BuildParetoChartOptions,
): ParetoChartData | null {
  const raw: Omit<ParetoPoint, 'onFrontier' | 'x' | 'y'>[] = [];
  let axisCurrency: SimilarPriceCurrency | 'divine' = options.baseCurrency;
  let unpricedCount = 0;

  for (const scored of results) {
    const plan = scored.craftPlan;
    const craftable = needsCraft(plan);
    const effective = (
      priceOf: ((result: FetchedResult) => number | undefined) | undefined,
      convert: CurrencyConverter | undefined,
    ) => (priceOf ? validPrice(effectiveCostOf(scored.entry, plan, priceOf, convert)) : undefined);
    const basePrice = effective(options.priceInBase, options.convertToBase);
    const divinePrice = effective(options.priceInDivine, options.convertToDivine);
    const axisConvert = basePrice !== undefined ? options.convertToBase : options.convertToDivine;
    const craftCostUnknown = craftable && craftCostIn(plan, axisConvert).unpriced;
    const listedBasePrice = craftable ? validPrice(options.priceInBase?.(scored.entry)) : undefined;
    const listedDivinePrice = craftable
      ? validPrice(options.priceInDivine?.(scored.entry))
      : undefined;
    const axisPrice = basePrice ?? divinePrice;
    if (axisPrice === undefined) {
      unpricedCount += 1;
      continue;
    }
    if (basePrice === undefined && divinePrice !== undefined) {
      axisCurrency = 'divine';
    }
    raw.push({
      id: scored.id,
      label: itemLabelOf(scored.entry.item),
      axisPrice,
      ...(basePrice !== undefined ? { basePrice } : {}),
      ...(divinePrice !== undefined ? { divinePrice } : {}),
      ...(listedBasePrice !== undefined ? { listedBasePrice } : {}),
      ...(listedDivinePrice !== undefined ? { listedDivinePrice } : {}),
      similarity: scored.similarity,
      excess: scored.excess,
      craftable,
      ...(craftCostUnknown ? { craftCostUnknown: true } : {}),
      ...(plan && craftable ? { craftPlan: plan } : {}),
    });
  }

  if (raw.length < MIN_POINTS) return null;

  // 若混用僅有神聖石者，統一改用 divinePrice 確保 X 軸尺度一致
  if (axisCurrency === 'divine') {
    for (const item of raw) {
      if (item.divinePrice !== undefined) item.axisPrice = item.divinePrice;
    }
  }

  // 依價格低→高、同價依相似度高→低、超出幅度高→低排序，以計算 Pareto 前緣
  raw.sort(
    (left, right) =>
      left.axisPrice - right.axisPrice ||
      right.similarity - left.similarity ||
      craftTieRank(left.craftPlan, left.craftCostUnknown ?? false) -
        craftTieRank(right.craftPlan, right.craftCostUnknown ?? false) ||
      right.excess - left.excess,
  );

  const frontierIds = new Set<string>();
  let bestSimSoFar = -Infinity;
  for (const item of raw) {
    if (item.similarity > bestSimSoFar + FRONTIER_EPSILON) {
      frontierIds.add(item.id);
      bestSimSoFar = item.similarity;
    }
  }

  const minAxisPrice = raw[0].axisPrice;
  const maxAxisPrice = raw[raw.length - 1].axisPrice;
  const midAxisPrice = Math.sqrt(minAxisPrice * maxAxisPrice);
  const logMin = Math.log10(minAxisPrice);
  const logMax = Math.log10(maxAxisPrice);
  const logSpan = logMax - logMin;

  const minRawSim = raw.reduce((min, item) => Math.min(min, item.similarity), 1);
  // 至少保留 0.1 的縱軸跨度（minY ≤ 0.9），確保全為 100% 時點位落在頂部 100% 而非中線
  const minY = Math.min(0.9, Math.max(0, Math.floor(minRawSim * 20) / 20 - 0.05));
  const maxY = 1;
  const ySpan = maxY - minY;

  const points: ParetoPoint[] = raw.map((item) => ({
    ...item,
    onFrontier: frontierIds.has(item.id),
    x: logSpan > 1e-9 ? (Math.log10(item.axisPrice) - logMin) / logSpan : 0.5,
    y: Math.max(0, Math.min(1, (item.similarity - minY) / ySpan)),
  }));

  return {
    points,
    frontier: points.filter((point) => point.onFrontier),
    minAxisPrice,
    midAxisPrice,
    maxAxisPrice,
    minY,
    maxY,
    axisCurrency,
    baseCurrency: options.baseCurrency,
    unpricedCount,
  };
}

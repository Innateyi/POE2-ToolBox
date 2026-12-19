/**
 * Effective Cost（落地總成本，ADR-0020 Decision 7）：標價 + Craft Plan 的加工成本，
 * 用於性價比 / 價格排序與 Pareto 圖，讓便宜的半成品和成品公平比較。
 */
import type { CraftPlan } from './craft-types';
import type { CurrencyConverter } from './currency';
import type { FetchedResult } from './run-types';

type PriceOf = (entry: FetchedResult) => number | undefined;

/**
 * Craft Plan 成本換算到價格軸後的結果。`unpriced`：有成本項目換算不了，整份加工成本視為未知
 * （`amount` 為 0，不加部分成本）；排序與 Pareto 圖改以標價定位、只把加工當作決勝（#47）。
 */
export interface CraftCost {
  amount: number;
  unpriced: boolean;
}

const validPrice = (price: number | undefined): number | undefined =>
  price !== undefined && Number.isFinite(price) && price > 0 ? price : undefined;

/**
 * Craft Plan 成本以 `convert` 換算到價格軸。任何一項換算不了（沒有匯率、同幣別價格軸是其他通貨，
 * 或沒有 `convert`）時整份成本視為未知，不回傳低估的部分加總。
 */
export function craftCostIn(
  plan: CraftPlan | undefined,
  convert: CurrencyConverter | undefined,
): CraftCost {
  let amount = 0;
  for (const item of plan?.cost ?? []) {
    const converted = convert ? validPrice(convert(item.currency, item.amount)) : undefined;
    if (converted === undefined) return { amount: 0, unpriced: true };
    amount += converted;
  }
  return { amount, unpriced: false };
}

/** 標價 + 加工成本（成本未知時只有標價）；沒有可換算的標價時回傳 undefined */
export function effectiveCostOf(
  entry: FetchedResult,
  plan: CraftPlan | undefined,
  priceOf: PriceOf,
  convert: CurrencyConverter | undefined,
): number | undefined {
  const listed = validPrice(priceOf(entry));
  if (listed === undefined) return undefined;
  return listed + craftCostIn(plan, convert).amount;
}

/** 是否需要加工（有 Craft Plan 步驟）；直接可用的物品在同分時優先 */
export const needsCraft = (plan: CraftPlan | undefined): boolean => (plan?.steps.length ?? 0) > 0;

/**
 * Effective Cost 與 Similarity 相同時的決勝順位（小者優先）：直接可用 0、已知成本的加工品 1、
 * 成本未知的加工品 2，讓成本未知的加工品永遠不會比同價的直接可用物品便宜。
 */
export function craftTieRank(plan: CraftPlan | undefined, costUnknown: boolean): number {
  if (!needsCraft(plan)) return 0;
  return costUnknown ? 2 : 1;
}

/**
 * 找相似的價格預算上限：金額 + 官方「直購價」篩選的通貨選項。
 *
 * 官方選項的語意（2026-12-01 以 `pnpm poe` 實測國際服 PoE 1）：
 * - `equivalent`（官方 option 為空）：以官方相對基準通貨（PoE 1 混沌石、PoE 2 崇高石）等值計，所有標價都納入。
 * - `chaos_divine` / `exalted_divine`：同樣以基準通貨等值計，但只納入該兩種通貨的標價。
 * - 其他單一通貨：上限以該通貨計，只納入用該通貨標價的商品。
 */
import type { PoeVersion } from '../trade-context';
import type { SimilarSearchDraft } from './types';

export type SimilarBudgetCurrency =
  | 'equivalent'
  | 'chaos_divine'
  | 'exalted_divine'
  | 'chaos'
  | 'exalted'
  | 'divine';

export interface SimilarBudget {
  /** 上限金額（`currency` 為等值或組合時以官方基準通貨計） */
  max: number;
  currency: SimilarBudgetCurrency;
}

/** 面板提供的預算通貨：等值、組合，再加上主要通貨 */
export const SIMILAR_BUDGET_CURRENCIES: Readonly<
  Record<PoeVersion, readonly SimilarBudgetCurrency[]>
> = Object.freeze({
  poe1: ['equivalent', 'chaos_divine', 'chaos', 'divine'],
  poe2: ['equivalent', 'exalted_divine', 'exalted', 'divine', 'chaos'],
});

const BASE_EQUIVALENT: ReadonlySet<SimilarBudgetCurrency> = new Set([
  'equivalent',
  'chaos_divine',
  'exalted_divine',
]);

export function isValidBudget(version: PoeVersion, budget: SimilarBudget): boolean {
  return (
    Number.isFinite(budget.max) &&
    budget.max > 0 &&
    SIMILAR_BUDGET_CURRENCIES[version].includes(budget.currency)
  );
}

/** 草稿上有效的預算；沒有或無效時回傳 undefined */
export function activeBudget(draft: SimilarSearchDraft): SimilarBudget | undefined {
  return draft.budget && isValidBudget(draft.version, draft.budget) ? draft.budget : undefined;
}

/** 官方 `price.option`；等值時不帶 */
export function budgetPriceOption(budget: SimilarBudget): string | undefined {
  return budget.currency === 'equivalent' ? undefined : budget.currency;
}

/**
 * 預算是否以官方基準通貨等值計（等值或組合）；否則上限是單一通貨的數量，
 * 執行流程的價格軸要鎖定成那種通貨，階梯與外掃的價位才跟預算同單位。
 */
export function isBaseEquivalentBudget(budget: SimilarBudget): boolean {
  return BASE_EQUIVALENT.has(budget.currency);
}

/** 單一通貨預算鎖定的同幣別價格軸；等值或組合時回傳 undefined */
export function budgetAxisCurrency(draft: SimilarSearchDraft): string | undefined {
  const budget = activeBudget(draft);
  return budget && !isBaseEquivalentBudget(budget) ? budget.currency : undefined;
}

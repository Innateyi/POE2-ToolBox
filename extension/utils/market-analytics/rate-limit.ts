/**
 * 官方 Trade history 帳號限速（ADR-0025）：`x-rate-limit-account: 5:60:60,10:600:120,15:10800:3600`
 * 是「最多次數:期間秒:懲罰秒」，`x-rate-limit-account-state` 是「已用次數:期間秒:剩餘懲罰秒」。
 * 這份配額與使用者自己瀏覽 history 頁共用，所以自動輪詢要留足夠餘裕。
 */

export interface RateLimitHeaders {
  /** `x-rate-limit-account` */
  readonly account?: string | null;
  /** `x-rate-limit-account-state` */
  readonly accountState?: string | null;
  /** `retry-after`（秒） */
  readonly retryAfter?: string | null;
}

/** 單一規則在觀察當下的狀態，例如「每 60 秒 5 次、已用 2 次」 */
export interface RateLimitRuleState {
  readonly limit: number;
  /** 期間（秒） */
  readonly period: number;
  readonly used: number;
}

export interface AccountRateLimitState {
  /** 最長期間（3 小時）規則剩餘可用次數；無法得知時省略 */
  readonly remaining?: number;
  /** 最長期間規則的上限次數 */
  readonly limit?: number;
  /** 這份狀態最晚何時視為重置（擷取時間 + 最長期間） */
  readonly resetAt?: number;
  /** 官方懲罰（或 429）結束時間 */
  readonly blockedUntil?: number;
  /** 比最長期間短的規則（每分鐘、每 10 分鐘）的已用次數；舊版存下的狀態沒有 */
  readonly rules?: readonly RateLimitRuleState[];
  readonly observedAt: number;
}

/** 送出前每條規則至少要留下的次數：剩下的次數「大於」這個值才送 */
export interface SyncBudget {
  /** 最長期間（3 小時）規則 */
  readonly reserve: number;
  /** 較短期間（每分鐘、每 10 分鐘）的規則 */
  readonly shortReserve: number;
}

/**
 * 自動輪詢：3 小時剩 5 次以下就停，短規則也留 1 次，
 * 不和使用者正在瀏覽的交易紀錄頁搶同一分鐘的額度。
 */
export const AUTO_SYNC_BUDGET: SyncBudget = { reserve: 5, shortReserve: 1 };
/** 手動「立即同步」：每條規則都還有次數就能送 */
export const MANUAL_SYNC_BUDGET: SyncBudget = { reserve: 0, shortReserve: 0 };
/** 429 但沒有 `retry-after` 與懲罰秒數時的保守冷卻 */
const DEFAULT_429_COOLDOWN_MS = 60 * 60 * 1000;

interface Rule {
  readonly first: number;
  readonly period: number;
  readonly third: number;
}

function parseRules(header: string | null | undefined): Rule[] {
  if (!header) return [];
  return header.split(',').flatMap((part) => {
    const [first, period, third] = part.trim().split(':').map(Number);
    if (![first, period, third].every((value) => Number.isFinite(value) && value >= 0)) return [];
    return [{ first, period, third }];
  });
}

/** 從回應標頭與狀態碼推出新的限速狀態；沒有任何可用資訊時回傳 undefined */
export function readAccountRateLimit(
  headers: RateLimitHeaders,
  status: number,
  now: number,
): AccountRateLimitState | undefined {
  const limits = parseRules(headers.account);
  const states = parseRules(headers.accountState);
  let remaining: number | undefined;
  let limit: number | undefined;
  let resetAt: number | undefined;
  let blockedUntil: number | undefined;

  const longest = [...limits].sort((a, b) => b.period - a.period)[0];
  // 最長期間的規則由 remaining／resetAt 表示；這裡只記比它短的規則
  const rules = limits.flatMap((rule) => {
    if (rule === longest) return [];
    const used = states.find((state) => state.period === rule.period)?.first;
    return used === undefined ? [] : [{ limit: rule.first, period: rule.period, used }];
  });
  if (longest) {
    const used = states.find((state) => state.period === longest.period)?.first;
    limit = longest.first;
    if (used !== undefined) remaining = Math.max(0, longest.first - used);
    resetAt = now + longest.period * 1000;
  }
  const penaltySeconds = Math.max(0, ...states.map((state) => state.third));
  if (penaltySeconds > 0) blockedUntil = now + penaltySeconds * 1000;

  if (status === 429) {
    const retryAfter = Number(headers.retryAfter);
    const cooldown =
      Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter * 1000
        : penaltySeconds > 0
          ? penaltySeconds * 1000
          : DEFAULT_429_COOLDOWN_MS;
    blockedUntil = Math.max(blockedUntil ?? 0, now + cooldown);
    // 有 3 小時規則的狀態就照它算：超過的可能只是每分鐘或每 10 分鐘的上限，懲罰結束後 3 小時額度仍可用
  }

  if (remaining === undefined && blockedUntil === undefined && rules.length === 0) return undefined;
  return {
    ...(remaining !== undefined ? { remaining } : {}),
    ...(limit !== undefined ? { limit } : {}),
    ...(resetAt !== undefined ? { resetAt } : {}),
    ...(blockedUntil !== undefined ? { blockedUntil } : {}),
    ...(rules.length > 0 ? { rules } : {}),
    observedAt: now,
  };
}

export type RateLimitDecision =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      /**
       * `locked`：官方懲罰中；`quota`：3 小時額度不夠；
       * `throttled`：每分鐘或每 10 分鐘的上限已滿
       */
      readonly reason: 'locked' | 'quota' | 'throttled';
      /** 預計可以再試的時間 */
      readonly retryAt?: number;
      /** 3 小時規則剩餘次數 */
      readonly remaining?: number;
    };

/**
 * 依目前狀態決定能不能再送一次 history 請求。
 * 只知道觀察當下的已用次數，所以一條規則要等觀察後滿一個期間才視為回補（保守估計）。
 */
export function decideRateLimit(
  state: AccountRateLimitState | undefined,
  now: number,
  budget: SyncBudget,
): RateLimitDecision {
  if (!state) return { allowed: true };
  if (state.blockedUntil !== undefined && state.blockedUntil > now) {
    return { allowed: false, reason: 'locked', retryAt: state.blockedUntil };
  }
  // 超過最長期間後，之前用掉的次數都已經回補
  const expired = state.resetAt !== undefined && state.resetAt <= now;
  if (!expired && state.remaining !== undefined && state.remaining <= budget.reserve) {
    return {
      allowed: false,
      reason: 'quota',
      remaining: state.remaining,
      ...(state.resetAt !== undefined ? { retryAt: state.resetAt } : {}),
    };
  }
  let throttledUntil: number | undefined;
  for (const rule of state.rules ?? []) {
    const until = state.observedAt + rule.period * 1000;
    if (until <= now || rule.limit - rule.used > budget.shortReserve) continue;
    throttledUntil = Math.max(throttledUntil ?? 0, until);
  }
  if (throttledUntil !== undefined) {
    return {
      allowed: false,
      reason: 'throttled',
      retryAt: throttledUntil,
      ...(!expired && state.remaining !== undefined ? { remaining: state.remaining } : {}),
    };
  }
  return { allowed: true };
}

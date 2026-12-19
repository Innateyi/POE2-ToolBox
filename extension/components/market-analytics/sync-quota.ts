/**
 * 標題列的同步額度狀態：把帳號限速狀態整理成使用者看得懂的一種情況。
 * 官方交易紀錄的帳號額度很嚴（每分鐘 5 次、每 10 分鐘 10 次、每 3 小時 15 次，和使用者自己瀏覽交易紀錄頁共用），
 * 所以「被鎖」「額度用完」「短時間上限已滿」「快用完」要分開講，並告訴使用者何時恢復。
 */
import {
  AUTO_SYNC_BUDGET,
  MANUAL_SYNC_BUDGET,
  decideRateLimit,
} from '@/utils/market-analytics/rate-limit';
import type { SaleLedgerStatus } from '@/utils/market-analytics/sale-ledger-coordinator';

export type SyncQuotaView =
  /** 還沒看過官方回應，不知道剩多少 */
  | { readonly kind: 'unknown'; readonly manualAllowed: true }
  /** 官方懲罰或 429 冷卻中，任何請求都會被拒 */
  | { readonly kind: 'locked'; readonly until: number; readonly manualAllowed: false }
  /** 3 小時額度用完 */
  | {
      readonly kind: 'exhausted';
      readonly remaining: number;
      readonly limit: number;
      readonly until?: number;
      readonly manualAllowed: false;
    }
  /** 3 小時還有次數，但每分鐘或每 10 分鐘的上限已滿 */
  | {
      readonly kind: 'throttled';
      readonly until: number;
      readonly remaining?: number;
      readonly limit?: number;
      readonly manualAllowed: false;
    }
  /** 還能手動同步，但已低到自動同步會暫停 */
  | {
      readonly kind: 'low';
      readonly remaining: number;
      readonly limit: number;
      readonly autoPausedUntil?: number;
      readonly manualAllowed: true;
    }
  | {
      readonly kind: 'ok';
      readonly remaining: number;
      readonly limit: number;
      readonly manualAllowed: true;
    };

export function describeSyncQuota(
  status: SaleLedgerStatus | null | undefined,
  now: number,
): SyncQuotaView {
  const state = status?.rateLimit;
  const manual = decideRateLimit(state, now, MANUAL_SYNC_BUDGET);
  if (!manual.allowed && manual.reason === 'locked' && manual.retryAt !== undefined) {
    return { kind: 'locked', until: manual.retryAt, manualAllowed: false };
  }
  const expired = state?.resetAt !== undefined && state.resetAt <= now;
  const known =
    state && !expired && state.remaining !== undefined && state.limit !== undefined
      ? { remaining: state.remaining, limit: state.limit }
      : undefined;
  if (!manual.allowed && manual.reason === 'throttled' && manual.retryAt !== undefined) {
    return { kind: 'throttled', until: manual.retryAt, ...known, manualAllowed: false };
  }
  if (!known) return { kind: 'unknown', manualAllowed: true };
  if (!manual.allowed) {
    return {
      kind: 'exhausted',
      ...known,
      ...(manual.retryAt !== undefined ? { until: manual.retryAt } : {}),
      manualAllowed: false,
    };
  }
  // 自動同步只因短規則暫停時不必提醒：一兩分鐘後就恢復
  const auto = decideRateLimit(state, now, AUTO_SYNC_BUDGET);
  if (!auto.allowed && auto.reason === 'quota') {
    return {
      kind: 'low',
      ...known,
      ...(auto.retryAt !== undefined ? { autoPausedUntil: auto.retryAt } : {}),
      manualAllowed: true,
    };
  }
  return { kind: 'ok', ...known, manualAllowed: true };
}

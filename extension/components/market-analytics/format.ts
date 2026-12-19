import { getActiveUiLocale, t } from '@/utils/i18n';
import { getTradeRealm } from '@/utils/trade-realms';
import { UNIDENTIFIED_ACCOUNT, type SalePartition } from '@/utils/market-analytics/sale-record';
import type { SaleSyncOutcome } from '@/utils/market-analytics/sale-ledger-coordinator';
import { ALL_ACCOUNTS } from './sales-workspace/ledger-picker';
import type { SyncQuotaView } from './sync-quota';

/** divine 等值的數字部分：小額多留小數，大額取整；遠小於 0.01 時顯示 `<0.01` 而不是 0 */
export function formatDivineValue(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  const magnitude = Math.abs(value);
  if (magnitude > 0 && magnitude < 0.01) return `${value < 0 ? '-' : ''}<0.01`;
  const digits = magnitude >= 100 ? 0 : magnitude >= 10 ? 1 : 2;
  return value.toLocaleString(getActiveUiLocale(), {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  });
}

/** 純文字的 divine 等值（提示文字、無障礙標籤用；畫面上用 CurrencyAmount 顯示圖示） */
export function formatDivine(value: number | undefined): string {
  const text = formatDivineValue(value);
  return text === '—' ? text : t('marketAnalytics.unit.divine', { value: text });
}

export function formatAmount(value: number): string {
  return value.toLocaleString(getActiveUiLocale(), { maximumFractionDigits: 2 });
}

export function formatDateTime(epochMs: number): string {
  return new Date(epochMs).toLocaleString(getActiveUiLocale(), {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatTime(epochMs: number): string {
  return new Date(epochMs).toLocaleTimeString(getActiveUiLocale(), {
    hour: '2-digit',
    minute: '2-digit',
  });
}

const MEGABYTE = 1024 * 1024;

/** 容量一律以 MB 顯示（小數兩位）；有資料但不到 0.01 MB 時顯示「< 0.01 MB」，不會看起來像空的 */
export function formatMegabytes(bytes: number): string {
  if (bytes <= 0) return '0 MB';
  const megabytes = bytes / MEGABYTE;
  return megabytes < 0.01 ? '< 0.01 MB' : `${megabytes.toFixed(2)} MB`;
}

export function accountLabel(account: string): string {
  if (account === ALL_ACCOUNTS) return t('marketAnalytics.account.all');
  return account === UNIDENTIFIED_ACCOUNT ? t('marketAnalytics.partition.unidentified') : account;
}

export function sourceLabel(source: Pick<SalePartition, 'gameVersion' | 'realm'>): string {
  return t('marketAnalytics.source.option', {
    version: t(
      source.gameVersion === 'poe2'
        ? 'marketAnalytics.version.poe2'
        : 'marketAnalytics.version.poe1',
    ),
    realm: t(getTradeRealm(source.realm).labelKey),
  });
}

export function describeSyncOutcome(outcome: SaleSyncOutcome): {
  message: string;
  tone: 'success' | 'error' | 'default';
} {
  if (outcome.ok) {
    return {
      message: t('marketAnalytics.sync.result.ok', { count: outcome.inserted }),
      tone: 'success',
    };
  }
  switch (outcome.reason) {
    case 'no-tab':
      return { message: t('marketAnalytics.sync.result.noTab'), tone: 'error' };
    case 'busy':
      return { message: t('marketAnalytics.sync.result.busy'), tone: 'default' };
    case 'locked':
      return {
        message: t('marketAnalytics.sync.result.locked', {
          time: outcome.retryAt ? formatTime(outcome.retryAt) : '—',
        }),
        tone: 'error',
      };
    case 'quota':
      return {
        message: outcome.retryAt
          ? t('marketAnalytics.sync.result.quota', { time: formatTime(outcome.retryAt) })
          : t('marketAnalytics.sync.result.quotaUsedUp'),
        tone: 'error',
      };
    case 'throttled':
      return {
        message: t('marketAnalytics.sync.result.throttled', {
          time: outcome.retryAt ? formatTime(outcome.retryAt) : '—',
        }),
        tone: 'error',
      };
    case 'http':
      return {
        message: t('marketAnalytics.sync.result.http', { status: outcome.status ?? 0 }),
        tone: 'error',
      };
  }
}

/** 標題列的額度狀態文字；也是「立即同步」停用時的說明 */
export function formatSyncQuota(quota: SyncQuotaView): string {
  switch (quota.kind) {
    case 'locked':
      return t('marketAnalytics.sync.locked', { time: formatTime(quota.until) });
    case 'exhausted':
      return quota.until
        ? t('marketAnalytics.sync.exhausted', {
            remaining: quota.remaining,
            limit: quota.limit,
            time: formatTime(quota.until),
          })
        : t('marketAnalytics.sync.quota', { remaining: quota.remaining, limit: quota.limit });
    case 'throttled':
      return quota.remaining !== undefined && quota.limit !== undefined
        ? t('marketAnalytics.sync.throttledWithQuota', {
            remaining: quota.remaining,
            limit: quota.limit,
            time: formatTime(quota.until),
          })
        : t('marketAnalytics.sync.throttled', { time: formatTime(quota.until) });
    case 'low':
      return quota.autoPausedUntil
        ? t('marketAnalytics.sync.low', {
            remaining: quota.remaining,
            limit: quota.limit,
            time: formatTime(quota.autoPausedUntil),
          })
        : t('marketAnalytics.sync.quota', { remaining: quota.remaining, limit: quota.limit });
    case 'ok':
      return t('marketAnalytics.sync.quota', { remaining: quota.remaining, limit: quota.limit });
    default:
      return '';
  }
}

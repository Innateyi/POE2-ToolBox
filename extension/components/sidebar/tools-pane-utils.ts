import type { EconomyRateMetadata } from '@/utils/economy';
import { t } from '@/utils/i18n';

export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 60) return t('tools.time.justNow');
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t('tools.time.minutesAgo', { count: diffMin });
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return t('tools.time.hoursAgo', { count: diffHours });
  const diffDays = Math.floor(diffHours / 24);
  return t('tools.time.daysAgo', { count: diffDays });
}

export function formatFutureRelativeTime(timestamp: number, now = Date.now()): string {
  const diffSec = Math.floor((timestamp - now) / 1000);
  if (diffSec <= 0) return t('tools.time.expiredRefetch');
  if (diffSec < 60) return t('tools.time.lessThanMinuteLater');
  const diffMin = Math.ceil(diffSec / 60);
  if (diffMin < 60) return t('tools.time.minutesLater', { count: diffMin });
  const diffHours = Math.ceil(diffMin / 60);
  if (diffHours < 24) return t('tools.time.hoursLater', { count: diffHours });
  const diffDays = Math.ceil(diffHours / 24);
  return t('tools.time.daysLater', { count: diffDays });
}

const pad = (n: number) => n.toString().padStart(2, '0');

export function formatAbsoluteTime(timestamp: number): string {
  const d = new Date(timestamp);
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatTimeWithOptionalDate(timestamp: number, now = Date.now()): string {
  const d = new Date(timestamp);
  const nowDate = new Date(now);
  const timeStr = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const isSameDay =
    d.getFullYear() === nowDate.getFullYear() &&
    d.getMonth() === nowDate.getMonth() &&
    d.getDate() === nowDate.getDate();
  if (isSameDay) {
    return timeStr;
  }
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${timeStr}`;
}

export function shouldApplyEconomyMetadata(
  current: EconomyRateMetadata,
  incoming: EconomyRateMetadata,
): boolean {
  if (current.hasData && current.updatedAt !== null) {
    if (!incoming.hasData || incoming.updatedAt === null) {
      return false;
    }
    if (incoming.updatedAt < current.updatedAt) {
      return false;
    }
  }
  return true;
}

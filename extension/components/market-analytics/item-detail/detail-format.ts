import { getActiveUiLocale } from '@/utils/i18n';

/** 詞綴數值：最多兩位小數 */
export const formatModValue = (value: number | undefined) =>
  value === undefined
    ? '—'
    : value.toLocaleString(getActiveUiLocale(), { maximumFractionDigits: 2 });

export const formatShortDate = (epochMs: number) =>
  new Date(epochMs).toLocaleDateString(getActiveUiLocale(), { month: '2-digit', day: '2-digit' });

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const DAY_STEPS = [1, 2, 3, 7, 14, 30, 60, 90];
const HOUR_STEPS = [1, 2, 3, 6, 12];

/**
 * 時間軸刻度：跨兩天以上時對齊本地午夜、間隔整數天，標日期；不到兩天時對齊整點、間隔整數小時，標時間，
 * 避免同一天出現好幾個一樣的日期。
 */
export function timeTicks(
  min: number,
  max: number,
  count = 5,
): Array<{ value: number; label: string }> {
  if (!(max > min)) return [{ value: min, label: formatShortDate(min) }];
  const span = max - min;
  if (span >= 2 * DAY_MS) {
    const step = DAY_STEPS.find((days) => span / (days * DAY_MS) <= count) ?? DAY_STEPS.at(-1)!;
    const start = new Date(min);
    start.setHours(0, 0, 0, 0);
    if (start.getTime() < min) start.setDate(start.getDate() + 1);
    const ticks: Array<{ value: number; label: string }> = [];
    for (const day = start; day.getTime() <= max; day.setDate(day.getDate() + step)) {
      ticks.push({ value: day.getTime(), label: formatShortDate(day.getTime()) });
    }
    return ticks;
  }
  const step = HOUR_STEPS.find((hours) => span / (hours * HOUR_MS) <= count) ?? 24;
  const start = new Date(min);
  start.setMinutes(0, 0, 0);
  if (start.getTime() < min) start.setHours(start.getHours() + 1);
  const ticks: Array<{ value: number; label: string }> = [];
  for (const at = start; at.getTime() <= max; at.setHours(at.getHours() + step)) {
    ticks.push({
      value: at.getTime(),
      label: at.toLocaleTimeString(getActiveUiLocale(), { hour: '2-digit', minute: '2-digit' }),
    });
  }
  return ticks;
}

/**
 * 依數值深淺上色（中性石色 → 主色）：最低值保持清晰可讀，高值亮為主色標記；無數值回傳 undefined。
 */
export function sequentialColor(value: number | undefined, min: number, max: number) {
  if (value === undefined) return undefined;
  const ratio = max > min ? (value - min) / (max - min) : 1;
  const share = Math.round(15 + Math.min(1, Math.max(0, ratio)) * 85);
  return `color-mix(in oklab, var(--pxd-o-mark, var(--primary)) ${share}%, var(--pxd-o-muted, var(--muted-foreground)))`;
}

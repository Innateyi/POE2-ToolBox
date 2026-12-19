/**
 * Sale Record 的統計投影（ADR-0025）：估值、KPI、趨勢、營收排行、CSV。純函式，由
 * `SalesAnalyticsWorkspace` 依目前篩選組合呼叫。
 *
 * 換算單位一律是 divine 等值：同一份匯率快照內 `currencyRate / divineRate`，
 * 不同版本、不同來源（poe.ninja 與 CDN 的 primary 可能不同）都能直接相加。
 */
import type { SaleRecord } from '@/utils/market-analytics/sale-record';
import { officialItemId } from './ledger-picker';
import { resolveTradeItemTypeLine, unwrapItemMarkup } from '@/utils/trade-item-mods';
import { saleItemIcon, saleItemRarity, type SaleItemRarity } from '../sale-item-view';

export interface ValuedSale {
  readonly record: SaleRecord;
  /** 以售出時鎖定的匯率換算的 divine 等值；沒有售出時匯率或缺價時省略 */
  readonly value?: number;
}

/**
 * 每筆售出的 divine 等值：只用售出時鎖定的匯率（`record.valuation`）。沒有售出時匯率的紀錄不換算，
 * 只計入實收的各通貨數量，不拿今天的匯率去猜當時值多少。
 */
export function valueSales(records: readonly SaleRecord[]): ValuedSale[] {
  return records.map((record) => {
    const valuation = record.valuation;
    return record.price && valuation?.divineRate
      ? { record, value: (record.price.amount * valuation.currencyRate) / valuation.divineRate }
      : { record };
  });
}

export function median(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

export interface CurrencyTotal {
  readonly currency: string;
  /** 實際收到的數量 */
  readonly amount: number;
  /** 用這種通貨成交的筆數 */
  readonly count: number;
  /** 其中換算得出的 divine 等值合計；整組都換算不了時省略 */
  readonly value?: number;
}

export interface SalesKpis {
  readonly count: number;
  readonly total?: number;
  readonly median?: number;
  readonly average?: number;
  readonly highest?: ValuedSale;
  /** 無法換算、不計入換算合計的筆數 */
  readonly excluded: number;
  /** 實際收到的各通貨合計 */
  readonly perCurrency: readonly CurrencyTotal[];
}

export function computeKpis(sales: readonly ValuedSale[]): SalesKpis {
  const valued = sales.filter(
    (sale): sale is ValuedSale & { value: number } => sale.value !== undefined,
  );
  const values = valued.map((sale) => sale.value);
  const total = values.reduce((sum, value) => sum + value, 0);
  const highest = valued.reduce<ValuedSale | undefined>(
    (best, sale) => (best?.value === undefined || sale.value > best.value ? sale : best),
    undefined,
  );
  return {
    count: sales.length,
    ...(valued.length > 0
      ? { total, median: median(values), average: total / valued.length, highest }
      : {}),
    excluded: sales.length - valued.length,
    perCurrency: sumPerCurrency(sales),
  };
}

/** 實際收到的各通貨合計：換算後價值高的在前，換算不了的依數量排在後面 */
export function sumPerCurrency(sales: readonly ValuedSale[]): CurrencyTotal[] {
  const totals = new Map<
    string,
    { amount: number; count: number; value: number; missing: number }
  >();
  for (const { record, value } of sales) {
    const price = record.price;
    if (!price) continue;
    const total = totals.get(price.currency) ?? { amount: 0, count: 0, value: 0, missing: 0 };
    total.amount += price.amount;
    total.count += 1;
    if (value === undefined) total.missing += 1;
    else total.value += value;
    totals.set(price.currency, total);
  }
  return (
    [...totals.entries()]
      // 有任何一筆換算不了時不給換算值，免得「約多少 div」少算
      .map(([currency, { amount, count, value, missing }]): CurrencyTotal =>
        missing === 0 ? { currency, amount, count, value } : { currency, amount, count },
      )
      .sort(
        (a, b) =>
          (b.value ?? -1) - (a.value ?? -1) ||
          b.amount - a.amount ||
          a.currency.localeCompare(b.currency),
      )
  );
}

export type TrendGranularity = 'day' | 'week';

export interface TrendBucket {
  /** 本地日期 `YYYY-MM-DD`；週為該週週一 */
  readonly key: string;
  readonly count: number;
  readonly revenue: number;
  /** 不計入 revenue 的無法換算筆數 */
  readonly excluded: number;
  /** 這天（週）實際收到的各通貨 */
  readonly perCurrency: readonly CurrencyTotal[];
}

export type DayKeyFn = (epochMs: number) => string;

export const localDayKey: DayKeyFn = (epochMs) => {
  const date = new Date(epochMs);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

/** 日期字串 → 該週週一（ISO 週，週一開始） */
export function weekKeyOf(dayKey: string): string {
  const date = new Date(`${dayKey}T00:00:00Z`);
  const weekday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - weekday);
  return date.toISOString().slice(0, 10);
}

/** 依日或週分組，結果依時間排序並補上中間沒有成交的空白日／週 */
export function computeTrend(
  sales: readonly ValuedSale[],
  granularity: TrendGranularity,
  dayKey: DayKeyFn,
): TrendBucket[] {
  const groups = new Map<string, ValuedSale[]>();
  for (const sale of sales) {
    const day = dayKey(sale.record.soldAt);
    const key = granularity === 'week' ? weekKeyOf(day) : day;
    const group = groups.get(key);
    if (group) group.push(sale);
    else groups.set(key, [sale]);
  }
  const keys = [...groups.keys()].sort();
  if (keys.length === 0) return [];
  const step = granularity === 'week' ? 7 : 1;
  const result: TrendBucket[] = [];
  const cursor = new Date(`${keys[0]}T00:00:00Z`);
  const last = keys[keys.length - 1];
  while (cursor.toISOString().slice(0, 10) <= last) {
    const key = cursor.toISOString().slice(0, 10);
    const group = groups.get(key) ?? [];
    const values = group.flatMap((sale) => (sale.value === undefined ? [] : [sale.value]));
    result.push({
      key,
      count: group.length,
      revenue: values.reduce((sum, value) => sum + value, 0),
      excluded: group.length - values.length,
      perCurrency: sumPerCurrency(group),
    });
    cursor.setUTCDate(cursor.getUTCDate() + step);
  }
  return result;
}

export type TargetKind = 'unique' | 'base';

export interface ComparisonTargetIdentity {
  /** 傳奇 `unique:名稱|底材`；其他 `base:底材` */
  readonly key: string;
  readonly kind: TargetKind;
  readonly name: string;
  readonly baseType: string;
}

const UNIQUE_FRAME_TYPE = 3;

export function isUniqueItem(item: Readonly<Record<string, unknown>>): boolean {
  return item.rarity === 'Unique' || item.frameType === UNIQUE_FRAME_TYPE;
}

export function itemDisplayName(item: Readonly<Record<string, unknown>>): string {
  const name = typeof item.name === 'string' ? unwrapItemMarkup(item.name).trim() : '';
  const typeLine = resolveTradeItemTypeLine(item);
  return name ? `${name} ${typeLine}`.trim() : typeLine;
}

/** 比較對象：傳奇以「名稱 + 底材」分組，其他物品以底材分組 */
export function comparisonTargetOf(
  item: Readonly<Record<string, unknown>>,
): ComparisonTargetIdentity {
  const baseType =
    typeof item.baseType === 'string' && item.baseType
      ? unwrapItemMarkup(item.baseType)
      : resolveTradeItemTypeLine(item);
  if (isUniqueItem(item)) {
    const name = typeof item.name === 'string' ? unwrapItemMarkup(item.name).trim() : '';
    return { key: `unique:${name}|${baseType}`, kind: 'unique', name: name || baseType, baseType };
  }
  return { key: `base:${baseType}`, kind: 'base', name: baseType, baseType };
}

export interface RankingRow extends ComparisonTargetIdentity {
  readonly count: number;
  readonly median?: number;
  readonly revenue: number;
  /** 這組第一件有官方圖的物品圖 */
  readonly icon?: string;
  /** 傳奇或整組同屬固定稀有度（寶石／通貨／命運卡）時的稀有度色票來源 */
  readonly rarity?: SaleItemRarity;
}

const FIXED_BASE_RARITIES: ReadonlySet<SaleItemRarity> = new Set(['gem', 'currency', 'divination']);

export function computeRanking(
  sales: readonly ValuedSale[],
  kind: 'all' | TargetKind,
): RankingRow[] {
  const groups = new Map<
    string,
    {
      identity: ComparisonTargetIdentity;
      values: number[];
      count: number;
      icon?: string;
      /** 追蹤同組是否全為同一種固定稀有度；`null` 表示不適用或混雜 */
      fixedRarity?: SaleItemRarity | null;
    }
  >();
  for (const sale of sales) {
    const identity = comparisonTargetOf(sale.record.item);
    if (kind !== 'all' && identity.kind !== kind) continue;
    const group = groups.get(identity.key) ?? { identity, values: [], count: 0 };
    group.count += 1;
    group.icon ??= saleItemIcon(sale.record.item);
    if (identity.kind === 'unique') {
      group.fixedRarity = 'unique';
    } else if (group.fixedRarity !== null) {
      const rarity = saleItemRarity(sale.record.item);
      if (!FIXED_BASE_RARITIES.has(rarity)) group.fixedRarity = null;
      else if (group.fixedRarity === undefined) group.fixedRarity = rarity;
      else if (group.fixedRarity !== rarity) group.fixedRarity = null;
    }
    if (sale.value !== undefined) group.values.push(sale.value);
    groups.set(identity.key, group);
  }
  return [...groups.values()]
    .map(({ identity, values, count, icon, fixedRarity }) => ({
      ...identity,
      count,
      ...(values.length > 0 ? { median: median(values) } : {}),
      revenue: values.reduce((sum, value) => sum + value, 0),
      ...(icon ? { icon } : {}),
      ...(fixedRarity ? { rarity: fixedRarity } : {}),
    }))
    .sort((a, b) => b.revenue - a.revenue || b.count - a.count || a.name.localeCompare(b.name));
}

const CSV_COLUMNS = [
  'soldAt',
  'league',
  'account',
  'name',
  'baseType',
  'amount',
  'currency',
  'valueDivine',
  'itemId',
  'mods',
] as const;

function csvCell(value: string | number | undefined): string {
  if (value === undefined) return '';
  const text = String(value);
  // 防止試算表把 = + - @ 開頭的內容當成公式執行
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function salesToCsv(
  sales: readonly ValuedSale[],
  modTexts: (record: SaleRecord) => readonly string[],
): string {
  const lines = sales.map(({ record, value }) =>
    [
      new Date(record.soldAt).toISOString(),
      record.league,
      record.account,
      itemDisplayName(record.item),
      comparisonTargetOf(record.item).baseType,
      record.price?.amount,
      record.price?.currency,
      value === undefined ? undefined : Number(value.toFixed(4)),
      officialItemId(record),
      modTexts(record).join(' | '),
    ]
      .map(csvCell)
      .join(','),
  );
  return [CSV_COLUMNS.join(','), ...lines].join('\r\n');
}

/**
 * 單一物品詳細檢視（ADR-0025）：選了某件傳奇或某種底材後，下方工作區只看這件物品的售出。
 *
 * 只呈現售出紀錄本身：售價、售出時間、物品上的詞綴數值，以及依實際數值篩選後的筆數與售價統計。
 * 售出紀錄只有自己賣掉的價格，沒有市場行情、也沒有沒賣掉的物品，所以這裡不推估行情、溢價或詞綴對售價的影響。
 */
import { priceStats, type ModDomain, type PriceStats, type SaleMod } from './mod-comparison';
import type { ValuedSale } from './sales-projections';
import type { SaleRecord } from '@/utils/market-analytics/sale-record';

/** 一條詞綴的數值範圍篩選；兩端都省略表示只要有這條詞綴 */
export interface ModValueFilter {
  readonly min?: number;
  readonly max?: number;
}

export type ModFilters = ReadonlyMap<string, ModValueFilter>;

type ModsOf = (record: SaleRecord) => readonly SaleMod[];

export function matchesModFilters(mods: readonly SaleMod[], filters: ModFilters): boolean {
  for (const [key, { min, max }] of filters) {
    const mod = mods.find((entry) => entry.key === key);
    if (!mod) return false;
    if (min === undefined && max === undefined) continue;
    if (mod.value === undefined) return false;
    if (min !== undefined && mod.value < min) return false;
    if (max !== undefined && mod.value > max) return false;
  }
  return true;
}

export function filterSalesByMods(
  sales: readonly ValuedSale[],
  modsOf: ModsOf,
  filters: ModFilters,
): ValuedSale[] {
  if (filters.size === 0) return [...sales];
  return sales.filter((sale) => matchesModFilters(modsOf(sale.record), filters));
}

export interface ModTierSpan {
  readonly tier: number;
  readonly count: number;
  readonly min: number;
  readonly max: number;
}

/** 一條詞綴在這件物品所有售出裡的概況（篩選面板與表格欄位用） */
export interface ModSummary {
  readonly key: string;
  readonly domain: ModDomain;
  readonly label: string;
  /** 有這條詞綴的售出筆數 */
  readonly count: number;
  /** 其中有數值的筆數 */
  readonly valued: number;
  readonly min?: number;
  readonly max?: number;
  /** 腐化傳奇上 PoB 沒有的固定詞綴（瓦詞） */
  readonly corruption?: true;
  /** 非傳奇的推算階級與各階實際出現的數值範圍（T1 在前） */
  readonly tiers?: readonly ModTierSpan[];
}

export interface DetailPoint {
  readonly itemId: string;
  readonly soldAt: number;
  readonly value?: number;
  /** 符合目前的數值篩選 */
  readonly matches: boolean;
}

export interface ItemDetail {
  readonly all: PriceStats;
  readonly matched: PriceStats;
  /** 依售出時間排序 */
  readonly points: readonly DetailPoint[];
  readonly mods: readonly ModSummary[];
  /** 表格的詞綴欄位（多數售出都有、有數值的詞綴，最多 `MAX_COLUMNS` 欄） */
  readonly columns: readonly string[];
}

const MAX_COLUMNS = 8;
const COLUMN_SHARE = 0.3;

function summarizeMods(sales: readonly ValuedSale[], modsOf: ModsOf): ModSummary[] {
  interface Group {
    mod: SaleMod;
    count: number;
    values: number[];
    corruption: boolean;
    tiers: Map<number, number[]>;
  }
  const groups = new Map<string, Group>();
  for (const sale of sales) {
    for (const mod of modsOf(sale.record)) {
      const group: Group = groups.get(mod.key) ?? {
        mod,
        count: 0,
        values: [],
        corruption: false,
        tiers: new Map(),
      };
      group.count += 1;
      if (mod.corruption) group.corruption = true;
      if (mod.value !== undefined) {
        group.values.push(mod.value);
        if (mod.tier !== undefined)
          group.tiers.set(mod.tier, [...(group.tiers.get(mod.tier) ?? []), mod.value]);
      }
      groups.set(mod.key, group);
    }
  }
  return [...groups.values()]
    .map(({ mod, count, values, corruption, tiers }): ModSummary => ({
      key: mod.key,
      domain: mod.domain,
      label: mod.label,
      count,
      valued: values.length,
      ...(values.length > 0 ? { min: Math.min(...values), max: Math.max(...values) } : {}),
      ...(corruption ? { corruption: true as const } : {}),
      ...(tiers.size > 0
        ? {
            tiers: [...tiers.entries()]
              .sort(([a], [b]) => a - b)
              .map(([tier, list]) => ({
                tier,
                count: list.length,
                min: Math.min(...list),
                max: Math.max(...list),
              })),
          }
        : {}),
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/**
 * 找出在所有售出中完全一致且無數值、非瓦詞的靜態詞綴代碼（例如傳奇的長篇固定效果文字）。
 * 僅當所有出現該詞綴的售出文字完全相同時才判定為靜態，避免誤藏帶多組數字且每筆不同的詞綴。
 */
export function findUniversalStaticModKeys(
  mods: ReadonlyArray<{
    readonly key: string;
    readonly count: number;
    readonly valued: number;
    readonly corruption?: boolean;
  }>,
  rows: ReadonlyArray<{
    readonly mods: ReadonlyArray<{ readonly key: string; readonly text: string }>;
  }>,
  totalSales: number,
): Set<string> {
  if (totalSales <= 1 || rows.length === 0) return new Set();
  const candidates = new Set(
    mods
      .filter((mod) => mod.count >= totalSales && mod.valued === 0 && !mod.corruption)
      .map((mod) => mod.key),
  );
  if (candidates.size === 0) return candidates;

  const seenText = new Map<string, string>();
  for (const row of rows) {
    for (const mod of row.mods) {
      if (!candidates.has(mod.key)) continue;
      const prev = seenText.get(mod.key);
      if (prev === undefined) seenText.set(mod.key, mod.text);
      else if (prev !== mod.text) candidates.delete(mod.key);
    }
  }
  return candidates;
}

/** 一條詞綴的「數值 → 售價」散點（依售出時間排序）：只放有數值、換算得出售價的售出 */
export interface ModPriceSeries {
  readonly points: ReadonlyArray<{ itemId: string; x: number; y: number }>;
}

export function modPriceSeries(
  sales: readonly ValuedSale[],
  modsOf: ModsOf,
  key: string,
): ModPriceSeries {
  const points = [...sales]
    .sort((a, b) => a.record.soldAt - b.record.soldAt)
    .flatMap((sale) => {
      const value = modsOf(sale.record).find((mod) => mod.key === key)?.value;
      return sale.value !== undefined && value !== undefined
        ? [{ itemId: sale.record.itemId, x: value, y: sale.value }]
        : [];
    });
  return { points };
}

/**
 * 組出詳細檢視：`sales` 是這件物品在目前日期範圍的全部售出；
 * 篩選（詞綴數值與 `include`，例如點選的日期）只影響「符合」標記與篩選後統計。
 */
export function buildItemDetail(
  sales: readonly ValuedSale[],
  modsOf: ModsOf,
  filters: ModFilters,
  include: (sale: ValuedSale) => boolean = () => true,
): ItemDetail {
  const matchedSales = filterSalesByMods(sales.filter(include), modsOf, filters);
  const matchedIds = new Set(matchedSales.map((sale) => sale.record.itemId));
  const points = [...sales]
    .sort((a, b) => a.record.soldAt - b.record.soldAt)
    .map((sale): DetailPoint => ({
      itemId: sale.record.itemId,
      soldAt: sale.record.soldAt,
      ...(sale.value !== undefined ? { value: sale.value } : {}),
      matches: matchedIds.has(sale.record.itemId),
    }));
  const mods = summarizeMods(sales, modsOf);
  const columnMin = Math.max(2, Math.ceil(sales.length * COLUMN_SHARE));
  const columns = mods
    .filter((mod) => !mod.corruption && mod.valued >= Math.min(columnMin, sales.length))
    .slice(0, MAX_COLUMNS)
    .map((mod) => mod.key);

  return {
    all: priceStats(sales),
    matched: priceStats(matchedSales),
    points,
    mods,
    columns,
  };
}

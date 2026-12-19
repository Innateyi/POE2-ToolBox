/**
 * 找相似批次的官方欄位本地排序（ADR-0020）：使用者點結果列上的官方排序欄位（`.s[data-field]`）時，
 * 不讓官方重新搜尋，而是用已取得的 `/fetch` 物品 JSON 算出欄位值並在本地排序。
 *
 * 欄位與數值的對應（2026-11-29 讀自官方 trade bundle 並實機驗證）：
 * - `stat.<domain>.<id>`：`item.<domain>Mods[]` 中 `hash` 相同的詞綴；數值取自 `description`，
 *   正負號取自 `mods[].magnitudes`（「29% reduced」的 magnitudes 為負，官方也以負值排序）。
 * - 物品屬性與需求：官方以 `property.type` 查表得到欄位名稱（見 `PROPERTY_TYPE_FIELDS`）。
 * - `ilvl`、`extended.*`（dps、ar…）、`price`、`fee`、`indexed`。
 * 方向規則同官方：同欄位再點一次反向；新欄位時 `price`／`fee` 預設升冪，其餘降冪。沒有值的一律排最後。
 */
import type { FetchedResult } from './run-types';
import { isRecord } from './guards';

export type ResultSortDirection = 'asc' | 'desc';

export interface ResultFieldSort {
  field: string;
  direction: ResultSortDirection;
}

export interface FieldSortOptions {
  /** 把標價換算成同一種通貨；沒有匯率時 `price` 欄位無法比較 */
  priceOf?: (entry: FetchedResult) => number | undefined;
}

/** 官方 ItemProperties 的 `property.type` → 排序欄位對照表（索引即 type） */
const PROPERTY_TYPE_FIELDS: readonly (string | null)[] = [
  null,
  'map_tier',
  'map_iiq',
  'map_iir',
  'map_packsize',
  'gem_level',
  'quality',
  null,
  null,
  'pdamage',
  'edamage',
  'cdamage',
  'crit',
  'aps',
  null,
  'block',
  'ar',
  'ev',
  'es',
  null,
  'gem_level_progress',
  null,
  null,
  null,
  null,
  'spirit',
  null,
  null,
  null,
  null,
  'monster_level',
  'stored_experience',
  'stack_size',
  'durability',
  'area_level',
  'heist_wings',
  'heist_escape_routes',
  'heist_reward_rooms',
  'heist_lockpicking',
  'heist_brute_force',
  'heist_perception',
  'heist_demolition',
  'heist_counter_thaumaturgy',
  'heist_trap_disarmament',
  'heist_agility',
  'heist_deception',
  'heist_engineering',
  'heist_objective_value',
  null,
  null,
  null,
  null,
  null,
  null,
  'ward',
  'adaptation',
  null,
  null,
  'sentinel_durability',
  'sentinel_duration',
  'sentinel_empowerment_limit',
  'sentinel_empowerment',
  'lvl',
  'str',
  'dex',
  'int',
  'map_bonus',
  null,
  'sanctum_resolve',
  'sanctum_inspiration',
  'sanctum_gold',
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  'ilvl',
];

const PROPERTY_LISTS = ['properties', 'additionalProperties', 'requirements'] as const;

const EXTENDED_FIELDS = new Set([
  'dps',
  'pdps',
  'edps',
  'ar',
  'ev',
  'es',
  'ward',
  'base_defence_percentile',
]);

const ASCENDING_BY_DEFAULT = new Set(['price', 'fee']);

const NUMBER_PATTERN = /[+-]?\d+(?:\.\d+)?/g;
const RANGE_PATTERN = /(\d+(?:\.\d+)?)\s*(?:-|to)\s*(\d+(?:\.\d+)?)/i;
/** 詞綴描述裡的關鍵字標記：`[tag|顯示文字]` 或 `[顯示文字]`，tag 可能含數字 */
const KEYWORD_MARKUP = /\[(?:[^\]|]*\|)?([^\]]*)\]/g;

const finite = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** 同官方：同欄位反向；新欄位時價格類升冪，其餘降冪 */
export function nextFieldSortDirection(
  field: string,
  current: ResultFieldSort | undefined,
): ResultSortDirection {
  if (current?.field === field) return current.direction === 'asc' ? 'desc' : 'asc';
  return ASCENDING_BY_DEFAULT.has(field) ? 'asc' : 'desc';
}

/** 一段文字的代表數值：「X to Y」／「X-Y」取平均，否則取第一個數字 */
function numberOfText(text: string): number | undefined {
  const clean = text.replace(KEYWORD_MARKUP, '$1');
  const range = RANGE_PATTERN.exec(clean);
  if (range) return (Number(range[1]) + Number(range[2])) / 2;
  const first = clean.match(NUMBER_PATTERN)?.[0];
  return first === undefined ? undefined : Number(first);
}

/** 詞綴各階範圍都是負值時（reduced／less），官方以負值排序 */
function hasNegativeMagnitude(mod: Record<string, unknown>): boolean {
  if (!Array.isArray(mod.mods)) return false;
  return mod.mods.some(
    (tier) =>
      isRecord(tier) &&
      Array.isArray(tier.magnitudes) &&
      tier.magnitudes.some((magnitude) => {
        if (!isRecord(magnitude)) return false;
        const min = Number(magnitude.min);
        const max = Number(magnitude.max);
        return Number.isFinite(min) && Number.isFinite(max) && min < 0 && max < 0;
      }),
  );
}

function statValue(item: Record<string, unknown>, field: string): number | undefined {
  const domain = field.split('.')[1];
  const mods = domain ? item[`${domain}Mods`] : undefined;
  if (!Array.isArray(mods)) return undefined;
  let total: number | undefined;
  for (const mod of mods) {
    if (!isRecord(mod) || mod.hash !== field) continue;
    // 選項型 stat（`stat_x|選項`）只代表「有這個選項」，數值沒有比較意義
    const raw = field.includes('|')
      ? 1
      : typeof mod.description === 'string'
        ? numberOfText(mod.description)
        : undefined;
    if (raw === undefined) continue;
    const value = hasNegativeMagnitude(mod) ? -Math.abs(raw) : raw;
    total = (total ?? 0) + value;
  }
  return total;
}

function propertyValue(item: Record<string, unknown>, field: string): number | undefined {
  for (const listKey of PROPERTY_LISTS) {
    const list = item[listKey];
    if (!Array.isArray(list)) continue;
    for (const property of list) {
      if (!isRecord(property) || typeof property.type !== 'number') continue;
      if (PROPERTY_TYPE_FIELDS[property.type] !== field || !Array.isArray(property.values)) {
        continue;
      }
      let total: number | undefined;
      for (const pair of property.values) {
        const text = Array.isArray(pair) ? pair[0] : undefined;
        const value = typeof text === 'string' ? numberOfText(text) : finite(text);
        if (value !== undefined) total = (total ?? 0) + value;
      }
      if (total !== undefined) return total;
    }
  }
  return undefined;
}

/** 一筆 `/fetch` 結果在官方排序欄位上的數值；無法取得時回傳 undefined */
export function readSortFieldValue(
  entry: FetchedResult,
  field: string,
  options: FieldSortOptions = {},
): number | undefined {
  const item = isRecord(entry.item) ? entry.item : undefined;
  const listing = isRecord(entry.listing) ? entry.listing : undefined;
  if (field === 'price') return options.priceOf?.(entry);
  if (field === 'fee') return finite(listing?.fee);
  if (field === 'indexed') {
    const time = typeof listing?.indexed === 'string' ? Date.parse(listing.indexed) : NaN;
    return Number.isFinite(time) ? time : undefined;
  }
  if (!item) return undefined;
  if (field.startsWith('stat.')) return statValue(item, field);
  if (field === 'ilvl') return finite(item.ilvl) ?? propertyValue(item, field);
  if (EXTENDED_FIELDS.has(field)) {
    const extended = isRecord(item.extended) ? item.extended : undefined;
    const value = finite(extended?.[field]);
    if (value !== undefined) return value;
  }
  return propertyValue(item, field);
}

/**
 * 依官方欄位排序；沒有值的排最後。同值時依標價由低到高（可換算時），再維持原本順序。
 * 回傳新陣列，不修改輸入。
 */
export function orderByField<T>(
  items: readonly T[],
  entryOf: (item: T) => FetchedResult,
  sort: ResultFieldSort,
  options: FieldSortOptions = {},
): T[] {
  const sign = sort.direction === 'asc' ? 1 : -1;
  const keyed = items.map((item, index) => {
    const entry = entryOf(item);
    return {
      item,
      index,
      value: readSortFieldValue(entry, sort.field, options),
      price: sort.field === 'price' ? undefined : options.priceOf?.(entry),
    };
  });
  keyed.sort((a, b) => {
    if (a.value === undefined || b.value === undefined) {
      if (a.value !== b.value) return a.value === undefined ? 1 : -1;
    } else if (a.value !== b.value) {
      return (a.value - b.value) * sign;
    }
    if (a.price !== undefined && b.price !== undefined && a.price !== b.price) {
      return a.price - b.price;
    }
    if (a.price !== b.price) return a.price === undefined ? 1 : -1;
    return a.index - b.index;
  });
  return keyed.map((entry) => entry.item);
}

/**
 * 每一批實際送出的篩選條件，以及它跟使用者草稿的差異（面板「本批條件」展開區使用）。
 * 從官方查詢 body 抽出，避免 UI 重算一次查詢邏輯；比對結果只描述「這一批放寬、拿掉、新增了什麼」。
 */
import type { DraftStat, PropertyId, SimilarSearchDraft } from './types';

export interface SimilarFilterBound {
  min?: number;
  max?: number;
}

/** 參考詞綴在查詢裡的位置：and＝每條都要達到、count＝至少符合 N 條、weight＝只用來加權排序 */
export type SimilarBatchStatGroup = 'and' | 'count' | 'weight';

export interface SimilarBatchStatFilter {
  id: string;
  group: SimilarBatchStatGroup;
  bound: SimilarFilterBound;
}

export interface SimilarBatchFilters {
  stats: readonly SimilarBatchStatFilter[];
  /** `count` 群組要求至少符合幾條 */
  countMin?: number;
  properties: Readonly<Partial<Record<PropertyId, SimilarFilterBound>>>;
  /** craft 探測要求的空位／工藝詞綴位置 */
  craftAffix?: 'prefix' | 'suffix';
}

const CRAFT_SLOT_ID = /^pseudo\.pseudo_number_of_(?:empty|crafted)_(prefix|suffix)_mods$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function boundFrom(value: unknown): SimilarFilterBound {
  if (!isRecord(value)) return {};
  return {
    ...(typeof value.min === 'number' ? { min: value.min } : {}),
    ...(typeof value.max === 'number' ? { max: value.max } : {}),
  };
}

/** 從官方查詢 body 抽出詞綴、屬性與 craft 位置條件；不認得的群組忽略 */
export function batchFiltersOf(body: Record<string, unknown>): SimilarBatchFilters {
  const query = isRecord(body.query) ? body.query : {};
  const stats: SimilarBatchStatFilter[] = [];
  let countMin: number | undefined;
  let craftAffix: SimilarBatchFilters['craftAffix'];
  for (const group of Array.isArray(query.stats) ? query.stats : []) {
    if (!isRecord(group) || !Array.isArray(group.filters)) continue;
    const type = group.type;
    if (type !== 'and' && type !== 'count' && type !== 'weight') continue;
    for (const filter of group.filters) {
      if (!isRecord(filter) || typeof filter.id !== 'string') continue;
      const slot = CRAFT_SLOT_ID.exec(filter.id);
      if (slot) {
        craftAffix = slot[1] as 'prefix' | 'suffix';
        continue;
      }
      stats.push({ id: filter.id, group: type, bound: boundFrom(filter.value) });
    }
    if (
      type === 'count' &&
      !group.filters.some((filter) => isRecord(filter) && CRAFT_SLOT_ID.test(String(filter.id)))
    ) {
      const min = boundFrom(group.value).min;
      if (min !== undefined) countMin = min;
    }
  }
  const properties: Partial<Record<PropertyId, SimilarFilterBound>> = {};
  const filters = isRecord(query.filters) ? query.filters : {};
  for (const section of ['armour_filters', 'weapon_filters', 'equipment_filters']) {
    const entries = isRecord(filters[section]) ? filters[section].filters : undefined;
    if (!isRecord(entries)) continue;
    for (const [id, value] of Object.entries(entries)) {
      properties[id as PropertyId] = boundFrom(value);
    }
  }
  return {
    stats,
    ...(countMin !== undefined ? { countMin } : {}),
    properties,
    ...(craftAffix ? { craftAffix } : {}),
  };
}

/** 草稿詞綴在嚴格搜尋時的 `{ min, max }`（門檻在它的方向，`limit` 是另一側） */
export function draftStatBound(stat: DraftStat): SimilarFilterBound {
  const upper = stat.value < 0 || (stat.threshold !== undefined && stat.threshold < 0);
  return {
    ...(stat.threshold !== undefined
      ? upper
        ? { max: stat.threshold }
        : { min: stat.threshold }
      : {}),
    ...(stat.limit !== undefined ? (upper ? { min: stat.limit } : { max: stat.limit }) : {}),
  };
}

/**
 * 跟草稿比對的結果：
 * - `same`：條件跟設定一樣；`changed`：還是每條都要達到，但數值不同；
 * - `relaxed`：改成「至少符合 N 條」的放寬群組；`weighted`：只用來加權排序；
 * - `dropped`：這一批沒帶這條（複雜度上限或 craft 探測拿掉）。
 */
export type SimilarBatchFilterStatus = 'same' | 'changed' | 'relaxed' | 'weighted' | 'dropped';

export interface SimilarBatchFilterRow {
  kind: 'stat' | 'property';
  /** 詞綴鍵或屬性代碼 */
  key: string;
  status: SimilarBatchFilterStatus;
  draft: SimilarFilterBound;
  batch?: SimilarFilterBound;
}

const sameBound = (left: SimilarFilterBound, right: SimilarFilterBound): boolean =>
  left.min === right.min && left.max === right.max;

function statRow(stat: DraftStat, filters: SimilarBatchFilters): SimilarBatchFilterRow {
  const draft = draftStatBound(stat);
  const matches = filters.stats.filter((filter) => filter.id === stat.id);
  const strict = matches.find((filter) => filter.group === 'and');
  const counted = matches.find((filter) => filter.group === 'count');
  const weighted = matches.find((filter) => filter.group === 'weight');
  if (strict) {
    return {
      kind: 'stat',
      key: stat.key,
      status: sameBound(strict.bound, draft) ? 'same' : 'changed',
      draft,
      batch: strict.bound,
    };
  }
  if (counted) {
    // 「至少 N 條」的 N 等於群組條數、數值也沒變時，實際上跟設定一樣（只剩一條詞綴的深入批次）
    const countedTotal = filters.stats.filter((filter) => filter.group === 'count').length;
    const everyRequired = filters.countMin !== undefined && filters.countMin >= countedTotal;
    return {
      kind: 'stat',
      key: stat.key,
      status: everyRequired && sameBound(counted.bound, draft) ? 'same' : 'relaxed',
      draft,
      batch: counted.bound,
    };
  }
  if (weighted) return { kind: 'stat', key: stat.key, status: 'weighted', draft, batch: {} };
  return { kind: 'stat', key: stat.key, status: 'dropped', draft };
}

/** 依草稿順序列出每條帶入的詞綴與啟用的屬性在這一批的狀態 */
export function batchFilterRows(
  draft: SimilarSearchDraft,
  filters: SimilarBatchFilters,
): SimilarBatchFilterRow[] {
  const stats = draft.stats
    .filter((stat) => stat.role !== 'ignored')
    .map((stat) => statRow(stat, filters));
  const properties = draft.properties
    .filter((property) => property.enabled)
    .map((property): SimilarBatchFilterRow => {
      const draftBound: SimilarFilterBound = {
        ...(property.threshold !== undefined ? { min: property.threshold } : {}),
        ...(property.limit !== undefined ? { max: property.limit } : {}),
      };
      const batch = filters.properties[property.id];
      if (!batch)
        return { kind: 'property', key: property.id, status: 'dropped', draft: draftBound };
      return {
        kind: 'property',
        key: property.id,
        status: sameBound(batch, draftBound) ? 'same' : 'changed',
        draft: draftBound,
        batch,
      };
    });
  return [...stats, ...properties];
}

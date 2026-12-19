/**
 * Filter Shortcut 欄位目錄（Field Catalog）：
 * - 優先由官方頁面 `static_.propertyFilters`（經 `poexd-live-trade-data` 傳入）解析所有非詞綴欄位與型別
 *   （numeric / option / boolean）。
 * - 排除所有詞綴群組、pseudo 偽屬性、`price` 與 `account`（賣家帳號）。
 * - 頁面資料尚未到達時（例如剛開啟設定分頁或測試環境），退回內建預設欄位清單，確保設定介面與內建快捷項可用。
 * - 所有顯示標籤一律委派給 `utils/trade-label-resolver.ts`，完整跟隨 Display Locale 與 Market Translation。
 */
import { shallowRef } from 'vue';
import type { PoeVersion } from './trade-context';
import {
  resolveFilterOptionLabel,
  translateFilterGroup,
  translateFilterKey,
} from './trade-label-resolver';

export type FilterFieldKind = 'numeric' | 'option' | 'boolean';

export interface FilterCatalogField {
  readonly group: string;
  readonly field: string;
  readonly kind: FilterFieldKind;
  /** option / boolean 欄位的官方選項 id 順序 */
  readonly options?: readonly string[];
}

export interface FilterCatalogGroup {
  readonly id: string;
  readonly fields: readonly FilterCatalogField[];
}

export interface FilterShortcutCatalog {
  readonly source: 'live' | 'fallback';
  readonly groups: readonly FilterCatalogGroup[];
  readonly byKey: ReadonlyMap<string, FilterCatalogField>;
}

const EXCLUDED_GROUPS = new Set(['stats', 'pseudo', 'status_filters']);
const EXCLUDED_FIELDS = new Set(['price', 'account']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function catalogFieldKey(group: string, field: string): string {
  return `${group}.${field}`;
}

function classifyFilterKind(rawOption: unknown): {
  kind: FilterFieldKind;
  options?: readonly string[];
} {
  if (!isRecord(rawOption) || !Array.isArray(rawOption.options)) {
    return { kind: 'numeric' };
  }
  const ids: string[] = [];
  for (const entry of rawOption.options) {
    if (!isRecord(entry)) continue;
    if (entry.id === null || entry.id === undefined) continue;
    if (typeof entry.id === 'string' || typeof entry.id === 'number') {
      const id = String(entry.id);
      if (id && !ids.includes(id)) ids.push(id);
    }
  }
  if (ids.length === 0) return { kind: 'numeric' };
  const isYesNo =
    ids.length === 2 &&
    ((ids[0] === 'true' && ids[1] === 'false') || (ids[0] === 'false' && ids[1] === 'true'));
  if (isYesNo) {
    return { kind: 'boolean', options: ['true', 'false'] };
  }
  return { kind: 'option', options: ids };
}

/**
 * 解析官方 `static_.propertyFilters` 為非詞綴欄位目錄；格式無效或無有效欄位時回傳 null。
 */
export function parsePropertyFilterCatalog(raw: unknown): FilterShortcutCatalog | null {
  if (!Array.isArray(raw)) return null;
  const groups: FilterCatalogGroup[] = [];
  const byKey = new Map<string, FilterCatalogField>();

  for (const rawGroup of raw) {
    if (!isRecord(rawGroup) || typeof rawGroup.id !== 'string' || !rawGroup.id) continue;
    const groupId = rawGroup.id;
    if (EXCLUDED_GROUPS.has(groupId) || groupId.startsWith('stat')) continue;
    if (!Array.isArray(rawGroup.filters)) continue;

    const fields: FilterCatalogField[] = [];
    for (const rawFilter of rawGroup.filters) {
      if (!isRecord(rawFilter) || typeof rawFilter.id !== 'string' || !rawFilter.id) continue;
      const fieldId = rawFilter.id;
      if (EXCLUDED_FIELDS.has(fieldId)) continue;
      const { kind, options } = classifyFilterKind(rawFilter.option);
      const entry: FilterCatalogField = options
        ? { group: groupId, field: fieldId, kind, options }
        : { group: groupId, field: fieldId, kind };
      fields.push(entry);
      byKey.set(catalogFieldKey(groupId, fieldId), entry);
    }

    if (fields.length > 0) {
      groups.push({ id: groupId, fields });
    }
  }

  if (groups.length === 0) return null;
  return { source: 'live', groups, byKey };
}

function buildCatalog(
  source: 'live' | 'fallback',
  groups: readonly FilterCatalogGroup[],
): FilterShortcutCatalog {
  const byKey = new Map<string, FilterCatalogField>();
  for (const group of groups) {
    for (const field of group.fields) {
      byKey.set(catalogFieldKey(group.id, field.field), field);
    }
  }
  return { source, groups, byKey };
}

const FALLBACK_CATALOG_POE1 = buildCatalog('fallback', [
  {
    id: 'type_filters',
    fields: [
      {
        group: 'type_filters',
        field: 'rarity',
        kind: 'option',
        options: ['normal', 'magic', 'rare', 'unique', 'nonunique'],
      },
      { group: 'type_filters', field: 'category', kind: 'option', options: [] },
    ],
  },
  {
    id: 'misc_filters',
    fields: [
      { group: 'misc_filters', field: 'ilvl', kind: 'numeric' },
      { group: 'misc_filters', field: 'quality', kind: 'numeric' },
      { group: 'misc_filters', field: 'gem_level', kind: 'numeric' },
      { group: 'misc_filters', field: 'corrupted', kind: 'boolean', options: ['true', 'false'] },
      { group: 'misc_filters', field: 'crafted', kind: 'boolean', options: ['true', 'false'] },
      { group: 'misc_filters', field: 'mirrored', kind: 'boolean', options: ['true', 'false'] },
      { group: 'misc_filters', field: 'identified', kind: 'boolean', options: ['true', 'false'] },
      {
        group: 'misc_filters',
        field: 'fractured_item',
        kind: 'boolean',
        options: ['true', 'false'],
      },
      {
        group: 'misc_filters',
        field: 'synthesised_item',
        kind: 'boolean',
        options: ['true', 'false'],
      },
    ],
  },
  {
    id: 'socket_filters',
    fields: [
      { group: 'socket_filters', field: 'sockets', kind: 'numeric' },
      { group: 'socket_filters', field: 'links', kind: 'numeric' },
    ],
  },
  {
    id: 'req_filters',
    fields: [
      { group: 'req_filters', field: 'lvl', kind: 'numeric' },
      { group: 'req_filters', field: 'str', kind: 'numeric' },
      { group: 'req_filters', field: 'dex', kind: 'numeric' },
      { group: 'req_filters', field: 'int', kind: 'numeric' },
    ],
  },
]);

const FALLBACK_CATALOG_POE2 = buildCatalog('fallback', [
  {
    id: 'type_filters',
    fields: [
      {
        group: 'type_filters',
        field: 'rarity',
        kind: 'option',
        options: ['normal', 'magic', 'rare', 'unique', 'nonunique'],
      },
      { group: 'type_filters', field: 'category', kind: 'option', options: [] },
      { group: 'type_filters', field: 'ilvl', kind: 'numeric' },
      { group: 'type_filters', field: 'quality', kind: 'numeric' },
    ],
  },
  {
    id: 'misc_filters',
    fields: [
      { group: 'misc_filters', field: 'gem_level', kind: 'numeric' },
      { group: 'misc_filters', field: 'corrupted', kind: 'boolean', options: ['true', 'false'] },
      { group: 'misc_filters', field: 'crafted', kind: 'boolean', options: ['true', 'false'] },
      { group: 'misc_filters', field: 'desecrated', kind: 'boolean', options: ['true', 'false'] },
      { group: 'misc_filters', field: 'mirrored', kind: 'boolean', options: ['true', 'false'] },
      { group: 'misc_filters', field: 'identified', kind: 'boolean', options: ['true', 'false'] },
      {
        group: 'misc_filters',
        field: 'fractured_item',
        kind: 'boolean',
        options: ['true', 'false'],
      },
    ],
  },
  {
    id: 'req_filters',
    fields: [
      { group: 'req_filters', field: 'lvl', kind: 'numeric' },
      { group: 'req_filters', field: 'str', kind: 'numeric' },
      { group: 'req_filters', field: 'dex', kind: 'numeric' },
      { group: 'req_filters', field: 'int', kind: 'numeric' },
    ],
  },
]);

const liveCatalogs = shallowRef<Partial<Record<PoeVersion, FilterShortcutCatalog>>>({});

export function setLivePropertyFilterCatalog(
  version: PoeVersion,
  rawPropertyFilters: unknown,
): boolean {
  const parsed = parsePropertyFilterCatalog(rawPropertyFilters);
  if (!parsed) return false;
  liveCatalogs.value = { ...liveCatalogs.value, [version]: parsed };
  return true;
}

export function getFilterShortcutCatalog(version: PoeVersion): FilterShortcutCatalog {
  return (
    liveCatalogs.value[version] ??
    (version === 'poe2' ? FALLBACK_CATALOG_POE2 : FALLBACK_CATALOG_POE1)
  );
}

export function resetLivePropertyFilterCatalogForTests(): void {
  liveCatalogs.value = {};
}

export function getCatalogGroupLabel(groupId: string, version: PoeVersion): string {
  return translateFilterGroup(groupId, version);
}

export function getCatalogFieldLabel(fieldId: string, version: PoeVersion): string {
  return translateFilterKey(fieldId, version);
}

export function getCatalogOptionLabel(
  optionId: string,
  fieldId: string,
  version: PoeVersion,
): string {
  return resolveFilterOptionLabel(optionId, fieldId, version);
}

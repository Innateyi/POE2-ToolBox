/**
 * Filter Shortcut（快捷篩選）純領域模型。見 GLOSSARY.md 與 issue #80。
 *
 * 負責：
 * - 快捷項定義型別與穩定鍵（`group.field`，單一欄位對應單一快捷鍵）
 * - 數值欄位統一以 `{ min?, max? }` 讀寫，並支援選填一鍵預設（`defaultMin` / `defaultMax`）
 * - 數值範圍展開（含小數精度修正、60 筆上限、無效間隔／邊界拒絕）
 * - 衝突規則檢查（同一 `group + field` 不可重複）
 * - 徽章文字格式化（`80+`、`≤70`、`20`、`75–82`、大數值縮寫、過長選項截斷）
 * - 各遊戲版本內建預設清單與 Preference 結構驗證
 */
import type { FilterFieldKind } from './filter-shortcut-catalog';
import type { PoeVersion } from './trade-context';

/** 快捷篩選列在搜尋面板中的停靠位置：上方（搜尋名稱列之下）或下方（搜尋控制列之上） */
export const FILTER_SHORTCUTS_POSITIONS = ['top', 'bottom'] as const;
export type FilterShortcutsPosition = (typeof FILTER_SHORTCUTS_POSITIONS)[number];

/**
 * 固定顯示時橫條要貼住的畫面邊緣：停在上方就貼頂端、停在下方就貼底端；未開啟固定時為 null。
 * 雙欄版面的橫條本來就在不捲動的左欄外框裡，貼邊不會有作用。
 */
export function resolveFilterShortcutStickyEdge(
  position: FilterShortcutsPosition,
  sticky: boolean,
): FilterShortcutsPosition | null {
  return sticky ? position : null;
}

export interface FilterShortcutRange {
  from: number;
  to: number;
  step: number;
}

export interface FilterShortcutNumericValue {
  min?: number;
  max?: number;
}

export type FilterShortcutValues = FilterShortcutRange | number[] | string[];

/** 單一 Shortcut 寫入欄位的值：數值欄位為 `{ min?, max? }`，選項／布林欄位為選項 id */
export type FilterShortcutValue = FilterShortcutNumericValue | string;

export interface FilterShortcutDefinition {
  /** 官方篩選群組 id（例如 `misc_filters`） */
  group: string;
  /** 官方非詞綴欄位 id（例如 `quality`） */
  field: string;
  /** 數值範圍、自訂數字清單或保留的官方選項 id 順序 */
  values?: FilterShortcutValues;
  /** 數值欄位專用（選填）：一鍵點擊直接套用的預設最小值 */
  defaultMin?: number;
  /** 數值欄位專用（選填）：一鍵點擊直接套用的預設最大值 */
  defaultMax?: number;
  /** 選項／布林欄位專用（選填）：一鍵點擊直接套用的預設選項 id；布林設為 `null` 代表點擊改為展開選單 */
  defaultOption?: string | null;
  /** 使用者自訂簡稱（無圖示時顯示於按鈕上） */
  shortName?: string;
  /** 圖示 id；`null` 代表刻意不顯示圖示；省略代表依預設解析順序決定 */
  icon?: string | null;
}

export const FILTER_SHORTCUT_MAX_RANGE_VALUES = 60;
export const FILTER_SHORTCUT_MAX_SHORT_NAME_LENGTH = 24;
export const FILTER_SHORTCUT_MAX_ICON_ID_LENGTH = 100;
/** 有圖示的快捷鍵在此字數以內（如 `是`、`否`、`80+`、`20+`）改以右下角微角標呈現，避免撐開橫條 */
export const FILTER_SHORTCUT_CORNER_BADGE_MAX_CHARS = 3;
const BADGE_OPTION_MAX_CHARS = 10;

export type FilterShortcutRangeResult =
  | { ok: true; values: number[] }
  | { ok: false; code: 'non-finite' | 'non-positive-step' | 'invalid-bounds' }
  | { ok: false; code: 'too-many-values'; count: number; max: number };

export type FilterShortcutConflictCode = 'duplicate-field';

export function filterShortcutKey(def: Pick<FilterShortcutDefinition, 'group' | 'field'>): string {
  return `${def.group}.${def.field}`;
}

export function isFilterShortcutRange(value: unknown): value is FilterShortcutRange {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.from === 'number' &&
    typeof record.to === 'number' &&
    typeof record.step === 'number'
  );
}

export function isFilterShortcutNumericValue(value: unknown): value is FilterShortcutNumericValue {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const hasMin = typeof record.min === 'number' && Number.isFinite(record.min);
  const hasMax = typeof record.max === 'number' && Number.isFinite(record.max);
  return hasMin || hasMax;
}

export function getShortcutDefaultNumericValue(
  def: Pick<FilterShortcutDefinition, 'defaultMin' | 'defaultMax'>,
): FilterShortcutNumericValue | null {
  const min =
    typeof def.defaultMin === 'number' && Number.isFinite(def.defaultMin)
      ? def.defaultMin
      : undefined;
  const max =
    typeof def.defaultMax === 'number' && Number.isFinite(def.defaultMax)
      ? def.defaultMax
      : undefined;
  if (min === undefined && max === undefined) return null;
  return {
    ...(min !== undefined ? { min } : {}),
    ...(max !== undefined ? { max } : {}),
  };
}

/**
 * 決定 Shortcut 的欄位種類：優先採用官方欄位目錄；目錄沒有此欄位時（換版本或資料未到），
 * 有數值預設或範圍就視為數值欄位，否則視為選項欄位。
 */
export function resolveFilterShortcutKind(
  def: Pick<FilterShortcutDefinition, 'defaultMin' | 'defaultMax' | 'values'>,
  catalogKind: FilterFieldKind | undefined,
): FilterFieldKind {
  if (catalogKind) return catalogKind;
  const looksNumeric =
    def.defaultMin !== undefined ||
    def.defaultMax !== undefined ||
    isFilterShortcutRange(def.values);
  return looksNumeric ? 'numeric' : 'option';
}

/**
 * Shortcut 沒有 Remembered Value 時按下要直接寫入的預設值；`null` 代表改為展開選單。
 * 布林欄位未設定時預設為「是」，設為 `null` 時展開選單。
 */
export function getShortcutDefaultValue(
  def: Pick<FilterShortcutDefinition, 'defaultMin' | 'defaultMax' | 'defaultOption'>,
  kind: FilterFieldKind,
): FilterShortcutValue | null {
  if (kind === 'numeric') return getShortcutDefaultNumericValue(def);
  if (kind === 'boolean') {
    if (def.defaultOption === null) return null;
    return def.defaultOption === 'false' ? 'false' : 'true';
  }
  return typeof def.defaultOption === 'string' && def.defaultOption.trim()
    ? def.defaultOption
    : null;
}

function decimalPlaces(value: number): number {
  const text = String(value);
  if (text.includes('e-') || text.includes('E-')) {
    const [, exp] = text.split(/[eE]-/);
    return Number(exp) || 0;
  }
  const dot = text.indexOf('.');
  return dot === -1 ? 0 : text.length - dot - 1;
}

function roundToDecimals(value: number, decimals: number): number {
  if (decimals <= 0) return Math.round(value);
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

/** 展開數值範圍（含小數精度正規化與 60 筆上限檢查）。 */
export function expandNumericRange(range: FilterShortcutRange): FilterShortcutRangeResult {
  const { from, to, step } = range;
  if (!Number.isFinite(from) || !Number.isFinite(to) || !Number.isFinite(step)) {
    return { ok: false, code: 'non-finite' };
  }
  if (step <= 0) {
    return { ok: false, code: 'non-positive-step' };
  }
  if (from > to) {
    return { ok: false, code: 'invalid-bounds' };
  }

  const decimals = Math.max(decimalPlaces(from), decimalPlaces(to), decimalPlaces(step));
  const epsilon = step * 1e-9;
  const count = Math.floor((to - from + epsilon) / step) + 1;
  if (count > FILTER_SHORTCUT_MAX_RANGE_VALUES) {
    return {
      ok: false,
      code: 'too-many-values',
      count,
      max: FILTER_SHORTCUT_MAX_RANGE_VALUES,
    };
  }

  const values: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const next = roundToDecimals(from + i * step, decimals);
    if (next <= to + epsilon) {
      values.push(Object.is(next, -0) ? 0 : next);
    }
  }
  return { ok: true, values };
}

/** 檢查候選快捷項與現有清單是否重複（單一欄位對應單一快捷鍵）。 */
export function checkShortcutConflict(
  existing: readonly FilterShortcutDefinition[],
  candidate: Pick<FilterShortcutDefinition, 'group' | 'field'>,
  ignoreIndex?: number,
): FilterShortcutConflictCode | null {
  for (let i = 0; i < existing.length; i += 1) {
    if (i === ignoreIndex) continue;
    const item = existing[i];
    if (item.group === candidate.group && item.field === candidate.field) {
      return 'duplicate-field';
    }
  }
  return null;
}

/** 格式化緊湊數字（例：1200 → `1.2k`、1500000 → `1.5M`）。 */
export function formatCompactNumber(value: number): string {
  const abs = Math.abs(value);
  const trimZero = (text: string) => text.replace(/\.0$/, '');
  if (abs >= 1_000_000) return `${trimZero((value / 1_000_000).toFixed(1))}M`;
  if (abs >= 1_000) return `${trimZero((value / 1_000).toFixed(1))}k`;
  return String(value);
}

export type FormatShortcutBadgeInput =
  | { kind: 'numeric'; value: FilterShortcutNumericValue }
  | { kind: 'boolean'; value: 'true' | 'false'; yesLabel: string; noLabel: string }
  | { kind: 'option'; value: string; optionLabel: string };

/** 格式化快捷按鈕上的精簡數值讀數（完整說明顯示於 tooltip）。 */
export function formatShortcutBadge(input: FormatShortcutBadgeInput): string {
  if (input.kind === 'numeric') {
    const { min, max } = input.value;
    const hasMin = typeof min === 'number' && Number.isFinite(min);
    const hasMax = typeof max === 'number' && Number.isFinite(max);
    if (hasMin && hasMax) {
      if (min === max) return formatCompactNumber(min);
      return `${formatCompactNumber(min)}–${formatCompactNumber(max)}`;
    }
    if (hasMin) return `${formatCompactNumber(min)}+`;
    if (hasMax) return `≤${formatCompactNumber(max)}`;
    return '';
  }
  if (input.kind === 'boolean') {
    return input.value === 'true' ? input.yesLabel : input.noLabel;
  }
  const label = input.optionLabel.trim() || input.value;
  if (label.length <= BADGE_OPTION_MAX_CHARS) return label;
  return `${label.slice(0, BADGE_OPTION_MAX_CHARS - 1)}…`;
}

export const DEFAULT_FILTER_SHORTCUTS_POE2: readonly FilterShortcutDefinition[] = Object.freeze([
  Object.freeze({ group: 'type_filters', field: 'rarity', defaultOption: 'nonunique' }),
  Object.freeze({
    group: 'type_filters',
    field: 'ilvl',
    defaultMin: 80,
    values: Object.freeze({ from: 75, to: 82, step: 1 }),
  }),
  Object.freeze({
    group: 'type_filters',
    field: 'quality',
    defaultMin: 20,
    values: Object.freeze({ from: 1, to: 20, step: 1 }),
  }),
  Object.freeze({ group: 'misc_filters', field: 'corrupted', defaultOption: 'false' }),
  Object.freeze({ group: 'misc_filters', field: 'fractured_item', defaultOption: 'false' }),
  Object.freeze({ group: 'misc_filters', field: 'identified', defaultOption: 'false' }),
  Object.freeze({ group: 'misc_filters', field: 'desecrated', defaultOption: 'false' }),
  Object.freeze({ group: 'misc_filters', field: 'crafted', defaultOption: 'false' }),
]);

export const DEFAULT_FILTER_SHORTCUTS_POE1: readonly FilterShortcutDefinition[] = Object.freeze([
  Object.freeze({ group: 'type_filters', field: 'rarity', defaultOption: 'nonunique' }),
  Object.freeze({
    group: 'misc_filters',
    field: 'ilvl',
    defaultMin: 84,
    values: Object.freeze({ from: 75, to: 86, step: 1 }),
  }),
  Object.freeze({
    group: 'misc_filters',
    field: 'quality',
    defaultMin: 20,
    values: Object.freeze({ from: 1, to: 20, step: 1 }),
  }),
  Object.freeze({
    group: 'socket_filters',
    field: 'links',
    defaultMin: 6,
    values: Object.freeze({ from: 1, to: 6, step: 1 }),
  }),
  Object.freeze({ group: 'misc_filters', field: 'corrupted', defaultOption: 'false' }),
  Object.freeze({ group: 'misc_filters', field: 'fractured_item', defaultOption: 'false' }),
  Object.freeze({ group: 'misc_filters', field: 'identified', defaultOption: 'false' }),
  Object.freeze({ group: 'misc_filters', field: 'crafted', defaultOption: 'false' }),
]);

interface NumericFieldPreset {
  readonly values: FilterShortcutRange;
  readonly defaultMin?: number;
  readonly defaultMax?: number;
}

/** 從欄位目錄新增數值 Shortcut 時的起始範圍與一鍵預設 */
const NUMERIC_FIELD_PRESETS: Readonly<Record<string, NumericFieldPreset>> = Object.freeze({
  ilvl: { values: { from: 75, to: 86, step: 1 }, defaultMin: 80 },
  quality: { values: { from: 1, to: 20, step: 1 }, defaultMin: 20 },
  gem_level: { values: { from: 1, to: 21, step: 1 }, defaultMin: 20, defaultMax: 20 },
  lvl: { values: { from: 10, to: 90, step: 10 }, defaultMax: 80 },
  map_tier: { values: { from: 1, to: 16, step: 1 }, defaultMin: 15 },
  waystone_tier: { values: { from: 1, to: 16, step: 1 }, defaultMin: 15 },
  rune_sockets: { values: { from: 1, to: 3, step: 1 }, defaultMin: 2 },
  total_augment_sockets: { values: { from: 1, to: 3, step: 1 }, defaultMin: 2 },
  links: { values: { from: 1, to: 6, step: 1 }, defaultMin: 6 },
  sockets: { values: { from: 1, to: 6, step: 1 } },
  gem_sockets: { values: { from: 2, to: 5, step: 1 }, defaultMin: 4 },
});

const FALLBACK_NUMERIC_PRESET: NumericFieldPreset = { values: { from: 1, to: 20, step: 1 } };

/** 建立從欄位目錄新增的 Shortcut 定義（數值欄位帶起始範圍，其餘只帶欄位）。 */
export function createFilterShortcutForField(field: {
  group: string;
  field: string;
  kind: FilterFieldKind;
}): FilterShortcutDefinition {
  if (field.kind !== 'numeric') return { group: field.group, field: field.field };
  const preset = NUMERIC_FIELD_PRESETS[field.field] ?? FALLBACK_NUMERIC_PRESET;
  return {
    group: field.group,
    field: field.field,
    values: { ...preset.values },
    ...(preset.defaultMin !== undefined ? { defaultMin: preset.defaultMin } : {}),
    ...(preset.defaultMax !== undefined ? { defaultMax: preset.defaultMax } : {}),
  };
}

function cloneShortcutValues(values: FilterShortcutValues): FilterShortcutValues {
  if (!Array.isArray(values)) return { ...values };
  return [...values] as number[] | string[];
}

export function getDefaultFilterShortcuts(version: PoeVersion): FilterShortcutDefinition[] {
  const source = version === 'poe2' ? DEFAULT_FILTER_SHORTCUTS_POE2 : DEFAULT_FILTER_SHORTCUTS_POE1;
  return source.map((item) => ({
    ...item,
    ...(item.values ? { values: cloneShortcutValues(item.values) } : {}),
  }));
}

/** 去除舊版 `bound` 欄位並以 `group.field` 去重，供讀取舊版已存資料時無縫相容。 */
export function normalizeFilterShortcutList(
  list: readonly FilterShortcutDefinition[],
): FilterShortcutDefinition[] {
  const seen = new Set<string>();
  const result: FilterShortcutDefinition[] = [];
  for (const item of list) {
    const key = filterShortcutKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      group: item.group,
      field: item.field,
      ...(item.values !== undefined ? { values: cloneShortcutValues(item.values) } : {}),
      ...(item.defaultMin !== undefined ? { defaultMin: item.defaultMin } : {}),
      ...(item.defaultMax !== undefined ? { defaultMax: item.defaultMax } : {}),
      ...(item.defaultOption !== undefined ? { defaultOption: item.defaultOption } : {}),
      ...(item.shortName !== undefined ? { shortName: item.shortName } : {}),
      ...(item.icon !== undefined ? { icon: item.icon } : {}),
    });
  }
  return result;
}

function isValidValues(value: unknown): value is FilterShortcutValues {
  if (isFilterShortcutRange(value)) {
    return expandNumericRange(value).ok;
  }
  if (Array.isArray(value)) {
    if (value.length > FILTER_SHORTCUT_MAX_RANGE_VALUES) return false;
    const allNumbers = value.every((v) => typeof v === 'number' && Number.isFinite(v));
    if (allNumbers) return true;
    const allStrings = value.every((v) => typeof v === 'string' && v.length > 0 && v.length <= 120);
    return allStrings;
  }
  return false;
}

export function isValidFilterShortcutDefinition(value: unknown): value is FilterShortcutDefinition {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (
    typeof record.group !== 'string' ||
    !record.group.trim() ||
    record.group.length > 64 ||
    typeof record.field !== 'string' ||
    !record.field.trim() ||
    record.field.length > 64
  ) {
    return false;
  }
  if (
    record.defaultMin !== undefined &&
    (typeof record.defaultMin !== 'number' || !Number.isFinite(record.defaultMin))
  ) {
    return false;
  }
  if (
    record.defaultMax !== undefined &&
    (typeof record.defaultMax !== 'number' || !Number.isFinite(record.defaultMax))
  ) {
    return false;
  }
  if (
    typeof record.defaultMin === 'number' &&
    typeof record.defaultMax === 'number' &&
    record.defaultMin > record.defaultMax
  ) {
    return false;
  }
  if (
    record.defaultOption !== undefined &&
    record.defaultOption !== null &&
    (typeof record.defaultOption !== 'string' ||
      !record.defaultOption.trim() ||
      record.defaultOption.length > 120)
  ) {
    return false;
  }
  if (record.values !== undefined && !isValidValues(record.values)) {
    return false;
  }
  if (
    record.shortName !== undefined &&
    (typeof record.shortName !== 'string' ||
      record.shortName.length > FILTER_SHORTCUT_MAX_SHORT_NAME_LENGTH)
  ) {
    return false;
  }
  if (
    record.icon !== undefined &&
    record.icon !== null &&
    (typeof record.icon !== 'string' || record.icon.length > FILTER_SHORTCUT_MAX_ICON_ID_LENGTH)
  ) {
    return false;
  }
  return true;
}

export function isValidFilterShortcutList(value: unknown): value is FilterShortcutDefinition[] {
  if (!Array.isArray(value) || value.length > 50) return false;
  for (let i = 0; i < value.length; i += 1) {
    const item = value[i];
    if (!isValidFilterShortcutDefinition(item)) return false;
    if (checkShortcutConflict(value.slice(0, i), item) !== null) return false;
  }
  return true;
}

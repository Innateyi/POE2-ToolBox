/**
 * Filter Shortcut 編輯草稿：把設定編輯器的文字輸入驗證並組裝成 `FilterShortcutDefinition`。
 *
 * 純函式模組，不含 i18n：驗證失敗回傳錯誤代碼，由介面層翻譯。
 * 同時提供數字輸入解析（編輯器與快捷彈窗共用）與介面上的小型列舉型別守衛。
 */
import type { FilterFieldKind } from './filter-shortcut-catalog';
import {
  FILTER_SHORTCUT_MAX_RANGE_VALUES,
  expandNumericRange,
  type FilterShortcutDefinition,
  type FilterShortcutValues,
} from './filter-shortcuts';

/** 數值欄位的 Shortcut Values 來源：等距範圍或自訂清單 */
export type NumericValuesMode = 'range' | 'list';
/** 布林欄位按下時的行為：直接套用 是／否，或展開選單 */
export type BooleanDefaultMode = 'true' | 'false' | 'menu';
/** 快捷彈窗點選數字時寫入的邊界 */
export type NumericPickTarget = 'min' | 'max' | 'exact';

export const isNumericValuesMode = (value: unknown): value is NumericValuesMode =>
  value === 'range' || value === 'list';

export const isBooleanDefaultMode = (value: unknown): value is BooleanDefaultMode =>
  value === 'true' || value === 'false' || value === 'menu';

export const isNumericPickTarget = (value: unknown): value is NumericPickTarget =>
  value === 'min' || value === 'max' || value === 'exact';

/** 輸入框可能回傳字串或數字（`type="number"` 的 v-model） */
export type DraftText = string | number;

export type ParsedOptionalDecimal =
  | { ok: true; value: number | undefined }
  | { ok: false; raw: string };

/** 解析選填數字：空白為 `undefined`，非有限數字回報原始文字。 */
export function parseOptionalDecimal(raw: DraftText): ParsedOptionalDecimal {
  const trimmed = String(raw).trim();
  if (!trimmed) return { ok: true, value: undefined };
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return { ok: false, raw: trimmed };
  return { ok: true, value: num };
}

/** 寬鬆版：空白或無效都視為未填。 */
export function readOptionalDecimal(raw: DraftText): number | undefined {
  const parsed = parseOptionalDecimal(raw);
  return parsed.ok ? parsed.value : undefined;
}

function readRequiredDecimal(raw: DraftText): number {
  return readOptionalDecimal(raw) ?? Number.NaN;
}

export type FilterShortcutDraftError =
  | { code: 'invalid-number'; value: string }
  | { code: 'invalid-default-range' }
  | { code: 'empty-list' }
  | { code: 'too-many-values'; count: number; max: number }
  | { code: 'non-positive-step' }
  | { code: 'invalid-bounds' }
  | { code: 'invalid-range' };

type DraftResult<T> = { ok: true; value: T } | { ok: false; error: FilterShortcutDraftError };

/** 解析逗號、全形逗號或空白分隔的數字清單（去重、保留順序、60 筆上限）。 */
export function parseNumberList(text: string): DraftResult<number[]> {
  const parts = text
    .split(/[\s,，]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return { ok: false, error: { code: 'empty-list' } };
  const invalid = parts.find((part) => !Number.isFinite(Number(part)));
  if (invalid !== undefined)
    return { ok: false, error: { code: 'invalid-number', value: invalid } };
  const values = [...new Set(parts.map(Number))];
  if (values.length > FILTER_SHORTCUT_MAX_RANGE_VALUES) {
    return {
      ok: false,
      error: {
        code: 'too-many-values',
        count: values.length,
        max: FILTER_SHORTCUT_MAX_RANGE_VALUES,
      },
    };
  }
  return { ok: true, value: values };
}

export interface FilterShortcutDraft {
  readonly group: string;
  readonly field: string;
  readonly kind: FilterFieldKind;
  readonly numericMode: NumericValuesMode;
  readonly defaultMinText: DraftText;
  readonly defaultMaxText: DraftText;
  readonly rangeFromText: DraftText;
  readonly rangeToText: DraftText;
  readonly rangeStepText: DraftText;
  readonly customListText: string;
  readonly officialOptions: readonly string[];
  readonly selectedOptions: readonly string[];
  readonly defaultOption: string | null | undefined;
  readonly shortName: string;
  readonly icon: string | null | undefined;
}

export interface NumericDraftValues {
  readonly values: FilterShortcutValues;
  /** 展開後的實際數字（供預覽） */
  readonly expanded: number[];
}

/** 讀取數值欄位草稿的 Shortcut Values（範圍展開或自訂清單）。 */
export function readNumericDraftValues(
  draft: FilterShortcutDraft,
): DraftResult<NumericDraftValues> {
  if (draft.numericMode === 'list') {
    const list = parseNumberList(draft.customListText);
    return list.ok ? { ok: true, value: { values: list.value, expanded: list.value } } : list;
  }
  const range = {
    from: readRequiredDecimal(draft.rangeFromText),
    to: readRequiredDecimal(draft.rangeToText),
    step: readRequiredDecimal(draft.rangeStepText),
  };
  const expanded = expandNumericRange(range);
  if (expanded.ok) return { ok: true, value: { values: range, expanded: expanded.values } };
  if (expanded.code === 'too-many-values') {
    return {
      ok: false,
      error: { code: 'too-many-values', count: expanded.count, max: expanded.max },
    };
  }
  if (expanded.code === 'non-finite') return { ok: false, error: { code: 'invalid-range' } };
  return { ok: false, error: { code: expanded.code } };
}

type NumericDraftFields = Pick<FilterShortcutDefinition, 'values' | 'defaultMin' | 'defaultMax'>;

function buildNumericFields(draft: FilterShortcutDraft): DraftResult<NumericDraftFields> {
  const min = parseOptionalDecimal(draft.defaultMinText);
  if (!min.ok) return { ok: false, error: { code: 'invalid-number', value: min.raw } };
  const max = parseOptionalDecimal(draft.defaultMaxText);
  if (!max.ok) return { ok: false, error: { code: 'invalid-number', value: max.raw } };
  if (min.value !== undefined && max.value !== undefined && min.value > max.value) {
    return { ok: false, error: { code: 'invalid-default-range' } };
  }
  const numeric = readNumericDraftValues(draft);
  if (!numeric.ok) return numeric;
  return {
    ok: true,
    value: {
      values: numeric.value.values,
      ...(min.value !== undefined ? { defaultMin: min.value } : {}),
      ...(max.value !== undefined ? { defaultMax: max.value } : {}),
    },
  };
}

type OptionDraftFields = Pick<FilterShortcutDefinition, 'values' | 'defaultOption'>;

/** 只有在使用者刪減或重排官方選項時才存 `values`，保持與官方一致時不存。 */
function buildOptionFields(draft: FilterShortcutDraft): OptionDraftFields {
  const official = draft.officialOptions;
  const kept = draft.selectedOptions.filter((id) => official.includes(id));
  const isOfficialOrder =
    kept.length === official.length && kept.every((id, i) => id === official[i]);
  const hasDefault =
    typeof draft.defaultOption === 'string' && official.includes(draft.defaultOption);
  return {
    ...(kept.length > 0 && !isOfficialOrder ? { values: kept } : {}),
    ...(hasDefault ? { defaultOption: draft.defaultOption } : {}),
  };
}

/** 布林預設「是」為缺省值，不存；只存「否」或「展開選單」（`null`）。 */
function buildBooleanFields(
  draft: FilterShortcutDraft,
): Pick<FilterShortcutDefinition, 'defaultOption'> {
  if (draft.defaultOption === 'false' || draft.defaultOption === null) {
    return { defaultOption: draft.defaultOption };
  }
  return {};
}

function buildKindFields(
  draft: FilterShortcutDraft,
): DraftResult<Omit<FilterShortcutDefinition, 'group' | 'field'>> {
  if (draft.kind === 'numeric') return buildNumericFields(draft);
  if (draft.kind === 'option') return { ok: true, value: buildOptionFields(draft) };
  return { ok: true, value: buildBooleanFields(draft) };
}

/** 驗證草稿並組裝 Shortcut 定義。 */
export function buildFilterShortcutFromDraft(
  draft: FilterShortcutDraft,
): DraftResult<FilterShortcutDefinition> {
  const kindFields = buildKindFields(draft);
  if (!kindFields.ok) return kindFields;
  const shortName = draft.shortName.trim();
  return {
    ok: true,
    value: {
      group: draft.group,
      field: draft.field,
      ...kindFields.value,
      ...(shortName ? { shortName } : {}),
      ...(draft.icon !== undefined ? { icon: draft.icon } : {}),
    },
  };
}

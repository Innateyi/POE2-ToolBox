/**
 * Filter Shortcut（快捷篩選）控制器：內容腳本深層模組（見 GLOSSARY.md 與 issue #80）。
 *
 * 擁有全部執行期行為：
 * - 以 `CriteriaOverlayPageChannel`（`read()` / `commit(ops)`）讀寫官方表單，完全獨立於 Criteria Overlay，
 *   絕不進入復原槽位、絕不觸發搜尋。
 * - 單一數值欄位以單一快捷鍵同時讀寫 `{ min?, max? }`，並支援編輯器設定的一鍵預設 `defaultMin` / `defaultMax`。
 * - Remembered Value 僅存於頁面工作階段記憶體（重整或重建控制器歸零，同分頁換搜尋保留），
 *   於快捷項為 on 時跟隨官方表單手動修改。
 * - 群組被取消勾選／折疊（`disabled: true`）時顯示為 off 並保留該值為 Remembered Value，
 *   切回 on 時只重新啟用該群組。
 */
import { computed, shallowRef, type ComputedRef, type Ref } from 'vue';
import type { CriteriaOverlayOp } from '@/utils/criteria-overlay';
import type { PreferencesModule } from '@/utils/preferences';
import type { PoeVersion } from '@/utils/trade-context';
import { t } from '@/utils/i18n';
import {
  catalogFieldKey,
  getCatalogFieldLabel,
  getCatalogGroupLabel,
  getCatalogOptionLabel,
  getFilterShortcutCatalog,
  type FilterCatalogField,
  type FilterFieldKind,
  type FilterShortcutCatalog,
} from '@/utils/filter-shortcut-catalog';
import { resolveShortcutIcon } from '@/utils/filter-shortcut-icons';
import {
  expandNumericRange,
  filterShortcutKey,
  formatShortcutBadge,
  getShortcutDefaultValue,
  isFilterShortcutNumericValue,
  isFilterShortcutRange,
  normalizeFilterShortcutList,
  resolveFilterShortcutKind,
  type FilterShortcutDefinition,
  type FilterShortcutNumericValue,
  type FilterShortcutValue,
} from '@/utils/filter-shortcuts';
import type { CriteriaOverlayPageChannel } from './criteria-overlay-manager';

export type ShortcutStatus = 'on' | 'off' | 'disabled';

export interface FilterShortcutListOption {
  readonly value: number | string;
  readonly label: string;
}

export interface FilterShortcutViewEntry {
  readonly key: string;
  readonly definition: FilterShortcutDefinition;
  readonly kind: FilterFieldKind;
  readonly groupLabel: string;
  readonly fieldLabel: string;
  readonly shortLabel: string;
  readonly iconUrl: string | null;
  readonly status: ShortcutStatus;
  readonly hasRememberedValue: boolean;
  readonly badge: string | null;
  readonly tooltip: string;
  readonly options: readonly FilterShortcutListOption[];
  /** 數值欄位目前顯示中的 `{ min?, max? }`（on 讀表單、off 讀記憶值） */
  readonly activeNumeric: FilterShortcutNumericValue | null;
  /** 選項／布林欄位目前顯示中的值（on 讀表單、off 讀記憶值） */
  readonly activeOption: string | null;
}

export interface FilterShortcutToggleResult {
  openPopover: boolean;
}

export interface FilterShortcutController {
  readonly entries: Readonly<Ref<readonly FilterShortcutViewEntry[]>>;
  readonly hasAnyOn: ComputedRef<boolean>;
  start(): Promise<void>;
  syncFromForm(): Promise<void>;
  refreshView(): void;
  toggle(key: string): Promise<FilterShortcutToggleResult>;
  setNumericValue(key: string, value: FilterShortcutNumericValue | null): Promise<void>;
  pickOption(key: string, value: string): Promise<void>;
  clearOne(key: string): Promise<void>;
  clearAll(): Promise<void>;
  dispose(): void;
}

export interface FilterShortcutControllerDeps {
  version: PoeVersion;
  channel: CriteriaOverlayPageChannel;
  preferences: PreferencesModule;
  getCatalog?: () => FilterShortcutCatalog;
  subscribeFormChanges?: (listener: () => void) => () => void;
}

type StoredShortcutValue = FilterShortcutValue;

type RawFiltersMap = Record<
  string,
  { disabled?: boolean; filters?: Record<string, Record<string, unknown>> }
>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function getSnapshotFilters(snapshot: Record<string, unknown>): RawFiltersMap {
  if (!isRecord(snapshot.filters)) return {};
  return snapshot.filters as RawFiltersMap;
}

function readRawFieldValue(
  snapshot: Record<string, unknown>,
  group: string,
  field: string,
): Record<string, unknown> | undefined {
  const groupEntry = getSnapshotFilters(snapshot)[group];
  if (!isRecord(groupEntry) || !isRecord(groupEntry.filters)) return undefined;
  const raw = groupEntry.filters[field];
  return isRecord(raw) ? raw : undefined;
}

function isGroupDisabled(snapshot: Record<string, unknown>, group: string): boolean {
  const groupEntry = getSnapshotFilters(snapshot)[group];
  return isRecord(groupEntry) && groupEntry.disabled === true;
}

function hasGroupEntry(snapshot: Record<string, unknown>, group: string): boolean {
  return isRecord(getSnapshotFilters(snapshot)[group]);
}

function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function normalizeNumericValue(
  value: { readonly min?: unknown; readonly max?: unknown } | null | undefined,
): FilterShortcutNumericValue | null {
  if (!value) return null;
  const min = toFiniteNumber(value.min);
  const max = toFiniteNumber(value.max);
  if (min === undefined && max === undefined) return null;
  return {
    ...(min !== undefined ? { min } : {}),
    ...(max !== undefined ? { max } : {}),
  };
}

function extractShortcutValueFromField(
  kind: FilterFieldKind,
  rawField: Record<string, unknown> | undefined,
): StoredShortcutValue | null {
  if (!rawField) return null;
  if (kind === 'numeric') {
    return normalizeNumericValue(rawField);
  }
  const opt = rawField.option;
  if (typeof opt === 'string' && opt !== '') return opt;
  if (typeof opt === 'boolean') return opt ? 'true' : 'false';
  return null;
}

function toRawFieldPayload(
  kind: FilterFieldKind,
  value: StoredShortcutValue,
): Record<string, unknown> {
  if (kind === 'numeric' && isFilterShortcutNumericValue(value)) {
    return {
      ...(value.min !== undefined ? { min: value.min } : {}),
      ...(value.max !== undefined ? { max: value.max } : {}),
    };
  }
  return { option: String(value) };
}

function buildOptionsForShortcut(
  def: FilterShortcutDefinition,
  catalogField: FilterCatalogField,
  version: PoeVersion,
  yesLabel: string,
  noLabel: string,
): FilterShortcutListOption[] {
  if (catalogField.kind === 'boolean') {
    return [
      { value: 'true', label: yesLabel },
      { value: 'false', label: noLabel },
    ];
  }
  if (catalogField.kind === 'numeric') {
    if (isFilterShortcutRange(def.values)) {
      const expanded = expandNumericRange(def.values);
      return expanded.ok ? expanded.values.map((v) => ({ value: v, label: String(v) })) : [];
    }
    if (Array.isArray(def.values)) {
      return def.values
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
        .map((v) => ({ value: v, label: String(v) }));
    }
    return [];
  }
  const official = catalogField.options ?? [];
  const selectedIds =
    Array.isArray(def.values) && def.values.length > 0
      ? def.values.filter((v): v is string => typeof v === 'string' && official.includes(v))
      : official;
  const ids = selectedIds.length > 0 ? selectedIds : official;
  return ids.map((id) => ({
    value: id,
    label: getCatalogOptionLabel(id, def.field, version),
  }));
}

function formatFullValueText(
  kind: FilterFieldKind,
  value: StoredShortcutValue,
  fieldId: string,
  version: PoeVersion,
  yesLabel: string,
  noLabel: string,
): string {
  if (kind === 'numeric' && isFilterShortcutNumericValue(value)) {
    const { min, max } = value;
    if (min !== undefined && max !== undefined) {
      return min === max ? `= ${min}` : `${min} – ${max}`;
    }
    if (min !== undefined) return `≥ ${min}`;
    if (max !== undefined) return `≤ ${max}`;
    return '';
  }
  if (kind === 'boolean') {
    return value === 'true' ? yesLabel : noLabel;
  }
  return getCatalogOptionLabel(String(value), fieldId, version);
}

interface ShortcutLabels {
  readonly key: string;
  readonly groupLabel: string;
  readonly fieldLabel: string;
  readonly shortLabel: string;
  readonly iconUrl: string | null;
}

interface YesNoLabels {
  readonly yes: string;
  readonly no: string;
}

function resolveShortcutLabels(def: FilterShortcutDefinition, version: PoeVersion): ShortcutLabels {
  const fieldLabel = getCatalogFieldLabel(def.field, version);
  return {
    key: filterShortcutKey(def),
    groupLabel: getCatalogGroupLabel(def.group, version),
    fieldLabel,
    shortLabel: def.shortName?.trim() || fieldLabel,
    iconUrl: resolveShortcutIcon(def.field, def.icon, version)?.url ?? null,
  };
}

/** 欄位目錄沒有此欄位（換遊戲版本或資料未到）時的停用項目 */
function buildUnavailableEntry(
  def: FilterShortcutDefinition,
  labels: ShortcutLabels,
): FilterShortcutViewEntry {
  return {
    ...labels,
    definition: def,
    kind: resolveFilterShortcutKind(def, undefined),
    status: 'disabled',
    hasRememberedValue: false,
    badge: null,
    tooltip: `${labels.fieldLabel} (${t('filterShortcuts.unavailable')})`,
    options: [],
    activeNumeric: null,
    activeOption: null,
  };
}

function formatShortcutValueBadge(
  kind: FilterFieldKind,
  value: StoredShortcutValue,
  fieldId: string,
  version: PoeVersion,
  yesNo: YesNoLabels,
): string {
  if (kind === 'numeric' && isFilterShortcutNumericValue(value)) {
    return formatShortcutBadge({ kind: 'numeric', value });
  }
  if (kind === 'boolean') {
    return formatShortcutBadge({
      kind: 'boolean',
      value: value === 'true' ? 'true' : 'false',
      yesLabel: yesNo.yes,
      noLabel: yesNo.no,
    });
  }
  return formatShortcutBadge({
    kind: 'option',
    value: String(value),
    optionLabel: getCatalogOptionLabel(String(value), fieldId, version),
  });
}

interface ShortcutDisplayState {
  readonly status: ShortcutStatus;
  readonly displayValue: StoredShortcutValue | null;
  readonly hasRememberedValue: boolean;
}

function buildAvailableEntry(
  def: FilterShortcutDefinition,
  labels: ShortcutLabels,
  catalogField: FilterCatalogField,
  state: ShortcutDisplayState,
  version: PoeVersion,
  yesNo: YesNoLabels,
): FilterShortcutViewEntry {
  const { kind } = catalogField;
  const { displayValue } = state;
  const fullText =
    displayValue === null
      ? ''
      : formatFullValueText(kind, displayValue, def.field, version, yesNo.yes, yesNo.no);
  return {
    ...labels,
    definition: def,
    kind,
    status: state.status,
    hasRememberedValue: state.hasRememberedValue,
    badge:
      displayValue === null
        ? null
        : formatShortcutValueBadge(kind, displayValue, def.field, version, yesNo),
    tooltip: fullText ? `${labels.fieldLabel}: ${fullText}` : labels.fieldLabel,
    options: buildOptionsForShortcut(def, catalogField, version, yesNo.yes, yesNo.no),
    activeNumeric:
      kind === 'numeric' && isFilterShortcutNumericValue(displayValue) ? displayValue : null,
    activeOption: kind !== 'numeric' && typeof displayValue === 'string' ? displayValue : null,
  };
}

export function createFilterShortcutController(
  deps: FilterShortcutControllerDeps,
): FilterShortcutController {
  const { version, channel, preferences } = deps;
  const getCatalog = deps.getCatalog ?? (() => getFilterShortcutCatalog(version));

  const rememberedValues = new Map<string, StoredShortcutValue>();
  let latestSnapshot: Record<string, unknown> = { filters: {} };
  let disposed = false;
  let stopPrefs: (() => void) | null = null;
  let stopFormChanges: (() => void) | null = null;

  const entries = shallowRef<readonly FilterShortcutViewEntry[]>([]);
  const hasAnyOn = computed(() => entries.value.some((entry) => entry.status === 'on'));

  const getYesNoLabels = (): YesNoLabels => ({
    yes: t('filterShortcuts.boolean.yes'),
    no: t('filterShortcuts.boolean.no'),
  });

  /** 讀表單決定 on/off；欄位有值時同步為 Remembered Value（跟隨使用者在官方表單的手動修改）。 */
  const readDisplayState = (def: FilterShortcutDefinition, kind: FilterFieldKind, key: string) => {
    const formValue = extractShortcutValueFromField(
      kind,
      readRawFieldValue(latestSnapshot, def.group, def.field),
    );
    if (formValue !== null) rememberedValues.set(key, formValue);
    const status: ShortcutStatus =
      formValue !== null && !isGroupDisabled(latestSnapshot, def.group) ? 'on' : 'off';
    const remembered = rememberedValues.get(key) ?? null;
    return {
      status,
      displayValue: status === 'on' ? formValue : remembered,
      hasRememberedValue: remembered !== null,
    } satisfies ShortcutDisplayState;
  };

  const recomputeEntries = () => {
    if (disposed) return;
    const defs = normalizeFilterShortcutList(preferences.read().filterShortcuts);
    const catalog = getCatalog();
    const yesNo = getYesNoLabels();

    entries.value = defs.map((def) => {
      const labels = resolveShortcutLabels(def, version);
      const catalogField = catalog.byKey.get(catalogFieldKey(def.group, def.field));
      if (!catalogField) return buildUnavailableEntry(def, labels);
      const state = readDisplayState(def, catalogField.kind, labels.key);
      return buildAvailableEntry(def, labels, catalogField, state, version, yesNo);
    });
  };

  const syncFromForm = async (): Promise<void> => {
    if (disposed) return;
    try {
      const { snapshot } = await channel.read();
      if (disposed) return;
      latestSnapshot = snapshot;
    } catch {
      // 表單尚未就緒時保留上次快照，不中斷介面
    }
    recomputeEntries();
  };

  const applyValue = async (
    entry: FilterShortcutViewEntry,
    value: StoredShortcutValue,
  ): Promise<void> => {
    const { snapshot } = await channel.read();
    latestSnapshot = snapshot;
    const { group, field } = entry.definition;
    const ops: CriteriaOverlayOp[] = [];
    if (isGroupDisabled(snapshot, group) || !hasGroupEntry(snapshot, group)) {
      ops.push({ kind: 'setPropertyFilterGroupDisabled', group, disable: false });
    }
    ops.push({
      kind: 'setPropertyFilter',
      group,
      index: field,
      value: toRawFieldPayload(entry.kind, value),
    });
    rememberedValues.set(entry.key, value);
    await channel.commit(ops);
    await syncFromForm();
  };

  const toggle = async (key: string): Promise<FilterShortcutToggleResult> => {
    const entry = entries.value.find((e) => e.key === key);
    if (!entry || entry.status === 'disabled') return { openPopover: false };

    const { group, field } = entry.definition;

    if (entry.status === 'on') {
      const { snapshot } = await channel.read();
      latestSnapshot = snapshot;
      const currentRaw = readRawFieldValue(snapshot, group, field);
      const currentVal = extractShortcutValueFromField(entry.kind, currentRaw);
      if (currentVal !== null) rememberedValues.set(key, currentVal);
      await channel.commit([{ kind: 'setPropertyFilter', group, index: field, value: null }]);
      await syncFromForm();
      return { openPopover: false };
    }

    // status === 'off'
    const { snapshot } = await channel.read();
    latestSnapshot = snapshot;
    const currentRaw = readRawFieldValue(snapshot, group, field);
    const hiddenValue = extractShortcutValueFromField(entry.kind, currentRaw);
    if (isGroupDisabled(snapshot, group) && hiddenValue !== null) {
      rememberedValues.set(key, hiddenValue);
      await channel.commit([{ kind: 'setPropertyFilterGroupDisabled', group, disable: false }]);
      await syncFromForm();
      return { openPopover: false };
    }

    // 沒有 Remembered Value 時寫入一鍵預設值；沒有預設值則展開選單
    const nextValue =
      rememberedValues.get(key) ?? getShortcutDefaultValue(entry.definition, entry.kind);
    if (nextValue === null) return { openPopover: true };
    await applyValue(entry, nextValue);
    return { openPopover: false };
  };

  const setNumericValue = async (
    key: string,
    value: FilterShortcutNumericValue | null,
  ): Promise<void> => {
    const entry = entries.value.find((e) => e.key === key);
    if (!entry || entry.status === 'disabled' || entry.kind !== 'numeric') return;
    const normalized = normalizeNumericValue(value);
    if (!normalized) {
      await clearOne(key);
      return;
    }
    await applyValue(entry, normalized);
  };

  const pickOption = async (key: string, value: string): Promise<void> => {
    const entry = entries.value.find((e) => e.key === key);
    if (!entry || entry.status === 'disabled' || entry.kind === 'numeric') return;
    await applyValue(entry, value);
  };

  const clearOne = async (key: string): Promise<void> => {
    const entry = entries.value.find((e) => e.key === key);
    if (!entry || entry.status === 'disabled') return;

    rememberedValues.delete(key);

    if (entry.status === 'on') {
      const { group, field } = entry.definition;
      await channel.commit([{ kind: 'setPropertyFilter', group, index: field, value: null }]);
      await syncFromForm();
      return;
    }

    recomputeEntries();
  };

  const clearAll = async (): Promise<void> => {
    const activeEntries = entries.value.filter((entry) => entry.status === 'on');
    if (activeEntries.length === 0) return;

    const { snapshot } = await channel.read();
    latestSnapshot = snapshot;

    const ops: CriteriaOverlayOp[] = [];
    for (const entry of activeEntries) {
      const { group, field } = entry.definition;
      const currentRaw = readRawFieldValue(snapshot, group, field);
      const currentVal = extractShortcutValueFromField(entry.kind, currentRaw);
      if (currentVal !== null) rememberedValues.set(entry.key, currentVal);
      ops.push({ kind: 'setPropertyFilter', group, index: field, value: null });
    }
    if (ops.length === 0) return;
    await channel.commit(ops);
    await syncFromForm();
  };

  return {
    entries,
    hasAnyOn,
    async start() {
      stopPrefs?.();
      stopPrefs = preferences.subscribe(() => {
        recomputeEntries();
      });
      if (deps.subscribeFormChanges) {
        stopFormChanges?.();
        stopFormChanges = deps.subscribeFormChanges(() => {
          void syncFromForm();
        });
      }
      await syncFromForm();
    },
    syncFromForm,
    refreshView: recomputeEntries,
    toggle,
    setNumericValue,
    pickOption,
    clearOne,
    clearAll,
    dispose() {
      disposed = true;
      stopPrefs?.();
      stopPrefs = null;
      stopFormChanges?.();
      stopFormChanges = null;
      rememberedValues.clear();
    },
  };
}

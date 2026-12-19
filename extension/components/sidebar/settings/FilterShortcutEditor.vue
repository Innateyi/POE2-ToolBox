<script setup lang="ts">
/**
 * 單一 Shortcut 的編輯面板。本地表單狀態只在建立時讀一次 `shortcut` 初值：
 * 父層切換編輯對象時以 `:key` 重建本元件來重設，不監聽 props 變化。
 * 驗證與組裝交給 `utils/filter-shortcut-draft.ts`，本元件只負責表單狀態與錯誤文字翻譯。
 */
import { computed, shallowRef, watch } from 'vue';
import { Image as ImageIcon, Star, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { t, type I18nKey } from '@/utils/i18n';
import type { PoeVersion } from '@/utils/trade-context';
import {
  catalogFieldKey,
  getCatalogFieldLabel,
  getCatalogGroupLabel,
  getCatalogOptionLabel,
  getFilterShortcutCatalog,
  type FilterFieldKind,
} from '@/utils/filter-shortcut-catalog';
import { resolveShortcutIcon } from '@/utils/filter-shortcut-icons';
import {
  FILTER_SHORTCUT_MAX_SHORT_NAME_LENGTH,
  isFilterShortcutRange,
  resolveFilterShortcutKind,
  type FilterShortcutDefinition,
} from '@/utils/filter-shortcuts';
import {
  buildFilterShortcutFromDraft,
  isBooleanDefaultMode,
  isNumericValuesMode,
  readNumericDraftValues,
  readOptionalDecimal,
  type BooleanDefaultMode,
  type FilterShortcutDraft,
  type FilterShortcutDraftError,
  type NumericValuesMode,
} from '@/utils/filter-shortcut-draft';
import FilterShortcutIconPicker from './FilterShortcutIconPicker.vue';
import FilterShortcutOptionList from './FilterShortcutOptionList.vue';

const { gameVersion, shortcut } = defineProps<{
  gameVersion: PoeVersion;
  shortcut: FilterShortcutDefinition;
}>();

const emit = defineEmits<{ change: [definition: FilterShortcutDefinition] }>();

const KIND_LABEL_KEYS: Readonly<Record<FilterFieldKind, I18nKey>> = {
  numeric: 'filterShortcuts.editor.kindNumeric',
  boolean: 'filterShortcuts.editor.kindBoolean',
  option: 'filterShortcuts.editor.kindOption',
};

const catalog = computed(() => getFilterShortcutCatalog(gameVersion));
const selectedField = computed(
  () => catalog.value.byKey.get(catalogFieldKey(shortcut.group, shortcut.field)) ?? null,
);
const currentFieldLabel = computed(() => getCatalogFieldLabel(shortcut.field, gameVersion));
const currentGroupLabel = computed(() => getCatalogGroupLabel(shortcut.group, gameVersion));
const fieldKind = computed(() => resolveFilterShortcutKind(shortcut, selectedField.value?.kind));
const officialOptions = computed(() => selectedField.value?.options ?? []);
const kindLabel = computed(() => t(KIND_LABEL_KEYS[fieldKind.value]));

const initialRange = isFilterShortcutRange(shortcut.values) ? shortcut.values : null;
const initialNumberList =
  Array.isArray(shortcut.values) && typeof shortcut.values[0] === 'number'
    ? (shortcut.values as number[])
    : null;
const initialOptionList =
  Array.isArray(shortcut.values) && typeof shortcut.values[0] === 'string'
    ? (shortcut.values as string[])
    : null;

const defaultMinText = shallowRef(
  shortcut.defaultMin !== undefined ? String(shortcut.defaultMin) : '',
);
const defaultMaxText = shallowRef(
  shortcut.defaultMax !== undefined ? String(shortcut.defaultMax) : '',
);
const numericMode = shallowRef<NumericValuesMode>(initialNumberList ? 'list' : 'range');
const rangeFrom = shallowRef(initialRange ? String(initialRange.from) : '1');
const rangeTo = shallowRef(initialRange ? String(initialRange.to) : '20');
const rangeStep = shallowRef(initialRange ? String(initialRange.step) : '1');
const customListText = shallowRef(initialNumberList ? initialNumberList.join(', ') : '');
const selectedOptions = shallowRef<string[]>([...(initialOptionList ?? officialOptions.value)]);
const defaultOption = shallowRef<string | null | undefined>(shortcut.defaultOption);
const shortName = shallowRef(shortcut.shortName ?? '');
const icon = shallowRef<string | null | undefined>(shortcut.icon);
const iconPickerOpen = shallowRef(false);

const resolvedIcon = computed(() => resolveShortcutIcon(shortcut.field, icon.value, gameVersion));

const activeOptionDefaultLabel = computed(() => {
  if (typeof defaultOption.value !== 'string' || !defaultOption.value.trim()) return null;
  if (!officialOptions.value.includes(defaultOption.value)) return null;
  return getCatalogOptionLabel(defaultOption.value, shortcut.field, gameVersion);
});

const booleanDefaultMode = computed<BooleanDefaultMode>(() => {
  if (defaultOption.value === null) return 'menu';
  return defaultOption.value === 'false' ? 'false' : 'true';
});

const handleBooleanDefaultChange = (next: unknown) => {
  if (!isBooleanDefaultMode(next)) return;
  defaultOption.value = next === 'menu' ? null : next;
};

const handleNumericModeChange = (next: unknown) => {
  if (isNumericValuesMode(next)) numericMode.value = next;
};

const clearNumericDefault = () => {
  defaultMinText.value = '';
  defaultMaxText.value = '';
};

const defaultMinValue = computed(() => readOptionalDecimal(defaultMinText.value));

const toggleNumericChipAsDefaultMin = (val: number) => {
  if (defaultMinValue.value === val) {
    defaultMinText.value = '';
    return;
  }
  defaultMinText.value = String(val);
  const currentMax = readOptionalDecimal(defaultMaxText.value);
  if (currentMax !== undefined && currentMax < val) defaultMaxText.value = '';
};

const draft = computed<FilterShortcutDraft>(() => ({
  group: shortcut.group,
  field: shortcut.field,
  kind: fieldKind.value,
  numericMode: numericMode.value,
  defaultMinText: defaultMinText.value,
  defaultMaxText: defaultMaxText.value,
  rangeFromText: rangeFrom.value,
  rangeToText: rangeTo.value,
  rangeStepText: rangeStep.value,
  customListText: customListText.value,
  officialOptions: officialOptions.value,
  selectedOptions: selectedOptions.value,
  defaultOption: defaultOption.value,
  shortName: shortName.value,
  icon: icon.value,
}));

const numericPreviewValues = computed<number[] | null>(() => {
  if (fieldKind.value !== 'numeric') return null;
  const result = readNumericDraftValues(draft.value);
  return result.ok ? result.value.expanded : null;
});

const formatDraftError = (error: FilterShortcutDraftError): string => {
  switch (error.code) {
    case 'invalid-number':
      return t('filterShortcuts.validation.invalidNumber', { value: error.value });
    case 'invalid-default-range':
      return t('filterShortcuts.validation.invalidDefaultRange');
    case 'empty-list':
      return t('filterShortcuts.validation.emptyList');
    case 'too-many-values':
      return t('filterShortcuts.validation.tooManyValues', {
        count: String(error.count),
        max: String(error.max),
      });
    case 'non-positive-step':
      return t('filterShortcuts.validation.nonPositiveStep');
    case 'invalid-bounds':
      return t('filterShortcuts.validation.invalidBounds');
    case 'invalid-range':
      return t('filterShortcuts.validation.invalidRange');
  }
};

const buildResult = computed(() => buildFilterShortcutFromDraft(draft.value));
const validationError = computed(() =>
  buildResult.value.ok ? null : formatDraftError(buildResult.value.error),
);

// 表單欄位多且都以 v-model 綁定，統一在組裝結果改變時即時回寫；序列化比對避免無實質變化的重複 emit
let lastEmittedJson = JSON.stringify(shortcut);
watch(buildResult, (result) => {
  if (!result.ok) return;
  const serialized = JSON.stringify(result.value);
  if (serialized === lastEmittedJson) return;
  lastEmittedJson = serialized;
  emit('change', result.value);
});
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col bg-background" data-testid="filter-shortcut-editor">
    <!-- 頂部欄位識別與換圖示入口 -->
    <div
      class="flex shrink-0 items-center gap-[var(--pxd-space-lg)] border-b border-border bg-background px-[var(--pxd-pane-padding)] py-[var(--pxd-space-lg)]"
    >
      <FilterShortcutIconPicker
        :open="iconPickerOpen"
        :game-version="gameVersion"
        :field-id="shortcut.field"
        :icon="icon"
        @update:open="iconPickerOpen = $event"
        @select="icon = $event"
      >
        <button
          type="button"
          class="group flex h-11 shrink-0 cursor-pointer items-center gap-2 border border-border bg-card px-2.5 transition-colors hover:border-primary/60 hover:bg-accent/50"
          :title="t('filterShortcuts.editor.iconButton')"
          data-testid="shortcut-icon-trigger"
        >
          <img
            v-if="resolvedIcon"
            :src="resolvedIcon.url"
            alt=""
            class="size-7 shrink-0 object-contain"
          />
          <ImageIcon v-else class="size-4 shrink-0 text-muted-foreground" :stroke-width="1.5" />
          <span
            class="text-[length:var(--pxd-font-caption)] text-muted-foreground transition-colors group-hover:text-foreground"
          >
            {{ t('filterShortcuts.editor.iconButton') }}
          </span>
        </button>
      </FilterShortcutIconPicker>

      <div class="min-w-0 flex-1">
        <h4 class="m-0 truncate text-[length:var(--pxd-font-heading)] font-medium text-foreground">
          {{ currentFieldLabel }}
        </h4>
        <div class="mt-0.5 truncate text-[length:var(--pxd-font-caption)] text-muted-foreground">
          {{ currentGroupLabel }} · {{ kindLabel }}
        </div>
      </div>
    </div>

    <!-- 純文字模式（取消圖示）時展開完整按鈕文字設定列，避免有圖示時在標題區截斷佔位 -->
    <div
      v-if="!resolvedIcon"
      class="flex shrink-0 items-center justify-between gap-[var(--pxd-space-lg)] border-b border-border/70 bg-muted/15 px-[var(--pxd-pane-padding)] py-[var(--pxd-space-md)]"
    >
      <div class="min-w-0">
        <div class="text-[length:var(--pxd-font-secondary)] font-medium text-foreground">
          {{ t('filterShortcuts.editor.shortNameLabel') }}
        </div>
        <div class="text-[length:var(--pxd-font-micro)] text-muted-foreground">
          {{ t('filterShortcuts.editor.shortNameHint') }}
        </div>
      </div>
      <Input
        v-model="shortName"
        size="sm"
        class="w-48 shrink-0"
        :maxlength="FILTER_SHORTCUT_MAX_SHORT_NAME_LENGTH"
        :placeholder="currentFieldLabel"
        data-testid="shortcut-short-name"
      />
    </div>

    <ScrollArea class="min-h-0 flex-1" viewport-class="p-[var(--pxd-pane-padding)]">
      <div class="flex flex-col gap-[var(--pxd-space-xl)]">
        <!-- 區塊 1：點擊按鈕時（一鍵套用） -->
        <section class="flex flex-col gap-[var(--pxd-space-md)]">
          <div class="flex items-center justify-between gap-2">
            <h5 class="m-0 text-[length:var(--pxd-font-secondary)] font-medium text-foreground">
              {{ t('filterShortcuts.editor.onClickSection') }}
            </h5>
            <Button
              v-if="fieldKind === 'numeric' && (defaultMinText || defaultMaxText)"
              type="button"
              variant="ghost"
              size="sm"
              class="h-6 gap-1 px-2 text-[length:var(--pxd-font-micro)] text-muted-foreground hover:text-foreground"
              @click="clearNumericDefault"
            >
              <X class="size-3.5" :stroke-width="1.5" />
              {{ t('filterShortcuts.editor.clearPreset') }}
            </Button>
          </div>

          <!-- 數值型預設 -->
          <template v-if="fieldKind === 'numeric'">
            <div class="flex items-center gap-[var(--pxd-space-sm)]">
              <Input
                v-model="defaultMinText"
                inputmode="decimal"
                size="sm"
                class="min-w-0 flex-1 tabular-nums"
                :placeholder="t('filterShortcuts.minPlaceholder')"
                data-testid="shortcut-default-min"
              />
              <span class="shrink-0 text-muted-foreground">–</span>
              <Input
                v-model="defaultMaxText"
                inputmode="decimal"
                size="sm"
                class="min-w-0 flex-1 tabular-nums"
                :placeholder="t('filterShortcuts.maxPlaceholder')"
                data-testid="shortcut-default-max"
              />
            </div>
            <span class="text-[length:var(--pxd-font-micro)] text-muted-foreground">
              {{ t('filterShortcuts.editor.defaultPresetHint') }}
            </span>
          </template>

          <!-- 選項型預設狀態（與下方星號聯動，單層乾淨狀態列） -->
          <template v-else-if="fieldKind === 'option'">
            <div
              v-if="activeOptionDefaultLabel"
              class="flex items-center justify-between gap-2 border border-primary/40 bg-primary/10 px-3 py-2 text-[length:var(--pxd-font-caption)] text-foreground"
              data-testid="shortcut-option-default-chip"
            >
              <span class="flex min-w-0 items-center gap-2 font-medium">
                <Star class="size-3.5 shrink-0 fill-current text-primary" :stroke-width="1.5" />
                <span class="truncate">
                  {{
                    t('filterShortcuts.editor.optionDefaultCurrent', {
                      value: activeOptionDefaultLabel,
                    })
                  }}
                </span>
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                class="h-6 shrink-0 gap-1 px-2 text-[length:var(--pxd-font-micro)] text-muted-foreground hover:text-foreground"
                @click="defaultOption = undefined"
              >
                <X class="size-3.5" :stroke-width="1.5" />
                {{ t('filterShortcuts.editor.clearPreset') }}
              </Button>
            </div>
            <p v-else class="m-0 text-[length:var(--pxd-font-caption)] text-muted-foreground">
              {{ t('filterShortcuts.editor.optionDefaultUnset') }}
            </p>
          </template>

          <!-- 布林型預設 -->
          <template v-else-if="fieldKind === 'boolean'">
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              class="grid w-full grid-cols-3"
              :model-value="booleanDefaultMode"
              @update:model-value="handleBooleanDefaultChange"
            >
              <ToggleGroupItem
                value="true"
                class="w-full"
                data-testid="shortcut-boolean-default-yes"
              >
                {{ t('filterShortcuts.editor.booleanDefaultYes') }}
              </ToggleGroupItem>
              <ToggleGroupItem
                value="false"
                class="w-full"
                data-testid="shortcut-boolean-default-no"
              >
                {{ t('filterShortcuts.editor.booleanDefaultNo') }}
              </ToggleGroupItem>
              <ToggleGroupItem
                value="menu"
                class="w-full"
                data-testid="shortcut-boolean-default-menu"
              >
                {{ t('filterShortcuts.editor.booleanDefaultMenu') }}
              </ToggleGroupItem>
            </ToggleGroup>
          </template>
        </section>

        <!-- 區塊 2：滑鼠移入時（快捷選單內容） -->
        <section
          v-if="fieldKind === 'numeric' || (fieldKind === 'option' && officialOptions.length > 0)"
          class="flex flex-col gap-[var(--pxd-space-md)] border-t border-border/70 pt-[var(--pxd-space-xl)]"
        >
          <div class="flex items-center justify-between gap-2">
            <h5 class="m-0 text-[length:var(--pxd-font-secondary)] font-medium text-foreground">
              {{ t('filterShortcuts.editor.onHoverSection') }}
            </h5>
            <ToggleGroup
              v-if="fieldKind === 'numeric'"
              type="single"
              variant="outline"
              size="sm"
              :model-value="numericMode"
              @update:model-value="handleNumericModeChange"
            >
              <ToggleGroupItem value="range" data-testid="shortcut-mode-range">
                {{ t('filterShortcuts.editor.modeRange') }}
              </ToggleGroupItem>
              <ToggleGroupItem value="list" data-testid="shortcut-mode-list">
                {{ t('filterShortcuts.editor.modeList') }}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>

          <template v-if="fieldKind === 'numeric'">
            <div v-if="numericMode === 'range'" class="grid grid-cols-3 gap-[var(--pxd-space-md)]">
              <label class="flex flex-col gap-1">
                <span class="text-[length:var(--pxd-font-micro)] text-muted-foreground">
                  {{ t('filterShortcuts.editor.from') }}
                </span>
                <Input
                  v-model="rangeFrom"
                  inputmode="decimal"
                  size="sm"
                  class="tabular-nums"
                  data-testid="shortcut-range-from"
                />
              </label>
              <label class="flex flex-col gap-1">
                <span class="text-[length:var(--pxd-font-micro)] text-muted-foreground">
                  {{ t('filterShortcuts.editor.to') }}
                </span>
                <Input
                  v-model="rangeTo"
                  inputmode="decimal"
                  size="sm"
                  class="tabular-nums"
                  data-testid="shortcut-range-to"
                />
              </label>
              <label class="flex flex-col gap-1">
                <span class="text-[length:var(--pxd-font-micro)] text-muted-foreground">
                  {{ t('filterShortcuts.editor.step') }}
                </span>
                <Input
                  v-model="rangeStep"
                  inputmode="decimal"
                  size="sm"
                  class="tabular-nums"
                  data-testid="shortcut-range-step"
                />
              </label>
            </div>

            <div v-else class="flex flex-col gap-1">
              <Input
                v-model="customListText"
                size="sm"
                class="tabular-nums"
                placeholder="1, 5, 10, 20"
                data-testid="shortcut-custom-list"
              />
              <span class="text-[length:var(--pxd-font-micro)] text-muted-foreground">
                {{ t('filterShortcuts.editor.listHint') }}
              </span>
            </div>

            <div
              v-if="numericPreviewValues && numericPreviewValues.length > 0"
              class="flex flex-col gap-[var(--pxd-space-md)] border border-border/70 bg-card/50 p-[var(--pxd-space-lg)]"
              data-testid="shortcut-values-preview"
            >
              <div
                class="flex items-center justify-between gap-2 text-[length:var(--pxd-font-micro)] text-muted-foreground"
              >
                <span>{{ t('filterShortcuts.editor.onHoverNumericHint') }}</span>
                <span class="shrink-0 tabular-nums">
                  {{
                    t('filterShortcuts.editor.previewValuesCount', {
                      count: String(numericPreviewValues.length),
                    })
                  }}
                </span>
              </div>
              <div class="flex flex-wrap items-center gap-1">
                <button
                  v-for="val in numericPreviewValues.slice(0, 16)"
                  :key="val"
                  type="button"
                  class="inline-flex h-7 min-w-9 cursor-pointer items-center justify-center border px-2 text-[length:var(--pxd-font-caption)] tabular-nums transition-colors"
                  :class="
                    defaultMinValue === val
                      ? 'border-primary bg-primary/15 font-medium text-primary'
                      : 'border-border bg-background text-foreground hover:border-primary/50 hover:bg-accent/50'
                  "
                  :data-testid="`shortcut-preview-chip-${val}`"
                  @click="toggleNumericChipAsDefaultMin(val)"
                >
                  {{ val }}
                </button>
                <span
                  v-if="numericPreviewValues.length > 16"
                  class="px-1 text-[length:var(--pxd-font-micro)] tabular-nums text-muted-foreground"
                >
                  … {{ numericPreviewValues[numericPreviewValues.length - 1] }}
                </span>
              </div>
            </div>
          </template>

          <template v-else-if="fieldKind === 'option' && officialOptions.length > 0">
            <FilterShortcutOptionList
              v-model="selectedOptions"
              :game-version="gameVersion"
              :field-id="shortcut.field"
              :official-options="officialOptions"
              :default-option="typeof defaultOption === 'string' ? defaultOption : null"
              :hint="t('filterShortcuts.editor.onHoverOptionHint')"
              @update:default-option="defaultOption = $event ?? undefined"
            />
          </template>
        </section>
      </div>
    </ScrollArea>

    <div
      v-if="validationError"
      role="alert"
      class="shrink-0 border-t border-destructive/30 bg-destructive/10 px-[var(--pxd-pane-padding)] py-[var(--pxd-space-md)] text-[length:var(--pxd-font-caption)] text-destructive"
      data-testid="shortcut-validation-error"
    >
      {{ validationError }}
    </div>
  </div>
</template>

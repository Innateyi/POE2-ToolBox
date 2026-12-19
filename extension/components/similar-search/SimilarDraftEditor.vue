<script setup lang="ts">
import { computed, reactive, shallowRef, watch } from 'vue';
import { RotateCcw } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  PREVIEW_BOUND_INPUT_CLASS,
  STAT_GRID_HEADER_CLASS,
  STAT_GRID_NUMBER_CLASS,
  STAT_GRID_ROW_CLASS,
  STAT_GRID_CARD_CLASS,
  STAT_GRID_SECTION_CLASS,
} from '@/components/sidebar/item-preview/preview-classes';
import { t, type I18nKey } from '@/utils/i18n';
import { runIfNotComposing } from '@/utils/ime';
import {
  SIMILAR_SEARCH_GOALS,
  SIMILAR_SEARCH_SCOPES,
  SIMILAR_TOLERANCE_BOUNDS,
  WEAPON_MODES,
  resetPropertyThreshold,
  resetStatThreshold,
  setBudget,
  setGoal,
  setPropertiesOff,
  setPropertyEnabled,
  setPropertyLimit,
  setPropertyThreshold,
  setScope,
  setStatDomain,
  setStatLimit,
  setStatRole,
  setStatThreshold,
  setTolerance,
  setWeaponMode,
  type DraftProperty,
  type DraftStat,
  type SimilarBudget,
  type SimilarSearchDraft,
  type SimilarSearchGoal,
  type SimilarSearchScope,
  type TierLadder,
  type WeaponMode,
} from '@/utils/similar-item-search';
import type { PoeVersion } from '@/utils/trade-context';
import SimilarBudgetField from './SimilarBudgetField.vue';
import SimilarDraftStatRow from './SimilarDraftStatRow.vue';
import SimilarDroppedNotice from './SimilarDroppedNotice.vue';
import {
  TOLERANCE_PRESETS,
  domainChoiceOf,
  droppedStatLabels,
  formatOptionalNumber,
  parseDraftNumberInput,
  parseDraftNumberText,
  predictedDroppedKeys,
  syncDraftInputText,
  type DraftLineTranslator,
  type SimilarBoundField,
  type SimilarStatBound,
} from './draft-rows';

/** 草稿欄寬：勾選｜名稱｜來源｜階級｜最小｜最大｜還原與必要（欄首與每一列共用） */
const SIMILAR_STAT_GRID =
  'var(--checkbox-size,18px) minmax(0,1fr) 3.75rem 3rem var(--pxd-preview-bound-input-width,68px) var(--pxd-preview-bound-input-width,68px) calc(var(--control-height-sm)*2)';

const PROPERTY_BOUNDS: readonly SimilarStatBound[] = ['min', 'max'];

/** 找相似面板的草稿編輯：目標／範圍／容忍度／預算、詞綴（帶入、必要、型態、階級、最小／最大）、屬性與武器比較方式 */
const {
  draft,
  version = 'poe1',
  disabled = false,
  canReset = false,
  tierLadders = {},
  translateLine,
} = defineProps<{
  draft: SimilarSearchDraft;
  version?: PoeVersion;
  disabled?: boolean;
  canReset?: boolean;
  tierLadders?: Readonly<Record<string, TierLadder>>;
  translateLine?: DraftLineTranslator;
}>();

const emit = defineEmits<{
  update: [update: (draft: SimilarSearchDraft) => SimilarSearchDraft];
  reset: [];
}>();

const weaponModes = computed(() =>
  WEAPON_MODES.filter((mode) => draft.properties.some((property) => property.id === mode)),
);

const COMPARE_OFF = 'none';
const DEFENCE_PROPERTIES: readonly DraftProperty['id'][] = ['ar', 'ev', 'es', 'ward'];
const DEFENCE_COMPARE = ['on', 'off'] as const;

/** 武器切換列目前的選項：不比較時是 `none` */
const weaponModeValue = computed(() => (draft.propertiesOff ? COMPARE_OFF : draft.weaponMode));

/** 防具有防禦屬性時才顯示「比較／不比」 */
const hasDefenceProperties = computed(
  () =>
    !draft.weaponMode &&
    draft.properties.some((property) => DEFENCE_PROPERTIES.includes(property.id)),
);

const tolerancePresetValue = computed(() =>
  TOLERANCE_PRESETS.includes(draft.tolerance as (typeof TOLERANCE_PRESETS)[number])
    ? String(draft.tolerance)
    : '',
);

const statCounts = computed(() => {
  let required = 0;
  let reference = 0;
  for (const stat of draft.stats) {
    if (stat.role === 'required') required += 1;
    else if (stat.role === 'reference') reference += 1;
  }
  return { required, reference, total: draft.stats.length };
});

const enabledPropertyCount = computed(
  () => draft.properties.filter((property) => property.enabled).length,
);

const predictedDropped = computed(() => new Set(predictedDroppedKeys(draft)));
const predictedDroppedLabels = computed(() =>
  droppedStatLabels([...predictedDropped.value], draft, translateLine),
);

const propertyLabel = (property: DraftProperty): string =>
  t(`similarSearch.property.${property.id}` as I18nKey);

/** 屬性一律越高越好：最小是門檻、最大是上限 */
const propertyBoundValue = (property: DraftProperty, bound: SimilarStatBound): number | undefined =>
  bound === 'min' ? property.threshold : property.limit;

function selectGoal(value: unknown): void {
  if (typeof value !== 'string' || !SIMILAR_SEARCH_GOALS.includes(value as SimilarSearchGoal)) {
    return;
  }
  emit('update', (draft) => setGoal(draft, value as SimilarSearchGoal));
}

function selectScope(value: unknown): void {
  if (typeof value !== 'string' || !SIMILAR_SEARCH_SCOPES.includes(value as SimilarSearchScope)) {
    return;
  }
  emit('update', (draft) => setScope(draft, value as SimilarSearchScope));
}

function selectTolerancePreset(value: unknown): void {
  if (typeof value !== 'string' || value === '') return;
  const parsed = Number(value);
  if (Number.isFinite(parsed)) emit('update', (draft) => setTolerance(draft, parsed));
}

function selectWeaponMode(value: unknown): void {
  if (value === COMPARE_OFF) {
    emit('update', (draft) => setPropertiesOff(draft, true));
    return;
  }
  if (typeof value !== 'string' || !WEAPON_MODES.includes(value as WeaponMode)) return;
  emit('update', (draft) => setWeaponMode(draft, value as WeaponMode));
}

function selectDefenceCompare(value: unknown): void {
  if (value !== 'on' && value !== 'off') return;
  emit('update', (draft) => setPropertiesOff(draft, value === 'off'));
}

function toggleStat(stat: DraftStat, checked: boolean): void {
  emit('update', (draft) => setStatRole(draft, stat.key, checked ? 'reference' : 'ignored'));
}

function toggleRequired(stat: DraftStat): void {
  const role = stat.role === 'required' ? 'reference' : 'required';
  emit('update', (draft) => setStatRole(draft, stat.key, role));
}

function selectDomain(stat: DraftStat, prefix: string): void {
  const choice = domainChoiceOf(stat, prefix);
  if (choice) emit('update', (draft) => setStatDomain(draft, stat.key, choice));
}

function commitStatBound(
  stat: DraftStat,
  field: SimilarBoundField,
  value: number | undefined,
): void {
  emit('update', (draft) =>
    field === 'threshold'
      ? setStatThreshold(draft, stat.key, value)
      : setStatLimit(draft, stat.key, value),
  );
}

function resetStatBound(stat: DraftStat): void {
  emit('update', (draft) => resetStatThreshold(draft, stat.key));
}

const toleranceDraft = shallowRef<string>(String(draft.tolerance));
watch(
  () => draft.tolerance,
  (next) => {
    toleranceDraft.value = String(next);
  },
);

const propertyBoundDrafts = reactive<Record<string, string>>({});
const lastPropertyValues = new Map<string, number | undefined>();
const propertyDraftKey = (id: DraftProperty['id'], bound: SimilarStatBound): string =>
  `${id}:${bound}`;

watch(
  () => draft.properties,
  (properties) => {
    const activeKeys = new Set<string>();
    for (const property of properties) {
      for (const bound of PROPERTY_BOUNDS) {
        const key = propertyDraftKey(property.id, bound);
        activeKeys.add(key);
        const value = propertyBoundValue(property, bound);
        if (!lastPropertyValues.has(key) || lastPropertyValues.get(key) !== value) {
          lastPropertyValues.set(key, value);
          propertyBoundDrafts[key] = formatOptionalNumber(value);
        }
      }
    }
    for (const key of [...lastPropertyValues.keys()]) {
      if (!activeKeys.has(key)) {
        lastPropertyValues.delete(key);
        delete propertyBoundDrafts[key];
      }
    }
  },
  { immediate: true },
);

function onToleranceModelUpdate(payload: string | number): void {
  toleranceDraft.value = String(payload);
}

/** 容忍度在合法範圍內即刻反應，讓下方門檻數字即時跳動 */
function handleToleranceInput(event: Event): void {
  const parsed = parseDraftNumberInput(event);
  if (
    typeof parsed === 'number' &&
    parsed >= SIMILAR_TOLERANCE_BOUNDS.min &&
    parsed <= SIMILAR_TOLERANCE_BOUNDS.max &&
    parsed !== draft.tolerance
  ) {
    emit('update', (current) => setTolerance(current, parsed));
  }
}

/** 失焦／送出時夾限並同步回寫草稿文字，避免無效或超界輸入在 passive Input 內殘留 */
function commitTolerance(event: Event): void {
  const input = event.target instanceof HTMLInputElement ? event.target : null;
  const parsed = input ? parseDraftNumberInput(event) : parseDraftNumberText(toleranceDraft.value);
  if (typeof parsed !== 'number') {
    syncDraftInputText(
      toleranceDraft.value,
      String(draft.tolerance),
      (next) => {
        toleranceDraft.value = next;
      },
      input,
    );
    return;
  }
  const clamped = Math.round(
    Math.min(SIMILAR_TOLERANCE_BOUNDS.max, Math.max(SIMILAR_TOLERANCE_BOUNDS.min, parsed)),
  );
  syncDraftInputText(
    toleranceDraft.value,
    String(clamped),
    (next) => {
      toleranceDraft.value = next;
    },
    input,
  );
  if (clamped !== draft.tolerance) {
    emit('update', (current) => setTolerance(current, clamped));
  }
}

function onPropertyBoundModelUpdate(
  property: DraftProperty,
  bound: SimilarStatBound,
  payload: string | number,
): void {
  propertyBoundDrafts[propertyDraftKey(property.id, bound)] = String(payload);
}

function handlePropertyBoundInput(
  property: DraftProperty,
  bound: SimilarStatBound,
  event: Event,
): void {
  const parsed = parseDraftNumberInput(event);
  if (parsed === 'incomplete' || parsed === 'invalid') return;
  if (parsed !== propertyBoundValue(property, bound)) {
    emit('update', (draft) =>
      bound === 'min'
        ? setPropertyThreshold(draft, property.id, parsed)
        : setPropertyLimit(draft, property.id, parsed),
    );
  }
}

function commitPropertyBound(property: DraftProperty, bound: SimilarStatBound, event: Event): void {
  const key = propertyDraftKey(property.id, bound);
  const input = event.target instanceof HTMLInputElement ? event.target : null;
  const parsed = input
    ? parseDraftNumberInput(event)
    : parseDraftNumberText(propertyBoundDrafts[key] ?? '');
  const current = propertyBoundValue(property, bound);
  if (parsed === 'incomplete' || parsed === 'invalid') {
    syncDraftInputText(
      propertyBoundDrafts[key] ?? '',
      formatOptionalNumber(current),
      (next) => {
        propertyBoundDrafts[key] = next;
      },
      input,
    );
    return;
  }
  syncDraftInputText(
    propertyBoundDrafts[key] ?? '',
    formatOptionalNumber(parsed),
    (next) => {
      propertyBoundDrafts[key] = next;
    },
    input,
  );
  if (parsed !== current) {
    emit('update', (draft) =>
      bound === 'min'
        ? setPropertyThreshold(draft, property.id, parsed)
        : setPropertyLimit(draft, property.id, parsed),
    );
  }
}

function updateBudget(budget: SimilarBudget | undefined): void {
  emit('update', (draft) => setBudget(draft, budget));
}

function blurTarget(event: Event): void {
  (event.target as HTMLInputElement).blur();
}
</script>

<template>
  <div class="flex flex-col" data-similar-draft :style="{ '--pxd-stat-grid': SIMILAR_STAT_GRID }">
    <!-- 核心參數：固定寬度的標籤欄，控制項全部從同一條線開始 -->
    <section
      :class="[
        STAT_GRID_SECTION_CLASS,
        'grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-[var(--pxd-space-sm)] gap-y-[var(--pxd-space-xs)] px-[var(--pxd-pane-padding)] py-[var(--pxd-space-sm)] text-[length:var(--pxd-font-secondary)]',
      ]"
      data-similar-settings
    >
      <span class="text-muted-foreground">{{ t('similarSearch.goal') }}</span>
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        class="justify-self-start"
        :model-value="draft.goal"
        :disabled="disabled"
        @update:model-value="selectGoal"
      >
        <ToggleGroupItem
          v-for="goal in SIMILAR_SEARCH_GOALS"
          :key="goal"
          :value="goal"
          :data-similar-goal="goal"
          :title="t(`similarSearch.goal.${goal}Title` as I18nKey)"
          :aria-pressed="draft.goal === goal"
          >{{ t(`similarSearch.goal.${goal}` as I18nKey) }}</ToggleGroupItem
        >
      </ToggleGroup>

      <span class="text-muted-foreground">{{ t('similarSearch.scope') }}</span>
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        class="justify-self-start"
        :model-value="draft.scope"
        :disabled="disabled"
        @update:model-value="selectScope"
      >
        <ToggleGroupItem
          v-for="scope in SIMILAR_SEARCH_SCOPES"
          :key="scope"
          :value="scope"
          :data-similar-scope="scope"
          :aria-pressed="draft.scope === scope"
          >{{ t(`similarSearch.scope.${scope}`) }}</ToggleGroupItem
        >
      </ToggleGroup>

      <span class="text-muted-foreground">{{ t('similarSearch.tolerance') }}</span>
      <div class="inline-flex items-center gap-[var(--pxd-space-sm)] justify-self-start">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          :model-value="tolerancePresetValue"
          :disabled="disabled"
          @update:model-value="selectTolerancePreset"
        >
          <ToggleGroupItem
            v-for="preset in TOLERANCE_PRESETS"
            :key="preset"
            :value="String(preset)"
            :data-similar-tolerance-preset="preset"
            class="tabular-nums"
            >{{ preset }}%</ToggleGroupItem
          >
        </ToggleGroup>
        <label
          class="inline-flex items-center gap-[var(--pxd-space-xs)]"
          :title="t('similarSearch.toleranceCustomTitle')"
        >
          <Input
            size="sm"
            type="number"
            :class="PREVIEW_BOUND_INPUT_CLASS"
            data-similar-tolerance
            :min="SIMILAR_TOLERANCE_BOUNDS.min"
            :max="SIMILAR_TOLERANCE_BOUNDS.max"
            :model-value="toleranceDraft"
            :disabled="disabled"
            :aria-label="t('similarSearch.toleranceCustomTitle')"
            @update:model-value="onToleranceModelUpdate"
            @input="handleToleranceInput"
            @change="commitTolerance"
            @blur="commitTolerance"
            @keydown.enter="runIfNotComposing($event, () => blurTarget($event), { prevent: true })"
          />
          <span class="text-[length:var(--pxd-font-caption)] text-muted-foreground">%</span>
        </label>
      </div>

      <span class="text-muted-foreground">{{ t('similarSearch.budget') }}</span>
      <SimilarBudgetField
        :budget="draft.budget"
        :version="version"
        :disabled="disabled"
        @update="updateBudget"
      />
    </section>

    <!-- 搜尋前複雜度預警：編輯當下即時提示會被略過的低優先詞綴 -->
    <div
      v-if="predictedDroppedLabels.length > 0"
      :class="[STAT_GRID_SECTION_CLASS, 'px-[var(--pxd-pane-padding)] py-[var(--pxd-space-xs)]']"
    >
      <SimilarDroppedNotice
        data-similar-dropped-preview
        :title="t('similarSearch.droppedPreview', { count: String(predictedDroppedLabels.length) })"
        :labels="predictedDroppedLabels"
      />
    </div>

    <!-- 詞綴：卡片；欄首（標頭列）與每一列共用 --pxd-stat-grid -->
    <section :class="STAT_GRID_CARD_CLASS" data-similar-stats>
      <div :class="STAT_GRID_HEADER_CLASS">
        <span aria-hidden="true" />
        <span class="flex min-w-0 items-baseline gap-[var(--pxd-space-xs)]">
          <span class="text-[length:var(--pxd-font-secondary)] font-semibold text-foreground">{{
            t('similarSearch.stats')
          }}</span>
          <span class="tabular-nums">
            <template v-if="statCounts.required > 0">{{
              t('similarSearch.statsCountWithRequired', {
                reference: String(statCounts.reference),
                required: String(statCounts.required),
                total: String(statCounts.total),
              })
            }}</template>
            <template v-else>{{ statCounts.reference }}/{{ statCounts.total }}</template>
          </span>
        </span>
        <span :class="STAT_GRID_NUMBER_CLASS">{{ t('similarSearch.column.source') }}</span>
        <span class="text-center">{{ t('similarSearch.column.tier') }}</span>
        <span :class="STAT_GRID_NUMBER_CLASS">{{ t('tierDropdown.minPlaceholder') }}</span>
        <span :class="STAT_GRID_NUMBER_CLASS">{{ t('tierDropdown.maxPlaceholder') }}</span>
        <span class="flex justify-end">
          <Button
            v-if="canReset"
            variant="ghost"
            size="icon-sm"
            data-similar-reset
            :disabled="disabled"
            :title="t('similarSearch.resetDraftTitle')"
            :aria-label="t('similarSearch.resetDraft')"
            @click="emit('reset')"
          >
            <RotateCcw aria-hidden="true" />
          </Button>
        </span>
      </div>

      <SimilarDraftStatRow
        v-for="stat in draft.stats"
        :key="stat.key"
        :stat="stat"
        :version="version"
        :disabled="disabled"
        :will-drop="predictedDropped.has(stat.key)"
        :ladder="tierLadders[stat.key]"
        :translate-line="translateLine"
        @toggle="(checked) => toggleStat(stat, checked)"
        @toggle-required="toggleRequired(stat)"
        @select-domain="(prefix) => selectDomain(stat, prefix)"
        @commit-bound="(field, value) => commitStatBound(stat, field, value)"
        @reset-threshold="resetStatBound(stat)"
      />
    </section>

    <!-- 屬性（武器／防具數值）：同一組欄寬，階級欄留白 -->
    <section
      v-if="draft.properties.length > 0"
      :class="STAT_GRID_CARD_CLASS"
      data-similar-properties
    >
      <div :class="STAT_GRID_HEADER_CLASS">
        <span aria-hidden="true" />
        <span class="flex min-w-0 items-baseline gap-[var(--pxd-space-xs)]">
          <span class="text-[length:var(--pxd-font-secondary)] font-semibold text-foreground">{{
            t('similarSearch.properties')
          }}</span>
          <span class="tabular-nums">{{ enabledPropertyCount }}/{{ draft.properties.length }}</span>
        </span>
        <span :class="STAT_GRID_NUMBER_CLASS">{{ t('similarSearch.column.source') }}</span>
        <span aria-hidden="true" />
        <span :class="STAT_GRID_NUMBER_CLASS">{{ t('tierDropdown.minPlaceholder') }}</span>
        <span :class="STAT_GRID_NUMBER_CLASS">{{ t('tierDropdown.maxPlaceholder') }}</span>
        <span aria-hidden="true" />
      </div>

      <div
        v-if="draft.weaponMode && weaponModes.length > 0"
        class="flex items-center gap-[var(--pxd-space-sm)] border-t border-border/60 px-[var(--pxd-space-sm)] py-[var(--pxd-space-xs)] text-[length:var(--pxd-font-secondary)]"
      >
        <span class="shrink-0 text-muted-foreground">{{ t('similarSearch.weaponMode') }}</span>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          :model-value="weaponModeValue"
          :disabled="disabled"
          @update:model-value="selectWeaponMode"
        >
          <ToggleGroupItem
            v-for="mode in weaponModes"
            :key="mode"
            :value="mode"
            :data-similar-weapon-mode="mode"
            :aria-pressed="weaponModeValue === mode"
            :title="t(`similarSearch.weaponModeTitle.${mode}`)"
            >{{ t(`similarSearch.property.${mode}`) }}</ToggleGroupItem
          >
          <ToggleGroupItem
            :value="COMPARE_OFF"
            :data-similar-weapon-mode="COMPARE_OFF"
            :aria-pressed="weaponModeValue === COMPARE_OFF"
            :title="t('similarSearch.weaponModeTitle.none')"
            >{{ t('similarSearch.compareOff') }}</ToggleGroupItem
          >
        </ToggleGroup>
      </div>

      <div
        v-if="hasDefenceProperties"
        class="flex items-center gap-[var(--pxd-space-sm)] border-t border-border/60 px-[var(--pxd-space-sm)] py-[var(--pxd-space-xs)] text-[length:var(--pxd-font-secondary)]"
      >
        <span class="shrink-0 text-muted-foreground">{{ t('similarSearch.defenceMode') }}</span>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          :model-value="draft.propertiesOff ? 'off' : 'on'"
          :disabled="disabled"
          @update:model-value="selectDefenceCompare"
        >
          <ToggleGroupItem
            v-for="choice in DEFENCE_COMPARE"
            :key="choice"
            :value="choice"
            :data-similar-defence-compare="choice"
            :aria-pressed="(draft.propertiesOff ? 'off' : 'on') === choice"
            :title="t(`similarSearch.defenceModeTitle.${choice}`)"
            >{{
              t(choice === 'on' ? 'similarSearch.compareOn' : 'similarSearch.compareOff')
            }}</ToggleGroupItem
          >
        </ToggleGroup>
      </div>

      <div
        v-for="property in draft.properties"
        :key="property.id"
        :class="[STAT_GRID_ROW_CLASS, property.enabled ? '' : 'text-muted-foreground']"
        :data-similar-property="property.id"
      >
        <Checkbox
          :model-value="property.enabled"
          :disabled="disabled"
          :aria-label="propertyLabel(property)"
          @update:model-value="
            (value) =>
              emit('update', (current) => setPropertyEnabled(current, property.id, value === true))
          "
        />
        <span
          class="min-w-0 truncate"
          :class="property.enabled ? 'text-foreground' : 'opacity-60'"
          >{{ propertyLabel(property) }}</span
        >
        <span
          :class="[
            STAT_GRID_NUMBER_CLASS,
            'truncate text-[length:var(--pxd-font-body)] text-muted-foreground',
          ]"
          :title="t('similarSearch.sourceValue', { value: String(property.value) })"
          >{{ property.value }}</span
        >
        <span aria-hidden="true" />
        <Input
          v-for="bound in PROPERTY_BOUNDS"
          :key="bound"
          size="sm"
          type="number"
          inputmode="decimal"
          step="any"
          data-property-bound
          :data-bound="bound"
          :data-customized="property.customized ? 'true' : undefined"
          :class="[PREVIEW_BOUND_INPUT_CLASS, 'w-full']"
          :placeholder="
            t(bound === 'min' ? 'tierDropdown.minPlaceholder' : 'tierDropdown.maxPlaceholder')
          "
          :model-value="propertyBoundDrafts[propertyDraftKey(property.id, bound)] ?? ''"
          :disabled="disabled || !property.enabled"
          :aria-label="
            t(bound === 'min' ? 'tierDropdown.minPlaceholder' : 'tierDropdown.maxPlaceholder')
          "
          @update:model-value="onPropertyBoundModelUpdate(property, bound, $event)"
          @input="handlePropertyBoundInput(property, bound, $event)"
          @change="commitPropertyBound(property, bound, $event)"
          @blur="commitPropertyBound(property, bound, $event)"
          @keydown.enter="runIfNotComposing($event, () => blurTarget($event), { prevent: true })"
        />
        <div class="inline-flex items-center justify-end">
          <Button
            size="icon-sm"
            variant="ghost"
            data-similar-reset-property-bound
            :class="property.customized && property.enabled ? '' : 'invisible'"
            :disabled="disabled || !property.customized || !property.enabled"
            :title="t('similarSearch.resetBoundTitle')"
            :aria-label="t('similarSearch.resetBoundTitle')"
            @click="emit('update', (current) => resetPropertyThreshold(current, property.id))"
          >
            <RotateCcw aria-hidden="true" />
          </Button>
        </div>
      </div>
    </section>
  </div>
</template>

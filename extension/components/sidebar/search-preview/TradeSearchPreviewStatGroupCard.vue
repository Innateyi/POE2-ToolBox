<script setup lang="ts">
import { computed } from 'vue';
import { Plus } from '@lucide/vue';
import {
  rangeText,
  STAT_GROUP_TYPE_LABELS,
  statFilterRangeText,
} from '@/components/injected/criteria-overlay-labels';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { isWeightedGroupType, type CriteriaOverlayStatGroup } from '@/utils/criteria-overlay';
import { t } from '@/utils/i18n';
import type { PoeVersion } from '@/utils/trade-context';
import {
  isGroupValueEditable,
  isNumericStatFilter,
  STAT_GROUP_TYPES,
  type StatFilterBound,
  type StatGroupType,
} from '@/utils/trade-query-tuning';
import PreviewStatRow, { type PreviewStatBounds } from '../item-preview/PreviewStatRow.vue';
import StatGroupTypeSelect from '../item-preview/StatGroupTypeSelect.vue';
import {
  PREVIEW_BOUND_INPUT_CLASS,
  PREVIEW_CARD_CLASS,
  PREVIEW_GROUP_HEADER_CLASS,
} from '../item-preview/preview-classes';
import { formatStatTitle } from './search-preview-context';

export interface DisplayedStatGroupRow {
  readonly filter: CriteriaOverlayStatGroup['filters'][number];
  readonly domain: string | null;
  readonly lines: readonly string[];
  readonly domains: readonly string[];
}

const {
  group,
  groupIndex,
  rows,
  gameVersion,
  canTune,
  canOverlay,
  overlayBusy,
  isSingleStatGroupOnly,
} = defineProps<{
  group: CriteriaOverlayStatGroup;
  groupIndex: number;
  rows: readonly DisplayedStatGroupRow[];
  gameVersion: PoeVersion | undefined;
  canTune: boolean;
  canOverlay: boolean;
  overlayBusy: boolean;
  isSingleStatGroupOnly: boolean;
}>();

const emit = defineEmits<{
  overlay: [];
  setGroupDisabled: [disabled: boolean];
  setGroupBound: [bound: 'min' | 'max', value: number | null];
  setGroupType: [type: StatGroupType];
  setFilterDisabled: [filterIndex: number, disabled: boolean];
  setFilterBound: [filterIndex: number, bound: StatFilterBound, value: number | null];
  setFilterDomain: [filterIndex: number, domain: string, allowed: readonly string[]];
}>();

const groupTypeLabel = computed(() => STAT_GROUP_TYPE_LABELS[group.type] ?? group.type);

/** 群組類別選單：市集支援的類別；原本是不認得的類別時保留在最前面 */
const groupTypeOptions = computed(() => {
  const known: readonly string[] = STAT_GROUP_TYPES;
  return known.includes(group.type) ? [...known] : [group.type, ...known];
});

function boundInputValue(value: unknown): string | number {
  return typeof value === 'number' || typeof value === 'string' ? value : '';
}

/** 數值型條件可編輯下限／上限；選項型條件不能改 */
function statBounds(filter: CriteriaOverlayStatGroup['filters'][number]): PreviewStatBounds | null {
  if (!isNumericStatFilter(filter)) return null;
  const toBound = (value: unknown) =>
    typeof value === 'number' || typeof value === 'string' ? value : undefined;
  return { min: toBound(filter.value?.min), max: toBound(filter.value?.max) };
}

function statWeight(
  filter: CriteriaOverlayStatGroup['filters'][number],
): number | string | undefined {
  const value = filter.value?.weight;
  return typeof value === 'number' || typeof value === 'string' ? value : undefined;
}

function parseBoundInput(event: Event): number | null {
  const raw = (event.target as HTMLInputElement).value.trim();
  if (raw === '') return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function handleGroupBoundInput(bound: 'min' | 'max', event: Event): void {
  const input = event.target as HTMLInputElement;
  if (input.validity?.badInput) return;
  const raw = input.value.trim();
  if (raw === '-' || raw.endsWith('.')) return;
  if (raw === '') {
    emit('setGroupBound', bound, null);
    return;
  }
  const parsed = Number(raw);
  if (Number.isFinite(parsed)) emit('setGroupBound', bound, parsed);
}

function blurInputTarget(event: Event): void {
  (event.target as HTMLInputElement).blur();
}
</script>

<template>
  <div
    :class="[
      'preview-stat-group',
      PREVIEW_CARD_CLASS,
      group.disabled ? 'opacity-60 grayscale' : '',
    ]"
    :data-stat-group-index="groupIndex"
    :data-disabled="group.disabled ? 'true' : undefined"
  >
    <div :class="['preview-stat-group-header', PREVIEW_GROUP_HEADER_CLASS]">
      <Checkbox
        v-if="canTune"
        data-test="preview-stat-group-toggle"
        :model-value="!group.disabled"
        :aria-label="groupTypeLabel"
        @update:model-value="(val) => emit('setGroupDisabled', val !== true)"
      />
      <StatGroupTypeSelect
        v-if="canTune"
        class="preview-stat-group-type"
        data-test="preview-stat-group-type"
        :type="group.type"
        :options="groupTypeOptions"
        @select="(type) => emit('setGroupType', type)"
      />
      <span
        v-else
        class="preview-stat-group-type whitespace-nowrap font-semibold text-foreground"
        >{{ groupTypeLabel }}</span
      >
      <span
        v-if="group.disabled"
        class="preview-stat-group-disabled whitespace-nowrap rounded-sm bg-muted px-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)] text-muted-foreground"
        >{{ t('searchPreview.statGroup.disabled') }}</span
      >
      <span class="whitespace-nowrap text-[length:var(--pxd-font-caption)] text-muted-foreground"
        >{{ group.filters.length }}
        {{
          group.filters.length === 1
            ? t('criteriaOverlay.statGroup.filterUnitSingle')
            : t('criteriaOverlay.statGroup.filterUnitPlural')
        }}</span
      >
      <!-- 群組數值靠右，與下方詞綴列的上下限欄對齊 -->
      <span class="ml-auto inline-flex items-center gap-[var(--pxd-space-xs)]">
        <Button
          v-if="canOverlay && !isSingleStatGroupOnly"
          variant="ghost"
          size="sm"
          class="preview-overlay-btn px-[var(--pxd-space-xs)] text-foreground/85"
          data-test="preview-overlay-stat-group"
          :title="t('searchPreview.action.overlayStatGroupTitle')"
          :disabled="overlayBusy"
          @click="emit('overlay')"
        >
          <Plus aria-hidden="true" />{{ t('searchPreview.action.overlay') }}
        </Button>
        <span
          v-if="canTune && isGroupValueEditable(group.type)"
          class="inline-flex items-center gap-[var(--pxd-space-xs)]"
        >
          <Input
            size="sm"
            type="number"
            inputmode="decimal"
            step="any"
            data-test="preview-stat-group-min"
            :class="PREVIEW_BOUND_INPUT_CLASS"
            :model-value="boundInputValue(group.value?.min)"
            :placeholder="t('tierDropdown.minPlaceholder')"
            :disabled="Boolean(group.disabled)"
            :aria-label="t('tierDropdown.minPlaceholder')"
            @input="(e: Event) => handleGroupBoundInput('min', e)"
            @change="(e: Event) => emit('setGroupBound', 'min', parseBoundInput(e))"
            @keydown.enter.prevent="blurInputTarget"
          />
          <Input
            size="sm"
            type="number"
            inputmode="decimal"
            step="any"
            data-test="preview-stat-group-max"
            :class="PREVIEW_BOUND_INPUT_CLASS"
            :model-value="boundInputValue(group.value?.max)"
            :placeholder="t('tierDropdown.maxPlaceholder')"
            :disabled="Boolean(group.disabled)"
            :aria-label="t('tierDropdown.maxPlaceholder')"
            @input="(e: Event) => handleGroupBoundInput('max', e)"
            @change="(e: Event) => emit('setGroupBound', 'max', parseBoundInput(e))"
            @keydown.enter.prevent="blurInputTarget"
          />
        </span>
        <span
          v-else-if="rangeText(group.value)"
          class="whitespace-nowrap font-mono text-foreground"
          >{{ rangeText(group.value) }}</span
        >
      </span>
    </div>
    <PreviewStatRow
      v-for="(item, idx) in rows"
      :key="idx"
      :domain="item.domain"
      :domains="item.domains"
      :domain-disabled="Boolean(group.disabled)"
      :version="gameVersion"
      :lines="item.lines"
      :title="formatStatTitle(item.lines, item.filter.id)"
      wrap
      :checked="canTune ? !item.filter.disabled : undefined"
      :toggle-disabled="Boolean(group.disabled)"
      :show-weight="canTune && isWeightedGroupType(group.type)"
      :weight="statWeight(item.filter)"
      :bounds="canTune ? statBounds(item.filter) : null"
      :bounds-disabled="Boolean(item.filter.disabled || group.disabled)"
      :range-text="statFilterRangeText(item.filter.value, group.type)"
      :dimmed="Boolean(item.filter.disabled)"
      @toggle="(checked) => emit('setFilterDisabled', idx, !checked)"
      @select-domain="(domain) => emit('setFilterDomain', idx, domain, item.domains)"
      @commit-weight="(value) => emit('setFilterBound', idx, 'weight', value)"
      @commit-bound="(bound, value) => emit('setFilterBound', idx, bound, value)"
    />
  </div>
</template>

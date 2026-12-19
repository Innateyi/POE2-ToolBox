<script setup lang="ts">
import { computed } from 'vue';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { t } from '@/utils/i18n';
import {
  toStatDomainKey,
  getStatDomainBadgeLabel,
  getStatDomainStyle,
  shouldShowStatDomainBadge,
  STAT_DOMAIN_BADGE_CLASS,
} from '@/utils/stat-domain';
import type { PoeVersion } from '@/utils/trade-context';
import StatDomainMenu from '../stat-domain/StatDomainMenu.vue';
import { PREVIEW_BOUND_INPUT_CLASS, PREVIEW_STAT_ROW_CLASS } from './preview-classes';

export type PreviewStatBound = 'min' | 'max';
export interface PreviewStatBounds {
  min?: number | string;
  max?: number | string;
}

/**
 * 物品預覽的一列詞綴（PoB 物品預覽、書籤／歷史搜尋預覽共用）：勾選、網域標籤（可切換時為
 * 選單）、詞綴文字與下限／上限。兩邊各自把資料轉成這些 props，事件再轉回各自的調整方式。
 * 額外屬性（例如 data-*）套在列的根元素上。
 */
const {
  domain = null,
  domains = [],
  domainDisabled = false,
  version = 'poe1',
  lines,
  title,
  wrap = false,
  checked = undefined,
  reserveToggle = false,
  toggleDisabled = false,
  toggleAriaLabel,
  bounds = null,
  showWeight = false,
  weight,
  boundsDisabled = false,
  rangeText = '',
  dimmed = false,
} = defineProps<{
  /** 網域前綴（`explicit`、`fractured`…）；決定標籤與顏色 */
  domain?: string | null;
  /** 可切換的網域前綴（含目前的）；兩種以上時標籤變成選單 */
  domains?: readonly string[];
  domainDisabled?: boolean;
  version?: PoeVersion;
  lines: readonly string[];
  /** 滑過詞綴文字時的提示（例如市集代碼） */
  title?: string;
  /** 長句換行顯示（PoB 詞綴）；否則每行截斷 */
  wrap?: boolean;
  /** 是否帶入搜尋；undefined 表示這一列不能勾選 */
  checked?: boolean;
  /** 不能勾選時保留勾選框的空間，讓文字對齊 */
  reserveToggle?: boolean;
  toggleDisabled?: boolean;
  toggleAriaLabel?: string;
  /** 可編輯的下限／上限；null 表示不能改 */
  bounds?: PreviewStatBounds | null;
  /** 是否在最小／最大前顯示可編輯的權重輸入框（加權總和群組） */
  showWeight?: boolean;
  /** 詞綴的權重值 */
  weight?: number | string;
  boundsDisabled?: boolean;
  /** 不能編輯時顯示的範圍文字 */
  rangeText?: string;
  /** 未帶入搜尋時淡化 */
  dimmed?: boolean;
}>();

const emit = defineEmits<{
  toggle: [checked: boolean];
  'select-domain': [domain: string];
  'commit-bound': [bound: PreviewStatBound, value: number | null];
  'commit-weight': [value: number | null];
}>();

const BOUNDS: readonly PreviewStatBound[] = ['min', 'max'];

const domainKey = computed(() => toStatDomainKey(domain));
const canSwitchDomain = computed(() => domains.length > 1 && Boolean(domain));
const badgeLabel = computed(() =>
  shouldShowStatDomainBadge(domainKey.value)
    ? getStatDomainBadgeLabel(domainKey.value, version)
    : null,
);
/** 未勾選（不納入搜尋）的詞綴文字淡出，勾選中的才用來源顏色 */
const textClass = computed(() => {
  if (checked === false) return 'text-muted-foreground';
  return shouldShowStatDomainBadge(domainKey.value) ? 'pxd-stat-domain-text' : 'text-foreground';
});

function parseNumericEvent(
  event: Event,
  skipIncomplete: boolean,
): { commit: boolean; value: number | null } {
  const input = event.target as HTMLInputElement;
  if (input.validity?.badInput) return { commit: false, value: null };
  const raw = input.value.trim();
  if (skipIncomplete && (raw === '-' || raw.endsWith('.'))) {
    return { commit: false, value: null };
  }
  if (raw === '') return { commit: true, value: null };
  const value = Number(raw);
  return Number.isFinite(value) ? { commit: true, value } : { commit: false, value: null };
}

function commitBound(bound: PreviewStatBound, event: Event): void {
  const parsed = parseNumericEvent(event, false);
  if (parsed.commit) emit('commit-bound', bound, parsed.value);
}

/** 輸入當下即時同步草稿，跳過未輸入完的負號或小數點結尾 */
function handleBoundInput(bound: PreviewStatBound, event: Event): void {
  const parsed = parseNumericEvent(event, true);
  if (parsed.commit) emit('commit-bound', bound, parsed.value);
}

function commitWeight(event: Event): void {
  const parsed = parseNumericEvent(event, false);
  if (parsed.commit) emit('commit-weight', parsed.value);
}

function handleWeightInput(event: Event): void {
  const parsed = parseNumericEvent(event, true);
  if (parsed.commit) emit('commit-weight', parsed.value);
}

function blurTarget(event: Event): void {
  (event.target as HTMLInputElement).blur();
}
</script>

<template>
  <div
    class="preview-stat-row"
    :class="[PREVIEW_STAT_ROW_CLASS, dimmed ? 'opacity-60' : '']"
    :data-stat-domain="domain ?? undefined"
    :data-searched="checked === undefined ? undefined : checked ? 'true' : 'false'"
    :style="getStatDomainStyle(domainKey)"
  >
    <div class="flex min-w-0 flex-1 items-center gap-[var(--pxd-space-sm)]">
      <Checkbox
        v-if="checked !== undefined"
        data-stat-toggle
        :model-value="checked"
        :disabled="toggleDisabled"
        :aria-label="toggleAriaLabel ?? lines.join(' ')"
        @update:model-value="(value) => emit('toggle', value === true)"
      />
      <span
        v-else-if="reserveToggle"
        class="size-[var(--checkbox-size,18px)] shrink-0"
        aria-hidden="true"
      />
      <StatDomainMenu
        v-if="canSwitchDomain"
        data-stat-domain-trigger
        :domain="domain!"
        :domains="domains"
        :version="version"
        :disabled="domainDisabled"
        @select="(value) => emit('select-domain', value)"
      />
      <span
        v-else-if="badgeLabel"
        :class="['stat-domain-badge', STAT_DOMAIN_BADGE_CLASS]"
        :data-stat-domain="domain ?? undefined"
        >{{ badgeLabel }}</span
      >
      <span class="stat-name flex min-w-0 flex-1 flex-col" :class="textClass" :title="title">
        <span
          v-for="(line, index) in lines"
          :key="index"
          class="stat-line"
          :class="wrap ? 'break-words' : 'truncate'"
          >{{ line }}</span
        >
      </span>
    </div>
    <span
      v-if="showWeight || bounds"
      class="inline-flex shrink-0 items-center gap-[var(--pxd-space-xs)]"
    >
      <Input
        v-if="showWeight"
        size="sm"
        type="number"
        inputmode="decimal"
        step="any"
        data-stat-bound
        data-bound="weight"
        :class="PREVIEW_BOUND_INPUT_CLASS"
        :model-value="weight ?? ''"
        :placeholder="t('searchPreview.statFilter.weightPlaceholder')"
        :disabled="boundsDisabled"
        :aria-label="t('searchPreview.statFilter.weightPlaceholder')"
        @input="handleWeightInput($event)"
        @change="commitWeight($event)"
        @keydown.enter.prevent="blurTarget"
      />
      <template v-if="bounds">
        <Input
          v-for="bound in BOUNDS"
          :key="bound"
          size="sm"
          type="number"
          inputmode="decimal"
          step="any"
          data-stat-bound
          :data-bound="bound"
          :class="PREVIEW_BOUND_INPUT_CLASS"
          :model-value="bounds[bound] ?? ''"
          :placeholder="
            t(bound === 'min' ? 'tierDropdown.minPlaceholder' : 'tierDropdown.maxPlaceholder')
          "
          :disabled="boundsDisabled"
          :aria-label="
            t(bound === 'min' ? 'tierDropdown.minPlaceholder' : 'tierDropdown.maxPlaceholder')
          "
          @input="handleBoundInput(bound, $event)"
          @change="commitBound(bound, $event)"
          @keydown.enter.prevent="blurTarget"
        />
      </template>
    </span>
    <span v-else-if="rangeText" class="stat-range shrink-0 font-mono text-foreground">{{
      rangeText
    }}</span>
  </div>
</template>

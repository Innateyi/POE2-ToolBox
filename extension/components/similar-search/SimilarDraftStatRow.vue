<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import { AlertTriangle, Lock, LockOpen, RotateCcw } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import StatDomainMenu from '@/components/sidebar/stat-domain/StatDomainMenu.vue';
import {
  PREVIEW_BOUND_INPUT_CLASS,
  STAT_GRID_NUMBER_CLASS,
  STAT_GRID_ROW_CLASS,
} from '@/components/sidebar/item-preview/preview-classes';
import { t } from '@/utils/i18n';
import { runIfNotComposing } from '@/utils/ime';
import type { DraftStat, TierLadder, TierLadderStep } from '@/utils/similar-item-search';
import {
  getStatDomainBadgeLabel,
  getStatDomainStyle,
  shouldShowStatDomainBadge,
  STAT_DOMAIN_BADGE_CLASS,
  toStatDomainKey,
} from '@/utils/stat-domain';
import type { PoeVersion } from '@/utils/trade-context';
import SimilarTierSelect from './SimilarTierSelect.vue';
import {
  formatOptionalNumber,
  parseDraftNumberInput,
  parseDraftNumberText,
  pseudoStatLabel,
  statBoundField,
  statBoundValue,
  statDisplayLines,
  statDomainProps,
  syncDraftInputText,
  type DraftLineTranslator,
  type SimilarBoundField,
  type SimilarStatBound,
} from './draft-rows';

/**
 * 找相似草稿的一列詞綴，欄位與 `SimilarDraftEditor` 的欄首對齊：
 * 勾選｜詞綴（網域標籤、文字、會被略過的警示）｜來源數值｜階級｜最小｜最大｜還原與必要。
 * 欄寬由外層的 `--pxd-stat-grid` 決定。
 */
const {
  stat,
  version = 'poe1',
  disabled = false,
  willDrop = false,
  ladder,
  translateLine,
} = defineProps<{
  stat: DraftStat;
  version?: PoeVersion;
  disabled?: boolean;
  willDrop?: boolean;
  /** 依 mods-tiers.json 算出的階級表；有的話階級欄是選單 */
  ladder?: TierLadder;
  translateLine?: DraftLineTranslator;
}>();

const emit = defineEmits<{
  toggle: [checked: boolean];
  'toggle-required': [];
  'select-domain': [prefix: string];
  'commit-bound': [field: SimilarBoundField, value: number | undefined];
  'reset-threshold': [];
}>();

const BOUNDS: readonly SimilarStatBound[] = ['min', 'max'];

const domainProps = computed(() => statDomainProps(stat));
const domainKey = computed(() => toStatDomainKey(domainProps.value.domain));
const canSwitchDomain = computed(
  () => domainProps.value.domains.length > 1 && Boolean(domainProps.value.domain),
);
const badgeLabel = computed(() =>
  shouldShowStatDomainBadge(domainKey.value)
    ? getStatDomainBadgeLabel(domainKey.value, version)
    : null,
);
/** 未勾選（不納入搜尋）的詞綴文字淡出，和物品預覽一致 */
const textClass = computed(() => {
  if (stat.role === 'ignored') return 'text-muted-foreground';
  return shouldShowStatDomainBadge(domainKey.value) ? 'pxd-stat-domain-text' : 'text-foreground';
});
const lines = computed(() => statDisplayLines(stat.text, translateLine));
const pseudoLabel = computed(() => pseudoStatLabel(stat));
const title = computed(() => [pseudoLabel.value, ...lines.value].filter(Boolean).join(' / '));
const isRequired = computed(() => stat.role === 'required');
const isIgnored = computed(() => stat.role === 'ignored');

const boundDrafts = reactive<Record<SimilarStatBound, string>>({
  min: '',
  max: '',
});

watch(
  () => [stat.key, statBoundValue(stat, 'min'), statBoundValue(stat, 'max')] as const,
  ([, minValue, maxValue]) => {
    boundDrafts.min = formatOptionalNumber(minValue);
    boundDrafts.max = formatOptionalNumber(maxValue);
  },
  { immediate: true },
);

function onBoundModelUpdate(bound: SimilarStatBound, payload: string | number): void {
  boundDrafts[bound] = String(payload);
}

function handleBoundInput(bound: SimilarStatBound, event: Event): void {
  const field = statBoundField(stat, bound);
  const parsed = parseDraftNumberInput(event);
  if (field === null || parsed === 'incomplete' || parsed === 'invalid') return;
  if (parsed !== statBoundValue(stat, bound)) {
    emit('commit-bound', field, parsed);
  }
}

function commitBound(bound: SimilarStatBound, event: Event): void {
  const input = event.target instanceof HTMLInputElement ? event.target : null;
  const field = statBoundField(stat, bound);
  const parsed = input ? parseDraftNumberInput(event) : parseDraftNumberText(boundDrafts[bound]);
  const current = statBoundValue(stat, bound);
  if (field === null || parsed === 'incomplete' || parsed === 'invalid') {
    syncDraftInputText(
      boundDrafts[bound],
      formatOptionalNumber(current),
      (next) => {
        boundDrafts[bound] = next;
      },
      input,
    );
    return;
  }
  syncDraftInputText(
    boundDrafts[bound],
    formatOptionalNumber(parsed),
    (next) => {
      boundDrafts[bound] = next;
    },
    input,
  );
  if (parsed !== current) {
    emit('commit-bound', field, parsed);
  }
}

function selectTier(step: TierLadderStep): void {
  emit('commit-bound', 'threshold', step.floor);
}

function blurTarget(event: Event): void {
  (event.target as HTMLInputElement).blur();
}
</script>

<template>
  <div
    class="preview-stat-row"
    :class="[
      STAT_GRID_ROW_CLASS,
      isIgnored ? 'text-muted-foreground' : '',
      isRequired ? 'bg-primary/[0.06] shadow-[inset_2px_0_0_var(--primary)]' : '',
    ]"
    :data-similar-stat="stat.key"
    :data-stat-domain="domainProps.domain"
    :data-stat-role="stat.role"
    :data-searched="isIgnored ? 'false' : 'true'"
    :style="getStatDomainStyle(domainKey)"
  >
    <Checkbox
      data-stat-toggle
      :model-value="!isIgnored"
      :disabled="disabled"
      :aria-label="title"
      @update:model-value="(value) => emit('toggle', value === true)"
    />

    <div
      class="flex min-w-0 items-center gap-[var(--pxd-space-xs)]"
      :class="isIgnored ? 'opacity-60' : ''"
    >
      <StatDomainMenu
        v-if="canSwitchDomain"
        data-stat-domain-trigger
        :domain="domainProps.domain"
        :domains="domainProps.domains"
        :version="version"
        :disabled="disabled"
        @select="(value) => emit('select-domain', value)"
      />
      <span
        v-else-if="badgeLabel"
        :class="['stat-domain-badge', STAT_DOMAIN_BADGE_CLASS]"
        :data-stat-domain="domainProps.domain"
        >{{ badgeLabel }}</span
      >
      <span class="stat-name flex min-w-0 flex-1 flex-col" :class="textClass" :title="title">
        <span v-if="pseudoLabel" data-similar-pseudo-label class="break-words">{{
          pseudoLabel
        }}</span>
        <span
          v-for="(line, index) in lines"
          :key="index"
          class="stat-line break-words"
          :class="pseudoLabel ? 'text-[length:var(--pxd-font-caption)] text-muted-foreground' : ''"
          >{{ line }}</span
        >
      </span>
      <AlertTriangle
        v-if="willDrop && !isIgnored"
        data-similar-will-drop
        class="size-[var(--control-icon-sm)] shrink-0 text-destructive"
        :aria-label="t('similarSearch.willDropTitle')"
      />
    </div>

    <span
      data-similar-source-value
      :class="[
        STAT_GRID_NUMBER_CLASS,
        'truncate text-[length:var(--pxd-font-body)] text-muted-foreground',
      ]"
      :title="
        stat.valueless ? undefined : t('similarSearch.sourceValue', { value: String(stat.value) })
      "
      >{{ stat.valueless ? '' : stat.value }}</span
    >

    <SimilarTierSelect
      :ladder="ladder"
      :source-tier="stat.tier"
      :threshold="stat.threshold"
      :disabled="disabled || isIgnored || stat.valueless"
      @select="selectTier"
    />

    <template v-if="!stat.valueless">
      <Input
        v-for="bound in BOUNDS"
        :key="bound"
        size="sm"
        type="number"
        inputmode="decimal"
        step="any"
        data-stat-bound
        :data-bound="bound"
        :data-bound-field="statBoundField(stat, bound)"
        :data-customized="stat.customized ? 'true' : undefined"
        :class="[PREVIEW_BOUND_INPUT_CLASS, 'w-full']"
        :model-value="boundDrafts[bound]"
        :placeholder="
          t(bound === 'min' ? 'tierDropdown.minPlaceholder' : 'tierDropdown.maxPlaceholder')
        "
        :disabled="disabled || isIgnored"
        :aria-label="
          t(bound === 'min' ? 'tierDropdown.minPlaceholder' : 'tierDropdown.maxPlaceholder')
        "
        @update:model-value="onBoundModelUpdate(bound, $event)"
        @input="handleBoundInput(bound, $event)"
        @change="commitBound(bound, $event)"
        @blur="commitBound(bound, $event)"
        @keydown.enter="runIfNotComposing($event, () => blurTarget($event), { prevent: true })"
      />
    </template>
    <template v-else>
      <span
        class="col-span-2 text-center text-[length:var(--pxd-font-caption)] text-muted-foreground"
        >{{ t('similarSearch.valuelessBound') }}</span
      >
    </template>

    <div class="inline-flex items-center justify-end">
      <Button
        size="icon-sm"
        variant="ghost"
        data-similar-reset-bound
        :class="stat.customized && !isIgnored ? '' : 'invisible'"
        :disabled="disabled || !stat.customized || isIgnored"
        :title="t('similarSearch.resetBoundTitle')"
        :aria-label="t('similarSearch.resetBoundTitle')"
        @click="emit('reset-threshold')"
      >
        <RotateCcw aria-hidden="true" />
      </Button>
      <Button
        size="icon-sm"
        variant="ghost"
        data-similar-required
        :class="
          isRequired
            ? 'text-primary'
            : 'opacity-60 hover:opacity-100 group-hover/stat-row:opacity-100'
        "
        :title="
          isRequired ? t('similarSearch.requiredActiveTitle') : t('similarSearch.requiredTitle')
        "
        :aria-label="t('similarSearch.required')"
        :aria-pressed="isRequired"
        :disabled="disabled || isIgnored"
        @click="emit('toggle-required')"
      >
        <Lock v-if="isRequired" aria-hidden="true" />
        <LockOpen v-else aria-hidden="true" />
      </Button>
    </div>
  </div>
</template>

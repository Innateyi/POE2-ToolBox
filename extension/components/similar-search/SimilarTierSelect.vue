<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef } from 'vue';
import { ChevronDown } from '@lucide/vue';
import { SelectTrigger } from 'reka-ui';
import { Select, SelectContent, SelectItem } from '@/components/ui/select';
import { trackNestedMenuOpen } from '@/components/sidebar/stat-domain/nested-menu-guard';
import { t } from '@/utils/i18n';
import { tierOfThreshold, type TierLadder, type TierLadderStep } from '@/utils/similar-item-search';

/**
 * 找相似草稿的階級欄：顯示目前門檻落在哪一階，打開後列出同裝備類別的每一階範圍，
 * 選一階就把門檻設成該階下限（負數詞綴為上限）。沒有階級表時只顯示來源物品的階級。
 */
const {
  ladder,
  sourceTier,
  threshold,
  disabled = false,
} = defineProps<{
  ladder?: TierLadder;
  /** 物品資料上的階級（沒有階級表時顯示） */
  sourceTier?: number;
  threshold?: number;
  disabled?: boolean;
}>();

const emit = defineEmits<{ select: [step: TierLadderStep] }>();

const currentTier = computed(() => (ladder ? tierOfThreshold(ladder, threshold) : sourceTier));
const sourceLadderTier = computed(() => ladder?.sourceTier ?? sourceTier);

/** 觸發鈕文字：門檻低於最低階下限時顯示 `<T最低階`（容忍度常把門檻放到來源階級以下） */
const triggerLabel = computed(() => {
  if (currentTier.value !== undefined) return `T${currentTier.value}`;
  const lowest = ladder?.steps.at(-1);
  return threshold !== undefined && lowest ? `<T${lowest.tier}` : '—';
});

const rangeText = (step: TierLadderStep): string =>
  step.lo === step.hi ? String(step.lo) : `${step.lo} – ${step.hi}`;

const isOpen = shallowRef(false);
function onOpenChange(open: boolean): void {
  if (open === isOpen.value) return;
  isOpen.value = open;
  trackNestedMenuOpen(open);
}
onBeforeUnmount(() => onOpenChange(false));

function onSelect(value: unknown): void {
  onOpenChange(false);
  const step = ladder?.steps.find((candidate) => String(candidate.tier) === String(value));
  if (step) emit('select', step);
}
</script>

<template>
  <Select
    v-if="ladder && ladder.steps.length > 0"
    :open="isOpen"
    :model-value="currentTier !== undefined ? String(currentTier) : undefined"
    :disabled="disabled"
    @update:open="onOpenChange"
    @update:model-value="onSelect"
  >
    <SelectTrigger as-child>
      <button
        type="button"
        data-similar-tier-select
        class="inline-flex h-[calc(var(--control-height-sm)-4px)] w-full items-center justify-between gap-px rounded-sm border border-border/60 bg-background/75 px-[var(--pxd-space-xs)] text-[length:var(--pxd-font-micro)] font-semibold tabular-nums transition-colors hover:border-input hover:bg-background disabled:cursor-not-allowed disabled:border-transparent disabled:bg-transparent"
        :title="t('similarSearch.tierSelectTitle')"
        :aria-label="t('similarSearch.tierSelectTitle')"
      >
        <span>{{ triggerLabel }}</span>
        <ChevronDown class="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
    </SelectTrigger>
    <SelectContent align="end" class="min-w-44">
      <SelectItem
        v-for="step in ladder.steps"
        :key="step.tier"
        :value="String(step.tier)"
        data-similar-tier-option
        :data-tier="step.tier"
      >
        <span class="grid w-full grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-x-2">
          <span class="font-semibold tabular-nums">T{{ step.tier }}</span>
          <span class="tabular-nums text-muted-foreground">{{ rangeText(step) }}</span>
          <span
            v-if="step.tier === sourceLadderTier"
            class="text-[length:var(--pxd-font-micro)] text-primary"
            >{{ t('similarSearch.tierSourceMark') }}</span
          >
        </span>
      </SelectItem>
    </SelectContent>
  </Select>
  <span
    v-else-if="sourceTier !== undefined"
    data-similar-tier
    class="text-center text-[length:var(--pxd-font-micro)] font-semibold tabular-nums text-muted-foreground"
    :title="t('similarSearch.tierTitle', { tier: String(sourceTier) })"
    >T{{ sourceTier }}</span
  >
  <span v-else class="text-center text-muted-foreground/50" aria-hidden="true">—</span>
</template>

<script setup lang="ts">
/**
 * PoE 2 符文覆寫（Rune Override）精簡列摘要（供釘選物品列與搜尋結果看板列共用）。
 */
import { Lock } from '@lucide/vue';
import type { NormalizedOverrideSummary } from '@/utils/poe2-item-normalizer';

const { summary, expanded, prefix } = defineProps<{
  summary: NormalizedOverrideSummary;
  expanded: boolean;
  prefix: 'pinned-item' | 'board-entry';
}>();
</script>

<template>
  <span
    :data-pinned-item-override="prefix === 'pinned-item' ? '' : undefined"
    :data-board-entry-override="prefix === 'board-entry' ? '' : undefined"
    :title="summary.tooltip"
    class="inline-flex max-w-full flex-wrap items-baseline gap-x-[var(--pxd-space-sm)] text-[length:var(--pxd-font-micro)] leading-snug tabular-nums"
  >
    <span class="font-medium" :class="summary.isDown ? 'text-destructive' : 'text-primary'"
      >{{ summary.label }} → {{ summary.valueText }} ({{ summary.diffText }})</span
    >
    <span
      v-if="summary.lockedSockets > 0"
      :data-pinned-item-override-lock="prefix === 'pinned-item' ? '' : undefined"
      :data-board-entry-override-lock="prefix === 'board-entry' ? '' : undefined"
      class="inline-flex items-center gap-[var(--pxd-space-xs)] text-muted-foreground"
    >
      <Lock class="size-[1em] shrink-0" aria-hidden="true" />
      <span>{{ summary.lockedSockets }}</span>
    </span>
    <span
      v-if="summary.effectiveCostText"
      :data-pinned-item-effective-cost="prefix === 'pinned-item' ? '' : undefined"
      :data-board-entry-effective-cost="prefix === 'board-entry' ? '' : undefined"
      class="text-muted-foreground"
      >· {{ summary.effectiveCostText }}</span
    >
    <span
      v-if="expanded && summary.planText"
      :data-pinned-item-override-plan="prefix === 'pinned-item' ? '' : undefined"
      :data-board-entry-override-plan="prefix === 'board-entry' ? '' : undefined"
      class="text-muted-foreground"
      >· {{ summary.planText }}</span
    >
  </span>
</template>

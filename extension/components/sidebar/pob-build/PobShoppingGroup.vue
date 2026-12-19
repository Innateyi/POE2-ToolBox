<script setup lang="ts">
import { computed } from 'vue';
import { ChevronDown } from '@lucide/vue';
import { t } from '@/utils/i18n';
import { getPobGroupStats } from '../pob-workspace';
import PobShoppingRow from './PobShoppingRow.vue';
import type { ShoppingGroup } from './pob-build-view';
import { formatPobSlot } from './pob-slot-label';

const { buildId, group, collapsed } = defineProps<{
  buildId: string;
  group: ShoppingGroup;
  collapsed: boolean;
}>();

const emit = defineEmits<{
  toggleCollapsed: [];
}>();

const stats = computed(() => getPobGroupStats(group));

const title = computed(() => {
  if (group.kind === 'equipment') return t('pobBuild.group.equipment');
  return group.slot
    ? t('pobBuild.group.gemSlot', { slot: formatPobSlot(group.slot) })
    : t('pobBuild.group.gemLink', { skill: group.skill ?? '' });
});
</script>

<template>
  <section
    class="flex flex-col bg-card border-b border-border last:border-b-0"
    :data-pob-build-group="group.kind"
    :data-pob-build-group-id="group.id"
  >
    <h4
      role="button"
      tabindex="0"
      data-pob-build-group-toggle
      :aria-expanded="!collapsed"
      :aria-label="t('pobBuild.toggleGroupAria', { name: title })"
      :class="{ 'border-b border-border': !collapsed }"
      class="m-0 flex cursor-pointer items-center justify-between gap-[var(--pxd-space-sm)] bg-[color-mix(in_srgb,var(--muted)_35%,var(--card))] hover:bg-[color-mix(in_srgb,var(--muted)_55%,var(--card))] px-[var(--pxd-space-md)] py-[var(--pxd-space-sm)] text-[length:var(--pxd-font-body)] font-bold text-foreground select-none transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      @click="emit('toggleCollapsed')"
      @keydown.enter.prevent="emit('toggleCollapsed')"
      @keydown.space.prevent="emit('toggleCollapsed')"
    >
      <span class="min-w-0 truncate">{{ title }}</span>
      <span
        class="inline-flex shrink-0 items-center gap-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)] font-semibold tabular-nums"
        :class="stats.allDone ? 'text-primary' : 'text-muted-foreground'"
        data-pob-build-group-count
      >
        <span>{{ stats.countLabel }}</span>
        <ChevronDown
          class="size-[var(--control-icon-sm,14px)] transition-transform duration-150"
          :class="{ '-rotate-90': collapsed }"
          aria-hidden="true"
        />
      </span>
    </h4>

    <template v-if="!collapsed">
      <PobShoppingRow v-for="row in group.rows" :key="row.key" :build-id="buildId" :row="row" />
    </template>
  </section>
</template>

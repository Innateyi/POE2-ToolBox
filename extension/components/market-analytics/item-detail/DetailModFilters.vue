<script setup lang="ts">
import { computed, shallowRef } from 'vue';
import { Search, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { t } from '@/utils/i18n';
import type { ModFilters, ModSummary, ModValueFilter } from '../sales-workspace/item-detail';
import InfoHint from '../InfoHint.vue';
import { formatModValue } from './detail-format';

/**
 * 數值篩選側欄：每條詞綴左側附明確的方形勾選指示器（點詞綴名稱切換必備篩選），
 * 數值範圍輸入框對齊 trade-skin 控制項且隱藏微調箭頭；階級按鈕顯示啟用狀態且再點一次取消。
 */
const props = defineProps<{
  mods: readonly ModSummary[];
  filters: ModFilters;
  matched: number;
  total: number;
}>();
const emit = defineEmits<{
  set: [key: string, filter: ModValueFilter | undefined];
  clear: [];
}>();

const COLLAPSED_ROWS = 12;
const expanded = shallowRef(false);
const filterQuery = shallowRef('');

/** 有篩選的詞綴最前、具篩選區分力的詞綴（有數值範圍或非每筆皆有）居次、全體完全相同的靜態詞綴沉底 */
const ordered = computed(() => {
  const needle = filterQuery.value.trim().toLowerCase();
  const base = needle
    ? props.mods.filter((mod) => mod.label.toLowerCase().includes(needle))
    : props.mods;
  const isUniversalStatic = (mod: ModSummary) =>
    props.total > 1 && mod.count >= props.total && !hasRange(mod) && !mod.corruption;
  const active = base.filter((mod) => props.filters.has(mod.key));
  const rest = base.filter((mod) => !props.filters.has(mod.key));
  return [
    ...active,
    ...rest.filter((mod) => !isUniversalStatic(mod)),
    ...rest.filter((mod) => isUniversalStatic(mod)),
  ];
});
const visible = computed(() =>
  expanded.value || filterQuery.value.trim()
    ? ordered.value
    : ordered.value.slice(0, COLLAPSED_ROWS),
);

const hasRange = (mod: ModSummary) =>
  mod.valued > 0 && mod.min !== undefined && mod.max !== undefined && mod.min !== mod.max;

const isTierActive = (mod: ModSummary, span: { min: number; max: number }) => {
  const active = props.filters.get(mod.key);
  return active !== undefined && active.min === span.min && active.max === span.max;
};

const toggleTier = (mod: ModSummary, span: { min: number; max: number }) => {
  emit('set', mod.key, isTierActive(mod, span) ? undefined : { min: span.min, max: span.max });
};

const parseBound = (raw: string): number | undefined => {
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : undefined;
};

const onBound = (mod: ModSummary, edge: 'min' | 'max', event: Event) => {
  const current = props.filters.get(mod.key) ?? {};
  let min = edge === 'min' ? parseBound((event.target as HTMLInputElement).value) : current.min;
  let max = edge === 'max' ? parseBound((event.target as HTMLInputElement).value) : current.max;
  if (min !== undefined && max !== undefined && min > max) [min, max] = [max, min];
  emit(
    'set',
    mod.key,
    min === undefined && max === undefined
      ? undefined
      : { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) },
  );
};

const togglePresence = (mod: ModSummary) =>
  emit('set', mod.key, props.filters.has(mod.key) ? undefined : {});

const INPUT =
  'ma-field h-[var(--control-height-sm)] min-w-0 flex-1 px-2 text-[length:var(--pxd-font-control)] tabular-nums';
</script>

<template>
  <section class="ma-panel flex min-w-0 flex-col" data-ma-detail-filters>
    <header class="ma-panel-header flex items-center justify-between gap-2 px-4 py-2.5">
      <h3
        class="ma-section-title m-0 flex items-center gap-1.5 text-[length:var(--pxd-font-section-title)]"
      >
        {{ t('marketAnalytics.detail.filter.title') }}
        <InfoHint
          :text="t('marketAnalytics.detail.filter.caption')"
          :label="t('marketAnalytics.detail.filter.hintLabel')"
        />
      </h3>
      <span class="flex items-center gap-2">
        <span
          class="text-[length:var(--pxd-font-caption)] tabular-nums text-muted-foreground"
          data-ma-detail-filter-count
          >{{ t('marketAnalytics.detail.filter.matched', { matched, total }) }}</span
        >
        <Button
          v-if="filters.size > 0"
          variant="outline"
          size="sm"
          data-ma-detail-filter-clear
          @click="emit('clear')"
          >{{ t('marketAnalytics.detail.filter.clear') }}</Button
        >
      </span>
    </header>

    <div
      v-if="mods.length > 8 || filterQuery"
      class="border-b border-[var(--pxd-o-divider-soft)] px-3 py-2"
    >
      <div class="relative flex items-center">
        <Search
          class="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          :model-value="filterQuery"
          size="sm"
          class="w-full pl-8 pr-7"
          :placeholder="t('marketAnalytics.detail.filter.search')"
          :aria-label="t('marketAnalytics.detail.filter.search')"
          @update:model-value="filterQuery = String($event)"
        />
        <button
          v-if="filterQuery"
          type="button"
          class="absolute right-1.5 inline-flex size-5 cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-muted-foreground hover:text-foreground"
          :aria-label="t('marketAnalytics.detail.filter.clear')"
          @click="filterQuery = ''"
        >
          <X class="size-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>

    <ul class="m-0 flex list-none flex-col p-0">
      <li
        v-for="mod in visible"
        :key="mod.key"
        :data-ma-detail-filter="mod.key"
        :data-active="filters.has(mod.key) ? 'true' : undefined"
        class="flex flex-col gap-2 border-b border-[var(--pxd-o-divider-soft)] px-4 py-2.5 transition-colors last:border-b-0"
        :class="filters.has(mod.key) ? 'ma-lead-accent bg-[var(--pxd-o-selected)]' : ''"
      >
        <div class="flex items-start gap-2">
          <button
            type="button"
            :aria-pressed="filters.has(mod.key)"
            class="group flex min-w-0 flex-1 cursor-pointer items-start gap-2 border-0 bg-transparent p-0 text-left text-[length:var(--pxd-font-secondary)] text-inherit hover:text-[var(--pxd-o-title,var(--foreground))] focus-visible:outline focus-visible:outline-1 focus-visible:outline-ring"
            data-ma-detail-filter-require
            @click="togglePresence(mod)"
          >
            <!-- 官方帳本風格的方形勾選指示器，讓「點擊詞綴作為必備條件」直覺可見 -->
            <span
              aria-hidden="true"
              class="mt-0.5 flex size-4 shrink-0 items-center justify-center border bg-[var(--pxd-o-well)] transition-colors"
              :class="
                filters.has(mod.key)
                  ? 'border-[var(--pxd-o-mark,var(--primary))]'
                  : 'border-[var(--pxd-o-divider)] group-hover:border-[var(--pxd-o-edge-strong)]'
              "
            >
              <span
                v-if="filters.has(mod.key)"
                class="size-2 bg-[var(--pxd-o-mark,var(--primary))]"
              />
            </span>
            <span
              class="min-w-0 flex-1 leading-snug"
              :class="[
                mod.corruption
                  ? 'text-[var(--pxd-corrupted)]'
                  : filters.has(mod.key)
                    ? 'text-[var(--pxd-o-title,var(--foreground))]'
                    : '',
                filters.has(mod.key) ? 'font-medium' : '',
              ]"
            >
              {{ mod.label }}
            </span>
          </button>
          <span
            class="shrink-0 pt-0.5 text-[length:var(--pxd-font-micro)] tabular-nums text-muted-foreground"
          >
            <template v-if="mod.min !== undefined && mod.max !== undefined">
              {{
                mod.min === mod.max
                  ? formatModValue(mod.min)
                  : `${formatModValue(mod.min)}–${formatModValue(mod.max)}`
              }}
              ·
            </template>
            {{ t('marketAnalytics.detail.salesCount', { count: mod.count }) }}
          </span>
        </div>

        <div v-if="hasRange(mod)" class="flex flex-col gap-1.5 pl-6">
          <div class="flex items-center gap-1.5">
            <input
              type="number"
              inputmode="decimal"
              step="any"
              :class="INPUT"
              :value="filters.get(mod.key)?.min ?? ''"
              :placeholder="formatModValue(mod.min)"
              :aria-label="t('marketAnalytics.detail.filter.min', { mod: mod.label })"
              data-ma-detail-filter-min
              @change="onBound(mod, 'min', $event)"
            />
            <span class="text-muted-foreground">–</span>
            <input
              type="number"
              inputmode="decimal"
              step="any"
              :class="INPUT"
              :value="filters.get(mod.key)?.max ?? ''"
              :placeholder="formatModValue(mod.max)"
              :aria-label="t('marketAnalytics.detail.filter.max', { mod: mod.label })"
              data-ma-detail-filter-max
              @change="onBound(mod, 'max', $event)"
            />
          </div>

          <div
            v-if="mod.tiers && mod.tiers.length > 0"
            class="flex flex-wrap items-center gap-1 text-[length:var(--pxd-font-micro)]"
          >
            <button
              v-for="span in mod.tiers"
              :key="span.tier"
              type="button"
              :data-active="isTierActive(mod, span) ? 'true' : undefined"
              :aria-pressed="isTierActive(mod, span)"
              :title="
                t('marketAnalytics.detail.filter.tierTitle', {
                  tier: span.tier,
                  min: formatModValue(span.min),
                  max: formatModValue(span.max),
                })
              "
              class="ma-chip cursor-pointer px-1.5 py-0.5 tabular-nums"
              :data-ma-detail-filter-tier="span.tier"
              @click="toggleTier(mod, span)"
            >
              <span class="font-medium">T{{ span.tier }}</span>
              <span class="opacity-70"> · {{ span.count }}</span>
            </button>
          </div>
        </div>
      </li>
    </ul>

    <div
      v-if="ordered.length > COLLAPSED_ROWS && !filterQuery.trim()"
      class="border-t border-[var(--pxd-o-divider-soft)] px-4 py-2"
    >
      <Button variant="ghost" size="sm" class="w-full" @click="expanded = !expanded">
        {{
          expanded
            ? t('marketAnalytics.detail.filter.showLess')
            : t('marketAnalytics.detail.filter.showAll', { count: ordered.length })
        }}
      </Button>
    </div>
  </section>
</template>

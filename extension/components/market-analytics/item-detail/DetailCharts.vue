<script setup lang="ts">
import { computed } from 'vue';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { t } from '@/utils/i18n';
import type { ItemDetail, ModPriceSeries } from '../sales-workspace/item-detail';
import { formatDateTime, formatDivine, formatDivineValue } from '../format';
import InfoHint from '../InfoHint.vue';
import DetailScatterPlot, { type ScatterPoint } from './DetailScatterPlot.vue';
import { formatModValue, formatShortDate, timeTicks, sequentialColor } from './detail-format';

/**
 * 詳細檢視雙圖分析面板：左右並列呈現「售價走勢」與「詞綴數值與售價」，上方共用「觀察詞綴」選單與色階圖例，
 * 兩張圖語意直接連動，並釋放垂直高度讓下方售出明細表進入首屏。只畫實際售出，不畫行情線或趨勢線。
 */
const props = defineProps<{
  detail: ItemDetail;
  focusMod: string | null;
  focusSeries: ModPriceSeries;
  focusValues: ReadonlyMap<string, number>;
  /** 物品卡釘選中的那一筆，點放大 */
  pinned: string | null;
}>();
/** `summary` 取那一點在這張圖上的數值，放在物品卡上方 */
type Summary = () => readonly string[];
const emit = defineEmits<{
  focus: [key: string];
  enter: [itemId: string, event: Event, summary: Summary];
  leave: [];
  pin: [itemId: string, event: Event, summary: Summary];
}>();

const focusOptions = computed(() => props.detail.mods.filter((mod) => mod.valued >= 2));
const focused = computed(() => props.detail.mods.find((mod) => mod.key === props.focusMod));
const onFocus = (value: unknown) => {
  if (typeof value === 'string') emit('focus', value);
};

const valueRange = computed(() => {
  const values = [...props.focusValues.values()];
  return values.length > 0
    ? { min: Math.min(...values), max: Math.max(...values) }
    : { min: 0, max: 0 };
});

const priceLines = computed(() => {
  const map = new Map<string, readonly string[]>();
  for (const point of props.detail.points) {
    if (point.value === undefined) continue;
    const modValue = props.focusValues.get(point.itemId);
    map.set(point.itemId, [
      formatDateTime(point.soldAt),
      t('marketAnalytics.detail.chart.priceLine', { value: formatDivine(point.value) }),
      ...(focused.value && modValue !== undefined
        ? [
            t('marketAnalytics.detail.chart.modLine', {
              mod: focused.value.label,
              value: formatModValue(modValue),
            }),
          ]
        : []),
    ]);
  }
  return map;
});

const pricePoints = computed((): ScatterPoint[] =>
  props.detail.points.flatMap((point) => {
    if (point.value === undefined) return [];
    const modValue = props.focusValues.get(point.itemId);
    const color = sequentialColor(modValue, valueRange.value.min, valueRange.value.max);
    return [
      {
        id: point.itemId,
        x: point.soldAt,
        y: point.value,
        faded: !point.matches,
        ...(color ? { color } : {}),
      },
    ];
  }),
);

const modPoints = computed((): ScatterPoint[] =>
  props.focusSeries.points.map((point) => ({ id: point.itemId, x: point.x, y: point.y })),
);
const modLines = computed(
  () =>
    new Map(
      props.focusSeries.points.map((point) => [
        point.itemId,
        [
          t('marketAnalytics.detail.chart.modLine', {
            mod: focused.value?.label ?? '',
            value: formatModValue(point.x),
          }),
          t('marketAnalytics.detail.chart.priceLine', { value: formatDivine(point.y) }),
        ] as readonly string[],
      ]),
    ),
);

const priceSummary =
  (id: string): Summary =>
  () =>
    priceLines.value.get(id) ?? [];
const modSummary =
  (id: string): Summary =>
  () =>
    modLines.value.get(id) ?? [];
</script>

<template>
  <div class="ma-panel flex min-w-0 flex-col" data-ma-detail-charts>
    <!-- 共用觀察詞綴控制列：同時驅動左圖的點色階與右圖的 X 軸 -->
    <div
      v-if="focusOptions.length > 0"
      class="ma-panel-header flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
    >
      <div class="flex min-w-0 flex-wrap items-center gap-2">
        <span class="text-[length:var(--pxd-font-caption)] text-muted-foreground">
          {{ t('marketAnalytics.detail.chart.focusLabel') }}
        </span>
        <Select :model-value="focusMod ?? undefined" @update:model-value="onFocus">
          <SelectTrigger
            size="sm"
            class="w-auto max-w-[340px]"
            data-ma-detail-focus
            :aria-label="t('marketAnalytics.detail.chart.focusLabel')"
          >
            <SelectValue :placeholder="t('marketAnalytics.detail.chart.focusLabel')" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="mod in focusOptions" :key="mod.key" :value="mod.key">
              {{ mod.label }}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
      <span
        v-if="focused && focusValues.size > 0"
        class="inline-flex items-center gap-2 text-[length:var(--pxd-font-caption)] tabular-nums text-muted-foreground"
        data-ma-detail-color-legend
      >
        <span>{{ formatModValue(valueRange.min) }}</span>
        <span
          class="inline-block h-2 w-16 border border-[var(--pxd-o-divider-soft)]"
          aria-hidden="true"
          :style="{
            background:
              'linear-gradient(to right, color-mix(in oklab, var(--pxd-o-mark, var(--primary)) 15%, var(--pxd-o-muted, var(--muted-foreground))), var(--pxd-o-mark, var(--primary)))',
          }"
        />
        <span>{{ formatModValue(valueRange.max) }}</span>
      </span>
    </div>

    <div
      class="grid grid-cols-1 divide-y divide-[var(--pxd-o-divider-soft)] md:grid-cols-2 md:divide-x md:divide-y-0"
    >
      <section class="flex min-w-0 flex-col gap-2 p-4">
        <header class="flex items-center justify-between gap-2">
          <h3
            class="ma-section-title m-0 flex items-center gap-1.5 text-[length:var(--pxd-font-secondary)]"
          >
            {{ t('marketAnalytics.detail.chart.priceTitle') }}
            <InfoHint
              :text="t('marketAnalytics.detail.chart.priceCaption')"
              :label="t('marketAnalytics.detail.chart.priceHintLabel')"
            />
          </h3>
        </header>
        <DetailScatterPlot
          :points="pricePoints"
          :format-x="formatShortDate"
          :x-ticks="timeTicks"
          :format-y="formatDivineValue"
          :highlighted="pinned"
          :label="t('marketAnalytics.detail.chart.priceTitle')"
          zero-based
          @enter="(id, event) => emit('enter', id, event, priceSummary(id))"
          @leave="emit('leave')"
          @pin="(id, event) => emit('pin', id, event, priceSummary(id))"
        />
      </section>

      <section class="flex min-w-0 flex-col gap-2 p-4">
        <header class="flex items-center justify-between gap-2">
          <h3
            class="ma-section-title m-0 flex items-center gap-1.5 text-[length:var(--pxd-font-secondary)]"
          >
            {{ t('marketAnalytics.detail.chart.modTitle') }}
            <InfoHint
              :text="t('marketAnalytics.detail.chart.modCaption')"
              :label="t('marketAnalytics.detail.chart.modHintLabel')"
            />
          </h3>
        </header>
        <DetailScatterPlot
          v-if="modPoints.length > 0"
          :points="modPoints"
          :format-x="formatModValue"
          :format-y="formatDivineValue"
          :highlighted="pinned"
          :label="t('marketAnalytics.detail.chart.modTitle')"
          zero-based
          @enter="(id, event) => emit('enter', id, event, modSummary(id))"
          @leave="emit('leave')"
          @pin="(id, event) => emit('pin', id, event, modSummary(id))"
        />
        <div
          v-else
          class="flex h-[216px] items-center justify-center border border-dashed border-[var(--pxd-o-divider-soft)] px-4 text-center text-[length:var(--pxd-font-caption)] text-muted-foreground"
        >
          {{ t('marketAnalytics.detail.chart.noModPoints') }}
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, shallowRef, useTemplateRef } from 'vue';
import { useElementSize } from '@vueuse/core';
import { t } from '@/utils/i18n';
import type { TrendBucket, TrendGranularity } from './sales-workspace/sales-projections';
import ChartTooltip from './ChartTooltip.vue';
import { niceTicks } from './chart-scale';
import { useSaleCurrency } from './currency-context';
import { formatAmount, formatDivine, formatDivineValue } from './format';

/**
 * 營收長條圖：純 SVG、依容器實寬計算座標（文字與框線不拉伸變形），帶 Y 軸金額／筆數刻度與水平網格線；
 * 峰值與選中日期以主色標記，其餘長條沉靜退居次層。滑過顯示細節，點一下篩選當日／當週售出。
 */
const { buckets, selected, granularity, showValue } = defineProps<{
  buckets: readonly TrendBucket[];
  selected: string | null;
  granularity: TrendGranularity;
  /** 有換算時長條高度依營收，否則依筆數 */
  showValue: boolean;
}>();
const emit = defineEmits<{ select: [key: string] }>();

const host = useTemplateRef<HTMLElement>('host');
const { width: measuredWidth } = useElementSize(host);

const HEIGHT = 260;
const PAD = { top: 16, right: 12, bottom: 26, left: 48 };
const plotHeight = HEIGHT - PAD.top - PAD.bottom;
const MIN_BAR_HEIGHT = 3;

const currencyOf = useSaleCurrency();
const measure = (bucket: TrendBucket) => (showValue ? bucket.revenue : bucket.count);

const svgWidth = computed(() => Math.max(360, Math.round(measuredWidth.value) || 760));

const layout = computed(() => {
  const width = svgWidth.value;
  const plotWidth = Math.max(120, width - PAD.left - PAD.right);
  const maxRaw = Math.max(0, ...buckets.map(measure));
  const tickValues = niceTicks(0, maxRaw, 4, { integerOnly: !showValue });
  const axisMax = Math.max(maxRaw, tickValues.at(-1) ?? 0);
  const sy = (value: number) =>
    axisMax > 0 ? PAD.top + plotHeight - (value / axisMax) * plotHeight : PAD.top + plotHeight;

  const yTicks = tickValues.map((value) => ({
    value,
    y: sy(value),
    label: showValue ? formatDivineValue(value) : String(Math.round(value)),
  }));

  const slot = buckets.length > 0 ? plotWidth / buckets.length : plotWidth;
  const maxBar = buckets.length <= 6 ? 48 : 26;
  const barWidth = Math.max(3, Math.min(maxBar, slot * 0.56));
  const maxLabels = Math.max(4, Math.floor(plotWidth / 76));
  const labelEvery = Math.max(1, Math.ceil(buckets.length / maxLabels));

  const bars = buckets.map((bucket, index) => {
    const val = measure(bucket);
    const scaled = axisMax > 0 ? (val / axisMax) * plotHeight : 0;
    const height = bucket.count > 0 ? Math.max(MIN_BAR_HEIGHT, scaled) : 0;
    const slotLeft = PAD.left + index * slot;
    return {
      bucket,
      value: val,
      isPeak: maxRaw > 0 && val === maxRaw,
      slotLeft,
      x: slotLeft + (slot - barWidth) / 2,
      y: PAD.top + plotHeight - height,
      height,
      cx: slotLeft + slot / 2,
      showLabel: index % labelEvery === 0 || index === buckets.length - 1,
      label: bucket.key.slice(5),
    };
  });
  // 最後一個標籤若和前一個太近就隱藏，避免 X 軸文字重疊
  const shown = bars.filter((bar) => bar.showLabel);
  if (shown.length >= 2) {
    const last = shown.at(-1)!;
    const prev = shown.at(-2)!;
    if (last.cx - prev.cx < 44) last.showLabel = false;
  }

  return { width, plotWidth, yTicks, bars, slot, barWidth };
});

const labelBars = computed(() => layout.value.bars.filter((entry) => entry.showLabel));

const hoveredKey = shallowRef<string | null>(null);
const hovered = computed(
  () => layout.value.bars.find((bar) => bar.bucket.key === hoveredKey.value) ?? null,
);

const tooltipLines = computed(() => {
  const bar = hovered.value;
  if (!bar) return [];
  const { bucket } = bar;
  const title =
    granularity === 'week' ? t('marketAnalytics.trend.weekOf', { date: bucket.key }) : bucket.key;
  if (bucket.count === 0) return [title, t('marketAnalytics.trend.noSales')];
  return [
    title,
    showValue
      ? t('marketAnalytics.trend.summary', {
          count: bucket.count,
          revenue: formatDivine(bucket.revenue),
        })
      : t('marketAnalytics.trend.countOnly', { count: bucket.count }),
    ...bucket.perCurrency.map(
      (entry) => `${formatAmount(entry.amount)} ${currencyOf(entry.currency).name}`,
    ),
    selected === bucket.key
      ? t('marketAnalytics.trend.clearHint')
      : t('marketAnalytics.trend.clickHint'),
  ];
});

const barFill = (bar: (typeof layout.value.bars)[number]) => {
  const key = bar.bucket.key;
  if (selected === key || hoveredKey.value === key) return 'var(--pxd-o-mark, var(--primary))';
  if (selected && selected !== key) return 'var(--pxd-o-muted, var(--muted-foreground))';
  return bar.isPeak
    ? 'var(--pxd-o-mark, var(--primary))'
    : 'color-mix(in oklab, var(--pxd-o-mark, var(--primary)) 62%, var(--pxd-o-ctl, var(--muted)))';
};

const barOpacity = (bar: (typeof layout.value.bars)[number]) => {
  const key = bar.bucket.key;
  if (selected && selected !== key) return hoveredKey.value === key ? 0.65 : 0.25;
  return 1;
};
</script>

<template>
  <div ref="host" class="relative w-full">
    <svg
      data-ma-trend
      :viewBox="`0 0 ${layout.width} ${HEIGHT}`"
      class="block h-[260px] w-full select-none"
      role="img"
      :aria-label="t('marketAnalytics.trend.title')"
      @mouseleave="hoveredKey = null"
    >
      <!-- Y 軸刻度與靜音水平參考線 -->
      <g class="text-[11px] tabular-nums" fill="var(--pxd-o-muted, var(--muted-foreground))">
        <template v-for="tick in layout.yTicks" :key="tick.value">
          <line
            :x1="PAD.left"
            :x2="layout.width - PAD.right"
            :y1="tick.y"
            :y2="tick.y"
            :stroke="
              tick.value === 0
                ? 'var(--pxd-o-divider, var(--border))'
                : 'var(--pxd-o-divider-soft, var(--border))'
            "
            :stroke-dasharray="tick.value === 0 ? undefined : '2 3'"
            stroke-width="1"
          />
          <text :x="PAD.left - 8" :y="tick.y" text-anchor="end" dominant-baseline="middle">
            {{ tick.label }}
          </text>
        </template>
      </g>

      <!-- 每期柱體與整欄命中區 -->
      <g v-for="bar in layout.bars" :key="bar.bucket.key">
        <rect
          :x="bar.slotLeft"
          :y="PAD.top"
          :width="layout.slot"
          :height="plotHeight"
          :fill="
            selected === bar.bucket.key
              ? 'var(--pxd-o-selected, var(--accent))'
              : hoveredKey === bar.bucket.key
                ? 'var(--pxd-o-cell, var(--muted))'
                : 'transparent'
          "
          :class="bar.bucket.count > 0 ? 'cursor-pointer' : ''"
          :data-ma-trend-bucket="bar.bucket.key"
          @mouseenter="hoveredKey = bar.bucket.key"
          @click="bar.bucket.count > 0 && emit('select', bar.bucket.key)"
        />
        <rect
          v-if="bar.height > 0"
          :x="bar.x"
          :y="bar.y"
          :width="layout.barWidth"
          :height="bar.height"
          :fill="barFill(bar)"
          :opacity="barOpacity(bar)"
          class="pointer-events-none"
        />
        <!-- 選中日期頂部細標線 -->
        <rect
          v-if="selected === bar.bucket.key && bar.height > 0"
          :x="bar.x"
          :y="bar.y"
          :width="layout.barWidth"
          height="2"
          fill="var(--pxd-o-title, var(--foreground))"
          class="pointer-events-none"
        />
      </g>

      <!-- X 軸日期標籤 -->
      <g class="text-[11px] tabular-nums" fill="var(--pxd-o-muted, var(--muted-foreground))">
        <text
          v-for="bar in labelBars"
          :key="`lbl-${bar.bucket.key}`"
          :x="bar.cx"
          :y="HEIGHT - 8"
          text-anchor="middle"
        >
          {{ bar.label }}
        </text>
      </g>
    </svg>

    <ChartTooltip
      v-if="hovered"
      :x="hovered.cx / layout.width"
      :y="Math.min(hovered.y, PAD.top + plotHeight - 24) / HEIGHT"
      :lines="tooltipLines"
    />
  </div>
</template>

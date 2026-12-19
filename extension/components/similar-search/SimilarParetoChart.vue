<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import { TrendingUp } from '@lucide/vue';
import { getActiveDisplayLocale, t } from '@/utils/i18n';
import { formatConvertedAmount } from '@/utils/price-comparison';
import {
  similarityPercent,
  type ParetoChartData,
  type ParetoPoint,
  type SimilarPriceCurrency,
} from '@/utils/similar-item-search';
import {
  craftPlanDetailLines,
  craftPlanShortLabel,
  type CraftLineTranslator,
  type CraftStatText,
} from '@/utils/similar-item-search/craft-plan-text';
import { currencyUnitShort } from './draft-rows';

/**
 * 2D Effective Cost vs 相似度散佈圖（Pareto 前緣圖）：
 * - X 軸採對數 Effective Cost（標價 + Craft Plan 成本），Y 軸採本地 Similarity。
 * - 直接可用的物品畫實心圓，需要加工的物品畫空心菱形（提示含 Craft Plan 步驟與成本拆分）。
 * - 高亮非支配最佳性價比曲線（Pareto frontier），懸停顯示單件細節，點擊直接捲動定位到官方結果列。
 */
const {
  chart,
  scoped = false,
  statText: statTextProp,
  translateLine,
} = defineProps<{
  chart: ParetoChartData;
  /** 是否為單一批次的局部散佈圖（true 時標題標示「本批」） */
  scoped?: boolean;
  /** 詞綴代碼 → 市集寫法（Craft Plan 提示）；省略時以代碼顯示 */
  statText?: CraftStatText;
  /** 共用詞綴行翻譯器（ADR-0011）；省略時 Craft Plan 提示保留英文寫法 */
  translateLine?: CraftLineTranslator;
}>();

const emit = defineEmits<{
  locate: [id: string];
}>();

const SVG_WIDTH = 380;
const SVG_HEIGHT = 120;
const PAD = { left: 38, right: 10, top: 10, bottom: 22 } as const;
const PLOT_W = SVG_WIDTH - PAD.left - PAD.right;
const PLOT_H = SVG_HEIGHT - PAD.top - PAD.bottom;

const hoveredId = shallowRef<string | null>(null);
watch(
  () => chart,
  () => {
    hoveredId.value = null;
  },
);

const pointsById = computed<ReadonlyMap<string, ParetoPoint>>(
  () => new Map(chart.points.map((point) => [point.id, point])),
);

const hoveredPoint = computed<ParetoPoint | undefined>(() =>
  hoveredId.value ? pointsById.value.get(hoveredId.value) : undefined,
);

const plotX = (normalized: number): number =>
  Math.round((PAD.left + normalized * PLOT_W) * 10) / 10;

const plotY = (normalized: number): number =>
  Math.round((PAD.top + (1 - normalized) * PLOT_H) * 10) / 10;

const frontierPolyline = computed(() =>
  chart.frontier.map((point) => `${plotX(point.x)},${plotY(point.y)}`).join(' '),
);

const yTicks = computed(() => {
  const minPct = Math.round(chart.minY * 100);
  const midPct = Math.round(((chart.minY + chart.maxY) / 2) * 100);
  return [
    { key: 'top', label: '100%', y: plotY(1) },
    { key: 'mid', label: `${midPct}%`, y: plotY(0.5) },
    { key: 'bottom', label: `${minPct}%`, y: plotY(0) },
  ];
});

function formatAxisPrice(amount: number, currency: SimilarPriceCurrency | 'divine'): string {
  return `${formatConvertedAmount(amount, getActiveDisplayLocale())}${currencyUnitShort(currency)}`;
}

const xAxisLabels = computed(() => ({
  min: formatAxisPrice(chart.minAxisPrice, chart.axisCurrency),
  mid: formatAxisPrice(chart.midAxisPrice, chart.axisCurrency),
  max: formatAxisPrice(chart.maxAxisPrice, chart.axisCurrency),
}));

function formatPointPrice(point: ParetoPoint): string {
  const locale = getActiveDisplayLocale();
  if (point.divinePrice !== undefined && point.divinePrice >= 1) {
    return `${formatConvertedAmount(point.divinePrice, locale)}d`;
  }
  if (point.basePrice !== undefined) {
    return `${formatConvertedAmount(point.basePrice, locale)}${currencyUnitShort(chart.baseCurrency)}`;
  }
  return formatAxisPrice(point.axisPrice, chart.axisCurrency);
}

/** 需要加工時拆分標價與加工成本：`155c（5c + 150c）` */
function formatPointCostBreakdown(point: ParetoPoint): string | undefined {
  if (!point.craftable) return undefined;
  const locale = getActiveDisplayLocale();
  const listed = point.listedBasePrice ?? point.listedDivinePrice;
  const effective = point.listedBasePrice !== undefined ? point.basePrice : point.divinePrice;
  if (listed === undefined || effective === undefined) return undefined;
  const unit = point.listedBasePrice !== undefined ? currencyUnitShort(chart.baseCurrency) : 'd';
  // 加工成本有換算不了的通貨：只知道標價，加工成本以「?」標示，不顯示低估的數字
  if (point.craftCostUnknown) return `${formatConvertedAmount(listed, locale)}${unit} + ?`;
  return `${formatConvertedAmount(listed, locale)}${unit} + ${formatConvertedAmount(
    Math.max(0, effective - listed),
    locale,
  )}${unit}`;
}

const hoveredCostBreakdown = computed(() =>
  hoveredPoint.value ? formatPointCostBreakdown(hoveredPoint.value) : undefined,
);

function pointTitle(point: ParetoPoint): string {
  const head = `${point.label || point.id} · ${formatPointSimilarity(point)} · ${formatPointPrice(point)}`;
  if (!point.craftPlan) return head;
  const statText: CraftStatText = statTextProp ?? (() => undefined);
  return [
    head,
    ...craftPlanDetailLines(point.craftPlan, statText, {
      ...(translateLine ? { translateLine } : {}),
    }),
  ].join('\n');
}

/** 空心菱形的四個頂點 */
function diamondPoints(cx: number, cy: number, radius: number): string {
  return `${cx},${cy - radius} ${cx + radius},${cy} ${cx},${cy + radius} ${cx - radius},${cy}`;
}

interface PlottedPoint {
  id: string;
  craftable: boolean;
  cx: number;
  cy: number;
  title: string;
  diamondIdle: string;
  diamondHover: string;
}

function toPlottedPoint(point: ParetoPoint, idleRadius: number, hoverRadius: number): PlottedPoint {
  const cx = plotX(point.x);
  const cy = plotY(point.y);
  return {
    id: point.id,
    craftable: point.craftable,
    cx,
    cy,
    title: pointTitle(point),
    diamondIdle: point.craftable ? diamondPoints(cx, cy, idleRadius) : '',
    diamondHover: point.craftable ? diamondPoints(cx, cy, hoverRadius) : '',
  };
}

const nonFrontierPoints = computed<readonly PlottedPoint[]>(() =>
  chart.points
    .filter((candidate) => !candidate.onFrontier)
    .map((point) => toPlottedPoint(point, 4.2, 6)),
);

const frontierPoints = computed<readonly PlottedPoint[]>(() =>
  chart.frontier.map((point) => toPlottedPoint(point, 5.6, 7)),
);

const hasCraftable = computed(() => chart.points.some((point) => point.craftable));

function formatPointSimilarity(point: ParetoPoint): string {
  const pct = similarityPercent(point.similarity);
  const excessPct = Math.round(point.excess * 100);
  return point.similarity >= 1 && excessPct >= 5
    ? t('similarSearch.badgeExcess', { percent: String(pct), excess: String(excessPct) })
    : t('similarSearch.badge', { percent: String(pct) });
}
</script>

<template>
  <div
    class="flex flex-col gap-[var(--pxd-space-xs)] border-t border-border/40 bg-muted/15 px-[var(--pxd-space-md)] py-[var(--pxd-space-xs)]"
    data-similar-pareto
  >
    <div
      class="flex min-h-[18px] items-center justify-between gap-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)]"
    >
      <span
        v-if="!hoveredPoint"
        class="inline-flex min-w-0 items-center gap-[var(--pxd-space-xs)] text-muted-foreground"
      >
        <TrendingUp
          class="size-[var(--control-icon-sm)] shrink-0 text-primary"
          aria-hidden="true"
        />
        <span class="truncate">{{
          t(scoped ? 'similarSearch.pareto.batchTitle' : 'similarSearch.pareto.title', {
            frontier: String(chart.frontier.length),
            total: String(chart.points.length),
          })
        }}</span>
      </span>
      <span
        v-else
        class="inline-flex min-w-0 flex-1 items-center gap-[var(--pxd-space-xs)] text-foreground"
        data-similar-pareto-hover
      >
        <span
          v-if="hoveredPoint.onFrontier"
          class="shrink-0 rounded-sm border border-primary/40 bg-primary/15 px-1 text-[length:var(--pxd-font-micro)] font-semibold text-primary"
          >{{ t('similarSearch.pareto.frontierBadge') }}</span
        >
        <span class="truncate font-medium">{{ hoveredPoint.label || hoveredPoint.id }}</span>
        <span class="shrink-0 font-mono text-primary tabular-nums">{{
          formatPointSimilarity(hoveredPoint)
        }}</span>
        <span
          v-if="hoveredPoint.craftPlan"
          class="shrink-0 rounded-sm border border-dashed border-muted-foreground/60 px-1 text-[length:var(--pxd-font-micro)] text-muted-foreground"
          data-similar-pareto-hover-craft
          >{{ craftPlanShortLabel(hoveredPoint.craftPlan) }}</span
        >
        <span class="shrink-0 font-mono text-muted-foreground tabular-nums">{{
          formatPointPrice(hoveredPoint)
        }}</span>
        <span
          v-if="hoveredCostBreakdown"
          class="shrink-0 font-mono text-[length:var(--pxd-font-micro)] text-muted-foreground/80 tabular-nums"
          >({{ hoveredCostBreakdown }})</span
        >
      </span>
      <span
        v-if="!hoveredPoint"
        class="inline-flex shrink-0 items-center gap-[var(--pxd-space-sm)] text-[length:var(--pxd-font-micro)] text-muted-foreground/80"
      >
        <template v-if="hasCraftable">
          <span class="inline-flex items-center gap-1" data-similar-pareto-legend="circle">
            <svg viewBox="0 0 10 10" class="size-2.5" aria-hidden="true">
              <circle cx="5" cy="5" r="3.5" class="fill-muted-foreground" />
            </svg>
            {{ t('similarSearch.pareto.legendDirect') }}
          </span>
          <span class="inline-flex items-center gap-1" data-similar-pareto-legend="diamond">
            <svg viewBox="0 0 10 10" class="size-2.5" aria-hidden="true">
              <polygon
                points="5,1 9,5 5,9 1,5"
                fill="none"
                class="stroke-muted-foreground"
                stroke-width="1.4"
              />
            </svg>
            {{ t('similarSearch.pareto.legendCraftable') }}
          </span>
        </template>
        <span>{{ t('similarSearch.pareto.hint') }}</span>
      </span>
    </div>

    <svg
      :viewBox="`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`"
      class="h-[120px] w-full select-none overflow-visible"
      role="img"
      :aria-label="t('similarSearch.pareto.ariaLabel')"
      @mouseleave="hoveredId = null"
    >
      <!-- Y 軸參考格線與標籤（使用 --pxd-font-micro 遵守 ≥ 11px 語意字級契約） -->
      <g v-for="tick in yTicks" :key="tick.key">
        <line
          :x1="PAD.left"
          :x2="SVG_WIDTH - PAD.right"
          :y1="tick.y"
          :y2="tick.y"
          class="stroke-border/45"
          stroke-width="1"
          stroke-dasharray="2 3"
        />
        <text
          :x="PAD.left - 4"
          :y="tick.y + 3.5"
          text-anchor="end"
          class="fill-muted-foreground text-[length:var(--pxd-font-micro)] tabular-nums"
        >
          {{ tick.label }}
        </text>
      </g>

      <!-- X 軸對數價格刻度 -->
      <text
        :x="PAD.left"
        :y="SVG_HEIGHT - 4"
        text-anchor="start"
        class="fill-muted-foreground text-[length:var(--pxd-font-micro)] tabular-nums"
      >
        {{ xAxisLabels.min }}
      </text>
      <text
        v-if="chart.maxAxisPrice > chart.minAxisPrice * 1.2"
        :x="plotX(0.5)"
        :y="SVG_HEIGHT - 4"
        text-anchor="middle"
        class="fill-muted-foreground text-[length:var(--pxd-font-micro)] tabular-nums"
      >
        {{ xAxisLabels.mid }}
      </text>
      <text
        v-if="chart.maxAxisPrice > chart.minAxisPrice"
        :x="SVG_WIDTH - PAD.right"
        :y="SVG_HEIGHT - 4"
        text-anchor="end"
        class="fill-muted-foreground text-[length:var(--pxd-font-micro)] tabular-nums"
      >
        {{ xAxisLabels.max }}
      </text>

      <!-- Pareto 前緣折線 -->
      <polyline
        v-if="chart.frontier.length >= 2"
        :points="frontierPolyline"
        fill="none"
        class="stroke-primary/75"
        stroke-width="1.5"
        stroke-linejoin="round"
        data-similar-pareto-line
      />

      <!-- 非前緣散點（底層）：直接可用為實心圓、需要加工為空心菱形 -->
      <template v-for="point in nonFrontierPoints" :key="point.id">
        <polygon
          v-if="point.craftable"
          :points="hoveredId === point.id ? point.diamondHover : point.diamondIdle"
          fill="none"
          pointer-events="all"
          class="cursor-pointer stroke-muted-foreground/80 hover:stroke-foreground"
          stroke-width="1.4"
          :data-pareto-point="point.id"
          data-pareto-frontier="false"
          data-pareto-shape="diamond"
          @mouseenter="hoveredId = point.id"
          @click="emit('locate', point.id)"
        >
          <title>{{ point.title }}</title>
        </polygon>
        <circle
          v-else
          :cx="point.cx"
          :cy="point.cy"
          :r="hoveredId === point.id ? 5 : 3.2"
          class="cursor-pointer fill-muted-foreground/55 stroke-background transition-[r] duration-100 hover:fill-foreground"
          stroke-width="1"
          :data-pareto-point="point.id"
          data-pareto-frontier="false"
          data-pareto-shape="circle"
          @mouseenter="hoveredId = point.id"
          @click="emit('locate', point.id)"
        >
          <title>{{ point.title }}</title>
        </circle>
      </template>

      <!-- Pareto 前緣拐點（頂層高亮）：直接可用為實心圓、需要加工為空心菱形 -->
      <template v-for="point in frontierPoints" :key="point.id">
        <polygon
          v-if="point.craftable"
          :points="hoveredId === point.id ? point.diamondHover : point.diamondIdle"
          fill="none"
          pointer-events="all"
          class="cursor-pointer stroke-primary"
          stroke-width="1.8"
          :data-pareto-point="point.id"
          data-pareto-frontier="true"
          data-pareto-shape="diamond"
          @mouseenter="hoveredId = point.id"
          @click="emit('locate', point.id)"
        >
          <title>{{ point.title }}</title>
        </polygon>
        <circle
          v-else
          :cx="point.cx"
          :cy="point.cy"
          :r="hoveredId === point.id ? 6 : 4.5"
          class="cursor-pointer fill-primary stroke-background transition-[r] duration-100"
          stroke-width="1.5"
          :data-pareto-point="point.id"
          data-pareto-frontier="true"
          data-pareto-shape="circle"
          @mouseenter="hoveredId = point.id"
          @click="emit('locate', point.id)"
        >
          <title>{{ point.title }}</title>
        </circle>
      </template>
    </svg>
  </div>
</template>

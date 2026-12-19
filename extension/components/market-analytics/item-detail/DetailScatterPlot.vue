<script setup lang="ts">
import { computed, shallowRef, useTemplateRef } from 'vue';
import { useElementSize } from '@vueuse/core';
import { niceTicks } from '../chart-scale';

/**
 * 詳細檢視共用的散點圖：純 SVG、依實寬繪製、單一 Y 軸、顏色只用主題變數。
 * 滑過點、離開點與點擊都交給上層（顯示、收起與釘選那一筆的物品卡）。只畫實際的售出，不畫推估的線。
 * 保留每個點內第二個 <circle> 作為可見點（釘選 r=7），維持測試契約與鍵盤操作一致。
 */
export interface ScatterPoint {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  /** 點的填色（CSS 顏色）；省略時用主色 */
  readonly color?: string;
  /** 不符合篩選：淡化 */
  readonly faded?: boolean;
}

const props = defineProps<{
  points: readonly ScatterPoint[];
  formatX: (x: number) => string;
  formatY: (y: number) => string;
  /** 自訂 x 軸刻度（例如時間軸）；省略時用一般的整齊刻度與 `formatX` */
  xTicks?: (min: number, max: number) => Array<{ value: number; label: string }>;
  highlighted?: string | null;
  label: string;
  /** y 軸從 0 開始（價格） */
  zeroBased?: boolean;
}>();
const emit = defineEmits<{
  enter: [id: string, event: Event];
  leave: [];
  pin: [id: string, event: Event];
}>();

const host = useTemplateRef<HTMLElement>('host');
const { width: measuredWidth } = useElementSize(host);

const HEIGHT = 216;
const PAD = { top: 14, right: 16, bottom: 26, left: 48 };
const plotHeight = HEIGHT - PAD.top - PAD.bottom;

const svgWidth = computed(() => Math.max(320, Math.round(measuredWidth.value) || 480));

const layout = computed(() => {
  const width = svgWidth.value;
  const plotWidth = Math.max(120, width - PAD.left - PAD.right);
  const xs = props.points.map((p) => p.x);
  const ys = props.points.map((p) => p.y);
  const integerX = xs.length > 0 && xs.every((x) => Number.isInteger(x));

  let xMin = xs.length > 0 ? Math.min(...xs) : 0;
  let xMax = xs.length > 0 ? Math.max(...xs) : 1;
  if (xMin === xMax) {
    xMin -= 1;
    xMax += 1;
  }
  const xPad = (xMax - xMin) * 0.06;
  const xDomainMin = xMin - xPad;
  const xDomainMax = xMax + xPad;

  let yMin = ys.length > 0 ? Math.min(...ys) : 0;
  let yMax = ys.length > 0 ? Math.max(...ys) : 1;
  // 價格集中在高區間（例如 0.89–1.12 div）時聚焦到資料區間，避免全部點擠在頂端看不出價差
  const anchorZero = Boolean(props.zeroBased) && !(yMin > 0 && yMin / yMax >= 0.55);
  if (anchorZero) yMin = Math.min(0, yMin);
  if (yMin === yMax) {
    yMin = anchorZero ? 0 : yMin - 1;
    yMax += 1;
  }
  const yPad = (yMax - yMin) * 0.1;
  if (!anchorZero || yMin < 0) yMin = Math.max(props.zeroBased ? 0 : -Infinity, yMin - yPad);
  yMax += yPad;

  const sx = (x: number) => PAD.left + ((x - xDomainMin) / (xDomainMax - xDomainMin)) * plotWidth;
  const sy = (y: number) => PAD.top + plotHeight - ((y - yMin) / (yMax - yMin)) * plotHeight;

  const yTicks = niceTicks(yMin, yMax, 4).map((v) => ({ v, y: sy(v), label: props.formatY(v) }));
  const rawXTicks =
    props.xTicks?.(xDomainMin, xDomainMax) ??
    niceTicks(xMin, xMax, 5, { integerOnly: integerX }).map((value) => ({
      value,
      label: props.formatX(value),
    }));
  const xTicks = rawXTicks.map(({ value, label }) => ({ v: value, x: sx(value), label }));

  // 淡化的點先畫，符合篩選的點疊在上面（維持各點 DOM 順序穩定）
  const dots = [...props.points]
    .sort((a, b) => Number(Boolean(b.faded)) - Number(Boolean(a.faded)))
    .map((p) => ({ point: p, cx: sx(p.x), cy: sy(p.y) }));

  return { width, yTicks, xTicks, dots };
});

const hoveredId = shallowRef<string | null>(null);
const activeDot = computed(() => {
  const id = hoveredId.value ?? props.highlighted;
  return id ? (layout.value.dots.find((dot) => dot.point.id === id) ?? null) : null;
});

const radius = (id: string) => (props.highlighted === id ? 7 : hoveredId.value === id ? 6 : 4.5);
const onEnter = (id: string, event: Event) => {
  hoveredId.value = id;
  emit('enter', id, event);
};
const onLeave = () => {
  hoveredId.value = null;
  emit('leave');
};
</script>

<template>
  <div ref="host" class="w-full">
    <svg
      :viewBox="`0 0 ${layout.width} ${HEIGHT}`"
      class="block h-[216px] w-full select-none"
      role="group"
      :aria-label="label"
    >
      <!-- Y 軸刻度與靜音網格線 -->
      <g class="text-[11px] tabular-nums" fill="var(--pxd-o-muted, var(--muted-foreground))">
        <template v-for="tick in layout.yTicks" :key="`y${tick.v}`">
          <line
            :x1="PAD.left"
            :x2="layout.width - PAD.right"
            :y1="tick.y"
            :y2="tick.y"
            :stroke="
              tick.v === 0
                ? 'var(--pxd-o-divider, var(--border))'
                : 'var(--pxd-o-divider-soft, var(--border))'
            "
            :stroke-dasharray="tick.v === 0 ? undefined : '2 3'"
            stroke-width="1"
          />
          <text :x="PAD.left - 8" :y="tick.y" text-anchor="end" dominant-baseline="middle">
            {{ tick.label }}
          </text>
        </template>
        <text
          v-for="tick in layout.xTicks"
          :key="`x${tick.v}`"
          :x="tick.x"
          :y="HEIGHT - 8"
          text-anchor="middle"
        >
          {{ tick.label }}
        </text>
      </g>

      <!-- 懸停／釘選時的安靜十字輔助線，方便直讀座標值 -->
      <g
        v-if="activeDot"
        class="pointer-events-none"
        stroke="var(--pxd-o-divider, var(--border))"
        stroke-dasharray="2 2"
        stroke-width="1"
      >
        <line :x1="activeDot.cx" :x2="activeDot.cx" :y1="PAD.top" :y2="PAD.top + plotHeight" />
        <line :x1="PAD.left" :x2="layout.width - PAD.right" :y1="activeDot.cy" :y2="activeDot.cy" />
      </g>

      <!-- 實際售出散點 -->
      <g
        v-for="dot in layout.dots"
        :key="dot.point.id"
        class="cursor-pointer"
        :data-ma-detail-point="dot.point.id"
        @mouseenter="onEnter(dot.point.id, $event)"
        @mouseleave="onLeave"
        @click="emit('pin', dot.point.id, $event)"
      >
        <!-- 比點大的透明命中區，小點也好點 -->
        <circle :cx="dot.cx" :cy="dot.cy" r="10" fill="transparent" />
        <circle
          :cx="dot.cx"
          :cy="dot.cy"
          :r="radius(dot.point.id)"
          :fill="
            dot.point.faded
              ? 'var(--pxd-o-muted, var(--muted-foreground))'
              : (dot.point.color ?? 'var(--pxd-o-mark, var(--primary))')
          "
          :fill-opacity="dot.point.faded ? 0.28 : 1"
          :stroke="
            highlighted === dot.point.id
              ? 'var(--pxd-o-title, var(--foreground))'
              : 'var(--pxd-o-panel, var(--background))'
          "
          :stroke-width="highlighted === dot.point.id ? 2 : 1.5"
          class="pointer-events-none"
        />
      </g>
    </svg>
  </div>
</template>

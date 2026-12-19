<script setup lang="ts">
import { computed } from 'vue';

/**
 * 圖表共用的提示框：定位在資料點旁邊（以圖表寬高的比例表示），
 * 靠近左右邊緣時改成靠左或靠右對齊、靠近頂端時改放在點的下方，避免被裁掉。
 * 不攔截滑鼠，移動到其他點時直接換內容。過長的行（長物品名、詞綴）換行顯示，不截斷。
 */
const { x, y, lines } = defineProps<{
  /** 0–1：點在圖表寬度上的位置 */
  x: number;
  /** 0–1：點在圖表高度上的位置 */
  y: number;
  /** 第一行是標題，其餘是細節 */
  lines: readonly string[];
}>();

const EDGE = 0.18;
const style = computed(() => {
  const below = y < 0.3;
  const shiftX = x < EDGE ? '0%' : x > 1 - EDGE ? '-100%' : '-50%';
  return {
    left: `${x * 100}%`,
    top: below ? `calc(${y * 100}% + 12px)` : `calc(${y * 100}% - 12px)`,
    transform: `translate(${shiftX}, ${below ? '0%' : '-100%'})`,
  };
});
</script>

<template>
  <div
    role="tooltip"
    data-ma-chart-tooltip
    class="ma-popover-frame pointer-events-none absolute z-(--pxd-z-tooltip) w-max max-w-[320px] px-3 py-2 text-[length:var(--pxd-font-caption)] tabular-nums text-popover-foreground"
    :style="style"
  >
    <div
      v-for="(line, index) in lines"
      :key="index"
      class="break-words leading-snug"
      :class="
        index === 0
          ? 'font-medium text-[var(--pxd-o-title,var(--popover-foreground))]'
          : 'mt-0.5 text-muted-foreground'
      "
    >
      {{ line }}
    </div>
  </div>
</template>

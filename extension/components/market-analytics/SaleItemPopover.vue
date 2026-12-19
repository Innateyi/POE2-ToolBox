<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue';
import { Pin, X } from '@lucide/vue';
import { t } from '@/utils/i18n';
import type { SaleRecord } from '@/utils/market-analytics/sale-record';
import type { SaleTextLocalizer } from '@/utils/market-analytics/sale-text-localizer';
import type { SaleMod } from './sales-workspace/mod-comparison';
import SaleItemCard from './SaleItemCard.vue';

/**
 * 售出的浮動物品卡：放在那一列（或圖上的點）旁邊並限制在視窗內。
 * 懸停時不攔截滑鼠，釘選後才能點詞綴與關閉。外框使用官方雙線實底（.ma-popover-frame）。
 */
const props = defineProps<{
  record: SaleRecord;
  localizer: SaleTextLocalizer;
  anchor: Element;
  pinned: boolean;
  /**
   * 定位模式：
   * - `side`（預設）：優先放錨點左右外側，放不下再放上下（適合圖上的點與較窄表格）。
   * - `row-channel`：全寬售出紀錄表專用，優先停在「物品名右側～售價左側」的空白帶並垂直跟隨該列，
   *   上下掃描時水平位置固定不跳動；視窗太窄放不下空白帶時自動退回 `side`。
   */
  placement?: 'side' | 'row-channel';
  /** 卡片上方的摘要行（圖上的點：售價、詞綴數值） */
  summary?: readonly string[];
  /** 釘選時可以點選的詞綴 */
  pickableMods?: readonly SaleMod[];
  activeMod?: string | null;
  /** 還沒釘選時顯示在卡片下方的操作提示 */
  hint?: string;
  /** 變了就重新定位（例如換了選定詞綴，圖上的點移動、摘要變長） */
  relayoutKey?: unknown;
}>();
/** `detached`：對齊的元素已不在頁面上，由上層改對齊別處或收起 */
const emit = defineEmits<{ close: []; pick: [key: string]; detached: [] }>();

const GAP = 12;
const EDGE = 8;
const card = useTemplateRef<HTMLElement>('card');
const position = shallowRef({ left: -9999, top: 0 });

const place = () => {
  const box = card.value;
  if (!box) return;
  if (!props.anchor.isConnected) {
    emit('detached');
    return;
  }
  const row = props.anchor.getBoundingClientRect();
  const { width, height } = box.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const clampTop = (top: number) => Math.max(EDGE, Math.min(top, viewportHeight - height - EDGE));

  if (props.placement === 'row-channel') {
    const priceBox = props.anchor.querySelector('[data-ma-sale-price]')?.getBoundingClientRect();
    const itemBox = props.anchor.querySelector('[data-ma-sale-item]')?.getBoundingClientRect();
    if (priceBox && priceBox.width > 0) {
      const channelLeft = priceBox.left - 24 - width;
      // 以欄起點而非逐列字寬決定是否放得下空白帶，上下掃描時不會因單列名稱長短在 row-channel 與 side 間跳動
      const minClearLeft = itemBox ? itemBox.left + 260 : row.left + 380;
      if (channelLeft >= minClearLeft && channelLeft + width <= viewportWidth - EDGE) {
        position.value = { left: channelLeft, top: clampTop(row.top - 8) };
        return;
      }
    }
  }

  if (row.right + GAP + width <= viewportWidth - EDGE) {
    position.value = { left: row.right + GAP, top: clampTop(row.top) };
  } else if (row.left - GAP - width >= EDGE) {
    position.value = { left: row.left - GAP - width, top: clampTop(row.top) };
  } else {
    const below = row.bottom + GAP;
    const top = below + height <= viewportHeight - EDGE ? below : row.top - GAP - height;
    const left = Math.max(EDGE, Math.min(row.left, viewportWidth - width - EDGE));
    position.value = { left, top: Math.max(EDGE, top) };
  }
};

watch(
  () => [props.record, props.anchor, props.pinned, props.summary, props.relayoutKey],
  () => void nextTick(place),
);
let resizeObserver: ResizeObserver | undefined;
onMounted(() => {
  void nextTick(place);
  window.addEventListener('scroll', place, true);
  window.addEventListener('resize', place);
  if (typeof ResizeObserver !== 'undefined' && card.value) {
    resizeObserver = new ResizeObserver(() => place());
    resizeObserver.observe(card.value);
  }
});
onBeforeUnmount(() => {
  window.removeEventListener('scroll', place, true);
  window.removeEventListener('resize', place);
  resizeObserver?.disconnect();
});
</script>

<template>
  <Teleport to="body">
    <div
      ref="card"
      role="dialog"
      :aria-label="t('marketAnalytics.table.itemCard')"
      data-ma-item-popover
      :data-pinned="pinned || undefined"
      class="ma-popover-frame fixed z-(--pxd-z-floating)"
      :class="pinned ? 'pointer-events-auto' : 'pointer-events-none'"
      :style="{ left: `${position.left}px`, top: `${position.top}px` }"
    >
      <div
        v-if="summary && summary.length > 0"
        data-ma-item-summary
        class="w-[360px] max-w-full border-b border-[var(--pxd-o-divider)] bg-[var(--pxd-o-cell)] py-2 pl-3 text-[length:var(--pxd-font-caption)] tabular-nums text-muted-foreground"
        :class="pinned ? 'pr-16' : 'pr-3'"
      >
        <div
          v-for="(line, index) in summary"
          :key="index"
          class="break-words leading-snug"
          :class="
            index === 0
              ? 'font-medium text-[var(--pxd-o-title,var(--popover-foreground))]'
              : 'mt-0.5'
          "
        >
          {{ line }}
        </div>
      </div>
      <SaleItemCard
        :record="record"
        :localizer="localizer"
        :hide-right-ornament="pinned && !(summary && summary.length > 0)"
        :pickable-mods="pinned ? pickableMods : undefined"
        :active-mod="activeMod"
        @pick="emit('pick', $event)"
      />
      <div
        v-if="hint && !pinned"
        data-ma-item-hint
        class="w-[360px] max-w-full border-t border-[var(--pxd-o-divider-soft)] bg-[var(--pxd-o-cell)] px-3 py-1.5 text-center text-[length:var(--pxd-font-micro)] text-muted-foreground"
      >
        {{ hint }}
      </div>
      <div
        v-if="pinned"
        class="absolute right-1.5 top-1.5 flex items-center gap-1 border border-[var(--pxd-o-divider)] bg-[var(--pxd-o-float)] px-1 py-0.5 text-muted-foreground"
      >
        <Pin class="size-3.5 text-[var(--pxd-o-mark,var(--primary))]" aria-hidden="true" />
        <button
          type="button"
          class="flex cursor-pointer items-center border-0 bg-transparent p-0.5 text-inherit transition-colors hover:text-[var(--pxd-o-title,var(--foreground))] focus-visible:outline focus-visible:outline-1 focus-visible:outline-ring"
          :aria-label="t('marketAnalytics.table.closeCard')"
          data-ma-item-popover-close
          @click="emit('close')"
        >
          <X class="size-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  </Teleport>
</template>

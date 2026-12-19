<script setup lang="ts">
/**
 * 物品結果列（釘選與看板共用）：
 * - 收合時：固定寬度的小圖示、名稱、名稱下方的價格與狀態（與選用的灰色資訊）、右側展開箭頭；
 *   hover 操作列以透明原生 Flex 排在展開箭頭左側，不再淡出價格或覆蓋假底色。
 * - 展開後：隱藏原始小圖示，左側顯示 `expanded-icon` 大圖示框（如有提供），
 *   右側欄頂部為名稱與貼齊右緣的收合箭頭，其下依序排價格與資訊，
 *   最底列（對齊大圖示底緣、不另起下方一列）左側排明細、右側在 hover 時以透明原生 Flex 顯示操作列；
 *   收合箭頭與價格永遠維持滿寬不被擠壓。
 *
 * 外層的 `<li>` 由呼叫端提供，需帶 `group`；傳入的屬性（例如 data-*）會放在可點擊的切換元素上。
 */
import { computed, useAttrs } from 'vue';
import { ChevronDown, ChevronUp } from '@lucide/vue';

defineOptions({ inheritAttrs: false });

const props = defineProps<{
  /** 物品圖示；沒有時仍保留圖示區，讓每一列的文字對齊 */
  icon?: string;
  /** 已售出等狀態時淡化整列 */
  dimmed?: boolean;
  /** 可拖曳排序時改用抓取游標 */
  draggable?: boolean;
  /** 下方已展開詳細內容時，箭頭朝上 */
  expanded?: boolean;
}>();

const emit = defineEmits<{ toggle: [] }>();
const attrs = useAttrs();

// 將呼叫端傳入的 class 留在外層（讓整列包含展開箭頭同步套用淡化等狀態），其餘 data-*/title 屬性綁在切換按鈕上避免重複套用 class
const rowStateClasses = computed(() => [
  props.draggable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
  props.dimmed ? 'opacity-65' : '',
  attrs.class,
]);

const buttonAttrs = computed(() => {
  const { class: _class, ...rest } = attrs;
  return rest;
});
</script>

<template>
  <div
    v-if="expanded"
    class="relative flex items-stretch gap-[var(--pxd-space-md)] px-[var(--pxd-space-md)] py-[var(--pxd-space-md)]"
    :class="rowStateClasses"
    @click="emit('toggle')"
  >
    <!-- 鋪滿展開摘要區的無障礙切換按鈕（不包住操作列與 leading checkbox，避免巢狀互動元素） -->
    <div
      v-bind="buttonAttrs"
      role="button"
      tabindex="0"
      class="absolute inset-0 outline-none focus-visible:ring-1 focus-visible:ring-ring"
      :aria-expanded="true"
      @click.stop="emit('toggle')"
      @keydown.enter.self.prevent="emit('toggle')"
      @keydown.space.self.prevent="emit('toggle')"
    />
    <span v-if="$slots.leading" class="relative mt-[4px] flex shrink-0" @click.stop>
      <slot name="leading" />
    </span>
    <div
      v-if="$slots['expanded-icon']"
      data-result-row-expanded-icon
      class="relative flex size-[var(--pxd-pinned-icon-box-size,88px)] shrink-0 items-center justify-center overflow-hidden rounded-md border border-border/80 bg-black/95 p-1"
    >
      <slot name="expanded-icon" />
    </div>
    <div class="relative flex min-w-0 flex-1 flex-col gap-[var(--pxd-space-xs)]">
      <div class="flex items-start gap-[var(--pxd-space-sm)]">
        <div class="flex min-w-0 flex-1 flex-col justify-center gap-[var(--pxd-space-xs)]">
          <slot name="title" />
        </div>
        <span class="flex h-[1.25em] shrink-0 items-center">
          <ChevronUp
            class="size-[var(--control-icon-sm)] text-muted-foreground/70 transition-colors group-hover:text-foreground"
            aria-hidden="true"
          />
        </span>
      </div>
      <div
        v-if="$slots.price"
        class="flex flex-wrap items-center gap-x-[var(--pxd-space-sm)] gap-y-[2px]"
        data-result-row-price
      >
        <slot name="price" />
      </div>
      <slot name="meta" />
      <div
        v-if="$slots['expanded-details'] || $slots.actions"
        class="mt-auto flex min-h-[var(--control-height-sm)] items-end gap-[var(--pxd-space-sm)]"
        data-result-row-expanded-footer
      >
        <div v-if="$slots['expanded-details']" class="min-w-0 flex-1 overflow-hidden">
          <slot name="expanded-details" />
        </div>
        <div
          v-if="$slots.actions"
          class="ml-auto hidden min-h-[var(--control-height-sm)] shrink-0 items-center group-hover:flex group-has-[[data-state=open]]:flex"
          data-result-row-expanded-actions
          @click.stop
        >
          <slot name="actions" />
        </div>
      </div>
    </div>
  </div>

  <div v-else class="relative flex items-center" :class="rowStateClasses">
    <div
      v-bind="buttonAttrs"
      role="button"
      tabindex="0"
      class="flex min-w-0 flex-1 items-center gap-[var(--pxd-space-md)] py-[var(--pxd-space-sm)] pl-[var(--pxd-space-md)] pr-[var(--pxd-space-sm)] outline-none focus-visible:ring-1 focus-visible:ring-ring"
      :aria-expanded="false"
      @click="emit('toggle')"
      @keydown.enter.self.prevent="emit('toggle')"
      @keydown.space.self.prevent="emit('toggle')"
    >
      <span v-if="$slots.leading" class="flex shrink-0">
        <slot name="leading" />
      </span>
      <span
        class="flex size-[var(--pxd-result-row-icon-size,52px)] shrink-0 items-center justify-center overflow-hidden"
        :class="icon ? 'rounded-sm border border-border/50 bg-muted/60 p-0.5' : ''"
        data-result-row-icon
        :data-has-icon="icon ? 'true' : undefined"
      >
        <img
          v-if="icon"
          :src="icon"
          alt=""
          class="max-h-full max-w-full object-contain"
          referrerpolicy="no-referrer"
          draggable="false"
        />
      </span>
      <div class="flex min-w-0 flex-1 flex-col gap-[var(--pxd-space-xs)] overflow-hidden">
        <slot name="title" />
        <div
          v-if="$slots.price"
          class="flex flex-nowrap items-center gap-x-[var(--pxd-space-sm)] overflow-hidden whitespace-nowrap"
          data-result-row-price
        >
          <slot name="price" />
        </div>
        <slot name="meta" />
      </div>
    </div>
    <div
      v-if="$slots.actions"
      class="hidden shrink-0 items-center pr-[var(--pxd-space-xs)] group-hover:flex group-has-[[data-state=open]]:flex"
      data-result-row-actions
    >
      <slot name="actions" />
    </div>
    <span
      class="flex shrink-0 items-center pr-[var(--pxd-space-md)]"
      aria-hidden="true"
      @click="emit('toggle')"
    >
      <ChevronDown
        class="size-[var(--control-icon-sm)] shrink-0 text-muted-foreground/70 transition-colors group-hover:text-foreground"
      />
    </span>
  </div>
</template>

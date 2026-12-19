<script setup lang="ts">
import { computed } from 'vue';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { isNestedMenuInteraction } from '../stat-domain/nested-menu-guard';
import { PREVIEW_POPOVER_CLASS, type PreviewAnchor } from './preview-classes';

/**
 * 物品預覽的 Popover 外框（PoB 物品預覽、書籤／歷史搜尋預覽共用）：定位、尺寸與
 * 「點到外面才關閉」的判斷。額外屬性（例如 data-test）套在 PopoverContent 上。
 */
defineOptions({ inheritAttrs: false });

const {
  open = false,
  side = 'right',
  reference = null,
  ready = true,
  pinned = false,
} = defineProps<{
  open?: boolean;
  side?: 'left' | 'right' | 'top' | 'bottom';
  /** 定位用的元素，或只提供位置的虛擬錨點（例如「裝備欄的寬度、某一格的高度」） */
  reference?: PreviewAnchor | null;
  /** 內容還沒準備好時不渲染 PopoverContent */
  ready?: boolean;
  /** 是否為已點擊固定的狀態（用於區分 hover 暫時預覽與固定編輯） */
  pinned?: boolean;
}>();

const emit = defineEmits<{ 'update:open': [value: boolean] }>();

const anchorReference = computed(() => reference ?? undefined);

/**
 * 點擊錨點那一列交給列表自己的切換邏輯（否則外部點擊先關閉、接著的 click 又打開）；
 * Popover 內的下拉選單掛在 Popover 外，側欄在 Shadow DOM 裡時另外判斷（見 nested-menu-guard）。
 */
function handleInteractOutside(event: CustomEvent<{ originalEvent?: Event }>): void {
  const path = event.detail?.originalEvent?.composedPath?.() ?? [];
  const anchorElement = reference instanceof Element ? reference : reference?.contextElement;
  if (anchorElement && path.includes(anchorElement)) {
    event.preventDefault();
    return;
  }
  if (isNestedMenuInteraction(path, (element) => element.hasAttribute('data-item-preview'))) {
    event.preventDefault();
  }
}
</script>

<template>
  <Popover :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <PopoverAnchor :reference="anchorReference" />
    <PopoverContent
      v-if="open && ready"
      v-bind="$attrs"
      data-item-preview
      :data-pinned="pinned ? 'true' : undefined"
      :side="side"
      align="start"
      :side-offset="10"
      :collision-padding="10"
      :avoid-collisions="true"
      :class="
        cn(
          PREVIEW_POPOVER_CLASS,
          'transition-[border-color,box-shadow] duration-150',
          pinned && 'border-primary/60 ring-1 ring-primary/25',
        )
      "
      @open-auto-focus.prevent
      @interact-outside="handleInteractOutside"
    >
      <slot />
    </PopoverContent>
  </Popover>
</template>

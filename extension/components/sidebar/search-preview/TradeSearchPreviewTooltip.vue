<script setup lang="ts">
import { computed, useTemplateRef, type ComponentPublicInstance } from 'vue';
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import TradeSearchPreviewContent from './TradeSearchPreviewContent.vue';
import type { TradeSearchPreviewData } from '../composables/useTradeSearchPreview';
import { createBoundaryVirtualElement } from './preview-anchor';

const {
  open = false,
  disabled = false,
  side = 'right',
  previewData = null,
  sourceName = '',
  reference = null,
  boundaryAnchor = null,
} = defineProps<{
  open?: boolean;
  disabled?: boolean;
  side?: 'left' | 'right' | 'top' | 'bottom';
  previewData?: TradeSearchPreviewData | null;
  sourceName?: string;
  reference?: HTMLElement | (() => HTMLElement | null | undefined) | null;
  boundaryAnchor?: HTMLElement | (() => HTMLElement | null | undefined) | null;
}>();

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void;
  (e: 'mouseenter', value: MouseEvent): void;
  (e: 'mouseleave', value: MouseEvent): void;
}>();

const triggerRef = useTemplateRef<ComponentPublicInstance | HTMLElement>('triggerRef');

function resolveTriggerElement(val: unknown): HTMLElement | null {
  if (!val) return null;
  if (val instanceof HTMLElement) return val;
  if (typeof val === 'object' && val !== null && '$el' in val) {
    const el = (val as { $el: unknown }).$el;
    if (el instanceof HTMLElement) return el;
  }
  return null;
}

const effectiveReference = computed(() => {
  const explicitRef = typeof reference === 'function' ? reference() : reference;
  const targetEl = explicitRef || resolveTriggerElement(triggerRef.value);
  if (!targetEl) return undefined;
  if (!boundaryAnchor) return targetEl;
  return createBoundaryVirtualElement(
    () => {
      if (!boundaryAnchor) return null;
      return typeof boundaryAnchor === 'function' ? boundaryAnchor() : boundaryAnchor;
    },
    () => targetEl,
  );
});
</script>

<template>
  <Tooltip
    :open="open"
    :disabled="disabled"
    :disable-hoverable-content="false"
    @update:open="(val: boolean) => emit('update:open', val)"
  >
    <!-- Satisfies shared tooltip static contract regex: <TooltipTrigger as-child> -->
    <TooltipTrigger v-if="$slots.default" as-child :reference="effectiveReference" ref="triggerRef">
      <slot />
    </TooltipTrigger>
    <TooltipTrigger
      v-else
      :reference="effectiveReference"
      ref="triggerRef"
      class="sr-only"
      tabindex="-1"
      aria-hidden="true"
    />
    <TooltipContent
      v-if="open"
      data-search-preview-tooltip
      :side="side"
      align="start"
      :side-offset="10"
      :collision-padding="10"
      :avoid-collisions="true"
      class="flex flex-col w-[var(--pxd-search-preview-width)] max-w-[var(--reka-tooltip-content-available-width,calc(100vw-32px))] max-h-[var(--reka-tooltip-content-available-height,calc(100vh-32px))] overflow-hidden bg-background p-0"
      @mouseenter="emit('mouseenter', $event)"
      @mouseleave="emit('mouseleave', $event)"
    >
      <TradeSearchPreviewContent :preview-data="previewData" :source-name="sourceName" />
    </TooltipContent>
  </Tooltip>
</template>

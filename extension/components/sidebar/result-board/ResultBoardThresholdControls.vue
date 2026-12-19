<script setup lang="ts">
/**
 * 賣家數量篩選共用的門檻調整區塊（快捷 ≥ 2 / ≥ 3 / ≥ 5 與步進器 min = 2），
 * 供官方頁浮動面板與側邊欄門檻 Popover 共用，確保下限與操作一致。
 */
import { Button } from '@/components/ui/button';
import { t } from '@/utils/i18n';
import { MIN_OFFICIAL_SELLER_COUNT } from '@/utils/result-board/board-filter-store';
import ResultBoardMinCountStepper from './ResultBoardMinCountStepper.vue';

const QUICK_PRESETS = [2, 3, 5] as const;

const {
  threshold,
  active,
  presetAttr = 'data-board-min-count-preset',
} = defineProps<{
  threshold: number;
  active: boolean;
  /** 區分官方浮層與側邊欄的測試屬性前綴 */
  presetAttr?: 'data-board-min-count-preset' | 'data-board-official-seller-preset';
}>();

const emit = defineEmits<{
  select: [value: number];
}>();

function presetBinding(preset: number): Record<string, string> {
  return { [presetAttr]: String(preset) };
}
</script>

<template>
  <div class="flex flex-col gap-[var(--pxd-space-sm)]">
    <div
      class="flex flex-wrap items-center gap-[var(--pxd-space-xs)]"
      role="group"
      data-board-official-seller-presets
    >
      <Button
        v-for="preset in QUICK_PRESETS"
        :key="preset"
        :variant="active && threshold === preset ? 'default' : 'outline'"
        size="sm"
        class="tabular-nums"
        :aria-pressed="active && threshold === preset"
        v-bind="presetBinding(preset)"
        @click="emit('select', preset)"
      >
        {{ t('resultBoard.filter.minCountShort', { count: preset }) }}
      </Button>
    </div>

    <ResultBoardMinCountStepper
      :model-value="threshold"
      :min="MIN_OFFICIAL_SELLER_COUNT"
      @update:model-value="emit('select', $event)"
    />
  </div>
</template>

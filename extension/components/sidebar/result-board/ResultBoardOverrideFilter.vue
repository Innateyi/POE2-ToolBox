<script setup lang="ts">
/**
 * 搜尋結果看板的 PoE 2 符文覆寫（Rune Override）動態區間篩選按鈕（ADR-0027）。
 *
 * 僅在 PoE 2 且目前看板結果批次至少含一項可試算裝備時顯示，
 * 指標清單動態跟隨目前批次實際存在的屬性（如武器 DPS/DPH、防具防禦/符文保護/格擋、權杖精魂）。
 */
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue';
import { Gem, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { t } from '@/utils/i18n';
import {
  BOARD_OVERRIDE_METRIC_LABEL_KEYS,
  resolveEffectiveOverrideMetric,
  type BoardOverrideMetricKey,
} from '@/utils/result-board/board-override';
import { parseBound } from './useResultBoard';

const min = defineModel<string>('min', { required: true });
const max = defineModel<string>('max', { required: true });

const { metric, availableMetrics, activeTargetText } = defineProps<{
  metric: BoardOverrideMetricKey | null;
  availableMetrics: readonly BoardOverrideMetricKey[];
  activeTargetText?: string;
}>();

const emit = defineEmits<{
  'update:metric': [metric: BoardOverrideMetricKey | null];
  clear: [];
}>();

const open = shallowRef(false);
const minInputRef = useTemplateRef<InstanceType<typeof Input>>('minInput');

const effectiveMetric = computed<BoardOverrideMetricKey | undefined>(() =>
  resolveEffectiveOverrideMetric(metric, availableMetrics),
);

const isActive = computed(
  () =>
    effectiveMetric.value !== undefined &&
    (parseBound(min.value) !== undefined || parseBound(max.value) !== undefined),
);

function selectMetric(next: BoardOverrideMetricKey): void {
  emit('update:metric', next);
}

function clear(): void {
  emit('clear');
}

watch(open, async (isOpen) => {
  if (!isOpen) return;
  await nextTick();
  minInputRef.value?.focus();
});
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <Button
        :variant="isActive || open ? 'default' : 'outline'"
        size="icon-sm"
        class="shrink-0"
        :aria-expanded="open"
        :title="t('resultBoard.overrideFilter.label')"
        :aria-label="t('resultBoard.overrideFilter.label')"
        data-board-override-toggle
      >
        <Gem />
      </Button>
    </PopoverTrigger>
    <PopoverContent
      align="end"
      :side-offset="6"
      :collision-padding="8"
      class="flex w-auto max-w-[280px] flex-col gap-[var(--pxd-space-sm)] p-[var(--pxd-space-md)] text-[length:var(--pxd-font-caption)]"
      data-board-override-popover
      @keydown.enter.prevent="open = false"
    >
      <div class="flex flex-col gap-[var(--pxd-space-xs)]">
        <span class="font-medium text-foreground">{{ t('resultBoard.overrideFilter.label') }}</span>
        <span
          v-if="activeTargetText"
          class="text-[length:var(--pxd-font-micro)] text-muted-foreground"
          data-board-override-target
        >
          {{ t('resultBoard.overrideFilter.activeTarget', { target: activeTargetText }) }}
        </span>
      </div>
      <div class="flex flex-wrap gap-[var(--pxd-space-xs)]" data-board-override-metrics>
        <Button
          v-for="key in availableMetrics"
          :key="key"
          type="button"
          size="sm"
          :variant="effectiveMetric === key ? 'default' : 'outline'"
          class="h-6 px-2 text-[length:var(--pxd-font-micro)]"
          :data-board-override-metric="key"
          @click="selectMetric(key)"
        >
          {{ t(BOARD_OVERRIDE_METRIC_LABEL_KEYS[key]) }}
        </Button>
      </div>
      <div class="flex items-center gap-[var(--pxd-space-xs)]">
        <Input
          ref="minInput"
          :model-value="min"
          size="sm"
          inputmode="decimal"
          class="w-[5.2em] tabular-nums"
          :placeholder="t('resultBoard.overrideFilter.min')"
          data-board-override-min
          @update:model-value="min = String($event)"
        />
        <span class="text-muted-foreground">–</span>
        <Input
          :model-value="max"
          size="sm"
          inputmode="decimal"
          class="w-[5.2em] tabular-nums"
          :placeholder="t('resultBoard.overrideFilter.max')"
          data-board-override-max
          @update:model-value="max = String($event)"
        />
        <Button
          v-if="isActive || min || max"
          variant="ghost"
          size="icon-sm"
          :aria-label="t('common.clearSearch')"
          :title="t('common.clearSearch')"
          data-board-override-clear
          @click="clear"
        >
          <X />
        </Button>
      </div>
    </PopoverContent>
  </Popover>
</template>

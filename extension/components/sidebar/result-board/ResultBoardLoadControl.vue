<script setup lang="ts">
/**
 * 搜尋結果看板的批次載入列：
 * 顯示已取得筆數（載入新批次時以克制的數值強調、增量徽記 `+N` 與 2px 底部進度條回饋變化）、
 * 可切換預設筆數（10 / 20 / 30 / 50 / 全部）的分割載入鈕、載入中停止鈕與停止原因。
 */
import { computed, onUnmounted, shallowRef, watch } from 'vue';
import { Check, ChevronDown, Loader2 } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { t } from '@/utils/i18n';
import {
  BOARD_COUNT_PULSE_MS,
  BOARD_DELTA_HOLD_MS,
  computeLoadProgressRatio,
  LOAD_PRESETS,
  loadPresetLabel,
  type BoardLoadPreset,
} from '@/utils/result-board/board-load-preset';
import type { LoaderState } from '@/utils/result-board/board-loader';
import { stopMessage } from './result-board-format';

const { retrievedCount, listedCount, hasSearchId, canLoadMore, loaderState, loadPreset } =
  defineProps<{
    retrievedCount: number;
    listedCount?: number;
    hasSearchId: boolean;
    canLoadMore: boolean;
    loaderState: LoaderState;
    loadPreset: BoardLoadPreset;
  }>();

const emit = defineEmits<{
  load: [preset: BoardLoadPreset];
  selectPreset: [preset: BoardLoadPreset];
  stop: [];
}>();

const isLoadMenuOpen = shallowRef(false);
const isCountPulsing = shallowRef(false);
const countTick = shallowRef(0);
const gainedDelta = shallowRef(0);

let pulseTimer: ReturnType<typeof setTimeout> | undefined;
let deltaTimer: ReturnType<typeof setTimeout> | undefined;

function clearEffectTimers(): void {
  clearTimeout(pulseTimer);
  pulseTimer = undefined;
  clearTimeout(deltaTimer);
  deltaTimer = undefined;
}

watch(
  () => retrievedCount,
  (next, prev) => {
    if (prev !== undefined && next > prev && prev > 0) {
      const diff = next - prev;
      gainedDelta.value = deltaTimer ? gainedDelta.value + diff : diff;
      countTick.value += 1;
      isCountPulsing.value = true;
      clearTimeout(pulseTimer);
      pulseTimer = setTimeout(() => {
        isCountPulsing.value = false;
        pulseTimer = undefined;
      }, BOARD_COUNT_PULSE_MS);
      clearTimeout(deltaTimer);
      deltaTimer = setTimeout(() => {
        gainedDelta.value = 0;
        deltaTimer = undefined;
      }, BOARD_DELTA_HOLD_MS);
      return;
    }
    if (prev !== undefined && next < prev) {
      clearEffectTimers();
      gainedDelta.value = 0;
      isCountPulsing.value = false;
    }
  },
);

onUnmounted(() => {
  clearEffectTimers();
});

const statusText = computed(() =>
  listedCount === undefined
    ? t('resultBoard.status.retrievedOnly', { count: retrievedCount })
    : t('resultBoard.status.retrieved', { count: retrievedCount, listed: listedCount }),
);

const statusClass = computed(() =>
  isCountPulsing.value ? 'pxd-board-count-tick font-medium text-primary' : 'text-foreground',
);

const progressRatio = computed(() =>
  loaderState.running ? computeLoadProgressRatio(retrievedCount, listedCount) : null,
);

const showCompleteLabel = computed(
  () => retrievedCount > 0 && (!loaderState.lastStop || loaderState.lastStop === 'complete'),
);

const showStopReason = computed(
  () =>
    !loaderState.running && Boolean(loaderState.lastStop) && loaderState.lastStop !== 'complete',
);
</script>

<template>
  <div class="flex flex-col gap-[var(--pxd-space-xs)]">
    <div
      class="flex min-h-[var(--control-height-sm)] min-w-0 items-center gap-[var(--pxd-space-sm)]"
    >
      <div class="flex min-w-0 flex-1 items-center gap-[var(--pxd-space-xs)]">
        <span
          :key="countTick"
          class="truncate text-[length:var(--pxd-font-body)] tabular-nums transition-colors duration-300"
          :class="statusClass"
          data-board-status
        >
          {{ statusText }}
        </span>
        <span
          v-if="gainedDelta > 0"
          class="pxd-board-delta-in shrink-0 rounded-sm border border-primary/35 bg-primary/10 px-1.5 py-0.5 text-[length:var(--pxd-font-micro)] font-semibold leading-none tabular-nums text-primary"
          data-board-count-delta
        >
          +{{ gainedDelta }}
        </span>
      </div>

      <template v-if="loaderState.running">
        <Loader2
          class="size-[var(--control-icon-sm)] shrink-0 animate-spin text-muted-foreground"
        />
        <Button variant="secondary" size="sm" data-board-stop @click="emit('stop')">
          {{ t('resultBoard.load.stop') }}
        </Button>
      </template>
      <template v-else-if="canLoadMore && hasSearchId">
        <div class="inline-flex shrink-0 items-center gap-[2px]" data-board-load-split>
          <Button size="sm" data-board-load-action @click="emit('load', loadPreset)">
            {{ loadPresetLabel(loadPreset) }}
          </Button>
          <DropdownMenu v-model:open="isLoadMenuOpen">
            <DropdownMenuTrigger as-child>
              <Button
                size="icon-sm"
                :title="t('resultBoard.load.choosePreset')"
                :aria-label="t('resultBoard.load.choosePreset')"
                data-board-load-preset
              >
                <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent v-if="isLoadMenuOpen" align="end">
              <DropdownMenuItem
                v-for="preset in LOAD_PRESETS"
                :key="String(preset)"
                :data-board-load-option="String(preset)"
                class="justify-between gap-[var(--pxd-space-md)]"
                @click="emit('selectPreset', preset)"
              >
                <span>{{ loadPresetLabel(preset) }}</span>
                <Check
                  v-if="loadPreset === preset"
                  class="size-[var(--control-icon-sm)] text-primary"
                />
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </template>
      <span
        v-else-if="showCompleteLabel"
        class="shrink-0 text-[length:var(--pxd-font-micro)] text-muted-foreground"
        data-board-stop-reason
      >
        {{ stopMessage('complete') }}
      </span>
    </div>

    <div
      v-if="progressRatio !== null"
      class="h-[2px] w-full overflow-hidden rounded-full bg-muted"
      aria-hidden="true"
      data-board-load-progress
    >
      <div
        class="h-full w-full origin-left bg-primary transition-transform duration-200 ease-out"
        :style="{ transform: `scaleX(${progressRatio})` }"
      />
    </div>

    <p
      v-if="showStopReason && loaderState.lastStop"
      class="m-0 text-[length:var(--pxd-font-micro)]"
      :class="loaderState.lastStop === 'stopped' ? 'text-muted-foreground' : 'text-destructive'"
      data-board-stop-reason
    >
      {{ stopMessage(loaderState.lastStop) }}
    </p>
  </div>
</template>

<style scoped>
@keyframes pxd-board-count-tick {
  from {
    transform: translateY(3px);
    opacity: 0.72;
  }
  to {
    transform: translateY(0);
    opacity: 1;
  }
}

@keyframes pxd-board-delta-in {
  from {
    transform: translateY(4px);
    opacity: 0;
  }
  to {
    transform: translateY(0);
    opacity: 1;
  }
}

.pxd-board-count-tick {
  animation: pxd-board-count-tick 260ms cubic-bezier(0.22, 1, 0.36, 1);
}

.pxd-board-delta-in {
  animation: pxd-board-delta-in 220ms cubic-bezier(0.22, 1, 0.36, 1);
}

@media (prefers-reduced-motion: reduce) {
  .pxd-board-count-tick,
  .pxd-board-delta-in {
    animation: none;
  }
}
</style>

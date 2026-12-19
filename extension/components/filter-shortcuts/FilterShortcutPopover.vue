<script setup lang="ts">
/**
 * 快捷篩選滑鼠移入展開的選值彈窗（Reka Popover 自動避障 + Fitts's Law 排版）：
 * - 透過 Reka `Popover` 自動處理上下翻轉（`avoid-collisions`）與左右防裁切，並由 Shadow DOM
 *   `ConfigProvider` 傳送至 `portalRoot`，完整繼承 PoeXD Theme × Scale × Density。
 * - 「清除」收進頂部標題列右側，取消底部 footer 擋路；數值型的「快捷數字格」永遠貼近觸發按鈕那一側
 *   （開在上方時置底、自動翻到下方時置頂），讓最高頻操作一移即達。
 */
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue';
import { RotateCcw } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { t } from '@/utils/i18n';
import type { FilterShortcutViewEntry } from '@/entrypoints/content/logic/filter-shortcut-controller';
import type { FilterShortcutNumericValue, FilterShortcutsPosition } from '@/utils/filter-shortcuts';
import {
  isNumericPickTarget,
  readOptionalDecimal,
  type NumericPickTarget,
} from '@/utils/filter-shortcut-draft';

const {
  entry,
  open = false,
  barPosition = 'bottom',
} = defineProps<{
  entry: FilterShortcutViewEntry;
  open?: boolean;
  barPosition?: FilterShortcutsPosition;
}>();

const emit = defineEmits<{
  setNumeric: [value: FilterShortcutNumericValue | null];
  pickOption: [value: string];
  clear: [];
  close: [];
  contentEnter: [];
  contentLeave: [];
  escape: [];
}>();

const headerRef = useTemplateRef<HTMLElement>('headerRef');

/** 鍵盤開啟時把焦點移進彈窗的第一個可操作控制項（彈窗傳送到另一個 Shadow Host，需在此處理）。 */
const focusFirstControl = async () => {
  await nextTick();
  const content = headerRef.value?.parentElement;
  content?.querySelector<HTMLElement>('input, button:not([disabled])')?.focus();
};

defineExpose({ focusFirstControl });

const inferDefaultTarget = (): NumericPickTarget => {
  const { defaultMin, defaultMax } = entry.definition;
  if (defaultMin !== undefined && defaultMax !== undefined && defaultMin === defaultMax) {
    return 'exact';
  }
  if (defaultMin === undefined && defaultMax !== undefined) {
    return 'max';
  }
  return 'min';
};

const minText = shallowRef(
  entry.activeNumeric?.min !== undefined ? String(entry.activeNumeric.min) : '',
);
const maxText = shallowRef(
  entry.activeNumeric?.max !== undefined ? String(entry.activeNumeric.max) : '',
);
const pickTarget = shallowRef<NumericPickTarget>(inferDefaultTarget());

watch(
  () => [entry.key, entry.activeNumeric?.min, entry.activeNumeric?.max] as const,
  ([, min, max]) => {
    minText.value = min !== undefined ? String(min) : '';
    maxText.value = max !== undefined ? String(max) : '';
  },
);

watch(
  () => entry.key,
  () => {
    pickTarget.value = inferDefaultTarget();
  },
);

const canReset = computed(() => entry.status === 'on' || entry.hasRememberedValue);

const handleNumericSubmit = () => {
  const min = readOptionalDecimal(minText.value);
  const max = readOptionalDecimal(maxText.value);
  if (min === undefined && max === undefined) {
    emit('setNumeric', null);
    return;
  }
  emit('setNumeric', {
    ...(min !== undefined ? { min } : {}),
    ...(max !== undefined ? { max } : {}),
  });
};

const handleTargetChange = (next: unknown) => {
  if (isNumericPickTarget(next)) pickTarget.value = next;
};

const handleQuickNumberPick = (rawVal: number | string) => {
  const num = Number(rawVal);
  if (!Number.isFinite(num)) return;
  const currentMin = readOptionalDecimal(minText.value);
  const currentMax = readOptionalDecimal(maxText.value);

  if (pickTarget.value === 'exact') {
    minText.value = String(num);
    maxText.value = String(num);
    emit('setNumeric', { min: num, max: num });
    return;
  }
  if (pickTarget.value === 'max') {
    maxText.value = String(num);
    emit('setNumeric', {
      ...(currentMin !== undefined ? { min: currentMin } : {}),
      max: num,
    });
    return;
  }
  minText.value = String(num);
  emit('setNumeric', {
    min: num,
    ...(currentMax !== undefined ? { max: currentMax } : {}),
  });
};

const isQuickNumberActive = (rawVal: number | string): boolean => {
  if (entry.status !== 'on' || !entry.activeNumeric) return false;
  const num = Number(rawVal);
  const { min, max } = entry.activeNumeric;
  if (pickTarget.value === 'exact') return min === num && max === num;
  if (pickTarget.value === 'max') return max === num;
  return min === num;
};

const isOptionSelected = (value: number | string) =>
  entry.status === 'on' && entry.activeOption !== null && entry.activeOption === String(value);

const handleOpenChange = (nextOpen: boolean) => {
  if (!nextOpen) emit('close');
};
</script>

<template>
  <Popover :open="open" @update:open="handleOpenChange">
    <PopoverTrigger as-child>
      <slot />
    </PopoverTrigger>

    <PopoverContent
      :side="barPosition === 'top' ? 'bottom' : 'top'"
      align="center"
      :side-offset="6"
      :collision-padding="8"
      avoid-collisions
      class="group pointer-events-auto flex w-auto min-w-[min(var(--pxd-result-board-seller-popover-width,260px),calc(100vw-32px))] max-w-[min(var(--pxd-overlay-inspect-width,300px),calc(100vw-32px))] flex-col overflow-hidden p-0 shadow-xl"
      data-testid="filter-shortcut-popover"
      @open-auto-focus.prevent
      @close-auto-focus.prevent
      @mouseenter="emit('contentEnter')"
      @mouseleave="emit('contentLeave')"
      @focusin="emit('contentEnter')"
      @focusout="emit('contentLeave')"
      @escape-key-down="emit('escape')"
      @click.stop
    >
      <header
        ref="headerRef"
        class="flex items-center justify-between gap-[var(--pxd-space-md)] border-b border-border px-[var(--pxd-space-lg)] py-[var(--pxd-space-md)]"
      >
        <div class="flex min-w-0 items-baseline gap-[var(--pxd-space-sm)]">
          <span
            class="min-w-0 truncate text-[length:var(--pxd-font-secondary)] font-medium text-foreground"
          >
            {{ entry.fieldLabel }}
          </span>
          <span class="shrink-0 text-[length:var(--pxd-font-micro)] text-muted-foreground">
            {{ entry.groupLabel }}
          </span>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          class="h-6 shrink-0 gap-1 px-2 text-[length:var(--pxd-font-micro)] text-muted-foreground hover:text-foreground"
          :disabled="!canReset"
          :title="t('filterShortcuts.clearOneTooltip')"
          data-testid="shortcut-popover-clear"
          @click="emit('clear')"
        >
          <RotateCcw class="size-3.5" :stroke-width="1.5" />
          {{ t('filterShortcuts.clearOne') }}
        </Button>
      </header>

      <div
        class="flex flex-col gap-[var(--pxd-space-lg)] p-[var(--pxd-space-lg)] group-data-[side=bottom]:flex-col-reverse"
      >
        <template v-if="entry.kind === 'numeric'">
          <!-- 手動精調輸入列（開在上方時置於上層，不擋高頻快捷數字格） -->
          <form
            class="flex items-center gap-[var(--pxd-space-xs)]"
            data-testid="shortcut-manual-form"
            @submit.prevent="handleNumericSubmit"
          >
            <Input
              v-model="minText"
              inputmode="decimal"
              size="sm"
              class="min-w-0 flex-1 tabular-nums"
              :placeholder="t('filterShortcuts.minPlaceholder')"
              data-testid="shortcut-manual-min"
              @focus="pickTarget = 'min'"
            />
            <span class="shrink-0 text-muted-foreground">–</span>
            <Input
              v-model="maxText"
              inputmode="decimal"
              size="sm"
              class="min-w-0 flex-1 tabular-nums"
              :placeholder="t('filterShortcuts.maxPlaceholder')"
              data-testid="shortcut-manual-max"
              @focus="pickTarget = 'max'"
            />
            <Button type="submit" size="sm" data-testid="shortcut-manual-submit">
              {{ t('filterShortcuts.apply') }}
            </Button>
          </form>

          <div v-if="entry.options.length > 0" class="h-px bg-border/60" aria-hidden="true" />

          <!-- 高頻快捷數字格（最貼近按鈕那一側） -->
          <div v-if="entry.options.length > 0" class="flex flex-col gap-[var(--pxd-space-md)]">
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              class="grid w-full grid-cols-3"
              :model-value="pickTarget"
              @update:model-value="handleTargetChange"
            >
              <ToggleGroupItem value="min" class="w-full" data-testid="shortcut-target-min">
                {{ t('filterShortcuts.target.min') }}
              </ToggleGroupItem>
              <ToggleGroupItem value="max" class="w-full" data-testid="shortcut-target-max">
                {{ t('filterShortcuts.target.max') }}
              </ToggleGroupItem>
              <ToggleGroupItem value="exact" class="w-full" data-testid="shortcut-target-exact">
                {{ t('filterShortcuts.target.exact') }}
              </ToggleGroupItem>
            </ToggleGroup>

            <ScrollArea viewport-class="max-h-[min(var(--pxd-menu-max-height,240px),40vh)]">
              <div class="grid grid-cols-4 gap-[var(--pxd-space-xs)]">
                <Button
                  v-for="opt in entry.options"
                  :key="String(opt.value)"
                  type="button"
                  size="sm"
                  :variant="isQuickNumberActive(opt.value) ? 'default' : 'outline'"
                  class="min-w-0 justify-center px-1 tabular-nums"
                  :data-shortcut-option="String(opt.value)"
                  @click="handleQuickNumberPick(opt.value)"
                >
                  <span class="truncate">{{ opt.label }}</span>
                </Button>
              </div>
            </ScrollArea>
          </div>
        </template>

        <ScrollArea
          v-else-if="entry.options.length > 0"
          viewport-class="max-h-[min(var(--pxd-menu-max-height,240px),45vh)]"
        >
          <div class="flex flex-col gap-[var(--pxd-space-xs)]">
            <Button
              v-for="opt in entry.options"
              :key="String(opt.value)"
              type="button"
              size="sm"
              :variant="isOptionSelected(opt.value) ? 'default' : 'outline'"
              class="min-w-0 justify-start"
              :data-shortcut-option="String(opt.value)"
              @click="emit('pickOption', String(opt.value))"
            >
              <span class="truncate">{{ opt.label }}</span>
            </Button>
          </div>
        </ScrollArea>
      </div>
    </PopoverContent>
  </Popover>
</template>

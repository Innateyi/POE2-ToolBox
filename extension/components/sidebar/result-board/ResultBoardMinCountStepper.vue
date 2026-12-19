<script setup lang="ts">
/** 賣家清單的「至少可直購 N 件」門檻：減、輸入、加，上下鍵也能調整；不接受負數與非數字。 */
import { shallowRef, watch } from 'vue';
import { Minus, Plus } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { t } from '@/utils/i18n';
import { runIfNotComposing } from '@/utils/ime';

const { min = 0 } = defineProps<{
  /** 允許調整的最小值（側邊欄賣家檢視預設 0，官方頁賣家篩選為 2） */
  min?: number;
}>();

const model = defineModel<number>({ required: true });

const draftText = shallowRef(String(model.value));

watch(model, (value) => {
  draftText.value = String(value);
});

function clampCount(value: string | number): number {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed >= min ? parsed : min;
}

function setCount(value: string | number): void {
  const next = clampCount(value);
  model.value = next;
  draftText.value = String(next);
}

/** 允許先以 Backspace 清空或輸入中間文字，僅在有效整數且達下限時即時同步。 */
function handleInput(value: string | number): void {
  const text = String(value);
  draftText.value = text;
  const trimmed = text.trim();
  if (trimmed === '') return;
  const parsed = Math.floor(Number(trimmed));
  if (Number.isFinite(parsed) && parsed >= min && String(parsed) === trimmed) {
    model.value = parsed;
  }
}

function commitDraft(event?: Event): void {
  const input = event?.target instanceof HTMLInputElement ? event.target : null;
  const trimmed = draftText.value.trim();
  const next = trimmed === '' ? min : clampCount(trimmed);
  const nextText = String(next);
  const prevText = draftText.value;
  model.value = next;
  draftText.value = nextText;
  if (prevText === nextText && input && input.value !== nextText) {
    input.value = nextText;
  }
}
</script>

<template>
  <div class="flex items-center gap-[var(--pxd-space-sm)] text-[length:var(--pxd-font-caption)]">
    <span>{{ t('resultBoard.filter.minCount') }}</span>
    <div
      class="inline-flex h-[var(--control-height-sm)] items-center overflow-hidden rounded-md border border-input bg-background"
    >
      <Button
        variant="ghost"
        size="icon-sm"
        class="h-full w-[calc(var(--control-height-sm)-4px)] rounded-none border-r border-border/60 text-muted-foreground hover:text-foreground"
        :disabled="model <= min"
        :aria-label="t('resultBoard.filter.decreaseMinCount')"
        data-board-min-count-dec
        @click="setCount(model - 1)"
      >
        <Minus />
      </Button>
      <Input
        :model-value="draftText"
        size="sm"
        type="text"
        inputmode="numeric"
        class="h-full w-[2.8em] rounded-none border-0 bg-transparent px-[var(--pxd-space-xs)] text-center tabular-nums shadow-none focus-visible:ring-0"
        :aria-label="t('resultBoard.filter.minCount')"
        data-board-min-count
        @update:model-value="handleInput"
        @change="commitDraft"
        @blur="commitDraft"
        @keydown.enter="runIfNotComposing($event, () => commitDraft($event), { prevent: true })"
        @keydown.up.prevent="setCount(model + 1)"
        @keydown.down.prevent="setCount(model - 1)"
      />
      <Button
        variant="ghost"
        size="icon-sm"
        class="h-full w-[calc(var(--control-height-sm)-4px)] rounded-none border-l border-border/60 text-muted-foreground hover:text-foreground"
        :aria-label="t('resultBoard.filter.increaseMinCount')"
        data-board-min-count-inc
        @click="setCount(model + 1)"
      >
        <Plus />
      </Button>
    </div>
    <span>{{ t('resultBoard.filter.minCountUnit') }}</span>
  </div>
</template>

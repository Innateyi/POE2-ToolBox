<script setup lang="ts">
/** 圖示選單的方形圖片網格（資料夾圖示與快捷篩選圖示共用同一尺寸 token）。 */
import { ScrollArea } from '@/components/ui/scroll-area';

export interface IconPickerImageItem {
  readonly id: string;
  readonly url: string;
  readonly label: string;
}

const { items, selectedId = null } = defineProps<{
  items: readonly IconPickerImageItem[];
  selectedId?: string | null;
}>();

const emit = defineEmits<{
  select: [id: string];
}>();
</script>

<template>
  <ScrollArea
    class="h-[var(--pxd-folder-icon-picker-panel-height,264px)] min-h-0 shrink"
    viewport-class="pr-[var(--pxd-space-xs)]"
  >
    <div class="grid grid-cols-5 gap-[var(--pxd-space-sm)]">
      <button
        v-for="item in items"
        :key="item.id"
        type="button"
        class="flex aspect-square items-center justify-center rounded-md border p-1.5 transition-colors hover:bg-muted/70"
        :class="
          selectedId === item.id
            ? 'border-primary bg-primary/10 ring-1 ring-primary'
            : 'border-border/50 bg-card/50'
        "
        :title="item.label"
        :data-icon-id="item.id"
        @click="emit('select', item.id)"
      >
        <img :src="item.url" class="size-full object-contain" :alt="item.label" loading="lazy" />
      </button>
    </div>
  </ScrollArea>
</template>

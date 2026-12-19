<script setup lang="ts">
/** 圖示選單的職業與昇華分區網格：每個基礎職業與其昇華獨立成區，方便快速辨識與選取。 */
import { ScrollArea } from '@/components/ui/scroll-area';
import type { IconPickerImageItem } from './IconPickerImageGrid.vue';

export interface IconPickerClassGroup {
  readonly id: string;
  readonly label: string;
  readonly items: readonly IconPickerImageItem[];
}

const { groups, selectedId = null } = defineProps<{
  groups: readonly IconPickerClassGroup[];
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
    <div class="flex flex-col gap-[var(--pxd-space-md)]">
      <section
        v-for="group in groups"
        :key="group.id"
        :data-class-group="group.id"
        class="border-t border-border/40 pt-[var(--pxd-space-sm)] first:border-t-0 first:pt-0"
      >
        <div
          class="mb-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)] font-medium text-muted-foreground"
        >
          {{ group.label }}
        </div>
        <div class="grid grid-cols-4 gap-[var(--pxd-space-sm)]">
          <button
            v-for="item in group.items"
            :key="item.id"
            type="button"
            class="flex flex-col items-center justify-center rounded-md border p-[var(--pxd-space-xs)] transition-colors hover:bg-muted/70"
            :class="
              selectedId === item.id
                ? 'border-primary bg-primary/10 ring-1 ring-primary'
                : 'border-border/50 bg-card/50'
            "
            :title="item.label"
            :data-icon-id="item.id"
            @click="emit('select', item.id)"
          >
            <img
              :src="item.url"
              class="h-[var(--pxd-folder-icon-picker-wide-height,45px)] w-[var(--pxd-folder-icon-picker-wide-width,60px)] rounded-xs object-cover"
              :alt="item.label"
              loading="lazy"
            />
            <span
              class="mt-[var(--pxd-space-xs)] w-full truncate text-center text-[length:var(--pxd-font-micro)] text-muted-foreground"
            >
              {{ item.label }}
            </span>
          </button>
        </div>
      </section>
    </div>
  </ScrollArea>
</template>

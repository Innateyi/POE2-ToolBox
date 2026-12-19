<script setup lang="ts" generic="T extends string">
/** 圖示選單的分類頁籤：底線式切換（資料夾圖示與快捷篩選圖示共用）。 */
const { tabs, modelValue } = defineProps<{
  tabs: ReadonlyArray<{ readonly id: T; readonly label: string }>;
  modelValue: T;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: T];
}>();
</script>

<template>
  <div role="tablist" class="flex shrink-0 border-b border-border">
    <button
      v-for="tab in tabs"
      :key="tab.id"
      type="button"
      role="tab"
      :aria-selected="modelValue === tab.id"
      :data-tab="tab.id"
      class="-mb-px min-w-0 flex-1 truncate border-b-2 px-[var(--pxd-space-sm)] pt-[var(--pxd-space-xs)] pb-[var(--pxd-space-sm)] text-[length:var(--pxd-font-caption)] font-medium transition-colors"
      :class="
        modelValue === tab.id
          ? 'border-primary text-foreground'
          : 'border-transparent text-muted-foreground hover:text-foreground'
      "
      @click="emit('update:modelValue', tab.id)"
    >
      {{ tab.label }}
    </button>
  </div>
</template>

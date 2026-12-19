<script setup lang="ts">
import { AlertTriangle } from '@lucide/vue';

/** 找相似查詢複雜度超出上限時共用的略過詞綴警示（草稿預警與執行後結果共用） */
defineProps<{
  title: string;
  labels: readonly string[];
}>();
</script>

<template>
  <div
    class="flex flex-col gap-[var(--pxd-space-xs)] rounded-md border border-destructive/40 bg-destructive/10 px-[var(--pxd-space-sm)] py-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)] text-destructive"
  >
    <div class="flex items-center gap-[var(--pxd-space-xs)] font-medium">
      <AlertTriangle class="size-[var(--control-icon-sm)] shrink-0" aria-hidden="true" />
      <span>{{ title }}</span>
    </div>
    <ul class="m-0 list-disc pl-[var(--pxd-space-xl)] text-foreground">
      <li v-for="(label, index) in labels" :key="index" class="truncate" :title="label">
        {{ label }}
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { t } from '@/utils/i18n';
import { getModTagLabel, getModTagTone, type TagMatchMode } from '@/utils/mod-tag-catalog';

defineProps<{
  selectedTags: readonly string[];
  excludedTags: readonly string[];
  tagMatchMode: TagMatchMode;
}>();

const emit = defineEmits<{
  'toggle-tag': [tag: string];
  'toggle-exclude-tag': [tag: string];
  'clear-tags': [];
}>();
</script>

<template>
  <div
    v-if="selectedTags.length > 0 || excludedTags.length > 0"
    data-active-tag-chips
    class="mb-[var(--pxd-space-sm)] flex flex-wrap items-center gap-1.5"
  >
    <button
      v-for="tag in selectedTags"
      :key="'inc_' + tag"
      type="button"
      :data-active-tag-chip="tag"
      :data-mod-tag-tone="getModTagTone(tag)"
      data-active="true"
      class="pxd-mod-tag-chip inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[length:var(--pxd-font-caption)] transition-colors cursor-pointer select-none"
      @click="emit('toggle-tag', tag)"
    >
      <span>{{ getModTagLabel(tag) }}</span>
      <X class="size-[var(--control-icon-sm,14px)] opacity-70" />
    </button>
    <button
      v-for="tag in excludedTags"
      :key="'exc_' + tag"
      type="button"
      :data-excluded-tag-chip="tag"
      :data-mod-tag-tone="getModTagTone(tag)"
      data-excluded="true"
      class="pxd-mod-tag-chip inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[length:var(--pxd-font-caption)] transition-colors cursor-pointer select-none"
      @click="emit('toggle-exclude-tag', tag)"
    >
      <span class="leading-none">−</span>
      <span>{{ getModTagLabel(tag) }}</span>
      <X class="size-[var(--control-icon-sm,14px)] opacity-70" />
    </button>
    <span
      v-if="selectedTags.length > 1"
      class="text-[length:var(--pxd-font-micro)] text-muted-foreground select-none"
    >
      ({{
        tagMatchMode === 'all'
          ? t('filterPane.tagFilter.matchAll')
          : t('filterPane.tagFilter.matchAny')
      }})
    </span>
    <Button
      type="button"
      variant="ghost"
      size="sm"
      class="text-muted-foreground"
      @click="emit('clear-tags')"
    >
      {{ t('filterPane.tagFilter.clear') }}
    </Button>
  </div>
</template>

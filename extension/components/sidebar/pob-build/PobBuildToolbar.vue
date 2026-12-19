<script setup lang="ts">
import { useTemplateRef, watch } from 'vue';
import { ChevronsDownUp, Plus, Search, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { t, type I18nKey } from '@/utils/i18n';
import { runIfNotComposing } from '@/utils/ime';

const { hasExpandedBuild, isFiltering, hasBuilds, isSearchVisible, errorKey, isImportOpen } =
  defineProps<{
    hasExpandedBuild: boolean;
    isFiltering: boolean;
    hasBuilds: boolean;
    isSearchVisible: boolean;
    errorKey: I18nKey | null;
    isImportOpen: boolean;
  }>();

const searchQuery = defineModel<string>('searchQuery', { required: true });

const emit = defineEmits<{
  openImport: [];
  collapseAll: [];
  toggleSearch: [];
  closeSearch: [];
}>();

const searchInputRef = useTemplateRef<InstanceType<typeof Input>>('searchInputRef');

watch(
  () => isSearchVisible,
  (visible) => {
    if (!visible) return;
    searchInputRef.value?.focus();
  },
  { flush: 'post' },
);
</script>

<template>
  <div
    class="flex items-center gap-[var(--pxd-space-sm)] pb-[var(--pxd-space-md)] w-full max-w-full min-w-0"
  >
    <Button
      variant="default"
      size="sm"
      class="min-w-0 flex-1 font-bold"
      data-pob-build-add
      :title="t('pobBuild.addBuildBtn')"
      @click="emit('openImport')"
    >
      <Plus />
      <span class="pxd-toolbar-btn-text truncate">{{ t('pobBuild.addBuildBtn') }}</span>
    </Button>

    <Button
      variant="outline"
      size="sm"
      class="font-bold shrink-0"
      data-pob-build-collapse-all
      :disabled="!hasExpandedBuild || isFiltering"
      :title="t('common.collapseAll')"
      @click="emit('collapseAll')"
    >
      <ChevronsDownUp />
      <span class="pxd-toolbar-btn-text truncate">
        {{ t('common.collapseAll') }}
      </span>
    </Button>

    <Button
      :variant="isSearchVisible ? 'default' : 'outline'"
      size="icon-sm"
      class="shrink-0"
      data-pob-build-search-toggle
      :disabled="!hasBuilds && !isSearchVisible"
      :title="isSearchVisible ? t('bookmark.search.closeTooltip') : t('pobBuild.searchTooltip')"
      @click="emit('toggleSearch')"
    >
      <Search />
    </Button>
  </div>

  <Separator class="mb-[var(--pxd-space-md)]" />

  <div v-if="isSearchVisible" class="relative mb-[var(--pxd-space-md)] flex items-center">
    <Search
      class="pointer-events-none absolute left-[var(--input-padding-x-sm)] size-[var(--control-icon-sm,14px)] text-muted-foreground"
    />
    <Input
      ref="searchInputRef"
      v-model="searchQuery"
      size="sm"
      :placeholder="t('pobBuild.searchPlaceholder')"
      class="w-full pl-[calc(var(--input-padding-x-sm)+var(--control-icon-sm,14px)+var(--pxd-space-sm))] pr-[calc(var(--control-height-sm)+var(--pxd-space-xs))]"
      data-pob-build-filter
      @keydown.esc="
        runIfNotComposing($event, () => emit('closeSearch'), { stop: true, prevent: true })
      "
    />
    <Button
      v-if="searchQuery"
      variant="ghost"
      size="icon-sm"
      class="absolute right-[var(--pxd-space-xs)]"
      :title="t('common.clearSearch')"
      @click="searchQuery = ''"
    >
      <X />
    </Button>
  </div>

  <div
    v-if="errorKey && !isImportOpen"
    role="alert"
    data-pob-build-error
    class="mb-[var(--pxd-space-md)] rounded-md border border-destructive/40 bg-destructive/10 px-[var(--pxd-space-md)] py-[var(--pxd-space-xs)] text-[length:var(--pxd-font-secondary)] text-destructive"
  >
    {{ t(errorKey) }}
  </div>
</template>

<script setup lang="ts">
/**
 * 快捷篩選列的薄殼宿主 SFC：
 * 承載 Reka `ConfigProvider`（將 Popover 傳送至 Shadow DOM 內的 `portalRoot`），
 * 確保所有懸停面板完整繼承 PoeXD Theme × Scale × Density，並與官方頁面樣式隔離。
 * （設定對話框改由獨立頂層 Shadow Host `poexd-filter-shortcut-dialog` 掛載，確保層級高於市集與側邊欄。）
 */
import { ConfigProvider } from 'reka-ui';
import type { FilterShortcutViewEntry } from '@/entrypoints/content/logic/filter-shortcut-controller';
import type { FilterShortcutNumericValue, FilterShortcutsPosition } from '@/utils/filter-shortcuts';
import FilterShortcutRow from './FilterShortcutRow.vue';

const {
  portal,
  entries,
  hasAnyOn,
  openPopoverKey,
  settingsOpen,
  barPosition = 'bottom',
  showActiveFiltersToggle = false,
  activeFiltersOnly = false,
  activeFiltersCount = 0,
} = defineProps<{
  portal: HTMLElement | null;
  entries: readonly FilterShortcutViewEntry[];
  hasAnyOn: boolean;
  openPopoverKey: string | null;
  settingsOpen: boolean;
  barPosition?: FilterShortcutsPosition;
  showActiveFiltersToggle?: boolean;
  activeFiltersOnly?: boolean;
  activeFiltersCount?: number;
}>();

const emit = defineEmits<{
  toggle: [key: string];
  openPopover: [key: string];
  closePopover: [];
  setNumeric: [key: string, value: FilterShortcutNumericValue | null];
  pickOption: [key: string, value: string];
  clearOne: [key: string];
  clearAll: [];
  openSettings: [];
  toggleActiveFilters: [];
}>();
</script>

<template>
  <ConfigProvider :teleport-to="portal ?? undefined" :scroll-body="false">
    <div class="relative w-full">
      <FilterShortcutRow
        :entries="entries"
        :has-any-on="hasAnyOn"
        :open-popover-key="openPopoverKey"
        :settings-open="settingsOpen"
        :bar-position="barPosition"
        :show-active-filters-toggle="showActiveFiltersToggle"
        :active-filters-only="activeFiltersOnly"
        :active-filters-count="activeFiltersCount"
        @toggle="emit('toggle', $event)"
        @open-popover="emit('openPopover', $event)"
        @close-popover="emit('closePopover')"
        @set-numeric="(key, value) => emit('setNumeric', key, value)"
        @pick-option="(key, value) => emit('pickOption', key, value)"
        @clear-one="emit('clearOne', $event)"
        @clear-all="emit('clearAll')"
        @open-settings="emit('openSettings')"
        @toggle-active-filters="emit('toggleActiveFilters')"
      />
    </div>
  </ConfigProvider>
</template>

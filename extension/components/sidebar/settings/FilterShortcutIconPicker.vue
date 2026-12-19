<script setup lang="ts">
/** 快捷篩選的換圖示選單：版面、尺寸與分頁樣式對齊書籤資料夾圖示選單（共用 icon-picker 元件）。 */
import { computed, shallowRef } from 'vue';
import { Ban, RotateCcw } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { getActiveDisplayLocale, t } from '@/utils/i18n';
import type { PoeVersion } from '@/utils/trade-context';
import {
  getShortcutIconCatalog,
  getShortcutIconLabel,
  resolveShortcutIcon,
  type ShortcutIconCategory,
} from '@/utils/filter-shortcut-icons';
import IconPickerImageGrid from '@/components/sidebar/icon-picker/IconPickerImageGrid.vue';
import IconPickerTabs from '@/components/sidebar/icon-picker/IconPickerTabs.vue';

const {
  open,
  gameVersion,
  fieldId,
  icon = undefined,
} = defineProps<{
  open: boolean;
  gameVersion: PoeVersion;
  fieldId: string;
  icon?: string | null;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  select: [icon: string | null | undefined];
}>();

const activeTab = shallowRef<ShortcutIconCategory>('currency');
const locale = computed(() => getActiveDisplayLocale());

const tabs = computed<Array<{ id: ShortcutIconCategory; label: string }>>(() => [
  { id: 'currency', label: t('filterShortcuts.iconPicker.tabCurrency') },
  { id: 'item', label: t('filterShortcuts.iconPicker.tabItem') },
]);

const tabItems = computed(() =>
  getShortcutIconCatalog(gameVersion, activeTab.value).map((entry) => ({
    id: entry.id,
    url: entry.url,
    label: getShortcutIconLabel(entry.labels, locale.value),
  })),
);
const resolvedCurrent = computed(() => resolveShortcutIcon(fieldId, icon, gameVersion));

const selectIcon = (next: string | null | undefined) => {
  emit('select', next);
  emit('update:open', false);
};
</script>

<template>
  <Popover :open="open" @update:open="emit('update:open', $event)">
    <PopoverTrigger as-child>
      <slot />
    </PopoverTrigger>
    <PopoverContent
      align="start"
      :side-offset="6"
      :collision-padding="8"
      class="flex max-h-[var(--reka-popover-content-available-height,calc(100vh-32px))] w-[min(var(--pxd-folder-icon-picker-width,368px),calc(100vw-32px))] flex-col gap-[var(--pxd-space-md)] overflow-hidden text-[length:var(--pxd-font-secondary)]"
      @click.stop
    >
      <IconPickerTabs v-model="activeTab" :tabs="tabs" />

      <IconPickerImageGrid
        :items="tabItems"
        :selected-id="resolvedCurrent?.id ?? null"
        @select="selectIcon"
      />

      <div
        class="flex shrink-0 items-center justify-between gap-[var(--pxd-space-sm)] border-t border-border/60 pt-[var(--pxd-space-sm)]"
      >
        <Button
          type="button"
          variant="outline"
          size="sm"
          :class="{ 'border-primary bg-primary/10': icon === null }"
          @click="selectIcon(null)"
        >
          <Ban :stroke-width="1.5" />
          {{ t('filterShortcuts.iconPicker.noIcon') }}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          :disabled="icon === undefined"
          @click="selectIcon(undefined)"
        >
          <RotateCcw :stroke-width="1.5" />
          {{ t('filterShortcuts.iconPicker.useDefault') }}
        </Button>
      </div>
    </PopoverContent>
  </Popover>
</template>

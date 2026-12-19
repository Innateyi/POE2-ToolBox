<script setup lang="ts">
/**
 * 自訂快捷篩選對話框外殼：
 * - 掛載於頂層浮動 Shadow Host，並直接使用 PoeXD 共用
 *   `Dialog` / `DialogContent`（`layer="system"`），與詞綴篩選器、臨時搜尋對話框保持完全一致的
 *   遮罩、動畫、層級（下拉與圖示選擇器在 `z-(--pxd-z-floating)` 上方）、Theme × Scale × Density。
 */
import { Check, PanelBottom, PanelTop } from '@lucide/vue';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { t } from '@/utils/i18n';
import type { PoeVersion } from '@/utils/trade-context';
import type { FilterShortcutDefinition, FilterShortcutsPosition } from '@/utils/filter-shortcuts';
import FilterShortcutSettings from '@/components/sidebar/settings/FilterShortcutSettings.vue';

const {
  open = false,
  gameVersion,
  shortcuts,
  barPosition = 'bottom',
  barSticky = true,
} = defineProps<{
  open?: boolean;
  gameVersion: PoeVersion;
  shortcuts: readonly FilterShortcutDefinition[];
  barPosition?: FilterShortcutsPosition;
  barSticky?: boolean;
}>();

const emit = defineEmits<{
  update: [next: FilterShortcutDefinition[]];
  updatePosition: [position: FilterShortcutsPosition];
  updateSticky: [sticky: boolean];
  restoreDefaults: [];
  close: [];
}>();

const handleOpenChange = (nextOpen: boolean) => {
  if (!nextOpen) emit('close');
};

const handlePositionChange = (next: unknown) => {
  if (next === 'top' || next === 'bottom') {
    emit('updatePosition', next);
  }
};

/** 開啟時把焦點留在對話框本體，兼顧鍵盤 Tab 導覽並避免首顆預覽鍵亮起焦點框。 */
const handleOpenAutoFocus = (event: Event) => {
  event.preventDefault();
  const dialogEl = (event.currentTarget ?? event.target) as HTMLElement | null;
  dialogEl?.focus({ preventScroll: true });
};
</script>

<template>
  <Dialog :open="open" @update:open="handleOpenChange">
    <DialogContent
      layer="system"
      overlay-class="pointer-events-auto"
      close-class="top-[calc((var(--pxd-sidebar-affix-dialog-header-height)-var(--control-height-sm,28px))/2)] right-[var(--pxd-pane-padding)]"
      class="pointer-events-auto flex h-[min(680px,calc(100vh-32px))] w-[calc(100vw-32px)] max-w-[920px] flex-col gap-0 overflow-hidden p-0 outline-none"
      data-testid="filter-shortcut-configurator"
      @open-auto-focus="handleOpenAutoFocus"
    >
      <DialogHeader
        class="flex h-[var(--pxd-sidebar-affix-dialog-header-height)] shrink-0 flex-row items-center gap-[var(--pxd-space-md)] space-y-0 border-b border-border bg-background py-0 pl-[var(--pxd-pane-padding)] pr-[calc(var(--control-height-sm,28px)+var(--pxd-pane-padding)+var(--pxd-space-md))]"
      >
        <div class="flex min-w-0 items-baseline gap-[var(--pxd-space-md)]">
          <DialogTitle
            class="text-[length:var(--pxd-font-section-title)] font-medium text-foreground"
          >
            {{ t('filterShortcuts.settings.title') }}
          </DialogTitle>
          <span
            class="shrink-0 text-[length:var(--pxd-font-caption)] tabular-nums text-muted-foreground"
          >
            {{ gameVersion === 'poe2' ? 'PoE 2' : 'PoE 1'
            }}<template v-if="shortcuts.length > 0">
              · {{ t('filterShortcuts.settings.count', { count: String(shortcuts.length) }) }}
            </template>
          </span>
        </div>

        <span
          class="ml-auto inline-flex shrink-0 items-center gap-1 text-[length:var(--pxd-font-micro)] text-muted-foreground"
        >
          <Check class="size-3.5" :stroke-width="1.5" />
          {{ t('filterShortcuts.settings.autoSaved') }}
        </span>

        <DialogDescription class="sr-only">
          {{ t('filterShortcuts.settings.description') }}
        </DialogDescription>
      </DialogHeader>

      <FilterShortcutSettings
        :game-version="gameVersion"
        :shortcuts="shortcuts"
        embedded-in-dialog
        @update="emit('update', $event)"
        @restore-defaults="emit('restoreDefaults')"
        @close="emit('close')"
      >
        <template #bar-controls>
          <div class="flex shrink-0 items-center gap-[var(--pxd-space-lg)]">
            <div class="flex items-center gap-[var(--pxd-space-sm)]">
              <span class="text-[length:var(--pxd-font-micro)] text-muted-foreground">
                {{ t('filterShortcuts.settings.positionLabel') }}
              </span>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                :model-value="barPosition"
                data-testid="filter-shortcut-position-toggle"
                @update:model-value="handlePositionChange"
              >
                <ToggleGroupItem
                  value="top"
                  class="h-[var(--control-height-sm,28px)] gap-1 px-2 text-[length:var(--pxd-font-micro)]"
                  :title="t('filterShortcuts.settings.positionTopHint')"
                  data-testid="filter-shortcut-position-top"
                >
                  <PanelTop class="size-3.5" :stroke-width="1.5" />
                  {{ t('filterShortcuts.settings.positionTop') }}
                </ToggleGroupItem>
                <ToggleGroupItem
                  value="bottom"
                  class="h-[var(--control-height-sm,28px)] gap-1 px-2 text-[length:var(--pxd-font-micro)]"
                  :title="t('filterShortcuts.settings.positionBottomHint')"
                  data-testid="filter-shortcut-position-bottom"
                >
                  <PanelBottom class="size-3.5" :stroke-width="1.5" />
                  {{ t('filterShortcuts.settings.positionBottom') }}
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            <label
              class="flex cursor-pointer items-center gap-[var(--pxd-space-sm)] text-[length:var(--pxd-font-micro)] text-muted-foreground transition-colors hover:text-foreground"
              :title="t('filterShortcuts.settings.stickyHint')"
            >
              <Switch
                :model-value="barSticky"
                data-testid="filter-shortcut-sticky-toggle"
                @update:model-value="emit('updateSticky', $event)"
              />
              {{ t('filterShortcuts.settings.sticky') }}
            </label>
          </div>
        </template>
      </FilterShortcutSettings>
    </DialogContent>
  </Dialog>
</template>

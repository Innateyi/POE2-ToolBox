<script setup lang="ts">
import { computed } from 'vue';
import {
  ArrowRight,
  BookmarkPlus,
  Ellipsis,
  ExternalLink,
  FolderPlus,
  Radio,
  RotateCcw,
  Save,
  Send,
  Trash2,
} from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { t } from '@/utils/i18n';
import FolderIcon from '../FolderIcon.vue';
import { getFolderItemIndentLevel } from '../bookmark-tree';
import { formatPobRowDetail } from '../pob-workspace';
import { IDLE_ROW_CLASS, SELECTED_ROW_CLASS } from '../row-state-classes';
import PobItemImage from './PobItemImage.vue';
import type { ShoppingRow } from './pob-build-view';
import { getPobEntryNameClass, usePobShoppingRowContext } from './pob-row-context';

const { buildId, row } = defineProps<{
  buildId: string;
  row: ShoppingRow;
}>();

const ctx = usePobShoppingRowContext();

const searchable = computed(() => ctx.canSearch(row));
const previewable = computed(() => ctx.canPreview(row));
const pinned = computed(() => ctx.isPreviewPinned(buildId, row.key));
const menuOpen = computed(() => ctx.isRowMenuOpen(buildId, row.key));
const searchUrl = computed(() =>
  searchable.value ? ctx.resolveSearchUrl(buildId, row) : undefined,
);
const nameClass = computed(() => getPobEntryNameClass(row));
const detailText = computed(() => formatPobRowDetail(row));
const rowTooltip = computed(() => {
  if (!searchable.value) return t('pobBuild.noSearchTitle');
  if (previewable.value) return t('pobBuild.toggleModsTitle');
  return t('pobBuild.searchTitle');
});

/** 左鍵／Enter 點擊項目：與裝備欄一致，有詞綴可調時開關預覽，否則直接前往搜尋 */
const handlePrimaryClick = (event: Event) => {
  if (!searchable.value) return;
  if (event instanceof MouseEvent && (event.ctrlKey || event.metaKey)) {
    ctx.openSearch(buildId, row, 'new-tab');
    return;
  }
  if (previewable.value) {
    ctx.togglePreview(buildId, row.key, event);
    return;
  }
  ctx.openSearch(buildId, row, 'current');
};

/**
 * 中鍵：有存回代碼（`href`）時由瀏覽器原生開新分頁；沒有時擋掉按下的自動捲動，
 * 放開後由 openSearch 壓縮條件再開新分頁（無聯盟時由它提示錯誤）
 */
const handleMiddleDown = (event: MouseEvent) => {
  if (searchable.value && !ctx.resolveSearchUrl(buildId, row)) event.preventDefault();
};
const handleAuxClick = (event: MouseEvent) => {
  if (event.button !== 1 || !searchable.value || ctx.resolveSearchUrl(buildId, row)) {
    return;
  }
  void ctx.openSearch(buildId, row, 'new-tab');
};
</script>

<template>
  <div
    data-pob-build-row
    :data-done="row.done ? 'true' : 'false'"
    :data-preview="pinned ? 'true' : undefined"
    :class="[pinned ? SELECTED_ROW_CLASS : IDLE_ROW_CLASS]"
    class="group/row relative flex items-center gap-[var(--pxd-space-sm)] border-0 border-b border-border px-[var(--pxd-space-md)] py-[var(--pxd-bookmark-row-padding-y)] last:border-b-0 transition-colors"
  >
    <Checkbox
      :model-value="row.done"
      :aria-label="t('pobBuild.doneAria', { name: row.label })"
      data-pob-build-done
      @update:model-value="ctx.toggleDone(buildId, row.key)"
    />

    <span
      :aria-hidden="row.icon ? undefined : 'true'"
      :data-pob-build-icon-hover="row.icon ? '' : undefined"
      :data-pob-build-icon-placeholder="row.icon ? undefined : ''"
      class="flex size-[var(--control-height-sm)] shrink-0 items-center justify-center"
      :class="{
        'opacity-50': row.done,
        'cursor-pointer': previewable,
        'rounded-sm border border-border bg-muted text-[length:var(--pxd-font-micro)] font-bold text-muted-foreground':
          !row.icon,
      }"
      @click.stop="previewable && ctx.togglePreview(buildId, row.key, $event)"
      @mouseenter="ctx.hoverPreview(buildId, row, $event)"
      @mouseleave="ctx.leavePreview()"
    >
      <PobItemImage
        v-if="row.icon"
        data-pob-build-icon
        class="max-h-full max-w-full object-contain"
        :src="row.icon"
        :layers="row.iconLayers"
        :width="row.iconSize?.width"
        :height="row.iconSize?.height"
        :foulborn="row.foulborn && !row.iconFoulborn"
      />
      <template v-else>?</template>
    </span>

    <component
      :is="searchable ? 'a' : 'button'"
      :type="searchable ? undefined : 'button'"
      :disabled="searchable ? undefined : true"
      :href="searchUrl"
      :tabindex="searchable ? 0 : undefined"
      :draggable="searchable ? 'false' : undefined"
      data-pob-build-search
      class="flex min-h-[var(--control-height-sm)] min-w-0 flex-1 items-center justify-between gap-[var(--pxd-space-sm)] rounded-sm border-0 bg-transparent p-0 text-left text-[length:var(--pxd-font-body)] text-foreground no-underline cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      :class="{
        'line-through opacity-50': row.done,
        'opacity-60': !searchable,
      }"
      :title="rowTooltip"
      @click.prevent="handlePrimaryClick"
      @mousedown.middle="handleMiddleDown"
      @auxclick="handleAuxClick"
      @keydown.enter.prevent="handlePrimaryClick"
      @keydown.space.prevent="ctx.toggleDone(buildId, row.key)"
    >
      <span class="flex min-w-0 items-baseline gap-[var(--pxd-space-xs)]">
        <span class="min-w-0 truncate font-medium" :class="nameClass">{{ row.label }}</span>
        <span
          v-if="row.suffix"
          data-pob-build-suffix
          class="shrink-0 text-[length:var(--pxd-font-caption)] text-muted-foreground tabular-nums"
          >{{ row.suffix }}</span
        >
        <span
          v-if="row.foulborn"
          data-pob-build-foulborn
          class="shrink-0 text-[length:var(--pxd-font-caption)] font-semibold text-[var(--pxd-foulborn)]"
          >{{ t('pobBuild.foulborn') }}</span
        >
        <span
          v-if="row.corrupted"
          data-pob-build-corrupted
          class="shrink-0 text-[length:var(--pxd-font-caption)] font-semibold text-[var(--pxd-corrupted)]"
          >{{ t('pobBuild.corrupted') }}</span
        >
        <span
          v-if="row.searchCustomized"
          data-pob-build-customized
          role="img"
          class="size-[6px] shrink-0 self-center rounded-full bg-primary"
          :title="t('pobBuild.customizedTitle')"
          :aria-label="t('pobBuild.customizedTitle')"
        />
      </span>
      <span
        class="flex shrink-0 items-center gap-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)] text-muted-foreground group-hover/row:hidden"
        :class="{ hidden: menuOpen }"
      >
        <span>{{ detailText }}</span>
      </span>
    </component>

    <div
      :class="menuOpen ? 'flex' : 'hidden group-hover/row:flex'"
      class="shrink-0 items-center gap-[var(--pxd-space-xs)]"
    >
      <Button
        v-if="searchable"
        variant="ghost"
        size="icon-sm"
        data-pob-build-open
        :title="t('pobBuild.searchCurrentBtn')"
        :aria-label="t('pobBuild.searchCurrentBtn')"
        @click.stop="ctx.openSearch(buildId, row, 'current')"
      >
        <ArrowRight />
      </Button>
      <Button
        v-if="searchable"
        variant="ghost"
        size="icon-sm"
        data-pob-build-open-new-tab
        :title="t('pobBuild.openNewTabTitle')"
        :aria-label="t('pobBuild.openNewTabTitle')"
        @click.stop="ctx.openSearch(buildId, row, 'new-tab')"
      >
        <ExternalLink />
      </Button>
      <DropdownMenu
        :open="menuOpen"
        @update:open="(open) => ctx.setRowMenuOpen(buildId, row.key, open)"
      >
        <DropdownMenuTrigger as-child>
          <Button
            variant="ghost"
            size="icon-sm"
            data-pob-build-more
            :title="t('common.moreActions')"
            :aria-label="t('common.moreActions')"
            @click.stop
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          v-if="menuOpen"
          align="end"
          class="max-h-[min(calc(var(--pxd-menu-max-height,240px)_*_1.5),var(--reka-dropdown-menu-content-available-height,calc(100vh-32px)))]"
        >
          <DropdownMenuItem
            v-if="ctx.liveSearchEnabled.value"
            :disabled="!searchable"
            data-pob-build-send-console
            @click="ctx.sendToLiveSearch(buildId, row)"
          >
            <Send class="text-muted-foreground" />
            {{ t('common.sendToConsole') }}
          </DropdownMenuItem>
          <DropdownMenuItem
            :disabled="!searchable"
            data-pob-build-open-live
            @click="ctx.openLiveSearch(buildId, row)"
          >
            <Radio class="text-muted-foreground" />
            {{ t('common.openLiveSearch') }}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            data-pob-build-save-current
            @click="ctx.saveCurrentSearch(buildId, row)"
          >
            <Save class="text-muted-foreground" />
            {{ t('pobBuild.saveCurrentSearch') }}
          </DropdownMenuItem>
          <DropdownMenuItem
            v-if="row.searchCustomized"
            data-pob-build-menu-reset
            @click="ctx.resetSearch(buildId, row.key)"
          >
            <RotateCcw class="text-muted-foreground" />
            {{ t('pobBuild.mods.reset') }}
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger :disabled="!searchable" data-pob-build-add-bookmark>
              <BookmarkPlus class="text-muted-foreground" />
              {{ t('common.addToBookmarks') }}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent
              class="w-[var(--pxd-menu-sub-width,192px)] max-h-[min(var(--pxd-menu-sub-max-height,180px),var(--reka-dropdown-menu-content-available-height,calc(100vh-32px)))] overflow-y-auto pxd-scrollbar"
            >
              <DropdownMenuItem
                data-pob-build-create-bookmark-folder
                @click="ctx.addToNewBuildFolder(buildId, row)"
              >
                <FolderPlus class="shrink-0 text-muted-foreground" />
                <span class="min-w-0 flex-1 truncate">{{ t('pobBuild.createBuildFolder') }}</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                v-if="ctx.bookmarkFolders.value === null"
                disabled
                class="text-muted-foreground"
              >
                {{ t('common.loading') }}
              </DropdownMenuItem>
              <DropdownMenuItem
                v-else-if="ctx.bookmarkFolders.value.length === 0"
                disabled
                class="text-muted-foreground"
              >
                {{ t('pobBuild.noFolders') }}
              </DropdownMenuItem>
              <DropdownMenuItem
                v-for="folder in ctx.bookmarkFolders.value ?? []"
                :key="folder.id"
                data-pob-build-bookmark-folder
                @click="ctx.addToBookmarks(buildId, row, folder.id)"
              >
                <span
                  v-if="getFolderItemIndentLevel(folder.depth) > 0"
                  class="flex shrink-0 items-center -mr-[var(--control-gap-sm)]"
                  aria-hidden="true"
                >
                  <span
                    v-for="step in getFolderItemIndentLevel(folder.depth)"
                    :key="step"
                    class="w-[var(--pxd-space-md)] shrink-0"
                  />
                </span>
                <FolderIcon :icon="folder.icon" :color="folder.color" />
                <span class="min-w-0 flex-1 truncate">{{ folder.name }}</span>
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            data-pob-build-remove
            @click="ctx.removeEntry(buildId, row.key)"
          >
            <Trash2 class="text-destructive" />
            {{ t('pobBuild.removeTitle') }}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  </div>
</template>

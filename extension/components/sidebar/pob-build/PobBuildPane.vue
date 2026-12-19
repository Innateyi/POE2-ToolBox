<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue';
import { Loader2, Plus, ShoppingCart } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { t } from '@/utils/i18n';
import { getPreferences } from '@/utils/preferences';
import { getPoeVersion } from '@/utils/trade-context';
import { useModifierKeyHeld } from '../composables/useModifierKeyHeld';
import { rowAnchorFromEvent } from '../composables/useTradeSearchPreview';
import type { PreviewAnchor } from '../item-preview/preview-classes';
import SidebarEmptyState from '../layout/SidebarEmptyState.vue';
import SidebarFilterEmptyState from '../layout/SidebarFilterEmptyState.vue';
import SidebarPane from '../layout/SidebarPane.vue';
import { formatPobRowDetail, usePobWorkspace } from '../pob-workspace';
import PobBuildCard from './PobBuildCard.vue';
import PobBuildImportDialog from './PobBuildImportDialog.vue';
import PobBuildToolbar from './PobBuildToolbar.vue';
import PobEntryPreviewPopover from './PobEntryPreviewPopover.vue';
import type { BuildView, ShoppingRow, SocketContent } from './pob-build-view';
import {
  getPobEntryNameClass,
  POB_PREVIEW_ANCHOR,
  providePobShoppingRowContext,
} from './pob-row-context';

const { sidebarPosition = 'left', active = true } = defineProps<{
  sidebarPosition?: 'left' | 'right';
  /** 此分頁是否正處於可見狀態（v-show 隱藏或側欄收合時為 false，停用全域 Alt 監聽） */
  active?: boolean;
}>();

const version = getPoeVersion();
const workspace = usePobWorkspace<PreviewAnchor>({ version });
const { builds, list, preview, editing, menus, actions } = workspace;

// 對話框與輸入框以 v-model 綁定，寫入一律經過 Workspace
const searchQuery = computed({
  get: () => builds.search.query.value,
  set: (value: string) => builds.search.setQuery(value),
});
const renameInput = computed({
  get: () => editing.renameInput.value,
  set: (value: string) => editing.setRenameInput(value),
});
const isImportOpen = computed({
  get: () => editing.importDialog.isOpen.value,
  set: (open: boolean) => editing.importDialog.setOpen(open),
});

/** 預覽的錨點：清單為該列、裝備欄為該物品格，讓詞綴調整框直接出現在物品旁邊 */
const previewAnchorFromEvent = (event: Event): PreviewAnchor | null =>
  rowAnchorFromEvent(event, POB_PREVIEW_ANCHOR);

const hoverPreview = (buildId: string, row: ShoppingRow, event: Event) => {
  preview.hover(buildId, row, previewAnchorFromEvent(event));
};

const togglePreview = (buildId: string, key: string, event: Event) => {
  preview.toggle(buildId, key, previewAnchorFromEvent(event));
};

/**
 * 裝備欄的格子：滑鼠移入稍停就開預覽，點擊則開關預覽（固定開著）；Ctrl／⌘ 點擊開新分頁搜尋。
 * 沒有可調的條件時點擊直接搜尋
 */
const handleGearSelect = (buildId: string, row: ShoppingRow, event: Event) => {
  if (list.canSearch(row) && event instanceof MouseEvent && (event.ctrlKey || event.metaKey)) {
    actions.openSearch(buildId, row, 'new-tab');
    return;
  }
  if (list.canPreview(row)) togglePreview(buildId, row.key, event);
  else if (list.canSearch(row)) actions.openSearch(buildId, row, 'current');
};

/** 點裝備插槽裡的寶石或深淵珠寶：開關它的設定框，位置對齊所在的裝備格 */
const selectSocketContent = (build: BuildView, content: SocketContent, event: Event) => {
  preview.selectSocket(build, content, previewAnchorFromEvent(event));
};

const toggleSearch = () => {
  if (builds.search.isVisible.value) builds.search.close();
  else builds.search.open();
};

providePobShoppingRowContext({
  liveSearchEnabled: builds.liveSearchEnabled,
  bookmarkFolders: menus.bookmarkFolders,
  canSearch: list.canSearch,
  canPreview: list.canPreview,
  isPreviewPinned: preview.isPinned,
  isRowMenuOpen: menus.isRowMenuOpen,
  setRowMenuOpen: menus.setRowMenuOpen,
  resolveSearchUrl: actions.resolveSearchUrl,
  toggleDone: actions.toggleDone,
  togglePreview,
  hoverPreview,
  leavePreview: preview.leave,
  openSearch: actions.openSearch,
  sendToLiveSearch: actions.sendToLiveSearch,
  openLiveSearch: actions.openLiveSearch,
  saveCurrentSearch: actions.saveCurrentSearch,
  resetSearch: actions.resetSearch,
  addToBookmarks: actions.addToBookmarks,
  addToNewBuildFolder: actions.addToNewBuildFolder,
  removeEntry: actions.removeEntry,
});

/** 按住 Alt／AltGraph 鍵時，裝備欄同步顯示所有裝備的插槽技能與鑲嵌物（僅在分頁可見時啟用） */
const isAltHeld = useModifierKeyHeld(() => active);

let stopPreferences: (() => void) | undefined;
let disposed = false;

onMounted(() => {
  void getPreferences(version).then((outcome) => {
    if (disposed || !outcome.ok) return;
    stopPreferences = outcome.value.subscribe((snapshot) => workspace.setPreferences(snapshot));
  });
});

onUnmounted(() => {
  disposed = true;
  stopPreferences?.();
  stopPreferences = undefined;
});
</script>

<template>
  <SidebarPane data-pane="pob-build" class="pob-build-pane">
    <template #fixed>
      <PobBuildToolbar
        v-model:search-query="searchQuery"
        :has-expanded-build="builds.hasExpanded.value"
        :is-filtering="builds.isFiltering.value"
        :has-builds="builds.all.value.length > 0"
        :is-search-visible="builds.search.isVisible.value"
        :error-key="builds.errorKey.value"
        :is-import-open="isImportOpen"
        @open-import="editing.importDialog.openImport"
        @collapse-all="actions.collapseAll"
        @toggle-search="toggleSearch"
        @close-search="builds.search.close"
      />
    </template>

    <template #scroll>
      <div
        v-if="builds.isLoading.value && builds.all.value.length === 0"
        data-pob-build-loading
        role="status"
        class="flex flex-col items-center justify-center gap-[var(--pxd-space-sm)] px-[var(--pxd-space-md)] py-[var(--pxd-space-2xl)] text-center text-[length:var(--pxd-font-secondary)] text-muted-foreground"
      >
        <Loader2 class="size-5 animate-spin opacity-60" aria-hidden="true" />
        <p class="m-0 leading-relaxed">{{ t('pobBuild.loading') }}</p>
      </div>

      <SidebarEmptyState
        v-else-if="builds.all.value.length === 0"
        :message="t('pobBuild.description')"
        data-pob-build-empty-state
      >
        <template #icon><ShoppingCart /></template>
        <template #actions>
          <Button
            variant="default"
            size="sm"
            class="font-bold"
            data-pob-build-empty-import
            @click="editing.importDialog.openImport"
          >
            <Plus />
            <span class="ml-1.5">{{ t('pobBuild.addBuildBtn') }}</span>
          </Button>
        </template>
      </SidebarEmptyState>

      <SidebarFilterEmptyState
        v-else-if="builds.visible.value.length === 0"
        data-pob-build-no-match
        mode="search"
        :message="t('pobBuild.noMatch', { query: searchQuery.trim() })"
        @reset="searchQuery = ''"
      />

      <div v-else class="flex flex-col gap-[var(--pxd-bookmark-tree-gap)]">
        <PobBuildCard
          v-for="build in builds.visible.value"
          :key="build.id"
          v-model:rename-input="renameInput"
          :build="build"
          :is-filtering="builds.isFiltering.value"
          :is-renaming="editing.renamingId.value === build.id"
          :is-header-active="menus.isHeaderActive(build.id)"
          :is-settings-open="menus.isSettingsOpen(build.id)"
          :is-build-menu-open="menus.isBuildMenuOpen(build.id)"
          :has-equipment="list.hasEquipment(build)"
          :view-mode="list.viewMode(build)"
          :is-gear-view="list.isGearView(build)"
          :is-alt-held="isAltHeld"
          :pinned-preview-key="list.isGearView(build) ? preview.pinnedKey(build.id) : undefined"
          :equipment-rows="list.isGearView(build) ? list.equipmentRows(build) : []"
          :build-categories="list.categories(build)"
          :category-options="
            list.categories(build).length > 1 && !list.isGearView(build)
              ? list.categoryOptions(build)
              : []
          "
          :active-category="list.activeCategory(build)"
          :list-groups="list.listGroups(build)"
          :is-group-collapsed="(groupId) => list.isGroupCollapsed(build, groupId)"
          @toggle-collapsed="actions.toggleCollapsed(build.id)"
          @commit-rename="editing.commitRename(build.id)"
          @cancel-rename="editing.cancelRename()"
          @set-hide-done="actions.setHideDone(build.id, $event)"
          @update:settings-open="menus.setSettingsOpen(build.id, $event)"
          @set-search-defaults="actions.setSearchDefaults(build.id, $event)"
          @update:build-menu-open="menus.setBuildMenuOpen(build.id, $event)"
          @open-update-dialog="editing.importDialog.openUpdate(build)"
          @start-rename="editing.startRename(build)"
          @delete-build="actions.deleteBuild(build)"
          @set-view-mode="list.setViewMode(build.id, $event)"
          @select-item-set="actions.selectItemSet(build.id, $event)"
          @select-skill-set="actions.selectSkillSet(build.id, $event)"
          @restore-removed="actions.restoreRemoved(build.id)"
          @set-active-category="list.setActiveCategory(build.id, $event)"
          @gear-select="(row, event) => handleGearSelect(build.id, row, event)"
          @gear-hover="(row, event) => hoverPreview(build.id, row, event)"
          @gear-leave="preview.leave()"
          @toggle-done="actions.toggleDone(build.id, $event)"
          @select-socket-content="(content, event) => selectSocketContent(build, content, event)"
          @close-preview="preview.close()"
          @toggle-group-collapsed="list.toggleGroupCollapsed(build.id, $event)"
        />
      </div>

      <p
        v-if="builds.all.value.length > 0"
        class="m-0 pt-[var(--pxd-space-md)] text-[length:var(--pxd-font-caption)] leading-relaxed text-muted-foreground"
      >
        {{ t('pobBuild.listHint') }}
      </p>

      <PobEntryPreviewPopover
        :open="preview.isOpen.value"
        :pinned="preview.pinned.value"
        :side="sidebarPosition === 'left' ? 'right' : 'left'"
        :reference="preview.anchor.value"
        :build-id="preview.active.value?.buildId ?? ''"
        :effective-row="preview.effectiveRow.value"
        :is-draft-modified="preview.isDraftModified.value"
        :row-detail-text="preview.active.value ? formatPobRowDetail(preview.active.value.row) : ''"
        :name-class="preview.active.value ? getPobEntryNameClass(preview.active.value.row) : ''"
        :search-defaults="preview.defaults.value"
        @pointerdown="preview.pin"
        @focusin="preview.pin"
        @update:open="(open) => !open && preview.close()"
        @update-draft="preview.updateDraft"
        @save-draft="preview.saveDraft"
        @discard-draft="preview.discardDraft"
        @reset-search="
          () =>
            preview.active.value &&
            actions.resetSearch(preview.active.value.buildId, preview.active.value.row.key)
        "
        @open-search="
          (mode, row) =>
            preview.active.value && actions.openSearch(preview.active.value.buildId, row, mode)
        "
      />

      <PobBuildImportDialog
        v-model:open="isImportOpen"
        :is-busy="builds.isBusy.value"
        :error-key="builds.errorKey.value"
        :mode="editing.importDialog.target.value ? 'update' : 'import'"
        :build-name="editing.importDialog.target.value?.name ?? ''"
        :preview-name="editing.importDialog.previewDefaultName"
        @submit="editing.importDialog.submit"
        @clear-error="builds.clearError()"
        @open-permission="actions.openSharePermissionPage"
      />
    </template>
  </SidebarPane>
</template>

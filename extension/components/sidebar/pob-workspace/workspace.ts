import { computed, readonly, shallowRef } from 'vue';
import { t } from '@/utils/i18n';
import type { ShoppingEntry } from '@/utils/pob-shopping-list';
import { DEFAULT_PREFERENCES } from '@/utils/preferences-contract';
import type { BuildView } from '../pob-build/pob-build-view';
import { formatPobSlot } from '../pob-build/pob-slot-label';
import { createPobBuilds, type PobBuildsOptions } from './builds';
import { createPobEditing } from './editing';
import type { PobWorkspaceHost } from './host';
import { createPobMenus } from './menus';
import { createPobSearch } from './search';
import { DEFAULT_TIMERS, usePobWorkspaceSession, type PobWorkspaceTimer } from './session';

export interface PobWorkspaceOptions extends PobBuildsOptions {
  timers?: PobWorkspaceTimer;
}

export interface PobWorkspacePreferences {
  sidebarModuleLiveSearch?: boolean;
}

/** 項目的次要說明（寶石等級／品質或裝備欄位）；搜尋時也比對這段文字 */
export const formatPobRowDetail = (entry: ShoppingEntry): string =>
  entry.kind === 'gem'
    ? t('pobBuild.gemDetail', { level: entry.level ?? 1, quality: entry.quality ?? 0 })
    : formatPobSlot(entry.slot ?? '');

/**
 * PoB 購物清單的單一深層模組：build 持久化與同步、清單投影、預覽與搜尋草稿、選單、編輯流程。
 * 與瀏覽器／官方頁面的互動只經過 `PobWorkspaceHost`；持久化由 options 傳入。
 * 搜尋草稿與已存條件的一致性在此維持：已存條件改變、項目移除、build 刪除或換代碼時，草稿一併作廢。
 */
export function createPobWorkspace<TAnchor = unknown>(
  host: PobWorkspaceHost,
  options: PobWorkspaceOptions,
) {
  const timers = options.timers ?? DEFAULT_TIMERS;
  const builds = createPobBuilds(host, options);
  const search = createPobSearch(timers);
  const session = usePobWorkspaceSession<TAnchor>({
    builds: builds.builds,
    searchQuery: search.debouncedQuery,
    formatRowDetail: formatPobRowDetail,
    timers,
  });

  // 其他分頁改了已存條件、移除項目、換代碼或刪除 build：同步後這裡對應的草稿也作廢
  const stopInvalidation = builds.onEntriesInvalidated((buildId, keys) => {
    if (keys === 'all') session.clearBuildDrafts(buildId);
    else keys.forEach((key) => session.clearDraft(buildId, key));
  });

  const isLoading = shallowRef(true);
  const liveSearchEnabled = shallowRef<boolean>(DEFAULT_PREFERENCES.sidebarModuleLiveSearch);
  const hasExpandedBuild = computed(() => builds.builds.value.some((build) => !build.collapsed));

  const setPreferences = (next: PobWorkspacePreferences) => {
    liveSearchEnabled.value = next.sidebarModuleLiveSearch !== false;
  };

  const start = async () => {
    try {
      await builds.restore();
    } finally {
      isLoading.value = false;
    }
  };

  // ── 會改變已存條件或移除項目的動作：草稿一併作廢 ─────────────────
  const saveDraft = () => {
    const saved = session.saveActiveDraft();
    if (saved) builds.saveSelection(saved.buildId, saved.rowKey, saved.selection);
  };

  const resetSearch = (buildId: string, key: string) => {
    session.clearDraft(buildId, key);
    builds.resetSearch(buildId, key);
  };

  /** 存回失敗（目前頁面不是同版本的搜尋）時已存條件沒變，草稿保留 */
  const saveCurrentSearch = (buildId: string, entry: ShoppingEntry) => {
    const saved = builds.saveCurrentSearch(buildId, entry);
    if (saved) session.clearDraft(buildId, entry.key);
    return saved;
  };

  const removeEntry = (buildId: string, key: string) => {
    session.clearDraft(buildId, key);
    builds.removeEntry(buildId, key);
  };

  /** 換代碼後項目內容可能整個不同，該 build 的草稿一律作廢 */
  const updateCode = async (buildId: string, code: string) => {
    const ok = await builds.updateCode(buildId, code);
    if (ok) session.clearBuildDrafts(buildId);
    return ok;
  };

  const removeBuild = (buildId: string) => {
    session.clearBuildDrafts(buildId);
    builds.removeBuild(buildId);
  };

  const deleteBuild = async (build: BuildView): Promise<boolean> => {
    const confirmed = await host.feedback.confirm(
      t('pobBuild.deleteBuildConfirm', { name: build.name }),
      t('pobBuild.deleteBuildTitle'),
    );
    if (!confirmed) return false;
    removeBuild(build.id);
    return true;
  };

  const collapseAll = () => {
    builds.builds.value
      .filter((build) => !build.collapsed)
      .forEach((build) => builds.toggleCollapsed(build.id));
  };

  const editing = createPobEditing({
    rename: builds.rename,
    importCode: builds.importCode,
    updateCode,
  });
  const menus = createPobMenus(builds.listBookmarkFolders);

  const dispose = () => {
    stopInvalidation();
    menus.dispose();
    search.dispose();
    session.dispose();
    builds.dispose();
  };

  return {
    start,
    dispose,
    setPreferences,

    builds: {
      all: builds.builds,
      visible: session.visibleBuilds,
      isLoading: readonly(isLoading),
      isBusy: readonly(builds.isBusy),
      errorKey: readonly(builds.errorKey),
      clearError: () => {
        builds.errorKey.value = null;
      },
      isFiltering: session.isFiltering,
      hasExpanded: hasExpandedBuild,
      liveSearchEnabled: readonly(liveSearchEnabled),
      search: {
        query: search.query,
        isVisible: search.isVisible,
        setQuery: search.setQuery,
        open: search.open,
        close: search.close,
      },
    },

    list: {
      categories: session.buildCategories,
      categoryOptions: session.categoryOptions,
      activeCategory: session.activeCategory,
      setActiveCategory: session.setActiveCategory,
      filteredGroups: session.filteredGroups,
      listGroups: session.listGroups,
      equipmentRows: session.equipmentRows,
      hasEquipment: session.hasEquipment,
      viewMode: session.viewMode,
      isGearView: session.isGearView,
      setViewMode: session.setViewMode,
      isGroupCollapsed: session.isGroupCollapsed,
      toggleGroupCollapsed: session.toggleGroupCollapsed,
      canSearch: session.canSearch,
      canPreview: session.canPreview,
    },

    preview: {
      active: session.activePreview,
      anchor: session.previewAnchor,
      isOpen: session.isPreviewOpen,
      pinned: session.previewPinned,
      isPinned: session.isPreviewPinned,
      isActive: session.isPreviewActive,
      pinnedKey: session.pinnedPreviewKey,
      defaults: session.activePreviewDefaults,
      hover: session.hoverPreview,
      leave: session.leavePreviewTrigger,
      pin: session.pinPreview,
      toggle: session.togglePreview,
      selectSocket: session.selectSocketContent,
      close: session.closePreview,
      effectiveRow: session.activeEffectiveRow,
      isDraftModified: session.isActiveDraftModified,
      updateDraft: session.updateActiveDraft,
      saveDraft,
      discardDraft: session.discardActiveDraft,
    },

    editing: {
      renamingId: editing.renamingId,
      renameInput: editing.renameInput,
      startRename: editing.startRename,
      setRenameInput: editing.setRenameInput,
      commitRename: editing.commitRename,
      cancelRename: editing.cancelRename,
      importDialog: {
        ...editing.importDialog,
        previewDefaultName: builds.previewDefaultName,
      },
    },

    menus,

    actions: {
      deleteBuild,
      removeEntry,
      toggleDone: builds.toggleDone,
      restoreRemoved: builds.restoreRemoved,
      resetSearch,
      saveCurrentSearch,
      setSearchDefaults: builds.setSearchDefaults,
      setHideDone: builds.setHideDone,
      selectItemSet: builds.selectItemSet,
      selectSkillSet: builds.selectSkillSet,
      toggleCollapsed: builds.toggleCollapsed,
      collapseAll,
      openSearch: builds.openSearch,
      resolveSearchUrl: builds.resolveSearchUrl,
      openLiveSearch: builds.openLiveSearch,
      sendToLiveSearch: builds.sendToLiveSearch,
      addToBookmarks: builds.addToBookmarks,
      addToNewBuildFolder: builds.addToNewBuildFolder,
      openSharePermissionPage: builds.openSharePermissionPage,
    },
  };
}

export type PobWorkspace<TAnchor = unknown> = ReturnType<typeof createPobWorkspace<TAnchor>>;
export type PobWorkspaceBuilds = PobWorkspace['builds'];
export type PobWorkspaceList = PobWorkspace['list'];
export type PobWorkspacePreview<TAnchor = unknown> = PobWorkspace<TAnchor>['preview'];
export type PobWorkspaceEditing = PobWorkspace['editing'];
export type PobWorkspaceMenus = PobWorkspace['menus'];
export type PobWorkspaceActions = PobWorkspace['actions'];

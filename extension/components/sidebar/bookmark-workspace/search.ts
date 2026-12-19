import { shallowRef, computed, nextTick, type Ref, type ComputedRef } from 'vue';
import type { Bookmark, BookmarkGroup } from '../bookmark-types';
import { getFolderAncestors } from '@/utils/bookmark-folder-tree';
import { isImeComposing } from '@/utils/ime';
import { useDebouncedRef } from '../composables/useDebouncedSearch';

const EMPTY_BOOKMARKS: readonly Bookmark[] = Object.freeze([]);

export interface BookmarkSearchDeps {
  groups: Ref<readonly BookmarkGroup[]> | ComputedRef<readonly BookmarkGroup[]>;
  bookmarks: Ref<readonly Bookmark[]> | ComputedRef<readonly Bookmark[]>;
}

export interface FocusableInput {
  focus: () => void;
}

/** Workspace 內部的搜尋部件。 */
export function createBookmarkSearch(options: BookmarkSearchDeps) {
  const { groups, bookmarks } = options;

  const searchQuery = shallowRef('');
  const debouncedSearchQuery = useDebouncedRef(searchQuery);
  const isSearchVisible = shallowRef(false);
  const searchInputRef = shallowRef<FocusableInput | null>(null);

  const openSearch = (): void => {
    isSearchVisible.value = true;
    void nextTick(() => {
      searchInputRef.value?.focus?.();
    });
  };

  const closeSearch = (): void => {
    isSearchVisible.value = false;
    searchQuery.value = '';
  };

  const toggleSearch = (): void => {
    if (isSearchVisible.value) {
      closeSearch();
    } else {
      openSearch();
    }
  };

  const handleKeydown = (e: KeyboardEvent): void => {
    if (isImeComposing(e)) return;
    if (e.key === 'Escape' && isSearchVisible.value) {
      closeSearch();
    }
  };

  const filteredGroups = computed<readonly BookmarkGroup[]>(() => {
    const query = debouncedSearchQuery.value.trim().toLowerCase();
    if (!query) return groups.value;

    const matchingFolderIds = new Set(
      groups.value.filter((g) => g.name.toLowerCase().includes(query)).map((g) => g.id),
    );
    const matchingBookmarkFolderIds = new Set(
      bookmarks.value
        .filter(
          (bm) => bm.name.toLowerCase().includes(query) || bm.url.toLowerCase().includes(query),
        )
        .map((bm) => bm.groupId),
    );

    const targetFolderIds = new Set([...matchingFolderIds, ...matchingBookmarkFolderIds]);
    const visibleFolderIds = new Set<string>();

    for (const targetId of targetFolderIds) {
      if (!groups.value.some((g) => g.id === targetId)) continue;
      visibleFolderIds.add(targetId);
      const ancestors = getFolderAncestors(groups.value as BookmarkGroup[], targetId);
      for (const ancestor of ancestors) {
        visibleFolderIds.add(ancestor.id);
      }
    }

    return groups.value.filter((g) => visibleFolderIds.has(g.id));
  });

  // 依資料夾分組的一次性索引（O(N)），且組內項目未變時沿用上一版陣列，
  // 讓只讀取單一資料夾的元件在其他資料夾變動時不需重繪。
  let previousIndex = new Map<string, readonly Bookmark[]>();
  const filteredBookmarksByGroup = computed<ReadonlyMap<string, readonly Bookmark[]>>(() => {
    const query = debouncedSearchQuery.value.trim().toLowerCase();
    const next = new Map<string, Bookmark[]>();
    for (const bm of bookmarks.value) {
      if (
        query &&
        !bm.name.toLowerCase().includes(query) &&
        !bm.url.toLowerCase().includes(query)
      ) {
        continue;
      }
      const list = next.get(bm.groupId);
      if (list) list.push(bm);
      else next.set(bm.groupId, [bm]);
    }
    const resolved = new Map<string, readonly Bookmark[]>();
    for (const [groupId, list] of next) {
      const prior = previousIndex.get(groupId);
      const same =
        prior !== undefined &&
        prior.length === list.length &&
        prior.every((item, index) => item === list[index]);
      resolved.set(groupId, same ? prior : list);
    }
    previousIndex = resolved;
    return resolved;
  });

  const getFilteredGroupBookmarks = (groupId: string): readonly Bookmark[] =>
    filteredBookmarksByGroup.value.get(groupId) ?? EMPTY_BOOKMARKS;

  return {
    searchQuery,
    debouncedSearchQuery,
    isSearchVisible,
    searchInputRef,
    openSearch,
    closeSearch,
    toggleSearch,
    handleKeydown,
    filteredGroups,
    getFilteredGroupBookmarks,
  };
}

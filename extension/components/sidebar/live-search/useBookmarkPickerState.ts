import { computed, readonly, shallowRef, type Ref } from 'vue';
import { useDebouncedRef } from '@/components/sidebar/composables/useDebouncedSearch';
import { formatFolderPath } from '@/utils/bookmark-folder-tree';
import { t } from '@/utils/i18n';
import { isItemActiveOrError } from './useLiveSearchGroups';
import {
  filterLiveSearchSourceGroups,
  getLiveSearchGroupSubtreeItems,
  type LiveSearchSourceGroup,
  type LiveSearchSourceItem,
  type LiveSearchSourceSnapshot,
} from '@/entrypoints/content/logic/live-search-sources';

export interface PickerGroupStaticMeta {
  readonly displayPath: string;
  readonly selectableItems: readonly LiveSearchSourceItem[];
}

export interface PickerItemStaticMeta {
  readonly selectable: boolean;
  readonly dedupKey: string;
  readonly badge: string;
}

const EMPTY_SELECTABLE_ITEMS: readonly LiveSearchSourceItem[] = Object.freeze([]);

export function getPickerItemDedupKey(item: LiveSearchSourceItem): string {
  return item.canonicalKey || item.url || item.id;
}

export function isPickerItemSelectable(item: LiveSearchSourceItem): boolean {
  return item.compatibility === 'compatible' && !item.pending && !isItemActiveOrError(item.status);
}

function getPickerItemBadge(item: LiveSearchSourceItem): string {
  if (item.compatibility !== 'compatible') {
    switch (item.compatibility) {
      case 'wrong-version':
        return t('liveSearch.primary.diffVersion');
      case 'wrong-league':
        return t('liveSearch.primary.diffLeague');
      case 'invalid-url':
        return t('liveSearch.primary.invalidUrl');
      default:
        return t('liveSearch.primary.diffVersion');
    }
  }
  if (item.status === 'error') {
    return t('liveSearch.primary.statusError');
  }
  return t('liveSearch.primary.statusActive');
}

/**
 * 線上搜尋「從書籤挑選」頁籤的狀態與預先快取投影：
 * 集中管理搜尋防抖、資料夾收合、跨資料夾同條件去重勾選，並以 computed 快取群組路徑與可選項目。
 */
export function useBookmarkPickerState(
  sourceSnapshot: Readonly<Ref<Readonly<LiveSearchSourceSnapshot> | null>>,
) {
  const pickerSearchQuery = shallowRef('');
  const debouncedPickerSearchQuery = useDebouncedRef(pickerSearchQuery);
  const selectedBookmarkIds = shallowRef<ReadonlySet<string>>(new Set());
  const collapsedPickerGroupIds = shallowRef<ReadonlySet<string>>(new Set());

  const bookmarkGroups = computed<LiveSearchSourceGroup[]>(() => {
    const raw = sourceSnapshot.value?.groups ?? [];
    return raw.filter((g) => (g.kind ?? 'bookmark') === 'bookmark');
  });

  const filteredBookmarkGroups = computed<LiveSearchSourceGroup[]>(() =>
    filterLiveSearchSourceGroups(bookmarkGroups.value, {
      query: debouncedPickerSearchQuery.value,
      statusFilter: 'all',
    }).filter((g) => (g.items?.length ?? 0) > 0),
  );

  const bookmarkItemById = computed<ReadonlyMap<string, LiveSearchSourceItem>>(() => {
    const map = new Map<string, LiveSearchSourceItem>();
    for (const group of bookmarkGroups.value) {
      for (const item of group.items) {
        map.set(item.id, item);
      }
    }
    return map;
  });

  const selectedByCanonicalKey = computed<ReadonlyMap<string, string>>(() => {
    const map = new Map<string, string>();
    for (const id of selectedBookmarkIds.value) {
      const item = bookmarkItemById.value.get(id);
      if (item) {
        map.set(getPickerItemDedupKey(item), id);
      }
    }
    return map;
  });

  const pickerStaticMeta = computed(() => {
    const groupMeta = new Map<string, PickerGroupStaticMeta>();
    const itemMeta = new Map<string, PickerItemStaticMeta>();
    const groups = bookmarkGroups.value;
    for (const group of groups) {
      const seenKeys = new Set<string>();
      const selectableItems: LiveSearchSourceItem[] = [];
      for (const item of group.items) {
        const selectable = isPickerItemSelectable(item);
        const dedupKey = getPickerItemDedupKey(item);
        itemMeta.set(item.id, {
          selectable,
          dedupKey,
          badge: selectable ? '' : getPickerItemBadge(item),
        });
        if (selectable && !seenKeys.has(dedupKey)) {
          seenKeys.add(dedupKey);
          selectableItems.push(item);
        }
      }
      groupMeta.set(group.id, {
        displayPath: formatFolderPath(groups, group.id) || group.name,
        selectableItems,
      });
    }
    return { groupMeta, itemMeta };
  });

  const groupAllSelectedById = computed<ReadonlyMap<string, boolean>>(() => {
    const map = new Map<string, boolean>();
    const selectedIds = selectedBookmarkIds.value;
    const selectedByKey = selectedByCanonicalKey.value;
    for (const [groupId, meta] of pickerStaticMeta.value.groupMeta) {
      const { selectableItems } = meta;
      map.set(
        groupId,
        selectableItems.length > 0 &&
          selectableItems.every(
            (item) => selectedIds.has(item.id) || selectedByKey.has(getPickerItemDedupKey(item)),
          ),
      );
    }
    return map;
  });

  const sessionPausedCanonicalKeys = computed<ReadonlySet<string>>(() => {
    const keys = new Set<string>();
    for (const item of sourceSnapshot.value?.sessionConnections ?? []) {
      if (!isItemActiveOrError(item.status)) {
        keys.add(getPickerItemDedupKey(item));
      }
    }
    return keys;
  });

  function isItemSelectable(id: string): boolean {
    return pickerStaticMeta.value.itemMeta.get(id)?.selectable ?? false;
  }

  function getItemBadge(id: string): string {
    return pickerStaticMeta.value.itemMeta.get(id)?.badge ?? '';
  }

  function getGroupDisplayPath(group: LiveSearchSourceGroup): string {
    return pickerStaticMeta.value.groupMeta.get(group.id)?.displayPath ?? group.name;
  }

  function getGroupSelectableItems(groupId: string): readonly LiveSearchSourceItem[] {
    return pickerStaticMeta.value.groupMeta.get(groupId)?.selectableItems ?? EMPTY_SELECTABLE_ITEMS;
  }

  function isGroupAllSelected(groupId: string): boolean {
    return groupAllSelectedById.value.get(groupId) ?? false;
  }

  function isBookmarkSelected(id: string): boolean {
    return selectedBookmarkIds.value.has(id);
  }

  function isDuplicateCanonicalSelected(item: LiveSearchSourceItem): boolean {
    if (selectedBookmarkIds.value.has(item.id)) return false;
    const selectedId = selectedByCanonicalKey.value.get(getPickerItemDedupKey(item));
    return Boolean(selectedId && selectedId !== item.id);
  }

  function isBookmarkInSessionPaused(item: LiveSearchSourceItem): boolean {
    return sessionPausedCanonicalKeys.value.has(getPickerItemDedupKey(item));
  }

  function isPickerGroupCollapsed(groupId: string): boolean {
    if (pickerSearchQuery.value.trim()) return false;
    return collapsedPickerGroupIds.value.has(groupId);
  }

  function togglePickerGroupCollapse(groupId: string): void {
    const next = new Set(collapsedPickerGroupIds.value);
    if (next.has(groupId)) next.delete(groupId);
    else next.add(groupId);
    collapsedPickerGroupIds.value = next;
  }

  function toggleBookmarkSelection(item: LiveSearchSourceItem): void {
    if (!isPickerItemSelectable(item)) return;
    const next = new Set(selectedBookmarkIds.value);
    if (next.has(item.id)) {
      next.delete(item.id);
    } else {
      const existingDuplicateId = selectedByCanonicalKey.value.get(getPickerItemDedupKey(item));
      if (existingDuplicateId && existingDuplicateId !== item.id) {
        next.delete(existingDuplicateId);
      }
      next.add(item.id);
    }
    selectedBookmarkIds.value = next;
  }

  function toggleGroupSelection(groupId: string): void {
    const selectable = getGroupSelectableItems(groupId);
    if (selectable.length === 0) return;
    const next = new Set(selectedBookmarkIds.value);
    if (isGroupAllSelected(groupId)) {
      const groupAllItems = getLiveSearchGroupSubtreeItems(bookmarkGroups.value, groupId);
      const groupKeys = new Set(selectable.map(getPickerItemDedupKey));
      for (const item of groupAllItems) next.delete(item.id);
      for (const [key, selId] of selectedByCanonicalKey.value.entries()) {
        if (groupKeys.has(key)) next.delete(selId);
      }
    } else {
      const activeKeys = new Set<string>(selectedByCanonicalKey.value.keys());
      for (const item of selectable) {
        const key = getPickerItemDedupKey(item);
        if (activeKeys.has(key)) continue;
        activeKeys.add(key);
        next.add(item.id);
      }
    }
    selectedBookmarkIds.value = next;
  }

  function collectDedupedSelectedIds(): string[] {
    const seenKeys = new Set<string>();
    const ids: string[] = [];
    for (const id of selectedBookmarkIds.value) {
      const item = bookmarkItemById.value.get(id);
      const key = item ? getPickerItemDedupKey(item) : id;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      ids.push(id);
    }
    return ids;
  }

  function resetPicker(): void {
    pickerSearchQuery.value = '';
    selectedBookmarkIds.value = new Set();
    collapsedPickerGroupIds.value = new Set();
  }

  return {
    pickerSearchQuery,
    selectedBookmarkIds: readonly(selectedBookmarkIds),
    bookmarkGroups,
    filteredBookmarkGroups,
    isItemSelectable,
    getItemBadge,
    getGroupDisplayPath,
    getGroupSelectableItems,
    isGroupAllSelected,
    isBookmarkSelected,
    isDuplicateCanonicalSelected,
    isBookmarkInSessionPaused,
    isPickerGroupCollapsed,
    togglePickerGroupCollapse,
    toggleBookmarkSelection,
    toggleGroupSelection,
    collectDedupedSelectedIds,
    resetPicker,
  };
}

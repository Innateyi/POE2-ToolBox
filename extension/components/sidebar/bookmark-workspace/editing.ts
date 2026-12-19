import { shallowRef, type Ref, type ShallowRef } from 'vue';
import { BOOKMARK_NAME_MAX_LENGTH } from '@/utils/bookmark-collection-schema';
import type { Bookmark, BookmarkGroup } from '../bookmark-types';
import type { BookmarkMutationIntent } from '../bookmark-model';

export interface BookmarkEditingDeps {
  executeBookmarkIntent: (intent: BookmarkMutationIntent) => Promise<boolean>;
  activeGroupMenuId: Ref<string | null>;
  activeBookmarkMenuId: Ref<string | null>;
}

export function createBookmarkEditing(options: BookmarkEditingDeps) {
  const { executeBookmarkIntent, activeGroupMenuId, activeBookmarkMenuId } = options;

  // 重新命名狀態 (資料夾)
  const editingGroupId = shallowRef<string | null>(null);
  const editingGroupName = shallowRef('');
  let savingGroupId: string | null = null;

  // 重新命名狀態 (書籤)
  const editingBookmarkId = shallowRef<string | null>(null);
  const editingBookmarkName = shallowRef('');
  let savingBookmarkId: string | null = null;

  const commitRename = async (
    editingId: ShallowRef<string | null>,
    editingName: ShallowRef<string>,
    getSavingId: () => string | null,
    setSavingId: (id: string | null) => void,
    buildIntent: (targetId: string, name: string) => BookmarkMutationIntent,
  ): Promise<void> => {
    const targetId = editingId.value;
    if (!targetId || getSavingId() === targetId) return;
    const name = editingName.value.trim();
    if (!name || name.length > BOOKMARK_NAME_MAX_LENGTH) {
      editingId.value = null;
      return;
    }
    setSavingId(targetId);
    try {
      const success = await executeBookmarkIntent(buildIntent(targetId, name));
      if (!success) return;
      if (editingId.value === targetId) {
        editingId.value = null;
      }
    } finally {
      if (getSavingId() === targetId) {
        setSavingId(null);
      }
    }
  };

  // 資料夾重新命名
  const setEditingGroupName = (name: string): void => {
    editingGroupName.value = name;
  };

  const startRenameGroup = (group: BookmarkGroup): void => {
    activeGroupMenuId.value = null; // 關閉選單
    editingGroupId.value = group.id;
    editingGroupName.value = group.name;
  };

  const cancelRenameGroup = (): void => {
    editingGroupId.value = null;
  };

  const saveRenameGroup = (): Promise<void> =>
    commitRename(
      editingGroupId,
      editingGroupName,
      () => savingGroupId,
      (id) => {
        savingGroupId = id;
      },
      (groupId, name) => ({ type: 'rename-group', groupId, name }),
    );

  // 書籤重新命名
  const setEditingBookmarkName = (name: string): void => {
    editingBookmarkName.value = name;
  };

  const startRenameBookmark = (bm: Bookmark): void => {
    activeBookmarkMenuId.value = null; // 關閉選單
    editingBookmarkId.value = bm.id;
    editingBookmarkName.value = bm.name;
  };

  const cancelRenameBookmark = (): void => {
    editingBookmarkId.value = null;
  };

  const saveRenameBookmark = (): Promise<void> =>
    commitRename(
      editingBookmarkId,
      editingBookmarkName,
      () => savingBookmarkId,
      (id) => {
        savingBookmarkId = id;
      },
      (bookmarkId, name) => ({ type: 'rename-bookmark', bookmarkId, name }),
    );

  return {
    editingGroupId,
    editingGroupName,
    editingBookmarkId,
    editingBookmarkName,
    setEditingGroupName,
    startRenameGroup,
    cancelRenameGroup,
    saveRenameGroup,
    setEditingBookmarkName,
    startRenameBookmark,
    cancelRenameBookmark,
    saveRenameBookmark,
  };
}

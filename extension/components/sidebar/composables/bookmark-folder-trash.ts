import type { Bookmark, BookmarkGroup } from '../bookmark-types';
import {
  getFolderDeleteImpact,
  isDirectlyDeletableEmptyFolder,
} from '@/utils/bookmark-folder-tree';
import { t } from '@/utils/i18n';

/**
 * 資料夾拖進垃圾桶時決定是否刪除：空資料夾直接刪除，含子資料夾或書籤的先跳確認。
 * 資料夾已不存在時回傳 null。
 */
export async function confirmFolderTrashDrop(
  groups: readonly BookmarkGroup[],
  bookmarks: readonly Bookmark[],
  folderId: string,
): Promise<boolean | null> {
  const group = groups.find((item) => item.id === folderId);
  if (!folderId || !group) return null;
  const impact = getFolderDeleteImpact(groups, bookmarks, folderId);
  if (isDirectlyDeletableEmptyFolder(impact)) return true;
  const message =
    impact.descendantFolderCount > 0
      ? t('bookmark.dialog.deleteFolderWithSubfoldersConfirm', {
          name: group.name,
          subfolderCount: impact.descendantFolderCount,
          bookmarkCount: impact.affectedBookmarkCount,
        })
      : t('bookmark.dialog.deleteFolderWithBookmarksConfirm', {
          name: group.name,
          bookmarkCount: impact.affectedBookmarkCount,
        });
  const confirmed: unknown = await (window as any).poexdConfirm(
    message,
    t('bookmark.dialog.dragDeleteFolderTitle'),
  );
  return Boolean(confirmed);
}

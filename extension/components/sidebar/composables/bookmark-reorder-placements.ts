import type { Bookmark, BookmarkGroup } from '../bookmark-types';

export interface BookmarkReorderParams {
  bookmarks: readonly Bookmark[];
  groups: readonly BookmarkGroup[];
  draggedBookmarkId: string;
  sourceGroupId?: string;
  targetGroupId?: string;
  newIndex?: number;
}

export function calculateBookmarkReorderPlacements(
  params: BookmarkReorderParams,
): Array<{ id: string; groupId: string; order: number }> | null {
  const { bookmarks, groups, draggedBookmarkId } = params;
  if (!draggedBookmarkId) return null;

  const draggedBookmark = bookmarks.find((b) => b.id === draggedBookmarkId);
  if (!draggedBookmark) return null;

  const targetGroupId = params.targetGroupId || draggedBookmark.groupId;
  if (
    !groups.some((g) => g.id === targetGroupId) &&
    !bookmarks.some((b) => b.groupId === targetGroupId)
  ) {
    return null;
  }

  // 1. Group bookmarks by folder in order
  const sortedGroups = groups.slice().sort((a, b) => a.order - b.order);
  const groupBookmarksMap = new Map<string, Bookmark[]>();

  for (const g of sortedGroups) {
    groupBookmarksMap.set(g.id, []);
  }
  for (const b of bookmarks) {
    if (!groupBookmarksMap.has(b.groupId)) {
      groupBookmarksMap.set(b.groupId, []);
    }
  }
  for (const b of bookmarks) {
    groupBookmarksMap.get(b.groupId)!.push(b);
  }
  for (const list of groupBookmarksMap.values()) {
    list.sort((a, b) => a.order - b.order);
  }

  // 2. Remove dragged bookmark from its current location
  let found = false;
  for (const list of groupBookmarksMap.values()) {
    const idx = list.findIndex((b) => b.id === draggedBookmarkId);
    if (idx !== -1) {
      list.splice(idx, 1);
      found = true;
      break;
    }
  }
  if (!found) return null;

  // 3. Insert into target group at newIndex
  const targetList = groupBookmarksMap.get(targetGroupId);
  if (!targetList) return null;

  let insertIndex = targetList.length;
  if (typeof params.newIndex === 'number' && !isNaN(params.newIndex)) {
    insertIndex = Math.max(0, Math.min(params.newIndex, targetList.length));
  }
  targetList.splice(insertIndex, 0, {
    ...draggedBookmark,
    groupId: targetGroupId,
  });

  // 4. Generate deterministic placements in group order
  const placements: Array<{ id: string; groupId: string; order: number }> = [];
  for (const g of sortedGroups) {
    const list = groupBookmarksMap.get(g.id);
    if (list) {
      for (const b of list) {
        placements.push({
          id: b.id,
          groupId: g.id,
          order: placements.length,
        });
      }
    }
  }
  for (const [gid, list] of groupBookmarksMap.entries()) {
    if (!sortedGroups.some((g) => g.id === gid)) {
      for (const b of list) {
        placements.push({
          id: b.id,
          groupId: gid,
          order: placements.length,
        });
      }
    }
  }

  // 5. Ensure uniqueness and totality
  if (placements.length !== bookmarks.length) return null;
  const uniqueIds = new Set(placements.map((p) => p.id));
  if (uniqueIds.size !== bookmarks.length) return null;

  return placements;
}

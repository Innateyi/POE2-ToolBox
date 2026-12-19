import { inject, type InjectionKey } from 'vue';
import type { BookmarkGroup } from './bookmark-types';
import type {
  BookmarkWorkspaceActions,
  BookmarkWorkspaceEditing,
  BookmarkWorkspaceMenus,
  BookmarkWorkspacePreview,
  BookmarkWorkspaceTree,
} from './bookmark-workspace';
import {
  buildFolderTree,
  getFlattenedFolderTree,
  type FlattenedFolderTarget as GenericFlattenedFolderTarget,
  type FolderTreeNode as GenericFolderTreeNode,
} from '@/utils/bookmark-folder-tree';

export type FolderTreeNode = GenericFolderTreeNode<BookmarkGroup>;
export type FlattenedFolderTarget = GenericFlattenedFolderTarget<BookmarkGroup>;
export { buildFolderTree, getFlattenedFolderTree };

export const TREE_MENU_MAX_INDENT_DEPTH = 6;

/**
 * 取得樹狀選單項目在最大上限內的縮排層級數（階梯數）。
 * 供 presentation layer 產生對應數量之 scale/density-aware spacer，
 * 避免 CSS length × number arithmetic，並與 UI Scale / Density 保持一致。
 */
export function getFolderItemIndentLevel(depth: number): number {
  if (depth <= 0) return 0;
  return Math.min(depth, TREE_MENU_MAX_INDENT_DEPTH);
}

/** BookmarkPane 提供給資料夾節點與書籤列的窄化唯讀 tree 介面（不洩漏可寫入的暫時展開集或搜尋 ref）。 */
export type BookmarkPaneTreeContext = Pick<
  BookmarkWorkspaceTree,
  | 'groups'
  | 'isDragging'
  | 'isDraggingBookmark'
  | 'addBookmarkBtnPosition'
  | 'liveSearchEnabled'
  | 'gameVersion'
  | 'currentPageUrl'
  | 'getFilteredGroupBookmarks'
  | 'getFolderPath'
  | 'isGroupCollapsed'
  | 'toggleGroupCollapse'
  | 'hasSubtreeFolders'
  | 'isSubtreeAllCollapsed'
  | 'toggleSubtreeCollapse'
>;

/** 分組後的 Bookmark Workspace 唯讀 context，供資料夾節點與書籤列依職責取用。 */
export interface BookmarkPaneContext {
  readonly tree: BookmarkPaneTreeContext;
  readonly editing: BookmarkWorkspaceEditing;
  readonly menus: BookmarkWorkspaceMenus;
  readonly actions: BookmarkWorkspaceActions;
  readonly preview: BookmarkWorkspacePreview;
}

export const BOOKMARK_PANE_CONTEXT_KEY: InjectionKey<BookmarkPaneContext> =
  Symbol('BookmarkPaneContext');

export function useBookmarkPaneContext(consumerName = 'Bookmark consumer'): BookmarkPaneContext {
  const context = inject(BOOKMARK_PANE_CONTEXT_KEY);
  if (!context) {
    throw new Error(`${consumerName} must be used within BookmarkPane`);
  }
  return context;
}

/** 行內重新命名輸入框掛載後立即聚焦並全選。 */
export const vFocus = {
  mounted(el: HTMLElement) {
    const input = (
      el instanceof HTMLInputElement ? el : el.querySelector('input')
    ) as HTMLInputElement | null;
    input?.focus();
    input?.select();
  },
};

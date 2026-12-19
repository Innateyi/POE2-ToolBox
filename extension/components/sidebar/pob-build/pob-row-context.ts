import { inject, provide, type InjectionKey } from 'vue';
import type { ShoppingEntry } from '@/utils/pob-shopping-list';
import type { PreviewAnchor } from '../item-preview/preview-classes';
import type {
  PobWorkspaceActions,
  PobWorkspaceBuilds,
  PobWorkspaceList,
  PobWorkspaceMenus,
  PobWorkspacePreview,
} from '../pob-workspace';
import type { ShoppingRow } from './pob-build-view';

// 稀有度與技能寶石顏色統一引用 CSS 語意變數，自動隨明暗配色切換高對比色票
const RARITY_CLASSES: Readonly<Record<string, string>> = {
  UNIQUE: 'text-[var(--pxd-rarity-unique)]',
  RELIC: 'text-[var(--pxd-rarity-unique)]',
  RARE: 'text-[var(--pxd-rarity-rare)]',
  MAGIC: 'text-[var(--pxd-rarity-magic)]',
  NORMAL: 'text-foreground',
};
const GEM_CLASS = 'text-[var(--pxd-rarity-gem)]';

/** 預覽 Popover 的定位元素：清單的列或裝備欄的格子 */
export const POB_PREVIEW_ANCHOR = '[data-pob-build-row], [data-pob-build-gear-tile]';

export const getPobEntryNameClass = (entry: ShoppingEntry): string =>
  entry.kind === 'gem' ? GEM_CLASS : (RARITY_CLASSES[entry.rarity ?? 'NORMAL'] ?? '');

/**
 * PoB 購物清單列（PobShoppingRow）專用的精簡唯讀注入契約，
 * 避免 PobBuildCard 與 PobShoppingGroup 只負責轉傳列級操作與選單狀態。
 */
export interface PobShoppingRowContext {
  readonly liveSearchEnabled: PobWorkspaceBuilds['liveSearchEnabled'];
  readonly bookmarkFolders: PobWorkspaceMenus['bookmarkFolders'];
  readonly canSearch: PobWorkspaceList['canSearch'];
  readonly canPreview: PobWorkspaceList['canPreview'];
  readonly isPreviewPinned: PobWorkspacePreview<PreviewAnchor>['isPinned'];
  readonly isRowMenuOpen: PobWorkspaceMenus['isRowMenuOpen'];
  readonly setRowMenuOpen: PobWorkspaceMenus['setRowMenuOpen'];
  readonly resolveSearchUrl: PobWorkspaceActions['resolveSearchUrl'];
  readonly toggleDone: PobWorkspaceActions['toggleDone'];
  readonly togglePreview: (buildId: string, key: string, event: Event) => void;
  readonly hoverPreview: (buildId: string, row: ShoppingRow, event: Event) => void;
  readonly leavePreview: PobWorkspacePreview<PreviewAnchor>['leave'];
  readonly openSearch: PobWorkspaceActions['openSearch'];
  readonly sendToLiveSearch: PobWorkspaceActions['sendToLiveSearch'];
  readonly openLiveSearch: PobWorkspaceActions['openLiveSearch'];
  readonly saveCurrentSearch: PobWorkspaceActions['saveCurrentSearch'];
  readonly resetSearch: PobWorkspaceActions['resetSearch'];
  readonly addToBookmarks: PobWorkspaceActions['addToBookmarks'];
  readonly addToNewBuildFolder: PobWorkspaceActions['addToNewBuildFolder'];
  readonly removeEntry: PobWorkspaceActions['removeEntry'];
}

export const POB_SHOPPING_ROW_CONTEXT_KEY: InjectionKey<PobShoppingRowContext> =
  Symbol('poexd-pob-shopping-row');

export function providePobShoppingRowContext(
  context: PobShoppingRowContext,
): PobShoppingRowContext {
  provide(POB_SHOPPING_ROW_CONTEXT_KEY, context);
  return context;
}

export function usePobShoppingRowContext(): PobShoppingRowContext {
  const context = inject(POB_SHOPPING_ROW_CONTEXT_KEY);
  if (!context) {
    throw new Error('usePobShoppingRowContext requires a PobBuildPane provider');
  }
  return context;
}

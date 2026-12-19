// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { compileStyle, parse } from 'vue/compiler-sfc';
import { readBookmarkNodeSource } from './helpers/bookmark-node-source';
import { flushPromises, mountVue } from './helpers/vue-test';
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { nextTick, shallowRef } from 'vue';
import BookmarkPane from '@/components/sidebar/BookmarkPane.vue';
import BookmarkFolderNode from '@/components/sidebar/BookmarkFolderNode.vue';
import {
  BOOKMARK_PANE_CONTEXT_KEY,
  type BookmarkPaneContext,
} from '@/components/sidebar/bookmark-tree';
import { SPACING_TOKENS, createUiRuntimeTokenValues } from '@/lib/tokens';

vi.mock('@/utils/trade-leagues', () => ({
  fetchTradeLeagues: vi.fn(async () => [
    { id: 'Standard', text: '標準模式' },
    { id: 'Settlers', text: '卡爾葛墾荒者' },
  ]),
}));

const mockBookmarkCollection = {
  bookmarks: [
    {
      id: 'bm-1',
      title: '崇高石',
      url: 'https://www.pathofexile.com/trade/search/Standard/exalt',
      groupId: 'group-1',
    },
    {
      id: 'bm-2',
      title: '神聖石',
      url: 'https://www.pathofexile.com/trade/search/Standard/divine',
      groupId: 'group-2',
    },
  ],
  groups: [
    { id: 'group-1', name: '通貨' },
    { id: 'group-2', name: '裝備' },
  ],
};

vi.mock('@/utils/bookmark-messaging', () => ({
  createChromeBookmarkClient: () => ({
    readCollection: vi.fn(async () => ({ ok: true, value: mockBookmarkCollection })),
    putGroup: vi.fn(async () => ({ ok: true })),
    deleteGroup: vi.fn(async () => ({ ok: true })),
    reorderGroups: vi.fn(async () => ({ ok: true })),
    putBookmark: vi.fn(async () => ({ ok: true })),
    deleteBookmark: vi.fn(async () => ({ ok: true })),
    reorderBookmarks: vi.fn(async () => ({ ok: true })),
    exportTransfer: vi.fn(async () => ({ ok: true })),
    importTransfer: vi.fn(async () => ({ ok: true })),
    replaceLeague: vi.fn(async () => ({ ok: true })),
    subscribe: vi.fn(() => () => {}),
  }),
}));

const mockChromeStorageData: Record<string, any> = {};
(globalThis as any).chrome = {
  storage: {
    local: {
      get: vi.fn(async (keys?: string | string[]) => {
        if (!keys) return { ...mockChromeStorageData };
        if (typeof keys === 'string') return { [keys]: mockChromeStorageData[keys] };
        return (keys as string[]).reduce(
          (acc, k) => {
            acc[k] = mockChromeStorageData[k];
            return acc;
          },
          {} as Record<string, any>,
        );
      }),
      set: vi.fn(async (items: Record<string, any>) => {
        Object.assign(mockChromeStorageData, items);
      }),
    },
    onChanged: {
      addListener: vi.fn(),
      removeListener: vi.fn(),
    },
  },
  tabs: {
    query: vi.fn(async () => [{ title: 'Test Tab', url: 'https://www.pathofexile.com/trade' }]),
  },
  runtime: {
    getURL: vi.fn((path: string) => path),
    sendMessage: vi.fn(),
    onMessage: {
      addListener: vi.fn(),
      removeListener: vi.fn(),
    },
  },
};

describe('Bookmark Folder Header & Density Ownership Contracts', () => {
  let appRoot: HTMLElement;
  let portalRoot: HTMLElement;

  beforeEach(async () => {
    const mounted = mountVue(BookmarkPane, { shadowPortal: true });
    appRoot = mounted.container;
    portalRoot = mounted.portalRoot!;
    await flushPromises();
  });

  const getGroupContainers = () =>
    Array.from(appRoot.querySelectorAll<HTMLElement>('.group-container'));

  describe('1. Bookmark Folder Header Layout & Actions Overlay', () => {
    it('verifies group-header-row is relative and title container flexes to full width without reserving space for hidden actions', async () => {
      const containers = getGroupContainers();
      expect(containers.length).toBeGreaterThanOrEqual(2);

      const headerRow = containers[0].querySelector<HTMLElement>('.group-header-row');
      expect(headerRow).not.toBeNull();
      expect(headerRow?.className).toContain('relative');

      // Title wrapper uses flex-1 and min-w-0 so it takes 100% width at rest and truncates cleanly when flex actions appear
      const titleWrapper = headerRow?.firstElementChild as HTMLElement;
      expect(titleWrapper).not.toBeNull();
      expect(titleWrapper.className).toContain('flex-1');
      expect(titleWrapper.className).toContain('min-w-0');

      // Title text has truncate
      const titleSpan = titleWrapper.querySelector('span.truncate');
      expect(titleSpan).not.toBeNull();
      expect(titleSpan?.textContent).toBe('通貨');
    });

    it('conditionally hides group-actions completely from DOM during group rename (editing)', async () => {
      const group1 = getGroupContainers()[0];
      let groupActions = group1.querySelector<HTMLElement>('.group-actions');
      expect(groupActions).not.toBeNull();

      // Open group menu
      const trigger = groupActions?.querySelector<HTMLButtonElement>('button[title="操作選單"]');
      trigger?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
      trigger?.click();
      await flushPromises();

      // Click rename
      const renameItem = Array.from(
        portalRoot.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-item"]'),
      ).find((i) => i.textContent?.includes('重新命名'));
      expect(renameItem).toBeDefined();
      renameItem?.click();
      await flushPromises();

      // During rename: group-actions MUST be conditionally unmounted from DOM
      groupActions = group1.querySelector<HTMLElement>('.group-actions');
      expect(groupActions).toBeNull();

      // Rename input takes full width
      const renameInput = group1.querySelector<HTMLInputElement>('input');
      expect(renameInput).not.toBeNull();
      expect(renameInput?.className).toContain('w-full');
      expect(renameInput?.className).toContain('min-w-0');

      // Cancel rename -> group-actions is restored
      renameInput?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await flushPromises();

      groupActions = group1.querySelector<HTMLElement>('.group-actions');
      expect(groupActions).not.toBeNull();
    });

    it('hides group-actions with a pane-level CSS class during drag instead of unmounting them', async () => {
      // 以真實元件掛載驗證：資料夾節點不讀取 tree.isDragging，拖曳切換時不卸載 .group-actions；僅在重新命名時卸載
      const isDragging = shallowRef(false);
      let isDraggingReads = 0;
      const editingGroupId = shallowRef<string | null>(null);
      const folder = { id: 'group-1', name: '通貨' };
      const tree = {
        gameVersion: 'poe1',
        groups: shallowRef([folder]),
        get isDragging() {
          isDraggingReads += 1;
          return isDragging;
        },
        isDraggingBookmark: shallowRef(false),
        addBookmarkBtnPosition: shallowRef<'top' | 'bottom'>('bottom'),
        liveSearchEnabled: shallowRef(false),
        getFilteredGroupBookmarks: () => [],
        isGroupCollapsed: () => false,
        hasSubtreeFolders: () => false,
        isSubtreeAllCollapsed: () => false,
        toggleGroupCollapse: vi.fn(),
        toggleSubtreeCollapse: vi.fn(),
        getFolderPath: () => folder.name,
      };
      const context = {
        tree,
        editing: {
          editingGroupId,
          editingGroupName: shallowRef(''),
          setEditingGroupName: vi.fn(),
          startRenameGroup: vi.fn(),
          saveRenameGroup: vi.fn(),
          cancelRenameGroup: vi.fn(),
        },
        menus: {
          activeGroupMenuId: shallowRef<string | null>(null),
          setGroupMenuOpen: vi.fn(),
          handleGroupTriggerPointerDown: vi.fn(),
          handleTriggerClick: vi.fn(),
        },
        actions: {
          addBookmarkToGroup: vi.fn(),
          addChildFolder: vi.fn(),
          moveFolder: vi.fn(),
          setFolderAppearance: vi.fn(),
          sendFolderToLiveSearchConsole: vi.fn(),
          ensureTradeLeaguesLoaded: vi.fn(),
          isLeagueLoading: shallowRef(false),
          leagueLoadError: shallowRef<string | null>(null),
          tradeLeagues: shallowRef([]),
          formatTradeLeagueText: vi.fn(() => ''),
          confirmReplaceLeague: vi.fn(),
          confirmDeleteGroup: vi.fn(),
        },
      } as unknown as BookmarkPaneContext;

      const mounted = mountVue(BookmarkFolderNode, {
        props: { node: { folder, depth: 0 } },
        provide: [[BOOKMARK_PANE_CONTEXT_KEY, context]],
        shadowPortal: true,
      });
      await flushPromises();

      const actionsBeforeDrag = mounted.container.querySelector<HTMLElement>('.group-actions');
      expect(actionsBeforeDrag).not.toBeNull();
      expect(isDraggingReads).toBe(0);

      // 拖曳開始時 .group-actions 保持同一個 DOM 節點、未被卸載，也不觸發讀取 isDragging
      isDragging.value = true;
      await nextTick();
      expect(mounted.container.querySelector<HTMLElement>('.group-actions')).toBe(
        actionsBeforeDrag,
      );
      expect(isDraggingReads).toBe(0);

      // 僅在重新命名此資料夾時才卸載 .group-actions
      editingGroupId.value = folder.id;
      await nextTick();
      expect(mounted.container.querySelector<HTMLElement>('.group-actions')).toBeNull();

      // 以 Vue SFC 編譯器確認實際輸出的選擇器只命中動作列，不會變成隱藏整個面板
      const paneSource = readFileSync('components/sidebar/BookmarkPane.vue', 'utf8');
      const { descriptor } = parse(
        readFileSync('components/sidebar/BookmarkFolderNode.vue', 'utf8'),
      );
      const compiled = descriptor.styles
        .map(
          (style) =>
            compileStyle({
              source: style.content,
              filename: 'BookmarkFolderNode.vue',
              id: 'data-v-test',
              scoped: style.scoped,
            }).code,
        )
        .join('\n');
      expect(compiled).toMatch(
        /\.bookmark-pane\.is-dragging \.group-actions\s*\{\s*display: none !important;/,
      );
      expect(compiled).not.toMatch(/\.bookmark-pane\.is-dragging\s*\{/);
      expect(paneSource).toMatch(/:class="\{ 'is-dragging': isDragging\b/);
    });

    it('uses flex-flow transparent actions for group-actions without focus-within trigger or fake overlay bg', () => {
      const source = readBookmarkNodeSource();

      // group-actions participates in flex flow so right-side buttons always share the row background
      // and absorbs the header vertical padding so hover never changes the folder header height
      expect(source).toContain('group-actions');
      expect(source).toContain('-my-[var(--pxd-bookmark-folder-header-padding-y)]');
      expect(source).toContain('group-hover:flex');
      expect(source).toContain('group-has-[[data-state=open]]:flex');
      expect(source).not.toContain('pxd-hover-actions-overlay');
      expect(source).not.toContain('--pxd-hover-overlay-bg');

      // Must NOT show on focus-within
      expect(source).not.toContain('group-header-row:focus-within');
    });
  });

  describe('2. Density Single Ownership & Spacing Tokens Audit', () => {
    it('converges folder vertical spacing to single owner without double ownership', () => {
      const paneSource = readFileSync('components/sidebar/BookmarkPane.vue', 'utf8');
      const nodeSource = readBookmarkNodeSource();

      // .bookmark-accordion-list owns the gap via single SSOT --pxd-bookmark-tree-gap
      expect(paneSource).toContain('gap-[var(--pxd-bookmark-tree-gap)]');

      // .group-container does NOT add extra margin-bottom
      expect(nodeSource).toContain('mb-0');
      expect(nodeSource).not.toContain('mb-[var(--pxd-space-xs)]');

      // Single SSOT: BookmarkPane does NOT duplicate or override --pxd-bookmark-tree-gap in scoped CSS
      expect(paneSource).not.toMatch(/\.bookmark-pane\s*\{[^}]*--pxd-bookmark-tree-gap/);
    });

    it('governs all primary Bookmark whitespace through density-aware tokens', () => {
      const paneSource = readFileSync('components/sidebar/BookmarkPane.vue', 'utf8');
      const nodeSource = readBookmarkNodeSource();

      // Folder header padding (semantic vertical token, horizontal preserved space-lg)
      expect(nodeSource).toContain(
        'py-[var(--pxd-bookmark-folder-header-padding-y)] px-[var(--pxd-space-lg)]',
      );
      // Folder body padding (semantic vertical token, horizontal preserved)
      expect(nodeSource).toContain(
        'pt-[var(--pxd-bookmark-folder-body-padding-y)] pb-[var(--pxd-bookmark-folder-body-padding-y)]',
      );
      expect(nodeSource).toContain('pr-[var(--pxd-space-sm)] pl-[var(--pxd-space-lg)]');
      // Bookmark row padding & gap (semantic vertical token; horizontal space-lg aligns with folder header)
      expect(nodeSource).toContain(
        'py-[var(--pxd-bookmark-row-padding-y)] px-[var(--pxd-space-lg)]',
      );
      expect(nodeSource).toContain('gap-[var(--pxd-space-lg)]');
      // Bookmark row list gap
      expect(nodeSource).toContain('gap-[var(--pxd-space-xs)]');
      // Bottom add container margin
      expect(nodeSource).toContain('mt-[var(--pxd-bookmark-tree-gap)]');
      // Empty state padding
      expect(paneSource).toContain('py-[var(--pxd-space-2xl)]');
    });
  });

  describe('3. Bookmark Compact Mode Spacing & Density Convergence Contracts', () => {
    it('verifies Default density 1.0 strictly matches pre-convergence baseline without any reduction', () => {
      const defaultTokens = createUiRuntimeTokenValues({ scale: 1.0, density: 1.0 });

      // Default baseline:
      // - header padding-y: 8px (trimmed from 12px for tighter folder headers)
      // - bookmark row padding-y: 6px (space-sm baseline)
      // - folder body padding-y: 6px (space-sm baseline)
      // - tree gap: 8px (row-gap / space-md baseline)
      expect(defaultTokens[SPACING_TOKENS.bookmarkFolderHeaderPaddingYVar]).toBe('8px');
      expect(defaultTokens[SPACING_TOKENS.bookmarkRowPaddingYVar]).toBe('6px');
      expect(defaultTokens[SPACING_TOKENS.bookmarkFolderBodyPaddingYVar]).toBe('6px');
      expect(defaultTokens[SPACING_TOKENS.bookmarkTreeGapVar]).toBe('8px');

      // Global row-gap is unchanged
      expect(defaultTokens[SPACING_TOKENS.rowGapVar]).toBe('8px');

      // Default geometry exact match:
      // Collapsed folder height: 18px content + 2px border + 2 * 8px = 36px
      const collapsedFolderHeight =
        18 + 2 + parseFloat(defaultTokens[SPACING_TOKENS.bookmarkFolderHeaderPaddingYVar]) * 2;
      expect(collapsedFolderHeight).toBe(36);

      // Bookmark row height: 28px cover + 1px border + 2 * 6px = 41px
      const bookmarkRowHeight =
        28 + 1 + parseFloat(defaultTokens[SPACING_TOKENS.bookmarkRowPaddingYVar]) * 2;
      expect(bookmarkRowHeight).toBe(41);
    });

    it('verifies Compact density 0.8 uses its own integer spacing tier and fits at least 15% more folders', () => {
      const defaultTokens = createUiRuntimeTokenValues({ scale: 1.0, density: 1.0 });
      const compactTokens = createUiRuntimeTokenValues({ scale: 1.0, density: 0.8 });

      // 緊湊密度查表（整數 px）：標題 6、列 2、資料夾內 2、樹間距 4、書籤列最小高度 32
      expect(compactTokens[SPACING_TOKENS.bookmarkFolderHeaderPaddingYVar]).toBe('6px');
      expect(compactTokens[SPACING_TOKENS.bookmarkRowPaddingYVar]).toBe('2px');
      expect(compactTokens[SPACING_TOKENS.bookmarkFolderBodyPaddingYVar]).toBe('2px');
      expect(compactTokens[SPACING_TOKENS.bookmarkTreeGapVar]).toBe('4px');
      expect(compactTokens[SPACING_TOKENS.bookmarkRowMinHeightVar]).toBe('32px');
      expect(defaultTokens[SPACING_TOKENS.bookmarkRowMinHeightVar]).toBe('30px');

      // 收合資料夾佔高：18px 標題 + 2px 框線 + 上下留白，再加上樹間距
      const footprint = (tokens: Record<string, string>) =>
        18 +
        2 +
        parseFloat(tokens[SPACING_TOKENS.bookmarkFolderHeaderPaddingYVar]) * 2 +
        parseFloat(tokens[SPACING_TOKENS.bookmarkTreeGapVar]);
      const capacityIncreasePct =
        ((footprint(defaultTokens) - footprint(compactTokens)) / footprint(compactTokens)) * 100;
      expect(capacityIncreasePct).toBeGreaterThanOrEqual(15);

      // 所有密度相關數值都是整數 px
      for (const key of Object.keys(compactTokens).filter((k) => k.startsWith('--pxd-bookmark-'))) {
        expect(compactTokens[key]).toMatch(/^\d+px$/);
      }
    });

    it('verifies Comfortable density 1.2 uses its own integer spacing tier', () => {
      const comfortableTokens = createUiRuntimeTokenValues({ scale: 1.0, density: 1.2 });

      expect(comfortableTokens[SPACING_TOKENS.bookmarkFolderHeaderPaddingYVar]).toBe('14px');
      expect(comfortableTokens[SPACING_TOKENS.bookmarkRowPaddingYVar]).toBe('8px');
      expect(comfortableTokens[SPACING_TOKENS.bookmarkFolderBodyPaddingYVar]).toBe('8px');
      expect(comfortableTokens[SPACING_TOKENS.bookmarkTreeGapVar]).toBe('10px');
    });
  });
});

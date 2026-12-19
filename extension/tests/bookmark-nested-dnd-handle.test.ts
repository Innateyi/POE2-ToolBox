// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { readBookmarkNodeSource } from './helpers/bookmark-node-source';
import { trackMountedApp } from './helpers/vue-test';

import { resolveHitTestElement } from '@/components/sidebar/composables/bookmark-drag-geometry';
import { folderDragId } from '@/components/sidebar/composables/bookmark-drag-registry';
import {
  FOLDER_DRAG_HANDLE_SELECTOR,
  useBookmarkSortables,
} from '@/components/sidebar/composables/useBookmarkSortables';
import { ref } from 'vue';

import {
  ensureHappyDomAnimations,
  moveDnd,
  startDnd,
  stopDnd,
} from './helpers/dnd-kit-test-driver';

describe('Bookmark Nested DnD: drag handle, trash & shadow DOM hit test', () => {
  it('14. BookmarkFolderNode template defines dedicated .folder-drag-handle and visual drop indicator styles', () => {
    const fs = require('node:fs');
    const source = readBookmarkNodeSource();

    const handleMatch = source.match(/<button[^>]*class="[^"]*folder-drag-handle[^"]*"[^>]*>/s);
    expect(handleMatch).not.toBeNull();
    expect(handleMatch![0]).toContain('@click.stop');
    expect(handleMatch![0]).not.toContain('@pointerdown.stop');

    // Visual drop indicator CSS contracts
    expect(source).toContain('.drop-indicator-before');
    expect(source).toContain('.drop-indicator-inside');
    expect(source).toContain('.drop-indicator-after');
  });

  it('15. useBookmarkSortables configures handle: .folder-drag-handle instead of whole header', () => {
    const fs = require('node:fs');
    const source = fs.readFileSync(
      'components/sidebar/composables/useBookmarkSortables.ts',
      'utf8',
    );

    expect(FOLDER_DRAG_HANDLE_SELECTOR).toBe('.folder-drag-handle');
    expect(source).toContain("FOLDER_DRAG_HANDLE_SELECTOR = '.folder-drag-handle'");
    expect(source).not.toContain("handle: '.group-header-row'");
  });

  it('16. parent folder drag-to-trash uses subtree-aware prompt and deletes entire subtree', async () => {
    const confirmSpy = vi.fn(async (_message?: string) => true);
    (window as any).poexdConfirm = confirmSpy;

    const execute = vi.fn(async () => true);
    const groups = ref([
      { id: 'f-parent', name: 'Parent', order: 0 },
      { id: 'f-child', name: 'Child', order: 0, parentId: 'f-parent' },
    ]);
    const bookmarks = ref([
      { id: 'b-1', name: 'B1', url: '...', groupId: 'f-parent', order: 0, createdAt: 1 },
      { id: 'b-2', name: 'B2', url: '...', groupId: 'f-child', order: 0, createdAt: 2 },
    ]);

    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    const parentEl = document.createElement('div');
    parentEl.className = 'group-container';
    parentEl.setAttribute('data-group-id', 'f-parent');
    container.appendChild(parentEl);
    document.body.appendChild(container);

    const sortables = useBookmarkSortables({
      bookmarks,
      groups,
      listRenderKey: ref(0),
      isDragging: ref(false),
      isOverTrash: ref(true),
      beginDrag: vi.fn(),
      endDrag: vi.fn(),
      execute,
      containerRef: ref(container),
    } as any);

    await sortables.init();
    await startDnd(sortables.manager, folderDragId('f-parent'));
    await stopDnd(sortables.manager);

    await vi.waitFor(() => expect(confirmSpy).toHaveBeenCalled());
    expect(confirmSpy.mock.calls[0][0]).toContain('及其 1 個子資料夾');
    expect(confirmSpy.mock.calls[0][0]).toContain('2 個書籤');

    await vi.waitFor(() =>
      expect(execute).toHaveBeenCalledWith({
        type: 'delete-group',
        groupId: 'f-parent',
      }),
    );

    sortables.dispose();
    container.remove();
  });

  it('17. cancelled trash drop does not trigger mutation and restores DOM', async () => {
    const confirmSpy = vi.fn(async (_message?: string) => false); // User cancels
    (window as any).poexdConfirm = confirmSpy;

    const execute = vi.fn(async () => true);
    const groups = ref([{ id: 'f-parent', name: 'Parent', order: 0 }]);
    const bookmarks = ref([
      { id: 'b-1', name: 'B1', url: '...', groupId: 'f-parent', order: 0, createdAt: 1 },
    ]);

    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    const parentEl = document.createElement('div');
    parentEl.className = 'group-container';
    parentEl.setAttribute('data-group-id', 'f-parent');
    container.appendChild(parentEl);
    document.body.appendChild(container);

    const sortables = useBookmarkSortables({
      bookmarks,
      groups,
      listRenderKey: ref(0),
      isDragging: ref(false),
      isOverTrash: ref(true),
      beginDrag: vi.fn(),
      endDrag: vi.fn(),
      execute,
      containerRef: ref(container),
    } as any);

    await sortables.init();
    await startDnd(sortables.manager, folderDragId('f-parent'));
    await stopDnd(sortables.manager);

    await vi.waitFor(() => expect(confirmSpy).toHaveBeenCalled());
    expect(execute).not.toHaveBeenCalled();

    sortables.dispose();
    container.remove();
  });

  it('18. pointerdown on .folder-drag-handle propagates to Sortable container while click is stopped from toggling collapse', async () => {
    const { createApp, defineComponent, h, ref } = await import('vue');
    const BookmarkFolderNode = (await import('@/components/sidebar/BookmarkFolderNode.vue'))
      .default;
    const { BOOKMARK_PANE_CONTEXT_KEY } = await import('@/components/sidebar/bookmark-tree');

    const { createBookmarkWorkspace } = await import('@/components/sidebar/bookmark-workspace');
    const { createFakeBookmarkWorkspaceHost } =
      await import('@/components/sidebar/bookmark-workspace/fake-host');
    const { createFakeBookmarkModel } = await import('./helpers/fake-bookmark-model');

    const toggleGroupCollapseSpy = vi.fn();
    const workspace = createBookmarkWorkspace(createFakeBookmarkWorkspaceHost(), {
      version: 'poe1',
      model: createFakeBookmarkModel({
        groups: [{ id: 'folder-1', name: 'Test Folder', order: 0 }],
        bookmarks: [],
      }),
    });
    workspace.setPreferences({ addBookmarkBtnPosition: 'top', sidebarPosition: 'right' });
    const mockCtx = {
      ...workspace,
      tree: {
        ...workspace.tree,
        toggleGroupCollapse: toggleGroupCollapseSpy,
      },
    };

    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    document.body.appendChild(container);

    const receivedPointerDowns: Array<{ target: EventTarget | null; handleMatch: boolean }> = [];
    container.addEventListener('pointerdown', (e) => {
      receivedPointerDowns.push({
        target: e.target,
        handleMatch: Boolean((e.target as HTMLElement)?.closest?.('.folder-drag-handle')),
      });
    });

    const TestHarness = defineComponent({
      setup() {
        return () =>
          h(BookmarkFolderNode, {
            node: {
              folder: { id: 'folder-1', name: 'Test Folder', order: 0 },
              depth: 0,
            },
          });
      },
      provide: {
        [BOOKMARK_PANE_CONTEXT_KEY]: mockCtx,
      },
    });

    const app = createApp(TestHarness);
    const mountEl = document.createElement('div');
    container.appendChild(mountEl);
    app.mount(mountEl);
    trackMountedApp(app, container);

    const handleBtn = container.querySelector('.folder-drag-handle') as HTMLButtonElement;
    expect(handleBtn).not.toBeNull();

    // 1. Pointerdown on handle (or inside grip SVG) MUST propagate to container (Sortable initiation seam)
    const gripSvg = handleBtn.querySelector('svg');
    const targetToDispatch = gripSvg ?? handleBtn;
    const pointerDownEvent = new MouseEvent('pointerdown', { bubbles: true, cancelable: true });
    targetToDispatch.dispatchEvent(pointerDownEvent);

    expect(receivedPointerDowns).toHaveLength(1);
    expect(receivedPointerDowns[0].handleMatch).toBe(true);

    // 2. Click on drag grip MUST NOT toggle folder collapse (prevented by @click.stop)
    handleBtn.click();
    expect(toggleGroupCollapseSpy).not.toHaveBeenCalled();

    // 3. Regular click on header row (outside handle) DOES toggle folder collapse
    const headerRow = container.querySelector('.group-header-row') as HTMLElement;
    headerRow.click();
    expect(toggleGroupCollapseSpy).toHaveBeenCalledWith('folder-1');

    // 4. Pointerdown on other header parts reaches container but does NOT match drag handle
    const titleSpan = container.querySelector('.group-header-row span') as HTMLElement;
    titleSpan.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
    expect(receivedPointerDowns).toHaveLength(2);
    expect(receivedPointerDowns[1].handleMatch).toBe(false);

    app.unmount();
    container.remove();
  }, 15000);

  it('19. resolveHitTestElement discovers target element inside Shadow Root instead of shadow host', () => {
    const host = document.createElement('div');
    host.id = 'poexd-sidebar-host';
    document.body.appendChild(host);

    const shadowRoot = host.attachShadow({ mode: 'open' });
    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    shadowRoot.appendChild(container);

    const targetHeader = document.createElement('div');
    targetHeader.className = 'group-header-row';
    container.appendChild(targetHeader);

    // Document-level hit-test returns the shadow host
    const originalDocElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn((_x: number, _y: number) => host);

    // ShadowRoot-level hit-test returns the internal header element
    const shadowHitTest = vi.fn((_x: number, _y: number) => targetHeader);
    (shadowRoot as any).elementFromPoint = shadowHitTest;

    // 1. When container is passed, getRootNode() accesses shadowRoot directly
    const result1 = resolveHitTestElement(container, 100, 100);
    expect(result1).toBe(targetHeader);
    expect(result1).not.toBe(host);
    expect(shadowHitTest).toHaveBeenCalledWith(100, 100);

    // 2. Fallback drill-down: when container is null, document.elementFromPoint hits host, and penetrates host.shadowRoot
    const result2 = resolveHitTestElement(null, 100, 100);
    expect(result2).toBe(targetHeader);
    expect(result2).not.toBe(host);

    // 3. Custom injection seam works as explicit override
    const customTarget = document.createElement('div');
    const result3 = resolveHitTestElement(container, 100, 100, () => customTarget);
    expect(result3).toBe(customTarget);

    document.elementFromPoint = originalDocElementFromPoint;
    host.remove();
  });

  it('20. Folder DnD in Shadow Root correctly resolves before/inside/after drop intent and executes move-folder mutation', async () => {
    const host = document.createElement('div');
    host.id = 'poexd-sidebar-host';
    document.body.appendChild(host);

    const shadowRoot = host.attachShadow({ mode: 'open' });
    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    shadowRoot.appendChild(container);

    // Target folder DOM inside Shadow Root
    const targetFolderEl = document.createElement('div');
    targetFolderEl.className = 'group-container';
    targetFolderEl.setAttribute('data-group-id', 'folder-target');
    const targetHeader = document.createElement('div');
    targetHeader.className = 'group-header-row';
    targetFolderEl.appendChild(targetHeader);
    container.appendChild(targetFolderEl);

    // Dragged folder DOM inside Shadow Root
    const draggedFolderEl = document.createElement('div');
    draggedFolderEl.className = 'group-container';
    draggedFolderEl.setAttribute('data-group-id', 'folder-dragged');
    const draggedHeader = document.createElement('div');
    draggedHeader.className = 'group-header-row';
    draggedFolderEl.appendChild(draggedHeader);
    container.appendChild(draggedFolderEl);

    // Mock geometry on targetHeader: top = 100, height = 40 (bottom = 140)
    targetHeader.getBoundingClientRect = () =>
      ({
        top: 100,
        height: 40,
        bottom: 140,
        left: 0,
        right: 200,
        width: 200,
        x: 0,
        y: 100,
        toJSON: () => {},
      }) as any;

    // Simulate Chromium Shadow DOM hit-test
    (shadowRoot as any).elementFromPoint = vi.fn((_x: number, _y: number) => targetHeader);
    const originalDocElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn((_x: number, _y: number) => host);

    const execute = vi.fn(async () => true);
    const groups = ref([
      { id: 'folder-target', name: 'Target Folder', order: 0 },
      { id: 'folder-dragged', name: 'Dragged Folder', order: 1 },
    ]);
    const bookmarks = ref([]);

    const sortables = useBookmarkSortables({
      bookmarks,
      groups,
      listRenderKey: ref(0),
      isDragging: ref(false),
      isOverTrash: ref(false),
      beginDrag: vi.fn(),
      endDrag: vi.fn(),
      execute,
      containerRef: ref(container),
    } as any);

    await sortables.init();

    // 1. Start drag on draggedFolderEl
    await startDnd(sortables.manager, folderDragId('folder-dragged'), { x: 50, y: 150 });

    // 2a. Pointermove at top of targetHeader: y = 105 -> ratio = 0.125 < 0.25 -> before
    moveDnd(sortables.manager, { x: 50, y: 105 });
    expect(targetHeader.classList.contains('drop-indicator-before')).toBe(true);

    // 2b. Pointermove at bottom of targetHeader: y = 135 -> ratio = 0.875 > 0.75 -> after
    moveDnd(sortables.manager, { x: 50, y: 135 });
    expect(targetHeader.classList.contains('drop-indicator-after')).toBe(true);

    // 2c. Pointermove with right horizontal offset (+30px, clientX = 80): indents to depth 1 -> inside
    moveDnd(sortables.manager, { x: 80, y: 120 });
    expect(targetHeader.classList.contains('drop-indicator-inside')).toBe(true);

    // 3. Drop ends -> commits atomic move-folder intent
    await stopDnd(sortables.manager);

    await vi.waitFor(() =>
      expect(execute).toHaveBeenCalledWith({
        type: 'move-folder',
        folderId: 'folder-dragged',
        dropIntent: {
          targetFolderId: 'folder-target',
          position: 'inside',
        },
      }),
    );

    // Indicator must be cleared after drop
    expect(targetHeader.classList.contains('drop-indicator-inside')).toBe(false);

    sortables.dispose();
    document.elementFromPoint = originalDocElementFromPoint;
    host.remove();
  });

  it('21. horizontal drag offset drives projected depth and sets --drop-indicator-indent on header', async () => {
    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    document.body.appendChild(container);

    const targetFolderEl = document.createElement('div');
    targetFolderEl.className = 'group-container';
    targetFolderEl.setAttribute('data-group-id', 'folder-target');
    const targetHeader = document.createElement('div');
    targetHeader.className = 'group-header-row';
    targetFolderEl.appendChild(targetHeader);
    container.appendChild(targetFolderEl);

    const draggedFolderEl = document.createElement('div');
    draggedFolderEl.className = 'group-container';
    draggedFolderEl.setAttribute('data-group-id', 'folder-dragged');
    const draggedHeader = document.createElement('div');
    draggedHeader.className = 'group-header-row';
    draggedFolderEl.appendChild(draggedHeader);
    container.appendChild(draggedFolderEl);

    targetHeader.getBoundingClientRect = () =>
      ({ top: 100, height: 40, bottom: 140, left: 0, right: 200, width: 200, x: 0, y: 100 }) as any;

    const originalDocElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn(() => targetHeader);

    const execute = vi.fn(async () => true);
    const groups = ref([
      { id: 'folder-target', gameVersion: 'poe1', name: 'Target', order: 0 },
      { id: 'folder-dragged', gameVersion: 'poe1', name: 'Dragged', order: 1 },
    ]);

    const sortables = useBookmarkSortables({
      bookmarks: ref([]),
      groups,
      listRenderKey: ref(0),
      isDragging: ref(false),
      isOverTrash: ref(false),
      beginDrag: vi.fn(),
      endDrag: vi.fn(),
      execute,
      containerRef: ref(container),
    } as any);

    await sortables.init();

    // Start drag with clientX = 100
    await startDnd(sortables.manager, folderDragId('folder-dragged'), { x: 100, y: 150 });

    // 1. Drag below target (y = 135) with horizontal offset = 0 (clientX = 100) -> after, indent = 0px
    moveDnd(sortables.manager, { x: 100, y: 135 });
    expect(targetHeader.classList.contains('drop-indicator-after')).toBe(true);
    expect(targetHeader.style.getPropertyValue('--drop-indicator-indent')).toBe('0px');

    // 2. Drag to target inside surface (clientY = 120) -> expresses inside target
    moveDnd(sortables.manager, { x: 100, y: 120 });
    expect(targetHeader.classList.contains('drop-indicator-inside')).toBe(true);
    expect(targetFolderEl.classList.contains('drop-indicator-inside')).toBe(true);

    await stopDnd(sortables.manager);

    await vi.waitFor(() =>
      expect(execute).toHaveBeenCalledWith({
        type: 'move-folder',
        folderId: 'folder-dragged',
        dropIntent: {
          targetFolderId: 'folder-target',
          position: 'inside',
        },
      }),
    );

    sortables.dispose();
    document.elementFromPoint = originalDocElementFromPoint;
    container.remove();
  });

  it('22. hovering on collapsed target triggers transient auto-expand without mutating storage preference or destroying Sortable', async () => {
    vi.useFakeTimers();
    try {
      ensureHappyDomAnimations();
      const storageStore: Record<string, any> = {
        poexdBookmarkCollapsedGroups: ['folder-target'],
      };
      (globalThis as any).chrome = {
        storage: {
          local: {
            get: vi.fn(async (keys: string[]) => {
              const res: Record<string, any> = {};
              for (const k of keys) if (k in storageStore) res[k] = storageStore[k];
              return res;
            }),
            set: vi.fn(async (items: Record<string, any>) => {
              Object.assign(storageStore, items);
            }),
          },
        },
      };

      const container = document.createElement('div');
      container.className = 'bookmark-sortable-root';
      document.body.appendChild(container);

      const targetFolderEl = document.createElement('div');
      targetFolderEl.className = 'group-container';
      targetFolderEl.setAttribute('data-group-id', 'folder-target');
      const targetHeader = document.createElement('div');
      targetHeader.className = 'group-header-row';
      targetFolderEl.appendChild(targetHeader);
      container.appendChild(targetFolderEl);

      const draggedFolderEl = document.createElement('div');
      draggedFolderEl.className = 'group-container';
      draggedFolderEl.setAttribute('data-group-id', 'folder-dragged');
      container.appendChild(draggedFolderEl);

      targetHeader.getBoundingClientRect = () =>
        ({
          top: 100,
          height: 40,
          bottom: 140,
          left: 0,
          right: 200,
          width: 200,
          x: 0,
          y: 100,
        }) as any;

      document.elementFromPoint = vi.fn(() => targetHeader);

      const groups = ref([
        { id: 'folder-target', name: 'Target', order: 0 },
        { id: 'folder-dragged', name: 'Dragged', order: 1 },
      ]);

      const { createBookmarkCollapse } =
        await import('@/components/sidebar/bookmark-workspace/collapse');
      const collapse = createBookmarkCollapse({
        groups,
        searchQuery: ref(''),
        storageKey: 'poexdBookmarkCollapsedGroups',
      });
      await collapse.load();

      // 初始狀態：folder-target 是收合的
      expect(collapse.isGroupCollapsed('folder-target')).toBe(true);

      const transientExpandedFolderIds = ref<Set<string>>(new Set());
      const isGroupCollapsed = (id: string) => {
        if (transientExpandedFolderIds.value.has(id)) return false;
        return collapse.isGroupCollapsed(id);
      };

      const sortables = useBookmarkSortables({
        bookmarks: ref([]),
        groups,
        listRenderKey: ref(0),
        isDragging: ref(false),
        isOverTrash: ref(false),
        beginDrag: vi.fn(),
        endDrag: vi.fn(),
        execute: vi.fn(),
        containerRef: ref(container),
        collapsedGroupIds: collapse.collapsedGroupIds,
        transientExpandedFolderIds,
      } as any);

      await sortables.init();
      const origDraggedEntity = sortables.manager.registry.draggables.get(
        folderDragId('folder-dragged'),
      )!;
      expect(origDraggedEntity).toBeDefined();

      await startDnd(sortables.manager, folderDragId('folder-dragged'), { x: 100, y: 150 });

      // 懸停在 folder-target 中央 inside surface (clientY = 120)
      moveDnd(sortables.manager, { x: 100, y: 120 });

      expect(isGroupCollapsed('folder-target')).toBe(true);

      // 400ms 後仍未展開
      vi.advanceTimersByTime(400);
      expect(isGroupCollapsed('folder-target')).toBe(true);

      // 滿 500ms 觸發 transient auto-expand！
      vi.advanceTimersByTime(100);
      // 1. 500ms hover 可顯示 collapsed target 內容
      expect(isGroupCollapsed('folder-target')).toBe(false);

      // 2. storage preference 不改變
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
      expect(storageStore.poexdBookmarkCollapsedGroups).toEqual(['folder-target']);

      // 3. active Draggable 絕不被 destroy / re-init
      expect(sortables.manager.registry.draggables.get(folderDragId('folder-dragged'))).toBe(
        origDraggedEntity,
      );

      // 4. drag 結束後，transient expansion 清空，原始 collapse preference 仍一致
      await stopDnd(sortables.manager);
      expect(isGroupCollapsed('folder-target')).toBe(true);
      expect(collapse.isGroupCollapsed('folder-target')).toBe(true);

      sortables.dispose();
      container.remove();
    } finally {
      vi.useRealTimers();
    }
  });
});

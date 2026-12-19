// @vitest-environment happy-dom
import { effectScope, nextTick, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutoScroller, Scroller } from '@dnd-kit/dom';
import {
  bookmarkDragId,
  folderDragId,
  wrapperDropId,
} from '@/components/sidebar/composables/bookmark-drag-registry';
import { useBookmarkSortables } from '@/components/sidebar/composables/useBookmarkSortables';
import { createBookmarkWorkspace } from '@/components/sidebar/bookmark-workspace';
import { createFakeBookmarkWorkspaceHost } from '@/components/sidebar/bookmark-workspace/fake-host';
import { createFakeBookmarkModel } from './helpers/fake-bookmark-model';
import {
  ensureHappyDomAnimations,
  flushDndTicks,
  registeredDraggableIds,
  registeredDroppableIds,
  setSortablePlacement,
  startDnd,
  stopDnd,
} from './helpers/dnd-kit-test-driver';
import { runInScope, trackCleanup } from './helpers/vue-test';

function createTrackedSortables(options: Parameters<typeof useBookmarkSortables>[0]) {
  const { result: controller } = runInScope(() => useBookmarkSortables(options));
  trackCleanup(() => controller.dispose());
  return controller;
}

function createTrackedWorkspace(options: Parameters<typeof createBookmarkWorkspace>[1]) {
  const { result: workspace } = runInScope(() =>
    createBookmarkWorkspace(createFakeBookmarkWorkspaceHost(), options),
  );
  trackCleanup(() => workspace.dispose());
  return workspace;
}

function createBookmarkPaneDom(options: { groups: Array<{ id: string; bookmarks?: string[] }> }): {
  container: HTMLElement;
  accordion: HTMLElement;
  sortableRoot: HTMLElement;
  wrappers: Map<string, HTMLElement>;
  folders: Map<string, HTMLElement>;
} {
  const container = document.createElement('div');
  const accordion = document.createElement('div');
  accordion.className = 'bookmark-accordion-list';
  const sortableRoot = document.createElement('div');
  sortableRoot.className = 'bookmark-sortable-root';
  accordion.appendChild(sortableRoot);
  container.appendChild(accordion);

  const wrappers = new Map<string, HTMLElement>();
  const folders = new Map<string, HTMLElement>();

  for (const group of options.groups) {
    const folderEl = document.createElement('div');
    folderEl.className = 'group-container';
    folderEl.setAttribute('data-group-id', group.id);

    const wrapperEl = document.createElement('div');
    wrapperEl.className = 'bookmark-list-wrapper';
    wrapperEl.setAttribute('data-group-id', group.id);

    for (const bookmarkId of group.bookmarks ?? []) {
      const rowEl = document.createElement('div');
      rowEl.className = 'bookmark-row-item';
      rowEl.setAttribute('data-id', bookmarkId);
      wrapperEl.appendChild(rowEl);
    }

    folderEl.appendChild(wrapperEl);
    sortableRoot.appendChild(folderEl);
    folders.set(group.id, folderEl);
    wrappers.set(group.id, wrapperEl);
  }

  document.body.appendChild(container);
  return { container, accordion, sortableRoot, wrappers, folders };
}

describe('bookmark Sortable drag lifecycle', () => {
  beforeEach(() => {
    ensureHappyDomAnimations();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('shows and hides the trash zone synchronously around a folder drag', async () => {
    const { container } = createBookmarkPaneDom({ groups: [{ id: 'folder' }] });
    const beginDrag = vi.fn();
    const endDrag = vi.fn();
    const execute = vi.fn(async () => true);
    const controller = createTrackedSortables({
      bookmarks: ref([]),
      groups: ref([{ id: 'folder', name: 'Folder', order: 0 }]),
      listRenderKey: ref(0),
      isDragging: ref(false),
      isOverTrash: ref(false),
      beginDrag,
      endDrag,
      execute,
      containerRef: ref(container),
    });

    await controller.init();
    await startDnd(controller.manager, folderDragId('folder'));
    expect(beginDrag).toHaveBeenCalledOnce();

    await stopDnd(controller.manager);
    expect(endDrag).toHaveBeenCalledOnce();
    expect(execute).not.toHaveBeenCalled();
  });

  it('converts Bookmark drag event into pure placements without mutating state or reading DOM', async () => {
    const { container, wrappers } = createBookmarkPaneDom({
      groups: [
        { id: 'group-2', bookmarks: [] },
        { id: 'group-1', bookmarks: ['bookmark-1', 'bookmark-2'] },
      ],
    });
    const bookmarks = ref([
      {
        id: 'bookmark-1',
        name: 'One',
        url: '/one',
        searchRecordId: 'r1',
        groupId: 'group-1',
        order: 0,
      },
      {
        id: 'bookmark-2',
        name: 'Two',
        url: '/two',
        searchRecordId: 'r2',
        groupId: 'group-1',
        order: 1,
      },
    ]);
    const groups = ref([
      { id: 'group-2', name: 'Folder 2', order: 0 },
      { id: 'group-1', name: 'Folder 1', order: 1 },
    ]);
    const execute = vi.fn(async () => true);
    const listRenderKey = ref(0);
    const controller = createTrackedSortables({
      bookmarks,
      groups,
      listRenderKey,
      isDragging: ref(false),
      isOverTrash: ref(false),
      beginDrag: vi.fn(),
      endDrag: vi.fn(),
      execute,
      containerRef: ref(container),
    });

    await controller.init();
    const row1 = wrappers.get('group-1')!.querySelector('[data-id="bookmark-1"]') as HTMLElement;
    await startDnd(controller.manager, bookmarkDragId('bookmark-1'));
    // 模擬拖曳期間元素被搬進目標資料夾容器
    wrappers.get('group-2')!.appendChild(row1);
    setSortablePlacement(controller.manager, bookmarkDragId('bookmark-1'), {
      group: 'group-2',
      index: 0,
    });
    await stopDnd(controller.manager);

    await vi.waitFor(() =>
      expect(execute).toHaveBeenCalledWith({
        type: 'reorder-bookmarks',
        placements: [
          { id: 'bookmark-1', groupId: 'group-2', order: 0 },
          { id: 'bookmark-2', groupId: 'group-1', order: 1 },
        ],
      }),
    );
    expect(bookmarks.value[0].groupId).toBe('group-1');
    // 元素放回原資料夾原位，交給資料變更驅動 Vue 局部更新，不重建整棵樹
    expect(listRenderKey.value).toBe(0);
    expect(
      Array.from(wrappers.get('group-1')!.children).map((el) => el.getAttribute('data-id')),
    ).toEqual(['bookmark-1', 'bookmark-2']);
    expect(wrappers.get('group-2')!.children).toHaveLength(0);
  });

  it('converts a Bookmark trash drop into one delete intent without remounting the tree', async () => {
    const { container } = createBookmarkPaneDom({
      groups: [{ id: 'group-1', bookmarks: ['bookmark-1'] }],
    });

    const execute = vi.fn(async () => true);
    const initialBookmark = {
      id: 'bookmark-1',
      name: 'One',
      url: '/one',
      searchRecordId: 'r1',
      groupId: 'group-1',
      order: 0,
    };
    const bookmarks = ref([initialBookmark]);
    const listRenderKey = ref(0);

    const controller = createTrackedSortables({
      bookmarks,
      groups: ref([{ id: 'group-1', name: 'G1', order: 0 }]),
      listRenderKey,
      isDragging: ref(false),
      isOverTrash: ref(true),
      beginDrag: vi.fn(),
      endDrag: vi.fn(),
      execute,
      containerRef: ref(container),
    });

    await controller.init();
    await startDnd(controller.manager, bookmarkDragId('bookmark-1'));
    await stopDnd(controller.manager);

    await vi.waitFor(() =>
      expect(execute).toHaveBeenCalledWith({
        type: 'delete-bookmark',
        bookmarkId: 'bookmark-1',
      }),
    );
    expect(execute).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(controller.isReconciling.value).toBe(false));
    expect(listRenderKey.value).toBe(0);
    expect(bookmarks.value).toHaveLength(1);
    expect(bookmarks.value[0]).toStrictEqual(initialBookmark);
  });

  it('keeps the restored DOM without remounting when the delete intent fails', async () => {
    const { container, wrappers } = createBookmarkPaneDom({
      groups: [{ id: 'group-1', bookmarks: ['bookmark-rollback'] }],
    });

    const execute = vi.fn(async () => false);
    const listRenderKey = ref(0);
    const initialBookmark = {
      id: 'bookmark-rollback',
      name: 'Rollback Item',
      url: '/rb',
      searchRecordId: 'r-rb',
      groupId: 'group-1',
      order: 0,
    };
    const bookmarks = ref([initialBookmark]);

    const controller = createTrackedSortables({
      bookmarks,
      groups: ref([{ id: 'group-1', name: 'G1', order: 0 }]),
      listRenderKey,
      isDragging: ref(false),
      isOverTrash: ref(true),
      beginDrag: vi.fn(),
      endDrag: vi.fn(),
      execute,
      containerRef: ref(container),
    });

    await controller.init();
    await startDnd(controller.manager, bookmarkDragId('bookmark-rollback'));
    await stopDnd(controller.manager);

    await vi.waitFor(() => {
      expect(execute).toHaveBeenCalledTimes(1);
      expect(controller.isReconciling.value).toBe(false);
    });
    expect(listRenderKey.value).toBe(0);
    expect(wrappers.get('group-1')!.querySelectorAll('[data-id="bookmark-rollback"]')).toHaveLength(
      1,
    );
    expect(bookmarks.value).toHaveLength(1);
    expect(bookmarks.value[0]).toStrictEqual(initialBookmark);
  });

  it('disables only the droppable half of bookmarks reported far from the scroll viewport', async () => {
    const observers: Array<{
      callback: (entries: Array<{ target: Element; isIntersecting: boolean }>) => void;
      init?: { rootMargin?: string };
    }> = [];
    // dnd-kit 自己也會建立 IntersectionObserver；以 rootMargin 找出視窗追蹤用的那一個
    const windowObserver = () =>
      observers.filter((o) => o.init?.rootMargin === '600px 0px 600px 0px').at(-1)!;
    const originalIO = globalThis.IntersectionObserver;
    (globalThis as { IntersectionObserver: unknown }).IntersectionObserver = class {
      constructor(
        readonly callback: (entries: Array<{ target: Element; isIntersecting: boolean }>) => void,
        readonly init?: { rootMargin?: string },
      ) {
        observers.push(this);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    try {
      const { container, wrappers } = createBookmarkPaneDom({
        groups: [{ id: 'group-1', bookmarks: ['near', 'far'] }],
      });
      const controller = createTrackedSortables({
        bookmarks: ref([
          { id: 'near', name: 'N', url: '/n', searchRecordId: 'r1', groupId: 'group-1', order: 0 },
          { id: 'far', name: 'F', url: '/f', searchRecordId: 'r2', groupId: 'group-1', order: 1 },
        ]),
        groups: ref([{ id: 'group-1', name: 'G1', order: 0 }]),
        listRenderKey: ref(0),
        isDragging: ref(false),
        isOverTrash: ref(false),
        beginDrag: vi.fn(),
        endDrag: vi.fn(),
        execute: vi.fn(async () => true),
        containerRef: ref(container),
      });
      await controller.init();

      const { registry } = controller.manager;
      // 第一次回報前一律視為遠離：重建後立刻拖曳時不讓所有目標參與碰撞偵測
      expect(registry.droppables.get(bookmarkDragId('near'))?.disabled).toBe(true);
      expect(registry.droppables.get(bookmarkDragId('far'))?.disabled).toBe(true);

      const nearRow = wrappers.get('group-1')!.querySelector('[data-id="near"]')!;
      const farRow = wrappers.get('group-1')!.querySelector('[data-id="far"]')!;
      windowObserver().callback([
        { target: nearRow, isIntersecting: true },
        { target: farRow, isIntersecting: false },
      ]);

      expect(registry.droppables.get(bookmarkDragId('far'))?.disabled).toBe(true);
      expect(registry.draggables.get(bookmarkDragId('far'))?.disabled).toBe(false);
      expect(registry.droppables.get(bookmarkDragId('near'))?.disabled).toBe(false);

      // 拖曳來源即使離開視窗也保持可放置
      await startDnd(controller.manager, bookmarkDragId('far'));
      await controller.init();
      expect(registry.droppables.get(bookmarkDragId('far'))?.disabled).toBe(true);
      windowObserver().callback([{ target: farRow, isIntersecting: true }]);
      windowObserver().callback([{ target: farRow, isIntersecting: false }]);
      expect(registry.droppables.get(bookmarkDragId('far'))?.disabled).toBe(false);
      await stopDnd(controller.manager, { canceled: true });
    } finally {
      (globalThis as { IntersectionObserver: unknown }).IntersectionObserver = originalIO;
    }
  });

  it('blocks concurrent init() during active reconciling transaction', async () => {
    const { container, wrappers } = createBookmarkPaneDom({
      groups: [{ id: 'group-1', bookmarks: ['bm-1'] }],
    });

    let resolveExecute!: (val: boolean) => void;
    const execute = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveExecute = resolve;
        }),
    );
    const controller = createTrackedSortables({
      bookmarks: ref([
        { id: 'bm-1', name: 'One', url: '/1', searchRecordId: 'r1', groupId: 'group-1', order: 0 },
      ]),
      groups: ref([{ id: 'group-1', name: 'G1', order: 0 }]),
      listRenderKey: ref(0),
      isDragging: ref(false),
      isOverTrash: ref(true),
      beginDrag: vi.fn(),
      endDrag: vi.fn(),
      execute,
      containerRef: ref(container),
    });

    await controller.init();
    expect(registeredDraggableIds(controller.manager)).toEqual([
      folderDragId('group-1'),
      bookmarkDragId('bm-1'),
    ]);

    // Trigger drag drop to enter transaction (trash drop restores the row in place, no remount)
    await startDnd(controller.manager, bookmarkDragId('bm-1'));
    await stopDnd(controller.manager);
    await vi.waitFor(() => expect(controller.isReconciling.value).toBe(true));

    // 交易進行中 DOM 出現新列：並行的 init() 不可同步實體
    const lateRow = document.createElement('div');
    lateRow.className = 'bookmark-row-item';
    lateRow.setAttribute('data-id', 'bm-late');
    wrappers.get('group-1')!.appendChild(lateRow);
    await controller.init();
    expect(registeredDraggableIds(controller.manager)).not.toContain(bookmarkDragId('bm-late'));

    // Settle transaction
    resolveExecute(true);
    await vi.waitFor(() => expect(controller.isReconciling.value).toBe(false));

    // After transaction completes, init() runs once and syncs registrations
    expect(registeredDraggableIds(controller.manager)).toEqual([
      folderDragId('group-1'),
      bookmarkDragId('bm-1'),
      bookmarkDragId('bm-late'),
    ]);
  });

  it('configures unified AutoScroll contract scoping Scroller to .bookmark-accordion-list', async () => {
    const { container, accordion, folders, wrappers } = createBookmarkPaneDom({
      groups: [{ id: 'folder-1', bookmarks: ['bm-1'] }],
    });

    const controller = createTrackedSortables({
      bookmarks: ref([
        {
          id: 'bm-1',
          name: 'One',
          url: '/1',
          searchRecordId: 'r1',
          groupId: 'folder-1',
          order: 0,
        },
      ]),
      groups: ref([{ id: 'folder-1', name: 'Folder 1', order: 0 }]),
      listRenderKey: ref(0),
      isDragging: ref(false),
      isOverTrash: ref(false),
      beginDrag: vi.fn(),
      endDrag: vi.fn(),
      execute: vi.fn(async () => true),
      containerRef: ref(container),
    });

    await controller.init();

    const scroller = controller.manager.registry.plugins.get(Scroller);
    const autoScroller = controller.manager.registry.plugins.get(AutoScroller);
    expect(scroller).toBeDefined();
    expect(autoScroller).toBeDefined();

    expect(Array.from(scroller!.getScrollableElements() ?? [])).toEqual([accordion]);
  });

  describe('isDragEnabled lifecycle guard', () => {
    it('does not register DnD entities when isDragEnabled is false on init', async () => {
      const { container } = createBookmarkPaneDom({
        groups: [{ id: 'g-1', bookmarks: ['bm-1'] }],
      });

      const isDragEnabled = ref(false);
      const controller = createTrackedSortables({
        bookmarks: ref([]),
        groups: ref([{ id: 'g-1', name: 'G1', order: 0 }]),
        listRenderKey: ref(0),
        isDragging: ref(false),
        isOverTrash: ref(false),
        beginDrag: vi.fn(),
        endDrag: vi.fn(),
        execute: vi.fn(async () => true),
        isDragEnabled,
        containerRef: ref(container),
      });

      await controller.init();
      expect(registeredDraggableIds(controller.manager)).toEqual([]);
      expect(registeredDroppableIds(controller.manager)).toEqual([]);
    });

    it('destroys active DnD entities when isDragEnabled transitions true -> false and rebinds on true', async () => {
      const { container } = createBookmarkPaneDom({
        groups: [{ id: 'g-1', bookmarks: ['bm-1'] }],
      });

      const isDragEnabled = ref(true);
      const controller = createTrackedSortables({
        bookmarks: ref([]),
        groups: ref([{ id: 'g-1', name: 'G1', order: 0 }]),
        listRenderKey: ref(0),
        isDragging: ref(false),
        isOverTrash: ref(false),
        beginDrag: vi.fn(),
        endDrag: vi.fn(),
        execute: vi.fn(async () => true),
        isDragEnabled,
        containerRef: ref(container),
      });

      await controller.init();
      expect(registeredDraggableIds(controller.manager)).toEqual([
        folderDragId('g-1'),
        bookmarkDragId('bm-1'),
      ]);

      // Search active: isDragEnabled true -> false
      isDragEnabled.value = false;
      await nextTick();
      expect(registeredDraggableIds(controller.manager)).toEqual([]);
      expect(registeredDroppableIds(controller.manager)).toEqual([]);

      // Calling init while disabled must not re-register
      await controller.init();
      expect(registeredDraggableIds(controller.manager)).toEqual([]);

      // Search cleared: isDragEnabled false -> true
      isDragEnabled.value = true;
      await controller.init();
      expect(registeredDraggableIds(controller.manager)).toEqual([
        folderDragId('g-1'),
        bookmarkDragId('bm-1'),
      ]);
    });

    it('incrementally preserves unaffected folder droppables when a single folder collapses or expands', async () => {
      const { container, folders, wrappers } = createBookmarkPaneDom({
        groups: [{ id: 'group-1' }, { id: 'group-2' }, { id: 'group-3' }],
      });
      const wrapper2 = wrappers.get('group-2')!;
      const wrapper3 = wrappers.get('group-3')!;
      const folder3 = folders.get('group-3')!;
      // Start with folder 3 collapsed (wrapper3 removed from DOM)
      wrapper3.remove();

      const controller = createTrackedSortables({
        bookmarks: ref([]),
        groups: ref([
          { id: 'group-1', name: 'G1', order: 0 },
          { id: 'group-2', name: 'G2', order: 1 },
          { id: 'group-3', name: 'G3', order: 2 },
        ]),
        listRenderKey: ref(0),
        isDragging: ref(false),
        isOverTrash: ref(false),
        beginDrag: vi.fn(),
        endDrag: vi.fn(),
        execute: vi.fn(async () => true),
        containerRef: ref(container),
      });

      // 1. Initial mount of folder 1 and 2
      await controller.init();
      const origWrapper1 = controller.manager.registry.droppables.get(wrapperDropId('group-1'));
      expect(origWrapper1).toBeDefined();
      expect(controller.manager.registry.droppables.get(wrapperDropId('group-2'))).toBeDefined();
      expect(controller.manager.registry.droppables.get(wrapperDropId('group-3'))).toBeUndefined();

      // 2. Folder 2 is collapsed: wrapper2 removed from DOM
      wrapper2.remove();
      await controller.init();

      // wrapper1 is preserved untouched (same entity instance)
      expect(controller.manager.registry.droppables.get(wrapperDropId('group-1'))).toBe(
        origWrapper1,
      );
      // wrapper2 is pruned
      expect(controller.manager.registry.droppables.get(wrapperDropId('group-2'))).toBeUndefined();

      // 3. Folder 3 is expanded: wrapper3 re-inserted into folder3
      folder3.appendChild(wrapper3);
      await controller.init();

      // wrapper1 is still preserved!
      expect(controller.manager.registry.droppables.get(wrapperDropId('group-1'))).toBe(
        origWrapper1,
      );
      // wrapper3 is now registered!
      expect(controller.manager.registry.droppables.get(wrapperDropId('group-3'))).toBeDefined();
    });
  });

  describe('Reactive workspace sync & drag deferral', () => {
    it('syncs sortables reactively when workspace finishes loading and when folders collapse/expand', async () => {
      const { container, folders, wrappers } = createBookmarkPaneDom({
        groups: [{ id: 'g1' }, { id: 'g2' }],
      });
      const folder2 = folders.get('g2')!;
      const wrapper2 = wrappers.get('g2')!;

      const isDragging = ref(false);
      const model = createFakeBookmarkModel({
        groups: [
          { id: 'g1', name: 'Folder 1', order: 0 },
          { id: 'g2', name: 'Folder 2', order: 1 },
        ],
      });
      const workspace = createTrackedWorkspace({
        version: 'poe1',
        model,
        isDragging,
      });

      const controller = createTrackedSortables({
        bookmarks: workspace.tree.bookmarks,
        groups: workspace.tree.groups,
        listRenderKey: ref(0),
        isDragging,
        isOverTrash: ref(false),
        beginDrag: vi.fn(),
        endDrag: vi.fn(),
        execute: workspace.execute,
        isDragEnabled: workspace.tree.isBookmarkDragEnabled,
        collapsedGroupIds: workspace.tree.collapsedGroupIds,
        transientExpandedFolderIds: workspace.tree.transientExpandedFolderIds,
        syncSource: workspace.tree.sortableKey,
        isLoading: workspace.tree.isLoading,
        containerRef: ref(container),
      });

      // Before start(), workspace is still loading so entities must not initialize
      expect(registeredDroppableIds(controller.manager)).toEqual([]);

      // Starting workspace flips isLoading true -> false, triggering reactive sync
      await workspace.start();
      await flushDndTicks();
      const origWrapper1 = controller.manager.registry.droppables.get(wrapperDropId('g1'));
      expect(origWrapper1).toBeDefined();
      expect(controller.manager.registry.droppables.get(wrapperDropId('g2'))).toBeDefined();

      // Collapsing g2 reactively prunes wrapper2 without any imperative init() call
      wrapper2.remove();
      await workspace.tree.toggleGroupCollapse('g2');
      await flushDndTicks();
      expect(controller.manager.registry.droppables.get(wrapperDropId('g2'))).toBeUndefined();
      expect(controller.manager.registry.droppables.get(wrapperDropId('g1'))).toBe(origWrapper1);

      // Expanding g2 reactively binds wrapper2 without any imperative init() call
      folder2.appendChild(wrapper2);
      await workspace.tree.toggleGroupCollapse('g2');
      await flushDndTicks();
      expect(controller.manager.registry.droppables.get(wrapperDropId('g2'))).toBeDefined();
      expect(controller.manager.registry.droppables.get(wrapperDropId('g1'))).toBe(origWrapper1);
    });

    it('defers sortable rebuild while a drag is active and flushes once drag ends', async () => {
      const { container, wrappers } = createBookmarkPaneDom({
        groups: [{ id: 'g1' }, { id: 'g2' }],
      });
      const wrapper2 = wrappers.get('g2')!;

      const isDragging = ref(false);
      const model = createFakeBookmarkModel({
        groups: [
          { id: 'g1', name: 'Folder 1', order: 0 },
          { id: 'g2', name: 'Folder 2', order: 1 },
        ],
      });
      const workspace = createTrackedWorkspace({
        version: 'poe1',
        model,
        isDragging,
      });

      const controller = createTrackedSortables({
        bookmarks: workspace.tree.bookmarks,
        groups: workspace.tree.groups,
        listRenderKey: ref(0),
        isDragging,
        isOverTrash: ref(false),
        beginDrag: vi.fn(),
        endDrag: vi.fn(),
        execute: workspace.execute,
        isDragEnabled: workspace.tree.isBookmarkDragEnabled,
        collapsedGroupIds: workspace.tree.collapsedGroupIds,
        transientExpandedFolderIds: workspace.tree.transientExpandedFolderIds,
        syncSource: workspace.tree.sortableKey,
        isLoading: workspace.tree.isLoading,
        containerRef: ref(container),
      });

      await workspace.start();
      await flushDndTicks();
      const origWrapper1 = controller.manager.registry.droppables.get(wrapperDropId('g1'));
      const origWrapper2 = controller.manager.registry.droppables.get(wrapperDropId('g2'));
      expect(origWrapper1).toBeDefined();
      expect(origWrapper2).toBeDefined();

      // Begin drag and collapse g2 during active drag
      isDragging.value = true;
      wrapper2.remove();
      await workspace.tree.toggleGroupCollapse('g2');
      await flushDndTicks();

      // Must NOT destroy or rebuild while drag is active
      expect(controller.manager.registry.droppables.get(wrapperDropId('g1'))).toBe(origWrapper1);
      expect(controller.manager.registry.droppables.get(wrapperDropId('g2'))).toBe(origWrapper2);

      // Once drag ends, the deferred rebuild runs and prunes wrapper2
      isDragging.value = false;
      await flushDndTicks();
      expect(controller.manager.registry.droppables.get(wrapperDropId('g2'))).toBeUndefined();
      expect(controller.manager.registry.droppables.get(wrapperDropId('g1'))).toBe(origWrapper1);
    });

    it('disposes automatically on effectScope stop and cancels pending drop timers', async () => {
      vi.useFakeTimers();
      try {
        const { container } = createBookmarkPaneDom({
          groups: [{ id: 'g1', bookmarks: ['b1'] }],
        });
        const containerRef = ref<HTMLElement | null>(container);
        const execute = vi.fn(async () => true);

        const scope = effectScope();
        let controller!: ReturnType<typeof useBookmarkSortables>;
        scope.run(() => {
          controller = useBookmarkSortables({
            bookmarks: ref([
              {
                id: 'b1',
                groupId: 'g1',
                name: 'B1',
                url: 'https://example.com/1',
                order: 0,
                searchRecordId: 'sr-1',
              },
            ]),
            groups: ref([{ id: 'g1', name: 'G1', order: 0 }]),
            listRenderKey: ref(0),
            isDragging: ref(false),
            isOverTrash: ref(true),
            beginDrag: vi.fn(),
            endDrag: vi.fn(),
            execute,
            containerRef,
          });
        });

        await controller.init();
        expect(registeredDraggableIds(controller.manager)).toEqual([
          folderDragId('g1'),
          bookmarkDragId('b1'),
        ]);

        // Start & stop drag (schedules setTimeout(0) drop work), then stop scope before timer fires
        const source = controller.manager.registry.draggables.get(bookmarkDragId('b1'))!;
        controller.manager.actions.start({ source, coordinates: { x: 50, y: 100 } });
        controller.manager.actions.stop({ canceled: false });
        scope.stop();

        expect(registeredDraggableIds(controller.manager)).toEqual([]);
        expect(registeredDroppableIds(controller.manager)).toEqual([]);

        vi.runAllTimers();
        await nextTick();
        expect(execute).not.toHaveBeenCalled();

        // Further init calls after dispose are ignored
        await controller.init();
        expect(registeredDraggableIds(controller.manager)).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('never falls back to document when containerRef is supplied and becomes null', async () => {
      createBookmarkPaneDom({ groups: [{ id: 'g1', bookmarks: ['bm-1'] }] });

      const containerRef = ref<HTMLElement | null>(null);
      const controller = createTrackedSortables({
        bookmarks: ref([]),
        groups: ref([{ id: 'g1', name: 'G1', order: 0 }]),
        listRenderKey: ref(0),
        isDragging: ref(false),
        isOverTrash: ref(false),
        beginDrag: vi.fn(),
        endDrag: vi.fn(),
        execute: vi.fn(async () => true),
        containerRef,
      });

      await controller.init();
      expect(registeredDraggableIds(controller.manager)).toEqual([]);
      expect(registeredDroppableIds(controller.manager)).toEqual([]);
    });
  });
});

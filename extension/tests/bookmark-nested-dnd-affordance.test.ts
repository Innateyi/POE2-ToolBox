// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

import { isSortable } from '@dnd-kit/dom/sortable';

import { resolveTreeIndentationWidth } from '@/components/sidebar/composables/bookmark-drag-geometry';
import { folderDragId } from '@/components/sidebar/composables/bookmark-drag-registry';
import { useBookmarkSortables } from '@/components/sidebar/composables/useBookmarkSortables';
import { ref } from 'vue';

import { moveDnd, startDnd, stopDnd } from './helpers/dnd-kit-test-driver';

describe('Bookmark Nested DnD: indentation, subtree footprint & drop affordance', () => {
  it('23. dragging-subtree-origin class is applied to dragged item on start and removed on end without collapsing body', async () => {
    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    document.body.appendChild(container);

    const draggedFolderEl = document.createElement('div');
    draggedFolderEl.className = 'group-container';
    draggedFolderEl.setAttribute('data-group-id', 'folder-dragged');
    const bodyEl = document.createElement('div');
    bodyEl.className = 'group-body';
    draggedFolderEl.appendChild(bodyEl);
    container.appendChild(draggedFolderEl);

    const sortables = useBookmarkSortables({
      bookmarks: ref([]),
      groups: ref([{ id: 'folder-dragged', name: 'Dragged', order: 0 }]),
      listRenderKey: ref(0),
      isDragging: ref(false),
      isOverTrash: ref(false),
      beginDrag: vi.fn(),
      endDrag: vi.fn(),
      execute: vi.fn(),
      containerRef: ref(container),
    } as any);

    await sortables.init();

    expect(draggedFolderEl.classList.contains('dragging-subtree-origin')).toBe(false);
    expect(draggedFolderEl.classList.contains('dragging-parent-collapsed')).toBe(false);

    await startDnd(sortables.manager, folderDragId('folder-dragged'));
    expect(draggedFolderEl.classList.contains('dragging-subtree-origin')).toBe(true);
    expect(draggedFolderEl.classList.contains('dragging-parent-collapsed')).toBe(false);
    // Body is NOT hidden
    expect(bodyEl.style.display).not.toBe('none');

    await stopDnd(sortables.manager);
    expect(draggedFolderEl.classList.contains('dragging-subtree-origin')).toBe(false);

    sortables.dispose();
    container.remove();
  });

  it('24. resolveTreeIndentationWidth uses rendered left difference when flat parent/child sibling DOM exists', () => {
    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    document.body.appendChild(container);

    const parentFolderEl = document.createElement('div');
    parentFolderEl.className = 'group-container';
    parentFolderEl.setAttribute('data-group-id', 'parent-1');
    parentFolderEl.setAttribute('data-depth', '0');

    const childFolderEl = document.createElement('div');
    childFolderEl.className = 'group-container';
    childFolderEl.setAttribute('data-group-id', 'child-1');
    childFolderEl.setAttribute('data-depth', '1');

    container.appendChild(parentFolderEl);
    container.appendChild(childFolderEl);

    parentFolderEl.getBoundingClientRect = () =>
      ({ left: 10, top: 0, right: 300, bottom: 200, width: 290, height: 200, x: 10, y: 0 }) as any;
    childFolderEl.getBoundingClientRect = () =>
      ({ left: 34, top: 40, right: 300, bottom: 100, width: 266, height: 60, x: 34, y: 40 }) as any;

    const width = resolveTreeIndentationWidth(container);
    // 34 - 10 = 24px
    expect(width).toBe(24);

    container.remove();
  });

  it('24b. resolveTreeIndentationWidth ignores the floating dragged chip that paints beside the pointer', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const make = (id: string, depth: number, left: number, dragging = false) => {
      const el = document.createElement('div');
      el.className = 'group-container';
      el.setAttribute('data-group-id', id);
      el.setAttribute('data-depth', String(depth));
      if (dragging) el.setAttribute('data-dnd-dragging', '');
      el.getBoundingClientRect = () =>
        ({
          left,
          top: 0,
          right: 300,
          bottom: 40,
          width: 300 - left,
          height: 40,
          x: left,
          y: 0,
        }) as any;
      container.appendChild(el);
    };
    // 被拖曳的是第一個根資料夾：浮動小卡畫在指標右方（left 180）
    make('dragged-root', 0, 180, true);
    make('root-2', 0, 12);
    make('child', 1, 20);

    expect(resolveTreeIndentationWidth(container)).toBe(8);

    container.remove();
  });

  it('25. resolveTreeIndentationWidth resolves the nesting step (--pxd-space-lg, same as getFolderNestIndent) from runtime tokens when only root folders exist', () => {
    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    container.style.setProperty('--pxd-space-lg', '12px');
    container.style.setProperty('--pxd-space-md', '8px');
    document.body.appendChild(container);

    const rootFolderEl = document.createElement('div');
    rootFolderEl.className = 'group-container';
    rootFolderEl.setAttribute('data-group-id', 'root-1');
    rootFolderEl.setAttribute('data-depth', '0');

    const rootBody = document.createElement('div');
    rootBody.className = 'group-body';
    rootFolderEl.appendChild(rootBody);
    container.appendChild(rootFolderEl);

    // .folder-children-list 不存在於 DOM 中
    expect(container.querySelector('.folder-children-list')).toBeNull();

    const width = resolveTreeIndentationWidth(container);
    // 子資料夾每層內縮 --pxd-space-lg（見 bookmark-folder-depth.ts）
    expect(width).toBe(12);

    container.remove();
  });

  it('26. resolveTreeIndentationWidth matches UI nesting step under different runtime scale and density tokens', () => {
    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    document.body.appendChild(container);

    // 1. 預設基準 (Scale 1.0, --pxd-space-lg = 12px)
    container.style.setProperty('--pxd-space-lg', '12px');
    container.style.setProperty('--pxd-space-md', '8px');
    expect(resolveTreeIndentationWidth(container)).toBe(12);

    // 2. 放大 Scale (例如 Scale 1.2, 14.4px)：不四捨五入
    container.style.setProperty('--pxd-space-lg', '14.4px');
    container.style.setProperty('--pxd-space-md', '9.6px');
    expect(resolveTreeIndentationWidth(container)).toBe(14.4);

    // 3. 即使只有 root folders，Scale 1.2 下依然正確取得 14.4px
    const rootFolderEl = document.createElement('div');
    rootFolderEl.className = 'group-container';
    rootFolderEl.setAttribute('data-depth', '0');
    container.appendChild(rootFolderEl);

    expect(resolveTreeIndentationWidth(container)).toBe(14.4);

    container.remove();
  });

  it('27. Folder Draggable disables realtime DOM sorting, preserves sibling DOM order while pointer moves across multiple folders, and executes move-folder on drop', async () => {
    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    document.body.appendChild(container);

    const makeFolder = (id: string, top: number) => {
      const folderEl = document.createElement('div');
      folderEl.className = 'group-container';
      folderEl.setAttribute('data-group-id', id);
      folderEl.setAttribute('data-depth', '0');

      const header = document.createElement('div');
      header.className = 'group-header-row';
      header.getBoundingClientRect = () =>
        ({
          top,
          height: 40,
          bottom: top + 40,
          left: 0,
          right: 200,
          width: 200,
          x: 0,
          y: top,
          toJSON: () => {},
        }) as any;
      folderEl.appendChild(header);
      return { folderEl, header };
    };

    const fA = makeFolder('f-a', 100);
    const fB = makeFolder('f-b', 150);
    const fC = makeFolder('f-c', 200);

    container.appendChild(fA.folderEl);
    container.appendChild(fB.folderEl);
    container.appendChild(fC.folderEl);

    let hitElement: Element | null = null;
    const customElementFromPoint = vi.fn(() => hitElement);

    const execute = vi.fn(async () => true);
    const groups = ref([
      { id: 'f-a', name: 'Folder A', order: 0 },
      { id: 'f-b', name: 'Folder B', order: 1 },
      { id: 'f-c', name: 'Folder C', order: 2 },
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
      elementFromPoint: customElementFromPoint,
    } as any);

    await sortables.init();

    // 1. Folder entities are plain Draggables (not Sortables), so realtime DOM reordering is disabled
    const folderCDraggable = sortables.manager.registry.draggables.get(folderDragId('f-c'));
    expect(folderCDraggable).toBeDefined();
    expect(isSortable(folderCDraggable ?? null)).toBe(false);

    // Initial DOM order check: A -> B -> C
    const getDomOrder = () =>
      Array.from(container.children)
        .filter((el) => !el.hasAttribute('data-dnd-placeholder'))
        .map((el) => el.getAttribute('data-group-id'));
    expect(getDomOrder()).toEqual(['f-a', 'f-b', 'f-c']);

    // 2. Start drag on Folder C
    await startDnd(sortables.manager, folderDragId('f-c'), { x: 50, y: 220 });

    // 3. Move pointer over Folder A header
    hitElement = fA.header;
    moveDnd(sortables.manager, { x: 50, y: 110 }); // ratio = 0.25 (before A)

    // DOM order must remain completely static: no DOM swaps during drag!
    expect(getDomOrder()).toEqual(['f-a', 'f-b', 'f-c']);
    expect(fA.header.classList.contains('drop-indicator-before')).toBe(true);

    // 4. Move pointer over Folder B header
    hitElement = fB.header;
    moveDnd(sortables.manager, { x: 50, y: 180 }); // ratio = 0.75 (after B)

    // DOM order still completely static!
    expect(getDomOrder()).toEqual(['f-a', 'f-b', 'f-c']);
    expect(fA.header.classList.contains('drop-indicator-before')).toBe(false);
    expect(fB.header.classList.contains('drop-indicator-after')).toBe(true);

    // 5. Move pointer to Folder B inside surface (clientY: 170) -> inside B
    moveDnd(sortables.manager, { x: 50, y: 170 });
    expect(getDomOrder()).toEqual(['f-a', 'f-b', 'f-c']);
    expect(fB.header.classList.contains('drop-indicator-inside')).toBe(true);
    expect(fB.folderEl.classList.contains('drop-indicator-inside')).toBe(true);

    // 6. Drop: execute single atomic move-folder based on finalDropIntent
    await stopDnd(sortables.manager);

    await vi.waitFor(() => {
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'move-folder',
          folderId: 'f-c',
          dropIntent: expect.objectContaining({
            targetFolderId: 'f-b',
          }),
        }),
      );
    });

    // Indicators cleaned up
    expect(fB.header.classList.contains('drop-indicator-after')).toBe(false);

    sortables.dispose();
    container.remove();
  });

  it('28. Folder drag cancellation or invalid target does not execute mutation and preserves canonical order', async () => {
    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    document.body.appendChild(container);

    const folderA = document.createElement('div');
    folderA.className = 'group-container';
    folderA.setAttribute('data-group-id', 'f-a');
    container.appendChild(folderA);

    const execute = vi.fn(async () => true);
    const groups = ref([{ id: 'f-a', name: 'Folder A', order: 0 }]);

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
      elementFromPoint: () => null, // No target element hit
    } as any);

    await sortables.init();

    await startDnd(sortables.manager, folderDragId('f-a'), { x: 50, y: 50 });

    // Move pointer outside any folder header
    moveDnd(sortables.manager, { x: 0, y: 0 });

    // Drop
    await stopDnd(sortables.manager);

    await new Promise((r) => setTimeout(r, 20));

    // Zero mutations executed on cancel / invalid target
    expect(execute).not.toHaveBeenCalled();

    sortables.dispose();
    container.remove();
  });

  it('29. Parent subtree drag marks descendants via dragging-subtree-descendant preserving layout footprint without display:none, and restores upon drop', async () => {
    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    document.body.appendChild(container);

    const makeRow = (id: string, depth = 0) => {
      const el = document.createElement('div');
      el.className = 'group-container';
      el.setAttribute('data-group-id', id);
      el.setAttribute('data-depth', String(depth));
      const header = document.createElement('div');
      header.className = 'group-header-row';
      header.getBoundingClientRect = () =>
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
      el.appendChild(header);
      return { el, header };
    };

    const parentP = makeRow('f-p', 0);
    const childP1 = makeRow('f-p1', 1);
    const siblingS = makeRow('f-s', 0);

    container.appendChild(parentP.el);
    container.appendChild(childP1.el);
    container.appendChild(siblingS.el);

    const execute = vi.fn(async () => true);
    const groups = ref([
      { id: 'f-p', name: 'Parent', order: 0 },
      { id: 'f-p1', name: 'Child 1', order: 0, parentId: 'f-p' },
      { id: 'f-s', name: 'Sibling S', order: 1 },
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

    // Start drag on Parent P
    await startDnd(sortables.manager, folderDragId('f-p'), { x: 50, y: 120 });

    // Parent has subtree origin class
    expect(parentP.el.classList.contains('dragging-subtree-origin')).toBe(true);
    expect(parentP.el.classList.contains('dragging-parent-collapsed')).toBe(false);

    // Descendant P1 has descendant visual class and retains layout footprint (NOT display:none)
    expect(childP1.el.classList.contains('dragging-subtree-descendant')).toBe(true);
    expect(childP1.el.classList.contains('dragging-descendant-hidden')).toBe(false);
    expect(childP1.el.style.display).not.toBe('none');

    // Sibling S is NOT marked and does not change DOM position
    expect(siblingS.el.classList.contains('dragging-subtree-descendant')).toBe(false);
    expect(
      Array.from(container.children)
        .filter((el) => !el.hasAttribute('data-dnd-placeholder'))
        .map((c) => c.getAttribute('data-group-id')),
    ).toEqual(['f-p', 'f-p1', 'f-s']);

    // Drop
    await stopDnd(sortables.manager);

    // Transient classes restored on drop
    expect(parentP.el.classList.contains('dragging-subtree-origin')).toBe(false);
    expect(childP1.el.classList.contains('dragging-subtree-descendant')).toBe(false);

    sortables.dispose();
    container.remove();
  });

  it('30. Folder drop affordance: before (top edge), inside (center / direct-bookmark body), after (bottom edge), and reject self/descendant', async () => {
    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    document.body.appendChild(container);

    const makeFolder = (id: string, top: number, height = 40, depth = 0) => {
      const folderEl = document.createElement('div');
      folderEl.className = 'group-container';
      folderEl.setAttribute('data-group-id', id);
      folderEl.setAttribute('data-depth', String(depth));
      folderEl.getBoundingClientRect = () =>
        ({
          top,
          height,
          bottom: top + height,
          left: 0,
          right: 200,
          width: 200,
          x: 0,
          y: top,
        }) as any;

      const header = document.createElement('div');
      header.className = 'group-header-row';
      header.getBoundingClientRect = () =>
        ({
          top,
          height: 40,
          bottom: top + 40,
          left: 0,
          right: 200,
          width: 200,
          x: 0,
          y: top,
        }) as any;
      folderEl.appendChild(header);

      const body = document.createElement('div');
      body.className = 'group-body';
      const bm = document.createElement('div');
      bm.className = 'bookmark-row-item';
      body.appendChild(bm);
      folderEl.appendChild(body);

      return { folderEl, header, body, bm };
    };

    // Expanded Folder A (top: 100, height: 120 [header 40 + body 80], bottom: 220)
    const fA = makeFolder('f-a', 100, 120, 0);
    // Collapsed Folder B (top: 230, height: 40, bottom: 270)
    const fB = makeFolder('f-b', 230, 40, 0);
    // Dragged Folder C (top: 280, height: 40, bottom: 320)
    const fC = makeFolder('f-c', 280, 40, 0);
    // Descendant of C (f-c1)
    const fC1 = makeFolder('f-c1', 330, 40, 1);

    container.appendChild(fA.folderEl);
    container.appendChild(fB.folderEl);
    container.appendChild(fC.folderEl);
    container.appendChild(fC1.folderEl);

    let hitElement: Element | null = null;
    const execute = vi.fn(async () => true);
    const groups = ref([
      { id: 'f-a', name: 'Folder A', order: 0 },
      { id: 'f-b', name: 'Folder B', order: 1 },
      { id: 'f-c', name: 'Folder C', order: 2 },
      { id: 'f-c1', name: 'Child of C', order: 0, parentId: 'f-c' },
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
      elementFromPoint: () => hitElement,
    } as any);

    await sortables.init();

    // Start drag on Folder C
    await startDnd(sortables.manager, folderDragId('f-c'), { x: 50, y: 300 });

    // 1. Top edge of Expanded Folder A: y = 105 (within 10px of top 100) -> before
    hitElement = fA.header;
    moveDnd(sortables.manager, { x: 50, y: 105 });
    expect(fA.header.classList.contains('drop-indicator-before')).toBe(true);
    expect(fA.folderEl.classList.contains('drop-indicator-before')).toBe(true);

    // 2. Direct-bookmark body of Expanded Folder A: pointer on bm element at y = 160 -> inside
    hitElement = fA.bm;
    moveDnd(sortables.manager, { x: 50, y: 160 });
    expect(fA.header.classList.contains('drop-indicator-before')).toBe(false);
    expect(fA.header.classList.contains('drop-indicator-inside')).toBe(true);
    expect(fA.folderEl.classList.contains('drop-indicator-inside')).toBe(true);

    // 3. Bottom edge of Expanded Folder A: y = 215 (within 10px of bottom 220) -> after
    hitElement = fA.body;
    moveDnd(sortables.manager, { x: 50, y: 215 });
    expect(fA.header.classList.contains('drop-indicator-inside')).toBe(false);
    expect(fA.header.classList.contains('drop-indicator-after')).toBe(true);
    expect(fA.folderEl.classList.contains('drop-indicator-after')).toBe(true);

    // 4. Center of Collapsed Folder B: y = 250 (middle of 230~270) -> inside
    hitElement = fB.header;
    moveDnd(sortables.manager, { x: 50, y: 250 });
    expect(fA.folderEl.classList.contains('drop-indicator-after')).toBe(false);
    expect(fB.header.classList.contains('drop-indicator-inside')).toBe(true);
    expect(fB.folderEl.classList.contains('drop-indicator-inside')).toBe(true);

    // 5. Dragged folder self (fC): hovering over self clears indicator and rejects
    hitElement = fC.header;
    moveDnd(sortables.manager, { x: 50, y: 300 });
    expect(fB.header.classList.contains('drop-indicator-inside')).toBe(false);
    expect(fB.folderEl.classList.contains('drop-indicator-inside')).toBe(false);
    expect(fC.header.classList.contains('drop-indicator-inside')).toBe(false);

    // 6. Descendant of dragged folder (fC1): hovering over descendant clears indicator and rejects
    hitElement = fC1.header;
    moveDnd(sortables.manager, { x: 50, y: 340 });
    expect(fC1.header.classList.contains('drop-indicator-inside')).toBe(false);
    expect(fC1.folderEl.classList.contains('drop-indicator-inside')).toBe(false);

    // Drop while on invalid target -> 0 mutations
    await stopDnd(sortables.manager);
    expect(execute).not.toHaveBeenCalled();

    sortables.dispose();
    container.remove();
  });
});

// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { readBookmarkNodeSource } from './helpers/bookmark-node-source';

import { resolveFolderRowGap } from '@/components/sidebar/composables/bookmark-drag-geometry';
import { folderDragId } from '@/components/sidebar/composables/bookmark-drag-registry';
import { useBookmarkSortables } from '@/components/sidebar/composables/useBookmarkSortables';
import { ref } from 'vue';

import { moveDnd, startDnd, stopDnd } from './helpers/dnd-kit-test-driver';

describe('Bookmark Nested DnD: insertion slot geometry & trash deletion', () => {
  it('37. Bookmark Folder DnD projected insertion slot & gap geometry regression', async () => {
    const nodeSource = readBookmarkNodeSource();

    // 1. Single visual owner audit: .group-container owns before/after pseudo-elements, header pseudo-elements removed
    expect(nodeSource).toContain('.group-container.drop-indicator-before::before');
    expect(nodeSource).toContain('.group-container.drop-indicator-after::after');
    expect(nodeSource).not.toContain('.group-header-row.drop-indicator-before::before');
    expect(nodeSource).not.toContain('.group-header-row.drop-indicator-after::before');
    expect(nodeSource).toContain('top: var(--drop-indicator-offset-y, 0px)');
    expect(nodeSource).toContain('bottom: var(--drop-indicator-offset-y, 0px)');
    expect(nodeSource).toContain('transform: translateY(-50%)');
    expect(nodeSource).toContain('transform: translateY(50%)');

    // Inside highlight contract is preserved
    expect(nodeSource).toContain('.group-container.drop-indicator-inside');
    expect(nodeSource).toContain('.group-header-row.drop-indicator-inside');

    // 2. Setup DOM tree with:
    // - Parent A (p-a, depth 0, top: 0, bottom: 40)
    //   - Child A1 (c-a1, depth 1, top: 48, bottom: 88)
    //   - Child A2 (c-a2, depth 1, top: 96, bottom: 136)
    // - Parent B (p-b, depth 0, top: 144, bottom: 184)
    // - Dragged Folder X (f-x, depth 0, top: 192, bottom: 232)
    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    document.body.appendChild(container);

    const makeFolderNode = (id: string, top: number, bottom: number, depth: number) => {
      const folderEl = document.createElement('div');
      folderEl.className = 'group-container';
      folderEl.setAttribute('data-group-id', id);
      folderEl.setAttribute('data-depth', String(depth));

      const header = document.createElement('div');
      header.className = 'group-header-row';
      const handle = document.createElement('button');
      handle.className = 'folder-drag-handle';
      header.appendChild(handle);
      folderEl.appendChild(header);

      folderEl.getBoundingClientRect = () => ({
        top,
        bottom,
        height: bottom - top,
        left: depth * 20,
        right: 300,
        width: 300 - depth * 20,
        x: depth * 20,
        y: top,
        toJSON: () => {},
      });
      header.getBoundingClientRect = () => ({
        top,
        bottom: top + 36,
        height: 36,
        left: depth * 20,
        right: 300,
        width: 300 - depth * 20,
        x: depth * 20,
        y: top,
        toJSON: () => {},
      });

      return { folderEl, header };
    };

    const pA = makeFolderNode('p-a', 0, 40, 0);
    const cA1 = makeFolderNode('c-a1', 48, 88, 1);
    const cA2 = makeFolderNode('c-a2', 96, 136, 1);
    const pB = makeFolderNode('p-b', 144, 184, 0);
    const fX = makeFolderNode('f-x', 192, 232, 0);

    container.appendChild(pA.folderEl);
    container.appendChild(cA1.folderEl);
    container.appendChild(cA2.folderEl);
    container.appendChild(pB.folderEl);
    container.appendChild(fX.folderEl);

    const groups = ref([
      { id: 'p-a', name: 'Parent A', order: 0 },
      { id: 'c-a1', name: 'Child A1', order: 0, parentId: 'p-a' },
      { id: 'c-a2', name: 'Child A2', order: 1, parentId: 'p-a' },
      { id: 'p-b', name: 'Parent B', order: 1 },
      { id: 'f-x', name: 'Folder X', order: 2 },
    ]);

    let hitElement: Element | null = null;
    const execute = vi.fn(async () => true);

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
      collapsedGroupIds: ref(new Set<string>()),
    } as any);

    await sortables.init();

    // Start drag on fX (startX = 100)
    await startDnd(sortables.manager, folderDragId('f-x'), { x: 100, y: 210 });

    // 2. Test: 展開的 p-a 下緣緊接著第一個子資料夾：插入線畫在指標所在處（cA1 之前），
    //    不跳到子樹結尾 cA2 的底部
    hitElement = pA.folderEl;
    moveDnd(sortables.manager, { x: 100, y: 38 });

    expect(pA.folderEl.classList.contains('drop-indicator-after')).toBe(false);
    expect(cA2.folderEl.classList.contains('drop-indicator-after')).toBe(false);
    expect(cA1.folderEl.classList.contains('drop-indicator-before')).toBe(true);
    expect(cA1.folderEl.style.getPropertyValue('--drop-indicator-indent')).toBe('0px');
    expect(cA1.folderEl.style.getPropertyValue('--drop-indicator-offset-y')).toBe('-4px');

    // 3. Test: Sibling gap centering (after cA2 vs before pB)
    hitElement = cA2.folderEl;
    moveDnd(sortables.manager, { x: 100, y: 134 });
    expect(cA1.folderEl.classList.contains('drop-indicator-before')).toBe(false);
    expect(cA2.folderEl.classList.contains('drop-indicator-after')).toBe(true);
    expect(cA2.folderEl.style.getPropertyValue('--drop-indicator-indent')).toBe('0px');
    expect(cA2.folderEl.style.getPropertyValue('--drop-indicator-offset-y')).toBe('-4px');

    // 3b. pB 上緣（clientY = 146）是 cA2（第 1 層）與 pB（第 0 層）的交界：層級由水平位置決定。
    //     指標在右側 → 最內層（cA2 之後）；移到最左一格 → 根層（p-a 之後，插入線同處、負縮排一層）
    hitElement = pB.folderEl;
    moveDnd(sortables.manager, { x: 100, y: 146 });
    expect(pB.folderEl.classList.contains('drop-indicator-before')).toBe(false);
    expect(cA2.folderEl.classList.contains('drop-indicator-after')).toBe(true);
    expect(cA2.folderEl.style.getPropertyValue('--drop-indicator-indent')).toBe('0px');
    moveDnd(sortables.manager, { x: 5, y: 146 });
    expect(cA2.folderEl.classList.contains('drop-indicator-after')).toBe(true);
    expect(cA2.folderEl.style.getPropertyValue('--drop-indicator-indent')).toBe('-20px');
    expect(cA2.folderEl.style.getPropertyValue('--drop-indicator-offset-y')).toBe('-4px');

    // 4. Test: Before first folder outward half-gap placement
    hitElement = pA.folderEl;
    moveDnd(sortables.manager, { x: 100, y: 2 });
    expect(pA.folderEl.classList.contains('drop-indicator-before')).toBe(true);
    expect(pA.folderEl.style.getPropertyValue('--drop-indicator-offset-y')).toBe('-4px');

    // 5. Test: After last folder outward half-gap placement
    hitElement = pB.folderEl;
    moveDnd(sortables.manager, { x: 100, y: 182 });
    expect(pB.folderEl.classList.contains('drop-indicator-after')).toBe(true);
    expect(pB.folderEl.style.getPropertyValue('--drop-indicator-offset-y')).toBe('-4px');

    // 6. Test: Vertical before on child aligns directly to child regardless of horizontal offset
    hitElement = cA1.folderEl;
    moveDnd(sortables.manager, { x: 60, y: 50 });
    expect(cA1.folderEl.classList.contains('drop-indicator-before')).toBe(true);
    expect(cA1.folderEl.style.getPropertyValue('--drop-indicator-indent')).toBe('0px');

    // 6b. Test: Inter-card gap corridor between pA (bottom: 40) and cA1 (top: 48)
    hitElement = container;
    moveDnd(sortables.manager, { x: 100, y: 46 });
    expect(cA1.folderEl.classList.contains('drop-indicator-before')).toBe(true);
    expect(cA1.folderEl.style.getPropertyValue('--drop-indicator-indent')).toBe('0px');

    // 7. Test: UI Scale & Density token adaptation for row-gap
    const densityContainer = document.createElement('div');
    densityContainer.style.setProperty('--pxd-row-gap', '6.4px'); // Compact density
    const dummySlot = document.createElement('div');
    dummySlot.className = 'group-container';
    densityContainer.appendChild(dummySlot);
    const compactGap = resolveFolderRowGap(densityContainer, dummySlot, 'before');
    expect(compactGap).toBe(6.4);

    densityContainer.style.setProperty('--pxd-row-gap', '9.6px'); // Relaxed density
    const relaxedGap = resolveFolderRowGap(densityContainer, dummySlot, 'before');
    expect(relaxedGap).toBe(9.6);

    // 7b. Test: Bookmark tree-gap local ownership priority over global row-gap
    densityContainer.style.setProperty('--pxd-bookmark-tree-gap', '4.8px'); // Bookmark Compact tree gap
    const bookmarkTreeGap = resolveFolderRowGap(densityContainer, dummySlot, 'before');
    expect(bookmarkTreeGap).toBe(4.8);

    // 8. Test: Inside highlight preservation
    hitElement = pB.folderEl;
    moveDnd(sortables.manager, { x: 100, y: 160 });
    expect(pB.folderEl.classList.contains('drop-indicator-inside')).toBe(true);
    expect(pB.header.classList.contains('drop-indicator-inside')).toBe(true);

    // 9. Test: Drop commit matches final dropIntent
    await stopDnd(sortables.manager);
    await vi.waitFor(() => {
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'move-folder',
          folderId: 'f-x',
          dropIntent: {
            targetFolderId: 'p-b',
            position: 'inside',
          },
        }),
      );
    });

    sortables.dispose();
    container.remove();
  });

  it('38. Self-origin horizontal outdent: dragged folder as gesture sensor to reduce depth to ancestor after slot', async () => {
    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    document.body.appendChild(container);

    const makeNode = (id: string, top: number, bottom: number, depth: number) => {
      const folderEl = document.createElement('div');
      folderEl.className = 'group-container';
      folderEl.setAttribute('data-group-id', id);
      folderEl.setAttribute('data-depth', String(depth));

      const header = document.createElement('div');
      header.className = 'group-header-row';
      const handle = document.createElement('button');
      handle.className = 'folder-drag-handle';
      header.appendChild(handle);
      folderEl.appendChild(header);

      folderEl.getBoundingClientRect = () => ({
        top,
        bottom,
        height: bottom - top,
        left: depth * 20,
        right: 300,
        width: 300 - depth * 20,
        x: depth * 20,
        y: top,
        toJSON: () => {},
      });
      header.getBoundingClientRect = () => ({
        top,
        bottom: top + 36,
        height: 36,
        left: depth * 20,
        right: 300,
        width: 300 - depth * 20,
        x: depth * 20,
        y: top,
        toJSON: () => {},
      });

      return { folderEl, header };
    };

    const fA = makeNode('f-a', 0, 40, 0);
    const fB = makeNode('f-b', 48, 88, 1);
    const fC = makeNode('f-c', 96, 136, 2);
    const fD = makeNode('f-d', 144, 184, 2);
    const fE = makeNode('f-e', 192, 232, 0);

    container.appendChild(fA.folderEl);
    container.appendChild(fB.folderEl);
    container.appendChild(fC.folderEl);
    container.appendChild(fD.folderEl);
    container.appendChild(fE.folderEl);

    const groups = ref([
      { id: 'f-a', name: 'Folder A', order: 0 },
      { id: 'f-b', name: 'Folder B', order: 0, parentId: 'f-a' },
      { id: 'f-c', name: 'Folder C', order: 0, parentId: 'f-b' },
      { id: 'f-d', name: 'Folder D', order: 1, parentId: 'f-b' },
      { id: 'f-e', name: 'Folder E', order: 1 },
    ]);

    const execute = vi.fn(async () => true);

    const allNodes = [fA, fB, fC, fD, fE];
    const realisticElementFromPoint = (x: number, y: number): Element | null => {
      for (const node of allNodes) {
        const rect = node.folderEl.getBoundingClientRect();
        if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
          const headerRect = node.header.getBoundingClientRect();
          if (
            x >= headerRect.left &&
            x <= headerRect.right &&
            y >= headerRect.top &&
            y <= headerRect.bottom
          ) {
            return node.header;
          }
          return node.folderEl;
        }
      }
      return container;
    };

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
      elementFromPoint: realisticElementFromPoint,
      collapsedGroupIds: ref(new Set<string>()),
    } as any);

    await sortables.init();

    // Start drag on fC drag-handle (fC.left = 40, handle starts at x = 45, depth 2)
    await startDnd(sortables.manager, folderDragId('f-c'), { x: 45, y: 110 });

    // 1. Pointer on fC self card with no horizontal outdent (clientX = 45, clientY = 110)
    expect(realisticElementFromPoint(45, 110)).toBe(fC.header);
    moveDnd(sortables.manager, { x: 45, y: 110 });
    expect(fC.folderEl.classList.contains('drop-indicator-after')).toBe(false);
    expect(fC.folderEl.classList.contains('drop-indicator-inside')).toBe(false);
    expect(fC.folderEl.classList.contains('drop-indicator-before')).toBe(false);

    // 2. Pointer dragged right (clientX = 75, clientY = 110) or left (clientX = 17, clientY = 110) on self row
    moveDnd(sortables.manager, { x: 75, y: 110 });
    expect(fC.folderEl.classList.contains('drop-indicator-inside')).toBe(false);
    expect(fC.folderEl.classList.contains('drop-indicator-after')).toBe(false);

    moveDnd(sortables.manager, { x: 17, y: 110 });
    expect(fD.folderEl.classList.contains('drop-indicator-after')).toBe(false);

    // 3. Pointer moves vertically out of origin row into fB's row (clientX = 45, clientY = 60)
    expect(realisticElementFromPoint(45, 60)).toBe(fB.header);
    moveDnd(sortables.manager, { x: 45, y: 60 });
    expect(fB.folderEl.classList.contains('drop-indicator-inside')).toBe(true);

    // 4. Pointer in fB's vertical height but in left gutter outside fB (clientX = 5, clientY = 60, fB.left = 20)
    expect(realisticElementFromPoint(5, 60)).toBe(container);
    moveDnd(sortables.manager, { x: 5, y: 60 });
    expect(fB.folderEl.classList.contains('drop-indicator-inside')).toBe(false);

    // 5. Move vertically to fA's bottom edge (clientX = 45, clientY = 38)：展開的 A 下方緊接著 B，
    //    插入線留在指標處（B 之前），不跳到 A 子樹結尾 D 的底部
    moveDnd(sortables.manager, { x: 45, y: 38 });
    expect(fD.folderEl.classList.contains('drop-indicator-after')).toBe(false);
    expect(fB.folderEl.classList.contains('drop-indicator-before')).toBe(true);

    // 6. Verify source/subtree layout footprint has not changed during gesture
    const currentOrder = Array.from(container.children)
      .filter((el) => !el.hasAttribute('data-dnd-placeholder'))
      .map((c) => c.getAttribute('data-group-id'));
    expect(currentOrder).toEqual(['f-a', 'f-b', 'f-c', 'f-d', 'f-e']);

    // 7. Drop commits move-folder before B (first child of A)
    await stopDnd(sortables.manager);
    await vi.waitFor(() => {
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'move-folder',
          folderId: 'f-c',
          dropIntent: {
            targetFolderId: 'f-b',
            position: 'before',
          },
        }),
      );
      expect(sortables.manager.registry.draggables.get(folderDragId('f-a'))).toBeDefined();
    });

    // 10. Cycle safety: dragging A onto descendant B is rejected even with realistic hit test
    await startDnd(sortables.manager, folderDragId('f-a'), { x: 50, y: 20 });
    moveDnd(sortables.manager, { x: 50, y: 60 });
    expect(fB.folderEl.classList.contains('drop-indicator-after')).toBe(false);
    expect(fB.folderEl.classList.contains('drop-indicator-inside')).toBe(false);
    expect(fB.folderEl.classList.contains('drop-indicator-before')).toBe(false);

    await stopDnd(sortables.manager);

    sortables.dispose();
    container.remove();
  });

  it('39. Folder drag to trash: directly deletes empty leaf folder without poexdConfirm, while folders with bookmarks or subtrees retain confirmation', async () => {
    const pane = document.createElement('div');
    pane.className = 'bookmark-pane';
    document.body.appendChild(pane);

    const trashZone = document.createElement('div');
    trashZone.className = 'drag-trash-zone';
    pane.appendChild(trashZone);

    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    pane.appendChild(container);

    // 1. emptyLeaf (0 descendants, 0 bookmarks)
    const fEmptyLeaf = document.createElement('div');
    fEmptyLeaf.className = 'group-container';
    fEmptyLeaf.setAttribute('data-group-id', 'empty-leaf');
    container.appendChild(fEmptyLeaf);

    // 2. withBookmark (0 descendants, 1 bookmark)
    const fWithBm = document.createElement('div');
    fWithBm.className = 'group-container';
    fWithBm.setAttribute('data-group-id', 'with-bm');
    container.appendChild(fWithBm);

    // 3. parentWithEmptyChild (1 descendant, 0 bookmarks)
    const fParentEmptyChild = document.createElement('div');
    fParentEmptyChild.className = 'group-container';
    fParentEmptyChild.setAttribute('data-group-id', 'parent-empty-child');
    container.appendChild(fParentEmptyChild);

    const fEmptyChild = document.createElement('div');
    fEmptyChild.className = 'group-container';
    fEmptyChild.setAttribute('data-group-id', 'empty-child');
    container.appendChild(fEmptyChild);

    const isOverTrash = ref(false);
    const isDragging = ref(false);
    const executeMock = vi.fn().mockResolvedValue(true);
    const poexdConfirmMock = vi.fn(async () => true);
    (window as any).poexdConfirm = poexdConfirmMock;

    const groups = ref([
      { id: 'empty-leaf', name: 'Empty Leaf', order: 0 },
      { id: 'with-bm', name: 'With Bookmark', order: 1 },
      { id: 'parent-empty-child', name: 'Parent Empty Child', order: 2 },
      { id: 'empty-child', name: 'Empty Child', parentId: 'parent-empty-child', order: 0 },
    ]);
    const bookmarks = ref([{ id: 'bm-1', groupId: 'with-bm', name: 'BM1', order: 0 }]);

    const sortables = useBookmarkSortables({
      bookmarks,
      groups,
      listRenderKey: ref(0),
      isDragging,
      isOverTrash,
      beginDrag: vi.fn(),
      endDrag: vi.fn(),
      execute: executeMock,
      containerRef: ref(container),
    } as any);

    await sortables.init();

    // 1. Drop empty leaf folder over trash -> deletes directly without poexdConfirm
    isOverTrash.value = true;
    await startDnd(sortables.manager, folderDragId('empty-leaf'), { x: 50, y: 50 });
    await stopDnd(sortables.manager);

    await vi.waitFor(() => {
      expect(executeMock).toHaveBeenCalledWith({ type: 'delete-group', groupId: 'empty-leaf' });
      expect(sortables.manager.registry.draggables.get(folderDragId('with-bm'))).toBeDefined();
    });
    expect(poexdConfirmMock).not.toHaveBeenCalled();

    executeMock.mockClear();
    poexdConfirmMock.mockClear();

    // 2. Drop folder with bookmarks over trash -> requires poexdConfirm
    isOverTrash.value = true;
    await startDnd(sortables.manager, folderDragId('with-bm'), { x: 50, y: 50 });
    await stopDnd(sortables.manager);

    await vi.waitFor(() => {
      expect(poexdConfirmMock).toHaveBeenCalledWith(
        expect.stringContaining(
          '確定要刪除資料夾「With Bookmark」嗎？\n這將會一併刪除資料夾內的 1 個書籤。',
        ),
        '拖曳刪除資料夾',
      );
      expect(executeMock).toHaveBeenCalledWith({ type: 'delete-group', groupId: 'with-bm' });
      expect(
        sortables.manager.registry.draggables.get(folderDragId('parent-empty-child')),
      ).toBeDefined();
    });

    executeMock.mockClear();
    poexdConfirmMock.mockClear();

    // 3. Drop folder with empty child folder (0 bookmarks in subtree) -> requires poexdConfirm and reports descendant cascade
    isOverTrash.value = true;
    await startDnd(sortables.manager, folderDragId('parent-empty-child'), { x: 50, y: 50 });
    await stopDnd(sortables.manager);

    await vi.waitFor(() => {
      expect(poexdConfirmMock).toHaveBeenCalledWith(
        expect.stringContaining(
          '確定要刪除資料夾「Parent Empty Child」及其 1 個子資料夾嗎？\n這將會一併刪除其中的 0 個書籤。',
        ),
        '拖曳刪除資料夾',
      );
      expect(executeMock).toHaveBeenCalledWith({
        type: 'delete-group',
        groupId: 'parent-empty-child',
      });
    });

    sortables.dispose();
    pane.remove();
  });
});

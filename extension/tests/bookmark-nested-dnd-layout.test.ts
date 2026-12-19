// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

import { isSortable } from '@dnd-kit/dom/sortable';

import {
  bookmarkDragId,
  folderDragId,
} from '@/components/sidebar/composables/bookmark-drag-registry';
import { useBookmarkSortables } from '@/components/sidebar/composables/useBookmarkSortables';
import { ref } from 'vue';

import { moveDnd, startDnd, stopDnd } from './helpers/dnd-kit-test-driver';

describe('Bookmark Nested DnD: projection, layout stability & trash preview', () => {
  it('31. Horizontal projection on before/after edge zones supports outdenting to ancestor, and commit matches visual indicator', async () => {
    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    document.body.appendChild(container);

    const makeFolder = (id: string, top: number, depth = 0) => {
      const folderEl = document.createElement('div');
      folderEl.className = 'group-container';
      folderEl.setAttribute('data-group-id', id);
      folderEl.setAttribute('data-depth', String(depth));
      folderEl.getBoundingClientRect = () =>
        ({
          top,
          height: 40,
          bottom: top + 40,
          left: depth * 20,
          right: 200,
          width: 200,
          x: depth * 20,
          y: top,
        }) as any;

      const header = document.createElement('div');
      header.className = 'group-header-row';
      header.getBoundingClientRect = () =>
        ({
          top,
          height: 40,
          bottom: top + 40,
          left: depth * 20,
          right: 200,
          width: 200,
          x: depth * 20,
          y: top,
        }) as any;
      folderEl.appendChild(header);
      return { folderEl, header };
    };

    // Parent A (depth 0)
    const pA = makeFolder('p-a', 100, 0);
    // Child A1 (depth 1, parent: p-a)
    const cA1 = makeFolder('c-a1', 150, 1);
    // Child A2 (depth 1, parent: p-a)
    const cA2 = makeFolder('c-a2', 200, 1);
    // Dragged Folder D (depth 1, initially under p-a)
    const fD = makeFolder('f-d', 250, 1);

    container.appendChild(pA.folderEl);
    container.appendChild(cA1.folderEl);
    container.appendChild(cA2.folderEl);
    container.appendChild(fD.folderEl);

    let hitElement: Element | null = null;
    const execute = vi.fn(async () => true);
    const groups = ref([
      { id: 'p-a', name: 'Parent A', order: 0 },
      { id: 'c-a1', name: 'Child A1', order: 0, parentId: 'p-a' },
      { id: 'c-a2', name: 'Child A2', order: 1, parentId: 'p-a' },
      { id: 'f-d', name: 'Folder D', order: 2, parentId: 'p-a' },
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

    // Start drag on fD (depth 1, startX = 100)
    await startDnd(sortables.manager, folderDragId('f-d'), { x: 100, y: 270 });

    // 1. Move to bottom edge of cA1 (y = 188) with offset = 0 (clientX = 100) -> after cA1 (depth 1)
    hitElement = cA1.header;
    moveDnd(sortables.manager, { x: 100, y: 188 });
    expect(cA1.header.classList.contains('drop-indicator-after')).toBe(true);
    expect(cA1.header.style.getPropertyValue('--drop-indicator-indent')).toBe('0px');

    // 2. Drag left by -35px (clientX = 65) on cA1 -> remains strictly aligned to cA1 (depth 1) without horizontal jump
    moveDnd(sortables.manager, { x: 65, y: 188 });
    expect(cA1.header.classList.contains('drop-indicator-after')).toBe(true);
    expect(cA1.header.style.getPropertyValue('--drop-indicator-indent')).toBe('0px');

    // 3. Move to bottom edge of pA (y = 138)：展開的 p-a 下方緊接著 cA1，插入線留在指標處（cA1 之前），
    //    不跳到子樹結尾 cA2 的底部
    hitElement = pA.header;
    moveDnd(sortables.manager, { x: 100, y: 138 });
    expect(cA1.header.classList.contains('drop-indicator-after')).toBe(false);
    expect(cA2.header.classList.contains('drop-indicator-after')).toBe(false);
    expect(cA1.header.classList.contains('drop-indicator-before')).toBe(true);
    expect(cA1.folderEl.classList.contains('drop-indicator-before')).toBe(true);
    expect(cA1.folderEl.style.getPropertyValue('--drop-indicator-indent')).toBe('0px');

    // 4. Drop: executes move-folder matching the indicator (before c-a1, inside p-a)
    await stopDnd(sortables.manager);

    await vi.waitFor(() => {
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'move-folder',
          folderId: 'f-d',
          dropIntent: expect.objectContaining({
            targetFolderId: 'c-a1',
            position: 'before',
          }),
        }),
      );
    });

    sortables.dispose();
    container.remove();
  });

  it('32. Folder DOM remains 100% static during drag, and Bookmark Sortable (.bookmark-list-wrapper) is unaffected', async () => {
    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    document.body.appendChild(container);

    const f1 = document.createElement('div');
    f1.className = 'group-container';
    f1.setAttribute('data-group-id', 'f-1');
    const f1Header = document.createElement('div');
    f1Header.className = 'group-header-row';
    f1Header.getBoundingClientRect = () =>
      ({ top: 100, height: 40, bottom: 140, left: 0, right: 200, width: 200, x: 0, y: 100 }) as any;
    f1.appendChild(f1Header);

    const f1List = document.createElement('div');
    f1List.className = 'bookmark-list-wrapper';
    f1List.setAttribute('data-group-id', 'f-1');
    const bmRow = document.createElement('div');
    bmRow.className = 'bookmark-row-item';
    bmRow.setAttribute('data-id', 'b-1');
    f1List.appendChild(bmRow);
    f1.appendChild(f1List);

    const f2 = document.createElement('div');
    f2.className = 'group-container';
    f2.setAttribute('data-group-id', 'f-2');
    const f2Header = document.createElement('div');
    f2Header.className = 'group-header-row';
    f2Header.getBoundingClientRect = () =>
      ({ top: 150, height: 40, bottom: 190, left: 0, right: 200, width: 200, x: 0, y: 150 }) as any;
    f2.appendChild(f2Header);

    container.appendChild(f1);
    container.appendChild(f2);

    const execute = vi.fn(async () => true);
    const groups = ref([
      { id: 'f-1', name: 'Folder 1', order: 0 },
      { id: 'f-2', name: 'Folder 2', order: 1 },
    ]);
    const bookmarks = ref([{ id: 'b-1', name: 'BM 1', groupId: 'f-1', order: 0 }]);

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
      elementFromPoint: () => f1Header,
    } as any);

    await sortables.init();

    // 1. Folder contract: plain Draggable (no realtime DOM sorting)
    const folderEntity = sortables.manager.registry.draggables.get(folderDragId('f-2'));
    expect(folderEntity).toBeDefined();
    expect(isSortable(folderEntity ?? null)).toBe(false);

    // 2. Bookmark contract: registered as interactive Sortable
    const bmEntity = sortables.manager.registry.draggables.get(bookmarkDragId('b-1'));
    expect(bmEntity).toBeDefined();
    expect(isSortable(bmEntity ?? null)).toBe(true);

    const getOrder = () =>
      Array.from(container.children)
        .filter((el) => !el.hasAttribute('data-dnd-placeholder'))
        .map((el) => el.getAttribute('data-group-id'));

    // 3. Start drag on f2, move over f1 -> DOM order is completely static
    await startDnd(sortables.manager, folderDragId('f-2'), { x: 50, y: 170 });

    moveDnd(sortables.manager, { x: 50, y: 105 });
    expect(getOrder()).toEqual(['f-1', 'f-2']);

    await stopDnd(sortables.manager);
    expect(getOrder()).toEqual(['f-1', 'f-2']);

    sortables.dispose();
    container.remove();
  });

  it('33. Layout stability regression: drag start preserves folder card height, bookmark body visibility, and descendant footprint without vertical jumps', async () => {
    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    document.body.appendChild(container);

    const fParent = document.createElement('div');
    fParent.className = 'group-container';
    fParent.setAttribute('data-group-id', 'f-parent');
    fParent.setAttribute('data-depth', '0');
    const fParentHeader = document.createElement('div');
    fParentHeader.className = 'group-header-row';
    const fParentBody = document.createElement('div');
    fParentBody.className = 'group-body';
    fParent.appendChild(fParentHeader);
    fParent.appendChild(fParentBody);

    const fChild = document.createElement('div');
    fChild.className = 'group-container';
    fChild.setAttribute('data-group-id', 'f-child');
    fChild.setAttribute('data-depth', '1');
    const fChildHeader = document.createElement('div');
    fChildHeader.className = 'group-header-row';
    fChild.appendChild(fChildHeader);

    const fOther = document.createElement('div');
    fOther.className = 'group-container';
    fOther.setAttribute('data-group-id', 'f-other');
    fOther.setAttribute('data-depth', '0');
    const fOtherHeader = document.createElement('div');
    fOtherHeader.className = 'group-header-row';
    fOther.appendChild(fOtherHeader);

    container.appendChild(fParent);
    container.appendChild(fChild);
    container.appendChild(fOther);

    let activeHitElement: HTMLElement = fOtherHeader;
    const execute = vi.fn(async () => true);
    const groups = ref([
      { id: 'f-parent', name: 'Parent', order: 0 },
      { id: 'f-child', name: 'Child', order: 0, parentId: 'f-parent' },
      { id: 'f-other', name: 'Other', order: 1 },
    ]);

    const sortables = useBookmarkSortables({
      bookmarks: ref([{ id: 'b-1', name: 'BM 1', groupId: 'f-parent', order: 0 }]),
      groups,
      listRenderKey: ref(0),
      isDragging: ref(false),
      isOverTrash: ref(false),
      beginDrag: vi.fn(),
      endDrag: vi.fn(),
      execute,
      containerRef: ref(container),
      elementFromPoint: () => activeHitElement,
    } as any);

    await sortables.init();

    // 1. Before drag: check initial display and styles
    expect(fParent.style.display).not.toBe('none');
    expect(fParentBody.style.display).not.toBe('none');
    expect(fChild.style.display).not.toBe('none');
    expect(fOther.style.display).not.toBe('none');

    // 2. Start drag on fParent
    await startDnd(sortables.manager, folderDragId('f-parent'), { x: 50, y: 20 });

    // 2a. Parent card height & body visibility preserved (NO dragging-parent-collapsed, NO display:none)
    expect(fParent.classList.contains('dragging-subtree-origin')).toBe(true);
    expect(fParent.classList.contains('dragging-parent-collapsed')).toBe(false);
    expect(fParent.style.display).not.toBe('none');
    expect(fParentBody.style.display).not.toBe('none');

    // 2b. Descendant retains layout footprint (NO dragging-descendant-hidden, NO display:none)
    expect(fChild.classList.contains('dragging-subtree-descendant')).toBe(true);
    expect(fChild.classList.contains('dragging-descendant-hidden')).toBe(false);
    expect(fChild.style.display).not.toBe('none');

    // 2c. Non-subtree sibling DOM order and presence unaffected
    expect(fOther.classList.contains('dragging-subtree-descendant')).toBe(false);
    expect(
      Array.from(container.children)
        .filter((el) => !el.hasAttribute('data-dnd-placeholder'))
        .map((el) => el.getAttribute('data-group-id')),
    ).toEqual(['f-parent', 'f-child', 'f-other']);

    // 3. Hit-testing exclusion: hover over fParent (self) or fChild (descendant) does NOT generate drop indicator
    activeHitElement = fParentHeader;
    moveDnd(sortables.manager, { x: 50, y: 50 });
    expect(fParent.classList.contains('drop-indicator-before')).toBe(false);
    expect(fParent.classList.contains('drop-indicator-inside')).toBe(false);
    expect(fParent.classList.contains('drop-indicator-after')).toBe(false);

    activeHitElement = fChildHeader;
    moveDnd(sortables.manager, { x: 50, y: 100 });
    expect(fChild.classList.contains('drop-indicator-before')).toBe(false);
    expect(fChild.classList.contains('drop-indicator-inside')).toBe(false);
    expect(fChild.classList.contains('drop-indicator-after')).toBe(false);

    // 4. Hit-testing on valid target fOther works normally
    activeHitElement = fOtherHeader;
    fOther.getBoundingClientRect = () =>
      ({ top: 160, bottom: 200, height: 40, left: 0, right: 200, width: 200, x: 0, y: 160 }) as any;
    fOtherHeader.getBoundingClientRect = () =>
      ({ top: 160, bottom: 200, height: 40, left: 0, right: 200, width: 200, x: 0, y: 160 }) as any;
    moveDnd(sortables.manager, { x: 50, y: 180 });
    expect(fOther.classList.contains('drop-indicator-inside')).toBe(true);

    // 5. Drop / End drag: all transient visual classes completely cleared
    await stopDnd(sortables.manager);
    expect(fParent.classList.contains('dragging-subtree-origin')).toBe(false);
    expect(fChild.classList.contains('dragging-subtree-descendant')).toBe(false);
    expect(fOther.classList.contains('drop-indicator-inside')).toBe(false);

    sortables.dispose();
    container.remove();
  });

  it('34. Trash hover does not collapse Folder placeholder layout footprint', async () => {
    const pane = document.createElement('div');
    pane.className = 'bookmark-pane';
    document.body.appendChild(pane);

    const trashZone = document.createElement('div');
    trashZone.className = 'drag-trash-zone';
    pane.appendChild(trashZone);

    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    pane.appendChild(container);

    const f1 = document.createElement('div');
    f1.className = 'group-container';
    f1.setAttribute('data-group-id', 'f-1');
    container.appendChild(f1);

    const isOverTrash = ref(false);
    const sortables = useBookmarkSortables({
      bookmarks: ref([]),
      groups: ref([{ id: 'f-1', name: 'Folder 1', order: 0 }]),
      listRenderKey: ref(0),
      isDragging: ref(false),
      isOverTrash,
      beginDrag: vi.fn(),
      endDrag: vi.fn(),
      execute: vi.fn(),
      containerRef: ref(container),
    } as any);

    await sortables.init();

    await startDnd(sortables.manager, folderDragId('f-1'), { x: 50, y: 50 });

    // Simulate trash hover
    isOverTrash.value = true;
    trashZone.classList.add('drag-hover');

    // Verify f1 does not have inline style collapsing height/margin/padding
    expect(f1.style.height).not.toBe('0px');
    expect(f1.style.minHeight).not.toBe('0px');
    expect(f1.style.padding).not.toBe('0px');
    expect(f1.style.margin).not.toBe('0px');
    expect(f1.style.display).not.toBe('none');

    // Clean up
    await stopDnd(sortables.manager);
    sortables.dispose();
    pane.remove();
  });

  it('35. Folder drag-trash destructive preview affordance, SSOT impact derivation, and drag lifecycle cleanup', async () => {
    const pane = document.createElement('div');
    pane.className = 'bookmark-pane';
    document.body.appendChild(pane);

    const trashZone = document.createElement('div');
    trashZone.className = 'drag-trash-zone';
    pane.appendChild(trashZone);

    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    pane.appendChild(container);

    const fParent = document.createElement('div');
    fParent.className = 'group-container';
    fParent.setAttribute('data-group-id', 'p');
    container.appendChild(fParent);

    const fChild = document.createElement('div');
    fChild.className = 'group-container';
    fChild.setAttribute('data-group-id', 'c');
    container.appendChild(fChild);

    const fSibling = document.createElement('div');
    fSibling.className = 'group-container';
    fSibling.setAttribute('data-group-id', 's');
    container.appendChild(fSibling);

    const bmListWrapper = document.createElement('div');
    bmListWrapper.className = 'bookmark-list-wrapper';
    bmListWrapper.setAttribute('data-group-id', 'p');
    container.appendChild(bmListWrapper);

    const bmItem = document.createElement('div');
    bmItem.className = 'bookmark-row-item';
    bmItem.setAttribute('data-id', 'b-1');
    bmListWrapper.appendChild(bmItem);

    const isOverTrash = ref(false);
    const isDragging = ref(false);
    let currentDragEntity: any = null;
    const beginDrag = vi.fn((entity) => {
      currentDragEntity = entity ?? null;
      isDragging.value = true;
    });
    const endDrag = vi.fn(() => {
      currentDragEntity = null;
      isDragging.value = false;
      isOverTrash.value = false;
      trashZone.classList.remove('drag-hover');
    });
    const executeMock = vi.fn().mockResolvedValue(true);

    const groups = ref([
      { id: 'p', name: 'Parent', order: 0 },
      { id: 'c', name: 'Child', parentId: 'p', order: 0 },
      { id: 's', name: 'Sibling', order: 1 },
    ]);
    const bookmarks = ref([
      { id: 'b-p', groupId: 'p', name: 'BP', order: 0 },
      { id: 'b-c', groupId: 'c', name: 'BC', order: 0 },
      { id: 'b-s', groupId: 's', name: 'BS', order: 0 },
    ]);

    const sortables = useBookmarkSortables({
      bookmarks,
      groups,
      listRenderKey: ref(0),
      isDragging,
      isOverTrash,
      beginDrag,
      endDrag,
      execute: executeMock,
      containerRef: ref(container),
    } as any);

    await sortables.init();

    // 1. Start folder drag on Parent
    await startDnd(sortables.manager, folderDragId('p'), { x: 50, y: 50 });

    expect(fParent.classList.contains('dragging-subtree-origin')).toBe(true);
    expect(fChild.classList.contains('dragging-subtree-descendant')).toBe(true);
    expect(fSibling.classList.contains('dragging-subtree-descendant')).toBe(false);
    expect(beginDrag).toHaveBeenCalledWith({ kind: 'folder', id: 'p' });
    expect(currentDragEntity).toEqual({ kind: 'folder', id: 'p' });

    // 2. Derive canonical delete impact for Parent
    const { getFolderDeleteImpact } = await import('@/utils/bookmark-folder-tree');
    const impact = getFolderDeleteImpact(groups.value, bookmarks.value, 'p');
    expect(impact.totalFolderCount).toBe(2);
    expect(impact.descendantFolderCount).toBe(1);
    expect(impact.affectedBookmarkCount).toBe(2);
    expect(impact.affectedBookmarkIds.sort()).toEqual(['b-c', 'b-p']);

    // 3. Hover trash: isOverTrash toggles true
    isOverTrash.value = true;
    trashZone.classList.add('drag-hover');
    expect(fParent.classList.contains('dragging-subtree-origin')).toBe(true);
    expect(fChild.classList.contains('dragging-subtree-descendant')).toBe(true);
    expect(fSibling.classList.contains('dragging-subtree-origin')).toBe(false);
    expect(fSibling.classList.contains('dragging-subtree-descendant')).toBe(false);

    // 4. Drop over trash with confirmation prompt (Cancel branch)
    let promptMsg = '';
    (window as any).poexdConfirm = vi.fn(async (msg: string) => {
      promptMsg = msg;
      return false; // cancel
    });

    await stopDnd(sortables.manager);
    expect(fParent.classList.contains('dragging-subtree-origin')).toBe(false);
    expect(fChild.classList.contains('dragging-subtree-descendant')).toBe(false);
    expect(currentDragEntity).toBeNull();

    await vi.waitFor(() => {
      expect(promptMsg).toContain('1 個子資料夾');
      expect(promptMsg).toContain('2 個書籤');
      expect(sortables.manager.registry.draggables.get(folderDragId('p'))).toBeDefined();
    });
    expect(executeMock).not.toHaveBeenCalled();

    // 5. Drop over trash with confirmation prompt (Confirm branch)
    (window as any).poexdConfirm = vi.fn(async () => true);
    await startDnd(sortables.manager, folderDragId('p'), { x: 50, y: 50 });
    isOverTrash.value = true;
    await stopDnd(sortables.manager);

    await vi.waitFor(() => {
      expect(executeMock).toHaveBeenCalledWith({ type: 'delete-group', groupId: 'p' });
      expect(sortables.manager.registry.draggables.get(bookmarkDragId('b-1'))).toBeDefined();
    });

    // 6. Bookmark drag does not set folder kind or subtree classes
    await startDnd(sortables.manager, bookmarkDragId('b-1'), { x: 50, y: 50 });
    expect(beginDrag).toHaveBeenCalledWith({ kind: 'bookmark', id: 'b-1' });
    expect(fParent.classList.contains('dragging-subtree-origin')).toBe(false);
    expect(fChild.classList.contains('dragging-subtree-descendant')).toBe(false);

    await stopDnd(sortables.manager);
    expect(currentDragEntity).toBeNull();

    sortables.dispose();
    expect(currentDragEntity).toBeNull();
    pane.remove();
  });

  it('36. Destroy during active drag cleanly removes all transient subtree classes and resets trash state without mutation or confirm', async () => {
    const pane = document.createElement('div');
    pane.className = 'bookmark-pane';
    document.body.appendChild(pane);

    const trashZone = document.createElement('div');
    trashZone.className = 'drag-trash-zone';
    pane.appendChild(trashZone);

    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    pane.appendChild(container);

    const fRoot = document.createElement('div');
    fRoot.className = 'group-container';
    fRoot.setAttribute('data-group-id', 'f-root');
    container.appendChild(fRoot);

    const fChild = document.createElement('div');
    fChild.className = 'group-container';
    fChild.setAttribute('data-group-id', 'f-child');
    container.appendChild(fChild);

    const bmListWrapper = document.createElement('div');
    bmListWrapper.className = 'bookmark-list-wrapper';
    bmListWrapper.setAttribute('data-group-id', 'f-root');
    container.appendChild(bmListWrapper);

    const bmItem = document.createElement('div');
    bmItem.className = 'bookmark-row-item';
    bmItem.setAttribute('data-id', 'bm-test');
    bmListWrapper.appendChild(bmItem);

    const isOverTrash = ref(false);
    const isDragging = ref(false);
    let activeEntity: any = null;
    const executeMock = vi.fn().mockResolvedValue(true);
    const poexdConfirmMock = vi.fn();
    (window as any).poexdConfirm = poexdConfirmMock;

    const groups = ref([
      { id: 'f-root', name: 'Root Folder', order: 0 },
      { id: 'f-child', name: 'Child Folder', parentId: 'f-root', order: 0 },
    ]);
    const bookmarks = ref([{ id: 'bm-test', groupId: 'f-root', name: 'BM', order: 0 }]);

    const beginDrag = vi.fn((entity) => {
      activeEntity = entity ?? null;
      isDragging.value = true;
      trashZone.classList.add('visible');
    });
    const endDrag = vi.fn(() => {
      activeEntity = null;
      isDragging.value = false;
      isOverTrash.value = false;
      trashZone.classList.remove('visible');
      trashZone.classList.remove('drag-hover');
    });

    const sortables = useBookmarkSortables({
      bookmarks,
      groups,
      listRenderKey: ref(0),
      isDragging,
      isOverTrash,
      beginDrag,
      endDrag,
      execute: executeMock,
      containerRef: ref(container),
    } as any);

    await sortables.init();

    // 1. Start Folder drag
    await startDnd(sortables.manager, folderDragId('f-root'), { x: 50, y: 50 });

    // 2. Confirm root & descendant acquired transient subtree classes
    expect(fRoot.classList.contains('dragging-subtree-origin')).toBe(true);
    expect(fChild.classList.contains('dragging-subtree-descendant')).toBe(true);
    expect(isDragging.value).toBe(true);
    expect(activeEntity).toEqual({ kind: 'folder', id: 'f-root' });

    // 3. Simulate trash hover
    isOverTrash.value = true;
    trashZone.classList.add('drag-hover');
    expect(isOverTrash.value).toBe(true);
    expect(trashZone.classList.contains('drag-hover')).toBe(true);

    // 4. Directly call destroy() without stopDnd
    sortables.destroy();

    // 5. Verify complete cleanup
    expect(fRoot.classList.contains('dragging-subtree-origin')).toBe(false);
    expect(fChild.classList.contains('dragging-subtree-descendant')).toBe(false);
    expect(isDragging.value).toBe(false);
    expect(isOverTrash.value).toBe(false);
    expect(trashZone.classList.contains('drag-hover')).toBe(false);
    expect(trashZone.classList.contains('visible')).toBe(false);
    expect(endDrag).toHaveBeenCalled();
    expect(activeEntity).toBeNull();
    expect(executeMock).not.toHaveBeenCalled();
    expect(poexdConfirmMock).not.toHaveBeenCalled();

    // 6. Verify Bookmark active drag through destroy
    await sortables.init();
    await startDnd(sortables.manager, bookmarkDragId('bm-test'), { x: 50, y: 50 });
    isOverTrash.value = true;
    trashZone.classList.add('drag-hover');
    expect(isDragging.value).toBe(true);
    expect(activeEntity).toEqual({ kind: 'bookmark', id: 'bm-test' });

    sortables.destroy();
    expect(isDragging.value).toBe(false);
    expect(isOverTrash.value).toBe(false);
    expect(trashZone.classList.contains('drag-hover')).toBe(false);
    expect(trashZone.classList.contains('visible')).toBe(false);
    expect(activeEntity).toBeNull();
    expect(executeMock).not.toHaveBeenCalled();
    expect(poexdConfirmMock).not.toHaveBeenCalled();

    sortables.dispose();
    pane.remove();
  });
});

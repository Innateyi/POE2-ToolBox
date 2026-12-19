// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import {
  bookmarkDragId,
  folderDragId,
} from '@/components/sidebar/composables/bookmark-drag-registry';
import { useBookmarkSortables } from '@/components/sidebar/composables/useBookmarkSortables';
import { moveDnd, setSortablePlacement, startDnd, stopDnd } from './helpers/dnd-kit-test-driver';
import { flushPromises, runInScope, trackCleanup } from './helpers/vue-test';

/**
 * 拖曳中按 Esc（canceled: true）或在側邊欄與垃圾桶外放開時，
 * 取消的拖曳不能套用任何 mutation（移動、排序或刪除）。
 */
describe('Bookmark drag cancel (@dnd-kit/dom)', () => {
  const containers: HTMLElement[] = [];

  afterEach(() => {
    containers.splice(0).forEach((el) => el.remove());
    delete (window as any).poexdConfirm;
  });

  const settle = () => flushPromises(3);

  function setupFolderDrag(options: { isOverTrash?: boolean } = {}) {
    const container = document.createElement('div');
    container.className = 'bookmark-sortable-root';
    container.getBoundingClientRect = () =>
      ({
        top: 0,
        bottom: 600,
        left: 0,
        right: 360,
        width: 360,
        height: 600,
        x: 0,
        y: 0,
        toJSON: () => {},
      }) as DOMRect;
    document.body.appendChild(container);
    containers.push(container);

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
        }) as DOMRect;
      folderEl.appendChild(header);
      container.appendChild(folderEl);
      return { folderEl, header };
    };

    const fA = makeFolder('f-a', 100);
    const fB = makeFolder('f-b', 150);

    const wrapper = document.createElement('div');
    wrapper.className = 'bookmark-list-wrapper';
    wrapper.setAttribute('data-group-id', 'f-a');
    for (const bmId of ['b-1', 'b-2']) {
      const row = document.createElement('div');
      row.className = 'bookmark-row-item';
      row.setAttribute('data-id', bmId);
      wrapper.appendChild(row);
    }
    fA.folderEl.appendChild(wrapper);

    const execute = vi.fn(async () => true);
    const confirmSpy = vi.fn(async () => true);
    (window as any).poexdConfirm = confirmSpy;
    const listRenderKey = ref(0);
    const isOverTrash = ref(options.isOverTrash ?? false);

    const { result: sortables } = runInScope(() =>
      useBookmarkSortables({
        bookmarks: ref([
          {
            id: 'b-1',
            name: 'B1',
            url: '...',
            groupId: 'f-a',
            order: 0,
            createdAt: 1,
          },
          {
            id: 'b-2',
            name: 'B2',
            url: '...',
            groupId: 'f-a',
            order: 1,
            createdAt: 2,
          },
        ]),
        groups: ref([
          { id: 'f-a', name: 'Folder A', order: 0 },
          { id: 'f-b', name: 'Folder B', order: 1 },
        ]),
        listRenderKey,
        isDragging: ref(false),
        isOverTrash,
        beginDrag: vi.fn(),
        endDrag: vi.fn(),
        execute,
        containerRef: ref(container),
        elementFromPoint: () => fA.header,
      } as any),
    );
    trackCleanup(() => sortables.dispose());

    return {
      sortables,
      fA,
      fB,
      wrapper,
      execute,
      confirmSpy,
      listRenderKey,
    };
  }

  it('cancelled folder drag does not execute move-folder even when an indicator was active', async () => {
    const { sortables, fA, execute, listRenderKey } = setupFolderDrag();
    await sortables.init();

    await startDnd(sortables.manager, folderDragId('f-b'), { x: 50, y: 170 });
    moveDnd(sortables.manager, { x: 50, y: 120 });
    await vi.waitFor(() => {
      expect(fA.header.classList.contains('drop-indicator-inside')).toBe(true);
    });

    await stopDnd(sortables.manager, { canceled: true });
    await settle();

    expect(execute).not.toHaveBeenCalled();
    expect(fA.header.classList.contains('drop-indicator-inside')).toBe(false);
    // 取消後元素回到原位，不需要重建整棵樹
    expect(listRenderKey.value).toBe(0);
    sortables.dispose();
  });

  it('completed folder drop inside sidebar executes move-folder', async () => {
    const { sortables, fA, execute } = setupFolderDrag();
    await sortables.init();

    await startDnd(sortables.manager, folderDragId('f-b'), { x: 50, y: 170 });
    moveDnd(sortables.manager, { x: 50, y: 120 });
    await vi.waitFor(() => {
      expect(fA.header.classList.contains('drop-indicator-inside')).toBe(true);
    });

    await stopDnd(sortables.manager);

    await vi.waitFor(() =>
      expect(execute).toHaveBeenCalledWith({
        type: 'move-folder',
        folderId: 'f-b',
        dropIntent: { targetFolderId: 'f-a', position: 'inside' },
      }),
    );
    sortables.dispose();
  });

  it('dropping outside the sidebar without hovering trash cancels folder move', async () => {
    const { sortables, execute } = setupFolderDrag();
    await sortables.init();

    await startDnd(sortables.manager, folderDragId('f-b'), { x: 50, y: 170 });
    moveDnd(sortables.manager, { x: 50, y: 120 });
    await settle();
    // Move pointer far outside container rect (right = 360)
    moveDnd(sortables.manager, { x: 600, y: 120 });
    await stopDnd(sortables.manager);
    await settle();

    expect(execute).not.toHaveBeenCalled();
    sortables.dispose();
  });

  it('cancelled folder drag over trash neither confirms nor deletes', async () => {
    const { sortables, execute, confirmSpy } = setupFolderDrag({
      isOverTrash: true,
    });
    await sortables.init();

    await startDnd(sortables.manager, folderDragId('f-b'), { x: 50, y: 170 });
    await stopDnd(sortables.manager, { canceled: true });
    await settle();

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    sortables.dispose();
  });

  it('cancelled bookmark drag does not reorder bookmarks and restores the row in place', async () => {
    const { sortables, execute, listRenderKey, wrapper, fB } = setupFolderDrag();
    await sortables.init();

    await startDnd(sortables.manager, bookmarkDragId('b-1'), { x: 50, y: 110 });
    // 模擬拖曳期間元素被搬到其他資料夾
    const row1 = wrapper.querySelector('[data-id="b-1"]') as HTMLElement;
    fB.folderEl.appendChild(row1);
    setSortablePlacement(sortables.manager, bookmarkDragId('b-1'), { index: 1 });
    await stopDnd(sortables.manager, { canceled: true });
    await settle();

    expect(execute).not.toHaveBeenCalled();
    expect(Array.from(wrapper.children).map((el) => el.getAttribute('data-id'))).toEqual([
      'b-1',
      'b-2',
    ]);
    // 取消後元素回到原位，不需要重建整棵樹
    expect(listRenderKey.value).toBe(0);
    sortables.dispose();
  });

  it('cancelled bookmark drag over trash does not delete the bookmark', async () => {
    const { sortables, execute } = setupFolderDrag({
      isOverTrash: true,
    });
    await sortables.init();

    await startDnd(sortables.manager, bookmarkDragId('b-1'), { x: 50, y: 110 });
    await stopDnd(sortables.manager, { canceled: true });
    await settle();

    expect(execute).not.toHaveBeenCalled();
    sortables.dispose();
  });

  it('Escape key cancels an active PointerEvent drag cleanly and leaves entities ready for subsequent drags', async () => {
    const { sortables, fA, fB, wrapper, execute, listRenderKey } = setupFolderDrag();
    const handleB = document.createElement('button');
    handleB.className = 'folder-drag-handle';
    fB.header.appendChild(handleB);
    document.body.setPointerCapture = vi.fn();

    await sortables.init();

    // 1. Start bookmark drag via real PointerEvent
    const row1 = wrapper.querySelector('.bookmark-row-item[data-id="b-1"]') as HTMLElement;
    row1.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        composed: true,
        button: 0,
        buttons: 1,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
        clientX: 50,
        clientY: 110,
      }),
    );
    document.dispatchEvent(
      new PointerEvent('pointermove', {
        bubbles: true,
        composed: true,
        buttons: 1,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
        clientX: 50,
        clientY: 140,
      }),
    );
    await settle();
    expect(sortables.manager.dragOperation.status.dragging).toBe(true);

    // 2. Press Escape -> cancels cleanly
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        bubbles: true,
        composed: true,
      }),
    );
    await settle();

    expect(execute).not.toHaveBeenCalled();
    // 取消後元素回到原位，不需要重建整棵樹
    expect(listRenderKey.value).toBe(0);
    expect(sortables.manager.dragOperation.status.idle).toBe(true);
    expect(sortables.manager.registry.draggables.get(bookmarkDragId('b-1'))).toBeDefined();
    expect(sortables.manager.registry.draggables.get(folderDragId('f-b'))).toBeDefined();

    // 3. Subsequent folder drag via real PointerEvent on .folder-drag-handle must activate cleanly
    handleB.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        composed: true,
        button: 0,
        buttons: 1,
        pointerId: 2,
        pointerType: 'mouse',
        isPrimary: true,
        clientX: 50,
        clientY: 170,
      }),
    );
    document.dispatchEvent(
      new PointerEvent('pointermove', {
        bubbles: true,
        composed: true,
        buttons: 1,
        pointerId: 2,
        pointerType: 'mouse',
        isPrimary: true,
        clientX: 50,
        clientY: 120,
      }),
    );
    await settle();
    expect(sortables.manager.dragOperation.status.dragging).toBe(true);
    expect(fB.folderEl.classList.contains('dragging-subtree-origin')).toBe(true);
    expect(fA.header.classList.contains('drop-indicator-inside')).toBe(true);

    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        bubbles: true,
        composed: true,
      }),
    );
    await settle();
    expect(sortables.manager.dragOperation.status.idle).toBe(true);
    expect(fB.folderEl.classList.contains('dragging-subtree-origin')).toBe(false);

    sortables.dispose();
  });
});

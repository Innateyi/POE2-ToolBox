// @vitest-environment happy-dom
import { ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bookmarkDragId,
  folderDragId,
  wrapperDropId,
} from '@/components/sidebar/composables/bookmark-drag-registry';
import { useBookmarkSortables } from '@/components/sidebar/composables/useBookmarkSortables';
import {
  createHoverExpand,
  resolveEffectiveCollapsedIds,
  resolveTransientFoldersToKeep,
} from '@/components/sidebar/composables/bookmark-hover-expand';
import { isSortable } from '@dnd-kit/dom/sortable';
import {
  ensureHappyDomAnimations,
  flushDndTicks,
  moveDnd,
  registeredDroppableIds,
  startDnd,
  stopDnd,
} from './helpers/dnd-kit-test-driver';

function createFolder(groupId: string, bookmarkIds: string[] | null) {
  const folderEl = document.createElement('div');
  folderEl.className = 'group-container';
  folderEl.setAttribute('data-group-id', groupId);
  const header = document.createElement('div');
  header.className = 'group-header-row';
  folderEl.appendChild(header);
  if (bookmarkIds) folderEl.appendChild(createWrapper(groupId, bookmarkIds));
  return { folderEl, header };
}

function createWrapper(groupId: string, bookmarkIds: string[]) {
  const wrapperEl = document.createElement('div');
  wrapperEl.className = 'bookmark-list-wrapper';
  wrapperEl.setAttribute('data-group-id', groupId);
  for (const id of bookmarkIds) {
    const rowEl = document.createElement('div');
    rowEl.className = 'bookmark-row-item';
    rowEl.setAttribute('data-id', id);
    wrapperEl.appendChild(rowEl);
  }
  return wrapperEl;
}

describe('createHoverExpand', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('expands the hovered folder after the delay by replacing the transient set', () => {
    vi.useFakeTimers();
    const original = new Set(['other']);
    const transientIds = ref(original);
    const onExpand = vi.fn();
    const hover = createHoverExpand({ transientIds, onExpand, delayMs: 500 });

    hover.schedule('f1');
    vi.advanceTimersByTime(300);
    // 同一個資料夾重複懸停不會重新計時
    hover.schedule('f1');
    vi.advanceTimersByTime(200);

    expect(transientIds.value).not.toBe(original);
    expect([...transientIds.value]).toEqual(['other', 'f1']);
    expect([...original]).toEqual(['other']);
    expect(onExpand).toHaveBeenCalledWith('f1');
  });

  it('does not expand when the pointer leaves before the delay', () => {
    vi.useFakeTimers();
    const transientIds = ref(new Set<string>());
    const hover = createHoverExpand({ transientIds, delayMs: 500 });

    hover.schedule('f1');
    vi.advanceTimersByTime(400);
    hover.cancel();
    vi.advanceTimersByTime(500);

    expect(transientIds.value.size).toBe(0);
  });

  it('treats transiently expanded folders as expanded', () => {
    expect([...resolveEffectiveCollapsedIds(new Set(['a', 'b']), new Set(['b']))]).toEqual(['a']);
    expect(resolveEffectiveCollapsedIds(undefined, new Set()).size).toBe(0);
  });
});

describe('bookmark drag hover-expands collapsed folders', () => {
  beforeEach(() => {
    ensureHappyDomAnimations();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('expands a collapsed folder under the pointer and registers its rows mid-drag', async () => {
    const container = document.createElement('div');
    const accordion = document.createElement('div');
    accordion.className = 'bookmark-accordion-list';
    container.appendChild(accordion);
    const open = createFolder('g1', ['b1', 'b2']);
    const collapsed = createFolder('g2', null);
    accordion.append(open.folderEl, collapsed.folderEl);
    document.body.appendChild(container);

    const transientExpandedFolderIds = ref(new Set<string>());
    let hit: Element | null = collapsed.header;
    const onTransientExpand = vi.fn((folderId: string) => {
      // 模擬 Vue 依暫時展開狀態渲染出資料夾內容
      if (folderId === 'g2') collapsed.folderEl.appendChild(createWrapper('g2', ['b3']));
    });
    const controller = useBookmarkSortables({
      bookmarks: ref([]),
      groups: ref([
        { id: 'g1', name: 'G1', order: 0 },
        { id: 'g2', name: 'G2', order: 1 },
      ]),
      listRenderKey: ref(0),
      isDragging: ref(false),
      isOverTrash: ref(false),
      beginDrag: vi.fn(),
      endDrag: vi.fn(),
      execute: vi.fn(async () => true),
      containerRef: ref(container),
      collapsedGroupIds: ref(new Set(['g2'])),
      transientExpandedFolderIds,
      onTransientExpand,
      elementFromPoint: () => hit,
    });
    await controller.init();
    expect(registeredDroppableIds(controller.manager)).not.toContain(wrapperDropId('g2'));

    vi.useFakeTimers();
    await startDnd(controller.manager, bookmarkDragId('b2'));
    moveDnd(controller.manager, { x: 60, y: 140 });
    await flushDndTicks();
    vi.advanceTimersByTime(500);
    await flushDndTicks();

    expect([...transientExpandedFolderIds.value]).toEqual(['g2']);
    expect(onTransientExpand).toHaveBeenCalledWith('g2');
    const droppableIds = registeredDroppableIds(controller.manager);
    expect(droppableIds).toContain(wrapperDropId('g2'));
    expect(droppableIds).toContain(bookmarkDragId('b3'));
    // 拖曳中不重排既有書籤的索引
    const b1 = controller.manager.registry.draggables.get(bookmarkDragId('b1')) ?? null;
    expect(isSortable(b1) && b1.sortable.index).toBe(0);

    hit = null;
    await stopDnd(controller.manager, { canceled: true });
    expect(transientExpandedFolderIds.value.size).toBe(0);
    controller.dispose();
  });

  it('does not expand when hovering an already expanded folder or over the trash', async () => {
    const container = document.createElement('div');
    const accordion = document.createElement('div');
    accordion.className = 'bookmark-accordion-list';
    container.appendChild(accordion);
    const open = createFolder('g1', ['b1']);
    const collapsed = createFolder('g2', null);
    accordion.append(open.folderEl, collapsed.folderEl);
    document.body.appendChild(container);

    const transientExpandedFolderIds = ref(new Set<string>());
    let hit: Element | null = open.header;
    const isOverTrash = ref(false);
    const controller = useBookmarkSortables({
      bookmarks: ref([]),
      groups: ref([
        { id: 'g1', name: 'G1', order: 0 },
        { id: 'g2', name: 'G2', order: 1 },
      ]),
      listRenderKey: ref(0),
      isDragging: ref(false),
      isOverTrash,
      beginDrag: vi.fn(),
      endDrag: vi.fn(),
      execute: vi.fn(async () => true),
      containerRef: ref(container),
      collapsedGroupIds: ref(new Set(['g2'])),
      transientExpandedFolderIds,
      elementFromPoint: () => hit,
    });
    await controller.init();

    vi.useFakeTimers();
    await startDnd(controller.manager, bookmarkDragId('b1'));
    moveDnd(controller.manager, { x: 60, y: 140 });
    await flushDndTicks();
    vi.advanceTimersByTime(600);
    expect(transientExpandedFolderIds.value.size).toBe(0);

    hit = collapsed.header;
    isOverTrash.value = true;
    moveDnd(controller.manager, { x: 60, y: 160 });
    await flushDndTicks();
    vi.advanceTimersByTime(600);
    expect(transientExpandedFolderIds.value.size).toBe(0);

    await stopDnd(controller.manager, { canceled: true });
    controller.dispose();
  });
});

describe('folder drag chip', () => {
  beforeEach(() => {
    ensureHappyDomAnimations();
    document.body.innerHTML = '';
  });

  it('keeps a hover-expanded folder open after a bookmark is dropped into it', async () => {
    const container = document.createElement('div');
    const accordion = document.createElement('div');
    accordion.className = 'bookmark-accordion-list';
    container.appendChild(accordion);
    const open = createFolder('g1', ['b1', 'b2']);
    const collapsed = createFolder('g2', null);
    accordion.append(open.folderEl, collapsed.folderEl);
    document.body.appendChild(container);

    const collapsedGroupIds = ref(new Set(['g2']));
    const transientExpandedFolderIds = ref(new Set<string>());
    const hit: Element | null = collapsed.header;
    // 放下當下，暫時展開仍在：先正式展開才收回暫時展開，資料夾不會閃一下收合
    const revealFolder = vi.fn(async (folderId: string) => {
      expect(transientExpandedFolderIds.value.has(folderId)).toBe(true);
      collapsedGroupIds.value = new Set(
        [...collapsedGroupIds.value].filter((id) => id !== folderId),
      );
    });
    const controller = useBookmarkSortables({
      bookmarks: ref([]),
      groups: ref([
        { id: 'g1', name: 'G1', order: 0 },
        { id: 'g2', name: 'G2', order: 1 },
      ]),
      listRenderKey: ref(0),
      isDragging: ref(false),
      isOverTrash: ref(false),
      beginDrag: vi.fn(),
      endDrag: vi.fn(),
      execute: vi.fn(async () => true),
      containerRef: ref(container),
      collapsedGroupIds,
      transientExpandedFolderIds,
      onTransientExpand: (folderId) => {
        if (folderId === 'g2') collapsed.folderEl.appendChild(createWrapper('g2', []));
      },
      revealFolder,
      elementFromPoint: () => hit,
    });
    await controller.init();

    vi.useFakeTimers();
    await startDnd(controller.manager, bookmarkDragId('b2'));
    moveDnd(controller.manager, { x: 60, y: 140 });
    await flushDndTicks();
    vi.advanceTimersByTime(500);
    await flushDndTicks();
    // dnd-kit 把佔位列搬進 g2 的清單容器
    const source = controller.manager.registry.draggables.get(bookmarkDragId('b2')) ?? null;
    if (isSortable(source)) source.sortable.group = 'g2';

    await stopDnd(controller.manager);
    expect(revealFolder).toHaveBeenCalledWith('g2');
    expect(collapsedGroupIds.value.has('g2')).toBe(false);
    controller.dispose();
  });

  it('offsets the dragged folder to the lower right of the pointer and clears it afterwards', async () => {
    const container = document.createElement('div');
    const accordion = document.createElement('div');
    accordion.className = 'bookmark-accordion-list';
    container.appendChild(accordion);
    const folder = createFolder('g1', []);
    accordion.appendChild(folder.folderEl);
    document.body.appendChild(container);
    folder.folderEl.getBoundingClientRect = () =>
      ({ left: 20, top: 80, right: 420, bottom: 120, width: 400, height: 40 }) as DOMRect;

    const controller = useBookmarkSortables({
      bookmarks: ref([]),
      groups: ref([{ id: 'g1', name: 'G1', order: 0 }]),
      listRenderKey: ref(0),
      isDragging: ref(false),
      isOverTrash: ref(false),
      beginDrag: vi.fn(),
      endDrag: vi.fn(),
      execute: vi.fn(async () => true),
      containerRef: ref(container),
      elementFromPoint: () => null,
    });
    await controller.init();

    await startDnd(controller.manager, folderDragId('g1'), { x: 50, y: 100 });
    expect(folder.folderEl.style.getPropertyValue('--pxd-folder-drag-shift-x')).toBe('44px');
    expect(folder.folderEl.style.getPropertyValue('--pxd-folder-drag-shift-y')).toBe('30px');

    await stopDnd(controller.manager, { canceled: true });
    expect(folder.folderEl.style.getPropertyValue('--pxd-folder-drag-shift-x')).toBe('');
    expect(folder.folderEl.style.getPropertyValue('--pxd-folder-drag-shift-y')).toBe('');
    controller.dispose();
  });
});

describe('resolveTransientFoldersToKeep', () => {
  const groups = [
    { id: 'root' },
    { id: 'mid', parentId: 'root' },
    { id: 'leaf', parentId: 'mid' },
    { id: 'other' },
  ];

  it('keeps the target folder and its hover-expanded ancestors', () => {
    expect(
      resolveTransientFoldersToKeep(groups, new Set(['root', 'leaf', 'other']), {
        kind: 'bookmark',
        targetGroupId: 'leaf',
      }),
    ).toEqual(['leaf', 'root']);
  });

  it('keeps the parent for a folder placed before or after a child, and the target for inside', () => {
    const transient = new Set(['mid', 'leaf']);
    expect(
      resolveTransientFoldersToKeep(groups, transient, {
        kind: 'folder',
        intent: { targetFolderId: 'leaf', position: 'before' },
      }),
    ).toEqual(['mid']);
    expect(
      resolveTransientFoldersToKeep(groups, transient, {
        kind: 'folder',
        intent: { targetFolderId: 'leaf', position: 'inside' },
      }),
    ).toEqual(['leaf', 'mid']);
    expect(
      resolveTransientFoldersToKeep(groups, new Set(), {
        kind: 'bookmark',
        targetGroupId: 'leaf',
      }),
    ).toEqual([]);
  });
});

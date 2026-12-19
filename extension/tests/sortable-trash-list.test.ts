// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { compileStyle, parse } from 'vue/compiler-sfc';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, ref, type Ref } from 'vue';
import { Feedback, Scroller } from '@dnd-kit/dom';
import { isSortable } from '@dnd-kit/dom/sortable';
import {
  isPointInsideRect,
  moveListId,
  shouldPreventDragActivation,
  useSortableTrashList,
} from '@/components/sidebar/composables/useSortableTrashList';

const SCROLL_SELECTOR = '[data-pane="test-list"] [data-slot="sidebar-pane-scroll"]';

function compileScopedCss(filePath: string, scopeId = 'data-v-test1234'): string {
  const source = readFileSync(filePath, 'utf8');
  const { descriptor } = parse(source, { filename: filePath });
  return descriptor.styles
    .map(
      (style) =>
        compileStyle({
          source: style.content,
          filename: filePath,
          id: scopeId,
          scoped: Boolean(style.scoped),
        }).code,
    )
    .join('\n');
}

function draggableCount(session: ReturnType<typeof useSortableTrashList>): number {
  return Array.from(session.manager.registry.draggables).length;
}

function buildFixture(ids: string[]) {
  const sidebar = document.createElement('div');
  sidebar.className = 'pxd-sidebar-wrapper';
  sidebar.getBoundingClientRect = () =>
    ({
      left: 0,
      right: 360,
      top: 0,
      bottom: 800,
      width: 360,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;

  const scrollEl = document.createElement('div');
  scrollEl.setAttribute('data-pane', 'test-list');
  const scrollViewport = document.createElement('div');
  scrollViewport.setAttribute('data-slot', 'sidebar-pane-scroll');
  scrollEl.appendChild(scrollViewport);

  const listEl = document.createElement('ul');
  for (const id of ids) {
    const li = document.createElement('li');
    li.dataset.itemId = id;
    li.textContent = id;
    listEl.appendChild(li);
  }
  scrollViewport.appendChild(listEl);

  const trashEl = document.createElement('div');
  trashEl.className = 'drag-trash-zone';
  trashEl.getBoundingClientRect = () =>
    ({
      left: 372,
      right: 462,
      top: 80,
      bottom: 680,
      width: 90,
      height: 600,
      x: 372,
      y: 80,
      toJSON: () => ({}),
    }) as DOMRect;

  sidebar.appendChild(scrollEl);
  sidebar.appendChild(trashEl);
  document.body.appendChild(sidebar);

  return { sidebar, scrollViewport, listEl, trashEl };
}

function createTestSession(
  ids: string[],
  overrides: {
    handle?: string;
    filter?: string;
    canDrag?: Ref<boolean>;
    hasItems?: Ref<boolean>;
    idsRef?: Ref<string[]>;
  } = {},
) {
  const fixture = buildFixture(ids);
  const idsRef = overrides.idsRef ?? ref([...ids]);
  const onReorder = vi.fn();
  const onTrashDrop = vi.fn();

  const session = useSortableTrashList({
    listRef: ref<HTMLElement | null>(fixture.listEl),
    scrollSelector: SCROLL_SELECTOR,
    draggableSelector: '[data-item-id]',
    handle: overrides.handle,
    filter: overrides.filter,
    canDrag: overrides.canDrag ?? ref(true),
    hasItems: overrides.hasItems ?? ref(true),
    getItemId: (el) => el.dataset.itemId,
    getOrderedIds: () => idsRef.value,
    onReorder,
    onTrashDrop,
    scheduleDrop: (work) => {
      void work();
    },
  });
  session.setTrashZoneRef(fixture.trashEl);

  return {
    ...fixture,
    idsRef,
    session,
    onReorder,
    onTrashDrop,
  };
}

async function flushDnd() {
  for (let i = 0; i < 4; i += 1) {
    await nextTick();
    await Promise.resolve();
  }
}

async function startDrag(
  session: ReturnType<typeof useSortableTrashList>,
  id: string,
  x = 100,
  y = 100,
) {
  const draggable = session.manager.registry.draggables.get(id);
  expect(draggable).toBeDefined();
  session.manager.actions.start({
    source: draggable!,
    coordinates: { x, y },
  });
  await flushDnd();
  return draggable!;
}

async function stopDrag(session: ReturnType<typeof useSortableTrashList>, canceled = false) {
  // happy-dom lacks WAAPI Element.animate, so disable dropAnimation in headless stop when not already null
  const feedback = session.manager.registry.plugins.get(Feedback);
  if (feedback && feedback.dropAnimation === undefined) {
    feedback.dropAnimation = null;
  }
  session.manager.actions.stop({ canceled });
  await flushDnd();
}

describe('moveListId', () => {
  const ids = ['a', 'b', 'c', 'd'];

  it('moves an id down or up without mutating the input', () => {
    expect(moveListId(ids, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveListId(ids, 3, 1)).toEqual(['a', 'd', 'b', 'c']);
    expect(ids).toEqual(['a', 'b', 'c', 'd']);
  });

  it('keeps the order for no-op or out-of-range moves', () => {
    expect(moveListId(ids, 1, 1)).toEqual(ids);
    expect(moveListId(ids, -1, 2)).toEqual(ids);
    expect(moveListId(ids, 0, 9)).toEqual(ids);
  });
});

describe('isPointInsideRect & shouldPreventDragActivation', () => {
  it('detects whether pointer coordinates fall inside a non-empty rect', () => {
    const rect = { left: 372, right: 462, top: 80, bottom: 680 };
    expect(isPointInsideRect({ x: 400, y: 200 }, rect)).toBe(true);
    expect(isPointInsideRect({ x: 372, y: 80 }, rect)).toBe(true);
    expect(isPointInsideRect({ x: 371, y: 200 }, rect)).toBe(false);
    expect(isPointInsideRect({ x: 400, y: 79 }, rect)).toBe(false);
    expect(isPointInsideRect({ x: 0, y: 0 }, { left: 0, right: 0, top: 0, bottom: 0 })).toBe(false);
  });

  it('enforces handle and filter selectors bounded to sourceElement including composedPath', () => {
    const item = document.createElement('li');
    const handle = document.createElement('div');
    handle.setAttribute('data-pinned-item-toggle', '');
    const title = document.createElement('span');
    handle.appendChild(title);
    const button = document.createElement('button');
    const icon = document.createElement('span');
    button.appendChild(icon);
    handle.appendChild(button);
    const footer = document.createElement('div');
    item.appendChild(handle);
    item.appendChild(footer);

    const makeEvent = (target: Element) =>
      ({
        target,
        composedPath: () => [target, item],
      }) as unknown as Event;

    // Inside handle, not matching filter -> allowed
    expect(
      shouldPreventDragActivation(
        makeEvent(title),
        item,
        '[data-pinned-item-toggle]',
        'button, input',
      ),
    ).toBe(false);

    // Inside handle, but inside filtered button -> prevented
    expect(
      shouldPreventDragActivation(
        makeEvent(icon),
        item,
        '[data-pinned-item-toggle]',
        'button, input',
      ),
    ).toBe(true);

    // Outside handle -> prevented
    expect(
      shouldPreventDragActivation(
        makeEvent(footer),
        item,
        '[data-pinned-item-toggle]',
        'button, input',
      ),
    ).toBe(true);

    // Without handle, non-filtered button is allowed (StatGroupTemplate row toggle button)
    expect(shouldPreventDragActivation(makeEvent(icon), item, undefined, 'input')).toBe(false);
  });
});

describe('useSortableTrashList (@dnd-kit/dom)', () => {
  beforeEach(() => {
    if (typeof document.getAnimations !== 'function') {
      Object.defineProperty(document, 'getAnimations', {
        configurable: true,
        value: () => [],
      });
    }
    if (typeof Element.prototype.getAnimations !== 'function') {
      Object.defineProperty(Element.prototype, 'getAnimations', {
        configurable: true,
        value: () => [],
      });
    }
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('registers sortables, scopes AutoScroller to sidebar viewport, and blocks outside wheel on dragstart', async () => {
    const { scrollViewport, trashEl, session } = createTestSession(['a', 'b', 'c'], {
      handle: '.drag-handle',
      filter: 'button, input',
    });

    expect(draggableCount(session)).toBe(3);
    const scroller = session.manager.registry.plugins.get(Scroller);
    expect(Array.from(scroller?.getScrollableElements() ?? [])).toEqual([scrollViewport]);

    await startDrag(session, 'a');

    expect(session.isDragging.value).toBe(true);
    expect(trashEl.classList.contains('visible')).toBe(true);

    // Window scroll outside the list is prevented
    const outsideWheel = new Event('wheel', { cancelable: true, bubbles: true });
    window.dispatchEvent(outsideWheel);
    expect(outsideWheel.defaultPrevented).toBe(true);

    // Wheel inside the list scroll container is allowed
    const insideWheel = new Event('wheel', { cancelable: true, bubbles: true });
    scrollViewport.dispatchEvent(insideWheel);
    expect(insideWheel.defaultPrevented).toBe(false);

    await stopDrag(session, true);
    session.dispose();
  });

  it('tracks trash hover via pointer coordinates, disables dropAnimation, and calls onTrashDrop on drop over trash', async () => {
    const { trashEl, session, onReorder, onTrashDrop } = createTestSession(['a', 'b', 'c']);

    await startDrag(session, 'a', 100, 100);

    // Move into trash rect (372..462, 80..680)
    session.manager.actions.move({ to: { x: 400, y: 200 } });
    expect(session.isOverTrash.value).toBe(true);
    expect(trashEl.classList.contains('drag-hover')).toBe(true);

    // Move back outside trash rect -> hover clears
    session.manager.actions.move({ to: { x: 150, y: 200 } });
    expect(session.isOverTrash.value).toBe(false);
    expect(trashEl.classList.contains('drag-hover')).toBe(false);

    // Move back into trash rect and drop (without stubbing feedback.dropAnimation — production handler must set null)
    session.manager.actions.move({ to: { x: 410, y: 250 } });
    expect(session.isOverTrash.value).toBe(true);

    session.manager.actions.stop();
    await flushDnd();

    const feedback = session.manager.registry.plugins.get(Feedback);
    expect(feedback?.dropAnimation).toBeNull();
    expect(session.isDragging.value).toBe(false);
    expect(session.isOverTrash.value).toBe(false);
    expect(trashEl.classList.contains('visible')).toBe(false);
    expect(trashEl.classList.contains('drag-hover')).toBe(false);
    expect(onTrashDrop).toHaveBeenCalledWith('a');
    expect(onReorder).not.toHaveBeenCalled();

    session.dispose();
  });

  it('calls onReorder with moved ids on forward and backward drags', async () => {
    const { session, onReorder, onTrashDrop } = createTestSession(['a', 'b', 'c', 'd']);

    // Forward move: 'a' from index 0 -> 2
    const dragA = await startDrag(session, 'a', 100, 100);
    expect(isSortable(dragA)).toBe(true);
    if (isSortable(dragA)) {
      dragA.sortable.index = 2;
    }
    await stopDrag(session);

    expect(onReorder).toHaveBeenLastCalledWith(['b', 'c', 'a', 'd']);
    expect(onTrashDrop).not.toHaveBeenCalled();

    // Backward move: 'd' from index 3 -> 1
    const dragD = await startDrag(session, 'd', 100, 220);
    if (isSortable(dragD)) {
      dragD.sortable.index = 1;
    }
    await stopDrag(session);

    expect(onReorder).toHaveBeenLastCalledWith(['a', 'd', 'b', 'c']);
    expect(onTrashDrop).not.toHaveBeenCalled();

    session.dispose();
  });

  it('ignores canceled drags and unchanged indices without calling callbacks', async () => {
    const { session, onReorder, onTrashDrop } = createTestSession(['a', 'b', 'c']);

    // Unchanged index
    await startDrag(session, 'a', 100, 100);
    await stopDrag(session);
    expect(session.isDragging.value).toBe(false);
    expect(onReorder).not.toHaveBeenCalled();
    expect(onTrashDrop).not.toHaveBeenCalled();

    // Canceled while over trash and index changed
    const dragA = await startDrag(session, 'a', 100, 100);
    if (isSortable(dragA)) {
      dragA.sortable.index = 2;
    }
    session.manager.actions.move({ to: { x: 400, y: 200 } });
    expect(session.isOverTrash.value).toBe(true);
    await stopDrag(session, true);

    expect(session.isDragging.value).toBe(false);
    expect(session.isOverTrash.value).toBe(false);
    expect(onReorder).not.toHaveBeenCalled();
    expect(onTrashDrop).not.toHaveBeenCalled();

    session.dispose();
  });

  it('syncs canDrag into sortable disabled state and reconciles added/removed list items', async () => {
    const canDrag = ref(true);
    const idsRef = ref(['a', 'b']);
    const { listEl, session } = createTestSession(['a', 'b'], {
      canDrag,
      idsRef,
    });

    expect(session.manager.registry.draggables.get('a')?.disabled).toBe(false);

    canDrag.value = false;
    await nextTick();
    expect(session.manager.registry.draggables.get('a')?.disabled).toBe(true);

    canDrag.value = true;
    await nextTick();
    expect(session.manager.registry.draggables.get('a')?.disabled).toBe(false);

    // Add item 'c' and remove item 'a'
    listEl.firstElementChild?.remove();
    const itemC = document.createElement('li');
    itemC.dataset.itemId = 'c';
    listEl.appendChild(itemC);
    idsRef.value = ['b', 'c'];
    await nextTick();
    await nextTick();

    expect(session.manager.registry.draggables.has('a')).toBe(false);
    expect(session.manager.registry.draggables.has('b')).toBe(true);
    expect(session.manager.registry.draggables.has('c')).toBe(true);
    const dragB = session.manager.registry.draggables.get('b') ?? null;
    const dragC = session.manager.registry.draggables.get('c') ?? null;
    expect(isSortable(dragB) && dragB.index).toBe(0);
    expect(isSortable(dragC) && dragC.index).toBe(1);

    session.dispose();
  });

  it('cleans up active drag state, scroll lock, manager, and trash listeners on explicit dispose() mid-drag', async () => {
    const { trashEl, session } = createTestSession(['a', 'b']);

    await startDrag(session, 'a', 100, 100);
    session.manager.actions.move({ to: { x: 400, y: 200 } });
    expect(session.isDragging.value).toBe(true);
    expect(session.isOverTrash.value).toBe(true);
    expect(trashEl.classList.contains('visible')).toBe(true);
    expect(trashEl.classList.contains('drag-hover')).toBe(true);

    session.dispose();

    expect(draggableCount(session)).toBe(0);
    expect(session.isDragging.value).toBe(false);
    expect(session.isOverTrash.value).toBe(false);
    expect(trashEl.classList.contains('visible')).toBe(false);
    expect(trashEl.classList.contains('drag-hover')).toBe(false);

    const wheelAfterDispose = new Event('wheel', { cancelable: true, bubbles: true });
    window.dispatchEvent(wheelAfterDispose);
    expect(wheelAfterDispose.defaultPrevented).toBe(false);
  });

  it('initializes on component mount and cleans up mid-drag state on unmount with template refs', async () => {
    let exposedSession: ReturnType<typeof useSortableTrashList> | undefined;
    let mountedTrashEl: HTMLElement | null = null;
    const TestHost = defineComponent({
      setup() {
        const listRef = ref<HTMLElement | null>(null);
        exposedSession = useSortableTrashList({
          listRef,
          scrollSelector: SCROLL_SELECTOR,
          draggableSelector: '[data-item-id]',
          canDrag: ref(true),
          hasItems: ref(true),
          getItemId: (el) => el.dataset.itemId,
          getOrderedIds: () => ['a', 'b'],
          onReorder: vi.fn(),
          onTrashDrop: vi.fn(),
        });
        return () =>
          h('div', { class: 'pxd-sidebar-wrapper' }, [
            h('div', { 'data-pane': 'test-list' }, [
              h('div', { 'data-slot': 'sidebar-pane-scroll' }, [
                h(
                  'ul',
                  {
                    ref: (el: unknown) => {
                      listRef.value = el instanceof HTMLElement ? el : null;
                    },
                  },
                  [h('li', { 'data-item-id': 'a' }, 'a'), h('li', { 'data-item-id': 'b' }, 'b')],
                ),
              ]),
            ]),
            h('div', {
              class: 'drag-trash-zone',
              ref: (el: unknown) => {
                if (el instanceof HTMLElement) {
                  el.getBoundingClientRect = () =>
                    ({
                      left: 372,
                      right: 462,
                      top: 80,
                      bottom: 680,
                      width: 90,
                      height: 600,
                      x: 372,
                      y: 80,
                      toJSON: () => ({}),
                    }) as DOMRect;
                  mountedTrashEl = el;
                }
                exposedSession!.setTrashZoneRef(el);
              },
            }),
          ]);
      },
    });

    const mountTarget = document.createElement('div');
    document.body.appendChild(mountTarget);
    const app = createApp(TestHost);
    app.mount(mountTarget);
    await nextTick();
    await nextTick();

    expect(draggableCount(exposedSession!)).toBe(2);
    const trashEl = mountedTrashEl!;

    await startDrag(exposedSession!, 'a', 100, 100);
    exposedSession!.manager.actions.move({ to: { x: 400, y: 200 } });
    expect(exposedSession!.isDragging.value).toBe(true);
    expect(exposedSession!.isOverTrash.value).toBe(true);
    expect(trashEl.classList.contains('drag-hover')).toBe(true);

    app.unmount();

    expect(draggableCount(exposedSession!)).toBe(0);
    expect(exposedSession!.isDragging.value).toBe(false);
    expect(exposedSession!.isOverTrash.value).toBe(false);
    expect(trashEl.classList.contains('visible')).toBe(false);
    expect(trashEl.classList.contains('drag-hover')).toBe(false);
  });

  it('compiles PinnedItemPane and StatGroupTemplatePane scoped drag feedback styles with :deep()', () => {
    const pinnedCss = compileScopedCss(
      'components/sidebar/pinned-items/PinnedItemPane.vue',
      'data-v-pinned',
    );
    expect(pinnedCss).toContain('.pinned-items-pane[data-v-pinned] [data-dnd-placeholder]');
    expect(pinnedCss).toContain(
      '.pinned-items-pane[data-v-pinned] .pinned-item-row[data-dnd-dragging]',
    );
    expect(pinnedCss).toMatch(
      /\.pinned-items-pane\[data-v-pinned\]:has\(\.drag-trash-zone\.drag-hover\)\s+\.pinned-item-row\[data-dnd-placeholder\]/,
    );

    const templateCss = compileScopedCss(
      'components/sidebar/stat-group-templates/StatGroupTemplatePane.vue',
      'data-v-tpl',
    );
    expect(templateCss).toContain('.stat-group-template-pane[data-v-tpl] [data-dnd-placeholder]');
    expect(templateCss).toContain(
      '.stat-group-template-pane[data-v-tpl] .template-row-item[data-dnd-dragging]',
    );
    expect(templateCss).toMatch(
      /\.stat-group-template-pane\[data-v-tpl\]:has\(\.drag-trash-zone\.drag-hover\)\s+\.template-row-item\[data-dnd-placeholder\]/,
    );
    expect(pinnedCss).not.toContain('height: 0');
    expect(templateCss).not.toContain('height: 0');
  });

  it('cancels active drag on window Escape without mutating order and keeps entities draggable', async () => {
    const { session, onReorder, onTrashDrop } = createTestSession(['a', 'b', 'c']);

    await startDrag(session, 'a');
    expect(session.isDragging.value).toBe(true);

    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        bubbles: true,
        composed: true,
      }),
    );
    await flushDnd();

    expect(session.isDragging.value).toBe(false);
    expect(session.manager.dragOperation.status.idle).toBe(true);
    expect(onReorder).not.toHaveBeenCalled();
    expect(onTrashDrop).not.toHaveBeenCalled();
    expect(draggableCount(session)).toBe(3);

    session.dispose();
  });
});

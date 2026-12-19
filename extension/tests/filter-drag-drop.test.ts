// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Feedback } from '@dnd-kit/dom';
import { isSortable } from '@dnd-kit/dom/sortable';
import { createFilterDragDrop } from '@/entrypoints/content/logic/filter-drag-drop';
import { listenPoeEvent, parsePoeMoveStatFilter } from '@/utils/event-contracts';
import {
  ensureHappyDomAnimations,
  registeredDraggableIds,
  registeredDroppableIds,
  setSortablePlacement,
  startDnd,
  stopDnd,
} from './helpers/dnd-kit-test-driver';

function createStatFilterRow(testRowId: string): HTMLElement {
  const row = document.createElement('div');
  row.className = 'filter';
  row.dataset.testRow = testRowId;

  const handle = document.createElement('span');
  handle.className = 'input-group-btn';
  const btn = document.createElement('button');
  btn.type = 'button';
  handle.appendChild(btn);
  row.appendChild(handle);

  const input = document.createElement('input');
  input.className = 'form-control';
  row.appendChild(input);

  return row;
}

function createStatFilterPane(groupRowCounts: number[]): {
  pane: HTMLElement;
  groups: HTMLElement[];
  bodies: HTMLElement[];
  rowsByGroup: HTMLElement[][];
} {
  const pane = document.createElement('div');
  pane.className = 'search-advanced-pane brown';

  const groups: HTMLElement[] = [];
  const bodies: HTMLElement[] = [];
  const rowsByGroup: HTMLElement[][] = [];

  groupRowCounts.forEach((count, gIdx) => {
    const group = document.createElement('div');
    group.className = 'filter-group';

    const header = document.createElement('div');
    header.className = 'filter-group-header';
    group.appendChild(header);

    const body = document.createElement('div');
    body.className = 'filter-group-body';

    const rows: HTMLElement[] = [];
    for (let i = 0; i < count; i += 1) {
      const row = createStatFilterRow(`g${gIdx}-f${i}`);
      body.appendChild(row);
      rows.push(row);
    }

    // Official "+ Add Stat Filter" row (must never become draggable)
    const padded = document.createElement('div');
    padded.className = 'filter filter-padded';
    body.appendChild(padded);

    group.appendChild(body);
    pane.appendChild(group);
    groups.push(group);
    bodies.push(body);
    rowsByGroup.push(rows);
  });

  document.body.appendChild(pane);
  return { pane, groups, bodies, rowsByGroup };
}

describe('filter-drag-drop (@dnd-kit/dom)', () => {
  beforeEach(() => {
    ensureHappyDomAnimations();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  const settle = () => new Promise((r) => setTimeout(r, 20));

  it('syncs groups and real stat filters, excludes .filter-padded, and prunes removed nodes', () => {
    const { groups, bodies, rowsByGroup } = createStatFilterPane([2, 1]);
    const controller = createFilterDragDrop();

    controller.sync();

    expect(groups[0].getAttribute('data-poexd-group-idx')).toBe('0');
    expect(groups[1].getAttribute('data-poexd-group-idx')).toBe('1');
    expect(rowsByGroup[0][0].getAttribute('data-poexd-filter-idx')).toBe('0');
    expect(rowsByGroup[0][1].getAttribute('data-poexd-filter-idx')).toBe('1');
    expect(rowsByGroup[1][0].getAttribute('data-poexd-filter-idx')).toBe('0');

    // 3 real filter rows registered as draggables (excluding the 2 .filter-padded rows)
    expect(registeredDraggableIds(controller.manager)).toHaveLength(3);
    // 2 group bodies + 3 sortable rows = 5 droppables
    expect(registeredDroppableIds(controller.manager)).toHaveLength(5);

    // Remove second group and verify pruning preserves first group's entities
    const origFirstRowDraggable = Array.from(controller.manager.registry.draggables).find(
      (d) => d.element === rowsByGroup[0][0],
    );
    groups[1].remove();
    controller.sync();

    expect(registeredDraggableIds(controller.manager)).toHaveLength(2);
    expect(registeredDroppableIds(controller.manager)).toHaveLength(3);
    expect(
      Array.from(controller.manager.registry.draggables).find(
        (d) => d.element === rowsByGroup[0][0],
      ),
    ).toBe(origFirstRowDraggable);
    expect(
      Array.from(controller.manager.registry.droppables).find((d) => d.element === bodies[1]),
    ).toBeUndefined();

    controller.cleanup();
    expect(registeredDraggableIds(controller.manager)).toHaveLength(0);
    expect(registeredDroppableIds(controller.manager)).toHaveLength(0);
  });

  it('restricts pointer activation strictly to .input-group-btn handle', async () => {
    const { rowsByGroup } = createStatFilterPane([2]);
    document.body.setPointerCapture = vi.fn();
    const controller = createFilterDragDrop();
    controller.sync();

    const row0 = rowsByGroup[0][0];
    const input = row0.querySelector('input') as HTMLInputElement;
    const handleBtn = row0.querySelector('.input-group-btn button') as HTMLButtonElement;

    // 1. Pointerdown on input must NOT start drag
    input.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        composed: true,
        button: 0,
        buttons: 1,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
        clientX: 40,
        clientY: 40,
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
        clientX: 40,
        clientY: 80,
      }),
    );
    await settle();
    expect(controller.manager.dragOperation.status.idle).toBe(true);

    // 2. Pointerdown inside .input-group-btn activates drag cleanly
    handleBtn.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        composed: true,
        button: 0,
        buttons: 1,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
        clientX: 10,
        clientY: 40,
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
        clientX: 10,
        clientY: 80,
      }),
    );
    await settle();
    expect(controller.manager.dragOperation.status.dragging).toBe(true);

    controller.cleanup();
  });

  it('restores original DOM order and dispatches poexd-move-stat-filter on same-group reorder', async () => {
    const { bodies, rowsByGroup } = createStatFilterPane([3]);
    const controller = createFilterDragDrop();
    controller.sync();

    const events: Array<{
      fromGroup: number;
      fromFilter: number;
      toGroup: number;
      toFilter: number;
    }> = [];
    const unsub = listenPoeEvent('poexd-move-stat-filter', (raw) => {
      const parsed = parsePoeMoveStatFilter(raw);
      if (parsed) events.push(parsed);
    });

    const row2 = rowsByGroup[0][2];
    const draggable2 = Array.from(controller.manager.registry.draggables).find(
      (d) => d.element === row2,
    )!;

    await startDnd(controller.manager, String(draggable2.id));
    // Simulate @dnd-kit/dom moving row2 before row0
    bodies[0].insertBefore(row2, rowsByGroup[0][0]);
    setSortablePlacement(controller.manager, String(draggable2.id), { index: 0 });
    await stopDnd(controller.manager);
    await settle();

    // DOM must be restored to original Vue 2 order [g0-f0, g0-f1, g0-f2] before Vuex updates
    const domOrder = Array.from(bodies[0].querySelectorAll('.filter:not(.filter-padded)')).map(
      (el) => (el as HTMLElement).dataset.testRow,
    );
    expect(domOrder).toEqual(['g0-f0', 'g0-f1', 'g0-f2']);

    expect(events).toEqual([{ fromGroup: 0, fromFilter: 2, toGroup: 0, toFilter: 0 }]);

    unsub();
    controller.cleanup();
  });

  it('supports cross-group move into an empty group, restores original DOM, and dispatches payload', async () => {
    const { bodies, rowsByGroup } = createStatFilterPane([2, 0]);
    const controller = createFilterDragDrop();
    controller.sync();

    const events: Array<{
      fromGroup: number;
      fromFilter: number;
      toGroup: number;
      toFilter: number;
    }> = [];
    const unsub = listenPoeEvent('poexd-move-stat-filter', (raw) => {
      const parsed = parsePoeMoveStatFilter(raw);
      if (parsed) events.push(parsed);
    });

    const row0 = rowsByGroup[0][0];
    const draggable0 = Array.from(controller.manager.registry.draggables).find(
      (d) => d.element === row0,
    )!;
    const emptyBodyDroppable = Array.from(controller.manager.registry.droppables).find(
      (d) => d.element === bodies[1],
    )!;

    await startDnd(controller.manager, String(draggable0.id));
    // Hover over empty group body Droppable -> dragover moves row0 into group 1 before .filter-padded
    await controller.manager.actions.setDropTarget(emptyBodyDroppable.id);
    await settle();

    expect(bodies[1].contains(row0)).toBe(true);
    // .filter-padded stays as the last element (row0 + clone placeholder sit before it)
    expect(bodies[1].lastElementChild?.classList.contains('filter-padded')).toBe(true);

    await stopDnd(controller.manager);
    await settle();

    // Original DOM restored in group 0; group 1 has no orphan row
    expect(
      Array.from(bodies[0].querySelectorAll('.filter:not(.filter-padded)')).map(
        (el) => (el as HTMLElement).dataset.testRow,
      ),
    ).toEqual(['g0-f0', 'g0-f1']);
    expect(bodies[1].querySelectorAll('.filter:not(.filter-padded)')).toHaveLength(0);

    expect(events).toEqual([{ fromGroup: 0, fromFilter: 0, toGroup: 1, toFilter: 0 }]);

    unsub();
    controller.cleanup();
  });

  it('re-enables collision detection when setDropTarget rejects during a cross-group move', async () => {
    const { bodies, rowsByGroup } = createStatFilterPane([2, 0]);
    const controller = createFilterDragDrop();
    controller.sync();
    const { manager } = controller;
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const row0 = rowsByGroup[0][0];
    const draggable0 = Array.from(manager.registry.draggables).find((d) => d.element === row0)!;
    const emptyBodyDroppable = Array.from(manager.registry.droppables).find(
      (d) => d.element === bodies[1],
    )!;

    await startDnd(manager, String(draggable0.id));

    // 測試自己的 setDropTarget 正常進行以觸發 dragover；dragover 內部的 setDropTarget 則失敗
    const original = manager.actions.setDropTarget.bind(manager.actions);
    const setDropTarget = vi
      .spyOn(manager.actions, 'setDropTarget')
      .mockImplementationOnce(original)
      .mockImplementationOnce(() => Promise.reject(new Error('boom')));

    await manager.actions.setDropTarget(emptyBodyDroppable.id);
    await settle();

    expect(setDropTarget).toHaveBeenCalledTimes(2);
    expect(bodies[1].contains(row0)).toBe(true);
    expect(manager.collisionObserver.isDisabled()).toBe(false);
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining('詞綴跨群組拖曳設定放置目標失敗'),
      expect.any(Error),
    );

    setDropTarget.mockRestore();
    await stopDnd(manager, { canceled: true });
    await settle();
    consoleError.mockRestore();
    controller.cleanup();
  });

  it('cancels on window Escape without dispatching poexd-move-stat-filter and restores DOM', async () => {
    const { bodies, rowsByGroup } = createStatFilterPane([2]);
    const controller = createFilterDragDrop();
    controller.sync();

    const dispatched = vi.fn();
    const unsub = listenPoeEvent('poexd-move-stat-filter', dispatched);

    const row1 = rowsByGroup[0][1];
    const draggable1 = Array.from(controller.manager.registry.draggables).find(
      (d) => d.element === row1,
    )!;

    await startDnd(controller.manager, String(draggable1.id));
    bodies[0].insertBefore(row1, rowsByGroup[0][0]);
    setSortablePlacement(controller.manager, String(draggable1.id), { index: 0 });

    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        bubbles: true,
        composed: true,
      }),
    );
    await settle();

    expect(dispatched).not.toHaveBeenCalled();
    expect(controller.manager.dragOperation.status.idle).toBe(true);
    expect(
      Array.from(bodies[0].querySelectorAll('.filter:not(.filter-padded)')).map(
        (el) => (el as HTMLElement).dataset.testRow,
      ),
    ).toEqual(['g0-f0', 'g0-f1']);

    unsub();
    controller.cleanup();
  });

  it('cancels pending drop work cleanly when cleanup() is called mid-drag', async () => {
    const { bodies, rowsByGroup } = createStatFilterPane([2]);
    const controller = createFilterDragDrop();
    controller.sync();

    const dispatched = vi.fn();
    const unsub = listenPoeEvent('poexd-move-stat-filter', dispatched);

    const row1 = rowsByGroup[0][1];
    const draggable1 = Array.from(controller.manager.registry.draggables).find(
      (d) => d.element === row1,
    )!;

    await startDnd(controller.manager, String(draggable1.id));
    bodies[0].insertBefore(row1, rowsByGroup[0][0]);
    setSortablePlacement(controller.manager, String(draggable1.id), { index: 0 });

    controller.cleanup();
    await settle();

    expect(dispatched).not.toHaveBeenCalled();
    expect(registeredDraggableIds(controller.manager)).toHaveLength(0);

    unsub();
  });

  it('plays FLIP animation on shifted headers/padded rows and inserts at top when entering non-empty group from above', async () => {
    const { groups, bodies, rowsByGroup } = createStatFilterPane([2, 2]);
    const header1 = groups[1].querySelector('.filter-group-header') as HTMLElement;
    const padded0 = bodies[0].querySelector('.filter-padded') as HTMLElement;

    // Mock layout geometry: dynamically compute tops based on current DOM child order
    const ROW_H = 34;
    const HEADER_H = 32;
    const computeTop = (target: HTMLElement): number => {
      let y = 0;
      for (const g of groups) {
        const h = g.querySelector('.filter-group-header') as HTMLElement;
        if (target === h) return y;
        y += HEADER_H;
        const b = g.querySelector('.filter-group-body') as HTMLElement;
        for (const child of Array.from(b.children) as HTMLElement[]) {
          if (child.hasAttribute('data-dnd-dragging')) continue;
          if (target === child) return y;
          y += ROW_H;
        }
      }
      return y;
    };

    const allEls = [
      ...groups.map((g) => g.querySelector('.filter-group-header') as HTMLElement),
      ...bodies.map((b) => b.querySelector('.filter-padded') as HTMLElement),
      ...rowsByGroup.flat(),
    ];
    for (const el of allEls) {
      el.getBoundingClientRect = () => {
        const top = computeTop(el);
        const height = el.classList.contains('filter-group-header') ? HEADER_H : ROW_H;
        return new DOMRect(0, top, 400, height);
      };
    }

    const headerAnimateSpy = vi.spyOn(header1, 'animate');
    const paddedAnimateSpy = vi.spyOn(padded0, 'animate');

    const controller = createFilterDragDrop();
    controller.sync();

    const row0 = rowsByGroup[0][0];
    const draggable0 = Array.from(controller.manager.registry.draggables).find(
      (d) => d.element === row0,
    )!;
    const body1Droppable = Array.from(controller.manager.registry.droppables).find(
      (d) => d.element === bodies[1],
    )!;

    await startDnd(controller.manager, String(draggable0.id));
    // Place pointer above the midpoint of group 1's first row so insertion should land at index 0
    const row1_0Top = computeTop(rowsByGroup[1][0]);
    controller.manager.dragOperation.position.current = { x: 100, y: row1_0Top + 2 };

    await controller.manager.actions.setDropTarget(body1Droppable.id);
    await settle();

    // row0 (or its proxy placeholder) was inserted at index 0 of group 1, BEFORE g1-f0
    expect(isSortable(draggable0)).toBe(true);
    if (isSortable(draggable0)) {
      expect(draggable0.sortable.group).not.toBeUndefined();
      expect(draggable0.sortable.index).toBe(0);
    }
    // Group 0 shrank by 34px -> header1 and padded0 shifted up by 34px and received FLIP animations
    expect(headerAnimateSpy).toHaveBeenCalledWith(
      { translate: ['0px 34px 0', '0px 0px 0'] },
      expect.objectContaining({ duration: 150 }),
    );
    expect(paddedAnimateSpy).toHaveBeenCalledWith(
      { translate: ['0px 34px 0', '0px 0px 0'] },
      expect.objectContaining({ duration: 150 }),
    );

    controller.cleanup();
  });

  it('defers DOM restoration and Vuex dispatch until data-dnd-dragging is cleared after dropAnimation', async () => {
    const { bodies, rowsByGroup } = createStatFilterPane([2]);
    const controller = createFilterDragDrop();
    controller.sync();

    const events: Array<{
      fromGroup: number;
      fromFilter: number;
      toGroup: number;
      toFilter: number;
    }> = [];
    const unsub = listenPoeEvent('poexd-move-stat-filter', (raw) => {
      const parsed = parsePoeMoveStatFilter(raw);
      if (parsed) events.push(parsed);
    });

    const row1 = rowsByGroup[0][1];
    const draggable1 = Array.from(controller.manager.registry.draggables).find(
      (d) => d.element === row1,
    )!;

    await startDnd(controller.manager, String(draggable1.id));
    await settle();
    controller.manager.actions.move({ by: { x: 0, y: -40 } });
    bodies[0].insertBefore(row1, rowsByGroup[0][0]);
    setSortablePlacement(controller.manager, String(draggable1.id), { index: 0 });

    // Hold Feedback's dropAnimation open until we explicitly finish it
    let finishDropAnim: (() => void) | undefined;
    const dropAnimFinished = new Promise<void>((resolve) => {
      finishDropAnim = resolve;
    });
    const feedback = controller.manager.registry.plugins.get(Feedback)!;
    feedback.dropAnimation = () => dropAnimFinished;

    const stopPromise = stopDnd(controller.manager);
    await settle();

    // Still animating -> Feedback has not removed data-dnd-dragging from the overlay yet, so Vuex dispatch must wait
    const overlayEl = feedback.overlay;
    expect(overlayEl?.hasAttribute('data-dnd-dragging')).toBe(true);
    expect(row1.classList.contains('poexd-sortable-ghost')).toBe(true);
    expect(events).toHaveLength(0);

    // Feedback finishes dropAnimation -> removes data-dnd-dragging -> finalizeDrop runs and removes overlay
    finishDropAnim?.();
    await stopPromise;
    await settle();

    expect(feedback.overlay).toBeUndefined();
    expect(overlayEl?.isConnected).toBe(false);
    expect(row1.classList.contains('poexd-sortable-ghost')).toBe(false);
    expect(events).toEqual([{ fromGroup: 0, fromFilter: 1, toGroup: 0, toFilter: 0 }]);
    expect(
      Array.from(bodies[0].querySelectorAll('.filter:not(.filter-padded)')).map(
        (el) => (el as HTMLElement).dataset.testRow,
      ),
    ).toEqual(['g0-f0', 'g0-f1']);

    unsub();
    controller.cleanup();
  });

  it('uses a cloned Feedback.overlay so the official Vue 3 stat filter element never receives Popover toggle events', async () => {
    const { pane, rowsByGroup } = createStatFilterPane([2]);
    const row0 = rowsByGroup[0][0];
    const row0Input = row0.querySelector('input')!;
    row0Input.value = '42';

    // 模擬官方 Vue 3（pathofexile2.com）ItemFilter 未宣告 emits 時，@toggle 透傳綁在根節點 div.filter 上的監聽器
    const vueFallthroughToggleSpy = vi.fn();
    row0.addEventListener('toggle', vueFallthroughToggleSpy);

    // 模擬瀏覽器 Popover API：呼叫 showPopover 會在元素上派發原生 toggle 事件
    let popoverOpen = false;
    const origMatches = row0.matches.bind(row0);
    vi.spyOn(row0, 'matches').mockImplementation((sel: string) =>
      sel === ':popover-open' ? popoverOpen : origMatches(sel),
    );
    const showPopoverSpy = vi.fn(() => {
      popoverOpen = true;
      row0.dispatchEvent(new Event('toggle', { bubbles: false }));
    });
    const hidePopoverSpy = vi.fn(() => {
      popoverOpen = false;
      row0.dispatchEvent(new Event('toggle', { bubbles: false }));
    });
    Object.defineProperty(row0, 'showPopover', {
      configurable: true,
      writable: true,
      value: showPopoverSpy,
    });
    Object.defineProperty(row0, 'hidePopover', {
      configurable: true,
      writable: true,
      value: hidePopoverSpy,
    });

    const controller = createFilterDragDrop();
    controller.sync();

    const feedback = controller.manager.registry.plugins.get(Feedback)!;
    const draggable0 = Array.from(controller.manager.registry.draggables).find(
      (d) => d.element === row0,
    )!;

    await startDnd(controller.manager, String(draggable0.id));
    await settle();

    // Feedback 必須使用包在獨立 overlay host 內的複本，既不觸發官方元素 popover toggle，也不成為 pane 直接子元素吃到 margin-top
    const overlayEl = feedback.overlay;
    expect(overlayEl).toBeInstanceOf(HTMLElement);
    expect(overlayEl).not.toBe(row0);
    expect(overlayEl?.parentElement?.hasAttribute('data-poexd-drag-overlay-host')).toBe(true);
    expect(overlayEl?.parentElement?.parentElement).toBe(pane);
    expect(overlayEl?.querySelector('input')?.value).toBe('42');
    expect(row0.hasAttribute('popover')).toBe(false);
    expect(row0.classList.contains('poexd-sortable-ghost')).toBe(true);
    expect(showPopoverSpy).not.toHaveBeenCalled();

    await stopDnd(controller.manager);
    await settle();
    expect(hidePopoverSpy).not.toHaveBeenCalled();
    expect(vueFallthroughToggleSpy).not.toHaveBeenCalled();
    expect(feedback.overlay).toBeUndefined();
    expect(overlayEl?.isConnected).toBe(false);
    expect(pane.querySelector('[data-poexd-drag-overlay-host]')).toBeNull();
    expect(row0.classList.contains('poexd-sortable-ghost')).toBe(false);

    controller.cleanup();
  });

  it('re-syncs newly mounted target row after cross-group dropAnimation so it can be dragged again immediately', async () => {
    const { bodies, rowsByGroup } = createStatFilterPane([2, 0]);
    const controller = createFilterDragDrop();
    controller.sync();

    const row0 = rowsByGroup[0][0];
    const draggable0 = Array.from(controller.manager.registry.draggables).find(
      (d) => d.element === row0,
    )!;
    const body1Droppable = Array.from(controller.manager.registry.droppables).find(
      (d) => d.element === bodies[1],
    )!;

    // 模擬官方 Vue 3 收到 poexd-move-stat-filter 後，於微任務卸載來源群組舊列並在目標群組掛載全新 DOM 節點
    let newlyMountedRow: HTMLElement | null = null;
    const unsub = listenPoeEvent('poexd-move-stat-filter', () => {
      queueMicrotask(() => {
        row0.remove();
        newlyMountedRow = createStatFilterRow('g1-mounted');
        bodies[1].insertBefore(newlyMountedRow, bodies[1].querySelector('.filter-padded'));
      });
    });

    await startDnd(controller.manager, String(draggable0.id));
    await settle();
    await controller.manager.actions.setDropTarget(body1Droppable.id);
    await settle();

    let finishDropAnim: (() => void) | undefined;
    const dropAnimFinished = new Promise<void>((resolve) => {
      finishDropAnim = resolve;
    });
    const feedback = controller.manager.registry.plugins.get(Feedback)!;
    feedback.dropAnimation = () => dropAnimFinished;

    const stopPromise = stopDnd(controller.manager);
    await settle();
    finishDropAnim?.();
    await stopPromise;
    await settle();

    expect(newlyMountedRow).not.toBeNull();
    // 即使外部 MutationObserver 尚未補跑，drop 收尾本身也必須等 status 回到 idle 並完成新列註冊
    expect(controller.manager.dragOperation.status.idle).toBe(true);
    const newDraggable = Array.from(controller.manager.registry.draggables).find(
      (d) => d.element === newlyMountedRow,
    );
    expect(newDraggable).toBeDefined();
    expect(newlyMountedRow!.getAttribute('data-poexd-filter-idx')).toBe('0');

    // 驗證新掛載的詞綴列可立即再次啟動拖曳
    await startDnd(controller.manager, String(newDraggable!.id));
    await settle();
    expect(feedback.overlay?.hasAttribute('data-dnd-dragging')).toBe(true);
    await stopDnd(controller.manager, { canceled: true });
    await settle();

    unsub();
    controller.cleanup();
  });

  it('flushes pendingSync once status returns to idle after a canceled drag without dropAnimation', async () => {
    const { bodies, rowsByGroup } = createStatFilterPane([1]);
    const controller = createFilterDragDrop();
    controller.sync();

    const row0 = rowsByGroup[0][0];
    const draggable0 = Array.from(controller.manager.registry.draggables).find(
      (d) => d.element === row0,
    )!;

    await startDnd(controller.manager, String(draggable0.id));
    await settle();

    // 模擬拖曳期間外部新增了一列並呼叫 sync()（此時非 idle，應排入 pendingSync 並於取消回到 idle 後自動補跑）
    const addedRow = createStatFilterRow('g0-added');
    bodies[0].insertBefore(addedRow, bodies[0].querySelector('.filter-padded'));
    controller.sync();
    expect(addedRow.getAttribute('data-poexd-filter-idx')).toBeNull();

    await stopDnd(controller.manager, { canceled: true });
    await settle();

    expect(controller.manager.dragOperation.status.idle).toBe(true);
    expect(addedRow.getAttribute('data-poexd-filter-idx')).toBe('1');
    const addedDraggable = Array.from(controller.manager.registry.draggables).find(
      (d) => d.element === addedRow,
    );
    expect(addedDraggable).toBeDefined();

    controller.cleanup();
  });

  it('defers post-move sync until after microtasks so moved drops only scan DOM once', async () => {
    const { bodies, rowsByGroup } = createStatFilterPane([2, 0]);
    const controller = createFilterDragDrop();
    controller.sync();

    const row0 = rowsByGroup[0][0];
    const draggable0 = Array.from(controller.manager.registry.draggables).find(
      (d) => d.element === row0,
    )!;
    const body1Droppable = Array.from(controller.manager.registry.droppables).find(
      (d) => d.element === bodies[1],
    )!;

    const querySpy = vi.spyOn(document, 'querySelectorAll');
    const countGroupScans = () =>
      querySpy.mock.calls.filter(([sel]) => sel === '.search-advanced-pane.brown .filter-group')
        .length;

    await startDnd(controller.manager, String(draggable0.id));
    await controller.manager.actions.setDropTarget(body1Droppable.id);
    await settle();

    const scansBeforeStop = countGroupScans();
    await stopDnd(controller.manager);
    await settle();

    expect(countGroupScans() - scansBeforeStop).toBe(1);

    querySpy.mockRestore();
    controller.cleanup();
  });
});

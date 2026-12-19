import {
  getCurrentInstance,
  getCurrentScope,
  nextTick,
  onMounted,
  onScopeDispose,
  onUnmounted,
  readonly,
  watch,
  type ComputedRef,
  type DeepReadonly,
  type Ref,
} from 'vue';
import {
  AutoScroller,
  Cursor,
  DragDropManager,
  Feedback,
  PointerActivationConstraints,
  PreventSelection,
} from '@dnd-kit/dom';
import { Sortable, isSortable } from '@dnd-kit/dom/sortable';
import {
  CancellablePointerSensor,
  SIDEBAR_DROP_ANIMATION,
  SIDEBAR_SORTABLE_TRANSITION,
  attachWindowEscapeCancel,
  cancelActiveSidebarDrag,
  createPendingDropQueue,
  isPointInsideRect,
  observeDropAnimationEnd,
  resolveDragMovePoint,
  scopeSidebarScroller,
  shouldPreventDragActivation,
  type Point2D,
  type ScheduleDropFn,
} from './dnd-kit-shared';
import { scheduleAfterSortableDrop, useDragTrash } from './useDragTrash';

export { isPointInsideRect, shouldPreventDragActivation, type Point2D, type ScheduleDropFn };

/**
 * 依拖曳起訖索引回傳重新排序後的 ID 陣列（純函式）。
 */
export function moveListId(ids: readonly string[], fromIndex: number, toIndex: number): string[] {
  const next = [...ids];
  if (fromIndex < 0 || fromIndex >= next.length || toIndex < 0 || toIndex >= next.length) {
    return next;
  }
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export interface SortableTrashListOptions {
  listRef: Readonly<Ref<HTMLElement | null>>;
  scrollSelector: string;
  draggableSelector: string;
  handle?: string;
  filter?: string;
  canDrag: Readonly<Ref<boolean>>;
  hasItems: Readonly<Ref<boolean>>;
  getItemId: (el: HTMLElement) => string | undefined;
  getOrderedIds: () => readonly string[];
  onReorder: (nextIds: string[]) => void | Promise<void>;
  onTrashDrop?: (itemId: string) => void | Promise<void>;
  scheduleDrop?: ScheduleDropFn;
}

export interface SortableTrashListSession {
  setTrashZoneRef: (target: unknown) => void;
  isDragging: DeepReadonly<Ref<boolean>>;
  isOverTrash: DeepReadonly<Ref<boolean>>;
  trashStyle: ComputedRef<Record<string, string>>;
  dispose: () => void;
  /** 供整合測試檢視或驅動底層 @dnd-kit/dom 管理器。 */
  manager: DragDropManager;
}

export function useSortableTrashList(options: SortableTrashListOptions): SortableTrashListSession {
  const dragTrash = useDragTrash(options.scrollSelector);

  const manager = new DragDropManager({
    sensors: [
      CancellablePointerSensor.configure({
        activationConstraints: [new PointerActivationConstraints.Distance({ value: 5 })],
        preventActivation: (event, source) =>
          shouldPreventDragActivation(event, source.element, options.handle, options.filter),
      }),
    ],
    plugins: [
      AutoScroller.configure({
        threshold: { x: 0, y: 0.12 },
      }),
      Cursor,
      Feedback.configure({
        feedback: 'clone',
        dropAnimation: SIDEBAR_DROP_ANIMATION,
      }),
      PreventSelection,
    ],
  });

  manager.renderer = {
    get rendering() {
      return nextTick();
    },
  };

  scopeSidebarScroller(manager, () =>
    options.listRef.value?.closest<HTMLElement>(options.scrollSelector),
  );

  const sortableMap = new Map<HTMLElement, Sortable>();
  let listObserver: MutationObserver | null = null;
  let observedListEl: HTMLElement | null = null;
  let disconnectDropEndObserver: (() => void) | null = null;
  let removeEscapeCancel: (() => void) | null = null;
  let disposed = false;
  let pendingSync = false;
  let syncQueued = false;

  const dropQueue = createPendingDropQueue(
    options.scheduleDrop ?? scheduleAfterSortableDrop,
    () => disposed,
  );

  const clearDropEndObserver = () => {
    disconnectDropEndObserver?.();
    disconnectDropEndObserver = null;
  };

  const clearEscapeCancel = () => {
    removeEscapeCancel?.();
    removeEscapeCancel = null;
  };

  const destroySortables = () => {
    for (const sortable of sortableMap.values()) {
      sortable.destroy();
    }
    sortableMap.clear();
  };

  const disconnectObserver = () => {
    listObserver?.disconnect();
    listObserver = null;
    observedListEl = null;
  };

  const syncItems = () => {
    if (disposed) return;
    const listEl = options.listRef.value;
    if (!listEl) {
      disconnectObserver();
      destroySortables();
      return;
    }

    if (listEl !== observedListEl) {
      disconnectObserver();
      if (typeof MutationObserver !== 'undefined') {
        listObserver = new MutationObserver((mutations) => {
          if (disposed) return;
          const hasRelevantChange = mutations.some((mutation) =>
            [...mutation.addedNodes, ...mutation.removedNodes].some(
              (node) => node instanceof HTMLElement && node.matches(options.draggableSelector),
            ),
          );
          if (hasRelevantChange) {
            scheduleSync();
          }
        });
        listObserver.observe(listEl, { childList: true });
        observedListEl = listEl;
      }
    }

    if (!manager.dragOperation.status.idle) {
      pendingSync = true;
      return;
    }

    pendingSync = false;
    const itemElements = Array.from(listEl.children).filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement &&
        !child.hasAttribute('data-dnd-placeholder') &&
        child.matches(options.draggableSelector),
    );
    const activeElements = new Set(itemElements);

    for (const [el, sortable] of sortableMap.entries()) {
      if (!activeElements.has(el)) {
        sortable.destroy();
        sortableMap.delete(el);
      }
    }

    const disabled = !options.canDrag.value;
    itemElements.forEach((el, index) => {
      const id = options.getItemId(el);
      if (!id) return;
      const existing = sortableMap.get(el);
      if (existing) {
        existing.id = id;
        existing.index = index;
        existing.disabled = disabled;
      } else {
        const sortable = new Sortable(
          {
            id,
            index,
            element: el,
            disabled,
            transition: SIDEBAR_SORTABLE_TRANSITION,
          },
          manager,
        );
        sortable.register();
        sortableMap.set(el, sortable);
      }
    });
  };

  const scheduleSync = () => {
    if (disposed || syncQueued) return;
    syncQueued = true;
    void nextTick(() => {
      syncQueued = false;
      syncItems();
    });
  };

  const unsubDragStart = manager.monitor.addEventListener('dragstart', () => {
    if (disposed) return;
    clearDropEndObserver();
    const feedback = manager.registry.plugins.get(Feedback);
    if (feedback) {
      feedback.dropAnimation = undefined;
    }
    clearEscapeCancel();
    removeEscapeCancel = attachWindowEscapeCancel(manager);
    dragTrash.beginDrag();
  });

  const unsubDragMove = manager.monitor.addEventListener('dragmove', (event) => {
    if (disposed || !dragTrash.isDragging.value) return;
    dragTrash.updateHoverFromPoint(resolveDragMovePoint(manager, event));
  });

  const unsubDragEnd = manager.monitor.addEventListener('dragend', (event) => {
    if (disposed) return;
    clearEscapeCancel();
    const droppedOverTrash = dragTrash.isOverTrash.value;
    const canceled = Boolean(event.canceled);
    const source = event.operation.source;
    const itemId = source ? String(source.id) : undefined;
    const oldIndex = isSortable(source) ? source.initialIndex : undefined;
    const newIndex = isSortable(source) ? source.index : undefined;

    if (canceled || droppedOverTrash) {
      const feedback = manager.registry.plugins.get(Feedback);
      if (feedback) {
        feedback.dropAnimation = null;
      }
    }

    dragTrash.endDrag();
    pendingSync = true;

    clearDropEndObserver();
    disconnectDropEndObserver = observeDropAnimationEnd(source?.element, () => {
      disconnectDropEndObserver = null;
      if (!disposed && pendingSync) {
        scheduleSync();
      }
    });

    const ids = options.getOrderedIds();
    dropQueue.enqueue(async () => {
      try {
        if (canceled) return;
        if (droppedOverTrash) {
          if (itemId) await options.onTrashDrop?.(itemId);
          return;
        }
        if (typeof oldIndex !== 'number' || typeof newIndex !== 'number' || newIndex === oldIndex) {
          return;
        }
        await options.onReorder(moveListId(ids, oldIndex, newIndex));
      } finally {
        if (!disposed && pendingSync) {
          scheduleSync();
        }
      }
    });
  });

  const stopCanDragWatch = watch(options.canDrag, (enabled) => {
    for (const sortable of sortableMap.values()) {
      sortable.disabled = !enabled;
    }
  });

  const stopListWatch = watch(
    [options.listRef, options.hasItems, () => options.getOrderedIds().join('\0')],
    scheduleSync,
    { flush: 'post' },
  );

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clearEscapeCancel();
    clearDropEndObserver();
    dropQueue.cancelAll();
    if (!manager.dragOperation.status.idle) {
      cancelActiveSidebarDrag(manager);
    }
    stopCanDragWatch();
    stopListWatch();
    unsubDragStart();
    unsubDragMove();
    unsubDragEnd();
    disconnectObserver();
    destroySortables();
    manager.destroy();
    dragTrash.dispose();
  };

  if (getCurrentInstance()) {
    onMounted(scheduleSync);
    onUnmounted(dispose);
  } else {
    syncItems();
    if (getCurrentScope()) {
      onScopeDispose(dispose);
    }
  }

  return {
    setTrashZoneRef: dragTrash.setTrashZoneRef,
    isDragging: readonly(dragTrash.isDragging),
    isOverTrash: readonly(dragTrash.isOverTrash),
    trashStyle: dragTrash.trashStyle,
    dispose,
    manager,
  };
}

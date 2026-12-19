import {
  AutoScroller,
  Cursor,
  DragDropManager,
  Droppable,
  Feedback,
  PointerActivationConstraints,
  PreventSelection,
} from '@dnd-kit/dom';
import { Sortable, isSortable } from '@dnd-kit/dom/sortable';
import {
  CancellablePointerSensor,
  attachWindowEscapeCancel,
  cancelActiveSidebarDrag,
  createPendingDropQueue,
  observeDropAnimationEnd,
  shouldPreventDragActivation,
} from '@/components/sidebar/composables/dnd-kit-shared';
import { DND_OVERLAY_ATTR, FILTER_OVERLAY_HOST_ATTR } from './filter-observer';
import { dispatchPoeEvent, serializePoeMoveStatFilter } from '@/utils/event-contracts';

export interface FilterDragDrop {
  sync(): void;
  cleanup(): void;
  /** 供單元測試檢視或驅動底層 @dnd-kit/dom 管理器。 */
  readonly manager: DragDropManager;
}

const FILTER_PANE_SELECTOR = '.search-advanced-pane.brown';
const FILTER_GROUP_SELECTOR = '.search-advanced-pane.brown .filter-group';
const FILTER_ROW_SELECTOR = '.filter:not(.filter-padded)';
const FILTER_HANDLE_SELECTOR = '.input-group-btn';
const FILTER_GHOST_CLASS = 'poexd-sortable-ghost';
const FILTER_GROUP_COLLISION_PRIORITY_LOW = 1;

const FILTER_SORTABLE_TRANSITION = {
  duration: 150,
  easing: 'cubic-bezier(0.25, 1, 0.5, 1)',
  idle: false,
} as const;

const FILTER_DROP_ANIMATION = {
  duration: 150,
  easing: 'ease',
} as const;

interface FilterGroupBodyData {
  kind: 'filter-group-body';
  groupKey: string;
  bodyEl: HTMLElement;
}

interface StatFilterData {
  kind: 'stat-filter';
  filterEl: HTMLElement;
}

interface ActiveFilterDragOrigin {
  filterEl: HTMLElement;
  fromBodyEl: HTMLElement;
  fromGroupKey: string;
  oldIndex: number;
}

function isFilterGroupBodyData(data: unknown): data is FilterGroupBodyData {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as { kind?: unknown }).kind === 'filter-group-body'
  );
}

function isStatFilterData(data: unknown): data is StatFilterData {
  return (
    typeof data === 'object' && data !== null && (data as { kind?: unknown }).kind === 'stat-filter'
  );
}

function getRealFilterRows(bodyEl: HTMLElement): HTMLElement[] {
  return Array.from(bodyEl.children).filter(
    (child): child is HTMLElement =>
      child instanceof HTMLElement &&
      !child.hasAttribute('data-dnd-placeholder') &&
      child.matches(FILTER_ROW_SELECTOR),
  );
}

function findPaddedRow(bodyEl: HTMLElement): HTMLElement | undefined {
  return Array.from(bodyEl.children).find(
    (child): child is HTMLElement =>
      child instanceof HTMLElement && child.classList.contains('filter-padded'),
  );
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * 記錄詞綴面板內所有葉節點（群組標頭、新增詞綴列、非拖曳中詞綴列）的縱向位置，
 * 讓跨群組搬移造成群組高度縮放時，其他群組標頭與詞綴列能以 FLIP 平滑滑動而非瞬移。
 */
function snapshotFilterPaneLayoutTops(): Map<HTMLElement, number> {
  const tops = new Map<HTMLElement, number>();
  const pane = document.querySelector<HTMLElement>(FILTER_PANE_SELECTOR);
  if (!pane) return tops;
  const targets = pane.querySelectorAll<HTMLElement>(
    `.filter-group-header, .filter-group-body > .filter-padded, .filter-group-body > .filter:not(.filter-padded):not(.${FILTER_GHOST_CLASS}):not([data-dnd-dragging]):not([data-dnd-placeholder])`,
  );
  targets.forEach((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.height > 0) {
      tops.set(el, rect.top);
    }
  });
  return tops;
}

const activeFlipAnimations = new WeakMap<HTMLElement, Animation>();

function playFilterPaneLayoutFlip(beforeTops: Map<HTMLElement, number>) {
  if (beforeTops.size === 0 || prefersReducedMotion()) return;
  for (const [el, oldTop] of beforeTops.entries()) {
    if (!el.isConnected || typeof el.animate !== 'function') continue;
    const prevFlip = activeFlipAnimations.get(el);
    // 若 @dnd-kit/dom Sortable.animate() 已在該元素啟動 translate 動畫則不重複套用
    const runningAnimations = typeof el.getAnimations === 'function' ? el.getAnimations() : [];
    const hasExternalAnimation = runningAnimations.some((anim) => anim !== prevFlip);
    if (hasExternalAnimation) continue;

    if (prevFlip) {
      prevFlip.cancel();
      activeFlipAnimations.delete(el);
    }

    const newTop = el.getBoundingClientRect().top;
    const dy = oldTop - newTop;
    if (Math.abs(dy) < 1) continue;

    const anim = el.animate(
      {
        translate: [`0px ${dy}px 0`, '0px 0px 0'],
      },
      {
        duration: FILTER_SORTABLE_TRANSITION.duration,
        easing: FILTER_SORTABLE_TRANSITION.easing,
      },
    );
    activeFlipAnimations.set(el, anim);
    const clearRef = () => {
      if (activeFlipAnimations.get(el) === anim) {
        activeFlipAnimations.delete(el);
      }
    };
    anim.addEventListener?.('finish', clearRef, { once: true });
    anim.addEventListener?.('cancel', clearRef, { once: true });
  }
}

function restoreFilterElementToOriginalSlot(
  fromBodyEl: HTMLElement,
  filterEl: HTMLElement,
  oldIndex: number,
) {
  if (!fromBodyEl.isConnected) return;
  const remainingRows = getRealFilterRows(fromBodyEl).filter((row) => row !== filterEl);
  if (oldIndex >= 0 && oldIndex < remainingRows.length) {
    fromBodyEl.insertBefore(filterEl, remainingRows[oldIndex]);
    return;
  }
  const paddedRow = findPaddedRow(fromBodyEl);
  if (paddedRow) {
    fromBodyEl.insertBefore(filterEl, paddedRow);
  } else {
    fromBodyEl.appendChild(filterEl);
  }
}

/**
 * 建立由 PoeXD 自行管理的拖曳預覽複本供 `Feedback.overlay` 使用。
 *
 * 新版官方市集（Vue 3，`pathofexile2.com`）的 `ItemFilter` 元件未宣告 `emits`，
 * 使父層 `@toggle="toggleFilter"` 透傳綁成根節點 `div.filter` 的原生 DOM `toggle` 監聽器；
 * 若讓 `Feedback` 直接對官方 `div.filter` 掛 `popover="manual"` 並呼叫 `showPopover()`，
 * 瀏覽器派發的 `ToggleEvent('toggle')` 會喚起預期數字索引的 `toggleFilter(index)` 而拋出 TypeError。
 * 改由複本承載 Top Layer Popover，即可同時避開原生 `toggle` 誤觸與雙欄模式 `.search-advanced` 的 `contain: paint` 裁切偏移。
 */
interface ActiveFilterDragOverlay {
  overlayEl: HTMLElement;
  hostEl: HTMLElement;
  sourceEl: HTMLElement;
}

function createDragOverlayClone(filterEl: HTMLElement): HTMLElement {
  const clone = filterEl.cloneNode(true) as HTMLElement;
  clone.removeAttribute('id');
  clone.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
  const srcInputs = filterEl.querySelectorAll<HTMLInputElement>('input');
  const dstInputs = clone.querySelectorAll<HTMLInputElement>('input');
  srcInputs.forEach((input, idx) => {
    const target = dstInputs[idx];
    if (target) target.value = input.value;
  });
  clone.setAttribute(DND_OVERLAY_ATTR, '');
  clone.setAttribute('aria-hidden', 'true');
  return clone;
}

function detachOverlayDom(entry: ActiveFilterDragOverlay): void {
  entry.sourceEl.classList.remove(FILTER_GHOST_CLASS);
  entry.overlayEl.remove();
  entry.hostEl.remove();
}

export function createFilterDragDrop(): FilterDragDrop {
  const groupBodyDroppableMap = new Map<HTMLElement, Droppable>();
  const filterSortableMap = new Map<HTMLElement, Sortable>();
  const groupKeyByBody = new WeakMap<HTMLElement, string>();
  const bodyByGroupKey = new Map<string, HTMLElement>();
  const filterIdByEl = new WeakMap<HTMLElement, string>();

  let nextGroupSeq = 1;
  let nextFilterSeq = 1;
  let disposed = false;
  let pendingSync = false;
  let suppressingCleanupStop = false;
  let activeOrigin: ActiveFilterDragOrigin | null = null;
  let activeOverlay: ActiveFilterDragOverlay | null = null;
  let removeEscapeCancel: (() => void) | null = null;
  let disconnectDropEndObserver: (() => void) | null = null;
  let pendingDropFinalize: (() => void) | null = null;
  let idleFlushTimer: ReturnType<typeof setTimeout> | null = null;

  const dropQueue = createPendingDropQueue(
    (work) => {
      const timerId = setTimeout(() => void work(), 0);
      return () => clearTimeout(timerId);
    },
    () => disposed,
  );

  const clearDropEndObserver = () => {
    disconnectDropEndObserver?.();
    disconnectDropEndObserver = null;
  };

  const flushPendingDropFinalize = () => {
    const fn = pendingDropFinalize;
    if (!fn) return;
    pendingDropFinalize = null;
    clearDropEndObserver();
    fn();
  };

  const getGroupKey = (bodyEl: HTMLElement): string => {
    let key = groupKeyByBody.get(bodyEl);
    if (!key) {
      key = `poexd-filter-group:${nextGroupSeq++}`;
      groupKeyByBody.set(bodyEl, key);
    }
    bodyByGroupKey.set(key, bodyEl);
    return key;
  };

  const getFilterDragId = (filterEl: HTMLElement): string => {
    let id = filterIdByEl.get(filterEl);
    if (!id) {
      id = `poexd-stat-filter:${nextFilterSeq++}`;
      filterIdByEl.set(filterEl, id);
    }
    return id;
  };

  const manager = new DragDropManager({
    sensors: [
      CancellablePointerSensor.configure({
        activationConstraints: [new PointerActivationConstraints.Distance({ value: 5 })],
        preventActivation: (event, source) =>
          shouldPreventDragActivation(event, source.element, FILTER_HANDLE_SELECTOR),
      }),
    ],
    plugins: [
      AutoScroller.configure({
        threshold: { x: 0, y: 0.1 },
      }),
      Cursor,
      Feedback.configure({
        dropAnimation: FILTER_DROP_ANIMATION,
      }),
      PreventSelection,
    ],
  });

  manager.renderer = {
    get rendering() {
      return Promise.resolve();
    },
  };

  const clearEscapeCancel = () => {
    removeEscapeCancel?.();
    removeEscapeCancel = null;
  };

  const clearIdleFlushTimer = () => {
    if (idleFlushTimer !== null) {
      clearTimeout(idleFlushTimer);
      idleFlushTimer = null;
    }
  };

  /**
   * 統一在 `dragOperation.status` 回到 `idle` 後釋放 `Feedback.overlay` 並補跑延後的 `sync()`：
   * - `Feedback.overlay` 為 reactive signal，在 `idle` 前清空會觸發 `Feedback.render()` 退回操作官方 `source.element`。
   * - 非 dropAnimation 路徑（例如 Escape 取消）或快速連拖時，`finalizeDrop()` 可能早於 `Feedback` 的 `setTimeout(finalize, 0)`，
   *   於 `status.dropped` 期間重試至 `idle` 即可保證 `pendingSync` 不會漏跑。
   */
  const scheduleIdleFlush = () => {
    if (disposed || idleFlushTimer !== null) return;
    idleFlushTimer = setTimeout(() => {
      idleFlushTimer = null;
      if (disposed) return;
      if (manager.dragOperation.status.idle) {
        if (!activeOverlay) {
          const feedback = manager.registry.plugins.get(Feedback);
          if (feedback?.overlay) {
            feedback.overlay = undefined;
          }
        }
        if (pendingSync) {
          pendingSync = false;
          sync();
        }
        return;
      }
      if (manager.dragOperation.status.dropped) {
        scheduleIdleFlush();
      }
    }, 0);
  };

  const clearDragOverlay = () => {
    const current = activeOverlay;
    activeOverlay = null;
    if (!current) return;
    detachOverlayDom(current);
    const feedback = manager.registry.plugins.get(Feedback);
    if (!feedback || feedback.overlay !== current.overlayEl) return;
    if (manager.dragOperation.status.idle) {
      feedback.overlay = undefined;
    } else {
      scheduleIdleFlush();
    }
  };

  const clearRegisteredEntities = () => {
    for (const droppable of groupBodyDroppableMap.values()) {
      droppable.destroy();
    }
    groupBodyDroppableMap.clear();
    for (const sortable of filterSortableMap.values()) {
      sortable.destroy();
    }
    filterSortableMap.clear();
    bodyByGroupKey.clear();
  };

  const refreshAllShapes = () => {
    for (const droppable of groupBodyDroppableMap.values()) {
      droppable.refreshShape();
    }
    for (const sortable of filterSortableMap.values()) {
      sortable.refreshShape();
    }
  };

  const moveFilterIntoGroupBody = (
    sourceSortable: Sortable,
    targetGroupKey: string,
    targetBodyEl: HTMLElement,
  ) => {
    const filterEl = sourceSortable.element as HTMLElement | undefined;
    if (!filterEl) return;
    const oldGroupKey = sourceSortable.group != null ? String(sourceSortable.group) : undefined;
    if (oldGroupKey === targetGroupKey) return;

    const beforeTops = snapshotFilterPaneLayoutTops();
    const existingTarget = Array.from(filterSortableMap.values())
      .filter((s) => s !== sourceSortable && String(s.group) === targetGroupKey)
      .sort((a, b) => a.index - b.index);

    // 依指標 Y 座標決定插在目標群組開頭、中間或尾端（.filter-padded 之前），避免從上方進入直接跳到底部
    const pointerY = manager.dragOperation.position.current?.y;
    let targetIndex = existingTarget.length;
    if (typeof pointerY === 'number' && existingTarget.length > 0) {
      for (let i = 0; i < existingTarget.length; i += 1) {
        const rowEl = existingTarget[i].element as HTMLElement | undefined;
        if (!rowEl) continue;
        const rect = rowEl.getBoundingClientRect();
        if (rect.height > 0 && pointerY < rect.top + rect.height / 2) {
          targetIndex = i;
          break;
        }
      }
    }

    const reorderFilterIntoGroup = () => {
      const anchorRow =
        targetIndex < existingTarget.length
          ? (existingTarget[targetIndex].element as HTMLElement | undefined)
          : undefined;
      if (anchorRow && anchorRow.parentElement === targetBodyEl) {
        targetBodyEl.insertBefore(filterEl, anchorRow);
      } else {
        const paddedRow = findPaddedRow(targetBodyEl);
        if (paddedRow) {
          targetBodyEl.insertBefore(filterEl, paddedRow);
        } else {
          targetBodyEl.appendChild(filterEl);
        }
      }

      if (oldGroupKey) {
        const remainingOld = Array.from(filterSortableMap.values())
          .filter((s) => s !== sourceSortable && String(s.group) === oldGroupKey)
          .sort((a, b) => a.index - b.index);
        remainingOld.forEach((s, idx) => {
          s.index = idx;
        });
      }

      const nextTargetOrder = [...existingTarget];
      nextTargetOrder.splice(targetIndex, 0, sourceSortable);
      nextTargetOrder.forEach((s, idx) => {
        if (s === sourceSortable && s.index !== idx) {
          // 避免 group 與 index 分開寫入時觸發兩次 Sortable.animate() 造成位移疊加
          const savedTransition = s.transition;
          s.transition = null;
          s.group = targetGroupKey;
          s.transition = savedTransition;
          s.index = idx;
        } else {
          s.group = targetGroupKey;
          s.index = idx;
        }
      });

      // 等待 Sortable.animate() 的微任務啟動完成（仍在瀏覽器 paint 前）再補齊其餘元素 FLIP 與刷新形狀
      void Promise.resolve()
        .then(() => Promise.resolve())
        .then(() => {
          if (disposed || !activeOrigin) return;
          refreshAllShapes();
          playFilterPaneLayoutFlip(beforeTops);
        });
    };

    // 搬移 DOM 期間暫停碰撞偵測；任何路徑（含同步例外與 setDropTarget 失敗）都必須重新啟用，
    // 否則之後的拖曳將永遠偵測不到放置目標
    manager.collisionObserver.disable();
    let reenableDeferred = false;
    try {
      reorderFilterIntoGroup();
      const settled = manager.actions.setDropTarget(sourceSortable.id);
      reenableDeferred = true;
      void settled
        .catch((error: unknown) => {
          console.error('[PoeXD] 詞綴跨群組拖曳設定放置目標失敗:', error);
        })
        .finally(() => {
          if (!disposed) manager.collisionObserver.enable();
        });
    } finally {
      if (!reenableDeferred && !disposed) manager.collisionObserver.enable();
    }
  };

  const unsubBeforeDragStart = manager.monitor.addEventListener('beforedragstart', (event) => {
    if (disposed) return;
    clearIdleFlushTimer();
    flushPendingDropFinalize();
    clearDragOverlay();
    const feedback = manager.registry.plugins.get(Feedback);
    if (feedback) {
      feedback.dropAnimation = undefined;
    }

    const source = event.operation.source;
    if (!source || !isSortable(source) || !isStatFilterData(source.data)) return;
    const filterEl = source.data.filterEl;
    const overlayEl = createDragOverlayClone(filterEl);
    // 以獨立容器包覆 overlay 掛在詞綴面板內，避免成為 `.search-advanced-pane.brown > .filter` 直接子元素吃到官網 33px margin-top
    const hostEl = document.createElement('div');
    hostEl.setAttribute(FILTER_OVERLAY_HOST_ATTR, '');
    hostEl.style.display = 'contents';
    hostEl.appendChild(overlayEl);
    const paneHost = filterEl.closest<HTMLElement>(FILTER_PANE_SELECTOR) ?? document.body;
    paneHost.appendChild(hostEl);
    filterEl.classList.add(FILTER_GHOST_CLASS);
    activeOverlay = { overlayEl, hostEl, sourceEl: filterEl };
    if (feedback) {
      feedback.overlay = overlayEl;
    }
  });

  const unsubDragStart = manager.monitor.addEventListener('dragstart', (event) => {
    if (disposed) return;
    const source = event.operation.source;
    if (!source || !isSortable(source) || !isStatFilterData(source.data)) return;
    const filterEl = source.data.filterEl;
    const fromGroupKey = source.group != null ? String(source.group) : '';
    const fromBodyEl =
      bodyByGroupKey.get(fromGroupKey) ??
      (filterEl.closest('.filter-group-body') as HTMLElement | null);
    if (!fromBodyEl) return;

    activeOrigin = {
      filterEl,
      fromBodyEl,
      fromGroupKey,
      oldIndex: source.initialIndex,
    };
    clearEscapeCancel();
    removeEscapeCancel = attachWindowEscapeCancel(manager);
  });

  const unsubDragOver = manager.monitor.addEventListener('dragover', (event) => {
    if (disposed) return;
    const { source, target } = event.operation;
    if (!source || !target) return;
    if (
      isSortable(source) &&
      isStatFilterData(source.data) &&
      !isSortable(target) &&
      isFilterGroupBodyData(target.data)
    ) {
      moveFilterIntoGroupBody(source.sortable, target.data.groupKey, target.data.bodyEl);
      return;
    }
    // 當 OptimisticSortingPlugin 準備跨群組交換 Sortable 時，預先拍下整個詞綴面板的座標，
    // 待 OptimisticSortingPlugin.reorder() 與 Sortable.animate() 微任務都完成後（仍在瀏覽器 paint 前）補齊其餘元素 FLIP
    if (
      isSortable(source) &&
      isStatFilterData(source.data) &&
      isSortable(target) &&
      source.sortable.group !== target.sortable.group
    ) {
      const beforeTops = snapshotFilterPaneLayoutTops();
      queueMicrotask(() => {
        void Promise.resolve()
          .then(() => Promise.resolve())
          .then(() => Promise.resolve())
          .then(() => {
            if (disposed || !activeOrigin) return;
            refreshAllShapes();
            playFilterPaneLayoutFlip(beforeTops);
          });
      });
    }
  });

  const unsubDragEnd = manager.monitor.addEventListener('dragend', (event) => {
    if (disposed || suppressingCleanupStop) return;
    clearEscapeCancel();

    const origin = activeOrigin;
    activeOrigin = null;
    const source = event.operation.source;
    const canceled = Boolean(event.canceled);
    const targetGroupKey =
      isSortable(source) && source.group != null ? String(source.group) : origin?.fromGroupKey;
    const newIndex = isSortable(source) ? source.index : undefined;

    if (canceled) {
      const feedback = manager.registry.plugins.get(Feedback);
      if (feedback) {
        feedback.dropAnimation = null;
      }
    }

    if (!origin) {
      clearDragOverlay();
      return;
    }

    let finalized = false;
    const finalizeDrop = () => {
      if (finalized) return;
      finalized = true;
      pendingDropFinalize = null;
      if (disposed) return;
      clearDragOverlay();
      // 1. 還原 DOM 節點位置，防止官方 Vue 響應式更新時因 DOM 脫節而報錯
      restoreFilterElementToOriginalSlot(origin.fromBodyEl, origin.filterEl, origin.oldIndex);

      const toBodyEl =
        (targetGroupKey ? bodyByGroupKey.get(targetGroupKey) : undefined) ?? origin.fromBodyEl;
      const fromGroupAttr = origin.fromBodyEl
        .closest('.filter-group')
        ?.getAttribute('data-poexd-group-idx');
      const toGroupAttr = toBodyEl.closest('.filter-group')?.getAttribute('data-poexd-group-idx');

      const fromGroup = Number(fromGroupAttr ?? 0);
      const toGroup = Number(toGroupAttr ?? fromGroup);
      const fromFilter = origin.oldIndex;
      const toFilter = newIndex;
      const moved =
        !canceled && toFilter !== undefined && (fromGroup !== toGroup || fromFilter !== toFilter);

      if (moved) {
        // 2. 派發自訂排序事件給官方 Vuex 進行資料移動
        dispatchPoeEvent(
          'poexd-move-stat-filter',
          serializePoeMoveStatFilter({ fromGroup, fromFilter, toGroup, toFilter }),
        );
        // 官方 Vue 會在微任務更新 DOM（跨群組時重新掛載目標群組的新節點），等微任務完成後統一 sync 一次，避免先掃舊 DOM 再掃一次
        void Promise.resolve()
          .then(() => Promise.resolve())
          .then(sync);
      } else if (pendingSync) {
        sync();
      }
    };

    // 若本次結束保留 150ms dropAnimation，待 Feedback 動畫完成移除 overlay 的 data-dnd-dragging 後，
    // 經 dropQueue（macrotask，排在 Feedback.overlay 的 setTimeout(finalize, 0) 之後）確保 status 已回到 idle 再提交與同步
    clearDropEndObserver();
    pendingDropFinalize = finalizeDrop;
    const draggingFeedbackEl = activeOverlay?.overlayEl ?? origin.filterEl;
    if (!canceled && draggingFeedbackEl.hasAttribute('data-dnd-dragging')) {
      const disconnect = observeDropAnimationEnd(draggingFeedbackEl, () => {
        disconnectDropEndObserver = null;
        if (activeOverlay) {
          detachOverlayDom(activeOverlay);
        }
        dropQueue.enqueue(finalizeDrop);
      });
      if (disconnect) {
        disconnectDropEndObserver = disconnect;
        return;
      }
    }

    dropQueue.enqueue(finalizeDrop);
  });

  const sync = () => {
    if (disposed) return;
    if (!manager.dragOperation.status.idle) {
      pendingSync = true;
      if (manager.dragOperation.status.dropped) {
        scheduleIdleFlush();
      }
      return;
    }
    pendingSync = false;

    const groups = document.querySelectorAll<HTMLElement>(FILTER_GROUP_SELECTOR);

    // 1. 收集當前頁面上所有活著的 filter-group-body
    const currentBodies = new Set<HTMLElement>();
    groups.forEach((group, gIdx) => {
      group.setAttribute('data-poexd-group-idx', String(gIdx));
      const bodyEl = group.querySelector<HTMLElement>('.filter-group-body');
      if (bodyEl) {
        currentBodies.add(bodyEl);
      }
    });

    // 2. 清理已移除的群組容器 Droppable
    for (const [bodyEl, droppable] of groupBodyDroppableMap.entries()) {
      if (!currentBodies.has(bodyEl)) {
        droppable.destroy();
        groupBodyDroppableMap.delete(bodyEl);
        const key = groupKeyByBody.get(bodyEl);
        if (key && bodyByGroupKey.get(key) === bodyEl) {
          bodyByGroupKey.delete(key);
        }
      }
    }

    // 3. 同步存活的群組容器 Droppable 與真實詞綴列 Sortable
    const activeFilterEls = new Set<HTMLElement>();

    groups.forEach((group) => {
      const bodyEl = group.querySelector<HTMLElement>('.filter-group-body');
      if (!bodyEl) return;
      const groupKey = getGroupKey(bodyEl);

      const bodyData: FilterGroupBodyData = { kind: 'filter-group-body', groupKey, bodyEl };
      const existingDroppable = groupBodyDroppableMap.get(bodyEl);
      if (existingDroppable) {
        existingDroppable.id = groupKey;
        existingDroppable.data = bodyData;
        existingDroppable.disabled = false;
      } else {
        const droppable = new Droppable(
          {
            id: groupKey,
            accept: 'stat-filter',
            collisionPriority: FILTER_GROUP_COLLISION_PRIORITY_LOW,
            element: bodyEl,
            data: bodyData,
          },
          manager,
        );
        droppable.register();
        groupBodyDroppableMap.set(bodyEl, droppable);
      }

      const filterRows = getRealFilterRows(bodyEl);
      filterRows.forEach((filterEl, fIdx) => {
        filterEl.setAttribute('data-poexd-filter-idx', String(fIdx));
        activeFilterEls.add(filterEl);

        const filterData: StatFilterData = { kind: 'stat-filter', filterEl };
        const existingSortable = filterSortableMap.get(filterEl);
        if (existingSortable) {
          existingSortable.group = groupKey;
          existingSortable.index = fIdx;
          existingSortable.data = filterData;
          existingSortable.disabled = false;
        } else {
          const sortable = new Sortable(
            {
              id: getFilterDragId(filterEl),
              type: 'stat-filter',
              accept: 'stat-filter',
              group: groupKey,
              index: fIdx,
              element: filterEl,
              transition: FILTER_SORTABLE_TRANSITION,
              data: filterData,
            },
            manager,
          );
          sortable.register();
          filterSortableMap.set(filterEl, sortable);
        }
      });
    });

    // 4. 清理已移除的詞綴列 Sortable
    for (const [filterEl, sortable] of filterSortableMap.entries()) {
      if (!activeFilterEls.has(filterEl)) {
        sortable.destroy();
        filterSortableMap.delete(filterEl);
      }
    }
  };

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    pendingDropFinalize = null;
    clearDropEndObserver();
    clearEscapeCancel();
    dropQueue.cancelAll();
    if (!manager.dragOperation.status.idle) {
      suppressingCleanupStop = true;
      try {
        const feedback = manager.registry.plugins.get(Feedback);
        if (feedback) {
          feedback.dropAnimation = null;
        }
        cancelActiveSidebarDrag(manager);
      } finally {
        suppressingCleanupStop = false;
      }
    }
    clearDragOverlay();
    clearIdleFlushTimer();
    activeOrigin = null;
    clearRegisteredEntities();
    unsubBeforeDragStart();
    unsubDragStart();
    unsubDragOver();
    unsubDragEnd();
    manager.destroy();
  };

  return { sync, cleanup, manager };
}

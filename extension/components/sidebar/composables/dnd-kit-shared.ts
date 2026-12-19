import { PointerSensor, Scroller, type DragDropManager } from '@dnd-kit/dom';
import { scheduleAfterSortableDrop } from './useDragTrash';

export interface Point2D {
  x: number;
  y: number;
}

export type ScheduleDropFn = (work: () => void | Promise<void>) => (() => void) | void;

export const SIDEBAR_SORTABLE_TRANSITION = {
  duration: 200,
  easing: 'cubic-bezier(0.25, 1, 0.5, 1)',
  idle: false,
} as const;

export const SIDEBAR_DROP_ANIMATION = {
  duration: 180,
  easing: 'ease',
} as const;

export function isPointInsideRect(
  point: Point2D,
  rect: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>,
): boolean {
  if (rect.right <= rect.left || rect.bottom <= rect.top) return false;
  return (
    point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom
  );
}

function resolveEventTargetElement(event: Event): Element | null {
  if (typeof event.composedPath === 'function') {
    const first = event.composedPath()[0];
    if (first instanceof Element) return first;
  }
  return event.target instanceof Element ? event.target : null;
}

function matchesWithinBoundary(target: Element, selector: string, boundary: Element): boolean {
  let current: Element | null = target;
  while (current) {
    if (typeof current.matches === 'function' && current.matches(selector)) {
      return true;
    }
    if (current === boundary) break;
    current = current.parentElement;
  }
  return false;
}

/**
 * 判斷 pointerdown 是否應阻止開始拖曳（穿透 Shadow DOM `composedPath` 並限定在單一項目邊界內）。
 */
export function shouldPreventDragActivation(
  event: Event,
  sourceElement: Element | undefined,
  handleSelector?: string,
  filterSelector?: string,
): boolean {
  if (!sourceElement) return true;
  const target = resolveEventTargetElement(event);
  if (!target) return false;
  if (filterSelector && matchesWithinBoundary(target, filterSelector, sourceElement)) {
    return true;
  }
  if (handleSelector && !matchesWithinBoundary(target, handleSelector, sourceElement)) {
    return true;
  }
  return false;
}

/**
 * 繼承 PointerSensor 以安全呼叫 protected `handleCancel`，確保 Shadow DOM capture 階段按 Escape
 * 或 destroy() 中斷拖曳時同步釋放 PointerSensor 內部事件監聽。
 */
export class CancellablePointerSensor extends PointerSensor {
  cancel(event?: Event) {
    this.handleCancel(
      (event ?? new Event('cancel')) as Parameters<PointerSensor['handleCancel']>[0],
    );
  }
}

export function cancelActiveSidebarDrag(manager: DragDropManager, event?: Event) {
  const pointerSensor = manager.registry.sensors.get(CancellablePointerSensor);
  if (pointerSensor) {
    pointerSensor.cancel(event);
    if (!manager.dragOperation.status.idle && !manager.dragOperation.controller?.signal.aborted) {
      manager.actions.stop({ event, canceled: true });
    }
    return;
  }
  manager.actions.stop({ event, canceled: true });
}

/**
 * 拖曳期間在 window capture 階段攔截 Escape，避免 Shadow DOM / Top Layer 焦點位置導致
 * PointerSensor 掛在 document.body 的 keydown 監聽漏接取消按鍵。
 */
export function attachWindowEscapeCancel(
  manager: DragDropManager,
  onEscape?: (event: KeyboardEvent) => void,
): () => void {
  if (typeof window === 'undefined') return () => {};
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    if (manager.dragOperation.status.idle) return;
    e.preventDefault();
    e.stopPropagation();
    if (onEscape) {
      onEscape(e);
    } else {
      cancelActiveSidebarDrag(manager, e);
    }
  };
  window.addEventListener('keydown', onKeyDown, true);
  return () => {
    window.removeEventListener('keydown', onKeyDown, true);
  };
}

/**
 * 將 `@dnd-kit/dom` 的 Scroller 嚴格限定於側邊欄自身的 scroll viewport，避免靠近上下緣時捲動官方頁面。
 */
export function scopeSidebarScroller(
  manager: DragDropManager,
  resolveScrollElement: () => Element | null | undefined,
) {
  const scroller = manager.registry.plugins.get(Scroller);
  if (!scroller) return;
  scroller.getScrollableElements = () => {
    const scrollEl = resolveScrollElement();
    return scrollEl ? new Set([scrollEl]) : null;
  };
}

/**
 * `@dnd-kit/dom` 的 `dragmove` 監聽器在 `position.current` 更新前觸發，
 * 必須優先讀取 `event.to` 或以 `current + event.by` 推算當幀指標座標。
 */
export function resolveDragMovePoint(
  manager: DragDropManager,
  event: { to?: Point2D; by?: Point2D },
): Point2D | undefined {
  const current = manager.dragOperation.position.current;
  const next =
    event.to ??
    (event.by && current ? { x: current.x + event.by.x, y: current.y + event.by.y } : current);
  return next ? { x: next.x, y: next.y } : undefined;
}

export function createPendingDropQueue(
  scheduleDrop: ScheduleDropFn = scheduleAfterSortableDrop,
  isDisposed: () => boolean = () => false,
) {
  const pendingCancels = new Set<() => void>();

  const cancelAll = () => {
    for (const cancel of pendingCancels) {
      cancel();
    }
    pendingCancels.clear();
  };

  const enqueue = (work: () => void | Promise<void>) => {
    if (isDisposed()) return;
    let cancel: (() => void) | undefined;
    const maybeCancel = scheduleDrop(() => {
      if (cancel) pendingCancels.delete(cancel);
      if (isDisposed()) return;
      return work();
    });
    if (typeof maybeCancel === 'function') {
      cancel = maybeCancel;
      pendingCancels.add(maybeCancel);
    }
  };

  return { enqueue, cancelAll };
}

/**
 * 監聽 `Feedback` 結束 dropAnimation 移除 `data-dnd-dragging` 的時間點，以便補跑延後的索引同步。
 */
export function observeDropAnimationEnd(
  element: Element | undefined,
  onDone: () => void,
): (() => void) | null {
  if (
    !element ||
    typeof MutationObserver === 'undefined' ||
    !element.hasAttribute('data-dnd-dragging')
  ) {
    return null;
  }
  const observer = new MutationObserver(() => {
    if (!element.hasAttribute('data-dnd-dragging')) {
      observer.disconnect();
      onDone();
    }
  });
  observer.observe(element, {
    attributes: true,
    attributeFilter: ['data-dnd-dragging'],
  });
  return () => observer.disconnect();
}

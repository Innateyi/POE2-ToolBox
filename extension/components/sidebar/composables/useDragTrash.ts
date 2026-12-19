import {
  computed,
  getCurrentInstance,
  getCurrentScope,
  onScopeDispose,
  onUnmounted,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
  type ShallowRef,
} from 'vue';

type SidebarRect = Pick<DOMRect, 'left' | 'right'>;

export interface DragTrashSession<TEntity = unknown> {
  trashZone: Ref<HTMLElement | null>;
  setTrashZoneRef: (target: unknown) => void;
  isDragging: Ref<boolean>;
  isOverTrash: Ref<boolean>;
  activeDragEntity: ShallowRef<TEntity | null>;
  trashStyle: ComputedRef<Record<string, string>>;
  beginDrag: (entity?: TEntity) => void;
  endDrag: () => void;
  updateHoverFromPoint: (point: { x: number; y: number } | undefined) => void;
  dispose: () => void;
}

export function calculateDragTrashPosition(
  sidebarRect: SidebarRect,
  viewportWidth: number,
  gap = 12,
) {
  const isRight = viewportWidth - sidebarRect.right < sidebarRect.left;
  if (isRight) {
    return {
      right: `${Math.max(0, viewportWidth - sidebarRect.left) + gap}px`,
      left: 'auto',
    };
  }
  return {
    left: `${sidebarRect.right + gap}px`,
    right: 'auto',
  };
}

function readViewportWidth(): number {
  return typeof document !== 'undefined'
    ? document.documentElement.clientWidth || window.innerWidth
    : 1440;
}

interface SidebarPlacement {
  rect: SidebarRect;
  viewportWidth: number;
}

function measureSidebarPlacement(trashEl: HTMLElement | null): SidebarPlacement | null {
  const sidebar = trashEl?.closest<HTMLElement>('.pxd-sidebar-wrapper');
  if (!sidebar) return null;
  const { left, right } = sidebar.getBoundingClientRect();
  return { rect: { left, right }, viewportWidth: readViewportWidth() };
}

/**
 * @param sidebarRect 已量好的側欄位置；省略時才即時讀取（會在版面失效時強制重排）。
 */
export function showDragTrash(
  trashEl: HTMLElement,
  viewportWidth = readViewportWidth(),
  sidebarRect?: SidebarRect,
) {
  const sidebar = sidebarRect ? null : trashEl.closest<HTMLElement>('.pxd-sidebar-wrapper');
  const rect = sidebarRect ?? sidebar?.getBoundingClientRect();
  if (rect) {
    const isRight = viewportWidth - rect.right < rect.left;
    if (isRight) {
      trashEl.classList.remove?.('sidebar-left');
      trashEl.classList.add?.('sidebar-right');
    } else {
      trashEl.classList.remove?.('sidebar-right');
      trashEl.classList.add?.('sidebar-left');
    }
    Object.assign(trashEl.style, calculateDragTrashPosition(rect, viewportWidth));
  }
  trashEl.classList.add?.('visible');
}

export function hideDragTrash(trashEl: HTMLElement) {
  trashEl.classList.remove('visible');
}

export function scheduleAfterSortableDrop(work: () => void | Promise<void>): () => void {
  const timerId = setTimeout(() => void work(), 0);
  return () => clearTimeout(timerId);
}

function resolveTrashZoneElement(target: unknown): HTMLElement | null {
  if (!target) return null;
  if (typeof HTMLElement !== 'undefined' && target instanceof HTMLElement) {
    return target;
  }
  if (typeof target === 'object' && '$el' in target) {
    const el = (target as { $el?: unknown }).$el;
    if (typeof HTMLElement !== 'undefined') {
      return el instanceof HTMLElement ? el : null;
    }
    return (el as HTMLElement | null) ?? null;
  }
  return null;
}

export function useDragTrash<TEntity = unknown>(
  listContainerSelector: string,
): DragTrashSession<TEntity> {
  const isDragging = shallowRef(false);
  const isOverTrash = shallowRef(false);
  const trashZone = shallowRef<HTMLElement | null>(null);
  const activeDragEntity = shallowRef<TEntity | null>(null);

  const setTrashZoneRef = (target: unknown) => {
    trashZone.value = resolveTrashZoneElement(target);
  };

  /**
   * 側欄位置快照。在側欄按下指標時（版面仍乾淨）量測，拖曳開始後不再讀版面；
   * 否則拖曳一開始插入佔位元素使版面失效，在 computed／Vue 重繪中讀取會強制整棵清單重排。
   */
  const sidebarPlacement = shallowRef<SidebarPlacement | null>(null);

  const trashStyle = computed<Record<string, string>>(() => {
    const placement = sidebarPlacement.value;
    if (!placement) return {};
    return calculateDragTrashPosition(placement.rect, placement.viewportWidth);
  });

  const capturePlacementOnPointerDown = () => {
    sidebarPlacement.value = measureSidebarPlacement(trashZone.value);
  };
  let placementTarget: HTMLElement | null = null;
  const bindPlacementCapture = (trashEl: HTMLElement | null) => {
    const sidebar = trashEl?.closest?.<HTMLElement>('.pxd-sidebar-wrapper') ?? null;
    if (sidebar === placementTarget) return;
    placementTarget?.removeEventListener('pointerdown', capturePlacementOnPointerDown, true);
    placementTarget = sidebar;
    placementTarget?.addEventListener('pointerdown', capturePlacementOnPointerDown, true);
  };

  const preventDefaultScroll = (e: Event) => {
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    const isInsideList = path.some(
      (node) => node instanceof HTMLElement && node.matches?.(listContainerSelector),
    );
    if (isInsideList) {
      return; // 放行列表內部的滾動
    }
    const target = e.target as HTMLElement | null;
    if (target && target.closest && target.closest(listContainerSelector)) {
      return; // 相容性 fallback
    }
    e.preventDefault();
  };

  let isScrollBlocked = false;

  const enableDragScrollBlock = () => {
    if (isScrollBlocked || typeof window === 'undefined') return;
    window.addEventListener('wheel', preventDefaultScroll, { passive: false });
    window.addEventListener('touchmove', preventDefaultScroll, { passive: false });
    isScrollBlocked = true;
  };

  const disableDragScrollBlock = () => {
    if (!isScrollBlocked || typeof window === 'undefined') return;
    window.removeEventListener('wheel', preventDefaultScroll);
    window.removeEventListener('touchmove', preventDefaultScroll);
    isScrollBlocked = false;
  };

  const attachTrashListeners = (trashEl: HTMLElement) => {
    const onDragEnter = (e: DragEvent) => {
      e.preventDefault();
      trashEl.classList.add('drag-hover');
      isOverTrash.value = true;
    };

    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      trashEl.classList.add('drag-hover');
      isOverTrash.value = true;
    };

    const onDragLeave = (e: DragEvent) => {
      const rect = trashEl.getBoundingClientRect();
      // 物理邊界交叉檢查：只有滑鼠確實移出垃圾桶範圍，才取消高亮 hover 與 true 狀態
      if (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      ) {
        trashEl.classList.remove('drag-hover');
        isOverTrash.value = false;
      }
    };

    const onDrop = (e: DragEvent) => {
      e.preventDefault();
    };

    trashEl.addEventListener('dragenter', onDragEnter);
    trashEl.addEventListener('dragover', onDragOver);
    trashEl.addEventListener('dragleave', onDragLeave);
    trashEl.addEventListener('drop', onDrop);

    return () => {
      trashEl.removeEventListener('dragenter', onDragEnter);
      trashEl.removeEventListener('dragover', onDragOver);
      trashEl.removeEventListener('dragleave', onDragLeave);
      trashEl.removeEventListener('drop', onDrop);
    };
  };

  let trashCleanup: (() => void) | null = null;
  let boundTrashEl: HTMLElement | null = null;

  const detachTrashListeners = () => {
    if (boundTrashEl) {
      hideDragTrash(boundTrashEl);
      boundTrashEl.classList.remove('drag-hover');
    }
    trashCleanup?.();
    trashCleanup = null;
    boundTrashEl = null;
  };

  const stopTrashWatch = watch(
    trashZone,
    (el) => {
      if (el === boundTrashEl) return;
      detachTrashListeners();
      bindPlacementCapture(el);
      if (el) {
        boundTrashEl = el;
        trashCleanup = attachTrashListeners(el);
      }
    },
    { immediate: true, flush: 'sync' },
  );

  const beginDrag = (entity?: TEntity) => {
    activeDragEntity.value = entity ?? null;
    isDragging.value = true;
    isOverTrash.value = false;
    if (trashZone.value) {
      trashZone.value.classList.remove('drag-hover');
      const placement = sidebarPlacement.value ?? measureSidebarPlacement(trashZone.value);
      sidebarPlacement.value = placement;
      if (placement) {
        showDragTrash(trashZone.value, placement.viewportWidth, placement.rect);
      } else {
        showDragTrash(trashZone.value);
      }
    }
    enableDragScrollBlock();
  };

  const updateHoverFromPoint = (point: { x: number; y: number } | undefined) => {
    const trashEl = trashZone.value;
    if (!trashEl || !point) {
      isOverTrash.value = false;
      trashEl?.classList.remove('drag-hover');
      return;
    }
    const rect = trashEl.getBoundingClientRect();
    const over =
      rect.right > rect.left &&
      rect.bottom > rect.top &&
      point.x >= rect.left &&
      point.x <= rect.right &&
      point.y >= rect.top &&
      point.y <= rect.bottom;
    isOverTrash.value = over;
    trashEl.classList.toggle('drag-hover', over);
  };

  const endDrag = () => {
    if (trashZone.value) {
      hideDragTrash(trashZone.value);
      trashZone.value.classList.remove('drag-hover');
    }
    isDragging.value = false;
    isOverTrash.value = false;
    activeDragEntity.value = null;
    disableDragScrollBlock();
  };

  const dispose = () => {
    endDrag();
    stopTrashWatch();
    detachTrashListeners();
    bindPlacementCapture(null);
  };

  if (getCurrentInstance()) {
    onUnmounted(dispose);
  } else if (getCurrentScope()) {
    onScopeDispose(dispose);
  }

  return {
    trashZone,
    setTrashZoneRef,
    isDragging,
    isOverTrash,
    activeDragEntity,
    trashStyle,
    beginDrag,
    endDrag,
    updateHoverFromPoint,
    dispose,
  };
}

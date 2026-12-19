import {
  getCurrentScope,
  nextTick,
  onScopeDispose,
  readonly,
  shallowRef,
  watch,
  type Ref,
} from 'vue';
import {
  AutoScroller,
  Cursor,
  DragDropManager,
  type Draggable,
  Feedback,
  PointerActivationConstraints,
  PreventSelection,
} from '@dnd-kit/dom';
import { isSortable, type Sortable } from '@dnd-kit/dom/sortable';
import type { Bookmark, BookmarkGroup } from '../bookmark-types';
import type { BookmarkMutationIntent } from '../bookmark-model';
import { scheduleAfterSortableDrop } from './useDragTrash';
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
} from './dnd-kit-shared';
import { confirmFolderTrashDrop } from './bookmark-folder-trash';
import { resolveHitTestElement } from './bookmark-drag-geometry';
import { calculateBookmarkReorderPlacements } from './bookmark-reorder-placements';
import {
  captureDragOriginSlot,
  restoreToDragOriginSlot,
  type DragOriginSlot,
} from './drag-origin-slot';
import {
  createBookmarkDragRegistry,
  isBookmarkDragData,
  isBookmarkWrapperData,
} from './bookmark-drag-registry';
import { createFolderDropIndicator } from './bookmark-folder-drop-indicator';
import {
  createHoverExpand,
  resolveEffectiveCollapsedIds,
  resolveTransientFoldersToKeep,
} from './bookmark-hover-expand';
import { createCrossFolderFlip } from './bookmark-drag-flip';
import { applyFolderDragChipOffset, clearFolderDragChipOffset } from './folder-drag-chip';

export type BookmarkDragKind = 'folder' | 'bookmark';

export interface BookmarkDragEntity {
  kind: BookmarkDragKind;
  id: string;
}

export const FOLDER_DRAG_HANDLE_SELECTOR = '.folder-drag-handle';
export const BOOKMARK_DRAG_FILTER_SELECTOR = 'input, button';

export interface BookmarkSortableOptions {
  bookmarks: Readonly<Ref<readonly Bookmark[]>>;
  groups: Readonly<Ref<readonly BookmarkGroup[]>>;
  listRenderKey: Ref<number>;
  isDragging: Readonly<Ref<boolean>>;
  isOverTrash: Readonly<Ref<boolean>>;
  updateTrashHoverFromPoint?: (point: Point2D | undefined) => void;
  beginDrag: (entity?: BookmarkDragEntity) => void;
  endDrag: () => void;
  execute: (intent: BookmarkMutationIntent) => Promise<boolean>;
  containerRef?: Readonly<Ref<HTMLElement | null>>;
  isDragEnabled?: Readonly<Ref<boolean>>;
  elementFromPoint?: (x: number, y: number) => Element | null;
  collapsedGroupIds?: Readonly<Ref<ReadonlySet<string>>>;
  transientExpandedFolderIds?: Ref<Set<string>>;
  onTransientExpand?: (folderId: string) => void;
  /** 將資料夾設為展開並寫入；放進拖曳中暫時展開的資料夾後用來保持展開 */
  revealFolder?: (folderId: string) => Promise<void>;
  indentationWidth?: number;
  /** Workspace 樹狀態簽章；變動時自動同步拖曳實體，拖曳中延後到拖曳結束。 */
  syncSource?: Readonly<Ref<string>>;
  /** Workspace 是否仍在初始載入；載入完成後才會觸發反應式同步。 */
  isLoading?: Readonly<Ref<boolean>>;
}

type ActiveDragOrigin =
  | {
      kind: 'bookmark';
      bookmarkId: string;
      sourceGroupId: string;
      element: HTMLElement | undefined;
      slot: DragOriginSlot | null;
    }
  | {
      kind: 'folder';
      folderId: string;
      element: HTMLElement | undefined;
      slot: DragOriginSlot | null;
    };

export function useBookmarkSortables(options: BookmarkSortableOptions) {
  const isReconciling = shallowRef(false);
  let activeDragOrigin: ActiveDragOrigin | null = null;
  let lastDragPoint: Point2D | undefined;
  let stopFollowingScroll: (() => void) | null = null;
  let suppressingDestroyStop = false;
  let disconnectDropCleanupObserver: (() => void) | null = null;
  const clearDropCleanupObserver = () => {
    disconnectDropCleanupObserver?.();
    disconnectDropCleanupObserver = null;
  };

  const internalTransientExpanded = shallowRef<Set<string>>(new Set());
  const transientIds = options.transientExpandedFolderIds ?? internalTransientExpanded;

  let disposed = false;
  const dropQueue = createPendingDropQueue(scheduleAfterSortableDrop, () => disposed);

  const hasContainerRef = options.containerRef !== undefined;
  const isEnabled = () => !disposed && (options.isDragEnabled ? options.isDragEnabled.value : true);

  const getContainer = (): ParentNode | null =>
    hasContainerRef ? (options.containerRef?.value ?? null) : document;

  const manager = new DragDropManager({
    sensors: [
      CancellablePointerSensor.configure({
        activationConstraints: (_event, source) => [
          new PointerActivationConstraints.Distance({
            value: source.type === 'folder' ? 3 : 5,
          }),
        ],
        preventActivation: (event, source) => {
          if (source.type === 'folder') {
            return shouldPreventDragActivation(
              event,
              source.element,
              FOLDER_DRAG_HANDLE_SELECTOR,
              'input',
            );
          }
          return shouldPreventDragActivation(
            event,
            source.element,
            undefined,
            BOOKMARK_DRAG_FILTER_SELECTOR,
          );
        },
      }),
    ],
    plugins: [
      AutoScroller.configure({
        threshold: { x: 0, y: 0.1 },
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

  const resolveScrollRoot = (): Element | null => {
    const container = getContainer();
    if (!container || typeof (container as Element).querySelector !== 'function') return null;
    return container.querySelector('.bookmark-accordion-list');
  };

  scopeSidebarScroller(manager, resolveScrollRoot);

  const registry = createBookmarkDragRegistry({
    manager,
    resolveScrollRoot,
    isDragSource: (element) => activeDragOrigin?.element === element,
  });

  const resolveContainerEl = () =>
    options.containerRef?.value ?? (getContainer() as HTMLElement | null);

  const hoverExpand = createHoverExpand({
    transientIds,
    onExpand: (folderId) => {
      options.onTransientExpand?.(folderId);
      if (activeDragOrigin?.kind !== 'bookmark') return;
      // 暫時展開的資料夾在拖曳中才出現，要補註冊成可放置目標，書籤才能拖進去
      void nextTick().then(() => {
        const container = getContainer();
        if (disposed || activeDragOrigin?.kind !== 'bookmark' || !container) return;
        registry.registerNewDropTargets(container);
      });
    },
  });

  const dropIndicator = createFolderDropIndicator({
    groups: options.groups,
    isOverTrash: options.isOverTrash,
    collapsedGroupIds: options.collapsedGroupIds,
    transientIds,
    hoverExpand,
    resolveContainer: resolveContainerEl,
    elementFromPoint: options.elementFromPoint,
    indentationWidth: options.indentationWidth,
  });

  const crossFolderFlip = createCrossFolderFlip({
    resolveRoot: resolveScrollRoot,
    isNear: (element) => registry.isNear(element),
    transition: SIDEBAR_SORTABLE_TRANSITION,
  });

  /** 書籤拖曳懸停在收合的資料夾上：一段時間後暫時展開，和資料夾拖曳一致 */
  const updateBookmarkHoverExpand = (point: Point2D) => {
    if (options.isOverTrash.value) {
      hoverExpand.cancel();
      return;
    }
    const hit = resolveHitTestElement(
      resolveContainerEl(),
      point.x,
      point.y,
      options.elementFromPoint,
    );
    const folderId = hit?.closest('.group-container[data-group-id]')?.getAttribute('data-group-id');
    const collapsed =
      folderId != null &&
      resolveEffectiveCollapsedIds(options.collapsedGroupIds?.value, transientIds.value).has(
        folderId,
      );
    if (collapsed) {
      hoverExpand.schedule(folderId);
    } else {
      hoverExpand.cancel();
    }
  };

  let removeEscapeCancelListener: (() => void) | null = null;
  const detachEscapeCancelListener = () => {
    removeEscapeCancelListener?.();
    removeEscapeCancelListener = null;
  };
  const attachEscapeCancelListener = () => {
    detachEscapeCancelListener();
    removeEscapeCancelListener = attachWindowEscapeCancel(manager);
  };

  const cleanupDragState = () => {
    detachEscapeCancelListener();
    hoverExpand.cancel();
    crossFolderFlip.cancel();
    stopFollowingScroll?.();
    stopFollowingScroll = null;
    if (transientIds.value.size > 0) {
      transientIds.value = new Set();
    }
    dropIndicator.clear();
    dropIndicator.reset();
    if (activeDragOrigin?.kind === 'folder' && activeDragOrigin.element) {
      clearFolderDragChipOffset(activeDragOrigin.element);
    }
    activeDragOrigin = null;
    lastDragPoint = undefined;

    const searchRoots: Array<{
      querySelectorAll?: typeof document.querySelectorAll;
    }> = [];
    if (options.containerRef?.value) searchRoots.push(options.containerRef.value);
    const container = getContainer();
    if (container && !searchRoots.includes(container)) searchRoots.push(container);
    if (typeof document !== 'undefined' && !searchRoots.includes(document)) {
      searchRoots.push(document);
    }
    for (const r of searchRoots) {
      if (typeof r.querySelectorAll === 'function') {
        r.querySelectorAll<HTMLElement>(
          '.dragging-subtree-origin, .dragging-subtree-descendant',
        ).forEach((el) => {
          el.classList?.remove?.('dragging-subtree-origin', 'dragging-subtree-descendant');
        });
      }
    }

    options.endDrag();
  };

  const clearRegisteredEntities = () => registry.clear();

  const destroy = () => {
    dropQueue.cancelAll();
    clearDropCleanupObserver();
    if (!manager.dragOperation.status.idle) {
      suppressingDestroyStop = true;
      try {
        const feedback = manager.registry.plugins.get(Feedback);
        if (feedback) {
          feedback.dropAnimation = null;
        }
        cancelActiveSidebarDrag(manager);
      } finally {
        suppressingDestroyStop = false;
      }
    }
    cleanupDragState();
    clearRegisteredEntities();
  };

  const cancelRunningDropAnimations = async (draggedEl: Element | undefined) => {
    if (!draggedEl || manager.dragOperation.status.idle) return;
    if (typeof draggedEl.getAnimations === 'function') {
      for (const anim of draggedEl.getAnimations()) {
        anim.cancel();
      }
    }
    await nextTick();
  };

  const runSortableTransaction = async (
    performIntent?: () => Promise<boolean | void>,
    txOptions: { remount?: boolean; draggedEl?: Element; restored?: boolean } = {},
  ) => {
    if (disposed) return;
    const shouldRemount = txOptions.remount ?? true;
    // 元素已放回原位時 DOM 與 Vue 一致，寫入失敗也不需要重建
    const needsRemountOnFailure = !shouldRemount && !txOptions.restored;
    isReconciling.value = true;
    let intentSucceeded: boolean | void = true;
    try {
      if (shouldRemount) {
        clearRegisteredEntities();
        if (disposed) return;
        options.listRenderKey.value++;
      }
      if (performIntent && isEnabled()) {
        intentSucceeded = await performIntent();
      }
      if (needsRemountOnFailure && intentSucceeded === false && !disposed) {
        await cancelRunningDropAnimations(txOptions.draggedEl);
        if (disposed) return;
        clearRegisteredEntities();
        options.listRenderKey.value++;
      }
    } catch (error: unknown) {
      // execute() 已自行回報可預期的寫入失敗（回傳 false）；走到這裡代表非預期例外，
      // 必須留下紀錄再還原 DOM，不可默默吞掉
      console.error('[PoeXD] 書籤拖曳交易發生非預期錯誤:', error);
      if (!shouldRemount && !disposed) {
        await cancelRunningDropAnimations(txOptions.draggedEl);
        if (disposed) return;
        clearRegisteredEntities();
        options.listRenderKey.value++;
      }
    } finally {
      await nextTick();
      isReconciling.value = false;
      if (!disposed) {
        await init();
      }
    }
  };

  /**
   * 放下後的收尾：先把元素放回原位再執行寫入，交給 Vue 依資料局部更新；
   * 放不回原位時才退回 listRenderKey 重建。
   */
  const runRestoredTransaction = (
    origin: ActiveDragOrigin,
    performIntent?: () => Promise<boolean | void>,
  ) => {
    const restored = restoreToDragOriginSlot(origin.element, origin.slot);
    return runSortableTransaction(performIntent, {
      remount: !restored,
      restored,
      draggedEl: origin.element,
    });
  };

  /** 放進暫時展開的資料夾：在收回暫時展開前改成正式展開，同一個 tick 內切換，不會閃一下收合 */
  const keepDropTargetExpanded = (origin: ActiveDragOrigin, source: Draggable | null) => {
    const intent = dropIndicator.intent;
    const drop =
      origin.kind === 'folder'
        ? intent && { kind: 'folder' as const, intent }
        : {
            kind: 'bookmark' as const,
            targetGroupId:
              isSortable(source) && source.group != null
                ? String(source.group)
                : origin.sourceGroupId,
          };
    if (!drop || !options.revealFolder) return;
    for (const id of resolveTransientFoldersToKeep(
      options.groups.value,
      transientIds.value,
      drop,
    )) {
      options.revealFolder(id).catch((error: unknown) => {
        console.error('[PoeXD] 無法保存資料夾展開狀態:', error);
      });
    }
  };

  const unsubDragStart = manager.monitor.addEventListener('dragstart', (event) => {
    if (disposed) return;
    clearDropCleanupObserver();
    const feedback = manager.registry.plugins.get(Feedback);
    if (feedback) {
      feedback.dropAnimation = undefined;
    }

    const source = event.operation.source;
    if (!source) return;
    lastDragPoint = event.operation.position.current
      ? { x: event.operation.position.current.x, y: event.operation.position.current.y }
      : undefined;
    const data = isBookmarkDragData(source.data) ? source.data : undefined;

    if (data?.kind === 'bookmark') {
      const { bookmarkId, groupId: sourceGroupId } = data;
      const element = source.element as HTMLElement | undefined;
      activeDragOrigin = {
        kind: 'bookmark',
        bookmarkId,
        sourceGroupId,
        element,
        slot: captureDragOriginSlot(element),
      };
      attachEscapeCancelListener();
      // 無直屬書籤的父資料夾展開 .compact-drop-zone 造成的尺寸與位移，由 dnd-kit 每個 Droppable 的
      // PositionObserver（ResizeObserver + IntersectionObserver）自動更新形狀；不要在這裡逐一 refreshShape()，
      // 數百個目標各自強制排版會讓拉起延遲數百毫秒
      options.beginDrag({ kind: 'bookmark', id: bookmarkId });
      return;
    }

    if (data?.kind === 'folder') {
      const draggedFolderId = data.folderId;
      const folderEl = source.element as HTMLElement | undefined;
      activeDragOrigin = {
        kind: 'folder',
        folderId: draggedFolderId,
        element: folderEl,
        slot: captureDragOriginSlot(folderEl),
      };
      attachEscapeCancelListener();
      options.beginDrag({ kind: 'folder', id: draggedFolderId });
      dropIndicator.clear();
      dropIndicator.attachChip(folderEl);
      stopFollowingScroll = dropIndicator.followScroll(
        resolveScrollRoot(),
        draggedFolderId,
        () => lastDragPoint,
      );
      if (folderEl) {
        folderEl.classList.add('dragging-subtree-origin');
        // 拖曳中的資料夾縮成只有標題的小卡，放在指標右下方，不遮住插入線
        const pointer = event.operation.position.current;
        if (pointer) applyFolderDragChipOffset(folderEl, pointer);
      }

      // 保持 subtree 視覺回饋：標記被拖曳項自身的所有後代子資料夾 DOM，保留原始 layout footprint
      const subtreeIds = draggedFolderId
        ? dropIndicator.draggedSubtreeIds(draggedFolderId)
        : new Set<string>();
      const container = getContainer();
      if (subtreeIds.size > 1 && container && typeof container.querySelectorAll === 'function') {
        container.querySelectorAll<HTMLElement>('.group-container').forEach((el) => {
          const gid = el.getAttribute('data-group-id');
          if (gid && gid !== draggedFolderId && subtreeIds.has(gid)) {
            el.classList?.add?.('dragging-subtree-descendant');
          }
        });
      }
    }
  });

  const unsubDragOver = manager.monitor.addEventListener('dragover', (event) => {
    if (disposed) return;
    const { source, target } = event.operation;
    if (!source || !target) return;
    if (isSortable(source) && isBookmarkDragData(source.data) && source.data.kind === 'bookmark') {
      const targetGroupId = isSortable(target)
        ? String(target.sortable.group)
        : isBookmarkWrapperData(target.data)
          ? target.data.groupId
          : null;
      if (targetGroupId !== null && targetGroupId !== String(source.sortable.group)) {
        // 佔位列即將搬到另一個資料夾：先記下附近卡片位置，搬移後讓卡片平滑位移
        crossFolderFlip.capture();
      }
    }
    if (
      isSortable(source) &&
      isBookmarkDragData(source.data) &&
      source.data.kind === 'bookmark' &&
      !isSortable(target) &&
      isBookmarkWrapperData(target.data)
    ) {
      const targetGroupId = target.data.groupId;
      const wrapperEl = target.element as HTMLElement | undefined;
      if (targetGroupId && wrapperEl) {
        registry.moveBookmarkIntoWrapper(source.sortable, targetGroupId, wrapperEl);
      }
    }
  });

  const unsubDragMove = manager.monitor.addEventListener('dragmove', (event) => {
    if (disposed || !activeDragOrigin) return;
    const nextPoint = resolveDragMovePoint(manager, event);
    if (nextPoint) {
      lastDragPoint = nextPoint;
    }

    options.updateTrashHoverFromPoint?.(nextPoint);

    if (!nextPoint) return;
    if (activeDragOrigin.kind === 'folder') {
      dropIndicator.update(activeDragOrigin.folderId, nextPoint.x, nextPoint.y);
    } else {
      updateBookmarkHoverExpand(nextPoint);
    }
  });

  const unsubDragEnd = manager.monitor.addEventListener('dragend', (event) => {
    if (disposed || suppressingDestroyStop) return;

    const origin = activeDragOrigin;
    const source = event.operation.source;
    const finalDropIntent = dropIndicator.intent;
    const droppedOverTrash = options.isOverTrash.value;

    const endPoint = lastDragPoint ?? manager.dragOperation.position.current;
    const containerEl = options.containerRef?.value;
    const containerRect = containerEl?.getBoundingClientRect();
    const hasContainerGeometry =
      containerRect != null &&
      containerRect.right > containerRect.left &&
      containerRect.bottom > containerRect.top;
    const droppedOutsideSidebar =
      !droppedOverTrash &&
      hasContainerGeometry &&
      endPoint != null &&
      !isPointInsideRect(endPoint, containerRect);
    const canceled = Boolean(event.canceled) || droppedOutsideSidebar;

    const feedback = manager.registry.plugins.get(Feedback);
    if (feedback) {
      if (canceled || droppedOverTrash) {
        // 取消或丟入垃圾桶會立即觸發 listRenderKey remount，停用 dropAnimation 避免 status 滯留 dropping 阻擋重綁
        feedback.dropAnimation = null;
      } else if (origin?.kind === 'folder') {
        // 拖曳中的資料夾已縮成標題小卡，形狀和佔位不同，不播放回到原位的動畫
        feedback.dropAnimation = null;
      } else if (origin?.kind === 'bookmark' && isSortable(source)) {
        const targetGroupId = source.group != null ? String(source.group) : origin.sourceGroupId;
        if (targetGroupId !== origin.sourceGroupId) {
          // 跨資料夾移動會由目標資料夾掛載新 BookmarkRow，立即移除 placeholder 避免短暫雙重列
          feedback.dropAnimation = null;
        }
      }
    }

    if (origin && !canceled && !droppedOverTrash) keepDropTargetExpanded(origin, source);
    cleanupDragState();

    // 若本次結束保留了 dropAnimation，在 Feedback 移除 data-dnd-dragging 回到 idle 後補跑一次 init 同步索引
    const draggedEl = source?.element;
    clearDropCleanupObserver();
    disconnectDropCleanupObserver = observeDropAnimationEnd(draggedEl, () => {
      disconnectDropCleanupObserver = null;
      if (!disposed && pendingSync) {
        void init();
      }
    });

    if (!origin) return;

    if (canceled) {
      dropQueue.enqueue(() => runRestoredTransaction(origin));
      return;
    }

    if (origin.kind === 'bookmark') {
      const targetGroupId =
        isSortable(source) && source.group != null ? String(source.group) : origin.sourceGroupId;
      const newIndex = isSortable(source) ? source.index : undefined;
      const oldIndex = isSortable(source) ? source.initialIndex : undefined;

      dropQueue.enqueue(async () => {
        if (droppedOverTrash) {
          await runRestoredTransaction(
            origin,
            origin.bookmarkId
              ? () => options.execute({ type: 'delete-bookmark', bookmarkId: origin.bookmarkId })
              : undefined,
          );
          return;
        }
        const didMove = targetGroupId !== origin.sourceGroupId || newIndex !== oldIndex;
        if (!didMove) {
          await init();
          return;
        }
        const placements = calculateBookmarkReorderPlacements({
          bookmarks: options.bookmarks.value,
          groups: options.groups.value,
          draggedBookmarkId: origin.bookmarkId,
          sourceGroupId: origin.sourceGroupId,
          targetGroupId,
          newIndex,
        });
        if (!placements) {
          await runRestoredTransaction(origin);
          return;
        }
        const reorder = () => options.execute({ type: 'reorder-bookmarks', placements });
        if (targetGroupId !== origin.sourceGroupId) {
          // 跨資料夾：元素已被搬進目標容器，先放回原資料夾，再由資料變更讓 Vue 在目標資料夾掛載新列
          await runRestoredTransaction(origin, reorder);
        } else {
          // 同資料夾：保留 dropAnimation，讓 Vue 依新順序就地移動
          await runSortableTransaction(reorder, { remount: false, draggedEl });
        }
      });
      return;
    }

    // Folder drop
    const folderId = origin.folderId;
    dropQueue.enqueue(async () => {
      if (droppedOverTrash) {
        const shouldDelete = await confirmFolderTrashDrop(
          options.groups.value,
          options.bookmarks.value,
          folderId,
        );
        if (shouldDelete === null) return;
        await runRestoredTransaction(
          origin,
          shouldDelete
            ? () => options.execute({ type: 'delete-group', groupId: folderId })
            : undefined,
        );
        return;
      }

      if (folderId && finalDropIntent) {
        await runRestoredTransaction(origin, () =>
          options.execute({
            type: 'move-folder',
            folderId,
            dropIntent: finalDropIntent,
          }),
        );
      } else {
        await init();
      }
    });
  });

  let pendingSync = false;
  const init = async () => {
    if (disposed || isReconciling.value) return;
    pendingSync = false;
    if (!isEnabled()) {
      destroy();
      return;
    }
    await nextTick();
    if (disposed || isReconciling.value) return;
    if (!isEnabled()) {
      destroy();
      return;
    }
    const container = getContainer();
    if (!container || typeof (container as Element).querySelectorAll !== 'function') {
      destroy();
      return;
    }
    if (
      !manager.dragOperation.status.idle &&
      (!manager.dragOperation.controller || manager.dragOperation.controller.signal.aborted)
    ) {
      await nextTick();
      await nextTick();
      if (disposed || isReconciling.value || !isEnabled()) return;
    }
    if (!manager.dragOperation.status.idle) {
      pendingSync = true;
      return;
    }

    registry.sync(container);
  };

  const stopDragEnabledWatch = options.isDragEnabled
    ? watch(options.isDragEnabled, (enabled) => {
        if (!enabled) {
          destroy();
        }
      })
    : undefined;

  let stopSyncWatch: (() => void) | undefined;
  let stopDraggingWatch: (() => void) | undefined;

  if (options.syncSource) {
    const loadingRef = options.isLoading ?? shallowRef(false);
    stopSyncWatch = watch(
      [options.syncSource, loadingRef],
      ([, loading]) => {
        if (loading) return;
        if (options.isDragging.value) {
          pendingSync = true;
          return;
        }
        pendingSync = false;
        void init();
      },
      { flush: 'post' },
    );
    stopDraggingWatch = watch(
      options.isDragging,
      (dragging) => {
        if (!dragging && pendingSync && !loadingRef.value) {
          pendingSync = false;
          void init();
        }
      },
      { flush: 'post' },
    );
  }

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    stopDragEnabledWatch?.();
    stopSyncWatch?.();
    stopDraggingWatch?.();
    destroy();
    unsubDragStart();
    unsubDragOver();
    unsubDragMove();
    unsubDragEnd();
    registry.dispose();
    manager.destroy();
  };

  if (getCurrentScope()) {
    onScopeDispose(dispose);
  }

  return {
    init,
    destroy,
    dispose,
    isReconciling: readonly(isReconciling),
    transientExpandedFolderIds: transientIds,
    manager,
  };
}

import { toRaw, type Ref } from 'vue';
import type { BookmarkGroup } from '../bookmark-types';
import type { FolderDropIntent } from '@/utils/bookmark-folder-tree';
import {
  createFolderDropSession,
  type FolderCardGeometry,
  type FolderDropSession,
  type LevelStops,
} from './bookmark-folder-drop-planner';
import {
  resolveFolderRowGap,
  resolveHitTestElement,
  resolveTreeIndentationWidth,
} from './bookmark-drag-geometry';
import { resolveEffectiveCollapsedIds, type HoverExpand } from './bookmark-hover-expand';
import { t } from '@/utils/i18n';

export interface FolderDropIndicatorOptions {
  groups: Readonly<Ref<readonly BookmarkGroup[]>>;
  isOverTrash: Readonly<Ref<boolean>>;
  collapsedGroupIds?: Readonly<Ref<ReadonlySet<string>>>;
  transientIds: Readonly<Ref<ReadonlySet<string>>>;
  hoverExpand: HoverExpand;
  resolveContainer: () => HTMLElement | null;
  elementFromPoint?: (x: number, y: number) => Element | null;
  indentationWidth?: number;
}

export interface FolderDropIndicator {
  /** 依指標位置規劃資料夾放置位置並更新插入線 */
  update: (draggedFolderId: string, clientX: number, clientY: number) => void;
  clear: () => void;
  /** 目前插入線代表的放置意圖；沒有有效位置時為 null */
  readonly intent: FolderDropIntent | null;
  draggedSubtreeIds: (draggedFolderId: string) => ReadonlySet<string>;
  /** 拖曳結束時丟棄本次規劃快取，並解除拖曳小卡 */
  reset: () => void;
  /** 拖曳中的資料夾小卡：標示放下後的上層資料夾（`data-drop-destination`，由樣式顯示） */
  attachChip: (chip: HTMLElement | undefined) => void;
  /**
   * 自動捲動時指標不動但卡片在移動：捲動後以最後的指標位置重新規劃（每個影格最多一次），
   * 插入線才不會停在已經捲離指標的卡片上。回傳解除監聽的函式。
   */
  followScroll: (
    scrollRoot: Element | null,
    draggedFolderId: string,
    getPoint: () => { x: number; y: number } | undefined,
  ) => () => void;
}

interface DropSessionHolder {
  source: readonly BookmarkGroup[];
  draggedFolderId: string;
  session: FolderDropSession;
  indentStep: number | null;
}

const INDICATOR_CLASSES = [
  'drop-indicator-before',
  'drop-indicator-inside',
  'drop-indicator-after',
] as const;

const findGroupHeader = (container: HTMLElement): HTMLElement | null =>
  (container.querySelector(':scope > .group-header-row') as HTMLElement | null) ??
  (container.querySelector('.group-header-row') as HTMLElement | null);

function readCardGeometry(
  container: HTMLElement,
  header: HTMLElement | null = findGroupHeader(container),
): FolderCardGeometry | null {
  const folderId = container.getAttribute('data-group-id');
  if (!folderId) return null;
  const containerRect = container.getBoundingClientRect();
  const headerRect = header?.getBoundingClientRect();
  const rect =
    containerRect.height > 0
      ? containerRect
      : headerRect && headerRect.height > 0
        ? headerRect
        : containerRect;
  const depth = parseInt(container.getAttribute('data-depth') ?? '0', 10);
  return {
    folderId,
    depth: Number.isNaN(depth) ? 0 : depth,
    rect: {
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right,
      height: rect.height,
    },
    headerHeight: headerRect?.height,
  };
}

/**
 * 拖曳中的浮動來源（`[data-dnd-dragging]`，含其子孫）與佔位都不是可放置的卡片。
 * 浮動來源仍留在 DOM 原位卻畫在指標旁，若算進卡片清單，指標到它之間會被當成間隙，插入線跑到遠處。
 */
function isDragArtifact(el: Element): boolean {
  return el.hasAttribute('data-dnd-placeholder') || el.closest('[data-dnd-dragging]') !== null;
}

function isOverDragPlaceholder(
  containerEl: HTMLElement | null,
  hitContainer: HTMLElement | null,
  clientY: number,
): boolean {
  if (hitContainer?.hasAttribute('data-dnd-placeholder')) return true;
  if (hitContainer) return false;
  const placeholder = containerEl?.querySelector<HTMLElement>(
    '.group-container[data-dnd-placeholder]',
  );
  if (!placeholder) return false;
  const rect = placeholder.getBoundingClientRect();
  return rect.height > 0 && clientY >= rect.top && clientY <= rect.bottom;
}

const LEVEL_STOPS_CLASS = 'folder-drop-level-stops';
const DESTINATION_ATTR = 'data-drop-destination';

function removeIndicator(el: HTMLElement) {
  el.classList.remove(...INDICATOR_CLASSES);
  el.style.removeProperty('--drop-indicator-indent');
  el.style.removeProperty('--drop-indicator-offset-y');
}

/**
 * 多層交界的層級刻度：插入線所在高度、每個可選層級的感應區中心各一個點，選中的實心。
 * 讓使用者看出這裡能左右移動選層級，指標移到哪個點上就選那一層；只在交界出現。
 */
function renderLevelStops(
  slotContainer: HTMLElement,
  stops: LevelStops,
  indentStep: number,
  lineTop: string,
): HTMLElement {
  const host = slotContainer.ownerDocument.createElement('div');
  host.className = LEVEL_STOPS_CLASS;
  host.setAttribute('aria-hidden', 'true');
  host.style.top = lineTop;
  // 位置相對插入線所在卡片：卡片左緣在根層左緣右方 slotDepth 個真實縮排處
  const slotOffset = stops.slotDepth * indentStep;
  stops.depths.forEach((depth, index) => {
    const dot = slotContainer.ownerDocument.createElement('span');
    dot.style.left = `${(index + 0.5) * stops.zoneWidth - slotOffset}px`;
    if (depth === stops.selected) dot.setAttribute('data-selected', '');
    host.appendChild(dot);
  });
  slotContainer.appendChild(host);
  return host;
}

/** 資料夾拖曳的放置規劃與插入線（before／inside／after）呈現。 */
export function createFolderDropIndicator(
  options: FolderDropIndicatorOptions,
): FolderDropIndicator {
  let activeIntent: FolderDropIntent | null = null;
  let activeIndicatorEl: HTMLElement | null = null;
  let activeContainerEl: HTMLElement | null = null;
  let activeSession: DropSessionHolder | null = null;
  let activeLevelStops: HTMLElement | null = null;
  let chipEl: HTMLElement | null = null;

  const describeDestination = (parentId: string | null): string => {
    if (parentId === null) return t('bookmark.folder.dragDestinationRoot');
    const name = options.groups.value.find((group) => group.id === parentId)?.name ?? '';
    return t('bookmark.folder.dragDestinationFolder', { name });
  };

  const getSession = (draggedFolderId: string): DropSessionHolder => {
    const source = options.groups.value;
    if (
      activeSession &&
      activeSession.source === source &&
      activeSession.draggedFolderId === draggedFolderId
    ) {
      return activeSession;
    }
    const folders = toRaw(source).map((group) => toRaw(group));
    activeSession = {
      source,
      draggedFolderId,
      session: createFolderDropSession(folders, draggedFolderId),
      indentStep: null,
    };
    return activeSession;
  };

  const clear = () => {
    if (activeIndicatorEl) {
      removeIndicator(activeIndicatorEl);
      activeIndicatorEl = null;
    }
    if (activeContainerEl) {
      removeIndicator(activeContainerEl);
      activeContainerEl = null;
    }
    activeLevelStops?.remove();
    activeLevelStops = null;
    chipEl?.removeAttribute(DESTINATION_ATTR);
    activeIntent = null;
  };

  const clearAll = () => {
    clear();
    options.hoverExpand.cancel();
  };

  const update = (draggedFolderId: string, clientX: number, clientY: number) => {
    if (typeof document === 'undefined') return;
    if (options.isOverTrash.value) {
      clearAll();
      return;
    }

    const containerEl = options.resolveContainer();
    const elem = resolveHitTestElement(containerEl, clientX, clientY, options.elementFromPoint);
    const hitCandidate = elem?.closest('.group-container') as HTMLElement | null;
    const targetContainer =
      hitCandidate &&
      !hitCandidate.hasAttribute('data-dnd-placeholder') &&
      isDragArtifact(hitCandidate)
        ? null
        : hitCandidate;

    let hitFolderId: string | null = null;
    let cards: FolderCardGeometry[] = [];

    // 指標停在被拖曳資料夾自己的佔位上：放回原位等於沒移動，不顯示插入線。
    // 佔位不在卡片清單裡，否則它佔的整段高度會被當成兩張卡片之間的間隙，插入線跑到遠處。
    if (isOverDragPlaceholder(containerEl, targetContainer, clientY)) {
      clearAll();
      return;
    }

    if (targetContainer) {
      const targetHeader = findGroupHeader(targetContainer);
      const hitGeometry = targetHeader ? readCardGeometry(targetContainer, targetHeader) : null;
      if (!hitGeometry) {
        clearAll();
        return;
      }
      hitFolderId = hitGeometry.folderId;
      cards = [hitGeometry];
    } else if (containerEl) {
      cards = Array.from(
        containerEl.querySelectorAll<HTMLElement>('.group-container[data-group-id]'),
      )
        .filter((el) => !isDragArtifact(el))
        .map((container) => readCardGeometry(container))
        .filter((card): card is FolderCardGeometry => card !== null);
    } else {
      clearAll();
      return;
    }

    const sessionHolder = getSession(draggedFolderId);
    // 每層縮排寬度每次拖曳只量一次：多層交界依指標水平位置選層級、after 展開子樹的負縮排都要用到
    if (sessionHolder.indentStep === null) {
      sessionHolder.indentStep =
        options.indentationWidth ?? resolveTreeIndentationWidth(containerEl);
    }
    const indentStep = sessionHolder.indentStep;
    const plan = sessionHolder.session.plan({
      pointer: { x: clientX, y: clientY },
      hitFolderId,
      cards,
      collapsedFolderIds: resolveEffectiveCollapsedIds(
        options.collapsedGroupIds?.value,
        options.transientIds.value,
      ),
      indentStep,
    });

    if (!plan) {
      clearAll();
      return;
    }

    if (plan.shouldAutoExpand) {
      options.hoverExpand.schedule(plan.dropIntent.targetFolderId);
    } else {
      options.hoverExpand.cancel();
    }

    const slotContainer =
      (containerEl?.querySelector(
        `.group-container[data-group-id="${plan.slotFolderId}"]:not([data-dnd-placeholder])`,
      ) as HTMLElement | null) ?? targetContainer;
    if (!slotContainer) {
      clear();
      return;
    }
    const slotHeader = findGroupHeader(slotContainer);

    const indicatorPosition = plan.indicatorPosition;
    const offsetY =
      indicatorPosition === 'inside'
        ? 0
        : -(resolveFolderRowGap(containerEl, slotContainer, indicatorPosition) / 2);
    const newIndent = `${plan.indentSteps * indentStep}px`;
    const newOffsetY = `${offsetY}px`;

    const unchanged =
      activeContainerEl === slotContainer &&
      activeIndicatorEl === slotHeader &&
      activeIntent?.position === plan.dropIntent.position &&
      activeIntent?.targetFolderId === plan.dropIntent.targetFolderId &&
      activeContainerEl.style.getPropertyValue('--drop-indicator-indent') === newIndent &&
      (indicatorPosition === 'inside' ||
        activeContainerEl.style.getPropertyValue('--drop-indicator-offset-y') === newOffsetY);
    if (unchanged) return;

    clear();
    for (const el of slotHeader ? [slotContainer, slotHeader] : [slotContainer]) {
      el.classList.add(`drop-indicator-${indicatorPosition}`);
      el.style.setProperty('--drop-indicator-indent', newIndent);
      if (indicatorPosition !== 'inside') {
        el.style.setProperty('--drop-indicator-offset-y', newOffsetY);
      }
    }
    if (plan.levelStops) {
      const lineTop = indicatorPosition === 'after' ? `calc(100% - ${offsetY}px)` : `${offsetY}px`;
      activeLevelStops = renderLevelStops(slotContainer, plan.levelStops, indentStep, lineTop);
    }
    chipEl?.setAttribute(DESTINATION_ATTR, describeDestination(plan.destinationParentId));
    activeContainerEl = slotContainer;
    activeIndicatorEl = slotHeader;
    activeIntent = plan.dropIntent;
  };

  return {
    update,
    clear,
    get intent() {
      return activeIntent;
    },
    draggedSubtreeIds: (draggedFolderId) => getSession(draggedFolderId).session.draggedSubtreeIds,
    reset: () => {
      activeSession = null;
      chipEl?.removeAttribute(DESTINATION_ATTR);
      chipEl = null;
    },
    attachChip: (chip) => {
      chipEl?.removeAttribute(DESTINATION_ATTR);
      chipEl = chip ?? null;
    },
    followScroll: (scrollRoot, draggedFolderId, getPoint) => {
      if (!scrollRoot || typeof requestAnimationFrame !== 'function') return () => {};
      let frame: number | null = null;
      const onScroll = () => {
        if (frame !== null) return;
        frame = requestAnimationFrame(() => {
          frame = null;
          const point = getPoint();
          if (point) update(draggedFolderId, point.x, point.y);
        });
      };
      scrollRoot.addEventListener('scroll', onScroll, { passive: true });
      return () => {
        scrollRoot.removeEventListener('scroll', onScroll);
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
      };
    },
  };
}

import type { BookmarkGroup } from '../bookmark-types';
import {
  getFolderSubtreeIds,
  getVisibleFlattenedFolders,
  resolveFolderDropPlacement,
  type FolderDropIntent,
  type FolderDropPosition,
  type VisibleFolderItem,
} from '@/utils/bookmark-folder-tree';

export interface FolderCardRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
  height: number;
}

export interface FolderCardGeometry {
  folderId: string;
  depth: number;
  rect: FolderCardRect;
  /** Header row height used for adaptive edge-zone sizing; falls back to rect.height or 40. */
  headerHeight?: number;
}

export interface FolderDropPlanInput {
  pointer: { x: number; y: number };
  /** Folder card directly under the pointer, or null when the pointer is in a gap/margin. */
  hitFolderId: string | null;
  /** Visible folder cards in DOM order (only the hit card is required when hitFolderId is set). */
  cards: readonly FolderCardGeometry[];
  /** Effective collapsed folder IDs (excluding any transiently expanded folders). */
  collapsedFolderIds: ReadonlySet<string>;
  /** 每層縮排寬度（px）；提供時，多層交界處可用指標的水平位置選擇放置層級 */
  indentStep?: number;
}

export interface FolderDropPlan {
  dropIntent: FolderDropIntent;
  /** Folder card that owns the visual drop indicator. */
  slotFolderId: string;
  indicatorPosition: FolderDropPosition;
  /** Integer depth delta (projectedDepth - slotDepth); DOM adapter multiplies by indentStep. */
  indentSteps: number;
  /** Whether hovering on this target should trigger transient auto-expand. */
  shouldAutoExpand: boolean;
  /** 放下後的上層資料夾；null 表示根目錄 */
  destinationParentId: string | null;
  /** 多層交界（插入線上下兩張卡片層級不同）可選的層級；不在交界時為 null */
  levelStops: LevelStops | null;
}

export interface LevelStops {
  /** 可選的層級（由淺到深） */
  depths: readonly number[];
  /** 目前選中的層級 */
  selected: number;
  /** 插入線所在卡片的層級，用來把層級換算成相對該卡片的位置 */
  slotDepth: number;
  /** 每個可選層級的水平感應區寬度（px），從根層左緣起依序排列 */
  zoneWidth: number;
}

/**
 * 交界處每個層級的水平感應區寬度上限的基準。實際縮排可能只有幾 px（依介面縮放與密度），
 * 感應區太窄難以對準，所以至少給這個寬度（層級很多時再依清單寬度壓縮）；插入線仍畫在真實的縮排位置。
 */
const MIN_LEVEL_ZONE_PX = 20;

function resolveLevelZoneWidth(indentStep: number): number {
  return Math.max(indentStep, MIN_LEVEL_ZONE_PX);
}

export interface FolderDropSession {
  readonly draggedFolderId: string;
  readonly draggedSubtreeIds: ReadonlySet<string>;
  plan(input: FolderDropPlanInput): FolderDropPlan | null;
}

const FIRST_CARD_TOP_CORRIDOR_PX = 16;
const LAST_CARD_ROOT_OUTDENT_THRESHOLD_PX = 8;

interface GapTarget {
  targetCard: FolderCardGeometry;
  /** null：指標在卡片的垂直範圍內（但在它左側縮排區），照上下緣區分類，中段不放置 */
  forcedDropPosition: 'before' | 'after' | null;
  forcedTargetFolderId: string | null;
}

function resolveGapTarget(
  cards: readonly FolderCardGeometry[],
  pointer: { x: number; y: number },
  draggedFolderId: string,
): GapTarget | null {
  // 子資料夾卡片往右縮排：指標在它左側的縮排區也算在這一列（用來往外層挑放置層級），
  // 所以水平範圍以最左邊（根層）的卡片為準
  let minLeft = Infinity;
  for (const c of cards) {
    if (c.rect.height > 0) minLeft = Math.min(minLeft, c.rect.left);
  }

  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    const rect = c.rect;
    if (rect.height <= 0 || pointer.x < minLeft || pointer.x > rect.right) continue;

    if (pointer.y >= rect.top && pointer.y <= rect.bottom) {
      return {
        targetCard: c,
        forcedDropPosition: null,
        forcedTargetFolderId: null,
      };
    }

    // Pointer slightly above the first card
    if (i === 0 && pointer.y < rect.top && rect.top - pointer.y <= FIRST_CARD_TOP_CORRIDOR_PX) {
      return {
        targetCard: c,
        forcedDropPosition: 'before',
        forcedTargetFolderId: null,
      };
    }

    // Pointer in the vertical gap between two adjacent cards
    const nextC = cards[i + 1];
    if (nextC) {
      const nextRect = nextC.rect;
      if (nextRect.height > 0 && pointer.y > rect.bottom && pointer.y < nextRect.top) {
        const midY = (rect.bottom + nextRect.top) / 2;
        if (pointer.y >= midY && pointer.x <= nextRect.right) {
          return {
            targetCard: nextC,
            forcedDropPosition: 'before',
            forcedTargetFolderId: null,
          };
        }
        return {
          targetCard: c,
          forcedDropPosition: 'after',
          forcedTargetFolderId: null,
        };
      }
    } else if (pointer.y > rect.bottom) {
      // 指標在最後一張卡片下方：緊貼時接在它後面；再往下（清單尾端的空白，不限距離）放到根層最後。
      // 不設下限距離，被拖曳資料夾的佔位排在最後時才不會把這段空間佔掉，讓根層最後無處可放
      let forcedTargetFolderId: string | null = null;
      if (c.depth > 0 && pointer.y - rect.bottom > LAST_CARD_ROOT_OUTDENT_THRESHOLD_PX) {
        for (let j = cards.length - 1; j >= 0; j--) {
          if (cards[j].depth === 0 && cards[j].folderId !== draggedFolderId) {
            forcedTargetFolderId = cards[j].folderId;
            break;
          }
        }
      }
      return {
        targetCard: c,
        forcedDropPosition: 'after',
        forcedTargetFolderId,
      };
    }
  }

  return null;
}

function classifyVerticalZone(
  card: FolderCardGeometry,
  pointerY: number,
  forcedDropPosition: 'before' | 'after' | null,
): FolderDropPosition {
  if (forcedDropPosition) return forcedDropPosition;

  const cHeight = card.rect.height;
  const baseRowHeight =
    card.headerHeight && card.headerHeight > 0 ? card.headerHeight : cHeight > 0 ? cHeight : 40;
  const edgeHeight = Math.max(
    4,
    Math.min(Math.round(baseRowHeight * 0.25), Math.floor(cHeight / 3)),
  );

  if (pointerY <= card.rect.top + edgeHeight) return 'before';
  if (pointerY >= card.rect.bottom - edgeHeight) return 'after';
  return 'inside';
}

interface Junction {
  /** 插入線正上方的可見資料夾（較深的那一側） */
  upperIndex: number;
  /** 交界可選的層級（由淺到深） */
  depths: number[];
  /** 根層卡片左緣，層級感應區的起點 */
  rootLeft: number;
  zoneWidth: number;
}

/**
 * 多層交界：深層卡片 P 之後緊接較淺的卡片 N（或清單結尾）時，P 與 N 之間可以放在 N 的層級到 P 的層級
 * 之間任一層。在交界處完全由指標水平位置決定層級：從根層左緣起每個可選層級一格，越往右越內層，
 * 最後一格（最內層）延伸到右側；整段最多佔清單寬度的一半，層級再深，指標在右半邊也一定是最內層。
 */
function resolveJunction(
  visibleFolders: readonly VisibleFolderItem[],
  upperIndex: number,
  referenceCard: FolderCardGeometry,
  indentStep: number,
): Junction | null {
  const upper = visibleFolders[upperIndex];
  if (!upper) return null;
  const minDepth = visibleFolders[upperIndex + 1]?.depth ?? 0;
  if (minDepth >= upper.depth) return null;

  const depths: number[] = [];
  for (let depth = minDepth; depth <= upper.depth; depth++) depths.push(depth);
  const rootLeft = referenceCard.rect.left - referenceCard.depth * indentStep;
  const spanLimit = Math.max(0, referenceCard.rect.right - rootLeft) / 2;
  const zoneWidth = Math.min(resolveLevelZoneWidth(indentStep), spanLimit / depths.length);
  return { upperIndex, depths, rootLeft, zoneWidth };
}

function pickJunctionDepth(junction: Junction, pointerX: number): number {
  const { depths, rootLeft, zoneWidth } = junction;
  if (!(zoneWidth > 0)) return depths[depths.length - 1];
  const index = Math.floor((pointerX - rootLeft) / zoneWidth);
  return depths[Math.min(Math.max(index, 0), depths.length - 1)];
}

/** 前序排列的可見樹中，從 index 往前第一個該層項目就是它在該層的祖先（或它自己） */
function findAncestorAtDepth(
  visibleFolders: readonly VisibleFolderItem[],
  index: number,
  depth: number,
): number {
  for (let i = index; i >= 0; i--) {
    if (visibleFolders[i].depth === depth) return i;
  }
  return -1;
}

/** 「放在 target 之後」實際接在它整個可見子樹之後：回傳子樹最後一個可見項目 */
function lastVisibleDescendantIndex(
  visibleFolders: readonly VisibleFolderItem[],
  index: number,
): number {
  const depth = visibleFolders[index].depth;
  let last = index;
  for (let i = index + 1; i < visibleFolders.length; i++) {
    if (visibleFolders[i].depth <= depth) break;
    last = i;
  }
  return last;
}

/**
 * Create a per-drag Bookmark folder drop planning session.
 *
 * Encapsulates subtree exclusion, visible-tree caching, explicit vertical drop-zone
 * classification, inter-card gap corridor snapping, canonical placement validation,
 * and visual slot-target resolution behind a single pure interface.
 */
export function createFolderDropSession(
  folders: readonly BookmarkGroup[],
  draggedFolderId: string,
): FolderDropSession {
  const draggedSubtreeIds: ReadonlySet<string> = draggedFolderId
    ? getFolderSubtreeIds(folders, draggedFolderId)
    : new Set<string>();

  let cachedVisibleKey: string | null = null;
  let cachedVisibleFolders: readonly VisibleFolderItem[] = [];
  /** 含被拖曳資料夾的可見順序（和畫面一致），判斷它是否就排在某張卡片正下方 */
  let cachedRenderedFolders: readonly VisibleFolderItem[] = [];

  const getCachedVisibleFolders = (
    collapsedFolderIds: ReadonlySet<string>,
  ): readonly VisibleFolderItem[] => {
    const key = Array.from(collapsedFolderIds).sort().join('\u0000');
    if (cachedVisibleKey !== key) {
      cachedVisibleFolders = getVisibleFlattenedFolders(
        folders,
        collapsedFolderIds,
        draggedFolderId,
      );
      cachedRenderedFolders = getVisibleFlattenedFolders(folders, collapsedFolderIds);
      cachedVisibleKey = key;
    }
    return cachedVisibleFolders;
  };

  const plan = (input: FolderDropPlanInput): FolderDropPlan | null => {
    if (!draggedFolderId) return null;

    let targetCard: FolderCardGeometry | null = input.hitFolderId
      ? (input.cards.find((c) => c.folderId === input.hitFolderId) ?? null)
      : null;
    let forcedDropPosition: 'before' | 'after' | null = null;
    let forcedTargetFolderId: string | null = null;

    if (!targetCard) {
      const gapMatch = resolveGapTarget(input.cards, input.pointer, draggedFolderId);
      if (!gapMatch) return null;
      targetCard = gapMatch.targetCard;
      forcedDropPosition = gapMatch.forcedDropPosition;
      forcedTargetFolderId = gapMatch.forcedTargetFolderId;
    }

    const targetFolderId = forcedTargetFolderId ?? targetCard.folderId;
    if (
      !targetFolderId ||
      targetFolderId === draggedFolderId ||
      draggedSubtreeIds.has(targetFolderId)
    ) {
      return null;
    }

    if (targetCard.rect.height <= 0) return null;

    const edgeOnly = !input.hitFolderId && forcedDropPosition === null;
    let dropPosition = classifyVerticalZone(targetCard, input.pointer.y, forcedDropPosition);
    if (edgeOnly && dropPosition === 'inside') return null;

    const visibleFolders = getCachedVisibleFolders(input.collapsedFolderIds);
    let targetIndex = visibleFolders.findIndex((f) => f.id === targetFolderId);
    if (targetIndex === -1) return null;

    // 已展開且有可見子資料夾的卡片，緊接在它下方的是第一個子資料夾，不是它整個子樹的結尾：
    // 「之後」若照字面排到子樹後面，插入線會跳到遠離指標的子樹底部。改成「第一個子資料夾之前」，
    // 放置位置與插入線都在指標所在處。
    const nextVisible = visibleFolders[targetIndex + 1];
    if (
      dropPosition === 'after' &&
      !forcedTargetFolderId &&
      nextVisible &&
      nextVisible.depth > visibleFolders[targetIndex].depth
    ) {
      // 被拖曳的資料夾本來就是第一個子資料夾：放回原位等於沒移動，它的佔位隔在中間，
      // 插入線若畫在下一個子資料夾上會遠離指標
      const renderedIndex = cachedRenderedFolders.findIndex((f) => f.id === targetFolderId);
      if (cachedRenderedFolders[renderedIndex + 1]?.id === draggedFolderId) return null;
      targetIndex += 1;
      dropPosition = 'before';
    }

    const junction =
      dropPosition !== 'inside' && input.indentStep && input.indentStep > 0
        ? resolveJunction(
            visibleFolders,
            dropPosition === 'after'
              ? lastVisibleDescendantIndex(visibleFolders, targetIndex)
              : targetIndex - 1,
            targetCard,
            input.indentStep,
          )
        : null;
    // 指標往下拉離最後一張卡片時（forcedTargetFolderId）已明確指定根層最後，不再依水平位置改層級
    if (junction && !forcedTargetFolderId) {
      const ancestorIndex = findAncestorAtDepth(
        visibleFolders,
        junction.upperIndex,
        pickJunctionDepth(junction, input.pointer.x),
      );
      if (ancestorIndex !== -1) {
        targetIndex = ancestorIndex;
        dropPosition = 'after';
      }
    }

    const targetItem = visibleFolders[targetIndex];

    const dropIntent: FolderDropIntent = {
      targetFolderId: targetItem.id,
      position: dropPosition,
    };
    const projectedDepth = dropPosition === 'inside' ? targetItem.depth + 1 : targetItem.depth;

    const validation = resolveFolderDropPlacement(folders, draggedFolderId, dropIntent);
    if (!validation.ok) return null;

    const slotIndex =
      dropPosition === 'after'
        ? lastVisibleDescendantIndex(visibleFolders, targetIndex)
        : targetIndex;
    const slotItem = visibleFolders[slotIndex];
    const slotFolderId = slotItem.id;
    const indentSteps = dropPosition === 'after' ? projectedDepth - slotItem.depth : 0;

    const shouldAutoExpand =
      input.collapsedFolderIds.has(targetFolderId) && dropPosition === 'inside';

    return {
      dropIntent,
      slotFolderId,
      indicatorPosition: dropPosition,
      indentSteps,
      shouldAutoExpand,
      destinationParentId: validation.targetParentId ?? null,
      levelStops: junction
        ? {
            depths: junction.depths,
            selected: projectedDepth,
            slotDepth: slotItem.depth,
            zoneWidth: junction.zoneWidth,
          }
        : null,
    };
  };

  return {
    draggedFolderId,
    draggedSubtreeIds,
    plan,
  };
}

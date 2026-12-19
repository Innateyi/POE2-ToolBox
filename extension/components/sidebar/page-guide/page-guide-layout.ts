import type { I18nKey } from '@/utils/i18n';
import {
  SIDEBAR_DESCRIPTORS,
  type SidebarDescriptor,
  type SidebarDescriptorId,
} from '@/utils/sidebar-modules';
import { type GuideBubblePosition, type GuideRect, type GuideSize } from './page-guide-geometry';
import type { PageGuideDemoFocus } from './page-guide-tour';

export type MockShowcaseLayoutMode = 'stack' | 'side';

export interface MockShowcaseLayoutInput {
  areaLeft: number;
  areaRight: number;
  viewportHeight: number;
  mockWidth: number;
  mockHeight: number;
  demoFocus?: PageGuideDemoFocus | null;
  fontSizeScale?: number;
  highlightExpanded?: boolean;
  edgeGap?: number;
}

export interface MockShowcaseLayoutResult {
  mode: MockShowcaseLayoutMode;
  left: number;
  top: number;
}

export interface SidebarCalloutSpec {
  readonly id: SidebarDescriptorId;
  readonly selector: string;
  readonly titleKey: I18nKey;
  readonly descKey: I18nKey;
}

export interface SidebarCallout {
  id: string;
  top: number;
  left?: number;
  right?: number;
  side: 'left' | 'right';
  titleKey: I18nKey;
  descKey: I18nKey;
}

export interface SidebarCalloutMetrics {
  key: string;
  titleWidth: number;
  cardWidth: number;
  height: number;
}

export interface ResizeHandleGeometry {
  rect: GuideRect;
  centerX: number;
  side: 'left' | 'right';
}

export interface ResizeHandleIndicator {
  top: number;
  left: number;
  width: number;
  height: number;
  centerX: number;
  anchorY: number;
  side: 'left' | 'right';
  calloutLeft?: number;
  calloutRight?: number;
}

export interface CollapsedTabRailSegment {
  top: number;
  height: number;
}

export interface CollapsedTabIndicator {
  edge: 'left' | 'right';
  spotlightRect: GuideRect;
  anchorY: number;
  railX: number;
  upperRail: CollapsedTabRailSegment | null;
  lowerRail: CollapsedTabRailSegment | null;
  calloutLeft?: number;
  calloutRight?: number;
}

type SidebarActionDescriptorId = Extract<SidebarDescriptor, { readonly kind: 'action' }>['id'];

const SIDEBAR_CALLOUT_DESC_KEYS: Readonly<Record<SidebarDescriptorId, I18nKey>> = Object.freeze({
  bookmark: 'pageGuide.tour.sidebar.item.bookmark',
  history: 'pageGuide.tour.sidebar.item.history',
  'stat-group-template': 'pageGuide.tour.sidebar.item.statGroupTemplate',
  'pob-build': 'pageGuide.tour.sidebar.item.pobBuild',
  'pinned-items': 'pageGuide.tour.sidebar.item.pinnedItems',
  'result-board': 'pageGuide.tour.sidebar.item.resultBoard',
  'live-search': 'pageGuide.tour.sidebar.item.liveSearch',
  'market-analytics': 'pageGuide.tour.sidebar.item.marketAnalytics',
  tools: 'pageGuide.tour.sidebar.item.tools',
  settings: 'pageGuide.tour.sidebar.item.settings',
});

const SIDEBAR_ACTION_CALLOUT_META: Readonly<
  Record<SidebarActionDescriptorId, { readonly selector: string; readonly titleKey: I18nKey }>
> = Object.freeze({
  'live-search': {
    selector: '[data-sidebar-action="open-live-search"]',
    titleKey: 'sidebar.nav.openLiveSearch',
  },
  'market-analytics': {
    selector: '[data-sidebar-action="open-market-analytics"]',
    titleKey: 'sidebar.nav.openMarketAnalytics',
  },
});

/** 由單一宣告式 SIDEBAR_DESCRIPTORS 推導的側欄導覽列標註規格 */
export const SIDEBAR_CALLOUT_SPECS: readonly SidebarCalloutSpec[] = Object.freeze(
  SIDEBAR_DESCRIPTORS.map((descriptor): SidebarCalloutSpec => {
    const descKey = SIDEBAR_CALLOUT_DESC_KEYS[descriptor.id];
    if (descriptor.kind === 'action') {
      const actionMeta = SIDEBAR_ACTION_CALLOUT_META[descriptor.id];
      return Object.freeze({
        id: descriptor.id,
        selector: actionMeta.selector,
        titleKey: actionMeta.titleKey,
        descKey,
      });
    }
    return Object.freeze({
      id: descriptor.id,
      selector: `[data-sidebar-tab="${descriptor.id}"]`,
      titleKey: descriptor.labelKey,
      descKey,
    });
  }),
);

export function sameGuideRect(a: GuideRect | null, b: GuideRect | null): boolean {
  if (!a || !b) return a === b;
  return a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height;
}

export function rectsOverlap(a: GuideRect, b: GuideRect): boolean {
  return !(
    a.left + a.width <= b.left ||
    a.left >= b.left + b.width ||
    a.top + a.height <= b.top ||
    a.top >= b.top + b.height
  );
}

export function sameResizeIndicator(
  a: ResizeHandleIndicator | null,
  b: ResizeHandleIndicator | null,
): boolean {
  if (!a || !b) return a === b;
  return (
    a.top === b.top &&
    a.left === b.left &&
    a.width === b.width &&
    a.height === b.height &&
    a.centerX === b.centerX &&
    a.anchorY === b.anchorY &&
    a.side === b.side &&
    a.calloutLeft === b.calloutLeft &&
    a.calloutRight === b.calloutRight
  );
}

function sameRailSegment(
  a: CollapsedTabRailSegment | null,
  b: CollapsedTabRailSegment | null,
): boolean {
  if (!a || !b) return a === b;
  return a.top === b.top && a.height === b.height;
}

export function sameCollapsedTabIndicator(
  a: CollapsedTabIndicator | null,
  b: CollapsedTabIndicator | null,
): boolean {
  if (!a || !b) return a === b;
  return (
    a.edge === b.edge &&
    sameGuideRect(a.spotlightRect, b.spotlightRect) &&
    a.anchorY === b.anchorY &&
    a.railX === b.railX &&
    sameRailSegment(a.upperRail, b.upperRail) &&
    sameRailSegment(a.lowerRail, b.lowerRail) &&
    a.calloutLeft === b.calloutLeft &&
    a.calloutRight === b.calloutRight
  );
}

export function sameSidebarCallouts(
  a: readonly SidebarCallout[],
  b: readonly SidebarCallout[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    if (
      x.id !== y.id ||
      x.top !== y.top ||
      x.left !== y.left ||
      x.right !== y.right ||
      x.side !== y.side
    ) {
      return false;
    }
  }
  return true;
}

export function buildSidebarCallouts(
  navRect: GuideRect,
  items: readonly { spec: SidebarCalloutSpec; rect: GuideRect }[],
  viewportWidth: number,
): SidebarCallout[] {
  if (navRect.width <= 0 || navRect.height <= 0) return [];
  const side: 'left' | 'right' =
    navRect.left + navRect.width / 2 < viewportWidth / 2 ? 'right' : 'left';
  const navRight = navRect.left + navRect.width;
  const result: SidebarCallout[] = [];
  for (const { spec, rect } of items) {
    if (rect.width <= 0 || rect.height <= 0) continue;
    const top = Math.round(rect.top + rect.height / 2);
    if (side === 'right') {
      result.push({
        id: spec.id,
        top,
        left: Math.round(navRight + 12),
        side,
        titleKey: spec.titleKey,
        descKey: spec.descKey,
      });
    } else {
      result.push({
        id: spec.id,
        top,
        right: Math.round(viewportWidth - navRect.left + 12),
        side,
        titleKey: spec.titleKey,
        descKey: spec.descKey,
      });
    }
  }
  return result;
}

export function computeSidebarCalloutMetrics(input: {
  layoutKey: string;
  titleWidths: readonly number[];
  descWidths: readonly number[];
  firstCardWidth: number;
  cardHeights: readonly number[];
  edgeOffset: number;
  viewportWidth: number;
}): SidebarCalloutMetrics | null {
  if (input.titleWidths.length === 0 || input.descWidths.length === 0) return null;
  const maxTitle = Math.ceil(Math.max(0, ...input.titleWidths));
  const maxDesc = Math.ceil(Math.max(0, ...input.descWidths));
  if (maxTitle <= 0 || maxDesc <= 0) return null;

  const chrome = Math.max(
    0,
    Math.ceil(input.firstCardWidth - (input.titleWidths[0] ?? 0) - (input.descWidths[0] ?? 0)),
  );
  const available = Math.max(220, input.viewportWidth - input.edgeOffset - 16);
  const cardWidth = Math.min(maxTitle + maxDesc + chrome + 2, available);
  const titleWidth = Math.min(maxTitle, Math.floor(cardWidth * 0.45));
  const height = Math.ceil(Math.max(34, ...input.cardHeights));

  return {
    key: input.layoutKey,
    titleWidth,
    cardWidth,
    height,
  };
}

export function expandTargetRectForCallouts(
  target: GuideRect | null,
  calloutRects: readonly GuideRect[],
): GuideRect | null {
  if (!target || calloutRects.length === 0) return target;
  let minLeft = target.left;
  let maxRight = target.left + target.width;
  for (const rect of calloutRects) {
    if (rect.width <= 0) continue;
    minLeft = Math.min(minLeft, rect.left - 8);
    maxRight = Math.max(maxRight, rect.left + rect.width + 8);
  }
  return {
    top: target.top,
    left: minLeft,
    width: maxRight - minLeft,
    height: target.height,
  };
}

/** 與 `assets/main.css` 的 `.pxd-collapsed-tab { --pxd-collapsed-tab-peek: 20px }` 保持同步 */
const COLLAPSED_TAB_PEEK_WIDTH = 20;
const COLLAPSED_TAB_SPOTLIGHT_EXTRA = 12;
const COLLAPSED_TAB_RAIL_LENGTH = 48;
const COLLAPSED_TAB_RAIL_GAP = 6;
const COLLAPSED_TAB_MIN_RAIL_HEIGHT = 16;
const COLLAPSED_TAB_VIEWPORT_PAD = 12;
const COLLAPSED_TAB_CALLOUT_GAP = 16;

export function buildCollapsedTabIndicator(
  expandRect: GuideRect,
  edge: 'left' | 'right',
  viewport: GuideSize,
): CollapsedTabIndicator {
  const fullWidth = Math.max(COLLAPSED_TAB_PEEK_WIDTH, Math.ceil(expandRect.width));
  const spotlightWidth = Math.min(viewport.width, fullWidth + COLLAPSED_TAB_SPOTLIGHT_EXTRA);
  const tabTop = Math.round(expandRect.top);
  const tabBottom = Math.round(expandRect.top + expandRect.height);

  const upperTop = Math.max(
    COLLAPSED_TAB_VIEWPORT_PAD,
    tabTop - COLLAPSED_TAB_RAIL_GAP - COLLAPSED_TAB_RAIL_LENGTH,
  );
  const upperHeight = tabTop - COLLAPSED_TAB_RAIL_GAP - upperTop;
  const upperRail =
    upperHeight >= COLLAPSED_TAB_MIN_RAIL_HEIGHT ? { top: upperTop, height: upperHeight } : null;

  const lowerTop = tabBottom + COLLAPSED_TAB_RAIL_GAP;
  const lowerBottom = Math.min(
    viewport.height - COLLAPSED_TAB_VIEWPORT_PAD,
    lowerTop + COLLAPSED_TAB_RAIL_LENGTH,
  );
  const lowerHeight = lowerBottom - lowerTop;
  const lowerRail =
    lowerHeight >= COLLAPSED_TAB_MIN_RAIL_HEIGHT ? { top: lowerTop, height: lowerHeight } : null;

  const spotlightTop = Math.max(0, upperRail ? upperRail.top - 6 : tabTop - 8);
  const spotlightBottom = Math.min(
    viewport.height,
    lowerRail ? lowerRail.top + lowerRail.height + 6 : tabBottom + 8,
  );
  const spotlightRect: GuideRect = {
    top: spotlightTop,
    left: edge === 'left' ? 0 : Math.max(0, viewport.width - spotlightWidth),
    width: spotlightWidth,
    height: Math.max(0, spotlightBottom - spotlightTop),
  };

  const railX =
    edge === 'left'
      ? Math.round(COLLAPSED_TAB_PEEK_WIDTH / 2)
      : Math.round(viewport.width - COLLAPSED_TAB_PEEK_WIDTH / 2);
  const anchorY = Math.min(
    viewport.height - 24,
    Math.max(24, Math.round(expandRect.top + expandRect.height / 2)),
  );

  return {
    edge,
    spotlightRect,
    anchorY,
    railX,
    upperRail,
    lowerRail,
    ...(edge === 'left'
      ? { calloutLeft: spotlightWidth + COLLAPSED_TAB_CALLOUT_GAP }
      : { calloutRight: spotlightWidth + COLLAPSED_TAB_CALLOUT_GAP }),
  };
}

export function resolveResizeHandleSide(
  centerX: number,
  panelRect: GuideRect | null,
  viewportWidth: number,
): 'left' | 'right' {
  if (panelRect && panelRect.width > 0) {
    return centerX < panelRect.left + panelRect.width / 2 ? 'left' : 'right';
  }
  return centerX < viewportWidth / 2 ? 'right' : 'left';
}

export function computeResizeAnchorY(
  handleRect: GuideRect,
  bubbleRect: { top: number; height: number } | null,
  viewportHeight: number,
): number {
  const minY = Math.max(28, Math.round(handleRect.top + 28));
  const maxY = Math.min(viewportHeight - 28, Math.round(handleRect.top + handleRect.height - 28));
  if (!bubbleRect) {
    return Math.min(maxY, Math.max(minY, Math.round(handleRect.top + handleRect.height * 0.25)));
  }
  const clearance = 36;
  const aboveY = bubbleRect.top - clearance;
  if (aboveY >= minY) return aboveY;
  const belowY = bubbleRect.top + bubbleRect.height + clearance;
  if (belowY <= maxY) return belowY;
  return Math.min(maxY, Math.max(minY, Math.round(handleRect.top + handleRect.height * 0.2)));
}

export function buildResizeIndicator(
  handle: ResizeHandleGeometry,
  bubbleRect: { top: number; height: number } | null,
  viewport: GuideSize,
): ResizeHandleIndicator {
  const anchorY = computeResizeAnchorY(handle.rect, bubbleRect, viewport.height);
  const centerX = Math.round(handle.centerX);
  return {
    top: handle.rect.top,
    left: handle.rect.left,
    width: handle.rect.width,
    height: handle.rect.height,
    centerX,
    anchorY,
    side: handle.side,
    ...(handle.side === 'right'
      ? { calloutLeft: centerX + 20 }
      : { calloutRight: Math.round(viewport.width - centerX + 20) }),
  };
}

export function placeAffixDemoBubble(
  spotlight: GuideRect | null,
  bubbleSize: GuideSize,
  viewport: GuideSize,
): GuideBubblePosition {
  // 置於右側「待套用清單」中段空白區，避免擋住底部的套用按鈕
  const rightEdge = spotlight ? spotlight.left + spotlight.width : viewport.width;
  const topAnchor = spotlight
    ? spotlight.top + Math.round((spotlight.height - bubbleSize.height) * 0.45)
    : Math.round((viewport.height - bubbleSize.height) * 0.45);
  return {
    top: Math.max(8, Math.min(topAnchor, viewport.height - bubbleSize.height - 8)),
    left: Math.max(
      8,
      Math.min(rightEdge - bubbleSize.width - 20, viewport.width - bubbleSize.width - 8),
    ),
    placement: 'right',
  };
}

/**
 * 官方頁面版面步驟：固定浮在視窗右下方，避開頂部官方標頭、左側篩選欄與雙欄分隔線，
 * 讓使用者切換開關時整頁變化不被遮擋且說明框不跳動。
 */
export function placePageLayoutBubble(
  bubbleSize: GuideSize,
  viewport: GuideSize,
  sidebarPosition: 'left' | 'right',
): GuideBubblePosition {
  // 側欄在右側時預留 76px，完整避開滑出後的 64px 拉耳＋邊距
  const rightInset = sidebarPosition === 'right' ? 76 : 24;
  const bottomInset = 24;
  const maxLeft = Math.max(8, viewport.width - bubbleSize.width - 8);
  const maxTop = Math.max(8, viewport.height - bubbleSize.height - 8);
  return {
    top: Math.max(8, Math.min(viewport.height - bubbleSize.height - bottomInset, maxTop)),
    left: Math.max(8, Math.min(viewport.width - bubbleSize.width - rightInset, maxLeft)),
    placement: 'bottom',
  };
}

export const GUIDE_BUBBLE_STANDARD_WIDTH = 360;
const GUIDE_BUBBLE_MARKET_WIDTH = 500;
const GUIDE_BUBBLE_RESULT_WIDE_WIDTH = 520;
const GUIDE_WIDE_LAYOUT_MIN_WIDTH = 480;
const GUIDE_WIDE_LAYOUT_MAX_FONT_SCALE = 1.05;
const MOCK_SHOWCASE_PAIR_GAP = 20;

/** 寬版多欄控制項（2 欄開關／4 欄樣式鈕）的單一啟用條件：實際夾窄後寬度達標且字級未大幅放大 */
export function isWideGuideSetupLayout(
  effectiveBubbleWidthPx: number,
  fontSizeScale: number,
): boolean {
  return (
    effectiveBubbleWidthPx >= GUIDE_WIDE_LAYOUT_MIN_WIDTH &&
    fontSizeScale <= GUIDE_WIDE_LAYOUT_MAX_FONT_SCALE
  );
}

/** 依步驟內容與示意結果列排版模式決定導覽氣泡目標寬度：一般步驟 360px、中文市集 500px、上下堆疊結果步驟 520px */
export function resolveGuideBubbleWidthPx(
  stepId: string | null | undefined,
  mockLayoutMode: MockShowcaseLayoutMode = 'stack',
): number {
  if (stepId === 'market-translation') return GUIDE_BUBBLE_MARKET_WIDTH;
  if (stepId === 'result-actions' || stepId === 'result-mods') {
    return mockLayoutMode === 'side' ? GUIDE_BUBBLE_STANDARD_WIDTH : GUIDE_BUBBLE_RESULT_WIDE_WIDTH;
  }
  return GUIDE_BUBBLE_STANDARD_WIDTH;
}

/** 計算單一示意結果卡在可用區域內的水平置中與邊界夾限 */
export function computeCenteredMockBounds(
  areaLeft: number,
  areaRight: number,
  mockWidth: number,
  edgeGap = 16,
): { minLeft: number; maxLeft: number; centeredLeft: number } {
  const areaWidth = Math.max(0, areaRight - areaLeft);
  const useEdgeGap = areaWidth >= mockWidth + edgeGap * 2;
  const minLeft = areaLeft + (useEdgeGap ? edgeGap : 0);
  const maxLeft = Math.max(minLeft, areaRight - mockWidth - (useEdgeGap ? edgeGap : 0));
  const centeredLeft = Math.max(
    minLeft,
    Math.min(Math.round(areaLeft + (areaWidth - mockWidth) / 2), maxLeft),
  );
  return { minLeft, maxLeft, centeredLeft };
}

function estimateMockBubbleHeights(
  demoFocus: PageGuideDemoFocus | null | undefined,
  areaWidth: number,
  fontSizeScale: number,
  highlightExpanded: boolean,
): { stackHeight: number; sideHeight: number } {
  const scale = Math.max(1, fontSizeScale);
  const effectiveStackWidth = Math.min(GUIDE_BUBBLE_RESULT_WIDE_WIDTH, Math.max(0, areaWidth - 16));
  const usesWideGrid = isWideGuideSetupLayout(effectiveStackWidth, fontSizeScale);

  if (demoFocus === 'mods') {
    const baseStack = highlightExpanded ? (usesWideGrid ? 388 : 444) : 300;
    const baseSide = highlightExpanded ? 448 : 340;
    return {
      stackHeight: Math.ceil(baseStack * scale),
      sideHeight: Math.ceil(baseSide * scale),
    };
  }
  if (demoFocus === 'price') {
    return {
      stackHeight: Math.ceil(236 * scale),
      sideHeight: Math.ceil(252 * scale),
    };
  }
  const baseStack = usesWideGrid ? 296 : 356;
  return {
    stackHeight: Math.ceil(baseStack * scale),
    sideHeight: Math.ceil(356 * scale),
  };
}

function computeCenteredVerticalTop(
  viewportHeight: number,
  itemHeight: number,
  edgeGap: number,
): number {
  const maxTop = Math.max(edgeGap, viewportHeight - itemHeight - edgeGap);
  const idealTop = Math.round((viewportHeight - itemHeight) / 2);
  return Math.max(edgeGap, Math.min(idealTop, maxTop));
}

/**
 * 依視窗寬高與可用區域自動決定「示意結果列＋導覽說明框」的排版方式：
 * - 高度充裕時採上下堆疊（stack）：示意結果列上置中、寬版說明框置於下方；
 * - 視窗較矮但寬度充裕時自動切換左右並排（side）：示意結果列偏左、精湊說明框置於右側，避免蓋住示意詞綴或按鈕。
 */
export function resolveMockShowcaseLayout(
  input: MockShowcaseLayoutInput,
): MockShowcaseLayoutResult {
  const edgeGap = input.edgeGap ?? 16;
  const areaWidth = Math.max(0, input.areaRight - input.areaLeft);
  const { minLeft, maxLeft, centeredLeft } = computeCenteredMockBounds(
    input.areaLeft,
    input.areaRight,
    input.mockWidth,
    edgeGap,
  );

  const fontSizeScale = input.fontSizeScale ?? 1;
  const highlightExpanded = input.highlightExpanded ?? true;
  const { stackHeight, sideHeight } = estimateMockBubbleHeights(
    input.demoFocus,
    areaWidth,
    fontSizeScale,
    highlightExpanded,
  );
  const sideWidth = GUIDE_BUBBLE_STANDARD_WIDTH;

  const totalStackHeight = input.mockHeight + MOCK_SHOWCASE_PAIR_GAP + stackHeight;
  const stackFits = totalStackHeight + edgeGap * 2 <= input.viewportHeight;
  const totalSideWidth = input.mockWidth + MOCK_SHOWCASE_PAIR_GAP + sideWidth;
  const sideFits =
    totalSideWidth + edgeGap * 2 <= areaWidth &&
    Math.max(input.mockHeight, sideHeight) + edgeGap * 2 <= input.viewportHeight;

  if (stackFits) {
    const maxStackTop = Math.max(edgeGap, input.viewportHeight - totalStackHeight - edgeGap);
    const idealTop = Math.round((input.viewportHeight - totalStackHeight) / 2);
    return {
      mode: 'stack',
      left: centeredLeft,
      top: Math.max(edgeGap, Math.min(idealTop, Math.min(120, maxStackTop))),
    };
  }

  if (sideFits) {
    const pairLeft = Math.round(input.areaLeft + (areaWidth - totalSideWidth) / 2);
    return {
      mode: 'side',
      left: Math.max(minLeft, Math.min(pairLeft, maxLeft)),
      top: computeCenteredVerticalTop(input.viewportHeight, input.mockHeight, edgeGap),
    };
  }

  // 極端緊湊視窗：僅在水平足夠容納完整並排寬度時改採並排，否則將示意卡推至頂端留出最大下方空間
  if (areaWidth >= totalSideWidth) {
    return {
      mode: 'side',
      left: minLeft,
      top: computeCenteredVerticalTop(input.viewportHeight, input.mockHeight, edgeGap),
    };
  }

  return {
    mode: 'stack',
    left: centeredLeft,
    top: edgeGap,
  };
}

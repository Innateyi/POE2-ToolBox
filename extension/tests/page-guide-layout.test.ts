import { describe, expect, it } from 'vitest';
import {
  SIDEBAR_CALLOUT_SPECS,
  buildCollapsedTabIndicator,
  buildResizeIndicator,
  buildSidebarCallouts,
  computeResizeAnchorY,
  computeSidebarCalloutMetrics,
  expandTargetRectForCallouts,
  isWideGuideSetupLayout,
  placeAffixDemoBubble,
  placePageLayoutBubble,
  rectsOverlap,
  resolveGuideBubbleWidthPx,
  resolveMockShowcaseLayout,
  resolveResizeHandleSide,
  sameCollapsedTabIndicator,
  sameGuideRect,
  sameResizeIndicator,
  sameSidebarCallouts,
} from '@/components/sidebar/page-guide/page-guide-layout';
import { SIDEBAR_DESCRIPTORS } from '@/utils/sidebar-modules';

describe('SIDEBAR_CALLOUT_SPECS', () => {
  it('derives every callout spec in order from SIDEBAR_DESCRIPTORS', () => {
    expect(SIDEBAR_CALLOUT_SPECS.map((s) => s.id)).toEqual(SIDEBAR_DESCRIPTORS.map((d) => d.id));

    const bookmark = SIDEBAR_CALLOUT_SPECS.find((s) => s.id === 'bookmark');
    expect(bookmark).toEqual({
      id: 'bookmark',
      selector: '[data-sidebar-tab="bookmark"]',
      titleKey: 'sidebar.nav.bookmarks',
      descKey: 'pageGuide.tour.sidebar.item.bookmark',
    });

    const liveSearch = SIDEBAR_CALLOUT_SPECS.find((s) => s.id === 'live-search');
    expect(liveSearch).toEqual({
      id: 'live-search',
      selector: '[data-sidebar-action="open-live-search"]',
      titleKey: 'sidebar.nav.openLiveSearch',
      descKey: 'pageGuide.tour.sidebar.item.liveSearch',
    });

    const marketAnalytics = SIDEBAR_CALLOUT_SPECS.find((s) => s.id === 'market-analytics');
    expect(marketAnalytics).toEqual({
      id: 'market-analytics',
      selector: '[data-sidebar-action="open-market-analytics"]',
      titleKey: 'sidebar.nav.openMarketAnalytics',
      descKey: 'pageGuide.tour.sidebar.item.marketAnalytics',
    });

    const settings = SIDEBAR_CALLOUT_SPECS.find((s) => s.id === 'settings');
    expect(settings).toEqual({
      id: 'settings',
      selector: '[data-sidebar-tab="settings"]',
      titleKey: 'sidebar.nav.settings',
      descKey: 'pageGuide.tour.sidebar.item.settings',
    });
  });
});

describe('buildSidebarCallouts', () => {
  const specA = SIDEBAR_CALLOUT_SPECS[0]!;
  const specB = SIDEBAR_CALLOUT_SPECS[1]!;

  it('places callouts to the right when the nav rail sits on the left half of the viewport', () => {
    const callouts = buildSidebarCallouts(
      { top: 0, left: 320, width: 48, height: 800 },
      [
        { spec: specA, rect: { top: 20, left: 326, width: 36, height: 36 } },
        { spec: specB, rect: { top: 68, left: 326, width: 36, height: 36 } },
      ],
      1440,
    );
    expect(callouts).toEqual([
      {
        id: specA.id,
        top: 38,
        left: 380,
        side: 'right',
        titleKey: specA.titleKey,
        descKey: specA.descKey,
      },
      {
        id: specB.id,
        top: 86,
        left: 380,
        side: 'right',
        titleKey: specB.titleKey,
        descKey: specB.descKey,
      },
    ]);
  });

  it('places callouts to the left when the nav rail sits on the right half of the viewport', () => {
    const callouts = buildSidebarCallouts(
      { top: 0, left: 1060, width: 48, height: 800 },
      [{ spec: specA, rect: { top: 20, left: 1066, width: 36, height: 36 } }],
      1440,
    );
    expect(callouts).toEqual([
      {
        id: specA.id,
        top: 38,
        right: 392,
        side: 'left',
        titleKey: specA.titleKey,
        descKey: specA.descKey,
      },
    ]);
  });

  it('skips zero-sized nav or item rects', () => {
    expect(buildSidebarCallouts({ top: 0, left: 0, width: 0, height: 800 }, [], 1440)).toEqual([]);
    const callouts = buildSidebarCallouts(
      { top: 0, left: 0, width: 48, height: 800 },
      [{ spec: specA, rect: { top: 20, left: 0, width: 0, height: 36 } }],
      1440,
    );
    expect(callouts).toEqual([]);
  });
});

describe('computeSidebarCalloutMetrics & expandTargetRectForCallouts', () => {
  it('unifies card width, title column width, and height clamped to viewport', () => {
    const metrics = computeSidebarCalloutMetrics({
      layoutKey: 'k1',
      titleWidths: [50, 80],
      descWidths: [100, 140],
      firstCardWidth: 182,
      cardHeights: [32, 40],
      edgeOffset: 380,
      viewportWidth: 1440,
    });
    expect(metrics).toEqual({
      key: 'k1',
      titleWidth: 80,
      cardWidth: 254,
      height: 40,
    });
  });

  it('clamps cardWidth to available viewport space and caps titleWidth at 45%', () => {
    const metrics = computeSidebarCalloutMetrics({
      layoutKey: 'narrow',
      titleWidths: [200],
      descWidths: [300],
      firstCardWidth: 530,
      cardHeights: [30],
      edgeOffset: 400,
      viewportWidth: 660,
    });
    // available = max(220, 660 - 400 - 16) = 244; titleWidth = min(200, floor(244 * 0.45) = 109)
    expect(metrics).toEqual({
      key: 'narrow',
      titleWidth: 109,
      cardWidth: 244,
      height: 34,
    });
  });

  it('expands horizontal bounds of a target rect to enclose callout rects with 8px margin', () => {
    expect(
      expandTargetRectForCallouts({ top: 0, left: 320, width: 48, height: 800 }, [
        { top: 20, left: 380, width: 220, height: 36 },
        { top: 68, left: 380, width: 260, height: 36 },
      ]),
    ).toEqual({
      top: 0,
      left: 320,
      width: 328,
      height: 800,
    });
  });
});

describe('resize handle indicator layout', () => {
  it('determines indicator side from panel center or viewport fallback', () => {
    expect(resolveResizeHandleSide(380, { top: 0, left: 0, width: 380, height: 900 }, 1440)).toBe(
      'right',
    );
    expect(
      resolveResizeHandleSide(1060, { top: 0, left: 1060, width: 380, height: 900 }, 1440),
    ).toBe('left');
    expect(resolveResizeHandleSide(300, null, 1440)).toBe('right');
    expect(resolveResizeHandleSide(1100, null, 1440)).toBe('left');
  });

  it('places anchorY above the bubble when room exists, otherwise below, otherwise fallback', () => {
    const handleRect = { top: 0, left: 377, width: 6, height: 900 };
    expect(computeResizeAnchorY(handleRect, { top: 300, height: 220 }, 900)).toBe(264);
    expect(computeResizeAnchorY(handleRect, { top: 20, height: 220 }, 900)).toBe(276);
    expect(computeResizeAnchorY(handleRect, null, 900)).toBe(225);
  });

  it('builds left-sided and right-sided resize indicators', () => {
    const rightIndicator = buildResizeIndicator(
      { rect: { top: 0, left: 377, width: 6, height: 900 }, centerX: 380, side: 'right' },
      null,
      { width: 1440, height: 900 },
    );
    expect(rightIndicator).toEqual({
      top: 0,
      left: 377,
      width: 6,
      height: 900,
      centerX: 380,
      anchorY: 225,
      side: 'right',
      calloutLeft: 400,
    });

    const leftIndicator = buildResizeIndicator(
      { rect: { top: 0, left: 1057, width: 6, height: 900 }, centerX: 1060, side: 'left' },
      null,
      { width: 1440, height: 900 },
    );
    expect(leftIndicator).toEqual({
      top: 0,
      left: 1057,
      width: 6,
      height: 900,
      centerX: 1060,
      anchorY: 225,
      side: 'left',
      calloutRight: 400,
    });
  });
});

describe('collapsed edge tab static drag indicator', () => {
  it('builds left-edge and right-edge tracks with spotlight covering full slide-out width', () => {
    const leftIndicator = buildCollapsedTabIndicator(
      // 14px 微縮狀態：按鈕本體 64px 寬，50px 藏在左緣外
      { top: 140, left: -50, width: 64, height: 34 },
      'left',
      { width: 1440, height: 900 },
    );
    expect(leftIndicator).toEqual({
      edge: 'left',
      spotlightRect: { top: 80, left: 0, width: 76, height: 154 },
      anchorY: 157,
      railX: 10,
      upperRail: { top: 86, height: 48 },
      lowerRail: { top: 180, height: 48 },
      calloutLeft: 92,
    });

    const rightIndicator = buildCollapsedTabIndicator(
      { top: 140, left: 1420, width: 64, height: 34 },
      'right',
      { width: 1440, height: 900 },
    );
    expect(rightIndicator).toEqual({
      edge: 'right',
      spotlightRect: { top: 80, left: 1364, width: 76, height: 154 },
      anchorY: 157,
      railX: 1430,
      upperRail: { top: 86, height: 48 },
      lowerRail: { top: 180, height: 48 },
      calloutRight: 92,
    });

    expect(sameCollapsedTabIndicator(leftIndicator, { ...leftIndicator })).toBe(true);
    expect(sameCollapsedTabIndicator(leftIndicator, rightIndicator)).toBe(false);
  });

  it('omits upper or lower rail when the edge tab is dragged against viewport bounds', () => {
    const nearTop = buildCollapsedTabIndicator(
      { top: 10, left: -50, width: 64, height: 34 },
      'left',
      { width: 1440, height: 900 },
    );
    expect(nearTop.upperRail).toBeNull();
    expect(nearTop.lowerRail).toEqual({ top: 50, height: 48 });

    const nearBottom = buildCollapsedTabIndicator(
      { top: 860, left: -50, width: 64, height: 34 },
      'left',
      { width: 1440, height: 900 },
    );
    expect(nearBottom.lowerRail).toBeNull();
    expect(nearBottom.upperRail).toEqual({ top: 806, height: 48 });
  });
});

describe('affix-demo & collapse-demo bubble placement helpers', () => {
  it('places affix-demo bubble inside the right whitespace area of the spotlight clamped to viewport', () => {
    expect(
      placeAffixDemoBubble(
        { top: 50, left: 60, width: 1100, height: 700 },
        { width: 340, height: 200 },
        { width: 1280, height: 800 },
      ),
    ).toEqual({
      top: 275,
      left: 800,
      placement: 'right',
    });
  });

  it('places page-layout bubble at bottom-right and leaves extra margin when sidebar is on the right', () => {
    expect(
      placePageLayoutBubble({ width: 360, height: 240 }, { width: 1440, height: 900 }, 'left'),
    ).toEqual({
      top: 636,
      left: 1056,
      placement: 'bottom',
    });

    expect(
      placePageLayoutBubble({ width: 360, height: 240 }, { width: 1440, height: 900 }, 'right'),
    ).toEqual({
      top: 636,
      left: 1004,
      placement: 'bottom',
    });

    expect(
      placePageLayoutBubble({ width: 360, height: 240 }, { width: 380, height: 260 }, 'right'),
    ).toEqual({
      top: 8,
      left: 8,
      placement: 'bottom',
    });
  });
});

describe('equality & overlap predicates', () => {
  it('compares rects, overlap, callouts, and resize indicators accurately', () => {
    const a = { top: 10, left: 20, width: 100, height: 50 };
    const b = { top: 10, left: 20, width: 100, height: 50 };
    const c = { top: 60, left: 20, width: 100, height: 50 };
    expect(sameGuideRect(a, b)).toBe(true);
    expect(sameGuideRect(a, null)).toBe(false);
    expect(sameGuideRect(null, null)).toBe(true);
    expect(rectsOverlap(a, b)).toBe(true);
    expect(rectsOverlap(a, c)).toBe(false);

    const ind = buildResizeIndicator(
      { rect: { top: 0, left: 377, width: 6, height: 900 }, centerX: 380, side: 'right' },
      null,
      { width: 1440, height: 900 },
    );
    expect(sameResizeIndicator(ind, { ...ind })).toBe(true);
    expect(sameResizeIndicator(ind, { ...ind, anchorY: 100 })).toBe(false);

    const list = buildSidebarCallouts(
      { top: 0, left: 320, width: 48, height: 800 },
      [{ spec: SIDEBAR_CALLOUT_SPECS[0]!, rect: { top: 20, left: 326, width: 36, height: 36 } }],
      1440,
    );
    expect(sameSidebarCallouts(list, [...list])).toBe(true);
    expect(sameSidebarCallouts(list, [])).toBe(false);
  });
});

describe('resolveGuideBubbleWidthPx, isWideGuideSetupLayout & resolveMockShowcaseLayout', () => {
  it('assigns 360px to standard steps, 500px to market-translation, and 520px/360px to stacked/side result steps', () => {
    expect(resolveGuideBubbleWidthPx('market-translation')).toBe(500);
    expect(resolveGuideBubbleWidthPx('locale')).toBe(360);
    expect(resolveGuideBubbleWidthPx('sidebar')).toBe(360);
    expect(resolveGuideBubbleWidthPx('result-actions', 'stack')).toBe(520);
    expect(resolveGuideBubbleWidthPx('result-actions', 'side')).toBe(360);
    expect(resolveGuideBubbleWidthPx('result-mods', 'stack')).toBe(520);
    expect(resolveGuideBubbleWidthPx('result-mods', 'side')).toBe(360);
    expect(resolveGuideBubbleWidthPx('result-price', 'stack')).toBe(360);
  });

  it('enables wide multi-column setup layout only when actual bubble width and font scale allow it', () => {
    expect(isWideGuideSetupLayout(520, 1)).toBe(true);
    expect(isWideGuideSetupLayout(480, 1.05)).toBe(true);
    expect(isWideGuideSetupLayout(460, 1)).toBe(false);
    expect(isWideGuideSetupLayout(520, 1.2)).toBe(false);
  });

  it('stacks the mock result card above the bubble when viewport height fits both cleanly', () => {
    const layout = resolveMockShowcaseLayout({
      areaLeft: 0,
      areaRight: 1440,
      viewportHeight: 900,
      mockWidth: 620,
      mockHeight: 290,
      demoFocus: 'mods',
    });
    expect(layout.mode).toBe('stack');
    expect(layout.left).toBe(410);
    expect(layout.top).toBeGreaterThanOrEqual(16);
    expect(layout.top + 290 + 20 + 388).toBeLessThanOrEqual(900 - 16);
  });

  it('switches to side-by-side placement on wide-and-short viewports or enlarged font scale to prevent overlap', () => {
    const shortLayout = resolveMockShowcaseLayout({
      areaLeft: 0,
      areaRight: 1440,
      viewportHeight: 680,
      mockWidth: 620,
      mockHeight: 290,
      demoFocus: 'mods',
    });
    expect(shortLayout.mode).toBe('side');
    // 示意結果列向左偏移，騰出右側 360px 以上空間給說明框
    expect(shortLayout.left + 620 + 20 + 360).toBeLessThanOrEqual(1440 - 16);

    // 放大字級（1.2x）讓堆疊高度增加，原本 780px 高度改自動切換左右並排
    const scaledLayout = resolveMockShowcaseLayout({
      areaLeft: 0,
      areaRight: 1440,
      viewportHeight: 780,
      mockWidth: 620,
      mockHeight: 290,
      demoFocus: 'mods',
      fontSizeScale: 1.2,
    });
    expect(scaledLayout.mode).toBe('side');
  });

  it('stays in stack mode at top edge when tight viewport lacks full side bubble width', () => {
    const tightLayout = resolveMockShowcaseLayout({
      areaLeft: 0,
      areaRight: 960,
      viewportHeight: 620,
      mockWidth: 620,
      mockHeight: 290,
      demoFocus: 'mods',
    });
    // 620 + 20 + 360 = 1000 > 960，不應誤入側排把氣泡擠進示意卡
    expect(tightLayout.mode).toBe('stack');
    expect(tightLayout.top).toBe(16);
  });
});

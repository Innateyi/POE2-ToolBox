import {
  computed,
  getCurrentScope,
  nextTick,
  onScopeDispose,
  readonly,
  shallowReadonly,
  shallowRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
  type Ref,
} from 'vue';
import { t } from '@/utils/i18n';
import {
  clampGuideRectToViewport,
  padGuideRect,
  placeGuideBubble,
  unionGuideRects,
  type GuideBubblePosition,
  type GuideRect,
} from './page-guide-geometry';
import {
  buildCollapsedTabIndicator,
  buildResizeIndicator,
  buildSidebarCallouts,
  computeSidebarCalloutMetrics,
  expandTargetRectForCallouts,
  placeAffixDemoBubble,
  placePageLayoutBubble,
  resolveResizeHandleSide,
  sameCollapsedTabIndicator,
  sameGuideRect,
  sameResizeIndicator,
  sameSidebarCallouts,
  SIDEBAR_CALLOUT_SPECS,
  type CollapsedTabIndicator,
  type MockShowcaseLayoutMode,
  type ResizeHandleGeometry,
  type ResizeHandleIndicator,
  type SidebarCallout,
  type SidebarCalloutMetrics,
} from './page-guide-layout';
import type { PageGuideSession } from './usePageGuide';

const RING_PADDING = 6;
const RING_TRANSITION_MS = 220;
const BUBBLE_TRANSITION_MS = 300;
const CALLOUT_METRIC_SETTLE_MS = 500;

function readRect(el: Element | null): GuideRect | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height };
}

export interface UsePageGuideOverlayGeometryOptions {
  guide: PageGuideSession;
  portalTarget: MaybeRefOrGetter<HTMLElement | null>;
  anchor: Readonly<Ref<HTMLElement | null>>;
  bubble: Readonly<Ref<HTMLElement | null>>;
  mockLayoutMode?: MaybeRefOrGetter<MockShowcaseLayoutMode>;
}

/**
 * 以事件與 Observer 驅動（scroll / resize / ResizeObserver / MutationObserver / 拖曳 pointermove）
 * 計算 PageGuide 外框、聚光燈、側欄標註與說明框位置，取代無條件 60fps rAF 輪詢。
 */
export function usePageGuideOverlayGeometry(options: UsePageGuideOverlayGeometryOptions) {
  const { guide, anchor, bubble } = options;

  const ringRect = shallowRef<GuideRect | null>(null);
  /** 結果或詞綴面板示範：整個示意區保持明亮，外框只標出要介紹的部分 */
  const spotlightRect = shallowRef<GuideRect | null>(null);
  const bubblePosition = shallowRef<GuideBubblePosition | null>(null);
  const sidebarCallouts = shallowRef<SidebarCallout[]>([]);
  const calloutMetrics = shallowRef<SidebarCalloutMetrics | null>(null);
  const resizeIndicator = shallowRef<ResizeHandleIndicator | null>(null);
  const collapseIndicator = shallowRef<CollapsedTabIndicator | null>(null);
  const ringTransitioning = shallowRef(false);
  const bubbleTransitioning = shallowRef(false);

  let ringTransitionTimer: ReturnType<typeof setTimeout> | undefined;
  let bubbleTransitionTimer: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;
  let isTracking = false;
  let resizeObserver: ResizeObserver | null = null;
  let observedResizeTargets = new Set<Element>();
  let mutationObservers: MutationObserver[] = [];
  let trackedSidebarRoot: ParentNode | null = null;
  let calloutRetryKey = '';
  let calloutWaitStartedAt = 0;

  const mode = computed(() => guide.state.mode);
  const step = computed(() => guide.currentStep.value);
  const isTour = computed(() => mode.value === 'tour');
  const activeRingElements = computed<readonly Element[]>(() => {
    if (guide.demoRingElements.value.length > 0) return guide.demoRingElements.value;
    return guide.element.value ? [guide.element.value] : [];
  });

  function getSidebarRoot(): ParentNode {
    const root = anchor.value?.getRootNode();
    return root instanceof ShadowRoot ? root : document;
  }

  function measureSidebarCallouts(): SidebarCallout[] {
    if (!isTour.value || step.value?.id !== 'sidebar') return [];
    const nav = getSidebarRoot().querySelector('.sidebar-nav');
    const navRect = readRect(nav);
    if (!nav || !navRect) return [];
    const items = SIDEBAR_CALLOUT_SPECS.flatMap((spec) => {
      const rect = readRect(nav.querySelector<HTMLElement>(spec.selector));
      return rect ? [{ spec, rect }] : [];
    });
    return buildSidebarCallouts(navRect, items, window.innerWidth);
  }

  function expandTargetForCallouts(
    target: GuideRect | null,
    callouts: readonly SidebarCallout[],
  ): GuideRect | null {
    if (!target || callouts.length === 0) return target;
    const container = toValue(options.portalTarget) ?? document;
    const rects = Array.from(
      container.querySelectorAll<HTMLElement>('[data-page-guide-callout]'),
    ).map((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, left: r.left, width: r.width, height: r.height };
    });
    return expandTargetRectForCallouts(target, rects);
  }

  function syncSidebarCalloutMetrics(callouts: readonly SidebarCallout[]): boolean {
    if (callouts.length === 0) {
      if (calloutMetrics.value) calloutMetrics.value = null;
      calloutRetryKey = '';
      calloutWaitStartedAt = 0;
      return false;
    }
    const first = callouts[0]!;
    const layoutKey = [
      t(first.titleKey),
      callouts.map((c) => c.id).join(','),
      guide.setup.fontSizeScale,
      window.innerWidth,
      first.side,
    ].join('|');
    if (calloutMetrics.value) {
      if (calloutMetrics.value.key !== layoutKey) {
        calloutMetrics.value = null;
        calloutRetryKey = layoutKey;
        calloutWaitStartedAt = performance.now();
        return true;
      }
      return false;
    }
    const container = toValue(options.portalTarget) ?? document;
    const cards = Array.from(container.querySelectorAll<HTMLElement>('[data-page-guide-callout]'));
    if (cards.length !== callouts.length) return true;
    const titleWidths = cards.map(
      (card) =>
        card.querySelector<HTMLElement>('[data-callout-title]')?.getBoundingClientRect().width ?? 0,
    );
    const descWidths = cards.map(
      (card) =>
        card.querySelector<HTMLElement>('[data-callout-desc]')?.getBoundingClientRect().width ?? 0,
    );
    const metrics = computeSidebarCalloutMetrics({
      layoutKey,
      titleWidths,
      descWidths,
      firstCardWidth: cards[0]!.getBoundingClientRect().width,
      cardHeights: cards.map((card) => card.getBoundingClientRect().height),
      edgeOffset: first.side === 'right' ? (first.left ?? 0) : (first.right ?? 0),
      viewportWidth: window.innerWidth,
    });
    if (metrics) {
      calloutMetrics.value = metrics;
      calloutRetryKey = layoutKey;
      calloutWaitStartedAt = 0;
      return false;
    }
    const now = performance.now();
    if (calloutRetryKey !== layoutKey || calloutWaitStartedAt === 0) {
      calloutRetryKey = layoutKey;
      calloutWaitStartedAt = now;
    }
    return now - calloutWaitStartedAt < CALLOUT_METRIC_SETTLE_MS;
  }

  function findResizeHandle(): ResizeHandleGeometry | null {
    if (!isTour.value || step.value?.id !== 'appearance') return null;
    const sidebarRoot = getSidebarRoot();
    const rect = readRect(sidebarRoot.querySelector<HTMLElement>('.sidebar-resize-handle'));
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    const centerX = rect.left + rect.width / 2;
    const panelRect = readRect(sidebarRoot.querySelector<HTMLElement>('.sidebar-container'));
    return {
      rect,
      centerX,
      side: resolveResizeHandleSide(centerX, panelRect, window.innerWidth),
    };
  }

  function findCollapsedTab(): { rect: GuideRect; edge: 'left' | 'right' } | null {
    if (!isTour.value || step.value?.id !== 'collapse') return null;
    const expandEl = getSidebarRoot().querySelector<HTMLElement>('[data-sidebar-action="expand"]');
    const rect = readRect(expandEl);
    if (!expandEl || !rect || rect.width <= 0 || rect.height <= 0) return null;
    const edge =
      expandEl.dataset.edge === 'right' || expandEl.dataset.edge === 'left'
        ? expandEl.dataset.edge
        : guide.setup.sidebarPosition;
    return { rect, edge };
  }

  function syncResizeObservedTargets() {
    if (!resizeObserver) return;
    const nextTargets = new Set<Element>();
    if (typeof document !== 'undefined' && document.documentElement) {
      nextTargets.add(document.documentElement);
    }
    if (bubble.value) nextTargets.add(bubble.value);
    const sidebarContainer = getSidebarRoot().querySelector('.sidebar-container');
    if (sidebarContainer) nextTargets.add(sidebarContainer);
    for (const el of activeRingElements.value) {
      if (el.isConnected) nextTargets.add(el);
    }
    if (guide.demoSpotlightElement.value?.isConnected) {
      nextTargets.add(guide.demoSpotlightElement.value);
    }
    for (const prev of observedResizeTargets) {
      if (!nextTargets.has(prev)) {
        resizeObserver.unobserve(prev);
      }
    }
    for (const target of nextTargets) {
      if (!observedResizeTargets.has(target)) {
        resizeObserver.observe(target);
      }
    }
    observedResizeTargets = nextTargets;
  }

  function measure() {
    if (mode.value === 'idle') return;
    guide.refreshElement();
    syncResizeObservedTargets();
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const rects = activeRingElements.value
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0);
    const union = unionGuideRects(rects);
    const paddedTarget = union
      ? clampGuideRectToViewport(padGuideRect(union, RING_PADDING), viewport)
      : null;
    const resizeHandle = findResizeHandle();
    const collapsedTab = findCollapsedTab();
    const nextCollapseIndicator = collapsedTab
      ? buildCollapsedTabIndicator(collapsedTab.rect, collapsedTab.edge, viewport)
      : null;
    if (!sameCollapsedTabIndicator(nextCollapseIndicator, collapseIndicator.value)) {
      collapseIndicator.value = nextCollapseIndicator;
    }
    // 外觀步驟以拖曳把手高亮取代整面外框；收合步驟在微縮拉耳可見時以靜態拖曳軌道標註取代硬方框，避免滑鼠移入滑出時外框抖動
    const nextRing = resizeHandle || nextCollapseIndicator ? null : paddedTarget;
    if (!sameGuideRect(nextRing, ringRect.value)) ringRect.value = nextRing;
    const frameEl =
      guide.demoSpotlightElement.value ??
      (guide.state.demoFocus ? document.querySelector('[data-page-guide-mock-frame]') : null);
    const spotlight = resizeHandle
      ? paddedTarget
      : nextCollapseIndicator
        ? nextCollapseIndicator.spotlightRect
        : frameEl
          ? padGuideRect(frameEl.getBoundingClientRect(), RING_PADDING)
          : null;
    if (!sameGuideRect(spotlight, spotlightRect.value)) spotlightRect.value = spotlight;
    const nextCallouts = measureSidebarCallouts();
    if (!sameSidebarCallouts(nextCallouts, sidebarCallouts.value)) {
      sidebarCallouts.value = nextCallouts;
    }
    const needsCalloutFollowUp = syncSidebarCalloutMetrics(nextCallouts);
    const box = bubble.value;
    let nextBubblePosition: GuideBubblePosition | null = null;
    if (box) {
      const bubbleSize = { width: box.offsetWidth, height: box.offsetHeight };
      if (guide.demoState.affixMode) {
        nextBubblePosition = placeAffixDemoBubble(spotlight, bubbleSize, viewport);
      } else if (step.value?.id === 'page-layout') {
        nextBubblePosition = placePageLayoutBubble(
          bubbleSize,
          viewport,
          guide.setup.sidebarPosition,
        );
      } else if (nextCollapseIndicator) {
        const container = toValue(options.portalTarget) ?? document;
        const calloutRect = readRect(
          container.querySelector<HTMLElement>('[data-page-guide-collapse-callout]'),
        );
        // 用整條視窗高度的邊緣保留帶（涵蓋完整拉耳滑出寬度與標註卡片）定位說明框，拖曳拉耳上下移動時說明框穩固不跳動
        const edgeBand: GuideRect = {
          top: 0,
          left: nextCollapseIndicator.spotlightRect.left,
          width: nextCollapseIndicator.spotlightRect.width,
          height: viewport.height,
        };
        const bubbleTarget = calloutRect
          ? expandTargetRectForCallouts(edgeBand, [calloutRect])
          : edgeBand;
        nextBubblePosition = placeGuideBubble(bubbleTarget, bubbleSize, viewport);
      } else {
        const bubbleTarget = expandTargetForCallouts(spotlight ?? nextRing, nextCallouts);
        const preferSide = Boolean(
          guide.state.demoFocus && toValue(options.mockLayoutMode) === 'side',
        );
        const avoidRect = spotlight && nextRing ? nextRing : null;
        nextBubblePosition = placeGuideBubble(bubbleTarget, bubbleSize, viewport, 12, {
          preferSide,
          avoidRect,
        });
      }
      const current = bubblePosition.value;
      if (
        nextBubblePosition &&
        (!current ||
          current.top !== nextBubblePosition.top ||
          current.left !== nextBubblePosition.left)
      ) {
        bubblePosition.value = nextBubblePosition;
      }
    }
    const nextResizeIndicator = resizeHandle
      ? buildResizeIndicator(
          resizeHandle,
          box && nextBubblePosition
            ? { top: nextBubblePosition.top, height: box.offsetHeight }
            : null,
          viewport,
        )
      : null;
    if (!sameResizeIndicator(nextResizeIndicator, resizeIndicator.value)) {
      resizeIndicator.value = nextResizeIndicator;
    }
    if (needsCalloutFollowUp) {
      scheduleMeasure();
    }
  }

  function scheduleMeasure() {
    if (mode.value === 'idle' || frame !== 0) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      measure();
    });
  }

  function handlePointerMove(event: PointerEvent) {
    if (event.buttons !== 0) {
      scheduleMeasure();
    }
  }

  function startTracking() {
    if (isTracking) return;
    isTracking = true;
    window.addEventListener('scroll', scheduleMeasure, { capture: true, passive: true });
    window.addEventListener('resize', scheduleMeasure, { passive: true });
    window.addEventListener('transitionend', scheduleMeasure, true);
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('click', scheduleMeasure, { capture: true, passive: true });

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(scheduleMeasure);
      syncResizeObservedTargets();
    }

    if (typeof MutationObserver !== 'undefined') {
      const handleMutations = (records: MutationRecord[]) => {
        const portalEl = toValue(options.portalTarget);
        if (!portalEl) {
          scheduleMeasure();
          return;
        }
        const hasExternalMutation = records.some(
          (record) => !portalEl.contains(record.target as Node),
        );
        if (hasExternalMutation) {
          scheduleMeasure();
        }
      };

      const sidebarRoot = getSidebarRoot();
      trackedSidebarRoot = sidebarRoot;
      if (sidebarRoot instanceof ShadowRoot) {
        sidebarRoot.addEventListener('scroll', scheduleMeasure, { capture: true, passive: true });
      }
      const rootObs = new MutationObserver(handleMutations);
      rootObs.observe(sidebarRoot, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'data-edge', 'data-state'],
      });
      mutationObservers.push(rootObs);

      if (sidebarRoot !== document && document.body) {
        const bodyObs = new MutationObserver(handleMutations);
        bodyObs.observe(document.body, {
          childList: true,
          subtree: true,
        });
        mutationObservers.push(bodyObs);
      }

      if (document.documentElement) {
        const htmlObs = new MutationObserver(scheduleMeasure);
        htmlObs.observe(document.documentElement, {
          attributes: true,
          attributeFilter: [
            'style',
            'class',
            'data-poexd-two-column',
            'data-poexd-two-column-collapsed',
          ],
        });
        mutationObservers.push(htmlObs);
      }

      const layoutStyle = document.getElementById('poexd-layout-style');
      if (layoutStyle) {
        const styleObs = new MutationObserver(scheduleMeasure);
        styleObs.observe(layoutStyle, {
          childList: true,
          characterData: true,
          subtree: true,
        });
        mutationObservers.push(styleObs);
      }
    }

    scheduleMeasure();
  }

  function stopTracking() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (!isTracking) return;
    isTracking = false;
    window.removeEventListener('scroll', scheduleMeasure, { capture: true });
    window.removeEventListener('resize', scheduleMeasure);
    window.removeEventListener('transitionend', scheduleMeasure, true);
    window.removeEventListener('pointermove', handlePointerMove);
    window.removeEventListener('click', scheduleMeasure, { capture: true });
    if (trackedSidebarRoot instanceof ShadowRoot) {
      trackedSidebarRoot.removeEventListener('scroll', scheduleMeasure, { capture: true });
    }
    trackedSidebarRoot = null;
    resizeObserver?.disconnect();
    resizeObserver = null;
    observedResizeTargets.clear();
    for (const observer of mutationObservers) {
      observer.disconnect();
    }
    mutationObservers = [];
  }

  watch(
    mode,
    (value) => {
      if (value === 'idle') {
        stopTracking();
        clearTimeout(ringTransitionTimer);
        clearTimeout(bubbleTransitionTimer);
        ringTransitioning.value = false;
        bubbleTransitioning.value = false;
        ringRect.value = null;
        spotlightRect.value = null;
        bubblePosition.value = null;
        sidebarCallouts.value = [];
        calloutMetrics.value = null;
        resizeIndicator.value = null;
        collapseIndicator.value = null;
        calloutRetryKey = '';
        calloutWaitStartedAt = 0;
      } else {
        startTracking();
        void nextTick(() => {
          measure();
          scheduleMeasure();
        });
      }
    },
    { immediate: true },
  );

  // 若 anchor 掛載進 ShadowRoot 晚於首次追蹤啟動，重新綁定 ShadowRoot 內的 observer 與 scroll 監聽
  watch(anchor, () => {
    if (!isTracking) return;
    const nextRoot = getSidebarRoot();
    if (nextRoot !== trackedSidebarRoot) {
      stopTracking();
      startTracking();
    }
  });

  // 狀態、目標或相關設定變動時於下個 tick 與動畫幀重新量測（不需背景 60fps 輪詢）
  watch(
    [
      () => guide.state.stepId,
      () => guide.state.demoFocus,
      activeRingElements,
      () => guide.demoSpotlightElement.value,
      () => guide.demoState.affixMode,
      () => guide.demoState.tierMenuSlotKey,
      () => guide.setup.sidebarPosition,
      () => guide.setup.fontSizeScale,
      () => guide.setup.compactDensity,
      () => guide.setup.enableTwoColumnLayout,
      () => guide.setup.enableFilterShortcuts,
      () => guide.setup.displayLocale,
      () => guide.setup.demoPlaying,
      () => toValue(options.mockLayoutMode),
      () => bubble.value,
    ],
    () => {
      if (mode.value === 'idle') return;
      void nextTick(() => {
        measure();
        scheduleMeasure();
      });
    },
  );

  // 只在切換步驟或切換高亮目標時啟用外框補間，拖曳或捲動時零延遲緊貼目標
  watch(
    [() => guide.state.stepId, activeRingElements],
    ([stepId, nextEls], [prevStepId, prevEls]) => {
      if (mode.value === 'idle' || nextEls.length === 0) return;
      if (prevEls.length === 0 && !ringRect.value) return;
      const sameEls =
        nextEls.length === prevEls.length && nextEls.every((el, idx) => el === prevEls[idx]);
      if (stepId === prevStepId && sameEls) return;
      ringTransitioning.value = true;
      clearTimeout(ringTransitionTimer);
      ringTransitionTimer = setTimeout(() => (ringTransitioning.value = false), RING_TRANSITION_MS);
    },
  );

  // 切換步驟或切換詞綴示範面板時讓說明框平滑滑移至新位置（例如第 5 步滑往第 6 步右下角），拖曳調整時維持零延遲
  watch(
    [() => guide.state.stepId, () => guide.demoState.affixMode],
    ([stepId, affixMode], [prevStepId, prevAffixMode]) => {
      if (mode.value !== 'tour' || !bubblePosition.value) return;
      if (stepId === prevStepId && affixMode === prevAffixMode) return;
      bubbleTransitioning.value = true;
      clearTimeout(bubbleTransitionTimer);
      bubbleTransitionTimer = setTimeout(
        () => (bubbleTransitioning.value = false),
        BUBBLE_TRANSITION_MS,
      );
    },
  );

  const cleanup = () => {
    stopTracking();
    clearTimeout(ringTransitionTimer);
    clearTimeout(bubbleTransitionTimer);
  };

  if (getCurrentScope()) {
    onScopeDispose(cleanup);
  }

  return {
    ringRect: shallowReadonly(ringRect),
    spotlightRect: shallowReadonly(spotlightRect),
    bubblePosition: shallowReadonly(bubblePosition),
    sidebarCallouts: shallowReadonly(sidebarCallouts),
    calloutMetrics: shallowReadonly(calloutMetrics),
    resizeIndicator: shallowReadonly(resizeIndicator),
    collapseIndicator: shallowReadonly(collapseIndicator),
    ringTransitioning: readonly(ringTransitioning),
    bubbleTransitioning: readonly(bubbleTransitioning),
    cleanup,
  };
}

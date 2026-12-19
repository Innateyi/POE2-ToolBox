/**
 * 寬螢幕雙欄版面控制器（左：固定篩選欄；右：搜尋結果區）。
 *
 * 樣式定義位於 `./two-column-layout-styles`，純幾何計算位於 `@/utils/two-column-layout`。
 * 本模組專責 DOM 生命週期、尺寸／路由／結果容器觀測、分隔線拖曳、頂部標頭自動收合與
 * 右欄滑底自動觸發官方「讀取更多」橋接（全程避免在 scroll/wheel 熱路徑觸發同步排版）。
 */
import { listenPoeEvent } from '@/utils/event-contracts';
import { t } from '@/utils/i18n';
import type { TradePageRole } from '@/utils/live-search-contract';
import type { TwoColumnMaxWidth } from '@/utils/preferences-contract';
import { createSvgIcon, setAttrIfChanged } from '@/utils/safe-dom';
import { OFFICIAL_TRADE_NAV_CHILD_SELECTOR } from '@/utils/trade-navigation-selectors';
import { PAGE_GUIDE_MOCK_ATTR } from '@/utils/trade-results-root';
import * as pageDom from '@/utils/trade-page-dom';
import { CONSOLE_RESULT_ONLY_ATTR } from './live-search-console-host-guard';
import { createTwoColumnResultsHostTracker } from './two-column-results-host';
import {
  TWO_COLUMN_DEFAULT_FILTER_WIDTH,
  TWO_COLUMN_DEFAULT_MAX_WIDTH,
  TWO_COLUMN_SINGLE_ROW_CONTROLS_BREAKPOINT,
  TWO_COLUMN_SINGLE_ROW_SEARCH_BAR_BREAKPOINT,
  TWO_COLUMN_WIDE_FILTER_BREAKPOINT,
  clampTwoColumnFilterWidth,
  resolveTwoColumnGeometry,
  type TwoColumnGeometry,
} from '@/utils/two-column-layout';
import {
  TWO_COLUMN_ATTR,
  TWO_COLUMN_NARROW_ATTR,
  TWO_COLUMN_COLLAPSED_ATTR,
  TWO_COLUMN_COLLAPSE_BTN_CLASS,
  TWO_COLUMN_CONTROLS_ATTR,
  TWO_COLUMN_FILTERS_ATTR,
  TWO_COLUMN_HEADER_BACKDROP_CLASS,
  TWO_COLUMN_HEADER_OPEN_ATTR,
  TWO_COLUMN_HIDE_HEADER_ATTR,
  TWO_COLUMN_SEARCH_BAR_ATTR,
  TWO_COLUMN_SPLITTER_CLASS,
  TWO_COLUMN_STYLE_ID,
  TWO_COLUMN_TOP_BTN_CLASS,
  buildTwoColumnLayoutCss,
} from './two-column-layout-styles';

export {
  TWO_COLUMN_ATTR,
  TWO_COLUMN_NARROW_ATTR,
  TWO_COLUMN_COLLAPSED_ATTR,
  TWO_COLUMN_COLLAPSE_BTN_CLASS,
  TWO_COLUMN_CONTROLS_ATTR,
  TWO_COLUMN_FILTERS_ATTR,
  TWO_COLUMN_HEADER_BACKDROP_CLASS,
  TWO_COLUMN_HEADER_OPEN_ATTR,
  TWO_COLUMN_HIDE_HEADER_ATTR,
  TWO_COLUMN_SEARCH_BAR_ATTR,
  TWO_COLUMN_SPLITTER_CLASS,
  TWO_COLUMN_STYLE_ID,
  TWO_COLUMN_TOP_BTN_CLASS,
  buildTwoColumnLayoutCss,
};

/**
 * 官方底部置中 toast 容器（「正在傳送！」「商品需求十分競爭」等前往藏身處回饋）。
 * 官方以 Teleport 掛在 `body` 直屬子層、`position: fixed` 並以整個視窗置中；
 * 雙欄時改為對齊右側結果欄的水平中間，避免浮在左側篩選欄下方。
 */
const OFFICIAL_BOTTOM_TOAST_CLASS = 'poe-toast-container--position-bottom-center';
const BOTTOM_TOAST_ANCHOR_PROPS = ['left', 'right', 'width', 'margin'] as const;
const OFFICIAL_HEADER_TRIGGER_SELECTOR = `.wrapper > .logo, ${pageDom.NEXT_FRAME_NAV_SELECTOR} > .poe2-nav__logo-container`;
const OFFICIAL_HEADER_OVERLAY_SELECTOR = `.wrapper > :is(#statusBar, .linkBack, .language-select), ${pageDom.NEXT_FRAME_ACCOUNT_BAR_SELECTOR}`;
const RESULTS_SELECTOR = `${pageDom.TRADE_ROOT_SELECTOR} .results:not([${PAGE_GUIDE_MOCK_ATTR}])`;
const SEARCH_PANEL_SELECTOR = `${pageDom.TRADE_ROOT_SELECTOR} > .top > .search-panel`;
const LOAD_MORE_BTN_SELECTOR = '.results .controls .load-more-btn, .results .load-more-btn';
const LOAD_MORE_TRIGGER_MARGIN_PX = 240;
const LOAD_MORE_COOLDOWN_MS = 1200;
const LOCATE_LOAD_MORE_SUPPRESS_MS = 450;
const SCROLL_TOP_SHOW_THRESHOLD_PX = 320;
const NARROW_FILTER_PANE_BREAKPOINT = 460;
const HEADER_OPEN_DELAY_MS = 120;
const HEADER_CLOSE_DELAY_MS = 240;

const CHEVRON_SVG_ATTRS = {
  width: '14',
  height: '14',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': '2.2',
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
} as const;

const CHEVRON_LEFT_PATHS = ['m15 18-6-6 6-6'] as const;
const CHEVRON_RIGHT_PATHS = ['m9 18 6-6-6-6'] as const;
const CHEVRON_UP_PATHS = ['m18 15-6-6-6 6'] as const;

export interface TwoColumnLayoutConfig {
  enabled?: boolean;
  pageRole?: TradePageRole;
  preferredFilterWidth?: number;
  maxWidth?: TwoColumnMaxWidth;
  autoHideHeader?: boolean;
}

export interface TwoColumnLayoutOptions {
  doc?: Document;
  win?: Window;
  now?: () => number;
  onFilterWidthCommit?: (width: number) => void;
}

export interface TwoColumnLayoutController {
  applyConfig(config: TwoColumnLayoutConfig): TwoColumnGeometry;
  refreshLocale(): void;
  sync(): TwoColumnGeometry;
  cleanup(): void;
}

export function createTwoColumnLayoutController(
  options: TwoColumnLayoutOptions = {},
): TwoColumnLayoutController {
  const doc = options.doc ?? document;
  const win = options.win ?? doc.defaultView ?? window;
  const now = options.now ?? Date.now;
  const onFilterWidthCommit = options.onFilterWidthCommit;

  let enabled = false;
  let pageRole: TradePageRole = 'normal';
  let preferredFilterWidth = TWO_COLUMN_DEFAULT_FILTER_WIDTH;
  let maxWidth: TwoColumnMaxWidth = TWO_COLUMN_DEFAULT_MAX_WIDTH;
  let autoHideHeader = false;
  let filtersCollapsed = false;
  let draggingWidth: number | null = null;
  let disposed = false;

  let styleEl: HTMLStyleElement | null = null;
  let splitterEl: HTMLDivElement | null = null;
  let collapseBtnEl: HTMLButtonElement | null = null;
  let headerBackdropEl: HTMLDivElement | null = null;
  let topBtnEl: HTMLButtonElement | null = null;
  let topBtnVisible = false;
  /** 收合鈕目前畫的是哪個方向的箭頭；null 表示尚未繪製（新建按鈕時重設） */
  let renderedCollapseState: boolean | null = null;

  // 直接寫在 #trade / .wrapper / .navigation 的非繼承屬性並做 dirty check，避免改動 <html> CSS 變數觸發 2 萬+ 節點樣式重算
  let appliedTradeEl: HTMLElement | null = null;
  let appliedWrapperEl: HTMLElement | null = null;
  let appliedNavEl: HTMLElement | null = null;
  let appliedLeftWidth: number | null = null;
  let appliedMaxWidthCss: string | null = null;
  let appliedNavPaddingRight: number | null = null;

  let resizeObserver: ResizeObserver | null = null;
  let observedPageFrameEl: Element | null = null;
  let tradeObserver: MutationObserver | null = null;
  let observedTradeEl: Element | null = null;
  let bootstrapObserver: MutationObserver | null = null;

  // 右欄內部捲動橋接（自動觸發「讀取更多」＋回頂端按鈕）
  let observedResultsEl: HTMLElement | null = null;
  let resultsScrollCleanup: (() => void) | null = null;
  let resultsMutationObserver: MutationObserver | null = null;
  let loadMoreIntersectionObserver: IntersectionObserver | null = null;
  let observedLoadMoreBtn: HTMLButtonElement | null = null;
  let hasUserScrolledResults = false;
  let allowLoadMoreFromScroll = false;
  let lastResultsScrollTop = 0;
  let lastLoadMoreClickAt = 0;
  let suppressLoadMoreUntil = 0;
  let scrollCheckRafId: number | null = null;

  // 頂部官方標頭自動收合 hover 狀態
  let headerOpenTimer: ReturnType<typeof setTimeout> | null = null;
  let headerCloseTimer: ReturnType<typeof setTimeout> | null = null;
  let headerHoverCleanups: (() => void)[] = [];
  const attachedHeaderEls = new Set<HTMLElement>();

  // 官方底部置中 toast 對齊右欄（僅淺層監看 body 直屬子節點）
  let bottomToastObserver: MutationObserver | null = null;
  let observedToastBody: HTMLElement | null = null;
  let anchoredToastEl: HTMLElement | null = null;

  let eventCleanups: (() => void)[] = [];
  let listenersAttached = false;
  let activeDragCleanup: (() => void) | null = null;

  const queryResultsEl = () => doc.querySelector<HTMLElement>(RESULTS_SELECTOR);

  const readPageFrameWidth = (): number => {
    const measured = pageDom.queryPageFrame(doc)?.getBoundingClientRect().width;
    if (measured && measured > 0 && Number.isFinite(measured)) return measured;
    return win?.innerWidth ?? 0;
  };

  const readPathname = (): string => {
    try {
      return win?.location?.pathname ?? '';
    } catch {
      return '';
    }
  };

  const setRootAttr = (name: string, value: string | null) => {
    const root = doc.documentElement;
    if (value === null) {
      if (root.hasAttribute(name)) root.removeAttribute(name);
      return;
    }
    if (root.getAttribute(name) !== value) {
      root.setAttribute(name, value);
    }
  };

  /** 僅於左欄寬度變動時同步響應式斷點旗標，避免在捲動容器上使用 container-type 影響合成捲動 */
  const syncResponsiveBreakpointAttrs = (leftWidth: number) => {
    setRootAttr(
      TWO_COLUMN_SEARCH_BAR_ATTR,
      leftWidth >= TWO_COLUMN_SINGLE_ROW_SEARCH_BAR_BREAKPOINT ? 'single' : 'stacked',
    );
    setRootAttr(
      TWO_COLUMN_CONTROLS_ATTR,
      leftWidth >= TWO_COLUMN_SINGLE_ROW_CONTROLS_BREAKPOINT ? 'single' : 'stacked',
    );
    setRootAttr(
      TWO_COLUMN_FILTERS_ATTR,
      leftWidth >= TWO_COLUMN_WIDE_FILTER_BREAKPOINT
        ? 'wide'
        : leftWidth < NARROW_FILTER_PANE_BREAKPOINT
          ? 'narrow'
          : 'normal',
    );
  };

  const clearResponsiveBreakpointAttrs = () => {
    setRootAttr(TWO_COLUMN_SEARCH_BAR_ATTR, null);
    setRootAttr(TWO_COLUMN_CONTROLS_ATTR, null);
    setRootAttr(TWO_COLUMN_FILTERS_ATTR, null);
  };

  const ensureStyle = () => {
    if (styleEl && styleEl.isConnected) return;
    const existing = doc.getElementById(TWO_COLUMN_STYLE_ID) as HTMLStyleElement | null;
    if (existing) {
      styleEl = existing;
      return;
    }
    styleEl = doc.createElement('style');
    styleEl.id = TWO_COLUMN_STYLE_ID;
    styleEl.textContent = buildTwoColumnLayoutCss();
    (doc.head || doc.documentElement)?.appendChild(styleEl);
  };

  const removeStyle = () => {
    styleEl?.remove();
    styleEl = null;
    doc.getElementById(TWO_COLUMN_STYLE_ID)?.remove();
  };

  /** 同值不重寫：sync() 在拖曳／縮放時每幀執行，重寫會喚醒頁面上的 subtree 觀察者 */
  const setLabelIfChanged = (el: Element, label: string) => {
    setAttrIfChanged(el, 'title', label);
    setAttrIfChanged(el, 'aria-label', label);
  };

  const updateCollapseButtonUi = () => {
    if (!collapseBtnEl) return;
    const label = filtersCollapsed
      ? t('twoColumnLayout.expand.tooltip')
      : t('twoColumnLayout.collapse.tooltip');
    setLabelIfChanged(collapseBtnEl, label);
    setAttrIfChanged(collapseBtnEl, 'aria-expanded', String(!filtersCollapsed));
    if (renderedCollapseState === filtersCollapsed) return;
    renderedCollapseState = filtersCollapsed;
    collapseBtnEl.replaceChildren(
      createSvgIcon(
        {
          attrs: CHEVRON_SVG_ATTRS,
          paths: filtersCollapsed ? CHEVRON_RIGHT_PATHS : CHEVRON_LEFT_PATHS,
        },
        doc,
      ),
    );
  };

  const updateControlsLocale = () => {
    if (splitterEl) setLabelIfChanged(splitterEl, t('twoColumnLayout.splitter.ariaLabel'));
    if (topBtnEl) setLabelIfChanged(topBtnEl, t('twoColumnLayout.scrollTop.tooltip'));
    updateCollapseButtonUi();
  };

  const stopActiveDrag = () => {
    activeDragCleanup?.();
    activeDragCleanup = null;
    draggingWidth = null;
  };

  const detachSplitter = () => {
    stopActiveDrag();
    splitterEl?.remove();
    splitterEl = null;
    collapseBtnEl = null;
    renderedCollapseState = null;
  };

  const clearHeaderTimers = () => {
    if (headerOpenTimer !== null) {
      clearTimeout(headerOpenTimer);
      headerOpenTimer = null;
    }
    if (headerCloseTimer !== null) {
      clearTimeout(headerCloseTimer);
      headerCloseTimer = null;
    }
  };

  const isHeaderRevealed = () =>
    doc.documentElement.getAttribute(TWO_COLUMN_HEADER_OPEN_ATTR) === 'true';

  const setHeaderRevealed = (open: boolean) => {
    setRootAttr(TWO_COLUMN_HEADER_OPEN_ATTR, open ? 'true' : null);
  };

  const scheduleHeaderOpen = (immediate = false) => {
    clearHeaderTimers();
    if (immediate) {
      setHeaderRevealed(true);
      return;
    }
    headerOpenTimer = setTimeout(() => {
      headerOpenTimer = null;
      if (!disposed) setHeaderRevealed(true);
    }, HEADER_OPEN_DELAY_MS);
  };

  const scheduleHeaderClose = () => {
    clearHeaderTimers();
    headerCloseTimer = setTimeout(() => {
      headerCloseTimer = null;
      if (!disposed) setHeaderRevealed(false);
    }, HEADER_CLOSE_DELAY_MS);
  };

  const onOverlayEnter = () => {
    clearHeaderTimers();
    setHeaderRevealed(true);
  };
  const onOverlayLeave = () => scheduleHeaderClose();
  const onLogoEnter = () => {
    if (isHeaderRevealed()) {
      onOverlayEnter();
    } else {
      scheduleHeaderOpen(false);
    }
  };

  const detachHeaderControls = () => {
    clearHeaderTimers();
    setHeaderRevealed(false);
    headerHoverCleanups.forEach((fn) => fn());
    headerHoverCleanups = [];
    attachedHeaderEls.clear();
    headerBackdropEl?.remove();
    headerBackdropEl = null;
  };

  const ensureHeaderControlsMounted = () => {
    if (!autoHideHeader) {
      setRootAttr(TWO_COLUMN_HIDE_HEADER_ATTR, null);
      detachHeaderControls();
      return;
    }

    const headerHost = doc.querySelector<HTMLElement>(pageDom.HEADER_HOST_SELECTOR);
    if (!headerHost) {
      detachHeaderControls();
      return;
    }

    setRootAttr(TWO_COLUMN_HIDE_HEADER_ATTR, 'true');

    if (!headerBackdropEl || headerBackdropEl.parentElement !== headerHost) {
      detachHeaderControls();
      const backdrop = doc.createElement('div');
      backdrop.className = TWO_COLUMN_HEADER_BACKDROP_CLASS;
      backdrop.addEventListener('pointerenter', onOverlayEnter);
      backdrop.addEventListener('pointerleave', onOverlayLeave);
      headerHoverCleanups.push(
        () => backdrop.removeEventListener('pointerenter', onOverlayEnter),
        () => backdrop.removeEventListener('pointerleave', onOverlayLeave),
      );
      headerHost.prepend(backdrop);
      headerBackdropEl = backdrop;
    }

    const logoEl = doc.querySelector<HTMLElement>(OFFICIAL_HEADER_TRIGGER_SELECTOR);
    if (logoEl && !attachedHeaderEls.has(logoEl)) {
      logoEl.addEventListener('pointerenter', onLogoEnter);
      logoEl.addEventListener('pointerleave', onOverlayLeave);
      attachedHeaderEls.add(logoEl);
      headerHoverCleanups.push(() => {
        logoEl.removeEventListener('pointerenter', onLogoEnter);
        logoEl.removeEventListener('pointerleave', onOverlayLeave);
      });
    }

    doc.querySelectorAll<HTMLElement>(OFFICIAL_HEADER_OVERLAY_SELECTOR).forEach((el) => {
      if (attachedHeaderEls.has(el)) return;
      el.addEventListener('pointerenter', onOverlayEnter);
      el.addEventListener('pointerleave', onOverlayLeave);
      attachedHeaderEls.add(el);
      headerHoverCleanups.push(() => {
        el.removeEventListener('pointerenter', onOverlayEnter);
        el.removeEventListener('pointerleave', onOverlayLeave);
      });
    });
  };

  const cancelPendingScrollRaf = () => {
    if (scrollCheckRafId !== null && typeof win?.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(scrollCheckRafId);
    }
    scrollCheckRafId = null;
  };

  const releaseBottomToast = () => {
    if (!anchoredToastEl) return;
    for (const prop of BOTTOM_TOAST_ANCHOR_PROPS) anchoredToastEl.style.removeProperty(prop);
    anchoredToastEl = null;
  };

  const findBottomToast = (): HTMLElement | null => {
    const children = doc.body?.children;
    if (!children) return null;
    for (let i = children.length - 1; i >= 0; i--) {
      const child = children[i];
      if (child.classList.contains(OFFICIAL_BOTTOM_TOAST_CLASS)) return child as HTMLElement;
    }
    return null;
  };

  const setInlineIfChanged = (el: HTMLElement, prop: string, value: string) => {
    if (el.style.getPropertyValue(prop) !== value) el.style.setProperty(prop, value);
  };

  /**
   * 官方底部 toast 以整個視窗置中；雙欄時改成對齊右側結果欄（`.results`）的水平範圍，
   * 讓「前往藏身處」等回饋出現在結果區中間下方。只有 toast 存在時才量測，平常不觸發排版。
   */
  const anchorBottomToastToResults = () => {
    const toast = findBottomToast();
    if (anchoredToastEl && anchoredToastEl !== toast) releaseBottomToast();
    if (!toast) return;
    const root = doc.documentElement;
    const active =
      root.getAttribute(TWO_COLUMN_ATTR) === 'active' &&
      root.getAttribute(CONSOLE_RESULT_ONLY_ATTR) !== 'true';
    const results = active ? queryResultsEl() : null;
    const rect = results?.getBoundingClientRect();
    if (!rect || !(rect.width > 0)) {
      if (toast === anchoredToastEl) releaseBottomToast();
      return;
    }
    setInlineIfChanged(toast, 'left', `${Math.round(rect.left)}px`);
    setInlineIfChanged(toast, 'right', 'auto');
    setInlineIfChanged(toast, 'width', `${Math.round(rect.width)}px`);
    setInlineIfChanged(toast, 'margin', '0px');
    anchoredToastEl = toast;
  };

  const ensureBottomToastObserver = () => {
    const body = doc.body;
    if (!body || typeof MutationObserver === 'undefined') return;
    if (bottomToastObserver && observedToastBody === body) return;
    bottomToastObserver?.disconnect();
    bottomToastObserver = new MutationObserver((mutations) => {
      if (disposed) return;
      const touched = mutations.some((mutation) =>
        [...mutation.addedNodes, ...mutation.removedNodes].some(
          (node) =>
            node.nodeType === Node.ELEMENT_NODE &&
            (node as Element).classList.contains(OFFICIAL_BOTTOM_TOAST_CLASS),
        ),
      );
      if (touched) anchorBottomToastToResults();
    });
    bottomToastObserver.observe(body, { childList: true });
    observedToastBody = body;
  };

  const detachBottomToastAnchor = () => {
    bottomToastObserver?.disconnect();
    bottomToastObserver = null;
    observedToastBody = null;
    releaseBottomToast();
  };

  const resultsHostTracker = createTwoColumnResultsHostTracker(() => {
    if (!disposed && doc.documentElement.getAttribute(TWO_COLUMN_ATTR) === 'active') {
      ensureResultsBridgeMounted();
    }
  });

  const detachResultsBridge = () => {
    cancelPendingScrollRaf();
    resultsScrollCleanup?.();
    resultsScrollCleanup = null;
    resultsMutationObserver?.disconnect();
    resultsMutationObserver = null;
    loadMoreIntersectionObserver?.disconnect();
    loadMoreIntersectionObserver = null;
    observedLoadMoreBtn = null;
    observedResultsEl = null;
    resultsHostTracker.clearHostMarks();
    hasUserScrolledResults = false;
    allowLoadMoreFromScroll = false;
    lastResultsScrollTop = 0;
    suppressLoadMoreUntil = 0;
    topBtnVisible = false;
    topBtnEl?.remove();
    topBtnEl = null;
  };

  const syncTopButtonVisibility = () => {
    if (!topBtnEl || !observedResultsEl) return;
    const shouldShow = observedResultsEl.scrollTop > SCROLL_TOP_SHOW_THRESHOLD_PX;
    if (shouldShow === topBtnVisible) return;
    topBtnVisible = shouldShow;
    if (shouldShow) {
      topBtnEl.setAttribute('data-visible', 'true');
    } else {
      topBtnEl.removeAttribute('data-visible');
    }
  };

  const maybeTriggerLoadMore = (forceFromIntersection = false) => {
    if (disposed || !observedResultsEl || !hasUserScrolledResults || !allowLoadMoreFromScroll) {
      return;
    }
    const btn = observedLoadMoreBtn;
    if (!btn || !btn.isConnected || btn.disabled || btn.classList.contains('disabled')) return;
    if (btn.getAttribute('aria-disabled') === 'true') return;

    const currentTime = now();
    if (currentTime < suppressLoadMoreUntil) return;
    if (currentTime - lastLoadMoreClickAt < LOAD_MORE_COOLDOWN_MS) return;
    if (/\/live(?:\/|$)/i.test(readPathname())) return;

    const nearBottom =
      forceFromIntersection ||
      observedResultsEl.scrollTop + observedResultsEl.clientHeight >=
        observedResultsEl.scrollHeight - LOAD_MORE_TRIGGER_MARGIN_PX;
    if (!nearBottom) return;

    // 僅在確定要點擊的那一瞬間檢查一次可見性（1.2 秒最多一次），不在每幀 scroll 熱路徑呼叫 getComputedStyle
    const style = win?.getComputedStyle?.(btn);
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return;

    lastLoadMoreClickAt = currentTime;
    btn.click();
  };

  const runScrollFrameCheck = () => {
    scrollCheckRafId = null;
    if (disposed || !observedResultsEl) return;
    syncTopButtonVisibility();
    maybeTriggerLoadMore(false);
  };

  const scheduleScrollFrameCheck = () => {
    if (scrollCheckRafId !== null) return;
    if (typeof win?.requestAnimationFrame === 'function') {
      scrollCheckRafId = win.requestAnimationFrame(runScrollFrameCheck);
    } else {
      runScrollFrameCheck();
    }
  };

  const reobserveLoadMoreButton = () => {
    if (!observedResultsEl) return;
    const btn = observedResultsEl.querySelector<HTMLButtonElement>(LOAD_MORE_BTN_SELECTOR);
    if (btn === observedLoadMoreBtn) return;

    if (observedLoadMoreBtn && loadMoreIntersectionObserver) {
      loadMoreIntersectionObserver.unobserve(observedLoadMoreBtn);
    }
    observedLoadMoreBtn = btn;
    if (btn && loadMoreIntersectionObserver) {
      loadMoreIntersectionObserver.observe(btn);
    }
  };

  const ensureResultsBridgeMounted = () => {
    const tradeEl = pageDom.queryTradeRoot(doc);
    const resultsEl = queryResultsEl();
    if (!tradeEl || !resultsEl) {
      detachResultsBridge();
      return;
    }
    resultsHostTracker.syncHostWrappers(tradeEl, resultsEl);

    if (topBtnEl && topBtnEl.parentElement !== tradeEl) {
      topBtnEl.remove();
      topBtnEl = null;
      topBtnVisible = false;
    }
    if (!topBtnEl) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = TWO_COLUMN_TOP_BTN_CLASS;
      btn.appendChild(createSvgIcon({ attrs: CHEVRON_SVG_ATTRS, paths: CHEVRON_UP_PATHS }, doc));
      btn.addEventListener('click', (event) => {
        event.preventDefault();
        observedResultsEl?.scrollTo({ top: 0, behavior: 'smooth' });
      });
      tradeEl.appendChild(btn);
      topBtnEl = btn;
      topBtnVisible = false;
      updateControlsLocale();
    }

    if (observedResultsEl === resultsEl) {
      reobserveLoadMoreButton();
      syncTopButtonVisibility();
      syncNavigationScrollbarInset(resultsEl);
      return;
    }

    cancelPendingScrollRaf();
    resultsScrollCleanup?.();
    resultsMutationObserver?.disconnect();
    loadMoreIntersectionObserver?.disconnect();
    observedLoadMoreBtn = null;
    observedResultsEl = resultsEl;
    lastResultsScrollTop = resultsEl.scrollTop;
    hasUserScrolledResults = lastResultsScrollTop > 0;
    allowLoadMoreFromScroll = hasUserScrolledResults;

    // 熱路徑只更新布林並合併進單一 rAF，避免每幀 scroll/wheel 觸發同步排版導致卡頓
    const handleResultsScroll = () => {
      if (disposed || !observedResultsEl) return;
      const currentScrollTop = observedResultsEl.scrollTop;
      const scrollingUp = currentScrollTop < lastResultsScrollTop;
      lastResultsScrollTop = currentScrollTop;
      if (now() >= suppressLoadMoreUntil) {
        if (scrollingUp) {
          allowLoadMoreFromScroll = false;
        } else {
          hasUserScrolledResults = currentScrollTop > 0;
          allowLoadMoreFromScroll = hasUserScrolledResults;
        }
      }
      scheduleScrollFrameCheck();
    };

    const handleResultsWheel = (event: WheelEvent) => {
      if (disposed || !observedResultsEl || event.deltaY <= 0) return;
      suppressLoadMoreUntil = 0;
      hasUserScrolledResults = true;
      allowLoadMoreFromScroll = true;
      scheduleScrollFrameCheck();
    };

    resultsEl.addEventListener('scroll', handleResultsScroll, { passive: true });
    resultsEl.addEventListener('wheel', handleResultsWheel, { passive: true });
    resultsScrollCleanup = () => {
      resultsEl.removeEventListener('scroll', handleResultsScroll);
      resultsEl.removeEventListener('wheel', handleResultsWheel);
    };

    if (typeof IntersectionObserver !== 'undefined') {
      loadMoreIntersectionObserver = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            maybeTriggerLoadMore(true);
          }
        },
        {
          root: resultsEl,
          rootMargin: `0px 0px ${LOAD_MORE_TRIGGER_MARGIN_PX}px 0px`,
          threshold: 0,
        },
      );
    }

    if (typeof MutationObserver !== 'undefined') {
      resultsMutationObserver = new MutationObserver(() => {
        if (!disposed) reobserveLoadMoreButton();
      });
      resultsMutationObserver.observe(resultsEl, { childList: true, subtree: true });
    }

    reobserveLoadMoreButton();
    syncTopButtonVisibility();
    syncNavigationScrollbarInset(resultsEl);
  };

  const applyLeftColumnWidth = (leftWidth: number) => {
    const tradeEl = pageDom.queryTradeRoot(doc);
    if (appliedTradeEl && appliedTradeEl !== tradeEl) {
      appliedTradeEl.style.removeProperty('grid-template-columns');
      appliedLeftWidth = null;
    }
    appliedTradeEl = tradeEl;
    if (!tradeEl || appliedLeftWidth === leftWidth) return;
    tradeEl.style.setProperty(
      'grid-template-columns',
      `${leftWidth}px minmax(0, 1fr)`,
      'important',
    );
    appliedLeftWidth = leftWidth;
  };

  const applyWrapperMaxWidth = (maxWidthCss: string) => {
    const wrapperEl = doc.querySelector<HTMLElement>(pageDom.LAYOUT_WRAPPER_SELECTOR);
    if (appliedWrapperEl && appliedWrapperEl !== wrapperEl) {
      appliedWrapperEl.style.removeProperty('max-width');
      appliedMaxWidthCss = null;
    }
    appliedWrapperEl = wrapperEl;
    if (!wrapperEl || appliedMaxWidthCss === maxWidthCss) return;
    wrapperEl.style.setProperty('max-width', maxWidthCss, 'important');
    appliedMaxWidthCss = maxWidthCss;
  };

  /** 依 `.results` 實際捲軸寬度（Chrome 6px／Firefox thin／macOS 疊加 0px）同步官方導覽列右內距 */
  const syncNavigationScrollbarInset = (resultsEl?: HTMLElement | null) => {
    const navEl = doc.querySelector<HTMLElement>(OFFICIAL_TRADE_NAV_CHILD_SELECTOR);
    if (appliedNavEl && appliedNavEl !== navEl) {
      appliedNavEl.style.removeProperty('padding-right');
      appliedNavPaddingRight = null;
    }
    appliedNavEl = navEl;
    if (!navEl) return;
    const targetResults = resultsEl ?? queryResultsEl();
    const rawInset =
      targetResults && targetResults.offsetWidth > 0
        ? Math.max(0, Math.round(targetResults.offsetWidth - targetResults.clientWidth))
        : 0;
    if (appliedNavPaddingRight === rawInset) return;
    if (rawInset > 0) {
      navEl.style.setProperty('padding-right', `${rawInset}px`, 'important');
    } else {
      navEl.style.removeProperty('padding-right');
    }
    appliedNavPaddingRight = rawInset;
  };

  const clearDirectGridGeometry = () => {
    const targets: Array<[HTMLElement | null, string, string]> = [
      [appliedTradeEl, pageDom.TRADE_ROOT_SELECTOR, 'grid-template-columns'],
      [appliedWrapperEl, pageDom.LAYOUT_WRAPPER_SELECTOR, 'max-width'],
      [appliedNavEl, OFFICIAL_TRADE_NAV_CHILD_SELECTOR, 'padding-right'],
    ];
    for (const [appliedEl, selector, prop] of targets) {
      appliedEl?.style.removeProperty(prop);
      doc.querySelector<HTMLElement>(selector)?.style.removeProperty(prop);
    }
    appliedTradeEl = null;
    appliedLeftWidth = null;
    appliedWrapperEl = null;
    appliedMaxWidthCss = null;
    appliedNavEl = null;
    appliedNavPaddingRight = null;
  };

  const startResizeDrag = (event: PointerEvent) => {
    if (filtersCollapsed || event.button !== 0) return;
    const target = event.target as Element | null;
    if (target?.closest(`.${TWO_COLUMN_COLLAPSE_BTN_CLASS}`)) return;
    event.preventDefault();

    const startX = event.clientX;
    const dragContentWidth = readPageFrameWidth();
    const { clamped: startWidth } = clampTwoColumnFilterWidth(
      preferredFilterWidth,
      dragContentWidth,
      maxWidth,
    );
    draggingWidth = startWidth;
    splitterEl?.setAttribute('data-resizing', 'true');
    const prevCursor = doc.body?.style.cursor ?? '';
    const prevUserSelect = doc.body?.style.userSelect ?? '';
    if (doc.body) {
      doc.body.style.cursor = 'col-resize';
      doc.body.style.userSelect = 'none';
    }

    let dragRafId: number | null = null;
    let pendingClientX: number | null = null;

    const applyDragAtClientX = (clientX: number) => {
      const delta = clientX - startX;
      const { clamped } = clampTwoColumnFilterWidth(startWidth + delta, dragContentWidth, maxWidth);
      if (clamped === draggingWidth) return;
      draggingWidth = clamped;
      applyLeftColumnWidth(clamped);
      syncResponsiveBreakpointAttrs(clamped);
      anchorBottomToastToResults();
    };

    const handleMove = (moveEvent: PointerEvent) => {
      pendingClientX = moveEvent.clientX;
      if (dragRafId !== null) return;
      if (typeof win.requestAnimationFrame === 'function') {
        dragRafId = win.requestAnimationFrame(() => {
          dragRafId = null;
          if (pendingClientX !== null) {
            const x = pendingClientX;
            pendingClientX = null;
            applyDragAtClientX(x);
          }
        });
      } else {
        const x = pendingClientX;
        pendingClientX = null;
        applyDragAtClientX(x);
      }
    };

    const finishDrag = (commit: boolean) => {
      if (dragRafId !== null) {
        win.cancelAnimationFrame?.(dragRafId);
        dragRafId = null;
      }
      if (pendingClientX !== null) {
        const x = pendingClientX;
        pendingClientX = null;
        applyDragAtClientX(x);
      }
      const finalWidth = draggingWidth;
      stopActiveDrag();
      splitterEl?.removeAttribute('data-resizing');
      if (doc.body) {
        doc.body.style.cursor = prevCursor;
        doc.body.style.userSelect = prevUserSelect;
      }
      if (commit && finalWidth !== null && finalWidth !== preferredFilterWidth) {
        preferredFilterWidth = finalWidth;
        onFilterWidthCommit?.(finalWidth);
      }
      sync();
    };

    const handleUp = () => finishDrag(true);
    const handleCancel = () => finishDrag(false);

    win.addEventListener('pointermove', handleMove);
    win.addEventListener('pointerup', handleUp);
    win.addEventListener('pointercancel', handleCancel);
    activeDragCleanup = () => {
      if (dragRafId !== null) {
        win.cancelAnimationFrame?.(dragRafId);
        dragRafId = null;
      }
      win.removeEventListener('pointermove', handleMove);
      win.removeEventListener('pointerup', handleUp);
      win.removeEventListener('pointercancel', handleCancel);
    };
  };

  const ensureSplitterMounted = () => {
    const topEl = doc.querySelector<HTMLElement>(`${pageDom.TRADE_ROOT_SELECTOR} > .top`);
    if (!topEl) {
      detachSplitter();
      return;
    }
    if (splitterEl && splitterEl.parentElement === topEl) {
      // 已掛載時只同步收合狀態（點擊／雙擊／Page Guide 改 filtersCollapsed 後經 sync() 到這裡）
      updateCollapseButtonUi();
      return;
    }
    detachSplitter();

    const splitter = doc.createElement('div');
    splitter.className = TWO_COLUMN_SPLITTER_CLASS;
    splitter.setAttribute('role', 'separator');
    splitter.setAttribute('aria-orientation', 'vertical');

    const collapseBtn = doc.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.className = TWO_COLUMN_COLLAPSE_BTN_CLASS;
    collapseBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      filtersCollapsed = !filtersCollapsed;
      sync();
    });

    splitter.addEventListener('pointerdown', startResizeDrag);
    splitter.addEventListener('dblclick', (event) => {
      if ((event.target as Element | null)?.closest(`.${TWO_COLUMN_COLLAPSE_BTN_CLASS}`)) return;
      event.preventDefault();
      if (filtersCollapsed) {
        filtersCollapsed = false;
      } else {
        preferredFilterWidth = TWO_COLUMN_DEFAULT_FILTER_WIDTH;
        onFilterWidthCommit?.(TWO_COLUMN_DEFAULT_FILTER_WIDTH);
      }
      sync();
    });
    splitter.addEventListener('click', (event) => {
      if (!filtersCollapsed) return;
      if ((event.target as Element | null)?.closest(`.${TWO_COLUMN_COLLAPSE_BTN_CLASS}`)) return;
      event.preventDefault();
      filtersCollapsed = false;
      sync();
    });

    splitter.appendChild(collapseBtn);
    topEl.appendChild(splitter);
    splitterEl = splitter;
    collapseBtnEl = collapseBtn;
    updateControlsLocale();
  };

  const observeHostContainers = () => {
    const contentEl = pageDom.queryPageFrame(doc);
    if (contentEl && contentEl !== observedPageFrameEl && typeof ResizeObserver !== 'undefined') {
      resizeObserver?.disconnect();
      resizeObserver = new ResizeObserver((entries) => {
        if (disposed) return;
        const entry = entries[entries.length - 1];
        const observedWidth =
          entry?.borderBoxSize?.[0]?.inlineSize ??
          (entry?.contentRect?.width && entry.contentRect.width > 0
            ? entry.contentRect.width
            : undefined);
        sync(observedWidth);
      });
      resizeObserver.observe(contentEl);
      observedPageFrameEl = contentEl;
    }

    if (typeof MutationObserver === 'undefined') return;

    const tradeEl = pageDom.queryTradeRoot(doc);
    const wrapperEl = doc.querySelector(pageDom.HEADER_HOST_SELECTOR);
    const waitingForBootstrapTarget = enabled ? !tradeEl : !wrapperEl;

    if (!waitingForBootstrapTarget && bootstrapObserver) {
      bootstrapObserver.disconnect();
      bootstrapObserver = null;
    }

    if (tradeEl) {
      if (tradeEl !== observedTradeEl) {
        tradeObserver?.disconnect();
        tradeObserver = new MutationObserver(() => {
          if (!disposed) sync();
        });
        tradeObserver.observe(tradeEl, { childList: true });
        observedTradeEl = tradeEl;
      }
      resultsHostTracker.observeWrapperCandidates(tradeEl);
    } else if (waitingForBootstrapTarget && !bootstrapObserver && doc.body) {
      bootstrapObserver = new MutationObserver(() => {
        if (disposed) return;
        const targetReady = enabled
          ? Boolean(pageDom.queryTradeRoot(doc))
          : Boolean(doc.querySelector(pageDom.HEADER_HOST_SELECTOR));
        if (targetReady) {
          sync();
        }
      });
      bootstrapObserver.observe(doc.body, { childList: true, subtree: true });
    }
  };

  const attachListeners = () => {
    if (listenersAttached) return;
    listenersAttached = true;

    const handleSync = () => {
      if (!disposed) sync();
    };
    const handleContentGeometryEvent = () => {
      // 有 ResizeObserver 監看 .content 時，改寬後由瀏覽器排版完畢回報尺寸（borderBoxSize），
      // 避免在 resize／側欄事件當下以 getBoundingClientRect 強迫同步 reflow，也避免同一次改寬 sync 兩遍
      if (disposed || (resizeObserver && observedPageFrameEl?.isConnected)) return;
      sync();
    };
    win.addEventListener('resize', handleContentGeometryEvent);
    win.addEventListener('popstate', handleSync);
    const stopHistory = listenPoeEvent('poexd-history-changed', handleSync);
    const stopCollapsed = listenPoeEvent(
      'poexd-sidebar-collapsed-changed',
      handleContentGeometryEvent,
    );
    const stopWidthPreview = listenPoeEvent(
      'poexd-sidebar-width-preview',
      handleContentGeometryEvent,
    );
    const stopLocateResult = listenPoeEvent('poexd-locate-result-row', () => {
      if (disposed) return;
      suppressLoadMoreUntil = now() + LOCATE_LOAD_MORE_SUPPRESS_MS;
      allowLoadMoreFromScroll = false;
    });

    eventCleanups = [
      () => win.removeEventListener('resize', handleContentGeometryEvent),
      () => win.removeEventListener('popstate', handleSync),
      stopHistory,
      stopCollapsed,
      stopWidthPreview,
      stopLocateResult,
    ];
  };

  const detachListeners = () => {
    if (!listenersAttached) return;
    listenersAttached = false;
    eventCleanups.forEach((fn) => fn());
    eventCleanups = [];
    resizeObserver?.disconnect();
    resizeObserver = null;
    observedPageFrameEl = null;
    tradeObserver?.disconnect();
    tradeObserver = null;
    observedTradeEl = null;
    resultsHostTracker.disconnect();
    bootstrapObserver?.disconnect();
    bootstrapObserver = null;
  };

  const clearTwoColumnHostState = () => {
    setRootAttr(TWO_COLUMN_ATTR, null);
    setRootAttr(TWO_COLUMN_NARROW_ATTR, null);
    setRootAttr(TWO_COLUMN_COLLAPSED_ATTR, null);
    clearResponsiveBreakpointAttrs();
    clearDirectGridGeometry();
    detachSplitter();
    detachResultsBridge();
    detachBottomToastAnchor();
  };

  const clearHeaderHostState = () => {
    setRootAttr(TWO_COLUMN_HIDE_HEADER_ATTR, null);
    setRootAttr(TWO_COLUMN_HEADER_OPEN_ATTR, null);
    detachHeaderControls();
  };

  const clearHostState = () => {
    clearTwoColumnHostState();
    clearHeaderHostState();
  };

  const sync = (measuredContentWidth?: number): TwoColumnGeometry => {
    const shouldHideHeader = !disposed && autoHideHeader && pageRole === 'normal';

    if (disposed || (!enabled && !shouldHideHeader)) {
      clearHostState();
      removeStyle();
      detachListeners();
      return resolveTwoColumnGeometry({
        enabled: false,
        pageRole,
        pathname: readPathname(),
        contentWidth: 0,
        preferredFilterWidth,
        maxWidth,
        filtersCollapsed: false,
      });
    }

    attachListeners();
    observeHostContainers();

    if (shouldHideHeader) {
      ensureStyle();
      ensureHeaderControlsMounted();
    } else {
      clearHeaderHostState();
    }

    const contentWidth =
      typeof measuredContentWidth === 'number' &&
      Number.isFinite(measuredContentWidth) &&
      measuredContentWidth > 0
        ? measuredContentWidth
        : readPageFrameWidth();

    const hasSearchPanel = Boolean(doc.querySelector(SEARCH_PANEL_SELECTOR));
    const geometry = resolveTwoColumnGeometry({
      enabled: enabled && hasSearchPanel,
      pageRole,
      pathname: readPathname(),
      contentWidth,
      preferredFilterWidth: draggingWidth ?? preferredFilterWidth,
      maxWidth,
      filtersCollapsed,
    });

    if (!geometry.active) {
      clearTwoColumnHostState();
      if (enabled && geometry.reason === 'narrow') {
        setRootAttr(TWO_COLUMN_NARROW_ATTR, 'true');
      }
      if (!shouldHideHeader) {
        removeStyle();
      }
      return geometry;
    }

    ensureStyle();
    setRootAttr(TWO_COLUMN_NARROW_ATTR, null);
    setRootAttr(TWO_COLUMN_ATTR, 'active');
    setRootAttr(TWO_COLUMN_COLLAPSED_ATTR, geometry.filtersCollapsed ? 'true' : null);
    applyLeftColumnWidth(geometry.leftWidth);
    applyWrapperMaxWidth(geometry.maxWidthCss);
    syncResponsiveBreakpointAttrs(geometry.leftWidth);
    ensureSplitterMounted();
    ensureResultsBridgeMounted();
    syncNavigationScrollbarInset();
    ensureBottomToastObserver();
    anchorBottomToastToResults();
    return geometry;
  };

  return {
    applyConfig(config: TwoColumnLayoutConfig): TwoColumnGeometry {
      if (config.pageRole !== undefined) pageRole = config.pageRole;
      if (
        config.preferredFilterWidth !== undefined &&
        Number.isFinite(config.preferredFilterWidth)
      ) {
        preferredFilterWidth = config.preferredFilterWidth;
      }
      if (config.maxWidth !== undefined) maxWidth = config.maxWidth;
      if (config.autoHideHeader !== undefined) autoHideHeader = config.autoHideHeader;
      if (config.enabled !== undefined) {
        enabled = config.enabled;
        if (!enabled) filtersCollapsed = false;
      }
      return sync();
    },
    refreshLocale() {
      updateControlsLocale();
    },
    sync,
    cleanup() {
      disposed = true;
      enabled = false;
      clearHostState();
      removeStyle();
      detachListeners();
    },
  };
}

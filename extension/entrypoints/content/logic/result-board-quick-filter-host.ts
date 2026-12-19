/**
 * 官方結果數列快速篩選按鈕（二次篩選／賣家數量）與內嵌賣家帶的薄宿主：
 * 只負責面板錨點與定位、開啟時的頁面監聽、雙獨立 Shadow DOM 掛載（`result-board-overlay-mount.ts`）。
 * 篩選、投影、官方過濾同步與賣家動作都來自本頁共用的 Result Board Workspace，
 * 因此即使側邊欄從未開啟也能即時以 CSS 過濾官方結果列，並與側邊欄共用同一份狀態。
 */
import { computed, createApp, effectScope, shallowReadonly, shallowRef, watch } from 'vue';
import OfficialQuickFilterHost from '@/components/result-board-overlay/OfficialQuickFilterHost.vue';
import OfficialSellerStrip from '@/components/result-board-overlay/OfficialSellerStrip.vue';
import {
  QUICK_FILTER_POPOVER_KEY,
  SELLER_STRIP_KEY,
  type QuickFilterPopoverContext,
  type SellerStripContext,
} from '@/components/result-board-overlay/quick-filter-overlay-context';
import {
  getResultBoardWorkspace,
  type ResultBoardWorkspace,
} from '@/components/sidebar/result-board-workspace';
import { LAYOUT_TOKENS, scaleGeometryPx } from '@/lib/tokens';
import { listenPoeEvent } from '@/utils/event-contracts';
import type { BoardModQuickFilter, BoardModTierCap } from '@/utils/result-board/board-projection';
import { readSidebarViewportInsets } from '@/utils/sidebar-viewport-insets';
import {
  FLOATING_HOST_CSS,
  INLINE_STRIP_HOST_CSS,
  RESULT_BOARD_QUICK_FILTER_HOST_TAG,
  RESULT_BOARD_SELLER_STRIP_HOST_TAG,
  applyOverlayAppearance,
  computePopoverPlacement,
  initializeOverlayContainer,
  mountShadowOverlay,
  readAnchorRectFromElement,
  syncInlineStripHostAnchor,
  type MountedOverlay,
  type PopoverAnchorRect,
  type ResultBoardQuickFilterAppearance,
} from './result-board-overlay-mount';
import type { QuickFilterKind, ResultBoardRuntime } from './result-board-runtime';

export {
  RESULT_BOARD_QUICK_FILTER_HOST_TAG,
  RESULT_BOARD_SELLER_STRIP_HOST_TAG,
  computePopoverPlacement,
  type PopoverAnchorRect,
  type PopoverPlacement,
  type ResultBoardQuickFilterAppearance,
} from './result-board-overlay-mount';

export interface ResultBoardQuickFilterHost {
  syncAppearance(appearance: ResultBoardQuickFilterAppearance): void;
  close(): void;
  dispose(): void;
}

export interface MountResultBoardQuickFilterHostInput {
  ctx?: unknown;
  runtime: ResultBoardRuntime;
  doc?: Document;
  /** 本頁共用的 Workspace；省略時依 runtime 取得 */
  workspace?: ResultBoardWorkspace;
}

export function mountResultBoardQuickFilterHost(
  input: MountResultBoardQuickFilterHostInput,
): ResultBoardQuickFilterHost {
  const { runtime } = input;
  const doc = input.doc ?? document;
  const win = doc.defaultView ?? window;
  const workspace = input.workspace ?? getResultBoardWorkspace(runtime);
  const { official } = workspace;
  const { store } = workspace.filters;

  const scope = effectScope();

  let disposed = false;
  let mounted: MountedOverlay | null = null;
  let mountedStrip: MountedOverlay | null = null;
  let appearance: ResultBoardQuickFilterAppearance = {};
  let openListenersCleanup: (() => void) | null = null;

  const anchorRect = shallowRef<PopoverAnchorRect | null>(null);
  const portal = shallowRef<HTMLElement | null>(null);
  const scale = shallowRef(1);
  const viewport = shallowRef({
    width: win.innerWidth || 1280,
    height: win.innerHeight || 800,
  });
  const layoutTick = shallowRef(0);

  function readAnchorRect(
    kind: QuickFilterKind,
    fallbackEl?: HTMLElement | null,
  ): PopoverAnchorRect {
    return readAnchorRectFromElement(
      fallbackEl ?? runtime.getQuickFilterButton(kind),
      viewport.value.width,
    );
  }

  function refreshAnchorRect(): void {
    const kind = official.openPanel.value;
    if (!kind) return;
    const el = runtime.getQuickFilterButton(kind);
    if (!el || !el.isConnected) {
      close();
      return;
    }
    anchorRect.value = readAnchorRect(kind, el);
    viewport.value = { width: win.innerWidth || 1280, height: win.innerHeight || 800 };
    layoutTick.value += 1;
  }

  function detachOpenListeners(): void {
    openListenersCleanup?.();
    openListenersCleanup = null;
  }

  function close(): void {
    official.closePanel();
    anchorRect.value = null;
    detachOpenListeners();
  }

  function attachOpenListeners(): void {
    detachOpenListeners();
    const onPointerDown = (event: Event) => {
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      if (mounted?.host && path.includes(mounted.host)) return;
      const target = event.target as Element | null;
      if (target?.closest?.('.poexd-board-quick-filters')) return;
      close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    };
    const onViewportChange = () => refreshAnchorRect();
    const stopWidthPreview = listenPoeEvent('poexd-sidebar-width-preview', onViewportChange);
    const stopCollapsed = listenPoeEvent('poexd-sidebar-collapsed-changed', onViewportChange);
    const stopResizing = listenPoeEvent('poexd-sidebar-resizing-changed', onViewportChange);

    doc.addEventListener('pointerdown', onPointerDown, true);
    win.addEventListener('keydown', onKeyDown, true);
    win.addEventListener('resize', onViewportChange);
    doc.addEventListener('scroll', onViewportChange, true);

    openListenersCleanup = () => {
      doc.removeEventListener('pointerdown', onPointerDown, true);
      win.removeEventListener('keydown', onKeyDown, true);
      win.removeEventListener('resize', onViewportChange);
      doc.removeEventListener('scroll', onViewportChange, true);
      stopWidthPreview();
      stopCollapsed();
      stopResizing();
    };
  }

  const applyAppearance = () => {
    scale.value = appearance.fontSizeScale ?? 1;
    applyOverlayAppearance(mounted?.host, appearance, scale.value);
    applyOverlayAppearance(mountedStrip?.host, appearance, scale.value);
  };

  const syncInlineStripAnchor = (visible: boolean) => {
    syncInlineStripHostAnchor(doc, mountedStrip?.host, visible);
  };

  const placement = scope.run(() => {
    // Workspace 自行關閉面板時（換搜尋、找相似批次）一併收掉錨點與頁面監聽
    watch(official.openPanel, (panel) => {
      if (panel === null) close();
    });

    watch(
      () => official.sellerStripView.value !== null,
      (visible) => syncInlineStripAnchor(visible),
      { immediate: true, flush: 'post' },
    );

    return computed(() => {
      const kind = official.openPanel.value;
      const rect = anchorRect.value;
      void layoutTick.value;
      if (!kind || !rect) return null;
      const panelWidth = scaleGeometryPx(
        kind === 'secondary'
          ? LAYOUT_TOKENS.resultBoardSecondaryPopoverWidthPx
          : LAYOUT_TOKENS.resultBoardSellerPopoverWidthPx,
        scale.value,
      );
      return computePopoverPlacement(rect, viewport.value, panelWidth, readSidebarViewportInsets());
    });
  })!;

  function togglePanel(kind: QuickFilterKind, anchor: HTMLButtonElement): void {
    if (official.openPanel.value === kind || !official.showPanel(kind)) {
      close();
      return;
    }
    anchorRect.value = readAnchorRect(kind, anchor);
    attachOpenListeners();
  }

  const currencyCode = () => official.secondaryView.value?.currencyCode;

  const popoverContext: QuickFilterPopoverContext = {
    openPanel: official.openPanel,
    portal: shallowReadonly(portal),
    placement,
    secondaryView: official.secondaryView,
    sellerView: official.sellerView,
    setKeyword: (value: string) => store.setKeyword(value, 'official'),
    setPriceMin: (value: string) => store.setPriceMinText(value, 'official', currencyCode()),
    setPriceMax: (value: string) => store.setPriceMaxText(value, 'official', currencyCode()),
    setPriceCurrency: (currency: string) => store.setPriceCurrency(currency),
    clearPrice: () => store.clearPriceRange('official'),
    setInstantOnly: (value: boolean) => store.setInstantOnly(value, 'official'),
    setHideSold: (value: boolean) => store.setHideSold(value, 'official'),
    setModPickerQuery: (value: string) => store.setModPickerQuery(value),
    setModQuickFilter: (value: BoardModQuickFilter) => store.setModQuickFilter(value),
    selectMod: (key: string, maxTier?: BoardModTierCap) =>
      store.setModCondition(key, maxTier, 'official'),
    toggleMod: (key: string) => store.toggleModOption(key, 'official'),
    removeMod: (key: string) => store.removeModCondition(key, 'official'),
    clearMods: () => store.clearModConditions('official'),
    resetSecondary: () => store.resetSecondaryFilters(),
    setOfficialSellerThreshold: (value: number) => store.setOfficialSellerThreshold(value),
    close,
  };

  const sellerStripContext: SellerStripContext = {
    sellerStripView: official.sellerStripView,
    setOfficialSellerThreshold: (value: number) => store.setOfficialSellerThreshold(value),
    selectSellerAccount: workspace.sellers.select,
    togglePickedEntry: workspace.selection.togglePicked,
    togglePickedGroup: (ids: readonly string[]) => store.togglePickedIds(ids),
    locate: workspace.actions.locate,
    travelEntries: workspace.actions.travelEntries,
    stashCopy: workspace.selection.stashCopy,
    hideSeller: workspace.sellers.hide,
    showAllSellers: workspace.sellers.showAll,
  };

  const stopClicks = runtime.subscribeQuickFilterClicks((kind, anchor) => {
    if (kind === 'seller-toggle') {
      close();
      official.toggleSellerFilter();
      return;
    }
    togglePanel(kind, anchor);
  });

  void mountShadowOverlay(
    input.ctx,
    doc,
    RESULT_BOARD_QUICK_FILTER_HOST_TAG,
    (container, shadow, host) => {
      initializeOverlayContainer(container, shadow, FLOATING_HOST_CSS);
      const portalTarget = doc.createElement('div');
      shadow.appendChild(portalTarget);
      portal.value = portalTarget;
      const app = createApp(OfficialQuickFilterHost);
      app.provide(QUICK_FILTER_POPOVER_KEY, popoverContext);
      app.mount(container);
      return { app, host };
    },
  ).then((overlay) => {
    if (disposed) {
      overlay?.remove();
      return;
    }
    mounted = overlay;
    applyAppearance();
  });

  void mountShadowOverlay(
    input.ctx,
    doc,
    RESULT_BOARD_SELLER_STRIP_HOST_TAG,
    (container, shadow, host) => {
      initializeOverlayContainer(container, shadow, INLINE_STRIP_HOST_CSS);
      host.hidden = official.sellerStripView.value === null;
      const app = createApp(OfficialSellerStrip);
      app.provide(SELLER_STRIP_KEY, sellerStripContext);
      app.mount(container);
      return { app, host };
    },
  ).then((strip) => {
    if (disposed) {
      strip?.remove();
      return;
    }
    mountedStrip = strip;
    applyAppearance();
    syncInlineStripAnchor(official.sellerStripView.value !== null);
  });

  return {
    syncAppearance(next) {
      appearance = { ...appearance, ...next };
      applyAppearance();
    },
    close,
    dispose() {
      disposed = true;
      close();
      scope.stop();
      stopClicks();
      mounted?.remove();
      mounted = null;
      mountedStrip?.remove();
      mountedStrip = null;
    },
  };
}

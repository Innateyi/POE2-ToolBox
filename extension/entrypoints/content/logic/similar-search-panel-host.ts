/**
 * 找相似面板（ADR-0020）的 shadow host：
 * - 預設貼靠側邊欄外側上緣（收合時貼靠對應側視窗上緣邊角），不遮擋中央結果區。
 * - 支援透過標題列自由拖曳並限制在視窗範圍內，拖離後可一鍵貼回側邊欄旁。
 * - 樣式與主題跟提示框（toast-host.ts）同一套做法。
 */
import { computed, createApp, h, shallowRef, watch, type App } from 'vue';
import { ConfigProvider } from 'reka-ui';
import SimilarSearchPanel from '@/components/similar-search/SimilarSearchPanel.vue';
import { applyThemeToHost, type ThemeOverridesInput } from '@/lib/theme/theme-runtime';
import { DEFAULT_THEME_ID } from '@/lib/theme/theme-contract';
import { LAYOUT_TOKENS, syncUiRuntimeTokens } from '@/lib/tokens';
import { listenPoeEvent } from '@/utils/event-contracts';
import { loadExtensionJson } from '@/utils/extension-json-cache';
import { getActiveDisplayLocaleRef } from '@/utils/i18n';
import { loadModLineTranslator, type ModLineTranslator } from '@/utils/pob-mod-translator';
import {
  readSidebarViewportInsets,
  type SidebarViewportInsets,
} from '@/utils/sidebar-viewport-insets';
import type { PoeVersion } from '@/utils/trade-context';
import { appendShadowHostStyle } from './shadow-host-style';
import type { SimilarSearchSession } from './similar-search-session';
import type { SimilarSessionState } from './similar-search-session-state';
import { HOME_BATCH_KEY } from './similar-search-store-presenter';

export const SIMILAR_PANEL_HOST_TAG = 'poexd-similar-search-panel';

export type SimilarSidebarPosition = 'left' | 'right';

export interface SimilarPanelAppearance {
  theme?: unknown;
  themeCustomOverrides?: unknown;
  fontSizeScale?: number;
  densityScale?: number;
  sidebarPosition?: SimilarSidebarPosition;
}

export interface SimilarPanelHost {
  syncAppearance(appearance: SimilarPanelAppearance): void;
  /** 以面板目前載入的共用詞綴翻譯（ADR-0011）翻譯英文詞綴行；未載入或翻不到時回傳 undefined */
  translateLine(line: string): string | undefined;
  dispose(): void;
}

const GAP = 8;
const MARGIN = 8;
const DOCK_TOP_MARGIN = 12;
/** 拖曳時至少保留標題列在視窗內可見，避免面板拖出視窗底部無法拖回 */
const MIN_VISIBLE_HEADER_HEIGHT = 48;
/** 超過此像素移動才視為開始拖曳，避免點擊／雙擊標題列時誤觸脫離停靠 */
const DRAG_THRESHOLD_PX = 3;

const HOST_CSS = `
  :host {
    display: block !important;
    position: fixed !important;
    top: 0 !important;
    left: 0 !important;
    width: 0 !important;
    height: 0 !important;
    overflow: visible !important;
    /* 高於側邊欄（2147483645）、低於全域 Toast（2147483647），不依賴 DOM 掛載順序 */
    z-index: 2147483646 !important;
  }
`;

export interface FloatingPanelPosition {
  left: number;
  top: number;
}

export interface SimilarPanelPlacement {
  left: number;
  top: number;
  maxHeight: number;
}

function clampHorizontal(left: number, viewportWidth: number, panelWidth: number): number {
  return Math.max(MARGIN, Math.min(left, Math.max(MARGIN, viewportWidth - panelWidth - MARGIN)));
}

/**
 * 計算預設停靠位置：
 * - 側邊欄展開時貼齊側邊欄外側上緣（靠左放右側、靠右放左側）。
 * - 側邊欄收合時貼齊對應側的視窗上緣邊角（依 `sidebarPosition`）。
 * - 最大高度為該位置到視窗底緣的可用空間，內容在面板內捲動，不會超出視窗。
 */
export function panelPosition(
  viewport: { width: number; height: number },
  panelWidth: number = LAYOUT_TOKENS.similarPanelWidthPx,
  sidebarInsets: SidebarViewportInsets = { left: 0, right: 0 },
  sidebarPosition: SimilarSidebarPosition = 'right',
): SimilarPanelPlacement {
  let preferredLeft: number;
  if (sidebarInsets.left > 0) {
    preferredLeft = sidebarInsets.left + GAP;
  } else if (sidebarInsets.right > 0) {
    preferredLeft = viewport.width - sidebarInsets.right - GAP - panelWidth;
  } else {
    preferredLeft = sidebarPosition === 'left' ? MARGIN : viewport.width - panelWidth - MARGIN;
  }
  const left = clampHorizontal(preferredLeft, viewport.width, panelWidth);
  const top = Math.min(DOCK_TOP_MARGIN, Math.max(0, viewport.height - MARGIN));
  const maxHeight = Math.max(0, viewport.height - top - MARGIN);
  return { left, top, maxHeight };
}

/** 自由拖曳座標夾限：確保標題列與左右邊緣留在視窗內，且高度自適應剩餘空間 */
export function clampFloatingPosition(
  position: FloatingPanelPosition,
  viewport: { width: number; height: number },
  panelWidth: number = LAYOUT_TOKENS.similarPanelWidthPx,
): SimilarPanelPlacement {
  const left = clampHorizontal(position.left, viewport.width, panelWidth);
  const maxTop = Math.max(MARGIN, viewport.height - MIN_VISIBLE_HEADER_HEIGHT - MARGIN);
  const top = Math.max(MARGIN, Math.min(position.top, maxTop));
  const maxHeight = Math.max(0, viewport.height - top - MARGIN);
  return { left, top, maxHeight };
}

function placementStyle(placement: SimilarPanelPlacement): Record<string, string> {
  return {
    position: 'fixed',
    left: `${placement.left}px`,
    top: `${placement.top}px`,
  };
}

interface MountedPanel {
  app: App;
  host: HTMLElement;
  remove(): void;
}

const modTranslatorCache = new Map<string, Promise<ModLineTranslator | undefined>>();

function loadCachedModLineTranslator(
  version: PoeVersion,
  locale: string,
): Promise<ModLineTranslator | undefined> {
  const key = `${version}|${locale}`;
  const cached = modTranslatorCache.get(key);
  if (cached) return cached;
  const task = loadModLineTranslator(loadExtensionJson, { version, locale }).catch(() => {
    if (modTranslatorCache.get(key) === task) modTranslatorCache.delete(key);
    return undefined;
  });
  modTranslatorCache.set(key, task);
  return task;
}

export function mountSimilarSearchPanelHost(input: {
  ctx: unknown;
  version: PoeVersion;
  session: SimilarSearchSession;
  loadModTranslator?: (
    version: PoeVersion,
    locale: string,
  ) => Promise<ModLineTranslator | undefined>;
  /** 詞綴翻譯載入或隨語系切換後通知（結果列的 Craft Plan 提示據此重繪） */
  onTranslatorChange?: () => void;
}): SimilarPanelHost {
  const { session, version } = input;
  const loadModTranslator = input.loadModTranslator ?? loadCachedModLineTranslator;
  const state = shallowRef<SimilarSessionState>(session.getState());
  const portal = shallowRef<HTMLElement | null>(null);
  const modTranslator = shallowRef<ModLineTranslator | undefined>(undefined);
  const displayLocale = getActiveDisplayLocaleRef();
  const viewport = shallowRef({ width: window.innerWidth, height: window.innerHeight });
  const scale = shallowRef(1);
  const sidebarPosition = shallowRef<SimilarSidebarPosition>('right');
  const layoutTick = shallowRef(0);
  /** 使用者手動拖曳後記錄的自由座標；為 null 時自動停靠於側邊欄外側上緣 */
  const dragPosition = shallowRef<FloatingPanelPosition | null>(null);
  const isDragging = shallowRef(false);

  const bumpLayout = () => {
    layoutTick.value += 1;
  };
  const scheduleLayoutSync = () => {
    bumpLayout();
    // 側邊欄收合／換邊事件監聽順序不固定，補一次 microtask 確保讀到最新 layoutStyle inset
    queueMicrotask(() => {
      if (!disposed) bumpLayout();
    });
  };
  const onResize = () => {
    viewport.value = { width: window.innerWidth, height: window.innerHeight };
  };
  window.addEventListener('resize', onResize);
  const stopWidthPreview = listenPoeEvent('poexd-sidebar-width-preview', scheduleLayoutSync);
  const stopCollapsedChanged = listenPoeEvent(
    'poexd-sidebar-collapsed-changed',
    scheduleLayoutSync,
  );
  const stopResizingChanged = listenPoeEvent('poexd-sidebar-resizing-changed', scheduleLayoutSync);

  let appearance: SimilarPanelAppearance = {};
  let mounted: MountedPanel | null = null;
  let disposed = false;
  let translatorToken = 0;
  let loadedLocale: string | undefined;
  let activeDragCleanup: (() => void) | null = null;

  const stopActiveDrag = () => {
    activeDragCleanup?.();
    activeDragCleanup = null;
    isDragging.value = false;
  };

  // 只在面板開啟時依目前顯示語系載入共用詞綴翻譯；未開啟前零開銷，切換語系即時更新
  const stopTranslatorWatch = watch(
    [() => state.value.open, displayLocale],
    ([open, locale]) => {
      if (!open) {
        stopActiveDrag();
        return;
      }
      if (loadedLocale === locale) return;
      const token = ++translatorToken;
      modTranslator.value = undefined;
      loadedLocale = undefined;
      void Promise.resolve(loadModTranslator(version, locale))
        .catch(() => undefined)
        .then((loaded) => {
          if (disposed || token !== translatorToken) return;
          loadedLocale = locale;
          modTranslator.value = loaded;
          input.onTranslatorChange?.();
        });
    },
    { immediate: true },
  );

  const applyAppearance = () => {
    scale.value = appearance.fontSizeScale ?? 1;
    if (appearance.sidebarPosition === 'left' || appearance.sidebarPosition === 'right') {
      sidebarPosition.value = appearance.sidebarPosition;
    }
    scheduleLayoutSync();
    if (!mounted) return;
    applyThemeToHost(
      mounted.host,
      appearance.theme ?? DEFAULT_THEME_ID,
      appearance.themeCustomOverrides as ThemeOverridesInput,
    );
    syncUiRuntimeTokens(mounted.host, {
      scale: scale.value,
      density: appearance.densityScale ?? 1,
    });
  };

  const computePlacement = (): SimilarPanelPlacement => {
    const panelWidth = LAYOUT_TOKENS.similarPanelWidthPx * scale.value;
    if (dragPosition.value) {
      return clampFloatingPosition(dragPosition.value, viewport.value, panelWidth);
    }
    return panelPosition(
      viewport.value,
      panelWidth,
      readSidebarViewportInsets(),
      sidebarPosition.value,
    );
  };

  const startDrag = (event: PointerEvent) => {
    if (event.button !== 0) return;
    stopActiveDrag();
    const origin = computePlacement();
    const startX = event.clientX;
    const startY = event.clientY;
    const pointerId = event.pointerId;
    let engaged = false;

    const onPointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (!engaged && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      if (!engaged) {
        engaged = true;
        isDragging.value = true;
      }
      const panelWidth = LAYOUT_TOKENS.similarPanelWidthPx * scale.value;
      const next = clampFloatingPosition(
        { left: origin.left + dx, top: origin.top + dy },
        viewport.value,
        panelWidth,
      );
      dragPosition.value = { left: next.left, top: next.top };
    };

    const finish = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== pointerId) return;
      stopActiveDrag();
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    activeDragCleanup = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };
  };

  const redock = () => {
    stopActiveDrag();
    dragPosition.value = null;
    bumpLayout();
  };

  const translateLine = computed<((line: string) => string | undefined) | undefined>(() => {
    const activeTranslator = modTranslator.value;
    return activeTranslator ? (line: string) => activeTranslator.translate(line) : undefined;
  });

  const craftStatText = (statId: string) => session.activeView()?.englishStatText(statId);

  const panelHandlers = {
    onUpdateDraft: (update: Parameters<SimilarSearchSession['updateDraft']>[0]) =>
      session.updateDraft(update),
    onResetDraft: () => session.resetDraft(),
    onStart: () => void session.start(),
    onSearchDeeper: () => void session.searchDeeper(),
    onStop: () => session.stop(),
    onActivate: (key: string) => void session.activate(key),
    onSetSortMode: (mode: Parameters<SimilarSearchSession['setSortMode']>[0]) =>
      void session.setSortMode(mode),
    onLocateResult: (id: string) => void session.locateResult(id),
    onBack: () => void session.backToMySearch(),
    onClose: () => void session.close(),
    onDragStart: startDrag,
    onRedock: redock,
  };

  const render = () => {
    const current = state.value;
    void layoutTick.value;
    if (!current.open) return null;
    const panelMaxHeight = LAYOUT_TOKENS.similarPanelMaxHeightPx * scale.value;
    const placement = computePlacement();
    return h(ConfigProvider, { teleportTo: portal.value ?? undefined, scrollBody: false }, () =>
      h('div', { style: placementStyle(placement) }, [
        h(SimilarSearchPanel, {
          state: current,
          maxHeight: Math.min(placement.maxHeight, panelMaxHeight),
          version,
          homeKey: HOME_BATCH_KEY,
          translateLine: translateLine.value,
          craftStatText,
          detached: dragPosition.value !== null,
          dragging: isDragging.value,
          sidebarPosition: sidebarPosition.value,
          ...panelHandlers,
        }),
      ]),
    );
  };

  const onMount = (container: HTMLElement, shadow: ShadowRoot, host: HTMLElement) => {
    appendShadowHostStyle(shadow, HOST_CSS);
    container.style.fontFamily = "'Microsoft JhengHei', '微軟正黑體', sans-serif";
    container.style.fontSize = 'var(--pxd-font-secondary)';
    container.style.color = 'var(--foreground)';
    const portalTarget = document.createElement('div');
    shadow.appendChild(portalTarget);
    portal.value = portalTarget;
    const app = createApp({ setup: () => render });
    app.mount(container);
    return { app, host };
  };

  const stopState = session.subscribe((next) => {
    state.value = next;
  });

  void mountPanel(input.ctx, onMount).then((panel) => {
    if (disposed) {
      panel?.remove();
      return;
    }
    mounted = panel;
    applyAppearance();
  });

  return {
    syncAppearance(next) {
      appearance = { ...appearance, ...next };
      applyAppearance();
    },
    translateLine(line) {
      return modTranslator.value?.translate(line);
    },
    dispose() {
      disposed = true;
      stopActiveDrag();
      window.removeEventListener('resize', onResize);
      stopWidthPreview();
      stopCollapsedChanged();
      stopResizingChanged();
      stopTranslatorWatch();
      stopState();
      mounted?.remove();
      mounted = null;
    },
  };
}

type OnMount = (
  container: HTMLElement,
  shadow: ShadowRoot,
  host: HTMLElement,
) => { app: App; host: HTMLElement };

async function mountPanel(ctx: unknown, onMount: OnMount): Promise<MountedPanel | null> {
  if (typeof document === 'undefined') return null;
  if (typeof createShadowRootUi === 'function' && ctx) {
    let app: App | null = null;
    const ui = await createShadowRootUi(ctx as Parameters<typeof createShadowRootUi>[0], {
      name: SIMILAR_PANEL_HOST_TAG,
      position: 'inline',
      anchor: 'body',
      onMount: (container, shadow, host) => {
        app = onMount(container, shadow, host).app;
      },
      onRemove: () => app?.unmount(),
    });
    ui.mount();
    return { app: app!, host: ui.shadowHost, remove: () => ui.remove() };
  }
  const host = document.createElement(SIMILAR_PANEL_HOST_TAG);
  const shadow = host.attachShadow({ mode: 'open' });
  const container = document.createElement('div');
  shadow.appendChild(container);
  document.body.appendChild(host);
  const { app } = onMount(container, shadow, host);
  return {
    app,
    host,
    remove: () => {
      app.unmount();
      host.remove();
    },
  };
}

/**
 * 官方結果數列快速篩選浮動面板與內嵌賣家帶的 Shadow DOM 掛載、主題同步、幾何定位與 DOM 錨定模組。
 */
import type { App } from 'vue';
import { applyThemeToHost, type ThemeOverridesInput } from '@/lib/theme/theme-runtime';
import { DEFAULT_THEME_ID } from '@/lib/theme/theme-contract';
import { syncUiRuntimeTokens } from '@/lib/tokens';
import type { SidebarViewportInsets } from '@/utils/sidebar-viewport-insets';
import { appendShadowHostStyle } from './shadow-host-style';

export const RESULT_BOARD_QUICK_FILTER_HOST_TAG = 'poexd-result-board-quick-filter';
export const RESULT_BOARD_SELLER_STRIP_HOST_TAG = 'poexd-result-board-seller-strip';

export interface ResultBoardQuickFilterAppearance {
  theme?: unknown;
  themeCustomOverrides?: unknown;
  fontSizeScale?: number;
  densityScale?: number;
}

export interface PopoverAnchorRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface PopoverPlacement {
  left: number;
  top: number;
  maxHeight: number;
}

export interface MountedOverlay {
  app: App;
  host: HTMLElement;
  remove(): void;
}

const GAP_PX = 6;
const MARGIN_PX = 8;
const MIN_POPOVER_HEIGHT_PX = 180;

export const FLOATING_HOST_CSS = `
  :host {
    display: block !important;
    position: fixed !important;
    top: 0 !important;
    left: 0 !important;
    width: 0 !important;
    height: 0 !important;
    overflow: visible !important;
    pointer-events: none !important;
    /* 高於側邊欄（2147483645）、低於全域 Toast（2147483647） */
    z-index: 2147483646 !important;
  }
`;

export const INLINE_STRIP_HOST_CSS = `
  :host {
    display: block !important;
    position: relative !important;
    width: 100% !important;
    margin: 6px 0 !important;
    box-sizing: border-box !important;
  }
  :host([hidden]) {
    display: none !important;
  }
`;

/** 計算浮動篩選面板貼齊觸發按鈕下緣右對齊的位置，並夾限於視窗與側邊欄安全區域內 */
export function computePopoverPlacement(
  anchorRect: PopoverAnchorRect,
  viewport: { width: number; height: number },
  panelWidth: number,
  sidebarInsets: SidebarViewportInsets = { left: 0, right: 0 },
): PopoverPlacement {
  const minLeft = sidebarInsets.left + MARGIN_PX;
  const maxRight = Math.max(minLeft + panelWidth, viewport.width - sidebarInsets.right - MARGIN_PX);
  const preferredLeft = anchorRect.right - panelWidth;
  const left = Math.max(minLeft, Math.min(preferredLeft, maxRight - panelWidth));
  const maxTop = Math.max(MARGIN_PX, viewport.height - MIN_POPOVER_HEIGHT_PX - MARGIN_PX);
  const top = Math.max(MARGIN_PX, Math.min(anchorRect.bottom + GAP_PX, maxTop));
  const maxHeight = Math.max(MIN_POPOVER_HEIGHT_PX, viewport.height - top - MARGIN_PX);
  return { left, top, maxHeight };
}

/** 讀取觸發按鈕的視窗座標，未排版時回退至視窗右上角安全位置 */
export function readAnchorRectFromElement(
  el: HTMLElement | null | undefined,
  viewportWidth: number,
): PopoverAnchorRect {
  if (el) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0 || rect.bottom > 0 || rect.right > 0) {
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    }
  }
  return {
    left: viewportWidth - 200,
    right: viewportWidth - 16,
    top: 48,
    bottom: 80,
  };
}

/** 將 PoeXD 主題與 Scale／Density token 同步套用至指定 Shadow Host */
export function applyOverlayAppearance(
  hostEl: HTMLElement | undefined,
  appearance: ResultBoardQuickFilterAppearance,
  scale: number,
): void {
  if (!hostEl) return;
  applyThemeToHost(
    hostEl,
    appearance.theme ?? DEFAULT_THEME_ID,
    appearance.themeCustomOverrides as ThemeOverridesInput,
  );
  syncUiRuntimeTokens(hostEl, {
    scale,
    density: appearance.densityScale ?? 1,
  });
}

/** 確保內嵌賣家帶依正常文件流緊接於 `.poexd-board-sync-banner`（或 `.row.row-total`）之後、`.resultset` 上方 */
export function syncInlineStripHostAnchor(
  doc: Document,
  hostEl: HTMLElement | undefined,
  visible: boolean,
): void {
  if (!hostEl) return;
  hostEl.hidden = !visible;
  if (!visible) return;
  const banner = doc.querySelector('.poexd-board-sync-banner');
  const rowTotal = doc.querySelector('.row.row-total');
  const resultset = doc.querySelector('.resultset');
  const anchor = banner ?? rowTotal;
  if (anchor?.parentNode) {
    if (hostEl.previousElementSibling !== anchor) anchor.after(hostEl);
    return;
  }
  if (resultset?.parentNode && hostEl.nextElementSibling !== resultset) {
    resultset.before(hostEl);
  }
}

export function initializeOverlayContainer(
  container: HTMLElement,
  shadow: ShadowRoot,
  css: string,
): void {
  appendShadowHostStyle(shadow, css);
  container.style.fontFamily = "'Microsoft JhengHei', '微軟正黑體', sans-serif";
  container.style.fontSize = 'var(--pxd-font-secondary)';
  container.style.color = 'var(--foreground)';
}

export type OverlayMountHandler = (
  container: HTMLElement,
  shadow: ShadowRoot,
  host: HTMLElement,
) => { app: App; host: HTMLElement };

export async function mountShadowOverlay(
  ctx: unknown,
  doc: Document,
  tagName: string,
  onMount: OverlayMountHandler,
): Promise<MountedOverlay | null> {
  if (!doc?.body) return null;
  if (typeof createShadowRootUi === 'function' && ctx) {
    let app: App | null = null;
    const ui = await createShadowRootUi(ctx as Parameters<typeof createShadowRootUi>[0], {
      name: tagName,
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
  const host = doc.createElement(tagName);
  const shadow = host.attachShadow({ mode: 'open' });
  const container = doc.createElement('div');
  shadow.appendChild(container);
  doc.body.appendChild(host);
  const { app } = onMount(container, shadow, host);
  return {
    app,
    host,
    remove() {
      app.unmount();
      host.remove();
    },
  };
}

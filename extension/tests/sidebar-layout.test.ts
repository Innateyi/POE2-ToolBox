// @vitest-environment happy-dom
import { TRADE_ROOT_SELECTOR } from '@/utils/trade-page-dom';
import { readFileSync } from 'node:fs';
import { createApp, defineComponent, h, ref } from 'vue';
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { createUiRuntimeTokenValues } from '@/lib/tokens';
import { useSidebarGeometry } from '@/components/sidebar/composables/useSidebarGeometry';
import {
  mountSidebarLayout,
  reserveSidebarPageLayout,
} from '@/entrypoints/content/logic/sidebar-layout';
import { initToastHost } from '@/entrypoints/content/logic/toast-host';
import { injectCustomStyles } from '@/entrypoints/content/logic/injected-controls';
import { dispatchPoeEvent } from '@/utils/event-contracts';
import { readSidebarViewportInsets } from '@/utils/sidebar-viewport-insets';

const layoutSource = readFileSync('entrypoints/content/logic/sidebar-layout.ts', 'utf8').replace(
  /\r\n/g,
  '\n',
);

const sidebarSource = readFileSync('components/Sidebar.vue', 'utf8').replace(/\r\n/g, '\n');
const collapseAnimationSource = readFileSync(
  'components/sidebar/composables/useSidebarCollapseAnimation.ts',
  'utf8',
).replace(/\r\n/g, '\n');
const sidebarGeometrySource = readFileSync(
  'components/sidebar/composables/useSidebarGeometry.ts',
  'utf8',
).replace(/\r\n/g, '\n');

describe('Sidebar page layout', () => {
  it('snaps the official page layout immediately without width transition while preserving sidebar GPU slide animation', () => {
    // 官網 .content 不做逐幀 width 過場動畫，避免上萬 DOM 節點重繪掉幀；僅側邊欄本體保留 transform 滑動動畫
    expect(layoutSource).toContain('transition: none !important;');
    expect(layoutSource).not.toContain('transition: width');
    expect(collapseAnimationSource).toContain('duration: SIDEBAR_LAYOUT_TRANSITION_MS,');
    expect(collapseAnimationSource).toContain('easing: SIDEBAR_LAYOUT_TRANSITION_EASING,');
    expect(layoutSource).toContain(
      "const pageMarginLeft = position === 'left' && reserves ? width : 0;",
    );
    expect(layoutSource).toContain('margin-left: ${pageMarginLeft}px !important;');
  });

  it('decouples sidebar width from fontSizeScale and listens to live width preview', () => {
    expect(layoutSource).not.toContain('sidebarWidth * initialPreferences.fontSizeScale');
    expect(layoutSource).not.toContain('sidebarWidth * snapshot.fontSizeScale');
    expect(layoutSource).toContain("listenPoeEvent('poexd-sidebar-width-preview'");
  });

  it('establishes UI typography and foreground baseline on shadow uiContainer for appRoot and portalRoot inheritance', () => {
    expect(layoutSource).toContain(
      "container.style.fontFamily = \"'Microsoft JhengHei', '微軟正黑體', sans-serif\"",
    );
    expect(layoutSource).toContain("container.style.color = 'var(--foreground)';");
    expect(layoutSource).toContain("container.style.fontSize = 'var(--pxd-font-secondary)';");
    expect(layoutSource).not.toMatch(/wrapper\.style[\s\S]*?fontFamily/);
    expect(layoutSource).toContain('syncUiRuntimeTokens(wrapper,');
    expect(layoutSource).toContain('syncUiScalingVariables(initialPreferences);');
    expect(layoutSource).toContain('syncUiScalingVariables(snapshot);');
  });

  it('preserves currentDensity on partial updates such as live width preview without resetting to 1', () => {
    expect(layoutSource).toContain('let currentDensity = initialPreferences.densityScale ?? 1;');
    expect(layoutSource).toContain('if (prefs.densityScale !== undefined) {');
    expect(layoutSource).toContain('currentDensity = prefs.densityScale;');
    expect(layoutSource).toContain('density: currentDensity,');
    expect(layoutSource).not.toContain('density: prefs.densityScale ?? 1');
  });

  it('delegates modal scroll lock to ConfigProvider and does not manipulate body overflow or scroll position', () => {
    expect(layoutSource).toContain("listenPoeEvent('poexd-modal-active-changed'");
    expect(layoutSource).not.toContain('document.body.style.overflow');
    expect(layoutSource).not.toContain('document.documentElement.style.overflow');
    expect(layoutSource).not.toContain('savedScrollY');
    expect(layoutSource).not.toContain('window.scrollTo');
    expect(layoutSource).not.toContain('setTimeout');
  });

  it('establishes shadowHost CSS layout contract overriding WXT reset, and drives dynamic geometry via private custom properties bridge', () => {
    expect(layoutSource).toContain("const POEXD_HOST_Z_INDEX = '2147483645';");

    // 1. Host CSS in createShadowRootUi overrides WXT reset with !important
    expect(layoutSource).toContain('display: block !important;');
    expect(layoutSource).toContain('position: fixed !important;');
    expect(layoutSource).toContain('overflow: visible !important;');
    expect(layoutSource).toContain('z-index: ${POEXD_HOST_Z_INDEX} !important;');
    expect(layoutSource).toContain('top: var(--poexd-host-top, 0px) !important;');
    expect(layoutSource).toContain('left: var(--poexd-host-left, auto) !important;');
    expect(layoutSource).toContain('right: var(--poexd-host-right, auto) !important;');
    expect(layoutSource).toContain('width: var(--poexd-host-width, 380px) !important;');
    expect(layoutSource).toContain('height: var(--poexd-host-height, 100%) !important;');
    expect(layoutSource).toContain(
      'pointer-events: var(--poexd-host-pointer-events, auto) !important;',
    );

    // 2. No ordinary inline geometry properties assigned on wrapper.style
    expect(layoutSource).not.toMatch(/wrapper\.style\.width\s*=/);
    expect(layoutSource).not.toMatch(/wrapper\.style\.height\s*=/);
    expect(layoutSource).not.toMatch(/wrapper\.style\.top\s*=/);
    expect(layoutSource).not.toMatch(/wrapper\.style\.zIndex\s*=/);
    expect(layoutSource).not.toMatch(/wrapper\.style\[currentPosition\]\s*=/);

    // 3. Dynamic geometry updated exclusively via private custom properties
    expect(layoutSource).toContain("wrapper.style.setProperty('--poexd-host-width',");
    expect(layoutSource).toContain("wrapper.style.setProperty('--poexd-host-height',");
    expect(layoutSource).toContain("wrapper.style.setProperty('--poexd-host-top',");
    expect(layoutSource).toContain("wrapper.style.setProperty('--poexd-host-left',");
    expect(layoutSource).toContain("wrapper.style.setProperty('--poexd-host-right',");
    expect(layoutSource).toContain("wrapper.style.setProperty('--poexd-host-pointer-events',");

    // 4. appRoot & portalRoot stacking contexts preserved
    expect(layoutSource).toContain("appRoot.style.position = 'relative';");
    expect(layoutSource).toContain("appRoot.style.zIndex = '0';");
    expect(layoutSource).toContain("portalRoot.style.position = 'relative';");
    expect(layoutSource).toContain("portalRoot.style.zIndex = '1';");
    expect(layoutSource).toContain("portalRoot.style.pointerEvents = 'auto';");
  });
});

describe('Sidebar pin toggle', () => {
  it('only swaps its icon, without the pressed background or a colour change', () => {
    const start = sidebarSource.lastIndexOf(
      '<Button',
      sidebarSource.indexOf('data-sidebar-action="pin"'),
    );
    const pinButton = sidebarSource.slice(start, sidebarSource.indexOf('</Button>', start));
    // ghost 按鈕在 aria-pressed=true 時會填滿主色背景，開關狀態只靠圖示表達
    expect(pinButton).not.toContain('aria-pressed');
    expect(pinButton).not.toContain('text-primary');
    expect(pinButton).toContain('<Pin v-if="sidebarPinned" />');
    expect(pinButton).toContain('<PinOff v-else />');
  });
});

describe('Sidebar Width and UI Scale Decoupling Runtime Regression', () => {
  it('1. keeps sidebarWidth=380 independent of scale (0.85, 1.0, 1.2 -> 380px)', () => {
    const tokens85 = createUiRuntimeTokenValues({ scale: 0.85, sidebarWidth: 380 });
    const tokens100 = createUiRuntimeTokenValues({ scale: 1.0, sidebarWidth: 380 });
    const tokens120 = createUiRuntimeTokenValues({ scale: 1.2, sidebarWidth: 380 });

    expect(tokens85['--pxd-sidebar-width']).toBe('380px');
    expect(tokens100['--pxd-sidebar-width']).toBe('380px');
    expect(tokens120['--pxd-sidebar-width']).toBe('380px');
  });

  it('2. scales navigation controls, rail width, and collapsed geometry when Scale changes', () => {
    const tokens85 = createUiRuntimeTokenValues({ scale: 0.85, sidebarWidth: 380 });
    const tokens100 = createUiRuntimeTokenValues({ scale: 1.0, sidebarWidth: 380 });
    const tokens120 = createUiRuntimeTokenValues({ scale: 1.2, sidebarWidth: 380 });

    // Navigation control size changes (icon-lg button height)
    expect(tokens85['--control-height-lg']).toBe('34px');
    expect(tokens100['--control-height-lg']).toBe('40px');
    expect(tokens120['--control-height-lg']).toBe('48px');

    // Navigation rail width changes
    expect(tokens85['--pxd-sidebar-nav-width']).toBe('43px');
    expect(tokens100['--pxd-sidebar-nav-width']).toBe('50px');
    expect(tokens120['--pxd-sidebar-nav-width']).toBe('60px');

    // Collapsed control geometry changes
    expect(tokens85['--pxd-sidebar-collapsed-width']).toBe('54px');
    expect(tokens100['--pxd-sidebar-collapsed-width']).toBe('64px');
    expect(tokens120['--pxd-sidebar-collapsed-width']).toBe('77px');
    expect(tokens85['--control-height-default']).toBe('27px');
    expect(tokens100['--control-height-default']).toBe('32px');
    expect(tokens120['--control-height-default']).toBe('38px');
  });

  it('3. custom resize directly uses visual width 500px, persisting 500 and staying 500px across scale changes', () => {
    // Contract check: Sidebar resize does not divide by scale
    expect(sidebarGeometrySource).not.toContain('calcBaselineSidebarWidth');
    expect(sidebarGeometrySource).toContain('sidebarWidth.value = visualWidth');
    expect(sidebarGeometrySource).toContain('sidebarWidth: sidebarWidth.value');

    // Runtime token check: 500px width remains 500px across scale changes
    const tokens85 = createUiRuntimeTokenValues({ scale: 0.85, sidebarWidth: 500 });
    const tokens100 = createUiRuntimeTokenValues({ scale: 1.0, sidebarWidth: 500 });
    const tokens120 = createUiRuntimeTokenValues({ scale: 1.2, sidebarWidth: 500 });

    expect(tokens85['--pxd-sidebar-width']).toBe('500px');
    expect(tokens100['--pxd-sidebar-width']).toBe('500px');
    expect(tokens120['--pxd-sidebar-width']).toBe('500px');
  });
});

describe('UI Namespace & Prefix Ownership Contract', () => {
  it('enforces pxd- prefix for PoeXD internal Shadow UI presentation wrapper and eliminates dead attributes', () => {
    expect(sidebarSource).toContain('pxd-sidebar-wrapper');
    expect(sidebarSource).not.toContain('poe-sidebar-wrapper');
    expect(sidebarSource).not.toContain('data-poexd-density');
  });

  it('guards PoeXD Shadow UI components against introducing extension-owned poe-* UI classes', () => {
    const componentFiles = [
      'components/Sidebar.vue',
      'components/sidebar/BookmarkPane.vue',
      'components/sidebar/FilterPane.vue',
      'components/sidebar/HistoryPane.vue',
      'components/sidebar/SettingsPane.vue',
      'components/sidebar/ModItem.vue',
    ];

    const forbiddenPoeUiClassRegex = /\bclass=(["'])[^"']*\bpoe-(?!1\b|2\b)[a-z0-9_-]+[^"']*\1/g;

    for (const relPath of componentFiles) {
      const content = readFileSync(relPath, 'utf8');
      const matches = content.match(forbiddenPoeUiClassRegex);
      expect(matches, `Found forbidden poe-* UI class in ${relPath}`).toBeNull();
      expect(content).not.toContain('poe-sidebar-wrapper');
      expect(content).not.toContain('poe-scrollbar');
    }
  });
});

describe('mountSidebarLayout transient width preview & live layout synchronization', () => {
  let layoutCleanups: (() => void)[] = [];

  beforeEach(() => {
    (globalThis as any).chrome = {
      storage: {
        local: {
          get: vi.fn(async () => ({ isCollapsed: false })),
          set: vi.fn(async () => {}),
        },
      },
    };
    (globalThis as any).createShadowRootUi = vi.fn(async (ctx: any, options: any) => {
      return ctx.createShadowRootUi(options);
    });
  });

  afterEach(() => {
    layoutCleanups.forEach((cleanup) => cleanup());
    layoutCleanups = [];
    document.getElementById('poexd-layout-style')?.remove();
    document.body.innerHTML = '';
  });

  const createMockCtx = () => {
    const shadowHost = document.createElement('div');
    const uiContainer = document.createElement('div');
    shadowHost.appendChild(uiContainer);
    return {
      shadowHost,
      uiContainer,
      createShadowRootUi: vi.fn(({ onRemove }: any) => ({
        shadowHost,
        uiContainer,
        mount: () => {
          document.body.appendChild(shadowHost);
        },
        remove: () => {
          onRemove?.();
          shadowHost.remove();
        },
      })),
    };
  };

  const createMockPreferences = (overrides: any = {}) => {
    const current = {
      sidebarPosition: 'left',
      sidebarWidth: 420,
      theme: 'default',
      fontSizeScale: 1,
      densityScale: 1,
      ...overrides,
    };
    return {
      read: () => current,
      getSnapshot: () => current,
      subscribe: vi.fn(() => () => {}),
      update: vi.fn(async () => {}),
    } as any;
  };

  it('reserves the page layout before the sidebar mounts so the page does not shift after results show', async () => {
    const prefs = createMockPreferences({ sidebarPosition: 'right', sidebarWidth: 400 });

    const remove = await reserveSidebarPageLayout('poe1', prefs);

    const layoutStyle = document.getElementById('poexd-layout-style') as HTMLStyleElement;
    const reserved = layoutStyle.textContent;
    expect(reserved).toContain('width: calc(100% - 400px) !important;');
    expect(reserved).toContain('margin-right: 400px !important;');
    expect(reserved).toContain('transition: none !important;');

    // 掛載沿用同一個樣式元素，版面數值不變
    const stop = await mountSidebarLayout(createMockCtx(), 'poe1', prefs);
    if (stop) layoutCleanups.push(stop);
    expect(document.querySelectorAll('#poexd-layout-style')).toHaveLength(1);
    expect(layoutStyle.textContent).toContain('width: calc(100% - 400px) !important;');
    expect(layoutStyle.textContent).toContain('margin-right: 400px !important;');

    remove();
    expect(document.getElementById('poexd-layout-style')).toBeNull();
  });

  it('reserves no space when the sidebar was left collapsed', async () => {
    (globalThis as any).chrome.storage.local.get = vi.fn(async () => ({ isCollapsed_poe1: true }));
    const remove = await reserveSidebarPageLayout('poe1', createMockPreferences());

    const layoutStyle = document.getElementById('poexd-layout-style') as HTMLStyleElement;
    expect(layoutStyle.textContent).toContain('width: 100% !important;');
    expect(layoutStyle.textContent).toContain('margin-left: 0px !important;');
    remove();
  });

  it('reserves no space for an expanded sidebar that is not pinned, so it floats over the page', async () => {
    const prefs = createMockPreferences({ sidebarPinned: false });
    const remove = await reserveSidebarPageLayout('poe1', prefs);

    const layoutStyle = document.getElementById('poexd-layout-style') as HTMLStyleElement;
    expect(layoutStyle.textContent).toContain('width: 100% !important;');
    expect(layoutStyle.textContent).toContain('margin-left: 0px !important;');
    remove();
  });

  it('pushes the page only while the sidebar is pinned and follows the preference live', async () => {
    const prefs = createMockPreferences({ sidebarPinned: false, sidebarWidth: 420 });
    const stop = await mountSidebarLayout(createMockCtx(), 'poe1', prefs);
    if (stop) layoutCleanups.push(stop);

    const layoutStyle = document.getElementById('poexd-layout-style') as HTMLStyleElement;
    expect(layoutStyle.textContent).toContain('width: 100% !important;');
    expect(readSidebarViewportInsets()).toEqual({ left: 0, right: 0 });

    const onSnapshot = prefs.subscribe.mock.calls[0][0];
    onSnapshot({ ...prefs.read(), sidebarPinned: true });
    expect(layoutStyle.textContent).toContain('width: calc(100% - 420px) !important;');
    expect(layoutStyle.textContent).toContain('margin-left: 420px !important;');
  });

  it('always pushes the page on the LiveSearch Primary Page, whose sidebar is the console', async () => {
    const prefs = createMockPreferences({ sidebarPinned: false, sidebarWidth: 420 });
    const stop = await mountSidebarLayout(createMockCtx(), 'poe1', prefs, () => false, {
      pageRole: 'live-search-primary',
    });
    if (stop) layoutCleanups.push(stop);

    const layoutStyle = document.getElementById('poexd-layout-style') as HTMLStyleElement;
    expect(layoutStyle.textContent).toContain('margin-left: 420px !important;');
  });

  it('does not overwrite mounted layout style if reserveSidebarPageLayout resolves after mountSidebarLayout', async () => {
    let resolveReserveStorage!: (val: Record<string, unknown>) => void;
    let callCount = 0;
    (globalThis as any).chrome.storage.local.get = vi.fn(() => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise((resolve) => {
          resolveReserveStorage = resolve;
        });
      }
      return Promise.resolve({ isCollapsed_poe1: false });
    });

    const prefs = createMockPreferences({ sidebarPosition: 'left', sidebarWidth: 420 });
    const reservePromise = reserveSidebarPageLayout('poe1', prefs);

    const stop = await mountSidebarLayout(createMockCtx(), 'poe1', prefs);
    if (stop) layoutCleanups.push(stop);

    const layoutStyle = document.getElementById('poexd-layout-style') as HTMLStyleElement;
    expect(layoutStyle.textContent).toContain('width: calc(100% - 420px) !important;');
    expect(layoutStyle.textContent).toContain('margin-left: 420px !important;');
    expect(layoutStyle.textContent).toContain('transition: none !important;');

    // 較晚完成的 reserveSidebarPageLayout 不應把已掛載的版面寬度洗回 collapsed 狀態
    resolveReserveStorage({ isCollapsed_poe1: true });
    await reservePromise;

    expect(layoutStyle.textContent).toContain('width: calc(100% - 420px) !important;');
    expect(layoutStyle.textContent).toContain('margin-left: 420px !important;');
    expect(layoutStyle.textContent).toContain('transition: none !important;');
  });

  it('updates PoE .content width and margin-left in real time upon poexd-sidebar-width-preview for left sidebar (420 -> 500)', async () => {
    const mockCtx = createMockCtx();
    const prefs = createMockPreferences({ sidebarPosition: 'left', sidebarWidth: 420 });

    const stop = await mountSidebarLayout(mockCtx, 'poe1', prefs);
    if (stop) layoutCleanups.push(stop);

    const layoutStyle = document.getElementById('poexd-layout-style') as HTMLStyleElement;
    expect(layoutStyle).not.toBeNull();

    // Baseline layout for left sidebar at 420px
    expect(layoutStyle.textContent).toContain('--poexd-toast-inset-left: 420px;');
    expect(layoutStyle.textContent).toContain('--poexd-toast-inset-right: 0px;');
    expect(layoutStyle.textContent).toContain('width: calc(100% - 420px) !important;');
    expect(layoutStyle.textContent).toContain('margin-left: 420px !important;');
    expect(layoutStyle.textContent).toContain('margin-right: 0px !important;');
    expect(mockCtx.shadowHost.style.getPropertyValue('--poexd-host-width')).toBe('420px');
    expect(mockCtx.shadowHost.style.getPropertyValue('--poexd-host-height')).toBe('100%');

    // Transient preview event triggers real-time contract update to 500px
    dispatchPoeEvent('poexd-sidebar-width-preview', 500);

    expect(layoutStyle.textContent).toContain('--poexd-toast-inset-left: 500px;');
    expect(layoutStyle.textContent).toContain('--poexd-toast-inset-right: 0px;');
    expect(layoutStyle.textContent).toContain('width: calc(100% - 500px) !important;');
    expect(layoutStyle.textContent).toContain('margin-left: 500px !important;');
    expect(layoutStyle.textContent).toContain('margin-right: 0px !important;');
    expect(mockCtx.shadowHost.style.getPropertyValue('--poexd-host-width')).toBe('500px');
  });

  it('updates PoE .content margin-right in real time upon poexd-sidebar-width-preview for right sidebar (420 -> 500)', async () => {
    const mockCtx = createMockCtx();
    const prefs = createMockPreferences({ sidebarPosition: 'right', sidebarWidth: 420 });

    const stop = await mountSidebarLayout(mockCtx, 'poe1', prefs);
    if (stop) layoutCleanups.push(stop);

    const layoutStyle = document.getElementById('poexd-layout-style') as HTMLStyleElement;
    expect(layoutStyle).not.toBeNull();

    // Baseline layout for right sidebar at 420px
    expect(layoutStyle.textContent).toContain('--poexd-toast-inset-left: 0px;');
    expect(layoutStyle.textContent).toContain('--poexd-toast-inset-right: 420px;');
    expect(layoutStyle.textContent).toContain('width: calc(100% - 420px) !important;');
    expect(layoutStyle.textContent).toContain('margin-left: 0px !important;');
    expect(layoutStyle.textContent).toContain('margin-right: 420px !important;');
    expect(mockCtx.shadowHost.style.getPropertyValue('--poexd-host-width')).toBe('420px');

    // Transient preview event triggers real-time contract update to 500px on right margin
    dispatchPoeEvent('poexd-sidebar-width-preview', 500);

    expect(layoutStyle.textContent).toContain('--poexd-toast-inset-left: 0px;');
    expect(layoutStyle.textContent).toContain('--poexd-toast-inset-right: 500px;');
    expect(layoutStyle.textContent).toContain('width: calc(100% - 500px) !important;');
    expect(layoutStyle.textContent).toContain('margin-left: 0px !important;');
    expect(layoutStyle.textContent).toContain('margin-right: 500px !important;');
    expect(mockCtx.shadowHost.style.getPropertyValue('--poexd-host-width')).toBe('500px');
  });

  it('confirms SettingsPane.vue does NOT listen to poexd-sidebar-width-preview and has no numeric width input', () => {
    const settingsSource = readFileSync('components/sidebar/SettingsPane.vue', 'utf8');
    expect(settingsSource).not.toContain("listenPoeEvent('poexd-sidebar-width-preview'");
    expect(settingsSource).not.toContain('poexd-sidebar-width-preview');
    expect(settingsSource).not.toContain('v-model:model-value="customWidth"');
  });

  it('syncs shadow host --poexd-host-top from collapsedTabTop preference and live preview events', async () => {
    (globalThis as any).chrome.storage.local.get = vi.fn(async () => ({ isCollapsed_poe1: true }));
    const mockCtx = createMockCtx();
    const prefs = createMockPreferences({ collapsedTabTop: 240 });

    const stop = await mountSidebarLayout(mockCtx, 'poe1', prefs);
    if (stop) layoutCleanups.push(stop);

    expect(mockCtx.shadowHost.style.getPropertyValue('--poexd-host-top')).toBe(
      'clamp(0px, 240px, calc(100vh - var(--control-height-default)))',
    );

    dispatchPoeEvent('poexd-sidebar-collapsed-top-preview', 360);
    expect(mockCtx.shadowHost.style.getPropertyValue('--poexd-host-top')).toBe(
      'clamp(0px, 360px, calc(100vh - var(--control-height-default)))',
    );
  });

  it('updates .content inline without rewriting #poexd-layout-style or mutating :root during live drag, and defers --pxd-sidebar-width until resize end', async () => {
    const contentEl = document.createElement('div');
    contentEl.className = 'content';
    const toastHost = document.createElement('poexd-toast-container');
    document.body.appendChild(contentEl);
    document.body.appendChild(toastHost);

    const mockCtx = createMockCtx();
    const prefs = createMockPreferences({ sidebarPosition: 'left', sidebarWidth: 420 });

    const stop = await mountSidebarLayout(mockCtx, 'poe1', prefs);
    if (stop) layoutCleanups.push(stop);

    const layoutStyle = document.getElementById('poexd-layout-style') as HTMLStyleElement;
    expect(layoutStyle).not.toBeNull();
    expect(layoutStyle.textContent).not.toContain(':root');
    expect(contentEl.style.getPropertyValue('width')).toBe('calc(100% - 420px)');
    expect(contentEl.style.getPropertyValue('margin-left')).toBe('420px');
    expect(toastHost.style.getPropertyValue('--poexd-toast-inset-left')).toBe('420px');
    expect(readSidebarViewportInsets()).toEqual({ left: 420, right: 0 });
    expect(mockCtx.shadowHost.style.getPropertyValue('--pxd-sidebar-width')).toBe('420px');

    const baselineStyleText = layoutStyle.textContent;

    // 拖曳期間：直接改 .content inline 與 --poexd-host-width，不重寫 <style>，也暫緩重算整包 Shadow DOM 變數
    dispatchPoeEvent('poexd-sidebar-resizing-changed', true);
    dispatchPoeEvent('poexd-sidebar-width-preview', 540);

    expect(layoutStyle.textContent).toBe(baselineStyleText);
    expect(contentEl.style.getPropertyValue('transition')).toBe('none');
    expect(contentEl.style.getPropertyValue('width')).toBe('calc(100% - 540px)');
    expect(contentEl.style.getPropertyValue('margin-left')).toBe('540px');
    expect(toastHost.style.getPropertyValue('--poexd-toast-inset-left')).toBe('540px');
    expect(readSidebarViewportInsets()).toEqual({ left: 540, right: 0 });
    expect(mockCtx.shadowHost.style.getPropertyValue('--poexd-host-width')).toBe('540px');
    expect(mockCtx.shadowHost.style.getPropertyValue('--pxd-sidebar-width')).toBe('420px');

    // 拖曳結束後補齊 --pxd-sidebar-width，.content 維持 transition: none
    dispatchPoeEvent('poexd-sidebar-resizing-changed', false);
    expect(mockCtx.shadowHost.style.getPropertyValue('--pxd-sidebar-width')).toBe('540px');
    expect(contentEl.style.getPropertyValue('transition')).toBe('none');
    // 拖曳結束才同步 <style> 當備援：官方重建 .content 讓 inline 消失時不會套到預留版面的過期寬度
    expect(layoutStyle.textContent).toContain('width: calc(100% - 540px) !important;');
    expect(layoutStyle.textContent).toContain('margin-left: 540px !important;');

    // 同值事件不重寫 <style>（改 <style> 文字會觸發整份官方文件樣式重算）
    const styleTextNode = layoutStyle.firstChild;
    dispatchPoeEvent('poexd-sidebar-collapsed-changed', false);
    expect(layoutStyle.firstChild).toBe(styleTextNode);
  });

  it('syncs poexd-toast-container insets cleanly whether initToastHost mounts before reserveSidebarPageLayout or after mountSidebarLayout', async () => {
    // 情境 A：initToastHost 早於 reserveSidebarPageLayout（實際啟動順序），不得把 inline 鎖死在 0px
    const cleanupEarlyToast = initToastHost();
    layoutCleanups.push(cleanupEarlyToast);

    const earlyToastHost = document.querySelector<HTMLElement>('poexd-toast-container')!;
    expect(earlyToastHost).not.toBeNull();
    expect(earlyToastHost.style.getPropertyValue('--poexd-toast-inset-left')).toBe('');

    const prefs = createMockPreferences({ sidebarPosition: 'left', sidebarWidth: 420 });
    const removeReserve = await reserveSidebarPageLayout('poe1', prefs);
    expect(earlyToastHost.style.getPropertyValue('--poexd-toast-inset-left')).toBe('420px');
    expect(earlyToastHost.style.getPropertyValue('--poexd-toast-inset-right')).toBe('0px');

    // 無 .content fallback 分支下 mountSidebarLayout 與 width preview 也會同步更新 toastHost
    const stop = await mountSidebarLayout(createMockCtx(), 'poe1', prefs);
    if (stop) layoutCleanups.push(stop);
    dispatchPoeEvent('poexd-sidebar-width-preview', 510);
    expect(earlyToastHost.style.getPropertyValue('--poexd-toast-inset-left')).toBe('510px');

    cleanupEarlyToast();

    // 情境 B：initToastHost 晚於 mountSidebarLayout 才掛載時，立刻繼承最新記錄的 inset
    const cleanupLateToast = initToastHost();
    layoutCleanups.push(cleanupLateToast);
    const lateToastHost = document.querySelector<HTMLElement>('poexd-toast-container')!;
    expect(lateToastHost.style.getPropertyValue('--poexd-toast-inset-left')).toBe('510px');
    expect(lateToastHost.style.getPropertyValue('--poexd-toast-inset-right')).toBe('0px');

    removeReserve();
  });

  it('mountSidebarLayout disposer unsubscribes preferences, removes all 5 PoE event listeners, and detaches Shadow DOM UI idempotently', async () => {
    const mockCtx = createMockCtx();
    const removeSpy = vi.fn();
    mockCtx.createShadowRootUi.mockImplementationOnce(({ onRemove }: any) => ({
      shadowHost: mockCtx.shadowHost,
      uiContainer: mockCtx.uiContainer,
      mount: () => {
        document.body.appendChild(mockCtx.shadowHost);
      },
      remove: () => {
        removeSpy();
        onRemove?.();
        mockCtx.shadowHost.remove();
      },
    }));

    const stopPrefSpy = vi.fn();
    const prefs = createMockPreferences({ sidebarPosition: 'left', sidebarWidth: 420 });
    prefs.subscribe = vi.fn(() => stopPrefSpy);

    const stop = await mountSidebarLayout(mockCtx, 'poe1', prefs);
    expect(document.body.contains(mockCtx.shadowHost)).toBe(true);

    stop?.();
    // Idempotent second invocation
    stop?.();

    expect(stopPrefSpy).toHaveBeenCalledTimes(1);
    expect(removeSpy).toHaveBeenCalledTimes(1);
    expect(document.body.contains(mockCtx.shadowHost)).toBe(false);

    // After cleanup, none of the 5 PoE events should mutate host or layout styles
    const widthBefore = mockCtx.shadowHost.style.getPropertyValue('--poexd-host-width');
    const topBefore = mockCtx.shadowHost.style.getPropertyValue('--poexd-host-top');
    const pointerBefore = mockCtx.shadowHost.style.getPropertyValue('--poexd-host-pointer-events');

    dispatchPoeEvent('poexd-sidebar-collapsed-changed', true);
    dispatchPoeEvent('poexd-sidebar-collapsed-top-preview', 250);
    dispatchPoeEvent('poexd-sidebar-resizing-changed', true);
    dispatchPoeEvent('poexd-sidebar-width-preview', 600);
    dispatchPoeEvent('poexd-modal-active-changed', true);

    expect(mockCtx.shadowHost.style.getPropertyValue('--poexd-host-width')).toBe(widthBefore);
    expect(mockCtx.shadowHost.style.getPropertyValue('--poexd-host-top')).toBe(topBefore);
    expect(mockCtx.shadowHost.style.getPropertyValue('--poexd-host-pointer-events')).toBe(
      pointerBefore,
    );
  });
});

describe('useSidebarGeometry drag token deferral', () => {
  it('keeps runtimeTokens --pxd-sidebar-width stable during active drag and syncs it on mouseup', async () => {
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(16);
      return 1;
    });
    const updatePref = vi.fn(async () => ({ ok: true }));
    const host = document.createElement('div');
    let geometry!: ReturnType<typeof useSidebarGeometry>;
    const app = createApp(
      defineComponent({
        setup() {
          geometry = useSidebarGeometry({
            isCollapsed: ref(false),
            sidebarPosition: ref<'left' | 'right'>('left'),
            sidebarWidth: ref(420),
            fontSizeScale: ref(1),
            previewFontSizeScale: ref<number | null>(null),
            densityScale: ref(1),
            getPreferencesModule: () => ({ update: updatePref }) as any,
            onExpandFromTab: vi.fn(),
          });
          return () => h('div');
        },
      }),
    );

    try {
      app.mount(host);
      expect(geometry.runtimeTokens.value['--pxd-sidebar-width']).toBe('420px');

      geometry.handleResizeStart(new MouseEvent('mousedown', { clientX: 420 }));
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 500 }));
      await Promise.resolve();

      // 拖曳期間外框寬度即時更新，但整包 Shadow DOM runtimeTokens 維持 420px 不重算
      expect(geometry.actualWidth.value).toBe(500);
      expect(geometry.runtimeTokens.value['--pxd-sidebar-width']).toBe('420px');

      // 放開滑鼠後一次補齊 --pxd-sidebar-width 並寫入偏好
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 500 }));
      expect(geometry.runtimeTokens.value['--pxd-sidebar-width']).toBe('500px');
      expect(updatePref).toHaveBeenCalledWith({ sidebarWidth: 500 });
    } finally {
      app.unmount();
      rafSpy.mockRestore();
    }
  });
});

describe('injectCustomStyles offscreen result virtualization', () => {
  it('injects offscreen content-visibility virtualization for official result rows excluding page-guide mock', () => {
    document.getElementById('poexd-custom-style')?.remove();
    injectCustomStyles();
    const customStyle = document.getElementById('poexd-custom-style') as HTMLStyleElement;
    expect(customStyle).not.toBeNull();
    expect(customStyle.textContent).toContain(
      `${TRADE_ROOT_SELECTOR} .results:not([data-poexd-guide-mock]) .resultset > .row`,
    );
    expect(customStyle.textContent).toContain('content-visibility: auto !important;');
    expect(customStyle.textContent).toContain(
      'contain-intrinsic-block-size: auto 280px !important;',
    );
    expect(customStyle.textContent).toContain(
      'contain-intrinsic-block-size: auto 81px !important;',
    );
    customStyle.remove();
  });
});

describe('injectCustomStyles pathofexile2.com page frame', () => {
  function mountNextFrameTop(): HTMLElement {
    document.body.innerHTML = `
      <style>main.trade__main > .top { margin-top: 40px; }</style>
      <div id="app">
        <nav class="poe2-nav"></nav>
        <main class="trade__main"><div class="top"></div></main>
      </div>
    `;
    document.getElementById('poexd-custom-style')?.remove();
    injectCustomStyles();
    return document.querySelector('main.trade__main > .top') as HTMLElement;
  }

  afterEach(() => {
    document.getElementById('poexd-custom-style')?.remove();
    document.documentElement.removeAttribute('data-poexd-two-column-hide-header');
    document.body.innerHTML = '';
  });

  it('keeps the official gap under the full-height nav bar when the header is not collapsed', () => {
    // 未收合頂部時，市集分頁列與 Logo 會往下超出導覽列，官方的 40px 是留給它們的
    const top = mountNextFrameTop();
    expect(getComputedStyle(top).marginTop).toBe('40px');
  });

  it('removes the gap under the collapsed nav bar', () => {
    document.documentElement.setAttribute('data-poexd-two-column-hide-header', 'true');
    const top = mountNextFrameTop();
    expect(getComputedStyle(top).marginTop).toBe('0px');
  });
});

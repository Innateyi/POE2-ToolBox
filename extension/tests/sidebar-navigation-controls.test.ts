// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, onMounted, onUnmounted } from 'vue';
import Sidebar from '@/components/Sidebar.vue';
import { listenPoeEvent } from '@/utils/event-contracts';
import { createVersionedStorageKeys } from '@/utils/storage-contracts';
import { getPoeVersion } from '@/utils/trade-context';
import { SIDEBAR_LAYOUT_TRANSITION_MS } from '@/utils/sidebar-motion';
import { SIDEBAR_MODULE_PREFERENCE_KEYS } from '@/utils/sidebar-modules';

const sidebarSource = readFileSync('components/Sidebar.vue', 'utf8');
const navRailSource = readFileSync('components/sidebar/layout/SidebarNavRail.vue', 'utf8');

// Spy records for child pane mount persistence
const paneMountCounts = {
  bookmark: 0,
  history: 0,
  tools: 0,
  settings: 0,
};
const paneUnmountCounts = {
  bookmark: 0,
  history: 0,
  tools: 0,
  settings: 0,
};

function resetPaneCounts() {
  paneMountCounts.bookmark = 0;
  paneMountCounts.history = 0;
  paneMountCounts.tools = 0;
  paneMountCounts.settings = 0;
  paneUnmountCounts.bookmark = 0;
  paneUnmountCounts.history = 0;
  paneUnmountCounts.tools = 0;
  paneUnmountCounts.settings = 0;
}

vi.mock('@/components/sidebar/FilterPane.vue', () => ({
  default: defineComponent({
    name: 'FilterPane',
    setup() {
      return () => h('div', { 'data-test': 'filter-pane-mock' });
    },
  }),
}));

vi.mock('@/components/sidebar/BookmarkPane.vue', () => ({
  default: defineComponent({
    name: 'BookmarkPane',
    setup() {
      paneMountCounts.bookmark++;
      onUnmounted(() => {
        paneUnmountCounts.bookmark++;
      });
      return () => h('div', { 'data-test': 'bookmark-pane' });
    },
  }),
}));

vi.mock('@/components/sidebar/HistoryPane.vue', () => ({
  default: defineComponent({
    name: 'HistoryPane',
    setup() {
      paneMountCounts.history++;
      onUnmounted(() => {
        paneUnmountCounts.history++;
      });
      return () => h('div', { 'data-test': 'history-pane' });
    },
  }),
}));

vi.mock('@/components/sidebar/ToolsPane.vue', () => ({
  default: defineComponent({
    name: 'ToolsPane',
    setup() {
      paneMountCounts.tools++;
      onUnmounted(() => {
        paneUnmountCounts.tools++;
      });
      return () => h('div', { 'data-test': 'tools-pane' });
    },
  }),
}));

vi.mock('@/components/sidebar/SettingsPane.vue', () => ({
  default: defineComponent({
    name: 'SettingsPane',
    emits: ['ready'],
    setup(props, { emit }) {
      paneMountCounts.settings++;
      onMounted(async () => {
        // 測試可以延後 ready，模擬設定分頁讀偏好需要時間
        await (globalThis as any).__settingsReadyGate;
        emit('ready');
      });
      onUnmounted(() => {
        paneUnmountCounts.settings++;
      });
      return () => h('div', { 'data-test': 'settings-pane' });
    },
  }),
}));

let activeMockPreferences: any = {
  sidebarPosition: 'left',
  sidebarWidth: 380,
  fontSizeScale: 1,
  densityScale: 1,
};
const updatePreferencesSpy = vi.fn(async () => {});

vi.mock('@/utils/preferences', () => ({
  DEFAULT_PREFERENCES: {
    sidebarPosition: 'left',
    sidebarWidth: 380,
    fontSizeScale: 1,
    densityScale: 1,
  },
  getPreferences: vi.fn(async () => ({
    ok: true,
    value: {
      subscribe: vi.fn((cb) => {
        cb(activeMockPreferences);
        return () => {};
      }),
      getSnapshot: vi.fn(() => activeMockPreferences),
      update: updatePreferencesSpy,
    },
  })),
}));

let mockStorage: Record<string, any> = {};

(globalThis as any).chrome = {
  runtime: {
    getURL: vi.fn((path: string) => path),
  },
  storage: {
    local: {
      get: vi.fn(async (keys?: any) => {
        if (!keys) return { ...mockStorage };
        if (typeof keys === 'string') return { [keys]: mockStorage[keys] };
        if (Array.isArray(keys)) {
          const res: Record<string, any> = {};
          for (const k of keys) res[k] = mockStorage[k];
          return res;
        }
        return { ...mockStorage };
      }),
      set: vi.fn(async (items: Record<string, any>) => {
        Object.assign(mockStorage, items);
      }),
    },
    onChanged: {
      addListener: vi.fn(),
      removeListener: vi.fn(),
    },
  },
};

describe('Sidebar Navigation Controls Migration', () => {
  let container: HTMLElement;
  let app: any;

  beforeEach(() => {
    mockStorage = {};
    activeMockPreferences = {
      sidebarPosition: 'left',
      sidebarWidth: 380,
      fontSizeScale: 1,
      densityScale: 1,
    };
    updatePreferencesSpy.mockClear();
    resetPaneCounts();
    vi.clearAllMocks();
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (app) {
      app.unmount();
      app = null;
    }
    container.remove();
    document.body.innerHTML = '';
  });

  const mountSidebar = async (initialStorage: Record<string, any> = {}) => {
    Object.assign(mockStorage, initialStorage);
    app = createApp(Sidebar, { portalTarget: document.body });
    const vm = app.mount(container);
    await nextTick();
    await new Promise((r) => setTimeout(r, 20));
    await nextTick();
    return { container, app, vm };
  };

  describe('Static cleanup assertions', () => {
    it('does not contain legacy navigation CSS classes in styles', () => {
      expect(sidebarSource).not.toMatch(/\.collapsed-bar\s*\{/);
      expect(sidebarSource).not.toMatch(/\.collapsed-bar:hover/);
      expect(sidebarSource).not.toMatch(/\.nav-item\s*\{/);
      expect(sidebarSource).not.toMatch(/\.nav-item:hover/);
      expect(sidebarSource).not.toMatch(/\.nav-item\.active/);
      expect(sidebarSource).not.toMatch(/\.close-btn\s*\{/);
      expect(sidebarSource).not.toMatch(/\.close-btn:hover/);
    });

    it('preserves retained navigation and layout selectors and eliminates redundant ones', () => {
      expect(navRailSource).toContain('sidebar-nav');
      expect(navRailSource).toContain('nav-divider');
      expect(sidebarSource).toContain('sidebar-resize-handle');
      expect(sidebarSource).toContain('pxd-sidebar-wrapper');
      expect(sidebarSource).not.toContain('poe-sidebar-wrapper');
      expect(sidebarSource).not.toContain('data-poexd-density');
      expect(sidebarSource).not.toMatch(/\.arrow-icon/);
      expect(sidebarSource).not.toMatch(/\.nav-icon/);
      expect(sidebarSource).not.toMatch(/\.poe-scrollbar/);
      expect(sidebarSource).not.toContain('pxd-scrollbar');
      expect(sidebarSource).not.toContain('<style');
    });

    it('uses Button primitives with Foundation profiles for navigation actions in template', () => {
      expect(sidebarSource).toMatch(
        /<Button[\s\S]*?size="default"[\s\S]*?data-sidebar-action="expand"/,
      );
      expect(navRailSource).toMatch(
        /<Button[\s\S]*?size="icon-lg"[\s\S]*?data-sidebar-action="collapse"/,
      );
      expect(navRailSource).toMatch(
        /<Button[\s\S]*?variant="ghost"[\s\S]*?size="icon-lg"[\s\S]*?:data-sidebar-tab="tab\.id"/,
      );
    });

    it('leaves collapsed handle edge rounding to CSS and keeps [placeholder][arrow] geometry in template', () => {
      // 貼邊抽屜耳：圓角由 main.css 依 data-edge 只給內側兩角，template 不再強制 rounded-none
      expect(sidebarSource).not.toMatch(/rounded-none[\s\S]*?data-sidebar-action="expand"/);
      expect(sidebarSource).toMatch(
        /data-sidebar-action="expand"[\s\S]*?:data-edge="sidebarPosition"/,
      );
      const mainCss = readFileSync('assets/main.css', 'utf8');
      expect(mainCss).toMatch(
        /\.pxd-collapsed-tab\[data-edge='right'\]\s*\{[^}]*border-radius: var\(--radius\) 0 0 var\(--radius\)/,
      );
      expect(mainCss).toMatch(
        /\.pxd-collapsed-tab\[data-edge='left'\]\s*\{[^}]*border-radius: 0 var\(--radius\) var\(--radius\) 0/,
      );
      expect(sidebarSource).toContain('data-sidebar-brand-placeholder');
      expect(sidebarSource).toMatch(
        /<(ToolboxIcon|Box)[^>]*data-sidebar-brand-placeholder[\s\S]*?<ChevronLeft/,
      );
    });
  });

  describe('Runtime controls & accessibility contract', () => {
    it('A. renders expand, collapse, and tab controls as native BUTTON elements with type="button"', async () => {
      await mountSidebar();

      const expandBtn = container.querySelector('[data-sidebar-action="expand"]');
      const collapseBtn = container.querySelector('[data-sidebar-action="collapse"]');
      const bookmarkTab = container.querySelector('[data-sidebar-tab="bookmark"]');
      const historyTab = container.querySelector('[data-sidebar-tab="history"]');
      const settingsTab = container.querySelector('[data-sidebar-tab="settings"]');

      expect(expandBtn).not.toBeNull();
      expect(collapseBtn).not.toBeNull();
      expect(bookmarkTab).not.toBeNull();
      expect(historyTab).not.toBeNull();
      expect(settingsTab).not.toBeNull();

      expect(expandBtn?.tagName).toBe('BUTTON');
      expect(expandBtn?.getAttribute('type')).toBe('button');

      expect(collapseBtn?.tagName).toBe('BUTTON');
      expect(collapseBtn?.getAttribute('type')).toBe('button');

      expect(bookmarkTab?.tagName).toBe('BUTTON');
      expect(bookmarkTab?.getAttribute('type')).toBe('button');

      expect(historyTab?.tagName).toBe('BUTTON');
      expect(historyTab?.getAttribute('type')).toBe('button');

      expect(settingsTab?.tagName).toBe('BUTTON');
      expect(settingsTab?.getAttribute('type')).toBe('button');
    });

    it('B. exposes proper title and aria-label accessibility attributes on all controls', async () => {
      await mountSidebar();

      const expandBtn = container.querySelector('[data-sidebar-action="expand"]');
      const collapseBtn = container.querySelector('[data-sidebar-action="collapse"]');
      const bookmarkTab = container.querySelector('[data-sidebar-tab="bookmark"]');
      const historyTab = container.querySelector('[data-sidebar-tab="history"]');
      const settingsTab = container.querySelector('[data-sidebar-tab="settings"]');

      expect(expandBtn?.getAttribute('aria-label')).toBe('展開面板');
      expect(expandBtn?.getAttribute('title')).toBe('展開面板（可上下拖曳調整位置）');

      expect(collapseBtn?.getAttribute('aria-label')).toBe('關閉面板');
      expect(collapseBtn?.getAttribute('title')).toBe('關閉面板');

      expect(bookmarkTab?.getAttribute('aria-label')).toBe('快速書籤');
      expect(bookmarkTab?.getAttribute('title')).toBe('快速書籤');

      expect(historyTab?.getAttribute('aria-label')).toBe('搜尋歷史');
      expect(historyTab?.getAttribute('title')).toBe('搜尋歷史');

      expect(settingsTab?.getAttribute('aria-label')).toBe('系統設定');
      expect(settingsTab?.getAttribute('title')).toBe('系統設定');
    });

    it('B3. pushes Tools & Info and Settings tabs to bottom utility area via mt-auto with Settings as bottom-most', async () => {
      await mountSidebar();

      const bookmarkTab = container.querySelector('[data-sidebar-tab="bookmark"]');
      const historyTab = container.querySelector('[data-sidebar-tab="history"]');
      const toolsTab = container.querySelector('[data-sidebar-tab="tools"]');
      const settingsTab = container.querySelector('[data-sidebar-tab="settings"]');

      expect(bookmarkTab?.className).not.toContain('mt-auto');
      expect(historyTab?.className).not.toContain('mt-auto');
      expect(
        container.querySelector('[data-sidebar-tab="stat-group-template"]')?.className,
      ).not.toContain('mt-auto');
      expect(toolsTab?.className).toContain('mt-auto');
      expect(settingsTab).not.toBeNull();

      // Navigation hierarchy verification: settings tab is strictly placed after tools tab at bottom-most
      const navButtons = Array.from(
        container.querySelectorAll('.sidebar-nav button[data-sidebar-tab]'),
      );
      expect(navButtons.length).toBe(8);
      expect(navButtons[navButtons.length - 1]).toBe(settingsTab);
      expect(navButtons[navButtons.length - 2]).toBe(toolsTab);

      // Static source confirms padding with existing space token in template class
      expect(navRailSource).toContain('py-[var(--pxd-space-md)]');
      // Collapse button slot matches sidebar header height and aligns its bottom border with content-header
      expect(navRailSource).toMatch(
        /h-\[var\(--pxd-sidebar-header-height\)\][^"]*border-b border-border[\s\S]*?data-sidebar-action="collapse"/,
      );
    });

    it('B4. visually separates Live Search action from pane tabs with divider and outline variant without aria-pressed', async () => {
      await mountSidebar();

      const actionBtn = container.querySelector<HTMLButtonElement>(
        '[data-sidebar-action="open-live-search"]',
      );
      expect(actionBtn).not.toBeNull();
      expect(actionBtn?.getAttribute('type')).toBe('button');
      expect(actionBtn?.getAttribute('title')).toBe('開啟線上搜尋主控台');
      expect(actionBtn?.getAttribute('aria-label')).toBe('開啟線上搜尋主控台');

      // Action semantic contract: MUST NOT have aria-pressed
      expect(actionBtn?.hasAttribute('aria-pressed')).toBe(false);

      // Template presentation: outline variant and divider separation
      expect(navRailSource).toMatch(
        /<div[\s\S]*?class="nav-divider[\s\S]*?<Button[\s\S]*?variant="outline"[\s\S]*?data-sidebar-action="open-live-search"/,
      );
    });

    it('C. reflects initial collapsed state: expand button visible and expanded container hidden', async () => {
      await mountSidebar();

      const expandBtn = container.querySelector<HTMLElement>('[data-sidebar-action="expand"]');
      const sidebarContainer = container.querySelector<HTMLElement>('.sidebar-container');

      expect(expandBtn).not.toBeNull();
      expect(sidebarContainer).not.toBeNull();

      // isCollapsed = true (default)
      expect(expandBtn?.style.display).not.toBe('none');
      expect(sidebarContainer?.style.display).toBe('none');
    });

    it('C2. renders collapsed handle as an edge tab with [placeholder][arrow] icons', async () => {
      await mountSidebar();

      const expandBtn = container.querySelector<HTMLElement>('[data-sidebar-action="expand"]');
      expect(expandBtn).not.toBeNull();
      expect(expandBtn?.className).toContain('pxd-collapsed-tab');
      expect(expandBtn?.className).not.toContain('rounded-none');
      expect(expandBtn?.getAttribute('data-edge')).toMatch(/^(left|right)$/);

      const placeholder = expandBtn?.querySelector('[data-sidebar-brand-placeholder]');
      expect(placeholder).not.toBeNull();

      // 平時露出的貼邊耳只有 grip 箭頭；完整把手為 [placeholder][arrow]
      const gripChevron = expandBtn?.querySelector('.pxd-collapsed-tab-grip svg');
      expect(gripChevron).not.toBeNull();
      const svgs = [...(expandBtn?.querySelectorAll(':scope > svg') ?? [])];
      expect(svgs).toHaveLength(2);
      expect(svgs[0]).toBe(placeholder);
      // Left position rotates chevrons 180
      expect(gripChevron?.classList.contains('rotate-180')).toBe(true);
      expect(svgs[1]?.classList.contains('rotate-180')).toBe(true);
    });

    it('D. expands sidebar upon clicking expand button and updates storage', async () => {
      await mountSidebar();

      const expandBtn = container.querySelector<HTMLElement>('[data-sidebar-action="expand"]');
      const sidebarContainer = container.querySelector<HTMLElement>('.sidebar-container');

      expandBtn?.click();
      await nextTick();

      expect(expandBtn?.style.display).toBe('none');
      expect(sidebarContainer?.style.display).not.toBe('none');

      const version = getPoeVersion();
      const keys = createVersionedStorageKeys(version);
      expect(chrome.storage.local.set).toHaveBeenCalledWith({
        [keys.isCollapsed]: false,
      });
    });

    it('E. collapses sidebar upon clicking collapse button and updates storage', async () => {
      await mountSidebar();

      const expandBtn = container.querySelector<HTMLElement>('[data-sidebar-action="expand"]');
      const collapseBtn = container.querySelector<HTMLElement>('[data-sidebar-action="collapse"]');
      const sidebarContainer = container.querySelector<HTMLElement>('.sidebar-container');

      // Expand first
      expandBtn?.click();
      await nextTick();
      expect(sidebarContainer?.style.display).not.toBe('none');

      // Now collapse
      collapseBtn?.click();
      await nextTick();
      // 收合動畫期間面板仍顯示，動畫結束才換成收合標籤
      expect(sidebarContainer?.style.display).not.toBe('none');
      expect(container.querySelector('[data-collapse-animation="collapsing"]')).not.toBeNull();
      await new Promise((r) => setTimeout(r, SIDEBAR_LAYOUT_TRANSITION_MS + 120));
      await nextTick();

      expect(expandBtn?.style.display).not.toBe('none');
      expect(sidebarContainer?.style.display).toBe('none');

      const version = getPoeVersion();
      const keys = createVersionedStorageKeys(version);
      expect(chrome.storage.local.set).toHaveBeenCalledWith({
        [keys.isCollapsed]: true,
      });
    });

    it('F. dispatches poexd-sidebar-collapsed-changed exactly once per toggle action', async () => {
      await mountSidebar();

      const events: boolean[] = [];
      const cleanup = listenPoeEvent('poexd-sidebar-collapsed-changed', (val: boolean) => {
        events.push(val);
      });

      const expandBtn = container.querySelector<HTMLElement>('[data-sidebar-action="expand"]');
      const collapseBtn = container.querySelector<HTMLElement>('[data-sidebar-action="collapse"]');

      expandBtn?.click();
      await nextTick();
      expect(events).toEqual([false]);

      collapseBtn?.click();
      await nextTick();
      expect(events).toEqual([false, true]);

      cleanup();
    });

    it('G. switches to History tab and updates aria-pressed and pane visibility', async () => {
      await mountSidebar();

      const expandBtn = container.querySelector<HTMLElement>('[data-sidebar-action="expand"]');
      expandBtn?.click();
      await nextTick();

      const bookmarkTab = container.querySelector<HTMLElement>('[data-sidebar-tab="bookmark"]');
      const historyTab = container.querySelector<HTMLElement>('[data-sidebar-tab="history"]');
      const toolsTab = container.querySelector<HTMLElement>('[data-sidebar-tab="tools"]');
      const settingsTab = container.querySelector<HTMLElement>('[data-sidebar-tab="settings"]');

      // 分頁第一次顯示時才掛載：書籤是目前分頁，其餘（包含設定）尚未掛載
      expect(container.querySelector<HTMLElement>('[data-test="bookmark-pane"]')).not.toBeNull();
      expect(container.querySelector<HTMLElement>('[data-test="settings-pane"]')).toBeNull();
      expect(container.querySelector<HTMLElement>('[data-test="history-pane"]')).toBeNull();
      expect(container.querySelector<HTMLElement>('[data-test="tools-pane"]')).toBeNull();

      // Initial tab is bookmark
      expect(bookmarkTab?.getAttribute('aria-pressed')).toBe('true');
      expect(historyTab?.getAttribute('aria-pressed')).toBe('false');
      expect(toolsTab?.getAttribute('aria-pressed')).toBe('false');
      expect(settingsTab?.getAttribute('aria-pressed')).toBe('false');
      expect(bookmarkTab?.className).not.toContain('border-border');
      expect(historyTab?.className).not.toContain('border-border');
      expect(bookmarkTab?.className).toContain('aria-[pressed=true]:bg-primary');

      // Click history
      historyTab?.click();
      await nextTick();

      expect(historyTab?.getAttribute('aria-pressed')).toBe('true');
      expect(bookmarkTab?.getAttribute('aria-pressed')).toBe('false');
      expect(toolsTab?.getAttribute('aria-pressed')).toBe('false');
      expect(settingsTab?.getAttribute('aria-pressed')).toBe('false');
      expect(historyTab?.className).not.toContain('border-border');
      expect(bookmarkTab?.className).not.toContain('border-border');

      expect(
        container.querySelector<HTMLElement>('[data-test="history-pane"]')?.style.display,
      ).not.toBe('none');
      expect(
        container.querySelector<HTMLElement>('[data-test="bookmark-pane"]')?.style.display,
      ).toBe('none');
      expect(container.querySelector<HTMLElement>('[data-test="tools-pane"]')).toBeNull();
      expect(container.querySelector<HTMLElement>('[data-test="settings-pane"]')).toBeNull();
    });

    it('H. switches to Settings tab and updates aria-pressed and pane visibility', async () => {
      await mountSidebar();

      const expandBtn = container.querySelector<HTMLElement>('[data-sidebar-action="expand"]');
      expandBtn?.click();
      await nextTick();

      const settingsTab = container.querySelector<HTMLElement>('[data-sidebar-tab="settings"]');
      const historyTab = container.querySelector<HTMLElement>('[data-sidebar-tab="history"]');
      const toolsTab = container.querySelector<HTMLElement>('[data-sidebar-tab="tools"]');
      const bookmarkTab = container.querySelector<HTMLElement>('[data-sidebar-tab="bookmark"]');

      settingsTab?.click();
      await nextTick();

      expect(settingsTab?.getAttribute('aria-pressed')).toBe('true');
      expect(historyTab?.getAttribute('aria-pressed')).toBe('false');
      expect(toolsTab?.getAttribute('aria-pressed')).toBe('false');
      expect(bookmarkTab?.getAttribute('aria-pressed')).toBe('false');

      expect(
        container.querySelector<HTMLElement>('[data-test="settings-pane"]')?.style.display,
      ).not.toBe('none');
      expect(container.querySelector<HTMLElement>('[data-test="tools-pane"]')).toBeNull();
    });

    it('H2. switches to Tools & Info tab and updates aria-pressed and pane visibility', async () => {
      await mountSidebar();

      const expandBtn = container.querySelector<HTMLElement>('[data-sidebar-action="expand"]');
      expandBtn?.click();
      await nextTick();

      const toolsTab = container.querySelector<HTMLElement>('[data-sidebar-tab="tools"]');
      const settingsTab = container.querySelector<HTMLElement>('[data-sidebar-tab="settings"]');
      const bookmarkTab = container.querySelector<HTMLElement>('[data-sidebar-tab="bookmark"]');

      toolsTab?.click();
      await nextTick();

      expect(toolsTab?.getAttribute('aria-pressed')).toBe('true');
      expect(settingsTab?.getAttribute('aria-pressed')).toBe('false');
      expect(bookmarkTab?.getAttribute('aria-pressed')).toBe('false');

      const toolsPane = container.querySelector<HTMLElement>('[data-test="tools-pane"]');
      expect(toolsPane).not.toBeNull();
      expect(toolsPane?.style.display).not.toBe('none');
      expect(container.querySelector<HTMLElement>('[data-test="settings-pane"]')).toBeNull();
    });

    it('I. persists activeTab into chrome storage using versioned activeTabKey', async () => {
      await mountSidebar();

      const expandBtn = container.querySelector<HTMLElement>('[data-sidebar-action="expand"]');
      expandBtn?.click();
      await nextTick();

      const historyTab = container.querySelector<HTMLElement>('[data-sidebar-tab="history"]');
      historyTab?.click();
      await nextTick();

      const version = getPoeVersion();
      const keys = createVersionedStorageKeys(version);
      expect(chrome.storage.local.set).toHaveBeenCalledWith({
        [keys.activeTab]: 'history',
      });

      const toolsTab = container.querySelector<HTMLElement>('[data-sidebar-tab="tools"]');
      toolsTab?.click();
      await nextTick();

      expect(chrome.storage.local.set).toHaveBeenCalledWith({
        [keys.activeTab]: 'tools',
      });

      const settingsTab = container.querySelector<HTMLElement>('[data-sidebar-tab="settings"]');
      settingsTab?.click();
      await nextTick();

      expect(chrome.storage.local.set).toHaveBeenCalledWith({
        [keys.activeTab]: 'settings',
      });
    });

    it('J2. waits for the settings pane only when the sidebar opens on the settings tab', async () => {
      let release: () => void = () => {};
      (globalThis as any).__settingsReadyGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      try {
        const keys = createVersionedStorageKeys(getPoeVersion());
        await mountSidebar({ [keys.isCollapsed]: false, [keys.activeTab]: 'settings' });
        const wrapper = container.querySelector<HTMLElement>('.pxd-sidebar-wrapper')!;
        expect(paneMountCounts.settings).toBe(1);
        expect(wrapper.classList.contains('invisible')).toBe(true);

        release();
        await new Promise((r) => setTimeout(r, 0));
        await nextTick();
        expect(wrapper.classList.contains('invisible')).toBe(false);
      } finally {
        (globalThis as any).__settingsReadyGate = undefined;
      }
    });

    it('J3. shows the sidebar without mounting the settings pane when another tab is active', async () => {
      (globalThis as any).__settingsReadyGate = new Promise<void>(() => {});
      try {
        await mountSidebar();
        const wrapper = container.querySelector<HTMLElement>('.pxd-sidebar-wrapper')!;
        expect(paneMountCounts.settings).toBe(0);
        expect(wrapper.classList.contains('invisible')).toBe(false);

        // 之後才打開設定分頁：設定還沒 ready 也不會讓整個側邊欄隱藏
        container.querySelector<HTMLElement>('[data-sidebar-action="expand"]')?.click();
        await nextTick();
        container.querySelector<HTMLElement>('[data-sidebar-tab="settings"]')?.click();
        await nextTick();
        expect(paneMountCounts.settings).toBe(1);
        expect(wrapper.classList.contains('invisible')).toBe(false);
      } finally {
        (globalThis as any).__settingsReadyGate = undefined;
      }
    });

    it('J. mounts each pane once on first display and keeps it across tab switching', async () => {
      await mountSidebar();

      // 收合時不掛載任何分頁
      expect(paneMountCounts.bookmark).toBe(0);
      expect(paneMountCounts.history).toBe(0);
      expect(paneMountCounts.tools).toBe(0);
      expect(paneMountCounts.settings).toBe(0);

      const expandBtn = container.querySelector<HTMLElement>('[data-sidebar-action="expand"]');
      expandBtn?.click();
      await nextTick();

      // 展開後才掛載目前分頁
      expect(paneMountCounts.bookmark).toBe(1);
      expect(paneMountCounts.history).toBe(0);
      expect(paneMountCounts.tools).toBe(0);
      expect(paneMountCounts.settings).toBe(0);
      expect(paneUnmountCounts.bookmark).toBe(0);
      expect(paneUnmountCounts.history).toBe(0);
      expect(paneUnmountCounts.tools).toBe(0);
      expect(paneUnmountCounts.settings).toBe(0);

      const bookmarkTab = container.querySelector<HTMLElement>('[data-sidebar-tab="bookmark"]');
      const historyTab = container.querySelector<HTMLElement>('[data-sidebar-tab="history"]');
      const toolsTab = container.querySelector<HTMLElement>('[data-sidebar-tab="tools"]');
      const settingsTab = container.querySelector<HTMLElement>('[data-sidebar-tab="settings"]');

      // bookmark -> history
      historyTab?.click();
      await nextTick();

      // history -> tools
      toolsTab?.click();
      await nextTick();

      // tools -> settings
      settingsTab?.click();
      await nextTick();

      // settings -> bookmark
      bookmarkTab?.click();
      await nextTick();

      // None of the panes should have unmounted or remounted
      expect(paneMountCounts).toEqual({ bookmark: 1, history: 1, tools: 1, settings: 1 });
      expect(paneUnmountCounts).toEqual({ bookmark: 0, history: 0, tools: 0, settings: 0 });
    });

    it('I. drags resize handle when expanded with default width and commits sidebarWidth', async () => {
      const version = getPoeVersion();
      const keys = createVersionedStorageKeys(version);
      // Mount in expanded state
      await mountSidebar({ [keys.isCollapsed]: false });

      const resizeHandle = container.querySelector<HTMLElement>('.sidebar-resize-handle');
      expect(resizeHandle).not.toBeNull();

      const sidebarWrapper = container.querySelector<HTMLElement>('.pxd-sidebar-wrapper');
      expect(sidebarWrapper).not.toBeNull();

      const previewWidths: number[] = [];
      const cleanupPreview = listenPoeEvent('poexd-sidebar-width-preview', (w) => {
        previewWidths.push(w);
      });

      // Start drag: startVisualWidth = 380, startX = 380
      resizeHandle?.dispatchEvent(new MouseEvent('mousedown', { clientX: 380, bubbles: true }));

      // Move: clientX = 500 -> deltaX = +120 -> visualWidth = 500
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 500 }));
      await new Promise((r) => setTimeout(r, 50));
      await nextTick();
      expect(sidebarWrapper?.style.width).toBe('500px');
      expect(previewWidths).toContain(500);

      // Transient mousemove must NOT write preferences
      expect(updatePreferencesSpy).not.toHaveBeenCalled();

      // End drag: mouseup on window
      window.dispatchEvent(new MouseEvent('mouseup'));

      // Formal commit must contain sidebarWidth
      expect(updatePreferencesSpy).toHaveBeenCalledWith({
        sidebarWidth: 500,
      });

      cleanupPreview();
    });

    it('I2. respects sidebarPosition right diff calculation during drag and limits bounds 300 to 800', async () => {
      activeMockPreferences = {
        ...activeMockPreferences,
        sidebarPosition: 'right',
        sidebarWidth: 420,
      };

      const version = getPoeVersion();
      const keys = createVersionedStorageKeys(version);
      await mountSidebar({ [keys.isCollapsed]: false });

      const resizeHandle = container.querySelector<HTMLElement>('.sidebar-resize-handle');
      expect(resizeHandle).not.toBeNull();

      const rightPreviewWidths: number[] = [];
      const cleanupRightPreview = listenPoeEvent('poexd-sidebar-width-preview', (w) => {
        rightPreviewWidths.push(w);
      });

      // Right position: dragging left (deltaX < 0) expands width
      resizeHandle?.dispatchEvent(new MouseEvent('mousedown', { clientX: 420, bubbles: true }));

      // deltaX = -80 -> diff = -(-80) = +80 -> 420 + 80 = 500
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 340 }));
      await new Promise((r) => setTimeout(r, 50));
      await nextTick();
      expect(rightPreviewWidths).toContain(500);

      // Transient mousemove must NOT write preferences
      expect(updatePreferencesSpy).not.toHaveBeenCalled();

      // Mouseup to commit
      window.dispatchEvent(new MouseEvent('mouseup'));

      expect(updatePreferencesSpy).toHaveBeenCalledWith({
        sidebarWidth: 500,
      });

      // Test bounds: drag way beyond 800
      updatePreferencesSpy.mockClear();
      resizeHandle?.dispatchEvent(new MouseEvent('mousedown', { clientX: 500, bubbles: true }));
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: -500 })); // huge left drag
      window.dispatchEvent(new MouseEvent('mouseup'));

      expect(updatePreferencesSpy).toHaveBeenCalledWith({
        sidebarWidth: 800,
      });

      cleanupRightPreview();
    });
  });

  describe('Header version rendering', () => {
    it('renders the version from chrome.runtime.getManifest and omits it when unavailable', async () => {
      const { container: withoutManifest } = await mountSidebar();
      expect(withoutManifest.querySelector('.app-version')).toBeNull();
      app.unmount();
      app = null;

      (globalThis as any).chrome.runtime.getManifest = vi.fn(() => ({ version: '1.4.0' }));
      try {
        const { container: withManifest } = await mountSidebar();
        expect(withManifest.querySelector('.app-version')?.textContent?.trim()).toBe('v1.4.0');
      } finally {
        delete (globalThis as any).chrome.runtime.getManifest;
      }
    });
  });
  describe('Sidebar Modules', () => {
    const keys = createVersionedStorageKeys('poe1');
    const navTabIds = (root: HTMLElement) =>
      Array.from(root.querySelectorAll('.sidebar-nav [data-sidebar-tab]')).map((el) =>
        el.getAttribute('data-sidebar-tab'),
      );

    const expectNoNavActions = (root: HTMLElement) => {
      expect(
        root.querySelector(
          '[data-sidebar-action="open-live-search"], [data-sidebar-action="open-market-analytics"], .nav-divider',
        ),
      ).toBeNull();
    };

    it('hides turned-off modules from the navigation bar and keeps fixed tabs', async () => {
      activeMockPreferences = {
        ...activeMockPreferences,
        sidebarModuleHistory: false,
        sidebarModulePobBuild: false,
        sidebarModuleLiveSearch: false,
        sidebarModuleMarketAnalytics: false,
      };
      const { container } = await mountSidebar({ [keys.isCollapsed]: false });
      expect(navTabIds(container)).toEqual([
        'bookmark',
        'stat-group-template',
        'pinned-items',
        'result-board',
        'tools',
        'settings',
      ]);
      expectNoNavActions(container);
    });

    it('falls back to the first enabled module when the saved tab was turned off', async () => {
      activeMockPreferences = {
        ...activeMockPreferences,
        sidebarModuleBookmarks: false,
        sidebarModuleHistory: false,
      };
      await mountSidebar({ [keys.isCollapsed]: false, [keys.activeTab]: 'history' });
      const active = container.querySelector('.sidebar-nav [aria-pressed="true"]');
      expect(active?.getAttribute('data-sidebar-tab')).toBe('stat-group-template');
    });

    it('falls back to Settings when every module is turned off', async () => {
      activeMockPreferences = {
        ...activeMockPreferences,
        ...Object.fromEntries(SIDEBAR_MODULE_PREFERENCE_KEYS.map((key) => [key, false])),
      };
      await mountSidebar({ [keys.isCollapsed]: false, [keys.activeTab]: 'bookmark' });
      expect(navTabIds(container)).toEqual(['tools', 'settings']);
      expectNoNavActions(container);
      const active = container.querySelector('.sidebar-nav [aria-pressed="true"]');
      expect(active?.getAttribute('data-sidebar-tab')).toBe('settings');
    });

    it('does not show a per-tab settings shortcut in the header', async () => {
      await mountSidebar({ [keys.isCollapsed]: false, [keys.activeTab]: 'bookmark' });
      expect(container.querySelector('[data-sidebar-action="module-settings"]')).toBeNull();
    });
  });
});

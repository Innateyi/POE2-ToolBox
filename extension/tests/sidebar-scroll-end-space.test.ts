// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, ref } from 'vue';
import { trackMountedApp } from './helpers/vue-test';
import SidebarPane from '@/components/sidebar/layout/SidebarPane.vue';
import BookmarkPane from '@/components/sidebar/BookmarkPane.vue';
import { SPACING_TOKENS, NON_DENSITY_INVARIANTS, createUiRuntimeTokenValues } from '@/lib/tokens';
import {
  createInMemorySearchRecordStorage,
  createSearchRecordModule,
} from '@/utils/search-records';
import { calcPixelSnapMargin } from '@/utils/scroll-pixel-snap';

let currentSearchModule = createSearchRecordModule(createInMemorySearchRecordStorage());

const mockChromeStorageData: Record<string, any> = {};
(globalThis as any).chrome = {
  storage: {
    local: {
      get: vi.fn(async (keys?: string | string[]) => {
        if (!keys) return { ...mockChromeStorageData };
        if (typeof keys === 'string') return { [keys]: mockChromeStorageData[keys] };
        return (keys as string[]).reduce(
          (acc, k) => {
            acc[k] = mockChromeStorageData[k];
            return acc;
          },
          {} as Record<string, any>,
        );
      }),
      set: vi.fn(async (items: Record<string, any>) => {
        Object.assign(mockChromeStorageData, items);
      }),
    },
    onChanged: {
      addListener: vi.fn(),
      removeListener: vi.fn(),
    },
  },
  tabs: {
    query: vi.fn(async () => [{ title: 'Test Tab', url: 'https://www.pathofexile.com/trade' }]),
  },
  runtime: {
    getURL: vi.fn((path: string) => path),
  },
};

vi.mock('@/utils/search-record-messaging', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/search-record-messaging')>();
  return {
    ...actual,
    createChromeSearchRecordClient: () => ({
      execute: vi.fn(async (cmd) => currentSearchModule.execute(cmd as any)),
      read: vi.fn(async (cmd) => currentSearchModule.read(cmd as any)),
      subscribe: vi.fn(() => () => {}),
    }),
  };
});

let mockBookmarkCollection = { bookmarks: [] as any[], groups: [] as any[] };
vi.mock('@/utils/bookmark-messaging', () => ({
  createChromeBookmarkClient: () => ({
    readCollection: vi.fn(async () => ({ ok: true, value: mockBookmarkCollection })),
    subscribe: vi.fn(() => () => {}),
  }),
}));

describe('Sidebar Scroll End Breathing Room contract (--pxd-pane-scroll-end-space)', () => {
  it('1. runtime token generates expected 72px baseline at 100% scale', () => {
    const tokens = createUiRuntimeTokenValues({ scale: 1.0, density: 1.0 });
    expect(tokens['--pxd-pane-scroll-end-space']).toBe('72px');
    expect(SPACING_TOKENS.paneScrollEndSpacePx).toBe(72);
    expect(SPACING_TOKENS.paneScrollEndSpaceVar).toBe('--pxd-pane-scroll-end-space');
  });

  it('2. scroll-end space scales proportionally with UI Scale', () => {
    const smTokens = createUiRuntimeTokenValues({ scale: 0.85, density: 1.0 });
    expect(smTokens['--pxd-pane-scroll-end-space']).toBe('61px');

    const lgTokens = createUiRuntimeTokenValues({ scale: 1.2, density: 1.0 });
    expect(lgTokens['--pxd-pane-scroll-end-space']).toBe('86px');
  });

  it('3. scroll-end space is density invariant (identical between default and compact)', () => {
    const defaultTokens = createUiRuntimeTokenValues({ scale: 1.0, density: 1.0 });
    const compactTokens = createUiRuntimeTokenValues({ scale: 1.0, density: 0.8 });
    expect(compactTokens['--pxd-pane-scroll-end-space']).toBe(
      defaultTokens['--pxd-pane-scroll-end-space'],
    );
    expect(compactTokens['--pxd-pane-scroll-end-space']).toBe('72px');
    expect(NON_DENSITY_INVARIANTS).toContain('pane-scroll-end-space');
  });

  it('4. SidebarPane internal scroll content uses --pxd-pane-scroll-end-space', () => {
    const paneSource = readFileSync('components/sidebar/layout/SidebarPane.vue', 'utf-8');
    expect(paneSource).toContain('pb-[var(--pxd-pane-scroll-end-space)]');
    expect(paneSource).toMatch(
      /sidebar-pane-scroll-content[\s\S]*?pb-\[var\(--pxd-pane-scroll-end-space\)\]/,
    );
  });

  it('5. BookmarkPane external scroll owner uses the same --pxd-pane-scroll-end-space and wraps content with shrink-0', () => {
    const freshBookmarkSource = readFileSync('components/sidebar/BookmarkPane.vue', 'utf-8');
    expect(freshBookmarkSource).toContain('bookmark-accordion-list');
    expect(freshBookmarkSource).toContain('pb-[var(--pxd-pane-scroll-end-space)]');
    // Ensure bookmark-sortable-root does not allow flex-shrink to truncate its layout box
    expect(freshBookmarkSource).toMatch(/bookmark-sortable-root[^>]*shrink-0/);
    expect(freshBookmarkSource).not.toMatch(/bookmark-sortable-root[^>]*min-h-0/);
  });

  it('6. Settings scroll path in Sidebar.vue uses the same --pxd-pane-scroll-end-space', () => {
    const freshSidebarSource = readFileSync('components/Sidebar.vue', 'utf-8');
    expect(freshSidebarSource).toContain('pb-[var(--pxd-pane-scroll-end-space)]');
    expect(freshSidebarSource).toMatch(
      /p-\[var\(--pxd-pane-padding\)\]\s+pb-\[var\(--pxd-pane-scroll-end-space\)\]/,
    );
  });

  it('7. does not produce parent + child double bottom spacing when usesPaneScroll is true', () => {
    const freshSidebarSource = readFileSync('components/Sidebar.vue', 'utf-8');
    expect(freshSidebarSource).toMatch(/usesPaneScroll\s*\?\s*['"]has-pane-scroll[^'"]*p-0['"]/);
  });

  it('8. calcPixelSnapMargin snaps fractional coordinates onto integer device pixels across DPRs', () => {
    expect(calcPixelSnapMargin(104.359375, 1)).toBeCloseTo(0.640625, 6);
    expect(calcPixelSnapMargin(2710.15625, 1)).toBeCloseTo(0.84375, 6);
    expect(calcPixelSnapMargin(105, 1)).toBe(0);
    expect(calcPixelSnapMargin(104.995, 1)).toBe(0);
    expect(calcPixelSnapMargin(104.005, 1)).toBe(0);
    expect(calcPixelSnapMargin(104.359375, 1.25)).toBeCloseTo(0.440625, 6);
    expect(calcPixelSnapMargin(100.5, 2)).toBe(0);
    expect(calcPixelSnapMargin(100.25, 2)).toBeCloseTo(0.25, 6);
    expect(calcPixelSnapMargin(0, 1)).toBe(0);
    expect(calcPixelSnapMargin(-10, 1)).toBe(0);
    expect(calcPixelSnapMargin(Number.NaN, 1)).toBe(0);
    expect(calcPixelSnapMargin(104.5, 0)).toBe(0);
  });

  it('9. SidebarPane applies device-pixel snap margins to fractional fixed bottom and scroll content height', async () => {
    const originalDpr = window.devicePixelRatio;
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1 });
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const slot = this.getAttribute('data-slot');
        if (slot === 'sidebar-pane-fixed') {
          return {
            x: 0,
            y: 55,
            width: 468,
            height: 49.359375,
            top: 55,
            right: 468,
            bottom: 104.359375,
            left: 0,
            toJSON: () => ({}),
          };
        }
        if (slot === 'sidebar-pane-scroll-content') {
          return {
            x: 0,
            y: 105,
            width: 468,
            height: 2710.15625,
            top: 105,
            right: 468,
            bottom: 2815.15625,
            left: 0,
            toJSON: () => ({}),
          };
        }
        return {
          x: 0,
          y: 0,
          width: 0,
          height: 0,
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          toJSON: () => ({}),
        };
      });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const snapApp = createApp(
      defineComponent({
        setup() {
          return () =>
            h(
              SidebarPane,
              {},
              {
                fixed: () => h('div', 'Fixed Toolbar'),
                scroll: () => h('div', 'Tall Scroll Content'),
              },
            );
        },
      }),
    );

    try {
      trackMountedApp(snapApp, host);
      snapApp.mount(host);
      await nextTick();

      const fixedEl = host.querySelector<HTMLElement>('[data-slot="sidebar-pane-fixed"]')!;
      const contentEl = host.querySelector<HTMLElement>(
        '[data-slot="sidebar-pane-scroll-content"]',
      )!;
      expect(fixedEl.style.marginBottom).toBe('0.640625px');
      expect(contentEl.style.marginBottom).toBe('0.84375px');
    } finally {
      snapApp.unmount();
      host.remove();
      rectSpy.mockRestore();
      Object.defineProperty(window, 'devicePixelRatio', {
        configurable: true,
        value: originalDpr,
      });
    }
  });

  it('10. SidebarPane dynamically observes/unobserves ResizeObserver targets when scrollMode or #fixed toggles', async () => {
    const observeSpy = vi.fn();
    const unobserveSpy = vi.fn();
    const disconnectSpy = vi.fn();
    const originalRO = globalThis.ResizeObserver;

    class FakeResizeObserver {
      observe = observeSpy;
      unobserve = unobserveSpy;
      disconnect = disconnectSpy;
    }
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;

    const scrollMode = ref<'internal' | 'external'>('external');
    const showFixed = ref(false);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const dynamicApp = createApp(
      defineComponent({
        setup() {
          return () =>
            h(
              SidebarPane,
              { scrollMode: scrollMode.value },
              {
                ...(showFixed.value ? { fixed: () => h('div', 'Dynamic Fixed') } : {}),
                scroll: () => h('div', 'Dynamic Scroll'),
              },
            );
        },
      }),
    );

    try {
      trackMountedApp(dynamicApp, host);
      dynamicApp.mount(host);
      await nextTick();
      expect(observeSpy).not.toHaveBeenCalled();

      // Switch to internal scrollMode -> scrollContentRef mounts and becomes observed
      scrollMode.value = 'internal';
      await nextTick();
      const scrollEl = host.querySelector<HTMLElement>('[data-slot="sidebar-pane-scroll-content"]');
      expect(scrollEl).not.toBeNull();
      expect(observeSpy).toHaveBeenCalledWith(scrollEl);

      // Enable #fixed slot -> fixedSlotRef mounts and becomes observed
      showFixed.value = true;
      await nextTick();
      const fixedEl = host.querySelector<HTMLElement>('[data-slot="sidebar-pane-fixed"]');
      expect(fixedEl).not.toBeNull();
      expect(observeSpy).toHaveBeenCalledWith(fixedEl);

      // Switch back to external scrollMode -> scrollEl is unobserved
      scrollMode.value = 'external';
      await nextTick();
      expect(unobserveSpy).toHaveBeenCalledWith(scrollEl);

      dynamicApp.unmount();
      expect(disconnectSpy).toHaveBeenCalled();
    } finally {
      host.remove();
      globalThis.ResizeObserver = originalRO;
    }
  });
});

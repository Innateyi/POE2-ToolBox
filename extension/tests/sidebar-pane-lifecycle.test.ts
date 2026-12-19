// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, onMounted, onUnmounted } from 'vue';
import Sidebar from '@/components/Sidebar.vue';
import { SIDEBAR_POSITION_OPTIONS } from '@/components/sidebar/settings/settings-ui-metadata';
import { SIDEBAR_LAYOUT_TRANSITION_MS } from '@/utils/sidebar-motion';
import { DEFAULT_PREFERENCES, createInMemoryPreferencesStorage } from '@/utils/preferences';
import { resetI18nStateForTests, t } from '@/utils/i18n';
import { cleanupTrackedVueResources, flushPromises, mountVue } from './helpers/vue-test';

type PaneName =
  | 'bookmark'
  | 'history'
  | 'stat-group-template'
  | 'pob-build'
  | 'pinned-items'
  | 'result-board'
  | 'tools'
  | 'settings';

const lifecycle = vi.hoisted(() => {
  const counts: Record<PaneName, { mounts: number; unmounts: number }> = {
    bookmark: { mounts: 0, unmounts: 0 },
    history: { mounts: 0, unmounts: 0 },
    'stat-group-template': { mounts: 0, unmounts: 0 },
    'pob-build': { mounts: 0, unmounts: 0 },
    'pinned-items': { mounts: 0, unmounts: 0 },
    'result-board': { mounts: 0, unmounts: 0 },
    tools: { mounts: 0, unmounts: 0 },
    settings: { mounts: 0, unmounts: 0 },
  };
  let emitSettingsReady: (() => void) | null = null;
  let autoEmitSettingsReady = true;

  return {
    counts,
    get autoEmitSettingsReady() {
      return autoEmitSettingsReady;
    },
    set autoEmitSettingsReady(value: boolean) {
      autoEmitSettingsReady = value;
    },
    setEmitSettingsReady(fn: (() => void) | null) {
      emitSettingsReady = fn;
    },
    triggerSettingsReady() {
      emitSettingsReady?.();
    },
    reset() {
      for (const key of Object.keys(counts) as PaneName[]) {
        counts[key].mounts = 0;
        counts[key].unmounts = 0;
      }
      emitSettingsReady = null;
      autoEmitSettingsReady = true;
    },
  };
});

function createPaneStub(name: PaneName) {
  return defineComponent({
    name: `Stub-${name}`,
    emits: ['ready'],
    setup(_props, { emit }) {
      onMounted(() => {
        lifecycle.counts[name].mounts += 1;
        if (name === 'settings') {
          lifecycle.setEmitSettingsReady(() => emit('ready'));
          if (lifecycle.autoEmitSettingsReady) emit('ready');
        }
      });
      onUnmounted(() => {
        lifecycle.counts[name].unmounts += 1;
      });
      return () => h('div', { 'data-pane-stub': name }, name);
    },
  });
}

vi.mock('@/components/sidebar/BookmarkPane.vue', () => ({ default: createPaneStub('bookmark') }));
vi.mock('@/components/sidebar/HistoryPane.vue', () => ({ default: createPaneStub('history') }));
vi.mock('@/components/sidebar/stat-group-templates/StatGroupTemplatePane.vue', () => ({
  default: createPaneStub('stat-group-template'),
}));
vi.mock('@/components/sidebar/pob-build/PobBuildPane.vue', () => ({
  default: createPaneStub('pob-build'),
}));
vi.mock('@/components/sidebar/pinned-items/PinnedItemPane.vue', () => ({
  default: createPaneStub('pinned-items'),
}));
vi.mock('@/components/sidebar/result-board/ResultBoardPane.vue', () => ({
  default: createPaneStub('result-board'),
}));
vi.mock('@/components/sidebar/ToolsPane.vue', () => ({ default: createPaneStub('tools') }));
vi.mock('@/components/sidebar/SettingsPane.vue', () => ({ default: createPaneStub('settings') }));
vi.mock('@/components/sidebar/FilterPane.vue', () => ({
  default: defineComponent({ name: 'StubFilterPane', setup: () => () => h('div') }),
}));

const bookmarkReadCollection = vi.hoisted(() => ({
  impl: async () => ({ ok: true as const, value: { groups: [], bookmarks: [] } }),
}));

vi.mock('@/utils/bookmark-messaging', () => ({
  createChromeBookmarkClient: () => ({
    readCollection: () => bookmarkReadCollection.impl(),
    putGroup: vi.fn(async () => ({ ok: true })),
    deleteGroup: vi.fn(async () => ({ ok: true })),
    reorderGroups: vi.fn(async () => ({ ok: true })),
    putBookmark: vi.fn(async () => ({ ok: true })),
    deleteBookmark: vi.fn(async () => ({ ok: true })),
    reorderBookmarks: vi.fn(async () => ({ ok: true })),
    exportTransfer: vi.fn(async () => ({ ok: true, value: {} })),
    importTransfer: vi.fn(async () => ({ ok: true })),
    replaceLeague: vi.fn(async () => ({ ok: true })),
    subscribe: vi.fn(() => () => {}),
  }),
}));

const prefMock = vi.hoisted(() => ({
  storage: undefined as ReturnType<typeof createInMemoryPreferencesStorage> | undefined,
  deferred: null as Promise<void> | null,
}));

vi.mock('@/utils/preferences', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/preferences')>();
  return {
    ...actual,
    getPreferences: vi.fn(async (version: 'poe1' | 'poe2') => {
      if (prefMock.deferred) await prefMock.deferred;
      const storage = prefMock.storage ?? actual.createInMemoryPreferencesStorage();
      return actual.createPreferencesModule(version, storage);
    }),
  };
});

function stubChromeStorage(
  initial: Record<string, unknown> = {},
  options: { deferGet?: Promise<void> } = {},
) {
  const store: Record<string, unknown> = { ...initial };
  vi.stubGlobal('chrome', {
    runtime: {
      getURL: vi.fn((p: string) => p),
      getManifest: vi.fn(() => ({ version: '1.15.1' })),
    },
    storage: {
      local: {
        get: vi.fn(async (keys?: string | string[]) => {
          if (options.deferGet) await options.deferGet;
          if (!keys) return { ...store };
          const list = Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(list.filter((k) => k in store).map((k) => [k, store[k]]));
        }),
        set: vi.fn(async (items: Record<string, unknown>) => {
          Object.assign(store, items);
        }),
      },
      onChanged: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
    },
  });
}

describe('Sidebar pane lifecycle (blackbox mounted behavior)', () => {
  beforeEach(() => {
    lifecycle.reset();
    resetI18nStateForTests('zh-TW');
    prefMock.storage = createInMemoryPreferencesStorage();
    prefMock.deferred = null;
    bookmarkReadCollection.impl = async () => ({
      ok: true,
      value: { groups: [], bookmarks: [] },
    });
    stubChromeStorage({ isCollapsed: false, activeTab: 'bookmark' });
  });

  afterEach(() => {
    cleanupTrackedVueResources();
    vi.unstubAllGlobals();
  });

  it('keeps the sidebar visually hidden until saved settings (and initial SettingsPane ready) finish loading', async () => {
    let releaseStorage!: () => void;
    const deferGet = new Promise<void>((resolve) => {
      releaseStorage = resolve;
    });
    lifecycle.autoEmitSettingsReady = false;
    stubChromeStorage({ isCollapsed: false, activeTab: 'settings' }, { deferGet });

    const { container } = mountVue(Sidebar);
    await flushPromises();

    const wrapper = container.querySelector<HTMLElement>('.pxd-sidebar-wrapper')!;
    expect(wrapper.classList.contains('settings-pending')).toBe(true);
    expect(wrapper.classList.contains('invisible')).toBe(true);

    // Storage resolves with activeTab = 'settings': still hidden until SettingsPane emits ready
    releaseStorage();
    await flushPromises();
    expect(lifecycle.counts.settings.mounts).toBe(1);
    expect(wrapper.classList.contains('settings-pending')).toBe(true);
    expect(wrapper.classList.contains('invisible')).toBe(true);

    // Once SettingsPane emits ready, sidebar becomes visible
    lifecycle.triggerSettingsReady();
    await flushPromises();
    expect(wrapper.classList.contains('settings-pending')).toBe(false);
    expect(wrapper.classList.contains('invisible')).toBe(false);
  });

  it('keeps the expanded sidebar container and active pane mounted when collapsed', async () => {
    const { container } = mountVue(Sidebar);
    await flushPromises();

    const expandBtn = container.querySelector<HTMLButtonElement>('[data-sidebar-action="expand"]')!;
    const sidebarContainer = container.querySelector<HTMLElement>('.sidebar-container')!;
    const collapseBtn = container.querySelector<HTMLButtonElement>(
      '[data-sidebar-action="collapse"]',
    )!;

    expect(expandBtn.style.display).toBe('none');
    expect(sidebarContainer.style.display).not.toBe('none');
    expect(lifecycle.counts.bookmark).toEqual({ mounts: 1, unmounts: 0 });

    vi.useFakeTimers();
    try {
      collapseBtn.click();
      await flushPromises();
      vi.advanceTimersByTime(SIDEBAR_LAYOUT_TRANSITION_MS + 150);
      await flushPromises();
    } finally {
      vi.useRealTimers();
    }

    // Collapsed tab shows, expanded container stays in DOM (hidden via v-show), pane is not unmounted
    expect(expandBtn.style.display).not.toBe('none');
    expect(sidebarContainer.style.display).toBe('none');
    expect(container.querySelector('[data-pane-stub="bookmark"]')).not.toBeNull();
    expect(lifecycle.counts.bookmark).toEqual({ mounts: 1, unmounts: 0 });
  });

  it('mounts each lazy pane on first tab selection and preserves instances across tab switches', async () => {
    const { container } = mountVue(Sidebar);
    await flushPromises();

    // Initially only the active Bookmark tab is mounted; all other lazy tabs stay unmounted
    expect(lifecycle.counts.bookmark.mounts).toBe(1);
    const deferredTabs = [
      'history',
      'stat-group-template',
      'pob-build',
      'tools',
      'settings',
    ] as const;
    for (const tab of deferredTabs) {
      expect(lifecycle.counts[tab].mounts).toBe(0);
    }

    // Visit every deferred tab once: mounts on first activation and hides previous pane without unmounting
    for (const tab of deferredTabs) {
      const btn = container.querySelector<HTMLButtonElement>(`[data-sidebar-tab="${tab}"]`)!;
      expect(btn).not.toBeNull();
      btn.click();
      await flushPromises();

      expect(lifecycle.counts[tab]).toEqual({ mounts: 1, unmounts: 0 });
      const activeStub = container.querySelector<HTMLElement>(`[data-pane-stub="${tab}"]`)!;
      expect(activeStub).not.toBeNull();
      expect(activeStub.style.display).not.toBe('none');

      const bookmarkStub = container.querySelector<HTMLElement>('[data-pane-stub="bookmark"]')!;
      expect(bookmarkStub.style.display).toBe('none');
      expect(lifecycle.counts.bookmark.unmounts).toBe(0);
    }

    // Switch back to Bookmark and History: mount counts stay 1, unmount counts stay 0
    container.querySelector<HTMLButtonElement>('[data-sidebar-tab="bookmark"]')!.click();
    await flushPromises();
    container.querySelector<HTMLButtonElement>('[data-sidebar-tab="history"]')!.click();
    await flushPromises();

    expect(lifecycle.counts.bookmark).toEqual({ mounts: 1, unmounts: 0 });
    expect(lifecycle.counts.history).toEqual({ mounts: 1, unmounts: 0 });
  });

  it('falls back to Bookmarks when a saved tab no longer exists and does not expose the retired currency tab', async () => {
    stubChromeStorage({ isCollapsed: false, activeTab: 'currency' });

    const { container } = mountVue(Sidebar);
    await flushPromises();

    expect(container.querySelector('[data-sidebar-tab="currency"]')).toBeNull();
    expect(lifecycle.counts.bookmark).toEqual({ mounts: 1, unmounts: 0 });
    const bookmarkStub = container.querySelector<HTMLElement>('[data-pane-stub="bookmark"]')!;
    expect(bookmarkStub.style.display).not.toBe('none');
  });

  it('does not render the BookmarkPane empty state before initial collection loading finishes', async () => {
    let resolveCollection!: () => void;
    bookmarkReadCollection.impl = () =>
      new Promise((resolve) => {
        resolveCollection = () => resolve({ ok: true, value: { groups: [], bookmarks: [] } });
      });

    const { default: RealBookmarkPane } = await vi.importActual<
      typeof import('@/components/sidebar/BookmarkPane.vue')
    >('@/components/sidebar/BookmarkPane.vue');

    const { container } = mountVue(RealBookmarkPane, { shadowPortal: true });
    await flushPromises();

    // While loading, the loading placeholder is rendered — NOT the "no bookmarks" empty message
    expect(container.textContent).toContain(t('bookmark.empty.loading'));
    expect(container.textContent).not.toContain(t('bookmark.empty.noBookmarks'));

    resolveCollection();
    await flushPromises();

    // After loading finishes with an empty collection, the empty state renders
    expect(container.textContent).not.toContain(t('bookmark.empty.loading'));
    expect(container.textContent).toContain(t('bookmark.empty.noBookmarks'));
  });

  it('exposes price comparison, result mod highlight/quick-filter, and left/right sidebar position controls in mounted SettingsPane', async () => {
    const { default: RealSettingsPane } = await vi.importActual<
      typeof import('@/components/sidebar/SettingsPane.vue')
    >('@/components/sidebar/SettingsPane.vue');

    const { container } = mountVue(RealSettingsPane);
    await vi.waitFor(() => {
      expect(container.querySelector('[data-settings-section="resultDisplay"]')).not.toBeNull();
    });
    await flushPromises();

    // Verify rendered settings controls exist and match preference keys
    expect(DEFAULT_PREFERENCES).toHaveProperty('enablePriceComparison');
    expect(DEFAULT_PREFERENCES).toHaveProperty('enableResultModHighlight');
    expect(DEFAULT_PREFERENCES).toHaveProperty('enableResultModQuickFilter');
    expect(container.textContent).toContain('價格換算');
    expect(container.textContent).toContain('結果詞綴高亮');
    expect(container.textContent).toContain('結果詞綴快篩');

    expect(SIDEBAR_POSITION_OPTIONS.map((opt) => opt.value)).toEqual(['left', 'right']);
    expect(container.querySelector('[data-slot="toggle-group-item"][value="left"]')).not.toBeNull();
    expect(
      container.querySelector('[data-slot="toggle-group-item"][value="right"]'),
    ).not.toBeNull();
  });
});

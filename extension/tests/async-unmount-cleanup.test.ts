// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { DEFAULT_PREFERENCES } from '@/utils/preferences-contract';

const mockState = vi.hoisted(() => ({
  getPreferencesImpl: null as null | ((version: string) => Promise<any>),
  sendMessageImpl: null as null | ((type: string, data?: unknown) => Promise<any>),
  onMessageUnsub: vi.fn(),
}));

vi.mock('@/utils/trade-context', () => ({
  getPoeVersion: () => 'poe1',
  getTradeLeague: () => 'Standard',
}));

vi.mock('@/utils/preferences', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/preferences')>();
  return {
    ...actual,
    DEFAULT_PREFERENCES: { ...DEFAULT_PREFERENCES },
    getPreferences: vi.fn((version: string) => {
      if (mockState.getPreferencesImpl) return mockState.getPreferencesImpl(version);
      return Promise.resolve({
        ok: true,
        value: {
          read: () => ({ ...DEFAULT_PREFERENCES }),
          subscribe: vi.fn(() => vi.fn()),
          update: vi.fn(async () => ({ ok: true })),
        },
      });
    }),
  };
});

vi.mock('@/utils/extension-protocol', () => ({
  extensionMessaging: {
    sendMessage: vi.fn((type: string, data?: unknown) => {
      if (mockState.sendMessageImpl) return mockState.sendMessageImpl(type, data);
      return Promise.resolve(null);
    }),
    onMessage: vi.fn(() => mockState.onMessageUnsub),
  },
}));

vi.mock('@/utils/trade-realms', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/trade-realms')>();
  return {
    ...actual,
    isPriceConversionSupported: () => true,
  };
});

vi.mock('@/utils/live-search-resume-store', () => ({
  createLiveSearchResumeStore: () => ({
    read: vi.fn(async () => ({ ok: true, value: { identities: [] } })),
    subscribe: vi.fn(() => vi.fn()),
    clear: vi.fn(async () => ({ ok: true })),
  }),
}));

vi.mock('@/utils/bookmark-messaging', () => ({
  createChromeBookmarkClient: () => ({
    readCollection: vi.fn(async () => ({ ok: true, value: { bookmarks: [], groups: [] } })),
    subscribe: vi.fn(() => () => {}),
    execute: vi.fn(async () => ({ ok: true })),
  }),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('Async onMounted unmount guards (#60)', () => {
  let container: HTMLElement;
  let activeApp: App | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    mockState.getPreferencesImpl = null;
    mockState.sendMessageImpl = null;
    container = document.createElement('div');
    document.body.appendChild(container);
    (globalThis as any).chrome = {
      runtime: {
        getManifest: () => ({ version: '1.0.0' }),
        getURL: (p: string) => p,
      },
      storage: {
        local: {
          get: vi.fn(async () => ({})),
          set: vi.fn(async () => undefined),
        },
        onChanged: {
          addListener: vi.fn(),
          removeListener: vi.fn(),
        },
      },
    };
  });

  afterEach(() => {
    if (activeApp) {
      activeApp.unmount();
      activeApp = null;
    }
    container.remove();
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  it('ToolsPane leaves zero active intervals when unmounted while refreshEconomyMetadata is pending', async () => {
    vi.useFakeTimers();
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');
    const pendingEconomy = deferred<any>();
    mockState.sendMessageImpl = () => pendingEconomy.promise;

    const ToolsPane = (await import('@/components/sidebar/ToolsPane.vue')).default;
    activeApp = createApp(ToolsPane);
    activeApp.mount(container);
    await nextTick();

    activeApp.unmount();
    activeApp = null;

    pendingEconomy.resolve({
      updatedAt: Date.now(),
      source: 'cache',
      ttl: 60000,
      hasData: true,
      isExpired: false,
    });
    await Promise.resolve();
    await nextTick();

    expect(clearIntervalSpy).toHaveBeenCalledTimes(setIntervalSpy.mock.calls.length);
    expect(mockState.onMessageUnsub).toHaveBeenCalledTimes(1);
    setIntervalSpy.mockRestore();
    clearIntervalSpy.mockRestore();
  });

  it('useBookmarkWorkspace catches rejected workspace.start() without unhandled rejection', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { useBookmarkWorkspace } =
      await import('@/components/sidebar/bookmark-workspace/useBookmarkWorkspace');
    const { createFakeBookmarkWorkspaceHost } =
      await import('@/components/sidebar/bookmark-workspace/fake-host');
    const { createFakeBookmarkModel } = await import('./helpers/fake-bookmark-model');
    const { defineComponent, h } = await import('vue');

    const TestComp = defineComponent({
      setup() {
        useBookmarkWorkspace({
          version: 'poe1',
          host: createFakeBookmarkWorkspaceHost(),
          model: createFakeBookmarkModel(),
          alongside: async () => {
            throw new Error('pref failure');
          },
        });
        return () => h('div');
      },
    });

    activeApp = createApp(TestComp);
    activeApp.mount(container);
    await nextTick();
    await new Promise((r) => setTimeout(r, 10));

    expect(errorSpy).toHaveBeenCalledWith(
      '[PoeXD] Bookmark workspace 啟動失敗:',
      expect.any(Error),
    );
    errorSpy.mockRestore();
  });

  it('BookmarkPane does not subscribe preferences when unmounted while getPreferences is pending', async () => {
    const pendingPrefs = deferred<any>();
    const subscribeSpy = vi.fn(() => vi.fn());
    mockState.getPreferencesImpl = () => pendingPrefs.promise;

    const BookmarkPane = (await import('@/components/sidebar/BookmarkPane.vue')).default;
    activeApp = createApp(BookmarkPane);
    activeApp.mount(container);
    await nextTick();

    activeApp.unmount();
    activeApp = null;

    pendingPrefs.resolve({
      ok: true,
      value: {
        read: () => ({ ...DEFAULT_PREFERENCES }),
        subscribe: subscribeSpy,
        update: vi.fn(async () => ({ ok: true })),
      },
    });
    await Promise.resolve();
    await nextTick();

    expect(subscribeSpy).not.toHaveBeenCalled();
  });

  it('SettingsPane cancels pending focusRequest nextTick on unmount', async () => {
    const scrollSpy = vi
      .spyOn(HTMLElement.prototype, 'scrollIntoView')
      .mockImplementation(() => {});

    const SettingsPane = (await import('@/components/sidebar/SettingsPane.vue')).default;
    activeApp = createApp(SettingsPane, {
      focusRequest: { section: 'general', seq: 1 },
    });
    activeApp.mount(container);
    // Unmount immediately before the focusRequest post-flush nextTick runs
    activeApp.unmount();
    activeApp = null;
    await nextTick();
    await nextTick();

    expect(scrollSpy).not.toHaveBeenCalled();
    scrollSpy.mockRestore();
  });

  it('SettingsPane does not subscribe preferences when unmounted while getPreferences is pending', async () => {
    const pendingPrefs = deferred<any>();
    const subscribeSpy = vi.fn(() => vi.fn());
    mockState.getPreferencesImpl = () => pendingPrefs.promise;

    const SettingsPane = (await import('@/components/sidebar/SettingsPane.vue')).default;
    activeApp = createApp(SettingsPane);
    activeApp.mount(container);
    await nextTick();

    activeApp.unmount();
    activeApp = null;

    pendingPrefs.resolve({
      ok: true,
      value: {
        read: () => ({ ...DEFAULT_PREFERENCES }),
        subscribe: subscribeSpy,
        update: vi.fn(async () => ({ ok: true })),
      },
    });
    await Promise.resolve();
    await nextTick();

    expect(subscribeSpy).not.toHaveBeenCalled();
  });

  it('LiveSearchConsoleSettingsPane leaves zero preferences or storage listeners when unmounted mid-await', async () => {
    const pendingPrefs = deferred<any>();
    const subscribeSpy = vi.fn(() => vi.fn());
    mockState.getPreferencesImpl = () => pendingPrefs.promise;

    const winAddSpy = vi.spyOn(window, 'addEventListener');
    const winRemoveSpy = vi.spyOn(window, 'removeEventListener');

    const LiveSearchConsoleSettingsPane = (
      await import('@/components/sidebar/LiveSearchConsoleSettingsPane.vue')
    ).default;
    activeApp = createApp(LiveSearchConsoleSettingsPane);
    activeApp.mount(container);
    await nextTick();

    activeApp.unmount();
    activeApp = null;

    pendingPrefs.resolve({
      ok: true,
      value: {
        read: () => ({ ...DEFAULT_PREFERENCES }),
        subscribe: subscribeSpy,
        update: vi.fn(async () => ({ ok: true })),
      },
    });
    await Promise.resolve();
    await nextTick();

    expect(subscribeSpy).not.toHaveBeenCalled();
    const storageAdds = winAddSpy.mock.calls.filter(([e]) => e === 'storage').length;
    const storageRemoves = winRemoveSpy.mock.calls.filter(([e]) => e === 'storage').length;
    expect(storageRemoves).toBeGreaterThanOrEqual(storageAdds);

    winAddSpy.mockRestore();
    winRemoveSpy.mockRestore();
  });

  it('LiveSearchPrimaryPane does not subscribe preferences when unmounted mid-await', async () => {
    const pendingPrefs = deferred<any>();
    const subscribeSpy = vi.fn(() => vi.fn());
    mockState.getPreferencesImpl = () => pendingPrefs.promise;

    const LiveSearchPrimaryPane = (await import('@/components/sidebar/LiveSearchPrimaryPane.vue'))
      .default;
    activeApp = createApp(LiveSearchPrimaryPane);
    activeApp.mount(container);
    await nextTick();

    activeApp.unmount();
    activeApp = null;

    pendingPrefs.resolve({
      ok: true,
      value: {
        read: () => ({ ...DEFAULT_PREFERENCES }),
        subscribe: subscribeSpy,
        update: vi.fn(async () => ({ ok: true })),
      },
    });
    await Promise.resolve();
    await nextTick();

    expect(subscribeSpy).not.toHaveBeenCalled();
  });

  it('Popup App does not subscribe preferences when unmounted while getPreferences is pending', async () => {
    const pendingPrefs = deferred<any>();
    const subscribeSpy = vi.fn(() => vi.fn());
    mockState.getPreferencesImpl = () => pendingPrefs.promise;

    const PopupApp = (await import('@/entrypoints/popup/App.vue')).default;
    activeApp = createApp(PopupApp);
    activeApp.mount(container);
    await nextTick();

    activeApp.unmount();
    activeApp = null;

    pendingPrefs.resolve({
      ok: true,
      value: {
        read: () => ({ ...DEFAULT_PREFERENCES }),
        subscribe: subscribeSpy,
        update: vi.fn(async () => ({ ok: true })),
      },
    });
    await Promise.resolve();
    await nextTick();

    expect(subscribeSpy).not.toHaveBeenCalled();
  });

  it('SettingsPane hydrating stored enableDataUpdate=false never sends dataUpdate:reset, but explicit toggle does (#61)', async () => {
    const sentMessages: string[] = [];
    mockState.sendMessageImpl = async (type: string) => {
      sentMessages.push(type);
      if (type === 'dataUpdate:status' || type === 'dataUpdate:reset') {
        return { enabled: false, batches: [] };
      }
      return false;
    };

    const storedPrefs = { ...DEFAULT_PREFERENCES, enableDataUpdate: false };
    mockState.getPreferencesImpl = async () => ({
      ok: true,
      value: {
        read: () => ({ ...storedPrefs }),
        subscribe: (cb: (snap: typeof storedPrefs) => void) => {
          cb({ ...storedPrefs });
          return () => {};
        },
        update: vi.fn(async (changes: Partial<typeof storedPrefs>) => {
          Object.assign(storedPrefs, changes);
          return { ok: true, changed: true };
        }),
      },
    });

    const SettingsPane = (await import('@/components/sidebar/SettingsPane.vue')).default;
    activeApp = createApp(SettingsPane);
    activeApp.mount(container);
    await nextTick();
    await new Promise((r) => setTimeout(r, 20));
    await nextTick();

    expect(sentMessages).not.toContain('dataUpdate:reset');

    // Explicitly toggle enabled -> true, then disabled -> false
    const toggle = container.querySelector<HTMLButtonElement>('#enable-data-update')!;
    expect(toggle).not.toBeNull();
    toggle.click();
    await nextTick();
    await new Promise((r) => setTimeout(r, 10));
    toggle.click();
    await nextTick();
    await new Promise((r) => setTimeout(r, 10));

    expect(sentMessages).toContain('dataUpdate:reset');
  });
});

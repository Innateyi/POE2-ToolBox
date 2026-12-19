// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, shallowRef } from 'vue';
import { SIDEBAR_LAYOUT_TRANSITION_MS } from '@/utils/sidebar-motion';
import { dispatchPoeEvent, listenPoeEvent } from '@/utils/event-contracts';
import { NO_ONBOARDING, type OnboardingState, type OnboardingStore } from '@/utils/onboarding';
import { createVersionedStorageKeys } from '@/utils/storage-contracts';
import { createPreferencesModule, createInMemoryPreferencesStorage } from '@/utils/preferences';
import { useSidebarCollapseAnimation } from '@/components/sidebar/composables/useSidebarCollapseAnimation';
import { useLiveSearchArrivalFeedback } from '@/components/sidebar/composables/useLiveSearchArrivalFeedback';
import { useAffixModalHost } from '@/components/sidebar/composables/useAffixModalHost';
import { useSidebarOnboarding } from '@/components/sidebar/composables/useSidebarOnboarding';
import { useSidebarPreferencesSync } from '@/components/sidebar/composables/useSidebarPreferencesSync';
import {
  cleanupTrackedVueResources,
  flushPromises,
  runInScope,
  withSetup,
} from './helpers/vue-test';

const prewarmedRef = vi.hoisted(() => ({ current: null as { value: boolean } | null }));
vi.mock('@/utils/affix-lexicon', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/affix-lexicon')>();
  const { shallowRef: sr } = await import('vue');
  const r = sr(false);
  prewarmedRef.current = r;
  return {
    ...actual,
    getAffixSelectorPrewarmedRef: () => r,
  };
});

const prefModuleHolder = vi.hoisted(() => ({
  loader: null as null | (() => Promise<any>),
}));
vi.mock('@/utils/preferences', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/preferences')>();
  return {
    ...actual,
    getPreferences: vi.fn(async () => {
      if (prefModuleHolder.loader) return prefModuleHolder.loader();
      return actual.createPreferencesModule('poe1', actual.createInMemoryPreferencesStorage());
    }),
  };
});

const arrivalListeners = vi.hoisted(() => new Set<() => void>());
vi.mock('@/utils/extension-protocol', () => ({
  extensionMessaging: {
    onMessage: vi.fn((name: string, cb: () => void) => {
      if (name === 'liveSearch:notifyArrival') {
        arrivalListeners.add(cb);
        return () => arrivalListeners.delete(cb);
      }
      return () => {};
    }),
  },
}));

describe('useSidebarCollapseAnimation', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanupTrackedVueResources();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('animates collapse/expand, keeps panel visible until finish, and cleans up on dispose', async () => {
    const isCollapsed = shallowRef(false);
    const sidebarPosition = shallowRef<'left' | 'right'>('left');
    const wrapperEl = shallowRef<HTMLElement | null>(document.createElement('div'));
    let onFinishCb = null as (() => void) | null;
    const cancelSpy = vi.fn();
    const animateSpy = vi.fn(() => {
      const anim = {
        cancel: cancelSpy,
        finished: Promise.resolve(),
        set onfinish(fn: (() => void) | null) {
          onFinishCb = fn;
        },
      };
      return anim as unknown as Animation;
    });
    wrapperEl.value!.animate = animateSpy;

    const { result, stop } = runInScope(() =>
      useSidebarCollapseAnimation({
        wrapperEl,
        isCollapsed,
        sidebarPosition,
      }),
    );

    expect(result.showCollapsedTab.value).toBe(false);
    result.playCollapseAnimation(true);
    isCollapsed.value = true;

    expect(result.collapseAnimation.value).toBe('collapsing');
    expect(result.showCollapsedTab.value).toBe(false);

    await nextTick();
    expect(animateSpy).toHaveBeenCalledTimes(1);

    onFinishCb?.();
    expect(result.collapseAnimation.value).toBeNull();
    expect(result.showCollapsedTab.value).toBe(true);
    expect(cancelSpy).toHaveBeenCalledTimes(1);

    // Expanding animation should cancel cleanly on scope dispose
    result.playCollapseAnimation(false);
    isCollapsed.value = false;
    await nextTick();
    expect(result.collapseAnimation.value).toBe('expanding');
    stop();
    expect(cancelSpy).toHaveBeenCalledTimes(2);
    expect(result.collapseAnimation.value).toBeNull();
  });

  it('skips animation when prefers-reduced-motion is enabled and finishes via fallback timer otherwise', async () => {
    const isCollapsed = shallowRef(false);
    const sidebarPosition = shallowRef<'left' | 'right'>('right');
    const wrapperEl = shallowRef<HTMLElement | null>(document.createElement('div'));

    const matchMediaSpy = vi
      .spyOn(window, 'matchMedia')
      .mockReturnValue({ matches: true } as MediaQueryList);

    const { result } = runInScope(() =>
      useSidebarCollapseAnimation({
        wrapperEl,
        isCollapsed,
        sidebarPosition,
      }),
    );

    result.playCollapseAnimation(true);
    expect(result.collapseAnimation.value).toBeNull();

    matchMediaSpy.mockReturnValue({ matches: false } as MediaQueryList);
    result.playCollapseAnimation(true);
    expect(result.collapseAnimation.value).toBe('collapsing');
    vi.advanceTimersByTime(SIDEBAR_LAYOUT_TRANSITION_MS + 100);
    expect(result.collapseAnimation.value).toBeNull();
  });
});

describe('useLiveSearchArrivalFeedback', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    arrivalListeners.clear();
  });

  afterEach(() => {
    cleanupTrackedVueResources();
    vi.useRealTimers();
    arrivalListeners.clear();
  });

  it('pulses isArrivalActive for 1200ms on primary console messages and cleans up on dispose', async () => {
    const { result, stop } = runInScope(() =>
      useLiveSearchArrivalFeedback({
        pageRole: 'live-search-primary',
        initialArrivalSignal: true,
      }),
    );

    expect(arrivalListeners.size).toBe(1);
    await nextTick();
    expect(result.isArrivalActive.value).toBe(true);

    vi.advanceTimersByTime(1200);
    expect(result.isArrivalActive.value).toBe(false);

    // Incoming message re-triggers pulse
    arrivalListeners.forEach((cb) => cb());
    await nextTick();
    expect(result.isArrivalActive.value).toBe(true);

    stop();
    expect(arrivalListeners.size).toBe(0);
  });

  it('does not subscribe on normal pages and reactively subscribes/unsubscribes when pageRole changes', async () => {
    const pageRole = shallowRef<'normal' | 'live-search-primary'>('normal');
    const { result } = runInScope(() =>
      useLiveSearchArrivalFeedback({
        pageRole,
        initialArrivalSignal: true,
      }),
    );

    expect(arrivalListeners.size).toBe(0);
    result.triggerArrivalFeedback();
    await nextTick();
    expect(result.isArrivalActive.value).toBe(false);

    pageRole.value = 'live-search-primary';
    await nextTick();
    await nextTick();
    expect(arrivalListeners.size).toBe(1);
    expect(result.isArrivalActive.value).toBe(true);

    pageRole.value = 'normal';
    await nextTick();
    expect(arrivalListeners.size).toBe(0);
    expect(result.isArrivalActive.value).toBe(false);
  });
});

describe('useAffixModalHost', () => {
  beforeEach(() => {
    if (prewarmedRef.current) prewarmedRef.current.value = false;
  });

  afterEach(() => {
    cleanupTrackedVueResources();
    vi.restoreAllMocks();
  });

  it('mounts affix pane on prewarm (one-shot), handles open/close events, Escape guard, and cleans up on dispose', async () => {
    const pageRole = shallowRef<'normal' | 'live-search-primary'>('normal');
    const affixDemoMode = shallowRef(false);
    const isSharedDialogOpen = shallowRef(false);
    const modalActiveEvents: boolean[] = [];
    const removeModalActive = listenPoeEvent('poexd-modal-active-changed', (active) => {
      modalActiveEvents.push(active);
    });

    const { result, unmount } = withSetup(() =>
      useAffixModalHost({
        pageRole,
        affixDemoMode,
        isSharedDialogOpen,
      }),
    );

    expect(result.isAffixPaneMounted.value).toBe(false);
    prewarmedRef.current!.value = true;
    await nextTick();
    expect(result.isAffixPaneMounted.value).toBe(true);

    // Open via event
    dispatchPoeEvent('poexd-open-affix-modal', { groupIndex: 2 });
    await nextTick();
    expect(result.isModalOpen.value).toBe(true);
    expect(result.targetGroupIndex.value).toBe(2);
    expect(modalActiveEvents).toEqual([true]);

    // Escape ignored while shared dialog is open
    isSharedDialogOpen.value = true;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(result.isModalOpen.value).toBe(true);

    // Escape closes when shared/type dialogs are closed
    isSharedDialogOpen.value = false;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(result.isModalOpen.value).toBe(false);
    expect(modalActiveEvents).toEqual([true, false]);

    // Overlay mousedown + mouseup closes modal
    result.openAffixModal(1);
    await nextTick();
    expect(result.isModalOpen.value).toBe(true);
    result.handleOverlayMousedown();
    result.handleOverlayMouseup();
    await nextTick();
    expect(result.isModalOpen.value).toBe(false);

    // Demo mode blocks external close events
    result.openAffixModal(0);
    affixDemoMode.value = true;
    dispatchPoeEvent('poexd-close-affix-modal');
    expect(result.isModalOpen.value).toBe(true);

    unmount();
    removeModalActive();
    // Listener removed after unmount
    affixDemoMode.value = false;
    dispatchPoeEvent('poexd-open-affix-modal', { groupIndex: 5 });
    expect(result.targetGroupIndex.value).toBe(0);
  });
});

describe('useSidebarOnboarding', () => {
  afterEach(() => {
    cleanupTrackedVueResources();
  });

  it('tracks expand hint and auto-starts tour once when sidebar expands', async () => {
    let state: OnboardingState = {
      ...NO_ONBOARDING,
      expandHintPending: true,
      tourPending: true,
      updatePending: true,
      lastSeenVersion: '1.15.0',
    };
    const listeners = new Set<(next: OnboardingState) => void>();
    const updateCalls: number[] = [];
    const store: OnboardingStore = {
      read: vi.fn(async () => state),
      update: vi.fn(async (mutate) => {
        updateCalls.push(1);
        state = mutate(state);
        listeners.forEach((l) => l(state));
        return state;
      }),
      subscribe: vi.fn((cb) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      }),
    };

    const isCollapsed = shallowRef(true);
    const sidebarStateReady = shallowRef(true);
    const preferencesReady = shallowRef(true);
    const onStartTour = vi.fn();

    const { result, unmount } = withSetup(() =>
      useSidebarOnboarding({
        pageRole: 'normal',
        sidebarStateReady,
        preferencesReady,
        isCollapsed,
        appVersion: 'v1.15.1',
        onStartTour,
        store,
      }),
    );

    await flushPromises();
    expect(result.showExpandHint.value).toBe(true);
    // Tour pending suppresses update notice until tour starts
    expect(result.showUpdateNotice.value).toBe(false);

    // Expanding triggers expandHint seen + auto-start tour once
    isCollapsed.value = false;
    await flushPromises();
    expect(result.showExpandHint.value).toBe(false);
    expect(onStartTour).toHaveBeenCalledTimes(1);
    expect(result.showUpdateNotice.value).toBe(true);

    // Dismissing update notice persists through store
    result.dismissUpdateNotice();
    await flushPromises();
    expect(result.showUpdateNotice.value).toBe(false);

    // Re-collapsing and re-expanding never starts tour a second time
    isCollapsed.value = true;
    await nextTick();
    isCollapsed.value = false;
    await flushPromises();
    expect(onStartTour).toHaveBeenCalledTimes(1);

    unmount();
    expect(listeners.size).toBe(0);
  });

  it('offers the Sidebar Pinning choice after the tour, once, to fresh installs only', async () => {
    let state: OnboardingState = {
      ...NO_ONBOARDING,
      tourPending: true,
      pinChoicePending: true,
    };
    const store: OnboardingStore = {
      read: vi.fn(async () => state),
      update: vi.fn(async (mutate) => {
        state = mutate(state);
        return state;
      }),
      subscribe: vi.fn(() => () => {}),
    };
    const isCollapsed = shallowRef(true);
    const guideActive = shallowRef(false);
    const onPinChoice = vi.fn();
    const { result, unmount } = withSetup(() =>
      useSidebarOnboarding({
        pageRole: 'normal',
        sidebarStateReady: true,
        preferencesReady: true,
        isCollapsed,
        appVersion: 'v1.15.1',
        onStartTour: () => {
          guideActive.value = true;
        },
        guideActive,
        onPinChoice,
        store,
      }),
    );
    await flushPromises();
    expect(result.showPinChoice.value).toBe(false);

    // 第一次展開先跑導覽，導覽結束才出現選擇卡片
    isCollapsed.value = false;
    await flushPromises();
    expect(result.showPinChoice.value).toBe(false);
    guideActive.value = false;
    await nextTick();
    expect(result.showPinChoice.value).toBe(true);

    result.choosePinning(false);
    await flushPromises();
    expect(onPinChoice).toHaveBeenCalledWith(false);
    expect(result.showPinChoice.value).toBe(false);
    expect(state.pinChoicePending).toBeUndefined();
    unmount();
  });

  it('never offers the Sidebar Pinning choice to users without onboarding state', async () => {
    const store: OnboardingStore = {
      read: vi.fn(async () => NO_ONBOARDING),
      update: vi.fn(async () => NO_ONBOARDING),
      subscribe: vi.fn(() => () => {}),
    };
    const { result, unmount } = withSetup(() =>
      useSidebarOnboarding({
        pageRole: 'normal',
        sidebarStateReady: true,
        preferencesReady: true,
        isCollapsed: false,
        appVersion: 'v1.15.1',
        onStartTour: vi.fn(),
        store,
      }),
    );
    await flushPromises();
    expect(result.showPinChoice.value).toBe(false);
    unmount();
  });

  it('keeps a game-specific highlight pending for the other game after dismissing elsewhere', async () => {
    let state: OnboardingState = {
      ...NO_ONBOARDING,
      updatePending: true,
      lastSeenVersion: '1.18.0',
      highlightsSinceVersion: '1.17.1',
    };
    const store: OnboardingStore = {
      read: vi.fn(async () => state),
      update: vi.fn(async (mutate) => {
        state = mutate(state);
        return state;
      }),
      subscribe: vi.fn(() => () => {}),
    };
    const gameVersion = shallowRef<'poe1' | 'poe2'>('poe1');
    const { result } = withSetup(() =>
      useSidebarOnboarding({
        pageRole: 'normal',
        sidebarStateReady: true,
        preferencesReady: true,
        isCollapsed: false,
        appVersion: 'v1.18.0',
        gameVersion,
        onStartTour: vi.fn(),
        store,
      }),
    );
    await flushPromises();

    // PoE 1：1.18 只有 PoE 2 專屬項目，提示照常顯示但沒有項目
    expect(result.showUpdateNotice.value).toBe(true);
    expect(result.updateNoticeHighlights.value).toEqual([]);
    result.dismissUpdateNotice();
    await flushPromises();
    expect(state).toMatchObject({ updatePending: true, updateDismissedOn: 'poe1' });
    expect(result.showUpdateNotice.value).toBe(false);

    // 同版本（例如另一個 PoE 1 分頁）重複關閉，不應誤清 PoE 2 待看提示
    result.dismissUpdateNotice();
    await flushPromises();
    expect(state).toMatchObject({ updatePending: true, updateDismissedOn: 'poe1' });

    // PoE 2：只補看本版本專屬項目，關閉後整個結束
    gameVersion.value = 'poe2';
    expect(result.showUpdateNotice.value).toBe(true);
    expect(result.updateNoticeHighlights.value.map((h) => h.id)).toEqual(['rune-override']);
    result.dismissUpdateNotice();
    await flushPromises();
    expect(state).not.toHaveProperty('updatePending');
    expect(state).not.toHaveProperty('updateDismissedOn');
    expect(result.showUpdateNotice.value).toBe(false);
  });

  it('does not show an empty update notice on the second game when no game-specific highlights remain', async () => {
    const state: OnboardingState = {
      ...NO_ONBOARDING,
      updatePending: true,
      lastSeenVersion: '1.18.0',
      highlightsSinceVersion: '1.17.1',
      updateDismissedOn: 'poe2',
    };
    const store: OnboardingStore = {
      read: vi.fn(async () => state),
      update: vi.fn(async (mutate) => mutate(state)),
      subscribe: vi.fn(() => () => {}),
    };
    const { result } = withSetup(() =>
      useSidebarOnboarding({
        pageRole: 'normal',
        sidebarStateReady: true,
        preferencesReady: true,
        isCollapsed: false,
        appVersion: 'v1.18.0',
        gameVersion: 'poe1',
        onStartTour: vi.fn(),
        store,
      }),
    );
    await flushPromises();

    expect(result.updateNoticeHighlights.value).toEqual([]);
    expect(result.showUpdateNotice.value).toBe(false);
  });
});

describe('useSidebarPreferencesSync', () => {
  afterEach(() => {
    cleanupTrackedVueResources();
    prefModuleHolder.loader = null;
    vi.restoreAllMocks();
  });

  it('guards initial activeTab hydration from writing back to storage and persists subsequent tab changes', async () => {
    const keys = createVersionedStorageKeys('poe1');
    const storageData: Record<string, unknown> = {
      [keys.isCollapsed]: false,
      [keys.activeTab]: 'history',
    };
    const storageSetSpy = vi.fn(async (items: Record<string, unknown>) => {
      Object.assign(storageData, items);
    });
    const storageListeners = new Set<(changes: Record<string, any>) => void>();

    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async (keys: string[]) =>
            Object.fromEntries(keys.map((k) => [k, storageData[k]])),
          ),
          set: storageSetSpy,
        },
        onChanged: {
          addListener: vi.fn((fn: (changes: Record<string, any>) => void) =>
            storageListeners.add(fn),
          ),
          removeListener: vi.fn((fn: (changes: Record<string, any>) => void) =>
            storageListeners.delete(fn),
          ),
        },
      },
    });

    const prefsOutcome = await createPreferencesModule('poe1', createInMemoryPreferencesStorage());
    prefModuleHolder.loader = async () => prefsOutcome;

    const onExternalCollapseChange = vi.fn();
    const { result, unmount } = withSetup(() =>
      useSidebarPreferencesSync({
        version: 'poe1',
        onCollapsedTabTopChange: vi.fn(),
        onExternalCollapseChange,
      }),
    );

    await flushPromises();
    expect(result.sidebarStateReady.value).toBe(true);
    expect(result.activeTab.value).toBe('history');
    expect(result.isCollapsed.value).toBe(false);
    // Initial hydration MUST NOT write activeTab back to storage
    expect(storageSetSpy).not.toHaveBeenCalled();

    // User switches tab -> writes to storage
    result.setActiveTab('settings');
    await nextTick();
    expect(storageSetSpy).toHaveBeenCalledWith({ [keys.activeTab]: 'settings' });

    // External storage collapse change triggers callback and updates state
    storageListeners.forEach((l) => l({ [keys.isCollapsed]: { newValue: true } }));
    expect(onExternalCollapseChange).toHaveBeenCalledWith(true);
    expect(result.isCollapsed.value).toBe(true);

    unmount();
    expect(storageListeners.size).toBe(0);
  });

  const stubCollapseStorage = (storageData: Record<string, unknown>) => {
    const set = vi.fn(async (items: Record<string, unknown>) => {
      Object.assign(storageData, items);
    });
    const listeners = new Set<(changes: Record<string, any>) => void>();
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async (k: string[]) => Object.fromEntries(k.map((x) => [x, storageData[x]]))),
          set,
        },
        onChanged: {
          addListener: vi.fn((fn: (changes: Record<string, any>) => void) => listeners.add(fn)),
          removeListener: vi.fn((fn: (changes: Record<string, any>) => void) =>
            listeners.delete(fn),
          ),
        },
      },
    });
    return { set, listeners };
  };

  const loadUnpinnedPreferences = async () => {
    const outcome = await createPreferencesModule('poe1', createInMemoryPreferencesStorage());
    if (!outcome.ok) throw new Error('preferences unavailable');
    await outcome.value.update({ sidebarPinned: false });
    prefModuleHolder.loader = async () => outcome;
  };

  it('starts an unpinned sidebar collapsed and keeps its open state out of storage', async () => {
    const keys = createVersionedStorageKeys('poe1');
    const { set, listeners } = stubCollapseStorage({ [keys.isCollapsed]: false });
    await loadUnpinnedPreferences();
    const collapsedEvents: boolean[] = [];
    const stopListen = listenPoeEvent('poexd-sidebar-collapsed-changed', (v) => {
      collapsedEvents.push(v);
    });

    const { result, unmount } = withSetup(() =>
      useSidebarPreferencesSync({
        version: 'poe1',
        onCollapsedTabTopChange: vi.fn(),
        onExternalCollapseChange: vi.fn(),
      }),
    );
    await flushPromises();

    // 上次在釘住狀態下展開過，但未釘住時載入一律收合，並通知版面層收回
    expect(result.sidebarPinned.value).toBe(false);
    expect(result.isCollapsed.value).toBe(true);
    expect(collapsedEvents).toEqual([true]);

    result.toggleCollapse();
    expect(result.isCollapsed.value).toBe(false);
    expect(set).not.toHaveBeenCalledWith({ [keys.isCollapsed]: false });

    // 其他分頁改了收合狀態也不影響這個浮層
    listeners.forEach((l) => l({ [keys.isCollapsed]: { newValue: true } }));
    expect(result.isCollapsed.value).toBe(false);

    // 釘住時把目前展開狀態寫回，重新整理後維持常駐
    result.setSidebarPinned(true);
    await flushPromises();
    expect(set).toHaveBeenCalledWith({ [keys.isCollapsed]: false });
    expect(result.sidebarPinned.value).toBe(true);

    stopListen();
    unmount();
  });

  it('keeps the LiveSearch Primary Page sidebar pinned whatever the preference says', async () => {
    stubCollapseStorage({});
    await loadUnpinnedPreferences();

    const { result, unmount } = withSetup(() =>
      useSidebarPreferencesSync({
        version: 'poe1',
        alwaysPinned: true,
        onCollapsedTabTopChange: vi.fn(),
        onExternalCollapseChange: vi.fn(),
      }),
    );
    await flushPromises();
    expect(result.sidebarPinned.value).toBe(true);
    unmount();
  });
});

// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h, nextTick } from 'vue';
import PageGuideHost from '@/components/sidebar/page-guide/PageGuideHost.vue';
import { createPageGuideSession } from '@/components/sidebar/page-guide/usePageGuide';
import { useResumePlanState } from '@/components/sidebar/live-search/useResumePlanState';
import { createFakeResultBoardWorkspaceHost } from '@/components/sidebar/result-board-workspace/fake-host';
import { createResultBoardWorkspace } from '@/components/sidebar/result-board-workspace/workspace';
import { createInMemoryPreferencesStorage, createPreferencesModule } from '@/utils/preferences';
import {
  cleanupTrackedVueResources,
  flushPromises,
  mountVue,
  runInScope,
} from './helpers/vue-test';

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanupTrackedVueResources();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('Issue #70 modernization seams', () => {
  it('createPageGuideSession().dispose() unsubscribes preferences and cleans up effectScope', async () => {
    const prefsOutcome = await createPreferencesModule('poe1', createInMemoryPreferencesStorage());
    if (!prefsOutcome.ok) throw new Error('Failed to init preferences');
    const unsubscribeSpy = vi.fn();
    const prefs = {
      ...prefsOutcome.value,
      subscribe: vi.fn((listener: Parameters<typeof prefsOutcome.value.subscribe>[0]) => {
        const stop = prefsOutcome.value.subscribe(listener);
        return () => {
          unsubscribeSpy();
          stop();
        };
      }),
    };

    const session = createPageGuideSession({
      preferences: prefs,
      getEnvironment: () => ({ hostname: 'pathofexile.tw', browserLocale: 'zh-TW' }),
      requestDemo: vi.fn(async () => false),
      wait: async () => {},
      scrollIntoView: vi.fn(),
      revealResults: vi.fn(),
    });

    expect(prefs.subscribe).toHaveBeenCalledTimes(1);
    expect(unsubscribeSpy).toHaveBeenCalledTimes(0);

    session.dispose();
    expect(unsubscribeSpy).toHaveBeenCalledTimes(1);
    expect(session.state.mode).toBe('idle');
  });

  it('PageGuideHost settles without continuous 60fps rAF polling and re-measures on resize', async () => {
    const rafQueue: FrameRequestCallback[] = [];
    let rafCalls = 0;
    let nextId = 1;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafCalls += 1;
      rafQueue.push(cb);
      return nextId++;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    const drainRaf = () => {
      const batch = rafQueue.splice(0, rafQueue.length);
      for (const cb of batch) cb(performance.now());
    };

    const prefsOutcome = await createPreferencesModule('poe2', createInMemoryPreferencesStorage());
    if (!prefsOutcome.ok) throw new Error('Failed to init preferences');
    const guide = createPageGuideSession({
      preferences: prefsOutcome.value,
      getEnvironment: () => ({ hostname: 'pathofexile.tw', browserLocale: 'zh-TW' }),
      requestDemo: vi.fn(async () => false),
      wait: async () => {},
      scrollIntoView: vi.fn(),
      revealResults: vi.fn(),
    });

    const portal = document.createElement('div');
    document.body.appendChild(portal);
    mountVue({
      render: () => h(PageGuideHost, { portalTarget: portal, guide }),
    });

    await guide.startTour();
    await flushPromises();
    drainRaf();
    await nextTick();
    drainRaf();

    // Settled on step 1: zero further rAF frames should be queued at rest
    const settledCalls = rafCalls;
    expect(rafQueue).toHaveLength(0);

    // Triggering window resize schedules exactly one coalesced measurement frame
    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new Event('resize'));
    expect(rafQueue).toHaveLength(1);
    expect(rafCalls).toBe(settledCalls + 1);
    drainRaf();
    expect(rafQueue).toHaveLength(0);

    guide.dispose();
  });

  it('useResumePlanState subscribes once without duplicate initial reads and unsubscribes on dispose', () => {
    const unsubscribeSpy = vi.fn();
    const holder: { listener: ((snap: { hasPersistedPlan: boolean }) => void) | null } = {
      listener: null,
    };
    const readSpy = vi.fn(() => ({ hasPersistedPlan: true }));
    const subscribeSpy = vi.fn((fn: (snap: { hasPersistedPlan: boolean }) => void) => {
      holder.listener = fn;
      return unsubscribeSpy;
    });
    const clearSpy = vi.fn(async () => true);

    const { result, stop } = runInScope(() =>
      useResumePlanState({
        version: 'poe1',
        sourceController: {
          read: readSpy,
          subscribe: subscribeSpy,
          clearResumePlan: clearSpy,
        } as any,
      }),
    );

    expect(readSpy).toHaveBeenCalledTimes(1);
    expect(subscribeSpy).toHaveBeenCalledTimes(1);
    expect(result.hasPersistedPlan.value).toBe(true);

    holder.listener?.({ hasPersistedPlan: false });
    expect(result.hasPersistedPlan.value).toBe(false);

    stop();
    expect(unsubscribeSpy).toHaveBeenCalledTimes(1);
  });

  it('Result Board Workspace short-circuits projection until a surface needs it', () => {
    const workspace = createResultBoardWorkspace(createFakeResultBoardWorkspaceHost(), {
      version: 'poe1',
    });

    expect(workspace.projection.view.value).toBeNull();

    workspace.surfaces.attachSidebar();
    expect(workspace.projection.view.value).not.toBeNull();
    expect(workspace.projection.view.value?.filteredEntries).toEqual([]);

    workspace.surfaces.detachSidebar();
    expect(workspace.projection.view.value).toBeNull();
    workspace.dispose();
  });
});

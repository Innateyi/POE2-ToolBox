// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectScope } from 'vue';
import {
  createPageGuideSession,
  type PageGuideHost,
} from '@/components/sidebar/page-guide/usePageGuide';
import type { PageGuideTourStep } from '@/components/sidebar/page-guide/page-guide-tour';
import { useMercenaryPicker } from '@/components/injected/mercenary/useMercenaryPicker';
import { createMercenaryCatalog, type MercenaryDataFile } from '@/utils/mercenary-data';
import type { CriteriaOverlayFormSnapshot } from '@/utils/criteria-overlay';
import type { PageGuideDemoAction } from '@/utils/cross-world-rpc';
import { deferred, flushPromises } from './helpers/async-race-helpers';

function addVisibleElement(html: string): Element {
  const wrapper = document.createElement('div');
  wrapper.innerHTML = html;
  const el = wrapper.firstElementChild!;
  el.getBoundingClientRect = () =>
    ({
      top: 0,
      left: 0,
      width: 20,
      height: 20,
      right: 20,
      bottom: 20,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  document.body.appendChild(el);
  return el;
}

describe('usePageGuide async race hygiene (#66)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('triggers restore immediately when stop() runs while add-stat-filter requestDemo is in flight', async () => {
    const addDemo = deferred<boolean>();
    const actions: PageGuideDemoAction[] = [];
    const host: PageGuideHost = {
      getEnvironment: () => ({ hostname: 'www.pathofexile.com', browserLocale: 'zh-TW' }),
      requestDemo: vi.fn(async (action) => {
        actions.push(action);
        if (action === 'add-stat-filter') return addDemo.promise;
        return true;
      }),
      notify: vi.fn(),
      wait: async () => {},
      scrollIntoView: vi.fn(),
      revealResults: vi.fn(),
    };
    const steps: PageGuideTourStep[] = [
      {
        id: 'tier',
        targetId: 'tier-trigger',
        titleKey: 'pageGuide.tour.tier.title',
        bodyKey: 'pageGuide.tour.tier.body',
      },
    ];
    const session = createPageGuideSession(host, { steps });

    const tourPromise = session.startTour();
    await flushPromises();
    expect(actions).toEqual(['add-stat-filter']);

    await session.stop();
    expect(session.state.mode).toBe('idle');

    // Stale add-stat-filter settles after stop() -> must immediately restore
    addDemo.resolve(true);
    await tourPromise;
    await flushPromises();

    expect(actions).toEqual(['add-stat-filter', 'restore']);
    expect(session.state.mode).toBe('idle');
    expect(session.element.value).toBeNull();
  });

  it('triggers restore immediately when stop() runs during show-filters requestDemo in showStep', async () => {
    const showFiltersDemo = deferred<boolean>();
    const actions: PageGuideDemoAction[] = [];
    const host: PageGuideHost = {
      getEnvironment: () => ({ hostname: 'www.pathofexile.com', browserLocale: 'zh-TW' }),
      requestDemo: vi.fn(async (action) => {
        actions.push(action);
        if (action === 'show-filters') return showFiltersDemo.promise;
        return true;
      }),
      notify: vi.fn(),
      wait: async () => {},
      scrollIntoView: vi.fn(),
      revealResults: vi.fn(),
    };
    const steps: PageGuideTourStep[] = [
      {
        id: 'layout',
        needs: 'filters',
        titleKey: 'pageGuide.tour.affixSelector.title',
        bodyKey: 'pageGuide.tour.affixSelector.body',
      },
    ];
    const session = createPageGuideSession(host, { steps });

    const tourPromise = session.startTour();
    await flushPromises();
    expect(actions).toEqual(['show-filters']);

    await session.stop();
    showFiltersDemo.resolve(true);
    await tourPromise;
    await flushPromises();

    expect(actions).toEqual(['show-filters', 'restore']);
    expect(session.state.mode).toBe('idle');
  });

  it('triggers restore when stop() interrupts pointAt() during locate() requestDemo', async () => {
    const demoReq = deferred<boolean>();
    const actions: PageGuideDemoAction[] = [];
    const host: PageGuideHost = {
      getEnvironment: () => ({ hostname: 'www.pathofexile.com', browserLocale: 'zh-TW' }),
      requestDemo: vi.fn(async (action) => {
        actions.push(action);
        if (action === 'add-stat-filter') return demoReq.promise;
        return true;
      }),
      notify: vi.fn(),
      wait: async () => {},
      scrollIntoView: vi.fn(),
      revealResults: vi.fn(),
    };
    const session = createPageGuideSession(host, { steps: [] });

    const pointPromise = session.pointAt('tier-trigger', 'Tier');
    await flushPromises();
    expect(actions).toEqual(['add-stat-filter']);

    await session.stop();
    addVisibleElement('<span class="poexd-tier-trigger"></span>');
    demoReq.resolve(true);
    await pointPromise;
    await flushPromises();

    expect(actions).toEqual(['add-stat-filter', 'restore']);
    expect(session.state.mode).toBe('idle');
    expect(session.element.value).toBeNull();
  });

  it('stops active step demo BEFORE awaiting restoreDemo when jumping steps', async () => {
    const restoreReq = deferred<boolean>();
    const events: string[] = [];
    const closeAffixModal = vi.fn(() => events.push('closeAffixModal'));
    const host: PageGuideHost = {
      getEnvironment: () => ({ hostname: 'www.pathofexile.com', browserLocale: 'zh-TW' }),
      requestDemo: vi.fn(async (action) => {
        events.push(`requestDemo:${action}`);
        if (action === 'restore') return restoreReq.promise;
        if (action === 'add-stat-filter') {
          addVisibleElement(
            '<div data-poexd-page-guide-demo="true"><span class="poexd-tier-trigger" data-tier-slot-key="slot-1"></span></div>',
          );
        }
        return true;
      }),
      notify: vi.fn(),
      wait: async () => {},
      scrollIntoView: vi.fn(),
      revealResults: vi.fn(),
      closeAffixModal,
    };
    const steps: PageGuideTourStep[] = [
      {
        id: 'tier-step',
        targetId: 'tier-trigger',
        demo: 'tier-menu',
        titleKey: 'pageGuide.tour.tier.title',
        bodyKey: 'pageGuide.tour.tier.body',
      },
      {
        id: 'plain-step',
        titleKey: 'pageGuide.tour.affixSelector.title',
        bodyKey: 'pageGuide.tour.affixSelector.body',
      },
    ];
    const session = createPageGuideSession(host, { steps });

    await session.startTour();
    expect(session.demoState.tierMenuSlotKey).toBe('slot-1');

    // Jump to plain-step while restoreDemo is pending -> tierMenuSlotKey must be cleared synchronously before restore resolves
    const nextPromise = session.nextStep();
    expect(session.demoState.tierMenuSlotKey).toBeNull();
    expect(session.demoState.tierTriggerSlotKey).toBeNull();

    restoreReq.resolve(true);
    await nextPromise;
    expect(session.state.stepId).toBe('plain-step');
  });

  it('does not tear down a newer step activeDemoAction when an earlier show-filters settles late', async () => {
    const staleShowFilters = deferred<boolean>();
    const actions: PageGuideDemoAction[] = [];
    const host: PageGuideHost = {
      getEnvironment: () => ({ hostname: 'www.pathofexile.com', browserLocale: 'zh-TW' }),
      requestDemo: vi.fn(async (action) => {
        actions.push(action);
        if (action === 'show-filters') return staleShowFilters.promise;
        if (action === 'add-stat-filter') {
          const row = addVisibleElement('<div data-poexd-page-guide-demo="true"></div>');
          row.appendChild(addVisibleElement('<span class="poexd-tier-trigger"></span>'));
        }
        return true;
      }),
      notify: vi.fn(),
      wait: async () => {},
      scrollIntoView: vi.fn(),
      revealResults: vi.fn(),
    };
    const steps: PageGuideTourStep[] = [
      {
        id: 'layout',
        needs: 'filters',
        titleKey: 'pageGuide.tour.affixSelector.title',
        bodyKey: 'pageGuide.tour.affixSelector.body',
      },
      {
        id: 'tier',
        targetId: 'tier-trigger',
        titleKey: 'pageGuide.tour.tier.title',
        bodyKey: 'pageGuide.tour.tier.body',
      },
    ];
    const session = createPageGuideSession(host, { steps });

    const step0 = session.startTour();
    await flushPromises();
    expect(actions).toEqual(['show-filters']);

    // Jump to step 1 (add-stat-filter) which resolves quickly and establishes activeDemoAction
    await session.nextStep();
    expect(session.state.stepId).toBe('tier');
    expect(actions).toEqual(['show-filters', 'add-stat-filter']);

    // Earlier show-filters resolves late -> must NOT call restore and wipe out step 1's demo
    staleShowFilters.resolve(true);
    await step0;
    await flushPromises();
    expect(actions).toEqual(['show-filters', 'add-stat-filter']);
  });
});

const catalogData: MercenaryDataFile = {
  patch: '3.29.0',
  builds: [
    {
      tradeType: 'WarrantA',
      infamous: false,
      core: [0],
      main: [1],
      mainCount: 1,
      utility: [],
      utilityCount: 0,
    },
  ],
  skills: [
    { tradeId: 'mercenary.skill_1', slots: 'low', supports: [0] },
    { tradeId: 'mercenary.skill_2', slots: 'high', supports: [0] },
  ],
  supports: [{ tradeId: 'mercenary.support_10', tier: 1, family: 'Chain' }],
};

const catalogA = createMercenaryCatalog(catalogData, {
  patch: '3.29.0',
  builds: ['Build A'],
  skills: ['Skill A1', 'Skill A2'],
  supports: ['Chain A'],
});

const catalogB = createMercenaryCatalog(catalogData, {
  patch: '3.29.0',
  builds: ['Build B'],
  skills: ['Skill B1', 'Skill B2'],
  supports: ['Chain B'],
});

const emptyForm: CriteriaOverlayFormSnapshot = {
  name: null,
  type: 'WarrantA',
  disc: 'mercenary_warrant',
  term: null,
  stats: [],
};

describe('useMercenaryPicker async race hygiene (#66)', () => {
  it('discards superseded open() results and keeps loading true until the latest open settles', async () => {
    const firstCatalog = deferred<typeof catalogA>();
    const secondCatalog = deferred<typeof catalogB>();
    let call = 0;
    const loadCatalog = vi.fn(() => (++call === 1 ? firstCatalog.promise : secondCatalog.promise));
    const manager = {
      readFormSnapshot: vi.fn(async () => emptyForm),
      replaceStatGroup: vi.fn(async () => true),
      overlay: vi.fn(async () => true),
      updateStatGroup: vi.fn(async () => true),
    };

    const picker = useMercenaryPicker({ manager, loadCatalog });

    const p1 = picker.open({ mode: 'edit', groupIndex: 0 });
    const p2 = picker.open({ mode: 'batch' });

    // First (superseded) open rejects early -> must NOT flip loading=false or loadFailed=true
    firstCatalog.reject(new Error('stale error'));
    await p1;
    expect(picker.loading.value).toBe(true);
    expect(picker.loadFailed.value).toBe(false);
    expect(picker.mode.value).toBe('batch');

    // Second (current) open resolves -> populates catalogB and clears loading
    secondCatalog.resolve(catalogB);
    await p2;
    expect(picker.loading.value).toBe(false);
    expect(picker.loadFailed.value).toBe(false);
    expect(picker.catalog.value).toBe(catalogB);
    expect(picker.build.value?.name).toBe('Build B');
  });

  it('discards slower first open() resolving after faster second open()', async () => {
    const firstCatalog = deferred<typeof catalogA>();
    const secondCatalog = deferred<typeof catalogB>();
    let call = 0;
    const loadCatalog = vi.fn(() => (++call === 1 ? firstCatalog.promise : secondCatalog.promise));
    const manager = {
      readFormSnapshot: vi.fn(async () => emptyForm),
      replaceStatGroup: vi.fn(async () => true),
      overlay: vi.fn(async () => true),
      updateStatGroup: vi.fn(async () => true),
    };

    const picker = useMercenaryPicker({ manager, loadCatalog });

    const p1 = picker.open({ mode: 'edit', groupIndex: 0 });
    const p2 = picker.open({ mode: 'batch' });

    secondCatalog.resolve(catalogB);
    await p2;
    expect(picker.catalog.value).toBe(catalogB);

    firstCatalog.resolve(catalogA);
    await p1;
    expect(picker.catalog.value).toBe(catalogB);
    expect(picker.mode.value).toBe('batch');
  });

  it('ignores in-flight open() resolution after scope disposal', async () => {
    const pendingCatalog = deferred<typeof catalogA>();
    const manager = {
      readFormSnapshot: vi.fn(async () => emptyForm),
      replaceStatGroup: vi.fn(async () => true),
      overlay: vi.fn(async () => true),
      updateStatGroup: vi.fn(async () => true),
    };

    const scope = effectScope();
    const picker = scope.run(() =>
      useMercenaryPicker({ manager, loadCatalog: () => pendingCatalog.promise }),
    )!;

    const openPromise = picker.open({ mode: 'batch' });
    scope.stop();

    pendingCatalog.resolve(catalogA);
    await openPromise;
    expect(picker.catalog.value).toBeNull();
  });
});

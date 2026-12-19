// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, effectScope, h, nextTick, ref, shallowRef } from 'vue';
import { ConfigProvider } from 'reka-ui';
import type { ModTier } from '@/components/sidebar/types';
import { deferred, flushPromises } from './helpers/async-race-helpers';

const {
  displayLocaleRef,
  lexiconRevisionRef,
  mockEnsureAffixLexiconLoaded,
  mockGetHydratedModsByGroup,
  mockIsAffixLexiconReady,
  mockDecodeTradeSearchUrl,
  mockLoadTradeDictionaries,
  mockExtractQueryMetadata,
} = vi.hoisted(() => ({
  displayLocaleRef: { current: null as ReturnType<typeof shallowRef<string>> | null },
  lexiconRevisionRef: { current: null as ReturnType<typeof shallowRef<number>> | null },
  mockEnsureAffixLexiconLoaded: vi.fn<() => Promise<void>>(),
  mockGetHydratedModsByGroup: vi.fn<() => Record<string, ModTier[]>>(),
  mockIsAffixLexiconReady: vi.fn<() => boolean>(),
  mockDecodeTradeSearchUrl: vi.fn(),
  mockLoadTradeDictionaries: vi.fn(),
  mockExtractQueryMetadata: vi.fn(),
}));

vi.mock('@/utils/i18n', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/utils/i18n')>();
  return {
    ...original,
    getActiveDisplayLocaleRef: () => {
      displayLocaleRef.current ??= shallowRef('zh-TW');
      return displayLocaleRef.current;
    },
    getActiveDisplayLocale: () => displayLocaleRef.current?.value ?? 'zh-TW',
  };
});

vi.mock('@/utils/affix-lexicon', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/utils/affix-lexicon')>();
  return {
    ...original,
    ensureAffixLexiconLoaded: (...args: unknown[]) => mockEnsureAffixLexiconLoaded(...(args as [])),
    getHydratedModsByGroup: (...args: unknown[]) => mockGetHydratedModsByGroup(...(args as [])),
    isAffixLexiconReady: (...args: unknown[]) => mockIsAffixLexiconReady(...(args as [])),
    getAffixLexiconRevision: () => {
      lexiconRevisionRef.current ??= shallowRef(0);
      return lexiconRevisionRef.current;
    },
    translateAffixStat: () => null,
  };
});

vi.mock('@/utils/trade-url-codec', () => ({
  decodeTradeSearchUrl: (...args: unknown[]) => mockDecodeTradeSearchUrl(...args),
  extractQueryMetadata: (...args: unknown[]) => mockExtractQueryMetadata(...args),
}));

vi.mock('@/utils/trade-stat-dictionary', () => ({
  loadTradeDictionaries: (...args: unknown[]) => mockLoadTradeDictionaries(...args),
}));

import { useFilterData } from '@/components/sidebar/composables/useFilterData';
import { useFilterNavigation } from '@/components/sidebar/composables/useFilterNavigation';
import { useTradeSearchPreview } from '@/components/sidebar/composables/useTradeSearchPreview';
import FilterPane from '@/components/sidebar/FilterPane.vue';

describe('useFilterData async race & cleanup hygiene (#66)', () => {
  beforeEach(() => {
    displayLocaleRef.current = shallowRef('zh-TW');
    lexiconRevisionRef.current = shallowRef(0);
    mockEnsureAffixLexiconLoaded.mockReset();
    mockGetHydratedModsByGroup.mockReset();
    mockIsAffixLexiconReady.mockReset().mockReturnValue(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('cancels stale locale watcher load via onWatcherCleanup and handles errors cleanly', async () => {
    const loadEn = deferred<void>();
    const loadJa = deferred<void>();
    let call = 0;
    mockEnsureAffixLexiconLoaded.mockImplementation(() =>
      ++call === 1 ? loadEn.promise : loadJa.promise,
    );
    const jaMods: Record<string, ModTier[]> = {
      life: [
        { id: 'stat.life', level: '1', types: ['helmet'], displayTemplate: 'JA Life' } as ModTier,
      ],
    };
    mockGetHydratedModsByGroup.mockReturnValue(jaMods);

    const scope = effectScope();
    const filterData = scope.run(() => useFilterData('poe2', ref('helmet')))!;

    // Switch locale rapidly: en (slow) -> ja (fast)
    displayLocaleRef.current!.value = 'en';
    await nextTick();
    displayLocaleRef.current!.value = 'ja';
    await nextTick();

    loadJa.resolve();
    await flushPromises();
    expect(mockGetHydratedModsByGroup).toHaveBeenCalledTimes(1);
    expect(filterData.rawModsData.value).toBe(jaMods);

    // Earlier en request fails late -> cancelled by onWatcherCleanup, no hydration or error log
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    loadEn.reject(new Error('stale locale fetch'));
    await flushPromises();
    expect(mockGetHydratedModsByGroup).toHaveBeenCalledTimes(1);
    expect(errSpy).not.toHaveBeenCalled();

    scope.stop();
  });

  it('cancels in-flight loadData() when scope is disposed', async () => {
    const pending = deferred<void>();
    mockEnsureAffixLexiconLoaded.mockReturnValue(pending.promise);
    mockGetHydratedModsByGroup.mockReturnValue({
      life: [{ id: 'stat.life', level: '1', types: ['helmet'] } as ModTier],
    });

    const scope = effectScope();
    const filterData = scope.run(() => useFilterData('poe2', ref('helmet')))!;

    const loadPromise = filterData.loadData();
    expect(filterData.loading.value).toBe(true);

    scope.stop();
    pending.resolve();
    await loadPromise;

    expect(mockGetHydratedModsByGroup).not.toHaveBeenCalled();
    expect(filterData.rawModsData.value).toEqual({});
    expect(filterData.loading.value).toBe(true);
  });
});

describe('useFilterNavigation timer cancellation hygiene (#66)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('cancels previous category anchor scroll timer via onWatcherCleanup on rapid changes and dispose', async () => {
    const scope = effectScope();
    const nav = scope.run(() =>
      useFilterNavigation({
        groupedAffixes: ref([{ label: 'A' }, { label: 'B' }]),
        getCategoryLabel: (aff) => aff,
      }),
    )!;

    const anchor = document.createElement('button');
    anchor.className = 'anchor-btn-inline active';
    const scrollIntoView = vi.fn();
    anchor.scrollIntoView = scrollIntoView;
    const container = document.createElement('div');
    container.appendChild(anchor);
    nav.navAnchorsRef.value = container;

    nav.setCurrentActiveCategory('A');
    await nextTick();
    vi.advanceTimersByTime(30);
    nav.setCurrentActiveCategory('B');
    await nextTick();
    vi.advanceTimersByTime(30);
    // 60ms passed since 'A', but only 30ms since 'B' -> 'A' timer was cancelled
    expect(scrollIntoView).not.toHaveBeenCalled();

    vi.advanceTimersByTime(25);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);

    // Changing again and disposing before 50ms cancels the pending timer
    nav.setCurrentActiveCategory('A');
    await nextTick();
    scope.stop();
    vi.advanceTimersByTime(100);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it('cancels overlapping scrollToMod timers and cleans up on scope dispose', () => {
    const scope = effectScope();
    const expandCategory = vi.fn();
    const expandMod = vi.fn();
    const nav = scope.run(() =>
      useFilterNavigation({
        groupedAffixes: ref([{ label: 'normal' }]),
        expandCategory,
        expandMod,
        getCategoryLabel: () => 'normal',
      }),
    )!;

    const container = document.createElement('div');
    container.scrollTop = 0;
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 400,
      left: 0,
      right: 300,
      width: 300,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => {},
    });
    const modA = document.createElement('div');
    modA.id = 'mod_container_modA';
    vi.spyOn(modA, 'getBoundingClientRect').mockReturnValue({
      top: 120,
      bottom: 160,
      left: 0,
      right: 300,
      width: 300,
      height: 40,
      x: 0,
      y: 120,
      toJSON: () => {},
    });
    const modB = document.createElement('div');
    modB.id = 'mod_container_modB';
    vi.spyOn(modB, 'getBoundingClientRect').mockReturnValue({
      top: 320,
      bottom: 360,
      left: 0,
      right: 300,
      width: 300,
      height: 40,
      x: 0,
      y: 320,
      toJSON: () => {},
    });
    container.append(modA, modB);
    nav.scrollContainerRef.value = container;

    nav.scrollToMod('modA', 'normal');
    vi.advanceTimersByTime(30);
    nav.scrollToMod('modB', 'normal');
    vi.advanceTimersByTime(30);
    // modA's timer was cancelled; modB hasn't fired yet
    expect(container.scrollTop).toBe(0);

    vi.advanceTimersByTime(25);
    expect(container.scrollTop).toBe(320);

    // Calling again and disposing prevents post-dispose scroll
    container.scrollTop = 0;
    nav.scrollToMod('modA', 'normal');
    scope.stop();
    vi.advanceTimersByTime(100);
    expect(container.scrollTop).toBe(0);
  });
});

describe('useTradeSearchPreview async race, cache & dispose hygiene (#66)', () => {
  beforeEach(() => {
    mockDecodeTradeSearchUrl.mockReset();
    mockLoadTradeDictionaries.mockReset().mockResolvedValue(undefined);
    mockExtractQueryMetadata.mockReset().mockReturnValue({
      suggestedName: 'Mageblood',
      stats: [],
      filters: [],
    });
  });

  it('does not cache transient thrown decode errors so subsequent retry succeeds', async () => {
    const url = 'https://www.pathofexile.com/trade/search/Standard/transient-err';
    mockDecodeTradeSearchUrl.mockRejectedValueOnce(new Error('transient storage failure'));

    const preview = useTradeSearchPreview();
    await preview.loadPreview('item-1', url);

    expect(preview.activePreviewData.value).toMatchObject({ loading: false, isLegacy: true });
    expect(preview.previewCache.has(url)).toBe(false);

    mockDecodeTradeSearchUrl.mockResolvedValueOnce({
      gameVersion: 'poe1',
      league: 'Standard',
      query: { status: { option: 'online' } },
    });

    await preview.loadPreview('item-1', url);
    expect(preview.activePreviewData.value?.isLegacy).toBeUndefined();
    expect(preview.activePreviewData.value?.meta?.suggestedName).toBe('Mageblood');
    expect(preview.previewCache.has(url)).toBe(true);
  });

  it('bounds previewCache size and evicts oldest entries', async () => {
    mockDecodeTradeSearchUrl.mockResolvedValue({
      gameVersion: 'poe1',
      league: 'Standard',
      query: { status: { option: 'online' } },
    });

    const preview = useTradeSearchPreview({ maxCacheSize: 2 });
    const url1 = 'https://www.pathofexile.com/trade/search/Standard/u1';
    const url2 = 'https://www.pathofexile.com/trade/search/Standard/u2';
    const url3 = 'https://www.pathofexile.com/trade/search/Standard/u3';

    await preview.loadPreview('1', url1);
    await preview.loadPreview('2', url2);
    await preview.loadPreview('3', url3);

    expect(preview.previewCache.size).toBe(2);
    expect(preview.previewCache.has(url1)).toBe(false);
    expect(preview.previewCache.has(url2)).toBe(true);
    expect(preview.previewCache.has(url3)).toBe(true);
  });

  it('cancels in-flight preview loads on scope dispose', async () => {
    const decodePending = deferred<{
      gameVersion: 'poe1';
      league: string;
      query: Record<string, unknown>;
    }>();
    mockDecodeTradeSearchUrl.mockReturnValue(decodePending.promise);

    const scope = effectScope();
    const preview = scope.run(() => useTradeSearchPreview())!;

    const loadPromise = preview.loadPreview(
      'item-1',
      'https://www.pathofexile.com/trade/search/Standard/in-flight',
    );
    expect(preview.activePreviewData.value?.loading).toBe(true);

    scope.stop();
    expect(preview.activePreviewData.value).toBeNull();

    decodePending.resolve({
      gameVersion: 'poe1',
      league: 'Standard',
      query: { status: { option: 'online' } },
    });
    await loadPromise;

    expect(mockLoadTradeDictionaries).not.toHaveBeenCalled();
    expect(preview.activePreviewData.value).toBeNull();
  });
});

describe('FilterPane watcher setTimeout cleanup (#66)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockIsAffixLexiconReady.mockReturnValue(true);
    mockGetHydratedModsByGroup.mockReturnValue({
      life: [
        {
          id: 'stat.life',
          level: '1',
          types: ['body-armour'],
          displayTemplate: '+Maximum Life',
        } as ModTier,
      ],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('cancels the 60ms search-input focus timer via onWatcherCleanup when closed before firing', async () => {
    const isOpen = shallowRef(true);
    const host = document.createElement('div');
    document.body.appendChild(host);

    const app = createApp({
      setup() {
        return () =>
          h(ConfigProvider, { scrollBody: false }, () => [h(FilterPane, { isOpen: isOpen.value })]);
      },
    });
    app.mount(host);
    await flushPromises();

    const searchInput = host.querySelector<HTMLInputElement>('[data-filter-search]')!;
    expect(searchInput).not.toBeNull();
    const focusSpy = vi.spyOn(searchInput, 'focus');

    // Close before 60ms elapses -> onWatcherCleanup cancels the pending focus timer
    vi.advanceTimersByTime(30);
    isOpen.value = false;
    await nextTick();
    vi.advanceTimersByTime(100);
    expect(focusSpy).not.toHaveBeenCalled();

    // Reopen and let 60ms elapse -> focus runs once
    isOpen.value = true;
    await nextTick();
    vi.advanceTimersByTime(70);
    expect(focusSpy).toHaveBeenCalledTimes(1);

    app.unmount();
    host.remove();
  });
});

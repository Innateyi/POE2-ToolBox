// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.pathofexile.com/trade/search/Covens" }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { disposeResultBoardWorkspace } from '@/components/sidebar/result-board-workspace';
import { createApp, h, nextTick, ref } from 'vue';
import ResultBoardLoadControl from '@/components/sidebar/result-board/ResultBoardLoadControl.vue';
import ResultBoardPane from '@/components/sidebar/result-board/ResultBoardPane.vue';
import {
  mountResultBoardQuickFilterHost,
  RESULT_BOARD_SELLER_STRIP_HOST_TAG,
  type ResultBoardQuickFilterHost,
} from '@/entrypoints/content/logic/result-board-quick-filter-host';
import { ResultBoardRuntime } from '@/entrypoints/content/logic/result-board-runtime';
import {
  dispatchPoeEvent,
  listenPoeEvent,
  serializePoeFetchResponse,
} from '@/utils/event-contracts';
import { setActiveDisplayLocalePreference } from '@/utils/i18n';
import {
  serializeSearchResultSummary,
  serializeWhisperOutcome,
} from '@/utils/result-board/board-events';
import { TradeResultCache } from '@/utils/trade-result-cache';
import { rawResult, type RawResultOptions } from './helpers/result-board-fixtures';

const { runtimeHolder } = vi.hoisted(() => ({
  runtimeHolder: { current: undefined as ResultBoardRuntime | undefined },
}));

vi.mock('@/entrypoints/content/logic/result-board-runtime', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/entrypoints/content/logic/result-board-runtime')>();
  return {
    ...actual,
    getResultBoardRuntime: () => runtimeHolder.current!,
  };
});

vi.mock('@/entrypoints/content/logic/result-enhancement-host-port', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@/entrypoints/content/logic/result-enhancement-host-port')
    >();
  return {
    ...actual,
    fetchCurrencyRates: vi.fn(async () => ({
      primary: 'chaos',
      rates: { chaos: 1, divine: 200 },
    })),
  };
});

function setupOfficialDom(ids: string[], withTravelButtons = false) {
  document.body.innerHTML = `
    <div class="results">
      <div class="row row-total">Showing ${ids.length} results</div>
      <div class="resultset">
        ${ids
          .map(
            (id) =>
              `<div class="row" data-id="${id}">${
                withTravelButtons ? '<button type="button" class="direct-btn">Travel</button>' : ''
              }</div>`,
          )
          .join('')}
      </div>
    </div>`;
}

function deliverResults(
  cache: TradeResultCache,
  items: RawResultOptions[],
  options: { searchId?: string; resultCount?: number } = {},
) {
  const searchId = options.searchId ?? 's1';
  const results = items.map((opt) => rawResult({ ...opt, searchId }));
  dispatchPoeEvent(
    'poexd-search-result-summary',
    serializeSearchResultSummary({
      searchId,
      total: options.resultCount ?? results.length,
      resultCount: options.resultCount ?? results.length,
      inexact: false,
    }),
  );
  const detail = serializePoeFetchResponse({
    url: `https://www.pathofexile.com/api/trade/fetch/${results.map((r) => r.id).join(',')}?query=${searchId}`,
    data: { result: results },
  });
  dispatchPoeEvent('poexd-fetch-response', detail);
  cache.ingestFetchResponse(detail);
}

const flush = async () => {
  for (let i = 0; i < 4; i += 1) {
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

function getSellerStripShadow(): ShadowRoot {
  const host = document.querySelector(RESULT_BOARD_SELLER_STRIP_HOST_TAG);
  if (!host?.shadowRoot) throw new Error('Seller strip shadow host not mounted');
  return host.shadowRoot;
}

describe('Result Board UX enhancements', () => {
  let cache: TradeResultCache;
  let runtime: ResultBoardRuntime;
  let host: ResultBoardQuickFilterHost | undefined;
  let unmountApp: (() => void) | undefined;

  beforeEach(() => {
    setActiveDisplayLocalePreference('zh-TW');
    cache = new TradeResultCache();
    runtime = new ResultBoardRuntime(cache, document);
    runtimeHolder.current = runtime;
    runtime.setEnabled(true);
    document.body.innerHTML = '';
  });

  afterEach(() => {
    unmountApp?.();
    unmountApp = undefined;
    host?.dispose();
    host = undefined;
    disposeResultBoardWorkspace(runtime);
    runtime.cleanup();
    runtimeHolder.current = undefined;
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('shows delta badge and progress bar in ResultBoardLoadControl when retrievedCount increases', async () => {
    const retrievedCount = ref(10);
    const running = ref(true);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const app = createApp({
      render: () =>
        h(ResultBoardLoadControl, {
          retrievedCount: retrievedCount.value,
          listedCount: 100,
          hasSearchId: true,
          canLoadMore: true,
          loaderState: { running: running.value },
          loadPreset: 20,
        }),
    });
    app.mount(container);
    unmountApp = () => app.unmount();
    await flush();

    expect(container.querySelector('[data-board-count-delta]')).toBeNull();
    expect(container.querySelector('[data-board-load-progress]')).not.toBeNull();

    // First batch arrives (+10)
    retrievedCount.value = 20;
    await flush();
    expect(container.querySelector('[data-board-count-delta]')?.textContent?.trim()).toBe('+10');
    expect(container.querySelector('[data-board-status]')?.className).toContain('text-primary');

    // Second consecutive batch accumulates (+20)
    retrievedCount.value = 30;
    await flush();
    expect(container.querySelector('[data-board-count-delta]')?.textContent?.trim()).toBe('+20');

    // Stopping clears progress bar
    running.value = false;
    await flush();
    expect(container.querySelector('[data-board-load-progress]')).toBeNull();
  });

  it('shows delta badge on official sync banner when more results load while filtering', async () => {
    setupOfficialDom(['a1', 'a2', 'b1', 'b2']);
    deliverResults(
      cache,
      [
        { id: 'a1', account: 'Alpha', name: 'Ring A1', amount: 10 },
        { id: 'a2', account: 'Alpha', name: 'Ring A2', amount: 20 },
      ],
      { resultCount: 40 },
    );

    host = mountResultBoardQuickFilterHost({ runtime, doc: document });
    await flush();

    document.querySelector<HTMLButtonElement>('[data-board-official-seller-count-toggle]')!.click();
    await flush();

    const banner = document.querySelector('.poexd-board-sync-banner')!;
    const deltaEl = banner.querySelector<HTMLElement>('[data-board-sync-delta]')!;
    expect(deltaEl.hidden).toBe(true);

    // Deliver next batch on the same search
    const more = [
      rawResult({ id: 'b1', account: 'Beta', name: 'Ring B1', amount: 30, searchId: 's1' }),
      rawResult({ id: 'b2', account: 'Beta', name: 'Ring B2', amount: 40, searchId: 's1' }),
    ];
    const detail = serializePoeFetchResponse({
      url: 'https://www.pathofexile.com/api/trade/fetch/b1,b2?query=s1',
      data: { result: more },
    });
    dispatchPoeEvent('poexd-fetch-response', detail);
    cache.ingestFetchResponse(detail);
    await flush();

    expect(deltaEl.hidden).toBe(false);
    expect(deltaEl.textContent).toBe('+2');
  });

  it('shows toolbar reset button in Sidebar when active filters yield zero results in both item and seller modes', async () => {
    setupOfficialDom(['a1', 'b1']);
    deliverResults(cache, [
      { id: 'a1', account: 'Alpha', name: 'Ring A1', amount: 10 },
      { id: 'b1', account: 'Beta', name: 'Ring B1', amount: 20 },
    ]);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmountApp = () => app.unmount();
    await flush();

    // 1. Item mode with non-matching keyword shows toolbar reset button (after keyword debounce)
    runtime.filters.setKeyword('no-such-item-xyz');
    await new Promise((resolve) => setTimeout(resolve, 220));
    await flush();
    expect(container.querySelector('[data-board-filter-reset]')).not.toBeNull();
    expect(container.querySelector('[data-filter-empty-reset]')).not.toBeNull();

    container.querySelector<HTMLButtonElement>('[data-board-filter-reset]')!.click();
    await flush();
    expect(runtime.filters.getState().keyword).toBe('');
    expect(container.querySelector('[data-board-filter-reset]')).toBeNull();
    expect(container.querySelectorAll('[data-board-entry-id]')).toHaveLength(2);

    // 2. Seller mode with 0 qualifying sellers also shows toolbar reset button
    runtime.filters.setSellerThreshold(2);
    await flush();
    const sellerToolbarReset = container.querySelector<HTMLButtonElement>(
      '[data-board-filter-reset]',
    );
    expect(sellerToolbarReset).not.toBeNull();
    sellerToolbarReset!.click();
    await flush();
    expect(runtime.filters.getState().itemMinSellerCount).toBe(0);
    expect(container.querySelector('[data-board-filter-reset]')).toBeNull();
  });

  it('auto-copies stash search regex only when hideout travel API confirms success, and lights up copied state', async () => {
    setupOfficialDom(['a1', 'a2', 'b1', 'b2'], true);
    deliverResults(cache, [
      {
        id: 'a1',
        account: 'Alpha',
        name: 'Victory Nock',
        amount: 10,
        currency: 'chaos',
        stash: { name: 'Sale', x: 0, y: 0 },
      },
      {
        id: 'a2',
        account: 'Alpha',
        name: 'Gale Horn',
        amount: 20,
        currency: 'chaos',
        stash: { name: 'Sale', x: 1, y: 0 },
      },
      {
        id: 'b1',
        account: 'Beta',
        name: 'Shadow Song',
        amount: 15,
        currency: 'chaos',
        stash: { name: 'Dump', x: 0, y: 0 },
      },
      {
        id: 'b2',
        account: 'Beta',
        name: 'Doom Band',
        amount: 25,
        currency: 'chaos',
        stash: { name: 'Dump', x: 1, y: 0 },
      },
    ]);

    const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const toasts: { message: string; tone?: string }[] = [];
    const offToast = listenPoeEvent('poexd-toast', (detail) => {
      if (detail && typeof detail === 'object') {
        toasts.push(detail as { message: string; tone?: string });
      }
    });

    try {
      host = mountResultBoardQuickFilterHost({ runtime, doc: document });
      await flush();

      document
        .querySelector<HTMLButtonElement>('[data-board-official-seller-count-toggle]')!
        .click();
      await flush();

      const stripShadow = getSellerStripShadow();
      // Multi-seller chip rail uses ScrollArea Foundation with single-row horizontal flex layout
      expect(stripShadow.querySelector('[data-board-strip-sellers-scroll]')).not.toBeNull();
      expect(stripShadow.querySelector('[data-slot="scroll-area-viewport"]')).not.toBeNull();
      expect(stripShadow.querySelector('[data-board-strip-sellers]')?.className).toContain(
        'flex-nowrap',
      );

      stripShadow.querySelector<HTMLButtonElement>('[data-board-strip-seller="Alpha"]')!.click();
      await flush();

      // Clicking stash header toggles inline item picker directly
      const stashPickHeader = stripShadow.querySelector<HTMLButtonElement>(
        '[data-board-strip-pick-toggle]',
      )!;
      stashPickHeader.click();
      await flush();
      expect(stripShadow.querySelector('[data-board-strip-items]')).not.toBeNull();

      // Click travel on Alpha's stash row: clipboard must NOT be called before whisper API confirms
      const travelBtn = stripShadow.querySelector<HTMLButtonElement>(
        '[data-board-strip-stash-travel]',
      )!;
      travelBtn.click();
      await flush();
      expect(writeText).not.toHaveBeenCalled();

      // Simulate official whisper API confirming success (200 OK, success: true)
      dispatchPoeEvent(
        'poexd-whisper-outcome',
        serializeWhisperOutcome({ status: 200, success: true }),
      );
      await flush();

      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText.mock.calls[0][0]).toContain('Victory Nock');
      expect(writeText.mock.calls[0][0]).toContain('Gale Horn');
      expect(stripShadow.querySelector('[data-board-strip-copy-regex]')?.textContent).toContain(
        '已複製',
      );
      expect(toasts.some((toast) => toast.message.includes('已前往藏身處並複製'))).toBe(true);

      // Now test sold failure on Beta: must NOT auto-copy
      writeText.mockClear();
      stripShadow.querySelector<HTMLButtonElement>('[data-board-strip-seller="Beta"]')!.click();
      await flush();
      stripShadow.querySelector<HTMLButtonElement>('[data-board-strip-stash-travel]')!.click();
      await flush();
      dispatchPoeEvent(
        'poexd-whisper-outcome',
        serializeWhisperOutcome({ status: 400, success: false, code: 1 }),
      );
      await flush();
      expect(writeText).not.toHaveBeenCalled();
    } finally {
      offToast();
    }
  });

  it('omits duplicate load-more button in seller strip empty state and provides independent clear buttons on sync banner', async () => {
    setupOfficialDom(['a1', 'a2', 'b1']);
    deliverResults(
      cache,
      [
        { id: 'a1', account: 'Alpha', name: 'Crimson Ring', amount: 10 },
        { id: 'a2', account: 'Alpha', name: 'Crimson Amulet', amount: 20 },
        { id: 'b1', account: 'Beta', name: 'Jade Ring', amount: 15 },
      ],
      { resultCount: 50 },
    );

    host = mountResultBoardQuickFilterHost({ runtime, doc: document });
    await flush();

    // Turn on both seller filter (>= 3 -> 0 sellers) and secondary keyword filter
    runtime.filters.setOfficialSellerThreshold(3);
    runtime.filters.setKeyword('Crimson', 'official');
    await new Promise((resolve) => setTimeout(resolve, 220));
    await flush();

    // Seller strip empty state must NOT render duplicate load-more button (already in sync banner),
    // while keeping the lower-threshold shortcut (>= 2).
    const stripShadow = getSellerStripShadow();
    expect(stripShadow.querySelector('[data-board-strip-load-more]')).toBeNull();
    expect(stripShadow.querySelector('[data-board-strip-lower-min]')).not.toBeNull();

    // Sync banner displays both clear buttons independently in deterministic left-to-right order
    const banner = document.querySelector('.poexd-board-sync-banner')!;
    const clearSecondaryBtn = banner.querySelector<HTMLButtonElement>(
      '[data-board-sync-clear-secondary]',
    )!;
    const clearSellerBtn = banner.querySelector<HTMLButtonElement>(
      '[data-board-sync-clear-seller]',
    )!;
    expect(clearSecondaryBtn.hidden).toBe(false);
    expect(clearSellerBtn.hidden).toBe(false);
    expect(clearSecondaryBtn.nextElementSibling).toBe(clearSellerBtn);

    // Clear secondary filter only: seller filter stays active
    clearSecondaryBtn.click();
    await flush();
    expect(runtime.filters.getState().keyword).toBe('');
    expect(runtime.filters.getState().itemMinSellerCount).toBe(3);
    expect(banner.querySelector('[data-board-sync-clear-secondary]')).toBeNull();
    expect(banner.querySelector('[data-board-sync-clear-seller]')).not.toBeNull();

    // Clear seller filter: banner disappears and official rows restore
    clearSellerBtn.click();
    await flush();
    expect(runtime.filters.getState().itemMinSellerCount).toBe(0);
    expect(document.querySelector('.poexd-board-sync-banner')).toBeNull();
  });

  it('preserves auto-copy callback after a timed-out travel retry on the same id and uses latest picks', async () => {
    let now = 1_000;
    runtime.cleanup();
    runtime = new ResultBoardRuntime(cache, document, () => now);
    runtimeHolder.current = runtime;
    runtime.setEnabled(true);

    setupOfficialDom(['a1', 'a2'], true);
    deliverResults(cache, [
      {
        id: 'a1',
        account: 'Alpha',
        name: 'Victory Nock',
        amount: 10,
        currency: 'chaos',
        stash: { name: 'Sale', x: 0, y: 0 },
      },
      {
        id: 'a2',
        account: 'Alpha',
        name: 'Gale Horn',
        amount: 20,
        currency: 'chaos',
        stash: { name: 'Sale', x: 1, y: 0 },
      },
    ]);

    const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    host = mountResultBoardQuickFilterHost({ runtime, doc: document });
    await flush();
    document.querySelector<HTMLButtonElement>('[data-board-official-seller-count-toggle]')!.click();
    await flush();

    const stripShadow = getSellerStripShadow();
    // 1st click on a1: never receives whisper response -> expires after > 20s
    stripShadow.querySelector<HTMLButtonElement>('[data-board-strip-stash-travel]')!.click();
    await flush();
    now += 25_000;
    // Wait for cooldown timer or clear cooldown via a retry after cooldown
    await new Promise((resolve) => setTimeout(resolve, 1_250));

    // 2nd click on same a1 after expiry, then unpick a2 BEFORE whisper confirms
    stripShadow.querySelector<HTMLButtonElement>('[data-board-strip-stash-travel]')!.click();
    await flush();
    runtime.filters.togglePickedId('a2');
    await flush();

    dispatchPoeEvent(
      'poexd-whisper-outcome',
      serializeWhisperOutcome({ status: 200, success: true }),
    );
    await flush();

    // Must still invoke the new callback AND reflect the latest picked set (a1 only, not stale a2)
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain('Victory Nock');
    expect(writeText.mock.calls[0][0]).not.toContain('Gale Horn');
  });

  it('keeps count and total summary visible when a locked seller becomes the only qualifying seller', async () => {
    setupOfficialDom(['a1', 'a2', 'b1', 'b2']);
    deliverResults(cache, [
      { id: 'a1', account: 'Alpha', name: 'Ring A1', amount: 10, currency: 'chaos' },
      { id: 'a2', account: 'Alpha', name: 'Ring A2', amount: 20, currency: 'chaos' },
      { id: 'b1', account: 'Beta', name: 'Ring B1', amount: 30, currency: 'chaos' },
      { id: 'b2', account: 'Beta', name: 'Ring B2', amount: 40, currency: 'chaos' },
    ]);

    host = mountResultBoardQuickFilterHost({ runtime, doc: document });
    await flush();
    document.querySelector<HTMLButtonElement>('[data-board-official-seller-count-toggle]')!.click();
    await flush();

    const stripShadow = getSellerStripShadow();
    stripShadow.querySelector<HTMLButtonElement>('[data-board-strip-seller="Alpha"]')!.click();
    await flush();
    expect(stripShadow.querySelector('[data-board-strip-clear-seller]')).not.toBeNull();

    // Hide Beta so only Alpha remains while selectedSellerAccount is still 'Alpha'
    runtime.hideSeller('Beta');
    await flush();

    const selectedPanel = stripShadow.querySelector('[data-board-strip-selected-seller]')!;
    expect(selectedPanel.textContent).toContain('可直購 2 件');
    expect(selectedPanel.textContent).toContain('30');
    expect(stripShadow.querySelector('[data-board-strip-clear-seller]')).toBeNull();
  });

  it('persists loadPreset to chrome.storage.local when changed from official sync banner in sidebar-sync mode', async () => {
    const storageSet = vi.fn(async () => undefined);
    const prevChrome = (globalThis as { chrome?: unknown }).chrome;
    (globalThis as { chrome?: unknown }).chrome = {
      storage: {
        local: {
          get: vi.fn(async () => ({})),
          set: storageSet,
        },
      },
    };
    try {
      setupOfficialDom(['a1', 'a2']);
      deliverResults(
        cache,
        [
          { id: 'a1', account: 'Alpha', name: 'Ring A1', amount: 10 },
          { id: 'a2', account: 'Alpha', name: 'Ring A2', amount: 20 },
        ],
        { resultCount: 50 },
      );

      runtime.filters.setSellerThreshold(2);
      const container = document.createElement('div');
      document.body.appendChild(container);
      const app = createApp({ render: () => h(ResultBoardPane) });
      app.mount(container);
      unmountApp = () => app.unmount();
      await flush();

      // Enable sidebar-sync mode from Sidebar
      container.querySelector<HTMLButtonElement>('[data-board-sync-official]')!.click();
      await flush();

      const banner = document.querySelector('.poexd-board-sync-banner')!;
      banner.querySelector<HTMLButtonElement>('[data-board-sync-load-menu]')!.click();
      await flush();
      banner.querySelector<HTMLButtonElement>('[data-board-sync-load-option="30"]')!.click();
      await flush();

      expect(runtime.filters.getState().loadPreset).toBe(30);
      expect(storageSet).toHaveBeenCalledWith(
        expect.objectContaining({ resultBoardLoadPreset_poe1: 30 }),
      );
    } finally {
      (globalThis as { chrome?: unknown }).chrome = prevChrome;
    }
  });
});

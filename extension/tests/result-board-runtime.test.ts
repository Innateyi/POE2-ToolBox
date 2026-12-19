// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ResultBoardRuntime,
  TRAVEL_COOLDOWN_MS,
  TRAVEL_REFRESH_TIMEOUT_MS,
} from '@/entrypoints/content/logic/result-board-runtime';
import {
  dispatchPoeEvent,
  listenPoeEvent,
  serializePoeFetchResponse,
} from '@/utils/event-contracts';
import {
  serializeFetchFailure,
  serializeSearchResultSummary,
  serializeWhisperOutcome,
} from '@/utils/result-board/board-events';
import { TradeResultCache } from '@/utils/trade-result-cache';
import { markSimilarSearchId, setSimilarBatchActive } from '@/utils/similar-search-ids';

const SEARCH = 's1';

function officialPage(ids: string[], { loadMore = true } = {}) {
  document.body.innerHTML = `
    <div class="results">
      <div class="row row-total">Showing 100 results</div>
      <div class="resultset">
        ${ids
          .map(
            (id) =>
              `<div class="row" data-id="${id}"><div class="right"><button class="direct-btn">Travel</button></div></div>`,
          )
          .join('')}
      </div>
      ${loadMore ? '<button class="load-more-btn">Load more</button>' : ''}
    </div>`;
}

function fetchResponse(ids: string[], searchId = SEARCH) {
  return serializePoeFetchResponse({
    url: `https://www.pathofexile.com/api/trade/fetch/${ids.join(',')}?query=${searchId}`,
    data: {
      result: ids.map((id) => ({
        id,
        item: { typeLine: 'Ring', frameType: 2 },
        listing: {
          account: { name: 'Seller#1', online: { league: 'Std' } },
          price: { amount: 1, currency: 'chaos' },
          hideout_token: 't',
        },
      })),
    },
  });
}

/** 比照 runtime：先送事件，再把結果放進快取 */
function deliverFetch(cache: TradeResultCache, ids: string[], searchId = SEARCH) {
  const detail = fetchResponse(ids, searchId);
  dispatchPoeEvent('poexd-fetch-response', detail);
  cache.ingestFetchResponse(detail);
}

const summary = (resultCount: number, searchId = SEARCH) =>
  serializeSearchResultSummary({ searchId, total: 5000, resultCount, inexact: false });

describe('ResultBoardRuntime', () => {
  let cache: TradeResultCache;
  let runtime: ResultBoardRuntime;
  let now = 0;

  beforeEach(() => {
    vi.useFakeTimers();
    now = 0;
    cache = new TradeResultCache();
    officialPage(['a', 'b']);
    runtime = new ResultBoardRuntime(cache, document, () => now);
    runtime.setEnabled(true);
  });

  afterEach(() => {
    runtime.cleanup();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('follows the official search and fetch responses', () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    deliverFetch(cache, ['a', 'b']);
    const state = runtime.session.getState();
    expect(state.searchId).toBe(SEARCH);
    expect(state.summary?.resultCount).toBe(20);
    expect(state.ledger.entries.map((entry) => entry.id)).toEqual(['a', 'b']);
    expect(runtime.isComplete()).toBe(false);
  });

  it('ignores Similar Item Search results written to the cache (ADR-0020 Decision 8)', () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    deliverFetch(cache, ['a', 'b']);
    // 找相似的請求由 content world 發出，沒有 poexd-fetch-response；物品直接寫進快取並帶自己的搜尋 id
    cache.ingestBatch(
      [{ id: 'similar-1', item: { typeLine: 'Ring', frameType: 2 }, listing: {} }],
      { sourceSearchId: 'similar-search' },
    );
    const state = runtime.session.getState();
    expect(state.searchId).toBe(SEARCH);
    expect(state.ledger.entries.map((entry) => entry.id)).toEqual(['a', 'b']);
  });

  it('keeps its own search when the official page fetches for a Similar Item Search batch', () => {
    // 沒有摘要時看板會跟著 fetch 換搜尋；找相似批次上換藏身處 token 的官方 fetch 不能把看板帶走
    deliverFetch(cache, ['a', 'b']);
    markSimilarSearchId('similar-search');
    deliverFetch(cache, ['similar-1'], 'similar-search');
    const state = runtime.session.getState();
    expect(state.searchId).toBe(SEARCH);
    expect(state.ledger.entries.map((entry) => entry.id)).toEqual(['a', 'b']);
  });

  it('ignores poexd-fetch-failed for a Similar Item Search batch while loading board batches', async () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    markSimilarSearchId('similar-fail-search');
    const button = document.querySelector<HTMLButtonElement>('.load-more-btn')!;
    button.addEventListener('click', () => {
      dispatchPoeEvent(
        'poexd-fetch-failed',
        serializeFetchFailure({
          url: '/api/trade/fetch/x?query=similar-fail-search',
          status: 429,
        }),
      );
      deliverFetch(cache, ['c']);
    });
    expect(await runtime.loader.loadNext()).toBeUndefined();
    expect(runtime.session.getState().ledger.entries.map((entry) => entry.id)).toEqual(['c']);
  });

  it('pauses official filter sync while a Similar Item Search batch is active and resumes afterwards', async () => {
    deliverFetch(cache, ['a', 'b']);
    runtime.syncOfficialFilter({
      matchedIds: new Set(['a']),
      totalCount: 2,
      onReset: vi.fn(),
    });
    expect(
      document.querySelector('[data-id="b"]')?.classList.contains('poexd-board-sync-hidden'),
    ).toBe(true);
    expect(document.querySelector('.poexd-board-sync-banner')).not.toBeNull();

    setSimilarBatchActive(true);
    try {
      expect(
        document.querySelector('[data-id="b"]')?.classList.contains('poexd-board-sync-hidden'),
      ).toBe(false);
      expect(document.querySelector('.poexd-board-sync-banner')).toBeNull();

      // 找相似批次新渲染的列不得被同步過濾隱藏
      const syntheticRow = document.createElement('div');
      syntheticRow.className = 'row';
      syntheticRow.setAttribute('data-id', 'similar-99');
      document.querySelector('.resultset')!.appendChild(syntheticRow);
      await Promise.resolve();
      expect(syntheticRow.classList.contains('poexd-board-sync-hidden')).toBe(false);
      syntheticRow.remove();
    } finally {
      setSimilarBatchActive(false);
    }

    // 回到使用者搜尋後，原同步過濾與橫條自動恢復
    expect(
      document.querySelector('[data-id="b"]')?.classList.contains('poexd-board-sync-hidden'),
    ).toBe(true);
    expect(document.querySelector('.poexd-board-sync-banner')).not.toBeNull();
  });

  it('adopts the search from fetches when no search response was seen', () => {
    deliverFetch(cache, ['a'], 'late');
    expect(runtime.session.getState().searchId).toBe('late');
  });

  it('is complete once every listed result is retrieved, capped at 100', () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(2));
    deliverFetch(cache, ['a', 'b']);
    expect(runtime.isComplete()).toBe(true);
  });

  it('falls back to the load more button when there is no summary', () => {
    expect(runtime.isComplete()).toBe(false);
    officialPage(['a'], { loadMore: false });
    expect(runtime.isComplete()).toBe(true);
  });

  it('loads the next batch through the official button', async () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    const button = document.querySelector<HTMLButtonElement>('.load-more-btn')!;
    button.addEventListener('click', () => deliverFetch(cache, ['c']));
    expect(await runtime.loader.loadNext()).toBeUndefined();
    expect(runtime.session.getState().ledger.entries.map((entry) => entry.id)).toEqual(['c']);
  });

  it('stops loading all on an official rate limit', async () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    const button = document.querySelector<HTMLButtonElement>('.load-more-btn')!;
    button.addEventListener('click', () =>
      dispatchPoeEvent('poexd-fetch-failed', serializeFetchFailure({ url: '/fetch', status: 429 })),
    );
    expect(await runtime.loader.loadAll()).toBe('rate-limited');
  });

  it('times out when the official page never answers', async () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    const pending = runtime.loader.loadNext();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await pending).toBe('timeout');
  });

  it('reports no button when the official button is disabled', async () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    document.querySelector('.load-more-btn')!.setAttribute('disabled', '');
    expect(await runtime.loader.loadNext()).toBe('no-button');
  });

  it('locates and briefly highlights an official row', () => {
    const row = document.querySelector<HTMLElement>('[data-id="b"]')!;
    const scrollIntoView = vi.fn();
    row.scrollIntoView = scrollIntoView;
    const locateEvents = vi.fn();
    const stop = listenPoeEvent('poexd-locate-result-row', locateEvents);
    try {
      expect(runtime.locate('b')).toBe(true);
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'instant', block: 'center' });
      expect(locateEvents).toHaveBeenCalledTimes(1);
      expect(row.classList.contains('poexd-board-locate')).toBe(true);
      vi.advanceTimersByTime(2_000);
      expect(row.classList.contains('poexd-board-locate')).toBe(false);
      expect(runtime.locate('missing')).toBe(false);
    } finally {
      stop();
    }
  });

  it('re-centers across animation frames when offscreen virtualization shifts the target and stops once stable or cancelled by user input', () => {
    const results = document.querySelector<HTMLElement>('.results')!;
    const row = document.querySelector<HTMLElement>('[data-id="b"]')!;
    results.style.overflowY = 'auto';
    Object.defineProperty(results, 'clientHeight', { value: 600, configurable: true });
    Object.defineProperty(results, 'scrollHeight', { value: 6000, configurable: true });
    results.scrollTop = 2000;
    vi.spyOn(results, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 600,
      height: 600,
      left: 0,
      right: 900,
      width: 900,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // 模擬首次跳轉後相鄰列因 content-visibility: auto 展開把目標往下推 140px，補捲一次後即置中
    let rowTop = 340; // center = 440 vs viewport center = 300 (+140px)
    vi.spyOn(row, 'getBoundingClientRect').mockImplementation(() => ({
      top: rowTop,
      bottom: rowTop + 200,
      height: 200,
      left: 0,
      right: 900,
      width: 900,
      x: 0,
      y: rowTop,
      toJSON: () => ({}),
    }));

    const scrollIntoView = vi.fn(() => {
      // 第二次補捲後貼齊正中（top = 200, height = 200 -> center = 300）
      if (scrollIntoView.mock.calls.length >= 2) rowTop = 200;
    });
    row.scrollIntoView = scrollIntoView;

    const rafQueue: FrameRequestCallback[] = [];
    const rafSpy = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((cb: FrameRequestCallback) => {
        rafQueue.push(cb);
        return rafQueue.length;
      });
    const cafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    try {
      expect(runtime.locate('b')).toBe(true);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);

      // Frame 1: 偵測到 +140px 偏移 -> 補做一次 instant 校準
      rafQueue.shift()!(16);
      expect(scrollIntoView).toHaveBeenCalledTimes(2);

      // Frame 2 & Frame 3: 連續兩幀維持置中 -> 自動結束，不再排程
      rafQueue.shift()!(32);
      expect(scrollIntoView).toHaveBeenCalledTimes(2);
      expect(rafQueue).toHaveLength(1);
      rafQueue.shift()!(48);
      expect(rafQueue).toHaveLength(0);

      // 使用者主動滾輪時立刻中止進行中的收斂
      rowTop = 360;
      scrollIntoView.mockClear();
      expect(runtime.locate('b')).toBe(true);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(rafQueue).toHaveLength(1);
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: 120 }));
      expect(cafSpy).toHaveBeenCalled();

      // 位於捲動頂端邊界（無法再往上捲）時不重複補捲
      rafQueue.length = 0;
      scrollIntoView.mockClear();
      results.scrollTop = 0;
      rowTop = 10; // center = 110 < 300，但已在 scrollTop = 0
      expect(runtime.locate('b')).toBe(true);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      rafQueue.shift()!(64);
      rafQueue.shift()!(80);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(rafQueue).toHaveLength(0);

      // 雙欄套用 scroll-margin-top（避開 sticky 總數列）時，scrollIntoView 會把視覺框中心下移 scrollMarginTop/2，不應誤判為偏移而重複補捲
      rafQueue.length = 0;
      scrollIntoView.mockClear();
      results.scrollTop = 2000;
      row.style.scrollMarginTop = '52px';
      rowTop = 226; // 視覺中心 = 326，扣除 scrollMarginTop/2 (26) 後對齊容器中心 300
      expect(runtime.locate('b')).toBe(true);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      rafQueue.shift()!(96);
      rafQueue.shift()!(112);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(rafQueue).toHaveLength(0);
    } finally {
      rafSpy.mockRestore();
      cafSpy.mockRestore();
    }
  });

  it('travels through the official button and marks visited only after whisper succeeds', async () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    await expect(runtime.travel('a')).resolves.toBe('travelled');
    expect(runtime.getTravelStates()).toEqual({ a: 'traveling' });
    // Duplicate click while traveling is ignored
    await expect(runtime.travel('a')).resolves.toBe('in-progress');
    expect(runtime.session.getState().marks).toEqual({});
    dispatchPoeEvent(
      'poexd-whisper-outcome',
      serializeWhisperOutcome({ status: 200, success: true }),
    );
    expect(runtime.session.getState().marks).toEqual({ a: 'visited' });
    // Marking visited clears travel state immediately
    expect(runtime.getTravelStates()).toEqual({});
    document.querySelector('[data-id="b"] .direct-btn')!.classList.add('disabled');
    await expect(runtime.travel('b')).resolves.toBe('unavailable');
    await expect(runtime.travel('missing')).resolves.toBe('unavailable');
  });

  it('tracks refreshing/traveling phases through subscribeTravelStates, expires cooldown, and resets on search change', async () => {
    const snapshots: Array<Record<string, string>> = [];
    const unsubscribe = runtime.subscribeTravelStates((states) => {
      snapshots.push({ ...states });
    });

    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    await expect(runtime.travel('a')).resolves.toBe('travelled');
    expect(runtime.getTravelStates()).toEqual({ a: 'traveling' });
    vi.advanceTimersByTime(TRAVEL_COOLDOWN_MS);
    expect(runtime.getTravelStates()).toEqual({});

    // Refreshing -> traveling -> cleared on search change
    expire('b', (row, button) => {
      setTimeout(restore(row, button), 200);
    });
    const pending = runtime.travel('b');
    expect(runtime.getTravelStates()).toEqual({ b: 'refreshing' });
    await vi.advanceTimersByTimeAsync(300);
    await expect(pending).resolves.toBe('travelled');
    expect(runtime.getTravelStates()).toEqual({ b: 'traveling' });

    dispatchPoeEvent('poexd-search-result-summary', summary(10, 's2'));
    expect(runtime.getTravelStates()).toEqual({});

    // Sold mark clears travel state immediately
    await expect(runtime.travel('a')).resolves.toBe('travelled');
    expect(runtime.getTravelStates()).toEqual({ a: 'traveling' });
    dispatchPoeEvent('poexd-whisper-outcome', serializeWhisperOutcome({ status: 404, code: 1 }));
    expect(runtime.session.getState().marks).toEqual({ a: 'sold' });
    expect(runtime.getTravelStates()).toEqual({});

    // Detach (setEnabled(false)) clears active travel state
    await expect(runtime.travel('b')).resolves.toBe('travelled');
    expect(runtime.getTravelStates()).toEqual({ b: 'traveling' });
    runtime.setEnabled(false);
    expect(runtime.getTravelStates()).toEqual({});

    expect(snapshots).toEqual([
      { a: 'traveling' },
      {},
      { b: 'refreshing' },
      { b: 'traveling' },
      {},
      { a: 'traveling' },
      {},
      { b: 'traveling' },
      {},
    ]);
    unsubscribe();
  });

  /** 比照官方：連結過期時按鈕為 `expired disabled`，結果列上有「重新整理」 */
  function expire(id: string, onRefresh?: (row: HTMLElement, button: HTMLElement) => void) {
    const row = document.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
    const button = row.querySelector<HTMLElement>('.direct-btn')!;
    button.classList.add('expired', 'disabled');
    button.setAttribute('disabled', '');
    const refresh = document.createElement('button');
    refresh.className = 'refresh';
    const clicks = vi.fn(() => {
      row.classList.add('refreshing');
      onRefresh?.(row, button);
    });
    refresh.addEventListener('click', clicks);
    row.prepend(refresh);
    return { row, button, refreshClicks: clicks };
  }

  const restore = (row: HTMLElement, button: HTMLElement) => () => {
    row.classList.remove('refreshing');
    button.classList.remove('expired', 'disabled');
    button.removeAttribute('disabled');
  };

  it('refreshes an expired result and then travels', async () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    const travelClicks = vi.fn();
    const { refreshClicks } = expire('a', (row, button) => {
      button.addEventListener('click', travelClicks);
      setTimeout(restore(row, button), 350);
    });
    const onRefreshing = vi.fn();

    const outcome = runtime.travel('a', onRefreshing);
    expect(refreshClicks).toHaveBeenCalledTimes(1);
    expect(onRefreshing).toHaveBeenCalledTimes(1);
    expect(travelClicks).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);

    await expect(outcome).resolves.toBe('travelled');
    expect(travelClicks).toHaveBeenCalledTimes(1);
    expect(runtime.session.getState().marks).toEqual({});
    dispatchPoeEvent(
      'poexd-whisper-outcome',
      serializeWhisperOutcome({ status: 200, success: true }),
    );
    expect(runtime.session.getState().marks).toEqual({ a: 'visited' });
  });

  it('waits for a refresh already in progress instead of sending another', async () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    const { row, button, refreshClicks } = expire('a');
    row.classList.add('refreshing');
    setTimeout(restore(row, button), 200);

    const outcome = runtime.travel('a');
    await vi.advanceTimersByTimeAsync(300);
    await expect(outcome).resolves.toBe('travelled');
    expect(refreshClicks).not.toHaveBeenCalled();
  });

  it('gives up when the refresh never restores the button', async () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    expire('a', (row) => setTimeout(() => row.classList.remove('refreshing'), 300));

    const outcome = runtime.travel('a');
    await vi.advanceTimersByTimeAsync(TRAVEL_REFRESH_TIMEOUT_MS + 200);
    await expect(outcome).resolves.toBe('refresh-failed');
    expect(runtime.session.getState().marks).toEqual({});
  });

  it('gives up when the refreshed row disappears', async () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    expire('a', (row) => setTimeout(() => row.remove(), 300));

    const outcome = runtime.travel('a');
    await vi.advanceTimersByTimeAsync(500);
    await expect(outcome).resolves.toBe('refresh-failed');
  });

  it('does not refresh an expired result while loading more', async () => {
    officialPage(['a', 'b']);
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    deliverFetch(cache, ['a', 'b']);
    const { refreshClicks } = expire('a');
    void runtime.loader.loadAll();
    expect(runtime.loader.getState().running).toBe(true);

    await expect(runtime.travel('a')).resolves.toBe('busy');
    expect(refreshClicks).not.toHaveBeenCalled();
    runtime.loader.stop();
  });

  it('marks a result sold when the official whisper says it is gone', () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    document.querySelector<HTMLElement>('[data-id="a"] .direct-btn')!.click();
    dispatchPoeEvent('poexd-whisper-outcome', serializeWhisperOutcome({ status: 404, code: 1 }));
    expect(runtime.session.getState().marks).toEqual({ a: 'sold' });
  });

  it('does not mark visited when whisper fails (e.g. not in game, rate-limited, or in-demand)', () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    // 人物不在遊戲內（HTTP 400 code 2）
    document.querySelector<HTMLElement>('[data-id="a"] .direct-btn')!.click();
    dispatchPoeEvent('poexd-whisper-outcome', serializeWhisperOutcome({ status: 400, code: 2 }));
    expect(runtime.session.getState().marks).toEqual({});

    // 有人搶先（success: false）尚未傳送，再按一次成功後才標記 visited
    document.querySelector<HTMLElement>('[data-id="a"] .direct-btn')!.click();
    dispatchPoeEvent(
      'poexd-whisper-outcome',
      serializeWhisperOutcome({ status: 200, success: false }),
    );
    expect(runtime.session.getState().marks).toEqual({});
    document.querySelector<HTMLElement>('[data-id="a"] .direct-btn')!.click();
    dispatchPoeEvent(
      'poexd-whisper-outcome',
      serializeWhisperOutcome({ status: 200, success: true }),
    );
    expect(runtime.session.getState().marks).toEqual({ a: 'visited' });

    // 逾時才收到的回應或無法點擊的按鈕不標記
    document.querySelector<HTMLElement>('[data-id="b"] .direct-btn')!.click();
    now = 30_000;
    dispatchPoeEvent(
      'poexd-whisper-outcome',
      serializeWhisperOutcome({ status: 200, success: true }),
    );
    expect(runtime.session.getState().marks).toEqual({ a: 'visited' });
  });

  it('ignores clicks on disabled or expired travel buttons', () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    const btnA = document.querySelector<HTMLElement>('[data-id="a"] .direct-btn')!;
    btnA.classList.add('expired', 'disabled');
    btnA.click();
    dispatchPoeEvent(
      'poexd-whisper-outcome',
      serializeWhisperOutcome({ status: 200, success: true }),
    );
    expect(runtime.session.getState().marks).toEqual({});
  });

  it('adds secondary and split seller-count quick filter buttons beside the result count', () => {
    const clicked = vi.fn();
    const stop = runtime.subscribeQuickFilterClicks(clicked);
    const group = document.querySelector<HTMLElement>('.row-total .poexd-board-quick-filters');
    const secondaryBtn = group?.querySelector<HTMLButtonElement>(
      '[data-board-official-filter-toggle]',
    );
    const sellerToggleBtn = group?.querySelector<HTMLButtonElement>(
      '[data-board-official-seller-count-toggle]',
    );
    const sellerMenuBtn = group?.querySelector<HTMLButtonElement>(
      '[data-board-official-seller-count-menu]',
    );
    expect(group).not.toBeNull();
    expect(secondaryBtn).not.toBeNull();
    expect(sellerToggleBtn).not.toBeNull();
    expect(sellerMenuBtn).not.toBeNull();
    expect(group!.style.getPropertyValue('--poexd-board-shortcut-right')).toBe('8px');
    runtime.ensureShortcut();
    expect(document.querySelectorAll('.poexd-board-quick-filters')).toHaveLength(1);

    secondaryBtn!.click();
    sellerToggleBtn!.click();
    sellerMenuBtn!.click();
    expect(clicked).toHaveBeenNthCalledWith(1, 'secondary', secondaryBtn);
    expect(clicked).toHaveBeenNthCalledWith(2, 'seller-toggle', sellerToggleBtn);
    expect(clicked).toHaveBeenNthCalledWith(3, 'seller-count', sellerMenuBtn);

    runtime.updateQuickFilterButtons({
      openPanel: 'secondary',
      secondaryActiveCount: 2,
      sellerFilterActive: true,
      sellerThreshold: 3,
    });
    expect(secondaryBtn!.classList.contains('poexd-active')).toBe(true);
    expect(secondaryBtn!.getAttribute('aria-expanded')).toBe('true');
    expect(secondaryBtn!.querySelector('.poexd-board-filter-badge')?.textContent).toBe('2');
    expect(sellerToggleBtn!.classList.contains('poexd-active')).toBe(true);
    expect(sellerToggleBtn!.getAttribute('aria-pressed')).toBe('true');
    expect(sellerToggleBtn!.textContent).toContain('3');
    expect(sellerMenuBtn!.classList.contains('poexd-active')).toBe(true);
    expect(sellerMenuBtn!.getAttribute('aria-expanded')).toBe('false');
    stop();
  });

  it('offsets the quick filter group to the left of official layout buttons and syncs native button metrics', () => {
    const rowTotal = document.querySelector<HTMLElement>('.row.row-total')!;
    const group = rowTotal.querySelector<HTMLElement>('.poexd-board-quick-filters')!;
    const offsets = [1039, 1077, 1115];
    for (const left of offsets) {
      const btn = document.createElement('button');
      btn.className = 'layout-btn';
      Object.defineProperty(btn, 'offsetHeight', { value: 30, configurable: true });
      Object.defineProperty(btn, 'offsetTop', { value: 2, configurable: true });
      Object.defineProperty(btn, 'offsetLeft', { value: left, configurable: true });
      rowTotal.appendChild(btn);
    }

    // 未排版（clientWidth === 0）時依按鈕數量推算右距：8 + 3 * 38 = 122px
    runtime.ensureShortcut();
    expect(group.style.getPropertyValue('--poexd-board-shortcut-right')).toBe('122px');

    // 有實際寬度時以最左顆 layout-btn 的位置與高度同步
    Object.defineProperty(rowTotal, 'clientWidth', { value: 1153, configurable: true });
    runtime.ensureShortcut();
    expect(group.style.getPropertyValue('--poexd-native-btn-size')).toBe('30px');
    expect(group.style.getPropertyValue('--poexd-native-btn-top')).toBe('2px');
    expect(group.style.getPropertyValue('--poexd-board-shortcut-right')).toBe('122px');

    const styleText = document.getElementById('poexd-result-board-style')?.textContent ?? '';
    expect(styleText).toContain('position: absolute;');
    expect(styleText).toContain('FontinSmallcaps');
    expect(styleText).toContain('border-radius: 0;');
  });

  it('removes everything it added when disabled and stops listening', () => {
    runtime.setEnabled(false);
    expect(document.querySelector('.poexd-board-quick-filters')).toBeNull();
    expect(document.getElementById('poexd-result-board-style')).toBeNull();
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    expect(runtime.session.getState().searchId).toBe('');
    expect(runtime.isEnabled()).toBe(false);
  });

  it('resets the loader when a new search arrives', async () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(0));
    await runtime.loader.loadAll();
    expect(runtime.loader.getState().lastStop).toBe('complete');
    dispatchPoeEvent('poexd-search-result-summary', summary(20, 's2'));
    expect(runtime.loader.getState()).toEqual({ running: false });
  });

  it('matches whisper outcomes to travel clicks in order', () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    document.querySelector<HTMLElement>('[data-id="a"] .direct-btn')!.click();
    document.querySelector<HTMLElement>('[data-id="b"] .direct-btn')!.click();
    dispatchPoeEvent('poexd-whisper-outcome', serializeWhisperOutcome({ status: 404, code: 1 }));
    expect(runtime.session.getState().marks).toEqual({ a: 'sold' });
    dispatchPoeEvent(
      'poexd-whisper-outcome',
      serializeWhisperOutcome({ status: 200, success: true }),
    );
    expect(runtime.session.getState().marks).toEqual({ a: 'sold', b: 'visited' });
  });

  it('ignores a late fetch from a previous search', () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20, 's2'));
    document.querySelector<HTMLElement>('[data-id="a"] .direct-btn')!.click();
    dispatchPoeEvent(
      'poexd-whisper-outcome',
      serializeWhisperOutcome({ status: 200, success: true }),
    );
    deliverFetch(cache, ['old'], SEARCH);
    const state = runtime.session.getState();
    expect(state.searchId).toBe('s2');
    expect(state.summary?.resultCount).toBe(20);
    expect(state.marks).toEqual({ a: 'visited' });
  });

  it('counts delisted results the official fetch returned as null', () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(3));
    const detail = serializePoeFetchResponse({
      url: `https://www.pathofexile.com/api/trade/fetch/a,b,gone?query=${SEARCH}`,
      data: { result: [...JSON.parse(fetchResponse(['a', 'b'])).data.result, null] },
    });
    dispatchPoeEvent('poexd-fetch-response', detail);
    cache.ingestFetchResponse(detail);
    expect(runtime.session.getState().ledger.skippedIds).toEqual(['gone']);
    expect(runtime.isComplete()).toBe(true);
  });

  it('finishes a batch on the fetch response even if the cache adds nothing', async () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    const button = document.querySelector<HTMLButtonElement>('.load-more-btn')!;
    button.addEventListener('click', () =>
      dispatchPoeEvent('poexd-fetch-response', fetchResponse([])),
    );
    expect(await runtime.loader.loadNext()).toBeUndefined();
  });

  it('clears the stop reason when disabled mid-load', async () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    const pending = runtime.loader.loadNext();
    runtime.setEnabled(false);
    await pending;
    expect(runtime.loader.getState()).toEqual({ running: false });
  });

  it('learns currency icons from the official rows after a fetch', async () => {
    const icon = 'https://web.poecdn.com/image/Art/chaos.png';
    document
      .querySelector('[data-id="a"]')!
      .insertAdjacentHTML(
        'beforeend',
        `<div class="price"><span class="currency-image"><img src="${icon}"><span>Chaos Orb</span></span></div>`,
      );
    document
      .querySelector('[data-id="b"]')!
      .insertAdjacentHTML(
        'beforeend',
        '<div class="price"><span class="currency-image"><img src="https://evil.example/x.png"></span></div>',
      );
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    deliverFetch(cache, ['a', 'b']);
    await vi.advanceTimersByTimeAsync(300);
    expect(runtime.session.getState().currencies).toEqual({ chaos: { icon, name: 'Chaos Orb' } });
  });

  it('marks existing results sold when fetch reports gone: true or null on refresh', () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    deliverFetch(cache, ['a', 'b']);

    const goneDetail = serializePoeFetchResponse({
      url: `https://www.pathofexile.com/api/trade/fetch/a?query=${SEARCH}`,
      data: {
        result: [
          {
            id: 'a',
            gone: true,
            item: { typeLine: 'Ring', frameType: 2 },
            listing: { account: { name: 'Seller#1' } },
          },
        ],
      },
    });
    dispatchPoeEvent('poexd-fetch-response', goneDetail);
    expect(runtime.session.getState().marks).toEqual({ a: 'sold' });

    const missingRefreshDetail = serializePoeFetchResponse({
      url: `https://www.pathofexile.com/api/trade/fetch/b?query=${SEARCH}`,
      data: { result: [null] },
    });
    dispatchPoeEvent('poexd-fetch-response', missingRefreshDetail);
    expect(runtime.session.getState().marks).toEqual({ a: 'sold', b: 'sold' });
  });

  it('syncs .row.gone class updates and existing gone rows from the official DOM', async () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    deliverFetch(cache, ['a', 'b']);

    // 官方 DOM 將既有結果標成 .row.gone（"Item no longer available"）
    document.querySelector('[data-id="a"]')!.classList.add('gone');
    await Promise.resolve();
    expect(runtime.session.getState().marks).toEqual({ a: 'sold' });

    // 重新啟用時會先掃描頁面上既有的 .row.gone
    document.querySelector('[data-id="b"]')!.classList.add('gone');
    runtime.setEnabled(false);
    runtime.setEnabled(true);
    expect(runtime.session.getState().marks).toEqual({ a: 'sold', b: 'sold' });
  });

  it('syncOfficialFilter hides non-matching official rows, shows reset banner, and restores on reset', () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(20));
    deliverFetch(cache, ['a', 'b']);

    const onReset = vi.fn();
    runtime.syncOfficialFilter({
      matchedIds: new Set(['a']),
      totalCount: 2,
      onReset,
    });

    const rowA = document.querySelector('[data-id="a"]')!;
    const rowB = document.querySelector('[data-id="b"]')!;
    const banner = document.querySelector('.poexd-board-sync-banner')!;

    expect(rowA.classList.contains('poexd-board-sync-hidden')).toBe(false);
    expect(rowB.classList.contains('poexd-board-sync-hidden')).toBe(true);
    expect(banner).not.toBeNull();
    expect(banner.textContent).toContain('1');
    expect(banner.textContent).toContain('2');

    banner.querySelector('button')!.click();
    expect(onReset).toHaveBeenCalledTimes(1);

    runtime.syncOfficialFilter(null);
    expect(rowB.classList.contains('poexd-board-sync-hidden')).toBe(false);
    expect(document.querySelector('.poexd-board-sync-banner')).toBeNull();
  });

  it('renders load/stop action button alongside restore button in sync banner when loadAction is provided', () => {
    dispatchPoeEvent('poexd-search-result-summary', summary(40));
    deliverFetch(cache, ['a', 'b']);

    const onReset = vi.fn();
    const onLoad = vi.fn();
    const onStop = vi.fn();
    runtime.syncOfficialFilter({
      matchedIds: new Set(['a']),
      totalCount: 2,
      onReset,
      loadAction: {
        running: false,
        canLoadMore: true,
        label: '下 20 筆',
        stopLabel: '停止',
        onLoad,
        onStop,
      },
    });

    const banner = document.querySelector('.poexd-board-sync-banner')!;
    const loadBtn = banner.querySelector<HTMLButtonElement>('[data-board-sync-load]')!;
    const resetBtn = banner.querySelector<HTMLButtonElement>('[data-board-sync-reset]')!;
    expect(loadBtn.textContent).toBe('下 20 筆');
    expect(resetBtn).not.toBeNull();

    loadBtn.click();
    expect(onLoad).toHaveBeenCalledTimes(1);
    expect(onReset).not.toHaveBeenCalled();

    // 載入中時按鈕改顯示停止並觸發 onStop
    runtime.syncOfficialFilter({
      matchedIds: new Set(['a']),
      totalCount: 2,
      onReset,
      loadAction: {
        running: true,
        canLoadMore: true,
        label: '下 20 筆',
        stopLabel: '停止',
        onLoad,
        onStop,
      },
    });
    expect(loadBtn.textContent).toBe('停止');
    loadBtn.click();
    expect(onStop).toHaveBeenCalledTimes(1);

    // 全部載完後隱藏載入按鈕，僅保留恢復按鈕
    runtime.syncOfficialFilter({
      matchedIds: new Set(['a']),
      totalCount: 2,
      onReset,
      loadAction: {
        running: false,
        canLoadMore: false,
        label: '下 20 筆',
        stopLabel: '停止',
        onLoad,
        onStop,
      },
    });
    expect(banner.querySelector('[data-board-sync-load]')).toBeNull();
    resetBtn.click();
    expect(onReset).toHaveBeenCalledTimes(1);
  });
});

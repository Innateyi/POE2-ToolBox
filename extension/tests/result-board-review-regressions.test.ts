// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.pathofexile.com/trade/search/Covens" }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeResultBoardWorkspaceHost } from '@/components/sidebar/result-board-workspace/fake-host';
import { createResultBoardWorkspace } from '@/components/sidebar/result-board-workspace/workspace';
import { disposeResultBoardWorkspace } from '@/components/sidebar/result-board-workspace';
import { createApp, h, nextTick } from 'vue';
import ResultBoardPane from '@/components/sidebar/result-board/ResultBoardPane.vue';
import ResultBoardSellerRow from '@/components/sidebar/result-board/ResultBoardSellerRow.vue';
import ResultBoardStashGroup from '@/components/sidebar/result-board/ResultBoardStashGroup.vue';
import { provideStubResultBoardContext } from './helpers/context-stubs';
import { buildSellerStashSections } from '@/components/sidebar/result-board/stash-section';
import {
  mountResultBoardQuickFilterHost,
  RESULT_BOARD_QUICK_FILTER_HOST_TAG,
  RESULT_BOARD_SELLER_STRIP_HOST_TAG,
  type ResultBoardQuickFilterHost,
} from '@/entrypoints/content/logic/result-board-quick-filter-host';
import { ResultBoardRuntime } from '@/entrypoints/content/logic/result-board-runtime';
import { dispatchPoeEvent, serializePoeFetchResponse } from '@/utils/event-contracts';
import { setActiveDisplayLocalePreference } from '@/utils/i18n';
import { toBoardEntry } from '@/utils/result-board/board-entry';
import { serializeSearchResultSummary } from '@/utils/result-board/board-events';
import type { SellerSummary } from '@/utils/result-board/board-projection';
import { buildStashRegex } from '@/utils/result-board/stash-regex';
import { TradeResultCache } from '@/utils/trade-result-cache';
import { TWO_COLUMN_ATTR } from '@/utils/two-column-dom-contract';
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

function setupOfficialDom(ids: string[]) {
  document.body.innerHTML = `
    <div class="results">
      <div class="row row-total">Showing ${ids.length} results</div>
      <div class="resultset">
        ${ids.map((id) => `<div class="row" data-id="${id}"></div>`).join('')}
      </div>
    </div>`;
}

function deliverResults(cache: TradeResultCache, items: RawResultOptions[], searchId = 's1') {
  const results = items.map((opt) => rawResult({ ...opt, searchId }));
  dispatchPoeEvent(
    'poexd-search-result-summary',
    serializeSearchResultSummary({
      searchId,
      total: results.length,
      resultCount: results.length,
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

function getOverlayShadow(): ShadowRoot {
  const host = document.querySelector(RESULT_BOARD_QUICK_FILTER_HOST_TAG);
  if (!host?.shadowRoot) throw new Error('Quick filter overlay shadow host not mounted');
  return host.shadowRoot;
}

function getSellerStripShadow(): ShadowRoot {
  const host = document.querySelector(RESULT_BOARD_SELLER_STRIP_HOST_TAG);
  if (!host?.shadowRoot) throw new Error('Seller strip shadow host not mounted');
  return host.shadowRoot;
}

describe('Result Board code-review regressions', () => {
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

  it('clears stale selectedSellerAccount when hiding that seller in Sidebar', async () => {
    setupOfficialDom(['a1', 'a2', 'b1', 'b2']);
    deliverResults(cache, [
      { id: 'a1', account: 'Alpha', name: 'Ring A1', amount: 10 },
      { id: 'a2', account: 'Alpha', name: 'Ring A2', amount: 20 },
      { id: 'b1', account: 'Beta', name: 'Ring B1', amount: 30 },
      { id: 'b2', account: 'Beta', name: 'Ring B2', amount: 40 },
    ]);

    runtime.filters.setSellerThreshold(2);
    runtime.filters.selectSellerAccount('Alpha');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmountApp = () => app.unmount();
    await flush();

    const hideBtn = container.querySelector<HTMLButtonElement>(
      '[data-board-seller="Alpha"] [data-board-seller-hide]',
    );
    expect(hideBtn).not.toBeNull();
    hideBtn!.click();
    await flush();

    expect(runtime.filters.getState().selectedSellerAccount).toBeNull();
    expect(container.querySelector('[data-board-seller="Beta"]')).not.toBeNull();
  });

  it('keeps instantOnly checkbox visible and active in seller mode', async () => {
    setupOfficialDom(['a1', 'a2', 'w1']);
    deliverResults(cache, [
      { id: 'a1', account: 'Alpha', name: 'Ring A1', amount: 10, instantBuyout: true },
      { id: 'a2', account: 'Alpha', name: 'Ring A2', amount: 20, instantBuyout: true },
      { id: 'w1', account: 'Whisper', name: 'Ring W1', amount: 5, instantBuyout: false },
    ]);

    runtime.filters.setSellerThreshold(2);
    runtime.filters.setInstantOnly(false);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmountApp = () => app.unmount();
    await flush();

    const instantBtn = container.querySelector<HTMLButtonElement>('[data-board-instant-only]');
    expect(instantBtn).not.toBeNull();
    expect(instantBtn!.getAttribute('aria-checked')).toBe('false');

    instantBtn!.click();
    await flush();

    expect(runtime.filters.getState().instantOnly).toBe(true);
    // Sidebar official-sync button stays enabled and reflects both seller + instantOnly filter labels
    const syncBtn = container.querySelector<HTMLButtonElement>('[data-board-sync-official]');
    expect(syncBtn).not.toBeNull();
    expect(syncBtn!.disabled).toBe(false);
    // Clicking sync emits official filter banner containing the instant-only label
    syncBtn!.click();
    await flush();
    expect(document.body.textContent).toContain('可直購');
  });

  it('shows full qualifying seller item count in OfficialSellerCountPopover even when one seller is locked', async () => {
    setupOfficialDom(['a1', 'a2', 'b1', 'b2', 'b3']);
    deliverResults(cache, [
      { id: 'a1', account: 'Alpha', name: 'Ring A1', amount: 10 },
      { id: 'a2', account: 'Alpha', name: 'Ring A2', amount: 20 },
      { id: 'b1', account: 'Beta', name: 'Ring B1', amount: 30 },
      { id: 'b2', account: 'Beta', name: 'Ring B2', amount: 40 },
      { id: 'b3', account: 'Beta', name: 'Ring B3', amount: 50 },
    ]);

    host = mountResultBoardQuickFilterHost({ runtime, doc: document });
    await flush();

    const sellerToggleBtn = document.querySelector<HTMLButtonElement>(
      '[data-board-official-seller-count-toggle]',
    )!;
    sellerToggleBtn.click();
    await flush();

    runtime.filters.selectSellerAccount('Alpha');
    await flush();

    const menuBtn = document.querySelector<HTMLButtonElement>(
      '[data-board-official-seller-count-menu]',
    )!;
    menuBtn.click();
    await flush();

    const summary = getOverlayShadow().querySelector(
      '[data-board-official-seller-summary]',
    )?.textContent;
    expect(summary).toContain('2');
    expect(summary).toContain('5 / 5');
  });

  it('resets OfficialSellerStrip collapsed state when a new search starts', async () => {
    setupOfficialDom(['a1', 'a2', 'b1', 'b2']);
    deliverResults(
      cache,
      [
        { id: 'a1', account: 'Alpha', name: 'Ring A1', amount: 10 },
        { id: 'a2', account: 'Alpha', name: 'Ring A2', amount: 20 },
        { id: 'b1', account: 'Beta', name: 'Ring B1', amount: 30 },
        { id: 'b2', account: 'Beta', name: 'Ring B2', amount: 40 },
      ],
      's1',
    );

    host = mountResultBoardQuickFilterHost({ runtime, doc: document });
    await flush();

    document.querySelector<HTMLButtonElement>('[data-board-official-seller-count-toggle]')!.click();
    await flush();

    expect(
      getSellerStripShadow().querySelector('[data-board-strip-seller="Alpha"]'),
    ).not.toBeNull();

    const toggleCollapse = getSellerStripShadow().querySelector<HTMLButtonElement>(
      '[data-board-strip-collapse]',
    );
    expect(toggleCollapse).not.toBeNull();
    toggleCollapse!.click();
    await flush();
    expect(getSellerStripShadow().querySelector('[data-board-strip-seller="Alpha"]')).toBeNull();

    // Start a brand-new search and re-enable seller filter: strip must expand again.
    setupOfficialDom(['c1', 'c2', 'd1', 'd2']);
    deliverResults(
      cache,
      [
        { id: 'c1', account: 'Gamma', name: 'Ring C1', amount: 10 },
        { id: 'c2', account: 'Gamma', name: 'Ring C2', amount: 20 },
        { id: 'd1', account: 'Delta', name: 'Ring D1', amount: 30 },
        { id: 'd2', account: 'Delta', name: 'Ring D2', amount: 40 },
      ],
      's2',
    );
    await flush();
    document.querySelector<HTMLButtonElement>('[data-board-official-seller-count-toggle]')!.click();
    await flush();

    expect(
      getSellerStripShadow().querySelector('[data-board-strip-seller="Gamma"]'),
    ).not.toBeNull();
  });

  it('does not show copied confirmation when clipboard copy fails', async () => {
    const entry = toBoardEntry(
      rawResult({
        id: 'a1',
        account: 'Alpha',
        name: 'Ring A1',
        amount: 10,
        stash: { name: 'Tab1' },
      }),
      0,
    )!;
    const seller: SellerSummary = {
      account: 'Alpha',
      character: 'AlphaChar',
      presence: 'online',
      entries: [entry],
      instantBuyoutCount: 1,
      totalInstantBuyoutCount: 1,
      soldCount: 0,
      allSold: false,
      stashTabCount: 1,
      total: { kind: 'per-currency', totals: [{ currency: 'chaos', amount: 10 }], unpriced: 0 },
      firstOrder: 0,
    };
    const [group] = buildSellerStashSections({
      seller,
      marks: {},
      isPicked: () => true,
      regexForEntries: (entries) =>
        buildStashRegex({ picked: entries, others: [], maxLength: 250 }),
    });

    const boardHost = createFakeResultBoardWorkspaceHost({ clipboardRejects: true });
    const workspace = createResultBoardWorkspace(boardHost, { version: 'poe1' });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const app = createApp({
      setup() {
        provideStubResultBoardContext({
          stashRegexForEntries: (entries) =>
            buildStashRegex({ picked: entries, others: [], maxLength: 250 }),
          stashCopy: workspace.selection.stashCopy,
        });
        return () =>
          h(ResultBoardStashGroup, {
            group,
            marks: {},
            isPicked: () => true,
            travelStates: {},
          });
      },
    });
    app.mount(container);
    unmountApp = () => app.unmount();
    await flush();

    const copyBtn = container.querySelector<HTMLButtonElement>(
      '[data-board-stash-regex-quick-copy]',
    )!;
    copyBtn.click();
    await flush();

    expect(boardHost.state.toasts.at(-1)).toEqual({
      message: 'resultBoard.regex.copyFailed',
      tone: 'error',
    });
    expect(copyBtn.textContent).not.toContain('已複製');

    boardHost.state.clipboardRejects = false;
    copyBtn.click();
    await flush();

    expect(boardHost.state.clipboard).toHaveLength(1);
    expect(copyBtn.textContent).toContain('已複製');
    workspace.dispose();
  });

  it('renders dot separator between stashTabs and soldCount in ResultBoardSellerRow when priceRange is absent', async () => {
    const e1 = toBoardEntry(
      rawResult({
        id: 'a1',
        account: 'Alpha',
        name: 'Ring A1',
        amount: 10,
        stash: { name: 'Tab1' },
      }),
      0,
    )!;
    const e2 = toBoardEntry(
      rawResult({
        id: 'a2',
        account: 'Alpha',
        name: 'Ring A2',
        amount: 20,
        stash: { name: 'Tab2' },
      }),
      1,
    )!;
    const seller: SellerSummary = {
      account: 'Alpha',
      character: 'AlphaChar',
      presence: 'online',
      entries: [e1, e2],
      instantBuyoutCount: 1,
      totalInstantBuyoutCount: 2,
      soldCount: 1,
      allSold: false,
      stashTabCount: 2,
      total: { kind: 'per-currency', totals: [], unpriced: 2 },
      priceRange: undefined,
      firstOrder: 0,
    };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const app = createApp({
      setup() {
        provideStubResultBoardContext({
          stashRegexForEntries: (entries) =>
            buildStashRegex({ picked: entries, others: [], maxLength: 250 }),
        });
        return () =>
          h(ResultBoardSellerRow, {
            seller,
            marks: {},
            pickedEntries: [e1, e2],
            pickedTotal: { kind: 'per-currency', totals: [], unpriced: 2 },
            travelStates: {},
          });
      },
    });
    app.mount(container);
    unmountApp = () => app.unmount();
    await flush();

    const rowText = container.textContent ?? '';
    expect(rowText).toContain('2 個倉庫');
    expect(rowText).toContain('1 件已售出');
    expect(rowText).toMatch(/2 個倉庫\s*·\s*1 件已售出/);
  });

  it('does not cache two-column top: 10px offset onto .poexd-board-quick-filters inline style', () => {
    setupOfficialDom(['a1']);
    const rowTotal = document.querySelector<HTMLElement>('.row.row-total')!;
    Object.defineProperty(rowTotal, 'clientWidth', { value: 1153, configurable: true });
    for (const left of [1039, 1077, 1115]) {
      const btn = document.createElement('button');
      btn.className = 'layout-btn';
      Object.defineProperty(btn, 'offsetHeight', { value: 30, configurable: true });
      Object.defineProperty(btn, 'offsetTop', { value: 10, configurable: true });
      Object.defineProperty(btn, 'offsetLeft', { value: left, configurable: true });
      rowTotal.appendChild(btn);
    }

    document.documentElement.setAttribute(TWO_COLUMN_ATTR, 'active');
    try {
      runtime.ensureShortcut();

      const group = rowTotal.querySelector<HTMLElement>('.poexd-board-quick-filters')!;
      expect(group).not.toBeNull();
      expect(group.style.getPropertyValue('--poexd-native-btn-size')).toBe('30px');
      expect(group.style.getPropertyValue('--poexd-board-shortcut-right')).toBe('122px');
      // 雙欄樣式由 stylesheet 的 top: 10px !important 控制，不得把 10px 寫進 inline style，
      // 否則退回單欄（例如展開側邊欄）時按鈕會殘留 top: 10px 而掉下去
      expect(group.style.getPropertyValue('--poexd-native-btn-top')).toBe('');
    } finally {
      document.documentElement.removeAttribute(TWO_COLUMN_ATTR);
    }
  });
});

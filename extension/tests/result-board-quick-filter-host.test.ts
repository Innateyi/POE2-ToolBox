// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.pathofexile.com/trade/search/Covens" }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  disposeResultBoardWorkspace,
  getResultBoardWorkspace,
} from '@/components/sidebar/result-board-workspace';
import { createApp, h, nextTick } from 'vue';
import ResultBoardPane from '@/components/sidebar/result-board/ResultBoardPane.vue';
import {
  computePopoverPlacement,
  mountResultBoardQuickFilterHost,
  RESULT_BOARD_QUICK_FILTER_HOST_TAG,
  RESULT_BOARD_SELLER_STRIP_HOST_TAG,
  type ResultBoardQuickFilterHost,
} from '@/entrypoints/content/logic/result-board-quick-filter-host';
import { ResultBoardRuntime } from '@/entrypoints/content/logic/result-board-runtime';
import { dispatchPoeEvent, serializePoeFetchResponse } from '@/utils/event-contracts';
import { setActiveDisplayLocalePreference } from '@/utils/i18n';
import { serializeSearchResultSummary } from '@/utils/result-board/board-events';
import { setSimilarBatchActive } from '@/utils/similar-search-ids';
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

const SEARCH = 's1';

function setupOfficialDom(ids: string[]) {
  document.body.innerHTML = `
    <div class="results">
      <div class="row row-total">Showing ${ids.length} results</div>
      <div class="resultset">
        ${ids.map((id) => `<div class="row" data-id="${id}"></div>`).join('')}
      </div>
    </div>`;
}

function deliverResults(cache: TradeResultCache, items: RawResultOptions[], searchId = SEARCH) {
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

function hiddenRowIds(): string[] {
  return Array.from(
    document.querySelectorAll('.resultset .row[data-id].poexd-board-sync-hidden'),
  ).map((el) => el.getAttribute('data-id') ?? '');
}

describe('result-board-quick-filter-host', () => {
  let cache: TradeResultCache;
  let runtime: ResultBoardRuntime;
  let host: ResultBoardQuickFilterHost;
  let unmountSidebar: (() => void) | undefined;

  beforeEach(async () => {
    setActiveDisplayLocalePreference('zh-TW');
    setupOfficialDom(['a1', 'a2', 'b1', 'c1']);
    cache = new TradeResultCache();
    runtime = new ResultBoardRuntime(cache, document);
    runtimeHolder.current = runtime;
    runtime.setEnabled(true);
    host = mountResultBoardQuickFilterHost({
      runtime,
      doc: document,
      workspace: getResultBoardWorkspace(runtime, {
        loadRates: vi.fn(async () => ({
          primary: 'chaos',
          rates: { chaos: 1, divine: 200 },
        })),
        loadDictionaries: vi.fn(async () => undefined),
      }),
    });
    await flush();
  });

  afterEach(() => {
    unmountSidebar?.();
    unmountSidebar = undefined;
    host.dispose();
    disposeResultBoardWorkspace(runtime);
    runtime.cleanup();
    document.body.innerHTML = '';
  });

  it('toggles seller count filter directly with one click, adjusts threshold (min 2) via chevron menu, and restores on banner reset', async () => {
    deliverResults(cache, [
      { id: 'a1', account: 'SellerA#1', name: 'Alpha', amount: 10 },
      { id: 'a2', account: 'SellerA#1', name: 'Beta', amount: 20 },
      { id: 'b1', account: 'SellerB#2', name: 'Gamma', amount: 30 },
      { id: 'c1', account: 'SellerC#3', name: 'Delta', amount: 40 },
    ]);
    await flush();

    const sellerToggleBtn = document.querySelector<HTMLButtonElement>(
      '[data-board-official-seller-count-toggle]',
    )!;
    const sellerMenuBtn = document.querySelector<HTMLButtonElement>(
      '[data-board-official-seller-count-menu]',
    )!;
    expect(sellerToggleBtn.classList.contains('poexd-active')).toBe(false);
    expect(sellerToggleBtn.textContent).toContain('賣家 ≥ 2');

    // 左側開關一鍵開啟賣家 ≥ 2（不需先開彈窗）
    sellerToggleBtn.click();
    await flush();

    const shadow = getOverlayShadow();
    expect(shadow.querySelector('[data-board-official-seller-count-popover]')).toBeNull();
    expect(hiddenRowIds()).toEqual(['b1', 'c1']);
    expect(sellerToggleBtn.classList.contains('poexd-active')).toBe(true);
    expect(sellerToggleBtn.getAttribute('aria-pressed')).toBe('true');

    // 右側箭頭展開門檻調整彈窗（最低門檻為 2，無 0 選項）
    sellerMenuBtn.click();
    await flush();
    expect(shadow.querySelector('[data-board-official-seller-count-popover]')).not.toBeNull();
    expect(shadow.querySelector('[data-board-official-seller-preset="0"]')).toBeNull();
    expect(shadow.querySelector('[data-board-official-seller-summary]')?.textContent).toContain(
      '1 位賣家',
    );

    // 切換到「≥ 3 件」並記住門檻，再按左側開關一鍵關閉後重開仍記住 ≥ 3
    shadow.querySelector<HTMLButtonElement>('[data-board-official-seller-preset="3"]')!.click();
    await flush();
    expect(hiddenRowIds()).toEqual(['a1', 'a2', 'b1', 'c1']);
    expect(sellerToggleBtn.textContent).toContain('賣家 ≥ 3');

    sellerToggleBtn.click();
    await flush();
    expect(hiddenRowIds()).toEqual([]);
    expect(sellerToggleBtn.classList.contains('poexd-active')).toBe(false);
    expect(sellerToggleBtn.textContent).toContain('賣家 ≥ 3');

    // 重新點「≥ 2 件」並驗證頂部還原橫條
    sellerMenuBtn.click();
    await flush();
    shadow.querySelector<HTMLButtonElement>('[data-board-official-seller-preset="2"]')!.click();
    await flush();

    const banner = document.querySelector('.poexd-board-sync-banner');
    expect(banner?.textContent).toContain('2 / 4');

    const resetBtn = banner!.querySelector<HTMLButtonElement>('[data-board-sync-reset]')!;
    expect(resetBtn.textContent).toBe('恢復官方結果');
    resetBtn.click();
    await flush();
    expect(hiddenRowIds()).toEqual([]);
    expect(document.querySelector('.poexd-board-sync-banner')).toBeNull();
    expect(runtime.filters.getState().itemMinSellerCount).toBe(0);
  });

  it('filters official rows directly via secondary filter popover (keyword, price, instant-only, hide-sold, and independent mods)', async () => {
    deliverResults(cache, [
      {
        id: 'a1',
        account: 'SellerA#1',
        name: 'Victory Nock',
        amount: 10,
        currency: 'chaos',
        explicitMods: ['+80 to maximum Life'],
        extendedMods: {
          explicit: [{ name: 'Athlete', tier: 'P1', magnitudes: [{ hash: 'explicit.stat_life' }] }],
        },
      },
      {
        id: 'a2',
        account: 'SellerA#1',
        name: 'Gale Horn',
        amount: 200,
        currency: 'chaos',
        explicitMods: ['+40% to Fire Resistance'],
        extendedMods: {
          explicit: [{ name: 'Magma', tier: 'S2', magnitudes: [{ hash: 'explicit.stat_fire' }] }],
        },
      },
      {
        id: 'b1',
        account: 'SellerB#2',
        name: 'Whisper Bow',
        amount: 15,
        currency: 'chaos',
        instantBuyout: false,
      },
      {
        id: 'c1',
        account: 'SellerC#3',
        name: 'Sold Ring',
        amount: 12,
        currency: 'chaos',
      },
    ]);
    runtime.session.markSold('c1');
    await flush();

    const secondaryBtn = document.querySelector<HTMLButtonElement>(
      '[data-board-official-filter-toggle]',
    )!;
    secondaryBtn.click();
    await flush();

    const shadow = getOverlayShadow();
    expect(shadow.querySelector('[data-board-official-secondary-popover]')).not.toBeNull();

    // 1. 關鍵字過濾（輸入防抖後生效，清除時立即還原）
    const keywordInput = shadow.querySelector<HTMLInputElement>('[data-board-official-keyword]')!;
    keywordInput.value = 'Victory';
    keywordInput.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => {
      expect(hiddenRowIds()).toEqual(['a2', 'b1', 'c1']);
    });
    expect(secondaryBtn.querySelector('.poexd-board-filter-badge')?.textContent).toBe('1');

    // 清空關鍵字應立即還原官方結果列
    keywordInput.value = '';
    keywordInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    expect(hiddenRowIds()).toEqual([]);

    // 2. 獨立詞綴篩選（點選第一個詞綴選項）
    const lifeOption = shadow.querySelector<HTMLButtonElement>(
      '[data-board-mod-option][data-mod-key*="explicit.stat_life"] [data-board-mod-option-toggle]',
    )!;
    lifeOption.click();
    await flush();

    expect(hiddenRowIds()).toEqual(['a2', 'b1', 'c1']);
    expect(secondaryBtn.querySelector('.poexd-board-filter-badge')?.textContent).toBe('1');

    // 3. 清除條件後測試價格上限 + 只看可直購 + 隱藏已售出
    shadow.querySelector<HTMLButtonElement>('[data-board-official-secondary-clear]')!.click();
    await flush();
    expect(hiddenRowIds()).toEqual([]);

    const priceMaxInput = shadow.querySelector<HTMLInputElement>(
      '[data-board-official-price-max]',
    )!;
    priceMaxInput.value = '50';
    priceMaxInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    expect(hiddenRowIds()).toEqual(['a2']);

    shadow.querySelector<HTMLElement>('[data-board-official-instant-only]')!.click();
    await flush();
    expect(hiddenRowIds()).toEqual(['a2', 'b1']);

    shadow.querySelector<HTMLElement>('[data-board-official-hide-sold]')!.click();
    await flush();
    expect(hiddenRowIds()).toEqual(['a2', 'b1', 'c1']);
    expect(secondaryBtn.querySelector('.poexd-board-filter-badge')?.textContent).toBe('3');
  });

  it('shares filter state bidirectionally with Sidebar ResultBoardPane', async () => {
    deliverResults(cache, [
      { id: 'a1', account: 'SellerA#1', name: 'Alpha', amount: 10 },
      { id: 'a2', account: 'SellerA#1', name: 'Beta', amount: 20 },
      { id: 'b1', account: 'SellerB#2', name: 'Gamma', amount: 30 },
      { id: 'c1', account: 'SellerC#3', name: 'Delta', amount: 40 },
    ]);
    await flush();

    // 從官方分割按鈕左側一鍵套用賣家 ≥ 2
    document.querySelector<HTMLButtonElement>('[data-board-official-seller-count-toggle]')!.click();
    await flush();
    expect(hiddenRowIds()).toEqual(['b1', 'c1']);

    // 打開側邊欄 ResultBoardPane，應同步進入賣家分組模式（顯示 SellerA#1）與啟用中的「賣家 ≥ 2」開關
    const sidebarContainer = document.createElement('div');
    document.body.appendChild(sidebarContainer);
    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(sidebarContainer);
    unmountSidebar = () => {
      app.unmount();
      sidebarContainer.remove();
    };
    await flush();

    expect(sidebarContainer.querySelectorAll('[data-board-seller]')).toHaveLength(1);
    const sidebarSellerToggle = sidebarContainer.querySelector<HTMLButtonElement>(
      '[data-board-seller-filter-toggle]',
    )!;
    expect(sidebarSellerToggle.getAttribute('aria-pressed')).toBe('true');
    expect(sidebarSellerToggle.textContent).toContain('賣家 ≥ 2');

    // 在側邊欄點左側開關關閉賣家篩選 → 回到物品清單且官方結果列同步還原
    sidebarSellerToggle.click();
    await flush();
    expect(hiddenRowIds()).toEqual([]);
    expect(sidebarContainer.querySelectorAll('[data-board-entry-id]')).toHaveLength(4);
  });

  it('closes popover on Escape or outside click, and resets filters on new search', async () => {
    deliverResults(cache, [
      { id: 'a1', account: 'SellerA#1', name: 'Alpha', amount: 10 },
      { id: 'a2', account: 'SellerA#1', name: 'Beta', amount: 20 },
      { id: 'b1', account: 'SellerB#2', name: 'Gamma', amount: 30 },
      { id: 'c1', account: 'SellerC#3', name: 'Delta', amount: 40 },
    ]);
    await flush();

    const sellerMenuBtn = document.querySelector<HTMLButtonElement>(
      '[data-board-official-seller-count-menu]',
    )!;
    sellerMenuBtn.click();
    await flush();
    const shadow = getOverlayShadow();
    expect(shadow.querySelector('[data-board-official-seller-count-popover]')).not.toBeNull();

    // Escape 關閉浮層
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush();
    expect(shadow.querySelector('[data-board-official-seller-count-popover]')).toBeNull();

    // 重新打開並啟用篩選，再點外部區域關閉
    sellerMenuBtn.click();
    await flush();
    shadow.querySelector<HTMLButtonElement>('[data-board-official-seller-preset="2"]')!.click();
    await flush();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await flush();
    expect(shadow.querySelector('[data-board-official-seller-count-popover]')).toBeNull();
    expect(hiddenRowIds()).toEqual(['b1', 'c1']);

    // 換新搜尋時自動重設直接篩選與官方隱藏狀態
    deliverResults(cache, [{ id: 'a1', account: 'SellerA#1', name: 'New', amount: 5 }], 's2');
    await flush();
    expect(runtime.filters.getState().itemMinSellerCount).toBe(0);
    expect(runtime.filters.getState().officialFilterMode).toBe('none');
    expect(hiddenRowIds()).toEqual([]);
  });

  it('clamps popover placement within viewport and sidebar safe insets', () => {
    const placed = computePopoverPlacement(
      { left: 1050, right: 1180, top: 20, bottom: 50 },
      { width: 1280, height: 800 },
      368,
      { left: 0, right: 320 },
    );
    expect(placed.left + 368).toBeLessThanOrEqual(1280 - 320 - 8);
    expect(placed.top).toBe(56);
    expect(placed.maxHeight).toBe(800 - 56 - 8);
  });

  it('keeps official buttons inactive for sidebar-only filters and opening seller menu alone does not activate direct mode', async () => {
    deliverResults(cache, [
      { id: 'a1', account: 'SellerA#1', name: 'Alpha', amount: 10 },
      { id: 'a2', account: 'SellerA#1', name: 'Beta', amount: 20 },
      { id: 'b1', account: 'SellerB#2', name: 'Gamma', amount: 30 },
      { id: 'c1', account: 'SellerC#3', name: 'Delta', amount: 40 },
    ]);
    await flush();

    // 側邊欄設定條件但未開啟同步：官方結果列不應隱藏，官方按鈕也不應顯示為啟用中
    runtime.filters.setKeyword('Alpha', 'sidebar');
    await flush();
    const secondaryBtn = document.querySelector<HTMLButtonElement>(
      '[data-board-official-filter-toggle]',
    )!;
    expect(hiddenRowIds()).toEqual([]);
    expect(secondaryBtn.classList.contains('poexd-active')).toBe(false);
    expect(secondaryBtn.querySelector('.poexd-board-filter-badge')).toBeNull();

    // 僅展開官方賣家門檻選單（未點門檻按鈕）不應誤觸 direct 模式把側邊欄條件套到官方列
    const sellerMenuBtn = document.querySelector<HTMLButtonElement>(
      '[data-board-official-seller-count-menu]',
    )!;
    sellerMenuBtn.click();
    await flush();
    expect(
      getOverlayShadow().querySelector('[data-board-official-seller-count-popover]'),
    ).not.toBeNull();
    expect(runtime.filters.getState().officialFilterMode).toBe('none');
    expect(hiddenRowIds()).toEqual([]);
  });

  it('loads rates when sidebar updates price bounds during direct mode and reveals official keyword in Sidebar', async () => {
    deliverResults(cache, [
      { id: 'a1', account: 'SellerA#1', name: 'Alpha', amount: 10, currency: 'chaos' },
      { id: 'a2', account: 'SellerA#1', name: 'Beta', amount: 200, currency: 'chaos' },
      { id: 'b1', account: 'SellerB#2', name: 'Gamma', amount: 30, currency: 'chaos' },
      { id: 'c1', account: 'SellerC#3', name: 'Delta', amount: 40, currency: 'chaos' },
    ]);
    await flush();

    // 先由官方按鈕一鍵開啟賣家 ≥ 2（尚未打開二次篩選面板），再從側邊欄設定最高價 50c
    document.querySelector<HTMLButtonElement>('[data-board-official-seller-count-toggle]')!.click();
    await flush();
    expect(hiddenRowIds()).toEqual(['b1', 'c1']);

    // 從側邊欄新增價格上限後，宿主應自動補載匯率並讓官方結果列與徽章立即套用價格條件
    runtime.filters.setPriceMaxText('50', 'sidebar');
    await flush();
    // SellerA 只剩 a1 <= 50c（1 件 < 2 件門檻），因此全部隱藏
    expect(hiddenRowIds()).toEqual(['a1', 'a2', 'b1', 'c1']);
    expect(
      document.querySelector('[data-board-official-filter-toggle] .poexd-board-filter-badge')
        ?.textContent,
    ).toBe('1');

    // 在官方設定關鍵字後打開側邊欄，搜尋框應自動顯示該關鍵字
    runtime.filters.resetAllFilters();
    runtime.filters.setKeyword('Alpha', 'official');
    await flush();

    const sidebarContainer = document.createElement('div');
    document.body.appendChild(sidebarContainer);
    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(sidebarContainer);
    unmountSidebar = () => {
      app.unmount();
      sidebarContainer.remove();
    };
    await flush();

    const sidebarKeywordInput =
      sidebarContainer.querySelector<HTMLInputElement>('[data-board-keyword]');
    expect(sidebarKeywordInput).not.toBeNull();
    expect(sidebarKeywordInput!.value).toBe('Alpha');
  });

  it('resets hideSold on new search in direct mode and hides quick filters during Similar Item Search batches', async () => {
    deliverResults(cache, [
      { id: 'a1', account: 'SellerA#1', name: 'Alpha', amount: 10 },
      { id: 'a2', account: 'SellerA#1', name: 'Beta', amount: 20 },
      { id: 'b1', account: 'SellerB#2', name: 'Gamma', amount: 30 },
      { id: 'c1', account: 'SellerC#3', name: 'Delta', amount: 40 },
    ]);
    runtime.session.markSold('c1');
    await flush();

    // 開啟二次篩選並勾選隱藏已售出
    const secondaryBtn = document.querySelector<HTMLButtonElement>(
      '[data-board-official-filter-toggle]',
    )!;
    secondaryBtn.click();
    await flush();
    getOverlayShadow().querySelector<HTMLElement>('[data-board-official-hide-sold]')!.click();
    await flush();
    expect(runtime.filters.getState().hideSold).toBe(true);
    expect(hiddenRowIds()).toEqual(['c1']);

    // 進入找相似合成批次時：立即關閉浮層並隱藏快速篩選按鈕組
    const group = document.querySelector<HTMLElement>('.poexd-board-quick-filters')!;
    setSimilarBatchActive(true);
    try {
      await flush();
      expect(group.hidden).toBe(true);
      expect(
        getOverlayShadow().querySelector('[data-board-official-secondary-popover]'),
      ).toBeNull();
      // 合成批次期間即使程式觸發點擊也不開啟浮層
      secondaryBtn.click();
      await flush();
      expect(
        getOverlayShadow().querySelector('[data-board-official-secondary-popover]'),
      ).toBeNull();
    } finally {
      setSimilarBatchActive(false);
    }
    await flush();
    expect(group.hidden).toBe(false);
    expect(hiddenRowIds()).toEqual(['c1']);

    // 換新搜尋時，direct 模式下勾選的 hideSold 應一併重設
    deliverResults(cache, [{ id: 'a1', account: 'SellerA#1', name: 'Fresh', amount: 5 }], 's2');
    await flush();
    expect(runtime.filters.getState().hideSold).toBe(false);
    expect(runtime.filters.getState().officialFilterMode).toBe('none');
  });

  it('switches directly between popovers and applies the seller preset directly', async () => {
    deliverResults(cache, [
      { id: 'a1', account: 'SellerA#1', name: 'Alpha', amount: 10 },
      { id: 'a2', account: 'SellerA#1', name: 'Beta', amount: 20 },
      { id: 'b1', account: 'SellerB#2', name: 'Gamma', amount: 30 },
      { id: 'c1', account: 'SellerC#3', name: 'Delta', amount: 40 },
    ]);
    await flush();

    const secondaryBtn = document.querySelector<HTMLButtonElement>(
      '[data-board-official-filter-toggle]',
    )!;
    const sellerMenuBtn = document.querySelector<HTMLButtonElement>(
      '[data-board-official-seller-count-menu]',
    )!;
    const shadow = getOverlayShadow();

    // 開啟二次篩選後直接切換至賣家門檻調整浮層
    secondaryBtn.click();
    await flush();
    expect(shadow.querySelector('[data-board-official-secondary-popover]')).not.toBeNull();
    expect(shadow.querySelector('[data-board-official-seller-count-popover]')).toBeNull();

    sellerMenuBtn.click();
    await flush();
    expect(shadow.querySelector('[data-board-official-secondary-popover]')).toBeNull();
    expect(shadow.querySelector('[data-board-official-seller-count-popover]')).not.toBeNull();

    shadow.querySelector<HTMLButtonElement>('[data-board-official-seller-preset="2"]')!.click();
    await flush();
    expect(runtime.filters.getState().officialFilterMode).toBe('direct');
    expect(hiddenRowIds()).toEqual(['b1', 'c1']);
  });

  it('provides batch load controls in both official popovers and the active filter banner with shared preset', async () => {
    const loadBatchesSpy = vi.spyOn(runtime.loader, 'loadBatches').mockResolvedValue(undefined);
    const loadAllSpy = vi.spyOn(runtime.loader, 'loadAll').mockResolvedValue(undefined);

    const results = [
      rawResult({ id: 'a1', account: 'SellerA#1', name: 'Alpha', searchId: SEARCH }),
      rawResult({ id: 'a2', account: 'SellerA#1', name: 'Beta', searchId: SEARCH }),
      rawResult({ id: 'b1', account: 'SellerB#2', name: 'Gamma', searchId: SEARCH }),
      rawResult({ id: 'c1', account: 'SellerC#3', name: 'Delta', searchId: SEARCH }),
    ];
    // 模擬官方共有 100 筆，目前已取得 4 筆（還有更多可載入）
    dispatchPoeEvent(
      'poexd-search-result-summary',
      serializeSearchResultSummary({
        searchId: SEARCH,
        total: 500,
        resultCount: 100,
        inexact: false,
      }),
    );
    const detail = serializePoeFetchResponse({
      url: `https://www.pathofexile.com/api/trade/fetch/${results.map((r) => r.id).join(',')}?query=${SEARCH}`,
      data: { result: results },
    });
    dispatchPoeEvent('poexd-fetch-response', detail);
    cache.ingestFetchResponse(detail);
    await flush();

    // 1. 兩個浮動彈窗不再重複放置載入列；載入與批次切換集中於「看板篩選中」橫條
    document.querySelector<HTMLButtonElement>('[data-board-official-seller-count-menu]')!.click();
    await flush();
    const shadow = getOverlayShadow();
    expect(shadow.querySelector('[data-board-official-load-bar]')).toBeNull();

    // 套用「≥ 2 件」篩選後，頂部篩選中橫條出現分割載入鈕（下 10 筆 ＋ ▾ 切換）與「恢復官方結果」
    shadow.querySelector<HTMLButtonElement>('[data-board-official-seller-preset="2"]')!.click();
    await flush();

    const banner = document.querySelector('.poexd-board-sync-banner')!;
    const bannerLoadBtn = banner.querySelector<HTMLButtonElement>('[data-board-sync-load]')!;
    const bannerMenuBtn = banner.querySelector<HTMLButtonElement>('[data-board-sync-load-menu]')!;
    const bannerResetBtn = banner.querySelector<HTMLButtonElement>('[data-board-sync-reset]')!;
    expect(bannerLoadBtn.textContent).toBe('下 10 筆');
    expect(bannerResetBtn.textContent).toBe('恢復官方結果');

    bannerLoadBtn.click();
    expect(loadBatchesSpy).toHaveBeenCalledWith(1);

    // 透過橫條右側箭頭切換預設為「下 30 筆」並立即載入
    bannerMenuBtn.click();
    await flush();
    banner.querySelector<HTMLButtonElement>('[data-board-sync-load-option="30"]')!.click();
    await flush();
    expect(runtime.filters.getState().loadPreset).toBe(30);
    expect(loadBatchesSpy).toHaveBeenCalledWith(3);
    expect(bannerLoadBtn.textContent).toBe('下 30 筆');

    // 再切換為「載入全部」並確認二次篩選彈窗也無重複載入列
    bannerMenuBtn.click();
    await flush();
    banner.querySelector<HTMLButtonElement>('[data-board-sync-load-option="all"]')!.click();
    await flush();
    expect(loadAllSpy).toHaveBeenCalledTimes(1);
    expect(bannerLoadBtn.textContent).toBe('載入全部');

    document.querySelector<HTMLButtonElement>('[data-board-official-filter-toggle]')!.click();
    await flush();
    expect(shadow.querySelector('[data-board-official-load-bar]')).toBeNull();
  });

  it('renders inline non-occluding seller strip, locks seller rows, copies stash regex, and syncs inline item picks with Sidebar', async () => {
    const resultset = document.querySelector('.resultset')!;
    resultset.innerHTML = ['a1', 'a2', 'b1', 'b2', 'c1']
      .map((id) => `<div class="row" data-id="${id}"></div>`)
      .join('');
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    deliverResults(cache, [
      {
        id: 'a1',
        account: 'SellerA#1',
        name: 'Victory Nock',
        amount: 10,
        currency: 'chaos',
        stash: { name: 'Sale', x: 1, y: 2 },
      },
      {
        id: 'a2',
        account: 'SellerA#1',
        name: 'Gale Horn',
        amount: 20,
        currency: 'chaos',
        stash: { name: 'Sale', x: 3, y: 4 },
      },
      {
        id: 'b1',
        account: 'SellerB#2',
        name: 'Shadow Song',
        amount: 5,
        currency: 'chaos',
        stash: { name: 'Dump', x: 0, y: 0 },
      },
      {
        id: 'b2',
        account: 'SellerB#2',
        name: 'Raven Bite',
        amount: 5,
        currency: 'chaos',
        stash: { name: 'Dump', x: 1, y: 0 },
      },
      {
        id: 'c1',
        account: 'SellerC#3',
        name: 'Solo Ring',
        amount: 1,
        currency: 'chaos',
      },
    ]);
    await flush();

    // 關閉狀態下，內嵌賣家列隱藏
    const stripHost = document.querySelector<HTMLElement>(RESULT_BOARD_SELLER_STRIP_HOST_TAG)!;
    expect(stripHost.hidden).toBe(true);

    // 一鍵開啟賣家 ≥ 2：內嵌賣家列緊貼在 .poexd-board-sync-banner 後（.resultset 上方），列出兩位符合賣家
    document.querySelector<HTMLButtonElement>('[data-board-official-seller-count-toggle]')!.click();
    await flush();

    expect(stripHost.hidden).toBe(false);
    const banner = document.querySelector('.poexd-board-sync-banner')!;
    expect(banner.nextElementSibling).toBe(stripHost);
    expect(hiddenRowIds()).toEqual(['c1']);

    const stripShadow = getSellerStripShadow();
    expect(stripShadow.querySelectorAll('[data-board-strip-seller]')).toHaveLength(2);

    // 點選 SellerA#1 晶片：官方結果列只保留 SellerA#1 的 a1、a2，同時展開該賣家分頁 Regex
    stripShadow.querySelector<HTMLButtonElement>('[data-board-strip-seller="SellerA#1"]')!.click();
    await flush();
    expect(hiddenRowIds()).toEqual(['b1', 'b2', 'c1']);
    expect(stripShadow.querySelector('[data-board-strip-selected-seller]')).not.toBeNull();
    expect(stripShadow.querySelectorAll('[data-board-strip-stash-group]')).toHaveLength(1);

    // 一鍵複製分頁倉庫搜尋 Regex
    const copyBtn = stripShadow.querySelector<HTMLButtonElement>('[data-board-strip-copy-regex]')!;
    copyBtn.click();
    await flush();
    expect(writeText).toHaveBeenCalledTimes(1);
    const fullRegex = writeText.mock.calls[0][0];
    expect(fullRegex).toContain('Victory Nock');
    expect(fullRegex).toContain('Gale Horn');

    // 展開「挑選物品」內嵌勾選清單，取消勾選 a2 → Regex 即時排掉 Gale Horn，且與側邊欄共用勾選狀態
    stripShadow.querySelector<HTMLButtonElement>('[data-board-strip-pick-toggle]')!.click();
    await flush();
    const pickItems = stripShadow.querySelectorAll('[data-board-strip-item-pick]');
    expect(pickItems).toHaveLength(2);
    stripShadow
      .querySelector<HTMLElement>('[data-board-strip-item-id="a2"] [data-board-strip-item-pick]')!
      .click();
    await flush();

    expect(runtime.filters.getState().unpickedIds.has('a2')).toBe(true);
    copyBtn.click();
    await flush();
    expect(writeText).toHaveBeenCalledTimes(2);
    const narrowedRegex = writeText.mock.calls[1][0];
    expect(narrowedRegex).toContain('Victory Nock');
    expect(narrowedRegex).not.toContain('Gale Horn');

    // 進入找相似合成批次時內嵌賣家列自動隱藏，離開後恢復
    setSimilarBatchActive(true);
    try {
      await flush();
      expect(stripHost.hidden).toBe(true);
    } finally {
      setSimilarBatchActive(false);
    }
    await flush();
    expect(stripHost.hidden).toBe(false);

    // 點選「全部 (2)」解除單一賣家鎖定，恢復兩位賣家的 4 筆結果
    stripShadow.querySelector<HTMLButtonElement>('[data-board-strip-seller-all]')!.click();
    await flush();
    expect(hiddenRowIds()).toEqual(['c1']);
    expect(stripShadow.querySelector('[data-board-strip-selected-seller]')).toBeNull();

    // 驗證多倉庫分頁「前往分頁」、本地「已複製」回饋、官方帶隱藏／恢復賣家與單一賣家自動展開
    const travelSpy = vi.spyOn(runtime, 'travel').mockResolvedValue('travelled');
    stripShadow.querySelector<HTMLButtonElement>('[data-board-strip-seller="SellerA#1"]')!.click();
    await flush();
    stripShadow.querySelector<HTMLButtonElement>('[data-board-strip-stash-travel]')!.click();
    await flush();
    // a2 已被取消勾選，前往分頁應自動挑已勾選的 a1（並附上確認成功自動複製回呼）
    expect(travelSpy).toHaveBeenLastCalledWith('a1', expect.any(Function), expect.any(Function));

    // 在官方內嵌帶隱藏 SellerA#1 後只剩 SellerB#2（唯一賣家 → 自動展開其分頁操作區，無需再點晶片）
    stripShadow.querySelector<HTMLButtonElement>('[data-board-strip-hide-seller]')!.click();
    await flush();
    expect(
      stripShadow
        .querySelector('[data-board-strip-selected-seller]')
        ?.getAttribute('data-board-strip-selected-account'),
    ).toBe('SellerB#2');
    expect(stripShadow.querySelector('[data-board-strip-show-hidden]')).not.toBeNull();

    // 點「恢復隱藏」恢復兩位賣家
    stripShadow.querySelector<HTMLButtonElement>('[data-board-strip-show-hidden]')!.click();
    await flush();
    expect(stripShadow.querySelectorAll('[data-board-strip-seller]')).toHaveLength(2);
  });
});

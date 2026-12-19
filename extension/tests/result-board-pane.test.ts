// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.pathofexile.com/trade/search/Covens" }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { disposeResultBoardWorkspace } from '@/components/sidebar/result-board-workspace';
import { createApp, h, nextTick } from 'vue';
import ResultBoardPane from '@/components/sidebar/result-board/ResultBoardPane.vue';
import { ResultBoardRuntime } from '@/entrypoints/content/logic/result-board-runtime';
import { listenPoeEvent } from '@/utils/event-contracts';
import { setActiveDisplayLocalePreference } from '@/utils/i18n';
import { createResultTranslator } from '@/utils/market-result-translator';
import { receiveResultTranslationRequests } from '@/utils/market-result-translation-request';
import { getTradeResultCache, TradeResultCache } from '@/utils/trade-result-cache';
import { provideSimilarSearchEntry } from '@/utils/similar-search-entry';
import { rawResult } from './helpers/result-board-fixtures';

const { runtimeHolder, mockFetchCurrencyRates, prefState, prefListeners, tradeContextState } =
  vi.hoisted(() => ({
    runtimeHolder: { current: undefined as ResultBoardRuntime | undefined },
    mockFetchCurrencyRates: vi.fn<
      () => Promise<{ primary: string; rates: Record<string, number> }>
    >(async () => ({
      primary: 'chaos',
      rates: { chaos: 1, divine: 200 },
    })),
    prefState: { enablePriceComparison: true },
    prefListeners: new Set<(snapshot: { enablePriceComparison: boolean }) => void>(),
    tradeContextState: {
      version: 'poe1' as 'poe1' | 'poe2',
      league: 'Covens' as string | undefined,
    },
  }));

vi.mock('@/utils/preferences', () => ({
  getPreferences: vi.fn(async () => ({
    ok: true,
    value: {
      read: () => ({ enablePriceComparison: prefState.enablePriceComparison }),
      subscribe: (listener: (snapshot: { enablePriceComparison: boolean }) => void) => {
        prefListeners.add(listener);
        listener({ enablePriceComparison: prefState.enablePriceComparison });
        return () => prefListeners.delete(listener);
      },
    },
  })),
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
    fetchCurrencyRates: mockFetchCurrencyRates,
  };
});

vi.mock('@/utils/trade-context', () => ({
  getPoeVersion: () => tradeContextState.version,
  getTradeLeague: () => tradeContextState.league,
}));

describe('ResultBoardPane interactions, translation, instant-only filter & persistent search', () => {
  let container: HTMLElement;
  let unmount: (() => void) | undefined;
  let cache: TradeResultCache;
  let runtime: ResultBoardRuntime;
  let storageData: Record<string, unknown>;
  let previousChrome: unknown;

  const flush = async () => {
    for (let i = 0; i < 4; i += 1) {
      await nextTick();
      await new Promise((r) => setTimeout(r, 0));
    }
  };

  beforeEach(() => {
    tradeContextState.version = 'poe1';
    tradeContextState.league = 'Covens';
    prefState.enablePriceComparison = true;
    prefListeners.clear();
    mockFetchCurrencyRates.mockReset();
    mockFetchCurrencyRates.mockResolvedValue({
      primary: 'chaos',
      rates: { chaos: 1, divine: 200 },
    });
    setActiveDisplayLocalePreference('zh-TW');
    storageData = {};
    previousChrome = (globalThis as { chrome?: unknown }).chrome;
    (globalThis as { chrome?: unknown }).chrome = {
      storage: {
        local: {
          get: vi.fn(async (keys: string[]) => {
            const out: Record<string, unknown> = {};
            for (const key of keys) {
              if (key in storageData) out[key] = storageData[key];
            }
            return out;
          }),
          set: vi.fn(async (patch: Record<string, unknown>) => {
            Object.assign(storageData, patch);
          }),
        },
      },
    };
    cache = new TradeResultCache();
    runtime = new ResultBoardRuntime(cache, document);
    runtimeHolder.current = runtime;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    unmount?.();
    unmount = undefined;
    disposeResultBoardWorkspace(runtime);
    runtime.cleanup();
    container.remove();
    (globalThis as { chrome?: unknown }).chrome = previousChrome;
  });

  /** 價格區間收在工具列按鈕的彈出面板（portal 到 body）裡：打開後輸入最低價 */
  async function setPriceMin(value: string) {
    if (!document.body.querySelector('[data-board-price-popover]')) {
      container.querySelector<HTMLElement>('[data-board-price-toggle]')!.click();
      await flush();
    }
    const minInput = document.body.querySelector<HTMLInputElement>('[data-board-price-min]')!;
    minInput.value = value;
    minInput.dispatchEvent(new Event('input'));
    await flush();
  }

  /** 「至少可直購」門檻收在工具列按鈕的彈出面板（portal 到 body）裡：需要時先打開 */
  async function minCountControl<T extends HTMLElement>(selector: string): Promise<T> {
    if (!document.body.querySelector('[data-board-min-count-popover]')) {
      container.querySelector<HTMLElement>('[data-board-min-count-toggle]')!.click();
      await flush();
    }
    return document.body.querySelector<T>(selector)!;
  }

  /** 倉庫搜尋 regex 預設收合：展開 root 底下所有倉庫分頁的字串（單段用箭頭，多段用「字串分 N 段」） */
  async function showRegex(root: ParentNode = container) {
    for (const toggle of root.querySelectorAll<HTMLElement>(
      '[data-board-stash-regex-toggle], [data-board-stash-regex-parts-toggle]',
    )) {
      if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
    }
    await flush();
  }

  function mockClipboard() {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    return writeText;
  }

  function ingest(entries: ReturnType<typeof rawResult>[], searchId = 'search-1') {
    runtime.session.setSummary({
      searchId,
      resultCount: entries.length,
      total: entries.length,
      inexact: false,
    });
    for (const entry of entries) {
      cache.ingestResult(
        { ...entry, sourceSearchId: searchId },
        { sourceSearchId: searchId, league: 'Covens' },
      );
    }
    runtime.session.observeFetch(searchId);
  }

  it('translates rare, magic, and normal result item names via rarity header class and requestResultTranslation', async () => {
    const translator = createResultTranslator({
      modLines: {},
      items: {
        'vaal regalia': '瓦爾法衣',
        'heavy belt': '重革腰帶',
        'closed helm': '緊閉之盔',
      },
      labels: {},
      templates: [['Superior {0}', '精良的 {0}']],
      affixes: {
        prefix: { "rhex's": '雛鳥的' },
        suffix: { 'of the troll': '食人之' },
      },
      rareNames: {
        prefix: { doom: '末日' },
        suffix: { shell: '之殼' },
      },
    });
    const receiver = receiveResultTranslationRequests(document);
    receiver.attach((root) => translator.translate(root));

    try {
      ingest([
        rawResult({ id: 'r1', name: 'Doom Shell', typeLine: 'Vaal Regalia', frameType: 2 }),
        rawResult({
          id: 'r2',
          name: '',
          typeLine: "Superior Rhex's Closed Helm of the Troll",
          frameType: 1,
        }),
        rawResult({ id: 'r3', name: '', typeLine: 'Heavy Belt', frameType: 0 }),
      ]);

      const app = createApp({ render: () => h(ResultBoardPane) });
      app.mount(container);
      unmount = () => app.unmount();
      await flush();

      const names = Array.from(container.querySelectorAll('[data-board-entry-name]')).map((el) =>
        el.textContent?.trim(),
      );
      expect(names).toEqual(['末日 之殼瓦爾法衣', '精良的 雛鳥的食人之緊閉之盔', '重革腰帶']);
    } finally {
      receiver.dispose();
    }
  });

  it('keeps sellers out of the item meta, colours purchase status, and shows the seller in expanded details', async () => {
    ingest([
      rawResult({ id: 'r1', account: 'Seller#1', character: 'CharOne' }),
      rawResult({ id: 'r2', account: 'Seller#2', instantBuyout: false, online: 'offline' }),
      rawResult({ id: 'r3', account: 'Seller#3', instantBuyout: false, online: 'afk' }),
    ]);

    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    const rows = Array.from(container.querySelectorAll<HTMLElement>('[data-board-entry-id]'));
    const metaOf = (row: HTMLElement) =>
      row.querySelector('[data-board-entry-meta]')?.textContent ?? '';
    expect(metaOf(rows[0])).toBe('');
    expect(metaOf(rows[1])).not.toContain('Seller#2');

    const tonedParts = (row: HTMLElement) =>
      Array.from(row.querySelectorAll<HTMLElement>('[data-meta-part]'))
        .filter((part) => part.className.length > 0)
        .map((part) => [part.textContent?.trim(), part.className.includes('destructive')]);
    expect(tonedParts(rows[0])).toEqual([]);
    expect(tonedParts(rows[1])).toEqual([
      ['需私訊', false],
      ['離線', true],
    ]);
    expect(tonedParts(rows[2])).toEqual([
      ['需私訊', false],
      ['AFK', false],
    ]);

    expect(container.querySelector('[data-board-entry-seller]')).toBeNull();
    rows[0].querySelector<HTMLElement>('[data-board-entry-toggle]')!.click();
    await flush();
    expect(metaOf(rows[0])).not.toBe('');
    expect(container.querySelector('[data-board-entry-seller]')?.textContent?.trim()).toBe(
      '賣家：CharOne (Seller#1)',
    );
  });

  it('marks items from sellers with several instant listings and jumps to that seller', async () => {
    ingest([
      rawResult({ id: 'r1', account: 'Bulk#1', name: 'Doom Ward' }),
      rawResult({ id: 'r2', account: 'Solo#2', name: 'Grim Coat' }),
      rawResult({ id: 'r3', account: 'Bulk#1', name: 'Solar Edge' }),
      rawResult({ id: 'r4', account: 'Bulk#1', name: 'Rune Band', instantBuyout: false }),
      rawResult({ id: 'r5', account: 'Bulk#1', name: 'Gale Grip' }),
    ]);
    runtime.session.markSold('r5');

    const toasts: string[] = [];
    const stopToasts = listenPoeEvent('poexd-toast', (detail) => toasts.push(detail.message));

    try {
      const app = createApp({ render: () => h(ResultBoardPane) });
      app.mount(container);
      unmount = () => app.unmount();
      await flush();

      const inRow = (id: string, selector: string) =>
        container.querySelector<HTMLElement>(`[data-board-entry-id="${id}"] ${selector}`);
      const openItemMenu = async (id: string) => {
        const trigger = inRow(id, '[data-board-item-menu]')!;
        expect(trigger).not.toBeNull();
        trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
        trigger.click();
        await flush();
      };
      const closeItemMenu = async (id: string) => {
        inRow(id, '[data-board-item-menu]')?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        );
        await flush();
      };

      expect(inRow('r1', '[data-board-same-seller]')?.textContent?.trim()).toBe('同賣家 ×3');
      // 標記只是資訊，不是巢狀在可點擊列裡的按鈕
      expect(inRow('r1', '[data-board-same-seller]')?.tagName).toBe('SPAN');
      expect(inRow('r2', '[data-board-same-seller]')).toBeNull();
      // 需私訊與已售出的物品不標示
      expect(inRow('r4', '[data-board-same-seller]')).toBeNull();
      expect(inRow('r5', '[data-board-same-seller]')).toBeNull();
      await openItemMenu('r5');
      expect(document.body.querySelector('[data-board-focus-seller]')).toBeNull();
      await closeItemMenu('r5');

      // 門檻高於該賣家件數時先降低門檻（並提示），切過去才看得到
      container.querySelector<HTMLElement>('[data-board-seller-filter-toggle]')!.click();
      await flush();
      for (let i = 0; i < 2; i += 1) {
        (await minCountControl('[data-board-min-count-inc]')).click();
        await flush();
      }
      expect((await minCountControl<HTMLInputElement>('[data-board-min-count]')).value).toBe('4');
      container.querySelector<HTMLElement>('[data-board-seller-filter-toggle]')!.click();
      await flush();

      await openItemMenu('r1');
      document.body.querySelector<HTMLElement>('[data-board-focus-seller]')!.click();
      await flush();

      expect(
        container.querySelector('[data-board-seller-filter-toggle]')?.getAttribute('aria-pressed'),
      ).toBe('true');
      expect((await minCountControl<HTMLInputElement>('[data-board-min-count]')).value).toBe('3');
      expect(
        container.querySelector('[data-board-seller-filter-toggle]')?.textContent?.trim(),
      ).toBe('賣家 ≥ 3');
      expect(toasts).toEqual(['已把「至少可直購」調為 3 件，才看得到這位賣家']);
      const seller = container.querySelector<HTMLElement>('[data-board-seller="Bulk#1"]');
      expect(seller).not.toBeNull();
      expect(
        seller!.querySelector('[data-board-seller-toggle]')?.getAttribute('aria-expanded'),
      ).toBe('true');
      // 物品列沒有被展開（只切換賣家分組模式）
      expect(container.querySelector('[data-board-entry-card]')).toBeNull();

      // 門檻已足夠時不再調整也不提示
      container.querySelector<HTMLElement>('[data-board-seller-filter-toggle]')!.click();
      await flush();
      await openItemMenu('r1');
      document.body.querySelector<HTMLElement>('[data-board-focus-seller]')!.click();
      await flush();
      expect(toasts).toHaveLength(1);
    } finally {
      stopToasts();
    }
  });

  it('keeps the seller view compact: one seller open at a time, streamlined controls, locate-only item hover', async () => {
    ingest([
      rawResult({ id: 'a1', account: 'SellerA#1', name: 'Alpha', amount: 10 }),
      rawResult({ id: 'a2', account: 'SellerA#1', name: 'Beta', amount: 20 }),
      rawResult({ id: 'b1', account: 'SellerB#2', name: 'Gamma', amount: 5 }),
      rawResult({ id: 'b2', account: 'SellerB#2', name: 'Delta', amount: 5 }),
    ]);

    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    // 一般物品模式有「全部展開」與「排序」；開啟賣家篩選後隱藏此兩鈕，但保留「同步過濾左側列表」與價格篩選並持續同步
    expect(container.querySelector('[data-board-expand-toggle]')).not.toBeNull();
    expect(container.querySelector('[data-board-sort]')).not.toBeNull();
    expect(container.querySelector('[data-board-sync-official]')).not.toBeNull();
    const syncSpy = vi.spyOn(runtime, 'syncOfficialFilter');
    await setPriceMin('10');
    container.querySelector<HTMLElement>('[data-board-sync-official]')!.click();
    await flush();
    expect(syncSpy).toHaveBeenLastCalledWith(expect.objectContaining({ totalCount: 4 }));

    // 清除價格下限再開啟賣家分組模式，驗證兩位賣家皆出現且官方同步仍保持啟用
    container.querySelector<HTMLElement>('[data-board-price-chip-clear]')!.click();
    await flush();
    container.querySelector<HTMLElement>('[data-board-seller-filter-toggle]')!.click();
    await flush();
    expect(container.querySelector('[data-board-expand-toggle]')).toBeNull();
    expect(container.querySelector('[data-board-sort]')).toBeNull();
    expect(container.querySelector('[data-board-sync-official]')).not.toBeNull();

    const seller = (account: string) =>
      container.querySelector<HTMLElement>(`[data-board-seller="${account}"]`)!;
    const isOpen = (account: string) =>
      seller(account).querySelector('[data-board-seller-toggle]')?.getAttribute('aria-expanded');

    // 收合時隱藏賣家按鈕不出現，只有標題列一顆前往藏身處
    expect(seller('SellerA#1').querySelector('[data-board-seller-hide]')).toBeNull();
    expect(seller('SellerA#1').querySelectorAll('[data-board-seller-travel]')).toHaveLength(1);

    seller('SellerA#1').querySelector<HTMLElement>('[data-board-seller-toggle]')!.click();
    await flush();
    expect(isOpen('SellerA#1')).toBe('true');

    // 展開後才顯示隱藏賣家；全部勾選時勾選總價等於標題列總價，不重複顯示；前往藏身處只有標題列一個
    expect(seller('SellerA#1').querySelector('[data-board-seller-hide]')).not.toBeNull();
    expect(seller('SellerA#1').querySelector('[data-board-seller-picked]')).toBeNull();
    expect(seller('SellerA#1').querySelectorAll('[data-board-seller-travel]')).toHaveLength(1);
    expect(seller('SellerA#1').querySelector('[data-board-seller-expanded-travel]')).toBeNull();

    // 賣家底下的物品列只保留「在官方結果中定位」，不顯示找相似、單件前往與釘選按鈕
    const locateSpy = vi.spyOn(runtime, 'locate').mockReturnValue(true);
    const row = seller('SellerA#1').querySelector<HTMLElement>('[data-board-entry-id="a2"]')!;
    const locateBtn = row.querySelector<HTMLElement>('[data-board-locate]');
    expect(locateBtn).not.toBeNull();
    locateBtn!.click();
    expect(locateSpy).toHaveBeenCalledWith('a2');
    expect(row.querySelector('[data-board-similar]')).toBeNull();
    expect(row.querySelector('[data-board-travel]')).toBeNull();
    expect(row.querySelector('[data-board-pin]')).toBeNull();

    // 取消勾選一件：出現勾選摘要，該列淡化
    row.querySelector<HTMLElement>('[data-board-pick]')!.click();
    await flush();
    expect(seller('SellerA#1').querySelector('[data-board-seller-picked]')?.textContent).toContain(
      '已勾選 1 件',
    );
    const toggle = row.querySelector('[data-board-entry-toggle]');
    expect(toggle?.hasAttribute('data-board-entry-unpicked')).toBe(true);
    expect(toggle?.className).not.toContain('opacity-65');

    // 展開另一位賣家時自動收合前一位
    seller('SellerB#2').querySelector<HTMLElement>('[data-board-seller-toggle]')!.click();
    await flush();
    expect(isOpen('SellerB#2')).toBe('true');
    expect(isOpen('SellerA#1')).toBe('false');
  });

  it('shows instant-only checkbox only when results mix instant buyout and whisper-only listings', async () => {
    ingest([
      rawResult({ id: 'r1', instantBuyout: true }),
      rawResult({ id: 'r2', instantBuyout: true }),
    ]);

    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    // All instant buyout -> checkbox hidden
    expect(container.querySelector('[data-board-instant-only]')).toBeNull();
    expect(container.querySelectorAll('[data-board-entry-id]')).toHaveLength(2);

    // Mixed -> checkbox appears and filters
    ingest([
      rawResult({ id: 'r1', instantBuyout: true }),
      rawResult({ id: 'r2', instantBuyout: true }),
      rawResult({ id: 'r3', instantBuyout: false }),
    ]);
    await flush();

    const checkbox = container.querySelector<HTMLElement>('[data-board-instant-only]');
    expect(checkbox).not.toBeNull();
    checkbox!.click();
    await flush();
    expect(container.querySelectorAll('[data-board-entry-id]')).toHaveLength(2);

    // Next search is all whisper-only -> checkbox hides and does NOT trap user with empty filtered list
    cache.clear();
    ingest([rawResult({ id: 'w1', instantBuyout: false, searchId: 'search-2' })], 'search-2');
    await flush();
    expect(container.querySelector('[data-board-instant-only]')).toBeNull();
    expect(container.querySelectorAll('[data-board-entry-id]')).toHaveLength(1);
  });

  it('toggles search input from a persistent button and persists its visibility', async () => {
    ingest([
      rawResult({ id: 'r1', name: 'Alpha', typeLine: 'Ring' }),
      rawResult({ id: 'r2', name: 'Beta', typeLine: 'Belt' }),
    ]);

    const app1 = createApp({ render: () => h(ResultBoardPane) });
    app1.mount(container);
    unmount = () => app1.unmount();
    await flush();

    // Hidden by default
    expect(container.querySelector('[data-board-keyword]')).toBeNull();
    const toggle = container.querySelector<HTMLElement>('[data-board-search-toggle]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    // Click to open -> shows search input & persists true
    toggle.click();
    await flush();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const input = container.querySelector<HTMLInputElement>('[data-board-keyword]');
    expect(input).not.toBeNull();
    expect(storageData.resultBoardSearchVisible_poe1).toBe(true);

    // Filter then press Esc -> clears keyword, closes box, persists false
    const input2 = container.querySelector<HTMLInputElement>('[data-board-keyword]')!;
    input2.value = 'Alpha';
    input2.dispatchEvent(new Event('input'));
    await new Promise((r) => setTimeout(r, 180));
    await flush();
    expect(container.querySelectorAll('[data-board-entry-id]')).toHaveLength(1);

    input2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush();
    expect(container.querySelector('[data-board-keyword]')).toBeNull();
    expect(container.querySelectorAll('[data-board-entry-id]')).toHaveLength(2);
    expect(storageData.resultBoardSearchVisible_poe1).toBe(false);
  });

  it('searches localized item names, mods, fuzzy keywords, and filters sellers by item match', async () => {
    const resultset = document.createElement('div');
    resultset.className = 'resultset';
    resultset.innerHTML = `
      <div class="row" data-id="r1">
        <div class="item-popup__header"><div class="item-popup__header-line">勝利之弓</div><div class="item-popup__header-line">帝國之弓</div></div>
        <span class="s lc">增加 179% 物理傷害</span>
        <span class="lc l pr">P1</span>
      </div>
      <div class="row" data-id="r1b">
        <div class="item-popup__header"><div class="item-popup__header-line">勝利之弦</div><div class="item-popup__header-line">帝國之弓</div></div>
        <span class="s lc">增加 175% 物理傷害</span>
        <span class="lc l pr">P1</span>
      </div>
      <div class="row" data-id="r2">
        <div class="item-popup__header"><div class="item-popup__header-line">奇蹟之環</div><div class="item-popup__header-line">紫晶戒指</div></div>
        <span class="s lc">+23% 混沌抗性</span>
      </div>
    `;
    document.body.appendChild(resultset);

    try {
      ingest([
        rawResult({
          id: 'r1',
          account: 'BowSeller#1',
          name: 'Victory Nock',
          typeLine: 'Imperial Bow',
          explicitMods: ['179% increased Physical Damage'],
        }),
        rawResult({
          id: 'r1b',
          account: 'BowSeller#1',
          name: 'Victory String',
          typeLine: 'Imperial Bow',
          explicitMods: ['175% increased Physical Damage'],
        }),
        rawResult({
          id: 'r2',
          account: 'RingSeller#2',
          name: 'Miracle Loop',
          typeLine: 'Amethyst Ring',
          implicitMods: ['+23% to Chaos Resistance'],
        }),
      ]);

      const app = createApp({ render: () => h(ResultBoardPane) });
      app.mount(container);
      unmount = () => app.unmount();
      await flush();

      container.querySelector<HTMLElement>('[data-board-search-toggle]')!.click();
      await flush();

      const input = container.querySelector<HTMLInputElement>('[data-board-keyword]')!;
      // 漢化後的品名（官方 .item-popup__header-line）也能搜尋
      input.value = '紫晶';
      input.dispatchEvent(new Event('input'));
      await new Promise((r) => setTimeout(r, 180));
      await flush();
      expect(
        Array.from(container.querySelectorAll('[data-board-entry-id]')).map((el) =>
          el.getAttribute('data-board-entry-id'),
        ),
      ).toEqual(['r2']);

      input.value = '物理傷 p1';
      input.dispatchEvent(new Event('input'));
      await new Promise((r) => setTimeout(r, 180));
      await flush();

      const matchedIds = Array.from(container.querySelectorAll('[data-board-entry-id]')).map((el) =>
        el.getAttribute('data-board-entry-id'),
      );
      expect(matchedIds).toEqual(['r1', 'r1b']);

      // 開啟賣家分組模式（最低門檻 2）：關鍵字篩選同步套用於賣家分組，命中 BowSeller#1
      container.querySelector<HTMLElement>('[data-board-seller-filter-toggle]')!.click();
      await flush();
      expect(container.querySelectorAll('[data-board-seller]')).toHaveLength(1);
    } finally {
      resultset.remove();
    }
  });

  it('filters items by independent mod and cumulative tier via the mod filter panel', async () => {
    const PHYS = 'explicit.stat_1509134228';
    const ACC = 'explicit.stat_691932474';
    ingest([
      rawResult({
        id: 'pure-t1',
        name: 'Pure T1 Bow',
        extendedMods: {
          explicit: [{ name: 'Merciless', tier: 'P1', magnitudes: [{ hash: PHYS }] }],
        },
      }),
      rawResult({
        id: 'fake-t1',
        name: 'Hybrid Sum Bow',
        extendedMods: {
          explicit: [
            { name: 'Cruel', tier: 'P3', magnitudes: [{ hash: PHYS }] },
            { name: 'Champion', tier: 'P4', magnitudes: [{ hash: PHYS }, { hash: ACC }] },
          ],
        },
      }),
    ]);

    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    // Open mod filter panel
    container.querySelector<HTMLButtonElement>('[data-board-mod-filter-toggle]')!.click();
    await flush();

    const pureOption = container.querySelector<HTMLElement>(
      `[data-board-mod-option][data-mod-key="explicit:${PHYS}"]`,
    )!;
    expect(pureOption).not.toBeNull();

    // Click T1 on pure %phys -> only pure-t1 remains
    pureOption.querySelector<HTMLButtonElement>('[data-board-mod-tier="1"]')!.click();
    await flush();

    expect(
      Array.from(container.querySelectorAll('[data-board-entry-id]')).map((el) =>
        el.getAttribute('data-board-entry-id'),
      ),
    ).toEqual(['pure-t1']);
    expect(container.querySelector('[data-board-mod-filter-count]')?.textContent?.trim()).toBe('1');
    expect(container.querySelectorAll('[data-board-mod-chip]')).toHaveLength(1);

    // Remove condition via chip X -> both items return
    container.querySelector<HTMLButtonElement>('[data-board-mod-chip-remove]')!.click();
    await flush();
    expect(container.querySelectorAll('[data-board-entry-id]')).toHaveLength(2);
    expect(container.querySelector('[data-board-mod-filter-count]')).toBeNull();
  });

  it('filters seller view entries before aggregating min-seller count', async () => {
    const PHYS = 'explicit.stat_1509134228';
    const ACC = 'explicit.stat_691932474';
    ingest([
      // SellerA holds 2 bows, but ONLY 1 has pure T1 %phys
      rawResult({
        id: 'a1',
        account: 'SellerA#1',
        extendedMods: { explicit: [{ tier: 'P1', magnitudes: [{ hash: PHYS }] }] },
      }),
      rawResult({
        id: 'a2',
        account: 'SellerA#1',
        extendedMods: {
          explicit: [{ tier: 'P3', magnitudes: [{ hash: PHYS }, { hash: ACC }] }],
        },
      }),
      // SellerB holds 2 bows, BOTH have pure T1 %phys
      rawResult({
        id: 'b1',
        account: 'SellerB#2',
        extendedMods: { explicit: [{ tier: 'P1', magnitudes: [{ hash: PHYS }] }] },
      }),
      rawResult({
        id: 'b2',
        account: 'SellerB#2',
        extendedMods: { explicit: [{ tier: 'P1', magnitudes: [{ hash: PHYS }] }] },
      }),
    ]);

    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    // 開啟賣家分組模式（預設門檻 2 → SellerA 與 SellerB 皆符合）
    container.querySelector<HTMLElement>('[data-board-seller-filter-toggle]')!.click();
    await flush();
    expect(container.querySelectorAll('[data-board-seller]')).toHaveLength(2);

    // Apply pure T1 %phys filter -> SellerA only has 1 matching item, so only SellerB passes minSellerCount=2
    container.querySelector<HTMLButtonElement>('[data-board-mod-filter-toggle]')!.click();
    await flush();
    const pureOption = container.querySelector<HTMLElement>(
      `[data-board-mod-option][data-mod-key="explicit:${PHYS}"]`,
    )!;
    pureOption.querySelector<HTMLButtonElement>('[data-board-mod-tier="1"]')!.click();
    await flush();

    const matchedSellers = Array.from(container.querySelectorAll('[data-board-seller]')).map((el) =>
      el.getAttribute('data-board-seller'),
    );
    expect(matchedSellers).toEqual(['SellerB#2']);
  });

  it('shows contextual actions in seller empty state (load more, lower threshold to 2, and back to items)', async () => {
    const loadBatchesSpy = vi.spyOn(runtime.loader, 'loadBatches').mockResolvedValue(undefined);
    runtime.session.setSummary({
      searchId: 'search-empty-ctx',
      total: 40,
      resultCount: 40,
      inexact: false,
    });
    for (const entry of [
      rawResult({ id: 'a1', account: 'SellerA#1', name: 'Alpha' }),
      rawResult({ id: 'a2', account: 'SellerA#1', name: 'Beta' }),
    ]) {
      cache.ingestResult(
        { ...entry, sourceSearchId: 'search-empty-ctx' },
        { sourceSearchId: 'search-empty-ctx', league: 'Covens' },
      );
    }
    runtime.session.observeFetch('search-empty-ctx');

    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    // 開啟賣家篩選並調高為 ≥ 3 → 找不到符合賣家
    container.querySelector<HTMLElement>('[data-board-min-count-toggle]')!.click();
    await flush();
    document.querySelector<HTMLButtonElement>('[data-board-min-count-preset="3"]')!.click();
    await flush();

    const empty = container.querySelector('[data-board-no-seller-match]')!;
    expect(empty).not.toBeNull();
    expect(empty.textContent).toContain('至少 3 件');

    // 提供「載入更多」與「≥ 2 件」快捷按鈕，以及「返回物品清單」退回按鈕
    const loadMoreBtn = empty.querySelector<HTMLButtonElement>('[data-board-empty-load-more]')!;
    expect(loadMoreBtn).not.toBeNull();
    loadMoreBtn.click();
    expect(loadBatchesSpy).toHaveBeenCalledWith(1);

    const lowerBtn = empty.querySelector<HTMLButtonElement>('[data-board-empty-lower-min]')!;
    expect(lowerBtn).not.toBeNull();
    expect(empty.querySelector('[data-filter-empty-reset]')?.textContent).toContain('返回物品清單');

    // 點「≥ 2 件」立即降回最低門檻並顯示 SellerA#1
    lowerBtn.click();
    await flush();
    expect(container.querySelector('[data-board-no-seller-match]')).toBeNull();
    expect(container.querySelectorAll('[data-board-seller]')).toHaveLength(1);

    // 設成只有單件結果再按「返回物品清單」→ 關閉賣家篩選回到物品清單
    ingest([rawResult({ id: 'solo', account: 'Solo#1', name: 'Solo' })], 's-solo');
    await flush();
    container.querySelector<HTMLElement>('[data-board-seller-filter-toggle]')!.click();
    await flush();
    const soloEmpty = container.querySelector('[data-board-no-seller-match]')!;
    expect(soloEmpty.querySelector('[data-board-empty-load-more]')).toBeNull();
    expect(soloEmpty.querySelector('[data-board-empty-lower-min]')).toBeNull();
    soloEmpty.querySelector<HTMLButtonElement>('[data-filter-empty-reset]')!.click();
    await flush();
    expect(container.querySelectorAll('[data-board-entry-id]')).toHaveLength(1);
    expect(
      container.querySelector('[data-board-seller-filter-toggle]')?.getAttribute('aria-pressed'),
    ).toBe('false');
  });

  it('toggles expand-all and collapse-all and clears price range bounds', async () => {
    ingest([
      rawResult({ id: 'r1', amount: 10, currency: 'chaos' }),
      rawResult({ id: 'r2', amount: 50, currency: 'chaos' }),
    ]);

    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    // Complete state shown inline when all results are retrieved
    expect(container.querySelector('[data-board-load-next]')).toBeNull();
    expect(container.querySelector('[data-board-stop-reason]')?.textContent).toContain(
      '已取得全部結果',
    );

    const expandToggleBtn = container.querySelector<HTMLButtonElement>(
      '[data-board-expand-toggle]',
    )!;
    expect(expandToggleBtn.disabled).toBe(false);
    expect(expandToggleBtn.getAttribute('aria-pressed')).toBe('false');

    // Click when all collapsed -> expands all items
    expandToggleBtn.click();
    await flush();
    expect(expandToggleBtn.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelectorAll('[data-board-entry-card]')).toHaveLength(2);

    // Click when expanded -> collapses all items
    expandToggleBtn.click();
    await flush();
    expect(expandToggleBtn.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelectorAll('[data-board-entry-card]')).toHaveLength(0);

    // Expand one item -> clicking toggles back to collapse all
    container.querySelector<HTMLElement>('[data-board-entry-toggle]')!.click();
    await flush();
    expect(expandToggleBtn.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelectorAll('[data-board-entry-card]')).toHaveLength(1);

    expandToggleBtn.click();
    await flush();
    expect(expandToggleBtn.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelectorAll('[data-board-entry-card]')).toHaveLength(0);

    // Enter min price -> toggle highlights, chip appears, and clearing (popover or chip) resets filter
    expect(container.querySelector('[data-board-price-chip]')).toBeNull();
    await setPriceMin('20');
    expect(container.querySelectorAll('[data-board-entry-id]')).toHaveLength(1);
    expect(container.querySelector('[data-board-price-chip]')?.textContent).toContain('20–');

    document.body.querySelector<HTMLButtonElement>('[data-board-price-clear]')!.click();
    await flush();
    expect(container.querySelectorAll('[data-board-entry-id]')).toHaveLength(2);
    expect(container.querySelector('[data-board-price-chip]')).toBeNull();

    await setPriceMin('20');
    expect(container.querySelectorAll('[data-board-entry-id]')).toHaveLength(1);
    container.querySelector<HTMLButtonElement>('[data-board-price-chip-clear]')!.click();
    await flush();
    expect(container.querySelectorAll('[data-board-entry-id]')).toHaveLength(2);
    expect(container.querySelector('[data-board-price-chip]')).toBeNull();
  });

  it('shows and copies single-part and multi-part stash search regex and warns on ambiguity', async () => {
    const writeText = mockClipboard();
    ingest([
      rawResult({ id: 'r1', name: 'Doom Ward', priceType: '~b/o', amount: 2, currency: 'chaos' }),
      rawResult({ id: 'r2', name: 'Grim Coat', priceType: '~b/o', amount: 3, currency: 'chaos' }),
      rawResult({ id: 'r3', name: 'Doom Ward', priceType: '~b/o', amount: 3, currency: 'chaos' }),
    ]);

    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    container.querySelector<HTMLElement>('[data-board-seller-filter-toggle]')!.click();
    await flush();
    expect(container.querySelector('[data-board-stash-regex]')).toBeNull();
    container.querySelector<HTMLElement>('[data-board-seller-toggle]')!.click();
    await flush();

    // 單段預設收合，提供「複製搜尋字串」一鍵複製，也可透過箭頭展開檢視字串
    expect(container.querySelector('[data-board-stash-regex]')).toBeNull();
    expect(container.querySelector('[data-board-stash-regex-toggle]')).not.toBeNull();
    container.querySelector<HTMLElement>('[data-board-stash-regex-quick-copy]')!.click();
    await flush();
    expect(writeText).toHaveBeenLastCalledWith(
      '"Doom Ward|Grim Coat" "Vaal Regalia" "~b/o 2 chaos|~b/o 3 chaos"',
    );
    await showRegex();

    const parts = () =>
      Array.from(container.querySelectorAll('[data-board-stash-regex-part] code'), (node) =>
        node.textContent?.trim(),
      );
    expect(parts()).toEqual(['"Doom Ward|Grim Coat" "Vaal Regalia" "~b/o 2 chaos|~b/o 3 chaos"']);
    const code = container.querySelector('[data-board-stash-regex-part] code')!;
    expect(code.className).toContain('max-h-[4.8em]');
    expect(code.className).toContain('select-all');
    expect(container.querySelector('[data-board-stash-regex-warning]')).toBeNull();

    // 取消勾選 r3：Doom Ward + 3 chaos 的組合會誤中，明確警告
    const picks = container.querySelectorAll<HTMLElement>('[data-board-pick]');
    picks[picks.length - 1].click();
    await flush();
    expect(container.querySelector('[data-board-stash-regex-warning]')?.textContent).toContain(
      '另有 1 件已載入的物品也會被標出',
    );

    container.querySelector<HTMLElement>('[data-board-stash-regex-copy]')!.click();
    await flush();
    expect(writeText).toHaveBeenLastCalledWith(
      '"Doom Ward|Grim Coat" "Vaal Regalia" "~b/o 2 chaos|~b/o 3 chaos"',
    );

    // 超過字數上限分成多段時，提供「字串分 N 段」展開逐段複製
    cache.clear();
    const longNames = Array.from({ length: 40 }, (_, i) =>
      rawResult({
        id: `long-${i}`,
        name: `Z${String(i + 10).padStart(2, '0')}X Sovereign Regalia`,
        priceType: '~b/o',
        amount: i + 100,
        currency: 'chaos',
      }),
    );
    ingest(longNames, 'search-multipart');
    await flush();
    container.querySelector<HTMLElement>('[data-board-seller-filter-toggle]')!.click();
    await flush();
    container.querySelector<HTMLElement>('[data-board-seller-toggle]')!.click();
    await flush();
    expect(container.querySelector('[data-board-stash-regex-quick-copy]')).toBeNull();
    expect(container.querySelector('[data-board-stash-regex-parts-toggle]')).not.toBeNull();
    await showRegex();
    const partCodes = container.querySelectorAll('[data-board-stash-regex-part] code');
    expect(partCodes.length).toBeGreaterThan(1);
    container.querySelector<HTMLElement>('[data-board-stash-regex-copy]')!.click();
    await flush();
    expect(writeText).toHaveBeenLastCalledWith(partCodes[0].textContent?.trim());
  });

  it('keeps rate fetching, price inputs, summary, sorting and filtering enabled on international realm regardless of enablePriceComparison, and omits inline converted row text', async () => {
    ingest([
      rawResult({ id: 'r1', amount: 1, currency: 'divine' }),
      rawResult({ id: 'r2', amount: 50, currency: 'chaos' }),
      rawResult({ id: 'r3', amount: 300, currency: 'chaos' }),
    ]);

    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    expect(mockFetchCurrencyRates).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-board-price-toggle]')).not.toBeNull();
    expect(container.querySelector('[data-board-price-summary]')).not.toBeNull();
    expect(container.querySelector('[data-board-no-conversion]')).toBeNull();

    // 看板列不顯示行內 ≈ 換算價，改以懸停標價的對照卡提示換算參考值（內層通貨圖示不另外顯示名稱提示）
    expect(container.querySelector('[data-board-entry-converted]')).toBeNull();
    const chaosRowPrice = container.querySelector<HTMLElement>(
      '[data-board-entry-id="r3"] [data-board-entry-price]',
    );
    expect(chaosRowPrice?.dataset.state).toBe('closed');
    expect(
      chaosRowPrice?.querySelector('[data-result-price-icon]')?.getAttribute('title'),
    ).toBeNull();

    // Median is 1 divine (200c) so smart default picks divine; min 0.5d -> 1d and 300c remain
    await setPriceMin('0.5');
    expect(container.querySelectorAll('[data-board-entry-id]')).toHaveLength(2);

    // Disable enablePriceComparison -> board rates, price filter, summary & price sort all stay active
    prefState.enablePriceComparison = false;
    prefListeners.forEach((fn) => fn({ enablePriceComparison: false }));
    await flush();

    expect(container.querySelector('[data-board-price-toggle]')).not.toBeNull();
    expect(container.querySelector('[data-board-price-chip]')?.textContent).toContain('0.5–');
    expect(container.querySelector('[data-board-price-summary]')).not.toBeNull();
    expect(container.querySelector('[data-board-no-conversion]')).toBeNull();
    expect(container.querySelectorAll('[data-board-entry-id]')).toHaveLength(2);

    container.querySelector<HTMLElement>('[data-board-sort]')!.click();
    await flush();
    expect(document.querySelector('[data-board-sort-mode="price-asc"]')).not.toBeNull();
    expect(document.querySelector('[data-board-sort-mode="price-desc"]')).not.toBeNull();
  });

  it('uses PoE 2 icons and displays sub-1 divine summary amounts in Exalted Orbs on PoE 2', async () => {
    tradeContextState.version = 'poe2';
    mockFetchCurrencyRates.mockResolvedValue({
      primary: 'divine',
      rates: { divine: 1, exalted: 0.0025, transmute: 0.000275, regal: 0.006 },
    });
    ingest([
      rawResult({ id: 'p2-1', amount: 1, currency: 'transmute' }),
      rawResult({ id: 'p2-2', amount: 1, currency: 'regal' }),
      rawResult({ id: 'p2-3', amount: 2, currency: 'divine' }),
    ]);

    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    const summary = container.querySelector<HTMLElement>('[data-board-price-summary]');
    expect(summary?.textContent).toContain('0.11');
    expect(summary?.textContent).toContain('2.4');
    const summaryIcons = Array.from(
      summary?.querySelectorAll<HTMLImageElement>('[data-board-currency-icon]') ?? [],
      (img) => img.getAttribute('src'),
    );
    expect(summaryIcons).toHaveLength(2);
    expect(summaryIcons.every((src) => src?.includes('ad7c366789/CurrencyAddModToRare.png'))).toBe(
      true,
    );

    // Price filter popover offers PoE 2 currency options with PoE 2 Divine Orb icon
    container.querySelector<HTMLElement>('[data-board-price-toggle]')!.click();
    await flush();
    const icon = document.querySelector('[data-board-price-currency-option="divine"] img');
    expect(icon?.getAttribute('src')).toContain('2986e220b3/CurrencyModValues.png');
  });

  it('resolves league and loads card details and currency rates after searching from a new page without league in URL', async () => {
    const sharedCache = getTradeResultCache();
    sharedCache.clear();
    runtime.cleanup();
    runtime = new ResultBoardRuntime(sharedCache, document);
    runtimeHolder.current = runtime;

    // 模擬剛開啟新頁面 `/trade`（網址尚無聯盟），此時看板就已掛載
    tradeContextState.league = undefined;
    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmount = () => {
      app.unmount();
      sharedCache.clear();
    };
    await flush();

    expect(mockFetchCurrencyRates).not.toHaveBeenCalled();

    // 執行搜尋後，SPA 路由切換至帶聯盟的搜尋網址並收到結果
    tradeContextState.league = 'Covens';
    runtime.session.setSummary({
      searchId: 'search-new',
      resultCount: 2,
      total: 2,
      inexact: false,
    });
    sharedCache.ingestResult(
      { ...rawResult({ id: 'r1', amount: 1, currency: 'divine' }), sourceSearchId: 'search-new' },
      { sourceSearchId: 'search-new', league: 'Covens' },
    );
    sharedCache.ingestResult(
      { ...rawResult({ id: 'r2', amount: 50, currency: 'chaos' }), sourceSearchId: 'search-new' },
      { sourceSearchId: 'search-new', league: 'Covens' },
    );
    runtime.session.observeFetch('search-new');
    await flush();

    expect(mockFetchCurrencyRates).toHaveBeenCalledWith('poe1', 'Covens');
    expect(container.querySelector('[data-board-no-conversion]')).toBeNull();
    expect(container.querySelector('[data-board-price-toggle]')).not.toBeNull();
    expect(container.querySelector('[data-board-price-summary]')).not.toBeNull();

    // 展開第一筆結果應正常顯示物品卡片而非「無法顯示這筆結果的卡片」
    container.querySelector<HTMLElement>('[data-board-entry-toggle]')!.click();
    await flush();
    expect(container.querySelector('[data-board-entry-card]')).not.toBeNull();
    expect(container.querySelector('[data-board-entry-card-missing]')).toBeNull();

    // 同一頁切換聯盟再搜尋時，應依新聯盟重新載入匯率
    tradeContextState.league = 'Standard';
    runtime.session.setSummary({
      searchId: 'search-std',
      resultCount: 1,
      total: 1,
      inexact: false,
    });
    sharedCache.ingestResult(
      { ...rawResult({ id: 'r3', amount: 10, currency: 'chaos' }), sourceSearchId: 'search-std' },
      { sourceSearchId: 'search-std', league: 'Standard' },
    );
    runtime.session.observeFetch('search-std');
    await flush();

    expect(mockFetchCurrencyRates).toHaveBeenCalledWith('poe1', 'Standard');
  });

  it('groups seller items by stash tab, computes per-stash regex, and displays stash coordinates', async () => {
    const writeText = mockClipboard();
    ingest([
      rawResult({
        id: 'r1',
        name: 'Doom Ward',
        priceType: '~b/o',
        amount: 2,
        currency: 'chaos',
        stash: { name: '24', x: 1, y: 9 },
      }),
      rawResult({
        id: 'r2',
        name: 'Grim Coat',
        priceType: '~b/o',
        amount: 3,
        currency: 'chaos',
        stash: { name: '24', x: 2, y: 9 },
      }),
      rawResult({
        id: 'r3',
        name: 'Doom Ward',
        priceType: '~b/o',
        amount: 3,
        currency: 'chaos',
        stash: { name: '24', x: 4, y: 1 },
      }),
      rawResult({
        id: 'r4',
        name: 'Solar Edge',
        priceType: '~b/o',
        amount: 5,
        currency: 'chaos',
        stash: { name: 'Uniques', x: 0, y: 2 },
      }),
    ]);

    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    container.querySelector<HTMLElement>('[data-board-seller-filter-toggle]')!.click();
    await flush();
    container.querySelector<HTMLElement>('[data-board-seller-toggle]')!.click();
    await flush();

    const groups = Array.from(container.querySelectorAll('[data-board-stash-group]'));
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.getAttribute('data-board-stash-name'))).toEqual(['24', 'Uniques']);

    // 各分區各自產生 regex，不把別的倉庫頁混進去
    groups[0].querySelector<HTMLElement>('[data-board-stash-regex-quick-copy]')!.click();
    await flush();
    expect(writeText).toHaveBeenLastCalledWith(
      '"Doom Ward|Grim Coat" "Vaal Regalia" "~b/o 2 chaos|~b/o 3 chaos"',
    );
    groups[1].querySelector<HTMLElement>('[data-board-stash-regex-quick-copy]')!.click();
    await flush();
    expect(writeText).toHaveBeenLastCalledWith('"Solar Edge" "Vaal Regalia" "~b/o 5 chaos"');

    // 格位與上架時間不放在物品收合列，展開物品後顯示上架時間與 1-based 座標
    const metas = Array.from(groups[0].querySelectorAll('[data-board-entry-meta]')).map(
      (el) => el.textContent ?? '',
    );
    expect(metas).toEqual([]);
    groups[0].querySelector<HTMLElement>('[data-board-entry-toggle]')!.click();
    await flush();
    expect(groups[0].querySelector('[data-board-entry-meta]')?.textContent?.trim()).not.toBe('');
    expect(groups[0].querySelector('[data-board-entry-coords]')?.textContent?.trim()).toBe(
      '格位 (2, 10)',
    );
  });

  it('does not show visited on seller header when items are only marked sold', async () => {
    ingest([
      rawResult({ id: 'r1', account: 'Seller#1' }),
      rawResult({ id: 'r2', account: 'Seller#1' }),
    ]);

    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    container.querySelector<HTMLElement>('[data-board-seller-filter-toggle]')!.click();
    await flush();

    // 其中一件下架／已售出：賣家不應顯示「已前往」
    runtime.session.markSold('r1');
    await flush();
    const sellerRow = container.querySelector('[data-board-seller="Seller#1"]')!;
    expect(sellerRow.hasAttribute('data-board-seller-visited')).toBe(false);
    expect(sellerRow.querySelector('[data-board-seller-mark]')).toBeNull();

    // 全部已售出時改顯示「已售出」，仍非「已前往」
    runtime.session.markSold('r2');
    await flush();
    expect(sellerRow.hasAttribute('data-board-seller-visited')).toBe(false);
    expect(sellerRow.querySelector('[data-board-seller-mark]')?.textContent).toBe('已售出');
  });

  it('excludes sold items from picked total and regex, supports per-stash toggle and seller travel', async () => {
    const travelSpy = vi.spyOn(runtime, 'travel').mockResolvedValue('travelled');
    const writeText = mockClipboard();
    ingest([
      rawResult({
        id: 'a1',
        account: 'SellerA#1',
        name: 'Alpha',
        priceType: '~b/o',
        amount: 10,
        currency: 'chaos',
        stash: { name: 'Tab1' },
      }),
      rawResult({
        id: 'a2',
        account: 'SellerA#1',
        name: 'Beta',
        priceType: '~b/o',
        amount: 20,
        currency: 'chaos',
        stash: { name: 'Tab1' },
      }),
      rawResult({
        id: 'a3',
        account: 'SellerA#1',
        name: 'Gamma',
        priceType: '~b/o',
        amount: 30,
        currency: 'chaos',
        stash: { name: 'Tab2' },
      }),
      rawResult({
        id: 'b1',
        account: 'SellerB#2',
        character: '',
        name: 'Delta',
        priceType: '~b/o',
        amount: 5,
        currency: 'chaos',
        stash: { name: 'S1' },
      }),
      rawResult({
        id: 'b2',
        account: 'SellerB#2',
        character: '',
        name: 'Epsilon',
        priceType: '~b/o',
        amount: 5,
        currency: 'chaos',
        stash: { name: 'S1' },
      }),
    ]);

    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    container.querySelector<HTMLElement>('[data-board-seller-filter-toggle]')!.click();
    await flush();

    // 標記 a1 已售出：SellerA 剩餘 2 件可直購，總價扣掉 10c 剩 50c
    runtime.session.markSold('a1');
    await flush();

    const sellerA = container.querySelector('[data-board-seller="SellerA#1"]')!;
    expect(sellerA.querySelector('[data-board-seller-count]')?.textContent).toContain('2');
    expect(sellerA.querySelector('[data-board-seller-total]')?.textContent).toContain('50');

    // 展開 SellerA：件數與總價置於第一行（永不被長帳號名擠掉），賣家名於第二行靜音呈現且不重複
    const sellerWithAccountOnly = container.querySelector('[data-board-seller="SellerB#2"]')!;
    const headerLines = Array.from(
      sellerWithAccountOnly.querySelectorAll('[data-board-seller-toggle] > span'),
    ).map((el) => el.textContent?.trim());
    expect(headerLines[0]).toContain('2');
    expect(headerLines[0]).toContain('10');
    expect(
      sellerWithAccountOnly.querySelector('[data-board-seller-name]')?.textContent?.trim(),
    ).toBe('SellerB#2');
    // 價格區間加上「單價」前綴，不會被誤認為件數；上架時間不在賣家外層顯示
    expect(
      sellerWithAccountOnly.querySelector('[data-board-seller-price-range]')?.textContent?.trim(),
    ).toBe('單價5');
    expect(headerLines[1]).not.toContain('上架');
    expect(
      sellerWithAccountOnly.querySelector('[data-board-currency-icon]')?.getAttribute('alt'),
    ).toBe('chaos');

    // 展開 SellerA（2 個倉庫分頁）：a1 不在 Tab1 的 regex 裡，且勾選框禁用；複製按鈕就地顯示「已複製」
    sellerA.querySelector<HTMLElement>('[data-board-seller-toggle]')!.click();
    await flush();
    const tab1 = sellerA.querySelector('[data-board-stash-name="Tab1"]')!;
    const tab2 = sellerA.querySelector('[data-board-stash-name="Tab2"]')!;
    const copyBtn = tab1.querySelector<HTMLElement>('[data-board-stash-regex-quick-copy]')!;
    copyBtn.click();
    await flush();
    expect(writeText).toHaveBeenLastCalledWith('"Beta" "Vaal Regalia" "~b/o 20 chaos"');
    expect(copyBtn.textContent?.trim()).toBe('已複製');
    expect(
      tab1.querySelector<HTMLButtonElement>('[data-board-entry-id="a1"] [data-board-pick]')
        ?.disabled,
    ).toBe(true);

    // 點擊 Tab1 倉庫勾選框：一次取消勾選 Tab1（剩 Tab2 的 30c）
    tab1.querySelector<HTMLElement>('[data-board-stash-pick]')!.click();
    await flush();
    expect(sellerA.querySelector('[data-board-seller-picked]')?.textContent).toContain('1');
    expect(sellerA.querySelector('[data-board-seller-picked]')?.textContent).toContain('30');
    // Tab1 沒有勾選時產生不出字串：沒有快速複製，顯示空字串提示
    expect(tab1.querySelector('[data-board-stash-regex-empty]')).not.toBeNull();
    expect(tab1.querySelector('[data-board-stash-regex-quick-copy]')).toBeNull();

    // 多頁賣家展開後，每個倉庫分頁各自提供「前往分頁」按鈕（自動切到對應分頁）
    expect(sellerA.querySelector('[data-board-seller-travel]')).toBeNull();
    tab2.querySelector<HTMLElement>('[data-board-stash-travel]')!.click();
    await flush();
    expect(travelSpy).toHaveBeenLastCalledWith('a3', expect.any(Function), expect.any(Function));
    tab1.querySelector<HTMLElement>('[data-board-stash-travel]')!.click();
    await flush();
    expect(travelSpy).toHaveBeenLastCalledWith('a2', expect.any(Function), expect.any(Function));

    // SellerB 全部已售出時沉到清單底部並禁用一鍵前往
    runtime.session.markSold('b1');
    runtime.session.markSold('b2');
    await flush();
    const order = Array.from(container.querySelectorAll('[data-board-seller]')).map((el) =>
      el.getAttribute('data-board-seller'),
    );
    expect(order).toEqual(['SellerA#1', 'SellerB#2']);
    expect(
      container.querySelector<HTMLButtonElement>(
        '[data-board-seller="SellerB#2"] [data-board-seller-travel]',
      )?.disabled,
    ).toBe(true);

    // 展開 SellerB：整頁都已售出的倉庫分頁，標題列淡化
    container
      .querySelector<HTMLElement>('[data-board-seller="SellerB#2"] [data-board-seller-toggle]')!
      .click();
    await flush();
    const soldHeaders = container.querySelectorAll(
      '[data-board-seller="SellerB#2"] [data-board-stash-header]',
    );
    expect(soldHeaders.length).toBeGreaterThan(0);
    for (const header of soldHeaders) expect(header.className).toContain('opacity-65');
    expect(
      sellerA.querySelector('[data-board-stash-name="Tab2"] [data-board-stash-header]')
        ?.className ?? '',
    ).not.toContain('opacity-65');
  });

  it('supports hide-sold filter, shows gold fee when expanded, and syncs pinned state', async () => {
    storageData.poexdPinnedItemsV1_poe1 = [
      {
        id: 'r1',
        gameVersion: 'poe1',
        realm: 'international',
        origin: 'https://www.pathofexile.com',
        league: 'Covens',
        pinnedAt: 1,
        item: { typeLine: 'Vaal Regalia' },
        listing: { instantBuyout: true },
      },
    ];
    ingest([
      rawResult({ id: 'r1', amount: 10, currency: 'chaos', fee: 2000 }),
      rawResult({ id: 'r2', amount: 20, currency: 'chaos' }),
    ]);

    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    // 已釘選的項目按鈕亮起
    const pinBtn1 = container.querySelector('[data-board-entry-id="r1"] [data-board-pin]')!;
    const pinBtn2 = container.querySelector('[data-board-entry-id="r2"] [data-board-pin]')!;
    expect(pinBtn1.hasAttribute('data-board-pinned')).toBe(true);
    expect(pinBtn2.hasAttribute('data-board-pinned')).toBe(false);

    // 展開後顯示金幣手續費
    container
      .querySelector<HTMLElement>('[data-board-entry-id="r1"] [data-board-entry-toggle]')!
      .click();
    await flush();
    expect(container.querySelector('[data-board-entry-fee]')?.textContent).toContain('2,000');

    // 無已售出時不顯示「隱藏已售出」；出現已售出後顯示、可過濾且會持久化記憶
    expect(container.querySelector('[data-board-hide-sold]')).toBeNull();
    runtime.session.markSold('r2');
    await flush();
    const hideSold = container.querySelector<HTMLElement>('[data-board-hide-sold]');
    expect(hideSold).not.toBeNull();
    hideSold!.click();
    await flush();
    expect(storageData.resultBoardHideSold_poe1).toBe(true);
    expect(container.querySelectorAll('[data-board-entry-id]')).toHaveLength(1);
    expect(container.querySelector('[data-board-entry-id="r2"]')).toBeNull();

    // 重新掛載後自動恢復「隱藏已售出」
    unmount();
    unmount = undefined;
    const app2 = createApp({ render: () => h(ResultBoardPane) });
    app2.mount(container);
    unmount = () => app2.unmount();
    await flush();
    expect(container.querySelectorAll('[data-board-entry-id]')).toHaveLength(1);
    expect(container.querySelector('[data-board-entry-id="r2"]')).toBeNull();
  });

  it('persists the load batch preset and supports themed min-seller stepper', async () => {
    const loadBatchesSpy = vi.spyOn(runtime.loader, 'loadBatches').mockResolvedValue(undefined);
    const loadAllSpy = vi.spyOn(runtime.loader, 'loadAll').mockResolvedValue(undefined);
    runtime.session.setSummary({
      searchId: 'search-big',
      resultCount: 100,
      total: 100,
      inexact: false,
    });
    cache.ingestResult(
      { ...rawResult({ id: 'r1', account: 'Seller#1' }), sourceSearchId: 'search-big' },
      { sourceSearchId: 'search-big', league: 'Covens' },
    );
    cache.ingestResult(
      { ...rawResult({ id: 'r2', account: 'Seller#1' }), sourceSearchId: 'search-big' },
      { sourceSearchId: 'search-big', league: 'Covens' },
    );
    runtime.session.observeFetch('search-big');

    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    // 預設為「下 10 筆」
    const actionBtn = container.querySelector<HTMLButtonElement>('[data-board-load-action]')!;
    expect(actionBtn.textContent?.trim()).toBe('下 10 筆');
    actionBtn.click();
    expect(loadBatchesSpy).toHaveBeenCalledWith(1);

    // 切換為「下 30 筆」並記住
    container.querySelector<HTMLElement>('[data-board-load-preset]')!.click();
    await flush();
    document.querySelector<HTMLElement>('[data-board-load-option="30"]')!.click();
    await flush();
    expect(storageData.resultBoardLoadPreset_poe1).toBe(30);
    expect(loadBatchesSpy).toHaveBeenCalledWith(3);
    expect(actionBtn.textContent?.trim()).toBe('下 30 筆');

    // 切換為「載入全部」
    container.querySelector<HTMLElement>('[data-board-load-preset]')!.click();
    await flush();
    document.querySelector<HTMLElement>('[data-board-load-option="all"]')!.click();
    await flush();
    expect(storageData.resultBoardLoadPreset_poe1).toBe('all');
    expect(loadAllSpy).toHaveBeenCalledTimes(1);

    // 賣家分組模式「至少可直購」主題加減按鈕（最低門檻鎖定為 2）
    container.querySelector<HTMLElement>('[data-board-seller-filter-toggle]')!.click();
    await flush();
    expect(container.querySelector('[data-board-seller-filter-toggle]')?.textContent?.trim()).toBe(
      '賣家 ≥ 2',
    );
    const minInput = await minCountControl<HTMLInputElement>('[data-board-min-count]');
    expect(minInput.value).toBe('2');
    expect((await minCountControl<HTMLButtonElement>('[data-board-min-count-dec]')).disabled).toBe(
      true,
    );
    (await minCountControl('[data-board-min-count-inc]')).click();
    await flush();
    expect(minInput.value).toBe('3');
    expect(container.querySelector('[data-board-no-seller-match]')).not.toBeNull();
    (await minCountControl('[data-board-min-count-dec]')).click();
    await flush();
    expect(minInput.value).toBe('2');
    expect(container.querySelectorAll('[data-board-seller]')).toHaveLength(1);
  });

  it('resets hideSold and hiddenAccounts from filter empty state and ignores non-numeric price text', async () => {
    ingest([
      rawResult({ id: 'a1', account: 'SellerA#1', amount: 10, currency: 'chaos' }),
      rawResult({ id: 'b1', account: 'SellerB#2', amount: 20, currency: 'chaos' }),
    ]);
    runtime.session.markSold('a1');
    runtime.session.hideSeller('SellerB#2');

    const app = createApp({ render: () => h(ResultBoardPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    // 勾選隱藏已售出後，a1 被 hideSold 隱藏、b1 被 hiddenAccounts 隱藏 → 空狀態
    const hideSoldCheckbox = container.querySelector<HTMLButtonElement>('[data-board-hide-sold]')!;
    hideSoldCheckbox.click();
    await flush();

    const empty = container.querySelector('[data-board-no-match]');
    expect(empty).not.toBeNull();
    expect(empty?.textContent).toContain('隱藏已售出');
    expect(empty?.textContent).toContain('已隱藏 1 位賣家');

    // 輸入非數字價格不應誤顯示價格條件摘要
    if (container.querySelector('[data-board-price-toggle]')) {
      await setPriceMin('abc');
      expect(empty?.textContent).not.toContain('價格 abc');
      expect(container.querySelector('[data-board-price-chip]')).toBeNull();
    }

    // 點擊重設篩選應一併重設 hideSold 與 hiddenAccounts
    const resetBtn = empty?.querySelector<HTMLButtonElement>('[data-filter-empty-reset]')!;
    expect(resetBtn).not.toBeNull();
    resetBtn.click();
    await flush();

    expect(container.querySelector('[data-board-no-match]')).toBeNull();
    expect(container.querySelectorAll('[data-board-entry-id]')).toHaveLength(2);
    expect(storageData.resultBoardHideSold_poe1).toBe(false);
  });

  it('keeps only primary actions outside on item rows and moves secondary actions into the overflow menu', async () => {
    const openSimilar = vi.fn();
    const unregisterSimilar = provideSimilarSearchEntry({
      version: 'poe1',
      open: openSimilar,
    });
    const locateSpy = vi.spyOn(runtime, 'locate').mockReturnValue(true);

    try {
      const rareChestIcon =
        'https://web.poecdn.com/image/Art/2DItems/Armours/BodyArmours/BodyStrInt1.png';
      const r1 = rawResult({
        id: 'r1',
        account: 'Bulk#1',
        instantBuyout: true,
        frameType: 2,
        explicitMods: ['+80 to maximum Life'],
      });
      r1.item = { ...(r1.item as Record<string, unknown>), icon: rareChestIcon };
      const r2 = rawResult({
        id: 'r2',
        account: 'Bulk#1',
        instantBuyout: true,
        frameType: 2,
        explicitMods: ['+60 to maximum Life'],
      });
      r2.item = { ...(r2.item as Record<string, unknown>), icon: rareChestIcon };

      ingest([
        r1,
        r2,
        rawResult({
          id: 'r3',
          account: 'SoloWhisper#2',
          instantBuyout: false,
          frameType: 3,
        }),
      ]);

      const app = createApp({ render: () => h(ResultBoardPane) });
      app.mount(container);
      unmount = () => app.unmount();
      await flush();

      const row = (id: string) =>
        container.querySelector<HTMLElement>(`[data-board-entry-id="${id}"]`)!;

      // 直購物品外層只留前往藏身處、釘選與「⋯」選單（不直接放定位、找相似、同賣家）
      expect(row('r1').querySelector('[data-board-travel]')).not.toBeNull();
      expect(row('r1').querySelector('[data-board-pin]')).not.toBeNull();
      expect(row('r1').querySelector('[data-board-item-menu]')).not.toBeNull();
      expect(row('r1').querySelector('[data-board-locate]')).toBeNull();
      expect(row('r1').querySelector('[data-board-similar]')).toBeNull();
      expect(row('r1').querySelector('[data-board-focus-seller]')).toBeNull();

      // 打開「⋯」選單可看到定位、找相似、同賣家並可正常觸發
      const menuTrigger = row('r1').querySelector<HTMLElement>('[data-board-item-menu]')!;
      menuTrigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      menuTrigger.click();
      await flush();

      const menuContent = () =>
        document.body.querySelector<HTMLElement>('[data-slot="dropdown-menu-content"]')!;
      expect(menuContent().querySelector('[data-board-locate]')).not.toBeNull();
      expect(menuContent().querySelector('[data-board-similar]')).not.toBeNull();
      expect(menuContent().querySelector('[data-board-focus-seller]')).not.toBeNull();

      menuContent().querySelector<HTMLElement>('[data-board-locate]')!.click();
      await flush();
      expect(locateSpy).toHaveBeenCalledWith('r1');

      menuTrigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      menuTrigger.click();
      await flush();
      menuContent().querySelector<HTMLElement>('[data-board-similar]')!.click();
      await flush();
      expect(openSimilar).toHaveBeenCalledTimes(1);

      // 非直購且無找相似／同賣家時，由定位補位在前往藏身處的位置，且不渲染空的「⋯」選單
      expect(row('r3').querySelector('[data-board-travel]')).toBeNull();
      expect(row('r3').querySelector('[data-board-locate]')).not.toBeNull();
      expect(row('r3').querySelector('[data-board-pin]')).not.toBeNull();
      expect(row('r3').querySelector('[data-board-item-menu]')).toBeNull();
    } finally {
      unregisterSimilar();
    }
  });
});

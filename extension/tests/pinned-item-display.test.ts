// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.pathofexile.com/trade/search/Covens" }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import PinnedItemPane from '@/components/sidebar/pinned-items/PinnedItemPane.vue';
import PinnedItemCardView from '@/components/sidebar/pinned-items/PinnedItemCardView.vue';
import * as pinnedItemSort from '@/components/sidebar/pinned-items/pinned-item-sort';
import { GOLD_COIN_ICON_URL } from '@/utils/poe-cdn-url';
import { createPinnedItemSnapshot } from '@/utils/pinned-items';
import { PRICE_COMPARISON_CURRENCIES } from '@/utils/price-comparison';
import { receiveResultTranslationRequests } from '@/utils/market-result-translation-request';
import { createResultTranslator } from '@/utils/market-result-translator';

const { mockList, mockFetchCurrencyRates, prefState, prefListeners } = vi.hoisted(() => ({
  mockList: vi.fn(),
  mockFetchCurrencyRates: vi.fn(async () => ({
    primary: 'chaos',
    rates: { chaos: 1, divine: 200, exalted: 15 },
  })),
  prefState: { enablePriceComparison: true },
  prefListeners: new Set<(snapshot: { enablePriceComparison: boolean }) => void>(),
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

vi.mock('@/utils/pinned-item-client', () => ({
  createPinnedItemClient: () => ({
    list: mockList,
    subscribe: () => () => {},
    pin: vi.fn(async () => ({ ok: true })),
    unpin: vi.fn(async () => ({ ok: true })),
    reorder: vi.fn(async () => ({ ok: true })),
    clear: vi.fn(async () => ({ ok: true })),
    markSold: vi.fn(async () => ({ ok: true })),
    clearSold: vi.fn(async () => ({ ok: true })),
  }),
}));

vi.mock('@/utils/trade-context', () => ({
  getPoeVersion: () => 'poe1',
  getTradeLeague: () => 'Covens',
}));

function makeSnapshot(id: string, fee?: number, priceAmount = 300) {
  return createPinnedItemSnapshot(
    {
      id,
      item: { name: 'Loath Visor', typeLine: 'Destroyer Regalia', frameType: 2 },
      listing: {
        hideout_token: 'tok',
        ...(fee !== undefined ? { fee } : {}),
        account: { name: 'Seller#1234' },
        price: { amount: priceAmount, currency: 'chaos' },
      },
    },
    { gameVersion: 'poe1', origin: 'https://www.pathofexile.com', league: 'Covens' },
    100,
  )!;
}

describe('PinnedItemPane gold fee, price comparison toggle & mod range display', () => {
  let container: HTMLElement;
  let unmount: (() => void) | undefined;

  beforeEach(() => {
    prefState.enablePriceComparison = true;
    prefListeners.clear();
    mockFetchCurrencyRates.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    unmount?.();
    unmount = undefined;
    container.remove();
  });

  const flush = async () => {
    for (let i = 0; i < 4; i += 1) {
      await nextTick();
      await new Promise((r) => setTimeout(r, 0));
    }
  };

  it('displays listing fee with official gold coin CDN icon when expanded and hides fee when zero or absent', async () => {
    mockList.mockResolvedValue([makeSnapshot('with-fee', 12450), makeSnapshot('no-fee')]);

    const app = createApp({ render: () => h(PinnedItemPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    const rows = container.querySelectorAll<HTMLElement>('.pinned-item-row');
    expect(rows).toHaveLength(2);

    rows[0].querySelector<HTMLElement>('[data-pinned-item-toggle]')!.click();
    rows[1].querySelector<HTMLElement>('[data-pinned-item-toggle]')!.click();
    await flush();

    const toggle = rows[0].querySelector<HTMLElement>('[data-pinned-item-toggle]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(rows[0].querySelector('[data-result-row-icon]')).toBeNull();
    expect(
      rows[0]
        .querySelector('[data-result-row-expanded-icon] [data-pinned-item-card]')
        ?.getAttribute('data-part'),
    ).toBe('icon');
    expect(rows[0].querySelector('[data-pinned-item-details]')).not.toBeNull();
    expect(rows[0].querySelector('[data-pinned-item-card][data-part="popup"]')).not.toBeNull();

    const feeEl = rows[0].querySelector<HTMLElement>('[data-pinned-item-fee]');
    const feeIcon = rows[0].querySelector<HTMLImageElement>('[data-pinned-item-fee-icon]');
    expect(feeEl).not.toBeNull();
    expect(feeEl?.textContent).toContain('手續費：');
    expect(feeEl?.textContent).toContain('12,450');
    expect(feeIcon?.getAttribute('src')).toBe(GOLD_COIN_ICON_URL);

    expect(rows[1].querySelector('[data-pinned-item-fee]')).toBeNull();
  });

  it('hides listing age on collapsed rows and shows both age and seller when expanded', async () => {
    const indexed = new Date(Date.now() - 3 * 3_600_000).toISOString();
    const snapshot = createPinnedItemSnapshot(
      {
        id: 'aged',
        item: { name: 'Loath Visor', typeLine: 'Destroyer Regalia', frameType: 2 },
        listing: {
          hideout_token: 'tok',
          indexed,
          account: { name: 'Seller#1234' },
          price: { amount: 1, currency: 'chaos' },
        },
      },
      { gameVersion: 'poe1', origin: 'https://www.pathofexile.com', league: 'Covens' },
      100,
    )!;
    mockList.mockResolvedValue([snapshot]);

    const app = createApp({ render: () => h(PinnedItemPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    const meta = () => container.querySelector('[data-pinned-item-meta]')?.textContent?.trim();
    expect(meta()).toBeUndefined();
    expect(container.querySelector('[data-pinned-item-seller]')).toBeNull();

    container.querySelector<HTMLElement>('[data-pinned-item-toggle]')!.click();
    await flush();
    expect(meta()).toBe('3 小時前');
    expect(container.querySelector('[data-pinned-item-seller]')?.textContent?.trim()).toBe(
      '賣家：Seller#1234',
    );
  });

  it('respects enablePriceComparison preference and renders official currency CDN icon', async () => {
    mockList.mockResolvedValue([makeSnapshot('cmp-1', 348, 300)]);

    const app = createApp({ render: () => h(PinnedItemPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    container.querySelector<HTMLElement>('[data-pinned-item-toggle]')!.click();
    await flush();

    const conv = container.querySelector<HTMLElement>('[data-pinned-item-price-conversion]');
    const convIcon = container.querySelector<HTMLImageElement>(
      '[data-pinned-item-price-conversion-icon]',
    );
    expect(mockFetchCurrencyRates).toHaveBeenCalledTimes(1);
    expect(conv?.textContent).toContain('≈ 1.5');
    expect(conv?.className).toContain('leading-none');
    expect(convIcon?.className).toContain('block');
    expect(convIcon?.getAttribute('src')).toBe(PRICE_COMPARISON_CURRENCIES.divine.icon);

    // Toggle preference off -> converted badge hides immediately
    prefState.enablePriceComparison = false;
    prefListeners.forEach((fn) => fn({ enablePriceComparison: false }));
    await flush();

    expect(container.querySelector('[data-pinned-item-price-conversion]')).toBeNull();

    // Toggle preference back on -> badge returns
    prefState.enablePriceComparison = true;
    prefListeners.forEach((fn) => fn({ enablePriceComparison: true }));
    await flush();

    expect(container.querySelector('[data-pinned-item-price-conversion]')).not.toBeNull();
  });

  it('still fetches rates for price sorting when enablePriceComparison starts disabled, while hiding inline badges', async () => {
    prefState.enablePriceComparison = false;
    const divSnap = makeSnapshot('cmp-div', undefined, 1);
    divSnap.listing.price = { amount: 1, currency: 'divine' };
    const chaosSnap = makeSnapshot('cmp-chaos', undefined, 150);
    mockList.mockResolvedValue([divSnap, chaosSnap]);

    const app = createApp({ render: () => h(PinnedItemPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    expect(mockFetchCurrencyRates).toHaveBeenCalledTimes(1);

    // Selecting price-asc still converts currencies (150c < 1 div = 200c) even with inline display disabled
    container.querySelector<HTMLElement>('[data-pinned-items-sort]')!.click();
    await flush();
    document.querySelector<HTMLElement>('[data-pinned-sort-mode="price-asc"]')!.click();
    await flush();

    const sortedIds = Array.from(
      container.querySelectorAll<HTMLElement>('.pinned-item-row'),
      (el) => el.getAttribute('data-pinned-item-id'),
    );
    expect(sortedIds).toEqual(['cmp-chaos', 'cmp-div']);

    container.querySelector<HTMLElement>('[data-pinned-item-toggle]')!.click();
    await flush();

    expect(container.querySelector('[data-pinned-item-price-conversion]')).toBeNull();
  });

  it('overlays official-sized .lc.l and .d mod numerical ranges on hover without squeezing mod text', async () => {
    const snap = makeSnapshot('mod-range');
    snap.card = {
      icon: { t: 'div', c: 'newItemContainer' },
      popup: [
        {
          t: 'div',
          c: 'item-popup',
          k: [
            {
              t: 'div',
              c: 'item-popup__content',
              k: [
                {
                  t: 'div',
                  c: 'item-mod',
                  k: [
                    {
                      t: 'span',
                      c: 's lc',
                      f: 'stat.explicit.stat_3489782002',
                      k: [{ t: 'span', k: ['+10 最大能量護盾'] }],
                    },
                    {
                      t: 'span',
                      c: 'lc l pr',
                      k: ['P10', { t: 'span', c: 'd', k: [' [9—12]'] }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const app = createApp({
      render: () => h(PinnedItemCardView, { snapshot: snap, collapsed: false, part: 'popup' }),
    });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    const hostEl = container.firstElementChild as HTMLElement;
    const shadow = hostEl.shadowRoot!;
    const adoptedCss = (shadow.adoptedStyleSheets ?? [])
      .flatMap((sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText))
      .join('\n');
    const styleText = shadow.querySelector('style')?.textContent || adoptedCss;
    expect(styleText).toContain('font-size: 13px');
    expect(styleText).toContain('container-type: inline-size');
    expect(styleText).toContain('#trade .item-popup .item-mod > .lc.l .d');
    expect(styleText).toContain('font-size: 1em');
    expect(styleText).toContain('@container (max-width: 460px)');
    expect(styleText).toContain('#trade .item-popup .item-mod:hover > .lc.l');
    expect(styleText).toContain('display: inline');
    expect(styleText).toContain('position: absolute');

    const rangeNode = shadow.querySelector('.item-mod .lc.l .d');
    expect(rangeNode?.textContent).toContain('[9—12]');
  });

  it('toggles expand-all and collapse-all in PinnedItemPane', async () => {
    mockList.mockResolvedValue([makeSnapshot('p1'), makeSnapshot('p2')]);

    const app = createApp({ render: () => h(PinnedItemPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    const toggleBtn = container.querySelector<HTMLButtonElement>(
      '[data-pinned-items-expand-toggle]',
    )!;
    expect(toggleBtn.disabled).toBe(false);
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('false');

    // Expand all
    toggleBtn.click();
    await flush();
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelectorAll('.pinned-item-row[data-expanded]')).toHaveLength(2);

    // Collapse all
    toggleBtn.click();
    await flush();
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelectorAll('.pinned-item-row[data-expanded]')).toHaveLength(0);

    // Expand one -> button toggles to collapse all
    container.querySelector<HTMLElement>('[data-pinned-item-toggle]')!.click();
    await flush();
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelectorAll('.pinned-item-row[data-expanded]')).toHaveLength(1);

    toggleBtn.click();
    await flush();
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelectorAll('.pinned-item-row[data-expanded]')).toHaveLength(0);
  });

  it('translates rare and magic pinned row names via rarity header class and requestResultTranslation', async () => {
    const translator = createResultTranslator({
      modLines: {},
      items: { 'destroyer regalia': '滅絕法衣', 'closed helm': '緊閉之盔' },
      labels: {},
      affixes: {
        prefix: { "rhex's": '雛鳥的' },
        suffix: { 'of the troll': '食人之' },
      },
      rareNames: {
        prefix: { loath: '厭惡' },
        suffix: { visor: '面罩' },
      },
    });
    const receiver = receiveResultTranslationRequests(document);
    receiver.attach((root) => translator.observe(root));

    const magicSnap = createPinnedItemSnapshot(
      {
        id: 'magic-1',
        item: { name: '', typeLine: "Rhex's Closed Helm of the Troll", frameType: 1 },
        listing: {
          hideout_token: 'tok',
          account: { name: 'Seller#1234' },
          price: { amount: 10, currency: 'chaos' },
        },
      },
      { gameVersion: 'poe1', origin: 'https://www.pathofexile.com', league: 'Covens' },
      200,
    )!;

    try {
      mockList.mockResolvedValue([makeSnapshot('rare-1'), magicSnap]);

      const app = createApp({ render: () => h(PinnedItemPane) });
      app.mount(container);
      unmount = () => app.unmount();
      await flush();

      const readNames = () =>
        Array.from(container.querySelectorAll('[data-pinned-item-name]')).map((el) =>
          el.textContent?.trim(),
        );
      expect(readNames()).toEqual(['厭惡 面罩滅絕法衣', '雛鳥的食人之緊閉之盔']);

      // 展開後摘要列重建，仍應保留稀有度 class 並由 MutationObserver 重翻
      container.querySelector<HTMLElement>('[data-pinned-item-toggle]')!.click();
      await flush();
      expect(readNames()).toEqual(['厭惡 面罩滅絕法衣', '雛鳥的食人之緊閉之盔']);
    } finally {
      receiver.dispose();
    }
  });

  it('uses baseType for hybrid gems in pinned rows so Market Translation resolves the full gem name', async () => {
    const translator = createResultTranslator({
      modLines: {},
      items: {
        'prismatic burst support': '三相爆發輔助',
        'vaal grace': '瓦爾．優雅',
      },
      labels: { 'Prismatic Burst': '三相爆發' },
    });
    const receiver = receiveResultTranslationRequests(document);
    receiver.attach((root) => translator.observe(root));

    const makeGemSnap = (id: string, typeLine: string, baseType: string) =>
      createPinnedItemSnapshot(
        {
          id,
          item: { name: '', typeLine, baseType, frameType: 4 },
          listing: {
            hideout_token: 'tok',
            account: { name: 'Seller#1234' },
            price: { amount: 1, currency: 'alt' },
          },
        },
        { gameVersion: 'poe1', origin: 'https://www.pathofexile.com', league: 'Covens' },
        300,
      )!;

    try {
      mockList.mockResolvedValue([
        makeGemSnap('hybrid-gem', 'Prismatic Burst', 'Prismatic Burst Support'),
        makeGemSnap('vaal-gem', 'Vaal Grace', 'Vaal Grace'),
      ]);

      const app = createApp({ render: () => h(PinnedItemPane) });
      app.mount(container);
      unmount = () => app.unmount();
      await flush();

      const names = Array.from(container.querySelectorAll('[data-pinned-item-name]')).map((el) =>
        el.textContent?.trim(),
      );
      expect(names).toEqual(['三相爆發輔助', '瓦爾．優雅']);
    } finally {
      receiver.dispose();
    }
  });

  it('does not recompute priceComparison across sibling rows when toggling expand on a single pinned item', async () => {
    const spy = vi.spyOn(pinnedItemSort, 'resolvePinnedPriceComparison');
    const makeSnap = (id: string, amount: number) =>
      createPinnedItemSnapshot(
        {
          id,
          item: { name: `Item ${id}`, typeLine: 'Leather Belt', frameType: 3 },
          listing: {
            hideout_token: `tok-${id}`,
            account: { name: 'Seller#1' },
            price: { amount, currency: 'divine' },
          },
        },
        { gameVersion: 'poe1', origin: 'https://www.pathofexile.com', league: 'Covens' },
        500,
      )!;

    mockList.mockResolvedValue([makeSnap('p1', 2), makeSnap('p2', 3)]);
    const app = createApp({ render: () => h(PinnedItemPane) });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    const callsBeforeExpand = spy.mock.calls.length;
    expect(callsBeforeExpand).toBeGreaterThan(0);

    const firstToggle = container.querySelector<HTMLElement>(
      '[data-pinned-item-id="p1"] [data-pinned-item-toggle]',
    );
    expect(firstToggle).not.toBeNull();
    firstToggle!.click();
    await flush();

    expect(
      container.querySelector('[data-pinned-item-id="p1"]')?.hasAttribute('data-expanded'),
    ).toBe(true);
    expect(spy.mock.calls.length).toBe(callsBeforeExpand);
  });

  it('overrides poe-next #trade .results width, padding, margin, and font-size rules with matching specificity', async () => {
    const app = createApp({
      render: () =>
        h(PinnedItemCardView, {
          snapshot: makeSnapshot('css-spec'),
          collapsed: false,
          part: 'popup',
        }),
    });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    const shadow = (container.firstElementChild as HTMLElement).shadowRoot!;
    const rules = (shadow.adoptedStyleSheets ?? []).flatMap((sheet) =>
      Array.from(sheet.cssRules).filter(
        (rule): rule is CSSStyleRule => rule instanceof CSSStyleRule,
      ),
    );
    const findRule = (selector: string) =>
      rules.find((rule) =>
        rule.selectorText
          .split(',')
          .map((s) => s.trim())
          .includes(selector),
      );

    // 新版頁框（pathofexile2.com）的官方樣式以 `.trade__main` 為範圍
    expect(shadow.querySelector('#trade.trade__main > .results')).not.toBeNull();
    expect(findRule('#trade .results')?.style.fontSize).toBe('13.6px');
    expect(findRule('#trade .results')?.style.maxWidth).toBe('none');
    expect(findRule('#trade .results .resultset')?.style.margin).toBe('0px');
    expect(findRule('#trade .results .row')?.style.padding).toBe('0px');
    expect(findRule('#trade .results .row')?.style.alignItems).toBe('stretch');
    expect(findRule('#trade .results .row > .left')?.style.width).toBe('100%');
    expect(findRule('#trade .results .row > .left')?.style.float).toBe('none');
    expect(findRule('#trade .results .row > .middle')?.style.width).toBe('100%');
    expect(findRule('#trade .results .row > .middle')?.style.float).toBe('none');
    expect(findRule('#trade .results .row > .middle')?.style.padding).toBe('0px');
    expect(findRule('#trade .results .row > .middle .itemPopupAdditional')?.style.margin).toBe(
      '0px',
    );
    expect(findRule('#trade .results .row > .middle .itemPopupAdditional .s')?.style.width).toBe(
      'auto',
    );
  });
});

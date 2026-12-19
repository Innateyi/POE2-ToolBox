// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://pathofexile2.com/trade/search/poe2/Dawn" }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import PinnedItemPane from '@/components/sidebar/pinned-items/PinnedItemPane.vue';
import ResultBoardPane from '@/components/sidebar/result-board/ResultBoardPane.vue';
import { ResultBoardRuntime } from '@/entrypoints/content/logic/result-board-runtime';
import { createPinnedItemSnapshot } from '@/utils/pinned-items';
import { TradeResultCache } from '@/utils/trade-result-cache';

const { runtimeHolder, mockPinnedList } = vi.hoisted(() => ({
  runtimeHolder: { current: undefined as ResultBoardRuntime | undefined },
  mockPinnedList: vi.fn(),
}));

vi.mock('@/utils/preferences', () => ({
  getPreferences: vi.fn(async () => ({
    ok: true,
    value: {
      read: () => ({ enablePriceComparison: true, enableItemNormalizer: true }),
      subscribe: (
        listener: (snapshot: {
          enablePriceComparison: boolean;
          enableItemNormalizer: boolean;
        }) => void,
      ) => {
        listener({ enablePriceComparison: true, enableItemNormalizer: true });
        return () => {};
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
    fetchCurrencyRates: vi.fn(async () => ({
      primary: 'exalted',
      rates: { exalted: 1, divine: 100, artificers: 5, 'perfect-iron-rune': 20 },
    })),
  };
});

vi.mock('@/utils/pinned-item-client', () => ({
  createPinnedItemClient: () => ({
    list: mockPinnedList,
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
  getPoeVersion: () => 'poe2',
  getTradeLeague: () => 'Dawn',
}));

function makePoe2WeaponItem() {
  return {
    realm: 'poe2',
    name: 'Doom Bow',
    typeLine: 'Expert Dualstring Bow',
    baseType: 'Expert Dualstring Bow',
    icon: 'https://web.poecdn.com/image/bow.png',
    frameType: 2,
    sockets: [],
    properties: [
      { name: 'Attacks per Second', type: 13, values: [['2.0', 0]] },
      { name: 'Quality', type: 6, values: [['+20%', 1]] },
    ],
    explicitMods: [],
    runeMods: [],
    extended: { dps: 300, pdps: 300, edps: 0 },
  };
}

describe('釘選頁與看板頁暫時停用符文覆寫', () => {
  let container: HTMLElement;
  let unmount: (() => void) | undefined;

  const flush = async () => {
    for (let i = 0; i < 4; i += 1) {
      await nextTick();
      await new Promise((r) => setTimeout(r, 0));
    }
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    unmount?.();
    unmount = undefined;
    runtimeHolder.current?.cleanup();
    runtimeHolder.current = undefined;
    container.remove();
  });

  it('釘選頁在 PoE 2 武器快照下不計算亦不顯示符文覆寫摘要', async () => {
    const snapshot = createPinnedItemSnapshot(
      {
        id: 'pin-bow-1',
        item: makePoe2WeaponItem(),
        listing: {
          price: { amount: 100, currency: 'exalted' },
          account: { name: 'seller-1' },
        },
      },
      { gameVersion: 'poe2', origin: 'https://pathofexile2.com', league: 'Dawn' },
      1700000000000,
    );
    expect(snapshot).not.toBeNull();
    mockPinnedList.mockResolvedValue([snapshot!]);

    const app = createApp({
      render: () => h(PinnedItemPane),
    });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    expect(container.querySelector('[data-pinned-item-id="pin-bow-1"]')).not.toBeNull();
    expect(container.querySelector('[data-pinned-item-override]')).toBeNull();
  });

  it('看板頁在 PoE 2 武器批次下隱藏覆寫篩選鈕、篩選晶片、列摘要與覆寫排序選項', async () => {
    const cache = new TradeResultCache();
    const runtime = new ResultBoardRuntime(cache, document);
    runtimeHolder.current = runtime;
    const raw = {
      id: 'board-bow-1',
      item: makePoe2WeaponItem(),
      listing: {
        indexed: '2026-04-01T00:00:00Z',
        price: { amount: 100, currency: 'exalted' },
        account: { name: 'seller-1', lastCharacterName: 'Hero', online: {} },
        fee: 1000,
      },
    };
    runtime.session.setSummary({
      searchId: 'search-poe2',
      resultCount: 1,
      total: 1,
      inexact: false,
    });
    cache.ingestResult(
      { ...raw, sourceSearchId: 'search-poe2' },
      { sourceSearchId: 'search-poe2', league: 'Dawn' },
    );
    runtime.session.observeFetch('search-poe2');
    // 即使底層 filter store 曾寫入覆寫門檻，也不得顯示晶片或套用過濾
    runtime.filters.setOverrideMinText('9999', 'sidebar', 'potential_dps');

    const app = createApp({
      render: () => h(ResultBoardPane),
    });
    app.mount(container);
    unmount = () => app.unmount();
    await flush();

    expect(container.querySelector('[data-board-entry-id="board-bow-1"]')).not.toBeNull();
    expect(container.querySelector('[data-board-override-toggle]')).toBeNull();
    expect(container.querySelector('[data-board-override-chip]')).toBeNull();
    expect(container.querySelector('[data-board-entry-override]')).toBeNull();

    // 開啟排序選單，不應出現任何 override-* 排序選項
    container.querySelector<HTMLButtonElement>('[data-board-sort]')?.click();
    await flush();
    const sortModes = Array.from(document.querySelectorAll('[data-board-sort-mode]')).map((el) =>
      el.getAttribute('data-board-sort-mode'),
    );
    expect(sortModes.length).toBeGreaterThan(0);
    expect(sortModes.some((mode) => mode?.startsWith('override-'))).toBe(false);
  });
});

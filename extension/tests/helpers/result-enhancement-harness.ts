/**
 * `ResultEnhancementHost` 測試共用的 in-memory 宿主 port、官方結果頁 DOM 與 `/fetch` 假資料。
 */
import { vi } from 'vitest';
import { createResultEnhancementHost } from '@/entrypoints/content/logic/result-enhancement-pipeline';
import type {
  ResultEnhancementHostPort,
  ResultEnhancementPageContext,
  ResultEnhancementToastTone,
} from '@/entrypoints/content/logic/result-enhancement-host-port';
import type { PinnedItemClient } from '@/utils/pinned-item-client';
import type { PinnedItemOutcome, PinnedItemSnapshot } from '@/utils/pinned-items';
import { createPobTextLexicon } from '@/utils/pob-text-lexicon';
import { DEFAULT_PREFERENCES, type Preferences } from '@/utils/preferences-contract';
import type { CurrencyRateSnapshot } from '@/utils/price-comparison';
import type { RuneOverrideRuntime } from '@/utils/rune-override-runtime';
import type { PoeVersion } from '@/utils/trade-context';
import { TradeResultCache } from '@/utils/trade-result-cache';

export const RARE_ITEM = {
  name: 'Golem Veil',
  baseType: 'Crimson Raiment',
  rarity: 'Rare',
  ilvl: 48,
  explicitMods: [
    { description: '+74 to maximum Life', domain: 'explicit', hash: 'stat.explicit.stat_1' },
  ],
};

export const TW_ITEM = {
  name: '蛇牙 慧齒',
  baseType: '靈石法杖',
  rarity: 'Rare',
  explicitMods: [
    { description: '+37 最大魔力', domain: 'explicit', hash: 'stat.explicit.stat_1050105434' },
  ],
};

export const POE2_WEAPON = (id: string, dps: number, sockets: unknown[] = []) => ({
  id,
  listing: { price: { amount: 2, currency: 'divine' } },
  item: {
    id,
    realm: 'poe2',
    rarity: 'Rare',
    name: `Weapon ${id}`,
    typeLine: 'Sinister Quarterstaff',
    baseType: 'Sinister Quarterstaff',
    ilvl: 75,
    properties: [
      { name: 'Physical Damage', values: [['100-200', 0]] },
      { name: 'Attacks per Second', values: [['1.50', 0]] },
    ],
    sockets,
    extended: { category: 'warstaff', dps, pdps: dps, edps: 0 },
  },
});

export const POE2_HYBRID_ARMOUR = {
  id: 'hybrid-armour-1',
  listing: { price: { amount: 50, currency: 'exalted' } },
  item: {
    id: 'item-hybrid',
    realm: 'poe2',
    name: 'Beast Curtain',
    typeLine: 'Briar Cuirass',
    baseType: 'Briar Cuirass',
    ilvl: 75,
    properties: [
      { name: 'Armour', values: [['492', 1]], type: 16 },
      { name: 'Evasion Rating', values: [['448', 1]], type: 17 },
    ],
    explicitMods: [
      {
        description: '31% increased Armour and Evasion',
        hash: 'stat.explicit.stat_2451402625',
      },
    ],
    sockets: [],
    extended: { category: 'body-armour', ar: 492, ev: 448 },
  },
};

export function makeFetchDetail(
  searchId: string,
  results: unknown[],
  apiPrefix: 'trade' | 'trade2' = 'trade',
): string {
  return JSON.stringify({
    url: `https://www.pathofexile.com/api/${apiPrefix}/fetch/batch?query=${searchId}`,
    data: { result: results },
  });
}

export function makePrefs(overrides: Partial<Preferences> = {}): Readonly<Preferences> {
  return { ...DEFAULT_PREFERENCES, ...overrides };
}

/** 目前結果區由上到下的列 id */
export const rowIds = (resultSet: Element) =>
  Array.from(resultSet.children).map((el) => el.getAttribute('data-id'));

export function createFakeHostHarness(
  options: {
    version?: PoeVersion;
    pageContext?: Partial<ResultEnhancementPageContext>;
    rates?: CurrencyRateSnapshot | undefined;
    pinOutcome?: PinnedItemOutcome;
    isSearchFormUrl?: (url: string) => boolean;
    /** 取代預設的匯率載入（例如延後回應，模擬冷快取） */
    loadRates?: (league: string) => Promise<CurrencyRateSnapshot | undefined>;
    runeOverrideRuntime?: RuneOverrideRuntime;
  } = {},
) {
  const version = options.version ?? 'poe1';
  const cache = new TradeResultCache();
  let pageContext: ResultEnhancementPageContext = {
    origin: 'https://www.pathofexile.com',
    href:
      version === 'poe2'
        ? 'https://www.pathofexile.com/trade2/search/poe2/Standard/q1'
        : 'https://www.pathofexile.com/trade/search/Standard/q1',
    league: 'Standard',
    pageLocale: 'en',
    isPriceConversionSupported: true,
    ...options.pageContext,
  };

  let pinListener: ((items: PinnedItemSnapshot[]) => void) | undefined;
  const pinnedItems = {
    list: vi.fn(async () => [] as PinnedItemSnapshot[]),
    subscribe: vi.fn((cb: (items: PinnedItemSnapshot[]) => void) => {
      pinListener = cb;
      return () => {
        pinListener = undefined;
      };
    }),
    pin: vi.fn(
      async (_snapshot: PinnedItemSnapshot): Promise<PinnedItemOutcome> =>
        options.pinOutcome ?? { ok: true },
    ),
    unpin: vi.fn(async (): Promise<PinnedItemOutcome> => ({ ok: true })),
    clear: vi.fn(async (): Promise<PinnedItemOutcome> => ({ ok: true })),
    reorder: vi.fn(async (): Promise<PinnedItemOutcome> => ({ ok: true })),
    markSold: vi.fn(async (): Promise<PinnedItemOutcome> => ({ ok: true })),
    clearSold: vi.fn(async (): Promise<PinnedItemOutcome> => ({ ok: true })),
  } satisfies PinnedItemClient;

  const overlayChannel = {
    read: vi.fn().mockResolvedValue({
      snapshot: { stats: [{ type: 'and', filters: [] }] },
      knownStatIds: new Set(['explicit.stat_3299347043', 'skill.parry']),
    }),
    commit: vi.fn().mockResolvedValue(undefined),
    resolveStatText: vi.fn((id: string) =>
      id === 'explicit.stat_3299347043' ? '+# to maximum Life' : undefined,
    ),
    isSearchFormUrl: vi.fn(options.isSearchFormUrl ?? (() => true)),
  };

  const twLexicon = createPobTextLexicon({
    modLines: {},
    englishItems: ['Opal Wand', "Kalandra's Touch"],
    localizedItems: ['靈石法杖', '卡蘭德之觸'],
  });

  const toasts: Array<{ message: string; tone: ResultEnhancementToastTone }> = [];
  const loadRates = vi.fn(
    options.loadRates ??
      (async (_league: string): Promise<CurrencyRateSnapshot | undefined> =>
        'rates' in options
          ? options.rates
          : { primary: 'chaos', rates: { chaos: 1, divine: 200 } }),
  );
  const loadLexicon = vi.fn(async (_v: PoeVersion, _locale: string) => twLexicon);
  const writeClipboard = vi.fn(async (_text: string) => undefined);
  const openUrl = vi.fn((_url: string) => undefined);
  const notify = vi.fn((message: string, tone: ResultEnhancementToastTone) => {
    toasts.push({ message, tone });
  });

  const port: ResultEnhancementHostPort = {
    doc: document,
    loadRates,
    pinnedItems,
    overlayChannel,
    loadLexicon,
    writeClipboard,
    openUrl,
    notify,
    getPageContext: () => pageContext,
    now: () => 42,
    runeOverrideRuntime: options.runeOverrideRuntime,
  };

  const host = createResultEnhancementHost(version, cache, port);

  return {
    host,
    cache,
    port,
    toasts,
    loadRates,
    loadLexicon,
    writeClipboard,
    openUrl,
    notify,
    pinnedItems,
    overlayChannel,
    setPageContext: (patch: Partial<ResultEnhancementPageContext>) => {
      pageContext = { ...pageContext, ...patch };
    },
    emitPinned: (items: PinnedItemSnapshot[]) => pinListener?.(items),
  };
}

export function mountTradeDom(rowsHtml: string, { withRowTotal = true, compact = false } = {}) {
  document.body.innerHTML = `
    <div id="trade">
      <div class="results${compact ? ' compact' : ''}">
        ${withRowTotal ? '<div class="row row-total"></div>' : ''}
        <div class="resultset">${rowsHtml}</div>
      </div>
    </div>
  `;
  return {
    results: document.querySelector('.results') as HTMLElement,
    rowTotal: document.querySelector('.row.row-total') as HTMLElement | null,
    resultSet: document.querySelector('.resultset') as HTMLElement,
  };
}

export function makeRowHtml(
  id: string,
  opts: {
    priceCurrencyIcon?: boolean;
    withAdditional?: string;
    modsHtml?: string;
  } = {},
): string {
  const priceHtml = opts.priceCurrencyIcon
    ? `<span data-field="price">1x</span><span class="currency-text currency-image"><img src="https://web.poecdn.com/gen/image/alch.png" alt="alch" title="alch"><span>Alch</span></span>`
    : `<span data-field="price">200x chaos</span>`;
  return `
    <div class="row" data-id="${id}">
      <div class="left"><div class="newItemContainer"></div></div>
      <div class="middle">
        <div class="item-popup">
          <div class="property"><span class="s" data-field="ilvl">Item Level: 82</span></div>
          ${opts.modsHtml ?? '<div class="explicitMod"><span class="s" data-field="stat.explicit.stat_3299347043">+65 to maximum Life</span></div>'}
        </div>
        ${opts.withAdditional !== undefined ? `<div class="itemPopupAdditional">${opts.withAdditional}</div>` : ''}
      </div>
      <div class="right"><div class="price">${priceHtml}</div></div>
    </div>
  `;
}

export function getVisibleSortValues(toolbar: Element | null): string[] {
  if (!toolbar) return [];
  return Array.from(
    toolbar.querySelectorAll<HTMLElement>('.poexd-sort-popover .poexd-popover-item'),
  )
    .filter((item) => item.style.display !== 'none')
    .map((item) => item.getAttribute('data-value') || '')
    .filter(Boolean);
}

export async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shallowRef } from 'vue';

vi.mock('@/entrypoints/content/logic/result-board-overlay-mount', () => ({
  FLOATING_HOST_CSS: '',
  applyOverlayAppearance: vi.fn(),
  initializeOverlayContainer: vi.fn(),
  mountShadowOverlay: vi.fn(async (_ctx: unknown, doc: Document, tag: string) => {
    const host = doc.createElement(tag);
    doc.body.appendChild(host);
    return { app: {}, host, remove: () => host.remove() };
  }),
}));

vi.mock('@/entrypoints/content/logic/filter-shortcut-controller', () => ({
  createFilterShortcutController: () => ({
    entries: shallowRef([]),
    hasAnyOn: shallowRef(false),
    start: () => Promise.resolve(),
    refreshView: vi.fn(),
    dispose: vi.fn(),
  }),
}));

import {
  FILTER_SHORTCUT_HOST_TAG,
  mountFilterShortcutHost,
  type FilterShortcutHost,
} from '@/entrypoints/content/logic/filter-shortcut-host';
import { dispatchPoeEvent } from '@/utils/event-contracts';
import { DEFAULT_PREFERENCES, type PreferencesModule } from '@/utils/preferences';
import { TWO_COLUMN_ATTR } from '@/utils/two-column-dom-contract';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function renderTradePage(filtersHidden: boolean) {
  document.body.innerHTML = `
    <div id="trade">
      <div class="search-panel">
        <div class="search-bar"></div>
        <div class="search-bar search-advanced${filtersHidden ? ' search-advanced-hidden' : ''}"></div>
        <div class="controls"></div>
      </div>
    </div>
  `;
}

const preferences = {
  read: () => ({ ...DEFAULT_PREFERENCES, enableFilterShortcuts: true }),
  update: vi.fn(),
} as unknown as PreferencesModule;

const getBar = () => document.querySelector<HTMLElement>(FILTER_SHORTCUT_HOST_TAG);
const advanced = () => document.querySelector('.search-advanced')!;

describe('filter shortcut bar follows the official hide-filters toggle', () => {
  let host: FilterShortcutHost | null = null;

  beforeEach(() => {
    document.documentElement.removeAttribute(TWO_COLUMN_ATTR);
  });

  afterEach(() => {
    host?.dispose();
    host = null;
    document.body.innerHTML = '';
    document.documentElement.removeAttribute(TWO_COLUMN_ATTR);
  });

  const mount = async () => {
    host = mountFilterShortcutHost({
      version: 'poe1',
      preferences,
      getHref: () => 'https://www.pathofexile.com/trade/search/Standard',
    });
    await flush();
    await flush();
  };

  it('hides in single-column mode when the official filters are hidden', async () => {
    renderTradePage(false);
    await mount();
    expect(getBar()?.hidden).toBe(false);

    advanced().classList.add('search-advanced-hidden');
    await flush();
    expect(getBar()?.hidden).toBe(true);

    advanced().classList.remove('search-advanced-hidden');
    await flush();
    expect(getBar()?.hidden).toBe(false);
  });

  it('stays visible in two-column mode, where the filters are always shown', async () => {
    renderTradePage(true);
    document.documentElement.setAttribute(TWO_COLUMN_ATTR, 'active');
    await mount();
    expect(getBar()?.hidden).toBe(false);

    document.documentElement.removeAttribute(TWO_COLUMN_ATTR);
    await flush();
    expect(getBar()?.hidden).toBe(true);
  });
});

describe('filter shortcut bar follows tab switches between search and exchange', () => {
  const SEARCH_URL = 'https://www.pathofexile.com/trade/search/Standard';
  const EXCHANGE_URL = 'https://www.pathofexile.com/trade/exchange/Standard';
  let host: FilterShortcutHost | null = null;
  let href = SEARCH_URL;

  afterEach(() => {
    host?.dispose();
    host = null;
    document.body.innerHTML = '';
    href = SEARCH_URL;
  });

  const mount = async () => {
    host = mountFilterShortcutHost({ version: 'poe1', preferences, getHref: () => href });
    await flush();
    await flush();
  };

  /** 官方先重繪搜尋面板、之後才更新網址，DOM 變動當下讀到的仍是切換前的網址 */
  const switchTab = async (nextHref: string, notify: () => void) => {
    document.querySelector('.search-panel')!.appendChild(document.createElement('div'));
    await flush();
    href = nextHref;
    notify();
    await flush();
  };

  it('re-checks visibility when the history changes after the panel re-renders', async () => {
    renderTradePage(false);
    await mount();
    expect(getBar()?.hidden).toBe(false);

    await switchTab(EXCHANGE_URL, () => dispatchPoeEvent('poexd-history-changed'));
    expect(getBar()?.hidden).toBe(true);

    await switchTab(SEARCH_URL, () => dispatchPoeEvent('poexd-history-changed'));
    expect(getBar()?.hidden).toBe(false);
  });

  it('re-checks visibility on browser back and forward', async () => {
    renderTradePage(false);
    await mount();

    await switchTab(EXCHANGE_URL, () => window.dispatchEvent(new PopStateEvent('popstate')));
    expect(getBar()?.hidden).toBe(true);
  });
});

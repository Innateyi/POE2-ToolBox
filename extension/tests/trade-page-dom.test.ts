// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  queryPageFrame,
  queryTradeAppElement,
  queryTradeRoot,
  TRADE_ROOT_SELECTOR,
} from '@/utils/trade-page-dom';
import { isTradePageReady } from '@/entrypoints/content/logic/trade-page-readiness';

/** pathofexile.com 等的舊版頁框 */
const CLASSIC_FRAME = `
  <div class="wrapper">
    <div class="content">
      <div id="trade">
        <div class="trade__navigation"></div>
        <div class="top"><div class="search-panel"></div></div>
        <div class="results"></div>
      </div>
    </div>
  </div>`;

/** pathofexile2.com 的新版頁框 */
const NEXT_FRAME = `
  <div id="app">
    <div class="account-bar"></div>
    <nav class="poe2-nav"><div class="poe2-nav__breadcrumbs"><div class="trade__navigation"></div></div></nav>
    <main class="trade__main">
      <div class="top"><div class="search-panel"></div></div>
      <div class="results"></div>
    </main>
    <footer class="footer"></footer>
  </div>`;

afterEach(() => {
  document.body.innerHTML = '';
});

describe.each([
  ['classic frame (#trade)', CLASSIC_FRAME, '#trade', '.content', '#trade'],
  ['next frame (main.trade__main)', NEXT_FRAME, 'main.trade__main', '#app', '#app'],
])('%s', (_name, html, rootSelector, frameSelector, appSelector) => {
  it('finds the trade root, page frame and Vue app element', () => {
    document.body.innerHTML = html;
    expect(queryTradeRoot()).toBe(document.querySelector(rootSelector));
    expect(queryPageFrame()).toBe(document.querySelector(frameSelector));
    expect(queryTradeAppElement()).toBe(document.querySelector(appSelector));
    expect(isTradePageReady(document)).toBe(true);
  });

  it('scopes selectors under the trade root', () => {
    document.body.innerHTML = html;
    expect(document.querySelector(`${TRADE_ROOT_SELECTOR} .search-panel`)).not.toBeNull();
    expect(document.querySelector(`${TRADE_ROOT_SELECTOR} > .top`)).not.toBeNull();
  });
});

describe('page frame detection', () => {
  it('waits until the official app renders the trade main on the next frame', () => {
    document.body.innerHTML = '<div id="app"></div>';
    expect(isTradePageReady(document)).toBe(false);
    expect(queryTradeAppElement()).toBeNull();
  });
});

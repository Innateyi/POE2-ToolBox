// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildTwoColumnLayoutCss,
  createTwoColumnLayoutController,
  TWO_COLUMN_TOP_BTN_CLASS,
} from '@/entrypoints/content/logic/two-column-layout';
import { createTwoColumnResultsHostTracker } from '@/entrypoints/content/logic/two-column-results-host';
import { PAGE_GUIDE_MOCK_ATTR } from '@/utils/trade-results-root';
import { TWO_COLUMN_RESULTS_HOST_ATTR } from '@/utils/two-column-dom-contract';
import { TRADE_ROOT_SELECTOR } from '@/utils/trade-page-dom';

function mountTradeShell(width: number, bodyMarkup: string): void {
  window.history.replaceState(null, '', '/trade2/search/poe2/Standard/abc');
  document.body.innerHTML = `
    <div class="container-fluid full">
      <div class="content">
        <div class="wrapper">
          <div id="trade">
            <div class="trade__navigation"></div>
            <div class="top"><div class="search-panel"><div class="search-bar"></div></div></div>
            ${bodyMarkup}
            <div class="clear"></div>
            <audio></audio>
          </div>
        </div>
      </div>
    </div>
  `;
  const content = document.querySelector<HTMLElement>('.content')!;
  vi.spyOn(content, 'getBoundingClientRect').mockReturnValue({
    width,
    height: 1000,
    top: 0,
    left: 0,
    right: width,
    bottom: 1000,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
}

describe('two-column results host wrapper penetration', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    document.documentElement.removeAttribute('data-poexd-two-column');
    document.documentElement.removeAttribute('data-poexd-two-column-narrow');
    vi.restoreAllMocks();
  });

  it('marks no wrappers when .results is mounted directly under #trade', () => {
    mountTradeShell(2560, '<div class="results compact"><div class="resultset"></div></div>');
    const observeSpy = vi.spyOn(MutationObserver.prototype, 'observe');
    const controller = createTwoColumnLayoutController();
    controller.applyConfig({ enabled: true });

    expect(document.querySelectorAll(`[${TWO_COLUMN_RESULTS_HOST_ATTR}]`)).toHaveLength(0);
    expect(document.querySelector(`.${TWO_COLUMN_TOP_BTN_CLASS}`)).not.toBeNull();
    const navEl = document.querySelector('#trade > .trade__navigation')!;
    expect(observeSpy.mock.calls.some(([target]) => target === navEl)).toBe(false);

    controller.cleanup();
  });

  it('detects late-mounted .results inside an arbitrary unknown wrapper and cleans up the mark', async () => {
    mountTradeShell(2560, '<div class="future-portal-shell"></div>');
    const controller = createTwoColumnLayoutController();
    controller.applyConfig({ enabled: true });

    const wrapper = document.querySelector<HTMLElement>('.future-portal-shell')!;
    expect(wrapper.getAttribute(TWO_COLUMN_RESULTS_HOST_ATTR)).toBeNull();
    expect(document.querySelector(`.${TWO_COLUMN_TOP_BTN_CLASS}`)).toBeNull();

    const results = document.createElement('div');
    results.className = 'results compact';
    wrapper.appendChild(results);
    await Promise.resolve();

    expect(wrapper.getAttribute(TWO_COLUMN_RESULTS_HOST_ATTR)).toBe('true');
    expect(document.querySelector(`.${TWO_COLUMN_TOP_BTN_CLASS}`)).not.toBeNull();

    controller.cleanup();
    expect(wrapper.getAttribute(TWO_COLUMN_RESULTS_HOST_ATTR)).toBeNull();
  });

  it('marks multi-level intermediate wrappers and clears stale marks when .results relocates', () => {
    mountTradeShell(
      2560,
      '<div class="outer-wrap"><section class="inner-wrap"><div class="results compact"></div></section></div>',
    );
    const trade = document.getElementById('trade')!;
    const outer = trade.querySelector<HTMLElement>('.outer-wrap')!;
    const inner = trade.querySelector<HTMLElement>('.inner-wrap')!;
    const results = trade.querySelector<HTMLElement>('.results')!;

    const tracker = createTwoColumnResultsHostTracker(() => {});
    tracker.syncHostWrappers(trade, results);

    expect(outer.getAttribute(TWO_COLUMN_RESULTS_HOST_ATTR)).toBe('true');
    expect(inner.getAttribute(TWO_COLUMN_RESULTS_HOST_ATTR)).toBe('true');
    expect(trade.getAttribute(TWO_COLUMN_RESULTS_HOST_ATTR)).toBeNull();
    expect(results.getAttribute(TWO_COLUMN_RESULTS_HOST_ATTR)).toBeNull();

    // 結果區搬回 #trade 直屬子層後，舊包裝層標記立即清除
    trade.appendChild(results);
    tracker.syncHostWrappers(trade, results);
    expect(outer.getAttribute(TWO_COLUMN_RESULTS_HOST_ATTR)).toBeNull();
    expect(inner.getAttribute(TWO_COLUMN_RESULTS_HOST_ATTR)).toBeNull();

    tracker.disconnect();
  });

  it('ignores PageGuide mock .results elements so they never get marked as official results host', () => {
    mountTradeShell(
      2560,
      `<div class="guide-wrap"><div class="results" ${PAGE_GUIDE_MOCK_ATTR}="true"></div></div>`,
    );
    const controller = createTwoColumnLayoutController();
    controller.applyConfig({ enabled: true });

    const guideWrap = document.querySelector<HTMLElement>('.guide-wrap')!;
    expect(guideWrap.getAttribute(TWO_COLUMN_RESULTS_HOST_ATTR)).toBeNull();
    expect(document.querySelector(`.${TWO_COLUMN_TOP_BTN_CLASS}`)).toBeNull();

    controller.cleanup();
  });

  it('emits zero-:has() display: contents CSS rule for dynamically marked results hosts', () => {
    const css = buildTwoColumnLayoutCss();
    expect(css).toContain(`${TRADE_ROOT_SELECTOR} [${TWO_COLUMN_RESULTS_HOST_ATTR}="true"]`);
    expect(css).toContain(`:not([${TWO_COLUMN_RESULTS_HOST_ATTR}="true"])`);
    expect(css).not.toContain(':has(');
  });
});

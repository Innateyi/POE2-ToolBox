// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildTwoColumnLayoutCss,
  createTwoColumnLayoutController,
  TWO_COLUMN_ATTR,
  TWO_COLUMN_HEADER_BACKDROP_CLASS,
  TWO_COLUMN_HEADER_OPEN_ATTR,
  TWO_COLUMN_HIDE_HEADER_ATTR,
} from '@/entrypoints/content/logic/two-column-layout';

/** pathofexile2.com 的新版頁框：沒有 .wrapper／.content／#trade */
function mountNextFrameDom(appWidth = 2560): void {
  document.body.innerHTML = `
    <div id="app">
      <div class="account-bar"><div class="account-bar__container"></div></div>
      <nav class="poe2-nav">
        <a class="poe2-nav__logo-container"><img class="poe2-nav__logo" /></a>
        <div class="poe2-nav__nav-section"></div>
        <div class="poe2-nav__breadcrumbs"><div class="trade__navigation"></div></div>
      </nav>
      <main class="trade__main">
        <button class="top-btn"></button>
        <div class="top"><div class="search-panel"></div></div>
        <div class="results compact two">
          <div class="row row-total"></div>
          <div class="resultset"></div>
        </div>
        <div class="clear"></div>
      </main>
      <footer class="footer"></footer>
    </div>
  `;
  const app = document.getElementById('app')!;
  vi.spyOn(app, 'getBoundingClientRect').mockReturnValue({
    width: appWidth,
    height: 900,
    top: 0,
    left: 0,
    right: appWidth,
    bottom: 900,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
}

describe('two-column layout on the next page frame (pathofexile2.com)', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/trade/search/poe2/Dawn/abc123');
    document.head.innerHTML = '';
  });

  afterEach(() => {
    vi.useRealTimers();
    for (const attr of [
      TWO_COLUMN_ATTR,
      TWO_COLUMN_HIDE_HEADER_ATTR,
      TWO_COLUMN_HEADER_OPEN_ATTR,
    ]) {
      document.documentElement.removeAttribute(attr);
    }
  });

  it('splits main.trade__main into columns, caps its width, and collapses the header into #app', () => {
    vi.useFakeTimers();
    mountNextFrameDom();
    const controller = createTwoColumnLayoutController({});
    controller.applyConfig({
      enabled: true,
      preferredFilterWidth: 960,
      maxWidth: '1920',
      autoHideHeader: true,
    });

    const main = document.querySelector<HTMLElement>('main.trade__main')!;
    expect(document.documentElement.getAttribute(TWO_COLUMN_ATTR)).toBe('active');
    expect(main.style.getPropertyValue('grid-template-columns')).toBe('960px minmax(0, 1fr)');
    expect(main.style.getPropertyValue('max-width')).toBe('1920px');
    expect(document.querySelector('main.trade__main > .top > .poexd-two-col-splitter')).not.toBe(
      null,
    );

    expect(document.documentElement.getAttribute(TWO_COLUMN_HIDE_HEADER_ATTR)).toBe('true');
    const backdrop = document.querySelector(`.${TWO_COLUMN_HEADER_BACKDROP_CLASS}`);
    expect(backdrop?.parentElement?.id).toBe('app');

    const logo = document.querySelector<HTMLElement>('.poe2-nav__logo-container')!;
    const accountBar = document.querySelector<HTMLElement>('.account-bar')!;
    logo.dispatchEvent(new Event('pointerenter'));
    vi.advanceTimersByTime(150);
    expect(document.documentElement.getAttribute(TWO_COLUMN_HEADER_OPEN_ATTR)).toBe('true');
    logo.dispatchEvent(new Event('pointerleave'));
    accountBar.dispatchEvent(new Event('pointerenter'));
    vi.advanceTimersByTime(300);
    expect(document.documentElement.getAttribute(TWO_COLUMN_HEADER_OPEN_ATTR)).toBe('true');

    controller.cleanup();
    expect(main.style.getPropertyValue('grid-template-columns')).toBe('');
    expect(main.style.getPropertyValue('max-width')).toBe('');
    expect(document.querySelector(`.${TWO_COLUMN_HEADER_BACKDROP_CLASS}`)).toBeNull();
  });

  it('locks the next frame to the viewport without :has() and hides its footer', () => {
    const css = buildTwoColumnLayoutCss();
    const active = `html[${TWO_COLUMN_ATTR}="active"]:not([data-poexd-console-result-only="true"])`;
    expect(css).toContain(`${active} body > #app {\n      height: 100vh !important;`);
    expect(css).toContain(
      `${active} body > #app > footer.footer {\n      display: none !important;`,
    );
    expect(css).toContain(`${active} main.trade__main > .top {\n      margin: 0 !important;`);
    expect(css).not.toContain(':has(');
  });

  it('drops the next frame bottom padding under the filter column', () => {
    const css = buildTwoColumnLayoutCss();
    expect(css).toMatch(/main\.trade__main > \.top \{[^}]*padding-bottom: 0 !important;/);
  });

  it('keeps the dropdown room inside the filter scroll area so the column can shrink', () => {
    const css = buildTwoColumnLayoutCss();
    const advanced = css.match(
      /\.search-bar\.search-advanced\.search-advanced-hidden \{([^}]*)\}/,
    )?.[1];
    // 留白若寫在 padding，篩選區無法縮到比它更矮，頂部變高時底部按鈕列會被擠出視窗
    expect(advanced).toContain('padding: 8px !important;');
    expect(advanced).not.toContain('clamp(');
    expect(css).toMatch(
      /\.search-bar\.search-advanced::after \{[^}]*height: clamp\(280px, 42vh, 460px\) !important;/,
    );
  });

  it('elevates official popup containers above two-column filter pane and auto-hide header', () => {
    const css = buildTwoColumnLayoutCss();
    const active = `html[${TWO_COLUMN_ATTR}="active"]:not([data-poexd-console-result-only="true"])`;
    const hideHeader = `html[${TWO_COLUMN_HIDE_HEADER_ATTR}="true"]:not([data-poexd-console-result-only="true"])`;

    const popupRuleMatches = Array.from(
      css.matchAll(/([^{}]*body > \.popup-manager[^{}]*)\{\s*z-index:\s*(\d+)\s*!important;/g),
    );
    expect(popupRuleMatches).toHaveLength(1);
    const [, popupSelectorBlock, popupZRaw] = popupRuleMatches[0];
    const popupZ = Number(popupZRaw);
    expect(popupSelectorBlock).toContain(`${active} body > .popup-manager`);
    expect(popupSelectorBlock).toContain(`${active} body > #poe-popup-container`);
    expect(popupSelectorBlock).toContain(`${hideHeader} body > .popup-manager`);
    expect(popupSelectorBlock).toContain(`${hideHeader} body > #poe-popup-container`);

    const topZ = Number(
      css.match(
        /:is\(#trade, main\.trade__main\) > \.top\s*\{[^}]*?z-index:\s*(\d+)\s*!important;/,
      )?.[1],
    );
    const topBtnZ = Number(
      css.match(/\.poexd-two-col-top-btn\s*\{[^}]*?z-index:\s*(\d+)\s*!important;/)?.[1],
    );
    const logoZ = Number(
      css.match(/\.poe2-nav__logo-container\s*\{[^}]*?z-index:\s*(\d+)\s*!important;/)?.[1],
    );

    expect(topZ).toBeGreaterThan(5);
    expect(topBtnZ).toBeGreaterThan(topZ);
    expect(logoZ).toBeGreaterThan(topBtnZ);
    expect(popupZ).toBeGreaterThan(logoZ);
    expect(popupZ).toBeLessThan(9999);
  });
});

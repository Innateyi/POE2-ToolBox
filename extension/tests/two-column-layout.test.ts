// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatchPoeEvent } from '@/utils/event-contracts';
import { TRADE_ROOT_SELECTOR } from '@/utils/trade-page-dom';
import {
  TWO_COLUMN_ATTR,
  TWO_COLUMN_NARROW_ATTR,
  TWO_COLUMN_COLLAPSED_ATTR,
  TWO_COLUMN_COLLAPSE_BTN_CLASS,
  TWO_COLUMN_CONTROLS_ATTR,
  TWO_COLUMN_FILTERS_ATTR,
  TWO_COLUMN_HEADER_BACKDROP_CLASS,
  TWO_COLUMN_HEADER_OPEN_ATTR,
  TWO_COLUMN_HIDE_HEADER_ATTR,
  TWO_COLUMN_SEARCH_BAR_ATTR,
  TWO_COLUMN_SPLITTER_CLASS,
  TWO_COLUMN_STYLE_ID,
  TWO_COLUMN_TOP_BTN_CLASS,
  buildTwoColumnLayoutCss,
  createTwoColumnLayoutController,
} from '@/entrypoints/content/logic/two-column-layout';
import {
  TWO_COLUMN_COLLAPSED_WIDTH,
  TWO_COLUMN_DEFAULT_FILTER_WIDTH,
  TWO_COLUMN_MIN_CONTENT_WIDTH,
  clampTwoColumnFilterWidth,
  isTwoColumnEligiblePath,
  resolveTwoColumnGeometry,
  resolveTwoColumnMaxWidthPx,
} from '@/utils/two-column-layout';

function mountMockTradeDom(contentWidth = 1280, includeResults = true): HTMLElement {
  const resultsMarkup = includeResults
    ? `
      <div class="results compact two">
        <div class="row row-total"></div>
        <div class="resultset"></div>
        <div class="row controls">
          <button type="button" class="btn load-more-btn">Load More</button>
        </div>
      </div>
    `
    : '';
  document.body.innerHTML = `
    <div class="content">
      <div class="wrapper">
        <div id="statusBar"></div>
        <div class="linkBack"></div>
        <div class="logo"></div>
        <div class="language-select"></div>
        <div id="trade">
          <div class="trade__navigation"></div>
          <div class="top">
            <div class="search-panel">
              <div class="search-bar"></div>
              <div class="search-bar search-advanced"></div>
              <div class="controls"></div>
            </div>
          </div>
          ${resultsMarkup}
        </div>
      </div>
    </div>
  `;
  const content = document.querySelector<HTMLElement>('.content')!;
  vi.spyOn(content, 'getBoundingClientRect').mockReturnValue({
    width: contentWidth,
    height: 900,
    top: 0,
    left: 0,
    right: contentWidth,
    bottom: 900,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  return content;
}

describe('two-column-layout pure geometry', () => {
  it('accepts PoE 1 and PoE 2 search/live/exchange paths and excludes settings/about/history', () => {
    expect(isTwoColumnEligiblePath('/trade')).toBe(true);
    expect(isTwoColumnEligiblePath('/trade/')).toBe(true);
    expect(isTwoColumnEligiblePath('/trade2')).toBe(true);
    expect(isTwoColumnEligiblePath('/trade/search/Covens')).toBe(true);
    expect(isTwoColumnEligiblePath('/trade/search/Covens/abc123')).toBe(true);
    expect(isTwoColumnEligiblePath('/trade2/search/poe2/Dawn/abc123')).toBe(true);
    expect(isTwoColumnEligiblePath('/trade/live/Covens/abc123')).toBe(true);
    expect(isTwoColumnEligiblePath('/trade2/live/poe2/Dawn/abc123')).toBe(true);
    expect(isTwoColumnEligiblePath('/trade/exchange/Covens')).toBe(true);
    expect(isTwoColumnEligiblePath('/trade/exchange/Covens/abc123')).toBe(true);
    expect(isTwoColumnEligiblePath('/trade2/exchange/poe2/Dawn')).toBe(true);

    expect(isTwoColumnEligiblePath('/trade/about')).toBe(false);
    expect(isTwoColumnEligiblePath('/trade/settings')).toBe(false);
    expect(isTwoColumnEligiblePath('/trade/history')).toBe(false);
    expect(isTwoColumnEligiblePath('')).toBe(false);
  });

  it('resolves max width presets, defaults to 560px single-row width, and clamps up to 1200px safely', () => {
    expect(TWO_COLUMN_DEFAULT_FILTER_WIDTH).toBe(560);
    expect(resolveTwoColumnMaxWidthPx('full')).toBeNull();
    expect(resolveTwoColumnMaxWidthPx('2200')).toBe(2200);
    expect(resolveTwoColumnMaxWidthPx('1920')).toBe(1920);
    expect(resolveTwoColumnMaxWidthPx('1600')).toBe(1600);

    expect(clampTwoColumnFilterWidth(560, 1400).clamped).toBe(560);
    expect(clampTwoColumnFilterWidth(200, 1400).clamped).toBe(360);
    expect(clampTwoColumnFilterWidth(1050, 2560).clamped).toBe(1050);
    expect(clampTwoColumnFilterWidth(1500, 2560).clamped).toBe(1200);
    expect(clampTwoColumnFilterWidth(1200, 2560, '1600')).toEqual({
      clamped: 1048,
      maxFilterWidth: 1048,
    });
    expect(clampTwoColumnFilterWidth(600, 1020)).toEqual({ clamped: 468, maxFilterWidth: 468 });
  });

  it('falls back cleanly when disabled, on console role, ineligible route, or narrow container', () => {
    expect(
      resolveTwoColumnGeometry({
        enabled: false,
        pageRole: 'normal',
        pathname: '/trade/search/Covens',
        contentWidth: 1400,
        preferredFilterWidth: 560,
        filtersCollapsed: false,
      }),
    ).toMatchObject({ active: false, reason: 'disabled' });

    expect(
      resolveTwoColumnGeometry({
        enabled: true,
        pageRole: 'live-search-primary',
        pathname: '/trade/search/Covens',
        contentWidth: 1400,
        preferredFilterWidth: 560,
        filtersCollapsed: false,
      }),
    ).toMatchObject({ active: false, reason: 'non-normal-role' });

    expect(
      resolveTwoColumnGeometry({
        enabled: true,
        pageRole: 'normal',
        pathname: '/trade/history',
        contentWidth: 1400,
        preferredFilterWidth: 560,
        filtersCollapsed: false,
      }),
    ).toMatchObject({ active: false, reason: 'ineligible-route' });

    expect(
      resolveTwoColumnGeometry({
        enabled: true,
        pageRole: 'normal',
        pathname: '/trade/search/Covens',
        contentWidth: TWO_COLUMN_MIN_CONTENT_WIDTH - 1,
        preferredFilterWidth: 560,
        filtersCollapsed: false,
      }),
    ).toMatchObject({ active: false, reason: 'narrow' });

    expect(
      resolveTwoColumnGeometry({
        enabled: true,
        pageRole: 'normal',
        pathname: '/trade/search/Covens',
        contentWidth: 2560,
        preferredFilterWidth: 960,
        maxWidth: '1920',
        filtersCollapsed: true,
      }),
    ).toMatchObject({
      active: true,
      reason: 'active',
      leftWidth: TWO_COLUMN_COLLAPSED_WIDTH,
      resultsWidth: 1920 - TWO_COLUMN_COLLAPSED_WIDTH - 12,
      maxWidthCss: '1920px',
      filtersCollapsed: true,
    });
  });
});

describe('createTwoColumnLayoutController', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/trade/search/Covens');
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    document.documentElement.removeAttribute(TWO_COLUMN_ATTR);
    document.documentElement.removeAttribute(TWO_COLUMN_NARROW_ATTR);
    document.documentElement.removeAttribute(TWO_COLUMN_COLLAPSED_ATTR);
    document.documentElement.removeAttribute(TWO_COLUMN_HIDE_HEADER_ATTR);
    document.documentElement.removeAttribute(TWO_COLUMN_HEADER_OPEN_ATTR);
    document.documentElement.removeAttribute(TWO_COLUMN_SEARCH_BAR_ATTR);
    document.documentElement.removeAttribute(TWO_COLUMN_CONTROLS_ATTR);
    document.documentElement.removeAttribute(TWO_COLUMN_FILTERS_ATTR);
    document.documentElement.removeAttribute('style');
  });

  afterEach(() => {
    vi.useRealTimers();
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    document.documentElement.removeAttribute(TWO_COLUMN_ATTR);
    document.documentElement.removeAttribute(TWO_COLUMN_NARROW_ATTR);
    document.documentElement.removeAttribute(TWO_COLUMN_COLLAPSED_ATTR);
    document.documentElement.removeAttribute(TWO_COLUMN_HIDE_HEADER_ATTR);
    document.documentElement.removeAttribute(TWO_COLUMN_HEADER_OPEN_ATTR);
    document.documentElement.removeAttribute(TWO_COLUMN_SEARCH_BAR_ATTR);
    document.documentElement.removeAttribute(TWO_COLUMN_CONTROLS_ATTR);
    document.documentElement.removeAttribute(TWO_COLUMN_FILTERS_ATTR);
    document.documentElement.removeAttribute('style');
  });

  it('uses PoE-native oklch styles, avoids scroll-jank CSS (no backdrop-filter or container-type), and promotes GPU scroll layers', () => {
    const css = buildTwoColumnLayoutCss();
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\brgba?\s*\(/i);
    expect(css).toContain('oklch(');
    // Host-native controls do NOT follow PoeXD light/dark sidebar themes
    expect(css).not.toContain('var(--card');
    expect(css).not.toContain('var(--primary');
    // Scroll performance invariants: no backdrop-filter blur, no container-type, no will-change layer spikes, and offscreen row virtualization
    expect(css).not.toContain('backdrop-filter');
    expect(css).not.toContain('container-type');
    expect(css).not.toContain('will-change: scroll-position');
    expect(css).toContain('content-visibility: auto !important;');
    expect(css).toContain('contain-intrinsic-block-size: auto 280px !important;');
    expect(css).toContain('contain-intrinsic-block-size: auto 81px !important;');
    expect(css).toContain('scroll-margin-top: 52px !important;');
    expect(css).toContain('overscroll-behavior: contain !important;');
    expect(css).toContain('contain: paint !important;');
    expect(css).toContain('contain: strict !important;');
    // 雙欄 .results 容器與離屏虛擬化必須排除導覽示意卡，避免 contain: strict 讓示意卡塌陷成 0px
    expect(css).toContain(`${TRADE_ROOT_SELECTOR} .results:not([data-poexd-guide-mock]) {`);
    expect(css).toContain('background: transparent !important;');
    expect(css).toContain('padding-right: 0 !important;');
    expect(css).toContain('scrollbar-gutter: stable !important;');
    expect(css).toContain('::-webkit-scrollbar {\n      width: 6px !important;');
    // #trade > .trade__navigation 右內距改由控制器依實際捲軸寬度動態同步，不在 CSS 寫死 6px
    expect(css).not.toContain('padding-right: 6px !important;');
    expect(css).toContain(
      `${TRADE_ROOT_SELECTOR} .results:not([data-poexd-guide-mock]) .resultset > .row`,
    );
    expect(css).toContain('display: flow-root !important;');
    expect(css).toContain('height: 100vh !important;');
    expect(css).toContain('overflow-y: auto !important;');
    expect(css).toContain('.results > .row.row-total');
    expect(css).toContain('min-height: 51px !important;');
    expect(css).toContain('.results > .row.row-total > .poexd-total-controls');
    expect(css).toContain('top: 10px !important;');
    expect(css).toContain('.results.compact:not(.two) .resultset');
    expect(css).toContain('.search-advanced-items.exchange > .search-advanced-pane');
    expect(css).toContain('.resultset.exchange > .row.exchange');
    expect(css).toContain('align-items: stretch !important;');
    expect(css).toContain('grid-template-columns: repeat(2, minmax(0, 1fr)) !important;');
    expect(css).toContain('content-visibility: visible !important;');
    expect(css).toContain('.results.two .resultset > .row.controls');
    // compact-two 不因右欄較窄而擅自切回單欄，全程尊重官方 2 欄版面
    expect(css).toContain(
      `html[${TWO_COLUMN_ATTR}="active"]:not([data-poexd-console-result-only="true"]) ${TRADE_ROOT_SELECTOR} .results.two .resultset {`,
    );
    expect(css).not.toContain('data-poexd-two-col-results');
    expect(css).toContain('max-width: 760px !important;');
    expect(css).toContain('clamp(280px, 42vh, 460px)');
    expect(css).toContain('text-overflow: ellipsis !important;');
    // 頂部搜尋列停用 Bootstrap clearfix 偽元素、覆寫 .search-left 原生 display: table 並裁切兩側 .multiselect__single，避免長道具名將右側篩選選單擠過雙欄中線
    expect(css).toContain(
      `html[${TWO_COLUMN_ATTR}="active"]:not([data-poexd-console-result-only="true"]) ${TRADE_ROOT_SELECTOR} > .top .search-panel > .search-bar:not(.search-advanced)::before,`,
    );
    expect(css).toContain(
      `html[${TWO_COLUMN_ATTR}="active"]:not([data-poexd-console-result-only="true"]) ${TRADE_ROOT_SELECTOR} > .top .search-panel > .search-bar:not(.search-advanced) .search-left,\n    html[${TWO_COLUMN_ATTR}="active"]:not([data-poexd-console-result-only="true"]) ${TRADE_ROOT_SELECTOR} > .top .search-panel > .search-bar:not(.search-advanced) .search-right {\n      display: block !important;`,
    );
    expect(css).toContain(
      `html[${TWO_COLUMN_ATTR}="active"]:not([data-poexd-console-result-only="true"]) ${TRADE_ROOT_SELECTOR} > .top .search-panel > .search-bar:not(.search-advanced) .multiselect__single {`,
    );
    expect(css).toContain(
      `html[${TWO_COLUMN_ATTR}="active"]:not([data-poexd-console-result-only="true"])[${TWO_COLUMN_SEARCH_BAR_ATTR}="single"] ${TRADE_ROOT_SELECTOR} > .top .search-panel > .search-bar:not(.search-advanced) .search-left .multiselect__content-wrapper {\n      min-width: 544px !important;`,
    );
    expect(css).toContain('.wrapper > .logo');
    // 雙欄未啟用收合頂部時保留原生 .logo 高度（不可縮成 54px），避免 #trade > .trade__navigation 與左上角 .linkBack 重疊
    expect(css).toContain(
      `html[${TWO_COLUMN_ATTR}="active"]:not([data-poexd-console-result-only="true"]) .wrapper > .logo {\n      flex: 0 0 auto !important;\n    }`,
    );
    expect(css).not.toContain('max-width: 72px !important;');
    // 收合頂部時的上緣間距加在 #trade，避免擠壓單欄模式下固定高度 .trade__navigation 與下方搜尋框的原生間距
    expect(css).toContain(
      `html[${TWO_COLUMN_HIDE_HEADER_ATTR}="true"]:not([data-poexd-console-result-only="true"]) #trade {\n      padding-top: 8px !important;`,
    );
    expect(css).not.toContain(
      `html[${TWO_COLUMN_HIDE_HEADER_ATTR}="true"]:not([data-poexd-console-result-only="true"]) #trade > .trade__navigation {`,
    );
    // 僅雙欄模式隱藏官方導覽列底部的貫穿橫線，單純收合頂部時保留原生底線
    expect(css).toContain(
      `html[${TWO_COLUMN_ATTR}="active"]:not([data-poexd-console-result-only="true"]) #trade > .trade__navigation > ul.main,\n    html[${TWO_COLUMN_ATTR}="active"]:not([data-poexd-console-result-only="true"]) #trade > .trade__navigation > ul.account {\n      border-bottom: none !important;`,
    );
    expect(css).toContain(
      `html[${TWO_COLUMN_ATTR}="active"]:not([data-poexd-console-result-only="true"]) #trade > .trade__navigation {\n      grid-column: 1 / -1 !important;\n      grid-row: 1 !important;`,
    );
    expect(css).toContain(
      `${TRADE_ROOT_SELECTOR} > :not(.trade__navigation):not(.top):not(.results)`,
    );
    expect(css).not.toContain(
      `html[${TWO_COLUMN_HIDE_HEADER_ATTR}="true"]:not([data-poexd-console-result-only="true"]) #trade > .trade__navigation > ul.main`,
    );
    expect(css).not.toContain(
      `html[${TWO_COLUMN_HIDE_HEADER_ATTR}="true"]:not([data-poexd-console-result-only="true"]) #trade > .trade__navigation > ul.account`,
    );
    // 雙欄導覽列下方不額外加 margin-bottom，讓「搜尋道具」與下方搜尋框間距貼近官方原生
    expect(css).toContain('margin-bottom: 0 !important;');
    expect(css).not.toContain('margin-bottom: 6px !important;');
    // 分隔線拉桿（寬 gap + 4 = 16px）中心對齊 12px 欄距正中央（right: -14px）
    expect(css).toContain('right: -14px !important;');
    expect(css).toContain('border: none !important;');
    expect(css).not.toContain('poexd-two-col-header-tab');
    expect(css).not.toContain('repeat(3, minmax(0, 1fr))');
    expect(css).not.toContain('.search-advanced-pane.brown {\n      order: -1');
    // 寬度與上限改由 inline 樣式寫在 #trade／.wrapper，CSS 不再引用 <html> 變數
    expect(css).not.toContain('var(--poexd-two-col');
  });

  it('activates via batch applyConfig, sets responsive breakpoint attributes, manages header overlay, and cleans up completely', () => {
    vi.useFakeTimers();
    mountMockTradeDom(2560);
    const onCommit = vi.fn();
    const controller = createTwoColumnLayoutController({ onFilterWidthCommit: onCommit });

    controller.applyConfig({
      enabled: true,
      preferredFilterWidth: 960,
      maxWidth: '1920',
      autoHideHeader: true,
    });

    const tradeEl = document.querySelector<HTMLElement>('#trade')!;
    const wrapperEl = document.querySelector<HTMLElement>('.wrapper')!;
    const navEl = document.querySelector<HTMLElement>('#trade > .trade__navigation')!;
    const resultsEl = document.querySelector<HTMLElement>('#trade .results')!;
    Object.defineProperty(resultsEl, 'offsetWidth', { configurable: true, value: 948 });
    Object.defineProperty(resultsEl, 'clientWidth', { configurable: true, value: 942 });
    controller.sync();
    expect(navEl.style.getPropertyValue('padding-right')).toBe('6px');
    // macOS 疊加捲軸（offsetWidth === clientWidth）時自動清除右內距
    Object.defineProperty(resultsEl, 'clientWidth', { configurable: true, value: 948 });
    controller.sync();
    expect(navEl.style.getPropertyValue('padding-right')).toBe('');
    Object.defineProperty(resultsEl, 'clientWidth', { configurable: true, value: 942 });
    controller.sync();
    expect(navEl.style.getPropertyValue('padding-right')).toBe('6px');
    expect(document.documentElement.getAttribute(TWO_COLUMN_ATTR)).toBe('active');
    expect(tradeEl.style.getPropertyValue('grid-template-columns')).toBe('960px minmax(0, 1fr)');
    expect(wrapperEl.style.getPropertyValue('max-width')).toBe('1920px');
    // 不在 <html> 寫入動態 CSS 變數，避免觸發整份文件 2 萬+ 節點樣式重算
    expect(document.documentElement.getAttribute('style')).toBeNull();
    expect(document.documentElement.getAttribute(TWO_COLUMN_SEARCH_BAR_ATTR)).toBe('single');
    expect(document.documentElement.getAttribute(TWO_COLUMN_CONTROLS_ATTR)).toBe('single');
    expect(document.documentElement.getAttribute(TWO_COLUMN_FILTERS_ATTR)).toBe('wide');
    // compact-two 不寫入窄欄單卡降級旗標
    expect(document.documentElement.hasAttribute('data-poexd-two-col-results')).toBe(false);
    expect(document.documentElement.getAttribute(TWO_COLUMN_HIDE_HEADER_ATTR)).toBe('true');
    expect(document.getElementById(TWO_COLUMN_STYLE_ID)).not.toBeNull();

    const officialLogo = document.querySelector<HTMLElement>('.wrapper > .logo')!;
    const headerBackdrop = document.querySelector<HTMLElement>(
      `.${TWO_COLUMN_HEADER_BACKDROP_CLASS}`,
    )!;
    const statusBar = document.querySelector<HTMLElement>('#statusBar')!;
    expect(officialLogo).not.toBeNull();
    expect(headerBackdrop).not.toBeNull();
    expect(document.querySelector('.poexd-two-col-header-tab')).toBeNull();

    officialLogo.dispatchEvent(new Event('pointerenter'));
    expect(document.documentElement.hasAttribute(TWO_COLUMN_HEADER_OPEN_ATTR)).toBe(false);
    vi.advanceTimersByTime(150);
    expect(document.documentElement.getAttribute(TWO_COLUMN_HEADER_OPEN_ATTR)).toBe('true');

    // Moving pointer from official logo onto backdrop/statusBar keeps header revealed
    officialLogo.dispatchEvent(new Event('pointerleave'));
    statusBar.dispatchEvent(new Event('pointerenter'));
    vi.advanceTimersByTime(300);
    expect(document.documentElement.getAttribute(TWO_COLUMN_HEADER_OPEN_ATTR)).toBe('true');

    statusBar.dispatchEvent(new Event('pointerleave'));
    vi.advanceTimersByTime(300);
    expect(document.documentElement.hasAttribute(TWO_COLUMN_HEADER_OPEN_ATTR)).toBe(false);

    controller.applyConfig({ autoHideHeader: false });
    expect(document.documentElement.hasAttribute(TWO_COLUMN_HIDE_HEADER_ATTR)).toBe(false);
    expect(document.querySelector(`.${TWO_COLUMN_HEADER_BACKDROP_CLASS}`)).toBeNull();

    const splitter = document.querySelector<HTMLElement>(`.${TWO_COLUMN_SPLITTER_CLASS}`);
    const collapseBtn = document.querySelector<HTMLButtonElement>(
      `.${TWO_COLUMN_COLLAPSE_BTN_CLASS}`,
    );
    expect(splitter).not.toBeNull();
    expect(collapseBtn).not.toBeNull();

    // Collapsing left pane narrows filter column to collapsed bar
    collapseBtn!.click();
    expect(document.documentElement.getAttribute(TWO_COLUMN_COLLAPSED_ATTR)).toBe('true');
    expect(tradeEl.style.getPropertyValue('grid-template-columns')).toBe(
      `${TWO_COLUMN_COLLAPSED_WIDTH}px minmax(0, 1fr)`,
    );

    collapseBtn!.click();
    expect(document.documentElement.hasAttribute(TWO_COLUMN_COLLAPSED_ATTR)).toBe(false);
    expect(tradeEl.style.getPropertyValue('grid-template-columns')).toBe('960px minmax(0, 1fr)');

    splitter!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(onCommit).toHaveBeenCalledWith(TWO_COLUMN_DEFAULT_FILTER_WIDTH);

    controller.applyConfig({ enabled: false });
    expect(document.documentElement.hasAttribute(TWO_COLUMN_ATTR)).toBe(false);
    expect(tradeEl.style.getPropertyValue('grid-template-columns')).toBe('');
    expect(wrapperEl.style.getPropertyValue('max-width')).toBe('');
    expect(navEl.style.getPropertyValue('padding-right')).toBe('');
    expect(document.getElementById(TWO_COLUMN_STYLE_ID)).toBeNull();
    expect(document.querySelector(`.${TWO_COLUMN_SPLITTER_CLASS}`)).toBeNull();
    expect(document.querySelector(`.${TWO_COLUMN_TOP_BTN_CLASS}`)).toBeNull();

    controller.cleanup();
  });

  it('bridges late-mounted direct #trade > .results and triggers load-more via rAF with cooldown', async () => {
    vi.useFakeTimers();
    mountMockTradeDom(2560, false);
    let currentTime = 5000;
    const controller = createTwoColumnLayoutController({ now: () => currentTime });
    controller.applyConfig({ enabled: true });

    expect(document.querySelector(`.${TWO_COLUMN_TOP_BTN_CLASS}`)).toBeNull();

    const tradeEl = document.getElementById('trade')!;
    const resultsEl = document.createElement('div');
    resultsEl.className = 'results compact two';
    resultsEl.innerHTML = `
      <div class="row row-total"></div>
      <div class="resultset"></div>
      <div class="row controls">
        <button type="button" class="btn load-more-btn">Load More</button>
      </div>
    `;
    tradeEl.appendChild(resultsEl);
    await Promise.resolve();

    const loadMoreBtn = resultsEl.querySelector<HTMLButtonElement>('.load-more-btn')!;
    const topBtn = document.querySelector<HTMLButtonElement>(`.${TWO_COLUMN_TOP_BTN_CLASS}`)!;
    expect(topBtn).not.toBeNull();

    const clickSpy = vi.fn();
    loadMoreBtn.addEventListener('click', clickSpy);

    Object.defineProperty(resultsEl, 'clientHeight', { value: 1200, configurable: true });
    Object.defineProperty(resultsEl, 'scrollHeight', { value: 1220, configurable: true });

    resultsEl.scrollTop = 10;
    resultsEl.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(32);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    // Cooldown prevents immediate double-fire
    currentTime += 300;
    resultsEl.scrollTop = 20;
    resultsEl.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(32);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    // After cooldown, scrolling again triggers load-more
    currentTime += 1500;
    resultsEl.scrollTop = 20;
    resultsEl.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(32);
    expect(clickSpy).toHaveBeenCalledTimes(2);

    controller.cleanup();
  });

  it('suppresses auto load-more during programmatic row locate while keeping scroll-to-top visible and resuming on user wheel', () => {
    vi.useFakeTimers();
    mountMockTradeDom(2560);
    let currentTime = 5000;
    const controller = createTwoColumnLayoutController({ now: () => currentTime });
    controller.applyConfig({ enabled: true });

    const resultsEl = document.querySelector<HTMLElement>('#trade .results')!;
    const loadMoreBtn = document.querySelector<HTMLButtonElement>('.load-more-btn')!;
    const topBtn = document.querySelector<HTMLButtonElement>(`.${TWO_COLUMN_TOP_BTN_CLASS}`)!;
    const clickSpy = vi.fn();
    loadMoreBtn.addEventListener('click', clickSpy);

    Object.defineProperty(resultsEl, 'clientHeight', { value: 600, configurable: true });
    Object.defineProperty(resultsEl, 'scrollHeight', { value: 1200, configurable: true });

    // 程式化定位跳到接近底部：不應誤觸自動載入更多，但回到頂端鈕仍要顯示
    dispatchPoeEvent('poexd-locate-result-row');
    resultsEl.scrollTop = 580;
    resultsEl.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(32);
    expect(clickSpy).not.toHaveBeenCalled();
    expect(topBtn.getAttribute('data-visible')).toBe('true');

    // 抑制期過後若使用者往上捲動（即使仍在距底 240px 內），也不應觸發自動載入更多
    currentTime += 600;
    resultsEl.scrollTop = 520;
    resultsEl.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(32);
    expect(clickSpy).not.toHaveBeenCalled();

    // 使用者主動滾輪往下時立刻恢復自動載入更多
    resultsEl.dispatchEvent(new WheelEvent('wheel', { deltaY: 120 }));
    vi.advanceTimersByTime(32);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    controller.cleanup();
  });

  it('anchors the official bottom-center toast to the results column and releases it when deactivated', async () => {
    mountMockTradeDom(2560);
    const resultsEl = document.querySelector<HTMLElement>('#trade .results')!;
    vi.spyOn(resultsEl, 'getBoundingClientRect').mockReturnValue({
      width: 1400,
      height: 900,
      top: 80,
      left: 700,
      right: 2100,
      bottom: 980,
      x: 700,
      y: 80,
      toJSON: () => ({}),
    });
    const controller = createTwoColumnLayoutController();
    controller.applyConfig({ enabled: true });

    // 官方 Teleport 到 body 的底部置中 toast（前往藏身處回饋）
    const toast = document.createElement('div');
    toast.className = 'poe-toast-container poe-toast-container--position-bottom-center';
    document.body.appendChild(toast);
    await Promise.resolve();

    expect(toast.style.getPropertyValue('left')).toBe('700px');
    expect(toast.style.getPropertyValue('width')).toBe('1400px');
    expect(toast.style.getPropertyValue('right')).toBe('auto');
    expect(toast.style.getPropertyValue('margin')).toBe('0px');

    // 右上角等其他官方 toast 位置不受影響
    const topEnd = document.createElement('div');
    topEnd.className = 'poe-toast-container poe-toast-container--position-top-end';
    document.body.appendChild(topEnd);
    await Promise.resolve();
    expect(topEnd.getAttribute('style')).toBeNull();

    controller.applyConfig({ enabled: false });
    expect(toast.style.getPropertyValue('left')).toBe('');
    expect(toast.style.getPropertyValue('width')).toBe('');
    expect(toast.style.getPropertyValue('right')).toBe('');
    expect(toast.style.getPropertyValue('margin')).toBe('');

    controller.cleanup();
  });

  it('stays active on exchange route and deactivates automatically on live-search-primary role or history route', () => {
    mountMockTradeDom(1400);
    const controller = createTwoColumnLayoutController();
    controller.applyConfig({ enabled: true });
    expect(document.documentElement.getAttribute(TWO_COLUMN_ATTR)).toBe('active');

    controller.applyConfig({ pageRole: 'live-search-primary' });
    expect(document.documentElement.hasAttribute(TWO_COLUMN_ATTR)).toBe(false);

    controller.applyConfig({ pageRole: 'normal' });
    expect(document.documentElement.getAttribute(TWO_COLUMN_ATTR)).toBe('active');

    window.history.replaceState({}, '', '/trade/exchange/Covens');
    controller.sync();
    expect(document.documentElement.getAttribute(TWO_COLUMN_ATTR)).toBe('active');

    window.history.replaceState({}, '', '/trade/history');
    controller.sync();
    expect(document.documentElement.hasAttribute(TWO_COLUMN_ATTR)).toBe(false);

    controller.cleanup();
  });

  it('supports auto-hiding official header in single-column mode and marks narrow fallback state', () => {
    mountMockTradeDom(TWO_COLUMN_MIN_CONTENT_WIDTH - 40);
    const controller = createTwoColumnLayoutController();

    // Single-column mode (enabled: false) still hides official header when autoHideHeader is true
    controller.applyConfig({ enabled: false, autoHideHeader: true });
    expect(document.documentElement.hasAttribute(TWO_COLUMN_ATTR)).toBe(false);
    expect(document.documentElement.getAttribute(TWO_COLUMN_HIDE_HEADER_ATTR)).toBe('true');
    expect(document.querySelector(`.${TWO_COLUMN_HEADER_BACKDROP_CLASS}`)).not.toBeNull();
    expect(document.getElementById(TWO_COLUMN_STYLE_ID)).not.toBeNull();

    // Narrow fallback sets TWO_COLUMN_NARROW_ATTR while keeping single-column header hide intact
    controller.applyConfig({ enabled: true, autoHideHeader: true });
    expect(document.documentElement.hasAttribute(TWO_COLUMN_ATTR)).toBe(false);
    expect(document.documentElement.getAttribute(TWO_COLUMN_NARROW_ATTR)).toBe('true');
    expect(document.documentElement.getAttribute(TWO_COLUMN_HIDE_HEADER_ATTR)).toBe('true');

    // Disabling autoHideHeader removes header controls while keeping narrow marker for two-column
    controller.applyConfig({ autoHideHeader: false });
    expect(document.documentElement.hasAttribute(TWO_COLUMN_HIDE_HEADER_ATTR)).toBe(false);
    expect(document.querySelector(`.${TWO_COLUMN_HEADER_BACKDROP_CLASS}`)).toBeNull();
    expect(document.documentElement.getAttribute(TWO_COLUMN_NARROW_ATTR)).toBe('true');

    // Disabling two-column clears narrow marker too
    controller.applyConfig({ enabled: false });
    expect(document.documentElement.hasAttribute(TWO_COLUMN_NARROW_ATTR)).toBe(false);

    controller.cleanup();
  });

  it('disconnects bootstrapObserver once .wrapper is mounted in single-column header-hide mode without #trade', async () => {
    document.body.innerHTML = '';
    const observeSpy = vi.spyOn(MutationObserver.prototype, 'observe');
    const disconnectSpy = vi.spyOn(MutationObserver.prototype, 'disconnect');

    try {
      const controller = createTwoColumnLayoutController();
      controller.applyConfig({ enabled: false, autoHideHeader: true });

      // Body observer is attached while waiting for .wrapper
      expect(observeSpy).toHaveBeenCalledWith(document.body, { childList: true, subtree: true });
      const disconnectsBefore = disconnectSpy.mock.calls.length;

      // Mounting .wrapper without #trade attaches header controls and disconnects bootstrapObserver
      document.body.innerHTML = `
        <div class="wrapper">
          <div id="statusBar"></div>
          <div class="logo"></div>
        </div>
      `;
      await Promise.resolve();

      expect(document.documentElement.getAttribute(TWO_COLUMN_HIDE_HEADER_ATTR)).toBe('true');
      expect(document.querySelector(`.${TWO_COLUMN_HEADER_BACKDROP_CLASS}`)).not.toBeNull();
      expect(disconnectSpy.mock.calls.length).toBeGreaterThan(disconnectsBefore);

      // Re-syncing while .wrapper exists (still no #trade) does not re-attach a body observer
      const observeCallsAfterWrapper = observeSpy.mock.calls.length;
      controller.sync();
      expect(observeSpy.mock.calls.length).toBe(observeCallsAfterWrapper);

      controller.cleanup();
    } finally {
      observeSpy.mockRestore();
      disconnectSpy.mockRestore();
    }
  });

  it('does not rewrite control labels or the collapse icon on repeated sync, but still reflects collapse toggles', () => {
    mountMockTradeDom(2560);
    const controller = createTwoColumnLayoutController();
    controller.applyConfig({ enabled: true, autoHideHeader: true });

    const collapseBtn = document.querySelector<HTMLButtonElement>(
      `.${TWO_COLUMN_COLLAPSE_BTN_CLASS}`,
    )!;
    const iconBefore = collapseBtn.firstElementChild;
    const recorder = new MutationObserver(() => {});
    recorder.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });

    for (let i = 0; i < 5; i += 1) controller.sync();
    // 拖曳／縮放時 sync() 每幀執行：同值重寫會喚醒頁面上的 subtree 觀察者
    expect(recorder.takeRecords()).toEqual([]);
    expect(collapseBtn.firstElementChild).toBe(iconBefore);

    collapseBtn.click();
    expect(collapseBtn.getAttribute('aria-expanded')).toBe('false');
    expect(collapseBtn.firstElementChild).not.toBe(iconBefore);
    recorder.takeRecords();

    controller.sync();
    expect(recorder.takeRecords()).toEqual([]);

    recorder.disconnect();
    controller.cleanup();
  });

  it('leaves window resize to the .content ResizeObserver instead of forcing a synchronous reflow', () => {
    const callbacks: ResizeObserverCallback[] = [];
    class FakeResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    try {
      const content = mountMockTradeDom(2560);
      const rectSpy = vi.mocked(content.getBoundingClientRect);
      const controller = createTwoColumnLayoutController();
      controller.applyConfig({ enabled: true });
      expect(callbacks).toHaveLength(1);

      rectSpy.mockClear();
      window.dispatchEvent(new Event('resize'));
      expect(rectSpy).not.toHaveBeenCalled();

      // ResizeObserver 回報的 borderBoxSize 直接驅動 sync，不需量測
      callbacks[0](
        [
          {
            borderBoxSize: [{ inlineSize: 900, blockSize: 900 }],
          } as unknown as ResizeObserverEntry,
        ],
        {} as ResizeObserver,
      );
      expect(rectSpy).not.toHaveBeenCalled();
      expect(document.documentElement.getAttribute(TWO_COLUMN_ATTR)).toBeNull();
      expect(document.documentElement.getAttribute(TWO_COLUMN_NARROW_ATTR)).toBe('true');

      controller.cleanup();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('syncs scrollbar padding-right and clears it on cleanup for poe-next .trade__navigation', () => {
    mountMockTradeDom(2560);
    const navEl = document.querySelector<HTMLElement>('#trade > .trade__navigation')!;
    const resultsEl = document.querySelector<HTMLElement>('#trade .results')!;
    Object.defineProperty(resultsEl, 'offsetWidth', { configurable: true, value: 948 });
    Object.defineProperty(resultsEl, 'clientWidth', { configurable: true, value: 942 });

    const controller = createTwoColumnLayoutController();
    controller.applyConfig({ enabled: true });
    expect(navEl.style.getPropertyValue('padding-right')).toBe('6px');

    controller.cleanup();
    expect(navEl.style.getPropertyValue('padding-right')).toBe('');
  });
});

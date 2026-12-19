// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  findPageGuideElement,
  getPageGuideTarget,
  PAGE_GUIDE_TARGETS,
} from '@/components/sidebar/page-guide/page-guide-targets';
import { PAGE_GUIDE_TOUR_STEPS } from '@/components/sidebar/page-guide/page-guide-tour';

function setVisible(el: Element, visible: boolean) {
  const size = visible ? 10 : 0;
  el.getBoundingClientRect = () =>
    ({ top: 0, left: 0, right: size, bottom: size, width: size, height: size }) as DOMRect;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('findPageGuideElement', () => {
  it('returns the first visible element, trying selectors in order', () => {
    document.body.innerHTML = `
      <div class="search-left"><div class="multiselect" id="hidden"></div><input id="input" /></div>
    `;
    setVisible(document.getElementById('hidden')!, false);
    setVisible(document.getElementById('input')!, true);
    const found = findPageGuideElement(getPageGuideTarget('search-input'), {
      page: document,
      sidebar: null,
    });
    expect(found?.id).toBe('input');
  });

  it('skips elements clipped away by a collapsed container', () => {
    document.body.innerHTML = `
      <div id="panel" style="overflow: hidden"><button class="poexd-filter-select-btn" id="btn"></button></div>
    `;
    const button = document.getElementById('btn')!;
    button.getBoundingClientRect = () =>
      ({ top: 100, bottom: 130, left: 0, right: 40, width: 40, height: 30 }) as DOMRect;
    document.getElementById('panel')!.getBoundingClientRect = () =>
      ({ top: 90, bottom: 90, left: 0, right: 400, width: 400, height: 0 }) as DOMRect;
    const target = getPageGuideTarget('affix-selector');
    expect(findPageGuideElement(target, { page: document, sidebar: null })).toBeNull();
  });

  it('finds elements currently below the fold inside a scrollable container wrapped by overflow:hidden (two-column mode)', () => {
    document.body.innerHTML = `
      <div id="trade" style="overflow: hidden">
        <div class="search-advanced" style="overflow-y: auto; overflow-x: hidden">
          <button class="poexd-filter-select-btn" id="btn"></button>
        </div>
      </div>
    `;
    const trade = document.getElementById('trade')!;
    const adv = document.querySelector('.search-advanced')!;
    const btn = document.getElementById('btn')!;
    trade.getBoundingClientRect = () =>
      ({ top: 0, bottom: 900, left: 0, right: 1600, width: 1600, height: 900 }) as DOMRect;
    adv.getBoundingClientRect = () =>
      ({ top: 100, bottom: 860, left: 0, right: 760, width: 760, height: 760 }) as DOMRect;
    // 按鈕位於捲動容器的可視範圍外（下方），但可透過 scrollIntoView 捲進畫面
    btn.getBoundingClientRect = () =>
      ({ top: 2200, bottom: 2228, left: 700, right: 728, width: 28, height: 28 }) as DOMRect;

    const target = getPageGuideTarget('affix-selector');
    expect(findPageGuideElement(target, { page: document, sidebar: null })).toBe(btn);
  });

  it('still skips elements inside a collapsed hidden group even when an outer ancestor is scrollable', () => {
    document.body.innerHTML = `
      <div class="search-advanced" style="overflow-y: auto">
        <div class="collapsed-group" style="overflow: hidden">
          <button class="poexd-filter-select-btn" id="btn"></button>
        </div>
      </div>
    `;
    const adv = document.querySelector('.search-advanced')!;
    const group = document.querySelector('.collapsed-group')!;
    const btn = document.getElementById('btn')!;
    adv.getBoundingClientRect = () =>
      ({ top: 100, bottom: 860, left: 0, right: 760, width: 760, height: 760 }) as DOMRect;
    group.getBoundingClientRect = () =>
      ({ top: 200, bottom: 200, left: 0, right: 760, width: 760, height: 0 }) as DOMRect;
    btn.getBoundingClientRect = () =>
      ({ top: 210, bottom: 238, left: 700, right: 728, width: 28, height: 28 }) as DOMRect;

    const target = getPageGuideTarget('affix-selector');
    expect(findPageGuideElement(target, { page: document, sidebar: null })).toBeNull();
  });

  it('looks inside the sidebar root for sidebar targets', () => {
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<nav class="sidebar-nav"></nav>';
    setVisible(shadow.querySelector('nav')!, true);
    const target = getPageGuideTarget('sidebar-nav');
    expect(findPageGuideElement(target, { page: document, sidebar: shadow })).not.toBeNull();
    expect(findPageGuideElement(target, { page: document, sidebar: null })).toBeNull();
  });

  it('returns null when nothing matches', () => {
    expect(
      findPageGuideElement(getPageGuideTarget('result-price'), { page: document, sidebar: null }),
    ).toBeNull();
  });

  it('ignores mock results when resolving real result targets', () => {
    document.body.innerHTML = `
      <div class="results" data-poexd-guide-mock>
        <div class="row" data-id="m1">
          <div class="poexd-filter-mod-highlight"><span class="poexd-result-mod-en">life</span></div>
        </div>
      </div>
    `;
    setVisible(document.querySelector('.poexd-filter-mod-highlight')!, true);
    setVisible(document.querySelector('.poexd-result-mod-en')!, true);
    expect(
      findPageGuideElement(getPageGuideTarget('result-mod-highlight'), {
        page: document,
        sidebar: null,
      }),
    ).toBeNull();
    expect(
      findPageGuideElement(getPageGuideTarget('result-mod-en'), {
        page: document,
        sidebar: null,
      }),
    ).toBeNull();
  });

  it('prefers the demo tier trigger when multiple triggers exist', () => {
    document.body.innerHTML = `
      <div class="filter"><button class="poexd-tier-trigger" id="existing"></button></div>
      <div class="filter" data-poexd-page-guide-demo="true"><button class="poexd-tier-trigger" id="demo"></button></div>
    `;
    setVisible(document.getElementById('existing')!, true);
    setVisible(document.getElementById('demo')!, true);
    expect(
      findPageGuideElement(getPageGuideTarget('tier-trigger'), {
        page: document,
        sidebar: null,
      })?.id,
    ).toBe('demo');
  });

  it('points result-mod at the revealed quick-filter action buttons rather than the mod text', () => {
    document.body.innerHTML = `
      <div id="trade">
        <div class="results">
          <div class="row" data-id="r1">
            <div class="item-mod poexd-result-mod-host">
              <span data-field="stat.explicit.stat_1">mod 1</span>
              <span class="poexd-result-mod-actions" id="unrevealed-actions"></span>
            </div>
            <div class="item-mod poexd-result-mod-host poexd-filter-mod-highlight" data-poexd-guide-reveal>
              <span data-field="stat.explicit.stat_2">mod 2</span>
              <span class="poexd-result-mod-actions" id="revealed-actions"></span>
            </div>
          </div>
        </div>
      </div>
    `;
    document
      .querySelectorAll('[data-field], .poexd-result-mod-actions')
      .forEach((el) => setVisible(el, true));

    expect(
      findPageGuideElement(getPageGuideTarget('result-mod'), {
        page: document,
        sidebar: null,
      })?.id,
    ).toBe('revealed-actions');
  });

  it('points result-mod-ranges at .item-mod > .lc.l instead of quick-filter action buttons', () => {
    document.body.innerHTML = `
      <div id="trade">
        <div class="results">
          <div class="row" data-id="r1">
            <div class="item-mod poexd-result-mod-host" data-poexd-guide-reveal>
              <span data-field="stat.explicit.stat_1">+37 敏捷</span>
              <span class="lc l su" id="tier-and-range">S5<span class="d">&nbsp;[33—37]</span></span>
              <span class="poexd-result-mod-actions" id="revealed-actions"></span>
            </div>
          </div>
        </div>
      </div>
    `;
    document
      .querySelectorAll('[data-field], .lc.l, .poexd-result-mod-actions')
      .forEach((el) => setVisible(el, true));

    expect(
      findPageGuideElement(getPageGuideTarget('result-mod-ranges'), {
        page: document,
        sidebar: null,
      })?.id,
    ).toBe('tier-and-range');
  });

  it('points result-mod-hover-guide at a non-highlighted .item-mod row', () => {
    document.body.innerHTML = `
      <div id="trade">
        <div class="results">
          <div class="row" data-id="r1">
            <div class="item-mod poexd-filter-mod-highlight" id="highlighted-mod"></div>
            <div class="item-mod" id="plain-mod"></div>
          </div>
        </div>
      </div>
    `;
    document.querySelectorAll('.item-mod').forEach((el) => setVisible(el, true));

    expect(
      findPageGuideElement(getPageGuideTarget('result-mod-hover-guide'), {
        page: document,
        sidebar: null,
      })?.id,
    ).toBe('plain-mod');
  });

  it('points mock-result-mods at the whole mods container rather than a single highlighted row', () => {
    document.body.innerHTML = `
      <div id="trade">
        <div class="results" data-poexd-guide-mock>
          <div class="row">
            <div data-mock-mods id="mods-group">
              <div class="item-mod poexd-filter-mod-highlight" data-mock-mod="highlight" id="mod-1"></div>
              <div class="item-mod" data-mock-mod="hover" data-poexd-guide-reveal id="mod-2"></div>
            </div>
          </div>
        </div>
      </div>
    `;
    document.querySelectorAll('#mods-group, .item-mod').forEach((el) => setVisible(el, true));

    expect(
      findPageGuideElement(getPageGuideTarget('mock-result-mods'), {
        page: document,
        sidebar: null,
      })?.id,
    ).toBe('mods-group');
  });
});

describe('page guide tour', () => {
  it('only points at known targets', () => {
    for (const step of PAGE_GUIDE_TOUR_STEPS) {
      if (step.targetId) expect(PAGE_GUIDE_TARGETS).toHaveProperty(step.targetId);
    }
  });

  it('only leaves setup steps without a target', () => {
    const untargeted = PAGE_GUIDE_TOUR_STEPS.filter((step) => !step.targetId);
    expect(untargeted.every((step) => step.setup)).toBe(true);
  });

  it('starts with the language step so later steps use the chosen language', () => {
    expect(PAGE_GUIDE_TOUR_STEPS[0]?.setup).toBe('locale');
  });

  it('teaches result features on the mock row instead of waiting for real results', () => {
    const resultSteps = PAGE_GUIDE_TOUR_STEPS.filter((step) => step.demoFocus);
    expect(resultSteps.map((step) => step.demoFocus)).toEqual(['actions', 'mods', 'price']);
    expect(resultSteps.every((step) => step.targetId?.startsWith('mock-result-'))).toBe(true);
    expect(resultSteps.every((step) => step.setup === 'result-features')).toBe(true);
    expect(
      PAGE_GUIDE_TOUR_STEPS.some(
        (step) => step.targetId && getPageGuideTarget(step.targetId).needs === 'results',
      ),
    ).toBe(false);
  });
});

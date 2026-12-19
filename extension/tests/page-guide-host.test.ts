// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref, type App } from 'vue';
import PageGuideHost from '@/components/sidebar/page-guide/PageGuideHost.vue';
import PageGuideSetupControls from '@/components/sidebar/page-guide/PageGuideSetupControls.vue';
import SettingsRow from '@/components/sidebar/settings/SettingsRow.vue';
import PageGuideOfficialResult from '@/components/sidebar/page-guide/PageGuideOfficialResult.vue';
import {
  RESULT_FEATURE_KEYS,
  type ResultFeatureFlags,
} from '@/components/sidebar/page-guide/page-guide-setup';
import {
  createPageGuideSession,
  usePageGuide,
  type PageGuideHost as PageGuideHostSeam,
  type PageGuideSession,
} from '@/components/sidebar/page-guide/usePageGuide';
import { PAGE_GUIDE_TOUR_STEPS } from '@/components/sidebar/page-guide/page-guide-tour';
import { removeLeftActionsByClass } from '@/entrypoints/content/logic/result-left-actions';
import { removeAllResultEnhancementStyles } from '@/entrypoints/content/logic/result-enhancement-styles';
import { createResultTranslator } from '@/utils/market-result-translator';
import { resetI18nStateForTests, setActiveDisplayLocalePreference } from '@/utils/i18n';
import {
  DEFAULT_PREFERENCES,
  createInMemoryPreferencesStorage,
  createPreferencesModule,
  type Preferences,
} from '@/utils/preferences';

/** 非國際服主機上，條件步驟（市集漢化）不會出現 */
// 快捷篩選列預設開啟，所以只有市集漢化步驟預設不出現
const visibleStepCount = PAGE_GUIDE_TOUR_STEPS.filter(
  (step) => step.when !== 'market-translation-offer',
).length;

let app: App | null = null;
let container: HTMLElement;

function mountComponent(render: () => ReturnType<typeof h>) {
  container = document.createElement('div');
  document.body.appendChild(container);
  app = createApp({ render });
  app.mount(container);
}

async function flush() {
  for (let i = 0; i < 4; i += 1) {
    await Promise.resolve();
    await nextTick();
  }
}

async function createIsolatedSession(
  initialPreferences: Record<string, unknown> = {},
  hostOverrides: Partial<PageGuideHostSeam> = {},
): Promise<PageGuideSession> {
  const outcome = await createPreferencesModule(
    'poe2',
    createInMemoryPreferencesStorage(initialPreferences),
  );
  if (!outcome.ok) throw new Error('Failed to create in-memory preferences');
  return createPageGuideSession({
    preferences: outcome.value,
    getEnvironment: () => ({ hostname: 'pathofexile.tw', browserLocale: 'zh-TW' }),
    requestDemo: vi.fn(async () => false),
    wait: async () => {},
    scrollIntoView: vi.fn(),
    revealResults: vi.fn(),
    ...hostOverrides,
  });
}

beforeEach(() => {
  resetI18nStateForTests();
  setActiveDisplayLocalePreference('zh-TW');
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('PageGuideHost', () => {
  it('shows nothing while idle', async () => {
    const guide = await createIsolatedSession();
    mountComponent(() => h(PageGuideHost, { portalTarget: null, guide }));
    expect(document.querySelector('[data-page-guide-bubble]')).toBeNull();
  });

  it('renders the tour bubble with counter and moves through steps', async () => {
    const portal = document.createElement('div');
    document.body.appendChild(portal);
    const guide = await createIsolatedSession();
    mountComponent(() => h(PageGuideHost, { portalTarget: portal, guide }));

    await guide.startTour();
    await flush();

    const bubble = portal.querySelector('[data-page-guide-bubble]');
    expect(bubble?.textContent).toContain('PoeXD 初始設定');
    const shortcuts = portal.querySelector('[data-page-guide-shortcuts]');
    expect(shortcuts?.textContent).toContain('←');
    expect(shortcuts?.textContent).toContain('→');
    expect(portal.querySelector('[data-page-guide-counter]')?.textContent?.trim()).toBe(
      `1 / ${visibleStepCount}`,
    );
    expect(portal.querySelector('[data-page-guide-progress]')).not.toBeNull();
    expect(portal.querySelector('[data-page-guide-action="close"]')).not.toBeNull();
    expect(portal.querySelector('[data-page-guide-blocker]')).not.toBeNull();
    expect(portal.querySelector('[data-page-guide-action="previous"]')).toBeNull();

    (portal.querySelector('[data-page-guide-action="next"]') as HTMLElement).click();
    await flush();
    expect(portal.querySelector('[data-page-guide-counter]')?.textContent?.trim()).toBe(
      `2 / ${visibleStepCount}`,
    );

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flush();
    expect(portal.querySelector('[data-page-guide-bubble]')).toBeNull();
  });

  it('shows static vertical drag rails and callout beside the collapsed edge tab without cursor animation', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
    const portal = document.createElement('div');
    document.body.appendChild(portal);

    const expandBtn = document.createElement('button');
    expandBtn.dataset.sidebarAction = 'expand';
    expandBtn.dataset.edge = 'left';
    expandBtn.getBoundingClientRect = () =>
      ({
        top: 140,
        left: -44,
        width: 64,
        height: 34,
        right: 20,
        bottom: 174,
        x: -44,
        y: 140,
        toJSON: () => ({}),
      }) as DOMRect;
    document.body.appendChild(expandBtn);

    const guide = await createIsolatedSession();
    mountComponent(() => h(PageGuideHost, { portalTarget: portal, guide }));

    await guide.startTour();
    await flush();
    while (guide.state.stepId !== 'collapse') {
      await guide.nextStep();
    }
    await flush();
    await new Promise((r) => setTimeout(r, 30));
    await flush();

    expect(portal.querySelector('[data-page-guide-cursor]')).toBeNull();
    expect(portal.querySelector('[data-page-guide-ring]')).toBeNull();
    expect(portal.querySelector('[data-page-guide-spotlight]')).toBeNull();
    expect(container.querySelector('[data-page-guide-underlay-blocker]')).not.toBeNull();
    expect(portal.querySelector('[data-page-guide-collapse-track="upper"]')).not.toBeNull();
    expect(portal.querySelector('[data-page-guide-collapse-track="lower"]')).not.toBeNull();
    const callout = portal.querySelector<HTMLElement>('[data-page-guide-collapse-callout]');
    expect(callout).not.toBeNull();
    expect(callout?.textContent).toContain('移入滑出 · 點擊展開 · 上下拖曳');
    expect(callout?.style.left).toBe('92px');

    expandBtn.remove();
  });

  it('renders a hole-free underlay blocker in place on both appearance and collapse steps under single portal contract', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
    const portal = document.createElement('div');
    document.body.appendChild(portal);

    const expandBtn = document.createElement('button');
    expandBtn.dataset.sidebarAction = 'expand';
    expandBtn.dataset.edge = 'left';
    expandBtn.getBoundingClientRect = () =>
      ({
        top: 140,
        left: -44,
        width: 64,
        height: 34,
        right: 20,
        bottom: 174,
        x: -44,
        y: 140,
        toJSON: () => ({}),
      }) as DOMRect;
    document.body.appendChild(expandBtn);

    const guide = await createIsolatedSession();
    mountComponent(() => h(PageGuideHost, { portalTarget: portal, guide }));

    const advanceTo = async (targetStepId: string) => {
      while (guide.state.stepId !== targetStepId) {
        await guide.nextStep();
      }
    };

    await guide.startTour();
    await flush();
    // 第 1 步（locale）不是互動步驟，不掛底層遮罩
    expect(container.querySelector('[data-page-guide-underlay-blocker]')).toBeNull();

    // 第 3 步（appearance）：就地掛整面無挖洞黑幕，portal 不再畫亮窗或全頁遮罩
    await advanceTo('appearance');
    await flush();
    await new Promise((r) => setTimeout(r, 30));
    await flush();
    const appearanceUnderlay = container.querySelector<HTMLElement>(
      '[data-page-guide-underlay-blocker]',
    );
    expect(appearanceUnderlay).not.toBeNull();
    expect(appearanceUnderlay?.getAttribute('style')).toBeNull();
    expect(portal.querySelector('[data-page-guide-blocker]')).toBeNull();
    expect(portal.querySelector('[data-page-guide-spotlight]')).toBeNull();

    // 第 5 步（collapse）：同樣掛整面無挖洞黑幕並顯示靜態軌道標註
    await advanceTo('collapse');
    await flush();
    await new Promise((r) => setTimeout(r, 30));
    await flush();
    expect(container.querySelector('[data-page-guide-underlay-blocker]')).not.toBeNull();
    expect(portal.querySelector('[data-page-guide-blocker]')).toBeNull();
    expect(portal.querySelector('[data-page-guide-spotlight]')).toBeNull();
    expect(portal.querySelector('[data-page-guide-collapse-callout]')).not.toBeNull();

    // 下一步（page-layout）開放操作官方頁，應卸除底層遮罩且不掛任何阻擋層
    await guide.nextStep();
    await flush();
    expect(container.querySelector('[data-page-guide-underlay-blocker]')).toBeNull();
    expect(portal.querySelector('[data-page-guide-blocker]')).toBeNull();

    expandBtn.remove();
  });

  it('keeps the official page interactive while showing a non-blocking tour frame and emphasized bubble on the page-layout step', async () => {
    const portal = document.createElement('div');
    document.body.appendChild(portal);

    const guide = await createIsolatedSession();
    mountComponent(() => h(PageGuideHost, { portalTarget: portal, guide }));

    await guide.startTour();
    await flush();
    expect(portal.querySelector('[data-page-guide-page-frame]')).toBeNull();

    while (guide.state.stepId !== 'page-layout') {
      await guide.nextStep();
    }
    await flush();
    await new Promise((r) => setTimeout(r, 30));
    await flush();

    expect(portal.querySelector('[data-page-guide-blocker]')).toBeNull();
    expect(container.querySelector('[data-page-guide-underlay-blocker]')).toBeNull();
    expect(portal.querySelector('[data-page-guide-ring]')).toBeNull();
    expect(portal.querySelector('[data-page-guide-spotlight]')).toBeNull();

    const pageFrame = portal.querySelector<HTMLElement>('[data-page-guide-page-frame]');
    expect(pageFrame).not.toBeNull();
    expect(pageFrame?.classList.contains('pointer-events-none')).toBe(true);

    const bubble = portal.querySelector<HTMLElement>('[data-page-guide-bubble]');
    expect(bubble?.getAttribute('data-interactive-page')).toBe('true');
    expect(portal.querySelector('[data-setup-kind="page-layout"]')).not.toBeNull();

    // 離開 page-layout 後應移除全視窗導覽外框與強調狀態
    await guide.nextStep();
    await flush();
    expect(portal.querySelector('[data-page-guide-page-frame]')).toBeNull();
    expect(
      portal.querySelector('[data-page-guide-bubble]')?.getAttribute('data-interactive-page'),
    ).toBeNull();
  });

  it('does not stop the tour on Escape when a select dropdown is open', async () => {
    const portal = document.createElement('div');
    document.body.appendChild(portal);
    const guide = await createIsolatedSession();
    mountComponent(() => h(PageGuideHost, { portalTarget: portal, guide }));

    await guide.startTour();
    await flush();

    const openSelect = document.createElement('div');
    openSelect.setAttribute('data-slot', 'select-content');
    openSelect.setAttribute('data-state', 'open');
    portal.appendChild(openSelect);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flush();
    expect(portal.querySelector('[data-page-guide-bubble]')).not.toBeNull();

    openSelect.remove();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flush();
    expect(portal.querySelector('[data-page-guide-bubble]')).toBeNull();
  });

  it('skips the tour from the first step', async () => {
    const portal = document.createElement('div');
    document.body.appendChild(portal);
    const guide = await createIsolatedSession();
    mountComponent(() => h(PageGuideHost, { portalTarget: portal, guide }));

    await guide.startTour();
    await flush();
    (portal.querySelector('[data-page-guide-action="skip"]') as HTMLElement).click();
    await flush();
    expect(guide.state.mode).toBe('idle');
  });

  it('does not hijack ArrowLeft/ArrowRight when an input control is focused', async () => {
    const portal = document.createElement('div');
    document.body.appendChild(portal);
    const guide = await createIsolatedSession();
    mountComponent(() => h(PageGuideHost, { portalTarget: portal, guide }));

    await guide.startTour();
    await flush();

    const range = document.createElement('input');
    range.type = 'range';
    portal.appendChild(range);
    range.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await flush();
    expect(portal.querySelector('[data-page-guide-counter]')?.textContent?.trim()).toBe(
      `1 / ${visibleStepCount}`,
    );

    range.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush();
    expect(guide.state.mode).toBe('idle');
  });

  it('shows the reload CTA on the last step when market translation changed and delegates reload to the host', async () => {
    const portal = document.createElement('div');
    document.body.appendChild(portal);
    const reload = vi.fn();
    const baseline: Readonly<Preferences> = Object.freeze({
      ...DEFAULT_PREFERENCES,
      displayLocale: 'zh-TW',
      marketTranslation: false,
    });
    const guide = await createIsolatedSession(
      { displayLocale: 'zh-TW', marketTranslation: false },
      {
        getEnvironment: () => ({ hostname: 'www.pathofexile.com', browserLocale: 'zh-TW' }),
        getPageLoadPreferences: () => baseline,
        reload,
      },
    );
    mountComponent(() => h(PageGuideHost, { portalTarget: portal, guide }));

    await guide.startTour();
    await guide.setMarketTranslation(true);
    while (guide.stepNumber.value < guide.stepCount.value) {
      await guide.nextStep();
    }
    await flush();

    const reloadBanner = portal.querySelector('[data-page-guide-reload]');
    expect(reloadBanner).not.toBeNull();
    (portal.querySelector('[data-page-guide-action="reload"]') as HTMLElement).click();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('opens and closes non-blocking official result preview via isolated PageGuideSession', async () => {
    const portal = document.createElement('div');
    document.body.appendChild(portal);
    const guide = await createIsolatedSession({
      resultModHighlightStyle: 'subtle',
      resultModHighlightColor: 'emerald',
    });

    mountComponent(() => h(PageGuideHost, { portalTarget: portal, guide }));
    await flush();

    guide.openResultPreview('mods');
    await flush();

    expect(guide.state.mode).toBe('preview');
    expect(portal.querySelector('[data-page-guide-blocker]')).toBeNull();
    const frame = document.querySelector<HTMLElement>('[data-page-guide-mock-frame]');
    expect(frame).not.toBeNull();
    expect(frame?.getAttribute('data-poexd-mod-highlight-style')).toBe('subtle');
    expect(frame?.getAttribute('data-poexd-mod-highlight-color')).toBe('emerald');

    guide.closeResultPreview();
    await flush();

    expect(guide.state.mode).toBe('idle');
    expect(document.querySelector('[data-page-guide-mock-frame]')).toBeNull();
    portal.remove();
  });
});

describe('SettingsRow guide button', () => {
  it('appears inside the opened details and points at the target', async () => {
    const pointAt = vi.spyOn(usePageGuide(), 'pointAt').mockResolvedValue();
    mountComponent(() =>
      h(SettingsRow, { label: '價格換算', details: '說明', guideTarget: 'result-price' }),
    );
    const button = container.querySelector<HTMLElement>('[data-settings-guide]')!;
    expect(button.style.display).toBe('none');

    container.querySelector<HTMLElement>('[data-settings-details-toggle]')!.click();
    await nextTick();
    expect(button.style.display).toBe('');
    expect(button.textContent).toContain('在頁面上指出');

    button.click();
    expect(pointAt).toHaveBeenCalledWith('result-price', '價格換算');
  });

  it('is absent without a guide target', () => {
    mountComponent(() => h(SettingsRow, { label: '主題', details: '說明' }));
    expect(container.querySelector('[data-settings-guide]')).toBeNull();
  });
});

describe('PageGuideOfficialResult', () => {
  const allOn = Object.fromEntries(RESULT_FEATURE_KEYS.map((key) => [key, true])) as Record<
    keyof ResultFeatureFlags,
    boolean
  >;

  it('renders an official-style row inside #trade that enhancers ignore', async () => {
    const trade = document.createElement('div');
    trade.id = 'trade';
    document.body.appendChild(trade);
    mountComponent(() => h(PageGuideOfficialResult, { features: allOn }));
    await flush();

    const mock = trade.querySelector<HTMLElement>('[data-poexd-guide-mock]');
    expect(mock).not.toBeNull();
    expect(mock!.classList.contains('results')).toBe(true);
    expect(mock!.matches('.results:not([data-poexd-guide-mock])')).toBe(false);
    expect(mock!.querySelector('.poexd-pob-copy-btn')).not.toBeNull();
    expect(mock!.querySelector('.poexd-pin-btn')).not.toBeNull();
    expect(mock!.querySelector('.poexd-result-link-btn')).not.toBeNull();
    expect(mock!.querySelector('.poexd-filter-mod-highlight')).not.toBeNull();
    expect(mock!.querySelectorAll('.poexd-result-mod-actions').length).toBe(3);
    expect(mock!.querySelector('.poexd-price-comparison')).not.toBeNull();
  });

  it('follows the feature switches', async () => {
    const features = ref<Record<keyof ResultFeatureFlags, boolean>>({ ...allOn });
    mountComponent(() => h(PageGuideOfficialResult, { features: features.value }));
    await flush();

    features.value = {
      ...allOn,
      enableResultPobCopy: false,
      enableResultModHighlight: false,
      enableResultModQuickFilter: false,
      enablePriceComparison: false,
    };
    await flush();

    const mock = document.querySelector<HTMLElement>('[data-poexd-guide-mock]')!;
    expect(mock.getAttribute('data-poexd-result-mod-ranges')).toBe('on');
    expect(mock.querySelector('.poexd-pob-copy-btn')).toBeNull();
    expect(mock.querySelector('.poexd-filter-mod-highlight')).toBeNull();
    expect(mock.querySelector('.poexd-result-mod-actions')).toBeNull();
    expect(mock.querySelector('.poexd-result-mod-host')).toBeNull();
    expect(mock.querySelector('.poexd-price-comparison')).toBeNull();
    expect(mock.querySelector('.poexd-pin-btn')).not.toBeNull();

    features.value = {
      ...features.value,
      enableResultModRanges: false,
    };
    await flush();
    expect(mock.getAttribute('data-poexd-result-mod-ranges')).toBeNull();
  });

  it('rebuilds the row when a feature comes back after a cleanup removed its nodes', async () => {
    const features = ref<Record<keyof ResultFeatureFlags, boolean>>({ ...allOn });
    mountComponent(() => h(PageGuideOfficialResult, { features: features.value }));
    await flush();

    // 全部關掉後，結果強化的清理會掃整頁移除空的按鈕容器與快篩按鈕
    features.value = {
      ...allOn,
      sidebarModulePinnedItems: false,
      enableResultPobCopy: false,
      enableResultExternalLinks: false,
      enableResultModQuickFilter: false,
    };
    await flush();
    document
      .querySelectorAll('.poexd-left-actions, .poexd-result-mod-actions')
      .forEach((el) => el.remove());

    features.value = { ...allOn };
    await flush();
    const mock = document.querySelector<HTMLElement>('[data-poexd-guide-mock]')!;
    expect(mock.querySelector('.poexd-left-actions .poexd-pob-copy-btn')).not.toBeNull();
    expect(mock.querySelectorAll('.poexd-result-mod-actions').length).toBe(3);
  });

  it('keeps mock nodes, styles, and text untouched when enhancers clean up or translator runs', async () => {
    mountComponent(() => h(PageGuideOfficialResult, { features: allOn }));
    await flush();

    removeLeftActionsByClass('poexd-pob-copy-btn');
    removeAllResultEnhancementStyles();

    const mock = document.querySelector<HTMLElement>('[data-poexd-guide-mock]')!;
    expect(mock.querySelector('.poexd-pob-copy-btn')).not.toBeNull();
    expect(mock.querySelector('.poexd-filter-mod-highlight')).not.toBeNull();
    expect(document.getElementById('poexd-result-left-actions-style')).not.toBeNull();
    expect(document.getElementById('poexd-filter-mod-highlight-style')).not.toBeNull();

    const translator = createResultTranslator({
      modLines: {},
      items: {},
      labels: { DB: '資料庫' },
    });
    translator.translate(document);
    expect(mock.querySelector('.poexd-result-link-btn')?.textContent?.trim()).toBe('DB');
  });

  it('renders English mod subtitles in the mock row when resultBilingual is enabled', async () => {
    mountComponent(() => h(PageGuideOfficialResult, { features: allOn, resultBilingual: true }));
    await flush();

    const mock = document.querySelector<HTMLElement>('[data-poexd-guide-mock]')!;
    const subtitles = mock.querySelectorAll('.poexd-result-mod-en');
    expect(subtitles).toHaveLength(3);
    expect(subtitles[0]?.textContent).toBe('Adds 20 to 31 Cold Damage');
  });

  it('matches official default vs compact layouts without 2x width overflow and reacts to layout changes', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    const trade = document.createElement('div');
    trade.id = 'trade';
    trade.getBoundingClientRect = () =>
      ({ left: 400, top: 0, width: 1000, height: 800, right: 1400, bottom: 800 }) as DOMRect;
    const realResults = document.createElement('div');
    realResults.className = 'results';
    trade.appendChild(realResults);
    document.body.appendChild(trade);

    mountComponent(() => h(PageGuideOfficialResult, { features: allOn }));
    await flush();

    const frame = trade.querySelector<HTMLElement>('[data-page-guide-mock-frame]')!;
    const mock = trade.querySelector<HTMLElement>('[data-poexd-guide-mock]')!;
    expect(mock.classList.contains('compact')).toBe(false);
    expect(mock.classList.contains('two')).toBe(false);
    expect(mock.style.width).toBe('100%');
    expect(frame.style.width).toBe('840px');
    expect(frame.style.overflow).toBe('clip');

    realResults.className = 'results compact';
    await flush();
    expect(mock.classList.contains('compact')).toBe(true);
    expect(mock.classList.contains('two')).toBe(false);
    expect(mock.style.width).toBe('100%');
    expect(frame.style.width).toBe('620px');

    realResults.className = 'results compact two';
    await flush();
    expect(mock.classList.contains('compact')).toBe(true);
    expect(mock.classList.contains('two')).toBe(false);
    expect(frame.style.width).toBe('620px');

    realResults.className = 'results';
    await flush();
    expect(mock.classList.contains('compact')).toBe(false);
    expect(frame.style.width).toBe('840px');
  });

  it('stays clear of the left and right sidebar in default layout when #trade is narrower than 840px', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1250 });
    const trade = document.createElement('div');
    trade.id = 'trade';
    trade.getBoundingClientRect = () =>
      ({ left: 476, top: 75, width: 754, height: 500, right: 1230, bottom: 575 }) as DOMRect;
    const realResults = document.createElement('div');
    realResults.className = 'results nosort';
    trade.appendChild(realResults);
    document.body.appendChild(trade);

    document.documentElement.style.setProperty('--poexd-toast-inset-left', '471px');
    document.documentElement.style.setProperty('--poexd-toast-inset-right', '0px');

    // 側邊欄透過 #poexd-layout-style 換邊且未觸發 window resize 時，也會即時重算位置
    const layoutStyle = document.createElement('style');
    layoutStyle.id = 'poexd-layout-style';
    document.head.appendChild(layoutStyle);

    mountComponent(() => h(PageGuideOfficialResult, { features: allOn }));
    await flush();

    const frame = trade.querySelector<HTMLElement>('[data-page-guide-mock-frame]')!;
    const mock = trade.querySelector<HTMLElement>('[data-poexd-guide-mock]')!;
    const left = Number.parseFloat(frame.style.left);
    const width = Number.parseFloat(frame.style.width);
    expect(left).toBeGreaterThanOrEqual(476);
    expect(left + width).toBeLessThanOrEqual(1230);
    expect(width).toBe(722);
    expect(mock.classList.contains('compact')).toBe(false);

    // 側邊欄切換到右側且可用寬度低於三欄門檻時，僅更新 #poexd-layout-style 即應重算並退回精簡版面
    trade.getBoundingClientRect = () =>
      ({ left: 20, top: 75, width: 640, height: 500, right: 660, bottom: 575 }) as DOMRect;
    document.documentElement.style.setProperty('--poexd-toast-inset-left', '0px');
    document.documentElement.style.setProperty('--poexd-toast-inset-right', '580px');
    layoutStyle.textContent =
      ':root { --poexd-toast-inset-left: 0px; --poexd-toast-inset-right: 580px; }';
    await flush();

    const rightModeLeft = Number.parseFloat(frame.style.left);
    const rightModeWidth = Number.parseFloat(frame.style.width);
    expect(rightModeLeft).toBeGreaterThanOrEqual(20);
    expect(rightModeLeft + rightModeWidth).toBeLessThanOrEqual(660);
    expect(mock.classList.contains('compact')).toBe(true);

    layoutStyle.remove();
    document.documentElement.style.removeProperty('--poexd-toast-inset-left');
    document.documentElement.style.removeProperty('--poexd-toast-inset-right');
  });
});

describe('PageGuideSetupControls via isolated PageGuideSession', () => {
  it('shows bilingual toggles when enabled and updates the live preview', async () => {
    const guide = await createIsolatedSession({
      displayLocale: 'zh-TW',
      marketTranslation: false,
      marketTranslationBilingual: true,
      marketTranslationResultBilingual: false,
    });

    mountComponent(() => h(PageGuideSetupControls, { kind: 'market-translation', guide }));
    await flush();

    expect(container.querySelector('[data-setup-group="market-translation-bilingual"]')).toBeNull();
    const preview = () =>
      container.querySelector('[data-setup-preview="market-translation"]')?.textContent ?? '';
    expect(preview()).toContain('+# to maximum Life');
    expect(preview()).toContain('Adds 20 to 31 Cold Damage');
    expect(container.querySelector('[data-setup-preview-min]')?.textContent?.trim()).toBe('min');
    expect(container.querySelector('[data-setup-preview-max]')?.textContent?.trim()).toBe('max');

    await guide.setMarketTranslation(true);
    await flush();
    expect(
      container.querySelector('[data-setup-group="market-translation-bilingual"]'),
    ).not.toBeNull();
    expect(preview()).toContain('+# 最大生命 (+# to maximum Life)');
    expect(container.querySelector('[data-setup-preview-min]')?.textContent?.trim()).toBe('最小');
    expect(container.querySelector('[data-setup-preview-max]')?.textContent?.trim()).toBe('最大');
    expect(container.querySelector('[data-setup-preview-en]')).toBeNull();

    await guide.setMarketTranslationResultBilingual(true);
    await flush();
    expect(container.querySelector('[data-setup-preview-en]')?.textContent?.trim()).toBe(
      'Adds 20 to 31 Cold Damage',
    );
    expect(preview()).toContain('附加 20 至 31 冰冷傷害');

    await guide.setDisplayLocale('zh-CN');
    await flush();
    expect(preview()).toContain('附加 20 至 31 冰霜伤害');
  });

  it('toggles compact density in the appearance step without official-page controls', async () => {
    const guide = await createIsolatedSession({
      densityScale: 1,
      enablePureBackground: false,
    });

    mountComponent(() => h(PageGuideSetupControls, { kind: 'appearance', guide }));
    await flush();

    const compactToggle = container.querySelector<HTMLElement>(
      '[data-setup-action="compact-density"]',
    );
    expect(compactToggle).not.toBeNull();
    expect(compactToggle?.getAttribute('aria-checked')).toBe('false');

    compactToggle?.click();
    await flush();
    expect(guide.setup.compactDensity).toBe(true);
    expect(compactToggle?.getAttribute('aria-checked')).toBe('true');

    // 官方頁面的背景開關已集中至 page-layout 步驟
    expect(container.querySelector('[data-setup-action="pure-background"]')).toBeNull();
  });

  it('toggles two-column layout, auto-hide header, and pure background in the page-layout setup step with narrow hint', async () => {
    const guide = await createIsolatedSession({
      enableTwoColumnLayout: false,
      enableAutoHideOfficialHeader: false,
      enablePureBackground: false,
    });

    mountComponent(() => h(PageGuideSetupControls, { kind: 'page-layout', guide }));
    await flush();

    const twoColToggle = container.querySelector<HTMLElement>(
      '[data-setup-action="two-column-layout"]',
    );
    const hideHeaderToggle = container.querySelector<HTMLElement>(
      '[data-setup-action="auto-hide-official-header"]',
    );
    const pureBgToggle = container.querySelector<HTMLElement>(
      '[data-setup-action="pure-background"]',
    );
    expect(twoColToggle?.getAttribute('aria-checked')).toBe('false');
    expect(hideHeaderToggle?.getAttribute('aria-checked')).toBe('false');
    expect(pureBgToggle?.getAttribute('aria-checked')).toBe('false');
    expect(container.querySelector('[data-setup-hint="two-column-narrow"]')).toBeNull();

    twoColToggle?.click();
    hideHeaderToggle?.click();
    pureBgToggle?.click();
    await flush();

    expect(guide.setup.enableTwoColumnLayout).toBe(true);
    expect(guide.setup.enableAutoHideOfficialHeader).toBe(true);
    expect(guide.setup.enablePureBackground).toBe(true);
    expect(twoColToggle?.getAttribute('aria-checked')).toBe('true');
    expect(hideHeaderToggle?.getAttribute('aria-checked')).toBe('true');
    expect(pureBgToggle?.getAttribute('aria-checked')).toBe('true');

    // 窄視窗回退旗標出現時，在雙欄開關下方顯示即時提示
    try {
      document.documentElement.setAttribute('data-poexd-two-column-narrow', 'true');
      await flush();
      expect(container.querySelector('[data-setup-hint="two-column-narrow"]')).not.toBeNull();

      document.documentElement.removeAttribute('data-poexd-two-column-narrow');
      await flush();
      expect(container.querySelector('[data-setup-hint="two-column-narrow"]')).toBeNull();
    } finally {
      document.documentElement.removeAttribute('data-poexd-two-column-narrow');
    }
  });

  it('lets the mods step customize highlight style and color and reflects them on the mock result frame', async () => {
    const guide = await createIsolatedSession({
      resultModHighlightStyle: 'glow',
      resultModHighlightColor: 'indigo',
    });

    mountComponent(() =>
      h('div', [
        h(PageGuideSetupControls, {
          kind: 'result-features',
          focus: 'mods',
          guide,
        }),
        h(PageGuideOfficialResult, {
          features: guide.setup.resultFeatures,
          highlightStyle: guide.setup.resultModHighlightStyle,
          highlightColor: guide.setup.resultModHighlightColor,
        }),
      ]),
    );
    await flush();

    const frame = document.querySelector<HTMLElement>('[data-page-guide-mock-frame]');
    expect(frame?.getAttribute('data-poexd-mod-highlight-style')).toBe('glow');
    expect(frame?.getAttribute('data-poexd-mod-highlight-color')).toBe('indigo');

    container.querySelector<HTMLButtonElement>('[data-setup-highlight-style="bar"]')?.click();
    container.querySelector<HTMLButtonElement>('[data-setup-highlight-color="gold"]')?.click();
    await flush();

    expect(guide.setup.resultModHighlightStyle).toBe('bar');
    expect(guide.setup.resultModHighlightColor).toBe('gold');
    expect(frame?.getAttribute('data-poexd-mod-highlight-style')).toBe('bar');
    expect(frame?.getAttribute('data-poexd-mod-highlight-color')).toBe('gold');
  });
});

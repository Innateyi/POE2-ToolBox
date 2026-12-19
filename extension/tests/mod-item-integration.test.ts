// @vitest-environment happy-dom
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick } from 'vue';
import { ConfigProvider } from 'reka-ui';
import FilterPane from '@/components/sidebar/FilterPane.vue';
import { createUiRuntimeTokenValues } from '@/lib/tokens';
import { mockModsData } from './helpers/mock-mods-data';

describe('FilterPane + ModItem Integration Contracts', () => {
  let host: HTMLElement;
  let shadowRoot: ShadowRoot;
  let appRoot: HTMLElement;
  let portalRoot: HTMLElement;
  let app: ReturnType<typeof createApp>;

  // Mock chrome runtime & fetch for FilterPane
  (globalThis as any).chrome = {
    runtime: {
      getURL: vi.fn((path: string) => path),
    },
    storage: {
      local: {
        get: vi.fn(async () => ({})),
        set: vi.fn(async () => {}),
      },
      onChanged: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
    },
  };

  const sampleModsData = {
    mod_life: [
      {
        id: 'stat_life_1',
        officialId: 'explicit.stat_life_1',
        displayKey: '最大生命',
        displayTemplate: '+# 最大生命',
        level: '1',
        generation_type: '1',
        affinities: ['normal'],
        types: ['body-armour'],
      },
      {
        id: 'stat_life_2',
        officialId: 'explicit.stat_life_2',
        displayKey: '最大生命 (T2)',
        displayTemplate: '+# 最大生命',
        level: '2',
        generation_type: '1',
        affinities: ['normal'],
        types: ['body-armour'],
      },
    ],
  };

  beforeEach(() => {
    global.fetch = vi.fn().mockImplementation(async () => ({
      ok: true,
      json: async () => sampleModsData,
    }));
    mockModsData(sampleModsData);
  });

  afterEach(() => {
    if (app) app.unmount();
    if (host && host.parentNode) host.parentNode.removeChild(host);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const mountFilterPane = async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    shadowRoot = host.attachShadow({ mode: 'open' });

    appRoot = document.createElement('div');
    appRoot.id = 'poexd-app-root';
    portalRoot = document.createElement('div');
    portalRoot.id = 'poexd-portal-root';
    shadowRoot.appendChild(appRoot);
    shadowRoot.appendChild(portalRoot);

    const Wrapper = defineComponent({
      setup() {
        return () =>
          h(ConfigProvider, { teleportTo: portalRoot, scrollBody: false }, () => [
            h(FilterPane, { isOpen: true }),
          ]);
      },
    });

    app = createApp(Wrapper);
    app.mount(appRoot);
    await nextTick();
    await new Promise((r) => setTimeout(r, 70));
    await nextTick();
  };

  it('L. links ModItem main Checkbox click to FilterPane selection state (0 -> 1 -> 0)', async () => {
    await mountFilterPane();

    const confirmBtn = appRoot.querySelector(
      '[data-filter-action="confirm-selected"]',
    ) as HTMLButtonElement;
    expect(confirmBtn.textContent).toContain('(0 筆)');

    const modCheckbox = appRoot.querySelector(
      '.mod-row [data-slot="checkbox"]',
    ) as HTMLButtonElement;
    expect(modCheckbox).toBeTruthy();

    // Select mod
    modCheckbox.click();
    await nextTick();

    expect(confirmBtn.textContent).toContain('(1 筆)');
    expect(modCheckbox.getAttribute('data-state')).toBe('checked');

    // Deselect mod
    modCheckbox.click();
    await nextTick();

    expect(confirmBtn.textContent).toContain('(0 筆)');
    expect(modCheckbox.getAttribute('data-state')).toBe('unchecked');
  });

  it('M. links Tier Checkbox click in expanded ModItem to FilterPane selection', async () => {
    await mountFilterPane();

    const confirmBtn = appRoot.querySelector(
      '[data-filter-action="confirm-selected"]',
    ) as HTMLButtonElement;
    expect(confirmBtn.textContent).toContain('(0 筆)');

    // Expand mod
    const nameSection = appRoot.querySelector('[data-mod-action="toggle-expand"]') as HTMLElement;
    nameSection.click();
    await nextTick();

    // Find first tier checkbox
    const tierCheckboxes = appRoot.querySelectorAll('.tier-row [data-slot="checkbox"]');
    expect(tierCheckboxes.length).toBeGreaterThan(0);

    const firstTierCheckbox = tierCheckboxes[0] as HTMLButtonElement;
    firstTierCheckbox.click();
    await nextTick();

    expect(confirmBtn.textContent).toContain('(1 筆)');
  });
});

describe('ModItem Scale & Density Integration Contracts', () => {
  it('verifies Scale 1.2 and Density 0.8 / 1.2 layout token decoupling for ModItem', () => {
    // 1. Scale 1.2 (default density)：幾何四捨五入到整數 px，字級取到 0.5px
    const tScale12 = createUiRuntimeTokenValues({ scale: 1.2, density: 1.0 });
    expect(tScale12['--control-height-sm']).toBe('34px'); // 28 * 1.2 = 33.6
    expect(tScale12['--checkbox-size']).toBe('22px'); // 18 * 1.2 = 21.6
    expect(tScale12['--checkbox-indicator-size']).toBe('14px'); // 12 * 1.2 = 14.4
    expect(tScale12['--pxd-mod-tier-level-width']).toBe('46px'); // 38 * 1.2 = 45.6
    expect(tScale12['--pxd-font-micro']).toBe('13px'); // 11 * 1.2 = 13.2
    expect(tScale12['--pxd-font-caption']).toBe('14.5px'); // 12 * 1.2 = 14.4
    expect(tScale12['--pxd-font-secondary']).toBe('15.5px'); // 13 * 1.2 = 15.6
    expect(tScale12['--pxd-font-body']).toBe('17px'); // 14 * 1.2 = 16.8

    // 2. Compact / comfortable
    const tCompact = createUiRuntimeTokenValues({ scale: 1.2, density: 0.8 });
    const tComfortable = createUiRuntimeTokenValues({ scale: 1.2, density: 1.2 });

    // 控制項高度由密度表決定：緊湊 sm 26px * 1.2 = 31.2 -> 31px；寬鬆沿用標準高度
    expect(tCompact['--control-height-sm']).toBe('31px');
    expect(tComfortable['--control-height-sm']).toBe('34px');

    // Checkbox、階級欄寬、字級與密度無關
    for (const tokens of [tCompact, tComfortable]) {
      expect(tokens['--checkbox-size']).toBe('22px');
      expect(tokens['--checkbox-indicator-size']).toBe('14px');
      expect(tokens['--pxd-mod-tier-level-width']).toBe('46px');
      expect(tokens['--pxd-font-micro']).toBe('13px');
      expect(tokens['--pxd-font-caption']).toBe('14.5px');
      expect(tokens['--pxd-font-secondary']).toBe('15.5px');
      expect(tokens['--pxd-font-body']).toBe('17px');
    }

    // 留白依密度查表後乘 Scale：緊湊 xs 2 / sm 4 / lg 8，寬鬆 xs 6 / sm 8 / lg 16
    expect(tCompact['--pxd-space-xs']).toBe('2px'); // 2 * 1.2 = 2.4
    expect(tComfortable['--pxd-space-xs']).toBe('7px'); // 6 * 1.2 = 7.2
    expect(tCompact['--pxd-space-sm']).toBe('5px'); // 4 * 1.2 = 4.8
    expect(tComfortable['--pxd-space-sm']).toBe('10px'); // 8 * 1.2 = 9.6
    expect(tCompact['--pxd-space-lg']).toBe('10px'); // 8 * 1.2 = 9.6
    expect(tComfortable['--pxd-space-lg']).toBe('19px'); // 16 * 1.2 = 19.2
  });
});

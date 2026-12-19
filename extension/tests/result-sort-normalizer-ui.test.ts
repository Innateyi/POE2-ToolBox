// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ResultOrderingCoordinator } from '@/entrypoints/content/logic/result-ordering-coordinator';
import type { PersistedRuneSelection } from '@/utils/poe2-item-normalizer';
import { createRuneOverrideRuntime, type RuneOverrideRuntime } from '@/utils/rune-override-runtime';
import { createFakeRuneOverrideHost } from '@/utils/rune-override-runtime/fake-host';
import { removeResultHoverCard } from '@/entrypoints/content/logic/result-hover-card';
import { SORT_CONTROLS_CSS } from '@/entrypoints/content/logic/result-sort-styles';
import { SORT_BANNER_CLASS } from '@/entrypoints/content/logic/result-sort-styles';
import { dispatchPoeEvent } from '@/utils/event-contracts';
import { setActiveDisplayLocale } from '@/utils/i18n';
import { TradeResultCache } from '@/utils/trade-result-cache';
import type { ResultFetchBatch } from '@/entrypoints/content/logic/result-enhancement-host-port';

function makeTwoHandWeapon(id: string, dps: number, aps = 1.5, sockets = 0) {
  return {
    id,
    item: {
      realm: 'poe2',
      baseType: 'Expert Dualstring Bow',
      typeLine: 'Expert Dualstring Bow',
      sockets: Array.from({ length: sockets }, () => ({ group: 0, type: 'rune' })),
      properties: [{ name: 'Attacks per Second', type: 13, values: [[String(aps), 0]] }],
      explicitMods: [],
      runeMods: [],
      extended: { dps, pdps: dps, edps: 0 },
    },
    listing: { price: { amount: 10, currency: 'exalted' } },
  };
}

function makeBodyArmour(id: string, armour: number, sockets = 0) {
  return {
    id,
    item: {
      realm: 'poe2',
      baseType: 'Expert Vaal Cuirass',
      typeLine: 'Expert Vaal Cuirass',
      sockets: Array.from({ length: sockets }, () => ({ group: 0, type: 'rune' })),
      properties: [{ name: 'Armour', type: 16, values: [[String(armour), 1]] }],
      explicitMods: [],
      runeMods: [],
      extended: { ar: armour },
    },
    listing: { price: { amount: 5, currency: 'exalted' } },
  };
}

function mountPoe2TradeDom(rowsHtml: string): {
  results: HTMLElement;
  rowTotal: HTMLElement;
  resultSet: HTMLElement;
} {
  document.body.innerHTML = `
    <div id="trade">
      <div class="results compact two">
        <div class="row row-total">
          <h3>顯示 2 筆結果</h3>
          <button class="layout-btn"></button>
        </div>
        <div class="resultset">${rowsHtml}</div>
      </div>
    </div>
  `;
  return {
    results: document.querySelector<HTMLElement>('#trade .results')!,
    rowTotal: document.querySelector<HTMLElement>('.row.row-total')!,
    resultSet: document.querySelector<HTMLElement>('.resultset')!,
  };
}

function makeRowHtml(id: string, additionalHtml: string): string {
  return `
    <div class="row" data-id="${id}">
      <div class="left"><div class="iconContainer"></div></div>
      <div class="middle">
        <div class="itemPopupAdditional">${additionalHtml}</div>
        <div class="s" data-field="stat.explicit.stat_1">Mod</div>
      </div>
    </div>
  `;
}

function createMemoryStorage(initial: PersistedRuneSelection | null = null) {
  const host = createFakeRuneOverrideHost({ stored: initial });
  return {
    get saved() {
      return host.state.saved;
    },
    get current() {
      return host.state.stored as PersistedRuneSelection | null;
    },
    runtime: createRuneOverrideRuntime({ version: 'poe2', host }),
  };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('PoE 2 符文覆寫工具列、高階點傷符文、記憶選擇與排序中橫條', () => {
  let coordinator: ResultOrderingCoordinator | undefined;

  beforeEach(() => {
    setActiveDisplayLocale('zh-TW');
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  afterEach(() => {
    coordinator?.cleanup();
    coordinator = undefined;
    vi.restoreAllMocks();
  });

  function setupCoordinator(runtime: RuneOverrideRuntime = createMemoryStorage().runtime) {
    const cache = new TradeResultCache();
    const priceSource = {
      isPriceAvailable: () => true,
      getPrimaryPrice: (id: string) => (id === 'w-low' ? 20 : 10),
    };
    const created = new ResultOrderingCoordinator({
      version: 'poe2',
      doc: document,
      cache,
      priceSource,
      runtime,
    });
    coordinator = created;
    return {
      cache,
      coordinator: created,
      fetchBatch: (batch: ResultFetchBatch) => created.onFetchBatch(batch),
    };
  }

  it('武器選單採單層分組清單與「完美｜高階｜普通」階級切換，高階元素點傷試算數值正確', () => {
    const mem = createMemoryStorage();
    const { cache, coordinator, fetchBatch } = setupCoordinator(mem.runtime);
    const { results, rowTotal } = mountPoe2TradeDom(
      makeRowHtml(
        'w-low',
        '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">200</span></span>' +
          '<span data-field="edps" class="s lc">eDPS<span class="colourAugmented">0</span></span>',
      ),
    );

    const weapon = makeTwoHandWeapon('w-low', 200, 2.0, 0);
    cache.ingestBatch([weapon], { sourceSearchId: 'q-runes', league: 'Standard' });
    const batch = { searchId: 'q-runes', league: 'Standard', results: [weapon], isNewSearch: true };
    fetchBatch(batch);
    coordinator.apply(results);

    const weaponPopover = rowTotal.querySelector('.poexd-weapon-popover')!;
    expect(weaponPopover.querySelector('[data-segment-key="mode"]')).toBeNull();
    const optionKeys = Array.from(weaponPopover.querySelectorAll('.poexd-popover-item')).map((el) =>
      el.getAttribute('data-value'),
    );
    expect(optionKeys).toEqual([
      'auto_dps',
      'phys_pct',
      'fire_flat',
      'cold_flat',
      'lightning_flat',
      'none',
    ]);
    // 單層分組清單：所有武器選項一次可見，無需切換分頁
    const visibleAll = Array.from(
      weaponPopover.querySelectorAll<HTMLElement>('.poexd-popover-item'),
    )
      .filter((el) => el.style.display !== 'none')
      .map((el) => el.getAttribute('data-value'));
    expect(visibleAll).toEqual([
      'auto_dps',
      'phys_pct',
      'fire_flat',
      'cold_flat',
      'lightning_flat',
      'none',
    ]);

    // 武器選單標頭應提供 ? 問號說明，且隨符文階級切換即時更新內容（不再提及鍛煉符文）
    const helpTip = weaponPopover.querySelector('.poexd-popover-help-tip');
    expect(helpTip?.textContent).toContain('完美');
    expect(helpTip?.textContent).toContain('1–40');
    expect(helpTip?.textContent).not.toContain('鍛煉');

    // 切到「高階」符文階級
    weaponPopover
      .querySelector<HTMLButtonElement>('[data-segment-key="tier"] [data-segment-val="greater"]')!
      .click();
    expect(helpTip?.textContent).toContain('高階');
    expect(helpTip?.textContent).toContain('1–30');
    expect(
      weaponPopover.querySelector('[data-value="fire_flat"] .poexd-popover-label')?.textContent,
    ).toBe('高階沙漠符文');

    // 切到「普通」符文階級：暴風符文（1–20 電，均傷 10.5）x 2 孔 x 2.0 APS = +42 -> 總 DPS 242
    weaponPopover
      .querySelector<HTMLButtonElement>('[data-segment-key="tier"] [data-segment-val="normal"]')!
      .click();
    expect(helpTip?.textContent).toContain('普通');
    expect(helpTip?.textContent).toContain('1–20');
    weaponPopover.querySelector<HTMLElement>('[data-value="lightning_flat"]')!.click();
    expect(document.querySelector('[data-field="dps"] .poexd-inline-override')?.textContent).toBe(
      '→242',
    );
    expect(rowTotal.querySelector('.poexd-weapon-btn .poexd-btn-label')?.textContent).toBe(
      '電1–20',
    );

    // 切回「高階」階級驗證高階元素點傷試算
    weaponPopover
      .querySelector<HTMLButtonElement>('[data-segment-key="tier"] [data-segment-val="greater"]')!
      .click();

    // 選擇高階沙漠符文（13–16 火，均傷 14.5）x 2 孔 x 2.0 APS = +58 eDPS -> 總 DPS 258
    weaponPopover.querySelector<HTMLElement>('[data-value="fire_flat"]')!.click();
    expect(document.querySelector('[data-field="dps"] .poexd-inline-override')?.textContent).toBe(
      '→258',
    );
    expect(rowTotal.querySelector('.poexd-weapon-btn .poexd-btn-label')?.textContent).toBe(
      '火13–16',
    );

    // 選擇高階冰川符文（9–15 冰，均傷 12）x 2 孔 x 2.0 APS = +48 eDPS -> 總 DPS 248
    weaponPopover.querySelector<HTMLElement>('[data-value="cold_flat"]')!.click();
    expect(document.querySelector('[data-field="dps"] .poexd-inline-override')?.textContent).toBe(
      '→248',
    );

    // 選擇高階暴風符文（1–30 電，均傷 15.5）x 2 孔 x 2.0 APS = +62 eDPS -> 總 DPS 262
    weaponPopover.querySelector<HTMLElement>('[data-value="lightning_flat"]')!.click();
    expect(document.querySelector('[data-field="dps"] .poexd-inline-override')?.textContent).toBe(
      '→262',
    );
  });

  it('記憶武器與防具符文選擇（含舊版儲存鍵遷移）並於重新初始化時還原，且不渲染裝備下方打孔潛力標籤', async () => {
    const mem = createMemoryStorage({ weaponKey: 'lightning_1_30', armourKey: 'def_18' });
    const { cache, coordinator, fetchBatch } = setupCoordinator(mem.runtime);
    const { results, rowTotal } = mountPoe2TradeDom(
      makeRowHtml(
        'w-low',
        '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">200</span></span>',
      ) +
        makeRowHtml(
          'arm-1',
          '<span data-field="ar" class="s lc">護甲<span class="colourAugmented">500</span></span>',
        ),
    );

    const items = [makeTwoHandWeapon('w-low', 200, 2.0, 0), makeBodyArmour('arm-1', 500, 0)];
    cache.ingestBatch(items, { sourceSearchId: 'q-persist', league: 'Standard' });
    const batch = { searchId: 'q-persist', league: 'Standard', results: items, isNewSearch: true };
    fetchBatch(batch);
    coordinator.apply(results);
    await flushMicrotasks();

    // 應自動套用已遷移的高階暴風符文（200 + 62 = 262）與高階鍛鐵防具符文（500 * 1.36 = 680）
    expect(
      document.querySelector('[data-id="w-low"] [data-field="dps"] .poexd-inline-override')
        ?.textContent,
    ).toBe('→262');
    expect(
      document.querySelector('[data-id="arm-1"] [data-field="ar"] .poexd-inline-override')
        ?.textContent,
    ).toBe('→680');
    expect(rowTotal.querySelector('.poexd-weapon-btn .poexd-btn-label')?.textContent).toBe(
      '電1–30',
    );
    expect(rowTotal.querySelector('.poexd-armour-btn .poexd-btn-label')?.textContent).toBe('18%防');

    // 不應再注入裝備下方打孔潛力標籤，改由自訂即時懸停拆解卡呈現完整孔數拆解（移除原生 title）
    expect(document.querySelector('.poexd-left-badges')).toBeNull();
    const armourOverride = document.querySelector<HTMLElement>(
      '[data-id="arm-1"] [data-field="ar"] .poexd-inline-override',
    )!;
    expect(armourOverride.getAttribute('title')).toBeNull();
    armourOverride.dispatchEvent(new MouseEvent('mouseenter'));
    expect(document.querySelector('.poexd-override-popover')?.textContent).toContain(
      '可打孔至 2 孔',
    );
    armourOverride.dispatchEvent(new MouseEvent('mouseleave'));

    // 切換防具符文為純淨底 -> 寫回儲存並加上柔和態
    rowTotal.querySelector<HTMLElement>('.poexd-armour-popover [data-value="none"]')!.click();
    expect(mem.current).toMatchObject({
      weaponKey: 'lightning_flat',
      weaponTier: 'greater',
      armourKey: 'none',
    });
    expect(rowTotal.querySelector('.poexd-armour-btn')?.classList.contains('poexd-muted')).toBe(
      true,
    );
    expect(rowTotal.querySelector('.poexd-armour-btn')?.classList.contains('poexd-active')).toBe(
      false,
    );
  });

  it('舊版已記憶的 auto_block / auto_phys 鍵重載後平滑遷移至 block_15 / phys_pct，並重設停用中的混沌核心', async () => {
    const mem = createMemoryStorage({
      weaponKey: 'auto_phys',
      weaponTier: 'greater',
      weaponAllowChaosCore: true,
      armourKey: 'auto_block',
      armourTier: 'perfect',
    });
    const { cache, coordinator, fetchBatch } = setupCoordinator(mem.runtime);
    const { results, rowTotal } = mountPoe2TradeDom(
      makeRowHtml(
        'w-1',
        '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">300</span></span>',
      ) +
        makeRowHtml(
          'arm-1',
          '<span data-field="ar" class="s lc">護甲<span class="colourAugmented">500</span></span>',
        ),
    );
    const items = [makeTwoHandWeapon('w-1', 300, 2.0, 0), makeBodyArmour('arm-1', 500, 1)];
    cache.ingestBatch(items, { sourceSearchId: 'q-legacy-migrate', league: 'Standard' });
    const batch = {
      searchId: 'q-legacy-migrate',
      league: 'Standard',
      results: items,
      isNewSearch: true,
    };
    fetchBatch(batch);
    coordinator.apply(results);
    await flushMicrotasks();

    const weaponPopover = rowTotal.querySelector('.poexd-weapon-popover')!;
    const armourPopover = rowTotal.querySelector('.poexd-armour-popover')!;
    expect(
      weaponPopover.querySelector('[data-value="phys_pct"]')?.classList.contains('poexd-selected'),
    ).toBe(true);
    expect(rowTotal.querySelector('.poexd-weapon-btn .poexd-btn-label')?.textContent).toBe('18%物');
    expect(
      weaponPopover
        .querySelector('[data-toggle-key="allowChaosCore"]')
        ?.getAttribute('aria-checked'),
    ).toBe('false');
    expect(
      armourPopover.querySelector('[data-value="block_15"]')?.classList.contains('poexd-selected'),
    ).toBe(true);
    // 雙欄排序選單 CSS 僅套用於未隱藏分組，避免覆蓋 data-poexd-hidden="1"
    expect(SORT_CONTROLS_CSS).toContain(
      '.poexd-sort-popover .poexd-popover-group[data-group="weapon"]:not([data-poexd-hidden="1"])',
    );
    expect(SORT_CONTROLS_CSS).toContain(
      '.poexd-sort-popover .poexd-popover-group[data-group="armour"]:not([data-poexd-hidden="1"])',
    );
  });

  it('接管官方排序時顯示「擴充排序中」橫條、標示已顯示筆數，點按鈕可切回官方原始排序', () => {
    const mem = createMemoryStorage();
    const { cache, coordinator, fetchBatch } = setupCoordinator(mem.runtime);
    const { results, rowTotal, resultSet } = mountPoe2TradeDom(
      makeRowHtml(
        'w-low',
        '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">300</span></span>',
      ) +
        makeRowHtml(
          'w-high',
          '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">600</span></span>',
        ),
    );

    const items = [makeTwoHandWeapon('w-low', 300), makeTwoHandWeapon('w-high', 600)];
    cache.ingestBatch(items, { sourceSearchId: 'q-banner', league: 'Standard' });
    const batch = { searchId: 'q-banner', league: 'Standard', results: items, isNewSearch: true };
    fetchBatch(batch);
    coordinator.apply(results);

    // 預設官方順序：沒有排序橫條，排序鈕未啟用強調
    expect(document.querySelector(`.${SORT_BANNER_CLASS}`)).toBeNull();
    expect(rowTotal.querySelector('.poexd-sort-btn')?.classList.contains('poexd-active')).toBe(
      false,
    );

    // 切換為覆寫總 DPS 排序 -> 顯示橫條、排序鈕強調並更新簡短文字
    rowTotal
      .querySelector<HTMLElement>('.poexd-sort-popover [data-value="potential_dps"]')!
      .click();
    const banner = document.querySelector(`.${SORT_BANNER_CLASS}`);
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain('擴充排序中：覆寫總 DPS (高 → 低)');
    expect(banner?.textContent).toContain('僅排序目前已顯示的 2 筆');
    expect(rowTotal.querySelector('.poexd-sort-btn')?.classList.contains('poexd-active')).toBe(
      true,
    );
    expect(rowTotal.querySelector('.poexd-sort-btn .poexd-btn-label')?.textContent).toBe(
      '覆寫 DPS',
    );
    expect(Array.from(resultSet.children).map((el) => el.getAttribute('data-id'))).toEqual([
      'w-high',
      'w-low',
    ]);

    // 載入第 3 筆結果 -> 橫條筆數自動更新為 3 筆
    const row3 = document.createElement('div');
    row3.className = 'row';
    row3.setAttribute('data-id', 'w-mid');
    resultSet.appendChild(row3);
    const midWeapon = makeTwoHandWeapon('w-mid', 450);
    cache.ingestBatch([midWeapon], { sourceSearchId: 'q-banner', league: 'Standard' });
    const batch2 = {
      searchId: 'q-banner',
      league: 'Standard',
      results: [midWeapon],
      isNewSearch: false,
    };
    fetchBatch(batch2);
    expect(document.querySelector(`.${SORT_BANNER_CLASS}`)?.textContent).toContain(
      '僅排序目前已顯示的 3 筆',
    );

    // 點擊「切回官方原始排序」-> 移除橫條、還原順序與排序鈕文字
    document.querySelector<HTMLButtonElement>('button[data-poexd-sort-reset]')!.click();
    expect(document.querySelector(`.${SORT_BANNER_CLASS}`)).toBeNull();
    expect(rowTotal.querySelector('.poexd-sort-btn')?.classList.contains('poexd-active')).toBe(
      false,
    );
    expect(rowTotal.querySelector('.poexd-sort-btn .poexd-btn-label')?.textContent).toBe('排序');
    expect(Array.from(resultSet.children).map((el) => el.getAttribute('data-id'))).toEqual([
      'w-low',
      'w-high',
      'w-mid',
    ]);
  });

  it('支援 Escape 關閉展開中的工具列選單、語意化 button 選項與側邊欄寬度變更即時收折摘要', () => {
    const { cache, coordinator, fetchBatch } = setupCoordinator();
    const { results, rowTotal } = mountPoe2TradeDom(
      makeRowHtml(
        'w-low',
        '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">300</span></span>',
      ),
    );
    const weapon = makeTwoHandWeapon('w-low', 300);
    cache.ingestBatch([weapon], { sourceSearchId: 'q-esc', league: 'Standard' });
    const batch = { searchId: 'q-esc', league: 'Standard', results: [weapon], isNewSearch: true };
    fetchBatch(batch);
    coordinator.apply(results);

    const sortBtn = rowTotal.querySelector<HTMLButtonElement>('.poexd-sort-btn')!;
    sortBtn.click();
    expect(rowTotal.querySelector('.poexd-sort-popover')?.classList.contains('poexd-open')).toBe(
      true,
    );
    expect(sortBtn.getAttribute('aria-expanded')).toBe('true');

    // 選單選項應為原生 button 方便鍵盤操作
    const firstItem = rowTotal.querySelector('.poexd-sort-popover .poexd-popover-item');
    expect(firstItem?.tagName).toBe('BUTTON');
    expect(firstItem?.getAttribute('type')).toBe('button');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(rowTotal.querySelector('.poexd-sort-popover')?.classList.contains('poexd-open')).toBe(
      false,
    );
    expect(sortBtn.getAttribute('aria-expanded')).toBe('false');

    // 視窗／側邊欄寬度縮小至低於 760px 時即時切換為精簡純圖示模式，放大後恢復
    const controls = rowTotal.querySelector<HTMLElement>('.poexd-total-controls')!;
    let width = 700;
    Object.defineProperty(rowTotal, 'clientWidth', { get: () => width, configurable: true });
    window.dispatchEvent(new Event('resize'));
    expect(controls.getAttribute('data-poexd-compact-labels')).toBe('1');

    width = 960;
    dispatchPoeEvent('poexd-sidebar-width-preview', 360);
    expect(controls.hasAttribute('data-poexd-compact-labels')).toBe(false);
  });

  it('reacts to ResizeObserver width changes on row-total (two-column splitter drag)', () => {
    const originalRO = globalThis.ResizeObserver;
    const callbacks: ResizeObserverCallback[] = [];
    const disconnectSpy = vi.fn();
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb);
      }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = disconnectSpy;
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    try {
      const { cache, coordinator, fetchBatch } = setupCoordinator();
      const { results, rowTotal } = mountPoe2TradeDom(
        makeRowHtml(
          'w-ro',
          '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">300</span></span>',
        ),
      );
      const weapon = makeTwoHandWeapon('w-ro', 300);
      cache.ingestBatch([weapon], { sourceSearchId: 'q-ro', league: 'Standard' });
      const batch = { searchId: 'q-ro', league: 'Standard', results: [weapon], isNewSearch: true };
      fetchBatch(batch);
      coordinator.apply(results);

      const controls = rowTotal.querySelector<HTMLElement>('.poexd-total-controls')!;
      const trigger = (inlineSize: number) => {
        for (const cb of callbacks) {
          cb(
            [
              {
                target: rowTotal,
                borderBoxSize: [{ inlineSize, blockSize: 51 }],
                contentRect: { width: inlineSize, height: 51 },
              } as unknown as ResizeObserverEntry,
            ],
            {} as ResizeObserver,
          );
        }
      };

      trigger(700);
      expect(controls.getAttribute('data-poexd-compact-labels')).toBe('1');
      trigger(960);
      expect(controls.hasAttribute('data-poexd-compact-labels')).toBe(false);

      coordinator.cleanup();
      expect(disconnectSpy).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.ResizeObserver = originalRO;
    }
  });

  it('將 ? 問號說明渲染為結構化選項清單，並於懸停拆解卡顯示計算過程與避讓右側邊界與標題', () => {
    const { cache, coordinator, fetchBatch } = setupCoordinator();
    const { results, rowTotal } = mountPoe2TradeDom(
      makeRowHtml(
        'w-calc',
        '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">300</span></span>',
      ),
    );
    const weapon = makeTwoHandWeapon('w-calc', 300, 1.5, 2);
    cache.ingestBatch([weapon], { sourceSearchId: 'q-calc', league: 'Standard' });
    const batch = { searchId: 'q-calc', league: 'Standard', results: [weapon], isNewSearch: true };
    fetchBatch(batch);
    coordinator.apply(results);

    // 1. 結構化 ? 問號說明卡片
    const helpTip = rowTotal.querySelector('.poexd-weapon-popover .poexd-popover-help-tip')!;
    expect(helpTip.querySelector('.poexd-help-title')?.textContent).toBe('武器覆寫目標');
    expect(helpTip.querySelector('.poexd-help-tier')?.textContent).toBe('完美');
    const itemTitles = Array.from(helpTip.querySelectorAll('.poexd-help-item-title')).map(
      (el) => el.textContent,
    );
    expect(itemTitles).toEqual(['最高總傷害', '指定符文', '可選 1 孔混插']);
    expect(helpTip.querySelectorAll('.poexd-help-item-meta').length).toBeGreaterThanOrEqual(2);

    // 2. 物品覆寫懸停拆解卡顯示計算過程，且在 Compact 右側邊界會避讓到左側、不蓋住錨點與標題
    results.classList.add('compact');
    const row = results.querySelector<HTMLElement>('.row[data-id="w-calc"]')!;
    const titleEl = document.createElement('div');
    titleEl.className = 'item-popup__header-line';
    row.prepend(titleEl);
    vi.spyOn(titleEl, 'getBoundingClientRect').mockReturnValue({
      left: 360,
      right: 600,
      top: 290,
      bottom: 320,
      width: 240,
      height: 30,
      x: 360,
      y: 290,
      toJSON: () => ({}),
    });

    const inline = row.querySelector<HTMLElement>('.poexd-inline-override')!;
    vi.spyOn(inline, 'getBoundingClientRect').mockReturnValue({
      left: 960,
      right: 1000,
      top: 312,
      bottom: 328,
      width: 40,
      height: 16,
      x: 960,
      y: 312,
      toJSON: () => ({}),
    });

    inline.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    const popover = document.querySelector<HTMLElement>('.poexd-override-popover')!;
    expect(popover).not.toBeNull();
    // 武器應以三段階梯表同時呈現總 DPS、物理 DPS 與物理大傷（從 0% 品質無符起算）
    const stageRows = Array.from(popover.querySelectorAll('.poexd-override-stage-row')).map((r) =>
      Array.from(r.children).map((c) => c.textContent?.trim()),
    );
    expect(stageRows).toEqual([
      ['', '總 DPS', '物理 DPS', '物理大傷'],
      ['無符無品', '250', '250', '166.67'],
      ['插符文後', '350', '350', '233.33'],
      ['20% 品質', '420', '420', '280'],
    ]);
    expect(popover.querySelector('.poexd-override-stage-meta')?.textContent).toContain('總單下');
    expect(popover.querySelector('.poexd-override-stage-meta')?.textContent).toContain('攻速 1.5');
    // 純物理武器（元素 DPS = 0）不應顯示多餘的元素單下行
    expect(popover.querySelectorAll('.poexd-override-stage-meta')).toHaveLength(1);

    // 切為元素符文（完美暴風）後應補顯示「元素 X DPS（單下 Y）」
    removeResultHoverCard(document);
    rowTotal
      .querySelector<HTMLButtonElement>('.poexd-weapon-popover [data-value="lightning_flat"]')!
      .click();
    row
      .querySelector<HTMLElement>('.poexd-inline-override')!
      .dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    const elemMetas = Array.from(
      document.querySelectorAll('.poexd-override-popover .poexd-override-stage-meta'),
    ).map((el) => el.textContent);
    expect(elemMetas).toHaveLength(2);
    expect(elemMetas[1]).toBe('元素 61.5 DPS（單下 41）');
    removeResultHoverCard(document);

    // 武器排序分組採 2×3 對稱順序（左 DPS／右單下），並含元素大傷 potential_edph
    const weaponSortKeys = Array.from(
      rowTotal.querySelectorAll(
        '.poexd-sort-popover .poexd-popover-group[data-group="weapon"] .poexd-popover-item',
      ),
    ).map((el) => el.getAttribute('data-value'));
    expect(weaponSortKeys).toEqual([
      'potential_dps',
      'potential_dph',
      'potential_pdps',
      'potential_pdph',
      'potential_edps',
      'potential_edph',
    ]);
    rowTotal
      .querySelector<HTMLButtonElement>('.poexd-sort-popover [data-value="potential_edph"]')!
      .click();
    expect(rowTotal.querySelector('.poexd-sort-btn .poexd-btn-label')?.textContent).toBe(
      '元素大傷',
    );
    rowTotal
      .querySelector<HTMLButtonElement>('.poexd-sort-popover [data-value="default"]')!
      .click();

    // 還原預設模式再驗證 Compact 右側邊界避讓
    rowTotal
      .querySelector<HTMLButtonElement>('.poexd-weapon-popover [data-value="auto_dps"]')!
      .click();
    const restoredInline = row.querySelector<HTMLElement>('.poexd-inline-override')!;
    vi.spyOn(restoredInline, 'getBoundingClientRect').mockReturnValue({
      left: 960,
      right: 1000,
      top: 312,
      bottom: 328,
      width: 40,
      height: 16,
      x: 960,
      y: 312,
      toJSON: () => ({}),
    });
    restoredInline.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    const repositioned = document.querySelector<HTMLElement>('.poexd-override-popover')!;
    // happy-dom 預設寬度 1024、popover 預設寬度 280：放左側應為 960 - 280 - 12 = 668，完全在錨點左方且在標題右方
    expect(Number.parseInt(repositioned.style.left, 10)).toBeLessThanOrEqual(960 - 280);
    expect(Number.parseInt(repositioned.style.left, 10)).toBeGreaterThanOrEqual(600);
    removeResultHoverCard(document);
  });
});

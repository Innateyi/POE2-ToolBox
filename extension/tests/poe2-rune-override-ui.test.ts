// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ResultOrderingCoordinator } from '@/entrypoints/content/logic/result-ordering-coordinator';
import type { PersistedRuneSelection } from '@/utils/poe2-item-normalizer';
import { createRuneOverrideRuntime, type RuneOverrideRuntime } from '@/utils/rune-override-runtime';
import { createFakeRuneOverrideHost } from '@/utils/rune-override-runtime/fake-host';
import { SORT_BANNER_CLASS } from '@/entrypoints/content/logic/result-sort-styles';
import { setActiveDisplayLocale } from '@/utils/i18n';
import type { CurrencyRateSnapshot } from '@/utils/price-comparison';
import { TradeResultCache } from '@/utils/trade-result-cache';
import type { ResultFetchBatch } from '@/entrypoints/content/logic/result-enhancement-host-port';

function mountTradeDom(rowsHtml: string) {
  document.body.innerHTML = `
    <div id="trade">
      <div class="results compact two">
        <div class="row row-total">
          <h3>顯示結果</h3>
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

function makeWeapon(
  id: string,
  opts: {
    dps: number;
    pdps?: number;
    aps?: number;
    sockets?: number;
    quality?: number;
    explicitMods?: string[];
    runeMods?: string[];
    socketedItems?: unknown[];
    corrupted?: boolean;
    priceAmount?: number;
  },
) {
  return {
    id,
    item: {
      realm: 'poe2',
      baseType: 'Expert Dualstring Bow',
      typeLine: 'Expert Dualstring Bow',
      corrupted: opts.corrupted,
      sockets: Array.from({ length: opts.sockets ?? 0 }, () => ({ group: 0, type: 'rune' })),
      socketedItems: opts.socketedItems,
      properties: [
        { name: 'Attacks per Second', type: 13, values: [[String(opts.aps ?? 1.5), 0]] },
        ...(opts.quality !== undefined
          ? [{ name: 'Quality', type: 6, values: [[`+${opts.quality}%`, 1]] }]
          : []),
      ],
      explicitMods: opts.explicitMods ?? [],
      runeMods: opts.runeMods ?? [],
      extended: {
        dps: opts.dps,
        pdps: opts.pdps ?? opts.dps,
        edps: opts.dps - (opts.pdps ?? opts.dps),
      },
    },
    listing: { price: { amount: opts.priceAmount ?? 100, currency: 'exalted' } },
  };
}

function makeShield(id: string, block: number, armour: number) {
  return {
    id,
    item: {
      realm: 'poe2',
      baseType: 'Expert Tower Shield',
      typeLine: 'Expert Tower Shield',
      icon: 'https://web.poecdn.com/image/Art/2DItems/Armours/Shields/ShieldStr1.png',
      sockets: [{ group: 0, type: 'rune' }],
      properties: [
        { name: 'Chance to Block', type: 15, values: [[`${block}%`, 0]] },
        { name: 'Armour', type: 16, values: [[String(armour), 1]] },
        { name: 'Quality', type: 6, values: [['+20%', 1]] },
      ],
      explicitMods: [],
      runeMods: [],
      extended: { ar: armour },
    },
    listing: { price: { amount: 50, currency: 'exalted' } },
  };
}

function makeSceptre(id: string, spirit: number) {
  return {
    id,
    item: {
      realm: 'poe2',
      baseType: 'Omen Sceptre',
      typeLine: 'Omen Sceptre',
      icon: 'https://web.poecdn.com/image/Art/2DItems/Weapons/OneHandWeapons/Scepters/Scepter1.png',
      sockets: [{ group: 0, type: 'rune' }],
      properties: [
        { name: 'Spirit', values: [[String(spirit), 1]] },
        { name: 'Quality', type: 6, values: [['+20%', 1]] },
      ],
      explicitMods: [],
      runeMods: [],
    },
    listing: { price: { amount: 80, currency: 'exalted' } },
  };
}

describe('PoE 2 1.0 符文覆寫結果頁 UI（語境隱藏、攻速勾選、降幅與鎖孔標章、即時懸停卡、落地 CP）', () => {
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

  function setup(opts?: {
    runtime?: RuneOverrideRuntime;
    rates?: CurrencyRateSnapshot;
    prices?: Record<string, number>;
  }) {
    const cache = new TradeResultCache();
    let currentRates = opts?.rates;
    const priceSource = {
      isPriceAvailable: () => true,
      getPrimaryPrice: (id: string) => opts?.prices?.[id] ?? 100,
    };
    const created = new ResultOrderingCoordinator({
      version: 'poe2',
      doc: document,
      cache,
      priceSource,
      runtime: opts?.runtime ?? createMemoryStorage().runtime,
    });
    coordinator = created;
    return {
      cache,
      coordinator: created,
      fetchBatch: (batch: ResultFetchBatch) => created.onFetchBatch(batch, currentRates),
      setRates: (next: CurrencyRateSnapshot | undefined) => {
        currentRates = next;
        created.onRatesUpdated(next);
      },
    };
  }

  it('語境化顯示與隱藏工具列按鈕與排序分組：純武器隱藏防具與權杖，權杖批次顯示權杖按鈕，盾牌批次顯示格擋選項', () => {
    const { cache, coordinator, fetchBatch } = setup({ runtime: createMemoryStorage().runtime });
    const { results, rowTotal } = mountTradeDom(
      makeRowHtml(
        'w1',
        '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">400</span></span>',
      ),
    );

    const w1 = makeWeapon('w1', { dps: 400, sockets: 2, quality: 20 });
    cache.ingestBatch([w1], { sourceSearchId: 's-weapons', league: 'Standard' });
    const batch1 = { searchId: 's-weapons', league: 'Standard', results: [w1], isNewSearch: true };
    fetchBatch(batch1);
    coordinator.apply(results);

    expect(rowTotal.querySelector<HTMLElement>('.poexd-weapon-wrapper')?.style.display).toBe('');
    expect(rowTotal.querySelector<HTMLElement>('.poexd-armour-wrapper')?.style.display).toBe(
      'none',
    );
    expect(rowTotal.querySelector<HTMLElement>('.poexd-sceptre-wrapper')?.style.display).toBe(
      'none',
    );

    // 排序選單應隱藏防具與權杖指標
    expect(
      rowTotal.querySelector<HTMLElement>('.poexd-sort-popover [data-value="potential_def"]')?.style
        .display,
    ).toBe('none');
    expect(
      rowTotal.querySelector<HTMLElement>('.poexd-sort-popover [data-value="potential_spirit"]')
        ?.style.display,
    ).toBe('none');
    expect(
      rowTotal.querySelector<HTMLElement>('.poexd-sort-popover [data-value="potential_dph"]')?.style
        .display,
    ).toBe('');

    // 改搜尋權杖 + 盾牌（比照真實 PoE 2 DOM：權杖無 .itemPopupAdditional，精魂與格擋位於 .item-popup__property）
    const s1 = makeSceptre('s1', 100);
    const sh1 = makeShield('sh1', 26, 400);
    document.querySelector('.resultset')!.innerHTML =
      `<div class="row" data-id="s1"><div class="middle"><div class="item-property item-popup__property"><span data-field="spirit">精魂: 100</span></div></div></div>` +
      `<div class="row" data-id="sh1"><div class="middle"><div class="item-property item-popup__property"><span data-field="block">格擋機率: 26%</span></div><div class="itemPopupAdditional"><span data-field="ar" class="s lc">護甲<span class="colourAugmented">400</span></span></div></div></div>`;
    cache.ingestBatch([s1, sh1], { sourceSearchId: 's-sceptre-shield', league: 'Standard' });
    const batch2 = {
      searchId: 's-sceptre-shield',
      league: 'Standard',
      results: [s1, sh1],
      isNewSearch: true,
    };
    fetchBatch(batch2);
    coordinator.apply(results);

    expect(rowTotal.querySelector<HTMLElement>('.poexd-weapon-wrapper')?.style.display).toBe(
      'none',
    );
    expect(rowTotal.querySelector<HTMLElement>('.poexd-armour-wrapper')?.style.display).toBe('');
    expect(rowTotal.querySelector<HTMLElement>('.poexd-sceptre-wrapper')?.style.display).toBe('');
    // 單層分組清單應顯示公牛魔偶 block_15，且不應出現限 1 的 def_foundations
    expect(
      rowTotal.querySelector<HTMLElement>('.poexd-armour-popover [data-value="block_15"]')?.style
        .display,
    ).toBe('');
    expect(
      rowTotal.querySelector('.poexd-armour-popover [data-value="def_foundations"]'),
    ).toBeNull();
    const sceptreOverride = document.querySelector<HTMLElement>(
      '[data-id="s1"] .item-popup__property [data-field="spirit"] .poexd-inline-override',
    )!;
    expect(sceptreOverride.textContent).toBe('→115');
    // 權杖品質不影響精魂，懸停拆解卡不應顯示品質列或品質階梯
    sceptreOverride.dispatchEvent(new MouseEvent('mouseenter'));
    const sceptreCardText = document.querySelector('.poexd-override-popover')?.textContent ?? '';
    expect(sceptreCardText).toContain('淨底子');
    expect(sceptreCardText).toContain('100');
    expect(sceptreCardText).toContain('覆寫後');
    expect(sceptreCardText).toContain('115');
    expect(sceptreCardText).not.toContain('品質');
    sceptreOverride.dispatchEvent(new MouseEvent('mouseleave'));
    // 切換防具為公牛魔偶（+15% 格擋）-> 盾牌 .item-popup__property [data-field="block"] 顯示 →30%
    rowTotal.querySelector<HTMLElement>('.poexd-armour-popover [data-value="block_15"]')!.click();
    expect(
      document.querySelector(
        '[data-id="sh1"] .item-popup__property [data-field="block"] .poexd-inline-override',
      )?.textContent,
    ).toBe('→30%');
  });

  it('武器選單內正交「允許 1 孔攻速核心」與「允許 1 孔混沌核心」預設關閉、可獨立切換並依情境停用', () => {
    const mem = createMemoryStorage();
    const { cache, coordinator, fetchBatch } = setup({ runtime: mem.runtime });
    const { results, rowTotal } = mountTradeDom(
      makeRowHtml(
        'w1',
        '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">500</span></span>',
      ),
    );

    const w1 = makeWeapon('w1', {
      dps: 500,
      aps: 1.5,
      sockets: 2,
      quality: 20,
      explicitMods: ['180% increased Physical Damage'],
    });
    cache.ingestBatch([w1], { sourceSearchId: 's-aps', league: 'Standard' });
    const batch = { searchId: 's-aps', league: 'Standard', results: [w1], isNewSearch: true };
    fetchBatch(batch);
    coordinator.apply(results);

    const apsToggle = rowTotal.querySelector<HTMLButtonElement>(
      '.poexd-weapon-popover [data-toggle-key="allowApsCore"]',
    )!;
    const chaosToggle = rowTotal.querySelector<HTMLButtonElement>(
      '.poexd-weapon-popover [data-toggle-key="allowChaosCore"]',
    )!;
    expect(apsToggle.getAttribute('aria-checked')).toBe('false');
    expect(apsToggle.disabled).toBe(false);
    expect(chaosToggle.getAttribute('aria-checked')).toBe('false');
    expect(chaosToggle.disabled).toBe(false);

    // 勾選允許攻速核心與混沌核心 -> 按鈕標籤加上「+攻速+混」、存入 storage
    apsToggle.click();
    chaosToggle.click();
    expect(apsToggle.getAttribute('aria-checked')).toBe('true');
    expect(chaosToggle.getAttribute('aria-checked')).toBe('true');
    expect(mem.current?.weaponAllowApsCore).toBe(true);
    expect(mem.current?.weaponAllowChaosCore).toBe(true);
    expect(rowTotal.querySelector('.poexd-weapon-btn .poexd-btn-label')?.textContent).toContain(
      '+攻速+混',
    );

    // 切至鍛鐵符文（指定純物理）-> 兩個核心勾選仍保持可用（可自由決定是否混插 1 孔核心）
    rowTotal.querySelector<HTMLElement>('.poexd-weapon-popover [data-value="phys_pct"]')!.click();
    expect(apsToggle.disabled).toBe(false);
    expect(chaosToggle.disabled).toBe(false);
    expect(rowTotal.querySelector('.poexd-weapon-btn .poexd-btn-label')?.textContent).toContain(
      '+攻速+混',
    );

    // 切至純淨底 -> 兩個核勾選皆停用
    rowTotal.querySelector<HTMLElement>('.poexd-weapon-popover [data-value="none"]')!.click();
    expect(apsToggle.disabled).toBe(true);
    expect(chaosToggle.disabled).toBe(true);
  });

  it('行內負向變動加掛降幅樣式、插槽綁定增幅在 diff=0 時仍顯示常駐鎖頭標章，且自訂即時懸停卡不阻擋官方欄位點擊', () => {
    const { cache, coordinator, fetchBatch } = setup({
      runtime: createMemoryStorage().runtime,
      rates: {
        primary: 'exalted',
        rates: {
          exalted: 1,
          artificers: 2,
          'perfect-iron-rune': 15,
        },
      },
    });
    const { results, rowTotal } = mountTradeDom(
      makeRowHtml(
        'w-down',
        '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">500</span></span>',
      ) +
        makeRowHtml(
          'w-locked',
          '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">420</span></span>',
        ),
    );

    // w-down：現有 2 顆完美鐵符文（+40% 物傷），切到純淨底後數值下降
    const wDown = makeWeapon('w-down', {
      dps: 500,
      sockets: 2,
      quality: 20,
      runeMods: ['40% increased Physical Damage'],
    });
    // w-locked：已污染 1 孔且插著插槽綁定增幅，無可覆寫孔（diff === 0）
    const wLocked = makeWeapon('w-locked', {
      dps: 420,
      sockets: 1,
      quality: 20,
      corrupted: true,
      runeMods: ['20% increased Physical Damage'],
      socketedItems: [
        {
          baseType: "Farrul's Rune of the Hunt",
          typeLine: "Farrul's Rune of the Hunt",
          properties: [{ name: 'Limited to: 1' }],
          runeMods: ['[SocketBound|Socket-Bound]'],
          explicitMods: ['20% increased Physical Damage'],
        },
      ],
    });

    cache.ingestBatch([wDown, wLocked], { sourceSearchId: 's-inline', league: 'Standard' });
    const batch = {
      searchId: 's-inline',
      league: 'Standard',
      results: [wDown, wLocked],
      isNewSearch: true,
    };
    fetchBatch(batch);
    coordinator.apply(results);

    // w-locked 即使 diff === 0，也必須常駐顯示 SVG 鎖頭標章＋鎖孔數（無 emoji）且可懸停開啟拆解卡
    const lockBadge = document.querySelector<HTMLElement>(
      '[data-id="w-locked"] .poexd-inline-lock',
    )!;
    expect(lockBadge).not.toBeNull();
    expect(lockBadge.querySelector('svg')).not.toBeNull();
    expect(lockBadge.textContent).toBe('1');
    expect(lockBadge.textContent).not.toContain('🔒');
    lockBadge.dispatchEvent(new MouseEvent('mouseenter'));
    const popover = document.querySelector<HTMLElement>('.poexd-override-popover')!;
    expect(popover).not.toBeNull();
    expect(popover.textContent).toContain("Farrul's Rune of the Hunt");

    // 確認樣式宣告 pointer-events: none 且點擊官方 .s[data-field] 不受阻擋
    const styleEl = document.getElementById('poexd-hover-card-style');
    expect(styleEl?.textContent).toContain('pointer-events: none');
    const officialClickSpy = vi.fn();
    const dpsField = document.querySelector<HTMLElement>(
      '[data-id="w-locked"] [data-field="dps"]',
    )!;
    dpsField.addEventListener('click', officialClickSpy);
    lockBadge.click();
    expect(officialClickSpy).toHaveBeenCalledTimes(1);

    // 按 Escape 關閉懸停卡
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.querySelector('.poexd-override-popover')).toBeNull();

    // 切換武器為純淨底 -> w-down 出現負向變動樣式
    rowTotal.querySelector<HTMLElement>('.poexd-weapon-popover [data-value="none"]')!.click();
    const downSpan = document.querySelector(
      '[data-id="w-down"] [data-field="dps"] .poexd-inline-override',
    );
    expect(downSpan?.classList.contains('poexd-inline-override--down')).toBe(true);
  });

  it('cp_ratio 使用落地總成本（標價 + 補裝成本）排序，且排序中橫條顯示目前目標符文摘要', () => {
    const { cache, coordinator, fetchBatch } = setup({
      runtime: createMemoryStorage().runtime,
      rates: {
        primary: 'exalted',
        rates: {
          exalted: 1,
          artificers: 10,
          whetstone: 2,
          'perfect-iron-rune': 50,
        },
      },
      prices: { 'w-raw': 100, 'w-ready': 150 },
    });
    const { results, rowTotal, resultSet } = mountTradeDom(
      makeRowHtml(
        'w-raw',
        '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">500</span></span>',
      ) +
        makeRowHtml(
          'w-ready',
          '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">700</span></span>',
        ),
    );

    // 兩把武器最終潛力 DPS 相同（700）：
    // w-raw 標價 100 ex，但 0 孔 0% 品質 -> 需補 2 工匠(20) + 20 磨刀石(40) + 2 完美鐵(100) = 160 ex -> 落地 260 ex
    // w-ready 標價 150 ex，但已 2 孔 20% 品質且插好 2 顆完美鐵 -> 補裝 0 ex -> 落地 150 ex（CP 更高！）
    const wRaw = makeWeapon('w-raw', {
      dps: 500,
      sockets: 0,
      quality: 0,
      priceAmount: 100,
    });
    const wReady = makeWeapon('w-ready', {
      dps: 700,
      sockets: 2,
      quality: 20,
      runeMods: ['40% increased Physical Damage'],
      socketedItems: [
        { baseType: 'Perfect Iron Rune', typeLine: 'Perfect Iron Rune' },
        { baseType: 'Perfect Iron Rune', typeLine: 'Perfect Iron Rune' },
      ],
      priceAmount: 150,
    });

    cache.ingestBatch([wRaw, wReady], { sourceSearchId: 's-cp', league: 'Standard' });
    const batch = {
      searchId: 's-cp',
      league: 'Standard',
      results: [wRaw, wReady],
      isNewSearch: true,
    };
    fetchBatch(batch);
    coordinator.apply(results);

    // 切換 cp_ratio 排序：雖然 w-raw 標價較便宜，但加上補裝成本後 w-ready 落地總成本更低，應排第一
    rowTotal.querySelector<HTMLElement>('.poexd-sort-popover [data-value="cp_ratio"]')!.click();
    expect(Array.from(resultSet.children).map((el) => el.getAttribute('data-id'))).toEqual([
      'w-ready',
      'w-raw',
    ]);

    // 排序中橫條應附帶目前生效的目標符文摘要（預設為自動推導：最佳總傷）
    const bannerText = document.querySelector(`.${SORT_BANNER_CLASS}`)?.textContent ?? '';
    expect(bannerText).toContain('目標：最佳總傷');
  });

  it('尚未有可試算的結果時切換符文，工具列仍立即顯示目前選擇', () => {
    const mem = createMemoryStorage();
    const { coordinator } = setup({ runtime: mem.runtime });
    const { results, rowTotal } = mountTradeDom(makeRowHtml('w-pending', ''));
    coordinator.apply(results);

    const label = () => rowTotal.querySelector('.poexd-weapon-btn .poexd-btn-label')?.textContent;
    const before = label();
    mem.runtime.updateSelection({ weaponRune: { type: 'flat_lightning', tier: 'perfect' } });
    expect(label()).not.toBe(before);
    expect(
      rowTotal
        .querySelector('.poexd-weapon-popover .poexd-popover-item.poexd-selected')
        ?.getAttribute('data-value'),
    ).toBe('lightning_flat');
  });

  it('cp_ratio 下無法換算成本的物品（未知通貨標價）一律排在最後，而不是當成 0 混在中間', () => {
    const { cache, coordinator, fetchBatch } = setup({
      rates: { primary: 'exalted', rates: { exalted: 1 } },
    });
    const { results, rowTotal, resultSet } = mountTradeDom(
      ['w-unpriced', 'w-weak', 'w-strong']
        .map((id) =>
          makeRowHtml(
            id,
            '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">500</span></span>',
          ),
        )
        .join(''),
    );
    const unpriced = makeWeapon('w-unpriced', { dps: 900, sockets: 2, quality: 20 });
    (unpriced.listing.price as { currency: string }).currency = 'mystery-orb';
    const weak = makeWeapon('w-weak', { dps: 300, sockets: 2, quality: 20, priceAmount: 100 });
    const strong = makeWeapon('w-strong', { dps: 600, sockets: 2, quality: 20, priceAmount: 100 });

    cache.ingestBatch([unpriced, weak, strong], { sourceSearchId: 's-np', league: 'Standard' });
    const batch = {
      searchId: 's-np',
      league: 'Standard',
      results: [unpriced, weak, strong],
      isNewSearch: true,
    };
    fetchBatch(batch);
    coordinator.apply(results);

    rowTotal.querySelector<HTMLElement>('.poexd-sort-popover [data-value="cp_ratio"]')!.click();
    expect(Array.from(resultSet.children).map((el) => el.getAttribute('data-id'))).toEqual([
      'w-strong',
      'w-weak',
      'w-unpriced',
    ]);
  });

  it('非裝備搜尋批次（如戒指／通貨）會自動隱藏武器、防具與權杖覆寫按鈕與裝備排序項目', () => {
    const { cache, coordinator, fetchBatch } = setup({
      runtime: createMemoryStorage().runtime,
    });
    const { results, rowTotal } = mountTradeDom(makeRowHtml('ring-1', ''));
    const ring = {
      id: 'ring-1',
      item: {
        realm: 'poe2',
        baseType: 'Prismatic Ring',
        typeLine: 'Prismatic Ring',
        explicitMods: ['+10% to all Elemental Resistances'],
      },
      listing: { price: { amount: 25, currency: 'exalted' } },
    };
    cache.ingestBatch([ring], { sourceSearchId: 's-ring', league: 'Standard' });
    const batch = { searchId: 's-ring', league: 'Standard', results: [ring], isNewSearch: true };
    fetchBatch(batch);
    coordinator.apply(results);

    expect(rowTotal.querySelector<HTMLElement>('.poexd-weapon-wrapper')?.style.display).toBe(
      'none',
    );
    expect(rowTotal.querySelector<HTMLElement>('.poexd-armour-wrapper')?.style.display).toBe(
      'none',
    );
    expect(rowTotal.querySelector<HTMLElement>('.poexd-sceptre-wrapper')?.style.display).toBe(
      'none',
    );
    expect(
      rowTotal.querySelector<HTMLElement>('.poexd-sort-popover [data-value="potential_dps"]')?.style
        .display,
    ).toBe('none');
    expect(
      rowTotal.querySelector<HTMLElement>('.poexd-sort-popover [data-value="cp_ratio"]')?.style
        .display,
    ).toBe('none');
    expect(
      rowTotal.querySelector<HTMLElement>('.poexd-sort-popover [data-value="price_asc"]')?.style
        .display,
    ).toBe('');
  });

  it('0% 品質與 0 孔裝備懸停卡顯示 0% → 20%、省略「已插 0」，並為小額神聖石總成本附上次通貨換算', () => {
    const { cache, coordinator, fetchBatch } = setup({
      runtime: createMemoryStorage().runtime,
      rates: {
        primary: 'divine',
        rates: {
          divine: 1,
          exalted: 0.01,
          artificers: 0.02,
          whetstone: 0.005,
          'perfect-iron-rune': 0.05,
        },
      },
      prices: { 'w-q0': 0.02 },
    });
    const { results } = mountTradeDom(
      makeRowHtml(
        'w-q0',
        '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">400</span></span>',
      ),
    );
    const wQ0 = makeWeapon('w-q0', { dps: 400, sockets: 0, quality: 0, priceAmount: 2 });
    cache.ingestBatch([wQ0], { sourceSearchId: 's-q0', league: 'Standard' });
    const batch = { searchId: 's-q0', league: 'Standard', results: [wQ0], isNewSearch: true };
    fetchBatch(batch);
    coordinator.apply(results);

    const inline = document.querySelector<HTMLElement>('[data-id="w-q0"] .poexd-inline-override')!;
    inline.dispatchEvent(new MouseEvent('mouseenter'));
    const popoverText = document.querySelector('.poexd-override-popover')?.textContent ?? '';
    expect(popoverText).toContain('品質 0% → 20%');
    expect(popoverText).toContain('0 孔 → 可打孔至 2 孔');
    expect(popoverText).not.toContain('已插 0');
    expect(popoverText).toContain('≈');
    expect(popoverText).toContain('崇高石');
  });

  it('單層分組選單顯示群組標題與 1 孔混插區塊、關閉鈕與外部點擊皆可關閉，且非保護防具批次隱藏保護選項', () => {
    const { cache, coordinator, fetchBatch } = setup({
      runtime: createMemoryStorage().runtime,
    });
    const { results, rowTotal } = mountTradeDom(
      makeRowHtml(
        'w1',
        '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">400</span></span>',
      ) +
        makeRowHtml(
          'sh1',
          '<span data-field="ar" class="s lc">護甲<span class="colourAugmented">400</span></span>',
        ),
    );
    const w1 = makeWeapon('w1', { dps: 400, sockets: 2, quality: 20 });
    const sh1 = makeShield('sh1', 26, 400);
    cache.ingestBatch([w1, sh1], { sourceSearchId: 's-tabs', league: 'Standard' });
    const batch = { searchId: 's-tabs', league: 'Standard', results: [w1, sh1], isNewSearch: true };
    fetchBatch(batch);
    coordinator.apply(results);

    const weaponBtn = rowTotal.querySelector<HTMLButtonElement>('.poexd-weapon-btn')!;
    const weaponPopover = rowTotal.querySelector<HTMLElement>('.poexd-weapon-popover')!;
    expect(weaponPopover.querySelector('[data-segment-key="mode"]')).toBeNull();

    // 開啟武器單層選單：同時顯示「自動推導」與「指定符文」群組標題、說明卡與 1 孔混插區塊
    weaponBtn.click();
    const weaponGroupLabels = Array.from(
      weaponPopover.querySelectorAll('.poexd-popover-group .poexd-popover-group-label'),
    ).map((el) => el.textContent);
    expect(weaponGroupLabels).toEqual(['自動推導', '指定符文']);
    expect(weaponPopover.querySelector('.poexd-popover-help-tip')?.textContent).toContain(
      '指定符文',
    );
    expect(
      weaponPopover.querySelector('.poexd-popover-toggle-row .poexd-popover-group-label')
        ?.textContent,
    ).toBe('可選 1 孔混插');
    weaponBtn.click();
    expect(weaponPopover.classList.contains('poexd-open')).toBe(false);

    // 非保護防具批次應隱藏防具選單中的 auto_ward / ward_flat / ward_pct
    const armourPopover = rowTotal.querySelector<HTMLElement>('.poexd-armour-popover')!;
    expect(
      armourPopover.querySelector<HTMLElement>('[data-value="auto_ward"]')?.style.display,
    ).toBe('none');
    expect(
      armourPopover.querySelector<HTMLElement>('[data-value="ward_flat"]')?.style.display,
    ).toBe('none');
    expect(armourPopover.querySelector<HTMLElement>('[data-value="ward_pct"]')?.style.display).toBe(
      'none',
    );

    // 單層防具選單不再出現模式分頁，直接同時展示「自動推導」與「指定增幅」分組，選取 block_15 後維持開啟，按關閉鈕與外部點擊皆可關閉
    const armourBtn = rowTotal.querySelector<HTMLButtonElement>('.poexd-armour-btn')!;
    expect(armourPopover.querySelector('[data-segment-key="mode"]')).toBeNull();
    armourBtn.click();
    armourPopover.querySelector<HTMLElement>('[data-value="block_15"]')!.click();
    expect(armourPopover.classList.contains('poexd-open')).toBe(true);
    const autoGroup = armourPopover.querySelector<HTMLElement>(
      '.poexd-popover-group[data-group="auto"]',
    )!;
    const manualGroup = armourPopover.querySelector<HTMLElement>(
      '.poexd-popover-group[data-group="manual"]',
    )!;
    expect(autoGroup.hasAttribute('data-poexd-hidden')).toBe(false);
    expect(manualGroup.hasAttribute('data-poexd-hidden')).toBe(false);
    // 透過標頭關閉按鈕關閉
    armourPopover.querySelector<HTMLButtonElement>('.poexd-popover-close-btn')!.click();
    expect(armourPopover.classList.contains('poexd-open')).toBe(false);
    expect(armourBtn.getAttribute('aria-expanded')).toBe('false');
    // 重開 -> 點外部關閉
    armourBtn.click();
    expect(armourPopover.classList.contains('poexd-open')).toBe(true);
    document.body.click();
    expect(armourPopover.classList.contains('poexd-open')).toBe(false);
  });

  it('即使防具預設停在 auto_ward，無符文保護裝備批次仍不會誤判 hasWard 而顯示其他保護選項', () => {
    const { cache, coordinator, fetchBatch } = setup({
      runtime: createMemoryStorage({ armourKey: 'auto_ward', armourTier: 'perfect' }).runtime,
    });
    const { results, rowTotal } = mountTradeDom(
      makeRowHtml(
        'sh1',
        '<span data-field="ar" class="s lc">護甲<span class="colourAugmented">400</span></span>',
      ),
    );
    const sh1 = makeShield('sh1', 26, 400);
    cache.ingestBatch([sh1], { sourceSearchId: 's-no-ward', league: 'Standard' });
    const batch = { searchId: 's-no-ward', league: 'Standard', results: [sh1], isNewSearch: true };
    fetchBatch(batch);
    coordinator.apply(results);

    const armourPopover = rowTotal.querySelector<HTMLElement>('.poexd-armour-popover')!;
    // 僅保留目前選中的 auto_ward，其餘 ward_flat / ward_pct 與排序 potential_ward 仍應隱藏
    expect(
      armourPopover.querySelector<HTMLElement>('[data-value="ward_flat"]')?.style.display,
    ).toBe('none');
    expect(armourPopover.querySelector<HTMLElement>('[data-value="ward_pct"]')?.style.display).toBe(
      'none',
    );
    expect(
      rowTotal.querySelector<HTMLElement>('.poexd-sort-popover [data-value="potential_ward"]')
        ?.style.display,
    ).toBe('none');
  });
});

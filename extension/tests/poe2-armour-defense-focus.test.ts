// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ResultOrderingCoordinator } from '@/entrypoints/content/logic/result-ordering-coordinator';
import type { PersistedRuneSelection } from '@/utils/poe2-item-normalizer';
import { createRuneOverrideRuntime, type RuneOverrideRuntime } from '@/utils/rune-override-runtime';
import { createFakeRuneOverrideHost } from '@/utils/rune-override-runtime/fake-host';
import { setActiveDisplayLocale } from '@/utils/i18n';
import {
  DEFAULT_UI_RUNE_SELECTION,
  getArmourPrimaryMetric,
  materializeRuneSelection,
  normalizePoe2Item,
  parsePersistedRuneSelection,
  type ArmourNormalizedStats,
  type RuneOverrideSelection,
} from '@/utils/poe2-item-normalizer';
import { buildBoardOverrideMetrics } from '@/utils/result-board/board-override';
import { TradeResultCache } from '@/utils/trade-result-cache';

function makePureEvasionChest(id: string) {
  // 對應實機案例 "Pain Wrap 符鍛走私者外套"：純閃避 + 符文保護（0 護甲 / 0 護盾）
  return {
    id,
    item: {
      realm: 'poe2',
      baseType: 'Runeforged Coat',
      typeLine: 'Runeforged Coat',
      icon: 'https://web.poecdn.com/image/Art/2DItems/Armours/BodyArmours/BodyDex1.png',
      sockets: [],
      properties: [
        { name: 'Evasion Rating', type: 17, values: [['471', 1]] },
        { name: 'Ward', type: 54, values: [['70', 1]] },
      ],
      explicitMods: ['+15 to Evasion Rating', '26% increased Evasion Rating'],
      runeMods: [],
      extended: { ev: 565, ward: 84 },
    },
    listing: { price: { amount: 1, currency: 'alch' } },
  };
}

function makeHybridEvEsChest(id: string, ev: number, es: number) {
  return {
    id,
    item: {
      realm: 'poe2',
      baseType: 'Expert Waxed Jacket',
      typeLine: 'Expert Waxed Jacket',
      icon: 'https://web.poecdn.com/image/Art/2DItems/Armours/BodyArmours/BodyDexInt1.png',
      sockets: [],
      properties: [
        { name: 'Evasion Rating', type: 17, values: [[String(ev), 1]] },
        { name: 'Energy Shield', type: 18, values: [[String(es), 1]] },
      ],
      explicitMods: ['30% increased Evasion and Energy Shield'],
      runeMods: [],
      extended: { ev, es },
    },
    listing: { price: { amount: 50, currency: 'exalted' } },
  };
}

function mountDom(rowsHtml: string) {
  document.body.innerHTML = `
    <div id="trade">
      <div class="results">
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
  };
}

function makeMemoryStorage(initial: PersistedRuneSelection | null = null) {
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

describe('PoE 2 防具「關注防禦（defenseFocus）」計分、拆解分項與語境選單', () => {
  let coordinator: ResultOrderingCoordinator | undefined;

  beforeEach(() => {
    setActiveDisplayLocale('zh-TW');
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  afterEach(() => {
    coordinator?.cleanup();
    coordinator = undefined;
  });

  it('純閃避胸甲在預設 auto_def 僅以原生閃避評分，選擇 2× 完美鍛鐵（744）而非為了假護甲／護盾犧牲閃避（707）', () => {
    const raw = makePureEvasionChest('pain-wrap').item;
    const stats = normalizePoe2Item(raw, DEFAULT_UI_RUNE_SELECTION) as ArmourNormalizedStats;
    expect(stats).not.toBeNull();
    expect(stats.potential.evasion).toBe(744);
    expect(stats.potential.armour).toBe(0);
    expect(stats.potential.energyShield).toBe(0);
    expect(stats.plan).toEqual([expect.objectContaining({ name: 'Perfect Iron Rune', count: 2 })]);
  });

  it('雙防胸甲切換 defenseFocus 僅追能量護盾時，配符只最大化能量護盾而不被閃避牽引', () => {
    // 低閃避高護盾雙防胸甲：EV=120（基準加很多 EV）, ES=260（2×鍛鐵比基準多 ES）
    const raw = makeHybridEvEsChest('hyb', 120, 260).item;
    const autoAll = normalizePoe2Item(raw, DEFAULT_UI_RUNE_SELECTION) as ArmourNormalizedStats;
    const esOnlyConfig: RuneOverrideSelection = {
      ...DEFAULT_UI_RUNE_SELECTION,
      armourRune: { ...DEFAULT_UI_RUNE_SELECTION.armourRune, defenseFocus: ['es'] },
    };
    const esOnly = normalizePoe2Item(raw, esOnlyConfig) as ArmourNormalizedStats;

    // 不鎖定時 EV+ES 合計基準較高；鎖定只追 ES 時 2× 完美鍛鐵的 ES 更高
    expect(autoAll.plan.some((p) => p.name === 'Rune of Foundations')).toBe(true);
    expect(esOnly.potential.energyShield).toBeGreaterThan(autoAll.potential.energyShield);
    expect(esOnly.plan).toEqual([expect.objectContaining({ name: 'Perfect Iron Rune', count: 2 })]);
  });

  it('持久化解析正規化 armourDefenseFocus（單／雙選保留，全選三項自動歸一化回預設原生）', () => {
    expect(parsePersistedRuneSelection({ armourDefenseFocus: ['es', 'armour'] })).toEqual({
      armourDefenseFocus: ['armour', 'es'],
    });
    expect(
      parsePersistedRuneSelection({ armourDefenseFocus: ['armour', 'evasion', 'es'] }),
    ).toBeNull();

    const mat = materializeRuneSelection({
      armourKey: 'auto_def',
      armourDefenseFocus: ['es'],
    });
    expect(mat.armourRune.defenseFocus).toEqual(['es']);
  });

  it('單防批次隱藏「關注防禦」列；雙防批次顯示多選切換、更新按鈕簡稱並於拆解卡顯示覆寫後三防分項', () => {
    const mem = makeMemoryStorage();
    const cache = new TradeResultCache();
    const priceSource = { isPriceAvailable: () => true, getPrimaryPrice: () => 50 };
    coordinator = new ResultOrderingCoordinator({
      version: 'poe2',
      doc: document,
      cache,
      priceSource,
      runtime: mem.runtime,
    });
    const fetchBatch = coordinator.onFetchBatch.bind(coordinator);

    // 1. 純閃避單防批次 -> 隱藏「關注防禦」列
    const pureEv = makePureEvasionChest('ev-only');
    const { results, rowTotal } = mountDom(
      `<div class="row" data-id="ev-only"><div class="middle"><div class="itemPopupAdditional"><span data-field="ev" class="s lc">閃避<span class="colourAugmented">565</span></span></div></div></div>`,
    );
    cache.ingestBatch([pureEv], { sourceSearchId: 's-ev', league: 'Standard' });
    const b1 = { searchId: 's-ev', league: 'Standard', results: [pureEv], isNewSearch: true };
    fetchBatch(b1);
    coordinator.apply(results);

    const focusRow = rowTotal.querySelector<HTMLElement>(
      '.poexd-armour-popover [data-segment-key="defenseFocus"]',
    )!;
    expect(focusRow.getAttribute('data-poexd-hidden')).toBe('1');
    expect(
      document.querySelector('[data-id="ev-only"] [data-field="ev"] .poexd-inline-override')
        ?.textContent,
    ).toBe('→744');

    // 2. 改為閃避＋能量護盾雙防批次 -> 顯示「關注防禦」（只亮 閃避／護盾，隱藏無裝備的護甲）
    const hyb = makeHybridEvEsChest('hyb-1', 120, 260);
    document.querySelector('.resultset')!.innerHTML =
      `<div class="row" data-id="hyb-1"><div class="middle"><div class="itemPopupAdditional">` +
      `<span data-field="ev" class="s lc">閃避<span class="colourAugmented">120</span></span>` +
      `<span data-field="es" class="s lc">能量護盾<span class="colourAugmented">260</span></span>` +
      `</div></div></div>`;
    cache.ingestBatch([hyb], { sourceSearchId: 's-hyb', league: 'Standard' });
    const b2 = { searchId: 's-hyb', league: 'Standard', results: [hyb], isNewSearch: true };
    fetchBatch(b2);
    coordinator.apply(results);

    const focusRow2 = rowTotal.querySelector<HTMLElement>(
      '.poexd-armour-popover [data-segment-key="defenseFocus"]',
    )!;
    expect(focusRow2.hasAttribute('data-poexd-hidden')).toBe(false);
    expect(focusRow2.querySelector<HTMLElement>('[data-segment-val="armour"]')?.style.display).toBe(
      'none',
    );
    expect(
      focusRow2.querySelector<HTMLElement>('[data-segment-val="evasion"]')?.style.display,
    ).toBe('');
    expect(focusRow2.querySelector<HTMLElement>('[data-segment-val="es"]')?.style.display).toBe('');

    // 懸停拆解卡的「覆寫後」應含三防分項（護甲／閃避／能量護盾）
    const esBadge = document.querySelector<HTMLElement>(
      '[data-id="hyb-1"] [data-field="es"] .poexd-inline-override',
    )!;
    esBadge.dispatchEvent(new MouseEvent('mouseenter'));
    const hoverText = document.querySelector('.poexd-override-popover')?.textContent ?? '';
    expect(hoverText).toContain('護甲');
    expect(hoverText).toContain('閃避');
    expect(hoverText).toContain('能量護盾');
    esBadge.dispatchEvent(new MouseEvent('mouseleave'));

    // 點「護盾」聚焦 -> 按鈕變「最佳護盾」、存入 storage、並重新以 ES 最佳化配符
    focusRow2.querySelector<HTMLButtonElement>('[data-segment-val="es"]')!.click();
    expect(rowTotal.querySelector('.poexd-armour-btn .poexd-btn-label')?.textContent).toBe(
      '最佳護盾',
    );
    expect(mem.current?.armourDefenseFocus).toEqual(['es']);

    // 再點「閃避」集滿當前批次全部 2 種防禦 -> 自動回歸預設「最佳防禦」
    focusRow2.querySelector<HTMLButtonElement>('[data-segment-val="evasion"]')!.click();
    expect(rowTotal.querySelector('.poexd-armour-btn .poexd-btn-label')?.textContent).toBe(
      '最佳防禦',
    );
    expect(mem.current?.armourDefenseFocus).toBeUndefined();
  });

  it('直接傳入全部三種 defenseFocus 仍比照正規化為原生維度計分（純閃避胸甲不扣閃避）', () => {
    const raw = makePureEvasionChest('pain-wrap-all3').item;
    const stats = normalizePoe2Item(raw, {
      ...DEFAULT_UI_RUNE_SELECTION,
      armourRune: {
        ...DEFAULT_UI_RUNE_SELECTION.armourRune,
        defenseFocus: ['armour', 'evasion', 'es'],
      },
    }) as ArmourNormalizedStats;
    expect(stats.potential.evasion).toBe(744);
    expect(stats.plan).toEqual([expect.objectContaining({ name: 'Perfect Iron Rune', count: 2 })]);
  });

  it('殘留持久化 defenseFocus 與當前批次不重疊時，點選另一可見防禦不會過早重置，直到全部可見防禦都被選中才歸零', async () => {
    const mem = makeMemoryStorage({
      armourKey: 'auto_def',
      armourTier: 'perfect',
      armourDefenseFocus: ['armour'],
    });
    const cache = new TradeResultCache();
    const priceSource = { isPriceAvailable: () => true, getPrimaryPrice: () => 50 };
    coordinator = new ResultOrderingCoordinator({
      version: 'poe2',
      doc: document,
      cache,
      priceSource,
      runtime: mem.runtime,
    });
    const fetchBatch = coordinator.onFetchBatch.bind(coordinator);
    await new Promise((resolve) => setTimeout(resolve, 0));

    const hyb = makeHybridEvEsChest('hyb-stale', 120, 260);
    const { results, rowTotal } = mountDom(
      `<div class="row" data-id="hyb-stale"><div class="middle"><div class="itemPopupAdditional">` +
        `<span data-field="ev" class="s lc">閃避<span class="colourAugmented">120</span></span>` +
        `<span data-field="es" class="s lc">能量護盾<span class="colourAugmented">260</span></span>` +
        `</div></div></div>`,
    );
    cache.ingestBatch([hyb], { sourceSearchId: 's-stale', league: 'Standard' });
    const batch = { searchId: 's-stale', league: 'Standard', results: [hyb], isNewSearch: true };
    fetchBatch(batch);
    coordinator.apply(results);

    const focusRow = rowTotal.querySelector<HTMLElement>(
      '.poexd-armour-popover [data-segment-key="defenseFocus"]',
    )!;
    // 殘留 armour + 批次 EV/ES -> 3 顆皆可見；點 evasion 應保留 ['armour', 'evasion']（尚有 es 未選）
    focusRow.querySelector<HTMLButtonElement>('[data-segment-val="evasion"]')!.click();
    expect(mem.current?.armourDefenseFocus).toEqual(['armour', 'evasion']);

    // 再點 es 才集滿全部可見選項 -> 重置回 undefined
    focusRow.querySelector<HTMLButtonElement>('[data-segment-val="es"]')!.click();
    expect(mem.current?.armourDefenseFocus).toBeUndefined();
  });

  it('非適用防禦焦點的護甲模式（none / auto_ward / block_percent）忽略 defenseFocus，不留下隱藏過濾', () => {
    const hyb = makeHybridEvEsChest('hyb-none', 120, 260);
    const matNone = materializeRuneSelection({
      armourKey: 'none',
      armourDefenseFocus: ['es'],
    });
    expect(matNone.armourRune.defenseFocus).toBeUndefined();

    // 即使外部直接構造帶 defenseFocus 的 none 設定，主指標與看板 potential_def 皆應維持完整總防禦
    const directNoneConfig: RuneOverrideSelection = {
      ...DEFAULT_UI_RUNE_SELECTION,
      armourRune: { type: 'none', defenseFocus: ['es'] },
    };
    const stats = normalizePoe2Item(hyb.item, directNoneConfig) as ArmourNormalizedStats;
    const primary = getArmourPrimaryMetric(stats, directNoneConfig);
    expect(primary.focus).toBeUndefined();
    expect(primary.value).toBe(stats.potential.totalDefense);

    const board = buildBoardOverrideMetrics(
      [
        {
          id: hyb.id,
          order: 0,
          name: 'Test Chest',
          typeLine: hyb.item.typeLine,
          price: hyb.listing.price,
          instantBuyout: false,
          seller: { account: 'seller', presence: 'online' },
        },
      ],
      (id) => (id === hyb.id ? hyb.item : undefined),
      directNoneConfig,
    );
    expect(board.byId.get(hyb.id)?.metrics.potential_def).toBe(stats.potential.totalDefense);
  });
});

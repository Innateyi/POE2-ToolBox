// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResultEnhancementHost } from '@/entrypoints/content/logic/result-enhancement-pipeline';
import { resetI18nStateForTests } from '@/utils/i18n';
import type { CurrencyRateSnapshot } from '@/utils/price-comparison';
import { createRuneOverrideRuntime } from '@/utils/rune-override-runtime';
import { createFakeRuneOverrideHost } from '@/utils/rune-override-runtime/fake-host';
import {
  createFakeHostHarness,
  makeFetchDetail,
  makePrefs,
  makeRowHtml,
  mountTradeDom,
  POE2_HYBRID_ARMOUR,
  POE2_WEAPON,
  rowIds,
} from './helpers/result-enhancement-harness';

const RATES: CurrencyRateSnapshot = { primary: 'exalted', rates: { exalted: 1, divine: 15 } };

const dpsRow = (id: string, dps: number) =>
  makeRowHtml(id, {
    withAdditional: `<span data-field="dps" class="s lc">DPS<span class="colourAugmented">${dps}</span></span>`,
  });

const armourRow = () =>
  makeRowHtml(POE2_HYBRID_ARMOUR.id, {
    withAdditional: [
      '<span data-field="ar" class="s lc s aug">護甲<span class="colourAugmented">492</span></span>',
      '<span data-field="ev" class="s lc s aug">閃避<span class="colourAugmented">448</span></span>',
    ].join(''),
  });

function pricedWeapon(id: string, dps: number, divines: number) {
  const weapon = POE2_WEAPON(id, dps);
  weapon.listing.price.amount = divines;
  return weapon;
}

function createPoe2Harness(
  loadRates?: (league: string) => Promise<CurrencyRateSnapshot | undefined>,
) {
  const runtime = createRuneOverrideRuntime({
    version: 'poe2',
    host: createFakeRuneOverrideHost(),
  });
  const harness = createFakeHostHarness({
    version: 'poe2',
    rates: RATES,
    loadRates,
    runeOverrideRuntime: runtime,
  });
  // 協調模組只在匯率變動後重算整個搜尋時讀取快取；計數即為重算次數
  const reevaluations = vi.spyOn(harness.cache, 'entriesForSearch');
  return { harness, runtime, reevaluations };
}

const inlineOverride = (id: string, field: string) =>
  document.querySelector(`[data-id="${id}"] [data-field="${field}"] .poexd-inline-override`);

describe('ResultEnhancementHost 結果排序與符文覆寫的單向流程', () => {
  let activeHost: ResultEnhancementHost | undefined;

  beforeEach(() => {
    resetI18nStateForTests('zh-TW');
    document.body.innerHTML = '';
    document.head.innerHTML = '';
  });

  afterEach(() => {
    activeHost?.cleanup();
    activeHost = undefined;
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('冷快取時不等匯率就顯示行內覆寫與工具列，匯率到達後只重算並重排一次', async () => {
    const rates = Promise.withResolvers<CurrencyRateSnapshot | undefined>();
    const { harness, reevaluations } = createPoe2Harness(() => rates.promise);
    activeHost = harness.host;
    const { rowTotal, resultSet } = mountTradeDom(dpsRow('pricey', 900) + dpsRow('bargain', 400));
    await harness.host.applyPreferences(
      makePrefs({ enableItemNormalizer: true, enablePriceComparison: true }),
    );

    const pending = harness.host.handleFetchResponse(
      makeFetchDetail(
        'q-cold',
        [pricedWeapon('pricey', 900, 40), pricedWeapon('bargain', 400, 1)],
        'trade2',
      ),
      'Standard',
    );

    // 匯率仍在載入：行內數值與工具列已就緒，性價比尚無依據所以維持官方順序
    expect(inlineOverride('pricey', 'dps')).not.toBeNull();
    expect(rowTotal!.querySelector('.poexd-weapon-btn')).not.toBeNull();
    rowTotal!.querySelector<HTMLElement>('.poexd-sort-popover [data-value="cp_ratio"]')!.click();
    expect(rowIds(resultSet)).toEqual(['pricey', 'bargain']);
    expect(reevaluations).not.toHaveBeenCalled();

    rates.resolve(RATES);
    await pending;

    expect(rowIds(resultSet)).toEqual(['bargain', 'pricey']);
    expect(reevaluations).toHaveBeenCalledTimes(1);
  });

  it('匯率已快取且內容未變時，翻頁與同聯盟新搜尋都只處理一次，不再整批重算', async () => {
    const { harness, reevaluations } = createPoe2Harness(async () => ({
      primary: RATES.primary,
      rates: { ...RATES.rates },
    }));
    activeHost = harness.host;
    mountTradeDom(dpsRow('w1', 400) + dpsRow('w2', 600) + dpsRow('w3', 800));
    await harness.host.applyPreferences(
      makePrefs({ enableItemNormalizer: true, enablePriceComparison: true }),
    );

    // 第一批：匯率從無到有，重算一次
    await harness.host.handleFetchResponse(
      makeFetchDetail('q-page', [POE2_WEAPON('w1', 400)], 'trade2'),
      'Standard',
    );
    expect(reevaluations).toHaveBeenCalledTimes(1);
    reevaluations.mockClear();

    // 同一搜尋翻頁：直接沿用快取匯率
    await harness.host.handleFetchResponse(
      makeFetchDetail('q-page', [POE2_WEAPON('w2', 600)], 'trade2'),
      'Standard',
    );
    expect(inlineOverride('w2', 'dps')).not.toBeNull();
    // 同聯盟新搜尋：重新載入的匯率內容相同
    await harness.host.handleFetchResponse(
      makeFetchDetail('q-next', [POE2_WEAPON('w3', 800)], 'trade2'),
      'Standard',
    );

    expect(harness.loadRates).toHaveBeenCalledTimes(2);
    expect(reevaluations).not.toHaveBeenCalled();
    expect(inlineOverride('w3', 'dps')).not.toBeNull();
  });

  it('舊聯盟搜尋的匯率較晚到達時，不會覆蓋已換到另一個聯盟的新搜尋所用的匯率', async () => {
    const pendingByLeague = new Map<string, PromiseWithResolvers<CurrencyRateSnapshot>>();
    let standardLoads = 0;
    const { harness, reevaluations } = createPoe2Harness((league) => {
      // 第一次載入 Standard 立即回應，之後每次都延後，由測試決定回應順序
      if (league === 'Standard' && standardLoads++ === 0) return Promise.resolve(RATES);
      const deferred = Promise.withResolvers<CurrencyRateSnapshot>();
      pendingByLeague.set(league, deferred);
      return deferred.promise;
    });
    activeHost = harness.host;
    const { rowTotal, resultSet } = mountTradeDom(dpsRow('pricey', 900) + dpsRow('bargain', 400));
    await harness.host.applyPreferences(
      makePrefs({ enableItemNormalizer: true, enablePriceComparison: true }),
    );
    await harness.host.handleFetchResponse(
      makeFetchDetail('q-std-0', [POE2_WEAPON('pricey', 900)], 'trade2'),
      'Standard',
    );

    // Standard 的新搜尋還在等匯率時，使用者已切到另一個聯盟重新搜尋
    const stale = harness.host.handleFetchResponse(
      makeFetchDetail('q-std-1', [POE2_WEAPON('pricey', 900)], 'trade2'),
      'Standard',
    );
    const current = harness.host.handleFetchResponse(
      makeFetchDetail(
        'q-hc',
        [pricedWeapon('pricey', 900, 40), pricedWeapon('bargain', 400, 1)],
        'trade2',
      ),
      'Hardcore',
    );
    pendingByLeague.get('Hardcore')!.resolve(RATES);
    await current;
    reevaluations.mockClear();
    pendingByLeague.get('Standard')!.resolve(RATES);
    await stale;

    expect(reevaluations).not.toHaveBeenCalled();
    rowTotal!.querySelector<HTMLElement>('.poexd-sort-popover [data-value="cp_ratio"]')!.click();
    expect(rowIds(resultSet)).toEqual(['bargain', 'pricey']);
  });

  it('換到匯率載入失敗的聯盟後切換偏好，不會拿上一個聯盟的匯率試算性價比', async () => {
    const { harness } = createPoe2Harness(async (league) =>
      league === 'Standard' ? RATES : undefined,
    );
    activeHost = harness.host;
    const { rowTotal, resultSet } = mountTradeDom(dpsRow('pricey', 900) + dpsRow('bargain', 400));
    const prefs = makePrefs({ enableItemNormalizer: true, enablePriceComparison: true });
    await harness.host.applyPreferences(prefs);
    await harness.host.handleFetchResponse(
      makeFetchDetail('q-std', [POE2_WEAPON('pricey', 900)], 'trade2'),
      'Standard',
    );
    await harness.host.handleFetchResponse(
      makeFetchDetail(
        'q-hc',
        [pricedWeapon('pricey', 900, 40), pricedWeapon('bargain', 400, 1)],
        'trade2',
      ),
      'Hardcore',
    );
    rowTotal!.querySelector<HTMLElement>('.poexd-sort-popover [data-value="cp_ratio"]')!.click();
    expect(rowIds(resultSet)).toEqual(['pricey', 'bargain']);

    await harness.host.applyPreferences({ ...prefs });

    // Hardcore 沒有匯率，性價比無從比較，維持官方順序
    expect(rowIds(resultSet)).toEqual(['pricey', 'bargain']);
  });

  it('同 searchId 重新搜尋時，原始順序與符文覆寫試算一起重設，不會殘留上一輪的裝備類型', async () => {
    const { harness } = createPoe2Harness();
    activeHost = harness.host;
    const { rowTotal, resultSet } = mountTradeDom(dpsRow('w1', 400));
    await harness.host.applyPreferences(
      makePrefs({ enableItemNormalizer: true, enablePriceComparison: true }),
    );
    await harness.host.handleFetchResponse(
      makeFetchDetail('q-same', [POE2_WEAPON('w1', 400)], 'trade2'),
      'Standard',
    );
    expect(inlineOverride('w1', 'dps')).not.toBeNull();

    harness.host.handleSearchResultSummary('q-same');
    expect(document.querySelectorAll('.poexd-inline-override')).toHaveLength(0);

    // 官方以同一個 searchId 回傳只有防具的新結果
    resultSet.innerHTML = armourRow();
    await harness.host.handleFetchResponse(
      makeFetchDetail('q-same', [POE2_HYBRID_ARMOUR], 'trade2'),
      'Standard',
    );

    const weaponWrapper = rowTotal!.querySelector<HTMLElement>('.poexd-weapon-wrapper')!;
    const armourWrapper = rowTotal!.querySelector<HTMLElement>('.poexd-armour-wrapper')!;
    expect(weaponWrapper.style.display).toBe('none');
    expect(armourWrapper.style.display).toBe('');
    expect(inlineOverride(POE2_HYBRID_ARMOUR.id, 'ar')).not.toBeNull();
  });

  it('開啟符文覆寫偏好時一次補上工具列、行內數值與屬性排序選項', async () => {
    const { harness } = createPoe2Harness();
    activeHost = harness.host;
    const { rowTotal } = mountTradeDom(dpsRow('w1', 400));
    await harness.host.applyPreferences(
      makePrefs({ enableItemNormalizer: false, enablePriceComparison: true }),
    );
    await harness.host.handleFetchResponse(
      makeFetchDetail('q-pref', [POE2_WEAPON('w1', 400)], 'trade2'),
      'Standard',
    );
    expect(rowTotal!.querySelector('.poexd-weapon-btn')).toBeNull();
    expect(inlineOverride('w1', 'dps')).toBeNull();

    await harness.host.applyPreferences(
      makePrefs({ enableItemNormalizer: true, enablePriceComparison: true }),
    );

    expect(rowTotal!.querySelector('.poexd-weapon-btn')).not.toBeNull();
    expect(inlineOverride('w1', 'dps')).not.toBeNull();
    expect(
      rowTotal!.querySelector('.poexd-sort-popover [data-value="potential_dps"]'),
    ).not.toBeNull();
  });
});

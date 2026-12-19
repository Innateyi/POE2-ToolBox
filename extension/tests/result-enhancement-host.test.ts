// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResultEnhancementHost } from '@/entrypoints/content/logic/result-enhancement-pipeline';
import {
  RESULT_EXTERNAL_LINKS_CLASS,
  RESULT_LEFT_ACTIONS_CLASS,
  RESULT_LEFT_ACTIONS_SECONDARY_CLASS,
  RESULT_MOD_HOVER_GUIDE_ATTR,
  RESULT_MOD_QUICK_FILTER_ACTIONS_CLASS,
  RESULT_MOD_QUICK_FILTER_BUTTON_CLASS,
  RESULT_MOD_QUICK_FILTER_HOST_CLASS,
  RESULT_MOD_QUICK_FILTER_OFFSET_VAR,
  RESULT_MOD_RANGES_ATTR,
  RESULT_PIN_BUTTON_CLASS,
  RESULT_PINNED_ROW_CLASS,
  RESULT_POB_COPY_BUTTON_CLASS,
} from '@/entrypoints/content/logic/result-enhancement-styles';
import { resolveQuickFilterActionsOffsetPx } from '@/entrypoints/content/logic/result-mod-quick-filter';
import { resetI18nStateForTests, setActiveDisplayLocale } from '@/utils/i18n';
import { RESULT_MOD_ENGLISH_SUBTITLE_CLASS } from '@/utils/market-result-translator';
import type { CurrencyRateSnapshot } from '@/utils/price-comparison';
import { setSimilarBatchActive } from '@/utils/similar-search-ids';
import {
  RARE_ITEM,
  TW_ITEM,
  POE2_WEAPON,
  POE2_HYBRID_ARMOUR,
  makeFetchDetail,
  makePrefs,
  rowIds,
  createFakeHostHarness,
  mountTradeDom,
  makeRowHtml,
  getVisibleSortValues,
  flushMicrotasks,
} from './helpers/result-enhancement-harness';

describe('ResultEnhancementHost', () => {
  let activeHost: ResultEnhancementHost | undefined;

  beforeEach(() => {
    resetI18nStateForTests('zh-TW');
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    activeHost = undefined;
  });

  afterEach(() => {
    activeHost?.cleanup();
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('單次解析 /fetch 並寫入 TradeResultCache，在匯率載入完成前即完成 PoB / PoEDB / 釘選掛載', async () => {
    let resolveRates!: (snapshot: CurrencyRateSnapshot) => void;
    const harness = createFakeHostHarness();
    harness.loadRates.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRates = resolve;
        }),
    );
    activeHost = harness.host;
    mountTradeDom(makeRowHtml('r1'));
    await harness.host.applyPreferences(makePrefs());

    const fetchPromise = harness.host.handleFetchResponse(
      makeFetchDetail('q1', [
        {
          id: 'r1',
          item: RARE_ITEM,
          listing: { hideout_token: 'secret-token', price: { amount: 200, currency: 'chaos' } },
        },
      ]),
      'Standard',
    );

    // 匯率尚未回傳前，TradeResultCache 已有資料且不需等待匯率即可使用
    expect(harness.cache.get('r1')?.sourceSearchId).toBe('q1');
    expect(harness.cache.get('r1')?.league).toBe('Standard');
    expect(harness.loadRates).toHaveBeenCalledTimes(1);

    resolveRates({ primary: 'chaos', rates: { chaos: 1, divine: 200 } });
    await fetchPromise;

    expect(
      document.querySelector(`[data-id="r1"] .${RESULT_POB_COPY_BUTTON_CLASS}`),
    ).not.toBeNull();
    expect(document.querySelector(`[data-id="r1"] .${RESULT_EXTERNAL_LINKS_CLASS}`)).not.toBeNull();
    expect(document.querySelector(`[data-id="r1"] .${RESULT_PIN_BUTTON_CLASS}`)).not.toBeNull();
    expect(document.querySelector('[data-id="r1"] .poexd-price-comparison')?.textContent).toContain(
      '≈ 1',
    );

    const priceStyle = document.getElementById('poexd-price-comparison-style');
    expect(priceStyle?.textContent).toContain('background-color: oklch(0.2393 0 0)');
    expect(priceStyle?.textContent).not.toMatch(/#[0-9a-fA-F]{3,8}/);
  });

  it('支援價格換算開關、非國際服停用、語系即時切換與 PoE 1 價格排序', async () => {
    const harness = createFakeHostHarness({
      rates: { primary: 'chaos', rates: { chaos: 1, divine: 150 } },
    });
    activeHost = harness.host;
    const { rowTotal, resultSet } = mountTradeDom(
      makeRowHtml('exp') + makeRowHtml('unpriced') + makeRowHtml('cheap'),
    );
    await harness.host.applyPreferences(makePrefs({ enablePriceComparison: true }));

    await harness.host.handleFetchResponse(
      makeFetchDetail('ctrl-poe1', [
        { id: 'exp', listing: { price: { amount: 2, currency: 'divine' } }, item: RARE_ITEM },
        { id: 'unpriced', listing: {}, item: RARE_ITEM },
        { id: 'cheap', listing: { price: { amount: 150, currency: 'chaos' } }, item: RARE_ITEM },
      ]),
      'Standard',
    );

    const toolbar = rowTotal!.querySelector('.poexd-total-controls');
    expect(toolbar).not.toBeNull();
    expect(getVisibleSortValues(toolbar)).toEqual(['default', 'price_asc', 'price_desc']);

    // 透過工具列下拉選單選擇 price_asc / price_desc / default
    toolbar!.querySelector<HTMLElement>('.poexd-sort-btn')!.click();
    expect(toolbar!.querySelector('.poexd-sort-popover')?.classList.contains('poexd-open')).toBe(
      true,
    );
    toolbar!.querySelector<HTMLElement>('.poexd-sort-popover [data-value="price_asc"]')!.click();
    expect(rowIds(resultSet)).toEqual(['cheap', 'exp', 'unpriced']);

    toolbar!.querySelector<HTMLElement>('.poexd-sort-popover [data-value="price_desc"]')!.click();
    expect(rowIds(resultSet)).toEqual(['exp', 'cheap', 'unpriced']);

    toolbar!.querySelector<HTMLElement>('.poexd-sort-popover [data-value="default"]')!.click();
    expect(rowIds(resultSet)).toEqual(['exp', 'unpriced', 'cheap']);

    // 語系切換更新價格換算提示與貨幣名稱
    setActiveDisplayLocale('en');
    await harness.host.applyPreferences(makePrefs({ enablePriceComparison: true }));
    const imgEn = document.querySelector<HTMLImageElement>(
      '[data-id="cheap"] .poexd-price-comparison img',
    );
    expect(imgEn?.alt).toBe('Divine Orb');

    // 停用價格換算顯示後只移除行內換算標籤，排序工具列與價格排序仍常駐可用；再重新開啟時直接重繪不重複抓匯率
    const loadCallsBeforeToggle = harness.loadRates.mock.calls.length;
    await harness.host.applyPreferences(makePrefs({ enablePriceComparison: false }));
    expect(document.querySelector('.poexd-price-comparison')).toBeNull();
    expect(rowTotal!.querySelector('.poexd-total-controls')).not.toBeNull();
    rowTotal!.querySelector<HTMLElement>('.poexd-sort-popover [data-value="price_asc"]')!.click();
    expect(rowIds(resultSet)).toEqual(['cheap', 'exp', 'unpriced']);

    await harness.host.applyPreferences(makePrefs({ enablePriceComparison: true }));
    expect(document.querySelectorAll('.poexd-price-comparison').length).toBeGreaterThan(0);
    expect(harness.loadRates.mock.calls.length).toBe(loadCallsBeforeToggle);

    // 非國際服不取匯率也不顯示換算與排序工具列
    harness.host.cleanup();
    const twHarness = createFakeHostHarness({
      pageContext: {
        origin: 'https://pathofexile.tw',
        href: 'https://pathofexile.tw/trade/search/Standard/tw1',
        isPriceConversionSupported: false,
      },
    });
    activeHost = twHarness.host;
    const twDom = mountTradeDom(makeRowHtml('tw-1'));
    await twHarness.host.applyPreferences(makePrefs({ enablePriceComparison: true }));
    await twHarness.host.handleFetchResponse(
      makeFetchDetail('tw1', [
        { id: 'tw-1', listing: { price: { amount: 5, currency: 'chaos' } }, item: RARE_ITEM },
      ]),
      '亡焰咒海',
    );
    expect(twHarness.loadRates).not.toHaveBeenCalled();
    expect(twDom.rowTotal!.querySelector('.poexd-total-controls')).toBeNull();
  });

  it('PoE 2 符文標準化渲染行內覆寫與打孔標籤、切換符文即時重算，並支援屬性與性價比排序', async () => {
    const harness = createFakeHostHarness({
      version: 'poe2',
      rates: { primary: 'exalted', rates: { exalted: 1, divine: 15 } },
    });
    activeHost = harness.host;
    const { rowTotal, resultSet } = mountTradeDom(
      makeRowHtml('low-dps', {
        withAdditional:
          '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">400</span></span>',
      }) +
        makeRowHtml('high-dps', {
          withAdditional:
            '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">900</span></span>',
        }) +
        makeRowHtml('hybrid-armour-1', {
          withAdditional: [
            '<span data-field="ar" class="s lc s aug">護甲<span class="colourAugmented">492</span></span>',
            '<span data-field="ev" class="s lc s aug">閃避<span class="colourAugmented">448</span></span>',
            '<span data-field="es" class="s lc s invisible">能量護盾<span class="colourDefault"></span></span>',
          ].join(''),
        }),
    );

    await harness.host.applyPreferences(
      makePrefs({ enableItemNormalizer: true, enablePriceComparison: true }),
    );
    await harness.host.handleFetchResponse(
      makeFetchDetail(
        'q-poe2',
        [POE2_WEAPON('low-dps', 400), POE2_WEAPON('high-dps', 900), POE2_HYBRID_ARMOUR],
        'trade2',
      ),
      'Standard',
    );

    const hybridRow = document.querySelector('[data-id="hybrid-armour-1"]')!;
    const override = (field: string) =>
      hybridRow.querySelector<HTMLElement>(`[data-field="${field}"] .poexd-inline-override`);
    const arOverride = override('ar')!;
    expect(arOverride.textContent).toBe('→642');
    arOverride.dispatchEvent(new MouseEvent('mouseenter'));
    expect(document.querySelector('.poexd-override-popover')?.textContent).toContain('2');
    arOverride.dispatchEvent(new MouseEvent('mouseleave'));
    expect(override('ev')?.textContent).toBe('→585');
    expect(override('es')).toBeNull();
    expect(hybridRow.querySelector('.left > .poexd-left-badges')).toBeNull();
    const normStyle = document.getElementById('poexd-normalized-stats-style-v2');
    expect(normStyle?.textContent).toContain('.poexd-inline-override::before');
    expect(normStyle?.textContent).toContain('content: none !important');

    // 透過工具列切換防具符文為手動高階 18% -> 從 TradeResultCache 重算並原地更新
    const toolbar = rowTotal!.querySelector('.poexd-total-controls')!;
    expect(toolbar.querySelector('.poexd-weapon-btn')).not.toBeNull();
    expect(toolbar.querySelector('.poexd-armour-btn')).not.toBeNull();
    const pickArmour = (selector: string) =>
      toolbar.querySelector<HTMLElement>(`.poexd-armour-popover ${selector}`)!.click();
    pickArmour('[data-segment-val="greater"]');
    pickArmour('[data-value="def_pct"]');
    expect(override('ar')?.textContent).toBe('→627');
    expect(hybridRow.querySelectorAll('[data-field="ar"] .poexd-inline-override')).toHaveLength(1);

    // 依 potential_dps 排序
    toolbar.querySelector<HTMLElement>('.poexd-sort-popover [data-value="potential_dps"]')!.click();
    expect(rowIds(resultSet)[0]).toBe('high-dps');

    // 關閉 enableItemNormalizer -> 還原順序、移除前導符文按鈕與覆寫標籤，保留價格排序
    await harness.host.applyPreferences(
      makePrefs({ enableItemNormalizer: false, enablePriceComparison: true }),
    );
    expect(rowIds(resultSet)).toEqual(['low-dps', 'high-dps', 'hybrid-armour-1']);
    expect(rowTotal!.querySelector('.poexd-weapon-btn')).toBeNull();
    expect(document.querySelectorAll('.poexd-inline-override')).toHaveLength(0);
    expect(document.querySelectorAll('.poexd-left-badges')).toHaveLength(0);
    expect(getVisibleSortValues(rowTotal!.querySelector('.poexd-total-controls'))).toEqual([
      'default',
      'price_asc',
      'price_desc',
    ]);
  });

  it('增量重排採 LIS 最小移動、保留 Vue 註解錨點，且支援官方欄位點擊與同 searchId 重搜重置順序', async () => {
    const harness = createFakeHostHarness({
      rates: { primary: 'chaos', rates: { chaos: 1 } },
    });
    activeHost = harness.host;
    const { rowTotal, resultSet } = mountTradeDom(
      makeRowHtml('a') + makeRowHtml('b') + makeRowHtml('c'),
    );
    const anchor = document.createComment('v-for-anchor');
    resultSet.appendChild(anchor);

    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(cb);
      return frames.length;
    });

    await harness.host.applyPreferences(makePrefs({ enablePriceComparison: true }));
    harness.host.init();
    frames.splice(0).forEach((cb) => cb(0));

    await harness.host.handleFetchResponse(
      makeFetchDetail('q-lis', [
        { id: 'a', listing: { price: { amount: 100, currency: 'chaos' } }, item: RARE_ITEM },
        { id: 'b', listing: { price: { amount: 200, currency: 'chaos' } }, item: RARE_ITEM },
        { id: 'c', listing: { price: { amount: 300, currency: 'chaos' } }, item: RARE_ITEM },
      ]),
      'Standard',
    );
    rowTotal!.querySelector<HTMLElement>('.poexd-sort-popover [data-value="price_asc"]')!.click();

    // 新增更便宜的列 d -> LIS 只移動 1 個節點並保留 anchor 在最後
    const rowD = document.createElement('div');
    rowD.className = 'row';
    rowD.setAttribute('data-id', 'd');
    const insertSpy = vi.spyOn(resultSet, 'insertBefore');
    resultSet.insertBefore(rowD, anchor);
    insertSpy.mockClear();

    await harness.host.handleFetchResponse(
      makeFetchDetail('q-lis', [
        { id: 'd', listing: { price: { amount: 25, currency: 'chaos' } }, item: RARE_ITEM },
      ]),
      'Standard',
    );
    expect(insertSpy).toHaveBeenCalledTimes(1);
    expect(rowIds(resultSet)).toEqual(['d', 'a', 'b', 'c']);
    const nodes = Array.from(resultSet.childNodes);
    expect(nodes.indexOf(resultSet.children[3])).toBeLessThan(nodes.indexOf(anchor));

    // 點擊官方可排序欄位 -> 退回 default
    const officialMod = document.querySelector<HTMLElement>('[data-id="a"] .s[data-field]')!;
    officialMod.click();
    expect(
      rowTotal!.querySelector('.poexd-sort-popover .poexd-selected')?.getAttribute('data-value'),
    ).toBe('default');

    // 同 searchId 重新搜尋（handleSearchResultSummary）-> 清空舊順序，官方新順序 c, a, b 生效
    harness.host.handleSearchResultSummary('q-lis');
    const [rC, rA, rB] = ['c', 'a', 'b'].map((id) => document.querySelector(`[data-id="${id}"]`)!);
    resultSet.replaceChildren(rC, rA, rB);
    await harness.host.handleFetchResponse(
      makeFetchDetail('q-lis', [
        { id: 'c', listing: { price: { amount: 300, currency: 'chaos' } }, item: RARE_ITEM },
        { id: 'a', listing: { price: { amount: 100, currency: 'chaos' } }, item: RARE_ITEM },
        { id: 'b', listing: { price: { amount: 200, currency: 'chaos' } }, item: RARE_ITEM },
      ]),
      'Standard',
    );
    expect(rowIds(resultSet)).toEqual(['c', 'a', 'b']);
  });

  it('PoB 複製與 PoEDB 外部連結共用快取字典，切斷跨層耦合且共享左上工具列容器', async () => {
    const harness = createFakeHostHarness({
      pageContext: { pageLocale: 'zh-TW' },
    });
    activeHost = harness.host;
    mountTradeDom(makeRowHtml('tw') + makeRowHtml('currency'));
    await harness.host.applyPreferences(
      makePrefs({
        enableResultPobCopy: true,
        enableResultExternalLinks: true,
        sidebarModulePinnedItems: false,
      }),
    );

    await harness.host.handleFetchResponse(
      makeFetchDetail('q-pob', [
        { id: 'tw', item: TW_ITEM, listing: {} },
        { id: 'currency', item: { typeLine: 'Chaos Orb', frameType: 5 }, listing: {} },
      ]),
      'Standard',
    );

    // 只有可匯出裝備有按鈕
    expect(document.querySelectorAll(`.${RESULT_POB_COPY_BUTTON_CLASS}`)).toHaveLength(1);
    expect(document.querySelectorAll(`.${RESULT_EXTERNAL_LINKS_CLASS}`)).toHaveLength(1);
    // PoB 與 PoEDB 是次要動作，放在左欄底部的次要列（compact-two 左欄只有 100px）
    const secondary = document.querySelector(`.${RESULT_LEFT_ACTIONS_SECONDARY_CLASS}`);
    expect(secondary?.querySelector(`.${RESULT_POB_COPY_BUTTON_CLASS}`)).not.toBeNull();
    expect(secondary?.querySelector(`.${RESULT_EXTERNAL_LINKS_CLASS}`)).not.toBeNull();

    // 先按 PoB 再按 PoEDB -> 共用同一個英文反查字典，只載入一次
    document.querySelector<HTMLButtonElement>(`.${RESULT_POB_COPY_BUTTON_CLASS}`)!.click();
    await flushMicrotasks();
    document.querySelector<HTMLButtonElement>(`.${RESULT_EXTERNAL_LINKS_CLASS} button`)!.click();
    await flushMicrotasks();

    expect(harness.loadLexicon).toHaveBeenCalledTimes(1);
    expect(harness.writeClipboard.mock.calls[0][0]).toContain('Opal Wand');
    expect(harness.openUrl).toHaveBeenCalledWith('https://poedb.tw/tw/Opal_Wand');

    // 關掉 PoEDB 不影響 PoB 與共用 .poexd-left-actions 容器；兩者都關掉才清容器與樣式
    await harness.host.applyPreferences(
      makePrefs({
        enableResultPobCopy: true,
        enableResultExternalLinks: false,
        sidebarModulePinnedItems: false,
      }),
    );
    expect(document.querySelector(`.${RESULT_EXTERNAL_LINKS_CLASS}`)).toBeNull();
    expect(document.querySelector(`.${RESULT_LEFT_ACTIONS_CLASS}`)).not.toBeNull();
    expect(document.getElementById('poexd-result-left-actions-style')).not.toBeNull();

    await harness.host.applyPreferences(
      makePrefs({
        enableResultPobCopy: false,
        enableResultExternalLinks: false,
        sidebarModulePinnedItems: false,
      }),
    );
    expect(document.querySelector(`.${RESULT_LEFT_ACTIONS_CLASS}`)).toBeNull();
    expect(document.getElementById('poexd-result-left-actions-style')).toBeNull();
  });

  it('釘選、PoB、PoEDB 與詞綴高亮屬 scope: always，在 live 與 live-search-primary 下維持運作，價格換算／快篩／排序完整清理', async () => {
    const harness = createFakeHostHarness();
    activeHost = harness.host;
    mountTradeDom(makeRowHtml('r1', { priceCurrencyIcon: true }) + makeRowHtml('r2'));
    await harness.host.applyPreferences(makePrefs());
    harness.host.handleSearchQuery('q-scope', {
      stats: [
        {
          filters: [
            { id: 'explicit.stat_3299347043' },
            { id: 'explicit.stat_disabled', disabled: true },
          ],
        },
      ],
    });
    await harness.host.handleFetchResponse(
      makeFetchDetail('q-scope', [
        {
          id: 'r1',
          item: RARE_ITEM,
          listing: { hideout_token: 'secret-jwt', price: { amount: 1, currency: 'alch' } },
        },
      ]),
      'Covens',
    );

    // search-normal 下 8 項功能都正常掛載
    expect(document.querySelector(`.${RESULT_PIN_BUTTON_CLASS}`)).not.toBeNull();
    expect(document.querySelector(`.${RESULT_POB_COPY_BUTTON_CLASS}`)).not.toBeNull();
    expect(document.querySelector(`.${RESULT_EXTERNAL_LINKS_CLASS}`)).not.toBeNull();
    expect(document.querySelector(`.${RESULT_MOD_QUICK_FILTER_ACTIONS_CLASS}`)).not.toBeNull();
    expect(document.querySelector('.poexd-filter-mod-highlight')).not.toBeNull();
    expect(document.querySelector('.poexd-total-controls')).not.toBeNull();

    // 切換為 live-search-primary -> 價格換算／快篩／排序清理，always（釘選、PoB、PoEDB、高亮）保留
    harness.host.setPageRole('live-search-primary');
    await harness.host.applyPreferences(makePrefs());
    expect(document.querySelector(`.${RESULT_MOD_QUICK_FILTER_ACTIONS_CLASS}`)).toBeNull();
    expect(document.querySelector('.poexd-price-comparison')).toBeNull();
    expect(document.querySelector('.poexd-total-controls')).toBeNull();
    expect(document.querySelector(`.${RESULT_POB_COPY_BUTTON_CLASS}`)).not.toBeNull();
    expect(document.querySelector(`.${RESULT_EXTERNAL_LINKS_CLASS}`)).not.toBeNull();
    expect(document.querySelector(`.${RESULT_PIN_BUTTON_CLASS}`)).not.toBeNull();
    expect(document.querySelector('.poexd-filter-mod-highlight')).not.toBeNull();

    // 切回 normal 再切換為 live 模式 -> 同樣不顯示價格換算／快篩／排序，保留 PoB、PoEDB、釘選與高亮
    harness.host.setPageRole('normal');
    harness.host.setPageMode('live');
    await harness.host.applyPreferences(makePrefs());
    expect(document.querySelector(`.${RESULT_MOD_QUICK_FILTER_ACTIONS_CLASS}`)).toBeNull();
    expect(document.querySelector('.poexd-price-comparison')).toBeNull();
    expect(document.querySelector('.poexd-total-controls')).toBeNull();
    expect(document.querySelector(`.${RESULT_POB_COPY_BUTTON_CLASS}`)).not.toBeNull();
    expect(document.querySelector(`.${RESULT_EXTERNAL_LINKS_CLASS}`)).not.toBeNull();
    expect(document.querySelector(`.${RESULT_PIN_BUTTON_CLASS}`)).not.toBeNull();
    expect(document.querySelector('.poexd-filter-mod-highlight')).not.toBeNull();

    // 在 live-search-primary 點釘選 -> 送出無 token 的快照並含通貨圖示
    document.querySelector<HTMLButtonElement>(`.${RESULT_PIN_BUTTON_CLASS}`)!.click();
    await flushMicrotasks();
    const snapshot = harness.pinnedItems.pin.mock.calls[0]![0] as PinnedItemSnapshot;
    expect(snapshot).toMatchObject({
      id: 'r1',
      league: 'Covens',
      sourceSearchId: 'q-scope',
      pinnedAt: 42,
      listing: {
        instantBuyout: true,
        price: { icon: 'https://web.poecdn.com/gen/image/alch.png', currencyName: 'Alch' },
      },
    });
    expect(JSON.stringify(snapshot)).not.toContain('secret-jwt');

    // 收到儲存層已釘選通知 -> 標記列與按鈕，再點一次取消釘選
    harness.emitPinned([snapshot]);
    expect(
      document.querySelector('[data-id="r1"]')?.classList.contains(RESULT_PINNED_ROW_CLASS),
    ).toBe(true);
    document.querySelector<HTMLButtonElement>(`.${RESULT_PIN_BUTTON_CLASS}`)!.click();
    await flushMicrotasks();
    expect(harness.pinnedItems.unpin).toHaveBeenCalledWith('r1');
  });

  it('詞綴快篩支援 +和 / -不、不冒泡、already-exists 使用 default tone、非搜尋表單網址停用並相容雙語副標', async () => {
    const harness = createFakeHostHarness();
    activeHost = harness.host;
    mountTradeDom(makeRowHtml('m1'), { compact: true });
    setActiveDisplayLocale('zh-TW');
    await harness.host.applyPreferences(makePrefs({ enableResultModQuickFilter: true }));

    expect(document.querySelectorAll(`.${RESULT_MOD_QUICK_FILTER_HOST_CLASS}`)).toHaveLength(1);
    const styleEl = document.getElementById('poexd-result-mod-quick-filter-style');
    expect(styleEl?.textContent).toContain(
      `:has(> .${RESULT_MOD_ENGLISH_SUBTITLE_CLASS}) > .${RESULT_MOD_QUICK_FILTER_ACTIONS_CLASS}`,
    );
    expect(styleEl?.textContent).toContain('line-height: normal !important;');

    const hostEl = document.querySelector(`.${RESULT_MOD_QUICK_FILTER_HOST_CLASS}`) as HTMLElement;
    expect(
      hostEl.querySelector(`.${RESULT_MOD_QUICK_FILTER_BUTTON_CLASS}[data-poexd-quick-group="and"]`)
        ?.textContent,
    ).toBe('+和');
    expect(
      hostEl.querySelector(`.${RESULT_MOD_QUICK_FILTER_BUTTON_CLASS}[data-poexd-quick-group="not"]`)
        ?.textContent,
    ).toBe('-不');
    const parentClick = vi.fn();
    hostEl.addEventListener('click', parentClick);

    hostEl
      .querySelector<HTMLButtonElement>(
        `.${RESULT_MOD_QUICK_FILTER_BUTTON_CLASS}[data-poexd-quick-group="and"]`,
      )!
      .click();
    await flushMicrotasks();
    expect(parentClick).not.toHaveBeenCalled();
    expect(harness.overlayChannel.commit).toHaveBeenCalledWith([
      {
        kind: 'setStatFilter',
        group: 0,
        filter: { id: 'explicit.stat_3299347043', disabled: false },
      },
    ]);
    expect(harness.toasts[0]?.tone).toBe('success');

    // already-exists -> 不呼叫 commit，發出 default tone
    harness.overlayChannel.commit.mockClear();
    harness.overlayChannel.read.mockResolvedValueOnce({
      snapshot: { stats: [{ type: 'and', filters: [{ id: 'explicit.stat_3299347043' }] }] },
      knownStatIds: new Set(['explicit.stat_3299347043']),
    });
    hostEl
      .querySelector<HTMLButtonElement>(
        `.${RESULT_MOD_QUICK_FILTER_BUTTON_CLASS}[data-poexd-quick-group="and"]`,
      )!
      .click();
    await flushMicrotasks();
    expect(harness.overlayChannel.commit).not.toHaveBeenCalled();
    expect(harness.toasts[1]?.tone).toBe('default');

    // 非搜尋表單網址（例如 exchange）不注入
    harness.host.cleanup();
    const exchangeHarness = createFakeHostHarness({ isSearchFormUrl: () => false });
    activeHost = exchangeHarness.host;
    mountTradeDom(makeRowHtml('m2'));
    await exchangeHarness.host.applyPreferences(makePrefs({ enableResultModQuickFilter: true }));
    expect(document.querySelectorAll(`.${RESULT_MOD_QUICK_FILTER_ACTIONS_CLASS}`)).toHaveLength(0);
  });

  it('詞綴快篩依實際按鈕寬度／語系更新推開偏移變數，停用與清理時移除', async () => {
    const harness = createFakeHostHarness();
    activeHost = harness.host;
    mountTradeDom(makeRowHtml('m-offset'), { compact: true });

    setActiveDisplayLocale('zh-TW');
    await harness.host.applyPreferences(makePrefs({ enableResultModQuickFilter: true }));

    const styleEl = document.getElementById('poexd-result-mod-quick-filter-style');
    expect(styleEl?.textContent).toContain(`var(${RESULT_MOD_QUICK_FILTER_OFFSET_VAR}, 78px)`);
    expect(styleEl?.textContent).not.toContain('112px');
    expect(
      document.documentElement.style.getPropertyValue(RESULT_MOD_QUICK_FILTER_OFFSET_VAR),
    ).toBe('78px');

    // 切換成簡中（+与 / -非）維持窄版回退值，英文（+AND / -NOT）更新為較寬的回退值
    setActiveDisplayLocale('zh-CN');
    await harness.host.applyPreferences(makePrefs({ enableResultModQuickFilter: true }));
    expect(
      document.querySelector(
        `.${RESULT_MOD_QUICK_FILTER_BUTTON_CLASS}[data-poexd-quick-group="and"]`,
      )?.textContent,
    ).toBe('+与');
    expect(
      document.querySelector(
        `.${RESULT_MOD_QUICK_FILTER_BUTTON_CLASS}[data-poexd-quick-group="not"]`,
      )?.textContent,
    ).toBe('-非');
    expect(
      document.documentElement.style.getPropertyValue(RESULT_MOD_QUICK_FILTER_OFFSET_VAR),
    ).toBe('78px');

    setActiveDisplayLocale('en');
    await harness.host.applyPreferences(makePrefs({ enableResultModQuickFilter: true }));
    expect(
      document.querySelector(
        `.${RESULT_MOD_QUICK_FILTER_BUTTON_CLASS}[data-poexd-quick-group="not"]`,
      )?.textContent,
    ).toBe('-NOT');
    expect(
      document.documentElement.style.getPropertyValue(RESULT_MOD_QUICK_FILTER_OFFSET_VAR),
    ).toBe('102px');

    // 有實際量測寬度時以 ceil(width) + 12 精準計算
    const sample = document.querySelector<HTMLElement>(
      `.${RESULT_MOD_QUICK_FILTER_ACTIONS_CLASS}`,
    )!;
    vi.spyOn(sample, 'getBoundingClientRect').mockReturnValue({
      width: 65.78,
      height: 19,
      top: 0,
      left: 0,
      right: 65.78,
      bottom: 19,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    expect(resolveQuickFilterActionsOffsetPx(sample)).toBe(78);

    // 停用時移除 CSS 變數
    await harness.host.applyPreferences(makePrefs({ enableResultModQuickFilter: false }));
    expect(
      document.documentElement.style.getPropertyValue(RESULT_MOD_QUICK_FILTER_OFFSET_VAR),
    ).toBe('');
  });

  it('常駐顯示詞綴階級與數值範圍（enableResultModRanges）可即時切換並於清理時復原', async () => {
    const harness = createFakeHostHarness();
    activeHost = harness.host;
    mountTradeDom(makeRowHtml('m-ranges'), { compact: true });

    // 預設關閉：不設屬性也不注入樣式
    await harness.host.applyPreferences(makePrefs({ enableResultModRanges: false }));
    expect(document.documentElement.getAttribute(RESULT_MOD_RANGES_ATTR)).toBeNull();
    expect(document.getElementById('poexd-result-mod-ranges-style')).toBeNull();

    // 開啟：設 data 屬性並注入樣式（展開 .lc.l .d）
    await harness.host.applyPreferences(makePrefs({ enableResultModRanges: true }));
    expect(document.documentElement.getAttribute(RESULT_MOD_RANGES_ATTR)).toBe('on');
    const styleEl = document.getElementById('poexd-result-mod-ranges-style');
    expect(styleEl?.textContent).toContain('.item-mod > .lc.l .d');
    expect(styleEl?.textContent).toContain('display: inline !important');
    expect(styleEl?.textContent).toContain(
      '.item-mod:is(:hover, [data-poexd-guide-reveal]):not(.poexd-filter-mod-highlight) > .lc.l',
    );

    // 關閉與清理皆會移除屬性與樣式
    await harness.host.applyPreferences(makePrefs({ enableResultModRanges: false }));
    expect(document.documentElement.getAttribute(RESULT_MOD_RANGES_ATTR)).toBeNull();
    expect(document.getElementById('poexd-result-mod-ranges-style')).toBeNull();
  });

  it('懸停詞綴橫向對齊高亮（enableResultModHoverGuide）可即時切換並於清理時復原', async () => {
    const harness = createFakeHostHarness();
    activeHost = harness.host;
    mountTradeDom(makeRowHtml('m-hover-guide'), { compact: true });

    // 開啟：設 data 屬性並注入柔和橫帶＋左側暖金細線樣式（排除篩選命中高亮列）
    await harness.host.applyPreferences(makePrefs({ enableResultModHoverGuide: true }));
    expect(document.documentElement.getAttribute(RESULT_MOD_HOVER_GUIDE_ATTR)).toBe('on');
    const styleEl = document.getElementById('poexd-result-mod-hover-guide-style');
    expect(styleEl?.textContent).toContain('.item-mod:not(.poexd-filter-mod-highlight)');
    expect(styleEl?.textContent).toContain('inset 3px 0 0 oklch(');
    expect(styleEl?.textContent).toContain('inset: -1px 0 -1px -8px !important');
    expect(styleEl?.textContent).toContain('isolation: isolate !important');
    expect(styleEl?.textContent).toContain('[data-poexd-similar-mark]::before');
    expect(styleEl?.textContent).toContain('inset: -1px 0 !important');
    expect(styleEl?.textContent).toContain(':not(.compact)');
    expect(styleEl?.textContent).toContain('[data-poexd-similar-mark] > .lc.l');
    expect(styleEl?.textContent).toContain('var(--poexd-similar-mark-color)');
    expect(styleEl?.textContent).toContain('.item-mod.poexd-filter-mod-highlight:is(:hover,');
    expect(styleEl?.textContent).toContain('oklch(1 0 0 / 0.065)');

    // 關閉與清理皆會移除屬性與樣式
    await harness.host.applyPreferences(makePrefs({ enableResultModHoverGuide: false }));
    expect(document.documentElement.getAttribute(RESULT_MOD_HOVER_GUIDE_ATTR)).toBeNull();
    expect(document.getElementById('poexd-result-mod-hover-guide-style')).toBeNull();
  });

  it('雙欄模式下掛載排序工具列不會將 top: 10px 永久快取為單欄基準，退回單欄後恢復原生對齊', async () => {
    const harness = createFakeHostHarness({
      version: 'poe2',
      rates: { primary: 'exalted', rates: { exalted: 1, divine: 15 } },
    });
    activeHost = harness.host;
    mountTradeDom(makeRowHtml('r-two-col-top'));
    const layoutBtn = document.createElement('button');
    layoutBtn.className = 'layout-btn';
    Object.defineProperty(layoutBtn, 'offsetHeight', { configurable: true, value: 30 });
    Object.defineProperty(layoutBtn, 'offsetTop', { configurable: true, value: 10 });
    document.querySelector('.row.row-total')!.appendChild(layoutBtn);

    document.documentElement.setAttribute('data-poexd-two-column', 'active');
    try {
      await harness.host.applyPreferences(makePrefs());
      await harness.host.handleFetchResponse(
        makeFetchDetail('q-top', [POE2_WEAPON('r-two-col-top', 400)], 'trade2'),
        'Standard',
      );
      const controls = document.querySelector<HTMLElement>('.poexd-total-controls')!;
      expect(controls).not.toBeNull();
      expect(controls.style.getPropertyValue('--poexd-native-btn-size')).toBe('30px');
      expect(controls.style.getPropertyValue('--poexd-native-btn-top')).toBe('');
      expect(controls.dataset.poexdLayoutSynced).toBeUndefined();

      // 退回單欄（.layout-btn offsetTop 回到 0）後再次同步，應寫入 0px 並鎖定單欄基準
      document.documentElement.removeAttribute('data-poexd-two-column');
      Object.defineProperty(layoutBtn, 'offsetTop', { configurable: true, value: 0 });
      await harness.host.applyPreferences(makePrefs());
      expect(controls.style.getPropertyValue('--poexd-native-btn-top')).toBe('0px');
      expect(controls.dataset.poexdLayoutSynced).toBe('1');
    } finally {
      document.documentElement.removeAttribute('data-poexd-two-column');
    }
  });

  it('無結果列或缺少 .row.row-total 時不掛載排序工具列，有結果與 .row.row-total 後才掛載且清空後移除', async () => {
    const harness = createFakeHostHarness({
      rates: { primary: 'chaos', rates: { chaos: 1, divine: 150 } },
    });
    activeHost = harness.host;

    // 1. 尚未搜尋（空的 .results，無 .row.row-total 與結果列）：不應插到 .results 外層
    mountTradeDom('', { withRowTotal: false });
    harness.host.init();
    await harness.host.applyPreferences(makePrefs({ enablePriceComparison: true }));
    expect(document.querySelector('.poexd-total-controls')).toBeNull();

    // 2. 搜尋結果為 0 筆（有 .row.row-total 但無任何結果列）：同樣不顯示排序按鈕
    mountTradeDom('', { withRowTotal: true });
    await harness.host.applyPreferences(makePrefs({ enablePriceComparison: true }));
    expect(document.querySelector('.poexd-total-controls')).toBeNull();

    // 3. 僅有結果列但尚未出現 .row.row-total：不應 fallback 插在 .results 前面
    const { results, resultSet } = mountTradeDom(makeRowHtml('r1'), { withRowTotal: false });
    await harness.host.applyPreferences(makePrefs({ enablePriceComparison: true }));
    expect(document.querySelector('.poexd-total-controls')).toBeNull();

    // 4. .row.row-total 與結果列皆存在時才掛載到 .row.row-total 內
    const rowTotal = document.createElement('div');
    rowTotal.className = 'row row-total';
    results.prepend(rowTotal);
    await harness.host.applyPreferences(makePrefs({ enablePriceComparison: true }));
    expect(rowTotal.querySelector(':scope > .poexd-total-controls')).not.toBeNull();

    // 5. 結果清空（即使 .row.row-total 仍在）後重新套用應移除排序工具列
    resultSet.innerHTML = '';
    await harness.host.applyPreferences(makePrefs({ enablePriceComparison: true }));
    expect(document.querySelector('.poexd-total-controls')).toBeNull();
  });

  it('cleanup() 完整移除所有注入 DOM 與全部 11 個結果增強樣式', async () => {
    const harness = createFakeHostHarness({
      version: 'poe2',
      rates: { primary: 'exalted', rates: { exalted: 1, divine: 15 } },
    });
    activeHost = harness.host;
    mountTradeDom(
      makeRowHtml('r1', {
        withAdditional:
          '<span data-field="dps" class="s lc">DPS<span class="colourAugmented">400</span></span>',
      }),
    );
    await harness.host.applyPreferences(makePrefs());
    harness.host.handleSearchQuery('q-clean', {
      stats: [{ filters: [{ id: 'explicit.stat_3299347043' }] }],
    });
    const w = POE2_WEAPON('r1', 400);
    w.listing.price = { amount: 30, currency: 'exalted' };
    await harness.host.handleFetchResponse(makeFetchDetail('q-clean', [w], 'trade2'), 'Standard');

    expect(document.head.querySelectorAll('style[id^="poexd-"]')).toHaveLength(11);

    harness.host.cleanup();
    expect(document.head.querySelectorAll('style[id^="poexd-"]')).toHaveLength(0);
    expect(document.documentElement.getAttribute(RESULT_MOD_HOVER_GUIDE_ATTR)).toBeNull();
    expect(document.querySelector('.poexd-total-controls')).toBeNull();
    expect(document.querySelector(`.${RESULT_LEFT_ACTIONS_CLASS}`)).toBeNull();
    expect(document.querySelector(`.${RESULT_MOD_QUICK_FILTER_ACTIONS_CLASS}`)).toBeNull();
    expect(document.querySelector('.poexd-price-comparison')).toBeNull();
    expect(document.querySelector('.poexd-filter-mod-highlight')).toBeNull();
  });

  it('顯示找相似合成批次時暫停官方結果排序不覆蓋順序，切回我的搜尋後自動恢復原排序', async () => {
    const harness = createFakeHostHarness({
      version: 'poe1',
      rates: { primary: 'chaos', rates: { chaos: 1, divine: 100 } },
    });
    activeHost = harness.host;
    const { rowTotal, resultSet } = mountTradeDom(
      makeRowHtml('exp') + makeRowHtml('unpriced') + makeRowHtml('cheap'),
    );
    harness.host.init();
    await harness.host.applyPreferences(makePrefs({ enablePriceComparison: true }));
    await harness.host.handleFetchResponse(
      makeFetchDetail('similar-pause', [
        { id: 'exp', listing: { price: { amount: 2, currency: 'divine' } }, item: RARE_ITEM },
        { id: 'unpriced', listing: {}, item: RARE_ITEM },
        { id: 'cheap', listing: { price: { amount: 150, currency: 'chaos' } }, item: RARE_ITEM },
      ]),
      'Standard',
    );

    // 先在官方結果列啟用「換算價格（高 → 低）」
    const toolbar = rowTotal!.querySelector('.poexd-total-controls')!;
    toolbar.querySelector<HTMLElement>('.poexd-sort-btn')!.click();
    toolbar.querySelector<HTMLElement>('.poexd-sort-popover [data-value="price_desc"]')!.click();
    expect(rowIds(resultSet)).toEqual(['exp', 'cheap', 'unpriced']);

    try {
      // 進入找相似合成批次：隱藏官方排序工具列，且不再把合成批次的 DOM 順序強改回 price_desc
      setSimilarBatchActive(true);
      expect(rowTotal!.querySelector('.poexd-total-controls')).toBeNull();

      resultSet.innerHTML = makeRowHtml('cheap') + makeRowHtml('exp');
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(rowIds(resultSet)).toEqual(['cheap', 'exp']);

      // 暫停期間即使有其他偏好更新（例如切換找相似目標），也不得把使用者原排序重設為 default
      await harness.host.applyPreferences(
        makePrefs({ enablePriceComparison: true, similarSearchGoal: 'upgrade' }),
      );
      expect(rowTotal!.querySelector('.poexd-total-controls')).toBeNull();
      expect(rowIds(resultSet)).toEqual(['cheap', 'exp']);

      // 回到使用者原搜尋：恢復工具列並重新套回原本選定的 price_desc 排序
      resultSet.innerHTML = makeRowHtml('exp') + makeRowHtml('unpriced') + makeRowHtml('cheap');
      setSimilarBatchActive(false);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(rowTotal!.querySelector('.poexd-total-controls')).not.toBeNull();
      expect(rowIds(resultSet)).toEqual(['exp', 'cheap', 'unpriced']);
    } finally {
      setSimilarBatchActive(false);
    }
  });

  it('找相似合成批次顯示中暫停套用原搜尋詞綴高亮，切回原搜尋時自動復原', async () => {
    const harness = createFakeHostHarness();
    activeHost = harness.host;
    const { resultSet } = mountTradeDom(makeRowHtml('r-hl'), { compact: true });
    harness.host.init();
    await harness.host.applyPreferences(makePrefs({ enableResultModHighlight: true }));
    harness.host.handleSearchQuery('q-hl', {
      stats: [
        {
          type: 'and',
          filters: [{ id: 'explicit.stat_3299347043', disabled: false }],
        },
      ],
    });
    expect(resultSet.querySelector('.poexd-filter-mod-highlight')).not.toBeNull();

    try {
      setSimilarBatchActive(true);
      expect(resultSet.querySelector('.poexd-filter-mod-highlight')).toBeNull();

      // 合成批次顯示期間即使新增結果列或更新外觀偏好，也不得重新套上原搜尋高亮
      resultSet.innerHTML = makeRowHtml('r-hl-2');
      await harness.host.applyPreferences(
        makePrefs({ enableResultModHighlight: true, resultModHighlightStyle: 'bar' }),
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(resultSet.querySelector('.poexd-filter-mod-highlight')).toBeNull();

      // 切回原搜尋：自動恢復篩選詞綴高亮
      resultSet.innerHTML = makeRowHtml('r-hl');
      setSimilarBatchActive(false);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(resultSet.querySelector('.poexd-filter-mod-highlight')).not.toBeNull();
    } finally {
      setSimilarBatchActive(false);
    }
  });
});

// @vitest-environment happy-dom
import { nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import {
  ResultSimilarButtonAdapter,
  ResultSimilarMarksAdapter,
} from '@/entrypoints/content/logic/result-similar-search';
import {
  createPriceInBaseConverter,
  createPriceInDivineConverter,
  loadEnglishStatText,
  loadPoe1BaseStats,
} from '@/entrypoints/content/logic/similar-search-chrome-host';
import { modTypesForTradeCategory } from '@/utils/official-category-resolver';
import { installSimilarSortClickInterceptor } from '@/entrypoints/content/logic/similar-search-feature';
import {
  clampFloatingPosition,
  mountSimilarSearchPanelHost,
  panelPosition,
  SIMILAR_PANEL_HOST_TAG,
} from '@/entrypoints/content/logic/similar-search-panel-host';
import type { SimilarSearchSession } from '@/entrypoints/content/logic/similar-search-session';
import type { SimilarSessionState } from '@/entrypoints/content/logic/similar-search-session-state';
import { resetI18nStateForTests, setActiveDisplayLocale } from '@/utils/i18n';
import { TradeResultCache } from '@/utils/trade-result-cache';
import { RAW_BASE_STATS } from './helpers/local-craft-fixtures';
import { chestResult, englishStatText } from './helpers/similar-search-fixtures';

describe('找相似面板位置（方案 D：預設貼靠側邊欄外側上緣＋自由拖曳夾限）', () => {
  const viewport = { width: 1600, height: 1000 };

  it('右側邊欄展開時貼齊側邊欄左緣上緣；左側邊欄展開時貼齊側邊欄右緣上緣', () => {
    expect(panelPosition(viewport, 440, { left: 0, right: 380 }, 'right')).toEqual({
      top: 12,
      left: 772,
      maxHeight: 980,
    });
    expect(panelPosition(viewport, 440, { left: 380, right: 0 }, 'left')).toEqual({
      top: 12,
      left: 388,
      maxHeight: 980,
    });
  });

  it('側邊欄收合時依停靠側貼齊視窗右上角或左上角，並尊重縮放後寬度', () => {
    expect(panelPosition(viewport, 440, { left: 0, right: 0 }, 'right')).toEqual({
      top: 12,
      left: 1152,
      maxHeight: 980,
    });
    expect(panelPosition(viewport, 528, { left: 0, right: 0 }, 'right')).toEqual({
      top: 12,
      left: 1064,
      maxHeight: 980,
    });
    expect(panelPosition(viewport, 440, { left: 0, right: 0 }, 'left')).toEqual({
      top: 12,
      left: 8,
      maxHeight: 980,
    });
  });

  it('視窗過窄時水平夾在視窗邊界內', () => {
    expect(
      panelPosition({ width: 700, height: 1000 }, 440, { left: 380, right: 0 }, 'left'),
    ).toEqual({
      top: 12,
      left: 252,
      maxHeight: 980,
    });
    expect(panelPosition({ width: 400, height: 600 }, 440, { left: 0, right: 0 }, 'right')).toEqual(
      {
        top: 12,
        left: 8,
        maxHeight: 580,
      },
    );
  });

  it('自由拖曳座標超出視窗邊界時夾回可視範圍，確保標題列留在視窗內', () => {
    expect(clampFloatingPosition({ left: -120, top: -50 }, viewport, 440)).toEqual({
      left: 8,
      top: 8,
      maxHeight: 984,
    });
    expect(clampFloatingPosition({ left: 1500, top: 990 }, viewport, 440)).toEqual({
      left: 1152,
      top: 944,
      maxHeight: 48,
    });
    expect(clampFloatingPosition({ left: 500, top: 240 }, viewport, 440)).toEqual({
      left: 500,
      top: 240,
      maxHeight: 752,
    });
  });
});

describe('英文市集 stat 寫法', () => {
  it('依版本載入，同一代碼有多種寫法時取第一個', async () => {
    const paths: string[] = [];
    const lookup = await loadEnglishStatText('poe2', async (path) => {
      paths.push(path);
      return {
        stats: {
          'explicit.stat_1': ['+# to Strength', 'other'],
          'explicit.stat_2': '+#% to Fire Resistance',
        },
      };
    });
    expect(paths).toEqual(['json/poe2/locales/en/trade-stats.json']);
    expect(lookup('explicit.stat_1')).toBe('+# to Strength');
    expect(lookup('explicit.stat_2')).toBe('+#% to Fire Resistance');
    expect(lookup('missing')).toBeUndefined();
  });
});

describe('PoE 1 基底數值（poe1/base-stats.json）', () => {
  it('載入並驗證；檔案不存在或格式不符時回傳 undefined（不推算局部屬性）', async () => {
    const paths: string[] = [];
    const loaded = await loadPoe1BaseStats(async (path) => {
      paths.push(path);
      return RAW_BASE_STATS;
    });
    expect(paths).toEqual(['json/poe1/base-stats.json']);
    expect(loaded?.weapons['Two Hand Axe'][0].name).toBe('Vaal Axe');
    expect(await loadPoe1BaseStats(async () => ({ schemaVersion: 9 }))).toBeUndefined();
    expect(
      await loadPoe1BaseStats(async () => {
        throw new Error('json/poe1/base-stats.json: HTTP 404');
      }),
    ).toBeUndefined();
  });
});

describe('價格換算成神聖石（價格感知排序用）', () => {
  it('支援 PoE1 混沌石、PoE2 崇高石與直接神聖石，缺少匯率或數量無效回傳 undefined', () => {
    const poe1 = createPriceInDivineConverter({
      primary: 'chaos',
      rates: { chaos: 1, alch: 0.1, divine: 150 },
    })!;
    expect(poe1('divine', 2)).toBe(2);
    expect(poe1('chaos', 75)).toBe(0.5);
    expect(poe1('alch', 150)).toBeCloseTo(0.1);
    expect(poe1('mirror', 1)).toBeUndefined();
    expect(poe1('chaos', 0)).toBeUndefined();
    expect(createPriceInDivineConverter({ primary: 'chaos', rates: { chaos: 1 } })).toBeUndefined();

    // 換算成官方相對價格基準（PoE1 混沌石、PoE2 崇高石）供預算階梯使用
    const poe1Base = createPriceInBaseConverter('poe1', {
      primary: 'chaos',
      rates: { chaos: 1, divine: 150 },
    })!;
    expect(poe1Base('divine', 2)).toBe(300);
    expect(poe1Base('chaos', 40)).toBe(40);
    const poe2Base = createPriceInBaseConverter('poe2', {
      primary: 'exalted',
      rates: { exalted: 1, divine: 120 },
    })!;
    expect(poe2Base('divine', 1.5)).toBe(180);

    // 市集類別展開為 mods-tiers 基底鍵（含 PoE 1 珠寶細分）
    const chestTypes = modTypesForTradeCategory('poe1', 'armour.chest');
    expect(chestTypes.has('body-armour')).toBe(true);
    expect(chestTypes.has('body_armours_str')).toBe(true);
    expect(modTypesForTradeCategory('poe1', 'jewel', 'Crimson Jewel').has('crimson_jewel')).toBe(
      true,
    );
    expect(
      modTypesForTradeCategory('poe1', 'jewel', 'Murderous Eye Jewel').has('abyss_jewel'),
    ).toBe(true);
    expect(
      modTypesForTradeCategory('poe1', 'jewel', 'Large Cluster Jewel').has('cluster_jewel'),
    ).toBe(true);
    expect(modTypesForTradeCategory('poe2', 'weapon.wand').has('wand')).toBe(true);
  });
});

describe('結果列按鈕與列標記樣式隔離與屬性標記', () => {
  it('離開合成批次只移除標記樣式，保留常駐按鈕樣式，且會標記可見的屬性行並忽略 invisible', () => {
    document.head.innerHTML = '';
    document.body.innerHTML = `
      <div id="trade">
        <div class="results">
          <div class="resultset">
            <div class="row" data-id="r1">
              <div class="left"><button class="copy"></button></div>
              <div class="middle">
                <div class="item-popup">
                  <div class="item-property"><span data-field="ev">Evasion Rating: 500</span></div>
                  <div class="item-mod"><span data-field="stat.explicit.stat_3299347043">+90 to maximum Life</span></div>
                  <div class="itemPopupAdditional">
                    <span data-field="ar" class="s lc s invisible">Armour</span>
                    <span data-field="ev" class="s lc s aug">Evasion 600</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
    const cache = new TradeResultCache();
    cache.ingestResult(chestResult('r1', { life: 90, evasion: 50 }));
    const buttonAdapter = new ResultSimilarButtonAdapter('poe1', document, cache);
    const marksAdapter = new ResultSimilarMarksAdapter(document);
    buttonAdapter.setOpener(() => {});

    expect(document.getElementById('poexd-result-similar-search-button-style')).not.toBeNull();
    expect(document.querySelector('.poexd-similar-btn')).not.toBeNull();

    // 偏好設定 enableResultSimilarSearch 只控制結果列按鈕：關閉移除、重新開啟恢復（opener 保留）
    buttonAdapter.setEnabled(false);
    expect(document.querySelector('.poexd-similar-btn')).toBeNull();
    buttonAdapter.refresh();
    expect(document.querySelector('.poexd-similar-btn')).toBeNull();
    buttonAdapter.setEnabled(true);
    expect(document.querySelector('.poexd-similar-btn')).not.toBeNull();

    const draft = {
      version: 'poe1' as const,
      category: 'armour.chest',
      baseType: 'Coronal Leather',
      scope: 'category' as const,
      goal: 'comparable' as const,
      tolerance: 80,
      status: 'securable',
      stats: [],
      properties: [
        { id: 'ev' as const, value: 600, enabled: true, threshold: 480, customized: false },
      ],
    };
    marksAdapter.setView({
      draft,
      englishStatText,
      batch: {
        key: 'strict',
        kind: 'strict',
        total: 1,
        inexact: false,
        results: [
          {
            id: 'r1',
            entry: chestResult('r1', { life: 90, evasion: 50 }),
            similarity: 0.96,
            excess: 0,
            marks: {
              'pseudo.pseudo_total_life': 'within',
              ev: 'met',
              ar: 'missing',
            },
          },
        ],
      },
    });

    expect(document.getElementById('poexd-result-similar-search-marks-style')).not.toBeNull();
    const marksCss =
      document.getElementById('poexd-result-similar-search-marks-style')?.textContent ?? '';
    expect(marksCss).toContain('.results.compact .item-mod[data-poexd-similar-mark]');
    expect(marksCss).toContain('.results.compact .item-property[data-poexd-similar-mark]');
    expect(marksCss).toContain('padding-left: 8px;');
    expect(marksCss).toContain('margin-left: -8px;');
    expect(marksCss).toContain('.results .itemPopupAdditional [data-poexd-similar-mark]');
    expect(marksCss).toContain('padding-left: 6px;');
    expect(document.querySelector('.item-property')?.getAttribute('data-poexd-similar-mark')).toBe(
      'met',
    );
    expect(
      document
        .querySelector('.itemPopupAdditional [data-field="ev"]')
        ?.getAttribute('data-poexd-similar-mark'),
    ).toBe('met');
    expect(
      document
        .querySelector('.itemPopupAdditional [data-field="ar"]')
        ?.getAttribute('data-poexd-similar-mark'),
    ).toBeNull();
    expect(document.querySelector('.item-mod')?.getAttribute('data-poexd-similar-mark')).toBe(
      'within',
    );

    // 全面達標（100%）且平均高出 ≥ 5% 時標章補顯示 (+XX%)；低於 5% 則維持純 100%
    marksAdapter.setView({
      draft,
      englishStatText,
      batch: {
        key: 'similarity',
        kind: 'similarity',
        total: 1,
        inexact: false,
        results: [
          {
            id: 'r1',
            entry: chestResult('r1', { life: 135, fire: 120, evasion: 70 }),
            similarity: 1,
            excess: 0.35,
            marks: { 'pseudo.pseudo_total_life': 'met' },
          },
        ],
      },
    });
    expect(document.querySelector('.poexd-similar-badge')?.textContent).toBe('相似 100% (+35%)');

    marksAdapter.setView({
      draft,
      englishStatText,
      batch: {
        key: 'similarity',
        kind: 'similarity',
        total: 1,
        inexact: false,
        results: [
          {
            id: 'r1',
            entry: chestResult('r1', { life: 102, fire: 92, evasion: 51 }),
            similarity: 1,
            excess: 0.02,
            marks: { 'pseudo.pseudo_total_life': 'met' },
          },
        ],
      },
    });
    expect(document.querySelector('.poexd-similar-badge')?.textContent).toBe('相似 100%');

    // 切回使用者搜尋：只移除標記樣式與 DOM，常駐按鈕與其樣式必須保留
    marksAdapter.setView(undefined);
    expect(document.getElementById('poexd-result-similar-search-marks-style')).toBeNull();
    expect(document.getElementById('poexd-result-similar-search-button-style')).not.toBeNull();
    expect(document.querySelector('.poexd-similar-badge')).toBeNull();
    expect(document.querySelector('[data-poexd-similar-mark]')).toBeNull();
    expect(document.querySelector('.poexd-similar-btn')).not.toBeNull();

    buttonAdapter.cleanup();
    expect(document.getElementById('poexd-result-similar-search-button-style')).toBeNull();
  });
});

describe('找相似面板草稿詞綴共用漢化', () => {
  const flush = async () => {
    await Promise.resolve();
    await nextTick();
    await Promise.resolve();
    await nextTick();
  };

  it('未開面板不載入翻譯器；開啟後依顯示語系即時翻譯草稿詞綴，重開不重複載入', async () => {
    resetI18nStateForTests('zh-TW');
    const listeners = new Set<(state: SimilarSessionState) => void>();
    let state: SimilarSessionState = {
      open: false,
      draftModified: false,
      phase: 'editing',
      batches: [],
      activeKey: 'home',
      replaced: false,
      dropped: [],
      priceOrderAvailable: false,
      sortMode: 'similarity',
      fieldSorts: {},
      canSearchDeeper: false,
      tierLadders: {},
    };
    const emitState = (next: SimilarSessionState) => {
      state = next;
      listeners.forEach((listener) => listener(state));
    };
    const fakeSession = {
      getState: () => state,
      activeView: () => ({ englishStatText }),
      subscribe: (listener: (next: SimilarSessionState) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      updateDraft: () => undefined,
      resetDraft: () => undefined,
      start: async () => undefined,
      stop: () => undefined,
      activate: async () => undefined,
      setSortMode: async () => undefined,
      backToMySearch: async () => undefined,
      close: async () => undefined,
    } as unknown as SimilarSearchSession;

    const loads: string[] = [];
    const host = mountSimilarSearchPanelHost({
      ctx: undefined,
      version: 'poe1',
      session: fakeSession,
      loadModTranslator: async (version, locale) => {
        loads.push(`${version}:${locale}`);
        if (locale === 'zh-TW') {
          return {
            translate: (line) => (line === '+128 to maximum Life' ? '+128 最大生命' : undefined),
          };
        }
        if (locale === 'zh-CN') {
          return {
            translate: (line) => (line === '+128 to maximum Life' ? '+128 最大生命值' : undefined),
          };
        }
        return undefined;
      },
    });

    try {
      await flush();
      expect(loads).toEqual([]);

      const openState: SimilarSessionState = {
        ...state,
        open: true,
        anchor: { top: 100, left: 200, bottom: 160, right: 600 },
        sourceName: 'Test Chest',
        draft: {
          version: 'poe1',
          category: 'armour.chest',
          baseType: 'Astral Plate',
          scope: 'category',
          goal: 'comparable',
          tolerance: 80,
          status: 'securable',
          stats: [
            {
              key: 'pseudo.pseudo_total_life',
              id: 'pseudo.pseudo_total_life',
              text: '+128 to maximum Life',
              value: 128,
              tier: 1,
              role: 'reference',
              domain: 'any',
              threshold: 102,
              customized: false,
              pseudo: true,
            },
          ],
          properties: [],
        },
      };
      emitState(openState);
      await flush();

      const shadow = document.querySelector(SIMILAR_PANEL_HOST_TAG)?.shadowRoot;
      const statLineText = () => shadow?.querySelector('.stat-line')?.textContent?.trim();
      expect(loads).toEqual(['poe1:zh-TW']);
      expect(statLineText()).toBe('+128 最大生命');
      // 最小／最大輸入與 Tier 徽章正確呈現（沒有階級表時只顯示來源階級）
      const bounds = shadow?.querySelectorAll<HTMLInputElement>('[data-stat-bound]');
      expect([...(bounds ?? [])].map((input) => input.dataset.bound)).toEqual(['min', 'max']);
      expect(shadow?.querySelector('[data-similar-tier]')?.textContent?.trim()).toBe('T1');

      // 拖曳標題列脫離停靠位置，點擊一鍵歸位鈕恢復停靠
      const panelEl = () => shadow?.querySelector('[data-similar-panel]');
      const handleEl = shadow?.querySelector<HTMLElement>('[data-similar-drag-handle]');
      expect(panelEl()?.getAttribute('data-detached')).toBe('false');
      handleEl?.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          button: 0,
          pointerId: 1,
          clientX: 400,
          clientY: 24,
        }),
      );
      window.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          pointerId: 1,
          clientX: 280,
          clientY: 160,
        }),
      );
      window.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          pointerId: 1,
          clientX: 280,
          clientY: 160,
        }),
      );
      await flush();
      expect(panelEl()?.getAttribute('data-detached')).toBe('true');
      const redockBtn = shadow?.querySelector<HTMLButtonElement>('[data-similar-redock]');
      expect(redockBtn).not.toBeNull();
      redockBtn?.click();
      await flush();
      expect(panelEl()?.getAttribute('data-detached')).toBe('false');

      // 容忍度輸入超界值失焦後，即使草稿夾限仍維持同值，DOM 輸入框也必須回寫為夾限值
      emitState({
        ...openState,
        draft: { ...openState.draft!, tolerance: 100 },
      });
      await flush();
      const toleranceInput = shadow?.querySelector<HTMLInputElement>('[data-similar-tolerance]');
      expect(toleranceInput?.value).toBe('100');
      toleranceInput!.value = '150';
      toleranceInput!.dispatchEvent(new Event('change', { bubbles: true }));
      await flush();
      expect(toleranceInput?.value).toBe('100');

      // 執行中即使帶有前次 reason，狀態字色不得誤呈破壞性紅色
      emitState({
        ...openState,
        phase: 'running',
        reason: 'rate-limited',
        progress: { search: 1, maxSearches: 6, phase: 'strict' },
      });
      await flush();
      expect(shadow?.querySelector('[data-similar-status]')?.className).not.toContain(
        'text-destructive',
      );
      // 完成且 canSearchDeeper 為 true 時進入結果步驟：顯示深入搜尋、本批條件、Pareto 圖與彙整排序
      const doneState: SimilarSessionState = {
        ...openState,
        phase: 'done',
        reason: 'enough',
        activeKey: 'similarity',
        priceOrderAvailable: true,
        canSearchDeeper: true,
        tierLadders: {
          'pseudo.pseudo_total_life': {
            steps: [
              { tier: 1, lo: 100, hi: 109, floor: 100 },
              { tier: 2, lo: 90, hi: 99, floor: 90 },
            ],
            sourceTier: 1,
          },
        },
        batches: [
          {
            key: 'strict',
            kind: 'strict',
            total: 2,
            inexact: false,
            criteria: {
              sort: 'price',
              keptReferenceCount: 1,
              requiredCount: 0,
              strictThresholds: true,
              propertyCount: 0,
              usedMarketWeights: false,
              droppedCount: 0,
            },
            results: [],
          },
          {
            key: 'similarity',
            kind: 'similarity',
            total: 2,
            inexact: false,
            results: [],
          },
        ],
        paretoChart: {
          points: [
            {
              id: 'p1',
              label: 'Chest A',
              axisPrice: 10,
              basePrice: 10,
              similarity: 0.7,
              excess: 0,
              craftable: false,
              onFrontier: true,
              x: 0,
              y: 0.3,
            },
            {
              id: 'p2',
              label: 'Chest B',
              axisPrice: 100,
              basePrice: 100,
              similarity: 0.95,
              excess: 0,
              listedBasePrice: 70,
              craftable: true,
              craftPlan: {
                steps: [
                  {
                    kind: 'bench',
                    statId: 'explicit.stat_3299347043',
                    affix: 'prefix',
                    value: 85,
                    min: 71,
                    cost: [{ currency: 'chaos', amount: 30 }],
                    estimated: true,
                  },
                ],
                cost: [{ currency: 'chaos', amount: 30 }],
                projection: {
                  stats: {},
                  properties: {},
                  baseline: { stats: {}, properties: {} },
                },
              },
              onFrontier: true,
              x: 1,
              y: 0.9,
            },
          ],
          frontier: [
            {
              id: 'p1',
              label: 'Chest A',
              axisPrice: 10,
              basePrice: 10,
              similarity: 0.7,
              excess: 0,
              craftable: false,
              onFrontier: true,
              x: 0,
              y: 0.3,
            },
            {
              id: 'p2',
              label: 'Chest B',
              axisPrice: 100,
              basePrice: 100,
              similarity: 0.95,
              excess: 0,
              listedBasePrice: 70,
              craftable: true,
              craftPlan: {
                steps: [
                  {
                    kind: 'bench',
                    statId: 'explicit.stat_3299347043',
                    affix: 'prefix',
                    value: 85,
                    min: 71,
                    cost: [{ currency: 'chaos', amount: 30 }],
                    estimated: true,
                  },
                ],
                cost: [{ currency: 'chaos', amount: 30 }],
                projection: {
                  stats: {},
                  properties: {},
                  baseline: { stats: {}, properties: {} },
                },
              },
              onFrontier: true,
              x: 1,
              y: 0.9,
            },
          ],
          minAxisPrice: 10,
          midAxisPrice: 31.6,
          maxAxisPrice: 100,
          minY: 0.6,
          maxY: 1,
          axisCurrency: 'chaos',
          baseCurrency: 'chaos',
          unpricedCount: 0,
        },
      };
      emitState(doneState);
      await flush();
      expect(panelEl()?.getAttribute('data-step')).toBe('results');
      expect(shadow?.querySelector('[data-similar-deeper]')).not.toBeNull();
      expect(shadow?.querySelector('[data-similar-batch-criteria]')).not.toBeNull();
      expect(shadow?.querySelector('[data-similar-pareto]')).not.toBeNull();
      expect(shadow?.querySelector('[data-similar-sort]')).not.toBeNull();
      expect(shadow?.querySelectorAll('[data-pareto-point]').length).toBe(2);
      // 直接可用為實心圓、需要加工為空心菱形（附圖例與 Craft Plan 提示）
      expect(
        shadow?.querySelector('[data-pareto-point="p1"]')?.getAttribute('data-pareto-shape'),
      ).toBe('circle');
      const diamond = shadow?.querySelector('[data-pareto-point="p2"]');
      expect(diamond?.getAttribute('data-pareto-shape')).toBe('diamond');
      expect(diamond?.getAttribute('fill')).toBe('none');
      expect(diamond?.querySelector('title')?.textContent).toContain('加工方案');
      expect(
        shadow?.querySelector('[data-similar-pareto-legend="diamond"]')?.textContent,
      ).toContain('可加工');

      // 切到單一批次（strict）：顯示該批次條件摘要，隱藏彙整排序；有價差時仍顯示本批 Pareto
      emitState({ ...doneState, activeKey: 'strict' });
      await flush();
      expect(shadow?.querySelector('[data-similar-batch-criteria]')?.textContent).toContain(
        '全 1 詞綴達門檻',
      );
      expect(shadow?.querySelector('[data-similar-sort]')).toBeNull();
      expect(shadow?.querySelector('[data-similar-pareto]')?.textContent).toContain('本批');

      // 切到「我的搜尋」：隱藏批次條件、Pareto 與彙整排序，顯示輕量提示與一鍵切回
      emitState({ ...doneState, activeKey: 'home', paretoChart: undefined });
      await flush();
      expect(shadow?.querySelector('[data-similar-home-notice]')).not.toBeNull();
      expect(shadow?.querySelector('[data-similar-batch-criteria]')).toBeNull();
      expect(shadow?.querySelector('[data-similar-pareto]')).toBeNull();
      expect(shadow?.querySelector('[data-similar-sort]')).toBeNull();

      // 按「調整條件」切回設定步驟：只顯示草稿編輯器（含階級選單）與返回結果鈕，隱藏分頁與圖表
      emitState(doneState);
      await flush();
      shadow?.querySelector<HTMLButtonElement>('[data-similar-edit]')?.click();
      await flush();
      expect(panelEl()?.getAttribute('data-step')).toBe('configure');
      expect(shadow?.querySelector('[data-similar-tier-select]')).not.toBeNull();
      expect(shadow?.querySelector('[data-similar-collapse]')).not.toBeNull();
      expect(shadow?.querySelector('[data-similar-tabs]')).toBeNull();
      expect(shadow?.querySelector('[data-similar-pareto]')).toBeNull();
      expect(shadow?.querySelector('[data-similar-deeper]')).toBeNull();
      emitState(openState);
      await flush();

      // 關閉再重開同一語系不重複載入
      emitState({ ...openState, open: false });
      await flush();
      emitState(openState);
      await flush();
      expect(loads).toEqual(['poe1:zh-TW']);
      expect(statLineText()).toBe('+128 最大生命');

      // 切到英文語系時退回原文
      setActiveDisplayLocale('en');
      await flush();
      expect(loads).toEqual(['poe1:zh-TW', 'poe1:en']);
      expect(statLineText()).toBe('+128 to maximum Life');

      // 切到簡體中文時即時換成簡中譯文
      setActiveDisplayLocale('zh-CN');
      await flush();
      expect(loads).toEqual(['poe1:zh-TW', 'poe1:en', 'poe1:zh-CN']);
      expect(statLineText()).toBe('+128 最大生命值');
    } finally {
      host.dispose();
      resetI18nStateForTests('zh-TW');
    }
  });
});

describe('installSimilarSortClickInterceptor', () => {
  function render() {
    document.body.innerHTML = `
      <div class="results"><div class="resultset"><div class="row" data-id="r1">
        <span class="s" data-field="stat.explicit.stat_1"><span id="inner">+10 Life</span></span>
        <span class="s" data-field="price"><a id="link" href="#">profile</a></span>
        <span id="plain">no sort</span>
      </div></div></div>`;
  }

  it('顯示找相似批次時攔下官方排序欄位的點擊，不讓官方 handler 收到', () => {
    render();
    let active = true;
    const onSort = vi.fn();
    const official = vi.fn();
    document.querySelector('.row')!.addEventListener('click', official);
    const stop = installSimilarSortClickInterceptor(document, { isActive: () => active, onSort });

    const click = (selector: string) => {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true });
      document.querySelector(selector)!.dispatchEvent(event);
      return event;
    };

    const intercepted = click('#inner');
    expect(onSort).toHaveBeenCalledWith('stat.explicit.stat_1');
    expect(intercepted.defaultPrevented).toBe(true);
    expect(official).not.toHaveBeenCalled();

    // 連結與非排序欄位照常交給官方
    click('#link');
    click('#plain');
    expect(onSort).toHaveBeenCalledTimes(1);
    expect(official).toHaveBeenCalledTimes(2);

    // 顯示使用者自己的搜尋時不攔
    active = false;
    click('#inner');
    expect(onSort).toHaveBeenCalledTimes(1);
    expect(official).toHaveBeenCalledTimes(3);

    active = true;
    stop();
    click('#inner');
    expect(onSort).toHaveBeenCalledTimes(1);
  });
});

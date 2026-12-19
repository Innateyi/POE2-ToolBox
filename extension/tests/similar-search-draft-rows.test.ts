import { describe, expect, it } from 'vitest';
import {
  batchCriteriaPartsOf,
  domainChoiceOf,
  droppedStatLabels,
  parseDraftNumberInput,
  predictedDroppedKeys,
  pseudoStatLabel,
  statBoundDirection,
  statDisplayLines,
  statDomainProps,
  tabsOf,
} from '@/components/similar-search/draft-rows';
import {
  resetPropertyThreshold,
  resetStatThreshold,
  setPropertyThreshold,
  setStatThreshold,
  type DraftStat,
  type SimilarBatch,
  type SimilarSearchDraft,
} from '@/utils/similar-item-search';

const stat = (patch: Partial<DraftStat> = {}): DraftStat => ({
  key: 'explicit.stat_1',
  id: 'explicit.stat_1',
  text: '+10 to Strength',
  value: 10,
  role: 'reference',
  domain: 'any',
  customized: false,
  pseudo: false,
  ...patch,
});

describe('找相似面板的列轉換', () => {
  it('「不限」對應預設代碼的前綴，可縮小的型態照原樣', () => {
    const fractured = stat({ domains: ['any', 'fractured'] });
    expect(statDomainProps(fractured)).toEqual({
      domain: 'explicit',
      domains: ['explicit', 'fractured'],
    });
    expect(statDomainProps({ ...fractured, domain: 'fractured' }).domain).toBe('fractured');
    expect(domainChoiceOf(fractured, 'explicit')).toBe('any');
    expect(domainChoiceOf(fractured, 'fractured')).toBe('fractured');
    expect(domainChoiceOf(fractured, 'crafted')).toBeUndefined();
  });

  it('數值輸入解析支援空白、輸入中狀態與無效輸入判斷', () => {
    const fakeEvent = (value: string, badInput = false) =>
      ({ target: { value, validity: { badInput } } }) as unknown as Event;
    expect(parseDraftNumberInput(fakeEvent(''))).toBeUndefined();
    expect(parseDraftNumberInput(fakeEvent('-'))).toBe('incomplete');
    expect(parseDraftNumberInput(fakeEvent('3.'))).toBe('incomplete');
    expect(parseDraftNumberInput(fakeEvent('42.5'))).toBe(42.5);
    expect(parseDraftNumberInput(fakeEvent('abc'))).toBe('invalid');
    expect(parseDraftNumberInput(fakeEvent('12', true))).toBe('invalid');
  });

  it('有批次時第一個分頁是我的搜尋，彙整批次排在相似批次第一位，放寬批次優先使用 stepIndex', () => {
    const batch = (key: string, kind: SimilarBatch['kind'], stepIndex?: number): SimilarBatch => ({
      key,
      kind,
      ...(stepIndex !== undefined ? { stepIndex } : {}),
      total: 12,
      inexact: false,
      results: [],
    });
    expect(tabsOf([], 'home')).toEqual([]);
    expect(
      tabsOf(
        [
          batch('strict', 'strict'),
          batch('relaxed-1', 'relaxed'),
          batch('relaxed-2', 'relaxed', 2),
          batch('similarity', 'similarity'),
        ],
        'home',
      ),
    ).toEqual([
      { key: 'home', kind: 'home' },
      { key: 'similarity', kind: 'similarity', total: 12, inexact: false },
      { key: 'strict', kind: 'strict', total: 12, inexact: false },
      { key: 'relaxed-1', kind: 'relaxed', index: 1, total: 12, inexact: false },
      { key: 'relaxed-2', kind: 'relaxed', index: 2, total: 12, inexact: false },
    ]);

    // 支援 floor / ceiling / staircase（帶預算上限）/ deeper 批次分頁
    expect(
      tabsOf(
        [
          batch('floor', 'floor'),
          batch('ceiling', 'ceiling'),
          {
            ...batch('staircase-1', 'staircase'),
            stepIndex: 1,
            priceMax: 50,
            priceCurrency: 'chaos',
          },
          {
            ...batch('deeper-1', 'deeper'),
            stepIndex: 1,
            priceMax: 25,
            priceCurrency: 'chaos',
          },
          batch('similarity', 'similarity'),
        ],
        'home',
      ),
    ).toEqual([
      { key: 'home', kind: 'home' },
      { key: 'similarity', kind: 'similarity', total: 12, inexact: false },
      { key: 'floor', kind: 'floor', total: 12, inexact: false },
      { key: 'ceiling', kind: 'ceiling', total: 12, inexact: false },
      {
        key: 'staircase-1',
        kind: 'staircase',
        index: 1,
        total: 12,
        inexact: false,
        priceMax: 50,
        priceCurrency: 'chaos',
      },
      {
        key: 'deeper-1',
        kind: 'deeper',
        index: 1,
        total: 12,
        inexact: false,
        priceMax: 25,
        priceCurrency: 'chaos',
      },
    ]);
  });

  it('單邊門檻方向依正負與無數值決定；單項門檻還原恢復跟隨容忍度', () => {
    expect(statBoundDirection(stat({ value: 50, threshold: 40 }))).toBe('min');
    expect(statBoundDirection(stat({ value: -10, threshold: -8 }))).toBe('max');
    expect(statBoundDirection(stat({ value: 1, valueless: true }))).toBeNull();

    const draft: SimilarSearchDraft = {
      version: 'poe1',
      category: 'armour.chest',
      baseType: 'Astral Plate',
      scope: 'category',
      goal: 'comparable',
      tolerance: 80,
      status: 'securable',
      stats: [stat({ key: 'explicit.stat_1', value: 100, threshold: 80 })],
      properties: [{ id: 'ar', value: 500, enabled: true, threshold: 400, customized: false }],
    };
    const edited = setPropertyThreshold(setStatThreshold(draft, 'explicit.stat_1', 95), 'ar', 480);
    expect(edited.stats[0]).toMatchObject({ threshold: 95, customized: true });
    expect(edited.properties[0]).toMatchObject({ threshold: 480, customized: true });

    const restored = resetPropertyThreshold(resetStatThreshold(edited, 'explicit.stat_1'), 'ar');
    expect(restored.stats[0]).toMatchObject({ threshold: 80, customized: false });
    expect(restored.properties[0]).toMatchObject({ threshold: 400, customized: false });
  });

  it('編輯當下可預估超出查詢複雜度上限的捨棄詞綴鍵', () => {
    const manyStats = Array.from({ length: 20 }, (_, i) =>
      stat({ key: `explicit.stat_${i}`, id: `explicit.stat_${i}`, tier: i + 1 }),
    );
    const draft: SimilarSearchDraft = {
      version: 'poe1',
      category: 'armour.chest',
      baseType: 'Astral Plate',
      scope: 'category',
      goal: 'upgrade',
      tolerance: 80,
      status: 'securable',
      stats: manyStats,
      properties: [],
    };
    expect(predictedDroppedKeys(draft).length).toBeGreaterThan(0);
    expect(predictedDroppedKeys({ ...draft, stats: manyStats.slice(0, 3) })).toEqual([]);
  });

  it('草稿詞綴套用共用詞綴翻譯：多行合併逐句翻譯、譯文含換行會拆行、翻不到保留原文', () => {
    const dict: Record<string, string> = {
      '+7% to Cold Resistance': '+7% 冰冷抗性',
      '+10% to Lightning Resistance': '+10% 閃電抗性',
      'Line A': '譯文第一行\n譯文第二行',
    };
    const translate = (line: string) => dict[line];

    expect(
      statDisplayLines('+7% to Cold Resistance / +10% to Lightning Resistance', translate),
    ).toEqual(['+7% 冰冷抗性', '+10% 閃電抗性']);
    expect(statDisplayLines('Line A / Unknown Mod', translate)).toEqual([
      '譯文第一行',
      '譯文第二行',
      'Unknown Mod',
    ]);
    expect(statDisplayLines('+50 最大生命', translate)).toEqual(['+50 最大生命']);
    expect(statDisplayLines('+7% to Cold Resistance / +10% to Lightning Resistance')).toEqual([
      '+7% to Cold Resistance',
      '+10% to Lightning Resistance',
    ]);
  });

  it('捨棄的詞綴鍵轉成草稿上的詞綴文字（支援翻譯），找不到時退回原鍵', () => {
    const draft: SimilarSearchDraft = {
      version: 'poe1',
      category: 'armour.chest',
      baseType: 'Astral Plate',
      scope: 'category',
      goal: 'comparable',
      tolerance: 80,
      status: 'securable',
      stats: [
        stat({ key: 'explicit.stat_1', text: '+50 to Strength' }),
        stat({
          key: 'pseudo.pseudo_total_elemental_resistance',
          text: '+7% to Cold Resistance / +10% to Lightning Resistance',
        }),
      ],
      properties: [],
    };
    expect(droppedStatLabels(['explicit.stat_1', 'explicit.stat_99'], draft)).toEqual([
      '+50 to Strength',
      'explicit.stat_99',
    ]);
    const translate = (line: string) =>
      ({
        '+50 to Strength': '+50 力量',
        '+7% to Cold Resistance': '+7% 冰冷抗性',
        '+10% to Lightning Resistance': '+10% 閃電抗性',
      })[line];
    expect(
      droppedStatLabels(
        ['explicit.stat_1', 'pseudo.pseudo_total_elemental_resistance', 'explicit.stat_99'],
        draft,
        translate,
      ),
    ).toEqual(['+50 力量', '+7% 冰冷抗性 / +10% 閃電抗性', 'explicit.stat_99']);
  });

  it('混合屬性詞綴拆到兩條 pseudo 總和時以總和名稱區分', () => {
    const strength = stat({
      key: 'pseudo.pseudo_total_strength',
      text: '+24 to Strength and Intelligence',
      pseudo: true,
    });
    const intelligence = { ...strength, key: 'pseudo.pseudo_total_intelligence' };
    expect(pseudoStatLabel(strength)).toBe('總力量');
    expect(pseudoStatLabel(intelligence)).toBe('總智慧');
    expect(pseudoStatLabel(stat())).toBeUndefined();
    expect(
      pseudoStatLabel(stat({ key: 'pseudo.pseudo_total_attack_speed', pseudo: true })),
    ).toBeUndefined();
    const draft = { stats: [strength, intelligence] } as unknown as SimilarSearchDraft;
    expect(droppedStatLabels([strength.key, intelligence.key], draft)).toEqual([
      '總力量',
      '總智慧',
    ]);
  });

  it('batchCriteriaPartsOf 依批次型態與 criteria 產出精確條件摘要', () => {
    const strictBatch: SimilarBatch = {
      key: 'strict',
      kind: 'strict',
      total: 12,
      inexact: false,
      criteria: {
        sort: 'price',
        keptReferenceCount: 3,
        requiredCount: 1,
        strictThresholds: true,
        propertyCount: 1,
        usedMarketWeights: false,
        droppedCount: 0,
      },
      results: [],
    };
    const staircaseBatch: SimilarBatch = {
      key: 'staircase-1',
      kind: 'staircase',
      stepIndex: 1,
      total: 20,
      inexact: false,
      countMin: 2,
      priceMax: 15,
      priceCurrency: 'chaos',
      criteria: {
        sort: 'weight',
        keptReferenceCount: 3,
        requiredCount: 0,
        strictThresholds: false,
        propertyCount: 0,
        usedMarketWeights: true,
        droppedCount: 1,
      },
      results: [],
    };
    const sweepBatch: SimilarBatch = {
      key: 'deeper-2',
      kind: 'deeper',
      stepIndex: 2,
      total: 10000,
      inexact: false,
      countMin: 2,
      priceMin: 2,
      priceCurrency: 'chaos',
      criteria: {
        sort: 'price',
        keptReferenceCount: 3,
        requiredCount: 0,
        strictThresholds: false,
        propertyCount: 0,
        usedMarketWeights: false,
        droppedCount: 0,
      },
      results: [],
    };
    const similarityBatch: SimilarBatch = {
      key: 'similarity',
      kind: 'similarity',
      total: 3,
      inexact: false,
      results: [{ id: 'a', entry: { id: 'a', item: {} }, similarity: 1, excess: 0, marks: {} }],
    };
    const all = [strictBatch, staircaseBatch, sweepBatch, similarityBatch];

    expect(batchCriteriaPartsOf(strictBatch, all)).toEqual([
      { kind: 'strictStats', count: 3 },
      { kind: 'requiredStats', count: 1 },
      { kind: 'properties', count: 1 },
      { kind: 'sortPrice' },
    ]);
    expect(batchCriteriaPartsOf(staircaseBatch, all)).toEqual([
      { kind: 'countGate', min: 2, total: 3 },
      { kind: 'priceMax', label: '15c' },
      { kind: 'sortWeight', marketWeighted: true },
      { kind: 'dropped', count: 1 },
    ]);
    expect(batchCriteriaPartsOf(sweepBatch, all)).toEqual([
      { kind: 'countGate', min: 2, total: 3 },
      { kind: 'priceMin', label: '2c' },
      { kind: 'sortPrice' },
    ]);
    expect(batchCriteriaPartsOf(similarityBatch, all)).toEqual([
      { kind: 'aggregated', batches: 3, items: 1 },
    ]);
  });

  it('craft 探測各自是一個帶序號的分頁，條件摘要標示空的或工藝詞綴位置', () => {
    const craftBatch = (stepIndex: number, affix: 'prefix' | 'suffix'): SimilarBatch => ({
      key: `craft-${stepIndex}`,
      kind: 'craft',
      stepIndex,
      total: 4,
      inexact: false,
      priceMax: 120,
      priceCurrency: 'chaos',
      craft: { statKey: 'pseudo.pseudo_total_life', affix },
      criteria: {
        sort: 'price',
        keptReferenceCount: 2,
        requiredCount: 0,
        strictThresholds: true,
        propertyCount: 0,
        usedMarketWeights: false,
        droppedCount: 0,
        craftAffix: affix,
      },
      results: [],
    });
    const strict: SimilarBatch = {
      key: 'strict',
      kind: 'strict',
      total: 12,
      inexact: false,
      results: [],
    };
    const tabs = tabsOf([strict, craftBatch(1, 'prefix'), craftBatch(2, 'suffix')], 'home');
    expect(tabs.map((tab) => [tab.key, tab.kind, tab.index])).toEqual([
      ['home', 'home', undefined],
      ['strict', 'strict', undefined],
      ['craft-1', 'craft', 1],
      ['craft-2', 'craft', 2],
    ]);
    expect(tabs[2].craft).toEqual({ statKey: 'pseudo.pseudo_total_life', affix: 'prefix' });
    expect(batchCriteriaPartsOf(craftBatch(2, 'suffix'), [])).toEqual([
      { kind: 'strictStats', count: 2 },
      { kind: 'craftSlot', affix: 'suffix' },
      { kind: 'priceMax', label: '120c' },
      { kind: 'sortPrice' },
    ]);
  });
});

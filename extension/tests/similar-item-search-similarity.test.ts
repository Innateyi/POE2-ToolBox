import { describe, expect, it } from 'vitest';
import {
  draftKeysOfStatId,
  orderBySimilarity,
  scoreSimilarity,
  setPropertyEnabled,
  setStatRole,
  type DraftProperty,
} from '@/utils/similar-item-search';
import { chestDraft, chestResult, englishStatText } from './helpers/similar-search-fixtures';

const score = (lines: Parameters<typeof chestResult>[1], draft = chestDraft()) =>
  scoreSimilarity(draft, chestResult('x', lines).item, { englishStatText });

describe('scoreSimilarity', () => {
  it('無階級（工藝／舊格式）詞綴採純等權平均；全達標時 excess 反映平均超出幅度', () => {
    const untiered = {
      ...chestDraft(),
      stats: chestDraft().stats.map((stat) => ({ ...stat, tier: undefined })),
    };
    const partial = score({ life: 150, fire: 45, evasion: 50 }, untiered);
    expect(partial.similarity).toBeCloseTo((1 + 0.5 + 1) / 3, 5);
    expect(partial.excess).toBe(0);
    expect(partial.marks).toEqual({
      'pseudo.pseudo_total_life': 'met',
      'pseudo.pseudo_total_elemental_resistance': 'missing',
      'explicit.stat_124859000': 'met',
    });

    const upgraded = score({ life: 130, fire: 117, evasion: 65 }, untiered);
    expect(upgraded.similarity).toBe(1);
    expect(upgraded.excess).toBeCloseTo(0.3, 5);
  });

  it('依 Tier 加權且對最高階核心詞（T1／T2）未達標施加平方懲罰：缺 T1 比缺 T3 扣分更重', () => {
    const mixed = {
      ...chestDraft(),
      stats: [
        { ...chestDraft().stats[0], tier: 1 }, // life (T1, w=1.3, anchor)
        { ...chestDraft().stats[1], tier: 3 }, // fire (T3, w=1.0)
        { ...chestDraft().stats[2], tier: 3 }, // evasion (T3, w=1.0)
      ],
    };
    const missT1 = score({ fire: 90, evasion: 50 }, mixed);
    const missT3 = score({ life: 100, fire: 90 }, mixed);
    const nearAll = score({ life: 80, fire: 72, evasion: 40 }, mixed);

    // 缺 T1 核心詞：(1.0 + 1.0 - 0.35 * 1.3 * 1²) / 3.3 ≈ 0.4682
    expect(missT1.similarity).toBeCloseTo((2.0 - 0.35 * 1.3) / 3.3, 5);
    // 缺 T3 次要詞：(1.3 + 1.0) / 3.3 ≈ 0.6970
    expect(missT3.similarity).toBeCloseTo(2.3 / 3.3, 5);
    expect(missT3.similarity - missT1.similarity).toBeGreaterThan(0.2);
    // 全部 80% 達門檻時平方懲罰極小（0.2² = 0.04），接近 80%
    expect(nearAll.similarity).toBeGreaterThan(0.79);
  });

  it('達到門檻但未達原物品數值是「在容忍度內」，完全沒有是「缺少」', () => {
    const result = score({ life: 85 });
    expect(result.marks['pseudo.pseudo_total_life']).toBe('within');
    expect(result.marks['explicit.stat_124859000']).toBe('missing');
    expect(result.actuals['explicit.stat_124859000']).toBe(0);
    // 三項皆 T1 缺兩項：受錨點平方懲罰後仍大於 0（優於完全沒命中者）
    expect(result.similarity).toBeGreaterThan(0);
    expect(result.similarity).toBeLessThan(0.2);
  });

  it('必要 stat 不計入 Similarity；啟用的屬性要計入', () => {
    const required = setStatRole(chestDraft(), 'pseudo.pseudo_total_life', 'required');
    const armour: DraftProperty = {
      id: 'ev',
      value: 800,
      enabled: true,
      threshold: 640,
      customized: false,
    };
    const draft = { ...required, properties: [armour] };
    const result = scoreSimilarity(
      draft,
      chestResult('x', { fire: 90, evasion: 50 }, { extended: { ev: 400 } }).item,
      { englishStatText },
    );
    expect(result.marks).not.toHaveProperty('pseudo.pseudo_total_life');
    expect(result.marks.ev).toBe('missing');
    // fire(1.3*1) + evasion(1.3*1) + ev(1.0*0.5) = 3.1 / 3.6
    expect(result.similarity).toBeCloseTo((1.3 + 1.3 + 0.5) / (1.3 + 1.3 + 1), 5);
    expect(
      scoreSimilarity(setPropertyEnabled(draft, 'ev', false), chestResult('x', {}).item, {
        englishStatText,
      }).marks,
    ).not.toHaveProperty('ev');
  });

  it('沒有參考條件時 Similarity 為 1', () => {
    const draft = { ...chestDraft(), stats: [] };
    expect(scoreSimilarity(draft, chestResult('x', {}).item, { englishStatText }).similarity).toBe(
      1,
    );
  });
});

describe('orderBySimilarity', () => {
  it('偏科的物品（單一 stat 遠超目標、其他缺少）不會排第一', () => {
    const draft = chestDraft();
    const lopsided = chestResult('lopsided', { life: 500 });
    const balanced = chestResult('balanced', { life: 90, fire: 81, evasion: 45 });
    const ordered = orderBySimilarity(draft, [lopsided, balanced], { englishStatText });
    expect(ordered.map((entry) => entry.id)).toEqual(['balanced', 'lopsided']);
    // 全部 90%：0.9 - 0.35 * 0.1² = 0.8965
    expect(ordered[0].similarity).toBeCloseTo(0.8965, 5);
  });

  it('同為 100% 時：同級模式優先排貼近原數值者，升級模式優先排超出幅度高者', () => {
    const exact = chestResult('exact', { life: 100, fire: 90, evasion: 50 });
    const strong = chestResult('strong', { life: 150, fire: 135, evasion: 75 });

    const comparableOrdered = orderBySimilarity(
      chestDraft({ goal: 'comparable' }),
      [strong, exact],
      { englishStatText },
    );
    expect(comparableOrdered.map((entry) => entry.id)).toEqual(['exact', 'strong']);
    expect(comparableOrdered[0].excess).toBe(0);
    expect(comparableOrdered[1].excess).toBeCloseTo(0.5, 5);

    const upgradeOrdered = orderBySimilarity(chestDraft({ goal: 'upgrade' }), [exact, strong], {
      englishStatText,
    });
    expect(upgradeOrdered.map((entry) => entry.id)).toEqual(['strong', 'exact']);
  });

  it('有換算價格時支援相似度／性價比／價格三種排序；純價格排序無標價排最後、同價以相似度決勝', () => {
    const draft = chestDraft();
    const cheapLow = chestResult('cheapLow', { life: 80, fire: 70, evasion: 40 });
    const midBalanced = chestResult('midBalanced', { life: 95, fire: 90, evasion: 50 });
    const priceyPerfect = chestResult('priceyPerfect', { life: 100, fire: 90, evasion: 50 });
    const unpricedPerfect = chestResult('unpricedPerfect', { life: 100, fire: 90, evasion: 50 });
    const prices: Record<string, number> = {
      cheapLow: 0.5,
      midBalanced: 1,
      priceyPerfect: 100,
    };
    const entries = [priceyPerfect, cheapLow, unpricedPerfect, midBalanced];
    const priceInDivine = (entry: { id: string }) => prices[entry.id];

    // 預設（不指定 sortMode 但提供 priceInDivine）相容既有性價比排序
    expect(
      orderBySimilarity(draft, [priceyPerfect, midBalanced], {
        englishStatText,
        priceInDivine,
      }).map((entry) => entry.id),
    ).toEqual(['midBalanced', 'priceyPerfect']);

    // 純相似度：忽略價格
    expect(
      orderBySimilarity(draft, entries, {
        englishStatText,
        sortMode: 'similarity',
        priceInDivine,
      }).map((entry) => entry.id),
    ).toEqual(['priceyPerfect', 'unpricedPerfect', 'midBalanced', 'cheapLow']);

    // 性價比：綜合 Similarity 與價格
    expect(
      orderBySimilarity(draft, [priceyPerfect, midBalanced], {
        englishStatText,
        sortMode: 'value',
        priceInDivine,
      }).map((entry) => entry.id),
    ).toEqual(['midBalanced', 'priceyPerfect']);

    // 純價格（低到高）：無標價排最後
    expect(
      orderBySimilarity(draft, entries, {
        englishStatText,
        sortMode: 'price',
        priceInDivine,
      }).map((entry) => entry.id),
    ).toEqual(['cheapLow', 'midBalanced', 'priceyPerfect', 'unpricedPerfect']);
  });
});

describe('draftKeysOfStatId', () => {
  it('結果列的詞綴行對到草稿 stat：抗性與生命對 pseudo，破裂詞對 explicit', () => {
    expect(draftKeysOfStatId('explicit.stat_3372524247', englishStatText, 'poe1')).toEqual([
      'pseudo.pseudo_total_elemental_resistance',
    ]);
    expect(draftKeysOfStatId('implicit.stat_3299347043', englishStatText, 'poe1')).toEqual([
      'pseudo.pseudo_total_life',
    ]);
    expect(draftKeysOfStatId('fractured.stat_124859000', englishStatText, 'poe1')).toEqual([
      'explicit.stat_124859000',
    ]);
    expect(draftKeysOfStatId('enchant.stat_1', englishStatText, 'poe1')).toEqual([
      'enchant.stat_1',
    ]);
    expect(draftKeysOfStatId('nonsense', englishStatText, 'poe1')).toEqual([]);
  });
});

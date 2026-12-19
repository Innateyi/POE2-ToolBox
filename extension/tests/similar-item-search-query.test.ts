import { describe, expect, it } from 'vitest';
import poe1Stats from '@/public/json/poe1/locales/en/trade-stats.json';
import poe2Stats from '@/public/json/poe2/locales/en/trade-stats.json';
import poe1Chest from './fixtures/similar-item-search/poe1-chest.json';
import poe1Weapon from './fixtures/similar-item-search/poe1-weapon.json';
import poe2Weapon from './fixtures/similar-item-search/poe2-weapon.json';
import {
  buildSimilarSearchQuery,
  createSimilarSearchDraft,
  defaultStatDivisor,
  setGoal,
  setPropertyEnabled,
  setScope,
  setStatRole,
  setStatThreshold,
  type DraftStat,
  type SimilarSearchDraft,
} from '@/utils/similar-item-search';
import type { PoeVersion } from '@/utils/trade-context';

const statsOf = { poe1: poe1Stats.stats, poe2: poe2Stats.stats } as const;

/** 同一個代碼有多種寫法時，市集資料是陣列；取第一種 */
function englishStatTextOf(version: PoeVersion) {
  const stats = statsOf[version] as Record<string, string | string[]>;
  return (statId: string): string | undefined => {
    const text = stats[statId];
    return Array.isArray(text) ? text[0] : text;
  };
}

function draftOf(item: Record<string, unknown>, version: PoeVersion): SimilarSearchDraft {
  const draft = createSimilarSearchDraft(item, {
    version,
    englishStatText: englishStatTextOf(version),
  });
  if (!draft) throw new Error('no draft');
  return draft;
}

type Query = {
  status: { option: string };
  type?: string;
  stats: {
    type: string;
    filters: { id: string; value: Record<string, number> }[];
    value?: Record<string, number>;
  }[];
  filters: Record<string, { filters: Record<string, unknown> }>;
};
const queryOf = (body: Record<string, unknown>) => body.query as Query;

describe('buildSimilarSearchQuery', () => {
  it('同級模式（預設）：嚴格搜尋只用 and 門檻與價格由低到高排序，省略 weight 群組省複雜度', () => {
    const draft = draftOf(poe2Weapon, 'poe2');
    expect(draft.goal).toBe('comparable');
    const { body, dropped } = buildSimilarSearchQuery(draft, { phase: 'strict' });
    expect(dropped).toEqual([]);
    expect(body.sort).toEqual({ price: 'asc' });
    const query = queryOf(body);
    expect(query.status).toEqual({ option: 'securable' });
    expect(query.stats).toEqual([
      {
        type: 'and',
        filters: [
          { id: 'explicit.stat_518292764', value: { min: 3.7 } },
          { id: 'pseudo.pseudo_total_strength', value: { min: 24 } },
          { id: 'explicit.stat_748522257', value: { min: 16 } },
        ],
      },
    ]);

    // 放寬搜尋帶入 weight 群組與下限，但維持價格由低到高
    const relaxed = buildSimilarSearchQuery(draft, { phase: 'relaxed', weightMin: 2.4 });
    expect(relaxed.body.sort).toEqual({ price: 'asc' });
    expect(queryOf(relaxed.body).stats[0]).toMatchObject({
      type: 'weight',
      value: { min: 2.4 },
    });
  });

  it('升級模式嚴格搜尋：參考 stat 進加權群組（權重 Tier / max(目標值, 欄位軟上限)、依加權排序），同時在 and 群組要求門檻', () => {
    const draft = setGoal(draftOf(poe2Weapon, 'poe2'), 'upgrade');
    const { body, dropped } = buildSimilarSearchQuery(draft, { phase: 'strict' });
    expect(dropped).toEqual([]);
    expect(body.sort).toEqual({ 'statgroup.0': 'desc' });
    const query = queryOf(body);
    expect(query.status).toEqual({ option: 'securable' });
    const expectedWeights = draft.stats
      .filter((stat) => stat.role === 'reference')
      .map((stat) => ({
        id: stat.id,
        value: {
          weight:
            Math.round(
              ((stat.tier === 1 ? 1.3 : stat.tier === 2 ? 1.15 : 1) * 1e6) /
                defaultStatDivisor(stat, draft.category),
            ) / 1e6,
        },
      }));
    expect(query.stats[0]).toEqual({
      type: 'weight',
      filters: expectedWeights,
    });
    expect(query.stats[1]).toEqual({
      type: 'and',
      filters: [
        { id: 'explicit.stat_518292764', value: { min: 3.7 } },
        { id: 'pseudo.pseudo_total_strength', value: { min: 24 } },
        { id: 'explicit.stat_748522257', value: { min: 16 } },
      ],
    });

    // 清空單行門檻不應改變加權分母（永遠用 Source Item 原值）
    const cleared = setStatThreshold(draft, 'explicit.stat_748522257', undefined);
    const clearedQuery = queryOf(buildSimilarSearchQuery(cleared, { phase: 'strict' }).body);
    expect(clearedQuery.stats[0].filters).toEqual(query.stats[0].filters);
    expect(clearedQuery.stats[1].filters[2]).toEqual({ id: 'explicit.stat_748522257', value: {} });
  });

  it('無數字詞綴在嚴格搜尋只要求存在（{}，不是 { min: 0 }）', () => {
    const chest = {
      ...poe1Chest,
      explicitMods: [
        {
          description: 'Cannot be Frozen',
          domain: 'explicit',
          hash: 'stat.explicit.stat_876831634',
          mods: [{ name: 'X', tier: 'S1', magnitudes: [{ min: '1', max: '1' }] }],
        },
      ],
    };
    const draft = setGoal(draftOf(chest, 'poe1'), 'upgrade');
    const query = queryOf(buildSimilarSearchQuery(draft, { phase: 'strict' }).body);
    expect(query.stats[0]).toEqual({
      type: 'weight',
      filters: [{ id: 'explicit.stat_876831634', value: { weight: 1.3 } }],
    });
    expect(query.stats[1]).toEqual({
      type: 'and',
      filters: [{ id: 'explicit.stat_876831634', value: {} }],
    });
  });

  it('地板價與預算階梯查詢：支援 count 群組、trade_filters.price.max 與動態市場權重覆寫', () => {
    const draft = setStatRole(draftOf(poe2Weapon, 'poe2'), 'explicit.stat_3336890334', 'required');
    const floor = buildSimilarSearchQuery(draft, { phase: 'floor', countMin: 2 });
    expect(floor.body.sort).toEqual({ price: 'asc' });
    const floorQuery = queryOf(floor.body);
    expect(floorQuery.stats.map((group) => group.type)).toEqual(['count', 'and']);
    expect(floorQuery.stats[0]).toMatchObject({ type: 'count', value: { min: 2 } });
    // 放寬的 count 群組每條詞綴都帶 55% 軟下限
    expect(floorQuery.stats[0].filters.every((filter) => 'min' in filter.value)).toBe(true);

    const staircase = buildSimilarSearchQuery(draft, {
      phase: 'staircase',
      countMin: 2,
      priceMax: 42.2,
      statWeights: { 'pseudo.pseudo_total_strength': 2.5 },
    });
    expect(staircase.body.sort).toEqual({ 'statgroup.0': 'desc' });
    const staircaseQuery = queryOf(staircase.body);
    expect(staircaseQuery.stats.map((group) => group.type)).toEqual(['weight', 'count', 'and']);
    expect(staircaseQuery.filters.trade_filters).toEqual({
      filters: { price: { max: 43 } },
    });
    const strWeight = staircaseQuery.stats[0].filters.find(
      (filter) => filter.id === 'pseudo.pseudo_total_strength',
    )?.value.weight;
    // 力量 30 低於武器欄位軟上限 40，分母用軟上限
    expect(strWeight).toBe(Math.round((2.5 * 1e6) / 40) / 1e6);

    // 深入搜尋的純價格地板探測與 price.min 外掃（sort: 'price' 且無 weightMin）不得掛載無用的 weight 群組
    const deeperFloor = buildSimilarSearchQuery(draft, {
      phase: 'deeper',
      countMin: 2,
      priceMin: 35.9,
      sort: 'price',
    });
    expect(deeperFloor.body.sort).toEqual({ price: 'asc' });
    expect(queryOf(deeperFloor.body).stats.map((group) => group.type)).toEqual(['count', 'and']);
    expect(queryOf(deeperFloor.body).filters.trade_filters).toEqual({
      filters: { price: { min: 35 } },
    });
  });

  it('放寬搜尋：只留必要 stat 的門檻，加權群組用指定的總和下限', () => {
    const draft = setStatRole(draftOf(poe2Weapon, 'poe2'), 'explicit.stat_3336890334', 'required');
    const { body } = buildSimilarSearchQuery(draft, { phase: 'relaxed', weightMin: 2.5 });
    const query = queryOf(body);
    expect(query.stats[0]).toMatchObject({ type: 'weight', value: { min: 2.5 } });
    expect(query.stats[1]).toEqual({
      type: 'and',
      filters: [{ id: 'explicit.stat_3336890334', value: { min: 11 } }],
    });
  });

  it('沒有參考 stat 時不放加權群組、依價格排序；沒設門檻的必要 stat 只要求存在', () => {
    let draft = draftOf(poe1Chest, 'poe1');
    draft = setStatRole(draft, 'pseudo.pseudo_total_life', 'required');
    draft = setStatThreshold(draft, 'pseudo.pseudo_total_life', undefined);
    const { body } = buildSimilarSearchQuery(draft, { phase: 'strict' });
    expect(body.sort).toEqual({ price: 'asc' });
    expect(queryOf(body).stats).toEqual([
      { type: 'and', filters: [{ id: 'pseudo.pseudo_total_life', value: {} }] },
    ]);
  });

  it('負數門檻是上限', () => {
    const draft = draftOf(poe1Chest, 'poe1');
    const negative = {
      ...draft,
      stats: draft.stats.map((stat) =>
        stat.key === 'pseudo.pseudo_total_chaos_resistance'
          ? { ...stat, value: -17, threshold: -13, role: 'required' as const }
          : stat,
      ),
    };
    const { body } = buildSimilarSearchQuery(negative, { phase: 'relaxed' });
    expect(queryOf(body).stats).toContainEqual({
      type: 'and',
      filters: [{ id: 'pseudo.pseudo_total_chaos_resistance', value: { max: -13 } }],
    });
  });

  it('類別與稀有度、開啟的武器屬性當篩選；不帶物品等級、插槽、連線、汙染等條件', () => {
    const draft = setPropertyEnabled(draftOf(poe1Weapon, 'poe1'), 'crit', true);
    const query = queryOf(buildSimilarSearchQuery(draft, { phase: 'strict' }).body);
    expect(Object.keys(query.filters).sort()).toEqual(['type_filters', 'weapon_filters']);
    expect(query.filters.type_filters.filters).toEqual({
      category: { option: 'weapon.onesword' },
      rarity: { option: 'nonunique' },
    });
    expect(query.filters.weapon_filters.filters).toEqual({
      pdps: { min: 176 },
      crit: { min: 4.4 },
    });
    expect(query.type).toBeUndefined();
  });

  it('PoE 2 的武器與防具屬性放在 equipment_filters；同基底時改用基底名稱', () => {
    const draft = setScope(draftOf(poe2Weapon, 'poe2'), 'base');
    const query = queryOf(buildSimilarSearchQuery(draft, { phase: 'strict' }).body);
    expect(query.type).toBe('Marauding Mace');
    expect(query.filters.type_filters.filters).toEqual({ rarity: { option: 'nonunique' } });
    expect(query.filters.equipment_filters.filters).toEqual({ pdps: { min: 93 } });
  });

  it('超過複雜度上限 200 時，從階級最差的參考 stat 開始捨棄並回報', () => {
    const base = setGoal(draftOf(poe1Weapon, 'poe1'), 'upgrade');
    const stats: DraftStat[] = Array.from({ length: 20 }, (_, index) => ({
      key: `explicit.stat_${index + 1}`,
      id: `explicit.stat_${index + 1}`,
      text: `line ${index + 1}`,
      value: 10,
      tier: index + 1,
      role: 'reference',
      domain: 'any',
      threshold: 8,
      customized: false,
      pseudo: false,
    }));
    const draft = { ...base, stats };
    const strict = buildSimilarSearchQuery(draft, { phase: 'strict' });
    expect(strict.dropped).toEqual([
      'explicit.stat_20',
      'explicit.stat_19',
      'explicit.stat_18',
      'explicit.stat_17',
    ]);
    expect(queryOf(strict.body).stats[0].filters).toHaveLength(16);
    expect(buildSimilarSearchQuery(draft, { phase: 'relaxed' }).dropped).toEqual([]);

    // 多帶一個屬性篩選（+3）時，同類別（含 category + rarity）會再多捨棄一條參考 stat
    const withCrit = setPropertyEnabled(draft, 'crit', true);
    expect(buildSimilarSearchQuery(withCrit, { phase: 'strict' }).dropped).toHaveLength(5);
    // 改同基底少了 category 篩選（-3），可多留回一條
    expect(
      buildSimilarSearchQuery(setScope(withCrit, 'base'), { phase: 'strict' }).dropped,
    ).toHaveLength(4);
  });

  it('負向詞綴（value < 0）即使門檻填入 0 或正數，仍送出 max 上限與畫面 ≤ 一致', () => {
    const base = draftOf(poe1Chest, 'poe1');
    const negativeStat: DraftStat = {
      key: 'explicit.stat_neg',
      id: 'explicit.stat_neg',
      text: '-10 to Total Mana Cost',
      value: -10,
      role: 'reference',
      domain: 'any',
      threshold: 0,
      customized: true,
      pseudo: false,
    };
    const zeroQuery = queryOf(
      buildSimilarSearchQuery({ ...base, stats: [negativeStat] }, { phase: 'strict' }).body,
    );
    expect(zeroQuery.stats[0].filters).toEqual([{ id: 'explicit.stat_neg', value: { max: 0 } }]);

    const posQuery = queryOf(
      buildSimilarSearchQuery(
        { ...base, stats: [{ ...negativeStat, threshold: 2 }] },
        { phase: 'strict' },
      ).body,
    );
    expect(posQuery.stats[0].filters).toEqual([{ id: 'explicit.stat_neg', value: { max: 2 } }]);
  });
});

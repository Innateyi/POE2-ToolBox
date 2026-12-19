import { describe, expect, it } from 'vitest';
import {
  buildSimilarSearchQuery,
  createCraftPlanner,
  runSimilarSearch,
  SIMILAR_RUN_LIMITS,
  type CraftPlanner,
  type FetchedResult,
  type SimilarTradeTransport,
  type TransportOutcome,
} from '@/utils/similar-item-search';
import {
  CHEST_TYPES,
  STAT,
  chestBenchArtifact,
  craftCandidate,
} from './helpers/craft-bench-fixtures';
import {
  chestDraft,
  chestResult,
  englishStatText,
  referenceStat,
} from './helpers/similar-search-fixtures';

type Filter = { id: string; value?: Record<string, number> };
type Query = {
  stats: { type: string; filters: Filter[]; value?: { min?: number } }[];
  filters: {
    misc_filters?: { filters: Record<string, { option: string }> };
    trade_filters?: { filters?: { price?: { min?: number; max?: number } } };
  };
};

const planner = (): CraftPlanner =>
  createCraftPlanner({
    artifact: chestBenchArtifact(),
    allowedTypes: CHEST_TYPES,
    englishStatText,
  })!;

/**
 * 生命 85（門檻 68）、元素抗性總和 90（門檻 72）、閃避增幅 50（門檻 40）。
 * 生命工藝台最高階 71–85 保證 71 ≥ 門檻 68，所以生命與閃避都能 craft 探測。
 */
const draft = chestDraft({
  stats: [
    referenceStat('pseudo.pseudo_total_life', 85),
    referenceStat('pseudo.pseudo_total_elemental_resistance', 90),
    referenceStat('explicit.stat_124859000', 50),
  ],
});

describe('craft 探測的官方查詢', () => {
  it('拿掉可工藝的那條、其餘參考詞綴照嚴格門檻，加上「空的或工藝的同類詞綴 ≥ 1」與未汙染、未鏡像', () => {
    const { body } = buildSimilarSearchQuery(draft, {
      phase: 'craft',
      craft: { statKey: 'pseudo.pseudo_total_life', affix: 'prefix' },
      priceMax: 50,
    });
    const query = body.query as Query;
    expect(body.sort).toEqual({ price: 'asc' });
    expect(query.stats).toEqual([
      {
        type: 'count',
        value: { min: 1 },
        filters: [
          { id: 'pseudo.pseudo_number_of_empty_prefix_mods', value: { min: 1 } },
          { id: 'pseudo.pseudo_number_of_crafted_prefix_mods', value: { min: 1 } },
        ],
      },
      {
        type: 'and',
        filters: [
          { id: 'pseudo.pseudo_total_elemental_resistance', value: { min: 72 } },
          { id: 'explicit.stat_124859000', value: { min: 40 } },
        ],
      },
    ]);
    expect(query.filters.misc_filters).toEqual({
      filters: { corrupted: { option: 'false' }, mirrored: { option: 'false' } },
    });
    expect(query.filters.trade_filters?.filters?.price).toEqual({ max: 50 });
  });

  it('craft 階段沒帶探測目標時仍一律嚴格：不帶 count 群組，參考詞綴全在 and 群組', () => {
    const { body } = buildSimilarSearchQuery(draft, { phase: 'craft', countMin: 2 });
    const stats = (body.query as Query).stats;
    expect(stats.map((group) => group.type)).toEqual(['and']);
    expect(stats[0].filters.map((filter) => filter.id)).toEqual([
      'pseudo.pseudo_total_life',
      'pseudo.pseudo_total_elemental_resistance',
      'explicit.stat_124859000',
    ]);
  });

  it('後綴探測用 suffix 的空位 / 工藝位置', () => {
    const { body } = buildSimilarSearchQuery(draft, {
      phase: 'craft',
      craft: { statKey: 'pseudo.pseudo_total_elemental_resistance', affix: 'suffix' },
    });
    const ids = (body.query as Query).stats[0].filters.map((filter) => filter.id);
    expect(ids).toEqual([
      'pseudo.pseudo_number_of_empty_suffix_mods',
      'pseudo.pseudo_number_of_crafted_suffix_mods',
    ]);
  });
});

describe('craft 探測放寬局部屬性門檻', () => {
  const armourDraft = chestDraft({
    properties: [
      { id: 'ev', value: 1000, enabled: true, threshold: 800, customized: false },
      { id: 'es', value: 200, enabled: true, threshold: 160, customized: false },
    ],
  });
  type PropertyQuery = { filters: { armour_filters?: { filters: Record<string, unknown> } } };

  it('探測帶的屬性下限取代草稿門檻，沒帶的屬性照草稿', () => {
    const { body } = buildSimilarSearchQuery(armourDraft, {
      phase: 'craft',
      craft: { statKey: STAT.evasion, affix: 'prefix', propertyMinimums: { ev: 620 } },
    });
    expect((body.query as PropertyQuery).filters.armour_filters?.filters).toEqual({
      ev: { min: 620 },
      es: { min: 160 },
    });
  });

  it('放寬到 0 以下時不帶那個屬性篩選', () => {
    const { body } = buildSimilarSearchQuery(armourDraft, {
      phase: 'craft',
      craft: { statKey: STAT.evasion, affix: 'prefix', propertyMinimums: { ev: 0 } },
    });
    expect((body.query as PropertyQuery).filters.armour_filters?.filters).toEqual({
      es: { min: 160 },
    });
  });

  it('非 craft 階段忽略探測的屬性下限', () => {
    const { body } = buildSimilarSearchQuery(armourDraft, { phase: 'strict' });
    expect((body.query as PropertyQuery).filters.armour_filters?.filters).toEqual({
      ev: { min: 800 },
      es: { min: 160 },
    });
  });
});

interface ScriptedSearch {
  total: number;
  ids?: string[];
}

function scriptedTransport(script: ScriptedSearch[], items: Record<string, FetchedResult> = {}) {
  const searches: { query: Query; sort: Record<string, string> }[] = [];
  let fetched = 0;
  let index = 0;
  const transport: SimilarTradeTransport = {
    async search(body): Promise<TransportOutcome<{ id: string; result: string[]; total: number }>> {
      searches.push({ query: body.query as Query, sort: body.sort as Record<string, string> });
      const step = script[index++];
      if (!step) throw new Error(`unexpected search #${index}`);
      const ids =
        step.ids ??
        Array.from({ length: Math.min(step.total, 100) }, (_, n) => `s${index}_${n + 1}`);
      return { ok: true, data: { id: `q${index}`, result: ids, total: step.total } };
    },
    async fetch(ids) {
      fetched += ids.length;
      return {
        ok: true,
        data: ids.map((id) => items[id] ?? chestResult(id, { life: 100, fire: 90, evasion: 50 })),
      };
    },
  };
  return { transport, searches, fetchedCount: () => fetched };
}

const priceInChaos = (entry: FetchedResult): number | undefined => {
  const price = (entry.listing as { price?: { amount: number; currency: string } } | undefined)
    ?.price;
  if (!price) return undefined;
  if (price.currency === 'chaos') return price.amount;
  if (price.currency === 'divine') return price.amount * 150;
  return undefined;
};

const craftKinds = (searches: { query: Query }[]) =>
  searches.map((search) =>
    search.query.stats.some((group) =>
      group.filters.some((filter) => filter.id.startsWith('pseudo.pseudo_number_of_')),
    )
      ? 'craft'
      : 'other',
  );

describe('PoE 1 craft 探測的執行流程', () => {
  it('嚴格搜尋 ≥ 10 筆時只再跑最多 2 個 craft 探測（共 3 次搜尋），價格上限是嚴格的最低價', async () => {
    const { transport, searches } = scriptedTransport([{ total: 25 }, { total: 4 }, { total: 2 }]);
    const result = await runSimilarSearch(draft, {
      transport,
      englishStatText,
      priceInBase: priceInChaos,
      craftPlanner: planner(),
    });
    expect(result.searches).toBe(3);
    expect(result.reason).toBe('enough');
    expect(craftKinds(searches)).toEqual(['other', 'craft', 'craft']);
    for (const search of searches.slice(1)) {
      expect(search.query.filters.trade_filters?.filters?.price?.max).toBe(1);
      expect(search.query.filters.misc_filters?.filters).toEqual({
        corrupted: { option: 'false' },
        mirrored: { option: 'false' },
      });
    }
    expect(result.batches.map((batch) => batch.key)).toEqual([
      'strict',
      'craft-1',
      'craft-2',
      'similarity',
    ]);
    const craftBatch = result.batches.find((batch) => batch.key === 'craft-1');
    expect(craftBatch).toMatchObject({ kind: 'craft', stepIndex: 1, priceMax: 1 });
    expect(craftBatch?.craft).toEqual({ statKey: 'pseudo.pseudo_total_life', affix: 'prefix' });
    expect(result.continuation?.strictStoppedEarly).toBe(true);
  });

  it('探測帶局部屬性下限時，craft 搜尋改用放寬後的屬性篩選', async () => {
    const evasionDraft = chestDraft({
      properties: [{ id: 'ev', value: 1000, enabled: true, threshold: 800, customized: false }],
    });
    const relaxing: CraftPlanner = {
      probes: () => [
        {
          statKey: STAT.evasion,
          affix: 'prefix',
          benchGuaranteed: 56,
          propertyMinimums: { ev: 620 },
        },
      ],
      plan: () => undefined,
    };
    const { transport, searches } = scriptedTransport([{ total: 25 }, { total: 4 }]);
    const result = await runSimilarSearch(evasionDraft, {
      transport,
      englishStatText,
      craftPlanner: relaxing,
    });
    type Armour = { armour_filters?: { filters: Record<string, unknown> } };
    expect((searches[0].query.filters as Armour).armour_filters?.filters).toEqual({
      ev: { min: 800 },
    });
    expect((searches[1].query.filters as Armour).armour_filters?.filters).toEqual({
      ev: { min: 620 },
    });
    expect(result.batches.find((batch) => batch.kind === 'craft')?.craft).toEqual({
      statKey: STAT.evasion,
      affix: 'prefix',
      propertyMinimums: { ev: 620 },
    });
  });

  it('嚴格搜尋沒有帶價結果時，craft 探測不設價格上限', async () => {
    const { transport, searches } = scriptedTransport([
      { total: 25, ids: [] },
      { total: 1 },
      { total: 1 },
    ]);
    await runSimilarSearch(draft, { transport, englishStatText, craftPlanner: planner() });
    expect(searches[1].query.filters.trade_filters).toBeUndefined();
  });

  it('嚴格不足 10 筆：strict + 2 個 craft + 地板 + 頂配 + 階梯，最多 6 次搜尋、40 次 fetch', async () => {
    const pricedItems: Record<string, FetchedResult> = {};
    for (let search = 1; search <= 6; search += 1) {
      for (let n = 1; n <= 100; n += 1) {
        const id = `s${search}_${n}`;
        const base = chestResult(id, { life: 100, fire: 90, evasion: 50 });
        pricedItems[id] = {
          ...base,
          listing: { ...base.listing, price: { amount: search * 10 + n, currency: 'chaos' } },
        };
      }
    }
    const { transport, searches, fetchedCount } = scriptedTransport(
      [
        { total: 3 },
        { total: 30 },
        { total: 30 },
        { total: 500 },
        { total: 500 },
        { total: 500 },
        { total: 500 },
      ],
      pricedItems,
    );
    const result = await runSimilarSearch(draft, {
      transport,
      englishStatText,
      priceInBase: priceInChaos,
      craftPlanner: planner(),
    });
    expect(result.searches).toBeLessThanOrEqual(SIMILAR_RUN_LIMITS.searches);
    expect(fetchedCount()).toBeLessThanOrEqual(SIMILAR_RUN_LIMITS.fetched);
    expect(craftKinds(searches).slice(0, 3)).toEqual(['other', 'craft', 'craft']);
    const kinds = result.batches.map((batch) => batch.kind);
    expect(kinds.slice(0, 4)).toEqual(['strict', 'craft', 'craft', 'floor']);
    expect(kinds).toContain('ceiling');
    expect(kinds[kinds.length - 1]).toBe('similarity');
    // 嚴格的最低價（11c）成為 craft 探測的價格上限
    expect(searches[1].query.filters.trade_filters?.filters?.price?.max).toBe(11);
  });

  it('craft 批次的候選物品帶 Craft Plan，並以加工後的 Similarity 彙整進「依相似度」批次', async () => {
    const openPrefix = craftCandidate(
      'open',
      [
        { stat: STAT.evasion, value: 50, tier: 'P1' },
        { stat: STAT.fire, value: 45, tier: 'S1' },
        { stat: STAT.cold, value: 45, tier: 'S2' },
      ],
      { price: { amount: 1, currency: 'chaos' } },
    );
    const { transport } = scriptedTransport(
      [{ total: 12 }, { total: 1, ids: ['open'] }, { total: 0, ids: [] }],
      { open: openPrefix },
    );
    const result = await runSimilarSearch(draft, {
      transport,
      englishStatText,
      priceInBase: priceInChaos,
      priceInDivine: (entry) => {
        const chaos = priceInChaos(entry);
        return chaos === undefined ? undefined : chaos / 150;
      },
      sortMode: 'value',
      craftPlanner: planner(),
    });
    const similarity = result.batches.find((batch) => batch.kind === 'similarity');
    const open = similarity?.results.find((item) => item.id === 'open');
    expect(open?.craftPlan?.steps[0]).toMatchObject({ kind: 'bench', statId: STAT.life });
    expect(open?.marks['pseudo.pseudo_total_life']).toBe('craftable');
    expect(open?.similarity).toBeGreaterThan(0.8);
    expect(
      result.batches.find((batch) => batch.key === 'craft-1')?.results[0].craftPlan,
    ).toBeDefined();
  });

  it('PoE 2 從不跑 craft 探測、也不產生 Craft Plan', async () => {
    const { transport, searches } = scriptedTransport([{ total: 25 }]);
    const result = await runSimilarSearch(
      { ...draft, version: 'poe2' },
      { transport, englishStatText, craftPlanner: planner() },
    );
    expect(result.searches).toBe(1);
    expect(craftKinds(searches)).toEqual(['other']);
    expect(result.batches.flatMap((batch) => batch.results).every((item) => !item.craftPlan)).toBe(
      true,
    );
  });

  it('沒有 CraftPlanner（tier 資料不可用）時照原本流程', async () => {
    const { transport } = scriptedTransport([{ total: 25 }]);
    const result = await runSimilarSearch(draft, { transport, englishStatText });
    expect(result.searches).toBe(1);
  });
});

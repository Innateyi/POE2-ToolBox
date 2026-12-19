import { describe, expect, it } from 'vitest';
import type { ModsTiersArtifact } from '@/utils/affix-lexicon';
import {
  buildSimilarSearchQuery,
  createCraftPlanner,
  createSimilarSearchDraft,
  scoreSimilarity,
  setTolerance,
  type SimilarSearchDraft,
} from '@/utils/similar-item-search';
import { chestBenchArtifact } from './helpers/craft-bench-fixtures';
import { englishStatText } from './helpers/similar-search-fixtures';

const RING_ICON = `https://web.poecdn.com/gen/image/${Buffer.from(
  JSON.stringify([25, 14, { f: '2DItems/Rings/Ring1', w: 1, h: 1, scale: 1 }]),
).toString('base64')}/x/icon.png`;

const FIRE = 'stat_3372524247';
const LIFE = 'stat_3299347043';

function catalystQuality(label: string, value: number) {
  return [
    { name: `Quality (${label} Modifiers)`, values: [[`+${value}%`, 1]], displayMode: 0, type: 6 },
  ];
}

/** 戒指：火抗（已含催化劑加成的顯示值）+ 生命；`properties` 帶催化劑品質 */
function ring(
  id: string,
  lines: { fire: number; life: number },
  extra: { properties?: unknown[]; item?: Record<string, unknown> } = {},
) {
  const line = (hash: string, description: string, tier: string) => ({
    description,
    domain: 'explicit',
    hash: `stat.explicit.${hash}`,
    mods: [{ name: 'X', tier }],
  });
  return {
    id,
    item: {
      id,
      icon: RING_ICON,
      rarity: 'Rare',
      frameType: 2,
      baseType: 'Ruby Ring',
      typeLine: 'Ruby Ring',
      properties: extra.properties ?? [],
      explicitMods: [
        line(FIRE, `+${lines.fire}% to Fire Resistance`, 'S1'),
        line(LIFE, `+${lines.life} to maximum Life`, 'P2'),
      ],
      extended: {},
      ...extra.item,
    },
    listing: { price: { amount: 10, currency: 'chaos' }, hideout_token: `token-${id}` },
  };
}

const source = ring(
  'source',
  { fire: 48, life: 60 },
  { properties: catalystQuality('Resistance', 20) },
);

function sourceDraft(version: 'poe1' | 'poe2' = 'poe1'): SimilarSearchDraft {
  const draft = createSimilarSearchDraft(source.item, { version, englishStatText });
  if (!draft) throw new Error('draft expected');
  return draft;
}

const resistanceStats = (draft: SimilarSearchDraft) =>
  draft.stats.filter((stat) => stat.key.includes('resistance'));
const lifeStat = (draft: SimilarSearchDraft) =>
  draft.stats.find((stat) => stat.key.includes('life'))!;

describe('PoE 1 飾品 20% 催化劑：門檻還原到 0% 品質', () => {
  it('受催化劑影響的詞綴門檻以 48 ÷ 1.2 = 40 計算（80% → 32），Similarity 目標仍是來源數值 48', () => {
    const draft = sourceDraft();
    expect(draft.catalyst).toEqual({ family: 'resistance', quality: 20 });
    const resistances = resistanceStats(draft);
    expect(resistances.length).toBeGreaterThan(0);
    for (const stat of resistances) {
      expect(stat).toMatchObject({ value: 48, baselineValue: 40, threshold: 32 });
    }
    expect(lifeStat(draft)).toMatchObject({ value: 60, threshold: 48 });
    expect(lifeStat(draft).baselineValue).toBeUndefined();
  });

  it('改容忍度時也以 0% 品質基準重算；count 軟下限同樣以基準計算', () => {
    const draft = setTolerance(sourceDraft(), 90);
    for (const stat of resistanceStats(draft)) expect(stat.threshold).toBe(36);
    const { body } = buildSimilarSearchQuery(sourceDraft(), { phase: 'floor', countMin: 1 });
    const count = (
      body.query as { stats: { type: string; filters: { id: string; value: unknown }[] }[] }
    ).stats.find((group) => group.type === 'count')!;
    const resistance = count.filters.find((filter) => filter.id.includes('resistance'));
    expect(resistance?.value).toEqual({ min: 28 });
  });

  it('PoE 2 或沒有催化劑品質時不還原', () => {
    const poe2 = sourceDraft('poe2');
    expect(poe2.catalyst).toBeUndefined();
    const plain = createSimilarSearchDraft(ring('plain', { fire: 48, life: 60 }).item, {
      version: 'poe1',
      englishStatText,
    })!;
    for (const stat of resistanceStats(plain)) {
      expect(stat.baselineValue).toBeUndefined();
      expect(stat.threshold).toBe(38);
    }
  });
});

describe('Craft Plan：未上催化劑、未汙染的飾品計入 20% 催化劑', () => {
  const planner = createCraftPlanner({
    artifact: chestBenchArtifact(),
    allowedTypes: new Set(['ring']),
    englishStatText,
  })!;

  it('同階未上催化劑的戒指（火抗 40）：加上 20 個多稜的催化劑，火抗投影成 48、Similarity 回到 1', () => {
    const draft = sourceDraft();
    const candidate = ring('uncatalyzed', { fire: 40, life: 60 });
    const plan = planner.plan(draft, candidate);
    expect(plan?.steps).toEqual([
      {
        kind: 'catalyst',
        value: 20,
        cost: [{ currency: 'prismatic-catalyst', amount: 20 }],
        estimated: true,
      },
    ]);
    for (const stat of resistanceStats(draft)) expect(plan?.projection.stats[stat.key]).toBe(48);
    const scored = scoreSimilarity(draft, candidate.item, {
      englishStatText,
      projection: plan!.projection,
    });
    expect(scored.similarity).toBe(1);
  });

  it('已上其他催化劑、已有同種催化劑或汙染的戒指不計入催化劑', () => {
    const draft = sourceDraft();
    const other = ring(
      'other',
      { fire: 40, life: 60 },
      { properties: catalystQuality('Life and Mana', 20) },
    );
    expect(planner.plan(draft, other)?.steps.some((step) => step.kind === 'catalyst')).not.toBe(
      true,
    );
    const same = ring(
      'same',
      { fire: 40, life: 60 },
      { properties: catalystQuality('Resistance', 10) },
    );
    expect(planner.plan(draft, same)?.steps.some((step) => step.kind === 'catalyst')).not.toBe(
      true,
    );
    const corrupted = ring('corrupted', { fire: 40, life: 60 }, { item: { corrupted: true } });
    expect(planner.plan(draft, corrupted)).toBeUndefined();
  });

  it('有 mods-tiers.json 官方詞綴標籤時，依 ImplicitTags 精準判定催化劑，不被英文關鍵字與混合詞誤判', () => {
    const CHAOS_DOT_TAKEN = 'stat_900000001';
    const CHAOS_DMG = 'stat_900000002';
    const FIRE_LEECH_LIFE = 'stat_900000003';

    const ringArtifact: ModsTiersArtifact = {
      typeTable: [['ring']],
      groups: [
        '#% to fire resistance',
        '#% to fire resistance|||||#% of fire damage leeched as life',
        '#% reduced chaos damage taken over time',
        '#% increased chaos damage',
        '# to maximum life',
      ],
      tagTable: [
        ['elemental', 'fire', 'resistance'],
        ['elemental', 'fire', 'life', 'resistance'],
        ['chaos', 'resistance'],
        ['chaos', 'chaos_damage', 'damage'],
        ['life'],
      ],
      tiers: [
        {
          modId: 'FireResist1',
          level: 1,
          params: [[40, 48]],
          values: [['40', '48']],
          groupIdx: 0,
          typeIdx: 0,
          tagIdx: 0,
          affinities: ['normal'],
          generation_type: '2',
          id: `explicit.${FIRE}`,
        },
        // 混合詞綴同時含 fire resistance 與 life 標籤；不得污染單純的火抗判斷
        {
          modId: 'FireResistAndLeechHybrid1',
          level: 1,
          params: [
            [40, 48],
            [1, 1],
          ],
          values: [
            ['40', '48'],
            ['1', '1'],
          ],
          groupIdx: 1,
          typeIdx: 0,
          tagIdx: 1,
          affinities: ['incursion'],
          generation_type: '2',
          ids: [`explicit.${FIRE}`, `explicit.${FIRE_LEECH_LIFE}`],
        },
        // 英文寫法含 "Chaos Damage" 但官方標籤只有 chaos + resistance（無 chaos_damage），毒性催化劑不得放大
        {
          modId: 'ReducedChaosDoTTaken1',
          level: 1,
          params: [[10, 15]],
          values: [['10', '15']],
          groupIdx: 2,
          typeIdx: 0,
          tagIdx: 2,
          affinities: ['normal'],
          generation_type: '2',
          id: `explicit.${CHAOS_DOT_TAKEN}`,
        },
        {
          modId: 'ChaosDamage1',
          level: 1,
          params: [[20, 24]],
          values: [['20', '24']],
          groupIdx: 3,
          typeIdx: 0,
          tagIdx: 3,
          affinities: ['normal'],
          generation_type: '1',
          id: `explicit.${CHAOS_DMG}`,
        },
        {
          modId: 'MasterLife1',
          level: 1,
          params: [[40, 50]],
          values: [['40', '50']],
          groupIdx: 4,
          typeIdx: 0,
          tagIdx: 4,
          affinities: ['master'],
          generation_type: '1',
          id: `crafted.${LIFE}`,
        },
      ],
    };

    const customText = (statId: string) =>
      ({
        [`explicit.${CHAOS_DOT_TAKEN}`]: '#% reduced Chaos Damage taken over time',
        [`explicit.${CHAOS_DMG}`]: '#% increased Chaos Damage',
      })[statId] ?? englishStatText(statId);

    // 1. 毒性催化劑（Physical and Chaos Damage）：放大 Chaos Damage（chaos_damage），不誤放 reduced Chaos Damage taken over time
    const noxiousRing = {
      ...ring(
        'noxious',
        { fire: 40, life: 60 },
        { properties: catalystQuality('Physical and Chaos Damage', 20) },
      ).item,
      explicitMods: [
        {
          description: '12% reduced Chaos Damage taken over time',
          domain: 'explicit',
          hash: `stat.explicit.${CHAOS_DOT_TAKEN}`,
          mods: [{ name: 'X', tier: 'S1' }],
        },
        {
          description: '24% increased Chaos Damage',
          domain: 'explicit',
          hash: `stat.explicit.${CHAOS_DMG}`,
          mods: [{ name: 'Y', tier: 'P1' }],
        },
      ],
    };
    const noxiousDraft = createSimilarSearchDraft(noxiousRing, {
      version: 'poe1',
      englishStatText: customText,
      modsTiers: ringArtifact,
    })!;
    expect(noxiousDraft.stats.find((s) => s.key === `explicit.${CHAOS_DMG}`)?.baselineValue).toBe(
      20,
    );
    expect(
      noxiousDraft.stats.find((s) => s.key === `explicit.${CHAOS_DOT_TAKEN}`)?.baselineValue,
    ).toBeUndefined();

    // 2. 富饒的催化劑（Life and Mana）：單純火抗不得因混合詞的 life 標籤被誤放
    const fertileRing = ring(
      'fertile',
      { fire: 48, life: 60 },
      { properties: catalystQuality('Life and Mana', 20) },
    );
    const fertileDraft = createSimilarSearchDraft(fertileRing.item, {
      version: 'poe1',
      englishStatText: customText,
      modsTiers: ringArtifact,
    })!;
    expect(lifeStat(fertileDraft).baselineValue).toBe(50);
    for (const stat of resistanceStats(fertileDraft)) {
      expect(stat.baselineValue).toBeUndefined();
    }

    // 3. CraftPlanner 端同樣使用官方標籤，只對 chaos_damage 投影 20% 毒性催化劑
    const ringPlanner = createCraftPlanner({
      artifact: ringArtifact,
      allowedTypes: new Set(['ring']),
      englishStatText: customText,
    })!;
    const uncatalyzedNoxious = {
      id: 'uncat-noxious',
      item: {
        ...noxiousRing,
        properties: [],
        explicitMods: [
          {
            description: '12% reduced Chaos Damage taken over time',
            domain: 'explicit',
            hash: `stat.explicit.${CHAOS_DOT_TAKEN}`,
            mods: [{ name: 'X', tier: 'S1' }],
          },
          {
            description: '20% increased Chaos Damage',
            domain: 'explicit',
            hash: `stat.explicit.${CHAOS_DMG}`,
            mods: [{ name: 'Y', tier: 'P1' }],
          },
        ],
      },
      listing: { price: { amount: 10, currency: 'chaos' }, hideout_token: 'tok-nox' },
    };
    const plan = ringPlanner.plan(noxiousDraft, uncatalyzedNoxious);
    expect(plan?.steps.map((s) => s.kind)).toEqual(['catalyst']);
    expect(plan?.projection.stats[`explicit.${CHAOS_DMG}`]).toBe(24);
    expect(plan?.projection.stats[`explicit.${CHAOS_DOT_TAKEN}`]).toBeUndefined();
  });
});

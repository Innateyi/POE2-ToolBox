import { describe, expect, it } from 'vitest';
import type { ModsTiersArtifact } from '@/utils/affix-lexicon';
import {
  createCraftPlanner,
  createSimilarSearchDraft,
  scoreSimilarity,
  type CraftPlanner,
  type SimilarSearchDraft,
} from '@/utils/similar-item-search';
import {
  CHEST_TYPES,
  STAT,
  chestBenchArtifact,
  craftCandidate,
} from './helpers/craft-bench-fixtures';
import { chestDraft, englishStatText, referenceStat } from './helpers/similar-search-fixtures';

function planner(artifact = chestBenchArtifact()): CraftPlanner {
  const created = createCraftPlanner({ artifact, allowedTypes: CHEST_TYPES, englishStatText });
  if (!created) throw new Error('planner expected');
  return created;
}

/** 生命 100（門檻 80）、元素抗性總和 90（門檻 72）、閃避增幅 50（門檻 40）；全為 T1 */
const draft = chestDraft();

describe('CraftPlanner：craft 探測的工藝台上限檢查', () => {
  it('只挑門檻不超過該類別工藝台保證值（最高階最小值）的參考詞綴', () => {
    // 閃避保證 56 ≥ 門檻 40 可以；生命保證 71 < 門檻 80、抗性總和 72 > 單抗保證 29 不行
    const probes = planner().probes(draft);
    expect(probes.map((probe) => probe.statKey)).toEqual(['explicit.stat_124859000']);
    expect(probes[0]).toMatchObject({ affix: 'prefix', benchGuaranteed: 56 });

    // 生命門檻降到 68 時，保證 71 就夠，生命也能探測
    const lowLife = chestDraft({
      stats: [referenceStat('pseudo.pseudo_total_life', 85), ...draft.stats.slice(1)],
    });
    expect(
      planner()
        .probes(lowLife)
        .find((probe) => probe.statKey === 'pseudo.pseudo_total_life')?.benchGuaranteed,
    ).toBe(71);
  });

  it('門檻高於工藝台最大值時拒絕，即使來源那一行本身就是工藝詞綴', () => {
    const raised: SimilarSearchDraft = {
      ...draft,
      stats: draft.stats.map((stat) =>
        stat.key === 'pseudo.pseudo_total_life'
          ? { ...stat, threshold: 90, customized: true, crafted: true }
          : stat,
      ),
    };
    expect(
      planner()
        .probes(raised)
        .map((probe) => probe.statKey),
    ).toEqual(['explicit.stat_124859000']);
  });

  it('其他類別專用的工藝（戒指 +120 生命）不算進胸甲的工藝台上限', () => {
    const raised: SimilarSearchDraft = {
      ...draft,
      stats: draft.stats.map((stat) =>
        stat.key === 'pseudo.pseudo_total_life' ? { ...stat, threshold: 100 } : stat,
      ),
    };
    expect(
      planner()
        .probes(raised)
        .map((probe) => probe.statKey),
    ).not.toContain('pseudo.pseudo_total_life');
  });

  it('來源是工藝詞綴的行優先，其次是非核心錨點的詞綴，最多 2 個且不重複', () => {
    const mixed: SimilarSearchDraft = {
      ...draft,
      stats: [
        referenceStat('pseudo.pseudo_total_life', 100),
        { ...referenceStat('pseudo.pseudo_total_elemental_resistance', 30), tier: 4 },
        { ...referenceStat(STAT.evasion, 50), tier: undefined, crafted: true },
      ],
    };
    const probes = planner().probes(mixed);
    expect(probes.map((probe) => probe.statKey)).toEqual([
      STAT.evasion,
      'pseudo.pseudo_total_elemental_resistance',
    ]);
    expect(probes.map((probe) => probe.affix)).toEqual(['prefix', 'suffix']);
  });

  it('第二個探測優先換另一種詞綴位置（後綴）；沒有其他位置可探測時才用同一種', () => {
    /** 沒有工藝台可補的 T1 詞綴：只當核心錨點 */
    const anchor = referenceStat('explicit.stat_1000000001', 10);
    const spread: SimilarSearchDraft = {
      ...draft,
      stats: [
        anchor,
        { ...referenceStat('pseudo.pseudo_total_elemental_resistance', 30), tier: 2 },
        { ...referenceStat('pseudo.pseudo_total_life', 85), tier: 3 },
        { ...referenceStat(STAT.evasion, 50), tier: 4 },
      ],
    };
    const probes = planner().probes(spread);
    expect(probes.map((probe) => [probe.statKey, probe.affix])).toEqual([
      [STAT.evasion, 'prefix'],
      ['pseudo.pseudo_total_elemental_resistance', 'suffix'],
    ]);

    const prefixesOnly: SimilarSearchDraft = {
      ...spread,
      stats: spread.stats.filter((stat) => stat.key !== 'pseudo.pseudo_total_elemental_resistance'),
    };
    expect(
      planner()
        .probes(prefixesOnly)
        .map((probe) => probe.statKey),
    ).toEqual([STAT.evasion, 'pseudo.pseudo_total_life']);
  });

  it('同一條工藝台詞綴只探測一次（混合抗性工藝同時補元素抗性總和與混沌抗性）', () => {
    /** 把火抗工藝當成「火焰與混沌抗性」混合工藝：兩個草稿鍵都只能靠它補足 */
    const hybridText = (statId: string) =>
      statId === STAT.fire ? '+#% to Fire and Chaos Resistances' : englishStatText(statId);
    const hybrid = createCraftPlanner({
      artifact: chestBenchArtifact(),
      allowedTypes: CHEST_TYPES,
      englishStatText: hybridText,
    })!;
    const duplicated: SimilarSearchDraft = {
      ...draft,
      stats: [
        { ...referenceStat('pseudo.pseudo_total_chaos_resistance', 30), tier: 4 },
        { ...referenceStat('pseudo.pseudo_total_elemental_resistance', 30), tier: 3 },
      ],
    };
    // 混沌抗性只能靠火焰混合工藝；元素抗性總和最好的也是它（同為 35），不再探測第二次
    expect(hybrid.probes(duplicated).map((probe) => probe.statKey)).toEqual([
      'pseudo.pseudo_total_chaos_resistance',
    ]);
  });

  it('從 Source Item 推導草稿時，工藝詞綴的那一行標記為 crafted', () => {
    const source = craftCandidate('source', [
      { stat: STAT.life, value: 80, tier: 'P2' },
      { stat: STAT.evasion, value: 60, domain: 'crafted' },
    ]);
    const derived = createSimilarSearchDraft(source.item, { version: 'poe1', englishStatText });
    const evasion = derived?.stats.find((stat) => stat.key === 'explicit.stat_124859000');
    expect(evasion?.crafted).toBe(true);
    expect(derived?.stats.find((stat) => stat.key === 'pseudo.pseudo_total_life')?.crafted).toBe(
      undefined,
    );
  });

  it('PoE 2 不跑 craft 探測', () => {
    expect(planner().probes({ ...draft, version: 'poe2' })).toEqual([]);
  });
});

describe('CraftPlanner：候選物品的 Craft Plan', () => {
  const resistanceSuffixes = [
    { stat: STAT.fire, value: 45, tier: 'S1' },
    { stat: STAT.cold, value: 45, tier: 'S2' },
  ];

  it('有空前綴、缺生命：工藝台補上最高階生命（以保證拿到的最小值推算），生命標記為 craftable', () => {
    const candidate = craftCandidate('open-prefix', [
      { stat: STAT.evasion, value: 50, tier: 'P1' },
      ...resistanceSuffixes,
    ]);
    const plan = planner().plan(draft, candidate);
    expect(plan?.steps).toEqual([
      {
        kind: 'bench',
        statId: STAT.life,
        affix: 'prefix',
        value: 71,
        min: 71,
        max: 85,
        cost: [{ currency: 'divine', amount: 1 }],
        estimated: true,
      },
    ]);
    expect(plan?.cost).toEqual([{ currency: 'divine', amount: 1 }]);
    expect(plan?.projection.stats).toEqual({ 'pseudo.pseudo_total_life': 71 });

    // 保證值 71 未達門檻 80：加工後仍算缺少，但 Similarity 提高
    const raw = scoreSimilarity(draft, candidate.item, { englishStatText });
    const crafted = scoreSimilarity(draft, candidate.item, {
      englishStatText,
      projection: plan!.projection,
    });
    expect(raw.marks['pseudo.pseudo_total_life']).toBe('missing');
    expect(crafted.marks['pseudo.pseudo_total_life']).toBe('missing');
    expect(crafted.similarity).toBeGreaterThan(raw.similarity);

    // 門檻 68 時保證值 71 就達標，標記為 craftable
    const lowerTarget = chestDraft({
      stats: [
        referenceStat('pseudo.pseudo_total_life', 85),
        referenceStat('pseudo.pseudo_total_elemental_resistance', 90),
      ],
    });
    const lowerPlan = planner().plan(lowerTarget, candidate);
    const lowerCrafted = scoreSimilarity(lowerTarget, candidate.item, {
      englishStatText,
      projection: lowerPlan!.projection,
    });
    expect(lowerCrafted.marks['pseudo.pseudo_total_life']).toBe('craftable');
    expect(crafted.similarity).toBeGreaterThan(raw.similarity);
  });

  it('只差一點時選最便宜、保證值就過門檻的階級', () => {
    const lowLife = chestDraft({
      stats: [
        referenceStat('pseudo.pseudo_total_life', 30),
        referenceStat('pseudo.pseudo_total_elemental_resistance', 90),
      ],
    });
    const plan = planner().plan(
      lowLife,
      craftCandidate('cheap', [
        { stat: STAT.evasion, value: 50, tier: 'P1' },
        ...resistanceSuffixes,
      ]),
    );
    // 生命 30（門檻 24）：26–40 保證 26 就過門檻，最便宜
    expect(plan?.steps[0]).toMatchObject({ statId: STAT.life, value: 26, min: 26, max: 40 });
    expect(plan?.cost).toEqual([{ currency: 'chaos', amount: 4 }]);
  });

  it('挑階級以門檻為目標，不為了補滿來源數值而選更貴的階級', () => {
    // 生命 60（門檻 48）：56–70（20 混沌石）保證 56 已過門檻，不必用 71–85（1 神聖石）保證 60
    const midLife = chestDraft({
      stats: [
        referenceStat('pseudo.pseudo_total_life', 60),
        referenceStat('pseudo.pseudo_total_elemental_resistance', 90),
      ],
    });
    const plan = planner().plan(
      midLife,
      craftCandidate('mid', [{ stat: STAT.evasion, value: 50, tier: 'P1' }, ...resistanceSuffixes]),
    );
    expect(plan?.steps[0]).toMatchObject({ statId: STAT.life, value: 56, min: 56, max: 70 });
    expect(plan?.cost).toEqual([{ currency: 'chaos', amount: 20 }]);
  });

  it('groupIdx 互斥：已有一般生命詞綴時不能再工藝生命', () => {
    const candidate = craftCandidate('has-life', [
      { stat: STAT.life, value: 30, tier: 'P6' },
      { stat: STAT.evasion, value: 50, tier: 'P1' },
      ...resistanceSuffixes,
    ]);
    expect(planner().plan(draft, candidate)).toBeUndefined();
  });

  it('前綴已滿且沒有工藝詞綴時不建議工藝', () => {
    const candidate = craftCandidate(
      'full',
      [{ stat: STAT.evasion, value: 50, tier: 'P1' }, ...resistanceSuffixes],
      { item: { extended: { prefixes: 3, suffixes: 2 } } },
    );
    expect(planner().plan(draft, candidate)).toBeUndefined();
  });

  it('已有一條工藝詞綴時，洗掉後在同類位置重做到保證更高的階級（成本含重鑄石）', () => {
    const candidate = craftCandidate(
      'replace',
      [
        { stat: STAT.life, value: 100, tier: 'P1' },
        { stat: STAT.evasion, value: 50, tier: 'P2' },
        { stat: STAT.fire, value: 45, tier: 'S1' },
        { stat: STAT.cold, value: 25, tier: 'S4' },
        { stat: STAT.lightning, value: 16, domain: 'crafted' },
      ],
      { item: { extended: { prefixes: 3, suffixes: 3 } } },
    );
    const plan = planner().plan(draft, candidate);
    expect(plan?.steps).toEqual([
      {
        kind: 'bench',
        statId: STAT.lightning,
        fromStatId: STAT.lightning,
        fromValue: 16,
        affix: 'suffix',
        value: 29,
        min: 29,
        max: 35,
        cost: [
          { currency: 'scour', amount: 1 },
          { currency: 'divine', amount: 1 },
        ],
        estimated: true,
      },
    ]);
    // 45 + 25 + 保證 29 = 99
    expect(plan?.projection.stats['pseudo.pseudo_total_elemental_resistance']).toBe(99);
  });

  it('同一條工藝重擲不算加工：最高階的最小值沒有高於現有數值時不建議重做', () => {
    // 現有 30% 雷抗工藝（29–35）：還差 2 才到 90，但重做只保證 29，不是確定的改善
    const candidate = craftCandidate(
      'reroll',
      [
        { stat: STAT.life, value: 100, tier: 'P1' },
        { stat: STAT.evasion, value: 50, tier: 'P2' },
        { stat: STAT.fire, value: 45, tier: 'S1' },
        { stat: STAT.cold, value: 13, tier: 'S8' },
        { stat: STAT.lightning, value: 30, domain: 'crafted' },
      ],
      { item: { extended: { prefixes: 3, suffixes: 3 } } },
    );
    expect(planner().plan(draft, candidate)).toBeUndefined();
  });

  it('已有一條後綴工藝詞綴時，不能另外在空前綴補生命（工藝台一次只能一條）', () => {
    const candidate = craftCandidate('suffix-crafted', [
      { stat: STAT.evasion, value: 50, tier: 'P1' },
      { stat: STAT.fire, value: 45, tier: 'S1' },
      { stat: STAT.cold, value: 45, tier: 'S2' },
      { stat: STAT.lightning, value: 16, domain: 'crafted' },
    ]);
    expect(planner().plan(draft, candidate)).toBeUndefined();
  });

  it('汙染或鏡像的物品不加工', () => {
    const lines = [{ stat: STAT.evasion, value: 50, tier: 'P1' }, ...resistanceSuffixes];
    expect(
      planner().plan(draft, craftCandidate('corrupted', lines, { item: { corrupted: true } })),
    ).toBeUndefined();
    expect(
      planner().plan(draft, craftCandidate('mirrored', lines, { item: { duplicated: true } })),
    ).toBeUndefined();
  });

  it('PoE 2 不產生 Craft Plan', () => {
    const candidate = craftCandidate('poe2', [
      { stat: STAT.evasion, value: 50, tier: 'P1' },
      ...resistanceSuffixes,
    ]);
    expect(planner().plan({ ...draft, version: 'poe2' }, candidate)).toBeUndefined();
  });

  it('官方工藝台成本同步後改用官方成本、不再標示為估算', () => {
    const official = planner(
      chestBenchArtifact({
        craftCost: { EinharMasterIncreasedLife5_: { exalted: 3 } },
      }),
    );
    const plan = official.plan(
      draft,
      craftCandidate('official', [
        { stat: STAT.evasion, value: 50, tier: 'P1' },
        ...resistanceSuffixes,
      ]),
    );
    expect(plan?.steps[0]).toMatchObject({ cost: [{ currency: 'exalted', amount: 3 }] });
    expect(plan?.steps[0].estimated).toBeUndefined();
  });

  it('官方成本可以有多種通貨（divine + sacred-orb），格式不對的成本退回保守估算', () => {
    const plannerWith = (craftCost: Record<string, number>) =>
      planner(chestBenchArtifact({ craftCost: { EinharMasterIncreasedLife5_: craftCost } }));
    const candidate = craftCandidate('multi', [
      { stat: STAT.evasion, value: 50, tier: 'P1' },
      ...resistanceSuffixes,
    ]);
    expect(plannerWith({ divine: 4, 'sacred-orb': 1 }).plan(draft, candidate)?.cost).toEqual([
      { currency: 'divine', amount: 4 },
      { currency: 'sacred-orb', amount: 1 },
    ]);
    const invalid = plannerWith({ divine: -1 }).plan(draft, candidate);
    expect(invalid?.steps[0]).toMatchObject({
      cost: [{ currency: 'divine', amount: 1 }],
      estimated: true,
    });
  });
});

describe('CraftPlanner：Harvest 元素抗性互換與品質', () => {
  /** 讓單一抗性不合併成總和，直接以各元素的代碼比較（驗證互換本身） */
  const perElementText = (statId: string) =>
    /stat_(3372524247|4220027924|1671376347)$/.test(statId) ? undefined : englishStatText(statId);
  const perElementPlanner = () =>
    createCraftPlanner({
      artifact: chestBenchArtifact(),
      allowedTypes: CHEST_TYPES,
      englishStatText: perElementText,
    })!;
  const fireDraft = chestDraft({
    stats: [referenceStat(STAT.fire, 40), referenceStat(STAT.cold, 40)],
  });
  const full = { item: { extended: { prefixes: 1, suffixes: 3 } } };

  it('缺火抗、有雷抗：把雷抗轉成火抗', () => {
    const candidate = craftCandidate(
      'swap',
      [
        { stat: STAT.cold, value: 40, tier: 'S1' },
        { stat: STAT.lightning, value: 40, tier: 'S2' },
      ],
      full,
    );
    const plan = perElementPlanner().plan(fireDraft, candidate);
    expect(plan?.steps).toEqual([
      {
        kind: 'harvest',
        fromStatId: STAT.lightning,
        statId: STAT.fire,
        value: 40,
        cost: [{ currency: 'chaos', amount: 20 }],
        estimated: true,
      },
    ]);
    expect(plan?.projection.stats[STAT.fire]).toBe(40);
  });

  it('火、冰、雷三種抗性都已在物品上時不能互換', () => {
    const candidate = craftCandidate(
      'locked',
      [
        { stat: STAT.fire, value: 5, tier: 'S9' },
        { stat: STAT.cold, value: 40, tier: 'S1' },
        { stat: STAT.lightning, value: 40, tier: 'S2' },
      ],
      full,
    );
    expect(perElementPlanner().plan(fireDraft, candidate)).toBeUndefined();
  });

  it('汙染或鏡像的物品不能互換', () => {
    const lines = [
      { stat: STAT.cold, value: 40, tier: 'S1' },
      { stat: STAT.lightning, value: 40, tier: 'S2' },
    ];
    for (const extra of [{ corrupted: true }, { duplicated: true }]) {
      const candidate = craftCandidate('blocked', lines, { item: { ...full.item, ...extra } });
      expect(perElementPlanner().plan(fireDraft, candidate)).toBeUndefined();
    }
  });

  it('品質未滿 20% 且防禦只在補滿品質後才達門檻時，Craft Plan 加上補品質', () => {
    const evasionDraft = chestDraft({
      stats: [],
      properties: [{ id: 'ev', value: 600, enabled: true, threshold: 480, customized: false }],
    });
    const quality = (value: string) => [
      { name: 'Quality', values: [[value, 1]], displayMode: 0, type: 6 },
    ];
    const candidate = craftCandidate('quality', [{ stat: STAT.evasion, value: 50, tier: 'P1' }], {
      item: { extended: { ev: 500 }, properties: quality('+0%') },
    });
    const plan = planner().plan(evasionDraft, candidate);
    expect(plan?.steps.map((step) => step.kind)).toEqual(['quality']);
    const scored = scoreSimilarity(evasionDraft, candidate.item, {
      englishStatText,
      projection: plan!.projection,
    });
    expect(scored.marks.ev).toBe('craftable');

    const highQuality = craftCandidate('q20', [{ stat: STAT.evasion, value: 50, tier: 'P1' }], {
      item: { extended: { ev: 500 }, properties: quality('+20%') },
    });
    expect(planner().plan(evasionDraft, highQuality)).toBeUndefined();
  });

  it('不同文字模板但同一個 ModFamily 時禁止工藝（例如法杖已有自然火傷前綴時，不能再工藝法術傷害）', () => {
    const SPELL_DMG = 'stat_2974417149';
    const FIRE_DMG = 'stat_3962278098';
    const CAST_SPEED = 'stat_2891184298';
    const wandArtifact: ModsTiersArtifact = {
      typeTable: [['wand']],
      groups: ['#% increased spell damage', '#% increased fire damage', '#% increased cast speed'],
      families: ['WeaponCasterDamagePrefix', 'IncreasedCastSpeed'],
      tiers: [
        {
          modId: 'FireDamagePrefixOnWeapon1',
          level: 1,
          params: [[50, 59]],
          values: [['50', '59']],
          groupIdx: 1,
          typeIdx: 0,
          familyIdx: 0,
          affinities: ['normal'],
          generation_type: '1',
          id: `explicit.${FIRE_DMG}`,
        },
        {
          modId: 'MasterSpellDamage3',
          level: 1,
          params: [[45, 54]],
          values: [['45', '54']],
          groupIdx: 0,
          typeIdx: 0,
          familyIdx: 0,
          affinities: ['master'],
          generation_type: '1',
          id: `crafted.${SPELL_DMG}`,
        },
        {
          modId: 'MasterCastSpeed3',
          level: 1,
          params: [[16, 20]],
          values: [['16', '20']],
          groupIdx: 2,
          typeIdx: 0,
          familyIdx: 1,
          affinities: ['master'],
          generation_type: '2',
          id: `crafted.${CAST_SPEED}`,
        },
      ],
    };
    const wandText = (statId: string) =>
      ({
        [`explicit.${SPELL_DMG}`]: '#% increased Spell Damage',
        [`explicit.${FIRE_DMG}`]: '#% increased Fire Damage',
        [`explicit.${CAST_SPEED}`]: '#% increased Cast Speed',
      })[statId] ?? englishStatText(statId);
    const wandPlanner = createCraftPlanner({
      artifact: wandArtifact,
      allowedTypes: new Set(['wand']),
      englishStatText: wandText,
    })!;
    const wandDraft: SimilarSearchDraft = {
      ...chestDraft({
        category: 'weapon.wand',
        stats: [
          referenceStat('pseudo.pseudo_increased_spell_damage', 50),
          referenceStat('pseudo.pseudo_total_cast_speed', 18),
        ],
        properties: [],
      }),
    };
    const candidate = {
      id: 'wand-with-fire',
      item: {
        id: 'wand-with-fire',
        rarity: 'Rare',
        frameType: 2,
        baseType: 'Imbued Wand',
        typeLine: 'Imbued Wand',
        explicitMods: [
          {
            description: '55% increased Fire Damage',
            domain: 'explicit',
            hash: `stat.explicit.${FIRE_DMG}`,
            mods: [{ name: 'Fire', tier: 'P1' }],
          },
        ],
        extended: { prefixes: 1, suffixes: 0 },
      },
      listing: { price: { amount: 10, currency: 'chaos' }, hideout_token: 'tok-wand' },
    };

    const plan = wandPlanner.plan(wandDraft, candidate);
    // 同為 WeaponCasterDamagePrefix 的法傷工藝必須被擋下，改選不衝突的施法速度後綴
    expect(plan?.steps.map((step) => step.statId)).toEqual([`explicit.${CAST_SPEED}`]);
  });

  it('ModFamily 互斥依前後綴與物品勢力區分，且複合詞完整存在時正確阻擋', () => {
    const SPELL_CRIT = 'stat_737908626';
    const LOCAL_CRIT = 'stat_2375316951';
    const FIRE_DMG = 'stat_3962278098';
    const NON_CHAOS_EXTRA = 'stat_999000111';
    const SPELL_DMG = 'stat_2974417149';

    const wandArtifact: ModsTiersArtifact = {
      typeTable: [['wand']],
      groups: [
        '#% increased critical strike chance for spells',
        '#% increased critical strike chance',
        '#% increased fire damage',
        '#% increased spell damage',
        '#% increased spell damage|||||gain #% of non-chaos damage as extra chaos damage',
      ],
      families: [
        'SpellCriticalStrikeChanceIncrease',
        'CriticalStrikeChanceIncrease',
        'FireDamagePercentagePrefix',
        'FireDamagePercentage',
        'WeaponCasterDamagePrefix',
      ],
      tiers: [
        // 一般法術暴率（SpellCriticalStrikeChanceIncrease）與塑界法術暴率（CriticalStrikeChanceIncrease）共用同一 hash
        {
          modId: 'SpellCriticalStrikeChance1',
          level: 1,
          params: [[80, 100]],
          values: [['80', '100']],
          groupIdx: 0,
          typeIdx: 0,
          familyIdx: 0,
          affinities: ['normal'],
          generation_type: '2',
          id: `explicit.${SPELL_CRIT}`,
        },
        {
          modId: 'CriticalStrikeChanceSpellsSupportedUber1',
          level: 1,
          params: [[80, 100]],
          values: [['80', '100']],
          groupIdx: 0,
          typeIdx: 0,
          familyIdx: 1,
          affinities: ['shaper'],
          generation_type: '2',
          id: `explicit.${SPELL_CRIT}`,
        },
        {
          modId: 'MasterLocalCrit3',
          level: 1,
          params: [[25, 30]],
          values: [['25', '30']],
          groupIdx: 1,
          typeIdx: 0,
          familyIdx: 1,
          affinities: ['master'],
          generation_type: '2',
          id: `crafted.${LOCAL_CRIT}`,
        },
        // 同 hash 的掘獄前綴（FireDamagePercentagePrefix）與後綴工藝（FireDamagePercentage）不同群組
        {
          modId: 'DelveFireDamagePrefix1',
          level: 1,
          params: [[25, 30]],
          values: [['25', '30']],
          groupIdx: 2,
          typeIdx: 0,
          familyIdx: 2,
          affinities: ['delve'],
          generation_type: '1',
          id: `explicit.${FIRE_DMG}`,
        },
        {
          modId: 'MasterFireDamageSuffix1',
          level: 1,
          params: [[20, 25]],
          values: [['20', '25']],
          groupIdx: 2,
          typeIdx: 0,
          familyIdx: 3,
          affinities: ['master'],
          generation_type: '2',
          id: `crafted.${FIRE_DMG}`,
        },
        // 複合詞（含 SPELL_DMG + NON_CHAOS_EXTRA）屬於 WeaponCasterDamagePrefix，與法傷工藝互斥
        {
          modId: 'IncursionSpellAndNonChaos1',
          level: 1,
          params: [
            [70, 80],
            [4, 5],
          ],
          values: [
            ['70', '80'],
            ['4', '5'],
          ],
          groupIdx: 4,
          typeIdx: 0,
          familyIdx: 4,
          affinities: ['incursion'],
          generation_type: '1',
          ids: [`explicit.${SPELL_DMG}`, `explicit.${NON_CHAOS_EXTRA}`],
        },
        {
          modId: 'MasterSpellDamage3',
          level: 1,
          params: [[45, 54]],
          values: [['45', '54']],
          groupIdx: 3,
          typeIdx: 0,
          familyIdx: 4,
          affinities: ['master'],
          generation_type: '1',
          id: `crafted.${SPELL_DMG}`,
        },
      ],
    };

    const wandText = (statId: string) =>
      ({
        [`explicit.${SPELL_CRIT}`]: '#% increased Critical Strike Chance for Spells',
        [`explicit.${LOCAL_CRIT}`]: '#% increased Critical Strike Chance',
        [`explicit.${FIRE_DMG}`]: '#% increased Fire Damage',
        [`explicit.${SPELL_DMG}`]: '#% increased Spell Damage',
        [`explicit.${NON_CHAOS_EXTRA}`]: 'Gain #% of Non-Chaos Damage as extra Chaos Damage',
      })[statId] ?? englishStatText(statId);

    const wandPlanner = createCraftPlanner({
      artifact: wandArtifact,
      allowedTypes: new Set(['wand']),
      englishStatText: wandText,
    })!;

    // 1. 無勢力法杖有一般法術暴率：不得被塑界詞污染，仍可工藝局部暴率
    const critDraft = chestDraft({
      category: 'weapon.wand',
      stats: [referenceStat(`explicit.${LOCAL_CRIT}`, 25)],
      properties: [],
    });
    const uninfluencedWand = {
      id: 'wand-uninfluenced',
      item: {
        id: 'wand-uninfluenced',
        rarity: 'Rare',
        frameType: 2,
        baseType: 'Imbued Wand',
        typeLine: 'Imbued Wand',
        explicitMods: [
          {
            description: '90% increased Critical Strike Chance for Spells',
            domain: 'explicit',
            hash: `stat.explicit.${SPELL_CRIT}`,
            mods: [{ name: 'SpellCrit', tier: 'S1' }],
          },
        ],
        extended: { prefixes: 0, suffixes: 1 },
      },
      listing: { price: { amount: 10, currency: 'chaos' }, hideout_token: 'tok-1' },
    };
    expect(wandPlanner.plan(critDraft, uninfluencedWand)?.steps[0]?.statId).toBe(
      `explicit.${LOCAL_CRIT}`,
    );

    // 2. 塑界法杖有法術暴率：套用塑界 ModFamily，正確擋下局部暴率工藝
    const shaperWand = {
      ...uninfluencedWand,
      id: 'wand-shaper',
      item: { ...uninfluencedWand.item, id: 'wand-shaper', influences: { shaper: true } },
    };
    expect(wandPlanner.plan(critDraft, shaperWand)).toBeUndefined();

    // 3. 跨前後綴：已有掘獄火傷前綴（P1），仍可工藝不同群組的火傷後綴
    const fireDraft = chestDraft({
      category: 'weapon.wand',
      stats: [referenceStat(`explicit.${FIRE_DMG}`, 45)],
      properties: [],
    });
    const delvePrefixWand = {
      id: 'wand-delve-prefix',
      item: {
        id: 'wand-delve-prefix',
        rarity: 'Rare',
        frameType: 2,
        baseType: 'Imbued Wand',
        typeLine: 'Imbued Wand',
        explicitMods: [
          {
            description: '28% increased Fire Damage',
            domain: 'explicit',
            hash: `stat.explicit.${FIRE_DMG}`,
            mods: [{ name: 'Subterranean', tier: 'P1' }],
          },
        ],
        extended: { prefixes: 1, suffixes: 0 },
      },
      listing: { price: { amount: 10, currency: 'chaos' }, hideout_token: 'tok-2' },
    };
    expect(wandPlanner.plan(fireDraft, delvePrefixWand)?.steps[0]?.statId).toBe(
      `explicit.${FIRE_DMG}`,
    );

    // 4. 複合詞：同時具備兩條 stat 的神廟複合詞正確擋下同 ModFamily 的法傷工藝；只含其中一條無關詞時不誤擋
    const spellDraft = chestDraft({
      category: 'weapon.wand',
      stats: [referenceStat('pseudo.pseudo_increased_spell_damage', 120)],
      properties: [],
    });
    const hybridWand = {
      id: 'wand-hybrid',
      item: {
        id: 'wand-hybrid',
        rarity: 'Rare',
        frameType: 2,
        baseType: 'Imbued Wand',
        typeLine: 'Imbued Wand',
        explicitMods: [
          {
            description: '75% increased Spell Damage',
            domain: 'explicit',
            hash: `stat.explicit.${SPELL_DMG}`,
            mods: [{ name: 'Tacati', tier: 'P1' }],
          },
          {
            description: 'Gain 5% of Non-Chaos Damage as extra Chaos Damage',
            domain: 'explicit',
            hash: `stat.explicit.${NON_CHAOS_EXTRA}`,
            mods: [{ name: 'Tacati', tier: 'P1' }],
          },
        ],
        extended: { prefixes: 1, suffixes: 0 },
      },
      listing: { price: { amount: 10, currency: 'chaos' }, hideout_token: 'tok-3' },
    };
    expect(wandPlanner.plan(spellDraft, hybridWand)).toBeUndefined();

    const partialNonChaosOnly = {
      id: 'wand-partial',
      item: {
        ...hybridWand.item,
        id: 'wand-partial',
        explicitMods: [hybridWand.item.explicitMods[1]],
      },
      listing: { price: { amount: 10, currency: 'chaos' }, hideout_token: 'tok-4' },
    };
    expect(wandPlanner.plan(spellDraft, partialNonChaosOnly)?.steps[0]?.statId).toBe(
      `explicit.${SPELL_DMG}`,
    );
  });
});

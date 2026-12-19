import { describe, expect, it } from 'vitest';
import { localItemModel } from '@/utils/similar-item-search/local-item';
import {
  createCraftPlanner,
  findPoe1Base,
  parsePoe1BaseStats,
  scoreSimilarity,
  type CraftPlanner,
  type Poe1BaseStats,
} from '@/utils/similar-item-search';
import {
  INT_CHEST_TYPES,
  LOCAL,
  RAW_BASE_STATS,
  TWO_HAND_AXE_TYPES,
  localBenchArtifact,
  localDraft,
  localItem,
  property,
  stat,
  weaponProperties,
} from './helpers/local-craft-fixtures';
import { englishStatText } from './helpers/similar-search-fixtures';

const baseStats = parsePoe1BaseStats(RAW_BASE_STATS) as Poe1BaseStats;

function planner(
  allowedTypes: ReadonlySet<string>,
  options: { source?: Record<string, unknown>; baseStats?: Poe1BaseStats | null } = {},
): CraftPlanner {
  const created = createCraftPlanner({
    artifact: localBenchArtifact(),
    allowedTypes,
    englishStatText,
    baseStats: options.baseStats === undefined ? baseStats : options.baseStats,
    ...(options.source ? { source: options.source } : {}),
  });
  if (!created) throw new Error('planner expected');
  return created;
}

describe('poe1/base-stats.json 的驗證與基底查詢', () => {
  it('schemaVersion 不符或不是物件時不使用；格式不對的單筆基底略過', () => {
    expect(parsePoe1BaseStats(null)).toBeUndefined();
    expect(parsePoe1BaseStats({ ...RAW_BASE_STATS, schemaVersion: 2 })).toBeUndefined();
    const parsed = parsePoe1BaseStats({
      ...RAW_BASE_STATS,
      weapons: {
        'Two Hand Axe': [
          ...RAW_BASE_STATS.weapons['Two Hand Axe'],
          { name: 'Broken Axe', physical: [10], critChance: 5, attackRate: 1.2 },
        ],
      },
    });
    expect(parsed?.weapons['Two Hand Axe'].map((base) => base.name)).toEqual(['Vaal Axe']);
  });

  it('同名基底（Two-Toned Boots）依物品上的防禦種類區分', () => {
    const boots = (extended: Record<string, number>) =>
      findPoe1Base(baseStats, { baseType: 'Two-Toned Boots', extended });
    expect(boots({ ev: 300, es: 60 })).toMatchObject({
      kind: 'armour',
      base: { evasion: [126, 145], energyShield: [26, 30] },
    });
    expect(boots({ ar: 300, es: 60 })).toMatchObject({
      kind: 'armour',
      base: { armour: [126, 145], energyShield: [26, 30] },
    });
    expect(boots({})).toBeUndefined();
    expect(findPoe1Base(baseStats, { baseType: 'Vaal Axe' })).toMatchObject({ kind: 'weapon' });
  });
});

/**
 * Vaal Axe（物理 104–174、攻速 1.15）+「Adds 20 to 40 Physical Damage」+ 工藝「99% increased Physical Damage」：
 * PoB 局部公式（品質 20% 相乘）pDPS = (139 + 30) × 1.99 × 1.2 × 1.15 = 464.1
 */
const weaponSource = localItem(
  'source-axe',
  'Vaal Axe',
  [
    { stat: LOCAL.physFlat, value: 30, tier: 'P2' },
    { stat: LOCAL.physPercent, value: 99, domain: 'crafted' },
  ],
  { extended: { pdps: 464.1, dps: 464.1 }, properties: weaponProperties(1.15) },
);
const weaponDraft = localDraft('weapon.twoaxe', 'Vaal Axe', {
  weaponMode: 'pdps',
  stats: [
    stat(LOCAL.physPercent, 99, { tier: undefined, crafted: true }),
    stat(LOCAL.physFlat, 30, { tier: 2 }),
  ],
  properties: [property('pdps', 464.1, 371)],
});

describe('craft 探測放寬局部武器屬性門檻（PoB 局部公式）', () => {
  it('拿掉局部物理增幅：pDPS 下限 = 門檻 × 不含該詞的 pDPS ÷ 做上工藝台最高階保證值（100%）後的 pDPS', () => {
    const probes = planner(TWO_HAND_AXE_TYPES, { source: weaponSource.item }).probes(weaponDraft);
    expect(probes.map((probe) => probe.statKey)).toEqual([LOCAL.physPercent, LOCAL.physFlat]);
    // 371 × 1 ÷ 2.00 = 185.5
    expect(probes[0].propertyMinimums).toEqual({ pdps: 185.5 });
    // 平物理工藝台最高階保證值平均 27：371 − 27 × 1.99 × 1.2 × 1.15 = 296.85，取到 0.1 往下
    expect(probes[1].propertyMinimums).toEqual({ pdps: 296.8 });
  });

  it('沒有基底資料或沒有 Source Item 時不放寬屬性門檻', () => {
    const noBase = planner(TWO_HAND_AXE_TYPES, { source: weaponSource.item, baseStats: null });
    expect(noBase.probes(weaponDraft).every((probe) => !probe.propertyMinimums)).toBe(true);
    const noSource = planner(TWO_HAND_AXE_TYPES);
    expect(noSource.probes(weaponDraft).every((probe) => !probe.propertyMinimums)).toBe(true);
  });
});

describe('Craft Plan 重算加工後的武器 pDPS / eDPS / DPS', () => {
  /** 同基底、只有平物理、前綴有空位：pDPS = 169 × 1.2 × 1.15 = 233.2 */
  const candidate = localItem(
    'open-axe',
    'Vaal Axe',
    [{ stat: LOCAL.physFlat, value: 30, tier: 'P2' }],
    { extended: { pdps: 233.2, dps: 233.2 }, properties: weaponProperties(1.15) },
  );

  it('工藝局部物理增幅：門檻 79% 由 80–99（4 混沌石）保證 80% 補足，pDPS 過門檻、標記 craftable', () => {
    const plan = planner(TWO_HAND_AXE_TYPES).plan(weaponDraft, candidate);
    expect(plan?.steps).toEqual([
      {
        kind: 'bench',
        statId: LOCAL.physPercent,
        affix: 'prefix',
        value: 80,
        min: 80,
        max: 99,
        cost: [{ currency: 'chaos', amount: 4 }],
      },
    ]);
    // 233.2 × 1.80 ≈ 419.8，過 pDPS 門檻 371
    expect(plan?.projection.properties).toMatchObject({ pdps: 419.8, dps: 419.8 });
    const scored = scoreSimilarity(weaponDraft, candidate.item, {
      englishStatText,
      projection: plan!.projection,
    });
    expect(scored.marks.pdps).toBe('craftable');
    // 保證值只到門檻內（80% < 99%），Similarity 接近但不到 1
    expect(scored.similarity).toBeGreaterThan(0.9);
    expect(scored.similarity).toBeLessThan(1);
  });

  it('只比 eDPS 時，平火焰工藝以保證值（兩段範圍最小值平均 85）推算：eDPS 從 0 變 85 × 1.15 ≈ 97.7', () => {
    const edpsDraft = localDraft('weapon.twoaxe', 'Vaal Axe', {
      weaponMode: 'edps',
      properties: [property('edps', 115, 92)],
    });
    const plan = planner(TWO_HAND_AXE_TYPES).plan(edpsDraft, candidate);
    expect(plan?.steps[0]).toMatchObject({
      statId: LOCAL.fireFlat,
      value: 85,
      min: 85,
      max: 100,
    });
    expect(plan?.projection.properties).toMatchObject({ edps: 97.7, dps: 330.9 });
  });

  it('補品質重算總 DPS：品質只放大物理，DPS 跟著 pDPS 的差值變動、eDPS 不變', () => {
    const dpsDraft = localDraft('weapon.twoaxe', 'Vaal Axe', {
      weaponMode: 'dps',
      properties: [property('dps', 300, 290)],
    });
    /** 0% 品質、前後綴全滿（不能工藝）：20 品質 pDPS 200 + eDPS 100 = DPS 300 */
    const lowQuality = localItem('low-quality-axe', 'Vaal Axe', [], {
      extended: { pdps: 200, edps: 100, dps: 300, prefixes: 3, suffixes: 3 },
      properties: [
        ...weaponProperties(1.15),
        { name: 'Quality', values: [['+0%', 1]], displayMode: 0, type: 6 },
      ],
    });
    const plan = planner(TWO_HAND_AXE_TYPES).plan(dpsDraft, lowQuality);
    expect(plan?.steps.map((step) => step.kind)).toEqual(['quality']);
    // 目前品質：pDPS 200 × 100 ÷ 120 = 166.7，DPS = 300 − 33.3 = 266.7
    expect(plan?.projection.properties).toMatchObject({ dps: 300, pdps: 200 });
    expect(plan?.projection.baseline.properties).toMatchObject({ dps: 266.7, pdps: 166.7 });
    expect(plan?.projection.properties).not.toHaveProperty('edps');
    const scored = scoreSimilarity(dpsDraft, lowQuality.item, {
      englishStatText,
      projection: plan!.projection,
    });
    expect(scored.marks.dps).toBe('craftable');
  });

  it('沒有基底資料時照樣工藝詞綴，但不推算局部屬性', () => {
    const plan = planner(TWO_HAND_AXE_TYPES, { baseStats: null }).plan(weaponDraft, candidate);
    expect(plan?.steps[0]).toMatchObject({ statId: LOCAL.physPercent, value: 80 });
    expect(plan?.projection.properties).toEqual({});
  });
});

describe('局部防具工藝：放寬門檻與加工後的能量護盾', () => {
  it('拿掉工藝的局部能量護盾增幅 74%：以保證 56% 放寬，ES 下限 = 328 ÷ 1.56 = 210', () => {
    const source = localItem(
      'source-regalia',
      'Vaal Regalia',
      [{ stat: LOCAL.esPercent, value: 74, domain: 'crafted' }],
      { extended: { es: 411 } },
    );
    const draft = localDraft('armour.chest', 'Vaal Regalia', {
      // 門檻 56：工藝台最高階 56–74 保證 56 就達標，才會探測
      stats: [stat(LOCAL.esPercent, 74, { tier: undefined, crafted: true, threshold: 56 })],
      properties: [property('es', 411, 328)],
    });
    const [probe] = planner(INT_CHEST_TYPES, { source: source.item }).probes(draft);
    expect(probe).toMatchObject({ statKey: LOCAL.esPercent, propertyMinimums: { es: 210 } });
  });

  it('只有屬性目標時也會挑能拉高能量護盾的局部工藝：保證 56% 時 236 × 1.56 ≈ 368（優於平 ES）', () => {
    const draft = localDraft('armour.chest', 'Vaal Regalia', {
      stats: [stat(LOCAL.life, 80, { tier: 3 })],
      properties: [property('es', 600, 480)],
    });
    const candidate = localItem(
      'plain-regalia',
      'Vaal Regalia',
      [{ stat: LOCAL.life, value: 80, tier: 'P3' }],
      { extended: { es: 236 } },
    );
    const plan = planner(INT_CHEST_TYPES).plan(draft, candidate);
    expect(plan?.steps).toEqual([
      {
        kind: 'bench',
        statId: LOCAL.esPercent,
        affix: 'prefix',
        value: 56,
        min: 56,
        max: 74,
        cost: [{ currency: 'chaos', amount: 2 }],
      },
    ]);
    expect(plan?.projection.properties).toEqual({ es: 368 });
  });
});

describe('局部公式的品質倍率跟官方一致：max(目前品質, 20%)', () => {
  const quality = (value: number) => [{ name: 'Quality', type: 6, values: [[`+${value}%`, 1]] }];
  const axe = (q: number) =>
    localItem('axe', 'Vaal Axe', [], { properties: quality(q), extended: {} }).item;
  const pdpsOf = (item: Record<string, unknown>) =>
    localItemModel('weapon.twoaxe', findPoe1Base(baseStats, item), item, [])?.values().pdps;

  it('品質超過 20% 時照實際品質計算：Vaal Axe 28% 品質 pDPS = 139 × 1.28 × 1.15', () => {
    expect(pdpsOf(axe(28))).toBeCloseTo(139 * 1.28 * 1.15, 6);
  });

  it('品質未滿 20% 時跟官方一樣補到 20%', () => {
    expect(pdpsOf(axe(5))).toBeCloseTo(139 * 1.2 * 1.15, 6);
  });
});

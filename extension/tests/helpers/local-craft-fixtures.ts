import type { CompactModTier, ModsTiersArtifact } from '@/utils/affix-lexicon';
import type { DraftProperty, DraftStat, SimilarSearchDraft } from '@/utils/similar-item-search';

/**
 * 局部武器 / 防具工藝的精簡資料：取自 3.30 `mods-tiers.json` 的雙手斧與智慧胸甲工藝台（含官方 `craftCost`），
 * 以及 `poexd-data` `poe1/base-stats.json` 的幾個基底（同名的 Two-Toned Boots 以防禦欄位區分）。
 */
export const TWO_HAND_AXE_TYPES = new Set(['two-hand-axe']);
export const INT_CHEST_TYPES = new Set(['body-armour', 'body_armours_int']);

export const LOCAL = {
  physPercent: 'explicit.stat_1509134228',
  physFlat: 'explicit.stat_1940865751',
  fireFlat: 'explicit.stat_709508406',
  esPercent: 'explicit.stat_4015621042',
  esFlat: 'explicit.stat_4052037485',
  life: 'explicit.stat_3299347043',
} as const;

const hashOf = (statId: string) => statId.slice(statId.indexOf('.') + 1);

function master(
  modId: string,
  statId: string,
  params: CompactModTier['params'],
  groupIdx: number,
  typeIdx: number,
  craftCost: Record<string, number>,
  affinity: 'master' | 'normal' = 'master',
): CompactModTier {
  return {
    modId,
    level: 1,
    params,
    values: [],
    groupIdx,
    typeIdx,
    affinities: [affinity],
    generation_type: '1',
    id: `${affinity === 'master' ? 'crafted' : 'explicit'}.${hashOf(statId)}`,
    ...(affinity === 'master' ? { craftCost } : {}),
  };
}

export function localBenchArtifact(): ModsTiersArtifact {
  return {
    typeTable: [['two-hand-axe'], ['body-armour', 'body_armours_int']],
    groups: [],
    tiers: [
      master(
        'LocalIncreasedPhysicalDamagePercent1',
        LOCAL.physPercent,
        [[40, 49], 0],
        32,
        0,
        {},
        'normal',
      ),
      master('EinharMasterLocalIncreasedPhysicalDamage1', LOCAL.physPercent, [[40, 59], 0], 32, 0, {
        alt: 4,
      }),
      master(
        'EinharMasterLocalIncreasedPhysicalDamage2_',
        LOCAL.physPercent,
        [[60, 79], 0],
        32,
        0,
        { alt: 8 },
      ),
      master('EinharMasterLocalIncreasedPhysicalDamage3', LOCAL.physPercent, [[80, 99], 0], 32, 0, {
        chaos: 4,
      }),
      master(
        'EinharMasterLocalIncreasedPhysicalDamage4___',
        LOCAL.physPercent,
        [[100, 129], 0],
        32,
        0,
        { exalted: 4 },
      ),
      master(
        'EinharMasterLocalPhysicalDamageTwoHand1',
        LOCAL.physFlat,
        [
          [9, 12],
          [18, 21],
        ],
        35,
        0,
        { transmute: 4 },
      ),
      master(
        'EinharMasterLocalPhysicalDamageTwoHand3',
        LOCAL.physFlat,
        [
          [18, 24],
          [36, 42],
        ],
        35,
        0,
        { chaos: 4 },
      ),
      master(
        'EinharMasterLocalFireDamageTwoHand3',
        LOCAL.fireFlat,
        [
          [60, 72],
          [110, 128],
        ],
        50,
        0,
        { chaos: 4 },
      ),
      master('EinharMasterEnergyShieldPercent1', LOCAL.esPercent, [[26, 35]], 36, 1, {
        transmute: 4,
      }),
      master('EinharMasterEnergyShieldPercent3_', LOCAL.esPercent, [[56, 74]], 36, 1, { chaos: 2 }),
      master('EinharMasterFlatEnergyShield3', LOCAL.esFlat, [[56, 69]], 13, 1, { chaos: 2 }),
    ],
  };
}

/** `poe1/base-stats.json` 的原始形狀（交給 `parsePoe1BaseStats` 驗證） */
export const RAW_BASE_STATS = {
  schemaVersion: 1,
  patch: '3.30.0.4.3',
  weapons: {
    'Two Hand Axe': [
      { name: 'Vaal Axe', physical: [104, 174], critChance: 5, attackRate: 1.15, range: 13 },
    ],
  },
  armours: {
    'Body Armour': [{ name: 'Vaal Regalia', energyShield: [171, 197], movementSpeed: -3 }],
    Boots: [
      { name: 'Two-Toned Boots', evasion: [126, 145], energyShield: [26, 30] },
      { name: 'Two-Toned Boots', armour: [126, 145], evasion: [126, 145] },
      { name: 'Two-Toned Boots', armour: [126, 145], energyShield: [26, 30] },
    ],
  },
};

const TEMPLATE: Readonly<Record<string, (value: number) => string>> = {
  [LOCAL.physPercent]: (value) => `${value}% increased Physical Damage`,
  [LOCAL.physFlat]: (value) => `Adds ${value - 10} to ${value + 10} Physical Damage`,
  [LOCAL.fireFlat]: (value) => `Adds ${value - 10} to ${value + 10} Fire Damage`,
  [LOCAL.esPercent]: (value) => `${value}% increased Energy Shield`,
  [LOCAL.esFlat]: (value) => `+${value} to maximum Energy Shield`,
  [LOCAL.life]: (value) => `+${value} to maximum Life`,
};

export interface LocalLine {
  stat: string;
  /** 平均值（「Adds 20 to 40」為 30） */
  value: number;
  tier?: string;
  domain?: 'explicit' | 'crafted';
}

/** 帶 `extended` 與面板屬性的 `/fetch` 結果 */
export function localItem(
  id: string,
  baseType: string,
  lines: readonly LocalLine[],
  extra: {
    extended?: Record<string, unknown>;
    properties?: unknown[];
    item?: Record<string, unknown>;
  } = {},
) {
  const entryOf = (line: LocalLine, index: number) => ({
    description: TEMPLATE[line.stat](line.value),
    domain: line.domain ?? 'explicit',
    hash: `stat.${line.stat}`,
    mods: [{ name: `M${index}`, ...(line.tier ? { tier: line.tier } : {}) }],
  });
  const explicit = lines.filter((line) => line.domain !== 'crafted');
  const crafted = lines.filter((line) => line.domain === 'crafted');
  return {
    id,
    item: {
      id,
      rarity: 'Rare',
      frameType: 2,
      baseType,
      typeLine: baseType,
      explicitMods: explicit.map(entryOf),
      ...(crafted.length > 0 ? { craftedMods: crafted.map(entryOf) } : {}),
      properties: extra.properties ?? [],
      extended: extra.extended ?? {},
      ...extra.item,
    },
    listing: { price: { amount: 10, currency: 'chaos' }, hideout_token: `token-${id}` },
  };
}

export const weaponProperties = (aps: number) => [
  { name: 'Attacks per Second', values: [[aps.toFixed(2), 0]], displayMode: 0, type: 13 },
];

export function stat(key: string, value: number, extra: Partial<DraftStat> = {}): DraftStat {
  return {
    key,
    id: key,
    text: key,
    value,
    tier: 1,
    role: 'reference',
    domain: 'any',
    threshold: Math.floor(value * 0.8),
    customized: false,
    pseudo: key.startsWith('pseudo.'),
    ...extra,
  };
}

export function property(id: DraftProperty['id'], value: number, threshold: number): DraftProperty {
  return { id, value, enabled: true, threshold, customized: false };
}

export function localDraft(
  category: string,
  baseType: string,
  overrides: Partial<SimilarSearchDraft>,
): SimilarSearchDraft {
  return {
    version: 'poe1',
    category,
    baseType,
    scope: 'category',
    goal: 'comparable',
    tolerance: 80,
    status: 'securable',
    stats: [],
    properties: [],
    ...overrides,
  };
}

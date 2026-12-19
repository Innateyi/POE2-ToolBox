import type { CompactModTier, ModsTiersArtifact } from '@/utils/affix-lexicon';

/**
 * 精簡版 PoE 1 `mods-tiers.json`：取自 3.30 的胸甲 Crafting Bench（`master`）與對應的一般詞綴池，
 * 只保留 Craft Plan 需要的欄位（階級範圍、`groupIdx`、前後綴、類型）。
 */
export const CHEST_TYPES = new Set(['body-armour', 'body_armours_dex']);

const LIFE = 'stat_3299347043';
const FIRE = 'stat_3372524247';
const COLD = 'stat_4220027924';
const LIGHTNING = 'stat_1671376347';
const EVASION = 'stat_124859000';

export const STAT = {
  life: `explicit.${LIFE}`,
  fire: `explicit.${FIRE}`,
  cold: `explicit.${COLD}`,
  lightning: `explicit.${LIGHTNING}`,
  evasion: `explicit.${EVASION}`,
} as const;

const GROUPS = [
  '# to maximum life',
  '#% to fire resistance',
  '#% to cold resistance',
  '#% to lightning resistance',
  '#% increased evasion rating',
];

type Generation = '1' | '2';

function tier(
  modId: string,
  stat: string,
  generation: Generation,
  range: [number, number],
  groupIdx: number,
  affinity: 'normal' | 'master',
  extra: Partial<CompactModTier> = {},
): CompactModTier {
  return {
    modId,
    level: 1,
    params: [range],
    values: [[String(range[0]), String(range[1])]],
    groupIdx,
    typeIdx: 0,
    affinities: [affinity],
    generation_type: generation,
    id: `${affinity === 'master' ? 'crafted' : 'explicit'}.${stat}`,
    ...extra,
  };
}

export function chestBenchArtifact(
  options: { craftCost?: Record<string, Record<string, number>> } = {},
): ModsTiersArtifact {
  const cost = (modId: string) =>
    options.craftCost?.[modId] ? { craftCost: options.craftCost[modId] } : {};
  const master = (
    modId: string,
    stat: string,
    generation: Generation,
    range: [number, number],
    groupIdx: number,
  ) => tier(modId, stat, generation, range, groupIdx, 'master', cost(modId));
  return {
    typeTable: [['body-armour', 'body_armours_dex'], ['ring']],
    groups: GROUPS,
    tiers: [
      tier('IncreasedLife7', LIFE, '1', [70, 84], 0, 'normal'),
      tier('FireResist5', FIRE, '2', [24, 29], 1, 'normal'),
      tier('ColdResist5', COLD, '2', [24, 29], 2, 'normal'),
      tier('LightningResist5', LIGHTNING, '2', [24, 29], 3, 'normal'),
      tier('LocalIncreasedEvasionRatingPercent5', EVASION, '1', [68, 79], 4, 'normal'),
      master('HelenaMasterIncreasedLife1', LIFE, '1', [15, 25], 0),
      master('EinharMasterIncreasedLife2', LIFE, '1', [26, 40], 0),
      master('EinharMasterIncreasedLife3', LIFE, '1', [41, 55], 0),
      master('EinharMasterIncreasedLife4', LIFE, '1', [56, 70], 0),
      master('EinharMasterIncreasedLife5_', LIFE, '1', [71, 85], 0),
      master('HelenaMasterFireResist1', FIRE, '2', [16, 20], 1),
      master('EinharMasterFireResist2', FIRE, '2', [21, 28], 1),
      master('EinharMasterFireResist3_', FIRE, '2', [29, 35], 1),
      master('HelenaMasterColdResist1_', COLD, '2', [16, 20], 2),
      master('EinharMasterColdResist3__', COLD, '2', [29, 35], 2),
      master('HelenaMasterLightningResist1', LIGHTNING, '2', [16, 20], 3),
      master('EinharMasterLightningResist3_', LIGHTNING, '2', [29, 35], 3),
      master('EinharMasterEvasionPercent1', EVASION, '1', [26, 35], 4),
      master('EinharMasterEvasionPercent3', EVASION, '1', [56, 74], 4),
      // 戒指專用的工藝：類別不符，不得出現在胸甲的工藝台上
      {
        ...tier('RingOnlyLife', LIFE, '1', [100, 120], 0, 'master'),
        typeIdx: 1,
      },
    ],
  };
}

const ICON = `https://web.poecdn.com/gen/image/${Buffer.from(
  JSON.stringify([25, 14, { f: '2DItems/Armours/BodyArmours/BodyDex1', w: 2, h: 3, scale: 1 }]),
).toString('base64')}/x/icon.png`;

const TEMPLATE: Readonly<Record<string, string>> = {
  [STAT.life]: '+# to maximum Life',
  [STAT.fire]: '+#% to Fire Resistance',
  [STAT.cold]: '+#% to Cold Resistance',
  [STAT.lightning]: '+#% to Lightning Resistance',
  [STAT.evasion]: '#% increased Evasion Rating',
};

export interface CraftLine {
  stat: string;
  value: number;
  /** `P1`、`S3`…；工藝詞綴省略 */
  tier?: string;
  domain?: 'explicit' | 'crafted' | 'fractured';
}

/** 帶前後綴階級代碼的 `/fetch` 結果，供 Craft Plan 判斷空詞綴、工藝詞綴與 `groupIdx` 衝突 */
export function craftCandidate(
  id: string,
  lines: readonly CraftLine[],
  options: { price?: { amount: number; currency: string }; item?: Record<string, unknown> } = {},
) {
  const entryOf = (line: CraftLine, index: number) => ({
    description: TEMPLATE[line.stat].replace('#', String(line.value)),
    domain: line.domain ?? 'explicit',
    hash: `stat.${line.stat}`,
    mods: [
      {
        name: `M${index}`,
        ...(line.tier ? { tier: line.tier } : {}),
        magnitudes: [{ min: '1', max: String(line.value) }],
      },
    ],
  });
  const explicit = lines.filter((line) => (line.domain ?? 'explicit') !== 'crafted');
  const crafted = lines.filter((line) => line.domain === 'crafted');
  return {
    id,
    item: {
      id,
      icon: ICON,
      rarity: 'Rare',
      frameType: 2,
      baseType: 'Eelskin Tunic',
      typeLine: 'Eelskin Tunic',
      explicitMods: explicit.map(entryOf),
      ...(crafted.length > 0 ? { craftedMods: crafted.map(entryOf) } : {}),
      extended: {},
      ...options.item,
    },
    listing: {
      price: options.price ?? { amount: 10, currency: 'chaos' },
      hideout_token: `token-${id}`,
    },
  };
}

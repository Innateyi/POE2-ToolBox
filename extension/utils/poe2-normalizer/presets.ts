/**
 * PoE 2 符文覆寫（Rune Override）單層分組選項定義與跨模組持久化（ADR-0027）。
 *
 * 設計原則：
 * - 以單層分組清單同時呈現「自動推導」與「指定符文／指定增幅」，下方搭配「完美｜高階｜普通」階級切換
 * - 武器正交 1 孔混插（攻速核心／混沌核心）獨立勾選；限 1 防具符文（崇敬基準）收斂於自動推導
 * - 完整向下相容舊版 `chrome.storage.local` 儲存鍵（如 `auto_phys`、`auto_elem`、`phys_flat`、`auto_block`）
 */
import { t, type I18nKey } from '@/utils/i18n';
import {
  DEFAULT_SCEPTRE_RUNE_SELECTION,
  getEffectiveArmourDefenseFocus,
  type ArmourDefenseFocus,
  type ArmourRuneSelection,
  type RuneBudgetTier,
  type SceptreRuneSelection,
  type WeaponRuneSelection,
} from './types';

export interface RuneOptionSpec<TConfig> {
  key: string;
  label: string;
  shortLabel: string;
  meta?: string;
  group?: string;
  groupLabel?: string;
  config: TConfig;
}

interface TierVariantSpec<TConfig> {
  readonly labelKey: I18nKey;
  readonly shortLabelKey: I18nKey;
  readonly metaKey?: I18nKey;
  readonly config: TConfig;
}

interface TieredRuneOptionDef<TConfig> {
  readonly key: string;
  readonly group: string;
  readonly groupLabelKey?: I18nKey;
  readonly perfect: TierVariantSpec<TConfig>;
  readonly greater?: TierVariantSpec<TConfig>;
  readonly normal?: TierVariantSpec<TConfig>;
}

function makeAutoDef<TKey extends string, TConfig extends { type: TKey; tier?: RuneBudgetTier }>(
  key: TKey,
  perfectMeta: I18nKey,
  greaterMeta: I18nKey,
  normalMeta: I18nKey,
): TieredRuneOptionDef<TConfig> {
  const labelKey = `normalizer.rune.${key}` as I18nKey;
  const shortLabelKey = `normalizer.runeShort.${key}` as I18nKey;
  return {
    key,
    group: 'auto',
    groupLabelKey: 'normalizer.runeGroup.auto',
    perfect: {
      labelKey,
      shortLabelKey,
      metaKey: perfectMeta,
      config: { type: key, tier: 'perfect' } as TConfig,
    },
    greater: {
      labelKey,
      shortLabelKey,
      metaKey: greaterMeta,
      config: { type: key, tier: 'greater' } as TConfig,
    },
    normal: {
      labelKey,
      shortLabelKey,
      metaKey: normalMeta,
      config: { type: key, tier: 'normal' } as TConfig,
    },
  };
}

export const WEAPON_RUNE_DEFS: readonly TieredRuneOptionDef<WeaponRuneSelection>[] = [
  makeAutoDef(
    'auto_dps',
    'normalizer.runeMeta.auto_dps',
    'normalizer.runeMeta.auto_dps_greater',
    'normalizer.runeMeta.auto_dps_normal',
  ),
  {
    key: 'phys_pct',
    group: 'manual',
    groupLabelKey: 'normalizer.runeGroup.weaponManual',
    perfect: {
      labelKey: 'normalizer.rune.phys_20',
      shortLabelKey: 'normalizer.runeShort.phys_20',
      metaKey: 'normalizer.runeMeta.phys_20',
      config: { type: 'phys_percent', tier: 'perfect' },
    },
    greater: {
      labelKey: 'normalizer.rune.phys_18',
      shortLabelKey: 'normalizer.runeShort.phys_18',
      metaKey: 'normalizer.runeMeta.phys_18',
      config: { type: 'phys_percent', tier: 'greater' },
    },
    normal: {
      labelKey: 'normalizer.rune.phys_16',
      shortLabelKey: 'normalizer.runeShort.phys_16',
      metaKey: 'normalizer.runeMeta.phys_16',
      config: { type: 'phys_percent', tier: 'normal' },
    },
  },
  {
    key: 'fire_flat',
    group: 'manual',
    groupLabelKey: 'normalizer.runeGroup.weaponManual',
    perfect: {
      labelKey: 'normalizer.rune.fire_17_20',
      shortLabelKey: 'normalizer.runeShort.fire_17_20',
      metaKey: 'normalizer.runeMeta.fire_17_20',
      config: { type: 'flat_fire', tier: 'perfect' },
    },
    greater: {
      labelKey: 'normalizer.rune.fire_13_16',
      shortLabelKey: 'normalizer.runeShort.fire_13_16',
      metaKey: 'normalizer.runeMeta.fire_13_16',
      config: { type: 'flat_fire', tier: 'greater' },
    },
    normal: {
      labelKey: 'normalizer.rune.fire_7_11',
      shortLabelKey: 'normalizer.runeShort.fire_7_11',
      metaKey: 'normalizer.runeMeta.fire_7_11',
      config: { type: 'flat_fire', tier: 'normal' },
    },
  },
  {
    key: 'cold_flat',
    group: 'manual',
    groupLabelKey: 'normalizer.runeGroup.weaponManual',
    perfect: {
      labelKey: 'normalizer.rune.cold_16_20',
      shortLabelKey: 'normalizer.runeShort.cold_16_20',
      metaKey: 'normalizer.runeMeta.cold_16_20',
      config: { type: 'flat_cold', tier: 'perfect' },
    },
    greater: {
      labelKey: 'normalizer.rune.cold_9_15',
      shortLabelKey: 'normalizer.runeShort.cold_9_15',
      metaKey: 'normalizer.runeMeta.cold_9_15',
      config: { type: 'flat_cold', tier: 'greater' },
    },
    normal: {
      labelKey: 'normalizer.rune.cold_6_10',
      shortLabelKey: 'normalizer.runeShort.cold_6_10',
      metaKey: 'normalizer.runeMeta.cold_6_10',
      config: { type: 'flat_cold', tier: 'normal' },
    },
  },
  {
    key: 'lightning_flat',
    group: 'manual',
    groupLabelKey: 'normalizer.runeGroup.weaponManual',
    perfect: {
      labelKey: 'normalizer.rune.lightning_1_40',
      shortLabelKey: 'normalizer.runeShort.lightning_1_40',
      metaKey: 'normalizer.runeMeta.lightning_1_40',
      config: { type: 'flat_lightning', tier: 'perfect' },
    },
    greater: {
      labelKey: 'normalizer.rune.lightning_1_30',
      shortLabelKey: 'normalizer.runeShort.lightning_1_30',
      metaKey: 'normalizer.runeMeta.lightning_1_30',
      config: { type: 'flat_lightning', tier: 'greater' },
    },
    normal: {
      labelKey: 'normalizer.rune.lightning_1_20',
      shortLabelKey: 'normalizer.runeShort.lightning_1_20',
      metaKey: 'normalizer.runeMeta.lightning_1_20',
      config: { type: 'flat_lightning', tier: 'normal' },
    },
  },
  {
    key: 'none',
    group: 'clean',
    perfect: {
      labelKey: 'normalizer.rune.none',
      shortLabelKey: 'normalizer.runeShort.none',
      config: { type: 'none', tier: 'perfect' },
    },
  },
];

export const ARMOUR_RUNE_DEFS: readonly TieredRuneOptionDef<ArmourRuneSelection>[] = [
  makeAutoDef(
    'auto_def',
    'normalizer.runeMeta.auto_def',
    'normalizer.runeMeta.auto_def_greater',
    'normalizer.runeMeta.auto_def_normal',
  ),
  makeAutoDef(
    'auto_ward',
    'normalizer.runeMeta.auto_ward',
    'normalizer.runeMeta.auto_ward_greater',
    'normalizer.runeMeta.auto_ward_normal',
  ),
  {
    key: 'def_pct',
    group: 'manual',
    groupLabelKey: 'normalizer.runeGroup.armourManual',
    perfect: {
      labelKey: 'normalizer.rune.def_20',
      shortLabelKey: 'normalizer.runeShort.def_20',
      metaKey: 'normalizer.runeMeta.def_20',
      config: { type: 'def_percent', tier: 'perfect' },
    },
    greater: {
      labelKey: 'normalizer.rune.def_18',
      shortLabelKey: 'normalizer.runeShort.def_18',
      metaKey: 'normalizer.runeMeta.def_18',
      config: { type: 'def_percent', tier: 'greater' },
    },
    normal: {
      labelKey: 'normalizer.rune.def_16',
      shortLabelKey: 'normalizer.runeShort.def_16',
      metaKey: 'normalizer.runeMeta.def_16',
      config: { type: 'def_percent', tier: 'normal' },
    },
  },
  {
    key: 'ward_flat',
    group: 'manual',
    groupLabelKey: 'normalizer.runeGroup.armourManual',
    perfect: {
      labelKey: 'normalizer.rune.ward_30',
      shortLabelKey: 'normalizer.runeShort.ward_30',
      metaKey: 'normalizer.runeMeta.ward_30',
      config: { type: 'flat_ward', tier: 'perfect' },
    },
    greater: {
      labelKey: 'normalizer.rune.ward_25',
      shortLabelKey: 'normalizer.runeShort.ward_25',
      metaKey: 'normalizer.runeMeta.ward_25',
      config: { type: 'flat_ward', tier: 'greater' },
    },
    normal: {
      labelKey: 'normalizer.rune.ward_20',
      shortLabelKey: 'normalizer.runeShort.ward_20',
      metaKey: 'normalizer.runeMeta.ward_20',
      config: { type: 'flat_ward', tier: 'normal' },
    },
  },
  {
    key: 'ward_pct',
    group: 'manual',
    groupLabelKey: 'normalizer.runeGroup.armourManual',
    perfect: {
      labelKey: 'normalizer.rune.ward_20pct',
      shortLabelKey: 'normalizer.runeShort.ward_20pct',
      metaKey: 'normalizer.runeMeta.ward_20pct',
      config: { type: 'ward_percent', tier: 'perfect' },
    },
  },
  {
    key: 'block_15',
    group: 'manual',
    groupLabelKey: 'normalizer.runeGroup.armourManual',
    perfect: {
      labelKey: 'normalizer.rune.block_15',
      shortLabelKey: 'normalizer.runeShort.block_15',
      metaKey: 'normalizer.runeMeta.block_15',
      config: { type: 'block_percent', tier: 'perfect' },
    },
  },
  {
    key: 'none',
    group: 'clean',
    perfect: {
      labelKey: 'normalizer.rune.none',
      shortLabelKey: 'normalizer.runeShort.none',
      config: { type: 'none', tier: 'perfect' },
    },
  },
];

export const SCEPTRE_RUNE_DEFS: readonly TieredRuneOptionDef<SceptreRuneSelection>[] = [
  {
    key: 'spirit_15',
    group: 'sceptre',
    perfect: {
      labelKey: 'normalizer.rune.spirit_15',
      shortLabelKey: 'normalizer.runeShort.spirit_15',
      metaKey: 'normalizer.runeMeta.spirit_15',
      config: { type: 'spirit_percent' },
    },
  },
  {
    key: 'none',
    group: 'clean',
    perfect: {
      labelKey: 'normalizer.rune.none',
      shortLabelKey: 'normalizer.runeShort.none',
      config: { type: 'none' },
    },
  },
];

function pickTierVariant<TConfig>(
  def: TieredRuneOptionDef<TConfig>,
  tier: RuneBudgetTier,
): TierVariantSpec<TConfig> {
  if (tier === 'normal' && def.normal) return def.normal;
  if (tier === 'greater' && def.greater) return def.greater;
  return def.perfect;
}

function materializeTieredOptions<TConfig>(
  defs: readonly TieredRuneOptionDef<TConfig>[],
  tier: RuneBudgetTier,
): RuneOptionSpec<TConfig>[] {
  return defs.map((def) => {
    const variant = pickTierVariant(def, tier);
    return {
      key: def.key,
      label: t(variant.labelKey),
      shortLabel: t(variant.shortLabelKey),
      meta: variant.metaKey ? t(variant.metaKey) : undefined,
      group: def.group,
      groupLabel: def.groupLabelKey ? t(def.groupLabelKey) : undefined,
      config: { ...variant.config },
    };
  });
}

export function getWeaponRuneOptions(
  tier: RuneBudgetTier = 'perfect',
): RuneOptionSpec<WeaponRuneSelection>[] {
  return materializeTieredOptions(WEAPON_RUNE_DEFS, tier);
}

export function getArmourRuneOptions(
  tier: RuneBudgetTier = 'perfect',
): RuneOptionSpec<ArmourRuneSelection>[] {
  return materializeTieredOptions(ARMOUR_RUNE_DEFS, tier);
}

export function getSceptreRuneOptions(): RuneOptionSpec<SceptreRuneSelection>[] {
  return materializeTieredOptions(SCEPTRE_RUNE_DEFS, 'perfect');
}

export function getWeaponRuneKey(config: WeaponRuneSelection): string {
  switch (config.type) {
    case 'auto_dps':
      return 'auto_dps';
    case 'phys_percent':
      return 'phys_pct';
    case 'flat_fire':
      return 'fire_flat';
    case 'flat_cold':
      return 'cold_flat';
    case 'flat_lightning':
      return 'lightning_flat';
    case 'none':
      return 'none';
    default:
      return 'auto_dps';
  }
}

export function getArmourRuneKey(config: ArmourRuneSelection): string {
  switch (config.type) {
    case 'auto_def':
    case 'flat_def':
      return 'auto_def';
    case 'auto_ward':
      return 'auto_ward';
    case 'def_percent':
      return 'def_pct';
    case 'flat_ward':
      return 'ward_flat';
    case 'ward_percent':
      return 'ward_pct';
    case 'block_percent':
      return 'block_15';
    case 'none':
      return 'none';
    default:
      return 'auto_def';
  }
}

export function getSceptreRuneKey(config: SceptreRuneSelection | undefined): string {
  const resolved = config ?? DEFAULT_SCEPTRE_RUNE_SELECTION;
  return resolved.type === 'none' ? 'none' : 'spirit_15';
}

/** 向下相容舊版持久化 key 映射表 */
export const LEGACY_WEAPON_KEY_MAP: Readonly<
  Record<string, { key: string; tier?: RuneBudgetTier; allowChaosCore?: boolean }>
> = {
  auto_phys: { key: 'phys_pct', allowChaosCore: false },
  auto_elem: { key: 'lightning_flat' },
  phys_flat: { key: 'phys_pct' },
  phys_20: { key: 'phys_pct', tier: 'perfect' },
  phys_18: { key: 'phys_pct', tier: 'greater' },
  phys_flat_9_12: { key: 'phys_pct', tier: 'perfect' },
  phys_flat_6_9: { key: 'phys_pct', tier: 'normal' },
  fire_17_20: { key: 'fire_flat', tier: 'perfect' },
  fire_13_16: { key: 'fire_flat', tier: 'greater' },
  cold_16_20: { key: 'cold_flat', tier: 'perfect' },
  cold_9_15: { key: 'cold_flat', tier: 'greater' },
  lightning_1_40: { key: 'lightning_flat', tier: 'perfect' },
  lightning_1_30: { key: 'lightning_flat', tier: 'greater' },
  chaos_19_29: { key: 'auto_dps', tier: 'perfect', allowChaosCore: true },
};

export const LEGACY_ARMOUR_KEY_MAP: Readonly<
  Record<string, { key: string; tier?: RuneBudgetTier }>
> = {
  auto_block: { key: 'block_15' },
  def_20: { key: 'def_pct', tier: 'perfect' },
  def_18: { key: 'def_pct', tier: 'greater' },
  def_foundations: { key: 'auto_def', tier: 'perfect' },
  ward_30: { key: 'ward_flat', tier: 'perfect' },
  ward_25: { key: 'ward_flat', tier: 'greater' },
  ward_20pct: { key: 'ward_pct', tier: 'perfect' },
};

export function resolveWeaponConfigByKey(
  key: unknown,
  options?: {
    tier?: RuneBudgetTier;
    allowApsCore?: boolean;
    allowChaosCore?: boolean;
  },
): WeaponRuneSelection | undefined {
  if (typeof key !== 'string') return undefined;
  const legacy = LEGACY_WEAPON_KEY_MAP[key];
  const resolvedKey = legacy?.key ?? key;
  const tier = options?.tier ?? legacy?.tier ?? 'perfect';
  const def = WEAPON_RUNE_DEFS.find((d) => d.key === resolvedKey);
  if (!def) return undefined;
  const variant = pickTierVariant(def, tier);
  return {
    ...variant.config,
    tier,
    allowApsCore: Boolean(options?.allowApsCore),
    allowChaosCore: Boolean(legacy?.allowChaosCore ?? options?.allowChaosCore),
  };
}

export function resolveArmourConfigByKey(
  key: unknown,
  options?: {
    tier?: RuneBudgetTier;
    defenseFocus?: readonly ArmourDefenseFocus[];
  },
): ArmourRuneSelection | undefined {
  if (typeof key !== 'string') return undefined;
  const legacy = LEGACY_ARMOUR_KEY_MAP[key];
  const resolvedKey = legacy?.key ?? key;
  const tier = options?.tier ?? legacy?.tier ?? 'perfect';
  const def = ARMOUR_RUNE_DEFS.find((d) => d.key === resolvedKey);
  if (!def) return undefined;
  const variant = pickTierVariant(def, tier);
  const resolved = variant.config;
  const defenseFocus = getEffectiveArmourDefenseFocus({
    type: resolved.type,
    defenseFocus: options?.defenseFocus,
  });
  return {
    ...resolved,
    tier,
    ...(defenseFocus ? { defenseFocus } : {}),
  };
}

export function resolveSceptreConfigByKey(key: unknown): SceptreRuneSelection | undefined {
  if (typeof key !== 'string') return undefined;
  const def = SCEPTRE_RUNE_DEFS.find((d) => d.key === key);
  if (!def) return undefined;
  return { ...def.perfect.config };
}

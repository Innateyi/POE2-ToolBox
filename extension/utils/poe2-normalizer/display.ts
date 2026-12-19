/**
 * PoE 2 符文覆寫（Rune Override）共用顯示格式化與主指標選擇（ADR-0027）。
 *
 * 統一供結果頁懸停拆解卡、釘選物品摘要與搜尋結果看板共用：
 * - 通貨與增幅名稱依當前 Display Locale 查 `poe2/locales/<locale>/items.json`（並內建核心工藝通貨 i18n）
 * - 主基準幣單位與金額格式統一
 * - 防具性價比主指標（總防禦／符文保護／格擋率）單一規則實作
 */
import { getActiveDisplayLocale, t, type I18nKey } from '@/utils/i18n';
import { formatConvertedAmount } from '@/utils/price-comparison';
import { translateItemName } from '@/utils/trade-stat-dictionary';
import {
  getArmourRuneKey,
  getArmourRuneOptions,
  getSceptreRuneKey,
  getSceptreRuneOptions,
  getWeaponRuneKey,
  getWeaponRuneOptions,
} from './presets';
import {
  AUGMENT_IDS,
  TIER_AUGMENT_IDS,
  formatAugmentEffectText,
  getActivePoE2Socketables,
} from './socketables';
import {
  getEffectiveArmourDefenseFocus,
  sumFocusedArmourDefense,
  type ArmourDefenseFocus,
  type ArmourNormalizedStats,
  type NormalizedItemStats,
  type PoE2SocketablesArtifact,
  type RuneBudgetTier,
  type RuneOverrideSelection,
} from './types';

export interface NormalizedOverrideSummary {
  readonly label: string;
  readonly valueText: string;
  readonly diffText: string;
  readonly isDown: boolean;
  readonly lockedSockets: number;
  readonly planText?: string;
  readonly effectiveCostText?: string;
  readonly tooltip: string;
}

const CRAFTING_CURRENCY_I18N: Readonly<Record<string, I18nKey>> = {
  "Artificer's Orb": 'normalizer.currency.artificer',
  "Blacksmith's Whetstone": 'normalizer.currency.whetstone',
  "Armourer's Scrap": 'normalizer.currency.scrap',
  "Arcanist's Etcher": 'normalizer.currency.etcher',
};

/** 依 Display Locale 解析增幅或工藝通貨的在地化名稱（優先 `items.json`，次選內建工藝通貨 i18n） */
export function formatLocalizedPoe2ItemName(name: string): string {
  if (!name) return '';
  const translated = translateItemName(name, 'poe2');
  if (translated && translated !== name) return translated;
  const fallbackKey = CRAFTING_CURRENCY_I18N[name];
  if (fallbackKey) return t(fallbackKey);
  return name;
}

export function formatPrimaryCurrencyUnit(primaryCurrency: string): string {
  switch (primaryCurrency) {
    case 'divine':
      return t('pricePresenter.currency.divine');
    case 'chaos':
      return t('pricePresenter.currency.chaos');
    case 'exalted':
      return t('pricePresenter.currency.exalted');
    default:
      return primaryCurrency;
  }
}

export function formatPrimaryCurrencyCost(amount: number, primaryCurrency: string): string {
  return `${formatConvertedAmount(amount, getActiveDisplayLocale())} ${formatPrimaryCurrencyUnit(primaryCurrency)}`;
}

const ARMOUR_DEFENSE_FOCUS_META: Readonly<
  Record<ArmourDefenseFocus, { labelKey: I18nKey; shortKey: I18nKey; sortKey: I18nKey }>
> = {
  armour: {
    labelKey: 'normalizer.defenseFocus.armour',
    shortKey: 'normalizer.defenseFocus.shortArmour',
    sortKey: 'normalizer.sort.potential_armour',
  },
  evasion: {
    labelKey: 'normalizer.defenseFocus.evasion',
    shortKey: 'normalizer.defenseFocus.shortEvasion',
    sortKey: 'normalizer.sort.potential_evasion',
  },
  es: {
    labelKey: 'normalizer.defenseFocus.es',
    shortKey: 'normalizer.defenseFocus.shortEs',
    sortKey: 'normalizer.sort.potential_es',
  },
};

/**
 * 依 ADR-0027 規則決定防具的主指標（供性價比與釘選／看板摘要共用）：
 * 盾牌格擋模式優先格擋率；純符文保護底子或選擇符文保護模式時採符文保護；
 * 其餘在適用防禦焦點的模式下採關注防禦維度合計，未限定時為傳統三防總和。
 */
export function getArmourPrimaryMetric(
  stats: ArmourNormalizedStats,
  config: RuneOverrideSelection,
): {
  kind: 'block' | 'ward' | 'defense';
  value: number;
  diff: number;
  focus?: ArmourDefenseFocus[];
} {
  const mode = config.armourRune.type;
  if (mode === 'block_percent' && stats.hasShieldBlock) {
    return { kind: 'block', value: stats.potential.block, diff: stats.potential.diffBlock };
  }
  if (stats.isPureWard || mode === 'auto_ward' || mode === 'flat_ward' || mode === 'ward_percent') {
    if (stats.potential.ward > 0 || stats.current.ward > 0) {
      return { kind: 'ward', value: stats.potential.ward, diff: stats.potential.diffWard };
    }
  }
  const focus = getEffectiveArmourDefenseFocus(config.armourRune);
  if (focus) {
    const pot = sumFocusedArmourDefense(stats.potential, focus);
    const cur = sumFocusedArmourDefense(stats.current, focus);
    return { kind: 'defense', value: pot, diff: pot - cur, focus };
  }
  return {
    kind: 'defense',
    value: stats.potential.totalDefense,
    diff: stats.potential.diffTotalDefense,
  };
}

function pickSummaryMetric(
  stats: NormalizedItemStats,
  config: RuneOverrideSelection,
): { label: string; valueText: string; diff: number; potential: number } {
  if (stats.type === 'weapon') {
    return {
      label: t('normalizer.stat.overrideDps'),
      valueText: String(stats.potential.dps),
      diff: stats.potential.diffDps,
      potential: stats.potential.dps,
    };
  }
  if (stats.type === 'sceptre') {
    return {
      label: t('normalizer.stat.overrideSpirit'),
      valueText: String(stats.potential.spirit),
      diff: stats.potential.diffSpirit,
      potential: stats.potential.spirit,
    };
  }
  const primary = getArmourPrimaryMetric(stats, config);
  if (primary.kind === 'block') {
    return {
      label: t('normalizer.stat.overrideBlock'),
      valueText: `${primary.value}%`,
      diff: primary.diff,
      potential: primary.value,
    };
  }
  if (primary.kind === 'ward') {
    return {
      label: t('normalizer.stat.overrideWard'),
      valueText: String(primary.value),
      diff: primary.diff,
      potential: primary.value,
    };
  }
  const focusLabel =
    primary.focus?.length === 1
      ? t(ARMOUR_DEFENSE_FOCUS_META[primary.focus[0]].sortKey)
      : t('normalizer.stat.overrideDef');
  return {
    label: focusLabel,
    valueText: String(primary.value),
    diff: primary.diff,
    potential: primary.value,
  };
}

/** 依覆寫試算結果產生精簡列摘要（供釘選物品與搜尋結果看板共用） */
export function formatNormalizedOverrideSummary(
  stats: NormalizedItemStats,
  config: RuneOverrideSelection,
): NormalizedOverrideSummary | undefined {
  const metric = pickSummaryMetric(stats, config);
  const lockedSockets = stats.socketAnalysis.lockedSockets;
  const completionTotal = stats.completionCost?.totalPrimary ?? 0;

  if (metric.potential <= 0) return undefined;
  if (Math.abs(metric.diff) < 0.01 && lockedSockets === 0 && completionTotal <= 0) {
    return undefined;
  }

  const diffText = metric.diff >= 0 ? `+${metric.diff}` : `${metric.diff}`;
  const planText =
    stats.plan.length > 0
      ? stats.plan.map((p) => `${p.count}× ${formatLocalizedPoe2ItemName(p.name)}`).join(' + ')
      : undefined;

  let effectiveCostText: string | undefined;
  const cost = stats.completionCost;
  if (cost && cost.effectivePrimary !== undefined && cost.totalPrimary > 0) {
    const primaryDisplay = formatPrimaryCurrencyCost(cost.effectivePrimary, cost.primaryCurrency);
    const costDisplay = cost.readableEffective
      ? `${primaryDisplay} (≈ ${formatPrimaryCurrencyCost(cost.readableEffective.amount, cost.readableEffective.currency)})`
      : primaryDisplay;
    effectiveCostText = `${t('normalizer.hover.effectiveCost')} ${costDisplay}`;
  }

  const tooltipLines = [
    `${metric.label}: ${metric.valueText} (${diffText})`,
    ...(planText ? [`${t('normalizer.hover.plan')}: ${planText}`] : []),
    ...(lockedSockets > 0 ? [t('normalizer.hover.lockedList', { count: lockedSockets })] : []),
    ...(effectiveCostText ? [effectiveCostText] : []),
  ];

  return {
    label: metric.label,
    valueText: metric.valueText,
    diffText,
    isDown: metric.diff < 0,
    lockedSockets,
    planText,
    effectiveCostText,
    tooltip: tooltipLines.join('\n'),
  };
}

export function formatWeaponTargetLabel(config: RuneOverrideSelection): string {
  const tier = config.weaponRune.tier ?? 'perfect';
  const key = getWeaponRuneKey(config.weaponRune);
  const options = getWeaponRuneOptions(tier);
  const opt = options.find((o) => o.key === key) ?? options[0];
  let label = opt.shortLabel;
  if (key !== 'none') {
    if (config.weaponRune.allowApsCore) label += `+${t('normalizer.toggle.allowApsCoreShort')}`;
    if (config.weaponRune.allowChaosCore) {
      label += `+${t('normalizer.toggle.allowChaosCoreShort')}`;
    }
  }
  return label;
}

export function formatArmourTargetLabel(config: RuneOverrideSelection): string {
  const tier = config.armourRune.tier ?? 'perfect';
  const key = getArmourRuneKey(config.armourRune);
  const options = getArmourRuneOptions(tier);
  const baseLabel = (options.find((o) => o.key === key) ?? options[0]).shortLabel;
  const focus = getEffectiveArmourDefenseFocus(config.armourRune);
  if (!focus) return baseLabel;
  const formatShortFocus = () =>
    focus.map((d) => t(ARMOUR_DEFENSE_FOCUS_META[d].shortKey)).join('+');
  if (key === 'auto_def') {
    const suffix =
      focus.length === 1 ? t(ARMOUR_DEFENSE_FOCUS_META[focus[0]].labelKey) : formatShortFocus();
    return `${t('normalizer.defenseFocus.autoPrefix')}${suffix}`;
  }
  if (key === 'def_pct') return `${baseLabel}·${formatShortFocus()}`;
  return baseLabel;
}

export function formatSceptreTargetLabel(config: RuneOverrideSelection): string {
  const key = getSceptreRuneKey(config.sceptreRune);
  const options = getSceptreRuneOptions();
  return (options.find((o) => o.key === key) ?? options[0]).shortLabel;
}

/** 組合目前生效的符文覆寫目標精簡文案（供看板覆寫篩選彈窗顯示） */
export function formatActiveRuneTargets(
  config: RuneOverrideSelection,
  presence: { hasWeapons: boolean; hasArmours: boolean; hasSceptres: boolean },
): string {
  const parts: string[] = [];
  if (presence.hasWeapons) parts.push(formatWeaponTargetLabel(config));
  if (presence.hasArmours) {
    parts.push(formatArmourTargetLabel(config));
  }
  if (presence.hasSceptres) parts.push(formatSceptreTargetLabel(config));
  return parts.join(' / ');
}

const TIER_LABEL_KEYS: Readonly<
  Record<
    RuneBudgetTier,
    'normalizer.tier.perfect' | 'normalizer.tier.greater' | 'normalizer.tier.normal'
  >
> = {
  perfect: 'normalizer.tier.perfect',
  greater: 'normalizer.tier.greater',
  normal: 'normalizer.tier.normal',
};

/** 武器覆寫說明（數值一律由規格表解析） */
export function formatWeaponRuneHelpText(
  tier: RuneBudgetTier,
  socketables?: PoE2SocketablesArtifact,
): string {
  const catalog = getActivePoE2Socketables(socketables);
  const ids = TIER_AUGMENT_IDS[tier];
  const tierLabel = t(TIER_LABEL_KEYS[tier]);
  const aps = formatAugmentEffectText(catalog, AUGMENT_IDS.quipolatl, 'aps_percent');
  const chaos = formatAugmentEffectText(catalog, AUGMENT_IDS.citaqualotlChaos, 'flat_chaos');
  return t('normalizer.help.weapon', {
    tier: tierLabel,
    iron: formatAugmentEffectText(catalog, ids.iron, 'phys_percent'),
    fire: formatAugmentEffectText(catalog, ids.desert, 'flat_fire'),
    cold: formatAugmentEffectText(catalog, ids.glacial, 'flat_cold'),
    lightning: formatAugmentEffectText(catalog, ids.storm, 'flat_lightning'),
    aps,
    chaos,
  });
}

/** 防具覆寫說明（數值一律由規格表解析） */
export function formatArmourRuneHelpText(
  tier: RuneBudgetTier,
  socketables?: PoE2SocketablesArtifact,
): string {
  const catalog = getActivePoE2Socketables(socketables);
  const ids = TIER_AUGMENT_IDS[tier];
  const tierLabel = t(TIER_LABEL_KEYS[tier]);
  const fAr = formatAugmentEffectText(catalog, AUGMENT_IDS.foundations, 'flat_armour');
  const fEv = formatAugmentEffectText(catalog, AUGMENT_IDS.foundations, 'flat_evasion');
  const fEs = formatAugmentEffectText(catalog, AUGMENT_IDS.foundations, 'flat_es');
  const foundations = `+${fAr}/+${fEv}/+${fEs}`;
  return t('normalizer.help.armour', {
    tier: tierLabel,
    iron: formatAugmentEffectText(catalog, ids.iron, 'def_percent'),
    foundations,
    ward: formatAugmentEffectText(catalog, ids.ward, 'flat_ward'),
    wardPct: formatAugmentEffectText(catalog, AUGMENT_IDS.wardingReinforcement, 'ward_percent'),
    block: formatAugmentEffectText(catalog, AUGMENT_IDS.oxIdol, 'block_percent'),
  });
}

/**
 * PoE 2 符文覆寫（Rune Override）工具列投影（ADR-0027）。
 *
 * 由「目前選擇 + 結果存在性 + 增幅目錄」這份檢視（{@link OverrideToolbarView}）
 * 純粹推導出武器／防具／權杖下拉選單的狀態、要隱藏的排序模式與排序橫條上的目標摘要。
 * 點擊處理器在點擊當下讀取最新檢視再回寫選擇，避免沿用建立工具列時的舊快照。
 */
import { t } from '@/utils/i18n';
import {
  ARMOUR_DEFENSE_FOCUS_ORDER,
  formatActiveRuneTargets,
  formatArmourRuneHelpText,
  formatArmourTargetLabel,
  formatSceptreTargetLabel,
  formatWeaponRuneHelpText,
  formatWeaponTargetLabel,
  getArmourRuneKey,
  getArmourRuneOptions,
  getEffectiveArmourDefenseFocus,
  getSceptreRuneKey,
  getSceptreRuneOptions,
  getWeaponRuneKey,
  getWeaponRuneOptions,
  isArmourDefenseFocusApplicable,
  normalizeArmourDefenseFocus,
  resolveArmourConfigByKey,
  resolveSceptreConfigByKey,
  resolveWeaponConfigByKey,
  type ArmourDefenseFocus,
  type PoE2SocketablesArtifact,
  type RuneBudgetTier,
  type RuneOverridePresence,
  type RuneOverrideSelection,
} from '@/utils/poe2-item-normalizer';
import type { SvgIconSpec } from '@/utils/safe-dom';
import {
  ARMOUR_BLOCK_SORT_MODES,
  ARMOUR_DEFENSE_SORT_MODES,
  ARMOUR_WARD_SORT_MODES,
  SCEPTRE_SORT_MODES,
  WEAPON_SORT_MODES,
  type SortMode,
} from './result-sort-modes';
import type {
  ToolbarDropdownSpec,
  ToolbarDropdownState,
  ToolbarSegmentState,
} from './result-sort-toolbar';

const ICON_SVG_ATTRS = {
  width: '14',
  height: '14',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': '1.75',
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
  'aria-hidden': 'true',
} as const;

const SWORD_SVG: SvgIconSpec = {
  attrs: ICON_SVG_ATTRS,
  paths: ['M14.5 17.5 3 6V3h3l11.5 11.5', 'm13 19 6-6', 'm16 16 4 4', 'm19 21 2-2'],
};

const SHIELD_SVG: SvgIconSpec = {
  attrs: ICON_SVG_ATTRS,
  paths: ['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z'],
};

const SCEPTRE_SVG: SvgIconSpec = {
  attrs: ICON_SVG_ATTRS,
  paths: ['m15 4 5 5-11 11-5-5L15 4Z', 'M12 7 5 14', 'M18 3l3 3', 'M3 21l3-3'],
};

/** 工具列投影所需的唯一輸入：符文覆寫選擇、目前搜尋的存在性與增幅目錄。 */
export interface OverrideToolbarView {
  readonly presence: RuneOverridePresence;
  readonly selection: RuneOverrideSelection;
  readonly socketables?: PoE2SocketablesArtifact;
  /** 目前搜尋是否已收到至少一批結果（未收到前不依存在性隱藏任何東西） */
  readonly hasFetchedBatch: boolean;
}

export function getOverrideHiddenSortModes(view: OverrideToolbarView): ReadonlySet<SortMode> {
  const { presence } = view;
  const hidden = new Set<SortMode>();
  if (!view.hasFetchedBatch && presence.total === 0) return hidden;

  if (!presence.hasWeapons) for (const m of WEAPON_SORT_MODES) hidden.add(m);
  if (!presence.hasTraditionalDefense) for (const m of ARMOUR_DEFENSE_SORT_MODES) hidden.add(m);
  if (!presence.hasWard) for (const m of ARMOUR_WARD_SORT_MODES) hidden.add(m);
  if (!presence.hasShieldBlock) for (const m of ARMOUR_BLOCK_SORT_MODES) hidden.add(m);
  if (!presence.hasSceptres) for (const m of SCEPTRE_SORT_MODES) hidden.add(m);
  if (presence.total === 0) hidden.add('cp_ratio');
  return hidden;
}

export function getOverrideTargetSummary(
  mode: SortMode,
  view: OverrideToolbarView,
): string | undefined {
  const { presence, selection } = view;
  if (WEAPON_SORT_MODES.includes(mode)) return formatWeaponTargetLabel(selection);
  if (
    ARMOUR_DEFENSE_SORT_MODES.includes(mode) ||
    ARMOUR_WARD_SORT_MODES.includes(mode) ||
    ARMOUR_BLOCK_SORT_MODES.includes(mode)
  ) {
    return formatArmourTargetLabel(selection);
  }
  if (SCEPTRE_SORT_MODES.includes(mode)) return formatSceptreTargetLabel(selection);
  if (mode === 'cp_ratio') {
    return (
      formatActiveRuneTargets(selection, {
        ...presence,
        hasWeapons: presence.hasWeapons || presence.total === 0,
      }) || undefined
    );
  }
  return undefined;
}

function tierSegment(tier: RuneBudgetTier, isNone: boolean): ToolbarSegmentState {
  return {
    key: 'tier',
    label: t('normalizer.tier.label'),
    activeKey: tier,
    disabled: isNone,
    options: [
      { key: 'perfect', label: t('normalizer.tier.perfect') },
      { key: 'greater', label: t('normalizer.tier.greater') },
      { key: 'normal', label: t('normalizer.tier.normal') },
    ],
  };
}

function getVisibleArmourDefenseDims(
  presence: RuneOverridePresence,
  activeFocus: readonly ArmourDefenseFocus[],
): ArmourDefenseFocus[] {
  if (presence.total === 0) return [...ARMOUR_DEFENSE_FOCUS_ORDER];
  return ARMOUR_DEFENSE_FOCUS_ORDER.filter(
    (dim) => presence.presentDefenses.has(dim) || activeFocus.includes(dim),
  );
}

function defenseFocusSegment(view: OverrideToolbarView): ToolbarSegmentState {
  const { presence, selection } = view;
  const focusApplicable = isArmourDefenseFocusApplicable(selection.armourRune.type);
  const activeFocus = getEffectiveArmourDefenseFocus(selection.armourRune) ?? [];
  const visibleDims = new Set(getVisibleArmourDefenseDims(presence, activeFocus));
  return {
    key: 'defenseFocus',
    label: t('normalizer.defenseFocus.label'),
    multiSelect: true,
    activeKeys: activeFocus,
    hidden:
      !focusApplicable ||
      (presence.total > 0 && presence.presentDefenses.size < 2 && activeFocus.length === 0),
    hiddenOptionKeys: new Set(ARMOUR_DEFENSE_FOCUS_ORDER.filter((dim) => !visibleDims.has(dim))),
    disabled: !focusApplicable,
    options: [
      { key: 'armour', label: t('normalizer.defenseFocus.armour') },
      { key: 'evasion', label: t('normalizer.defenseFocus.evasion') },
      { key: 'es', label: t('normalizer.defenseFocus.es') },
    ],
  };
}

function labelWithMeta(opt: { label: string; meta?: string }): string {
  return opt.meta ? `${opt.label} (${opt.meta})` : opt.label;
}

function toOptionStates(
  options: readonly {
    key: string;
    label: string;
    meta?: string;
    group?: string;
    groupLabel?: string;
  }[],
) {
  return options.map(({ key, label, meta, group, groupLabel }) => ({
    key,
    label,
    meta,
    group,
    groupLabel,
  }));
}

function projectWeaponState(view: OverrideToolbarView): ToolbarDropdownState {
  const { presence, selection } = view;
  const tier = selection.weaponRune.tier ?? 'perfect';
  const currentKey = getWeaponRuneKey(selection.weaponRune);
  const options = getWeaponRuneOptions(tier);
  const currentOpt = options.find((o) => o.key === currentKey) ?? options[0];
  const isNone = currentKey === 'none';
  return {
    type: 'weapon',
    currentKey,
    options: toOptionStates(options),
    titleText: t('normalizer.activeWeaponRune', { label: labelWithMeta(currentOpt) }),
    headerText: t('normalizer.btn.weaponHeader'),
    helpLabel: t('normalizer.help.label'),
    helpTooltip: formatWeaponRuneHelpText(tier, view.socketables),
    buttonLabel: formatWeaponTargetLabel(selection),
    isActive: false,
    isMuted: isNone,
    hidden: (view.hasFetchedBatch || presence.total > 0) && !presence.hasWeapons,
    segments: [tierSegment(tier, isNone)],
    toggles: [
      {
        key: 'allowApsCore',
        label: t('normalizer.toggle.allowApsCore'),
        meta: t('normalizer.toggle.allowApsCoreMeta'),
        checked: Boolean(selection.weaponRune.allowApsCore),
        disabled: isNone,
      },
      {
        key: 'allowChaosCore',
        label: t('normalizer.toggle.allowChaosCore'),
        meta: t('normalizer.toggle.allowChaosCoreMeta'),
        checked: Boolean(selection.weaponRune.allowChaosCore),
        disabled: isNone,
      },
    ],
  };
}

function projectArmourState(view: OverrideToolbarView): ToolbarDropdownState {
  const { presence, selection } = view;
  const tier = selection.armourRune.tier ?? 'perfect';
  const currentKey = getArmourRuneKey(selection.armourRune);
  const options = getArmourRuneOptions(tier);
  const currentOpt = options.find((o) => o.key === currentKey) ?? options[0];
  const hiddenKeys = new Set<string>();
  if (presence.total > 0 && !presence.hasShieldBlock && currentKey !== 'block_15') {
    hiddenKeys.add('block_15');
  }
  if (presence.total > 0 && !presence.hasWard) {
    for (const key of ['auto_ward', 'ward_flat', 'ward_pct']) {
      if (currentKey !== key) hiddenKeys.add(key);
    }
  }
  const isNone = currentKey === 'none';
  return {
    type: 'armour',
    currentKey,
    options: toOptionStates(options),
    titleText: t('normalizer.activeArmourRune', { label: labelWithMeta(currentOpt) }),
    headerText: t('normalizer.btn.armourHeader'),
    helpLabel: t('normalizer.help.label'),
    helpTooltip: formatArmourRuneHelpText(tier, view.socketables),
    buttonLabel: formatArmourTargetLabel(selection),
    isActive: false,
    isMuted: isNone,
    hidden: (view.hasFetchedBatch || presence.total > 0) && !presence.hasArmours,
    hiddenKeys,
    segments: [tierSegment(tier, isNone), defenseFocusSegment(view)],
  };
}

function projectSceptreState(view: OverrideToolbarView): ToolbarDropdownState {
  const currentKey = getSceptreRuneKey(view.selection.sceptreRune);
  const options = getSceptreRuneOptions();
  const currentOpt = options.find((o) => o.key === currentKey) ?? options[0];
  return {
    type: 'sceptre',
    currentKey,
    options: toOptionStates(options),
    titleText: t('normalizer.activeSceptreRune', { label: labelWithMeta(currentOpt) }),
    headerText: t('normalizer.btn.sceptreHeader'),
    buttonLabel: currentOpt.shortLabel,
    isActive: false,
    isMuted: currentKey === 'none',
    hidden: !view.presence.hasSceptres,
  };
}

/** 武器、防具、權杖三個下拉選單的目前狀態，順序與 {@link buildOverrideToolbarSpecs} 一致。 */
export function projectOverrideToolbarStates(view: OverrideToolbarView): ToolbarDropdownState[] {
  return [projectWeaponState(view), projectArmourState(view), projectSceptreState(view)];
}

type SelectionPatch = Partial<RuneOverrideSelection>;

function isTier(key: string): key is RuneBudgetTier {
  return key === 'perfect' || key === 'greater' || key === 'normal';
}

function selectWeapon(sel: RuneOverrideSelection, key: string, tier?: RuneBudgetTier) {
  const weaponRune = resolveWeaponConfigByKey(key, {
    tier: tier ?? sel.weaponRune.tier ?? 'perfect',
    allowApsCore: Boolean(sel.weaponRune.allowApsCore),
    allowChaosCore: Boolean(sel.weaponRune.allowChaosCore),
  });
  return weaponRune ? { weaponRune } : undefined;
}

function selectArmour(sel: RuneOverrideSelection, key: string, tier?: RuneBudgetTier) {
  const armourRune = resolveArmourConfigByKey(key, {
    tier: tier ?? sel.armourRune.tier ?? 'perfect',
    defenseFocus: sel.armourRune.defenseFocus,
  });
  return armourRune ? { armourRune } : undefined;
}

function toggleDefenseFocus(view: OverrideToolbarView, dim: string): SelectionPatch | undefined {
  if (dim !== 'armour' && dim !== 'evasion' && dim !== 'es') return undefined;
  const { armourRune } = view.selection;
  if (!isArmourDefenseFocusApplicable(armourRune.type)) return undefined;
  const prevFocus = getEffectiveArmourDefenseFocus(armourRune) ?? [];
  const visibleDims = getVisibleArmourDefenseDims(view.presence, prevFocus);
  const current = new Set<ArmourDefenseFocus>(prevFocus);
  if (current.has(dim)) current.delete(dim);
  else current.add(dim);
  const nextList = ARMOUR_DEFENSE_FOCUS_ORDER.filter((k) => current.has(k));
  const allVisibleSelected = visibleDims.length >= 2 && visibleDims.every((k) => current.has(k));
  const defenseFocus =
    nextList.length === 0 || allVisibleSelected ? undefined : normalizeArmourDefenseFocus(nextList);
  return { armourRune: { ...armourRune, defenseFocus } };
}

/**
 * 依目前檢視建立三個下拉選單的 DOM 規格。每個處理器在點擊當下呼叫 `getView()`，
 * 以最新選擇計算 patch 後交給 `update`；不需要的變更（例如無效鍵）直接略過。
 */
export function buildOverrideToolbarSpecs(
  getView: () => OverrideToolbarView,
  update: (patch: SelectionPatch) => void,
): ToolbarDropdownSpec[] {
  const apply = (fn: (view: OverrideToolbarView) => SelectionPatch | undefined) => {
    const patch = fn(getView());
    if (patch) update(patch);
  };
  const [weapon, armour, sceptre] = projectOverrideToolbarStates(getView());

  return [
    {
      type: 'weapon',
      icon: SWORD_SVG,
      title: t('normalizer.btn.weaponTitle'),
      header: weapon.headerText,
      helpLabel: weapon.helpLabel,
      helpTooltip: weapon.helpTooltip,
      toggleGroupLabel: t('normalizer.toggle.groupLabel'),
      buttonLabel: weapon.buttonLabel,
      options: weapon.options.map((opt) => ({
        ...opt,
        onSelect: () => apply((v) => selectWeapon(v.selection, opt.key)),
      })),
      segments: [
        {
          ...weapon.segments![0],
          onSelect: (key) =>
            apply((v) =>
              isTier(key)
                ? selectWeapon(v.selection, getWeaponRuneKey(v.selection.weaponRune), key)
                : undefined,
            ),
        },
      ],
      toggles: weapon.toggles!.map((toggle) => ({
        ...toggle,
        onToggle: (checked: boolean) =>
          apply((v) => ({ weaponRune: { ...v.selection.weaponRune, [toggle.key]: checked } })),
      })),
    },
    {
      type: 'armour',
      icon: SHIELD_SVG,
      title: t('normalizer.btn.armourTitle'),
      header: armour.headerText,
      helpLabel: armour.helpLabel,
      helpTooltip: armour.helpTooltip,
      buttonLabel: armour.buttonLabel,
      options: armour.options.map((opt) => ({
        ...opt,
        onSelect: () => apply((v) => selectArmour(v.selection, opt.key)),
      })),
      segments: [
        {
          ...armour.segments![0],
          onSelect: (key) =>
            apply((v) =>
              isTier(key)
                ? selectArmour(v.selection, getArmourRuneKey(v.selection.armourRune), key)
                : undefined,
            ),
        },
        { ...armour.segments![1], onSelect: (key) => apply((v) => toggleDefenseFocus(v, key)) },
      ],
    },
    {
      type: 'sceptre',
      icon: SCEPTRE_SVG,
      title: t('normalizer.btn.sceptreTitle'),
      header: sceptre.headerText,
      buttonLabel: sceptre.buttonLabel,
      options: sceptre.options.map((opt) => ({
        ...opt,
        onSelect: () => {
          const sceptreRune = resolveSceptreConfigByKey(opt.key);
          if (sceptreRune) update({ sceptreRune });
        },
      })),
    },
  ];
}

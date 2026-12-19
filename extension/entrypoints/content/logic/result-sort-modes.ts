/**
 * 結果列排序模式定義、價格來源契約與選項組裝輔助（ADR-0027）。
 *
 * 由 `result-ordering-coordinator.ts` 與 `result-override-toolbar.ts` 共用。
 */
import { t, type I18nKey } from '@/utils/i18n';
import type { ToolbarDropdownOptionState } from './result-sort-toolbar';

export type SortMode =
  | 'default'
  | 'price_asc'
  | 'price_desc'
  | 'potential_dps'
  | 'potential_pdps'
  | 'potential_edps'
  | 'potential_dph'
  | 'potential_pdph'
  | 'potential_edph'
  | 'potential_def'
  | 'potential_armour'
  | 'potential_evasion'
  | 'potential_es'
  | 'potential_ward'
  | 'potential_block'
  | 'potential_spirit'
  | 'cp_ratio';

/** 價格換算模組提供給排序使用的唯讀介面 */
export interface SortPriceSource {
  isPriceAvailable(): boolean;
  getPrimaryPrice(id: string): number | undefined;
}

export const PRICE_DEPENDENT_SORT_MODES: ReadonlySet<SortMode> = new Set<SortMode>([
  'price_asc',
  'price_desc',
  'cp_ratio',
]);

export const STAT_DEPENDENT_SORT_MODES: ReadonlySet<SortMode> = new Set<SortMode>([
  'potential_dps',
  'potential_pdps',
  'potential_edps',
  'potential_dph',
  'potential_pdph',
  'potential_edph',
  'potential_def',
  'potential_armour',
  'potential_evasion',
  'potential_es',
  'potential_ward',
  'potential_block',
  'potential_spirit',
  'cp_ratio',
]);

export const ARMOUR_DEFENSE_SORT_MODES: readonly SortMode[] = [
  'potential_def',
  'potential_armour',
  'potential_evasion',
  'potential_es',
];

export const ARMOUR_WARD_SORT_MODES: readonly SortMode[] = ['potential_ward'];

export const ARMOUR_BLOCK_SORT_MODES: readonly SortMode[] = ['potential_block'];

export const SCEPTRE_SORT_MODES: readonly SortMode[] = ['potential_spirit'];

export function isPurePriceSortMode(mode: SortMode): mode is 'price_asc' | 'price_desc' {
  return mode === 'price_asc' || mode === 'price_desc';
}

export function isPriceDependentSortMode(mode: SortMode): boolean {
  return PRICE_DEPENDENT_SORT_MODES.has(mode);
}

export function isStatDependentSortMode(mode: SortMode): boolean {
  return STAT_DEPENDENT_SORT_MODES.has(mode);
}

export interface SortModeOptionSpec {
  key: SortMode;
  label: string;
  shortLabel: string;
  /** 排序下拉選單內使用的精簡標籤（省去重複的「覆寫」前綴，供 2 欄矩陣排版） */
  menuLabel?: string;
  /** 排序下拉選單內顯示的右欄補充（僅價格項顯示方向，數值項方向由分組標題統一標示） */
  menuMeta?: string;
  meta?: string;
  group?: string;
  groupLabel?: string;
}

type StatSortMode = Exclude<SortMode, 'default' | 'price_asc' | 'price_desc'>;

const STAT_SORT_SPECS: ReadonlyArray<
  readonly [
    key: StatSortMode,
    group: 'weapon' | 'armour' | 'sceptre' | 'value',
    groupLabelKey?: I18nKey,
  ]
> = [
  // 武器採 2×3 對稱矩陣：左欄每秒 DPS、右欄單下大傷
  ['potential_dps', 'weapon', 'normalizer.sortGroup.weapon'],
  ['potential_dph', 'weapon'],
  ['potential_pdps', 'weapon'],
  ['potential_pdph', 'weapon'],
  ['potential_edps', 'weapon'],
  ['potential_edph', 'weapon'],
  ['potential_def', 'armour', 'normalizer.sortGroup.armour'],
  ['potential_armour', 'armour'],
  ['potential_evasion', 'armour'],
  ['potential_es', 'armour'],
  ['potential_ward', 'armour'],
  ['potential_block', 'armour'],
  ['potential_spirit', 'sceptre', 'normalizer.sortGroup.sceptre'],
  ['cp_ratio', 'value', 'normalizer.sortGroup.value'],
];

/** 武器排序模式，順序與排序選單的武器分組一致 */
export const WEAPON_SORT_MODES: readonly SortMode[] = STAT_SORT_SPECS.filter(
  ([, group]) => group === 'weapon',
).map(([key]) => key);

/** 排序選項轉為下拉選單項目（選單內改用精簡標籤與右欄補充） */
export function toSortMenuOption(opt: SortModeOptionSpec): ToolbarDropdownOptionState {
  return {
    key: opt.key,
    label: opt.menuLabel ?? opt.label,
    meta: opt.menuMeta,
    group: opt.group,
    groupLabel: opt.groupLabel,
  };
}

function resolveStatMenuLabel(key: StatSortMode, label: string, shortLabel: string): string {
  if (key === 'cp_ratio') return label;
  if (key === 'potential_dps') return t('normalizer.hover.colDps');
  return shortLabel.replace(/\s*↓$/, '');
}

export function getSortModeOptions(includeStatModes: boolean): SortModeOptionSpec[] {
  const ascMeta = t('normalizer.sortDir.asc');
  const descMeta = t('normalizer.sortDir.desc');
  const base: SortModeOptionSpec[] = [
    {
      key: 'default',
      label: t('normalizer.sort.default'),
      shortLabel: t('normalizer.sortShort.default'),
      menuLabel: t('normalizer.sort.default'),
      group: 'general',
      groupLabel: includeStatModes ? t('normalizer.sortGroup.general') : undefined,
    },
    {
      key: 'price_asc',
      label: t('normalizer.sort.price_asc'),
      shortLabel: t('normalizer.sortShort.price_asc'),
      menuLabel: t('normalizer.sortShort.price_asc'),
      menuMeta: ascMeta,
      meta: ascMeta,
      group: 'general',
    },
    {
      key: 'price_desc',
      label: t('normalizer.sort.price_desc'),
      shortLabel: t('normalizer.sortShort.price_desc'),
      menuLabel: t('normalizer.sortShort.price_desc'),
      menuMeta: descMeta,
      meta: descMeta,
      group: 'general',
    },
  ];
  if (!includeStatModes) {
    return base;
  }
  return [
    ...base,
    ...STAT_SORT_SPECS.map(([key, group, groupLabelKey]) => {
      const label = t(`normalizer.sort.${key}` as I18nKey);
      const shortLabel = t(`normalizer.sortShort.${key}` as I18nKey);
      const groupLabel = groupLabelKey
        ? group === 'value'
          ? t(groupLabelKey)
          : `${t(groupLabelKey)} · ${descMeta}`
        : undefined;
      return {
        key,
        label,
        shortLabel,
        menuLabel: resolveStatMenuLabel(key, label, shortLabel),
        meta: descMeta,
        group,
        groupLabel,
      };
    }),
  ];
}

export function formatSortOptionDisplay(opt: SortModeOptionSpec | undefined): string {
  if (!opt) return '';
  return opt.meta ? `${opt.label} (${opt.meta})` : opt.label;
}

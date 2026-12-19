/**
 * PoB 對齊的 PoE 1 局部武器 / 防具公式（ADR-0020 Decision 4、7）：基底數值 + 局部詞綴，品質相乘。
 * 官方 `/fetch` 的 `extended` 與屬性篩選以 max(目前品質, 20%) 計算（未滿 20% 補到 20%、超過照實際，
 * 2026-12-01 Covens 實測），這裡用同一個品質，下文的 1.2 即 20% 品質時的倍率。
 * - 武器：物理 = (基底平均 + 平物理) × (1 + 局部物理增幅) × 1.2；攻速 = 基底 × (1 + 局部攻速)；
 *   pDPS = 物理 × 攻速、eDPS = 平元素 × 攻速、DPS = pDPS + eDPS + 混沌、單次傷害 = DPS ÷ 攻速、暴擊 = 基底 × (1 + 局部暴擊)。
 * - 防具：每種防禦 = (基底 + 平防禦) × (1 + 局部增幅) × 1.2。基底防禦有浮動範圍，以物品實際數值反推、限制在範圍內。
 * 加工後的屬性以「實際值 + 公式差值」計算，讓官方面板上公式沒涵蓋的部分（例如其他來源）保持不變。
 */
import type { Poe1BaseMatch } from './base-stats';
import type { SourceLine } from './source-lines';
import type { PropertyId } from './types';
import { isRecord, statHashOf } from './guards';

type LocalKey =
  | 'physFlat'
  | 'physInc'
  | 'eleFlat'
  | 'chaosFlat'
  | 'apsInc'
  | 'critInc'
  | 'arFlat'
  | 'arInc'
  | 'evFlat'
  | 'evInc'
  | 'esFlat'
  | 'esInc'
  | 'wardFlat'
  | 'wardInc';

type Totals = Readonly<Partial<Record<LocalKey, number>>>;

/** 局部詞綴的 stat hash → 影響的局部加總 */
const WEAPON_LOCAL: Readonly<Record<string, readonly LocalKey[]>> = {
  stat_1509134228: ['physInc'],
  stat_1940865751: ['physFlat'],
  stat_709508406: ['eleFlat'],
  stat_1037193709: ['eleFlat'],
  stat_3336890334: ['eleFlat'],
  stat_2223678961: ['chaosFlat'],
  stat_210067635: ['apsInc'],
  stat_2375316951: ['critInc'],
};

const ARMOUR_LOCAL: Readonly<Record<string, readonly LocalKey[]>> = {
  stat_3484657501: ['arFlat'],
  stat_1062208444: ['arInc'],
  stat_53045048: ['evFlat'],
  stat_124859000: ['evInc'],
  stat_4052037485: ['esFlat'],
  stat_4015621042: ['esInc'],
  stat_2451402625: ['arInc', 'evInc'],
  stat_3321629045: ['arInc', 'esInc'],
  stat_1999113824: ['evInc', 'esInc'],
  stat_3523867985: ['arInc', 'evInc', 'esInc'],
  stat_774059442: ['wardFlat'],
  stat_830161081: ['wardInc'],
};

const FLAT_KEYS = new Set<LocalKey>([
  'physFlat',
  'eleFlat',
  'chaosFlat',
  'arFlat',
  'evFlat',
  'esFlat',
  'wardFlat',
]);

const DEFENCES = [
  { id: 'ar', field: 'armour', flat: 'arFlat', inc: 'arInc' },
  { id: 'ev', field: 'evasion', flat: 'evFlat', inc: 'evInc' },
  { id: 'es', field: 'energyShield', flat: 'esFlat', inc: 'esInc' },
  { id: 'ward', field: 'ward', flat: 'wardFlat', inc: 'wardInc' },
] as const;

/** 計入局部加總的詞綴分類（附魔不算） */
const LOCAL_CATEGORIES = new Set(['explicit', 'crafted', 'fractured', 'implicit', 'desecrated']);

type Kind = 'weapon' | 'armour';

const kindOfCategory = (category: string): Kind | undefined =>
  category.startsWith('weapon.') ? 'weapon' : category.startsWith('armour.') ? 'armour' : undefined;

function localKeysOf(kind: Kind, statId: string): readonly LocalKey[] {
  return (kind === 'weapon' ? WEAPON_LOCAL : ARMOUR_LOCAL)[statHashOf(statId)] ?? [];
}

/** 會算進武器 DPS 與單次傷害的局部加總（暴擊不算） */
const WEAPON_DAMAGE_KEYS = new Set<LocalKey>([
  'physFlat',
  'physInc',
  'eleFlat',
  'chaosFlat',
  'apsInc',
]);

/**
 * 這條詞綴是否已經反映在武器的 DPS／單次傷害裡（局部增傷、平加傷害、攻速）。
 * 以 DPS 比較武器時這些詞綴不再另外計分，否則同一份傷害會算兩次。
 */
export function isWeaponDamageLocal(category: string, statId: string): boolean {
  return (
    kindOfCategory(category) === 'weapon' &&
    localKeysOf('weapon', statId).some((key) => WEAPON_DAMAGE_KEYS.has(key))
  );
}

/** 防具局部加總 → 反映在哪個防禦屬性 */
const ARMOUR_KEY_PROPERTY: Readonly<Partial<Record<LocalKey, PropertyId>>> = {
  arFlat: 'ar',
  arInc: 'ar',
  evFlat: 'ev',
  evInc: 'ev',
  esFlat: 'es',
  esInc: 'es',
  wardFlat: 'ward',
  wardInc: 'ward',
};

/**
 * 這條防具詞綴是否已經完全反映在草稿的防禦屬性裡（局部的平加與增幅防禦）。
 * 混合詞綴要每一種防禦都有對應屬性才算，例如護甲＋能量護盾增幅需要兩個屬性都在。
 */
export function isArmourDefenceLocal(
  category: string,
  statId: string,
  properties: ReadonlySet<PropertyId>,
): boolean {
  if (kindOfCategory(category) !== 'armour') return false;
  const keys = localKeysOf('armour', statId);
  return (
    keys.length > 0 &&
    keys.every((key) => {
      const property = ARMOUR_KEY_PROPERTY[key];
      return property !== undefined && properties.has(property);
    })
  );
}

/** 這個類別上，這條詞綴是否為局部武器 / 防具詞綴，以及是平加還是增幅 */
export function localModKind(category: string, statId: string): 'flat' | 'increased' | undefined {
  const kind = kindOfCategory(category);
  const keys = kind ? localKeysOf(kind, statId) : [];
  if (keys.length === 0) return undefined;
  return keys.every((key) => FLAT_KEYS.has(key)) ? 'flat' : 'increased';
}

/** 一條詞綴的增減（平加傷害為最小、最大的平均） */
export interface LocalChange {
  statId: string;
  value: number;
}

export interface LocalItemModel {
  /** 依目前局部加總、套用增減後的公式數值 */
  values(changes?: readonly LocalChange[]): Partial<Record<PropertyId, number>>;
}

function addTo(totals: Partial<Record<LocalKey, number>>, kind: Kind, change: LocalChange): void {
  for (const key of localKeysOf(kind, change.statId)) {
    totals[key] = (totals[key] ?? 0) + change.value;
  }
}

function weaponValues(
  base: Extract<Poe1BaseMatch, { kind: 'weapon' }>['base'],
  totals: Totals,
  multiplier: number,
): Partial<Record<PropertyId, number>> {
  const [min, max] = base.physical;
  const physical =
    ((min + max) / 2 + (totals.physFlat ?? 0)) * (1 + (totals.physInc ?? 0) / 100) * multiplier;
  const aps = base.attackRate * (1 + (totals.apsInc ?? 0) / 100);
  const hit = physical + (totals.eleFlat ?? 0) + (totals.chaosFlat ?? 0);
  return {
    pdps: physical * aps,
    edps: (totals.eleFlat ?? 0) * aps,
    dps: hit * aps,
    damage: hit,
    aps,
    crit: base.critChance * (1 + (totals.critInc ?? 0) / 100),
  };
}

function armourValues(
  bases: Readonly<Partial<Record<PropertyId, number>>>,
  totals: Totals,
  multiplier: number,
): Partial<Record<PropertyId, number>> {
  return Object.fromEntries(
    DEFENCES.map(({ id, flat, inc }) => [
      id,
      ((bases[id] ?? 0) + (totals[flat] ?? 0)) * (1 + (totals[inc] ?? 0) / 100) * multiplier,
    ]),
  );
}

/** 防具基底防禦：以實際數值反推（限制在基底範圍內），沒有實際數值時取範圍最大值 */
function armourBases(
  base: Extract<Poe1BaseMatch, { kind: 'armour' }>['base'],
  totals: Totals,
  item: Record<string, unknown>,
  multiplier: number,
): Partial<Record<PropertyId, number>> {
  const extended = isRecord(item.extended) ? item.extended : {};
  return Object.fromEntries(
    DEFENCES.flatMap(({ id, field, flat, inc }) => {
      const range = base[field];
      if (!range) return [];
      const actual = extended[id];
      if (typeof actual !== 'number' || !Number.isFinite(actual) || actual <= 0) {
        return [[id, range[1]]];
      }
      const inferred = actual / ((1 + (totals[inc] ?? 0) / 100) * multiplier) - (totals[flat] ?? 0);
      return [[id, Math.min(range[1], Math.max(range[0], inferred))]];
    }),
  );
}

/**
 * 物品的局部公式模型；類別與基底種類不符（例如飾品）時回傳 undefined。
 * `lines` 是物品上的詞綴（`readSourceLines`）。
 */
export function localItemModel(
  category: string,
  match: Poe1BaseMatch | undefined,
  item: Record<string, unknown>,
  lines: readonly SourceLine[],
): LocalItemModel | undefined {
  const kind = kindOfCategory(category);
  if (!kind || !match || match.kind !== kind) return undefined;
  const totals: Partial<Record<LocalKey, number>> = {};
  for (const line of lines) {
    if (LOCAL_CATEGORIES.has(line.category) && !line.valueless) {
      addTo(totals, kind, { statId: line.statId, value: line.value });
    }
  }
  const withChanges = (changes: readonly LocalChange[]): Totals => {
    const next = { ...totals };
    for (const change of changes) addTo(next, kind, change);
    return next;
  };
  const multiplier = qualityMultiplierOf(item);
  if (match.kind === 'weapon') {
    const base = match.base;
    return { values: (changes = []) => weaponValues(base, withChanges(changes), multiplier) };
  }
  const bases = armourBases(match.base, totals, item, multiplier);
  return { values: (changes = []) => armourValues(bases, withChanges(changes), multiplier) };
}

/** 官方 `extended` 至少換算到的品質（%）；Craft Plan 補品質的目標 */
export const FULL_QUALITY = 20;

/** 物品品質（`properties` 裡的 `Quality: +12%`）；沒有品質欄位時視為 0，讀不到數字時回傳 undefined */
export function qualityOfItem(item: Record<string, unknown>): number | undefined {
  const properties = Array.isArray(item.properties) ? item.properties : [];
  const entry = properties.find(
    (property) => isRecord(property) && (property.name === 'Quality' || property.type === 6),
  );
  if (!isRecord(entry)) return 0;
  const raw =
    Array.isArray(entry.values) && Array.isArray(entry.values[0]) ? entry.values[0][0] : undefined;
  const value = typeof raw === 'string' ? Number(raw.replace(/[^\d.]/g, '')) : NaN;
  return Number.isFinite(value) ? value : undefined;
}

/** 官方 `extended` 的品質倍率：max(目前品質, 20%) */
function qualityMultiplierOf(item: Record<string, unknown>): number {
  return 1 + Math.max(qualityOfItem(item) ?? 0, FULL_QUALITY) / 100;
}

/** 品質會放大的屬性：防禦、物理 DPS，以及含物理部分的總 DPS 與單次傷害（元素 DPS 不受品質影響） */
export const QUALITY_PROPERTIES: ReadonlySet<PropertyId> = new Set<PropertyId>([
  'ar',
  'ev',
  'es',
  'ward',
  'pdps',
  'dps',
  'damage',
]);

/**
 * 20 品質的屬性（官方 `extended`）換算成指定品質下的數值（只回傳 `QUALITY_PROPERTIES` 裡有值的屬性）：
 * 防禦與 pDPS 乘以 `(100 + 品質) ÷ 120`；總 DPS 扣掉同一份物理差值、單次傷害扣掉差值 ÷ 攻速，eDPS 不變，
 * 讓 DPS = pDPS + eDPS 在補品質前後都成立。
 */
export function propertiesAtQuality(
  values: Readonly<Partial<Record<PropertyId, number>>>,
  quality: number,
): Partial<Record<PropertyId, number>> {
  const ratio = (100 + quality) / (100 + FULL_QUALITY);
  const result: Partial<Record<PropertyId, number>> = {};
  for (const id of ['ar', 'ev', 'es', 'ward', 'pdps'] as const) {
    const value = values[id];
    if (value !== undefined) result[id] = roundProperty(id, value * ratio);
  }
  const physicalLoss = (values.pdps ?? 0) * (1 - ratio);
  if (values.dps !== undefined) {
    result.dps = roundProperty('dps', Math.max(0, values.dps - physicalLoss));
  }
  const aps = values.aps;
  if (values.damage !== undefined && aps !== undefined && aps > 0) {
    result.damage = roundProperty('damage', Math.max(0, values.damage - physicalLoss / aps));
  }
  return result;
}

/** 屬性的顯示小數位數（與官方面板一致）：攻速、暴擊 2 位，防禦 0 位，其餘 1 位 */
export function propertyDecimals(id: PropertyId): number {
  if (id === 'aps' || id === 'crit') return 2;
  if (id === 'ar' || id === 'ev' || id === 'es' || id === 'ward') return 0;
  return 1;
}

/** 四捨五入到屬性的顯示精度 */
export function roundProperty(id: PropertyId, value: number): number {
  const factor = 10 ** propertyDecimals(id);
  return Math.round(value * factor) / factor;
}

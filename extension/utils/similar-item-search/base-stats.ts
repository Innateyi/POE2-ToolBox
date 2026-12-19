/**
 * PoE 1 武器 / 防具基底數值（`poexd-data` 的 `poe1/base-stats.json`，ADR-0013）：
 * 供 Craft Plan 以 PoB 局部公式推算加工前後的 DPS 與防禦（ADR-0020；ADR-0021 之後也會用到）。
 * 檔案跨信任邊界載入，逐筆驗證；格式不對的單筆基底略過，整份不可用時回傳 undefined（執行流程照常、不推算局部屬性）。
 */
import { isRecord } from './guards';

export type Range = readonly [number, number];

export interface Poe1WeaponBase {
  name: string;
  physical: Range;
  /** 基礎暴擊率（%） */
  critChance: number;
  /** 每秒攻擊次數 */
  attackRate: number;
}

export interface Poe1ArmourBase {
  name: string;
  armour?: Range;
  evasion?: Range;
  energyShield?: Range;
  ward?: Range;
}

export interface Poe1BaseStats {
  patch?: string;
  /** 物品類別（`Two Hand Axe`…）→ 基底 */
  weapons: Readonly<Record<string, readonly Poe1WeaponBase[]>>;
  armours: Readonly<Record<string, readonly Poe1ArmourBase[]>>;
}

export type Poe1BaseMatch =
  | { kind: 'weapon'; base: Poe1WeaponBase }
  | { kind: 'armour'; base: Poe1ArmourBase };

const SCHEMA_VERSION = 1;
const MAX_NAME_LENGTH = 100;
const DEFENCE_FIELDS = ['armour', 'evasion', 'energyShield', 'ward'] as const;
/** `/fetch` `extended` 的防禦代碼 → 基底欄位 */
const EXTENDED_DEFENCE: Readonly<Record<string, (typeof DEFENCE_FIELDS)[number]>> = {
  ar: 'armour',
  ev: 'evasion',
  es: 'energyShield',
  ward: 'ward',
};

const finiteNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

function rangeOf(value: unknown): Range | undefined {
  if (!Array.isArray(value) || value.length !== 2) return undefined;
  const [min, max] = value;
  return finiteNonNegative(min) && finiteNonNegative(max) && min <= max ? [min, max] : undefined;
}

const nameOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_NAME_LENGTH
    ? value
    : undefined;

function weaponOf(raw: unknown): Poe1WeaponBase | undefined {
  if (!isRecord(raw)) return undefined;
  const name = nameOf(raw.name);
  const physical = rangeOf(raw.physical);
  const { critChance, attackRate } = raw;
  if (!name || !physical || !finiteNonNegative(critChance)) return undefined;
  if (!finiteNonNegative(attackRate) || attackRate === 0) return undefined;
  return { name, physical, critChance, attackRate };
}

function armourOf(raw: unknown): Poe1ArmourBase | undefined {
  if (!isRecord(raw)) return undefined;
  const name = nameOf(raw.name);
  if (!name) return undefined;
  const defences: Partial<Record<(typeof DEFENCE_FIELDS)[number], Range>> = {};
  for (const field of DEFENCE_FIELDS) {
    if (raw[field] === undefined) continue;
    const range = rangeOf(raw[field]);
    if (!range) return undefined;
    defences[field] = range;
  }
  return { name, ...defences };
}

function groupsOf<T>(
  raw: unknown,
  parse: (entry: unknown) => T | undefined,
): Record<string, T[]> | undefined {
  if (!isRecord(raw)) return undefined;
  const groups: Record<string, T[]> = {};
  for (const [itemClass, list] of Object.entries(raw)) {
    if (!Array.isArray(list)) continue;
    const entries = list.flatMap((entry) => {
      const parsed = parse(entry);
      return parsed ? [parsed] : [];
    });
    if (entries.length > 0) groups[itemClass] = entries;
  }
  return groups;
}

/** 驗證 `poe1/base-stats.json`；schema 不符或沒有任何可用基底時回傳 undefined */
export function parsePoe1BaseStats(raw: unknown): Poe1BaseStats | undefined {
  if (!isRecord(raw) || raw.schemaVersion !== SCHEMA_VERSION) return undefined;
  const weapons = groupsOf(raw.weapons, weaponOf);
  const armours = groupsOf(raw.armours, armourOf);
  if (!weapons || !armours) return undefined;
  if (Object.keys(weapons).length === 0 && Object.keys(armours).length === 0) return undefined;
  return {
    ...(typeof raw.patch === 'string' ? { patch: raw.patch } : {}),
    weapons,
    armours,
  };
}

/** 物品 `extended` 上有數值的防禦種類 */
function defencesOnItem(item: Record<string, unknown>): Set<string> {
  const extended = isRecord(item.extended) ? item.extended : {};
  return new Set(
    Object.entries(EXTENDED_DEFENCE)
      .filter(([key]) => typeof extended[key] === 'number' && (extended[key] as number) > 0)
      .map(([, field]) => field),
  );
}

/**
 * 依 `baseType` 找基底；同名的防具基底（例如三種 Two-Toned Boots）以物品上的防禦種類區分，
 * 仍無法唯一決定時回傳 undefined（保守：不推算局部屬性）。
 */
export function findPoe1Base(
  stats: Poe1BaseStats,
  item: Record<string, unknown>,
): Poe1BaseMatch | undefined {
  const name = typeof item.baseType === 'string' ? item.baseType : '';
  if (!name) return undefined;
  const weapons = Object.values(stats.weapons).flatMap((list) =>
    list.filter((base) => base.name === name),
  );
  if (weapons.length === 1) return { kind: 'weapon', base: weapons[0] };
  if (weapons.length > 1) return undefined;
  const armours = Object.values(stats.armours).flatMap((list) =>
    list.filter((base) => base.name === name),
  );
  if (armours.length === 1) return { kind: 'armour', base: armours[0] };
  const present = defencesOnItem(item);
  const matching = armours.filter((base) =>
    DEFENCE_FIELDS.every((field) => (base[field] !== undefined) === present.has(field)),
  );
  return matching.length === 1 ? { kind: 'armour', base: matching[0] } : undefined;
}

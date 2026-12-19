/**
 * 把購物清單的裝備項目依 PoB 部位放到「遊戲裝備欄」的位置：主要裝備在 8×6 的格子裡
 * （武器左右、頭與身體在中間、戒指與項鍊在身體兩側、手腳在下方），其餘部位（藥劑、護符、
 * 柳條人、移植物、珠寶）各自一列。純函式，不碰介面。
 */

/** 只需要部位、英文名稱與種類就能排版 */
export interface GearLayoutEntry {
  slot?: string;
  englishName: string;
}

export type GearCellId =
  | 'weapon1'
  | 'weapon2'
  | 'helmet'
  | 'bodyArmour'
  | 'gloves'
  | 'boots'
  | 'amulet'
  | 'ring1'
  | 'ring2'
  | 'ring3'
  | 'belt';

export interface GearCell {
  /** 從 1 起算的欄與列（CSS grid） */
  column: number;
  row: number;
  width: number;
  height: number;
}

/** 8 欄 × 6 列的裝備欄 */
export const GEAR_COLUMNS = 8;
export const GEAR_ROWS = 6;

export const GEAR_CELLS: Readonly<Record<GearCellId, GearCell>> = {
  weapon1: { column: 1, row: 1, width: 2, height: 4 },
  helmet: { column: 4, row: 1, width: 2, height: 2 },
  weapon2: { column: 7, row: 1, width: 2, height: 4 },
  ring3: { column: 3, row: 3, width: 1, height: 1 },
  bodyArmour: { column: 4, row: 3, width: 2, height: 3 },
  amulet: { column: 6, row: 3, width: 1, height: 1 },
  ring1: { column: 3, row: 4, width: 1, height: 1 },
  ring2: { column: 6, row: 4, width: 1, height: 1 },
  gloves: { column: 1, row: 5, width: 2, height: 2 },
  belt: { column: 4, row: 6, width: 2, height: 1 },
  boots: { column: 7, row: 5, width: 2, height: 2 },
};

const CELL_SLOTS: Readonly<Record<string, GearCellId>> = {
  'Weapon 1': 'weapon1',
  'Weapon 2': 'weapon2',
  Helmet: 'helmet',
  'Body Armour': 'bodyArmour',
  Gloves: 'gloves',
  Boots: 'boots',
  Amulet: 'amulet',
  'Ring 1': 'ring1',
  'Ring 2': 'ring2',
  'Ring 3': 'ring3',
  Belt: 'belt',
};

export type WeaponCellId = 'weapon1' | 'weapon2';
/** 一組武器的主手與副手 */
export type WeaponSet<T> = Partial<Record<WeaponCellId, T>>;

/**
 * 第一組以外的武器：部位 → [extraSets 的索引, 格子]。
 * 索引 0 是第二組（切換），1 是第三組（昇華「獲得額外武器組」）。
 */
const EXTRA_WEAPON_SLOTS: Readonly<Record<string, readonly [extraIndex: 0 | 1, WeaponCellId]>> = {
  'Weapon 1 Swap': [0, 'weapon1'],
  'Weapon 2 Swap': [0, 'weapon2'],
  'Weapon 1 Set 3': [1, 'weapon1'],
  'Weapon 2 Set 3': [1, 'weapon2'],
};

export const FLASK_COUNT = 5;
const FLASK_SLOT = /^Flask (\d+)$/;
const CHARM_SLOT = /^Charm (\d+)$/;
const COIN_SLOT = /^Prospero's Coin (\d+)$/;
const GRAFT_SLOT = /^Graft \d+$/;
const ABYSSAL_SLOT = / Abyssal Socket \d+$/;
const CLUSTER_JEWEL = /Cluster Jewel$/;
const ABYSS_JEWEL_BASES = /^(?:Murderous|Searching|Hypnotic|Ghastly) Eye Jewel$/;
const JEWEL_SLOT = 'Jewel';
/** 柳條人部位依 頭 → 身體 → 上肢 → 下肢 排序，合成臟器在最後；新舊 PoB 的名稱都認得 */
const WICKERMAN_ORDER: readonly string[] = [
  'Head',
  'Wickerman Head',
  'Body',
  'Wickerman Torso',
  'Arm',
  'Wickerman Upper Limb',
  'Leg',
  'Wickerman Lower Limb',
  'Wickerman',
];

export interface GearLayout<T extends GearLayoutEntry> {
  equipped: Partial<Record<GearCellId, T>>;
  /**
   * 武器組，依序為第一組（就是 equipped 的主副手）、第二組、第三組。只列到最後一組有武器的為止，
   * 中間空著的組仍保留，編號才會和遊戲一致；只有一組時不需要切換。
   */
  weaponSets: WeaponSet<T>[];
  /** 固定五格，沒有的格子為 undefined */
  flasks: (T | undefined)[];
  charms: T[];
  coins: T[];
  wickerman: T[];
  grafts: T[];
  jewels: { cluster: T[]; regular: T[]; abyssal: T[] };
  others: T[];
}

const numberOf = (pattern: RegExp, slot: string): number => Number(pattern.exec(slot)?.[1] ?? 0);

function jewelKind(entry: GearLayoutEntry): 'cluster' | 'regular' | 'abyssal' | undefined {
  const slot = entry.slot ?? '';
  if (ABYSSAL_SLOT.test(slot)) return 'abyssal';
  if (slot !== JEWEL_SLOT) return undefined;
  if (CLUSTER_JEWEL.test(entry.englishName)) return 'cluster';
  if (ABYSS_JEWEL_BASES.test(entry.englishName)) return 'abyssal';
  return 'regular';
}

export function gearLayout<T extends GearLayoutEntry>(entries: readonly T[]): GearLayout<T> {
  const equipped: Partial<Record<GearCellId, T>> = {};
  const extraSets: [WeaponSet<T>, WeaponSet<T>] = [{}, {}];
  const flasks: (T | undefined)[] = Array.from({ length: FLASK_COUNT }, () => undefined);
  const charms: T[] = [];
  const coins: T[] = [];
  const wickerman: T[] = [];
  const grafts: T[] = [];
  const jewels: GearLayout<T>['jewels'] = { cluster: [], regular: [], abyssal: [] };
  const others: T[] = [];

  for (const entry of entries) {
    const slot = entry.slot ?? '';
    const cell = Object.hasOwn(CELL_SLOTS, slot) ? CELL_SLOTS[slot] : undefined;
    const extra = Object.hasOwn(EXTRA_WEAPON_SLOTS, slot) ? EXTRA_WEAPON_SLOTS[slot] : undefined;
    const flask = numberOf(FLASK_SLOT, slot);
    const jewel = jewelKind(entry);
    if (cell && !equipped[cell]) equipped[cell] = entry;
    else if (extra && !extraSets[extra[0]][extra[1]]) extraSets[extra[0]][extra[1]] = entry;
    else if (flask >= 1 && flask <= FLASK_COUNT && !flasks[flask - 1]) flasks[flask - 1] = entry;
    else if (CHARM_SLOT.test(slot)) charms.push(entry);
    else if (COIN_SLOT.test(slot)) coins.push(entry);
    else if (WICKERMAN_ORDER.includes(slot)) wickerman.push(entry);
    else if (GRAFT_SLOT.test(slot)) grafts.push(entry);
    else if (jewel) jewels[jewel].push(entry);
    else others.push(entry);
  }

  const bySlotOrder = (a: T, b: T) =>
    WICKERMAN_ORDER.indexOf(a.slot ?? '') - WICKERMAN_ORDER.indexOf(b.slot ?? '');
  const byNumber = (pattern: RegExp) => (a: T, b: T) =>
    numberOf(pattern, a.slot ?? '') - numberOf(pattern, b.slot ?? '');

  const hasWeapon = (set: WeaponSet<T>) => Boolean(set.weapon1 || set.weapon2);
  const lastExtraSet = extraSets.findLastIndex(hasWeapon);
  const weaponSets: WeaponSet<T>[] = [
    { weapon1: equipped.weapon1, weapon2: equipped.weapon2 },
    ...extraSets.slice(0, lastExtraSet + 1),
  ];

  return {
    equipped,
    weaponSets,
    flasks,
    charms: [...charms].sort(byNumber(CHARM_SLOT)),
    coins: [...coins].sort(byNumber(COIN_SLOT)),
    wickerman: [...wickerman].sort(bySlotOrder),
    grafts,
    jewels,
    others,
  };
}

/**
 * 物品圖片依「物品背包格數 ÷ 裝備格數」限制上限，回傳圖片在格子裡所佔的寬高比例（0–1）。
 * 避免高解析度原圖（例如 PoE2 的 1×3 法杖）在較大的 2×4 武器欄裡等比放大撐滿整格，
 * 也讓插槽覆蓋層與實際顯示的圖片尺寸保持一致。
 */
export function fitItemInTile(
  itemWidth: number,
  itemHeight: number,
  tileWidth: number,
  tileHeight: number,
): { width: number; height: number } {
  const safeItemWidth = Math.max(itemWidth, 1);
  const safeItemHeight = Math.max(itemHeight, 1);
  const safeTileWidth = Math.max(tileWidth, 1);
  const safeTileHeight = Math.max(tileHeight, 1);
  const scale = Math.min(1, safeTileWidth / safeItemWidth, safeTileHeight / safeItemHeight);
  return {
    width: (safeItemWidth * scale) / safeTileWidth,
    height: (safeItemHeight * scale) / safeTileHeight,
  };
}

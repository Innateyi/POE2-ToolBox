/**
 * PoE 2 裝備部位辨識、孔數／鎖孔分析（含 1.0 聖化／複製／固定孔／無孔／插槽綁定）與可達品質上限。
 */
import {
  extractFixedSocketsCount,
  extractReachableQualityCap,
  hasNoSocketsMod,
} from './mod-extractors';
import { getActivePoE2Socketables, isKnownSocketBoundName } from './socketables';
import type {
  EquipmentSlot,
  PoE2SocketablesArtifact,
  RawModEntry,
  RawPoeItem,
  RawSocketedItem,
  SocketAnalysis,
} from './types';

export function getDefaultSocketLimit(slot: EquipmentSlot): number {
  switch (slot) {
    case 'two_hand_weapon':
    case 'body_armour':
      return 2;
    case 'one_hand_weapon':
    case 'offhand':
    case 'helmet':
    case 'gloves':
    case 'boots':
      return 1;
    case 'accessory':
    default:
      return 0;
  }
}

/**
 * 解碼 PoE CDN 動態圖示網址中的美術資源路徑。
 * 例：https://web.poecdn.com/gen/image/<base64url>/<hash>/HelmetIntStr02.png
 */
export function decodePoeIconArtPath(icon: string | undefined): string | undefined {
  if (typeof icon !== 'string') return undefined;
  const match = /\/gen\/image\/([A-Za-z0-9_-]+={0,2})\//.exec(icon);
  if (!match) return undefined;
  try {
    const normalized = match[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const decoded: unknown = JSON.parse(atob(padded));
    if (!Array.isArray(decoded)) return undefined;
    for (const part of decoded) {
      if (part && typeof part === 'object' && typeof (part as { f?: unknown }).f === 'string') {
        return (part as { f: string }).f;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

const ICON_PATH_SLOT_RULES: ReadonlyArray<readonly [RegExp, EquipmentSlot]> = [
  [/\/TwoHandWeapons\//i, 'two_hand_weapon'],
  // PoE 2 魔符 (Talisman) 位於 Art/2DItems/Offhand/Talismans，但屬於雙手武術武器
  [/\/Talismans\//i, 'two_hand_weapon'],
  [/\/OneHandWeapons\//i, 'one_hand_weapon'],
  [/\/BodyArmours\//i, 'body_armour'],
  [/\/Helmets\//i, 'helmet'],
  [/\/Gloves\//i, 'gloves'],
  [/\/Boots\//i, 'boots'],
  [/\/(Shields|Bucklers|Foci|Focus|Quivers)\//i, 'offhand'],
  [/\/(Rings|Amulets|Belts)\//i, 'accessory'],
];

function resolveSlotFromIconPath(path: string | undefined): EquipmentSlot | undefined {
  if (!path) return undefined;
  const normalized = `/${path}/`;
  for (const [pattern, slot] of ICON_PATH_SLOT_RULES) {
    if (pattern.test(normalized)) return slot;
  }
  return undefined;
}

const EXCEPTIONAL_PREFIXES = ['Exceptional', '卓越'];

export function isExceptionalItem(raw: RawPoeItem): boolean {
  const typeLine = (raw.typeLine ?? '').trim();
  const baseType = (raw.baseType ?? '').trim();
  if (!typeLine || typeLine === baseType) return false;
  return EXCEPTIONAL_PREFIXES.some((prefix) => typeLine.startsWith(prefix));
}

const TWO_HAND_CATEGORY_KEYWORDS = [
  'twohand',
  'bow',
  'crossbow',
  'quarterstaff',
  'staff',
  'talisman',
  'trap',
] as const;

const TWO_HAND_NAME_PATTERN =
  /quarterstaff|bow|crossbow|two-hand|two hand|warstaff|staff|greatsword|greataxe|warhammer|maul|talisman|\btrap\b/;
const ONE_HAND_NAME_PATTERN = /wand|sceptre|scepter|dagger|claw|flail|one-hand|one hand|rapier/;
const OFFHAND_NAME_PATTERN = /shield|\btarge\b|focus|quiver|buckler/;

function isShieldArmourCategory(rawCategory: string): boolean {
  const normalized = rawCategory.toLowerCase();
  return (
    normalized.includes('shield') || normalized.includes('targe') || normalized.includes('buckler')
  );
}

export function resolveEquipmentSlot(raw: RawPoeItem): EquipmentSlot {
  const iconSlot = resolveSlotFromIconPath(decodePoeIconArtPath(raw.icon));
  if (iconSlot) return iconSlot;

  const category = raw.category;
  if (category && typeof category === 'object') {
    const weapons = Array.isArray(category.weapons) ? (category.weapons as string[]) : [];
    if (weapons.length > 0) {
      const w = weapons[0].toLowerCase();
      if (TWO_HAND_CATEGORY_KEYWORDS.some((k) => w.includes(k))) return 'two_hand_weapon';
      return 'one_hand_weapon';
    }

    const armour = Array.isArray(category.armour) ? (category.armour as string[]) : [];
    if (armour.length > 0) {
      const a = armour[0].toLowerCase();
      if (a.includes('chest')) return 'body_armour';
      if (isShieldArmourCategory(a) || a.includes('quiver') || a.includes('focus')) {
        return 'offhand';
      }
      if (a.includes('helmet')) return 'helmet';
      if (a.includes('gloves')) return 'gloves';
      if (a.includes('boots')) return 'boots';
    }

    const accessories = Array.isArray(category.accessories)
      ? (category.accessories as string[])
      : [];
    if (accessories.length > 0) return 'accessory';
  }

  const name = (raw.baseType || raw.typeLine || '').toLowerCase();

  if (TWO_HAND_NAME_PATTERN.test(name)) return 'two_hand_weapon';
  if (ONE_HAND_NAME_PATTERN.test(name)) return 'one_hand_weapon';
  if (OFFHAND_NAME_PATTERN.test(name)) return 'offhand';

  if (
    name.includes('body armour') ||
    name.includes('plate') ||
    name.includes('vestment') ||
    name.includes('robe') ||
    name.includes('jacket') ||
    name.includes('coat') ||
    name.includes('tunic') ||
    name.includes('garb') ||
    name.includes('mail') ||
    name.includes('cuirass') ||
    name.includes('raiment') ||
    name.includes('vest')
  ) {
    return 'body_armour';
  }
  if (
    name.includes('helmet') ||
    name.includes('cap') ||
    name.includes('crown') ||
    name.includes('hood') ||
    name.includes('helm') ||
    name.includes('mask') ||
    name.includes('coif')
  ) {
    return 'helmet';
  }
  if (
    name.includes('gloves') ||
    name.includes('gauntlets') ||
    name.includes('mitts') ||
    name.includes('bracers') ||
    name.includes('wraps')
  ) {
    return 'gloves';
  }
  if (
    name.includes('boots') ||
    name.includes('greaves') ||
    name.includes('shoes') ||
    name.includes('slippers') ||
    name.includes('sabatons')
  ) {
    return 'boots';
  }

  if (
    name.includes('ring') ||
    name.includes('amulet') ||
    name.includes('belt') ||
    name.includes('sash')
  ) {
    return 'accessory';
  }

  const isWeapon =
    raw.extended?.dps !== undefined ||
    raw.properties?.some((p) => p.type === 13 || p.name.includes('Attacks per Second'));
  if (isWeapon) return 'two_hand_weapon';

  const isArmour = raw.properties?.some(
    (p) =>
      [16, 17, 18, 54].includes(p.type ?? -1) ||
      p.name.includes('Armour') ||
      p.name.includes('Evasion') ||
      p.name.includes('Energy Shield') ||
      p.name.includes('Ward') ||
      p.name.includes('護甲') ||
      p.name.includes('閃避') ||
      p.name.includes('能量護盾') ||
      p.name.includes('保護'),
  );
  if (isArmour) return 'body_armour';

  return 'unknown';
}

/** 判斷是否為權杖（Sceptre）：PoE 2 1.0 支援權杖局部精魂覆寫 */
export function isSceptreWeapon(raw: RawPoeItem): boolean {
  const iconPath = decodePoeIconArtPath(raw.icon);
  if (iconPath && /\/Scept(?:re|er)s\//i.test(`/${iconPath}/`)) {
    return true;
  }
  if (raw.category && typeof raw.category === 'object') {
    const weapons = Array.isArray(raw.category.weapons) ? (raw.category.weapons as string[]) : [];
    if (weapons.some((w) => w === 'sceptre' || w === 'scepter')) return true;
  }
  const name = `${raw.baseType || ''} ${raw.typeLine || ''}`.toLowerCase();
  return (
    name.includes('sceptre') ||
    name.includes('scepter') ||
    name.includes('權杖') ||
    name.includes('权杖')
  );
}

/**
 * 判斷是否為非試算施法武器（法杖 Wand、長杖 Staff，不含打擊類武杖 Quarterstaff；權杖另有精魂試算）
 * 保留 `isCasterWeapon` 對外語意（含 Sceptre 偵測以便既有測試驗證，並供主入口在判斷權杖之後排除法杖/長杖）。
 */
export function isWandOrStaff(raw: RawPoeItem): boolean {
  const iconPath = decodePoeIconArtPath(raw.icon);
  if (iconPath) {
    const normalizedPath = `/${iconPath}/`;
    if (/\/(Wands|Staves)\//i.test(normalizedPath)) return true;
    if (/\/Warstaves\//i.test(normalizedPath)) return false;
  }
  if (raw.category && typeof raw.category === 'object') {
    const weapons = Array.isArray(raw.category.weapons) ? (raw.category.weapons as string[]) : [];
    if (weapons.some((w) => w === 'wand' || w === 'staff')) return true;
  }
  const name = `${raw.baseType || ''} ${raw.typeLine || ''}`.toLowerCase();
  if (name.includes('quarterstaff')) return false;
  return name.includes('wand') || name.includes('staff');
}

export function isCasterWeapon(raw: RawPoeItem): boolean {
  return isWandOrStaff(raw) || isSceptreWeapon(raw);
}

/** 判斷是否為盾牌／輕盾（適用 Ox Idol 局部格擋率覆寫） */
export function isShieldOrBuckler(raw: RawPoeItem): boolean {
  const iconPath = decodePoeIconArtPath(raw.icon);
  if (iconPath && /\/(Shields|Bucklers)\//i.test(`/${iconPath}/`)) {
    return true;
  }
  if (raw.category && typeof raw.category === 'object') {
    const armour = Array.isArray(raw.category.armour) ? (raw.category.armour as string[]) : [];
    if (armour.some(isShieldArmourCategory)) {
      return true;
    }
  }
  const name = (raw.baseType || raw.typeLine || '').toLowerCase();
  if (/\b(?:shield|buckler|targe)\b/.test(name)) return true;
  return Boolean(
    raw.properties?.some(
      (p) =>
        p.type === 15 ||
        /Block/i.test(p.name) ||
        p.name.includes('格擋') ||
        p.name.includes('格挡'),
    ),
  );
}

/**
 * 取得鑲嵌在增幅插槽內的物品，排除裝備附帶的技能寶石與珠寶插槽內的珠寶。
 */
export function getSocketedAugments(raw: RawPoeItem): RawSocketedItem[] {
  if (!Array.isArray(raw.socketedItems)) return [];
  const sockets = Array.isArray(raw.sockets) ? raw.sockets : [];
  return raw.socketedItems.filter((item): item is RawSocketedItem => {
    if (!item || typeof item !== 'object') return false;
    if (item.frameTypeId === 'Gem' || item.frameType === 4 || item.support !== undefined) {
      return false;
    }
    // 排除插在珠寶專用孔（type === 'jewel'）上的珠寶，避免干擾增幅孔與鎖孔計算
    if (typeof item.socket === 'number' && sockets[item.socket]) {
      const sockType = sockets[item.socket]?.type?.toLowerCase();
      if (sockType && sockType !== 'rune') return false;
    }
    return true;
  });
}

export function getSocketedAugmentDisplayName(item: RawSocketedItem): string {
  return (item.baseType || item.typeLine || item.name || '').trim();
}

/**
 * 插槽綁定增幅 (Socket-bound Augment)：鑲嵌後永久佔據該孔，無法取出或被取代。
 * 優先認官方 `[SocketBound|<在地化名稱>]` 標記，並以 `socketables.json` 的 `socketBoundNames` 作輔助比對。
 */
export function isSocketBoundAugment(
  item: RawSocketedItem,
  catalog?: PoE2SocketablesArtifact,
): boolean {
  if (Array.isArray(item.runeMods)) {
    const hasTag = item.runeMods.some((mod) => {
      const text =
        typeof mod === 'string'
          ? mod
          : mod &&
              typeof mod === 'object' &&
              typeof (mod as { description?: unknown }).description === 'string'
            ? (mod as { description: string }).description
            : '';
      return /\[SocketBound(?:\||\])/i.test(text);
    });
    if (hasTag) return true;
  }
  const resolvedCatalog = getActivePoE2Socketables(catalog);
  return isKnownSocketBoundName(resolvedCatalog, getSocketedAugmentDisplayName(item));
}

export function collectEquipmentMods(raw: RawPoeItem): RawModEntry[] {
  return [
    ...(raw.explicitMods || []),
    ...(raw.implicitMods || []),
    ...(raw.craftedMods || []),
    ...(raw.fracturedMods || []),
    ...(raw.desecratedMods || []),
    ...(raw.enchantMods || []),
  ];
}

/**
 * 分析裝備孔數狀態、預設上限、1.0 鎖定狀態（汙染／聖化／複製／固定孔／無孔）與可覆寫孔數。
 */
export function analyzeSockets(
  raw: RawPoeItem,
  slot: EquipmentSlot,
  catalog?: PoE2SocketablesArtifact,
): SocketAnalysis {
  const allSockets = raw.sockets || [];
  // 只計增幅插槽（type === 'rune' 或省略 type）；排除 jewel / gem 等非增幅插槽
  const currentSockets = allSockets.filter((s) => s.type === 'rune' || !s.type).length;
  const hasNonAugmentOnlySockets = allSockets.length > 0 && currentSockets === 0;

  const augments = getSocketedAugments(raw);
  const filledSockets = Math.min(currentSockets, augments.length);
  const emptySockets = Math.max(0, currentSockets - filledSockets);

  const isCorrupted = Boolean(raw.corrupted);
  const isSanctified = Boolean(raw.sanctified);
  const isMirrored = Boolean(raw.mirrored);
  const isCraftingLocked = isCorrupted || isSanctified || isMirrored || Boolean(raw.unmodifiable);

  const equipmentMods = collectEquipmentMods(raw);
  const allModsForSocketCheck: RawModEntry[] = [...equipmentMods, ...(raw.runeMods || [])];
  const hasNoSockets = hasNoSocketsMod(allModsForSocketCheck) || hasNonAugmentOnlySockets;
  const fixedSockets = extractFixedSocketsCount(equipmentMods);
  const hasFixedSockets = fixedSockets !== null;

  const baseLimit = hasNoSockets ? 0 : getDefaultSocketLimit(slot);
  const isExceptional =
    !hasNoSockets &&
    !hasFixedSockets &&
    baseLimit > 0 &&
    (isExceptionalItem(raw) || (!isCraftingLocked && currentSockets > baseLimit));

  const defaultLimit = hasNoSockets
    ? 0
    : hasFixedSockets
      ? fixedSockets
      : isExceptional
        ? baseLimit + 1
        : baseLimit;

  // 已汙染／已聖化／已複製／無孔裝備不可再打孔
  const canAddSockets = !isCraftingLocked && !hasNoSockets && currentSockets < defaultLimit;
  const targetSockets = hasNoSockets ? 0 : canAddSockets ? defaultLimit : currentSockets;
  const isOvercapped = !hasNoSockets && currentSockets > baseLimit;

  const lockedAugments = augments.filter((aug) => isSocketBoundAugment(aug, catalog));
  const lockedAugmentNames = lockedAugments
    .map(getSocketedAugmentDisplayName)
    .filter((name) => name.length > 0);

  // 已複製裝備完全凍結，連既有未綁定符文都不可替換
  const lockedSockets = isMirrored ? targetSockets : Math.min(targetSockets, lockedAugments.length);
  const overridableSockets = isMirrored ? 0 : Math.max(0, targetSockets - lockedSockets);

  return {
    currentSockets,
    filledSockets,
    emptySockets,
    baseLimit,
    defaultLimit,
    targetSockets,
    isCorrupted,
    isSanctified,
    isMirrored,
    isCraftingLocked,
    isExceptional,
    hasFixedSockets,
    hasNoSockets,
    lockedSockets,
    lockedAugmentNames,
    overridableSockets,
    isOvercapped,
    canAddSockets,
    slot,
  };
}

/**
 * 推算裝備可達目標品質：
 * - 汙染／聖化／複製裝維持當前品質
 * - 未鎖定裝備預設以 20% 為目標；若有 `Maximum Quality is #%`（如 Legacy of Serle's Grit 40%）
 *   或 `+#% to Maximum Quality`，則推算至該合理鍛造上限（不超過 60%，排除 200% 特殊傳奇詞綴）
 */
export function resolveTargetQuality(
  raw: RawPoeItem,
  currentQuality: number,
): { targetQuality: number; reachableCap: number } {
  const isLocked = Boolean(raw.corrupted || raw.sanctified || raw.mirrored || raw.unmodifiable);
  const equipmentMods = [...collectEquipmentMods(raw), ...(raw.runeMods || [])];
  const explicitCap = extractReachableQualityCap(equipmentMods);
  const reachableCap = explicitCap ?? 20;
  if (isLocked) {
    return { targetQuality: currentQuality, reachableCap: Math.max(currentQuality, reachableCap) };
  }
  const targetQuality = currentQuality < reachableCap ? reachableCap : currentQuality;
  return { targetQuality, reachableCap };
}

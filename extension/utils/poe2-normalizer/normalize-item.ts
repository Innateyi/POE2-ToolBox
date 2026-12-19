/**
 * PoE 2 單件裝備符文覆寫試算的分派入口（攻擊武器／防具與盾牌／權杖，ADR-0027）。
 */
import { normalizeArmour, normalizeSceptre } from './armour';
import {
  analyzeSockets,
  isSceptreWeapon,
  isWandOrStaff,
  resolveEquipmentSlot,
} from './slot-and-sockets';
import {
  DEFAULT_RUNE_SELECTION,
  type NormalizedItemStats,
  type NormalizePoe2Options,
  type RawPoeItem,
  type RuneOverrideSelection,
} from './types';
import { normalizeWeapon } from './weapon';

/**
 * 試算並標準化 PoE 2 裝備數值（攻擊武器、傳統與符文保護防具、盾牌格擋、權杖精魂）
 */
export function normalizePoe2Item(
  item: RawPoeItem | unknown,
  config: RuneOverrideSelection = DEFAULT_RUNE_SELECTION,
  options?: NormalizePoe2Options,
): NormalizedItemStats | null {
  if (!item || typeof item !== 'object') return null;
  const raw = item as RawPoeItem;

  // 0. 權杖：若帶有精魂屬性則走權杖精魂覆寫試算；否則不參與攻擊武器試算
  if (isSceptreWeapon(raw)) {
    const slot = resolveEquipmentSlot(raw);
    const socketAnalysis = analyzeSockets(raw, slot, options?.socketables);
    return normalizeSceptre(raw, socketAnalysis, config, options);
  }

  // 法杖與長杖不具備局部攻擊 DPS 或精魂試算屬性
  if (isWandOrStaff(raw)) {
    return null;
  }

  const slot = resolveEquipmentSlot(raw);
  const socketAnalysis = analyzeSockets(raw, slot, options?.socketables);

  // 1. 攻擊武器（包含 dps, pdps 或 Attacks per Second 屬性）
  const isWeapon =
    raw.extended?.dps !== undefined ||
    raw.properties?.some(
      (p) =>
        p.type === 13 ||
        p.name.includes('Attacks per Second') ||
        p.name.includes('每秒攻擊次數') ||
        p.name.includes('每秒攻击次数'),
    );

  if (isWeapon) {
    return normalizeWeapon(raw, socketAnalysis, config, options);
  }

  // 2. 防具與盾牌（護甲 16、閃避 17、能量護盾 18、符文保護 54，或純格擋盾牌）
  const hasArmourProps =
    raw.extended?.ward !== undefined ||
    raw.properties?.some(
      (p) =>
        [15, 16, 17, 18, 54].includes(p.type ?? -1) ||
        p.name.includes('Armour') ||
        p.name.includes('Evasion') ||
        p.name.includes('Energy Shield') ||
        p.name.includes('Ward') ||
        p.name.includes('護甲') ||
        p.name.includes('閃避') ||
        p.name.includes('能量護盾') ||
        p.name.includes('保護') ||
        p.name.includes('格擋'),
    );

  if (hasArmourProps) {
    return normalizeArmour(raw, socketAnalysis, config, options);
  }

  return null;
}

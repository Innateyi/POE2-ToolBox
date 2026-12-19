/**
 * PoE 2 符文覆寫（Rune Override）選擇的持久化格式編解碼與舊版鍵相容解析（ADR-0027）。
 *
 * 純函式：儲存格式維持 `{ weaponKey, weaponTier, ... }` 以相容既有 `chrome.storage.local` 資料；
 * 實際讀寫由頁面 Rune Override 執行期的 host 負責。
 */
import {
  getArmourRuneKey,
  getSceptreRuneKey,
  getWeaponRuneKey,
  LEGACY_ARMOUR_KEY_MAP,
  LEGACY_WEAPON_KEY_MAP,
  resolveArmourConfigByKey,
  resolveSceptreConfigByKey,
  resolveWeaponConfigByKey,
} from './presets';
import {
  DEFAULT_SCEPTRE_RUNE_SELECTION,
  DEFAULT_UI_RUNE_SELECTION,
  normalizeArmourDefenseFocus,
  type ArmourDefenseFocus,
  type RuneBudgetTier,
  type RuneOverrideSelection,
} from './types';

export interface PersistedRuneSelection {
  weaponKey?: string;
  weaponTier?: RuneBudgetTier;
  weaponAllowApsCore?: boolean;
  weaponAllowChaosCore?: boolean;
  armourKey?: string;
  armourTier?: RuneBudgetTier;
  armourDefenseFocus?: ArmourDefenseFocus[];
  sceptreKey?: string;
}

function parseTier(raw: unknown): RuneBudgetTier | undefined {
  return raw === 'perfect' || raw === 'greater' || raw === 'normal' ? raw : undefined;
}

export function parsePersistedRuneSelection(raw: unknown): PersistedRuneSelection | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  const rawWeaponKey = typeof c.weaponKey === 'string' ? c.weaponKey : undefined;
  const legacyW = rawWeaponKey ? LEGACY_WEAPON_KEY_MAP[rawWeaponKey] : undefined;
  const weaponKey =
    rawWeaponKey && resolveWeaponConfigByKey(rawWeaponKey)
      ? (legacyW?.key ?? rawWeaponKey)
      : undefined;
  const weaponTier = parseTier(c.weaponTier) ?? legacyW?.tier;
  const weaponAllowApsCore =
    typeof c.weaponAllowApsCore === 'boolean' ? c.weaponAllowApsCore : undefined;
  const weaponAllowChaosCore =
    legacyW?.allowChaosCore !== undefined
      ? legacyW.allowChaosCore
      : typeof c.weaponAllowChaosCore === 'boolean'
        ? c.weaponAllowChaosCore
        : undefined;

  const rawArmourKey = typeof c.armourKey === 'string' ? c.armourKey : undefined;
  const legacyA = rawArmourKey ? LEGACY_ARMOUR_KEY_MAP[rawArmourKey] : undefined;
  const armourKey =
    rawArmourKey && resolveArmourConfigByKey(rawArmourKey)
      ? (legacyA?.key ?? rawArmourKey)
      : undefined;
  const armourTier = parseTier(c.armourTier) ?? legacyA?.tier;
  const armourDefenseFocus = normalizeArmourDefenseFocus(c.armourDefenseFocus);

  const sceptreKey =
    typeof c.sceptreKey === 'string' && resolveSceptreConfigByKey(c.sceptreKey)
      ? c.sceptreKey
      : undefined;

  if (
    !weaponKey &&
    !weaponTier &&
    weaponAllowApsCore === undefined &&
    weaponAllowChaosCore === undefined &&
    !armourKey &&
    !armourTier &&
    !armourDefenseFocus &&
    !sceptreKey
  ) {
    return null;
  }
  return {
    ...(weaponKey ? { weaponKey } : {}),
    ...(weaponTier ? { weaponTier } : {}),
    ...(weaponAllowApsCore !== undefined ? { weaponAllowApsCore } : {}),
    ...(weaponAllowChaosCore !== undefined ? { weaponAllowChaosCore } : {}),
    ...(armourKey ? { armourKey } : {}),
    ...(armourTier ? { armourTier } : {}),
    ...(armourDefenseFocus ? { armourDefenseFocus } : {}),
    ...(sceptreKey ? { sceptreKey } : {}),
  };
}

/** 將儲存格式還原為完整的符號化選擇（缺少的群組採 UI 預設） */
export function materializeRuneSelection(
  selection: PersistedRuneSelection | null,
): RuneOverrideSelection {
  const explicitWTier = selection?.weaponTier;
  const explicitATier = selection?.armourTier;
  const armourDefenseFocus = normalizeArmourDefenseFocus(selection?.armourDefenseFocus);
  const allowAps = selection?.weaponAllowApsCore ?? false;
  const allowChaos = selection?.weaponAllowChaosCore;
  return {
    weaponRune: (selection?.weaponKey
      ? resolveWeaponConfigByKey(selection.weaponKey, {
          tier: explicitWTier,
          allowApsCore: allowAps,
          allowChaosCore: allowChaos,
        })
      : undefined) ?? {
      ...DEFAULT_UI_RUNE_SELECTION.weaponRune,
      tier: explicitWTier ?? 'perfect',
      allowApsCore: allowAps,
      allowChaosCore: Boolean(allowChaos),
    },
    armourRune: (selection?.armourKey
      ? resolveArmourConfigByKey(selection.armourKey, {
          tier: explicitATier,
          defenseFocus: armourDefenseFocus,
        })
      : undefined) ?? {
      ...DEFAULT_UI_RUNE_SELECTION.armourRune,
      tier: explicitATier ?? 'perfect',
      ...(armourDefenseFocus ? { defenseFocus: armourDefenseFocus } : {}),
    },
    sceptreRune: (selection?.sceptreKey
      ? resolveSceptreConfigByKey(selection.sceptreKey)
      : undefined) ?? { ...DEFAULT_SCEPTRE_RUNE_SELECTION },
  };
}

/** 將符號化選擇編碼為儲存格式 */
export function serializeRuneSelection(selection: RuneOverrideSelection): PersistedRuneSelection {
  const { weaponRune, armourRune } = selection;
  return {
    weaponKey: getWeaponRuneKey(weaponRune),
    weaponTier: weaponRune.tier ?? 'perfect',
    weaponAllowApsCore: Boolean(weaponRune.allowApsCore),
    weaponAllowChaosCore: Boolean(weaponRune.allowChaosCore),
    armourKey: getArmourRuneKey(armourRune),
    armourTier: armourRune.tier ?? 'perfect',
    ...(armourRune.defenseFocus?.length
      ? { armourDefenseFocus: [...armourRune.defenseFocus] }
      : {}),
    sceptreKey: getSceptreRuneKey(selection.sceptreRune),
  };
}

/**
 * PoE 2 符文覆寫（Rune Override）封裝模組的唯一公開入口（ADR-0027）。
 *
 * `utils/poe2-normalizer/*` 為內部實作，外部程式碼一律只透過本檔使用：
 * - 符號化選擇（模式＋階級＋開關）的解析、舊版鍵相容遷移與儲存格式編碼
 * - 單件／批次試算（覆寫後數值、> 0 的指標、統一性價比 `cpRatio`、批次存在性）
 * - 目標摘要、說明文字、選單選項與釘選／看板列摘要的格式化
 *
 * 本模組為純函式：不讀寫瀏覽器儲存、不持有全域快取；
 * 局部增幅規格表、通貨交易所 ID 對照與匯率一律由呼叫端顯式傳入（未提供規格表時採內建 bundled fallback）。
 */
export { normalizePoe2Item } from './poe2-normalizer/normalize-item';
export {
  computeRuneOverridePresence,
  evaluateRuneOverrideBatch,
  evaluateRuneOverrideItem,
  formatRuneOverrideItemSummary,
  type RuneOverrideBatchEvaluation,
  type RuneOverrideContext,
  type RuneOverrideEntryInput,
  type RuneOverrideEvaluation,
  type RuneOverrideMetricKey,
  type RuneOverridePresence,
} from './poe2-normalizer/evaluation';
export {
  materializeRuneSelection,
  parsePersistedRuneSelection,
  serializeRuneSelection,
  type PersistedRuneSelection,
} from './poe2-normalizer/preset-storage';
export {
  getArmourRuneKey,
  getArmourRuneOptions,
  getSceptreRuneKey,
  getSceptreRuneOptions,
  getWeaponRuneKey,
  getWeaponRuneOptions,
  resolveArmourConfigByKey,
  resolveSceptreConfigByKey,
  resolveWeaponConfigByKey,
  type RuneOptionSpec,
} from './poe2-normalizer/presets';
export {
  formatActiveRuneTargets,
  formatArmourRuneHelpText,
  formatArmourTargetLabel,
  formatLocalizedPoe2ItemName,
  formatNormalizedOverrideSummary,
  formatPrimaryCurrencyCost,
  formatSceptreTargetLabel,
  formatWeaponRuneHelpText,
  formatWeaponTargetLabel,
  getArmourPrimaryMetric,
  type NormalizedOverrideSummary,
} from './poe2-normalizer/display';
export {
  AUGMENT_IDS,
  FALLBACK_POE2_SOCKETABLES,
  loadPoE2Socketables,
  parsePoE2Socketables,
} from './poe2-normalizer/socketables';
export {
  analyzeSockets,
  decodePoeIconArtPath,
  getDefaultSocketLimit,
  isCasterWeapon,
  isExceptionalItem,
  isSceptreWeapon,
  isShieldOrBuckler,
  isSocketBoundAugment,
  isWandOrStaff,
  resolveEquipmentSlot,
} from './poe2-normalizer/slot-and-sockets';
export {
  ARMOUR_DEFENSE_FOCUS_ORDER,
  DEFAULT_RUNE_SELECTION,
  DEFAULT_SCEPTRE_RUNE_SELECTION,
  DEFAULT_UI_RUNE_SELECTION,
  getEffectiveArmourDefenseFocus,
  isArmourDefenseFocusApplicable,
  normalizeArmourDefenseFocus,
  sumFocusedArmourDefense,
  type ArmourDefenseFocus,
  type ArmourDefenseValues,
  type ArmourNormalizedStats,
  type ArmourRuneMode,
  type ArmourRuneSelection,
  type AugmentPlanItem,
  type CompletionCostBreakdown,
  type CompletionCostLine,
  type EquipmentSlot,
  type NormalizedItemStats,
  type NormalizePoe2Options,
  type PoE2AugmentTier,
  type PoE2AugmentType,
  type PoE2SocketableEffect,
  type PoE2SocketableEffectKind,
  type PoE2SocketableEntry,
  type PoE2SocketablesArtifact,
  type RawItemMod,
  type RawModEntry,
  type RawPoeItem,
  type RawSocketedItem,
  type RuneBudgetTier,
  type RuneOverrideSelection,
  type SceptreNormalizedStats,
  type SceptreRuneMode,
  type SceptreRuneSelection,
  type SocketAnalysis,
  type WeaponNormalizedStats,
  type WeaponRuneMode,
  type WeaponRuneSelection,
} from './poe2-normalizer/types';

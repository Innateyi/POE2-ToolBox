/**
 * PoE 2 符文覆寫（Rune Override）共用資料型別（ADR-0027）。
 */
import type { CurrencyRateSnapshot, ListingPrice } from '@/utils/price-comparison';

export type EquipmentSlot =
  | 'two_hand_weapon'
  | 'one_hand_weapon'
  | 'offhand'
  | 'body_armour'
  | 'helmet'
  | 'gloves'
  | 'boots'
  | 'accessory'
  | 'unknown';

export type PoE2AugmentType = 'rune' | 'soul_core' | 'idol' | 'abyssal_eye' | 'congealed_mist';

export type PoE2AugmentTier = 'lesser' | 'normal' | 'greater' | 'perfect' | 'special';

/** 使用者在選單內選擇的符文預算階級上限（完美／高階／普通） */
export type RuneBudgetTier = 'perfect' | 'greater' | 'normal';

export type PoE2SocketableEffectKind =
  | 'phys_percent'
  | 'flat_phys'
  | 'flat_fire'
  | 'flat_cold'
  | 'flat_lightning'
  | 'flat_chaos'
  | 'aps_percent'
  | 'def_percent'
  | 'flat_armour'
  | 'flat_evasion'
  | 'flat_es'
  | 'flat_ward'
  | 'ward_percent'
  | 'block_percent'
  | 'flat_block'
  | 'spirit_percent'
  | 'max_quality'
  | 'rune_effect_percent';

export interface PoE2SocketableEffect {
  readonly kind: PoE2SocketableEffectKind;
  readonly value?: number;
  readonly range?: readonly [number, number];
}

export interface PoE2SocketableTargetEntry {
  readonly category: string;
  readonly effects: readonly PoE2SocketableEffect[];
}

export interface PoE2SocketableEntry {
  readonly id: string;
  readonly name: string;
  readonly augmentType: PoE2AugmentType;
  readonly tier: PoE2AugmentTier;
  readonly requiredLevel: number;
  readonly limit?: number;
  readonly socketBound?: true;
  readonly canSocketInCorruptedSanctified?: false;
  readonly targets: readonly PoE2SocketableTargetEntry[];
}

export interface PoE2SocketablesArtifact {
  readonly schemaVersion: 1;
  readonly patch: string;
  readonly entries: readonly PoE2SocketableEntry[];
  readonly socketBoundNames: readonly string[];
}

export type WeaponRuneMode =
  | 'auto_dps'
  | 'phys_percent'
  | 'flat_fire'
  | 'flat_cold'
  | 'flat_lightning'
  | 'flat_chaos'
  | 'none';

/**
 * 武器符文覆寫的符號化選擇（Rune Override Selection）。
 *
 * 只描述「模式＋階級＋開關」，不內嵌任何數值或 augment ID；
 * 實際增幅 ID、數值與說明一律在試算／格式化時由局部增幅規格表（catalog）解析。
 */
export interface WeaponRuneSelection {
  readonly type: WeaponRuneMode;
  /** 符文預算階級上限（預設 'perfect'，可切換 'greater'／'normal'，自動與手動皆套用） */
  readonly tier?: RuneBudgetTier;
  /** 正交開關：允許將最多 1 個可覆寫孔改插克特帕托靈魂核心（局部攻速）；預設關閉 */
  readonly allowApsCore?: boolean;
  /** 正交開關：允許將最多 1 個可覆寫孔改插希特克拉多靈魂核心（混沌點傷）；預設關閉 */
  readonly allowChaosCore?: boolean;
}

export type ArmourDefenseFocus = 'armour' | 'evasion' | 'es';

export interface ArmourDefenseValues {
  armour: number;
  evasion: number;
  energyShield: number;
  totalDefense: number;
}

export const ARMOUR_DEFENSE_FOCUS_ORDER: readonly ArmourDefenseFocus[] = [
  'armour',
  'evasion',
  'es',
];

export const ARMOUR_DEFENSE_FIELD: Readonly<
  Record<ArmourDefenseFocus, keyof Omit<ArmourDefenseValues, 'totalDefense'>>
> = {
  armour: 'armour',
  evasion: 'evasion',
  es: 'energyShield',
};

export type ArmourRuneMode =
  | 'auto_def'
  | 'auto_ward'
  | 'def_percent'
  | 'flat_def'
  | 'flat_ward'
  | 'ward_percent'
  | 'block_percent'
  | 'none';

/** 防具符文覆寫的符號化選擇（不內嵌數值或 augment ID） */
export interface ArmourRuneSelection {
  readonly type: ArmourRuneMode;
  /** 符文預算階級上限（預設 'perfect'，可切換 'greater'／'normal'，自動與手動皆套用） */
  readonly tier?: RuneBudgetTier;
  /** 關注的傳統防禦維度子集合；空陣列或省略代表自動依每件裝備原生 > 0 的防禦維度計分 */
  readonly defenseFocus?: readonly ArmourDefenseFocus[];
}

export function isArmourDefenseFocusApplicable(mode: ArmourRuneMode): boolean {
  return mode === 'auto_def' || mode === 'def_percent';
}

export function normalizeArmourDefenseFocus(raw: unknown): ArmourDefenseFocus[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const set = new Set<ArmourDefenseFocus>();
  for (const item of raw) {
    if (item === 'armour' || item === 'evasion' || item === 'es') set.add(item);
  }
  if (set.size === 0 || set.size >= ARMOUR_DEFENSE_FOCUS_ORDER.length) return undefined;
  return ARMOUR_DEFENSE_FOCUS_ORDER.filter((k) => set.has(k));
}

export function getEffectiveArmourDefenseFocus(
  armourRune: Pick<ArmourRuneSelection, 'type' | 'defenseFocus'>,
): ArmourDefenseFocus[] | undefined {
  if (!isArmourDefenseFocusApplicable(armourRune.type)) return undefined;
  return normalizeArmourDefenseFocus(armourRune.defenseFocus);
}

export function sumFocusedArmourDefense(
  bucket: ArmourDefenseValues,
  focus: readonly ArmourDefenseFocus[] | undefined,
): number {
  const normalized = normalizeArmourDefenseFocus(focus);
  if (!normalized) return bucket.totalDefense;
  let total = 0;
  for (const dim of normalized) {
    total += bucket[ARMOUR_DEFENSE_FIELD[dim]];
  }
  return total;
}

export type SceptreRuneMode = 'spirit_percent' | 'none';

/** 權杖符文覆寫的符號化選擇（精魂魔偶數值由 catalog 解析） */
export interface SceptreRuneSelection {
  readonly type: SceptreRuneMode;
}

/** 單一正規化的符文覆寫選擇：結果頁、看板與釘選共用 */
export interface RuneOverrideSelection {
  readonly weaponRune: WeaponRuneSelection;
  readonly armourRune: ArmourRuneSelection;
  readonly sceptreRune?: SceptreRuneSelection;
}

export const DEFAULT_SCEPTRE_RUNE_SELECTION: SceptreRuneSelection = Object.freeze({
  type: 'spirit_percent',
});

/** 純試算預設（未指定選擇時）：完美鍛鐵物傷% / 完美鍛鐵防禦% / 精魂 */
export const DEFAULT_RUNE_SELECTION: RuneOverrideSelection = Object.freeze({
  weaponRune: Object.freeze({
    type: 'phys_percent',
    tier: 'perfect',
    allowApsCore: false,
    allowChaosCore: false,
  }),
  armourRune: Object.freeze({ type: 'def_percent', tier: 'perfect' }),
  sceptreRune: DEFAULT_SCEPTRE_RUNE_SELECTION,
});

/** 結果頁／看板／釘選 UI 預設（無記憶選擇時開箱即用的自動推導模式） */
export const DEFAULT_UI_RUNE_SELECTION: RuneOverrideSelection = Object.freeze({
  weaponRune: Object.freeze({
    type: 'auto_dps',
    tier: 'perfect',
    allowApsCore: false,
    allowChaosCore: false,
  }),
  armourRune: Object.freeze({ type: 'auto_def', tier: 'perfect' }),
  sceptreRune: DEFAULT_SCEPTRE_RUNE_SELECTION,
});

export interface AugmentPlanItem {
  /** socketables.json 的 Metadata ID（內建或資料驅動） */
  augmentId: string;
  /** 英文標準名稱 */
  name: string;
  augmentType: PoE2AugmentType;
  count: number;
}

export interface CompletionCostLine {
  kind: 'socket' | 'quality' | 'augment';
  /** 市集通貨代碼（如 artificers、whetstone、scrap、perfect-iron-rune） */
  currencyId?: string;
  /** 項目英文名稱（供顯示或找不到對照時辨識） */
  name: string;
  count: number;
  /** 單價（換算為 rates.primary）；無市價時省略 */
  unitPrimary?: number;
  /** 小計（換算為 rates.primary）；無市價時省略 */
  totalPrimary?: number;
}

export interface CompletionCostBreakdown {
  /** 匯率主通貨代碼（例如 divine / exalted） */
  primaryCurrency: string;
  /** 需補孔數（工匠石） */
  missingSockets: number;
  /** 需補品質通貨數（磨刀石／護甲片） */
  missingQualityOrbs: number;
  /** 所有待補項目明細 */
  items: CompletionCostLine[];
  /** 已成功定價的補裝總成本（主通貨單位） */
  totalPrimary: number;
  /** 查無通貨交易所報價而未計入成本的項目名稱 */
  unpricedItems: string[];
  /** 掛單標價折合主通貨（若有傳入 listingPrice 且可換算） */
  listedPrimary?: number;
  /** 落地總成本 = listedPrimary + totalPrimary（若 listedPrimary 可換算） */
  effectivePrimary?: number;
  /** 落地總成本在主通貨數值過小時（< 1）的次通貨可讀換算（如 0.15 divine -> 12 exalted） */
  readableEffective?: { amount: number; currency: string };
  /** 補裝總成本在主通貨數值過小時（< 1）的次通貨可讀換算 */
  readableTotal?: { amount: number; currency: string };
}

export interface SocketAnalysis {
  currentSockets: number;
  filledSockets: number;
  emptySockets: number;
  /** 部位基礎孔數上限 (卓越裝備會在此基礎上 +1) */
  baseLimit: number;
  /** 實際可達孔數上限 (含卓越裝備與固定孔數詞綴) */
  defaultLimit: number;
  targetSockets: number;
  isCorrupted: boolean;
  isSanctified: boolean;
  isMirrored: boolean;
  /** 已汙染、已聖化、已複製或不可修改（不可再打孔或提升品質） */
  isCraftingLocked: boolean;
  isExceptional: boolean;
  hasFixedSockets: boolean;
  hasNoSockets: boolean;
  /** 被插槽綁定增幅永久佔用、無法取代的孔數 */
  lockedSockets: number;
  /** 被鎖定的插槽綁定增幅名稱清單（保留原始語系文字） */
  lockedAugmentNames: string[];
  /** 滿孔試算時可替換為目標符文的孔數 (= targetSockets - lockedSockets，複製裝固定 0) */
  overridableSockets: number;
  isOvercapped: boolean;
  canAddSockets: boolean;
  slot: EquipmentSlot;
}

export interface WeaponDamageSnapshot {
  pdps: number;
  edps: number;
  dps: number;
  aps: number;
  dph: number;
  pdph: number;
  edph: number;
}

export interface WeaponNormalizedStats {
  type: 'weapon';
  socketsCount: number;
  filledSocketsCount: number;
  emptySocketsCount: number;
  socketAnalysis: SocketAnalysis;
  /** 裝備實際品質（來自 raw.properties，用於拆解卡對齊補裝品質通貨顯示） */
  currentQuality: number;
  baselineQuality: number;
  targetQuality: number;
  plan: AugmentPlanItem[];
  completionCost?: CompletionCostBreakdown;
  /** 0% 品質、扣除全部符文的純原始數值 */
  rawBase: WeaponDamageSnapshot;
  /** 0% 品質、套用目標符文後的數值（乘品質前） */
  afterRune: WeaponDamageSnapshot;
  current: WeaponDamageSnapshot;
  clean: WeaponDamageSnapshot;
  potential: WeaponDamageSnapshot & {
    diffDps: number;
  };
  runeModifiers: {
    incPhysPercent: number;
    flatPhysAvg: number;
    flatElemDps: number;
    flatChaosDps: number;
    incApsPercent: number;
  };
}

export type ArmourSnapshot = ArmourDefenseValues & {
  ward: number;
  block: number;
};

export interface ArmourNormalizedStats {
  type: 'armour';
  socketsCount: number;
  filledSocketsCount: number;
  emptySocketsCount: number;
  socketAnalysis: SocketAnalysis;
  /** 裝備實際品質（來自 raw.properties，用於拆解卡對齊補裝品質通貨顯示） */
  currentQuality: number;
  baselineQuality: number;
  targetQuality: number;
  isPureWard: boolean;
  hasShieldBlock: boolean;
  plan: AugmentPlanItem[];
  completionCost?: CompletionCostBreakdown;
  /** 0% 品質、扣除全部符文的純原始數值 */
  rawBase: ArmourSnapshot;
  /** 0% 品質、套用目標符文後的數值（乘品質前） */
  afterRune: ArmourSnapshot;
  current: ArmourSnapshot;
  clean: ArmourSnapshot;
  potential: ArmourDefenseValues & {
    diffTotalDefense: number;
    ward: number;
    diffWard: number;
    block: number;
    diffBlock: number;
  };
  runeModifiers: {
    incDefPercent: number;
    flatWard: number;
    incWardPercent: number;
    incBlockPercent: number;
  };
}

export interface SceptreNormalizedStats {
  type: 'sceptre';
  socketsCount: number;
  filledSocketsCount: number;
  emptySocketsCount: number;
  socketAnalysis: SocketAnalysis;
  /** 裝備實際品質（來自 raw.properties，用於拆解卡對齊補裝品質通貨顯示） */
  currentQuality: number;
  baselineQuality: number;
  targetQuality: number;
  plan: AugmentPlanItem[];
  completionCost?: CompletionCostBreakdown;
  current: {
    spirit: number;
  };
  clean: {
    spirit: number;
  };
  potential: {
    spirit: number;
    diffSpirit: number;
  };
  runeModifiers: {
    incSpiritPercent: number;
  };
}

export type NormalizedItemStats =
  | WeaponNormalizedStats
  | ArmourNormalizedStats
  | SceptreNormalizedStats;

export interface RawItemProperty {
  name: string;
  values: Array<[string, number]>;
  displayMode?: number;
  type?: number;
}

export interface RawItemMod {
  description?: string;
  domain?: string;
  hash?: string;
}

export type RawModEntry = RawItemMod | string;

/** 鑲嵌在裝備上的物品：增幅 (符文/靈魂核心/魔偶/插槽綁定增幅) 或技能寶石 */
export interface RawSocketedItem {
  socket?: number;
  name?: string;
  typeLine?: string;
  baseType?: string;
  frameType?: number;
  frameTypeId?: string;
  support?: boolean;
  runeMods?: RawModEntry[];
  explicitMods?: RawModEntry[];
}

export interface RawPoeItem {
  realm?: string;
  baseType?: string;
  typeLine?: string;
  icon?: string;
  rarity?: string;
  corrupted?: boolean;
  sanctified?: boolean;
  mirrored?: boolean;
  unmodifiable?: boolean;
  category?: Record<string, unknown>;
  sockets?: Array<{ group?: number; type?: string }>;
  properties?: RawItemProperty[];
  runeMods?: RawModEntry[];
  explicitMods?: RawModEntry[];
  implicitMods?: RawModEntry[];
  craftedMods?: RawModEntry[];
  fracturedMods?: RawModEntry[];
  desecratedMods?: RawModEntry[];
  enchantMods?: RawModEntry[];
  desecrated?: boolean;
  socketedItems?: RawSocketedItem[];
  extended?: {
    dps?: number;
    pdps?: number;
    edps?: number;
    dps_aug?: boolean;
    pdps_aug?: boolean;
    ar?: number;
    ev?: number;
    es?: number;
    ward?: number;
    ar_aug?: boolean;
    ev_aug?: boolean;
    es_aug?: boolean;
    ward_aug?: boolean;
  };
}

export interface NormalizePoe2Options {
  /** 注入已載入的 socketables 目錄（省略時使用全域已載入或內建 1.0 fallback） */
  socketables?: PoE2SocketablesArtifact;
  /** 注入匯率快照（傳入時同步計算補裝成本與落地總成本） */
  rates?: CurrencyRateSnapshot;
  /** 注入 `Metadata/Items/...` → 市集通貨代碼對照表 */
  currencyExchangeIds?: Readonly<Record<string, string>>;
  /** 該件物品的掛單標價（用於計算落地總成本） */
  listingPrice?: ListingPrice;
}

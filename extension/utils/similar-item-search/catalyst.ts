/**
 * PoE 1 飾品催化劑（ADR-0020 Decision 3、7）：戒指、項鍊、腰帶的催化劑品質只放大對應種類的詞綴（不含固定詞綴）。
 * - 推導草稿時，受影響詞綴的門檻以 0% 品質基準（顯示值 ÷ (1 + 品質)）計算，避免擋掉同階未上催化劑的物品。
 * - Craft Plan 對未上催化劑、未汙染的候選物品計入 20% 催化劑（含估算的催化劑成本）。
 * 優先依 `mods-tiers.json` 的官方詞綴標籤（`ImplicitTags`）判定；缺少標籤表或查無代碼時退回英文寫法近似判斷。
 */
import { resolveCompactTierTags, type ModsTiersArtifact } from '../affix-lexicon';
import type { PoeVersion } from '../trade-context';
import type { SourceLine } from './source-lines';
import { isRecord, statHashOf } from './guards';

export type CatalystFamily =
  | 'attack'
  | 'attribute'
  | 'caster'
  | 'critical'
  | 'defence'
  | 'elemental'
  | 'life-mana'
  | 'physical-chaos'
  | 'resistance'
  | 'speed'
  | 'prefix'
  | 'suffix';

export interface CatalystQuality {
  family: CatalystFamily;
  /** 品質（%） */
  quality: number;
}

/** 催化劑能補到的品質上限 */
export const CATALYST_MAX_QUALITY = 20;
/** 稀有物品每個催化劑 +1% 品質：從 0 補到 20% 估 20 個 */
export const CATALYSTS_PER_FULL_QUALITY = 20;

/** 物品屬性 `Quality (… Modifiers)` 的種類名稱 → 催化劑種類 */
const FAMILY_BY_LABEL: Readonly<Record<string, CatalystFamily>> = {
  Attack: 'attack',
  Attribute: 'attribute',
  Caster: 'caster',
  Critical: 'critical',
  Defence: 'defence',
  'Elemental Damage': 'elemental',
  'Life and Mana': 'life-mana',
  'Physical and Chaos Damage': 'physical-chaos',
  Resistance: 'resistance',
  Speed: 'speed',
  Prefix: 'prefix',
  Suffix: 'suffix',
};

/** 催化劑種類 → 官方市集通貨代碼 */
export const CATALYST_CURRENCY: Readonly<Record<CatalystFamily, string>> = {
  attack: 'abrasive-catalyst',
  attribute: 'intrinsic-catalyst',
  caster: 'imbued-catalyst',
  critical: 'unstable-catalyst',
  defence: 'tempering-catalyst',
  elemental: 'turbulent-catalyst',
  'life-mana': 'fertile-catalyst',
  'physical-chaos': 'noxious-catalyst',
  resistance: 'prismatic-catalyst',
  speed: 'accelerating-catalyst',
  prefix: 'sinistral-catalyst',
  suffix: 'dextral-catalyst',
};

/** 催化劑種類 → 官方 `ImplicitTags`（前綴 / 後綴催化劑另以詞綴位置判斷） */
const FAMILY_MOD_TAGS: Readonly<Partial<Record<CatalystFamily, readonly string[]>>> = {
  attack: ['attack'],
  attribute: ['attribute'],
  caster: ['caster'],
  critical: ['critical'],
  defence: ['defences'],
  elemental: ['elemental_damage'],
  'life-mana': ['life', 'mana'],
  'physical-chaos': ['physical_damage', 'chaos_damage'],
  resistance: ['resistance'],
  speed: ['speed'],
};

/** 依英文市集寫法判斷詞綴種類（缺少官方詞綴標籤時的備援；前綴 / 後綴催化劑另以詞綴位置判斷） */
const FAMILY_TEXT: Readonly<Partial<Record<CatalystFamily, RegExp>>> = {
  attack: /\bAttacks?\b|Accuracy/i,
  attribute: /Strength|Dexterity|Intelligence|Attributes/i,
  caster: /Spell|Cast Speed/i,
  critical: /Critical Strike/i,
  defence: /Armour|Evasion|Energy Shield|\bWard\b/i,
  elemental: /(Fire|Cold|Lightning|Elemental) Damage/i,
  'life-mana': /\bLife\b|\bMana\b/i,
  'physical-chaos': /(Physical|Chaos) Damage/i,
  resistance: /Resistance/i,
  speed: /Attack Speed|Cast Speed|Movement Speed/i,
};

/** 催化劑會放大的詞綴分類（固定詞綴、附魔不受影響） */
const CATALYST_CATEGORIES = new Set(['explicit', 'crafted', 'fractured']);
const JEWELLERY_MOD_TYPES_BY_CATEGORY: Readonly<Record<string, ReadonlySet<string>>> = {
  'accessory.ring': new Set(['ring', 'rings_minion', 'unset_ring']),
  'accessory.amulet': new Set(['amulet']),
  'accessory.belt': new Set(['belt']),
};
const JEWELLERY = new Set(Object.keys(JEWELLERY_MOD_TYPES_BY_CATEGORY));
const ALL_JEWELLERY_MOD_TYPES = new Set(
  Object.values(JEWELLERY_MOD_TYPES_BY_CATEGORY).flatMap((types) => [...types]),
);
const QUALITY_LABEL = /^Quality \((.+) Modifiers\)$/;

export type StatTagsLookup = (statHash: string) => ReadonlySet<string> | undefined;

/** 裝備類別集合是否包含飾品部位（非飾品不必建立催化劑標籤查詢表） */
export const hasJewelleryModType = (allowedTypes: ReadonlySet<string>): boolean => {
  for (const type of allowedTypes) {
    if (ALL_JEWELLERY_MOD_TYPES.has(type)) return true;
  }
  return false;
};

/**
 * 由 `mods-tiers.json` 建立 stat hash → 官方詞綴標籤查詢器（僅涵蓋前後綴）。
 * 單一詞綴優先於混合詞綴，避免混合詞綴（例如「火抗 + 火焰偷取生命」）污染單純抗性的標籤；
 * `artifact` 缺少 `tagTable` 時回傳 undefined，由呼叫端退回英文寫法判斷。
 */
export function createCatalystTagLookup(
  artifact: ModsTiersArtifact | null | undefined,
  allowedTypesOrCategory?: ReadonlySet<string> | string,
): StatTagsLookup | undefined {
  if (!artifact || !Array.isArray(artifact.tagTable) || artifact.tagTable.length === 0) {
    return undefined;
  }
  const allowedTypes =
    typeof allowedTypesOrCategory === 'string'
      ? (JEWELLERY_MOD_TYPES_BY_CATEGORY[allowedTypesOrCategory] ?? ALL_JEWELLERY_MOD_TYPES)
      : allowedTypesOrCategory && allowedTypesOrCategory.size > 0
        ? allowedTypesOrCategory
        : ALL_JEWELLERY_MOD_TYPES;

  const singleByHash = new Map<string, Set<string>>();
  const hybridByHash = new Map<string, Set<string>>();

  for (const tier of artifact.tiers) {
    if (tier.generation_type !== '1' && tier.generation_type !== '2') continue;
    const types = artifact.typeTable[tier.typeIdx];
    if (!Array.isArray(types) || !types.some((type) => allowedTypes.has(type))) continue;
    const statIds = tier.statIds ?? tier.ids ?? (tier.id ? [tier.id] : []);
    if (statIds.length === 0) continue;
    const target = statIds.length === 1 ? singleByHash : hybridByHash;
    const tags = resolveCompactTierTags(artifact, tier);
    for (const statId of statIds) {
      const hash = statHashOf(statId);
      let set = target.get(hash);
      if (!set) {
        set = new Set<string>();
        target.set(hash, set);
      }
      for (const tag of tags) set.add(tag);
    }
  }

  return (statHash: string) => singleByHash.get(statHash) ?? hybridByHash.get(statHash);
}

/** 只有 PoE 1 的戒指、項鍊、腰帶有催化劑 */
export const isCatalystJewellery = (version: PoeVersion, category: string): boolean =>
  version === 'poe1' && JEWELLERY.has(category);

/** 物品上的催化劑品質（`properties` 裡的 `Quality (Resistance Modifiers): +20%`）；沒有時回傳 undefined */
export function catalystOfItem(item: Record<string, unknown>): CatalystQuality | undefined {
  const properties = Array.isArray(item.properties) ? item.properties : [];
  for (const property of properties) {
    if (!isRecord(property) || typeof property.name !== 'string') continue;
    const label = QUALITY_LABEL.exec(property.name)?.[1];
    const family = label ? FAMILY_BY_LABEL[label] : undefined;
    if (!family) continue;
    const raw =
      Array.isArray(property.values) && Array.isArray(property.values[0])
        ? property.values[0][0]
        : undefined;
    const quality = typeof raw === 'string' ? Number(raw.replace(/[^\d.]/g, '')) : NaN;
    if (Number.isFinite(quality) && quality > 0) return { family, quality };
  }
  return undefined;
}

/** 這一行詞綴是否被這種催化劑放大 */
export function catalystAffects(
  family: CatalystFamily,
  line: SourceLine,
  englishStatText: (statId: string) => string | undefined,
  statTagsOf?: StatTagsLookup,
): boolean {
  if (!CATALYST_CATEGORIES.has(line.category) || line.valueless) return false;
  if (family === 'prefix' || family === 'suffix') return line.affix === family;
  const requiredTags = FAMILY_MOD_TAGS[family];
  if (requiredTags && statTagsOf) {
    const tags = statTagsOf(statHashOf(line.statId));
    if (tags) {
      return requiredTags.some((tag) => tags.has(tag));
    }
  }
  const statId = `explicit.${line.statId.slice(line.statId.indexOf('.') + 1)}`;
  const text = englishStatText(statId) ?? line.text;
  return FAMILY_TEXT[family]?.test(text) ?? false;
}

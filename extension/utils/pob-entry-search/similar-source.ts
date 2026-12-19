/**
 * PoB 購物清單的稀有裝備 → 找相似（ADR-0020）的 Source Item。
 * 找相似讀的是官方 `/fetch` 的物品 JSON，這裡只組出它用得到的欄位：稀有度、基底、
 * 圖示（推得市集類別）、各 `*Mods` 的結構化詞綴（描述＋市集代碼）與防禦數值。
 * PoB 沒有詞綴階級與武器 DPS，所以草稿不會有來源階級與武器屬性，其餘流程與市集物品相同。
 */
import type { EntryDefences, ShoppingEntryKind, ShoppingMod, ShoppingModKind } from './types';

/** 轉換需要的條目欄位子集（`ShoppingRow` 直接相容） */
export interface PobSimilarSourceEntry {
  kind: ShoppingEntryKind;
  rarity?: string;
  icon?: string;
  /** 市集基底名稱在 `searchBase.type` */
  searchBase: Record<string, unknown> | null;
  mods?: readonly ShoppingMod[];
  defences?: EntryDefences;
  corrupted?: true;
}

const RARE_FRAME_TYPE = 2;

const MOD_FIELD: Readonly<Record<ShoppingModKind, string>> = {
  implicit: 'implicitMods',
  enchant: 'enchantMods',
  explicit: 'explicitMods',
  crafted: 'craftedMods',
};

/** 代碼前綴就是詞綴型態（`fractured.stat_…` 放在 explicitMods 也要算破裂） */
const STAT_DOMAIN = /^([a-z]+)\.stat_\d+$/;

/**
 * 一行 PoB 詞綴 → 官方結構化詞綴。負向數值（`reduced`、`less` 的文字沒有負號）
 * 以 PoB 比對出的數值當唯一一個負的 magnitude：找相似據此把門檻當上限，
 * 也只會把描述裡等於這個數值的數字當成詞綴數值（句中寫死的 `per 10 Strength` 不算）。
 */
function toTradeMod(mod: ShoppingMod): Record<string, unknown> | undefined {
  const stat = mod.stat;
  if (!stat || stat.option !== undefined) return undefined;
  const domain = STAT_DOMAIN.exec(stat.id)?.[1];
  if (!domain) return undefined;
  const text = mod.text.trim();
  if (!text) return undefined;
  const negative = stat.value !== undefined && stat.value < 0;
  const magnitudes = negative ? [{ min: stat.value, max: stat.value }] : [];
  return {
    description: text,
    hash: `stat.${stat.id}`,
    domain,
    ...(magnitudes.length > 0 ? { mods: [{ magnitudes }] } : {}),
  };
}

/** 不是稀有裝備、沒有市集基底或圖示時回傳 undefined */
export function similarSourceOfPobEntry(
  entry: PobSimilarSourceEntry,
): Record<string, unknown> | undefined {
  if (entry.kind !== 'equipment' || entry.rarity !== 'RARE' || !entry.icon) return undefined;
  const baseType = entry.searchBase?.type;
  if (typeof baseType !== 'string' || !baseType) return undefined;
  const fields: Record<string, Record<string, unknown>[]> = {};
  for (const mod of entry.mods ?? []) {
    const tradeMod = toTradeMod(mod);
    if (!tradeMod) continue;
    const field = MOD_FIELD[mod.kind];
    fields[field] = [...(fields[field] ?? []), tradeMod];
  }
  return {
    rarity: 'Rare',
    frameType: RARE_FRAME_TYPE,
    identified: true,
    name: '',
    baseType,
    typeLine: baseType,
    icon: entry.icon,
    ...(entry.corrupted ? { corrupted: true } : {}),
    ...(entry.defences ? { extended: { ...entry.defences.values } } : {}),
    ...fields,
  };
}

/**
 * 讀出 Source Item 上每一行詞綴的分類、stat 代碼、數值與階級。
 * 文字與 stat 代碼沿用共用的 `trade-item-mods`；階級讀自結構化詞綴的 `mods[]`。
 * 正負號：描述裡數字前明確的 `-`（`-2 to Level of all Skill Gems`），或 `mods[].magnitudes` 全為負
 * （`29% reduced Duration`）。實際值不一定落在詞綴階級的範圍內（例如 magnitudes 為 +1、描述為 -2），
 * 所以描述的負號優先。
 */
import {
  normalizeStatHash,
  parseModTierCode,
  readTradeItemModLines,
  resolveEntryCategory,
  TRADE_ITEM_MOD_FIELDS,
  unwrapItemMarkup,
} from '../trade-item-mods';
import { isRecord } from './guards';
import type { CraftAffix } from './types';

const MAX_LINE_LENGTH = 300;
/** 第 1 組是可能的負號；只有在行首或空白、括號後才算負號，`7-14` 的 `-` 是範圍 */
const SIGNED_NUMBER = /(-?)(\d+(?:\.\d+)?)/g;
/** 沒有數字的詞綴（`Cannot be Frozen`）以 1 計，搜尋時只要求存在 */
const VALUELESS = 1;

export interface SourceLine {
  /** 實際分類：`explicit`、`fractured`、`crafted`、`desecrated`、`implicit`、`enchant`… */
  category: string;
  text: string;
  /** 不含 `stat.` 前綴，例如 `fractured.stat_1509134228` */
  statId: string;
  value: number;
  valueless?: boolean;
  tier?: number;
  /** 詞綴位置（讀自 `mods[].tier` 的 `P` / `S`）；讀不到時省略 */
  affix?: CraftAffix;
}

interface MagnitudeRange {
  lo: number;
  hi: number;
}

interface ParsedNumber {
  /** 絕對值 */
  value: number;
  /** 描述裡數字前有明確的負號 */
  negative: boolean;
}

function numbersOf(text: string): ParsedNumber[] {
  return [...text.matchAll(SIGNED_NUMBER)].flatMap((match) => {
    const value = Number(match[2]);
    if (!Number.isFinite(value)) return [];
    const before = match.index > 0 ? text[match.index - 1] : '';
    const negative = match[1] === '-' && (before === '' || /[\s(]/.test(before));
    return [{ value, negative }];
  });
}

/** 彙整各 mod 同位置的 `magnitudes` 絕對值區間（多條同 stat 詞綴相加），用來避開詞綴裡的固定常數 */
function magnitudeSlotsOf(mods: readonly unknown[]): MagnitudeRange[] {
  const slots: MagnitudeRange[] = [];
  for (const entry of mods) {
    if (!isRecord(entry) || !Array.isArray(entry.magnitudes)) continue;
    entry.magnitudes.forEach((range, index) => {
      if (!isRecord(range)) return;
      const min = Math.abs(Number(range.min));
      const max = Math.abs(Number(range.max));
      if (!Number.isFinite(min) || !Number.isFinite(max)) return;
      const lo = Math.min(min, max);
      const hi = Math.max(min, max);
      const prev = slots[index];
      slots[index] = prev ? { lo: prev.lo + lo, hi: prev.hi + hi } : { lo, hi };
    });
  }
  return slots;
}

/** 當文字中的數字多於實際浮動欄位數（例如 `per 10 Intelligence`、`within 6 metres`）時，挑出落在數值區間的數字 */
function pickRolledNumbers(
  numbers: readonly ParsedNumber[],
  slots: readonly MagnitudeRange[],
): ParsedNumber[] {
  if (slots.length === 0 || numbers.length <= slots.length) return [...numbers];
  const remaining = [...numbers];
  const picked: ParsedNumber[] = [];
  for (const slot of slots) {
    const matchIndex = remaining.findIndex(
      (candidate) => candidate.value >= slot.lo && candidate.value <= slot.hi,
    );
    if (matchIndex < 0) return numbers.slice(0, slots.length);
    picked.push(remaining[matchIndex]);
    remaining.splice(matchIndex, 1);
  }
  return picked;
}

/** 一行裡浮動數字的平均（`Adds 7 to 14` → 10.5，取絕對值）；無數字時標記 valueless */
function parseValueOf(
  text: string,
  mods: readonly unknown[] = [],
): { value: number; valueless: boolean; negative: boolean } {
  const numbers = numbersOf(text);
  if (numbers.length === 0) return { value: VALUELESS, valueless: true, negative: false };
  const rolled = pickRolledNumbers(numbers, magnitudeSlotsOf(mods));
  return {
    value: rolled.reduce((sum, number) => sum + number.value, 0) / rolled.length,
    valueless: false,
    negative: rolled.some((number) => number.negative),
  };
}

/** 描述文字寫成 reduced／less 時只有絕對值；數值範圍全為負時代表負向詞綴 */
function isNegative(mods: readonly unknown[]): boolean {
  const bounds = mods
    .flatMap((entry) =>
      isRecord(entry) && Array.isArray(entry.magnitudes) ? entry.magnitudes : [],
    )
    .flatMap((range) => (isRecord(range) ? [Number(range.min), Number(range.max)] : []))
    .filter(Number.isFinite);
  return (
    bounds.length > 0 && bounds.every((bound) => bound <= 0) && bounds.some((bound) => bound < 0)
  );
}

function affixOf(mods: readonly unknown[]): CraftAffix | undefined {
  for (const entry of mods) {
    const code = parseModTierCode(
      isRecord(entry) && typeof entry.tier === 'string' ? entry.tier : undefined,
    );
    if (code) return code.affixKind;
  }
  return undefined;
}

function bestTier(mods: readonly unknown[]): number | undefined {
  const tiers = mods
    .map((entry) => (isRecord(entry) && typeof entry.tier === 'string' ? entry.tier : undefined))
    .map((tier) => parseModTierCode(tier)?.tierNumber)
    .filter((tier): tier is number => tier !== undefined);
  return tiers.length > 0 ? Math.min(...tiers) : undefined;
}

function readStructuredLine(
  entry: Record<string, unknown>,
  fieldCategory: string,
): SourceLine | undefined {
  const raw = typeof entry.description === 'string' ? entry.description : '';
  const statId = typeof entry.hash === 'string' ? normalizeStatHash(entry.hash) : '';
  if (!raw || raw.length > MAX_LINE_LENGTH || !statId) return undefined;
  const text = unwrapItemMarkup(raw).trim();
  if (!text) return undefined;
  const mods = Array.isArray(entry.mods) ? entry.mods : [];
  const parsed = parseValueOf(text, mods);
  const tier = bestTier(mods);
  const affix = affixOf(mods);
  return {
    category: resolveEntryCategory(entry, fieldCategory),
    text,
    statId,
    value:
      !parsed.valueless && (parsed.negative || isNegative(mods)) ? -parsed.value : parsed.value,
    ...(parsed.valueless ? { valueless: true } : {}),
    ...(tier !== undefined ? { tier } : {}),
    ...(affix ? { affix } : {}),
  };
}

/** 物品詞綴是官方結構化格式（`ItemMod` 物件）；舊版字串格式為 false */
export const hasStructuredMods = (item: Record<string, unknown>): boolean =>
  TRADE_ITEM_MOD_FIELDS.some(([field]) => {
    const list = item[field];
    return Array.isArray(list) && list.some(isRecord);
  });

/** 舊版字串格式：沒有階級與 magnitudes，正負號只看描述 */
function readLegacyLines(item: Record<string, unknown>): SourceLine[] {
  return readTradeItemModLines(item, { maxLineLength: MAX_LINE_LENGTH }).flatMap((line) => {
    if (!line.statId) return [];
    const parsed = parseValueOf(line.text);
    return [
      {
        category: line.category,
        text: line.text,
        statId: line.statId,
        value: parsed.negative ? -parsed.value : parsed.value,
        ...(parsed.valueless ? { valueless: true } : {}),
      },
    ];
  });
}

export function readSourceLines(item: Record<string, unknown>): SourceLine[] {
  if (!hasStructuredMods(item)) return readLegacyLines(item);
  return TRADE_ITEM_MOD_FIELDS.flatMap(([field, fieldCategory]) => {
    const list = item[field];
    if (!Array.isArray(list)) return [];
    return list.flatMap((entry) => {
      const line = isRecord(entry) ? readStructuredLine(entry, fieldCategory) : undefined;
      return line ? [line] : [];
    });
  });
}

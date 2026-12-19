/**
 * 依 `mods-tiers.json` 詞綴階級池算出草稿每條詞綴的「階級表」：同裝備類別一般池（`normal` affinity）
 * 由高到低的每一階數值範圍，並標出 Source Item 落在哪一階。面板的階級選單用它把門檻設成某一階的下限，
 * 避免純百分比容忍度過度放寬或無感。
 */
import type { CompactModTier, ModsTiersArtifact } from '../affix-lexicon';
import type { DraftStat, SimilarSearchDraft } from './types';

/** 一般隨機詞綴（前綴 1／後綴 2），排除基底、腐化、地圖等特殊池 */
const REGULAR_GENERATION_TYPES = new Set(['1', '2']);

interface TierRange {
  lo: number;
  hi: number;
}

const roundHalf = (value: number): number => Math.round(value * 10) / 10;

function singleParamAbsRange(
  param: number | [number, number] | undefined,
): { absLo: number; absHi: number } | undefined {
  if (param === undefined) return undefined;
  const rawMin = typeof param === 'number' ? param : param[0];
  const rawMax = typeof param === 'number' ? param : param.length > 1 ? param[1] : param[0];
  if (!Number.isFinite(rawMin) || !Number.isFinite(rawMax)) return undefined;
  const absLo = Math.min(Math.abs(rawMin), Math.abs(rawMax));
  const absHi = Math.max(Math.abs(rawMin), Math.abs(rawMax));
  return absHi > 0 ? { absLo, absHi } : undefined;
}

function paramRangeOf(
  tier: CompactModTier,
  slotIndex: number,
  pure: boolean,
  negative: boolean,
): TierRange | undefined {
  if (pure) {
    // 單一 stat 詞綴：過濾 dummy 0（如 LocalIncreasedPhysicalDamagePercent 的 [min-max, 0]），
    // 若剩餘 2 個非零參數（如 Adds X to Y Damage）則與 source-lines.ts 一致取平均
    const nonZero = tier.params
      .map((param) => singleParamAbsRange(param))
      .filter((entry): entry is { absLo: number; absHi: number } => entry !== undefined);
    if (nonZero.length === 0) return undefined;
    const absLo =
      nonZero.length === 1
        ? nonZero[0].absLo
        : roundHalf(nonZero.reduce((sum, entry) => sum + entry.absLo, 0) / nonZero.length);
    const absHi =
      nonZero.length === 1
        ? nonZero[0].absHi
        : roundHalf(nonZero.reduce((sum, entry) => sum + entry.absHi, 0) / nonZero.length);
    return negative ? { lo: -absHi, hi: -absLo } : { lo: absLo, hi: absHi };
  }
  const single = singleParamAbsRange(tier.params[slotIndex]);
  if (!single) return undefined;
  return negative
    ? { lo: -single.absHi, hi: -single.absLo }
    : { lo: single.absLo, hi: single.absHi };
}

function matchStatSlot(
  tier: CompactModTier,
  statKey: string,
): { slot: number; pure: boolean } | null {
  if (tier.id === statKey) return { slot: 0, pure: true };
  const list = tier.statIds ?? tier.ids;
  if (!list || list.length === 0) return null;
  const idx = list.indexOf(statKey);
  if (idx < 0) return null;
  if (list.length === 1) return { slot: 0, pure: true };
  // 複合詞綴僅在 params 數與 stat 數一致時才採信槽位對應，避免讀到錯位欄位或 dummy 0
  if (tier.params.length !== list.length) return null;
  return { slot: idx, pure: false };
}

function isNormalAffinity(tier: CompactModTier): boolean {
  return !Array.isArray(tier.affinities) || tier.affinities.length === 0
    ? true
    : tier.affinities.includes('normal');
}

function tierMatchesAllowedTypes(
  artifact: ModsTiersArtifact,
  tier: CompactModTier,
  allowedTypes: ReadonlySet<string>,
): boolean {
  const types = artifact.typeTable[tier.typeIdx];
  if (!Array.isArray(types)) return false;
  return types.some((typeKey) => allowedTypes.has(typeKey));
}

/** 階級表的一階：`lo`／`hi` 帶正負號（負數詞綴越低越好），`floor` 是選這一階時套用的門檻 */
export interface TierLadderStep {
  /** 1 = 最高階 */
  tier: number;
  lo: number;
  hi: number;
  /** 正數詞綴是下限 `lo`、負數詞綴是上限 `hi` */
  floor: number;
}

export interface TierLadder {
  steps: readonly TierLadderStep[];
  /** Source Item 數值落在哪一階；高於表內所有階級（精華、勢力等）時省略 */
  sourceTier?: number;
}

/** 依幅度由大到小排序，同下限保留最大上限 */
function ladderOf(ranges: readonly TierRange[], statValue: number): TierLadder | undefined {
  const negative = statValue < 0;
  const floorMagOf = (range: TierRange) => (negative ? Math.abs(range.hi) : Math.abs(range.lo));
  const ceilMagOf = (range: TierRange) => (negative ? Math.abs(range.lo) : Math.abs(range.hi));
  const byFloor = new Map<number, TierRange>();
  for (const range of ranges) {
    const previous = byFloor.get(floorMagOf(range));
    if (!previous || ceilMagOf(range) > ceilMagOf(previous)) byFloor.set(floorMagOf(range), range);
  }
  const ordered = [...byFloor.entries()]
    .sort((left, right) => right[0] - left[0])
    .map(([, range]) => range);
  if (ordered.length === 0) return undefined;
  const steps = ordered.map((range, index) => ({
    tier: index + 1,
    lo: range.lo,
    hi: range.hi,
    floor: negative ? range.hi : range.lo,
  }));
  // 能擲出來源數值的最低階（最末尾滿足上限 >= 來源幅度的階級）
  const magnitude = Math.abs(statValue);
  let sourceIndex = -1;
  ordered.forEach((range, index) => {
    if (ceilMagOf(range) >= magnitude) sourceIndex = index;
  });
  return sourceIndex >= 0 ? { steps, sourceTier: sourceIndex + 1 } : { steps };
}

/** 門檻落在哪一階（以下限判斷：門檻 >= 該階下限的最高階）；不在表內時回傳 undefined */
export function tierOfThreshold(
  ladder: TierLadder,
  threshold: number | undefined,
): number | undefined {
  if (threshold === undefined) return undefined;
  const magnitude = Math.abs(threshold);
  return ladder.steps.find((step) => magnitude >= Math.abs(step.floor))?.tier;
}

interface StatSlotRef {
  tier: CompactModTier;
  slot: number;
  pure: boolean;
}

/** 依 stat 代碼與數值查階級表；查不到時回傳 undefined */
export type StatTierLookup = (statKey: string, value: number) => TierLadder | undefined;

const NO_TIER_LOOKUP: StatTierLookup = () => undefined;

function statKeysOf(tier: CompactModTier): string[] {
  const keys = new Set<string>();
  if (tier.id) keys.add(tier.id);
  for (const key of tier.statIds ?? tier.ids ?? []) if (key) keys.add(key);
  return [...keys];
}

/**
 * 預先把裝備類別一般池的詞綴依 stat 代碼建索引，之後每條詞綴只查自己的槽位。
 * - 只處理一般隨機詞綴（前綴／後綴）；`allowedTypes` 為空時拒絕比對，避免混入其他裝備類別。
 * - 只取一般池（`normal` affinity），排除精華、勢力、隱匿等特殊池污染。
 * - 優先使用單一詞綴池（pure），找不到才退回槽位數完全對齊的複合詞綴。
 */
export function createStatTierLookup(
  artifact: ModsTiersArtifact | null | undefined,
  allowedTypes: ReadonlySet<string>,
): StatTierLookup {
  if (
    !artifact ||
    !Array.isArray(artifact.tiers) ||
    artifact.tiers.length === 0 ||
    allowedTypes.size === 0
  ) {
    return NO_TIER_LOOKUP;
  }
  const pureRefs = new Map<string, StatSlotRef[]>();
  const hybridRefs = new Map<string, StatSlotRef[]>();
  for (const tier of artifact.tiers) {
    if (!REGULAR_GENERATION_TYPES.has(tier.generation_type)) continue;
    if (!isNormalAffinity(tier)) continue;
    if (!tierMatchesAllowedTypes(artifact, tier, allowedTypes)) continue;
    for (const statKey of statKeysOf(tier)) {
      const matched = matchStatSlot(tier, statKey);
      if (!matched) continue;
      const bucket = matched.pure ? pureRefs : hybridRefs;
      bucket.set(statKey, [...(bucket.get(statKey) ?? []), { tier, ...matched }]);
    }
  }
  const rangesOf = (refs: readonly StatSlotRef[] | undefined, negative: boolean) =>
    (refs ?? []).flatMap(({ tier, slot, pure }) => {
      const range = paramRangeOf(tier, slot, pure, negative);
      return range ? [range] : [];
    });
  return (statKey, value) => {
    if (!Number.isFinite(value) || value === 0) return undefined;
    const negative = value < 0;
    const pure = rangesOf(pureRefs.get(statKey), negative);
    const pool = pure.length > 0 ? pure : rangesOf(hybridRefs.get(statKey), negative);
    return pool.length > 0 ? ladderOf(pool, value) : undefined;
  };
}

/** 計算草稿內每條適用詞綴（有數值的非 pseudo 詞綴）的階級表 */
export function computeTierLadders(
  draft: SimilarSearchDraft,
  artifact: ModsTiersArtifact | null | undefined,
  allowedTypes: ReadonlySet<string>,
): Record<string, TierLadder> {
  const candidates = draft.stats.filter(
    (stat) => !stat.pseudo && !stat.valueless && stat.value !== 0,
  );
  if (candidates.length === 0) return {};
  const lookup = createStatTierLookup(artifact, allowedTypes);
  return Object.fromEntries(
    candidates.flatMap((stat) => {
      const ladder = lookup(stat.key, stat.value);
      return ladder ? [[stat.key, ladder] as const] : [];
    }),
  );
}

/** 放寬搜尋時，每條參考詞綴的下限最多往下放幾階 */
export const RELAX_TIER_STEPS = 2;

/** 詞綴在階級表上的位置：優先用 Source Item 的實際階級，否則以數值落在哪一階推算 */
function tierIndexOf(ladder: TierLadder, value: number): number {
  const tier = ladder.sourceTier ?? tierOfThreshold(ladder, value);
  return tier === undefined ? -1 : ladder.steps.findIndex((step) => step.tier === tier);
}

/**
 * 放寬搜尋（`count` 群組）每條參考詞綴的軟下限：來源所在階往下 `RELAX_TIER_STEPS` 階的下限。
 * 查詢會與原值 70% 取較嚴者：階距窄的詞綴（生命 T1 → T3）收得比 70% 緊，
 * 階距寬的（生命回復往下兩階只剩一半）仍守住 70%。
 * 沒有階級表（pseudo 總和、催化劑飾品、沒有數值的詞綴）的詞綴不在結果裡，只用預設百分比。
 */
export function relaxedSoftFloors(
  draft: SimilarSearchDraft,
  ladders: Readonly<Record<string, TierLadder>>,
): Record<string, number> {
  const floors: Record<string, number> = {};
  for (const stat of draft.stats) {
    if (stat.role !== 'reference' || stat.valueless || stat.baselineValue !== undefined) continue;
    const ladder = ladders[stat.key];
    if (!ladder || ladder.steps.length === 0) continue;
    const index = tierIndexOf(ladder, stat.value);
    if (index < 0) continue;
    const step = ladder.steps[Math.min(index + RELAX_TIER_STEPS, ladder.steps.length - 1)];
    floors[stat.key] = step.floor;
  }
  return floors;
}

/**
 * 來源物品完全沒有詞綴階級時（PoB 購物清單的裝備），以階級表推算每條詞綴的階級，
 * 並比照市集物品的預設：第 `referenceTierLimit` 階以下的隨機詞綴不帶入（工藝詞綴照常）。
 * 已有任何階級資料的草稿原樣回傳。
 */
export function withLadderTiers(
  draft: SimilarSearchDraft,
  ladders: Readonly<Record<string, TierLadder>>,
  referenceTierLimit: number,
): SimilarSearchDraft {
  if (draft.stats.some((stat) => stat.tier !== undefined)) return draft;
  let changed = false;
  const stats = draft.stats.map((stat): DraftStat => {
    const ladder = ladders[stat.key];
    if (!ladder || stat.valueless) return stat;
    const index = tierIndexOf(ladder, stat.value);
    if (index < 0) return stat;
    changed = true;
    const tier = ladder.steps[index].tier;
    const demote = stat.role === 'reference' && !stat.crafted && tier > referenceTierLimit;
    return { ...stat, tier, ...(demote ? { role: 'ignored' as const } : {}) };
  });
  return changed ? { ...draft, stats } : draft;
}

/**
 * Similarity（相似度，ADR-0020 Decision 7）：在 PoeXD 本地計算，不用官方加權總和。
 * - 每個參考 stat 依 Tier 權重加權、啟用的屬性權重為 1，各取 `min(實際 / 目標, 1)`（超過目標不加分、缺少就扣分）。
 * - 來源物品最高階（T1／T2）的核心詞綴若未達標，額外施加平方懲罰 `0.35 × w × (1 - r)²`，
 *   避免缺關鍵詞卻靠其他詞拉高分數；接近目標（如 80%）時平方項極小，不誤傷堪用裝。
 * - 武器比較的 DPS／單次傷害是主要指標：權重 `WEAPON_DAMAGE_WEIGHT`，未達標時同樣施加平方懲罰；
 *   局部增傷、平加傷害與攻速在草稿裡預設不帶入（已反映在 DPS 裡），不會重複計分。
 * - 必要 stat 每筆結果都符合，不計入。
 */
import type { CraftPlan } from './craft-types';
import type { CurrencyConverter } from './currency';
import { craftCostIn, craftTieRank } from './effective-cost';
import { deriveArmourProperties, deriveWeaponProperties } from './properties';
import { deriveDraftStats } from './stats';
import { WEAPON_MODES, type DraftProperty, type DraftStat, type SimilarSearchDraft } from './types';
import { anchorTierOf, tierWeightOf } from './weights';
import { isRecord } from './guards';

/**
 * 達到原物品數值、達到門檻（容忍度）、本身沒達到但套用 Craft Plan 後達到（PoE 1）、沒達到
 */
export type SimilarityMark = 'met' | 'within' | 'craftable' | 'missing';

/** Craft Plan 加工後的虛擬數值：覆寫對應參考 stat 鍵或屬性代碼的實際值 */
export interface SimilarityProjection {
  stats?: Readonly<Record<string, number>>;
  properties?: Readonly<Record<string, number>>;
  /** 加工前的數值；省略的鍵以物品本身的數值為準 */
  baseline?: {
    stats?: Readonly<Record<string, number>>;
    properties?: Readonly<Record<string, number>>;
  };
}

export interface SimilarityScore {
  similarity: number;
  /** 全部參考條件皆達原數值（100%）時的平均超出倍率（例如 0.35 表示整體高出 35%）；有任何條件未達標時為 0 */
  excess: number;
  /** 參考 stat 的鍵或屬性代碼 → 標記 */
  marks: Record<string, SimilarityMark>;
  actuals: Record<string, number>;
}

export interface SimilarityOptions {
  englishStatText: (statId: string) => string | undefined;
  /** 以加工後的數值計分；本身未達門檻、加工後達到的條件標記為 `craftable` */
  projection?: SimilarityProjection;
}

export interface ScoredResult<T> {
  id: string;
  entry: T;
  similarity: number;
  excess: number;
  marks: Record<string, SimilarityMark>;
  /** PoE 1 候選物品採用的 Craft Plan；直接可用（不需加工）時省略 */
  craftPlan?: CraftPlan;
}

/** 依相似度彙整批次的排序方式：純相似度、綜合性價比（相似度＋價格）、純價格（低到高） */
export const SIMILAR_SORT_MODES = ['similarity', 'value', 'price'] as const;
export type SimilarSortMode = (typeof SIMILAR_SORT_MODES)[number];

/**
 * 性價比的價格懲罰：以批次內 `[最低價, 最高價]` 的對數跨度正規化，最高扣 `VALUE_PRICE_WEIGHT`。
 * 跨度不足 `MIN_VALUE_LOG_SPAN`（兩個數量級）時以它為分母，等於每差 10 倍扣 0.1，避免價差很小時被放大。
 */
const VALUE_PRICE_WEIGHT = 0.2;
const MIN_VALUE_LOG_SPAN = 2;
/** 來源物品最高階核心詞（T1／T2）未達標時的平方懲罰係數 */
const ANCHOR_PENALTY = 0.35;
/** 裝備基礎屬性（護甲／閃避／護盾、攻速、暴擊）在相似度裡的基礎權重 */
const PROPERTY_WEIGHT = 1;
/**
 * 武器比較用的 DPS／物理 DPS／元素 DPS／單次傷害：買武器主要看傷害，權重約等於三條 T1 詞綴，
 * 讓傷害差很多的武器不會靠命中、能力值這類次要詞綴拉高分數
 */
const WEAPON_DAMAGE_WEIGHT = 3;
const WEAPON_DAMAGE_PROPERTIES: ReadonlySet<string> = new Set(WEAPON_MODES);

interface Target {
  key: string;
  value: number;
  threshold?: number;
  weight: number;
  anchor: boolean;
}

function rawRatioOf(actual: number, target: number): number {
  if (target === 0) return 1;
  return Math.max(0, actual / target);
}

function ratioOf(actual: number, target: number): number {
  return Math.min(rawRatioOf(actual, target), 1);
}

function markOf(actual: number, target: Target): SimilarityMark {
  if (ratioOf(actual, target.value) >= 1) return 'met';
  const threshold = target.threshold;
  if (threshold !== undefined && threshold !== 0 && actual / threshold >= 1) return 'within';
  return 'missing';
}

function statActuals(
  draft: SimilarSearchDraft,
  item: Record<string, unknown>,
  options: SimilarityOptions,
) {
  const stats = deriveDraftStats(item, {
    version: draft.version,
    tolerance: draft.tolerance,
    englishStatText: options.englishStatText,
  });
  return new Map(stats.map((stat) => [stat.key, stat.value]));
}

function propertyActuals(draft: SimilarSearchDraft, item: Record<string, unknown>) {
  const properties = draft.weaponMode
    ? deriveWeaponProperties(item, draft.tolerance).properties
    : deriveArmourProperties(item, draft.tolerance);
  return new Map(properties.map((property) => [property.id as string, property.value]));
}

/** 候選物品本身（加工前）的草稿 stat 鍵與屬性實際值 */
export function candidateActuals(
  draft: SimilarSearchDraft,
  item: unknown,
  options: Pick<SimilarityOptions, 'englishStatText'>,
): { stats: Map<string, number>; properties: Map<string, number> } {
  const source = isRecord(item) ? item : {};
  return {
    stats: statActuals(draft, source, options),
    properties: propertyActuals(draft, source),
  };
}

/**
 * 比較目標：來源數值，或使用者把門檻調得比來源更嚴時的門檻（等於在找升級），
 * 否則數值只有門檻三分之一的物品也會因為「跟來源一樣」拿到 100%。
 */
function targetValueOf(entry: DraftStat | DraftProperty): number {
  const threshold = entry.threshold;
  if (threshold === undefined) return entry.value;
  return entry.value < 0 ? Math.min(entry.value, threshold) : Math.max(entry.value, threshold);
}

const toTarget = (
  entry: DraftStat | DraftProperty,
  key: string,
  weight: number,
  anchor: boolean,
): Target => ({
  key,
  value: targetValueOf(entry),
  ...(entry.threshold !== undefined ? { threshold: entry.threshold } : {}),
  weight,
  anchor,
});

export function scoreSimilarity(
  draft: SimilarSearchDraft,
  item: unknown,
  options: SimilarityOptions,
): SimilarityScore {
  const { stats, properties } = candidateActuals(draft, item, options);
  const projected = options.projection;
  /** 加工前的實際值（只有被 Craft Plan 改動的鍵），用來判斷 `craftable` */
  const rawByKey = new Map<string, number>();
  for (const [key, value] of Object.entries(projected?.stats ?? {})) {
    rawByKey.set(key, projected?.baseline?.stats?.[key] ?? stats.get(key) ?? 0);
    stats.set(key, value);
  }
  for (const [key, value] of Object.entries(projected?.properties ?? {})) {
    rawByKey.set(key, projected?.baseline?.properties?.[key] ?? properties.get(key) ?? 0);
    properties.set(key, value);
  }
  const anchorTier = anchorTierOf(draft.stats);
  const targets: [Target, number][] = [
    ...draft.stats
      .filter((stat) => stat.role === 'reference')
      .map((stat): [Target, number] => [
        toTarget(
          stat,
          stat.key,
          tierWeightOf(stat.tier),
          anchorTier !== undefined && stat.tier === anchorTier,
        ),
        stats.get(stat.key) ?? 0,
      ]),
    ...draft.properties
      .filter((property) => property.enabled)
      .map((property): [Target, number] => {
        const damage = WEAPON_DAMAGE_PROPERTIES.has(property.id);
        return [
          toTarget(property, property.id, damage ? WEAPON_DAMAGE_WEIGHT : PROPERTY_WEIGHT, damage),
          properties.get(property.id) ?? 0,
        ];
      }),
  ];
  if (targets.length === 0) return { similarity: 1, excess: 0, marks: {}, actuals: {} };
  const rawRatios = targets.map(([target, actual]) => rawRatioOf(actual, target.value));
  const cappedRatios = rawRatios.map((ratio) => Math.min(ratio, 1));
  const totalWeight = targets.reduce((sum, [target]) => sum + target.weight, 0);
  const weightedSum = targets.reduce(
    (sum, [target], index) => sum + target.weight * cappedRatios[index],
    0,
  );
  const penaltySum = targets.reduce((sum, [target], index) => {
    if (!target.anchor) return sum;
    const deficit = 1 - cappedRatios[index];
    return sum + ANCHOR_PENALTY * target.weight * deficit * deficit;
  }, 0);
  const allMet = rawRatios.every((ratio) => ratio >= 1);
  const excess =
    allMet && totalWeight > 0
      ? Math.max(
          0,
          targets.reduce((sum, [target], index) => sum + target.weight * rawRatios[index], 0) /
            totalWeight -
            1,
        )
      : 0;
  return {
    similarity: totalWeight > 0 ? Math.max(0, (weightedSum - penaltySum) / totalWeight) : 1,
    excess,
    marks: Object.fromEntries(
      targets.map(([target, actual]) => {
        const mark = markOf(actual, target);
        const raw = rawByKey.get(target.key);
        const craftable =
          raw !== undefined && mark !== 'missing' && markOf(raw, target) === 'missing';
        return [target.key, craftable ? 'craftable' : mark];
      }),
    ),
    actuals: Object.fromEntries(targets.map(([target, actual]) => [target.key, actual])),
  };
}

const validPrice = (price: number | undefined): number | undefined =>
  price !== undefined && Number.isFinite(price) && price > 0 ? price : undefined;

/** 浮點誤差內視為同分，交給後面的決勝規則 */
const RANK_EPSILON = 1e-9;
const rankDiff = (left: number, right: number): number =>
  Math.abs(right - left) > RANK_EPSILON ? right - left : 0;

/**
 * 每筆的價格懲罰（0..VALUE_PRICE_WEIGHT）：帶價者依批次相對的對數價格，
 * 沒有標價者給最重的懲罰，所以同 Similarity 時永遠排在帶價者後面。
 */
function valuePenalties(prices: readonly (number | undefined)[]): number[] {
  const logs = prices.flatMap((price) => (price !== undefined ? [Math.log10(price)] : []));
  if (logs.length === 0) return prices.map(() => 0);
  const logMin = Math.min(...logs);
  const span = Math.max(Math.max(...logs) - logMin, MIN_VALUE_LOG_SPAN);
  return prices.map((price) =>
    price === undefined
      ? VALUE_PRICE_WEIGHT
      : (VALUE_PRICE_WEIGHT * (Math.log10(price) - logMin)) / span,
  );
}

/**
 * 依指定排序方式排列 `/fetch` 結果（`{ id, item }`），同分時維持原本順序：
 * - `similarity`：純依 Similarity 由高到低
 * - `value`：依 Similarity − 批次相對對數價格懲罰由高到低；沒有標價者懲罰最重，同分時帶價者優先
 * - `price`：依價格由低到高，無標價或無法換算者排最後；同價再依 Similarity 由高到低
 * 價格可以是任何一致的通貨（`priceOf`；舊名 `priceInDivine`）。未指定 `sortMode` 時，有價格則視為 `value`，否則為 `similarity`。
 * `evaluate` 可換掉預設的 Similarity 計算（執行流程傳入已由 CandidateEvaluator 算好的分數）。
 */
/**
 * 相似度的顯示百分比：無條件捨去，100% 只留給每個目標都達到的物品。
 * 四捨五入會讓「生命 130／131」這種差一點的物品也顯示 100%。
 */
export function similarityPercent(similarity: number): number {
  if (!Number.isFinite(similarity) || similarity <= 0) return 0;
  return similarity >= 1 ? 100 : Math.min(99, Math.floor(similarity * 100));
}

export function orderBySimilarity<T extends { id: string; item?: unknown }>(
  draft: SimilarSearchDraft,
  entries: readonly T[],
  options: SimilarityOptions & {
    sortMode?: SimilarSortMode;
    priceOf?: (entry: T) => number | undefined;
    priceInDivine?: (entry: T) => number | undefined;
    /** Craft Plan 成本換算到 `priceOf` 同一條價格軸（Effective Cost）；省略時加工成本視為換算不了 */
    convertCost?: CurrencyConverter;
    evaluate?: (
      entry: T,
    ) => Pick<SimilarityScore, 'similarity' | 'excess' | 'marks'> & { craftPlan?: CraftPlan };
  },
): ScoredResult<T>[] {
  const priceOf = options.priceOf ?? options.priceInDivine;
  const mode: SimilarSortMode = options.sortMode ?? (priceOf ? 'value' : 'similarity');
  const isUpgrade = draft.goal === 'upgrade';
  const compareExcess = (left: { excess: number }, right: { excess: number }) =>
    isUpgrade ? right.excess - left.excess : left.excess - right.excess;
  const scoredEntries = entries.map((entry) => {
    const { similarity, excess, marks, craftPlan } = options.evaluate
      ? options.evaluate(entry)
      : { ...scoreSimilarity(draft, entry.item, options), craftPlan: undefined };
    const listed = mode === 'similarity' ? undefined : validPrice(priceOf?.(entry));
    // Effective Cost：標價 + Craft Plan 成本（成本以同一條價格軸的通貨換算 seam 換算）；
    // 成本換算不了時只用標價定位，再以決勝順位排在同價的直接可用物品後面
    const cost = craftPlan ? craftCostIn(craftPlan, options.convertCost) : undefined;
    const price = listed !== undefined && cost ? listed + cost.amount : listed;
    return {
      scored: {
        id: entry.id,
        entry,
        similarity,
        excess,
        marks,
        ...(craftPlan ? { craftPlan } : {}),
      },
      price,
      tieRank: craftTieRank(craftPlan, cost?.unpriced ?? false),
    };
  });
  /** Effective Cost 與 Similarity 相同時：直接可用、已知成本的加工品、成本未知的加工品依序 */
  const directFirst = (left: { tieRank: number }, right: { tieRank: number }) =>
    left.tieRank - right.tieRank;
  const penalties =
    mode === 'value' ? valuePenalties(scoredEntries.map(({ price }) => price)) : undefined;
  const decorated = scoredEntries.map((item, index) => ({
    ...item,
    rank: item.scored.similarity - (penalties?.[index] ?? 0),
    index,
  }));
  if (mode === 'price') {
    return decorated
      .sort((left, right) => {
        if (left.price === undefined && right.price === undefined) {
          return (
            rankDiff(left.scored.similarity, right.scored.similarity) ||
            directFirst(left, right) ||
            compareExcess(left.scored, right.scored) ||
            left.index - right.index
          );
        }
        if (left.price === undefined) return 1;
        if (right.price === undefined) return -1;
        return (
          (Math.abs(left.price - right.price) > RANK_EPSILON ? left.price - right.price : 0) ||
          rankDiff(left.scored.similarity, right.scored.similarity) ||
          directFirst(left, right) ||
          compareExcess(left.scored, right.scored) ||
          left.index - right.index
        );
      })
      .map(({ scored }) => scored);
  }
  const unpricedLast = (left: { price?: number }, right: { price?: number }) =>
    mode === 'value' ? Number(left.price === undefined) - Number(right.price === undefined) : 0;
  return decorated
    .sort(
      (left, right) =>
        rankDiff(left.rank, right.rank) ||
        unpricedLast(left, right) ||
        directFirst(left, right) ||
        compareExcess(left.scored, right.scored) ||
        left.index - right.index,
    )
    .map(({ scored }) => scored);
}

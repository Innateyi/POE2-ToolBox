/**
 * 找相似（ADR-0020）的詞綴權重模型：
 * - Tier 權重：高階核心詞（T1／T2）權重較高，低階次要詞權重較低，無階級（工藝／固定詞）為中性 1.0。
 * - 動態市場權重（借鏡 Almost）：由已取回的帶價樣本計算「達標（≥50%）中位價 ÷ 未達標（<50%）中位價」的對數倍率，
 *   自動拉高市場上最稀缺昂貴的核心詞綴權重，不需人工維護流派權重表。
 */
import { deriveDraftStats } from './stats';
import type { DraftStat, SimilarSearchDraft } from './types';
import { isRecord } from './guards';

/** 各階級的基礎權重倍率（1 = T1） */
const TIER_WEIGHTS: readonly number[] = [1.3, 1.15, 1.0];
/** T4 以下的次要詞綴：命中、低階能力值這類不該跟核心詞綴差不多重 */
const LOW_TIER_WEIGHT = 0.6;
const NEUTRAL_WEIGHT = 1.0;

/** 只有出現 T1 或 T2 時才將最高階詞綴視為核心錨點 */
const MAX_ANCHOR_TIER = 2;

/** 市場權重所需的單側最少樣本數、達成率切點與上下限 */
const MIN_MARKET_SAMPLES = 3;
const MARKET_SPLIT_RATIO = 0.5;
const MAX_MARKET_WEIGHT = 4;

export interface MarketWeightSample {
  item: unknown;
  price: number;
}

export interface MarketWeightOptions {
  englishStatText: (statId: string) => string | undefined;
}

/** 依詞綴階級回傳基礎權重倍率（T1=1.3、T2=1.15、T3=1.0、T4+=0.6、無階級=1.0） */
export function tierWeightOf(tier: number | undefined): number {
  if (tier === undefined || !Number.isFinite(tier) || tier < 1) return NEUTRAL_WEIGHT;
  const index = Math.floor(tier) - 1;
  return index < TIER_WEIGHTS.length ? TIER_WEIGHTS[index] : LOW_TIER_WEIGHT;
}

/**
 * 找出參考詞綴中最好的階級（數字最小）作為核心錨點階級；
 * 若所有參考詞綴都沒有階級或都差於 T2，回傳 undefined（不套用錨點懲罰）。
 */
export function anchorTierOf(stats: readonly DraftStat[]): number | undefined {
  let best: number | undefined;
  for (const stat of stats) {
    if (stat.role !== 'reference' || stat.tier === undefined) continue;
    if (best === undefined || stat.tier < best) best = stat.tier;
  }
  return best !== undefined && best <= MAX_ANCHOR_TIER ? best : undefined;
}

/** 計算數值陣列的中位數；空陣列回傳 undefined */
export function medianOf(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((left, right) => left - right);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** 取得單條參考詞綴的有效權重倍率：優先套用外部覆寫（如 Tier × 市場權重），否則使用 Tier 權重 */
export function effectiveStatMultiplier(
  stat: DraftStat,
  statWeights?: Readonly<Record<string, number>>,
): number {
  const override = statWeights?.[stat.key];
  if (typeof override === 'number' && Number.isFinite(override) && override > 0) return override;
  return tierWeightOf(stat.tier);
}

function achievedRatio(actual: number, target: number): number {
  if (target === 0) return 1;
  return Math.min(Math.max(0, actual / target), 1);
}

/**
 * 依帶價樣本計算各參考詞綴的動態市場權重（1.0 ～ 4.0）：
 * `1 + max(0, ln(達標中位價 / 未達標中位價))`，兩側各至少 3 筆才生效。
 */
export function computeMarketWeights(
  draft: SimilarSearchDraft,
  samples: readonly MarketWeightSample[],
  options: MarketWeightOptions,
): Record<string, number> {
  const reference = draft.stats.filter((stat) => stat.role === 'reference');
  if (reference.length === 0) return {};

  const validSamples = samples.filter(
    (sample) => Number.isFinite(sample.price) && sample.price > 0 && isRecord(sample.item),
  );
  if (validSamples.length < MIN_MARKET_SAMPLES * 2) {
    return Object.fromEntries(reference.map((stat) => [stat.key, NEUTRAL_WEIGHT]));
  }

  const actualsPerSample = validSamples.map((sample) => {
    const derived = deriveDraftStats(sample.item as Record<string, unknown>, {
      version: draft.version,
      tolerance: draft.tolerance,
      englishStatText: options.englishStatText,
    });
    return {
      price: sample.price,
      values: new Map(derived.map((stat) => [stat.key, stat.value])),
    };
  });

  const weights: Record<string, number> = {};
  for (const stat of reference) {
    const highPrices: number[] = [];
    const lowPrices: number[] = [];
    for (const sample of actualsPerSample) {
      const actual = sample.values.get(stat.key) ?? 0;
      if (achievedRatio(actual, stat.value) >= MARKET_SPLIT_RATIO) {
        highPrices.push(sample.price);
      } else {
        lowPrices.push(sample.price);
      }
    }
    if (highPrices.length < MIN_MARKET_SAMPLES || lowPrices.length < MIN_MARKET_SAMPLES) {
      weights[stat.key] = NEUTRAL_WEIGHT;
      continue;
    }
    const highMedian = medianOf(highPrices);
    const lowMedian = medianOf(lowPrices);
    if (highMedian === undefined || lowMedian === undefined || lowMedian <= 0) {
      weights[stat.key] = NEUTRAL_WEIGHT;
      continue;
    }
    const raw = NEUTRAL_WEIGHT + Math.max(0, Math.log(highMedian / lowMedian));
    weights[stat.key] = Math.round(Math.min(MAX_MARKET_WEIGHT, raw) * 1000) / 1000;
  }
  return weights;
}

/** 合併 Tier 權重與（選擇性的）動態市場權重，供官方 `weight` 查詢使用 */
export function combineStatWeights(
  stats: readonly DraftStat[],
  marketWeights?: Readonly<Record<string, number>>,
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const stat of stats) {
    if (stat.role !== 'reference') continue;
    const market = marketWeights?.[stat.key];
    const marketFactor =
      typeof market === 'number' && Number.isFinite(market) && market > 0 ? market : NEUTRAL_WEIGHT;
    result[stat.key] = Math.round(tierWeightOf(stat.tier) * marketFactor * 1000) / 1000;
  }
  return result;
}

/**
 * 會跨多條詞綴累加、容易被單一偏科裝灌爆的聚合 stat 的欄位軟上限（依裝備欄位大類）。
 * 來源數值低於軟上限時，伺服器端加權分母改用軟上限（`multiplier / max(target, slotSoftCap)`），
 * 避免三抗 120 的戒指在 `statgroup.0` 由高到低排序裡壓過生命、攻速都到位的均衡戒指。
 */
const SLOT_SOFT_CAPS: Readonly<Record<string, { jewel: number; weapon: number; other: number }>> = {
  'pseudo.pseudo_total_elemental_resistance': { jewel: 30, weapon: 60, other: 90 },
  'pseudo.pseudo_total_resistance': { jewel: 35, weapon: 70, other: 110 },
  'pseudo.pseudo_total_chaos_resistance': { jewel: 13, weapon: 25, other: 35 },
  'pseudo.pseudo_total_strength': { jewel: 16, weapon: 40, other: 40 },
  'pseudo.pseudo_total_dexterity': { jewel: 16, weapon: 40, other: 40 },
  'pseudo.pseudo_total_intelligence': { jewel: 16, weapon: 40, other: 40 },
  'pseudo.pseudo_total_all_attributes': { jewel: 10, weapon: 16, other: 20 },
};

/** 聚合 stat 在這個市集類別的欄位軟上限；不是聚合 stat 時回傳 undefined */
export function slotSoftCapOf(statKey: string, category: string): number | undefined {
  const caps = SLOT_SOFT_CAPS[statKey];
  if (!caps) return undefined;
  if (category.startsWith('jewel')) return caps.jewel;
  if (category.startsWith('weapon.')) return caps.weapon;
  return caps.other;
}

/** 預設的伺服器端加權分母：`max(|target|, slotSoftCap)`，保留來源數值的正負號（負數代表越低越好） */
export function defaultStatDivisor(stat: DraftStat, category: string): number {
  const magnitude = Math.abs(stat.value) || 1;
  const cap = stat.value < 0 ? undefined : slotSoftCapOf(stat.key, category);
  const divisor = Math.max(magnitude, cap ?? 0);
  return stat.value < 0 ? -divisor : divisor;
}

/**
 * PoE 2 符文覆寫（Rune Override）跨介面統一試算：單件／批次指標、批次存在性與性價比（ADR-0027）。
 *
 * 結果頁、搜尋結果看板與釘選物品共用同一份規則：
 * - 指標只回報 > 0 的值（不適用的模式不出現在 `metrics`）
 * - `cpRatio` = 主指標 / 落地總成本；成本優先採補裝後的 Effective Cost，否則採掛單標價折合主通貨；
 *   主指標 ≤ 0 或無正值有限成本時為 undefined（排序時一律排在最後）
 */
import type { CurrencyRateSnapshot, ListingPrice } from '@/utils/price-comparison';
import { normalizePoe2Item } from './normalize-item';
import { convertListingPriceToPrimary } from './completion-cost';
import {
  formatNormalizedOverrideSummary,
  getArmourPrimaryMetric,
  type NormalizedOverrideSummary,
} from './display';
import {
  getEffectiveArmourDefenseFocus,
  sumFocusedArmourDefense,
  type ArmourDefenseFocus,
  type NormalizedItemStats,
  type PoE2SocketablesArtifact,
  type RuneOverrideSelection,
} from './types';

export type RuneOverrideMetricKey =
  | 'potential_dps'
  | 'potential_pdps'
  | 'potential_edps'
  | 'potential_dph'
  | 'potential_pdph'
  | 'potential_edph'
  | 'potential_def'
  | 'potential_armour'
  | 'potential_evasion'
  | 'potential_es'
  | 'potential_ward'
  | 'potential_block'
  | 'potential_spirit';

/** 試算所需的外部資料；全部顯式傳入，未提供規格表時使用內建 bundled fallback */
export interface RuneOverrideContext {
  readonly socketables?: PoE2SocketablesArtifact;
  readonly currencyExchangeIds?: Readonly<Record<string, string>>;
  readonly rates?: CurrencyRateSnapshot;
}

export interface RuneOverrideEntryInput {
  readonly id: string;
  readonly item: unknown;
  readonly listingPrice?: ListingPrice;
}

export interface RuneOverrideEvaluation {
  readonly stats: NormalizedItemStats;
  readonly metrics: Readonly<Partial<Record<RuneOverrideMetricKey, number>>>;
  readonly cpRatio?: number;
}

export interface RuneOverridePresence {
  readonly total: number;
  readonly hasWeapons: boolean;
  readonly hasArmours: boolean;
  readonly hasSceptres: boolean;
  readonly hasTraditionalDefense: boolean;
  readonly presentDefenses: ReadonlySet<ArmourDefenseFocus>;
  readonly hasWard: boolean;
  readonly hasShieldBlock: boolean;
}

export interface RuneOverrideBatchEvaluation {
  readonly byId: ReadonlyMap<string, RuneOverrideEvaluation>;
  readonly presence: RuneOverridePresence;
}

function collectMetrics(
  stats: NormalizedItemStats,
  selection: RuneOverrideSelection,
): Partial<Record<RuneOverrideMetricKey, number>> {
  const metrics: Partial<Record<RuneOverrideMetricKey, number>> = {};
  const put = (key: RuneOverrideMetricKey, value: number) => {
    if (Number.isFinite(value) && value > 0) metrics[key] = value;
  };
  if (stats.type === 'weapon') {
    put('potential_dps', stats.potential.dps);
    put('potential_pdps', stats.potential.pdps);
    put('potential_edps', stats.potential.edps);
    put('potential_dph', stats.potential.dph);
    put('potential_pdph', stats.potential.pdph);
    put('potential_edph', stats.potential.edph);
  } else if (stats.type === 'sceptre') {
    put('potential_spirit', stats.potential.spirit);
  } else {
    if (!stats.isPureWard) {
      put(
        'potential_def',
        sumFocusedArmourDefense(
          stats.potential,
          getEffectiveArmourDefenseFocus(selection.armourRune),
        ),
      );
    }
    put('potential_armour', stats.potential.armour);
    put('potential_evasion', stats.potential.evasion);
    put('potential_es', stats.potential.energyShield);
    put('potential_ward', stats.potential.ward);
    if (stats.hasShieldBlock) put('potential_block', stats.potential.block);
  }
  return metrics;
}

function primaryMetricOf(stats: NormalizedItemStats, selection: RuneOverrideSelection): number {
  if (stats.type === 'weapon') return stats.potential.dps;
  if (stats.type === 'sceptre') return stats.potential.spirit;
  return getArmourPrimaryMetric(stats, selection).value;
}

function computeCpRatio(
  stats: NormalizedItemStats,
  selection: RuneOverrideSelection,
  listingPrice: ListingPrice | undefined,
  rates: CurrencyRateSnapshot | undefined,
): number | undefined {
  const numerator = primaryMetricOf(stats, selection);
  if (!Number.isFinite(numerator) || numerator <= 0) return undefined;
  const cost =
    stats.completionCost?.effectivePrimary ?? convertListingPriceToPrimary(listingPrice, rates);
  if (typeof cost !== 'number' || !Number.isFinite(cost) || cost <= 0) return undefined;
  return numerator / cost;
}

/** 單件試算：回傳覆寫後數值、> 0 的指標與性價比；非 PoE 2 可試算裝備回傳 null */
export function evaluateRuneOverrideItem(
  item: unknown,
  selection: RuneOverrideSelection,
  context: RuneOverrideContext & { readonly listingPrice?: ListingPrice } = {},
): RuneOverrideEvaluation | null {
  const stats = normalizePoe2Item(item, selection, {
    socketables: context.socketables,
    currencyExchangeIds: context.currencyExchangeIds,
    rates: context.rates,
    listingPrice: context.listingPrice,
  });
  if (!stats) return null;
  const cpRatio = computeCpRatio(stats, selection, context.listingPrice, context.rates);
  return {
    stats,
    metrics: collectMetrics(stats, selection),
    ...(cpRatio !== undefined ? { cpRatio } : {}),
  };
}

/** 依試算結果統計目前批次的裝備種類與防禦維度存在性（供工具列語境化隱藏與目標摘要） */
export function computeRuneOverridePresence(
  statsList: Iterable<NormalizedItemStats>,
): RuneOverridePresence {
  let total = 0;
  let hasWeapons = false;
  let hasArmours = false;
  let hasSceptres = false;
  let hasTraditionalDefense = false;
  const presentDefenses = new Set<ArmourDefenseFocus>();
  let hasWard = false;
  let hasShieldBlock = false;

  for (const s of statsList) {
    total += 1;
    if (s.type === 'weapon') {
      hasWeapons = true;
    } else if (s.type === 'sceptre') {
      hasSceptres = true;
    } else {
      hasArmours = true;
      if (!s.isPureWard && (s.current.totalDefense > 0 || s.potential.totalDefense > 0)) {
        hasTraditionalDefense = true;
      }
      if (s.clean.armour > 0 || s.current.armour > 0) presentDefenses.add('armour');
      if (s.clean.evasion > 0 || s.current.evasion > 0) presentDefenses.add('evasion');
      if (s.clean.energyShield > 0 || s.current.energyShield > 0) presentDefenses.add('es');
      if (s.isPureWard || s.clean.ward > 0 || s.current.ward > 0) hasWard = true;
      if (s.hasShieldBlock) hasShieldBlock = true;
    }
  }

  return {
    total,
    hasWeapons,
    hasArmours,
    hasSceptres,
    hasTraditionalDefense,
    presentDefenses,
    hasWard,
    hasShieldBlock,
  };
}

/** 批次試算：每筆結果的指標與性價比，加上整批存在性 */
export function evaluateRuneOverrideBatch(
  entries: Iterable<RuneOverrideEntryInput>,
  selection: RuneOverrideSelection,
  context: RuneOverrideContext = {},
): RuneOverrideBatchEvaluation {
  const byId = new Map<string, RuneOverrideEvaluation>();
  for (const entry of entries) {
    const evaluation = evaluateRuneOverrideItem(entry.item, selection, {
      ...context,
      listingPrice: entry.listingPrice,
    });
    if (evaluation) byId.set(entry.id, evaluation);
  }
  return {
    byId,
    presence: computeRuneOverridePresence([...byId.values()].map((e) => e.stats)),
  };
}

/** 單件試算後的精簡列摘要（釘選物品等只需要摘要的介面直接使用；不適用或無變化時為 undefined） */
export function formatRuneOverrideItemSummary(
  item: unknown,
  selection: RuneOverrideSelection,
  context: RuneOverrideContext & { readonly listingPrice?: ListingPrice } = {},
): NormalizedOverrideSummary | undefined {
  const evaluation = evaluateRuneOverrideItem(item, selection, context);
  return evaluation ? formatNormalizedOverrideSummary(evaluation.stats, selection) : undefined;
}

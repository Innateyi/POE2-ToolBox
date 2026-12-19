/**
 * 搜尋結果看板（Result Board）的 PoE 2 符文覆寫（Rune Override）動態指標計算與篩選（ADR-0027）。
 *
 * 指標、性價比與批次存在性一律來自封裝模組的統一批次試算（與結果頁相同規則）；
 * 這裡只負責看板專屬的指標子集、篩選與排序對應。
 */
import type { I18nKey } from '@/utils/i18n';
import {
  evaluateRuneOverrideBatch,
  type RuneOverrideContext,
  type RuneOverrideEvaluation,
  type RuneOverridePresence,
  type RuneOverrideSelection,
} from '@/utils/poe2-item-normalizer';
import type { BoardEntry } from './board-entry';

export type BoardOverrideMetricKey =
  | 'potential_dps'
  | 'potential_pdps'
  | 'potential_edps'
  | 'potential_dph'
  | 'potential_pdph'
  | 'potential_edph'
  | 'potential_def'
  | 'potential_ward'
  | 'potential_block'
  | 'potential_spirit';

export type BoardOverrideSortMode =
  | 'override-dps'
  | 'override-pdps'
  | 'override-edps'
  | 'override-dph'
  | 'override-pdph'
  | 'override-edph'
  | 'override-def'
  | 'override-ward'
  | 'override-block'
  | 'override-spirit'
  | 'override-cp';

export interface BoardOverrideFilter {
  readonly metric: BoardOverrideMetricKey;
  readonly min?: number;
  readonly max?: number;
}

export type BoardOverrideEntryMetrics = RuneOverrideEvaluation;

export interface BoardOverrideMetricsResult {
  readonly byId: ReadonlyMap<string, BoardOverrideEntryMetrics>;
  readonly availableMetrics: readonly BoardOverrideMetricKey[];
  readonly presence: RuneOverridePresence;
}

export const BOARD_OVERRIDE_METRIC_ORDER: readonly BoardOverrideMetricKey[] = [
  'potential_dps',
  'potential_pdps',
  'potential_edps',
  'potential_dph',
  'potential_pdph',
  'potential_edph',
  'potential_def',
  'potential_ward',
  'potential_block',
  'potential_spirit',
];

export const BOARD_OVERRIDE_METRIC_LABEL_KEYS: Readonly<Record<BoardOverrideMetricKey, I18nKey>> = {
  potential_dps: 'normalizer.sortShort.potential_dps',
  potential_pdps: 'normalizer.sortShort.potential_pdps',
  potential_edps: 'normalizer.sortShort.potential_edps',
  potential_dph: 'normalizer.sortShort.potential_dph',
  potential_pdph: 'normalizer.sortShort.potential_pdph',
  potential_edph: 'normalizer.sortShort.potential_edph',
  potential_def: 'normalizer.sortShort.potential_def',
  potential_ward: 'normalizer.sortShort.potential_ward',
  potential_block: 'normalizer.sortShort.potential_block',
  potential_spirit: 'normalizer.sortShort.potential_spirit',
};

const SORT_MODE_TO_METRIC: Readonly<
  Record<Exclude<BoardOverrideSortMode, 'override-cp'>, BoardOverrideMetricKey>
> = {
  'override-dps': 'potential_dps',
  'override-pdps': 'potential_pdps',
  'override-edps': 'potential_edps',
  'override-dph': 'potential_dph',
  'override-pdph': 'potential_pdph',
  'override-edph': 'potential_edph',
  'override-def': 'potential_def',
  'override-ward': 'potential_ward',
  'override-block': 'potential_block',
  'override-spirit': 'potential_spirit',
};

export const BOARD_OVERRIDE_SORT_ORDER: readonly Exclude<BoardOverrideSortMode, 'override-cp'>[] = [
  'override-dps',
  'override-pdps',
  'override-edps',
  'override-dph',
  'override-pdph',
  'override-edph',
  'override-def',
  'override-ward',
  'override-block',
  'override-spirit',
];

export function resolveEffectiveOverrideMetric(
  metric: BoardOverrideMetricKey | null | undefined,
  availableMetrics: readonly BoardOverrideMetricKey[],
): BoardOverrideMetricKey | undefined {
  if (metric && availableMetrics.includes(metric)) return metric;
  return availableMetrics[0];
}

export function buildBoardOverrideMetrics(
  entries: readonly BoardEntry[],
  resolveItem: (id: string) => unknown,
  selection: RuneOverrideSelection,
  context?: RuneOverrideContext,
): BoardOverrideMetricsResult {
  const inputs = [];
  for (const entry of entries) {
    const item = resolveItem(entry.id);
    if (item) inputs.push({ id: entry.id, item, listingPrice: entry.price });
  }
  const { byId, presence } = evaluateRuneOverrideBatch(inputs, selection, context);
  const present = new Set<string>();
  for (const evaluation of byId.values()) {
    for (const key of Object.keys(evaluation.metrics)) present.add(key);
  }
  const availableMetrics = BOARD_OVERRIDE_METRIC_ORDER.filter((key) => present.has(key));
  return { byId, availableMetrics, presence };
}

export function isOverrideFilterActive(
  filter: BoardOverrideFilter | undefined,
  availableMetrics: readonly BoardOverrideMetricKey[],
): boolean {
  if (!filter) return false;
  if (filter.min === undefined && filter.max === undefined) return false;
  return availableMetrics.includes(filter.metric);
}

export function matchesBoardOverrideFilter(
  entryMetrics: BoardOverrideEntryMetrics | undefined,
  filter: BoardOverrideFilter | undefined,
): boolean {
  if (!filter || (filter.min === undefined && filter.max === undefined)) return true;
  const val = entryMetrics?.metrics[filter.metric];
  if (typeof val !== 'number' || !Number.isFinite(val)) return false;
  if (filter.min !== undefined && val < filter.min) return false;
  if (filter.max !== undefined && val > filter.max) return false;
  return true;
}

export function availableBoardOverrideSortModes(
  availableMetrics: readonly BoardOverrideMetricKey[],
  conversionAvailable: boolean,
): BoardOverrideSortMode[] {
  if (availableMetrics.length === 0) return [];
  const modes: BoardOverrideSortMode[] = [];
  for (const mode of BOARD_OVERRIDE_SORT_ORDER) {
    if (availableMetrics.includes(SORT_MODE_TO_METRIC[mode])) {
      modes.push(mode);
    }
  }
  if (conversionAvailable && modes.length > 0) {
    modes.push('override-cp');
  }
  return modes;
}

export function getBoardOverrideSortValue(
  entryMetrics: BoardOverrideEntryMetrics | undefined,
  mode: BoardOverrideSortMode,
): number | undefined {
  if (!entryMetrics) return undefined;
  if (mode === 'override-cp') return entryMetrics.cpRatio;
  return entryMetrics.metrics[SORT_MODE_TO_METRIC[mode]];
}

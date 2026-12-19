/**
 * Similar Item Search（找相似，ADR-0020）的 Similar Search Draft 與市集 query：單一外部介面。
 */
export * from './types';
export {
  catalystOfItem,
  createCatalystTagLookup,
  type CatalystFamily,
  type CatalystQuality,
  type StatTagsLookup,
} from './catalyst';
export { createSimilarSearchDraft, draftEquals, isSimilarSearchEligible } from './draft';
export { withDerivedWeaponProperties } from './source-properties';
export { draftContributionsOfStatId, draftKeysOfStatId, REFERENCE_TIER_LIMIT } from './stats';
export { createCraftPlanner, type CreateCraftPlannerInput } from './craft';
export {
  findPoe1Base,
  parsePoe1BaseStats,
  type Poe1ArmourBase,
  type Poe1BaseMatch,
  type Poe1BaseStats,
  type Poe1WeaponBase,
} from './base-stats';
export {
  craftCostIn,
  craftTieRank,
  effectiveCostOf,
  needsCraft,
  type CraftCost,
} from './effective-cost';
export type {
  CraftAffix,
  CraftCostItem,
  CraftPlan,
  CraftPlanner,
  CraftProbe,
  CraftStep,
  CraftStepKind,
} from './craft-types';
export {
  SIMILAR_BUDGET_CURRENCIES,
  activeBudget,
  type SimilarBudget,
  type SimilarBudgetCurrency,
} from './budget';
export {
  resetPropertyThreshold,
  resetStatThreshold,
  setBudget,
  setGoal,
  setPropertyEnabled,
  setPropertyLimit,
  setPropertyThreshold,
  setScope,
  setStatDomain,
  setStatLimit,
  setStatRole,
  setStatThreshold,
  setTolerance,
  setPropertiesOff,
  setWeaponMode,
} from './edit';
export {
  baseCurrencyOf,
  buildSimilarSearchQuery,
  defaultCountMin,
  referenceWeightAtTarget,
} from './query';
export {
  anchorTierOf,
  combineStatWeights,
  computeMarketWeights,
  defaultStatDivisor,
  effectiveStatMultiplier,
  medianOf,
  slotSoftCapOf,
  tierWeightOf,
  type MarketWeightOptions,
  type MarketWeightSample,
} from './weights';
export {
  orderBySimilarity,
  scoreSimilarity,
  similarityPercent,
  SIMILAR_SORT_MODES,
  type ScoredResult,
  type SimilarityMark,
  type SimilarityOptions,
  type SimilarityProjection,
  type SimilarityScore,
  type SimilarSortMode,
} from './similarity';
export {
  buildParetoChart,
  type BuildParetoChartOptions,
  type ParetoChartData,
  type ParetoPoint,
} from './pareto';
export {
  computeTierLadders,
  createStatTierLookup,
  relaxedSoftFloors,
  RELAX_TIER_STEPS,
  tierOfThreshold,
  withLadderTiers,
  type StatTierLookup,
  type TierLadder,
  type TierLadderStep,
} from './tier-ladder';
export {
  nextFieldSortDirection,
  orderByField,
  readSortFieldValue,
  type FieldSortOptions,
  type ResultFieldSort,
  type ResultSortDirection,
} from './field-sort';
export {
  computeStaircaseCaps,
  pickDeeperCaps,
  runDeeperSimilarSearch,
  runSimilarSearch,
  SIMILAR_RUN_LIMITS,
} from './run';
export { defaultCandidateEvaluator, defaultWeightProvider } from './seams';
export {
  basePriceReading,
  orderingPriceReading,
  paretoChartForBatch,
  priceAxisSourcesOf,
  priceReadingOf,
  type PriceAxisSources,
  type PriceReading,
} from './price-axis';
export { rankSimilarityBatch, type RankSimilarityBatchOptions } from './ranking';
export {
  dominantListingCurrency,
  listingPriceIn,
  listingPriceOf,
  sameCurrencyConverter,
  sameCurrencyPriceOf,
  type CurrencyConverter,
} from './currency';
export type {
  CandidateEvaluation,
  CandidateEvaluator,
  FetchedResult,
  SimilarBatch,
  SimilarBatchCriteria,
  SimilarBatchKind,
  SimilarPriceAxis,
  SimilarPriceCurrency,
  SimilarPriceProbe,
  SimilarRunContinuation,
  SimilarRunDeps,
  SimilarRunEvent,
  SimilarRunResult,
  SimilarSearchResponse,
  SimilarStopReason,
  SimilarStrictResult,
  SimilarTradeTransport,
  StatWeighting,
  TransportOutcome,
  WeightProvider,
  WeightProviderInput,
} from './run-types';
export {
  batchFilterRows,
  batchFiltersOf,
  draftStatBound,
  type SimilarBatchFilterRow,
  type SimilarBatchFilterStatus,
  type SimilarBatchFilters,
  type SimilarFilterBound,
} from './batch-filters';

/**
 * Similar Item Search 執行流程（ADR-0020 Decision 5）：
 * 結合 Almost 的「`count` 防偏科 + 動態市場權重 + 預算上限階梯 + 深入補查」與 PoB 的「截斷偵測二分法」，
 * 只在使用者按下開始／深入搜尋時執行，請求數與抓取量皆有上限。
 */
import { activeBudget, budgetAxisCurrency } from './budget';
import { batchFilterRows, batchFiltersOf } from './batch-filters';
import { dominantListingCurrency, listingPriceOf } from './currency';
import type { PriceAxisSources } from './price-axis';
import { rankSimilarityBatch } from './ranking';
import {
  baseCurrencyOf,
  buildSimilarSearchQuery,
  defaultCountMin,
  normalizeBudgetMax,
  normalizePriceMax,
  normalizePriceMin,
  referenceWeightAtTarget,
} from './query';
import type {
  CandidateEvaluation,
  CandidateEvaluator,
  FetchedResult,
  SimilarPriceAxis,
  SimilarBatch,
  SimilarBatchCriteria,
  SimilarBatchKind,
  SimilarPriceProbe,
  SimilarRunContinuation,
  SimilarRunDeps,
  SimilarRunEvent,
  SimilarRunResult,
  SimilarSearchResponse,
  SimilarStopReason,
  StatWeighting,
  WeightProvider,
  SimilarStrictResult,
} from './run-types';
import { defaultCandidateEvaluator, defaultWeightProvider } from './seams';
import type { ScoredResult } from './similarity';
import type {
  SimilarCountFloor,
  SimilarCraftProbeTarget,
  SimilarSearchDraft,
  SimilarSearchPhase,
} from './types';
import { medianOf, type MarketWeightSample } from './weights';

export const SIMILAR_RUN_LIMITS = {
  searches: 6,
  deeperSearches: 3,
  fetched: 40,
  deeperFetched: 20,
  enough: 10,
  clipped: 10000,
  page: 10,
  /** craft 探測最多幾個（PoE 1） */
  craftProbes: 2,
  /** 嚴格搜尋不足 10 筆時，每個 craft 探測最多新抓幾件，保留 fetch 預算給地板 / 頂配 / 階梯 */
  craftPage: 5,
} as const;

/** 嚴格搜尋被截斷時，下限往上放大的倍率（80% 容忍度下第一步剛好到原物品數值） */
const STRICT_RAISE = 1.25;
/** 放寬搜尋被截斷且無上界時，下限往上放大的倍率 */
const RELAXED_RAISE = 1.5;
/** 預算階梯需要天花板價至少高於地板價的倍數，太窄不浪費請求 */
const MIN_STAIRCASE_SPAN = 2;
/** 相鄰預算階梯的最小倍率，避免查幾乎相同的價位 */
const MIN_STAIRCASE_RATIO = 1.8;
/** 深入搜尋補查中點時，相鄰區間的最小價位比與最小相似度跳躍 */
const MIN_DEEPER_CAP_RATIO = 1.5;
const MIN_DEEPER_SIMILARITY_GAP = 0.005;

class RunStop extends Error {
  constructor(
    readonly reason: SimilarStopReason,
    message: string = reason,
  ) {
    super(message);
  }
}

const roundMin = (value: number): number => Math.round(value * 100) / 100;

/** 二分法：有上界時取中點，否則往上放大 */
function nextWeightMin(lo: number, hi: number, raise: number): number {
  return roundMin(Number.isFinite(hi) ? (lo + hi) / 2 : lo * raise);
}

/**
 * 在 `[floorPrice, ceilingPrice]` 之間以對數等比切出最多 `maxSteps` 個預算上限（單位為官方相對基準通貨）。
 * 每個階梯向上取整、去重、並嚴格落在地板價與天花板價之間。
 */
export function computeStaircaseCaps(
  floorPrice: number,
  ceilingPrice: number,
  maxSteps: number,
): number[] {
  if (
    maxSteps <= 0 ||
    !Number.isFinite(floorPrice) ||
    !Number.isFinite(ceilingPrice) ||
    floorPrice <= 0 ||
    ceilingPrice <= floorPrice * MIN_STAIRCASE_SPAN
  ) {
    return [];
  }
  const ratio = ceilingPrice / floorPrice;
  const naturalSteps = Math.floor(Math.log(ratio) / Math.log(MIN_STAIRCASE_RATIO)) - 1;
  const steps = Math.min(maxSteps, Math.max(1, naturalSteps));
  const loBound = Math.ceil(floorPrice);
  const hiBound = Math.floor(ceilingPrice);
  const caps: number[] = [];
  for (let step = 1; step <= steps; step += 1) {
    const cap = Math.ceil(floorPrice * ratio ** (step / (steps + 1)));
    if (cap > loBound && cap < hiBound && caps[caps.length - 1] !== cap) {
      caps.push(cap);
    }
  }
  return caps;
}

/**
 * 借鏡 Almost 的 Search Deeper：找出相鄰已探測價位帶之間「相似度跳躍最大」的區間，
 * 回傳最多 `maxSteps` 個幾何中點 `ceil(sqrt(low * high))`。
 */
export function pickDeeperCaps(probes: readonly SimilarPriceProbe[], maxSteps: number): number[] {
  if (maxSteps <= 0 || probes.length < 2) return [];
  const collapsed = new Map<number, number>();
  for (const probe of probes) {
    if (!Number.isFinite(probe.cap) || probe.cap <= 0) continue;
    const cap = Math.ceil(probe.cap);
    const prev = collapsed.get(cap);
    collapsed.set(
      cap,
      prev === undefined ? probe.bestSimilarity : Math.max(prev, probe.bestSimilarity),
    );
  }
  const sorted = [...collapsed.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([cap, bestSimilarity]) => ({ cap, bestSimilarity }));

  const candidates: { midpoint: number; gap: number; ratio: number }[] = [];
  for (let index = 1; index < sorted.length; index += 1) {
    const lower = sorted[index - 1];
    const upper = sorted[index];
    if (upper.cap < lower.cap * MIN_DEEPER_CAP_RATIO) continue;
    const gap = upper.bestSimilarity - lower.bestSimilarity;
    if (gap <= MIN_DEEPER_SIMILARITY_GAP) continue;
    const midpoint = Math.ceil(Math.sqrt(lower.cap * upper.cap));
    if (midpoint <= lower.cap || midpoint >= upper.cap || collapsed.has(midpoint)) continue;
    candidates.push({ midpoint, gap, ratio: upper.cap / lower.cap });
  }
  candidates.sort((left, right) => right.gap - left.gap || right.ratio - left.ratio);
  return candidates.slice(0, maxSteps).map((candidate) => candidate.midpoint);
}

/** 批次顯示的價格上限：執行流程的上限與使用者預算取較低者 */
function cappedByBudget(
  draft: SimilarSearchDraft,
  priceMax: number | undefined,
): number | undefined {
  const budget = normalizeBudgetMax(activeBudget(draft)?.max);
  if (budget === undefined) return priceMax;
  return priceMax === undefined ? budget : Math.min(priceMax, budget);
}

interface SearchCallOptions {
  phase: SimilarSearchPhase;
  weightMin?: number;
  countMin?: number;
  priceMin?: number;
  priceMax?: number;
  /** 省略時沿用目前的權重（執行一開始為 WeightProvider 不帶樣本的結果） */
  weighting?: StatWeighting;
  sort?: 'price' | 'weight';
  craft?: SimilarCraftProbeTarget;
}

interface BatchMeta {
  weightMin?: number;
  countMin?: number;
  priceMin?: number;
  priceMax?: number;
  criteria?: SimilarBatchCriteria;
  craft?: SimilarCraftProbeTarget;
  /** 本批最多新抓幾件（預設一頁 10 件） */
  fetchCap?: number;
}

class SimilarRun {
  private searches = 0;
  private newFetchedCount = 0;
  private readonly fetched = new Map<string, FetchedResult>();
  private readonly batches: SimilarBatch[] = [];
  private readonly probes: SimilarPriceProbe[] = [];
  private readonly now: () => number;
  private readonly maxSearches: number;
  private readonly maxNewFetched: number;
  private dropped: string[] = [];
  private marketWeights?: Record<string, number>;
  private readonly weightProvider: WeightProvider;
  private readonly evaluator: CandidateEvaluator;
  private readonly evaluations = new Map<string, CandidateEvaluation>();
  private weighting: StatWeighting;
  /** `count` 群組的軟下限；軟下限查無結果時改為 `none`，之後的放寬查詢沿用 */
  private countFloor: SimilarCountFloor = 'soft';
  /** 沒有匯率時鎖定的同幣別價格軸通貨（第一次判定出過半通貨後就不再變動，確保階梯價位一致） */
  private sameCurrency?: string;
  /** 單一通貨預算鎖定的價格軸通貨（例如 `divine`）；等值或沒有預算時省略 */
  private readonly budgetCurrency?: string;
  private activeCountMin?: number;
  private strictStoppedEarly = false;
  /** 嚴格搜尋的結果清單：放寬條件跟嚴格一樣時，深入改往後取這份清單 */
  private strictResult?: SimilarStrictResult;
  private strictMinPrice?: number;
  private floorPrice?: number;
  private ceilingPrice?: number;
  private sweepPriceMin?: number;
  private sweepExhausted = false;
  private relaxedCount = 0;
  private staircaseCount = 0;
  private deeperCount = 0;
  private craftCount = 0;

  constructor(
    private readonly draft: SimilarSearchDraft,
    private readonly deps: SimilarRunDeps,
    continuation?: SimilarRunContinuation,
  ) {
    this.now = deps.now ?? Date.now;
    this.budgetCurrency = budgetAxisCurrency(draft);
    this.sameCurrency = this.budgetCurrency;
    this.weightProvider = deps.weightProvider ?? defaultWeightProvider;
    this.evaluator = deps.candidateEvaluator ?? defaultCandidateEvaluator;
    this.weighting = this.weightProvider.weigh({
      draft,
      samples: [],
      englishStatText: deps.englishStatText,
    });
    this.maxSearches = continuation
      ? SIMILAR_RUN_LIMITS.deeperSearches
      : SIMILAR_RUN_LIMITS.searches;
    this.maxNewFetched = continuation
      ? SIMILAR_RUN_LIMITS.deeperFetched
      : SIMILAR_RUN_LIMITS.fetched;
    if (continuation) {
      continuation.fetchedEntries.forEach((entry) => this.fetched.set(entry.id, entry));
      this.probes.push(...continuation.probes.map((probe) => ({ ...probe })));
      this.activeCountMin = continuation.countMin;
      this.countFloor = continuation.countFloor ?? 'soft';
      this.sameCurrency = this.budgetCurrency ?? continuation.sameCurrency;
      this.strictStoppedEarly = continuation.strictStoppedEarly;
      this.strictResult = continuation.strictResult;
      this.strictMinPrice = continuation.strictMinPrice;
      this.floorPrice = continuation.floorPrice;
      this.ceilingPrice = continuation.ceilingPrice;
      this.sweepPriceMin = continuation.sweepPriceMin;
      this.sweepExhausted = Boolean(continuation.sweepExhausted);
      this.relaxedCount = continuation.relaxedCount;
      this.staircaseCount = continuation.staircaseCount;
      this.deeperCount = continuation.deeperCount;
      this.craftCount = continuation.craftCount ?? 0;
    }
  }

  private emit(event: SimilarRunEvent): void {
    this.deps.onEvent?.(event);
  }

  private checkAborted(): void {
    if (this.deps.signal?.aborted) throw new RunStop('aborted');
  }

  private remainingSearches(): number {
    return Math.max(0, this.maxSearches - this.searches);
  }

  private remainingFetchBudget(): number {
    return Math.max(0, this.maxNewFetched - this.newFetchedCount);
  }

  /** 計算指定查詢結構下保留的參考詞綴數量與 100% 達標時的加權總和 */
  private keptReferenceMetrics(options: SearchCallOptions): { count: number; weightSum: number } {
    const reference = this.draft.stats.filter((stat) => stat.role === 'reference');
    if (reference.length === 0) return { count: 0, weightSum: 0 };
    const { dropped } = buildSimilarSearchQuery(this.draft, options);
    const droppedSet = new Set(dropped);
    const kept = reference.filter((stat) => !droppedSet.has(stat.key));
    const weighting = options.weighting ?? this.weighting;
    const weightSum = kept.reduce(
      (sum, stat) =>
        sum +
        referenceWeightAtTarget(stat, this.draft.category, {
          statWeights: weighting.multipliers,
          ...(weighting.divisors ? { statDivisors: weighting.divisors } : {}),
        }),
      0,
    );
    return { count: kept.length, weightSum };
  }

  /**
   * 同幣別價格軸：單一通貨預算直接鎖定該通貨；否則沒有匯率時，從已取回的帶價樣本判定過半的通貨。
   * 等值預算沒有匯率時不判定（官方篩選以基準通貨計，同幣別階梯會跟預算單位不一致）。
   */
  private resolveSameCurrency(): string | undefined {
    if (this.budgetCurrency) return this.budgetCurrency;
    if (this.deps.priceInBase || activeBudget(this.draft)) return undefined;
    this.sameCurrency ??= dominantListingCurrency(this.fetched.values());
    return this.sameCurrency;
  }

  private hasPriceAxis(): boolean {
    return (
      Boolean(this.budgetCurrency) ||
      Boolean(this.deps.priceInBase) ||
      this.resolveSameCurrency() !== undefined
    );
  }

  private priceAxis(): SimilarPriceAxis | undefined {
    if (this.budgetCurrency) return { currency: this.budgetCurrency, source: 'same-currency' };
    if (this.deps.priceInBase) {
      return { currency: baseCurrencyOf(this.draft.version), source: 'rates' };
    }
    return this.sameCurrency ? { currency: this.sameCurrency, source: 'same-currency' } : undefined;
  }

  /** 價格軸上的價格：有匯率時換算成官方基準通貨，否則為同幣別標價 */
  private basePriceOf(entry: FetchedResult): number | undefined {
    if (this.deps.priceInBase && !this.budgetCurrency) {
      const price = this.deps.priceInBase(entry);
      return price !== undefined && Number.isFinite(price) && price > 0 ? price : undefined;
    }
    const currency = this.resolveSameCurrency();
    const price = currency ? listingPriceOf(entry) : undefined;
    return price && price.currency === currency ? price.amount : undefined;
  }

  private collectPricedSamples(): MarketWeightSample[] {
    const samples: MarketWeightSample[] = [];
    for (const entry of this.fetched.values()) {
      const price = this.basePriceOf(entry);
      if (price !== undefined) samples.push({ item: entry.item, price });
    }
    return samples;
  }

  /** 以目前所有帶價樣本向 WeightProvider 重新取得查詢權重（預設：Tier × 動態市場權重） */
  private refreshCombinedWeights(): StatWeighting {
    const samples = this.collectPricedSamples();
    this.weighting = this.weightProvider.weigh({
      draft: this.draft,
      samples,
      englishStatText: this.deps.englishStatText,
    });
    if (this.weighting.marketWeights) this.marketWeights = this.weighting.marketWeights;
    return this.weighting;
  }

  private recordProbe(
    cap: number | undefined,
    results: readonly ScoredResult<FetchedResult>[],
  ): void {
    if (cap === undefined || !Number.isFinite(cap) || cap <= 0) return;
    const bestSimilarity = results.reduce((best, item) => Math.max(best, item.similarity), 0);
    this.probes.push({ cap: Math.ceil(cap), bestSimilarity });
  }

  private pricesOf(results: readonly ScoredResult<FetchedResult>[]): number[] {
    const prices: number[] = [];
    for (const item of results) {
      const price = this.basePriceOf(item.entry);
      if (price !== undefined) prices.push(price);
    }
    return prices;
  }

  private queryFor(options: SearchCallOptions, weighting: StatWeighting = this.weighting) {
    const hasPriceFilter = options.priceMin !== undefined || options.priceMax !== undefined;
    return buildSimilarSearchQuery(this.draft, {
      phase: options.phase,
      ...(options.weightMin !== undefined ? { weightMin: options.weightMin } : {}),
      ...(options.countMin !== undefined ? { countMin: options.countMin } : {}),
      ...(options.priceMin !== undefined ? { priceMin: options.priceMin } : {}),
      ...(options.priceMax !== undefined ? { priceMax: options.priceMax } : {}),
      ...(options.sort ? { sort: options.sort } : {}),
      statWeights: weighting.multipliers,
      ...(weighting.divisors ? { statDivisors: weighting.divisors } : {}),
      countFloor: this.countFloor,
      ...(this.deps.softFloors ? { softFloors: this.deps.softFloors } : {}),
      ...(hasPriceFilter && this.sameCurrency ? { priceCurrency: this.sameCurrency } : {}),
      ...(options.craft ? { craft: options.craft } : {}),
    });
  }

  /**
   * 放寬查詢的條件是否跟嚴格搜尋一模一樣：只有 1～2 條參考詞綴（不少要一條）、
   * 門檻又都是使用者親手設的（不套軟下限）時會發生，這時再搜一次只會拿到同一份結果。
   */
  private sameAsStrict(options: SearchCallOptions): boolean {
    const rowsOf = (body: Record<string, unknown>) =>
      JSON.stringify(
        batchFilterRows(this.draft, batchFiltersOf(body)).map((row) => [
          row.key,
          row.status,
          row.batch,
        ]),
      );
    return rowsOf(this.queryFor(options).body) === rowsOf(this.queryFor({ phase: 'strict' }).body);
  }

  private async search(
    options: SearchCallOptions,
  ): Promise<{ response: SimilarSearchResponse; criteria: SimilarBatchCriteria }> {
    if (this.searches >= this.maxSearches) throw new RunStop('search-limit');
    this.checkAborted();
    const weighting = options.weighting ?? this.weighting;
    const query = this.queryFor(options, weighting);
    this.dropped = query.dropped;
    const hasWeightGroup = (query.body.query as { stats: { type: string }[] }).stats.some(
      (group) => group.type === 'weight',
    );
    const referenceCount =
      this.draft.stats.filter((stat) => stat.role === 'reference').length - (options.craft ? 1 : 0);
    const requiredCount = this.draft.stats.filter((stat) => stat.role === 'required').length;
    const propertyCount = this.draft.properties.filter((property) => property.enabled).length;
    const sortRecord = query.body.sort as Record<string, unknown> | undefined;
    const sort: 'price' | 'weight' = sortRecord && 'statgroup.0' in sortRecord ? 'weight' : 'price';
    const criteria: SimilarBatchCriteria = {
      sort,
      keptReferenceCount: Math.max(0, referenceCount - query.dropped.length),
      requiredCount,
      strictThresholds: options.phase === 'strict' || options.phase === 'craft',
      propertyCount,
      usedMarketWeights: hasWeightGroup && weighting.usedMarketWeights,
      droppedCount: query.dropped.length,
      ...(options.craft ? { craftAffix: options.craft.affix } : {}),
      filterRows: batchFilterRows(this.draft, batchFiltersOf(query.body)),
    };
    this.searches += 1;
    this.emit({
      type: 'searching',
      at: this.now(),
      phase: options.phase,
      search: this.searches,
      maxSearches: this.maxSearches,
      ...(options.weightMin !== undefined ? { weightMin: options.weightMin } : {}),
      ...(options.countMin !== undefined ? { countMin: options.countMin } : {}),
      ...(options.priceMin !== undefined ? { priceMin: options.priceMin } : {}),
      ...(options.priceMax !== undefined ? { priceMax: options.priceMax } : {}),
    });
    const outcome = await this.deps.transport.search(query.body, this.deps.signal);
    this.checkAborted();
    if (!outcome.ok)
      throw new RunStop(outcome.rateLimited ? 'rate-limited' : 'error', outcome.error);
    return { response: outcome.data, criteria };
  }

  /** 執行一次加權排序查詢，若被官方截在 10,000 筆則依當下權重尺度拉高一次 `weightMin` 防截斷 */
  private async searchUnclippedWeighted(
    options: SearchCallOptions,
    countMin: number | undefined,
  ): Promise<{
    response: SimilarSearchResponse;
    criteria: SimilarBatchCriteria;
    weightMin?: number;
  }> {
    let { response, criteria } = await this.search(options);
    let weightMin = options.weightMin;
    if (response.total >= SIMILAR_RUN_LIMITS.clipped && this.remainingSearches() > 0) {
      const metrics = this.keptReferenceMetrics(options);
      const countShare = countMin !== undefined && metrics.count > 0 ? countMin / metrics.count : 1;
      const raisedMin = roundMin(metrics.weightSum * (this.draft.tolerance / 100) * countShare);
      if (raisedMin > 0) {
        const unclipped = await this.search({ ...options, weightMin: raisedMin });
        if (unclipped.response.total > 0) {
          response = unclipped.response;
          criteria = unclipped.criteria;
          weightMin = raisedMin;
        }
      }
    }
    return { response, criteria, ...(weightMin !== undefined ? { weightMin } : {}) };
  }

  /**
   * 探測地板價（`count` + `price: asc`）：0 筆且可再放寬時自動降 `countMin - 1` 重試一次，
   * 並寫入批次與地板價探點。仍 0 筆時回傳 undefined。
   */
  private async probeFloor(
    phase: 'floor' | 'deeper',
    initialCountMin: number | undefined,
  ): Promise<{ response: SimilarSearchResponse; countMin: number | undefined } | undefined> {
    // 條件跟嚴格一樣的查詢不送出：嚴格有結果就沒有新東西可找，嚴格 0 筆才繼續往下放寬
    const attempt = async (count: number | undefined) => {
      const options: SearchCallOptions = {
        phase,
        ...(count !== undefined ? { countMin: count } : {}),
        sort: 'price',
      };
      if (this.strictResult && this.sameAsStrict(options)) {
        return { total: this.strictResult.total, found: undefined };
      }
      const found = await this.search(options);
      return { total: found.response.total, found };
    };
    let countMin = initialCountMin;
    this.activeCountMin = countMin;
    let outcome = await attempt(countMin);
    // 軟下限擋掉所有物品時，先在同一個 countMin 拿掉每條詞綴的數值下限重查，再考慮少要求一條
    if (outcome.total === 0 && countMin !== undefined && this.countFloor === 'soft') {
      this.countFloor = 'none';
      outcome = await attempt(countMin);
    }
    if (outcome.total === 0 && countMin !== undefined && countMin > 1) {
      countMin -= 1;
      this.activeCountMin = countMin;
      outcome = await attempt(countMin);
    }
    if (!outcome.found) return undefined;
    const { response, criteria } = outcome.found;
    if (response.total === 0) return undefined;
    const { scored, pageScored } = await this.addBatch(phase, response, { countMin, criteria });
    const floorPrices = this.pricesOf(pageScored);
    if (floorPrices.length > 0) {
      this.floorPrice = Math.min(...floorPrices);
      this.sweepPriceMin = Math.floor(Math.max(...floorPrices)) + 1;
      this.sweepExhausted = response.total <= SIMILAR_RUN_LIMITS.page;
      this.recordProbe(this.floorPrice, scored);
    }
    return { response, countMin };
  }

  /** 在 `[floorPrice, upperPrice]` 之間掃描等比預算上限階梯 */
  private async scanStaircase(
    phase: 'staircase' | 'deeper',
    floorPrice: number | undefined,
    upperPrice: number | undefined,
    countMin: number | undefined,
    weighting: StatWeighting,
  ): Promise<void> {
    if (
      floorPrice === undefined ||
      upperPrice === undefined ||
      this.remainingSearches() === 0 ||
      this.remainingFetchBudget() === 0
    ) {
      return;
    }
    const caps = computeStaircaseCaps(floorPrice, upperPrice, this.remainingSearches());
    for (const cap of caps) {
      if (this.remainingSearches() === 0 || this.remainingFetchBudget() === 0) break;
      const { response, criteria } = await this.search({
        phase,
        ...(countMin !== undefined ? { countMin } : {}),
        priceMax: cap,
        weighting,
        sort: 'weight',
      });
      const { scored } = await this.addBatch(phase, response, {
        countMin,
        priceMax: cap,
        criteria,
      });
      this.recordProbe(cap, scored);
    }
  }

  /**
   * 取這次搜尋前面還沒取過的物品（單次 fetch 最多 10 筆），並排成一批。
   * 回傳 `scored`（本次所有可顯示項目）與 `pageScored`（本次實際新抓的那一頁，若無新抓則取前 10 筆），
   * 避免 `price.min` 外掃被先前已抓過的高價裝誤拉游標。
   */
  private async addBatch(
    kind: SimilarBatchKind,
    response: SimilarSearchResponse,
    meta: BatchMeta = {},
  ): Promise<{ scored: ScoredResult<FetchedResult>[]; pageScored: ScoredResult<FetchedResult>[] }> {
    const budget = this.remainingFetchBudget();
    const wanted = response.result
      .filter((id) => !this.fetched.has(id))
      .slice(0, Math.min(budget, meta.fetchCap ?? SIMILAR_RUN_LIMITS.page));
    const wantedSet = new Set(wanted);
    // 官方 `/fetch` 一次最多 10 筆：超過時分頁取
    for (let start = 0; start < wanted.length; start += SIMILAR_RUN_LIMITS.page) {
      const chunk = wanted.slice(start, start + SIMILAR_RUN_LIMITS.page);
      const chunkSet = new Set(chunk);
      this.checkAborted();
      const outcome = await this.deps.transport.fetch(chunk, response.id, this.deps.signal);
      this.checkAborted();
      if (!outcome.ok)
        throw new RunStop(outcome.rateLimited ? 'rate-limited' : 'error', outcome.error);
      const results = outcome.data.filter((entry) => chunkSet.has(entry.id));
      results.forEach((entry) => {
        if (!this.fetched.has(entry.id)) {
          this.fetched.set(entry.id, entry);
          this.newFetchedCount += 1;
        }
      });
      this.deps.remember?.(results, response.id);
    }
    const shown = response.result.flatMap((id) => {
      const entry = this.fetched.get(id);
      return entry ? [entry] : [];
    });
    if (shown.length === 0) return { scored: [], pageScored: [] };
    const scored = await Promise.all(shown.map((entry) => this.score(entry)));
    this.checkAborted();
    const pageScored =
      wantedSet.size > 0
        ? scored.filter((item) => wantedSet.has(item.id))
        : scored.slice(0, SIMILAR_RUN_LIMITS.page);
    this.pushBatch(this.buildBatch(kind, response, scored, meta));
    return { scored, pageScored };
  }

  private buildBatch(
    kind: SimilarBatchKind,
    response: SimilarSearchResponse,
    results: ScoredResult<FetchedResult>[],
    meta: BatchMeta,
  ): SimilarBatch {
    let key: string = kind;
    let stepIndex: number | undefined;
    if (kind === 'relaxed') {
      stepIndex = ++this.relaxedCount;
      key = `relaxed-${stepIndex}`;
    } else if (kind === 'staircase') {
      stepIndex = ++this.staircaseCount;
      key = `staircase-${stepIndex}`;
    } else if (kind === 'deeper') {
      stepIndex = ++this.deeperCount;
      key = `deeper-${stepIndex}`;
    } else if (kind === 'craft') {
      stepIndex = ++this.craftCount;
      key = `craft-${stepIndex}`;
    }
    const priceMin = normalizePriceMin(meta.priceMin);
    const priceMax = cappedByBudget(this.draft, normalizePriceMax(meta.priceMax));
    const criteria = kind === 'similarity' ? undefined : meta.criteria;
    const priceCurrency = this.sameCurrency ?? baseCurrencyOf(this.draft.version);
    return {
      key,
      kind,
      ...(stepIndex !== undefined ? { stepIndex } : {}),
      searchId: response.id,
      total: response.total,
      inexact: Boolean(response.inexact),
      ...(meta.weightMin !== undefined ? { weightMin: meta.weightMin } : {}),
      ...(meta.countMin !== undefined ? { countMin: meta.countMin } : {}),
      ...(priceMin !== undefined ? { priceMin } : {}),
      ...(priceMax !== undefined ? { priceMax } : {}),
      ...(priceMin !== undefined || priceMax !== undefined ? { priceCurrency } : {}),
      ...(criteria ? { criteria } : {}),
      ...(meta.craft ? { craft: meta.craft } : {}),
      results,
    };
  }

  /** PoE 1 的 CraftPlanner；PoE 2 一律不加工 */
  private craftPlanner() {
    return this.draft.version === 'poe1' ? this.deps.craftPlanner : undefined;
  }

  /**
   * CraftPlanner → CandidateEvaluator（每件只評估一次，彙整批次重用）：
   * PoE 1 先找出最佳 Craft Plan，再以加工後的狀態評估 Similarity。
   */
  private async evaluate(entry: FetchedResult): Promise<CandidateEvaluation> {
    const cached = this.evaluations.get(entry.id);
    if (cached) return cached;
    const plan = this.craftPlanner()?.plan(this.draft, entry);
    const evaluation = await this.evaluator.evaluate(this.draft, entry, {
      englishStatText: this.deps.englishStatText,
      ...(plan ? { craftPlan: plan } : {}),
    });
    const craftPlan = evaluation.craftPlan ?? plan;
    const stored: CandidateEvaluation = {
      similarity: evaluation.similarity,
      excess: evaluation.excess,
      marks: evaluation.marks,
      ...(craftPlan ? { craftPlan } : {}),
    };
    this.evaluations.set(entry.id, stored);
    return stored;
  }

  private async score(entry: FetchedResult): Promise<ScoredResult<FetchedResult>> {
    const { similarity, excess, marks, craftPlan } = await this.evaluate(entry);
    return { id: entry.id, entry, similarity, excess, marks, ...(craftPlan ? { craftPlan } : {}) };
  }

  private pushBatch(batch: SimilarBatch): void {
    this.batches.push(batch);
    this.resolveSameCurrency();
    const priceAxis = this.priceAxis();
    this.emit({ type: 'batch', at: this.now(), batch, ...(priceAxis ? { priceAxis } : {}) });
  }

  private captureStrictPrice(scored: readonly ScoredResult<FetchedResult>[]): void {
    const prices = this.pricesOf(scored);
    if (prices.length === 0) return;
    this.strictMinPrice = Math.min(...prices);
    this.recordProbe(this.strictMinPrice, scored);
  }

  /** 回傳結束原因表示嚴格搜尋已結束整次執行；回傳 undefined 表示改走放寬／階梯策略 */
  private async runStrict(): Promise<SimilarStopReason | undefined> {
    if (this.draft.goal !== 'upgrade') {
      // 同級模式採價格由低到高排序，不會被 10,000 筆截斷成高配裝：命中 ≥ 10 筆時只再跑 craft 探測就結束
      const { response, criteria } = await this.search({ phase: 'strict' });
      this.strictResult = {
        id: response.id,
        result: response.result,
        total: response.total,
        ...(response.inexact ? { inexact: true } : {}),
        criteria,
      };
      const { scored } = await this.addBatch('strict', response, { criteria });
      this.captureStrictPrice(scored);
      const enough = response.total >= SIMILAR_RUN_LIMITS.enough;
      await this.runCraftProbes(enough);
      if (enough) {
        this.strictStoppedEarly = true;
        return 'enough';
      }
      return undefined;
    }

    const { count: referenceCount, weightSum } = this.keptReferenceMetrics({ phase: 'strict' });
    const baseLo = roundMin((weightSum * this.draft.tolerance) / 100);
    let lo = baseLo > 0 ? baseLo : weightSum;
    let hi = Infinity;
    let weightMin: number | undefined;
    let clipped:
      | {
          response: SimilarSearchResponse;
          weightMin?: number;
          criteria: SimilarBatchCriteria;
        }
      | undefined;
    for (;;) {
      const attempt = await this.search({
        phase: 'strict',
        ...(weightMin !== undefined ? { weightMin } : {}),
      }).catch((error: unknown) => {
        if (clipped && error instanceof RunStop && error.reason === 'search-limit')
          return undefined;
        throw error;
      });
      if (!attempt) break;
      const { response, criteria } = attempt;
      const isClipped = response.total >= SIMILAR_RUN_LIMITS.clipped;
      if (response.total >= SIMILAR_RUN_LIMITS.enough && !isClipped) {
        const { scored } = await this.addBatch('strict', response, { weightMin, criteria });
        this.captureStrictPrice(scored);
        this.strictStoppedEarly = true;
        return 'enough';
      }
      if (isClipped && referenceCount > 0) {
        clipped = {
          response,
          ...(weightMin !== undefined ? { weightMin } : {}),
          criteria,
        };
        lo = weightMin ?? lo;
        weightMin = nextWeightMin(lo, hi, STRICT_RAISE);
        continue;
      }
      if (clipped && weightMin !== undefined) {
        hi = weightMin;
        weightMin = nextWeightMin(lo, hi, STRICT_RAISE);
        continue;
      }
      const { scored } = await this.addBatch('strict', response, { weightMin, criteria });
      this.captureStrictPrice(scored);
      if (isClipped) {
        this.strictStoppedEarly = true;
        return 'enough';
      }
      return undefined;
    }
    if (!clipped) return undefined;
    const { scored } = await this.addBatch('strict', clipped.response, {
      weightMin: clipped.weightMin,
      criteria: clipped.criteria,
    });
    this.captureStrictPrice(scored);
    return 'search-limit';
  }

  /**
   * PoE 1 craft 探測（最多 2 個）：每個拿掉一條可由工藝台補足的參考詞綴，改要求同類詞綴有空位或可重做的工藝詞綴，
   * 限定未汙染、未鏡像；嚴格搜尋有帶價結果時以嚴格最低價為價格上限，只找比成品便宜的半成品。
   * 嚴格搜尋已達標時（最多共 3 次搜尋）每批抓滿一頁，否則每批少抓一些，把 fetch 預算留給地板 / 頂配 / 階梯。
   */
  private async runCraftProbes(strictEnough: boolean): Promise<void> {
    const planner = this.craftPlanner();
    if (!planner) return;
    const probes = planner.probes(this.draft).slice(0, SIMILAR_RUN_LIMITS.craftProbes);
    const priceMax = this.strictMinPrice;
    for (const probe of probes) {
      if (this.remainingSearches() === 0 || this.remainingFetchBudget() === 0) break;
      const craft: SimilarCraftProbeTarget = {
        statKey: probe.statKey,
        affix: probe.affix,
        ...(probe.propertyMinimums ? { propertyMinimums: probe.propertyMinimums } : {}),
      };
      const { response, criteria } = await this.search({
        phase: 'craft',
        craft,
        ...(priceMax !== undefined ? { priceMax } : {}),
        sort: 'price',
      });
      await this.addBatch('craft', response, {
        criteria,
        craft,
        ...(priceMax !== undefined ? { priceMax } : {}),
        ...(strictEnough ? {} : { fetchCap: SIMILAR_RUN_LIMITS.craftPage }),
      });
    }
  }

  /**
   * 同級模式放寬流程（借鏡 Almost）：
   * 1. 地板價探測（`floor`：`count(N-1)` + `price: asc`）
   * 2. 頂配探測（`ceiling`：`weight` + `count(N-1)` + `statgroup.0: desc`，含防 10k 截斷保護）
   * 3. 依樣本動態計算市場權重
   * 4. 預算上限階梯（`staircase`：在地板價與頂配價間以等比 `price.max` 逐階查各預算最佳解）
   */
  private async runComparableStaircase(): Promise<SimilarStopReason> {
    const rawRefCount = this.draft.stats.filter((stat) => stat.role === 'reference').length;
    const initialMetrics = this.keptReferenceMetrics({
      phase: 'ceiling',
      countMin: defaultCountMin(rawRefCount),
    });
    if (initialMetrics.count === 0) return 'exhausted';

    const floor = await this.probeFloor('floor', defaultCountMin(initialMetrics.count));
    if (!floor) return 'exhausted';
    // 整個市集在此 countMin 下不超過 10 筆，已全部撈完，不必再發頂配與階梯搜尋
    if (
      floor.response.total <= SIMILAR_RUN_LIMITS.page ||
      this.remainingSearches() === 0 ||
      this.remainingFetchBudget() === 0
    ) {
      return 'enough';
    }

    const {
      response: ceilingResponse,
      criteria: ceilingCriteria,
      weightMin: ceilingWeightMin,
    } = await this.searchUnclippedWeighted(
      {
        phase: 'ceiling',
        ...(floor.countMin !== undefined ? { countMin: floor.countMin } : {}),
      },
      floor.countMin,
    );
    const { scored: ceilingScored } = await this.addBatch('ceiling', ceilingResponse, {
      countMin: floor.countMin,
      weightMin: ceilingWeightMin,
      criteria: ceilingCriteria,
    });
    const ceilingPrices = this.pricesOf(ceilingScored);
    if (ceilingPrices.length > 0) {
      this.ceilingPrice = medianOf(ceilingPrices) ?? Math.max(...ceilingPrices);
      this.recordProbe(this.ceilingPrice, ceilingScored);
    }

    const combinedWeights = this.refreshCombinedWeights();
    await this.scanStaircase(
      'staircase',
      this.floorPrice,
      this.ceilingPrice,
      floor.countMin,
      combinedWeights,
    );
    return 'enough';
  }

  /**
   * 升級模式放寬流程：保留必要 stat，加入 `count(N-1)` 防止偏科，
   * 在進入二分法前先固定本次動態市場權重（確保 `lo`/`hi` 尺度單調一致），再避開 10,000 筆截斷。
   */
  private async runUpgradeRelaxed(): Promise<SimilarStopReason> {
    const rawRefCount = this.draft.stats.filter((stat) => stat.role === 'reference').length;
    if (rawRefCount === 0) return 'exhausted';
    const combinedWeights = this.fetched.size > 0 ? this.refreshCombinedWeights() : undefined;
    let countMin = defaultCountMin(rawRefCount);
    const initialMetrics = this.keptReferenceMetrics({
      phase: 'relaxed',
      ...(countMin !== undefined ? { countMin } : {}),
      ...(combinedWeights ? { weighting: combinedWeights } : {}),
    });
    if (initialMetrics.count === 0) return 'exhausted';
    countMin = defaultCountMin(initialMetrics.count);
    this.activeCountMin = countMin;

    let lo = 0;
    let hi = Infinity;
    let weightMin = roundMin((initialMetrics.weightSum * this.draft.tolerance) / 100);
    for (;;) {
      const { response, criteria } = await this.search({
        phase: 'relaxed',
        weightMin,
        ...(countMin !== undefined ? { countMin } : {}),
        ...(combinedWeights ? { weighting: combinedWeights } : {}),
      });
      const { scored } = await this.addBatch('relaxed', response, {
        weightMin,
        countMin,
        criteria,
      });
      const prices = this.pricesOf(scored);
      if (prices.length > 0) this.recordProbe(medianOf(prices), scored);

      if (response.total >= SIMILAR_RUN_LIMITS.clipped) {
        lo = weightMin;
        weightMin = nextWeightMin(lo, hi, RELAXED_RAISE);
      } else if (response.total >= SIMILAR_RUN_LIMITS.enough) {
        return 'enough';
      } else if (
        response.total === 0 &&
        countMin !== undefined &&
        lo === 0 &&
        this.countFloor === 'soft'
      ) {
        // 軟下限擋掉所有物品：同一個 countMin 與 weightMin 拿掉每條詞綴的數值下限重查
        this.countFloor = 'none';
      } else if (response.total === 0 && countMin !== undefined && countMin > 1 && lo === 0) {
        // 目前 countMin 過嚴導致 0 筆時降 1 條詞綴重試，避免把 weightMin 降到接近 0 仍無解
        countMin -= 1;
        this.activeCountMin = countMin;
        hi = Infinity;
        weightMin = roundMin(
          (initialMetrics.weightSum * (this.draft.tolerance / 100) * countMin) /
            initialMetrics.count,
        );
      } else {
        hi = weightMin;
        const next = nextWeightMin(lo, hi, RELAXED_RAISE);
        if (next === weightMin) return 'exhausted';
        weightMin = next;
      }
    }
  }

  private nextSweepMin(): number | undefined {
    if (!this.hasPriceAxis() || this.sweepExhausted || this.activeCountMin === undefined) {
      return undefined;
    }
    const candidate =
      this.sweepPriceMin ??
      (this.floorPrice !== undefined ? Math.floor(this.floorPrice) + 1 : undefined);
    if (candidate === undefined || !Number.isFinite(candidate) || candidate <= 0) return undefined;
    const ceiling = this.sweepCeiling();
    if (ceiling !== undefined && candidate >= ceiling) return undefined;
    return candidate;
  }

  /** 外掃的上界：頂配價與預算（此時與價格軸同單位）取較低者 */
  private sweepCeiling(): number | undefined {
    const budget = activeBudget(this.draft)?.max;
    if (budget === undefined) return this.ceilingPrice;
    return this.ceilingPrice === undefined ? budget : Math.min(this.ceilingPrice, budget);
  }

  /** `price.min` 外掃：在同一 `countMin` 下往較高價位掃出第 11～30+ 筆尚未看過的候選裝 */
  private async sweepOutward(): Promise<boolean> {
    let cursor = this.nextSweepMin();
    if (cursor === undefined) return false;
    let ranAny = false;
    while (this.remainingSearches() > 0 && this.remainingFetchBudget() > 0) {
      const ceiling = this.sweepCeiling();
      if (ceiling !== undefined && cursor >= ceiling) {
        this.sweepExhausted = true;
        break;
      }
      const { response, criteria } = await this.search({
        phase: 'deeper',
        countMin: this.activeCountMin,
        priceMin: cursor,
        sort: 'price',
      });
      ranAny = true;
      if (response.total === 0) {
        this.sweepExhausted = true;
        break;
      }
      const { scored, pageScored } = await this.addBatch('deeper', response, {
        countMin: this.activeCountMin,
        priceMin: cursor,
        criteria,
      });
      const prices = this.pricesOf(pageScored);
      if (prices.length > 0) {
        const maxSeen = Math.max(...prices);
        this.recordProbe(maxSeen, pageScored.length > 0 ? pageScored : scored);
        cursor = maxSeen >= cursor ? Math.floor(maxSeen) + 1 : Math.ceil(cursor * 1.5);
      } else {
        cursor = Math.ceil(cursor * 1.5);
      }
      this.sweepPriceMin = cursor;
      if (response.total <= SIMILAR_RUN_LIMITS.page) {
        this.sweepExhausted = true;
        break;
      }
    }
    return ranAny;
  }

  /**
   * 放寬條件跟嚴格一樣時的深入：不再搜尋，往後取嚴格結果清單裡還沒抓的物品
   * （官方一次回傳最多 100 筆 ID，嚴格只抓了最便宜的一頁）。
   */
  private async pageStrict(): Promise<SimilarStopReason> {
    const strict = this.strictResult;
    if (!strict || strict.result.every((id) => this.fetched.has(id))) {
      this.strictStoppedEarly = false;
      return 'exhausted';
    }
    await this.addBatch(
      'deeper',
      {
        id: strict.id,
        result: strict.result,
        total: strict.total,
        ...(strict.inexact ? { inexact: true } : {}),
      },
      { criteria: strict.criteria, fetchCap: SIMILAR_RUN_LIMITS.deeperFetched },
    );
    this.strictStoppedEarly = strict.result.some((id) => !this.fetched.has(id));
    return 'enough';
  }

  /**
   * 放寬條件跟嚴格一樣、嚴格的全部結果也都抓過了：同樣條件換價位帶或外掃都找不到新物品。
   * 嚴格超過 100 筆（官方只回前 100 個 ID）時仍可以用價位帶往下找。
   */
  private strictFullyCovered(): boolean {
    const strict = this.strictResult;
    if (!strict || strict.total > strict.result.length) return false;
    if (strict.result.some((id) => !this.fetched.has(id))) return false;
    return this.sameAsStrict({
      phase: 'deeper',
      ...(this.activeCountMin !== undefined ? { countMin: this.activeCountMin } : {}),
      sort: 'price',
    });
  }

  /** 手動觸發的「深入搜尋（Search Deeper）」流程 */
  private async runDeeper(): Promise<SimilarStopReason> {
    const rawRefCount = this.draft.stats.filter((stat) => stat.role === 'reference').length;
    if (rawRefCount === 0) return 'exhausted';

    // 情況 1：前次在嚴格搜尋即達標停止 → 改探地板價與低於嚴格最低價的預算階梯
    if (this.strictStoppedEarly) {
      this.strictStoppedEarly = false;
      const initialMetrics = this.keptReferenceMetrics({
        phase: 'deeper',
        countMin: defaultCountMin(rawRefCount),
        sort: 'price',
      });
      if (initialMetrics.count === 0) return 'exhausted';
      const countMin = defaultCountMin(initialMetrics.count);
      if (
        this.strictResult &&
        this.sameAsStrict({
          phase: 'deeper',
          ...(countMin !== undefined ? { countMin } : {}),
          sort: 'price',
        })
      ) {
        return this.pageStrict();
      }
      const floor = await this.probeFloor('deeper', countMin);
      if (!floor) return 'exhausted';
      if (floor.response.total <= SIMILAR_RUN_LIMITS.page) return 'enough';
      const combinedWeights = this.refreshCombinedWeights();
      await this.scanStaircase(
        'deeper',
        this.floorPrice,
        this.strictMinPrice ?? this.ceilingPrice,
        floor.countMin,
        combinedWeights,
      );
      return 'enough';
    }

    if (this.strictFullyCovered()) return 'exhausted';

    // 情況 2：挑出相鄰價位帶中「相似度跳躍最大」的區間補查幾何中點
    const combinedWeights = this.refreshCombinedWeights();
    const gapCaps = pickDeeperCaps(this.probes, this.remainingSearches());
    if (gapCaps.length > 0) {
      for (const cap of gapCaps) {
        if (this.remainingSearches() === 0 || this.remainingFetchBudget() === 0) break;
        const { response, criteria } = await this.search({
          phase: 'deeper',
          ...(this.activeCountMin !== undefined ? { countMin: this.activeCountMin } : {}),
          priceMax: cap,
          weighting: combinedWeights,
          sort: 'weight',
        });
        const { scored } = await this.addBatch('deeper', response, {
          countMin: this.activeCountMin,
          priceMax: cap,
          criteria,
        });
        this.recordProbe(cap, scored);
      }
      return 'enough';
    }

    // 情況 3：以 `price.min` 往高價位外掃更多尚未看過的商品
    if (await this.sweepOutward()) {
      return 'enough';
    }

    // 情況 4：已無價位缺口與外掃空間 → 若 countMin 還大於 1，再放寬 1 條詞綴補查一次（含防 10k 截斷）
    if (this.activeCountMin !== undefined && this.activeCountMin > 1) {
      this.activeCountMin -= 1;
      this.sweepPriceMin = undefined;
      this.sweepExhausted = false;
      const { response, criteria, weightMin } = await this.searchUnclippedWeighted(
        {
          phase: 'deeper',
          countMin: this.activeCountMin,
          weighting: combinedWeights,
          sort: 'weight',
        },
        this.activeCountMin,
      );
      const { scored } = await this.addBatch('deeper', response, {
        countMin: this.activeCountMin,
        weightMin,
        criteria,
      });
      const prices = this.pricesOf(scored);
      if (prices.length > 0) this.recordProbe(medianOf(prices), scored);
      return 'enough';
    }

    return 'exhausted';
  }

  private computeCanSearchDeeper(reason: SimilarStopReason): boolean {
    if (reason === 'rate-limited' || reason === 'error') return false;
    const rawRefCount = this.draft.stats.filter((stat) => stat.role === 'reference').length;
    if (rawRefCount === 0) return false;
    if (this.strictStoppedEarly) return true;
    if (this.strictFullyCovered()) return false;
    if (pickDeeperCaps(this.probes, 1).length > 0) return true;
    if (this.nextSweepMin() !== undefined) return true;
    if (this.activeCountMin !== undefined && this.activeCountMin > 1) return true;
    return false;
  }

  private buildContinuation(): SimilarRunContinuation {
    return {
      fetchedEntries: [...this.fetched.values()],
      probes: this.probes.map((probe) => ({ ...probe })),
      ...(this.activeCountMin !== undefined ? { countMin: this.activeCountMin } : {}),
      countFloor: this.countFloor,
      ...(this.sameCurrency ? { sameCurrency: this.sameCurrency } : {}),
      strictStoppedEarly: this.strictStoppedEarly,
      ...(this.strictResult ? { strictResult: this.strictResult } : {}),
      ...(this.strictMinPrice !== undefined ? { strictMinPrice: this.strictMinPrice } : {}),
      ...(this.floorPrice !== undefined ? { floorPrice: this.floorPrice } : {}),
      ...(this.ceilingPrice !== undefined ? { ceilingPrice: this.ceilingPrice } : {}),
      ...(this.sweepPriceMin !== undefined ? { sweepPriceMin: this.sweepPriceMin } : {}),
      ...(this.sweepExhausted ? { sweepExhausted: true } : {}),
      deeperCount: this.deeperCount,
      relaxedCount: this.relaxedCount,
      staircaseCount: this.staircaseCount,
      craftCount: this.craftCount,
    };
  }

  /** 這次執行的價格來源（Price Axis）；同幣別只在沒有神聖石匯率時才需要判定 */
  private pricingSources(): PriceAxisSources {
    if (this.deps.priceInDivine) {
      return {
        divine: {
          priceOf: this.deps.priceInDivine,
          ...(this.deps.convertToDivine ? { convert: this.deps.convertToDivine } : {}),
        },
      };
    }
    const sameCurrency = this.resolveSameCurrency();
    return sameCurrency ? { sameCurrency } : {};
  }

  private async addSimilarityBatch(): Promise<void> {
    if (this.fetched.size === 0) return;
    const entries = [...this.fetched.values()];
    await Promise.all(entries.map((entry) => this.evaluate(entry)));
    const results = rankSimilarityBatch(this.draft, entries, {
      ...(this.deps.sortMode ? { sortMode: this.deps.sortMode } : {}),
      pricing: this.pricingSources(),
      evaluations: this.evaluations,
      englishStatText: this.deps.englishStatText,
    });
    this.pushBatch({
      key: 'similarity',
      kind: 'similarity',
      total: results.length,
      inexact: false,
      results,
    });
  }

  async run(mode: 'initial' | 'deeper'): Promise<SimilarRunResult> {
    let reason: SimilarStopReason;
    let error: string | undefined;
    try {
      if (mode === 'deeper') {
        reason = await this.runDeeper();
      } else {
        reason =
          (await this.runStrict()) ??
          (this.draft.goal === 'upgrade'
            ? await this.runUpgradeRelaxed()
            : await this.runComparableStaircase());
      }
    } catch (caught) {
      if (!(caught instanceof RunStop)) throw caught;
      reason = caught.reason;
      if (caught.message !== caught.reason) error = caught.message;
    }
    await this.addSimilarityBatch();
    const priceAxis = this.priceAxis();
    this.emit({ type: 'stopped', at: this.now(), reason, ...(error ? { error } : {}) });
    return {
      batches: this.batches,
      reason,
      ...(error ? { error } : {}),
      searches: this.searches,
      fetched: this.fetched.size,
      dropped: this.dropped,
      canSearchDeeper: this.computeCanSearchDeeper(reason),
      continuation: this.buildContinuation(),
      evaluations: new Map(this.evaluations),
      ...(this.marketWeights ? { marketWeights: this.marketWeights } : {}),
      ...(priceAxis ? { priceAxis } : {}),
    };
  }
}

export function runSimilarSearch(
  draft: SimilarSearchDraft,
  deps: SimilarRunDeps,
): Promise<SimilarRunResult> {
  return new SimilarRun(draft, deps).run('initial');
}

export function runDeeperSimilarSearch(
  draft: SimilarSearchDraft,
  continuation: SimilarRunContinuation,
  deps: SimilarRunDeps,
): Promise<SimilarRunResult> {
  return new SimilarRun(draft, deps, continuation).run('deeper');
}

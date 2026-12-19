/**
 * Similar Item Search 執行流程（ADR-0020 Decision 5）的外部介面：Trade transport、批次、事件與深入搜尋延續狀態。
 */
import type { CraftPlan, CraftPlanner } from './craft-types';
import type { SimilarBatchFilterRow } from './batch-filters';
import type { CurrencyConverter } from './currency';
import type { ScoredResult, SimilarityMark, SimilarSortMode } from './similarity';
import type {
  CraftAffix,
  SimilarBaseCurrency,
  SimilarCountFloor,
  SimilarCraftProbeTarget,
  SimilarSearchDraft,
  SimilarSearchPhase,
} from './types';
import type { MarketWeightSample } from './weights';

/** 價格軸的通貨：官方相對基準通貨，或沒有匯率時退回的同幣別（官方通貨代碼，例如 `divine`） */
export type SimilarPriceCurrency = SimilarBaseCurrency | (string & {});

/** 本次執行實際使用的價格軸：有匯率時換算成官方基準通貨，否則為同幣別退路 */
export interface SimilarPriceAxis {
  currency: SimilarPriceCurrency;
  source: 'rates' | 'same-currency';
}

/** 伺服器端 weight 群組的權重：每條參考 stat 的倍率與（選擇性的）分母 */
export interface StatWeighting {
  multipliers: Readonly<Record<string, number>>;
  /** 省略的 stat 採預設分母 `max(|target|, slotSoftCap)` */
  divisors?: Readonly<Record<string, number>>;
  /** 是否已依帶價樣本（或外部 Build Context）調整，供批次條件摘要 */
  usedMarketWeights: boolean;
  /** 動態市場權重本身（供診斷與測試） */
  marketWeights?: Record<string, number>;
}

export interface WeightProviderInput {
  draft: SimilarSearchDraft;
  /** 目前取回的帶價樣本（價格軸通貨）；執行一開始為空陣列 */
  samples: readonly MarketWeightSample[];
  englishStatText: (statId: string) => string | undefined;
}

/** 伺服器端查詢權重的 seam（ADR-0021 的 PoB 邊際權重從這裡接上） */
export interface WeightProvider {
  weigh(input: WeightProviderInput): StatWeighting;
}

/** 單件候選物品的本地評估結果 */
export interface CandidateEvaluation {
  similarity: number;
  excess: number;
  marks: Record<string, SimilarityMark>;
  /** 評估時採用的 Craft Plan（省略時沿用 CraftPlanner 給的方案） */
  craftPlan?: CraftPlan;
}

/** 本地候選評估的 seam（ADR-0021 的 ΔDPS／ΔEHP 從這裡接上）；可回傳 Promise */
export interface CandidateEvaluator {
  evaluate(
    draft: SimilarSearchDraft,
    entry: FetchedResult,
    context: {
      englishStatText: (statId: string) => string | undefined;
      /** PoE 1 CraftPlanner 為這件物品找到的最佳 Craft Plan；評估應以加工後的狀態計分 */
      craftPlan?: CraftPlan;
    },
  ): CandidateEvaluation | Promise<CandidateEvaluation>;
}

export type TransportOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; rateLimited: boolean; error: string; status?: number };

export interface SimilarSearchResponse {
  id: string;
  result: string[];
  total: number;
  inexact?: boolean;
}

/** `/fetch` 回應的一筆結果 */
export interface FetchedResult {
  id: string;
  item: unknown;
  listing?: unknown;
}

/** 官方 search 與 fetch；由頁面端用使用者自己的登入狀態送出，並經過限速閘門 */
export interface SimilarTradeTransport {
  search(
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<TransportOutcome<SimilarSearchResponse>>;
  fetch(
    ids: readonly string[],
    searchId: string,
    signal?: AbortSignal,
  ): Promise<TransportOutcome<FetchedResult[]>>;
}

export type SimilarBatchKind =
  | 'strict'
  | 'craft'
  | 'floor'
  | 'ceiling'
  | 'staircase'
  | 'relaxed'
  | 'deeper'
  | 'similarity';

/** 單一搜尋批次實際送出的查詢條件摘要，供 UI 說明本批次啟用了哪些條件 */
export interface SimilarBatchCriteria {
  /** 本批次官方排序方式 */
  sort: 'price' | 'weight';
  /** 實際帶入查詢的參考詞綴數（已扣除因複雜度略過者） */
  keptReferenceCount: number;
  /** 鎖定為必要的詞綴數 */
  requiredCount: number;
  /** 是否要求全部參考詞綴同時達到門檻（嚴格搜尋） */
  strictThresholds: boolean;
  /** 帶入查詢的武器／防具屬性篩選數 */
  propertyCount: number;
  /** 是否已套用依帶價樣本估算的動態市場權重 */
  usedMarketWeights: boolean;
  /** 因複雜度上限被略過的參考詞綴數 */
  droppedCount: number;
  /** craft 探測要求的空位 / 工藝位置（並限定未汙染、未鏡像） */
  craftAffix?: CraftAffix;
  /** 每條帶入的詞綴與啟用的屬性在這一批的實際條件，跟執行當時的草稿比對 */
  filterRows?: readonly SimilarBatchFilterRow[];
}

export interface SimilarBatch {
  /** 批次內唯一鍵：`strict`、`floor`、`ceiling`、`staircase-1`、`relaxed-1`、`deeper-1`、`similarity` */
  key: string;
  kind: SimilarBatchKind;
  /** 同類型多批次的序號（1 起跳），避免 UI 解析字串鍵 */
  stepIndex?: number;
  /** 來源搜尋的官方 id；依 Similarity 排序的那一批沒有 */
  searchId?: string;
  total: number;
  inexact: boolean;
  weightMin?: number;
  countMin?: number;
  /** 深入外掃套用的價格下限（以官方相對價格基準計） */
  priceMin?: number;
  /** 預算階梯／深入補查套用的價格上限（以官方相對價格基準計） */
  priceMax?: number;
  priceCurrency?: SimilarPriceCurrency;
  /** 本批次實際啟用的查詢條件摘要（彙整批次省略） */
  criteria?: SimilarBatchCriteria;
  /** craft 探測拿掉的參考詞綴與詞綴類型 */
  craft?: SimilarCraftProbeTarget;
  /** 依顯示順序；每筆都已取得物品 */
  results: ScoredResult<FetchedResult>[];
}

/** 一個已探測價位帶的最高相似度紀錄，供「深入搜尋」挑出跳躍最大的預算缺口 */
export interface SimilarPriceProbe {
  cap: number;
  bestSimilarity: number;
}

/** 供「深入搜尋（Search Deeper）」承接的執行狀態，不重複 fetch 已取過的物品 */
/** 嚴格搜尋的官方結果清單（最多 100 筆 ID）與條件摘要，深入時可直接往後取 */
export interface SimilarStrictResult {
  id: string;
  result: string[];
  total: number;
  inexact?: boolean;
  criteria: SimilarBatchCriteria;
}

export interface SimilarRunContinuation {
  fetchedEntries: FetchedResult[];
  probes: SimilarPriceProbe[];
  countMin?: number;
  /** `count` 群組的軟下限是否因查無結果而關閉 */
  countFloor?: SimilarCountFloor;
  /** 沒有匯率時鎖定的同幣別價格軸通貨 */
  sameCurrency?: string;
  strictStoppedEarly: boolean;
  strictResult?: SimilarStrictResult;
  strictMinPrice?: number;
  floorPrice?: number;
  ceilingPrice?: number;
  /** 下一次深入外掃的 `price.min` 游標（以官方相對基準計） */
  sweepPriceMin?: number;
  /** `price.min` 外掃是否已達天花板或無更多商品 */
  sweepExhausted?: boolean;
  deeperCount: number;
  relaxedCount: number;
  staircaseCount: number;
  craftCount?: number;
}

/**
 * - `enough`：已完成該階段策略並取得足夠結果
 * - `search-limit`：用完本次搜尋上限
 * - `exhausted`：沒有可以再放寬或深入探測的條件
 * - `rate-limited`：官方回 429
 * - `aborted`：使用者停止、開始官方搜尋或關閉面板
 * - `error`：其他請求失敗
 */
export type SimilarStopReason =
  | 'enough'
  | 'search-limit'
  | 'exhausted'
  | 'rate-limited'
  | 'aborted'
  | 'error';

export type SimilarRunEvent =
  | {
      type: 'searching';
      at: number;
      phase: SimilarSearchPhase;
      search: number;
      maxSearches: number;
      weightMin?: number;
      countMin?: number;
      priceMin?: number;
      priceMax?: number;
    }
  | {
      type: 'batch';
      at: number;
      batch: SimilarBatch;
      /** 到這一批為止執行流程採用的價格軸（同幣別退路判定後即固定），頁面端據此畫 Pareto 與排序 */
      priceAxis?: SimilarPriceAxis;
    }
  | { type: 'stopped'; at: number; reason: SimilarStopReason; error?: string };

export interface SimilarRunDeps {
  transport: SimilarTradeTransport;
  englishStatText: (statId: string) => string | undefined;
  signal?: AbortSignal;
  onEvent?: (event: SimilarRunEvent) => void;
  /** 取得的物品交給頁面的結果快取，讓釘選、PoB 複製與外部連結讀得到 */
  remember?: (results: readonly FetchedResult[], searchId: string) => void;
  /** 彙整批次的排序方式（預設 `similarity`，有提供 `priceInDivine` 且未指定時視為 `value`） */
  sortMode?: SimilarSortMode;
  /** 換算成神聖石的價格；用於 `value`（性價比）與 `price`（價格）排序 */
  priceInDivine?: (result: FetchedResult) => number | undefined;
  /**
   * 換算成官方相對價格基準通貨的價格（PoE 1 混沌石、PoE 2 崇高石），用於動態市場權重與預算階梯。
   * 省略時（沒有匯率）若帶價樣本有一種通貨過半，改以該通貨作同幣別價格軸。
   */
  priceInBase?: (result: FetchedResult) => number | undefined;
  /**
   * Craft Plan 成本換算成神聖石（與 `priceInDivine` 同一份匯率），讓 Effective Cost 進入性價比與價格排序；
   * 省略時加工成本視為換算不了（沒有匯率時改用同幣別價格軸的換算）。
   */
  convertToDivine?: CurrencyConverter;
  /** 伺服器端查詢權重；省略時為 Tier × 動態市場權重 */
  weightProvider?: WeightProvider;
  /** 本地候選評估；省略時為 Tier 加權的 Similarity（有 Craft Plan 時以加工後計分） */
  candidateEvaluator?: CandidateEvaluator;
  /** 放寬查詢每條參考詞綴的軟下限（依階級表往下放兩階）；省略時用來源數值的 70% */
  softFloors?: Readonly<Record<string, number>>;
  /** PoE 1 的 CraftPlanner：自動 craft 探測與每件候選物品的 Craft Plan；PoE 2 或省略時不加工 */
  craftPlanner?: CraftPlanner;
  now?: () => number;
}

export interface SimilarRunResult {
  batches: SimilarBatch[];
  reason: SimilarStopReason;
  error?: string;
  searches: number;
  fetched: number;
  /** 因複雜度上限沒帶入的參考 stat */
  dropped: string[];
  /** 是否還有值得探測的價位缺口或放寬空間，供面板決定是否顯示「深入搜尋」 */
  canSearchDeeper: boolean;
  /** 供下一次「深入搜尋」接續使用的狀態 */
  continuation?: SimilarRunContinuation;
  /**
   * 每件已取得候選物品經 CandidateEvaluator 的評估（以結果 id 為鍵），
   * 頁面端切換彙整批次的排序模式時重用，不重新計分
   */
  evaluations: ReadonlyMap<string, CandidateEvaluation>;
  /** 本次依帶價樣本估算出的動態市場權重（供診斷與測試驗證） */
  marketWeights?: Record<string, number>;
  /** 本次實際使用的價格軸；沒有匯率也沒有過半的同幣別時省略 */
  priceAxis?: SimilarPriceAxis;
}

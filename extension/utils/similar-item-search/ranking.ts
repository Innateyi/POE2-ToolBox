/**
 * 「依相似度」彙整批次的排序：執行流程結束時與面板切換排序模式時共用同一條路徑。
 *
 * 分數一律來自執行流程透過 CandidateEvaluator（ADR-0021）算好的評估，這裡不重新計分，
 * 切換排序模式才不會繞過 Build Context 之類的自訂評估。價格依 Price Axis 的排序軸讀取。
 */
import { orderingPriceReading, type PriceAxisSources } from './price-axis';
import type { CandidateEvaluation, FetchedResult } from './run-types';
import { orderBySimilarity, type ScoredResult, type SimilarSortMode } from './similarity';
import type { SimilarSearchDraft } from './types';

export interface RankSimilarityBatchOptions {
  sortMode?: SimilarSortMode;
  pricing: PriceAxisSources;
  /** 每件候選物品的評估（以結果 id 為鍵）；缺任何一件都是呼叫端的錯誤 */
  evaluations: ReadonlyMap<string, CandidateEvaluation>;
  englishStatText: (statId: string) => string | undefined;
}

export function rankSimilarityBatch(
  draft: SimilarSearchDraft,
  entries: readonly FetchedResult[],
  options: RankSimilarityBatchOptions,
): ScoredResult<FetchedResult>[] {
  const reading = orderingPriceReading(options.pricing);
  return orderBySimilarity(draft, entries, {
    englishStatText: options.englishStatText,
    ...(options.sortMode ? { sortMode: options.sortMode } : {}),
    ...(reading ? { priceOf: reading.priceOf } : {}),
    ...(reading?.convert ? { convertCost: reading.convert } : {}),
    evaluate: (entry) => {
      const evaluation = options.evaluations.get(entry.id);
      if (!evaluation) {
        throw new Error(`[PoeXD] 找相似彙整排序缺少候選物品的評估：${entry.id}`);
      }
      return evaluation;
    },
  });
}

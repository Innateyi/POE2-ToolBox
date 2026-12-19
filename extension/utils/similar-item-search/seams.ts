/**
 * Similar Item Search 的兩個可注入 seam（ADR-0020 Decision 7、ADR-0021）：
 * - `WeightProvider`：伺服器端查詢權重（倍率與分母），預設為 Tier × 動態市場權重、分母 `max(target, slotSoftCap)`；
 *   Build Context 啟用時可換成 PoB 邊際權重。
 * - `CandidateEvaluator`：本地評估每件候選物品（PoE 1 為 Craft Plan 加工後的狀態），預設為 Tier 加權的 Similarity；
 *   之後可加上 ΔDPS／ΔEHP。
 * 執行流程只透過這兩個介面取權重與分數，不需要知道實作。
 */
import type { CandidateEvaluator, FetchedResult, WeightProvider } from './run-types';
import type { SimilarSearchDraft } from './types';
import { scoreSimilarity } from './similarity';
import { combineStatWeights, computeMarketWeights } from './weights';

export const defaultWeightProvider: WeightProvider = {
  weigh({ draft, samples, englishStatText }) {
    if (samples.length === 0) {
      return { multipliers: combineStatWeights(draft.stats), usedMarketWeights: false };
    }
    const marketWeights = computeMarketWeights(draft, samples, { englishStatText });
    return {
      multipliers: combineStatWeights(draft.stats, marketWeights),
      usedMarketWeights: Object.keys(marketWeights).length > 0,
      marketWeights,
    };
  },
};

export const defaultCandidateEvaluator: CandidateEvaluator = {
  evaluate(draft, entry, { englishStatText, craftPlan }) {
    const { similarity, excess, marks } = scoreSimilarity(draft, entry.item, {
      englishStatText,
      ...(craftPlan ? { projection: craftPlan.projection } : {}),
    });
    return { similarity, excess, marks };
  },
};

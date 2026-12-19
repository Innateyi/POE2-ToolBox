/**
 * Craft Plan（加工方案，ADR-0020 Decision 7）的外部型別：PoE 1 確定性加工步驟、成本與加工後的虛擬數值。
 */
import type { FetchedResult } from './run-types';
import type { CraftAffix, PropertyId, SimilarSearchDraft } from './types';

export type { CraftAffix } from './types';

/** 一筆加工成本：官方通貨代碼（`chaos`、`divine`、`scour`…）與數量 */
export interface CraftCostItem {
  currency: string;
  amount: number;
}

/**
 * - `bench`：工藝台加上詞綴（`fromStatId` 存在時表示先洗掉原本的工藝詞綴再重做）
 * - `harvest`：Harvest 元素抗性互換（`fromStatId` → `statId`）
 * - `quality`：品質補到 20%
 * - `catalyst`：PoE 1 飾品補上與 Source Item 同種的催化劑到 20%
 */
export type CraftStepKind = 'bench' | 'harvest' | 'quality' | 'catalyst';

export interface CraftStep {
  kind: CraftStepKind;
  /** 加上或換成的詞綴代碼（`explicit.stat_…`） */
  statId?: string;
  /** 被洗掉的工藝詞綴或被轉換的抗性代碼 */
  fromStatId?: string;
  affix?: CraftAffix;
  /** 工藝台：推算採用的數值（該階最小值，保證拿到）；Harvest：轉換的數值；品質 / 催化劑：目標品質 */
  value?: number;
  /** 工藝台：該階最小值 */
  min?: number;
  /** 工藝台：該階最大值（只供顯示範圍，不用於推算） */
  max?: number;
  /** 工藝台重做：被洗掉的工藝詞綴目前的數值 */
  fromValue?: number;
  cost: CraftCostItem[];
  /**
   * 成本是估算值：工藝台詞綴在 `mods-tiers.json` 沒有官方 `craftCost` 時的保守預設，
   * 或 Harvest、品質、催化劑這類沒有官方成本資料的步驟
   */
  estimated?: boolean;
}

export interface CraftPlan {
  steps: CraftStep[];
  /** 依通貨加總的成本 */
  cost: CraftCostItem[];
  /**
   * 加工後的虛擬數值（只含被改動的草稿 stat 鍵與屬性）；`baseline` 是同一批鍵加工前的數值，
   * 用來判斷哪些條件是靠加工才達到（`craftable`）。
   */
  projection: {
    stats: Record<string, number>;
    properties: Record<string, number>;
    baseline: { stats: Record<string, number>; properties: Record<string, number> };
  };
}

/** 一個 craft 探測：從 `and` 拿掉這條參考詞綴，改要求一個空的或可重做的同類詞綴位置 */
export interface CraftProbe {
  statKey: string;
  affix: CraftAffix;
  /** 該類別工藝台對這條詞綴保證能加上的最大貢獻（最高階的最小值） */
  benchGuaranteed: number;
  /** 拿掉的是局部武器 / 防具工藝時，加工前的屬性下限（PoB 局部公式；沒有基底資料時省略） */
  propertyMinimums?: Partial<Record<PropertyId, number>>;
}

/** PoE 1 Craft Plan 的 seam（PoE 2 不提供；執行流程沒有 planner 時跳過所有加工邏輯） */
export interface CraftPlanner {
  /** 最多 2 個可由工藝台補足的參考詞綴（PoE 2 一律回傳空陣列） */
  probes(draft: SimilarSearchDraft): CraftProbe[];
  /** 候選物品的最佳 Craft Plan；不需加工、無法加工（汙染、鏡像）或 PoE 2 時回傳 undefined */
  plan(draft: SimilarSearchDraft, entry: FetchedResult): CraftPlan | undefined;
}

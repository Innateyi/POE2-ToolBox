/**
 * Similar Item Search（找相似，ADR-0020）的 Similar Search Draft 型別。
 * 草稿從 Source Item 推導、只活在面板開著的期間，不寫進儲存（ADR-0008）。
 */
import type { ModsTiersArtifact } from '../affix-lexicon';
import type { PoeVersion } from '../trade-context';
import type { CatalystQuality } from './catalyst';
import type { SimilarBudget } from './budget';

/** 一個 stat 在草稿裡的角色：必要（and 群組）、參考（加權群組，計入 Similarity）、忽略 */
export type StatRole = 'required' | 'reference' | 'ignored';
export const STAT_ROLES: readonly StatRole[] = ['required', 'reference', 'ignored'];

/** 詞綴型態：預設不限（`explicit.` 涵蓋一般、破裂、工藝、褻瀆），可縮小到單一型態 */
export type StatDomainChoice = 'any' | 'fractured' | 'crafted' | 'desecrated';

/** 武器比較方式：總 DPS、物理 DPS、元素 DPS 或單次傷害 */
export type WeaponMode = 'dps' | 'pdps' | 'edps' | 'damage';
export const WEAPON_MODES: readonly WeaponMode[] = ['dps', 'pdps', 'edps', 'damage'];
/** 偏好的武器比較方式：`auto` 依 DPS 組成判斷，`none` 不比較傷害屬性 */
export type WeaponModePreference = 'auto' | WeaponMode | 'none';

/** 以同基底或同類別搜尋 */
export type SimilarSearchScope = 'category' | 'base';
export const SIMILAR_SEARCH_SCOPES: readonly SimilarSearchScope[] = ['category', 'base'];

/** 搜尋目標：同級（數值相近、低價優先）或升級（同詞綴、高數值優先） */
export type SimilarSearchGoal = 'comparable' | 'upgrade';
export const SIMILAR_SEARCH_GOALS: readonly SimilarSearchGoal[] = ['comparable', 'upgrade'];

/** 官方相對價格基準通貨（PoE 1 混沌石、PoE 2 崇高石） */
export type SimilarBaseCurrency = 'chaos' | 'exalted';

/** 放寬 `count` 群組的每條詞綴下限：`soft` 帶軟下限（階級表或 70%），`none` 不帶數值 */
export type SimilarCountFloor = 'soft' | 'none';

export type PropertyId = WeaponMode | 'aps' | 'crit' | 'ar' | 'ev' | 'es' | 'ward';

export const DEFAULT_SIMILAR_TOLERANCE = 80;
export const SIMILAR_TOLERANCE_BOUNDS = Object.freeze({ min: 50, max: 100 } as const);

export interface DraftStat {
  /** 草稿內的穩定鍵：預設搜尋用的代碼（`explicit.stat_…`、`pseudo.…`、`implicit.stat_…`） */
  key: string;
  /** 實際搜尋用的代碼（套用型態縮小後） */
  id: string;
  /** 物品上的原文（多行合併時以 ` / ` 連接），供面板顯示 */
  text: string;
  /** Source Item 上的數值（合併時為加總）；負數代表越低越好 */
  value: number;
  /** 沒有數字的詞綴（例如 `Cannot be Frozen`），搜尋時只要求存在、不套用容忍度門檻 */
  valueless?: boolean;
  /** 最好的階級（1 = T1）；沒有階級（工藝、固定詞綴）時省略 */
  tier?: number;
  role: StatRole;
  domain: StatDomainChoice;
  /** 可以選的型態；只有不限時省略 */
  domains?: readonly StatDomainChoice[];
  /** 依容忍度或使用者輸入的門檻：正數是下限、負數是上限；省略表示不設 */
  threshold?: number;
  /**
   * 使用者另外設的反方向界線（門檻是下限時為上限，負數詞綴則為下限）；只由使用者輸入，
   * 容忍度不會產生它。省略表示不設。
   */
  limit?: number;
  /** 使用者改過門檻，容忍度變動時不再跟著調整 */
  customized: boolean;
  /** 合併成 pseudo 總和的條件 */
  pseudo: boolean;
  /** Source Item 上至少有一行是工藝（`crafted`）詞綴；craft 探測優先挑這種詞綴 */
  crafted?: boolean;
  /**
   * PoE 1 飾品催化劑還原到 0% 品質的基準值（只在有詞綴受催化劑影響時存在）：
   * 容忍度門檻與 `count` 軟下限以它計算，Similarity 目標仍是 `value`。
   */
  baselineValue?: number;
  /**
   * 預設會是參考、但數值已反映在武器傷害或防具防禦屬性裡的局部詞綴：比較屬性時忽略，
   * 不比較屬性時恢復成參考。使用者改過角色後不再跟著切換。
   */
  coveredByProperty?: true;
}

export interface DraftProperty {
  id: PropertyId;
  value: number;
  enabled: boolean;
  threshold?: number;
  /** 使用者另外設的上限；只由使用者輸入，省略表示不設 */
  limit?: number;
  customized: boolean;
}

export interface SimilarSearchDraft {
  version: PoeVersion;
  /** 市集類別代碼（`armour.chest`、`weapon.onesword`…） */
  category: string;
  /** Source Item 的基底名稱（伺服器語言） */
  baseType: string;
  scope: SimilarSearchScope;
  /** 搜尋目標：同級或升級 */
  goal: SimilarSearchGoal;
  /** 容忍度（百分比） */
  tolerance: number;
  /** 只有武器才有 */
  weaponMode?: WeaponMode;
  /** 不比較武器的傷害屬性或防具的防禦屬性（改以局部詞綴參考）；`weaponMode` 保留切回時的比較方式 */
  propertiesOff?: true;
  /** 防具切到不比較前勾著的防禦屬性；切回比較時還原（沒有時全部勾回） */
  enabledBeforeOff?: readonly PropertyId[];
  /** 販售狀態（`securable`、`available`…） */
  status: string;
  stats: DraftStat[];
  properties: DraftProperty[];
  /** PoE 1 飾品 Source Item 的催化劑品質；Craft Plan 對未上催化劑的候選物品計入同種催化劑 */
  catalyst?: CatalystQuality;
  /** 使用者設的價格預算上限；每一次搜尋都帶上，省略表示不限 */
  budget?: SimilarBudget;
}

export interface SimilarSearchContext {
  version: PoeVersion;
  /** stat 代碼的英文市集寫法（`explicit.stat_…` → `+#% to Fire Resistance`），用來對 pseudo 總和 */
  englishStatText: (statId: string) => string | undefined;
  /** 可選的 `mods-tiers.json`（PoE 1 飾品催化劑用來查官方詞綴標籤，省略時退回英文寫法判斷） */
  modsTiers?: ModsTiersArtifact | null;
  /** 目前頁面的販售狀態；省略時為直購 */
  status?: string;
  tolerance?: number;
  scope?: SimilarSearchScope;
  goal?: SimilarSearchGoal;
  weaponMode?: WeaponModePreference;
  /** 防具是否比較防禦屬性；省略時比較 */
  compareDefences?: boolean;
}

export type SimilarSearchPhase =
  | 'strict'
  | 'craft'
  | 'floor'
  | 'ceiling'
  | 'staircase'
  | 'relaxed'
  | 'deeper';

export interface SimilarSearchQueryOptions {
  phase: SimilarSearchPhase;
  /** 加權群組的總和下限（執行流程依結果數調整；截斷時提高） */
  weightMin?: number;
  /** 放寬時至少需符合的參考詞綴數（官方 `count` 群組，防止缺多條詞的偏科裝） */
  countMin?: number;
  /** 價格下限（官方相對價格基準：PoE 1 為混沌石、PoE 2 為崇高石；用於深入搜尋往高價外掃） */
  priceMin?: number;
  /** 價格上限（官方相對價格基準：PoE 1 為混沌石、PoE 2 為崇高石） */
  priceMax?: number;
  /** 覆寫每條參考 stat 的權重倍率（預設採 Tier 權重；階梯／深入階段會再乘上動態市場權重） */
  statWeights?: Readonly<Record<string, number>>;
  /** 伺服器端加權分母（WeightProvider 產生）；省略的 stat 採 `max(|target|, slotSoftCap)` */
  statDivisors?: Readonly<Record<string, number>>;
  /** `count` 群組是否帶每條詞綴的軟下限（預設 `soft`；軟下限查無結果時執行流程改用 `none` 重查） */
  countFloor?: SimilarCountFloor;
  /** 放寬查詢每條參考 stat 依階級表往下兩階的下限（`relaxedSoftFloors`）；與來源數值的 70% 取較嚴者，省略的 stat 只用 70% */
  softFloors?: Readonly<Record<string, number>>;
  /** 價格篩選的官方通貨選項；只在沒有匯率、改用同幣別作價格軸時指定 */
  priceCurrency?: string;
  /** 明確指定官方排序方式；省略時依階段與搜尋目標決定 */
  sort?: 'price' | 'weight';
  /** `craft` 階段：拿掉的參考詞綴與要求空位 / 工藝位置的詞綴類型（PoE 1） */
  craft?: SimilarCraftProbeTarget;
}

/** 詞綴位置：前綴 / 後綴（craft 探測、Craft Plan 與詞綴讀取共用） */
export type CraftAffix = 'prefix' | 'suffix';

/** craft 探測拿掉的參考詞綴與對應的前綴 / 後綴 */
export interface SimilarCraftProbeTarget {
  statKey: string;
  affix: CraftAffix;
  /**
   * 拿掉的是武器 / 防具局部工藝時，加工前的屬性下限（取代草稿門檻；≤ 0 時不帶該屬性篩選），
   * 讓還沒做工藝、面板數值暫時較低的半成品也能通過官方屬性篩選。
   */
  propertyMinimums?: Readonly<Partial<Record<PropertyId, number>>>;
}

export interface SimilarSearchQuery {
  /** 官方 `/search` 的請求內容：`{ query, sort }` */
  body: Record<string, unknown>;
  /** 因複雜度上限而沒帶入的參考 stat 鍵 */
  dropped: string[];
}

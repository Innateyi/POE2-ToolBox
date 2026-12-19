/**
 * 找相似（ADR-0020）工作階段的 host seam：工作階段需要的所有外部能力，依來源分成四組。
 *
 * - `store`：官方 store 的 Cross-World RPC，與結果看板讀取的合成批次可見狀態。
 * - `transport`：以使用者自己的登入送出官方 search／fetch。
 * - `assets`：擴充套件內的資料（英文 stat、階級表、CraftPlanner、PoE 1 基底）與匯率換算。
 * - `page`：市集頁本身（聯盟、販售狀態、結果快取、偏好、提示、翻譯、定位結果列、時鐘）。
 *
 * 正式環境的 adapter 是 `createChromeSimilarHost`；測試用記憶體 fake。
 */
import type {
  CraftPlanner,
  CurrencyConverter,
  SimilarSearchDraft,
  SimilarSearchGoal,
  SimilarSearchScope,
  TierLadder,
  WeaponModePreference,
} from '@/utils/similar-item-search';
import type { RpcOutcome } from '@/utils/cross-world-rpc';
import type { SimilarBatchVisibility } from '@/utils/similar-search-ids';
import type {
  SimilarReorderRequest,
  SimilarRestoreRequest,
  SimilarRestoreResponse,
  SimilarShowBatchRequest,
  SimilarShowBatchResponse,
} from '@/utils/similar-search-rpc';
import type { ModsTiersArtifact } from '@/utils/affix-lexicon';
import type { PoeVersion } from '@/utils/trade-context';
import type { TradeResultCache } from '@/utils/trade-result-cache';
import type { DisposableSimilarTransport } from './similar-search-transport';

export interface SimilarSessionPreferences {
  tolerance: number;
  scope: SimilarSearchScope;
  goal?: SimilarSearchGoal;
  weaponMode: WeaponModePreference;
  /** 防具是否比較防禦屬性；省略時比較 */
  compareDefences?: boolean;
}

/** 官方 store 的 Cross-World RPC（MAIN world 的 `similar.*` 指令） */
export interface SimilarSessionRpc {
  show(request: SimilarShowBatchRequest): Promise<RpcOutcome<SimilarShowBatchResponse>>;
  activate(localId: string): Promise<RpcOutcome<null>>;
  reorder?(request: SimilarReorderRequest): Promise<RpcOutcome<null>>;
  restore(request: SimilarRestoreRequest): Promise<RpcOutcome<SimilarRestoreResponse>>;
}

export interface SimilarSearchStorePort {
  rpc: SimilarSessionRpc;
  /** 合成批次在頁面上的可見狀態（結果看板據此略過與暫停） */
  visibility: SimilarBatchVisibility;
}

export interface SimilarSearchTransportPort {
  create(league: string): DisposableSimilarTransport;
}

export interface SimilarSearchAssets {
  loadEnglishStats(): Promise<(statId: string) => string | undefined>;
  /**
   * 可換算價格時回傳換算成神聖石的通貨換算 seam（標價與 Craft Plan 成本共用）；
   * 不支援或沒有匯率時回傳 undefined
   */
  loadPriceInDivine?: (league: string) => Promise<CurrencyConverter | undefined>;
  /**
   * 可換算價格時回傳換算成官方基準通貨（PoE1 混沌石／PoE2 崇高石）的通貨換算 seam，
   * 用於預算階梯、市場權重與 Pareto 圖
   */
  loadPriceInBase?: (league: string) => Promise<CurrencyConverter | undefined>;
  /**
   * PoE 1 的 CraftPlanner（依 `mods-tiers.json` 的工藝台池）；載入失敗或沒有資料時回傳 undefined，執行照常、不加工。
   * PoE 2 不會呼叫。
   */
  loadCraftPlanner?: (
    draft: SimilarSearchDraft,
    englishStatText: (statId: string) => string | undefined,
    source: Record<string, unknown> | undefined,
  ) => Promise<CraftPlanner | undefined>;
  /**
   * 建立草稿前補齊 Source Item（例如 PoB 裝備沒有官方武器數值時，以基底推算 DPS）；
   * 失敗時沿用原物品
   */
  prepareSource?: (item: Record<string, unknown>) => Promise<Record<string, unknown>>;
  /** 依 mods-tiers 計算草稿各詞綴的階級表 */
  loadTierLadders?: (draft: SimilarSearchDraft) => Promise<Record<string, TierLadder>>;
  /** 載入 `mods-tiers.json`（供 PoE 1 飾品催化劑在推導草稿時查詢官方詞綴標籤） */
  loadModsTiers?: () => Promise<ModsTiersArtifact | null>;
}

export interface SimilarSearchPage {
  cache: TradeResultCache;
  getLeague(): string | undefined;
  /** 頁面目前的販售狀態（`securable`、`available`…） */
  readStatus(): Promise<string | undefined>;
  readPreferences(): SimilarSessionPreferences;
  savePreferences?: (patch: Partial<SimilarSessionPreferences>) => void;
  notify(message: string, tone: 'default' | 'error'): void;
  translate(key: 'notEligible' | 'renderFailed'): string;
  /** 將畫面捲動並高亮對應的官方結果列（供 Pareto 散佈圖點擊定位） */
  locateResult?: (id: string) => boolean;
  now?: () => number;
}

export interface SimilarSearchHost {
  version: PoeVersion;
  store: SimilarSearchStorePort;
  transport: SimilarSearchTransportPort;
  assets: SimilarSearchAssets;
  page: SimilarSearchPage;
}

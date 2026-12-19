import { defineExtensionMessaging } from '@webext-core/messaging';
import type { PoeVersion } from './trade-context';
import type { TradeLeague } from './trade-leagues';
import { withTimeout } from './promise-timeout';
import type {
  BookmarkChange,
  BookmarkCommand,
  BookmarkRead,
  BookmarkReadOutcome,
} from './bookmark-coordinator';
import type {
  EconomyChange,
  EconomyMetadataRequest,
  EconomyRateMetadata,
  EconomyRateOutcome,
  EconomyRateRequest,
} from './economy';
import type {
  SearchRecordChange,
  SearchRecordCommand,
  SearchRecordOutcome,
  SearchRecordRead,
  SearchRecordReadOutcome,
} from './search-records';
import type {
  LiveSearchArrivalSignal,
  LiveSearchConsumePendingEnqueueRequest,
  LiveSearchConsumePendingEnqueueResponse,
  LiveSearchEnqueueItem,
  LiveSearchEnqueueRequest,
  LiveSearchEnqueueResponse,
  LiveSearchFocusPrimaryRequest,
  LiveSearchFocusPrimaryResponse,
  LiveSearchGetPageRoleRequest,
  LiveSearchGetPageRoleResponse,
  LiveSearchOpenPrimaryRequest,
  LiveSearchOpenPrimaryResponse,
} from './live-search-contract';
import type { PobbinAssetJson, PobShareFetchOutcome } from './pob-share-fetch';
import type { PinnedItemCommand, PinnedItemOutcome } from './pinned-items';
import type {
  MarketTranslationRefreshOutcome,
  MarketTranslationRefreshRequest,
} from './market-translation-live';
import type { DataUpdateCheckReport, DataUpdateStatusReport } from './data-update-background';
import type {
  MarketAnalyticsChange,
  MarketAnalyticsCommandOutcome,
  MarketAnalyticsCommandWire,
  MarketAnalyticsIngestRequest,
  MarketAnalyticsLeaguesRequest,
  MarketAnalyticsRelayRequest,
  MarketAnalyticsRelayResponse,
  MarketAnalyticsTabInfo,
  SaleIngestOutcome,
} from './market-analytics/messaging';

export interface ExtensionProtocolMap {
  'searchRecord:execute': (command: SearchRecordCommand) => SearchRecordOutcome;
  'searchRecord:read': (read: SearchRecordRead) => SearchRecordReadOutcome;
  'searchRecord:change': (change: SearchRecordChange) => void;
  'bookmark:execute': (command: BookmarkCommand) => SearchRecordOutcome;
  'bookmark:read': (read: BookmarkRead) => BookmarkReadOutcome;
  'bookmark:change': (change: BookmarkChange) => void;
  'economy:fetchCurrencyRates': (request: EconomyRateRequest) => EconomyRateOutcome;
  'economy:getRateMetadata': (request: EconomyMetadataRequest) => EconomyRateMetadata;
  'economy:change': (change: EconomyChange) => void;
  'liveSearch:openPrimary': (
    request?: LiveSearchOpenPrimaryRequest,
  ) => LiveSearchOpenPrimaryResponse;
  'liveSearch:focusPrimary': (
    request?: LiveSearchFocusPrimaryRequest,
  ) => LiveSearchFocusPrimaryResponse;
  'liveSearch:getPageRole': (
    request?: LiveSearchGetPageRoleRequest,
  ) => LiveSearchGetPageRoleResponse;
  'liveSearch:notifyArrival': (signal: LiveSearchArrivalSignal) => void;
  'liveSearch:enqueueConnections': (request: LiveSearchEnqueueRequest) => LiveSearchEnqueueResponse;
  'liveSearch:receiveEnqueuedConnections': (request: {
    batchId?: string;
    gameVersion?: PoeVersion;
    items: LiveSearchEnqueueItem[];
  }) => LiveSearchEnqueueResponse;
  'liveSearch:consumePendingEnqueue': (
    request?: LiveSearchConsumePendingEnqueueRequest,
  ) => LiveSearchConsumePendingEnqueueResponse;
  'marketTranslation:refresh': (
    request: MarketTranslationRefreshRequest,
  ) => MarketTranslationRefreshOutcome;
  /** 取回 PoB 分享網址的原始代碼（網址在 background 重新驗證） */
  'pobShare:fetchCode': (request: { url: string }) => PobShareFetchOutcome;
  /** 開啟選用權限的授權頁（pastebin.com） */
  'pobShare:openPermissionPage': () => boolean;
  /** pobb.in 翻譯腳本讀取擴充內建的資料檔（路徑與來源分頁在 background 驗證） */
  'pobbin:loadAsset': (request: { path: string }) => PobbinAssetJson;
  /** 釘選物品的寫入（background 依序執行；內容在 background 重新驗證） */
  'pinnedItem:execute': (command: PinnedItemCommand) => PinnedItemOutcome;
  /** 官方市集頁首次載入完成：Data Update 檢查這個遊戲版本（6 小時內檢查過就略過） */
  'dataUpdate:tradePageOpened': (request: { gameVersion: PoeVersion }) => void;
  /** 設定頁讀取 Data Update 狀態 */
  'dataUpdate:status': () => DataUpdateStatusReport;
  /** 設定頁「立即檢查」：不受 6 小時間隔限制，回傳最新狀態與各批次檢查結果 */
  'dataUpdate:checkNow': (request?: { gameVersion?: PoeVersion }) => DataUpdateCheckReport;
  /** 關閉「遊戲資料更新」時回到內建資料 */
  'dataUpdate:reset': () => DataUpdateStatusReport;
  /** 官方 history 回應送進 Sale Record 帳本（realm 由 background 依來源分頁判斷，ADR-0025） */
  'marketAnalytics:ingest': (request: MarketAnalyticsIngestRequest) => SaleIngestOutcome;
  /** Background → 市集分頁：回報遊戲版本、聯盟與登入帳號 */
  'marketAnalytics:describeTab': () => MarketAnalyticsTabInfo;
  /** Background → 市集分頁：代送同源 history 請求 */
  'marketAnalytics:relayHistory': (
    request: MarketAnalyticsRelayRequest,
  ) => MarketAnalyticsRelayResponse;
  /** Background → 市集分頁：代送同源官方聯盟清單請求（失敗時回傳空陣列） */
  'marketAnalytics:relayLeagues': (request: MarketAnalyticsLeaguesRequest) => TradeLeague[];
  /** 市集統計頁、Popup 與 history 狀態列讀寫帳本 */
  'marketAnalytics:command': (command: MarketAnalyticsCommandWire) => MarketAnalyticsCommandOutcome;
  /** 帳本變動廣播（市集分頁與擴充頁） */
  'marketAnalytics:change': (change: MarketAnalyticsChange) => void;
  /** 開啟或切換到市集統計頁 */
  'marketAnalytics:openPage': () => boolean;
  /** POE2 全能助手统一三语词典元信息 */
  'poe2AllInOne:getTrilingualDictMeta': () => {
    ok: boolean;
    meta?: {
      schema_version?: number;
      game_version?: string;
      buildid?: string;
      generated_at?: string;
      runtime_compact?: boolean;
    };
    error?: string;
  };
  /** POE2 全能助手统一三语运行词典（轻量版优先） */
  'poe2AllInOne:getTrilingualDict': () => {
    ok: boolean;
    dict?: unknown;
    error?: string;
  };
}

export const extensionMessaging = defineExtensionMessaging<ExtensionProtocolMap>();

export const DEFAULT_ENQUEUE_IPC_TIMEOUT_MS = 10000;

export interface EnqueueLiveSearchConnectionsOptions {
  timeoutMs?: number;
  timeoutMessage?: string;
}

/**
 * Send a live-search enqueue request with a hard client-side timeout so UI buttons
 * cannot remain permanently disabled if the background worker or IPC stalls.
 */
export function enqueueLiveSearchConnections(
  request: LiveSearchEnqueueRequest,
  options: EnqueueLiveSearchConnectionsOptions = {},
): Promise<LiveSearchEnqueueResponse> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_ENQUEUE_IPC_TIMEOUT_MS;
  const timeoutMessage =
    options.timeoutMessage ?? `Live search enqueue request timed out after ${timeoutMs}ms`;
  return withTimeout(
    extensionMessaging.sendMessage('liveSearch:enqueueConnections', request),
    timeoutMs,
    timeoutMessage,
  );
}

/**
 * Market Analytics 在官方市集頁的部分（ADR-0025）：
 * - 把 MAIN world 觀察到的官方 history 回應（含限速標頭）轉給 Background 帳本。
 * - 回報這個分頁的遊戲版本、聯盟與登入帳號，讓 Background 挑一個分頁輪詢。
 * - 替 Background 送同源 `GET /api/trade{,2}/history/<league>`：從 content world 發出、帶使用者 cookie，
 *   MAIN world 的攔截看不到，所以不會被當成第二次擷取。
 */
import { extensionMessaging } from '@/utils/extension-protocol';
import { listenPoeEvent, parseTradeHistoryObserved } from '@/utils/event-contracts';
import { getTradeLeague, type PoeVersion } from '@/utils/trade-context';
import { fetchTradeLeagues, type TradeLeague } from '@/utils/trade-leagues';
import {
  buildTradeHistoryUrl,
  parseTradeHistoryUrl,
} from '@/utils/market-analytics/trade-history-url';
import { resolveTradeRealmId } from '@/utils/trade-realms';
import { NEXT_FRAME_ACCOUNT_BAR_SELECTOR } from '@/utils/trade-page-dom';
import { callMarketAnalytics } from '@/utils/market-analytics/client';
import {
  normalizeAccount,
  UNIDENTIFIED_ACCOUNT,
  type SalePartition,
} from '@/utils/market-analytics/sale-record';
import { createSaleHistoryStrip, isTradeHistoryPath } from './sale-history-strip';
import type {
  MarketAnalyticsIngestRequest,
  MarketAnalyticsLeaguesRequest,
  MarketAnalyticsRelayRequest,
  MarketAnalyticsRelayResponse,
  MarketAnalyticsTabInfo,
} from '@/utils/market-analytics/messaging';

/**
 * 舊版頁框（www.pathofexile.com、台服、騰訊服）的登入帳號只出現在頁首 `#statusBar`；
 * 必須限定在 `#statusBar` 內，避免把搜尋結果裡的賣家個人檔案連結誤當成自己的帳號。
 */
const LEGACY_PROFILE_LINK_SELECTOR = '#statusBar a[href*="/account/view-profile/"]';
/** 新版頁框（pathofexile2.com）的帳號列只顯示帳號名稱，沒有個人檔案連結；未登入時沒有這個按鈕 */
const NEXT_FRAME_ACCOUNT_NAME_SELECTOR = `${NEXT_FRAME_ACCOUNT_BAR_SELECTOR} .account-bar__account-name`;

const validAccount = (value: string | null | undefined): string | null => {
  const normalized = normalizeAccount(value);
  return normalized === UNIDENTIFIED_ACCOUNT ? null : normalized;
};

function accountFromProfileLink(link: HTMLAnchorElement): string | null {
  // 舊版頁框連結文字已是 `name#1234`，而 href 往往是 URL slug `name-1234`；
  // 僅在文字含 `#` 且不含內部空白／換行時直接採用，否則退回解碼 href
  const text = validAccount(link.textContent);
  if (text && text.includes('#') && !/\s/.test(text)) return text;
  const href = link.getAttribute('href') ?? '';
  const segment = href.split('/account/view-profile/')[1]?.split(/[/?#]/)[0];
  if (!segment) return null;
  try {
    return validAccount(decodeURIComponent(segment));
  } catch {
    // 無法解碼的連結略過
    return null;
  }
}

/** 從頁首讀登入帳號（`name#1234`）：舊版頁框讀 `#statusBar` 個人檔案連結，新版頁框讀帳號列；未登入或結構改變時回傳 null */
export function readLoggedInAccount(doc: Document): string | null {
  for (const link of doc.querySelectorAll<HTMLAnchorElement>(LEGACY_PROFILE_LINK_SELECTOR)) {
    const account = accountFromProfileLink(link);
    if (account) return account;
  }
  return validAccount(doc.querySelector(NEXT_FRAME_ACCOUNT_NAME_SELECTOR)?.textContent);
}

export interface SaleHistoryCaptureDeps {
  readonly doc: Document;
  readonly location: Pick<Location, 'origin' | 'hostname' | 'pathname'>;
  readonly version: PoeVersion;
  readonly fetchClient: (url: string, init?: RequestInit) => Promise<Response>;
  readonly sendIngest: (request: MarketAnalyticsIngestRequest) => Promise<unknown>;
  readonly listenHistory: (listener: (detail: string) => void) => () => void;
  readonly onDescribe: (handler: () => MarketAnalyticsTabInfo) => () => void;
  readonly onRelay: (
    handler: (request: MarketAnalyticsRelayRequest) => Promise<MarketAnalyticsRelayResponse>,
  ) => () => void;
  readonly onRelayLeagues: (
    handler: (request: MarketAnalyticsLeaguesRequest) => Promise<TradeLeague[]>,
  ) => () => void;
  /**
   * 這個頁面送出的請求網址（resource timing，含監聽前已發生的）。攔截器晚於官方 fetch 注入時
   * 看不到回應，但仍能從網址得知 history 頁正在看哪個聯盟。
   */
  readonly observeHistoryRequests: (listener: (url: string) => void) => () => void;
  /** 交易紀錄頁頂端的封存狀態列 */
  readonly createStrip: () => { show: (partition: SalePartition) => unknown; destroy: () => void };
}

function sendIngestDefault(request: MarketAnalyticsIngestRequest) {
  return extensionMessaging.sendMessage('marketAnalytics:ingest', request);
}

/** 安裝後回傳清理函式 */
export function installSaleHistoryCapture(
  partial: Partial<SaleHistoryCaptureDeps> & { version: PoeVersion },
) {
  const deps: SaleHistoryCaptureDeps = {
    doc: document,
    location: window.location,
    fetchClient: (url, init) => fetch(url, init),
    sendIngest: sendIngestDefault,
    listenHistory: (listener) => listenPoeEvent('poexd-trade-history-observed', listener),
    onDescribe: (handler) => extensionMessaging.onMessage('marketAnalytics:describeTab', handler),
    onRelay: (handler) =>
      extensionMessaging.onMessage('marketAnalytics:relayHistory', ({ data }) => handler(data)),
    onRelayLeagues: (handler) =>
      extensionMessaging.onMessage('marketAnalytics:relayLeagues', ({ data }) => handler(data)),
    observeHistoryRequests: observeResourceUrls,
    createStrip: () =>
      createSaleHistoryStrip({
        doc: document,
        pathname: () => window.location.pathname,
        loadStatus: (partition) => callMarketAnalytics('status', partition),
        syncNow: (target) => callMarketAnalytics('syncNow', target),
        openPage: () => extensionMessaging.sendMessage('marketAnalytics:openPage', undefined),
        onChange: (listener) => extensionMessaging.onMessage('marketAnalytics:change', listener),
        onRouteChange: subscribeTradeRouteChange,
      }),
    ...partial,
  };
  /** history 頁網址沒有聯盟，記住這個分頁最後看到的 history 聯盟 */
  let lastHistoryLeague: string | undefined;
  let strip: ReturnType<SaleHistoryCaptureDeps['createStrip']> | undefined;
  const realm = resolveTradeRealmId(deps.location.hostname);

  const showStrip = (league: string, account: string | null) => {
    if (!realm || !isTradeHistoryPath(deps.location.pathname)) return;
    strip ??= deps.createStrip();
    return strip.show({
      gameVersion: deps.version,
      realm,
      league,
      account: account ?? UNIDENTIFIED_ACCOUNT,
    });
  };

  const stopRequests = deps.observeHistoryRequests((url) => {
    const target = parseTradeHistoryUrl(url, deps.location.origin);
    if (!target || target.gameVersion !== deps.version || target.league === lastHistoryLeague) {
      return;
    }
    lastHistoryLeague = target.league;
    void Promise.resolve(showStrip(target.league, readLoggedInAccount(deps.doc))).catch(
      (error: unknown) => console.warn('[MarketAnalytics] 無法顯示封存狀態列:', error),
    );
  });

  const stopHistory = deps.listenHistory((detail) => {
    const payload = parseTradeHistoryObserved(detail);
    if (!payload || payload.gameVersion !== deps.version) return;
    lastHistoryLeague = payload.league;
    const ok = payload.status >= 200 && payload.status < 300;
    const account = readLoggedInAccount(deps.doc);
    void deps
      .sendIngest({
        gameVersion: payload.gameVersion,
        league: payload.league,
        account,
        entries: ok ? payload.data : [],
        status: payload.status,
        headers: payload.headers,
      })
      .then(() => showStrip(payload.league, account))
      .catch((error: unknown) => console.warn('[MarketAnalytics] 無法送出售出紀錄:', error));
  });

  const stopDescribe = deps.onDescribe(() => {
    const league =
      getTradeLeague(deps.location.pathname, deps.location.hostname) ?? lastHistoryLeague;
    return {
      gameVersion: deps.version,
      ...(league ? { league } : {}),
      account: readLoggedInAccount(deps.doc),
    };
  });

  const stopRelay = deps.onRelay(async (request) => {
    const account = readLoggedInAccount(deps.doc);
    if (request.gameVersion !== deps.version) {
      return { status: 0, payload: undefined, headers: emptyHeaders(), account };
    }
    try {
      const response = await deps.fetchClient(
        buildTradeHistoryUrl(deps.location.origin, deps.version, request.league),
        { credentials: 'include', headers: { Accept: 'application/json' } },
      );
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      return {
        status: response.status,
        payload,
        headers: {
          account: response.headers.get('x-rate-limit-account'),
          accountState: response.headers.get('x-rate-limit-account-state'),
          retryAfter: response.headers.get('retry-after'),
        },
        account,
      };
    } catch (error) {
      // status 0 讓 Background 視為這次輪詢失敗，下個週期再試
      console.warn('[MarketAnalytics] 無法讀取交易紀錄:', error);
      return { status: 0, payload: undefined, headers: emptyHeaders(), account };
    }
  });

  const stopRelayLeagues = deps.onRelayLeagues(async (request) => {
    if (request.gameVersion !== deps.version) return [];
    try {
      return await fetchTradeLeagues(deps.version, deps.fetchClient, {
        hostname: deps.location.hostname,
      });
    } catch (error) {
      console.warn('[MarketAnalytics] 無法讀取聯盟清單:', error);
      return [];
    }
  });

  return () => {
    stopHistory();
    stopRequests();
    stopDescribe();
    stopRelay();
    stopRelayLeagues();
    strip?.destroy();
  };
}

function observeResourceUrls(listener: (url: string) => void): () => void {
  if (typeof PerformanceObserver === 'undefined') return () => {};
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) listener(entry.name);
  });
  try {
    observer.observe({ type: 'resource', buffered: true });
  } catch (error) {
    console.warn('[MarketAnalytics] 無法觀察頁面請求:', error);
    return () => {};
  }
  return () => observer.disconnect();
}

const ROUTE_FALLBACK_POLL_MS = 2000;

interface RouteWatcherWindow {
  location: { pathname: string };
  addEventListener(type: 'popstate', listener: () => void): void;
  removeEventListener(type: 'popstate', listener: () => void): void;
  setInterval(handler: () => void, timeout: number): ReturnType<typeof setInterval>;
  clearInterval(id: ReturnType<typeof setInterval>): void;
  navigation?: {
    addEventListener(type: 'currententrychange', fn: () => void): void;
    removeEventListener(type: 'currententrychange', fn: () => void): void;
  };
}

/**
 * 監聽市集頁內 SPA 路由變化：
 * - 結合 `poexd-history-changed`、`popstate` 與 Navigation API `currententrychange`，
 *   以 `pathname` 去重避免同一次導航觸發多次回呼（例如重複 `loadStatus`）。
 * - 無 Navigation API（Firefox）時保留輪詢兜底，避免主世界攔截器未注入時漏掉 `pushState`。
 */
export function subscribeTradeRouteChange(
  listener: () => void,
  options: {
    win?: RouteWatcherWindow;
    listenHistoryChanged?: (fn: () => void) => () => void;
  } = {},
): () => void {
  const win =
    options.win ?? (typeof window !== 'undefined' ? (window as RouteWatcherWindow) : undefined);
  const listenHistoryChanged =
    options.listenHistoryChanged ??
    ((fn: () => void) => listenPoeEvent('poexd-history-changed', fn));
  let lastPath = win?.location.pathname;
  const notify = () => {
    const nextPath = win?.location.pathname;
    if (nextPath !== undefined && nextPath === lastPath) return;
    lastPath = nextPath;
    listener();
  };

  const cleanups: Array<() => void> = [];
  cleanups.push(listenHistoryChanged(notify));
  if (win) {
    win.addEventListener('popstate', notify);
    cleanups.push(() => win.removeEventListener('popstate', notify));
    const navigation = win.navigation;
    if (navigation) {
      navigation.addEventListener('currententrychange', notify);
      cleanups.push(() => navigation.removeEventListener('currententrychange', notify));
    } else {
      const timer = win.setInterval(notify, ROUTE_FALLBACK_POLL_MS);
      cleanups.push(() => win.clearInterval(timer));
    }
  }
  return () => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  };
}

function emptyHeaders(): MarketAnalyticsRelayResponse['headers'] {
  return { account: null, accountState: null, retryAfter: null };
}

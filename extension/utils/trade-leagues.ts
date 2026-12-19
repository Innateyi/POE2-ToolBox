import type { PoeVersion } from './trade-context';
import { getTradeRouteRoot, usesPoe2NextTradeFrame } from './trade-realms';
import { withTimeout } from './promise-timeout';
import { t } from './i18n';

export const DEFAULT_TRADE_LEAGUES_TIMEOUT_MS = 5000;
/**
 * 新版頁框（pathofexile2.com）的 `/api/trade/data/leagues` 需要 DPoP 驗證，
 * 擴充 content script 以一般同源 cookie 請求會回 401；改讀官方 SPA 公開的
 * `/internal-api/content/trade`（內含 `context.leagues`，不需 DPoP 且有 CDN 快取）。
 */
const POE2_NEXT_CONTENT_TRADE_URL = '/internal-api/content/trade';

export interface TradeLeague {
  id: string;
  text: string;
}

export interface FetchTradeLeaguesOptions {
  timeoutMs?: number;
  hostname?: string;
}

type TradeLeagueHttpClient = (
  url: string,
  init: RequestInit,
) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

function extractRawLeagueList(payload: unknown, fromContentTrade: boolean): unknown[] | null {
  if (!isObject(payload)) return null;
  if (fromContentTrade) {
    return isObject(payload.context) && Array.isArray(payload.context.leagues)
      ? payload.context.leagues
      : null;
  }
  return Array.isArray(payload.result) ? payload.result : null;
}

async function readLeagueJson(
  response: Pick<Response, 'ok' | 'status' | 'json'>,
): Promise<unknown> {
  if (!response.ok) {
    throw new Error(t('bookmark.league.httpFailed', { status: response.status }));
  }
  return (await response.json()) as unknown;
}

export async function fetchTradeLeagues(
  version: PoeVersion,
  http: TradeLeagueHttpClient = fetch,
  options?: number | FetchTradeLeaguesOptions,
): Promise<TradeLeague[]> {
  const timeoutMs =
    typeof options === 'number'
      ? options
      : (options?.timeoutMs ?? DEFAULT_TRADE_LEAGUES_TIMEOUT_MS);
  const hostname =
    typeof options === 'object' && options !== null && 'hostname' in options
      ? options.hostname
      : globalThis.location?.hostname;

  // 以相對路徑向目前市集頁同源請求，路徑根依目前網域決定
  const useContentTradeDirectly = version === 'poe2' && usesPoe2NextTradeFrame(hostname);
  const routeRoot = getTradeRouteRoot(version, hostname);
  const controller =
    http === fetch && typeof AbortController !== 'undefined' ? new AbortController() : undefined;
  const init: RequestInit = controller
    ? { credentials: 'same-origin', signal: controller.signal }
    : { credentials: 'same-origin' };

  let fetched: { payload: unknown; fromContentTrade: boolean };
  try {
    fetched = await withTimeout(
      (async () => {
        const primaryUrl = useContentTradeDirectly
          ? POE2_NEXT_CONTENT_TRADE_URL
          : `/api/${routeRoot}/data/leagues`;
        const primaryResponse = await http(primaryUrl, init);
        if (!useContentTradeDirectly && version === 'poe2' && primaryResponse.status === 401) {
          const fallbackResponse = await http(POE2_NEXT_CONTENT_TRADE_URL, init);
          return { payload: await readLeagueJson(fallbackResponse), fromContentTrade: true };
        }
        return {
          payload: await readLeagueJson(primaryResponse),
          fromContentTrade: useContentTradeDirectly,
        };
      })(),
      timeoutMs,
      t('bookmark.league.timeout'),
    );
  } catch (err) {
    controller?.abort();
    throw err;
  }
  const rawList = extractRawLeagueList(fetched.payload, fetched.fromContentTrade);
  if (!rawList) {
    throw new Error(t('bookmark.league.invalidFormat'));
  }
  const realm = version === 'poe1' ? 'pc' : 'poe2';
  const leagues = rawList
    .filter(
      (item): item is { id: string; text: string; realm: string } =>
        isObject(item) &&
        item.realm === realm &&
        typeof item.id === 'string' &&
        Boolean(item.id.trim()) &&
        typeof item.text === 'string' &&
        Boolean(item.text.trim()),
    )
    .map((item) => ({ id: item.id.trim(), text: item.text.trim() }));
  return Array.from(new Map(leagues.map((league) => [league.id, league])).values());
}

function isObject(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

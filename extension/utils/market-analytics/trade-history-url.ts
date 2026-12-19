/**
 * 官方非同步交易 history API 的網址（ADR-0025）。
 * PoE1：`/api/trade/history/<league>`；PoE2 官方頁送的是 `/api/trade2/history/poe2/<league>`
 * （多一段 realm，與搜尋路由相同），也接受沒有 realm 的寫法。
 * PoE 2 專屬網域（`pathofexile2.com`）的路徑根是 `trade`：`/api/trade/history/poe2/<league>`。
 */
import { tradeVersionProfiles, type PoeVersion } from '../trade-context';
import { getTradeRouteRootForOrigin, isPoe2OnlyTradeHost } from '../trade-realms';

const TRADE_HISTORY_PATH = /^\/api\/(trade2?)\/history\/(?:poe2\/)?([^/?#]+)\/?$/;

export interface TradeHistoryTarget {
  readonly gameVersion: PoeVersion;
  readonly league: string;
}

export function parseTradeHistoryUrl(url: string, base: string): TradeHistoryTarget | undefined {
  if (!url || !url.includes('/history/')) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(url, base);
  } catch {
    return undefined;
  }
  const match = TRADE_HISTORY_PATH.exec(parsed.pathname);
  if (!match) return undefined;
  let league: string;
  try {
    league = decodeURIComponent(match[2]).trim();
  } catch {
    return undefined;
  }
  if (!league) return undefined;
  const isPoe2 = match[1] === 'trade2' || isPoe2OnlyTradeHost(parsed.hostname);
  return { gameVersion: isPoe2 ? 'poe2' : 'poe1', league };
}

/** 與官方 history 頁相同的網址 */
export function buildTradeHistoryUrl(origin: string, version: PoeVersion, league: string): string {
  const { searchVersionSegment } = tradeVersionProfiles[version];
  const realm = searchVersionSegment ? `${searchVersionSegment}/` : '';
  const routeRoot = getTradeRouteRootForOrigin(version, origin);
  return `${origin}/api/${routeRoot}/history/${realm}${encodeURIComponent(league)}`;
}

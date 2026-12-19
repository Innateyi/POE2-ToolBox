import {
  decodeRepeatedly,
  detectTradeContextFromUrl,
  getTradeLeague,
  type PoeVersion,
} from '@/utils/trade-context';
import { resolveTradeRealmId, TRADE_REALMS, type TradeRealmId } from '@/utils/trade-realms';
import { splitPoe2LocalePrefix } from '@/utils/trade-route-boundary';
import { normalizeLeague } from './sale-record';

/**
 * 從官方市集分頁開啟市集統計時要先選的版本、伺服器與聯盟（ADR-0025）。
 * Background 依發出開啟的分頁網址算出來，放在市集統計頁網址的 hash，頁面讀到後選取一次就清掉。
 */
export interface MarketAnalyticsFocus {
  readonly gameVersion: PoeVersion;
  readonly realm: TradeRealmId;
  readonly league?: string;
}

const TRADE_HISTORY_PAGE = /^\/trade2?\/history\/(?:poe2\/)?([^/]+)\/?$/;

/** 交易紀錄頁的聯盟；與 `getTradeLeague` 一樣解開多層網址編碼 */
function historyPageLeague(pathname: string): string | undefined {
  const match = TRADE_HISTORY_PAGE.exec(splitPoe2LocalePrefix(pathname).tradePathname);
  return match ? decodeRepeatedly(match[1]) : undefined;
}

/** 官方市集分頁網址 → 要先選的版本、伺服器與聯盟；不是官方市集頁時為 undefined */
export function focusFromTradeUrl(rawUrl: string | undefined): MarketAnalyticsFocus | undefined {
  const context = detectTradeContextFromUrl(rawUrl);
  if (!rawUrl || !context.isTradePage) return undefined;
  const url = new URL(rawUrl);
  const realm = resolveTradeRealmId(url.hostname);
  if (!realm) return undefined;
  const league = normalizeLeague(
    getTradeLeague(url.pathname, url.hostname) ?? historyPageLeague(url.pathname),
  );
  return league
    ? { gameVersion: context.version, realm, league }
    : { gameVersion: context.version, realm };
}

/** 市集統計頁網址的 hash（含 `#`） */
export function encodeFocusHash(focus: MarketAnalyticsFocus): string {
  const params = new URLSearchParams({ game: focus.gameVersion, realm: focus.realm });
  if (focus.league) params.set('league', focus.league);
  return `#${params.toString()}`;
}

/** 讀市集統計頁網址的 hash；格式不對或值不在允許範圍時為 undefined */
export function parseFocusHash(hash: string): MarketAnalyticsFocus | undefined {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const game = params.get('game');
  const realm = TRADE_REALMS.find((entry) => entry.id === params.get('realm'))?.id;
  if ((game !== 'poe1' && game !== 'poe2') || !realm) return undefined;
  const league = normalizeLeague(params.get('league') ?? undefined);
  return league ? { gameVersion: game, realm, league } : { gameVersion: game, realm };
}

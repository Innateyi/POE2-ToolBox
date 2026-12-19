/**
 * PoE 2 專屬網域 `pathofexile2.com`：同一套官方前端，但市集路徑根是 `/trade`（不是 `/trade2`），
 * 頁面 `/trade/search/poe2/<league>/<id>`、API `/api/trade/...`、推播 `/api/trade/live/poe2/...`。
 */
import { describe, expect, it } from 'vitest';
import {
  detectTradeContextFromUrl,
  getPoeVersion,
  getPoeVersionFromUrl,
  getTradeLeague,
  parseTradePath,
  readTradeUrlLeague,
} from '@/utils/trade-context';
import {
  buildTradeRootUrl,
  getTradeRouteRoot,
  isPoe2OnlyTradeHost,
  isSupportedTradeHost,
  resolveTradeOrigin,
  resolveTradeRealmId,
  TRADE_PAGE_MATCH_PATTERNS,
} from '@/utils/trade-realms';
import {
  isTradePagePath,
  POE2_SPA_SITE_MATCH_PATTERNS,
  POE2_SPA_TRADE_EXCLUDE_PATTERNS,
  splitPoe2LocalePrefix,
} from '@/utils/trade-route-boundary';
import { MARKET_TRANSLATION_MATCH_PATTERNS } from '@/utils/market-translation-protocol';
import { resolveActionPopupForUrl } from '@/utils/action-sidebar-toggle';
import { isTwoColumnEligiblePath } from '@/utils/two-column-layout';
import {
  isSameTradeSearchPageUrl,
  parseTradeSearchUrl,
  withTradeLeague,
  withTradeSearchId,
} from '@/utils/trade-search-identity';
import { shouldOfferMarketTranslation } from '@/utils/onboarding';
import { buildTradeCodeUrl } from '@/utils/pob-shopping-list';
import { readBookmarkTargetContext, resolveBookmarkUrl } from '@/utils/bookmark-target';
import { isTradeHistoryPath } from '@/entrypoints/content/logic/sale-history-strip';
import { buildDefaultTradeUrl, isEligibleTradeUrl } from '@/utils/live-search-coordinator';
import { buildLiveSearchWebSocketUrl } from '@/entrypoints/content/logic/live-search-trade-endpoint';
import { buildCanonicalTradeSearchUrl } from '@/entrypoints/content/logic/live-search-sources/source-filters';
import { buildSimilarSearchUrl } from '@/entrypoints/content/logic/similar-search-transport';
import { getOfficialSoundSettingKey } from '@/entrypoints/content/logic/live-search-sound-notifier';
import {
  buildTradeHistoryUrl,
  parseTradeHistoryUrl,
} from '@/utils/market-analytics/trade-history-url';
import { focusFromTradeUrl } from '@/utils/market-analytics/page-focus';
import { buildPinnedItemFetchUrl, buildPinnedItemSourceUrl } from '@/utils/pinned-item-actions';
import type { PinnedItemSnapshot } from '@/utils/pinned-items';
import { resolvePageLocale } from '@/utils/locale-resolution';
import {
  isMarketTranslationHost,
  resolveMarketTranslationLocale,
} from '@/utils/market-translation';

const POE2_ORIGIN = 'https://pathofexile2.com';
const SEARCH_URL = `${POE2_ORIGIN}/trade/search/poe2/Conquerors%20of%20Wraeclast/abc123`;

describe('pathofexile2.com is a supported PoE 2 trade host', () => {
  it('belongs to the international realm and is PoE 2 only', () => {
    expect(isSupportedTradeHost('pathofexile2.com')).toBe(true);
    expect(isSupportedTradeHost('www.pathofexile2.com')).toBe(true);
    expect(resolveTradeRealmId('pathofexile2.com')).toBe('international');
    expect(isPoe2OnlyTradeHost('pathofexile2.com')).toBe(true);
    expect(isPoe2OnlyTradeHost('www.pathofexile.com')).toBe(false);
    expect(isPoe2OnlyTradeHost('notpathofexile2.com')).toBe(false);
  });

  it('uses /trade as the PoE 2 route root on pathofexile2.com and /trade2 elsewhere', () => {
    expect(getTradeRouteRoot('poe2', 'pathofexile2.com')).toBe('trade');
    expect(getTradeRouteRoot('poe2', 'www.pathofexile.com')).toBe('trade2');
    expect(getTradeRouteRoot('poe1', 'www.pathofexile.com')).toBe('trade');
    expect(buildTradeRootUrl(POE2_ORIGIN, 'poe2')).toBe(`${POE2_ORIGIN}/trade`);
  });

  it('resolves English UI locale and keeps market translation available', () => {
    expect(resolvePageLocale({ hostname: 'pathofexile2.com' })).toBe('en');
    expect(resolvePageLocale({ hostname: 'jp.pathofexile2.com' })).toBe('ja');
    expect(isMarketTranslationHost('pathofexile2.com')).toBe(true);
    expect(isMarketTranslationHost('www.pathofexile2.com')).toBe(true);
  });
});

describe('reading pathofexile2.com trade URLs', () => {
  it('treats /trade pages as PoE 2 and reads the league', () => {
    expect(detectTradeContextFromUrl(SEARCH_URL)).toEqual({ isTradePage: true, version: 'poe2' });
    expect(detectTradeContextFromUrl(`${POE2_ORIGIN}/trade`)).toEqual({
      isTradePage: true,
      version: 'poe2',
    });
    expect(detectTradeContextFromUrl(`${POE2_ORIGIN}/api/trade/fetch/x`)).toEqual({
      isTradePage: true,
      version: 'poe2',
    });
    expect(getPoeVersionFromUrl(`${POE2_ORIGIN}/trade/history`)).toBe('poe2');
    expect(getPoeVersion('/trade', 'pathofexile2.com')).toBe('poe2');
    expect(readTradeUrlLeague(SEARCH_URL)).toBe('Conquerors of Wraeclast');
    expect(parseTradePath('/trade/exchange/poe2/Standard', 'pathofexile2.com')?.leagueIndex).toBe(
      3,
    );
  });

  it('recognises the poe2 realm segment from the path alone', () => {
    expect(getPoeVersion('/trade/search/poe2/Standard/abc')).toBe('poe2');
    expect(getTradeLeague('/trade/search/poe2/Standard/abc')).toBe('Standard');
    // 沒有 realm 段的路徑只看路徑時仍是 PoE 1
    expect(getPoeVersion('/trade/search/Standard/abc')).toBe('poe1');
    expect(getPoeVersion('/trade')).toBe('poe1');
  });

  it('matches the market analytics focus and history API', () => {
    expect(focusFromTradeUrl(`${POE2_ORIGIN}/trade/history/poe2/Standard`)).toEqual({
      gameVersion: 'poe2',
      realm: 'international',
      league: 'Standard',
    });
    expect(parseTradeHistoryUrl('/api/trade/history/poe2/Standard', POE2_ORIGIN)).toEqual({
      gameVersion: 'poe2',
      league: 'Standard',
    });
    expect(buildTradeHistoryUrl(POE2_ORIGIN, 'poe2', 'Standard')).toBe(
      `${POE2_ORIGIN}/api/trade/history/poe2/Standard`,
    );
  });

  it('counts as an eligible live search tab for PoE 2 only', () => {
    expect(isEligibleTradeUrl(SEARCH_URL, 'poe2')).toBe(true);
    expect(isEligibleTradeUrl(SEARCH_URL, 'poe1')).toBe(false);
  });
});

describe('building pathofexile2.com trade URLs', () => {
  it('builds live search, similar search and canonical search URLs with /trade', () => {
    expect(buildLiveSearchWebSocketUrl(POE2_ORIGIN, 'poe2', 'Standard', 'abc')).toBe(
      'wss://pathofexile2.com/api/trade/live/poe2/Standard/abc',
    );
    expect(buildSimilarSearchUrl(POE2_ORIGIN, 'poe2', 'Standard')).toBe(
      `${POE2_ORIGIN}/api/trade/search/poe2/Standard`,
    );
    expect(buildCanonicalTradeSearchUrl('poe2', 'Standard', 'abc', POE2_ORIGIN)).toBe(
      `${POE2_ORIGIN}/trade/search/poe2/Standard/abc`,
    );
    expect(buildDefaultTradeUrl('poe2', POE2_ORIGIN)).toBe(`${POE2_ORIGIN}/trade`);
  });

  it('sends PoE 1 URLs to the default domain because pathofexile2.com has no PoE 1 trade', () => {
    expect(buildDefaultTradeUrl('poe1', POE2_ORIGIN)).toBe('https://www.pathofexile.com/trade');
    expect(buildCanonicalTradeSearchUrl('poe1', 'Standard', 'abc', POE2_ORIGIN)).toBe(
      'https://www.pathofexile.com/trade/search/Standard/abc',
    );
    expect(buildTradeRootUrl(POE2_ORIGIN, 'poe1')).toBe('https://www.pathofexile.com/trade');
    expect(resolveTradeOrigin(POE2_ORIGIN, 'poe2')).toBe(POE2_ORIGIN);
    expect(
      buildTradeCodeUrl({ origin: POE2_ORIGIN, version: 'poe1', league: 'Standard', code: 'x' }),
    ).toBe('https://www.pathofexile.com/trade/search/Standard/x');
    expect(
      buildTradeCodeUrl({ origin: POE2_ORIGIN, version: 'poe2', league: 'Dawn', code: 'x' }),
    ).toBe(`${POE2_ORIGIN}/trade/search/poe2/Dawn/x`);
  });

  it('builds pinned item URLs for the origin the item was pinned on', () => {
    const snapshot = {
      id: 'item1',
      gameVersion: 'poe2',
      realm: 'international',
      origin: POE2_ORIGIN,
      league: 'Standard',
      sourceSearchId: 'abc',
    } as PinnedItemSnapshot;
    expect(buildPinnedItemFetchUrl(snapshot, 'abc')).toBe(
      `${POE2_ORIGIN}/api/trade/fetch/item1?query=abc&realm=poe2`,
    );
    expect(buildPinnedItemSourceUrl(snapshot)).toBe(
      `${POE2_ORIGIN}/trade/search/poe2/Standard/abc`,
    );
  });

  it('reads the official sound setting from the trade lscache bucket', () => {
    expect(getOfficialSoundSettingKey('poe2', 'pathofexile2.com')).toBe('lscache-tradewoop');
    expect(getOfficialSoundSettingKey('poe2', 'www.pathofexile.com')).toBe('lscache-trade2woop');
    expect(getOfficialSoundSettingKey('poe1', 'www.pathofexile.com')).toBe('lscache-tradewoop');
  });
});

describe('opening bookmarks across pathofexile.com and pathofexile2.com', () => {
  it('rewrites the PoE 2 route root for the current domain', () => {
    expect(
      resolveBookmarkUrl(
        'https://www.pathofexile.com/trade2/search/poe2/Standard/abc',
        { leaguePinned: true },
        { origin: POE2_ORIGIN },
      ),
    ).toBe(`${POE2_ORIGIN}/trade/search/poe2/Standard/abc`);
    expect(
      resolveBookmarkUrl(
        `${POE2_ORIGIN}/trade/search/poe2/Standard/abc`,
        { leaguePinned: true },
        { origin: 'https://www.pathofexile.com' },
      ),
    ).toBe('https://www.pathofexile.com/trade2/search/poe2/Standard/abc');
  });

  it('applies the current league to auto-league bookmarks on pathofexile2.com', () => {
    expect(
      resolveBookmarkUrl(
        'https://www.pathofexile.com/trade2/search/poe2/Standard/abc',
        { leaguePinned: false },
        { origin: POE2_ORIGIN, league: 'Conquerors of Wraeclast' },
      ),
    ).toBe(`${POE2_ORIGIN}/trade/search/poe2/Conquerors%20of%20Wraeclast/abc`);
  });

  it('keeps PoE 1 bookmarks on their own domain', () => {
    const poe1 = 'https://www.pathofexile.com/trade/search/Standard/abc';
    expect(resolveBookmarkUrl(poe1, { leaguePinned: true }, { origin: POE2_ORIGIN })).toBe(poe1);
  });

  it('keeps a bookmark whose path cannot be parsed instead of moving it to a missing route', () => {
    const malformed = 'https://www.pathofexile.com/trade2/search/Standard/abc';
    expect(resolveBookmarkUrl(malformed, { leaguePinned: true }, { origin: POE2_ORIGIN })).toBe(
      malformed,
    );
  });
});

describe('localized path prefixes on pathofexile2.com (/:lang/trade/...)', () => {
  const BR_SEARCH_URL = `${POE2_ORIGIN}/br/trade/search/poe2/Conquerors%20of%20Wraeclast/H4sIabc`;

  it('includes locale-prefixed trade routes in manifest match and exclude patterns', () => {
    expect(TRADE_PAGE_MATCH_PATTERNS).toContain('*://*.pathofexile2.com/br/trade*');
    expect(TRADE_PAGE_MATCH_PATTERNS).toContain('*://*.pathofexile2.com/jp/trade*');
    expect(TRADE_PAGE_MATCH_PATTERNS).toContain('*://*.pathofexile2.com/en/trade*');
    expect(POE2_SPA_TRADE_EXCLUDE_PATTERNS).toContain('*://*.pathofexile2.com/br/trade');
    expect(POE2_SPA_TRADE_EXCLUDE_PATTERNS).toContain('*://*.pathofexile2.com/br/trade/*');
    expect(MARKET_TRANSLATION_MATCH_PATTERNS).toContain('*://pathofexile2.com/en/trade*');
    expect(MARKET_TRANSLATION_MATCH_PATTERNS).not.toContain('*://pathofexile2.com/br/trade*');
  });

  it('splits locale prefixes and recognises trade boundaries without matching non-trade paths', () => {
    expect(splitPoe2LocalePrefix('/br/trade/search/poe2')).toEqual({
      localePrefix: 'br',
      tradePathname: '/trade/search/poe2',
    });
    expect(splitPoe2LocalePrefix('//br/trade')).toEqual({ tradePathname: '//br/trade' });
    expect(isTradePagePath('/br/trade')).toBe(true);
    expect(isTradePagePath('/br/trade/search/poe2')).toBe(true);
    expect(isTradePagePath('/jp/trade/exchange/poe2')).toBe(true);
    expect(isTradePagePath('/br/home')).toBe(false);
    expect(isTradePagePath('/br/tradehouse')).toBe(false);
    expect(isTradePagePath('//br/trade')).toBe(false);
  });

  it('parses PoE 2 version, league, search identity, two-column, action popup, live search, and focus', () => {
    expect(detectTradeContextFromUrl(BR_SEARCH_URL)).toEqual({
      isTradePage: true,
      version: 'poe2',
    });
    expect(getPoeVersion('/br/trade', 'pathofexile2.com')).toBe('poe2');
    expect(getPoeVersionFromUrl(`${POE2_ORIGIN}/kr/trade/history`)).toBe('poe2');
    expect(readTradeUrlLeague(BR_SEARCH_URL)).toBe('Conquerors of Wraeclast');
    expect(
      parseTradePath('/br/trade/search/poe2/Standard/H4sI1', 'pathofexile2.com'),
    ).toMatchObject({
      version: 'poe2',
      routeRootIndex: 1,
      leagueIndex: 4,
    });
    expect(parseTradeSearchUrl(BR_SEARCH_URL)).toEqual({
      gameVersion: 'poe2',
      league: 'conquerors of wraeclast',
      searchId: 'H4sIabc',
    });
    expect(withTradeSearchId(BR_SEARCH_URL, 'H4sIxyz')).toBe(
      `${POE2_ORIGIN}/br/trade/search/poe2/Conquerors%20of%20Wraeclast/H4sIxyz`,
    );
    expect(withTradeLeague(BR_SEARCH_URL, 'Standard')).toBe(
      `${POE2_ORIGIN}/br/trade/search/poe2/Standard/H4sIabc`,
    );
    expect(isSameTradeSearchPageUrl(BR_SEARCH_URL, `${BR_SEARCH_URL}/live`)).toBe(true);
    expect(isTwoColumnEligiblePath('/br/trade/search/poe2')).toBe(true);
    expect(isTwoColumnEligiblePath('/br/trade/settings')).toBe(false);
    expect(resolveActionPopupForUrl(BR_SEARCH_URL)).toBe('');
    expect(resolveActionPopupForUrl(`${POE2_ORIGIN}/br/home`)).toBe('popup.html');
    expect(isEligibleTradeUrl(BR_SEARCH_URL, 'poe2')).toBe(true);
    expect(isEligibleTradeUrl(BR_SEARCH_URL, 'poe1')).toBe(false);
    expect(focusFromTradeUrl(`${POE2_ORIGIN}/br/trade/history/poe2/Standard`)).toEqual({
      gameVersion: 'poe2',
      realm: 'international',
      league: 'Standard',
    });
    expect(isTradeHistoryPath('/br/trade/history/poe2/Standard')).toBe(true);
    expect(isTradeHistoryPath('/br/trade/search/poe2')).toBe(false);
    expect(buildDefaultTradeUrl('poe2', BR_SEARCH_URL)).toBe(`${POE2_ORIGIN}/br/trade`);
    expect(readBookmarkTargetContext(new URL(BR_SEARCH_URL))).toEqual({
      origin: POE2_ORIGIN,
      localePrefix: 'br',
      league: 'Conquerors of Wraeclast',
    });
    expect(
      resolveBookmarkUrl(
        'https://www.pathofexile.com/trade2/search/poe2/Standard/abc',
        { leaguePinned: true },
        readBookmarkTargetContext(new URL(BR_SEARCH_URL)),
      ),
    ).toBe(`${POE2_ORIGIN}/br/trade/search/poe2/Standard/abc`);
    expect(
      resolveBookmarkUrl(
        `${POE2_ORIGIN}/trade/search/poe2/Standard/abc`,
        { leaguePinned: true },
        readBookmarkTargetContext(new URL(BR_SEARCH_URL)),
      ),
    ).toBe(`${POE2_ORIGIN}/br/trade/search/poe2/Standard/abc`);
    expect(
      resolveBookmarkUrl(
        BR_SEARCH_URL,
        { leaguePinned: true },
        readBookmarkTargetContext(new URL(SEARCH_URL)),
      ),
    ).toBe(`${POE2_ORIGIN}/trade/search/poe2/Conquerors%20of%20Wraeclast/H4sIabc`);
    expect(
      resolveBookmarkUrl(
        BR_SEARCH_URL,
        { leaguePinned: true },
        { origin: 'https://www.pathofexile.com' },
      ),
    ).toBe('https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast/H4sIabc');
  });

  it('resolves non-English path locale and disables Chinese market translation on localized paths', () => {
    expect(
      resolvePageLocale({ hostname: 'pathofexile2.com', pathname: '/br/trade/search/poe2' }),
    ).toBe('pt');
    expect(
      resolvePageLocale({ hostname: 'pathofexile2.com', pathname: '/jp/trade/search/poe2' }),
    ).toBe('ja');
    expect(
      resolvePageLocale({ hostname: 'pathofexile2.com', pathname: '/kr/trade/search/poe2' }),
    ).toBe('ko');
    expect(
      resolvePageLocale({
        hostname: 'pathofexile2.com',
        pathname: '/en/trade/search/poe2',
        htmlLang: 'pt-BR',
      }),
    ).toBe('en');

    expect(isMarketTranslationHost('pathofexile2.com', '/br/trade/search/poe2')).toBe(false);
    expect(isMarketTranslationHost('pathofexile2.com', '/en/trade/search/poe2')).toBe(true);
    expect(
      resolveMarketTranslationLocale({
        enabled: true,
        displayLocale: 'zh-TW',
        hostname: 'pathofexile2.com',
        pathname: '/br/trade/search/poe2',
      }),
    ).toBeNull();
    expect(
      resolveMarketTranslationLocale({
        enabled: true,
        displayLocale: 'zh-TW',
        hostname: 'pathofexile2.com',
        pathname: '/en/trade/search/poe2',
      }),
    ).toBe('zh-TW');
    expect(
      shouldOfferMarketTranslation({
        hostname: 'pathofexile2.com',
        pathname: '/br/trade/search/poe2',
        displayLocale: 'zh-TW',
      }),
    ).toBe(false);
  });

  it('supports Korea (Kakao) PoE 1/2 (poe.kakaogames.com) and PoE 2-only new domain (poe2.kakaogames.com)', () => {
    expect(isSupportedTradeHost('poe.kakaogames.com')).toBe(true);
    expect(isSupportedTradeHost('poe2.kakaogames.com')).toBe(true);
    expect(isPoe2OnlyTradeHost('poe.kakaogames.com')).toBe(false);
    expect(isPoe2OnlyTradeHost('poe2.kakaogames.com')).toBe(true);
    expect(resolveTradeRealmId('poe.kakaogames.com')).toBe('international');
    expect(resolveTradeRealmId('poe2.kakaogames.com')).toBe('international');

    expect(TRADE_PAGE_MATCH_PATTERNS).toContain('*://poe.kakaogames.com/trade*');
    expect(TRADE_PAGE_MATCH_PATTERNS).toContain('*://poe2.kakaogames.com/trade*');
    expect(POE2_SPA_SITE_MATCH_PATTERNS).toContain('*://poe2.kakaogames.com/*');
    expect(POE2_SPA_TRADE_EXCLUDE_PATTERNS).toContain('*://poe2.kakaogames.com/trade');
    expect(POE2_SPA_TRADE_EXCLUDE_PATTERNS).toContain('*://poe2.kakaogames.com/trade/*');

    expect(getTradeRouteRoot('poe1', 'poe.kakaogames.com')).toBe('trade');
    expect(getTradeRouteRoot('poe2', 'poe.kakaogames.com')).toBe('trade2');
    expect(getTradeRouteRoot('poe2', 'poe2.kakaogames.com')).toBe('trade');

    expect(resolveTradeOrigin('https://poe2.kakaogames.com', 'poe1')).toBe(
      'https://poe.kakaogames.com',
    );
    expect(resolveTradeOrigin('https://poe2.kakaogames.com', 'poe2')).toBe(
      'https://poe2.kakaogames.com',
    );
    expect(buildTradeRootUrl('https://poe2.kakaogames.com', 'poe1')).toBe(
      'https://poe.kakaogames.com/trade',
    );
    expect(buildTradeRootUrl('https://poe2.kakaogames.com', 'poe2')).toBe(
      'https://poe2.kakaogames.com/trade',
    );
    expect(buildTradeRootUrl('https://poe.kakaogames.com', 'poe2')).toBe(
      'https://poe.kakaogames.com/trade2',
    );

    expect(
      resolveBookmarkUrl(
        'https://poe.kakaogames.com/trade2/search/poe2/Standard/abc',
        { leaguePinned: true },
        { origin: 'https://poe2.kakaogames.com' },
      ),
    ).toBe('https://poe2.kakaogames.com/trade/search/poe2/Standard/abc');
    expect(
      resolveBookmarkUrl(
        'https://poe2.kakaogames.com/trade/search/poe2/Standard/abc',
        { leaguePinned: true },
        { origin: 'https://poe.kakaogames.com' },
      ),
    ).toBe('https://poe.kakaogames.com/trade2/search/poe2/Standard/abc');
    expect(
      resolveBookmarkUrl(
        'https://poe.kakaogames.com/trade/search/Standard/abc',
        { leaguePinned: true },
        { origin: 'https://poe2.kakaogames.com' },
      ),
    ).toBe('https://poe.kakaogames.com/trade/search/Standard/abc');
    expect(
      resolveBookmarkUrl(
        'https://pathofexile2.com/br/trade/search/poe2/Standard/abc',
        { leaguePinned: true },
        { origin: 'https://poe2.kakaogames.com', localePrefix: 'br' },
      ),
    ).toBe('https://poe2.kakaogames.com/trade/search/poe2/Standard/abc');
    expect(
      readBookmarkTargetContext(new URL('https://poe2.kakaogames.com/trade/search/poe2/Standard')),
    ).toEqual({
      origin: 'https://poe2.kakaogames.com',
      league: 'Standard',
    });

    expect(resolvePageLocale({ hostname: 'poe.kakaogames.com' })).toBe('ko');
    expect(resolvePageLocale({ hostname: 'poe2.kakaogames.com' })).toBe('ko');
    expect(isMarketTranslationHost('poe.kakaogames.com')).toBe(false);
    expect(isMarketTranslationHost('poe2.kakaogames.com')).toBe(false);
    expect(MARKET_TRANSLATION_MATCH_PATTERNS.some((p) => p.includes('kakaogames'))).toBe(false);
    expect(
      buildLiveSearchWebSocketUrl('https://poe2.kakaogames.com', 'poe2', 'Standard', 'abc'),
    ).toBe('wss://poe2.kakaogames.com/api/trade/live/poe2/Standard/abc');
  });
});

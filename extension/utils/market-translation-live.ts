/**
 * 市集漢化即時官方資料（背景抓取與快取）：
 * 直接向官方各區 data API 抓取最新譯文，不需等擴充發版即可覆蓋新賽季詞綴、篩選器與靜態分類；
 * 抓取或驗證失敗時退回擴充內建打包分片，且不影響開頁 1.5 秒閘門。
 *
 * 介面字串不在這裡刷新：官方 `translate.zh_*.js` 已停止更新，頁面上由
 * `market-translation-locale-context` 直接讀官網註冊的 `/dist/zh_*.json` 補上新字。
 *
 * 官方回應解析與英文對齊實作私有化在內部模組 `./market-translation/live-parsers`。
 */
import { extensionMessaging } from './extension-protocol';
import {
  createMarketLiveCache,
  type MarketLiveCache,
  type MarketLiveDataSourceKey,
} from './market-live-cache';
import {
  parseOfficialTradeStats,
  parseOfficialEnglishTradeStats,
  parseOfficialTradeStatic,
  parseOfficialTradeFilters,
  parseOfficialEnglishTradeFilters,
  parseOfficialTradeItems,
  parseOfficialEnglishTradeItems,
  alignLiveStatsWithEnglish,
  alignLiveTradeItemsWithEnglish,
  isFiltersMostlyEnglish,
} from './market-translation/live-parsers';
import type { MarketTranslationLocale } from './market-translation';
import type { PoeVersion } from './trade-context';

const FETCH_TIMEOUT_MS = 10_000;

export interface MarketTranslationRefreshRequest {
  version: PoeVersion;
  locale: MarketTranslationLocale;
  force?: boolean;
}

export type MarketTranslationRefreshOutcome =
  | { ok: true; updated: boolean; sources: string[] }
  | { ok: false; error: string };

export type MarketLiveHttpClient = (
  url: string,
  init?: RequestInit,
) => Promise<Pick<Response, 'ok' | 'status' | 'text' | 'json'>>;

export interface MarketTranslationLiveService {
  refresh(request: MarketTranslationRefreshRequest): Promise<MarketTranslationRefreshOutcome>;
}

function getRealmEndpoints(version: PoeVersion, locale: MarketTranslationLocale) {
  const apiBase = version === 'poe2' ? '/api/trade2/data' : '/api/trade/data';
  const origin = locale === 'zh-TW' ? 'https://pathofexile.tw' : 'https://poe.game.qq.com';
  return {
    statsUrl: `${origin}${apiBase}/stats`,
    staticUrl: `${origin}${apiBase}/static`,
    filtersUrl: `${origin}${apiBase}/filters`,
    itemsUrl: `${origin}${apiBase}/items`,
    enStatsUrl: `https://www.pathofexile.com${apiBase}/stats`,
    enFiltersUrl: `https://www.pathofexile.com${apiBase}/filters`,
    enItemsUrl: `https://www.pathofexile.com${apiBase}/items`,
  };
}

async function fetchWithTimeout(http: MarketLiveHttpClient, url: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await http(url, { credentials: 'omit', signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(http: MarketLiveHttpClient, url: string): Promise<unknown> {
  const res = await fetchWithTimeout(http, url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export function createMarketTranslationLiveService(
  options: {
    cache?: MarketLiveCache;
    http?: MarketLiveHttpClient;
  } = {},
): MarketTranslationLiveService {
  const cache = options.cache ?? createMarketLiveCache();
  const http: MarketLiveHttpClient = options.http ?? fetch;
  const activeRequests = new Map<string, Promise<MarketTranslationRefreshOutcome>>();

  async function runRefresh(
    request: MarketTranslationRefreshRequest,
  ): Promise<MarketTranslationRefreshOutcome> {
    const { version, locale, force } = request;
    const state = await cache.readRefreshState(version, locale, { force });
    const attemptedSources = state.sourcesToFetch;

    if (attemptedSources.length === 0) {
      // 都還新鮮但仍是舊格式：拆開存放，之後頁面啟動不必讀英文資料；同時清掉舊版介面字典槽位
      const migrateLegacy = state.isLegacyData && Boolean(state.data);
      if (migrateLegacy || state.hasLegacyUi) {
        await cache.writeRefresh(version, locale, { previous: state, migrateLegacy });
      }
      return { ok: true, updated: false, sources: [] };
    }

    const toFetch = new Set<MarketLiveDataSourceKey>(attemptedSources);
    const endpoints = getRealmEndpoints(version, locale);
    const [statsRes, staticRes, filtersRes, itemsRes, enStatsRes, enFiltersRes, enItemsRes] =
      await Promise.allSettled([
        toFetch.has('stats')
          ? fetchJson(http, endpoints.statsUrl).then(parseOfficialTradeStats)
          : Promise.resolve(null),
        toFetch.has('static')
          ? fetchJson(http, endpoints.staticUrl).then(parseOfficialTradeStatic)
          : Promise.resolve(null),
        toFetch.has('filters')
          ? fetchJson(http, endpoints.filtersUrl).then(parseOfficialTradeFilters)
          : Promise.resolve(null),
        toFetch.has('items')
          ? fetchJson(http, endpoints.itemsUrl).then(parseOfficialTradeItems)
          : Promise.resolve(null),
        toFetch.has('enStats')
          ? fetchJson(http, endpoints.enStatsUrl).then(parseOfficialEnglishTradeStats)
          : Promise.resolve(null),
        toFetch.has('enFilters')
          ? fetchJson(http, endpoints.enFiltersUrl).then(parseOfficialEnglishTradeFilters)
          : Promise.resolve(null),
        toFetch.has('enItems')
          ? fetchJson(http, endpoints.enItemsUrl).then(parseOfficialEnglishTradeItems)
          : Promise.resolve(null),
      ]);

    const prevData = state.data;
    const rawNextStats = statsRes.status === 'fulfilled' ? statsRes.value : null;
    const nextStatic = staticRes.status === 'fulfilled' ? staticRes.value : null;
    const rawNextFilters = filtersRes.status === 'fulfilled' ? filtersRes.value : null;
    const rawNextItems = itemsRes.status === 'fulfilled' ? itemsRes.value : null;
    const nextEnStats = enStatsRes.status === 'fulfilled' ? enStatsRes.value : null;
    const nextEnFields = enFiltersRes.status === 'fulfilled' ? enFiltersRes.value : null;
    const nextEnItems = enItemsRes.status === 'fulfilled' ? enItemsRes.value : null;

    const effectiveEnStats = nextEnStats ?? prevData?.enStats;
    const effectiveEnFields = nextEnFields ?? prevData?.enFields;
    const effectiveEnItems = nextEnItems ?? prevData?.enItems;

    let nextStats = rawNextStats;
    if (nextStats && effectiveEnStats) {
      nextStats = alignLiveStatsWithEnglish(nextStats, effectiveEnStats);
    }
    let nextFilters = rawNextFilters;
    if (
      nextFilters &&
      effectiveEnFields &&
      isFiltersMostlyEnglish(nextFilters, effectiveEnFields)
    ) {
      nextFilters = null;
    }
    const nextTradeItems =
      rawNextItems && effectiveEnItems
        ? alignLiveTradeItemsWithEnglish(rawNextItems, effectiveEnItems)
        : null;

    const updatedDataSources: MarketLiveDataSourceKey[] = [];
    if (nextStats) updatedDataSources.push('stats');
    if (nextStatic) updatedDataSources.push('static');
    if (nextFilters) updatedDataSources.push('filters');
    if (nextTradeItems) updatedDataSources.push('items');
    if (nextEnStats) updatedDataSources.push('enStats');
    if (nextEnFields) updatedDataSources.push('enFilters');
    if (nextEnItems) updatedDataSources.push('enItems');

    // 若本次補抓到 enStats 而既有的 stats 尚未依英文對齊，一併修剪既有 stats 以免重複 id 錯位
    let retainedStats = prevData?.stats;
    if (!nextStats && retainedStats && nextEnStats) {
      retainedStats = alignLiveStatsWithEnglish(retainedStats, nextEnStats) ?? undefined;
    }

    const updatedSet = new Set<MarketLiveDataSourceKey>(updatedDataSources);
    const failedSources = attemptedSources.filter((source) => !updatedSet.has(source));

    await cache.writeRefresh(version, locale, {
      previous: state,
      ...(updatedDataSources.length > 0
        ? {
            data: {
              stats: nextStats ?? retainedStats,
              static: nextStatic ?? prevData?.static,
              filters: nextFilters ?? prevData?.filters,
              tradeItems: nextTradeItems ?? prevData?.tradeItems,
              enStats: effectiveEnStats,
              enFields: effectiveEnFields,
              enItems: effectiveEnItems,
            },
            updatedDataSources,
          }
        : state.isLegacyData && state.data
          ? { migrateLegacy: true }
          : {}),
      failedSources,
    });

    if (updatedDataSources.length > 0) {
      return { ok: true, updated: true, sources: updatedDataSources };
    }
    return { ok: false, error: '所有官方翻譯來源皆取得失敗或格式不符' };
  }

  return {
    refresh(request) {
      const key = `${request.version}:${request.locale}:${request.force ? '1' : '0'}`;
      const existing = activeRequests.get(key);
      if (existing) return existing;
      const promise = runRefresh(request).finally(() => activeRequests.delete(key));
      activeRequests.set(key, promise);
      return promise;
    },
  };
}

export function registerMarketTranslationBackgroundHandlers(
  options: {
    service?: MarketTranslationLiveService;
  } = {},
): MarketTranslationLiveService {
  const service = options.service ?? createMarketTranslationLiveService();
  extensionMessaging.onMessage('marketTranslation:refresh', ({ data }) => service.refresh(data));
  return service;
}

/**
 * Sale Record 的歷史匯率（ADR-0025）：
 * - 台服：自動以 `webtw.poecdn.com` 的 UTC 每日 Currency Exchange 快照回填。
 * - 國際服：售出 24 小時內擷取的紀錄鎖定當下 poe.ninja 匯率；更舊的紀錄自動以
 *   `web.poecdn.com` 的 UTC 每日 Currency Exchange 快照回填。
 * - 騰訊服：沒有公開匯率來源，不換算（介面改顯示各通貨合計）。
 */
import type { CurrencyRateSnapshot } from '../price-comparison';
import {
  buildCurrencyExchangeUrl,
  getLatestCompletedHourTimestamp,
  hasSufficientCoreCoverage,
  solveTwCurrencyRates,
  TW_CURRENCY_EXCHANGE_MAX_LOOKBACK_HOURS,
  type CurrencyExchangeCdnHost,
  type TwCurrencyExchangeBucket,
  type TwCurrencyExchangeHttpClient,
} from '../tw-currency-exchange';
import type { PoeVersion } from '../trade-context';
import type { TradeRealmId } from '../trade-realms';
import type { LeagueKey, SaleRecord, SaleValuation } from './sale-record';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** 售出後多久內擷取，仍視為「即時匯率等於售出時匯率」 */
export const LIVE_RATE_LOCK_WINDOW_MS = DAY_MS;

export function toUtcDay(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, 10);
}

/** 匯率來源：即時匯率沿用既有 Economy 服務；每日快照由 CDN 解出 */
export interface SaleRateSource {
  fetchLive(key: LeagueKey): Promise<CurrencyRateSnapshot | undefined>;
  fetchDaily(key: LeagueKey, utcDay: string): Promise<CurrencyRateSnapshot | undefined>;
}

export type ValuationPlan =
  | { readonly kind: 'live' }
  | { readonly kind: 'daily'; readonly utcDay: string }
  | { readonly kind: 'none'; readonly reason: 'unsupported-realm' };

/** 決定一筆紀錄應該用哪種匯率 */
export function planValuation(
  record: Pick<SaleRecord, 'realm' | 'soldAt'>,
  observedAt: number,
): ValuationPlan {
  const realm: TradeRealmId = record.realm;
  if (realm === 'tencent') return { kind: 'none', reason: 'unsupported-realm' };
  if (realm === 'garena-tw') return { kind: 'daily', utcDay: toUtcDay(record.soldAt) };
  if (observedAt - record.soldAt <= LIVE_RATE_LOCK_WINDOW_MS) return { kind: 'live' };
  return { kind: 'daily', utcDay: toUtcDay(record.soldAt) };
}

function rateOf(snapshot: CurrencyRateSnapshot, currency: string): number | undefined {
  if (Object.hasOwn(snapshot.rates, currency)) {
    const rate = snapshot.rates[currency];
    return Number.isFinite(rate) && rate > 0 ? rate : undefined;
  }
  return snapshot.primary === currency ? 1 : undefined;
}

/** 以快照建立一筆紀錄的匯率；售價通貨不在快照裡時回傳 undefined */
export function valuationFromSnapshot(
  record: Pick<SaleRecord, 'price'>,
  snapshot: CurrencyRateSnapshot,
  source: SaleValuation['source'],
  lockedAt: number,
): SaleValuation | undefined {
  if (!record.price) return undefined;
  const currencyRate = rateOf(snapshot, record.price.currency);
  if (currencyRate === undefined) return undefined;
  const divineRate = rateOf(snapshot, 'divine');
  return {
    source,
    primary: snapshot.primary,
    currencyRate,
    ...(divineRate !== undefined ? { divineRate } : {}),
    lockedAt,
  };
}

export function cdnHostForRealm(realm: TradeRealmId): CurrencyExchangeCdnHost | undefined {
  if (realm === 'garena-tw') return 'webtw.poecdn.com';
  if (realm === 'international') return 'web.poecdn.com';
  return undefined;
}

export interface DailySnapshotFetcherOptions {
  http?: TwCurrencyExchangeHttpClient;
  now?: () => number;
  loadIdMap: (version: PoeVersion) => Promise<Readonly<Record<string, string>>>;
  maxLookbackHours?: number;
}

/**
 * 取某個 UTC 日的匯率：從當天最後一個完整小時（今天則是最新的完整小時）往回，
 * 最多補抓 6 小時直到涵蓋核心通貨。沒有任何成交資料時回傳 undefined。
 */
export function createDailySnapshotFetcher(options: DailySnapshotFetcherOptions) {
  const http = options.http ?? fetch;
  const now = options.now ?? Date.now;
  const maxLookback = Math.max(
    1,
    options.maxLookbackHours ?? TW_CURRENCY_EXCHANGE_MAX_LOOKBACK_HOURS,
  );

  return async (key: LeagueKey, utcDay: string): Promise<CurrencyRateSnapshot | undefined> => {
    const host = cdnHostForRealm(key.realm);
    const dayStart = Date.parse(`${utcDay}T00:00:00Z`);
    if (!host || !Number.isFinite(dayStart)) return undefined;
    const lastHourOfDay = (dayStart + DAY_MS - HOUR_MS) / 1000;
    const startHour = Math.min(lastHourOfDay, getLatestCompletedHourTimestamp(now()));
    if (startHour * 1000 < dayStart) return undefined;

    const idMap = await options.loadIdMap(key.gameVersion);
    const buckets: TwCurrencyExchangeBucket[] = [];
    let latest: CurrencyRateSnapshot | undefined;
    for (let offset = 0; offset < maxLookback; offset += 1) {
      const response = await http(
        buildCurrencyExchangeUrl(host, key.gameVersion, startHour - offset * 3600),
      );
      if (response.status === 404) continue;
      if (!response.ok) break;
      buckets.push((await response.json()) as TwCurrencyExchangeBucket);
      latest = solveTwCurrencyRates({
        version: key.gameVersion,
        league: key.league,
        buckets,
        metadataToTradeId: idMap,
      });
      if (latest && hasSufficientCoreCoverage(key.gameVersion, latest)) return latest;
    }
    return latest;
  };
}

/** 這一天是否已經結束（結束的日子快照不會再變，可以永久快取） */
export function isCompletedUtcDay(utcDay: string, now: number): boolean {
  return toUtcDay(now) > utcDay;
}

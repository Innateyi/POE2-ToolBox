import { parseCurrencyRateSnapshot, type CurrencyRateSnapshot } from './price-comparison';
import type { PoeVersion } from './trade-context';
import type { TradeRealmId } from './trade-realms';
import { broadcastToTradeTabs, type TradeTabBroadcastTransport } from './background-messaging';
import { extensionMessaging } from './extension-protocol';
import { localized, type LocalizedMessage, type MessageValue } from './localized-message';
import {
  createTwCurrencyExchangeAdapter,
  TwCurrencyExchangeEmptyError,
  TwCurrencyExchangeHttpError,
} from './tw-currency-exchange';

export interface EconomyAdapter {
  fetch(league: string): Promise<CurrencyRateSnapshot>;
}

export type EconomyHttpClient = (url: string) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

export function normalizeEconomyLeague(league: string) {
  return league.trim().replace(/\s+/g, ' ');
}

export function normalizeEconomyRealm(realm?: TradeRealmId): TradeRealmId {
  return realm ?? 'international';
}

export function getEconomySnapshotCacheKey(
  version: PoeVersion,
  league: string,
  realm: TradeRealmId = 'international',
) {
  const suffix = `${version}_${normalizeEconomyLeague(league).toLowerCase()}`;
  return realm === 'international'
    ? `economy_snapshot_cache_${suffix}`
    : `economy_snapshot_cache_${realm}_${suffix}`;
}

export function getEconomyErrorCacheKey(
  version: PoeVersion,
  league: string,
  realm: TradeRealmId = 'international',
) {
  const suffix = `${version}_${normalizeEconomyLeague(league).toLowerCase()}`;
  return realm === 'international'
    ? `ninja_error_cache_${suffix}`
    : `economy_error_cache_${realm}_${suffix}`;
}

export interface EconomyAdaptersOptions {
  /** PoE 2 國際服以官方 Currency Exchange CDN（web.poecdn.com）補齊符文／靈魂核心／魔偶市價（ADR-0027） */
  includePoe2ExchangeOverlay?: boolean;
  now?: () => number;
  loadIdMap?: (version: PoeVersion) => Promise<Readonly<Record<string, string>>>;
}

function resolveSnapshotRate(snapshot: CurrencyRateSnapshot, currency: string): number | undefined {
  if (Object.hasOwn(snapshot.rates, currency)) {
    const v = snapshot.rates[currency];
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;
  }
  return snapshot.primary === currency ? 1 : undefined;
}

/**
 * 將官方 Currency Exchange CDN 快照中缺少的項目（符文／靈魂核心／魔偶／工匠石等）
 * 依共同錨點通貨換算後合併進主匯率快照，不覆寫既有的核心通貨匯率。
 */
export function mergeSupplementalCurrencyRates(
  base: CurrencyRateSnapshot,
  supplement: CurrencyRateSnapshot | undefined,
): CurrencyRateSnapshot {
  if (!supplement) return base;
  const anchors = [base.primary, 'divine', 'chaos', 'exalted'];
  let scale: number | undefined;
  for (const anchor of anchors) {
    const baseRate = resolveSnapshotRate(base, anchor);
    const suppRate = resolveSnapshotRate(supplement, anchor);
    if (baseRate && suppRate) {
      scale = baseRate / suppRate;
      break;
    }
  }
  if (!scale || !Number.isFinite(scale) || scale <= 0) return base;

  const mergedRates: Record<string, number> = { ...base.rates };
  for (const [currency, rate] of Object.entries(supplement.rates)) {
    if (currency === base.primary || Object.hasOwn(mergedRates, currency)) continue;
    const converted = rate * scale;
    if (Number.isFinite(converted) && converted > 0) {
      mergedRates[currency] = converted;
    }
  }
  return { primary: base.primary, rates: mergedRates };
}

export function createEconomyAdapters(
  http: EconomyHttpClient = fetch,
  options: EconomyAdaptersOptions = {},
): Record<PoeVersion, EconomyAdapter> {
  const poe2OverlayAdapter = options.includePoe2ExchangeOverlay
    ? createTwCurrencyExchangeAdapter({
        version: 'poe2',
        host: 'web.poecdn.com',
        http,
        now: options.now,
        maxLookbackHours: 2,
        loadIdMap: options.loadIdMap,
      })
    : undefined;

  return {
    poe1: {
      async fetch(league) {
        const url = `https://poe.ninja/poe1/api/economy/exchange/current/overview?league=${encodeURIComponent(league)}&type=Currency`;
        return parseExchangeOverview(await fetchJson(http, url));
      },
    },
    poe2: {
      async fetch(league) {
        const url = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(league)}&type=Currency`;
        if (!poe2OverlayAdapter) return parseExchangeOverview(await fetchJson(http, url));
        // poe.ninja 與官方 CDN 的增幅匯率互不相依，並行抓取
        const [overview, supplement] = await Promise.all([
          fetchJson(http, url),
          poe2OverlayAdapter.fetch(league).catch(() => undefined),
        ]);
        return mergeSupplementalCurrencyRates(parseExchangeOverview(overview), supplement);
      },
    },
  };
}

export function createTwEconomyAdapters(
  options: {
    http?: EconomyHttpClient;
    now?: () => number;
    loadIdMap?: (version: PoeVersion) => Promise<Readonly<Record<string, string>>>;
  } = {},
): Record<PoeVersion, EconomyAdapter> {
  return {
    poe1: createTwCurrencyExchangeAdapter({
      version: 'poe1',
      http: options.http,
      now: options.now,
      loadIdMap: options.loadIdMap,
    }),
    poe2: createTwCurrencyExchangeAdapter({
      version: 'poe2',
      http: options.http,
      now: options.now,
      loadIdMap: options.loadIdMap,
    }),
  };
}

class EconomyLocalizedError extends Error {
  readonly localizedMessage: LocalizedMessage;

  constructor(localizedMessage: LocalizedMessage) {
    super(localizedMessage.key);
    this.localizedMessage = localizedMessage;
  }
}

function toEconomyErrorValue(err: unknown): MessageValue {
  if (err instanceof EconomyLocalizedError) return err.localizedMessage;
  if (err instanceof TwCurrencyExchangeHttpError) {
    return localized('economy.error.httpStatus', { status: err.status });
  }
  if (err instanceof TwCurrencyExchangeEmptyError) {
    return localized('economy.error.noLeagueData');
  }
  if (err instanceof Error && err.message) return err.message;
  return String(err);
}

function parseExchangeOverview(value: unknown) {
  const snapshot = parseCurrencyRateSnapshot(value);
  if (!snapshot) throw new EconomyLocalizedError(localized('economy.error.invalidSnapshot'));
  return snapshot;
}

async function fetchJson(http: EconomyHttpClient, url: string) {
  const response = await http(url);
  if (!response.ok) {
    throw new EconomyLocalizedError(
      localized('economy.error.httpStatus', { status: response.status }),
    );
  }
  return response.json();
}

export interface EconomyStorage {
  get(keys: string | string[]): Promise<Record<string, any>>;
  set(items: Record<string, any>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

export function createChromeEconomyStorage(area?: {
  get(keys?: null | string | string[]): Promise<Record<string, any>>;
  set(items: Record<string, any>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}): EconomyStorage {
  const resolvedArea = area ?? chrome.storage.local;
  return {
    get: (keys) => resolvedArea.get(keys),
    set: (items) => resolvedArea.set(items),
    remove: (keys) => resolvedArea.remove(keys),
  };
}

export interface EconomyRateRequest {
  version: PoeVersion;
  league: string;
  realm?: TradeRealmId;
  force?: boolean;
}

export interface EconomyRateMetadata {
  updatedAt: number | null;
  source: 'cache' | 'network' | 'none';
  ttl: number;
  hasData: boolean;
  isExpired: boolean;
}

export interface EconomyMetadataRequest {
  version: PoeVersion;
  league: string;
  realm?: TradeRealmId;
}

export type EconomyRateOutcome =
  | { success: true; data: CurrencyRateSnapshot; metadata?: EconomyRateMetadata }
  | { success: false; error: MessageValue };

export interface EconomyChange {
  version: PoeVersion;
  league: string;
  realm?: TradeRealmId;
  metadata: EconomyRateMetadata;
}

export type EconomyChangeListener = (change: EconomyChange) => void;

export type EconomyBroadcastTransport = TradeTabBroadcastTransport<EconomyChange>;

export async function broadcastEconomyChange(
  change: EconomyChange,
  transport: EconomyBroadcastTransport,
): Promise<void> {
  await broadcastToTradeTabs(change, transport);
}

export interface EconomyRateService {
  fetch(request: EconomyRateRequest): Promise<EconomyRateOutcome>;
  getMetadata(request: EconomyMetadataRequest): Promise<EconomyRateMetadata>;
  subscribe(listener: EconomyChangeListener): () => void;
}

export function createEconomyRateService(
  options: {
    storage?: EconomyStorage;
    adapters?: Record<PoeVersion, EconomyAdapter>;
    adaptersByRealm?: Partial<Record<TradeRealmId, Record<PoeVersion, EconomyAdapter>>>;
    now?: () => number;
  } = {},
): EconomyRateService {
  const storage = options.storage ?? createChromeEconomyStorage();
  const now = options.now ?? Date.now;
  const internationalAdapters =
    options.adapters ?? createEconomyAdapters(fetch, { includePoe2ExchangeOverlay: true, now });
  const adaptersByRealm: Partial<Record<TradeRealmId, Record<PoeVersion, EconomyAdapter>>> = {
    international: internationalAdapters,
    'garena-tw': createTwEconomyAdapters({ now }),
    ...options.adaptersByRealm,
  };
  const activeRequests = new Map<string, Promise<CurrencyRateSnapshot>>();
  const listeners = new Set<EconomyChangeListener>();

  const RECENT_ERROR_LIMIT = 5 * 60 * 1000;
  const TTL: Record<PoeVersion, number> = {
    poe1: 60 * 60 * 1000,
    poe2: 60 * 60 * 1000,
  };

  const notifyChange = (change: EconomyChange) => {
    for (const listener of listeners) {
      try {
        listener(change);
      } catch {
        // Individual subscriber failure does not abort other subscribers
      }
    }
  };

  return {
    subscribe(listener: EconomyChangeListener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    async getMetadata({ version, league, realm }) {
      const cacheLifetime = TTL[version] ?? 60 * 60 * 1000;
      if (version !== 'poe1' && version !== 'poe2') {
        return {
          updatedAt: null,
          source: 'none',
          ttl: cacheLifetime,
          hasData: false,
          isExpired: true,
        };
      }

      const cleanLeague = normalizeEconomyLeague(league || '');
      if (!cleanLeague) {
        return {
          updatedAt: null,
          source: 'none',
          ttl: cacheLifetime,
          hasData: false,
          isExpired: true,
        };
      }

      const cleanRealm = normalizeEconomyRealm(realm);
      const cacheKey = getEconomySnapshotCacheKey(version, cleanLeague, cleanRealm);
      try {
        const cached = await storage.get(cacheKey);
        const cachedEntry = cached[cacheKey];
        if (cachedEntry?.timestamp && cachedEntry?.data) {
          const snapshot = parseCurrencyRateSnapshot(cachedEntry.data);
          if (snapshot) {
            const age = now() - cachedEntry.timestamp;
            return {
              updatedAt: cachedEntry.timestamp,
              source: 'cache',
              ttl: cacheLifetime,
              hasData: true,
              isExpired: age >= cacheLifetime,
            };
          }
        }
      } catch {
        // storage get error fallback
      }

      return {
        updatedAt: null,
        source: 'none',
        ttl: cacheLifetime,
        hasData: false,
        isExpired: true,
      };
    },

    async fetch({ version, league, realm, force }) {
      if (version !== 'poe1' && version !== 'poe2') {
        return { success: false, error: localized('economy.error.unsupportedVersion') };
      }

      const cleanRealm = normalizeEconomyRealm(realm);
      const adapter = adaptersByRealm[cleanRealm]?.[version];
      if (!adapter) {
        return { success: false, error: localized('economy.error.unsupportedRealm') };
      }

      const cleanLeague = normalizeEconomyLeague(league || '');
      const cacheKey = getEconomySnapshotCacheKey(version, cleanLeague, cleanRealm);
      const errKey = getEconomyErrorCacheKey(version, cleanLeague, cleanRealm);
      const cacheLifetime = TTL[version];

      try {
        // 1. 檢查快取 (若非 force)
        if (!force) {
          const cached = await storage.get(cacheKey);
          const cachedEntry = cached[cacheKey];
          if (cachedEntry?.timestamp && cachedEntry?.data) {
            const snapshot = parseCurrencyRateSnapshot(cachedEntry.data);
            if (snapshot) {
              const age = now() - cachedEntry.timestamp;
              if (age < cacheLifetime) {
                return {
                  success: true,
                  data: snapshot,
                  metadata: {
                    updatedAt: cachedEntry.timestamp,
                    source: 'cache',
                    ttl: cacheLifetime,
                    hasData: true,
                    isExpired: false,
                  },
                };
              }
            }
          }

          // 1.2 檢查失敗冷卻 (5 分鐘)
          const errCached = await storage.get(errKey);
          const errTimestamp = errCached[errKey];
          if (typeof errTimestamp === 'number') {
            const age = now() - errTimestamp;
            if (age < RECENT_ERROR_LIMIT) {
              return {
                success: false,
                error: localized('economy.error.cooldown'),
              };
            }
          }
        }

        // 2. 避免重複請求鎖 (Request coalescing)
        const reqKey = cacheKey;
        const existingRequest = activeRequests.get(reqKey);
        if (existingRequest) {
          try {
            const data = await existingRequest;
            return {
              success: true,
              data,
              metadata: {
                updatedAt: now(),
                source: 'network',
                ttl: cacheLifetime,
                hasData: true,
                isExpired: false,
              },
            };
          } catch (err: unknown) {
            return { success: false, error: toEconomyErrorValue(err) };
          }
        }

        const fetchPromise = (async () => {
          try {
            const snapshot = await adapter.fetch(cleanLeague);

            const timestamp = now();
            await storage.set({
              [cacheKey]: {
                timestamp,
                data: snapshot,
              },
            });

            await storage.remove(errKey);

            notifyChange({
              version,
              league: cleanLeague,
              realm: cleanRealm,
              metadata: {
                updatedAt: timestamp,
                source: 'cache',
                ttl: cacheLifetime,
                hasData: true,
                isExpired: false,
              },
            });

            return snapshot;
          } finally {
            activeRequests.delete(reqKey);
          }
        })();

        activeRequests.set(reqKey, fetchPromise);

        try {
          const data = await fetchPromise;
          return {
            success: true,
            data,
            metadata: {
              updatedAt: now(),
              source: 'network',
              ttl: cacheLifetime,
              hasData: true,
              isExpired: false,
            },
          };
        } catch (err: unknown) {
          try {
            await storage.set({ [errKey]: now() });
          } catch {
            // ignore storage write failure on error recording
          }
          return { success: false, error: toEconomyErrorValue(err) };
        }
      } catch (err: unknown) {
        return { success: false, error: toEconomyErrorValue(err) };
      }
    },
  };
}

export function registerEconomyBackgroundHandlers(
  options: {
    messenger?: typeof extensionMessaging;
    service?: EconomyRateService;
    broadcastTransport?: EconomyBroadcastTransport;
  } = {},
): () => void {
  const messenger = options.messenger ?? extensionMessaging;
  const service = options.service ?? createEconomyRateService();

  let unhookBroadcast: (() => void) | undefined;
  if (options.broadcastTransport) {
    unhookBroadcast = service.subscribe((change) => {
      void broadcastEconomyChange(change, options.broadcastTransport!).catch((error: unknown) => {
        console.error('[Economy] Change broadcast failed:', error);
      });
    });
  }

  const unregFetch = messenger.onMessage('economy:fetchCurrencyRates', async (message) => {
    if (message.data.version !== 'poe1' && message.data.version !== 'poe2') {
      return { success: false, error: localized('economy.error.unsupportedVersion') };
    }
    return await service.fetch(message.data);
  });

  const unregMetadata = messenger.onMessage('economy:getRateMetadata', async (message) => {
    return await service.getMetadata(message.data);
  });

  return () => {
    unhookBroadcast?.();
    unregFetch();
    unregMetadata();
  };
}

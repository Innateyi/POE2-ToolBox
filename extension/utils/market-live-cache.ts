/**
 * 市集漢化即時快取（Market Live Cache）：
 * 封裝三個儲存槽位（data / en / error）、結構驗證、舊格式合併快取偵測與拆分遷移、
 * 6 小時 TTL 新鮮度、5 分鐘逐來源錯誤冷卻、與內建分片合併、變更鍵比對與全部清除。
 *
 * 保留兩條獨立讀取路徑以維持開頁效能：
 * - readData：與打包 Trade 字典並行，並回報是否需要背景刷新或舊格式拆分。
 * - readEnglish：延遲到結果列翻譯於主執行緒閒置啟動時才讀取，自動優先獨立英文槽位並相容舊格式。
 *
 * 介面字串不再即時刷新：官方 `translate.zh_*.js` 已停止更新，新字改由頁面上
 * `localeContext` 橋接直接讀官方 `/dist/zh_*.json`。舊版留下的 `poexd_market_live_ui_*`
 * 槽位只在刷新時與 `clearAll()` 清掉。
 */
import type { MarketTranslationLocale } from './market-translation';
import type { MarketTradeDictionary } from './market-translation-data';
import type { PoeVersion } from './trade-context';

const MARKET_LIVE_SCHEMA_VERSION = 1;
export const MARKET_LIVE_TTL_MS = 6 * 60 * 60 * 1000;
export const MARKET_LIVE_ERROR_COOLDOWN_MS = 5 * 60 * 1000;

export type MarketLiveDataSourceKey =
  | 'stats'
  | 'static'
  | 'filters'
  | 'items'
  | 'enStats'
  | 'enFilters'
  | 'enItems';

const DATA_SOURCE_FIELDS = {
  stats: 'stats',
  static: 'static',
  filters: 'filters',
  items: 'tradeItems',
  enStats: 'enStats',
  enFilters: 'enFields',
  enItems: 'enItems',
} as const satisfies Record<MarketLiveDataSourceKey, keyof MarketLiveDataPayload>;

const DATA_SOURCE_KEYS = Object.keys(DATA_SOURCE_FIELDS) as MarketLiveDataSourceKey[];

const MARKET_LIVE_VERSIONS: readonly PoeVersion[] = ['poe1', 'poe2'];
const MARKET_LIVE_LOCALES: readonly MarketTranslationLocale[] = ['zh-TW', 'zh-CN'];

export interface MarketLiveDiscItemsRaw {
  byDisc: Record<string, Array<{ type: string; text: string }>>;
  discSuffixes: Record<string, string>;
}

export interface MarketLiveEnglishItems {
  byDisc: Record<string, Record<string, string>>;
  legacySuffix?: string;
}

export interface MarketLiveEnglishData {
  stats?: Record<string, string | string[]>;
  fields?: Record<string, string>;
}

export interface MarketLiveDataPayload {
  stats?: NonNullable<MarketTradeDictionary['stats']>;
  static?: NonNullable<MarketTradeDictionary['static']>;
  filters?: NonNullable<MarketTradeDictionary['filters']>;
  tradeItems?: NonNullable<MarketTradeDictionary['tradeItems']>;
  enStats?: Record<string, string | string[]>;
  enFields?: Record<string, string>;
  enItems?: MarketLiveEnglishItems;
}

export interface MarketLiveDataCache extends MarketLiveDataPayload {
  schemaVersion: number;
  version: PoeVersion;
  locale: MarketTranslationLocale;
  updatedAt: number;
  endpointUpdatedAt?: Partial<Record<MarketLiveDataSourceKey, number>>;
}

interface MarketLiveEnglishCache {
  schemaVersion: number;
  version: PoeVersion;
  locale: MarketTranslationLocale;
  enStats?: Record<string, string | string[]>;
  enFields?: Record<string, string>;
  enItems?: MarketLiveEnglishItems;
}

export interface MarketLiveCacheStorage {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set?(items: Record<string, unknown>): Promise<void>;
  remove?(keys: string[]): Promise<void>;
}

export interface MarketLiveCacheOptions {
  storage?: MarketLiveCacheStorage;
  now?: () => number;
}

export interface MarketLiveDataRead {
  entry: MarketLiveDataCache | null;
  fresh: boolean;
  isLegacy: boolean;
  needsRefresh: boolean;
  legacyEnglish?: MarketLiveEnglishData;
}

export interface MarketLiveRefreshState {
  data: MarketLiveDataCache | null;
  isLegacyData: boolean;
  /** 舊版留下的介面字典槽位仍在，下次 writeRefresh 時移除 */
  hasLegacyUi: boolean;
  endpointUpdatedAt: Partial<Record<MarketLiveDataSourceKey, number>>;
  sourcesToFetch: readonly MarketLiveDataSourceKey[];
  hasErrorRecord: boolean;
}

export interface MarketLiveRefreshCommit {
  previous?: MarketLiveRefreshState;
  data?: MarketLiveDataPayload;
  updatedDataSources?: readonly MarketLiveDataSourceKey[];
  /**
   * 本輪實際抓取後失敗的來源。省略代表本輪沒有抓取（只清舊槽位或拆分舊格式），
   * 既有錯誤紀錄原樣保留；傳空陣列代表全部成功，清除錯誤紀錄。
   */
  failedSources?: readonly MarketLiveDataSourceKey[];
  migrateLegacy?: boolean;
}

export interface MarketLiveCache {
  readData(version: PoeVersion, locale: MarketTranslationLocale): Promise<MarketLiveDataRead>;
  readEnglish(
    version: PoeVersion,
    locale: MarketTranslationLocale,
    legacyFallback?: MarketLiveDataCache | null,
  ): Promise<MarketLiveEnglishData | undefined>;
  readRefreshState(
    version: PoeVersion,
    locale: MarketTranslationLocale,
    options?: { force?: boolean },
  ): Promise<MarketLiveRefreshState>;
  writeRefresh(
    version: PoeVersion,
    locale: MarketTranslationLocale,
    commit: MarketLiveRefreshCommit,
  ): Promise<void>;
  mergeTradeDictionary(
    bundled: Omit<MarketTradeDictionary, 'ui'>,
    live: MarketLiveDataCache | null,
  ): Omit<MarketTradeDictionary, 'ui'>;
  matchesDataChange(
    changedKeys: readonly string[],
    version: PoeVersion,
    locale: MarketTranslationLocale,
  ): boolean;
  clearAll(): Promise<void>;
}

/** 舊版擴充即時刷新 translate.js 留下的槽位，只用來清除 */
const getLegacyUiCacheKey = (locale: MarketTranslationLocale) => `poexd_market_live_ui_${locale}`;

const getDataCacheKey = (version: PoeVersion, locale: MarketTranslationLocale) =>
  `poexd_market_live_data_${version}_${locale}`;

const getEnglishCacheKey = (version: PoeVersion, locale: MarketTranslationLocale) =>
  `poexd_market_live_en_${version}_${locale}`;

const getErrorCacheKey = (version: PoeVersion, locale: MarketTranslationLocale) =>
  `poexd_market_live_error_${version}_${locale}`;

const ALL_CACHE_KEYS: readonly string[] = Object.freeze([
  ...MARKET_LIVE_LOCALES.map((locale) => getLegacyUiCacheKey(locale)),
  ...MARKET_LIVE_VERSIONS.flatMap((version) =>
    MARKET_LIVE_LOCALES.flatMap((locale) => [
      getDataCacheKey(version, locale),
      getEnglishCacheKey(version, locale),
      getErrorCacheKey(version, locale),
    ]),
  ),
]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isStringMap = (value: unknown): value is Record<string, string> =>
  isRecord(value) && Object.values(value).every((entry) => typeof entry === 'string');

const isStatsValueMap = (value: unknown): value is Record<string, string | string[]> =>
  isRecord(value) &&
  Object.values(value).every(
    (entry) =>
      typeof entry === 'string' ||
      (Array.isArray(entry) && entry.every((item) => typeof item === 'string')),
  );

const isNestedStringMap = (value: unknown): value is Record<string, Record<string, string>> =>
  isRecord(value) && Object.values(value).every(isStringMap);

function readEnglishFields(value: Record<string, unknown>): Partial<MarketLiveEnglishCache> {
  const out: Partial<MarketLiveEnglishCache> = {};
  if (isStatsValueMap(value.enStats)) out.enStats = value.enStats;
  if (isStringMap(value.enFields)) out.enFields = value.enFields;
  if (
    isRecord(value.enItems) &&
    isNestedStringMap(value.enItems.byDisc) &&
    (value.enItems.legacySuffix === undefined || typeof value.enItems.legacySuffix === 'string')
  ) {
    out.enItems = value.enItems as unknown as MarketLiveEnglishItems;
  }
  return out;
}

function parseValidDataCache(
  value: unknown,
  version: PoeVersion,
  locale: MarketTranslationLocale,
): MarketLiveDataCache | null {
  if (
    !isRecord(value) ||
    value.schemaVersion !== MARKET_LIVE_SCHEMA_VERSION ||
    value.version !== version ||
    value.locale !== locale ||
    typeof value.updatedAt !== 'number'
  ) {
    return null;
  }
  const out: MarketLiveDataCache = {
    schemaVersion: MARKET_LIVE_SCHEMA_VERSION,
    version,
    locale,
    updatedAt: value.updatedAt,
  };
  if (isRecord(value.endpointUpdatedAt)) {
    const endpointUpdatedAt: Partial<Record<MarketLiveDataSourceKey, number>> = {};
    for (const key of DATA_SOURCE_KEYS) {
      const ts = value.endpointUpdatedAt[key];
      if (typeof ts === 'number' && Number.isFinite(ts)) endpointUpdatedAt[key] = ts;
    }
    if (Object.keys(endpointUpdatedAt).length > 0) out.endpointUpdatedAt = endpointUpdatedAt;
  }
  if (
    isRecord(value.stats) &&
    isStringMap(value.stats.labels) &&
    isStatsValueMap(value.stats.stats) &&
    isNestedStringMap(value.stats.options)
  ) {
    out.stats = value.stats as NonNullable<MarketTradeDictionary['stats']>;
  }
  if (
    isRecord(value.static) &&
    isStringMap(value.static.labels) &&
    isNestedStringMap(value.static.entries)
  ) {
    out.static = value.static as NonNullable<MarketTradeDictionary['static']>;
  }
  if (
    isRecord(value.filters) &&
    isStringMap(value.filters.groups) &&
    isStringMap(value.filters.fields) &&
    isNestedStringMap(value.filters.options) &&
    (value.filters.tips === undefined || isStringMap(value.filters.tips))
  ) {
    out.filters = value.filters as NonNullable<MarketTradeDictionary['filters']>;
  }
  if (
    isRecord(value.tradeItems) &&
    isNestedStringMap(value.tradeItems.discEntries) &&
    isStringMap(value.tradeItems.discSuffixes)
  ) {
    out.tradeItems = value.tradeItems as NonNullable<MarketTradeDictionary['tradeItems']>;
  }
  Object.assign(out, readEnglishFields(value));
  return out;
}

function parseValidEnglishCache(
  value: unknown,
  version: PoeVersion,
  locale: MarketTranslationLocale,
): MarketLiveEnglishCache | null {
  if (
    !isRecord(value) ||
    value.schemaVersion !== MARKET_LIVE_SCHEMA_VERSION ||
    value.version !== version ||
    value.locale !== locale
  ) {
    return null;
  }
  return {
    schemaVersion: MARKET_LIVE_SCHEMA_VERSION,
    version,
    locale,
    ...readEnglishFields(value),
  };
}

function isLegacyDataCache(data: MarketLiveDataCache | null): boolean {
  return Boolean(data && (data.enStats || data.enFields || data.enItems));
}

function resolveEnglishData(
  english: MarketLiveEnglishCache | null,
  legacyData: MarketLiveDataCache | null,
): MarketLiveEnglishData | undefined {
  const stats = english?.enStats ?? legacyData?.enStats;
  const fields = english?.enFields ?? legacyData?.enFields;
  return stats || fields ? { stats, fields } : undefined;
}

function isFreshTimestamp(
  updatedAt: number | undefined,
  nowMs: number,
  ttlMs = MARKET_LIVE_TTL_MS,
): boolean {
  return (
    typeof updatedAt === 'number' &&
    Number.isFinite(updatedAt) &&
    updatedAt > 0 &&
    nowMs - updatedAt < ttlMs
  );
}

function readEndpointUpdatedAt(
  cache: MarketLiveDataCache | null,
  source: MarketLiveDataSourceKey,
): number | undefined {
  if (!cache) return undefined;
  const explicit = cache.endpointUpdatedAt?.[source];
  if (typeof explicit === 'number') return explicit;
  const fieldPresent = cache[DATA_SOURCE_FIELDS[source]] !== undefined;
  return fieldPresent && cache.updatedAt > 0 ? cache.updatedAt : undefined;
}

function readCooldownSet(
  rawError: unknown,
  nowMs: number,
  force: boolean | undefined,
): Set<MarketLiveDataSourceKey> | null {
  if (force || !isRecord(rawError) || typeof rawError.failedAt !== 'number') return null;
  if (rawError.failedAt <= 0 || nowMs - rawError.failedAt >= MARKET_LIVE_ERROR_COOLDOWN_MS) {
    return null;
  }
  if (!Array.isArray(rawError.failedSources)) {
    return new Set(DATA_SOURCE_KEYS);
  }
  // 舊版紀錄裡的 'ui' 不在有效來源內，會在這裡被濾掉
  const valid = new Set<MarketLiveDataSourceKey>(DATA_SOURCE_KEYS);
  return new Set(
    rawError.failedSources.filter(
      (item): item is MarketLiveDataSourceKey =>
        typeof item === 'string' && valid.has(item as MarketLiveDataSourceKey),
    ),
  );
}

function inferPresentDataSources(payload: MarketLiveDataPayload): MarketLiveDataSourceKey[] {
  return DATA_SOURCE_KEYS.filter((source) => payload[DATA_SOURCE_FIELDS[source]] !== undefined);
}

function buildSplitDataWrites(
  cache: MarketLiveDataCache,
  dataKey: string,
  englishKey: string,
): Record<string, unknown> {
  const { enStats, enFields, enItems, ...data } = cache;
  return {
    [dataKey]: data satisfies MarketLiveDataCache,
    [englishKey]: {
      schemaVersion: cache.schemaVersion,
      version: cache.version,
      locale: cache.locale,
      enStats,
      enFields,
      enItems,
    } satisfies MarketLiveEnglishCache,
  };
}

function mergeNestedMaps(
  bundled: Readonly<Record<string, Readonly<Record<string, string>>>>,
  live: Readonly<Record<string, Readonly<Record<string, string>>>>,
): Record<string, Record<string, string>> {
  const merged: Record<string, Record<string, string>> = {};
  for (const [k, v] of Object.entries(bundled)) merged[k] = { ...v };
  for (const [k, v] of Object.entries(live)) merged[k] = { ...merged[k], ...v };
  return merged;
}

function mergeSection<T>(
  bundled: T | undefined,
  live: T | undefined,
  combine: (base: T, overlay: T) => T,
): T | undefined {
  if (!live) return bundled;
  return bundled ? combine(bundled, live) : live;
}

function resolveDefaultStorage(): MarketLiveCacheStorage {
  const area = chrome.storage.local;
  return {
    get: (keys) => area.get(keys),
    set: (items) => area.set(items),
    remove: (keys) => area.remove(keys),
  };
}

export function createMarketLiveCache(options: MarketLiveCacheOptions = {}): MarketLiveCache {
  const storage = options.storage ?? resolveDefaultStorage();
  const now = options.now ?? Date.now;

  return {
    async readData(version, locale) {
      const dataKey = getDataCacheKey(version, locale);
      const stored = await storage.get([dataKey]);
      const entry = parseValidDataCache(stored[dataKey], version, locale);
      const fresh = isFreshTimestamp(entry?.updatedAt, now());
      const isLegacy = isLegacyDataCache(entry);
      const legacyEnglish = resolveEnglishData(null, entry);
      return {
        entry,
        fresh,
        isLegacy,
        needsRefresh: !fresh || isLegacy,
        ...(legacyEnglish ? { legacyEnglish } : {}),
      };
    },

    async readEnglish(version, locale, legacyFallback) {
      const englishKey = getEnglishCacheKey(version, locale);
      const stored = await storage.get([englishKey]);
      const english = parseValidEnglishCache(stored[englishKey], version, locale);
      if (legacyFallback !== undefined) {
        return resolveEnglishData(english, legacyFallback);
      }
      if (english?.enStats || english?.enFields) {
        return resolveEnglishData(english, null);
      }
      const dataKey = getDataCacheKey(version, locale);
      const dataStored = await storage.get([dataKey]);
      const legacyData = parseValidDataCache(dataStored[dataKey], version, locale);
      return resolveEnglishData(english, legacyData);
    },

    async readRefreshState(version, locale, readOptions = {}) {
      const legacyUiKey = getLegacyUiCacheKey(locale);
      const dataKey = getDataCacheKey(version, locale);
      const englishKey = getEnglishCacheKey(version, locale);
      const errorKey = getErrorCacheKey(version, locale);
      const currentNow = now();

      const stored = await storage.get([legacyUiKey, dataKey, englishKey, errorKey]);
      const storedData = parseValidDataCache(stored[dataKey], version, locale);
      const storedEnglish = parseValidEnglishCache(stored[englishKey], version, locale);
      const data: MarketLiveDataCache | null = storedData && {
        ...storedData,
        enStats: storedEnglish?.enStats ?? storedData.enStats,
        enFields: storedEnglish?.enFields ?? storedData.enFields,
        enItems: storedEnglish?.enItems ?? storedData.enItems,
      };
      const cooledDown = readCooldownSet(stored[errorKey], currentNow, readOptions.force);

      const endpointUpdatedAt: Partial<Record<MarketLiveDataSourceKey, number>> = {};
      for (const ep of DATA_SOURCE_KEYS) {
        const ts = readEndpointUpdatedAt(data, ep);
        if (ts !== undefined) endpointUpdatedAt[ep] = ts;
      }

      const shouldFetch = (source: MarketLiveDataSourceKey, fresh: boolean): boolean =>
        Boolean(readOptions.force) || (!fresh && !(cooledDown?.has(source) ?? false));

      const sourcesToFetch = DATA_SOURCE_KEYS.filter((ep) =>
        shouldFetch(ep, isFreshTimestamp(endpointUpdatedAt[ep], currentNow)),
      );

      return {
        data,
        isLegacyData: isLegacyDataCache(storedData),
        hasLegacyUi: legacyUiKey in stored,
        endpointUpdatedAt,
        sourcesToFetch,
        hasErrorRecord: isRecord(stored[errorKey]),
      };
    },

    async writeRefresh(version, locale, commit) {
      if (!storage.set) {
        throw new Error('MarketLiveCache storage does not support set()');
      }
      const dataKey = getDataCacheKey(version, locale);
      const englishKey = getEnglishCacheKey(version, locale);
      const errorKey = getErrorCacheKey(version, locale);
      const fetchedAt = now();
      const nextWrites: Record<string, unknown> = {};

      if (commit.data) {
        const nextEndpointUpdatedAt: Partial<Record<MarketLiveDataSourceKey, number>> = {
          ...commit.previous?.endpointUpdatedAt,
        };
        const updatedSources = commit.updatedDataSources ?? inferPresentDataSources(commit.data);
        for (const source of updatedSources) {
          nextEndpointUpdatedAt[source] = fetchedAt;
        }
        let updatedAt: number;
        if (commit.updatedDataSources !== undefined) {
          const timestamps = DATA_SOURCE_KEYS.map((key) => nextEndpointUpdatedAt[key]).filter(
            (ts): ts is number => typeof ts === 'number',
          );
          updatedAt = timestamps.length === DATA_SOURCE_KEYS.length ? Math.min(...timestamps) : 0;
        } else {
          updatedAt = fetchedAt;
        }
        Object.assign(
          nextWrites,
          buildSplitDataWrites(
            {
              schemaVersion: MARKET_LIVE_SCHEMA_VERSION,
              version,
              locale,
              updatedAt,
              ...(Object.keys(nextEndpointUpdatedAt).length > 0
                ? { endpointUpdatedAt: nextEndpointUpdatedAt }
                : {}),
              ...(commit.data.stats ? { stats: commit.data.stats } : {}),
              ...(commit.data.static ? { static: commit.data.static } : {}),
              ...(commit.data.filters ? { filters: commit.data.filters } : {}),
              ...(commit.data.tradeItems ? { tradeItems: commit.data.tradeItems } : {}),
              ...(commit.data.enStats ? { enStats: commit.data.enStats } : {}),
              ...(commit.data.enFields ? { enFields: commit.data.enFields } : {}),
              ...(commit.data.enItems ? { enItems: commit.data.enItems } : {}),
            },
            dataKey,
            englishKey,
          ),
        );
      } else if (commit.migrateLegacy && commit.previous?.data) {
        Object.assign(nextWrites, buildSplitDataWrites(commit.previous.data, dataKey, englishKey));
      }

      if (commit.failedSources && commit.failedSources.length > 0) {
        nextWrites[errorKey] = {
          failedAt: fetchedAt,
          failedSources: [...commit.failedSources],
        };
      } else if (commit.failedSources && commit.previous?.hasErrorRecord) {
        nextWrites[errorKey] = { failedAt: 0, failedSources: [] };
      }

      if (Object.keys(nextWrites).length > 0) {
        await storage.set(nextWrites);
      }
      if (commit.previous?.hasLegacyUi && storage.remove) {
        await storage.remove([getLegacyUiCacheKey(locale)]);
      }
    },

    mergeTradeDictionary(bundled, live) {
      if (!live) return bundled;
      return {
        stats: mergeSection(bundled.stats, live.stats, (base, overlay) => ({
          labels: { ...base.labels, ...overlay.labels },
          stats: { ...base.stats, ...overlay.stats },
          options: mergeNestedMaps(base.options, overlay.options),
        })),
        static: mergeSection(bundled.static, live.static, (base, overlay) => ({
          labels: { ...base.labels, ...overlay.labels },
          entries: mergeNestedMaps(base.entries, overlay.entries),
        })),
        filters: mergeSection(bundled.filters, live.filters, (base, overlay) => ({
          groups: { ...base.groups, ...overlay.groups },
          fields: { ...base.fields, ...overlay.fields },
          options: mergeNestedMaps(base.options, overlay.options),
          ...(base.tips || overlay.tips ? { tips: { ...base.tips, ...overlay.tips } } : {}),
        })),
        items: bundled.items,
        tradeItems: mergeSection(bundled.tradeItems, live.tradeItems, (base, overlay) => ({
          discEntries: mergeNestedMaps(base.discEntries, overlay.discEntries),
          discSuffixes: { ...base.discSuffixes, ...overlay.discSuffixes },
        })),
      };
    },

    matchesDataChange(changedKeys, version, locale) {
      return changedKeys.includes(getDataCacheKey(version, locale));
    },

    async clearAll() {
      if (!storage.remove) {
        throw new Error('MarketLiveCache storage does not support remove()');
      }
      await storage.remove([...ALL_CACHE_KEYS]);
    },
  };
}

/**
 * 台服官方公開 Currency Exchange CDN 匯率推算器（`webtw.poecdn.com`）。
 *
 * 官方公開 CDN 每小時整點結算一次過去一小時的通貨交易所成交彙總：
 * - PoE 1：`https://webtw.poecdn.com/api/currency-exchange/{hourTimestamp}`
 * - PoE 2：`https://webtw.poecdn.com/api/currency-exchange/poe2/{hourTimestamp}`
 *
 * 設計重點：
 * 1. 通貨識別以 `Metadata/Items/...` 為鍵，由 `poexd-data` 產出的
 *    `json/<version>/currency-exchange-ids.json`（含 ADR-0022 Data Update 覆蓋）
 *    對照為市集通貨代碼（`chaos`、`divine`、`exalted` 等），並內建核心通貨 fallback。
 * 2. 正常賽季只抓上一個完整小時（1 次請求）；僅當目標聯盟缺少核心通貨匯率
 *    （離峰、專家／標準模式、季末）時才往回補抓最多 6 小時，以時間衰減權重合併成交量。
 * 3. 以主錨點（PoE 1 `chaos`、PoE 2 `divine`）建圖做 1～2 跳流動性加權推算，
 *    同時適應 PoE 2 開季初（Exalted 本位）與中後期（Divine／Chaos 本位）。
 */
import { DATA_UPDATE_INDEX_KEY, blobStorageKey, parseDataUpdateIndex } from './data-update-store';
import type { CurrencyRateSnapshot } from './price-comparison';
import type { PoeVersion } from './trade-context';

export interface TwCurrencyExchangeMarket {
  league?: unknown;
  market_pair?: unknown;
  volume_traded?: Record<string, unknown>;
}

export interface TwCurrencyExchangeBucket {
  next_change_id?: unknown;
  markets?: readonly TwCurrencyExchangeMarket[];
}

export type TwCurrencyExchangeHttpClient = (
  url: string,
) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

const HOUR_SECONDS = 3600;
export const TW_CURRENCY_EXCHANGE_MAX_LOOKBACK_HOURS = 6;
/** 往前每多回溯一小時，成交量權重乘以 0.5，確保較新時段主導匯率、舊時段只補齊缺口 */
const LOOKBACK_DECAY = 0.5;
const CORE_HUBS = ['chaos', 'divine', 'exalted'] as const;

const ANCHOR_PREFERENCE: Readonly<Record<PoeVersion, readonly string[]>> = Object.freeze({
  poe1: ['chaos', 'divine', 'exalted'],
  poe2: ['divine', 'chaos', 'exalted'],
});

/** 內建核心交易通貨對照表：在尚未同步完整對照檔或讀取失敗時仍可推算主力通貨匯率 */
export const FALLBACK_CURRENCY_EXCHANGE_IDS: Readonly<Record<string, string>> = Object.freeze({
  'Metadata/Items/Currency/CurrencyRerollRare': 'chaos',
  'Metadata/Items/Currency/CurrencyRerollRare2': 'greater-chaos-orb',
  'Metadata/Items/Currency/CurrencyRerollRare3': 'perfect-chaos-orb',
  'Metadata/Items/Currency/CurrencyModValues': 'divine',
  'Metadata/Items/Currency/CurrencyAddModToRare': 'exalted',
  'Metadata/Items/Currency/CurrencyAddModToRare2': 'greater-exalted-orb',
  'Metadata/Items/Currency/CurrencyAddModToRare3': 'perfect-exalted-orb',
  'Metadata/Items/Currency/CurrencyDuplicate': 'mirror',
  'Metadata/Items/Currency/CurrencyUpgradeToRare': 'alch',
  'Metadata/Items/Currency/CurrencyRerollMagic': 'alt',
  'Metadata/Items/Currency/CurrencyUpgradeToMagic': 'transmute',
  'Metadata/Items/Currency/CurrencyAddModToMagic': 'aug',
  'Metadata/Items/Currency/CurrencyUpgradeMagicToRare': 'regal',
  'Metadata/Items/Currency/CurrencyRemoveMod': 'annul',
  'Metadata/Items/Currency/CurrencyCorrupt': 'vaal',
  'Metadata/Items/Currency/CurrencyGemQuality': 'gcp',
  'Metadata/Items/Currency/CurrencyMapQuality': 'chisel',
  'Metadata/Items/Currency/CurrencyRerollSocketLinks': 'fusing',
  'Metadata/Items/Currency/CurrencyRerollSocketColours': 'chrome',
  'Metadata/Items/Currency/CurrencyRerollSocketNumbers': 'jewellers',
  'Metadata/Items/Currency/CurrencyConvertToNormal': 'scour',
  'Metadata/Items/Currency/CurrencyPassiveRefund': 'regret',
  'Metadata/Items/Currency/CurrencyRerollImplicit': 'blessed',
  'Metadata/Items/Currency/CurrencyUpgradeRandomly': 'chance',
  'Metadata/Items/Currency/CurrencyArmourQuality': 'scrap',
  'Metadata/Items/Currency/CurrencyFlaskQuality': 'bauble',
  'Metadata/Items/Currency/CurrencyAddEquipmentSocket': 'artificers',
  'Metadata/Items/Currency/CurrencyRerollDefences': 'sacred-orb',
  'Metadata/Items/Currency/CurrencyHinekorasLock': 'hinekoras-lock',
});

/** 官方公開 Currency Exchange CDN 主機：台服 `webtw.poecdn.com`、國際服 `web.poecdn.com`（同一份格式，ADR-0025） */
export type CurrencyExchangeCdnHost = 'webtw.poecdn.com' | 'web.poecdn.com';

export function buildCurrencyExchangeUrl(
  host: CurrencyExchangeCdnHost,
  version: PoeVersion,
  hourTimestamp: number,
): string {
  const pathPrefix = version === 'poe2' ? '/api/currency-exchange/poe2' : '/api/currency-exchange';
  return `https://${host}${pathPrefix}/${hourTimestamp}`;
}

export function buildTwCurrencyExchangeUrl(version: PoeVersion, hourTimestamp: number): string {
  return buildCurrencyExchangeUrl('webtw.poecdn.com', version, hourTimestamp);
}

/** 回傳「已結算的最新一個完整小時」的整點 Unix 秒數（UTC 整點） */
export function getLatestCompletedHourTimestamp(nowMs: number = Date.now()): number {
  const currentHour = Math.floor(nowMs / 1000 / HOUR_SECONDS) * HOUR_SECONDS;
  return currentHour - HOUR_SECONDS;
}

interface DirectedEdge {
  to: string;
  /** 1 單位來源通貨可換得多少單位目標通貨 */
  rate: number;
  volFrom: number;
  volTo: number;
}

/** 驗證回傳快照是否已涵蓋該版本的核心計價通貨（足夠即可停止往回補抓） */
export function hasSufficientCoreCoverage(
  version: PoeVersion,
  snapshot: CurrencyRateSnapshot | undefined,
): boolean {
  if (!snapshot) return false;
  const { rates } = snapshot;
  if (version === 'poe1') {
    return (rates.chaos ?? 0) > 0 && (rates.divine ?? 0) > 0;
  }
  return (rates.divine ?? 0) > 0 && (rates.chaos ?? 0) > 0 && (rates.exalted ?? 0) > 0;
}

function buildAdjacencyGraph(
  league: string,
  buckets: readonly TwCurrencyExchangeBucket[],
  metadataToTradeId: Readonly<Record<string, string>>,
): Map<string, DirectedEdge[]> {
  const merged = new Map<string, { u: string; v: string; volU: number; volV: number }>();

  buckets.forEach((bucket, index) => {
    if (!bucket || !Array.isArray(bucket.markets)) return;
    const decay = LOOKBACK_DECAY ** index;
    for (const market of bucket.markets) {
      if (!market || market.league !== league) continue;
      if (!Array.isArray(market.market_pair) || market.market_pair.length !== 2) continue;
      const [rawA, rawB] = market.market_pair;
      if (typeof rawA !== 'string' || typeof rawB !== 'string') continue;
      const idA = Object.hasOwn(metadataToTradeId, rawA) ? metadataToTradeId[rawA] : undefined;
      const idB = Object.hasOwn(metadataToTradeId, rawB) ? metadataToTradeId[rawB] : undefined;
      if (!idA || !idB || idA === idB) continue;

      const volA = Number(market.volume_traded?.[rawA]);
      const volB = Number(market.volume_traded?.[rawB]);
      if (!Number.isFinite(volA) || !Number.isFinite(volB) || volA <= 0 || volB <= 0) continue;

      const [u, v, uVol, vVol] = idA < idB ? [idA, idB, volA, volB] : [idB, idA, volB, volA];
      const key = `${u}|${v}`;
      const existing = merged.get(key);
      if (existing) {
        existing.volU += uVol * decay;
        existing.volV += vVol * decay;
      } else {
        merged.set(key, { u, v, volU: uVol * decay, volV: vVol * decay });
      }
    }
  });

  const graph = new Map<string, DirectedEdge[]>();
  const pushEdge = (from: string, edge: DirectedEdge) => {
    const list = graph.get(from);
    if (list) list.push(edge);
    else graph.set(from, [edge]);
  };

  for (const { u, v, volU, volV } of merged.values()) {
    if (volU <= 0 || volV <= 0) continue;
    pushEdge(u, { to: v, rate: volV / volU, volFrom: volU, volTo: volV });
    pushEdge(v, { to: u, rate: volU / volV, volFrom: volV, volTo: volU });
  }
  return graph;
}

/**
 * 從一或多個整點快照（由新到舊）推算指定聯盟的 `CurrencyRateSnapshot`。
 * 無法構成有效匯率（例如聯盟沒有任何成交紀錄）時回傳 `undefined`。
 */
export function solveTwCurrencyRates(input: {
  version: PoeVersion;
  league: string;
  buckets: readonly TwCurrencyExchangeBucket[];
  metadataToTradeId: Readonly<Record<string, string>>;
}): CurrencyRateSnapshot | undefined {
  const cleanLeague = input.league.trim();
  if (!cleanLeague) return undefined;

  const graph = buildAdjacencyGraph(cleanLeague, input.buckets, input.metadataToTradeId);
  if (graph.size < 2) return undefined;

  const primary = ANCHOR_PREFERENCE[input.version].find((candidate) => graph.has(candidate));
  if (!primary) return undefined;

  const rates: Record<string, number> = { [primary]: 1 };

  // 1. 先解出核心樞紐（chaos / divine / exalted）：直連主錨點優先，缺少直連時才走兩跳
  const unresolvedHubs: string[] = [];
  for (const hub of CORE_HUBS) {
    if (hub === primary || !graph.has(hub)) continue;
    const direct = graph.get(hub)?.find((edge) => edge.to === primary);
    if (direct && Number.isFinite(direct.rate) && direct.rate > 0) {
      rates[hub] = direct.rate;
    } else {
      unresolvedHubs.push(hub);
    }
  }

  for (const hub of unresolvedHubs) {
    let bestRate: number | undefined;
    let bestLiquidity = 0;
    for (const edge of graph.get(hub) ?? []) {
      if (!Object.hasOwn(rates, edge.to)) continue;
      const hubRate = rates[edge.to];
      const estimated = edge.rate * hubRate;
      const liquidity = edge.volTo * hubRate;
      if (Number.isFinite(estimated) && estimated > 0 && liquidity > bestLiquidity) {
        bestRate = estimated;
        bestLiquidity = liquidity;
      }
    }
    if (bestRate !== undefined) {
      rates[hub] = bestRate;
    }
  }

  const resolvedHubs = new Set(Object.keys(rates));

  // 2. 其他所有通貨：透過與核心樞紐的成交邊，以樞紐側成交總值（換算為主錨點）加權平均
  const unresolvedOthers: string[] = [];
  for (const [currency, edges] of graph.entries()) {
    if (Object.hasOwn(rates, currency)) continue;
    let weightedSum = 0;
    let totalWeight = 0;
    for (const edge of edges) {
      if (!resolvedHubs.has(edge.to)) continue;
      const hubRate = rates[edge.to];
      const estimated = edge.rate * hubRate;
      const weight = edge.volTo * hubRate;
      if (
        !Number.isFinite(estimated) ||
        estimated <= 0 ||
        !Number.isFinite(weight) ||
        weight <= 0
      ) {
        continue;
      }
      weightedSum += estimated * weight;
      totalWeight += weight;
    }
    if (totalWeight > 0) {
      const value = weightedSum / totalWeight;
      if (Number.isFinite(value) && value > 0) {
        rates[currency] = value;
      }
    } else {
      unresolvedOthers.push(currency);
    }
  }

  // 3. 補齊只與非樞紐通貨成交的邊緣項目（例如只跟高階崇高石或無效石成交）
  for (const currency of unresolvedOthers) {
    let bestRate: number | undefined;
    let bestLiquidity = 0;
    for (const edge of graph.get(currency) ?? []) {
      if (!Object.hasOwn(rates, edge.to)) continue;
      const neighborRate = rates[edge.to];
      const estimated = edge.rate * neighborRate;
      const liquidity = edge.volTo * neighborRate;
      if (Number.isFinite(estimated) && estimated > 0 && liquidity > bestLiquidity) {
        bestRate = estimated;
        bestLiquidity = liquidity;
      }
    }
    if (bestRate !== undefined) {
      rates[currency] = bestRate;
    }
  }

  return Object.keys(rates).length >= 2 ? { primary, rates } : undefined;
}

function parseCurrencyExchangeIdsPayload(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const ids = (value as { ids?: unknown }).ids;
  if (!ids || typeof ids !== 'object' || Array.isArray(ids)) return undefined;
  const result: Record<string, string> = {};
  for (const [key, val] of Object.entries(ids as Record<string, unknown>)) {
    if (typeof key === 'string' && typeof val === 'string' && key && val) {
      result[key] = val;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

const cachedIdTables = new Map<string, { hash: string | null; ids: Record<string, string> }>();

/**
 * 讀取 `json/<version>/currency-exchange-ids.json`（優先使用 ADR-0022 Data Update 的覆蓋版本），
 * 並與內建核心對照表合併，確保永遠不會因單一資源缺失而失去核心通貨換算能力。
 */
export async function loadCurrencyExchangeIdMap(
  version: PoeVersion,
): Promise<Record<string, string>> {
  const publishedPath = `${version}/currency-exchange-ids.json`;
  const bundledPath = `/json/${publishedPath}`;
  let overlayHash: string | null = null;
  let overlayRaw: unknown;

  const storage = (globalThis as { chrome?: typeof chrome }).chrome?.storage?.local;
  if (storage && typeof storage.get === 'function') {
    try {
      const storedIndex = await storage.get([DATA_UPDATE_INDEX_KEY]);
      const index = parseDataUpdateIndex(storedIndex[DATA_UPDATE_INDEX_KEY]);
      const hash = index
        ? Object.values(index.batches)
            .map((batch) => batch.files[publishedPath])
            .find((entry) => entry !== undefined)
        : undefined;
      if (hash) {
        overlayHash = hash;
        const cached = cachedIdTables.get(version);
        if (cached && cached.hash === overlayHash) return cached.ids;
        const key = blobStorageKey(hash);
        const storedBlob = await storage.get([key]);
        if (typeof storedBlob[key] === 'string') {
          overlayRaw = JSON.parse(storedBlob[key]);
        }
      }
    } catch {
      // Data Update 讀取失敗時回退擴充內建檔案
    }
  }

  const cached = cachedIdTables.get(version);
  if (cached && cached.hash === overlayHash) return cached.ids;

  let loaded = parseCurrencyExchangeIdsPayload(overlayRaw);
  if (!loaded) {
    try {
      const getUrl = (globalThis as { chrome?: typeof chrome }).chrome?.runtime?.getURL;
      if (typeof getUrl === 'function') {
        const resp = await fetch(getUrl(bundledPath));
        if (resp.ok) {
          loaded = parseCurrencyExchangeIdsPayload(await resp.json());
        }
      }
    } catch {
      // 內建檔讀取失敗時沿用核心 fallback 對照表
    }
  }

  const merged: Record<string, string> = {
    ...FALLBACK_CURRENCY_EXCHANGE_IDS,
    ...(loaded ?? {}),
  };
  cachedIdTables.set(version, { hash: overlayHash, ids: merged });
  return merged;
}

export interface TwCurrencyExchangeAdapterOptions {
  version: PoeVersion;
  /** 預設台服 `webtw.poecdn.com`；國際服補價時傳入 `web.poecdn.com` */
  host?: CurrencyExchangeCdnHost;
  http?: TwCurrencyExchangeHttpClient;
  now?: () => number;
  maxLookbackHours?: number;
  loadIdMap?: (version: PoeVersion) => Promise<Readonly<Record<string, string>>>;
}

/**
 * 建立台服官方 Currency Exchange CDN 匯率 adapter：
 * 正常賽季只發 1 次整點快照請求；僅在缺核心通貨時最多回溯 `maxLookbackHours` 小時。
 */
export function createTwCurrencyExchangeAdapter(options: TwCurrencyExchangeAdapterOptions) {
  const http = options.http ?? fetch;
  const now = options.now ?? Date.now;
  const maxLookback = Math.max(
    1,
    options.maxLookbackHours ?? TW_CURRENCY_EXCHANGE_MAX_LOOKBACK_HOURS,
  );
  const loadIdMap = options.loadIdMap ?? loadCurrencyExchangeIdMap;

  return {
    async fetch(league: string): Promise<CurrencyRateSnapshot> {
      const cleanLeague = league.trim();
      const idMap = await loadIdMap(options.version);
      const startHour = getLatestCompletedHourTimestamp(now());
      const buckets: TwCurrencyExchangeBucket[] = [];
      let lastHttpStatus: number | undefined;
      let latestSnapshot: CurrencyRateSnapshot | undefined;

      const host = options.host ?? 'webtw.poecdn.com';
      for (let offset = 0; offset < maxLookback; offset++) {
        const hourTs = startHour - offset * HOUR_SECONDS;
        const url = buildCurrencyExchangeUrl(host, options.version, hourTs);
        const response = await http(url);

        if (response.status === 404) {
          lastHttpStatus = 404;
          // 剛過整點幾秒時最新小時可能尚未寫出，自動退回更早的小時
          continue;
        }
        if (!response.ok) {
          lastHttpStatus = response.status;
          // 若前面已有可用快照就不中斷；否則直接回報 HTTP 錯誤
          if (latestSnapshot) break;
          throw new TwCurrencyExchangeHttpError(response.status);
        }

        const bucket = (await response.json()) as TwCurrencyExchangeBucket;
        buckets.push(bucket);
        latestSnapshot = solveTwCurrencyRates({
          version: options.version,
          league: cleanLeague,
          buckets,
          metadataToTradeId: idMap,
        });

        if (latestSnapshot && hasSufficientCoreCoverage(options.version, latestSnapshot)) {
          return latestSnapshot;
        }
      }

      if (latestSnapshot) {
        return latestSnapshot;
      }
      if (lastHttpStatus !== undefined && lastHttpStatus !== 404) {
        throw new TwCurrencyExchangeHttpError(lastHttpStatus);
      }
      throw new TwCurrencyExchangeEmptyError();
    },
  };
}

export class TwCurrencyExchangeHttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

export class TwCurrencyExchangeEmptyError extends Error {
  constructor() {
    super('No TW currency exchange data available for league');
  }
}

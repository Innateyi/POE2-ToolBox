/**
 * 找相似 host seam（`SimilarSearchHost`）的正式環境 adapter：接上市集頁的 Cross-World RPC、
 * 限速的官方 transport、擴充套件資料、匯率與偏好。
 */
import { loadModsTiersArtifact } from '@/utils/affix-lexicon';
import { requestMainWorld } from '@/utils/cross-world-rpc';
import { dispatchPoeEvent } from '@/utils/event-contracts';
import { loadExtensionJson } from '@/utils/extension-json-cache';
import { t } from '@/utils/i18n';
import type { TradePageRole } from '@/utils/live-search-contract';
import type { Preferences } from '@/utils/preferences';
import { convertPrice, type CurrencyRateSnapshot } from '@/utils/price-comparison';
import {
  baseCurrencyOf,
  computeTierLadders,
  createCraftPlanner,
  parsePoe1BaseStats,
  withDerivedWeaponProperties,
  type CurrencyConverter,
  type Poe1BaseStats,
} from '@/utils/similar-item-search';
import { modTypesForTradeCategory } from '@/utils/official-category-resolver';
import { pageSimilarBatchVisibility } from '@/utils/similar-search-ids';
import type { PoeVersion } from '@/utils/trade-context';
import { isPriceConversionSupported } from '@/utils/trade-realms';
import type { TradeResultCache } from '@/utils/trade-result-cache';
import { createPoeEventCriteriaOverlayChannel } from './criteria-overlay-manager';
import { LiveSearchFetchRateGate } from './live-search-fetch-rate-gate';
import { createOfficialRowLocator } from './result-board-dom';
import { fetchCurrencyRates } from './result-enhancement-host-port';
import type {
  SimilarSearchAssets,
  SimilarSearchHost,
  SimilarSearchPage,
  SimilarSessionPreferences,
  SimilarSessionRpc,
} from './similar-search-host';
import { RESULT_SIMILAR_LOCATE_CLASS } from './similar-search-styles';
import { createSimilarTradeTransport } from './similar-search-transport';

const RPC_TIMEOUT_MS = 5000;

const BASE_STATS_PATH = 'json/poe1/base-stats.json';

const similarRpc: SimilarSessionRpc = {
  show: (request) => requestMainWorld('similar.show-batch', request, { timeoutMs: RPC_TIMEOUT_MS }),
  activate: (localId) =>
    requestMainWorld('similar.activate', { localId }, { timeoutMs: RPC_TIMEOUT_MS }),
  reorder: (request) => requestMainWorld('similar.reorder', request, { timeoutMs: RPC_TIMEOUT_MS }),
  restore: (request) => requestMainWorld('similar.restore', request, { timeoutMs: RPC_TIMEOUT_MS }),
};

/** 英文市集 stat 寫法（pseudo 總和與列標記用）；同一個陣列項取第一個 */
export async function loadEnglishStatText(
  version: PoeVersion,
  load: (path: string) => Promise<unknown> = loadExtensionJson,
): Promise<(statId: string) => string | undefined> {
  const json = (await load(`json/${version}/locales/en/trade-stats.json`)) as {
    stats?: Record<string, string | string[]>;
  } | null;
  const stats = json?.stats ?? {};
  return (statId) => {
    const text = stats[statId];
    return Array.isArray(text) ? text[0] : text;
  };
}

/**
 * PoE 1 武器 / 防具基底數值（`poexd-data` 的 `poe1/base-stats.json`），供 Craft Plan 的 PoB 局部公式使用；
 * 檔案缺少或格式不符時回傳 undefined，找相似照常、只是不推算局部屬性。
 */
export async function loadPoe1BaseStats(
  load: (path: string) => Promise<unknown> = loadExtensionJson,
): Promise<Poe1BaseStats | undefined> {
  try {
    return parsePoe1BaseStats(await load(BASE_STATS_PATH));
  } catch (error) {
    console.warn('[PoeXD] 無法載入 PoE 1 基底數值，局部屬性不推算', error);
    return undefined;
  }
}

async function readPageStatus(): Promise<string | undefined> {
  const { snapshot } = await createPoeEventCriteriaOverlayChannel().read();
  const status = (snapshot as { status?: unknown }).status;
  if (typeof status === 'string' && status !== '') return status;
  if (status && typeof status === 'object') {
    const option = (status as { option?: unknown }).option;
    if (typeof option === 'string' && option !== '') return option;
  }
  return undefined;
}

/**
 * 依匯率快照建立換算成指定目標通貨的通貨換算 seam（標價與 Craft Plan 成本共用）；
 * 缺少目標匯率時回傳 undefined，換算不了的通貨（沒有匯率、數量無效）回傳 undefined。
 */
function createCurrencyConverter(
  targetCurrency: string,
  rates: CurrencyRateSnapshot | undefined,
): CurrencyConverter | undefined {
  if (!rates) return undefined;
  const targetRate =
    rates.primary === targetCurrency
      ? 1
      : Object.hasOwn(rates.rates, targetCurrency)
        ? rates.rates[targetCurrency]
        : undefined;
  if (typeof targetRate !== 'number' || !Number.isFinite(targetRate) || targetRate <= 0) {
    return undefined;
  }
  return (currency, amount) => {
    if (!Number.isFinite(amount) || amount <= 0 || typeof currency !== 'string') return undefined;
    if (currency === targetCurrency) return amount;
    const primaryValue =
      currency === rates.primary ? amount : convertPrice({ amount, currency }, rates);
    return primaryValue !== undefined ? primaryValue / targetRate : undefined;
  };
}

/** 依匯率快照換算成神聖石，供價格感知排序與 Effective Cost 使用 */
export function createPriceInDivineConverter(
  rates: CurrencyRateSnapshot | undefined,
): CurrencyConverter | undefined {
  return createCurrencyConverter('divine', rates);
}

/** 依匯率快照換算成官方相對價格基準通貨（PoE 1 混沌石、PoE 2 崇高石） */
export function createPriceInBaseConverter(
  version: PoeVersion,
  rates: CurrencyRateSnapshot | undefined,
): CurrencyConverter | undefined {
  return createCurrencyConverter(baseCurrencyOf(version), rates);
}

export interface ChromeSimilarHostInput {
  version: PoeVersion;
  pageRole?: TradePageRole;
  cache: TradeResultCache;
  preferences: {
    read(): Readonly<Preferences>;
    update?: (patch: Partial<Preferences>) => unknown;
  };
  getLeague(): string | undefined;
  loadRates?: (league: string) => Promise<CurrencyRateSnapshot | undefined>;
  isPriceConversionSupported?: () => boolean;
}

/** 擴充偏好裡的找相似欄位 ↔ 工作階段的偏好 */
export function readSimilarPreferences(snapshot: Readonly<Preferences>): SimilarSessionPreferences {
  return {
    tolerance: snapshot.similarSearchTolerance,
    scope: snapshot.similarSearchScope,
    goal: snapshot.similarSearchGoal,
    weaponMode: snapshot.similarSearchWeaponMode,
    compareDefences: snapshot.similarSearchCompareDefences,
  };
}

export function similarPreferencesPatch(
  patch: Partial<SimilarSessionPreferences>,
): Partial<Preferences> {
  return {
    ...(patch.tolerance !== undefined ? { similarSearchTolerance: patch.tolerance } : {}),
    ...(patch.scope !== undefined ? { similarSearchScope: patch.scope } : {}),
    ...(patch.goal !== undefined ? { similarSearchGoal: patch.goal } : {}),
    ...(patch.weaponMode !== undefined ? { similarSearchWeaponMode: patch.weaponMode } : {}),
    ...(patch.compareDefences !== undefined
      ? { similarSearchCompareDefences: patch.compareDefences }
      : {}),
  };
}

/** 同一聯盟同時只抓一次匯率（神聖石與基準通貨換算共用同一份快照） */
function dedupeInFlight(
  load: (league: string) => Promise<CurrencyRateSnapshot | undefined>,
): (league: string) => Promise<CurrencyRateSnapshot | undefined> {
  const inFlight = new Map<string, Promise<CurrencyRateSnapshot | undefined>>();
  return (league) => {
    const existing = inFlight.get(league);
    if (existing) return existing;
    const pending = load(league).finally(() => {
      if (inFlight.get(league) === pending) inFlight.delete(league);
    });
    inFlight.set(league, pending);
    return pending;
  };
}

function createAssets(input: ChromeSimilarHostInput): SimilarSearchAssets {
  const { version } = input;
  const supportsPriceConversion = input.isPriceConversionSupported ?? isPriceConversionSupported;
  const loadRates = dedupeInFlight(
    input.loadRates ?? ((league: string) => fetchCurrencyRates(version, league)),
  );
  let baseStatsPromise: Promise<Poe1BaseStats | undefined> | undefined;
  return {
    loadEnglishStats: () => loadEnglishStatText(version),
    loadPriceInDivine: async (league) => {
      // 與結果列「價格換算」偏好解綁：國際服只要能取得匯率就提供性價比／價格排序
      if (!supportsPriceConversion()) return undefined;
      return createPriceInDivineConverter(await loadRates(league));
    },
    loadPriceInBase: async (league) => {
      if (!supportsPriceConversion()) return undefined;
      return createPriceInBaseConverter(version, await loadRates(league));
    },
    // PoB 購物清單的武器沒有官方 DPS：以 PoE 1 基底數值＋局部詞綴推算，讓武器能以 DPS／單次傷害比較
    ...(version === 'poe1'
      ? {
          prepareSource: async (item: Record<string, unknown>) =>
            withDerivedWeaponProperties(item, await (baseStatsPromise ??= loadPoe1BaseStats())),
        }
      : {}),
    loadTierLadders: async (draft) => {
      const artifact = await loadModsTiersArtifact(version);
      return computeTierLadders(
        draft,
        artifact,
        modTypesForTradeCategory(version, draft.category, draft.baseType),
      );
    },
    loadModsTiers: () => loadModsTiersArtifact(version),
    // PoE 1 Craft Plan：同一份 mods-tiers.json 的工藝台池（session 只在 PoE 1 呼叫）
    loadCraftPlanner: async (draft, englishStatText, source) => {
      const [artifact, baseStats] = await Promise.all([
        loadModsTiersArtifact(version),
        version === 'poe1' ? loadPoe1BaseStats() : undefined,
      ]);
      return createCraftPlanner({
        artifact,
        allowedTypes: modTypesForTradeCategory(version, draft.category, draft.baseType),
        englishStatText,
        baseStats,
        ...(source ? { source } : {}),
      });
    },
  };
}

function createPage(
  input: ChromeSimilarHostInput,
  locate: (id: string) => boolean,
): SimilarSearchPage {
  const pageRole: TradePageRole = input.pageRole ?? 'normal';
  return {
    cache: input.cache,
    getLeague: input.getLeague,
    readStatus: pageRole === 'normal' ? readPageStatus : async () => undefined,
    readPreferences: () => readSimilarPreferences(input.preferences.read()),
    savePreferences: (patch) => {
      void input.preferences.update?.(similarPreferencesPatch(patch));
    },
    notify: (message, tone) => dispatchPoeEvent('poexd-toast', { message, tone }),
    translate: (key) => t(`similarSearch.${key}`),
    locateResult: locate,
  };
}

/** 建立正式環境的 host；`dispose` 釋放限速閘門與結果列定位 */
export function createChromeSimilarHost(input: ChromeSimilarHostInput): {
  host: SimilarSearchHost;
  dispose(): void;
} {
  const { version } = input;
  const searchGate = new LiveSearchFetchRateGate({ maxRateLimitRetries: 0 });
  const fetchGate = new LiveSearchFetchRateGate({ maxRateLimitRetries: 0 });
  const rowLocator = createOfficialRowLocator(document, RESULT_SIMILAR_LOCATE_CLASS);
  return {
    host: {
      version,
      store: { rpc: similarRpc, visibility: pageSimilarBatchVisibility },
      transport: {
        create: (league) =>
          createSimilarTradeTransport({
            origin: window.location.origin,
            version,
            league,
            searchGate,
            fetchGate,
          }),
      },
      assets: createAssets(input),
      page: createPage(input, (id) => rowLocator.locate(id)),
    },
    dispose: () => {
      rowLocator.clear();
      searchGate.dispose();
      fetchGate.dispose();
    },
  };
}

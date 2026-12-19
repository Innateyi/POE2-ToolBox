import { isPoe2OnlyTradeHost, isSupportedTradeHost } from './trade-realms';
import { isPoe2LocalePathPrefix } from './trade-route-boundary';

export type PoeVersion = 'poe1' | 'poe2';

export interface TradeVersionProfile {
  version: PoeVersion;
  searchVersionSegment?: 'poe2';
  defaultTitle: string;
  dataDirectory: 'poe1' | 'poe2';
  modsTiersFile: 'mods-tiers.json';
}

export const tradeVersionProfiles: Record<PoeVersion, TradeVersionProfile> = {
  poe1: {
    version: 'poe1',
    defaultTitle: 'Path of Exile - Trade',
    dataDirectory: 'poe1',
    modsTiersFile: 'mods-tiers.json',
  },
  poe2: {
    version: 'poe2',
    searchVersionSegment: 'poe2',
    defaultTitle: 'Trade - Path of Exile',
    dataDirectory: 'poe2',
    modsTiersFile: 'mods-tiers.json',
  },
};

export function getModsTiersAssetPath(version: PoeVersion): string {
  const profile = tradeVersionProfiles[version];
  return `json/${profile.dataDirectory}/${profile.modsTiersFile}`;
}

export function getLocaleStatsAssetPath(version: PoeVersion, locale: string): string {
  const profile = tradeVersionProfiles[version];
  return `json/${profile.dataDirectory}/locales/${locale}/stats.json`;
}

/** 傳奇詞綴與數值範圍（poexd-data 從 Path of Building 匯入，pnpm data:sync 同步） */
export function getUniquesAssetPath(version: PoeVersion): string {
  return `json/${tradeVersionProfiles[version].dataDirectory}/uniques.json`;
}

export function getLocaleItemsAssetPath(version: PoeVersion, locale: string): string {
  const profile = tradeVersionProfiles[version];
  return `json/${profile.dataDirectory}/locales/${locale}/items.json`;
}

/** 官方市集 /data/stats 的詞綴文字（poexd-data 產生，pnpm data:sync 同步） */
export function getLocaleTradeStatsAssetPath(version: PoeVersion, locale: string): string {
  const profile = tradeVersionProfiles[version];
  return `json/${profile.dataDirectory}/locales/${locale}/trade-stats.json`;
}

/** 市集漢化（ADR-0012）的官方 /data/static 譯名，只有 zh-TW、zh-CN */
export function getLocaleTradeStaticAssetPath(version: PoeVersion, locale: string): string {
  const profile = tradeVersionProfiles[version];
  return `json/${profile.dataDirectory}/locales/${locale}/trade-static.json`;
}

/** 市集漢化（ADR-0012）的官方 /data/items disc 條目與後綴譯名，只有 zh-TW、zh-CN */
export function getLocaleTradeItemsAssetPath(version: PoeVersion, locale: string): string {
  const profile = tradeVersionProfiles[version];
  return `json/${profile.dataDirectory}/locales/${locale}/trade-items.json`;
}

/** 市集漢化結果列的遊戲寫法變體（poexd-data 產生）：zh-TW、zh-CN 的譯文，與 en 的共用英文（ADR-0019） */
export function getLocaleModLinesAssetPath(version: PoeVersion, locale: string): string {
  const profile = tradeVersionProfiles[version];
  return `json/${profile.dataDirectory}/locales/${locale}/mod-lines.json`;
}

/** 物品詞綴描述檔裡 mod-lines 沒收錄的句子（poexd-data 的 stat-text-items.json），格式同 mod-lines */
export function getLocaleStatTextAssetPath(version: PoeVersion, locale: string): string {
  const profile = tradeVersionProfiles[version];
  return `json/${profile.dataDirectory}/locales/${locale}/stat-text-items.json`;
}

/** 天賦描述檔裡 mod-lines 與 stat-text-items 都沒收錄的句子（pobb.in 天賦樹與星團結果列用） */
export function getLocalePassiveStatTextAssetPath(version: PoeVersion, locale: string): string {
  const profile = tradeVersionProfiles[version];
  return `json/${profile.dataDirectory}/locales/${locale}/stat-text-passives.json`;
}

/** 技能寶石描述檔裡其餘分片未收錄的句子（結果列寶石效果行按需懶載入） */
export function getLocaleSkillStatTextAssetPath(version: PoeVersion, locale: string): string {
  const profile = tradeVersionProfiles[version];
  return `json/${profile.dataDirectory}/locales/${locale}/stat-text-skills.json`;
}

/** 遊戲資料表的天賦名稱表（英文 → 譯名；只有 zh-TW） */
export function getLocalePassiveNamesAssetPath(version: PoeVersion, locale: string): string {
  const profile = tradeVersionProfiles[version];
  return `json/${profile.dataDirectory}/locales/${locale}/passive-names.json`;
}

/** 舊英文寫法別名（stat hash → [舊英文模板, 現行英文模板]，poexd-data 產生），與語系無關 */
export function getStatAliasesAssetPath(version: PoeVersion): string {
  const profile = tradeVersionProfiles[version];
  return `json/${profile.dataDirectory}/stat-aliases.json`;
}

/** 市集漢化結果列標籤（poexd-data 產生），只有用戶端有資料的 zh-TW */
export function getLocaleResultLabelsAssetPath(version: PoeVersion, locale: string): string {
  const profile = tradeVersionProfiles[version];
  return `json/${profile.dataDirectory}/locales/${locale}/result-labels.json`;
}

export function getLocaleTradeFiltersAssetPath(version: PoeVersion, locale: string): string {
  const profile = tradeVersionProfiles[version];
  return `json/${profile.dataDirectory}/locales/${locale}/trade-filters.json`;
}

export interface ParsedTradePath {
  version: PoeVersion;
  parts: string[];
  /** `trade`／`trade2` 在 `parts` 中的索引（一般為 0；`pathofexile2.com` 帶語系前綴如 `/br/trade` 時為 1） */
  routeRootIndex: number;
  leagueIndex?: number;
}

function stripLocalePrefixParts(parts: string[]): {
  routeRootIndex: number;
  tradeParts: string[];
} {
  if (isPoe2LocalePathPrefix(parts[0]) && (parts[1] === 'trade' || parts[1] === 'trade2')) {
    return { routeRootIndex: 1, tradeParts: parts.slice(1) };
  }
  return { routeRootIndex: 0, tradeParts: parts };
}

/**
 * 由市集路徑（不含 `/api` 與語系前綴）與網域判斷遊戲版本；不是市集路徑時回傳 undefined。
 * - `pathofexile.com`：`/trade2` 是 PoE 2、`/trade` 是 PoE 1
 * - PoE 2 專屬網域（`pathofexile2.com`）：`/trade` 與 `/:lang/trade` 都是 PoE 2
 * 搜尋與兌換路徑在 `search`／`exchange` 後多一段 realm `poe2`，只看路徑也能認出 PoE 2；
 * `/trade`、`/trade/history` 這類沒有 realm 段的路徑需要網域才能判斷。
 */
function versionOfTradePath(parts: string[], hostname: string | undefined): PoeVersion | undefined {
  const [root, route, realm] = parts;
  if (root !== 'trade' && root !== 'trade2') return undefined;
  if (root === 'trade2' || isPoe2OnlyTradeHost(hostname)) return 'poe2';
  return (route === 'search' || route === 'exchange') && realm === 'poe2' ? 'poe2' : 'poe1';
}

/** 解析完整網址時請一併傳入網域（見 versionOfTradePath） */
export function parseTradePath(pathname: string, hostname?: string): ParsedTradePath | undefined {
  const parts = pathname.split('/').filter(Boolean);
  const { routeRootIndex, tradeParts } = stripLocalePrefixParts(parts);
  const version = versionOfTradePath(tradeParts, hostname);
  if (!version) return undefined;

  const resultOffset = tradeParts.findIndex((part) => part === 'search' || part === 'exchange');
  if (resultOffset !== 1) return { version, parts, routeRootIndex };
  const profile = tradeVersionProfiles[version];
  const hasExpectedSegment = profile.searchVersionSegment
    ? tradeParts[resultOffset + 1] === profile.searchVersionSegment
    : tradeParts[resultOffset + 1] !== tradeVersionProfiles.poe2.searchVersionSegment;
  if (!hasExpectedSegment) return undefined;

  return {
    version,
    parts,
    routeRootIndex,
    leagueIndex: routeRootIndex + resultOffset + (profile.searchVersionSegment ? 2 : 1),
  };
}

/** 省略參數時讀目前頁面的路徑與網域；只給路徑時不考慮網域 */
export function getPoeVersion(pathname?: string, hostname?: string): PoeVersion {
  const location = pathname === undefined ? window.location : { pathname, hostname };
  const { tradeParts } = stripLocalePrefixParts(location.pathname.split('/').filter(Boolean));
  return versionOfTradePath(tradeParts, location.hostname) ?? 'poe1';
}

/** 完整網址（含網域）的遊戲版本；無法解析時視為 PoE 1 */
export function getPoeVersionFromUrl(rawUrl: string): PoeVersion {
  try {
    const url = new URL(rawUrl);
    return getPoeVersion(url.pathname, url.hostname);
  } catch {
    return 'poe1';
  }
}

export interface TradeUrlContext {
  isTradePage: boolean;
  version: PoeVersion;
}

export function detectTradeContextFromUrl(rawUrl?: string): TradeUrlContext {
  if (!rawUrl) {
    return { isTradePage: false, version: 'poe1' };
  }
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return { isTradePage: false, version: 'poe1' };
    }
    if (!isSupportedTradeHost(url.hostname)) {
      return { isTradePage: false, version: 'poe1' };
    }
    const parts = url.pathname.split('/').filter(Boolean);
    const stripped = parts[0] === 'api' ? parts.slice(1) : stripLocalePrefixParts(parts).tradeParts;
    const version = versionOfTradePath(stripped, url.hostname);
    return version ? { isTradePage: true, version } : { isTradePage: false, version: 'poe1' };
  } catch {
    return { isTradePage: false, version: 'poe1' };
  }
}

export async function queryActiveTabTradeContext(): Promise<TradeUrlContext> {
  try {
    if (typeof chrome !== 'undefined' && chrome?.tabs?.query) {
      const [tab] = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      return detectTradeContextFromUrl(tab?.url);
    }
  } catch {
    // 預設為非官網 poe1
  }
  return { isTradePage: false, version: 'poe1' };
}

/** 省略參數時讀目前頁面的路徑與網域 */
export function getTradeLeague(pathname?: string, hostname?: string) {
  const path =
    pathname === undefined
      ? parseTradePath(window.location.pathname, window.location.hostname)
      : parseTradePath(pathname, hostname);
  if (path?.leagueIndex === undefined) return undefined;
  const league = decodeRepeatedly(path.parts[path.leagueIndex] || '')
    .trim()
    .replace(/\s+/g, ' ');
  return league || undefined;
}

/** 從完整市集網址取出原始（保留大小寫）的聯盟名稱；路徑格式依網域判斷 */
export function readTradeUrlLeague(urlValue: string): string | undefined {
  try {
    const url = new URL(urlValue);
    return getTradeLeague(url.pathname, url.hostname);
  } catch {
    return undefined;
  }
}

export function getTradeVersionProfile(version: PoeVersion) {
  return tradeVersionProfiles[version];
}

export function decodeRepeatedly(value: string) {
  let decoded = value;
  for (let count = 0; count < 5; count += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  return decoded;
}

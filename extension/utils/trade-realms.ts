/**
 * 官方市集網域（Trade Realm）註冊表：所有「是否為支援的官方市集網域」判斷的單一來源。
 *
 * - 國際服：`www.pathofexile.com` 與各語系子網域（`ru.`、`br.`、`th.`、`de.`、`fr.`、`es.`、`jp.` 等）、
 *   PoE 2 專屬的 `pathofexile2.com`，以及與國際服共用經濟與市集的韓服（Kakao）`poe.kakaogames.com`、`poe2.kakaogames.com`
 * - 台服：`pathofexile.tw`
 * - 騰訊服：`poe.game.qq.com`
 */

import type { I18nKey } from './i18n/messages/zh-TW';
import { detectBrowserLocale, resolveDisplayLocale } from './locale-resolution';
import type { DisplayLocalePreference, SupportedLocale } from './preferences-contract';
import type { PoeVersion } from './trade-context';
import {
  isPoe2LocalePathPrefix,
  POE2_LOCALE_PATH_PREFIXES,
  POE2_ONLY_EXACT_HOSTS,
  POE2_ONLY_WILDCARD_DOMAINS,
} from './trade-route-boundary';

export type TradeRealmId = 'international' | 'garena-tw' | 'tencent';

export type EconomyProvider = 'poe-ninja' | 'tw-official';

export interface TradeRealm {
  readonly id: TradeRealmId;
  /** 介面顯示用的簡短名稱 */
  /** 顯示名稱的翻譯 key；由 UI 端以 t() 翻譯，避免 Background 打包 UI 字典 */
  readonly labelKey: I18nKey;
  /** 是否提供價格換算：國際服使用 poe.ninja、台服使用官方公開通貨交易所 CDN */
  readonly priceConversion: boolean;
  /** 此網域使用的匯率資料來源；不支援價格換算的網域為 undefined */
  readonly economyProvider?: EconomyProvider;
  /** 完全相符的主機名稱 */
  readonly hosts: readonly string[];
  /** 允許任意子網域的根網域（同時涵蓋根網域本身） */
  readonly wildcardDomains: readonly string[];
  readonly defaultOrigin: string;
}

export const TRADE_REALMS: readonly TradeRealm[] = [
  {
    id: 'international',
    labelKey: 'realm.international',
    priceConversion: true,
    economyProvider: 'poe-ninja',
    hosts: ['poe.kakaogames.com', 'poe2.kakaogames.com'],
    wildcardDomains: ['pathofexile.com', 'pathofexile2.com'],
    defaultOrigin: 'https://www.pathofexile.com',
  },
  {
    id: 'garena-tw',
    labelKey: 'realm.garena-tw',
    priceConversion: true,
    economyProvider: 'tw-official',
    hosts: [],
    wildcardDomains: ['pathofexile.tw'],
    defaultOrigin: 'https://pathofexile.tw',
  },
  {
    id: 'tencent',
    labelKey: 'realm.tencent',
    priceConversion: false,
    hosts: ['poe.game.qq.com'],
    wildcardDomains: [],
    defaultOrigin: 'https://poe.game.qq.com',
  },
];

export const DEFAULT_TRADE_ORIGIN = 'https://www.pathofexile.com';

/**
 * WXT content script / tabs.query 使用的 match pattern（頁面路徑 `/trade*` 同時涵蓋 `/trade2*`）。
 * 需與 `wxt.config.ts` 的 host_permissions 保持一致。
 */
export const TRADE_PAGE_MATCH_PATTERNS: readonly string[] = [
  '*://*.pathofexile.com/trade*',
  '*://*.pathofexile2.com/trade*',
  ...POE2_LOCALE_PATH_PREFIXES.map((lang) => `*://*.pathofexile2.com/${lang}/trade*`),
  '*://*.pathofexile.tw/trade*',
  '*://poe.game.qq.com/trade*',
  '*://poe.kakaogames.com/trade*',
  '*://poe2.kakaogames.com/trade*',
];

function matchesDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

function normalizeHost(hostname: string | undefined): string | undefined {
  return hostname?.trim().toLowerCase() || undefined;
}

/** `pathofexile2.com` 系列網域（PoE 2 專屬的萬用網域） */
function isPoe2WildcardHost(host: string | undefined): boolean {
  return !!host && POE2_ONLY_WILDCARD_DOMAINS.some((domain) => matchesDomain(host, domain));
}

export function isPoe2OnlyTradeHost(hostname: string | undefined): boolean {
  const host = normalizeHost(hostname);
  return !!host && (POE2_ONLY_EXACT_HOSTS.includes(host) || isPoe2WildcardHost(host));
}

/** 該網域是否使用 PoE 2 多語系路徑前綴（如 `pathofexile2.com/br/trade`；韓服 `poe2.kakaogames.com` 不使用） */
export function supportsPoe2LocalePathPrefixes(hostname: string | undefined): boolean {
  return isPoe2WildcardHost(normalizeHost(hostname));
}

/** 該網域是否為 PoE 2 新版 SPA 頁框（`pathofexile2.com`：`/api/trade/data/leagues` 需 DPoP，公開設定位於 `/internal-api/content/trade`） */
export function usesPoe2NextTradeFrame(hostname: string | undefined): boolean {
  return isPoe2WildcardHost(normalizeHost(hostname));
}

/** 該網域上指定遊戲版本的市集路徑根：`trade` 或 `trade2`（PoE 2 專屬網域一律是 `trade`） */
export function getTradeRouteRoot(
  version: PoeVersion,
  hostname: string | undefined,
): 'trade' | 'trade2' {
  return version === 'poe2' && !isPoe2OnlyTradeHost(hostname) ? 'trade2' : 'trade';
}

/** 依市集 origin（例如 `https://pathofexile2.com`）取得路徑根；origin 無法解析時視為一般網域 */
export function getTradeRouteRootForOrigin(
  version: PoeVersion,
  origin: string,
): 'trade' | 'trade2' {
  let hostname: string | undefined;
  try {
    hostname = new URL(origin).hostname;
  } catch {
    hostname = undefined;
  }
  return getTradeRouteRoot(version, hostname);
}

export function findTradeRealm(hostname: string): TradeRealm | undefined {
  const host = hostname.trim().toLowerCase();
  if (!host) return undefined;
  return TRADE_REALMS.find(
    (realm) =>
      realm.hosts.includes(host) ||
      realm.wildcardDomains.some((domain) => matchesDomain(host, domain)),
  );
}

export function isSupportedTradeHost(hostname: string): boolean {
  return findTradeRealm(hostname) !== undefined;
}

/** 回傳官方市集網址的 origin；非支援網域或非 http(s) 時回傳 undefined。 */
export function getSupportedTradeOrigin(rawUrl: string | undefined): string | undefined {
  if (!rawUrl) return undefined;
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    return isSupportedTradeHost(url.hostname) ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

/** 依市集網址取得所屬網域顯示名稱（國際服／台服／QQ）的翻譯 key；非支援網域回傳 `undefined`。 */
export function getTradeRealmLabelKey(url: string): I18nKey | undefined {
  try {
    return findTradeRealm(new URL(url).hostname)?.labelKey;
  } catch {
    return undefined;
  }
}

/**
 * 目前網域是否支援價格換算與換算資料更新（國際服使用 poe.ninja、台服使用官方公開通貨交易所 CDN）。
 * 騰訊服等尚未有公開匯率來源的網域一律略過。
 */
export function isPriceConversionSupported(
  hostname: string | undefined = typeof window !== 'undefined'
    ? window.location.hostname
    : undefined,
): boolean {
  return hostname ? findTradeRealm(hostname)?.priceConversion === true : false;
}

/** 依主機名稱解析所屬市集伺服器 ID；非支援網域時回傳 `undefined`。 */
export function resolveTradeRealmId(
  hostname: string | undefined = typeof window !== 'undefined'
    ? window.location.hostname
    : undefined,
): TradeRealmId | undefined {
  return hostname ? findTradeRealm(hostname)?.id : undefined;
}

/** 依主機名稱取得該伺服器使用的匯率資料來源；不支援價格換算時回傳 `undefined`。 */
export function getEconomyProvider(
  hostname: string | undefined = typeof window !== 'undefined'
    ? window.location.hostname
    : undefined,
): EconomyProvider | undefined {
  return hostname ? findTradeRealm(hostname)?.economyProvider : undefined;
}

const REALM_BY_ID: Readonly<Record<TradeRealmId, TradeRealm>> = Object.freeze(
  Object.fromEntries(TRADE_REALMS.map((realm) => [realm.id, realm])) as Record<
    TradeRealmId,
    TradeRealm
  >,
);

const POPUP_REALM_LABEL_KEYS: Readonly<Record<TradeRealmId, I18nKey>> = Object.freeze({
  international: 'popup.notTrade.realm.international',
  'garena-tw': 'popup.notTrade.realm.garena-tw',
  tencent: 'popup.notTrade.realm.tencent',
});

const KOREAN_TRADE_ORIGIN = 'https://poe.kakaogames.com';

const INTERNATIONAL_LOCALE_SUBDOMAINS: Readonly<
  Record<Exclude<SupportedLocale, 'zh-TW' | 'zh-CN' | 'ko'>, string>
> = Object.freeze({
  en: 'www',
  ja: 'jp',
  ru: 'ru',
  de: 'de',
  fr: 'fr',
  es: 'es',
  pt: 'br',
  th: 'th',
});

export interface QuickTradeRealmEntry {
  readonly id: TradeRealmId;
  readonly origin: string;
  readonly hostLabel: string;
  readonly labelKey: I18nKey;
  /**
   * PoE 2 新網域（`pathofexile2.com`，新版頁框）的市集首頁；與 `origin` 的 PoE 2 市集是不同頁面，
   * 作為次要連結另外提供。只有國際服（非韓服）有。
   */
  readonly poe2NewDomainUrl?: string;
}

export function getTradeRealm(id: TradeRealmId): TradeRealm {
  return REALM_BY_ID[id];
}

export function formatTradeHostLabel(origin: string): string {
  return new URL(origin).hostname.replace(/^www\./, '');
}

/**
 * 能開指定遊戲版本市集的 origin。PoE 2 專屬網域（`pathofexile2.com`、`poe2.kakaogames.com`）沒有 PoE 1 市集，
 * PoE 1 改回對應的 PoE 1 網域；其他情況原樣回傳。
 */
export function resolveTradeOrigin(origin: string, version: PoeVersion): string {
  if (version !== 'poe1') return origin;
  try {
    const hostname = new URL(origin).hostname.toLowerCase();
    if (hostname === 'poe2.kakaogames.com') return KOREAN_TRADE_ORIGIN;
    return isPoe2OnlyTradeHost(hostname) ? DEFAULT_TRADE_ORIGIN : origin;
  } catch {
    return origin;
  }
}

/** 市集首頁網址（`<origin>/trade` 或 `<origin>/trade2`）；PoE 1 不會落在 PoE 2 專屬網域 */
export function buildTradeRootUrl(origin: string, version: PoeVersion): string {
  const resolved = resolveTradeOrigin(origin, version);
  return `${resolved}/${getTradeRouteRootForOrigin(version, resolved)}`;
}

const POE2_NEW_DOMAIN_ORIGIN = 'https://pathofexile2.com';

/** PoE 2 新網域的市集首頁：國際服語系子網域對應到同名的路徑前綴（`jp.` → `/jp/trade`），`www` 不加前綴 */
function buildPoe2NewDomainUrl(subdomain: string): string {
  const prefix = isPoe2LocalePathPrefix(subdomain) ? `/${subdomain}` : '';
  return `${POE2_NEW_DOMAIN_ORIGIN}${prefix}/trade`;
}

function createQuickTradeRealmEntry(
  id: TradeRealmId,
  origin: string = getTradeRealm(id).defaultOrigin,
  poe2NewDomainUrl?: string,
): QuickTradeRealmEntry {
  return {
    id,
    origin,
    hostLabel: formatTradeHostLabel(origin),
    labelKey: POPUP_REALM_LABEL_KEYS[id],
    ...(poe2NewDomainUrl ? { poe2NewDomainUrl } : {}),
  };
}

function createInternationalQuickEntry(subdomain = 'www'): QuickTradeRealmEntry {
  return createQuickTradeRealmEntry(
    'international',
    `https://${subdomain}.pathofexile.com`,
    buildPoe2NewDomainUrl(subdomain),
  );
}

export interface QuickTradeRealmsInput {
  displayLocale?: DisplayLocalePreference;
  browserLocale?: string;
}

/**
 * 依擴充語言設定與瀏覽器語系決定非官網 Popover 顯示的市集連結組合：
 * - `displayLocale` 為 `auto` 時依瀏覽器語系解析；否則直接使用設定的目標語系
 * - 繁中 (`zh-TW`)：國際服英文 (`www.pathofexile.com`) + 台服 (`pathofexile.tw`)
 * - 簡中 (`zh-CN`)：國際服英文 (`www.pathofexile.com`) + 騰訊服 (`poe.game.qq.com`)
 * - 其他語系：僅顯示該語系對應的國際服子網域（例如 `en` → `www`、`ja` → `jp`、`pt` → `br`）
 */
export function resolveQuickTradeRealms(
  input: QuickTradeRealmsInput = {},
): readonly QuickTradeRealmEntry[] {
  const resolved = resolveDisplayLocale(input.displayLocale ?? 'auto', {
    hostname: '',
    browserLocale: input.browserLocale ?? detectBrowserLocale(),
  });

  if (resolved === 'zh-TW') {
    return [createInternationalQuickEntry(), createQuickTradeRealmEntry('garena-tw')];
  }
  if (resolved === 'zh-CN') {
    return [createInternationalQuickEntry(), createQuickTradeRealmEntry('tencent')];
  }
  if (resolved === 'ko') {
    return [createQuickTradeRealmEntry('international', KOREAN_TRADE_ORIGIN)];
  }

  return [createInternationalQuickEntry(INTERNATIONAL_LOCALE_SUBDOMAINS[resolved] ?? 'www')];
}

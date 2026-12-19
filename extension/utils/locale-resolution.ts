import {
  SUPPORTED_LOCALES,
  type DisplayLocalePreference,
  type SupportedLocale,
  type SupportedUiLocale,
} from './preferences-contract';
import { splitPoe2LocalePrefix } from './trade-route-boundary';

/**
 * 語系解析：由官方市集主機、頁面 <html lang> 與瀏覽器語系推導 Page Locale、
 * Display Locale 與 UI Locale。純函式、不持有狀態，供 i18n 與遊戲資料模組共用。
 */

const TENCENT_TRADE_HOST = 'poe.game.qq.com';
const KOREAN_TRADE_HOSTS = new Set(['poe.kakaogames.com', 'poe2.kakaogames.com']);

export interface LocaleResolutionInput {
  hostname?: string;
  pathname?: string;
  htmlLang?: string;
  browserLocale?: string;
  browserLanguages?: readonly string[];
}

const SUBDOMAIN_TO_LOCALE: Readonly<Record<string, SupportedLocale>> = Object.freeze({
  www: 'en',
  ru: 'ru',
  kr: 'ko',
  jp: 'ja',
  de: 'de',
  fr: 'fr',
  es: 'es',
  br: 'pt',
  pt: 'pt',
  th: 'th',
});

function normalizeLocaleTag(tag?: string | null): SupportedLocale | null {
  if (!tag) return null;
  const trimmed = tag.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase().replace(/_/g, '-');

  if (lower === 'zh-tw' || lower === 'zh-hk' || lower === 'zh-mo' || lower.startsWith('zh-hant')) {
    return 'zh-TW';
  }
  if (lower === 'zh-cn' || lower === 'zh-sg' || lower.startsWith('zh-hans') || lower === 'zh') {
    return 'zh-CN';
  }
  const primary = lower.split('-')[0];
  switch (primary) {
    case 'en':
      return 'en';
    case 'ja':
    case 'jp':
      return 'ja';
    case 'ko':
    case 'kr':
      return 'ko';
    case 'ru':
      return 'ru';
    case 'de':
      return 'de';
    case 'fr':
      return 'fr';
    case 'es':
      return 'es';
    case 'pt':
    case 'br':
      return 'pt';
    case 'th':
      return 'th';
    default:
      return null;
  }
}

function findChineseLocaleInList(languages?: readonly string[] | null): 'zh-TW' | 'zh-CN' | null {
  if (!Array.isArray(languages)) return null;
  for (const entry of languages) {
    const normalized = normalizeLocaleTag(entry);
    if (normalized === 'zh-TW' || normalized === 'zh-CN') {
      return normalized;
    }
  }
  return null;
}

function resolveChineseOrPrimaryTag(
  primaryTag?: string | null,
  languages?: readonly string[] | null,
): SupportedLocale | null {
  const primary = normalizeLocaleTag(primaryTag);
  if (primary === 'zh-TW' || primary === 'zh-CN') {
    return primary;
  }
  return findChineseLocaleInList(languages) ?? primary;
}

export function detectBrowserLocale(): string {
  let primary = '';
  try {
    const uiLang = (globalThis as any).chrome?.i18n?.getUILanguage?.();
    if (typeof uiLang === 'string' && uiLang.trim()) {
      primary = uiLang.trim();
    }
  } catch {
    // ignore
  }
  if (!primary && typeof navigator !== 'undefined') {
    if (typeof navigator.language === 'string' && navigator.language.trim()) {
      primary = navigator.language.trim();
    }
  }
  const fromLanguages =
    typeof navigator !== 'undefined'
      ? resolveChineseOrPrimaryTag(primary, navigator.languages)
      : null;
  if (fromLanguages === 'zh-TW' || fromLanguages === 'zh-CN') {
    return fromLanguages;
  }
  return primary || 'en';
}

function resolveBrowserLocaleTag(input: LocaleResolutionInput = {}): SupportedLocale | null {
  return resolveChineseOrPrimaryTag(
    input.browserLocale ?? detectBrowserLocale(),
    input.browserLanguages,
  );
}

export function resolvePreferredChineseLocale(
  input: LocaleResolutionInput = {},
): 'zh-TW' | 'zh-CN' {
  return resolveBrowserLocaleTag(input) === 'zh-CN' ? 'zh-CN' : 'zh-TW';
}

/** 國際服網域（`pathofexile.com` 與 PoE 2 專屬的 `pathofexile2.com`），語系由子網域決定 */
function isInternationalHost(host: string): boolean {
  return ['pathofexile.com', 'pathofexile2.com'].some(
    (domain) => host === domain || host.endsWith(`.${domain}`),
  );
}

export function resolvePageLocale(input: LocaleResolutionInput = {}): SupportedLocale {
  const rawHost =
    input.hostname ??
    (typeof window !== 'undefined' && window.location ? window.location.hostname : '');
  const rawPath =
    input.pathname ??
    (input.hostname === undefined && typeof window !== 'undefined' && window.location
      ? window.location.pathname
      : undefined);
  const host = rawHost.trim().toLowerCase();

  if (host) {
    if (host === 'pathofexile.tw' || host.endsWith('.pathofexile.tw')) {
      return 'zh-TW';
    }
    if (host === TENCENT_TRADE_HOST) {
      return 'zh-CN';
    }
    if (KOREAN_TRADE_HOSTS.has(host)) {
      return 'ko';
    }
    if (isInternationalHost(host)) {
      const parts = host.split('.');
      const sub = parts.length > 2 ? parts[0] : 'www';
      if (sub in SUBDOMAIN_TO_LOCALE && sub !== 'www') {
        return SUBDOMAIN_TO_LOCALE[sub];
      }
      if (rawPath && (host === 'pathofexile2.com' || host.endsWith('.pathofexile2.com'))) {
        const prefix = splitPoe2LocalePrefix(rawPath).localePrefix;
        if (prefix === 'en') return 'en';
        if (prefix && prefix in SUBDOMAIN_TO_LOCALE) {
          return SUBDOMAIN_TO_LOCALE[prefix];
        }
      }
      const fromHtml = normalizeLocaleTag(input.htmlLang);
      if (fromHtml) return fromHtml;
      return 'en';
    }
  }

  const fromHtml = normalizeLocaleTag(
    input.htmlLang ??
      (typeof document !== 'undefined' ? document.documentElement?.lang : undefined),
  );
  if (fromHtml) return fromHtml;

  const fromBrowser = normalizeLocaleTag(input.browserLocale);
  if (fromBrowser) return fromBrowser;

  return 'en';
}

function isOfficialTradeHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase();
  if (!host) return false;
  return (
    host === 'pathofexile.tw' ||
    host.endsWith('.pathofexile.tw') ||
    host === TENCENT_TRADE_HOST ||
    KOREAN_TRADE_HOSTS.has(host) ||
    isInternationalHost(host)
  );
}

export function resolveDisplayLocale(
  preference: DisplayLocalePreference = 'auto',
  input: LocaleResolutionInput = {},
): SupportedLocale {
  if (preference !== 'auto' && (SUPPORTED_LOCALES as readonly string[]).includes(preference)) {
    return preference;
  }

  const rawHost =
    input.hostname ??
    (typeof window !== 'undefined' && window.location ? window.location.hostname : '');

  if (isOfficialTradeHost(rawHost) || input.htmlLang !== undefined) {
    const pageLocale = resolvePageLocale(input);
    if (pageLocale !== 'en') {
      return pageLocale;
    }

    const browserTag = resolveBrowserLocaleTag(input);
    if (browserTag === 'zh-TW' || browserTag === 'zh-CN') {
      return browserTag;
    }

    return pageLocale;
  }

  const browserTag = resolveBrowserLocaleTag(input);
  return browserTag ?? 'en';
}

export function resolveUiLocale(
  displayLocale: SupportedLocale | DisplayLocalePreference = 'en',
  input?: LocaleResolutionInput,
): SupportedUiLocale {
  const resolved = displayLocale === 'auto' ? resolveDisplayLocale('auto', input) : displayLocale;
  if (resolved === 'zh-TW') return 'zh-TW';
  if (resolved === 'zh-CN') return 'zh-CN';
  if (resolved === 'en') return 'en';
  if (displayLocale === 'auto') {
    const browserTag = resolveBrowserLocaleTag(input);
    if (browserTag === 'zh-TW' || browserTag === 'zh-CN') {
      return browserTag;
    }
  }
  return 'en';
}

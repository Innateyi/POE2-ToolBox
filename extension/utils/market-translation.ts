/**
 * 市集漢化（Market Translation，ADR-0012）的共用判定：何時翻譯、翻成哪個語系、分片放在哪裡。
 * 純函式、不持有狀態，isolated world 與測試共用；MAIN world 腳本不 import 這支（避免打包 i18n 相依）。
 */
import {
  LEGACY_DISPLAY_LOCALE_KEYS,
  type DisplayLocalePreference,
  type Preferences,
} from './preferences-contract';
import {
  resolveDisplayLocale,
  resolvePreferredChineseLocale,
  type LocaleResolutionInput,
} from './locale-resolution';
import { splitPoe2LocalePrefix } from './trade-route-boundary';

export const MARKET_TRANSLATION_LOCALES = ['zh-TW', 'zh-CN'] as const;
export type MarketTranslationLocale = (typeof MARKET_TRANSLATION_LOCALES)[number];

export const MARKET_TRANSLATION_STORAGE_KEYS = [
  'marketTranslation',
  'marketTranslationBilingual',
  'displayLocale',
  ...LEGACY_DISPLAY_LOCALE_KEYS,
] as const;

/** 國際服英文市集的主機；在地化子網域（jp.、ru.…）頁面本身已是當地語言，不處理 */
const MARKET_TRANSLATION_HOSTS = new Set([
  'www.pathofexile.com',
  'pathofexile.com',
  'www.pathofexile2.com',
  'pathofexile2.com',
]);

export function isMarketTranslationHost(hostname: string, pathname?: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  if (!MARKET_TRANSLATION_HOSTS.has(normalized)) return false;
  if (pathname && (normalized === 'pathofexile2.com' || normalized === 'www.pathofexile2.com')) {
    const { localePrefix } = splitPoe2LocalePrefix(pathname);
    if (localePrefix && localePrefix !== 'en') return false;
  }
  return true;
}

export const isMarketTranslationLocale = (value: string): value is MarketTranslationLocale =>
  (MARKET_TRANSLATION_LOCALES as readonly string[]).includes(value);

/** 檢查給定的 Display Locale 偏好在國際服英文市集上是否會解析為市集漢化支援的中文語系 */
export function isMarketTranslationDisplayLocale(
  displayLocale: DisplayLocalePreference,
  input: Omit<LocaleResolutionInput, 'hostname'> = {},
): boolean {
  return isMarketTranslationLocale(
    resolveDisplayLocale(displayLocale, {
      ...input,
      hostname: 'www.pathofexile.com',
    }),
  );
}

/**
 * 切換市集漢化開關時要寫入偏好的最小更新：
 * 啟用且目前 Display Locale 在國際服上不會解析為中文時，一併切到使用者偏好的中文語系，
 * 避免重整後漢化仍未生效。由 SettingsPane 與 PageGuideSession 共用。
 */
export function buildMarketTranslationTogglePatch(
  enabled: boolean,
  currentDisplayLocale: DisplayLocalePreference,
  input: Omit<LocaleResolutionInput, 'hostname'> = {},
): Pick<Preferences, 'marketTranslation'> & Partial<Pick<Preferences, 'displayLocale'>> {
  if (!enabled || isMarketTranslationDisplayLocale(currentDisplayLocale, input)) {
    return { marketTranslation: enabled };
  }
  return {
    marketTranslation: true,
    displayLocale: resolvePreferredChineseLocale(input),
  };
}

export interface MarketTranslationLocaleInput {
  enabled: boolean;
  displayLocale: DisplayLocalePreference;
  hostname: string;
  pathname?: string;
  browserLocale?: string;
  browserLanguages?: readonly string[];
}

/** 回傳本頁要翻成的語系；不需翻譯時回傳 null。 */
export function resolveMarketTranslationLocale(
  input: MarketTranslationLocaleInput,
): MarketTranslationLocale | null {
  if (!input.enabled || !isMarketTranslationHost(input.hostname, input.pathname)) return null;
  const resolved = resolveDisplayLocale(input.displayLocale, {
    hostname: input.hostname,
    pathname: input.pathname,
    browserLocale: input.browserLocale,
    browserLanguages: input.browserLanguages,
  });
  return isMarketTranslationLocale(resolved) ? resolved : null;
}

export interface EffectiveMarketTranslationState {
  readonly locale: MarketTranslationLocale | null;
  readonly bilingual: boolean;
}

export type MarketTranslationPreferenceSnapshot = Partial<
  Pick<Preferences, 'marketTranslation' | 'displayLocale' | 'marketTranslationBilingual'>
>;

export interface MarketTranslationContext {
  hostname: string;
  pathname?: string;
  browserLocale: string;
  browserLanguages?: readonly string[];
}

/** 計算指定偏好快照與執行環境下實際生效的市集漢化狀態（語系與下拉中英並列）。 */
export function resolveEffectiveMarketTranslationState(
  snapshot: Readonly<MarketTranslationPreferenceSnapshot>,
  context: MarketTranslationContext,
): EffectiveMarketTranslationState {
  const locale = resolveMarketTranslationLocale({
    enabled: snapshot.marketTranslation === true,
    displayLocale: snapshot.displayLocale ?? 'auto',
    hostname: context.hostname,
    pathname: context.pathname,
    browserLocale: context.browserLocale,
    browserLanguages: context.browserLanguages,
  });
  return {
    locale,
    bilingual: locale !== null && snapshot.marketTranslationBilingual !== false,
  };
}

/** 比較頁面載入基準與目前偏好的有效市集漢化狀態，判斷是否需重新整理頁面才會生效。 */
export function isMarketTranslationReloadRequired(
  baseline: Readonly<MarketTranslationPreferenceSnapshot>,
  current: Readonly<MarketTranslationPreferenceSnapshot>,
  context: MarketTranslationContext,
): boolean {
  const baselineState = resolveEffectiveMarketTranslationState(baseline, context);
  const currentState = resolveEffectiveMarketTranslationState(current, context);
  return (
    baselineState.locale !== currentState.locale ||
    baselineState.bilingual !== currentState.bilingual
  );
}

export function getMarketUiAssetPath(locale: MarketTranslationLocale): string {
  return `json/locales/${locale}/trade-ui.json`;
}

/**
 * 官網下拉選單實際可搜尋的語系，由 isolated world 在 payload 生效時標記在 `<html>` 上，
 * 讓側欄的退回查詢（找不到官方 ID 時把文字填進下拉）用頁面上真正顯示的文字。
 * 中英並列時英文仍搜得到，不標記；標記反映本頁開啟時的狀態，偏好之後改變要重新整理才更新。
 */
export function markMarketTranslationActive(
  doc: Document,
  state: { locale: MarketTranslationLocale; bilingual: boolean },
): void {
  if (state.bilingual) return;
  doc.documentElement.dataset.poexdMarketDropdownLocale = state.locale;
}

export function readMarketDropdownLocale(doc: Document): MarketTranslationLocale | null {
  const value = doc.documentElement?.dataset.poexdMarketDropdownLocale;
  return value && isMarketTranslationLocale(value) ? value : null;
}

/**
 * 官網 `poe-next` 新版語系系統（`window.localeContext` / `Symbol("locale")`）的 MAIN world 橋接：
 *
 * - 透過 `Object.defineProperty(window, 'localeContext', ...)` 攔截官網寫入的 `LocaleContext`
 *   （與 `app.provide(Symbol("locale"), r)` 為同一實例），不修改 `<html lang>`、也不改動
 *   送往官方 API 的 `Accept-Language` 標頭（遵守 ADR-0012）。
 * - 包住 `createTranslate(context)`：以 UI 字典加上官方 CDN gettext 目錄查表，
 *   保留原本的複數形式與 `{變數}` 插值；未啟用、已釋放或查無譯文時退回官網原函式。
 * - 包住 `addTranslationSource(...sources)`：記錄官網各模組註冊的 `/dist/zh_*.json` 來源，
 *   啟用漢化時抓取對應語系的官方 CDN JSON 補進記憶體目錄，自動補齊舊版 `translate.*.js`
 *   缺漏的新介面字串；離線或抓取失敗時仍由打包的 `trade-ui.json` 兜底。
 *
 * 這支在頁面環境執行，只能 import 不依賴擴充 API 的模組。
 */
import type { MarketTranslationPayloadLocale } from './market-translation-protocol';

type TranslateFn = (
  msgid: string,
  pluralOrParams?: string | Record<string, unknown>,
  count?: number,
  params?: Record<string, unknown>,
) => string;

interface LocaleContextLike {
  createTranslate?: (context?: string | null) => TranslateFn;
  addTranslationSource?: (...sources: unknown[]) => unknown;
}

export interface LocaleContextBridge {
  /** 更新 UI 字典（可帶入目標語系以觸發官方 CDN gettext JSON 補抓） */
  setUi(strings: Record<string, string>, locale?: MarketTranslationPayloadLocale): void;
  /** 明確停用：不再攔截翻譯、清空已快取的 CDN 目錄，也不抓任何官方 CDN JSON */
  disable(): void;
  /** 合併後的扁平 UI 字典（`activeUi` 優先，官方 CDN 預設 context `""` 補缺，不混入具名 context） */
  getMergedUi(): Record<string, string>;
  /** 還原所有已修補的屬性與方法，並讓既有翻譯閉包退回原函式 */
  dispose(): void;
}

export interface LocaleContextBridgeOptions {
  /** 官方 CDN gettext JSON 有新條目合併時觸發（供呼叫端重繪 Vue 與回填 static_） */
  onCatalogUpdated?: () => void;
  /** 抓取 CDN JSON 用的 fetch（預設使用建立時的原始 `win.fetch`） */
  fetchFn?: typeof fetch;
}

const DEFAULT_CDN_BASE = 'https://web.poecdn.com/';
const DIST_JS_PATH_RE = /\/dist\/js\/[^/?#]+\.js(?:[?#]|$)/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function toOfficialLocaleKey(locale: MarketTranslationPayloadLocale): 'zh_TW' | 'zh_CN' {
  return locale === 'zh-CN' ? 'zh_CN' : 'zh_TW';
}

function interpolate(template: string, params: unknown): string {
  if (!isRecord(params)) return template;
  return template.replace(/\{([^}]+)\}/g, (match, key: string) => {
    const value = params[key];
    return typeof value === 'string' || typeof value === 'number' ? String(value) : match;
  });
}

function ownString(map: Record<string, string> | undefined, key: string): string | undefined {
  if (!map || !Object.prototype.hasOwnProperty.call(map, key)) return undefined;
  const value = map[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function assignTranslated(target: Record<string, string>, key: string, value: unknown): void {
  if (typeof value === 'string' && value.length > 0 && value !== key) {
    target[key] = value;
  }
}

/**
 * 解析官網 `/dist/<locale>.<hash>.json` gettext 格式：
 * - 一般條目取 `msgstr[0]`（非空且不同於原英文鍵），避免以英文直通條目蓋過既有譯文。
 * - 帶 `msgid_plural` 的複數條目同時以 `msgid_plural` 索引複數譯文（優先 `msgstr[1]`，中文單複數同形時退回 `msgstr[0]`）。
 */
export function parseOfficialGettextCatalog(raw: unknown): Record<string, Record<string, string>> {
  if (!isRecord(raw) || !isRecord(raw.translations)) return {};
  const result: Record<string, Record<string, string>> = {};
  for (const [ctx, entries] of Object.entries(raw.translations)) {
    if (!isRecord(entries)) continue;
    const map: Record<string, string> = {};
    for (const [msgid, entry] of Object.entries(entries)) {
      if (!msgid || !isRecord(entry) || !Array.isArray(entry.msgstr)) continue;
      assignTranslated(map, msgid, entry.msgstr[0]);
      if (typeof entry.msgid_plural === 'string' && entry.msgid_plural.length > 0) {
        const pluralValue =
          typeof entry.msgstr[1] === 'string' && entry.msgstr[1].length > 0
            ? entry.msgstr[1]
            : entry.msgstr[0];
        assignTranslated(map, entry.msgid_plural, pluralValue);
      }
    }
    if (Object.keys(map).length > 0) result[ctx] = map;
  }
  return result;
}

function resolveCdnBaseUrl(win: Window): string {
  try {
    const scripts = win.document?.querySelectorAll?.('script[src]');
    if (scripts) {
      for (const script of Array.from(scripts)) {
        const src = script.getAttribute('src');
        if (src && DIST_JS_PATH_RE.test(src)) return new URL(src, win.location.href).href;
      }
    }
  } catch {
    // 忽略 DOM 查詢錯誤，改查 performance 或退回預設 CDN
  }
  try {
    const resources = win.performance?.getEntriesByType?.('resource');
    if (Array.isArray(resources)) {
      for (const entry of resources) {
        if (typeof entry?.name === 'string' && DIST_JS_PATH_RE.test(entry.name)) {
          return entry.name;
        }
      }
    }
  } catch {
    // 忽略 performance API 限制
  }
  return DEFAULT_CDN_BASE;
}

function isAllowedCatalogUrl(url: URL, win: Window): boolean {
  const host = url.hostname.toLowerCase();
  if (url.protocol === 'https:' && (host === 'poecdn.com' || host.endsWith('.poecdn.com'))) {
    return true;
  }
  try {
    return url.origin === new URL(win.location.href).origin;
  } catch {
    return false;
  }
}

export function resolveOfficialCatalogUrl(relativeOrAbsolute: string, win: Window): string | null {
  if (!relativeOrAbsolute) return null;
  try {
    const resolved = new URL(relativeOrAbsolute, resolveCdnBaseUrl(win));
    return isAllowedCatalogUrl(resolved, win) ? resolved.href : null;
  } catch {
    return null;
  }
}

/**
 * 在 MAIN world 安裝 `window.localeContext` 橋接，攔截 `poe-next` 的 `createTranslate` 與
 * `addTranslationSource`，供 `startMarketTranslationPage` 呼叫。
 */
export function installLocaleContextBridge(
  win: Window,
  options: LocaleContextBridgeOptions = {},
): LocaleContextBridge {
  const fetchFn = options.fetchFn ?? (typeof win.fetch === 'function' ? win.fetch.bind(win) : null);
  let activeUi: Record<string, string> | null = null;
  let activeLocale: MarketTranslationPayloadLocale | null = null;
  let disabled = false;
  let disposed = false;

  /** 官方 CDN gettext JSON 目錄（context → msgid → 譯文） */
  const officialCatalog = new Map<string, Record<string, string>>();
  /** 官網已透過 addTranslationSource 註冊的來源表（可能在收到 locale 前就已呼叫） */
  const recordedSources: Array<Record<string, unknown>> = [];
  const fetchedUrls = new Set<string>();
  let notifyScheduled = false;

  const clearState = () => {
    activeUi = null;
    activeLocale = null;
    officialCatalog.clear();
    recordedSources.length = 0;
    fetchedUrls.clear();
  };

  const scheduleCatalogNotify = () => {
    if (notifyScheduled || disposed || disabled) return;
    notifyScheduled = true;
    queueMicrotask(() => {
      notifyScheduled = false;
      if (disposed || disabled) return;
      options.onCatalogUpdated?.();
    });
  };

  const mergeOfficialCatalog = (parsed: Record<string, Record<string, string>>): boolean => {
    let changed = false;
    for (const [ctx, entries] of Object.entries(parsed)) {
      let bucket = officialCatalog.get(ctx);
      if (!bucket) {
        bucket = {};
        officialCatalog.set(ctx, bucket);
      }
      for (const [msgid, translated] of Object.entries(entries)) {
        if (bucket[msgid] !== translated) {
          bucket[msgid] = translated;
          changed = true;
        }
      }
    }
    return changed;
  };

  const loadSourceForLocale = (
    source: Record<string, unknown>,
    locale: MarketTranslationPayloadLocale,
  ) => {
    if (!fetchFn || disposed || disabled) return;
    const key = toOfficialLocaleKey(locale);
    const rawPath = source[key];
    if (typeof rawPath !== 'string' || !rawPath) return;
    const url = resolveOfficialCatalogUrl(rawPath, win);
    if (!url || fetchedUrls.has(url)) return;
    fetchedUrls.add(url);
    void fetchFn(url)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (disposed || disabled || !json) return;
        const parsed = parseOfficialGettextCatalog(json);
        if (mergeOfficialCatalog(parsed)) scheduleCatalogNotify();
      })
      .catch(() => {
        // CDN 抓取失敗時靜默退回打包的 trade-ui.json
      });
  };

  /**
   * 優先序與 `getMergedUi()` 一致：
   * 具名 context 先查該 context 的官方 CDN 專屬譯文，再查 `activeUi`（目標服 trade-ui.json），
   * 最後由官方 CDN 預設 context `""` 補齊 `translate.*.js` 缺漏的新字。
   */
  const lookup = (ctx: string, key: string): string | undefined => {
    if (ctx) {
      const ctxHit = ownString(officialCatalog.get(ctx), key);
      if (ctxHit) return ctxHit;
    }
    const uiHit = activeUi ? ownString(activeUi, key) : undefined;
    if (uiHit) return uiHit;
    return ownString(officialCatalog.get(''), key);
  };

  const wrapTranslate = (context: string, original: TranslateFn): TranslateFn => {
    return (msgid, pluralOrParams, count, params) => {
      if (disposed || disabled || (!activeUi && officialCatalog.size === 0)) {
        return original(msgid, pluralOrParams, count, params);
      }
      if (!msgid) return original(msgid, pluralOrParams, count, params);

      let selected = msgid;
      if (count !== undefined && count !== 1) {
        if (typeof pluralOrParams !== 'string') {
          return original(msgid, pluralOrParams, count, params);
        }
        selected = pluralOrParams;
      }

      const translated = lookup(context, selected);
      if (!translated) return original(msgid, pluralOrParams, count, params);

      const templateParams =
        params ??
        (typeof pluralOrParams === 'object' && pluralOrParams !== null
          ? pluralOrParams
          : undefined);
      return interpolate(translated, templateParams);
    };
  };

  const patchedCleanups = new Map<object, () => void>();

  const patchLocaleContext = (candidate: unknown) => {
    if (disposed || !isRecord(candidate) || patchedCleanups.has(candidate)) return;
    const ctx = candidate as LocaleContextLike;
    const origCreate = typeof ctx.createTranslate === 'function' ? ctx.createTranslate : null;
    const origAddSource =
      typeof ctx.addTranslationSource === 'function' ? ctx.addTranslationSource : null;
    if (!origCreate && !origAddSource) return;

    const hadOwnCreate = Object.prototype.hasOwnProperty.call(ctx, 'createTranslate');
    const hadOwnAddSource = Object.prototype.hasOwnProperty.call(ctx, 'addTranslationSource');

    if (origCreate) {
      ctx.createTranslate = function (this: LocaleContextLike, translationCtx?: string | null) {
        const originalFn = origCreate.call(this, translationCtx);
        return wrapTranslate(translationCtx || '', originalFn);
      };
    }

    if (origAddSource) {
      ctx.addTranslationSource = function (this: LocaleContextLike, ...sources: unknown[]) {
        for (const source of sources) {
          if (!isRecord(source)) continue;
          recordedSources.push(source);
          if (activeLocale && !disabled) loadSourceForLocale(source, activeLocale);
        }
        return origAddSource.apply(this, sources);
      };
    }

    patchedCleanups.set(candidate, () => {
      if (origCreate) {
        if (hadOwnCreate) ctx.createTranslate = origCreate;
        else delete ctx.createTranslate;
      }
      if (origAddSource) {
        if (hadOwnAddSource) ctx.addTranslationSource = origAddSource;
        else delete ctx.addTranslationSource;
      }
    });
  };

  const host = win as unknown as Record<string, unknown>;
  const previousDescriptor = Object.getOwnPropertyDescriptor(host, 'localeContext');
  let currentContext: unknown = host.localeContext;
  let accessorInstalled = false;

  if (!previousDescriptor || previousDescriptor.configurable) {
    Object.defineProperty(host, 'localeContext', {
      configurable: true,
      enumerable: true,
      get() {
        return currentContext;
      },
      set(next: unknown) {
        currentContext = next;
        patchLocaleContext(next);
      },
    });
    accessorInstalled = true;
  }

  if (currentContext) patchLocaleContext(currentContext);

  return {
    setUi(strings, locale) {
      if (disposed || disabled) return;
      activeUi = activeUi ? { ...activeUi, ...strings } : { ...strings };
      if (locale && locale !== activeLocale) {
        activeLocale = locale;
        for (const source of recordedSources) loadSourceForLocale(source, locale);
      }
    },
    disable() {
      disabled = true;
      clearState();
    },
    getMergedUi() {
      return {
        ...(officialCatalog.get('') ?? {}),
        ...(activeUi ?? {}),
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearState();
      for (const cleanup of patchedCleanups.values()) cleanup();
      patchedCleanups.clear();
      if (accessorInstalled) {
        delete host.localeContext;
        if (previousDescriptor) {
          Object.defineProperty(host, 'localeContext', previousDescriptor);
        } else if (currentContext !== undefined) {
          host.localeContext = currentContext;
        }
      }
    },
  };
}

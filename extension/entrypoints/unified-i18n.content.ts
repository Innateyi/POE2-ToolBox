import { defineContentScript } from 'wxt/utils/define-content-script';
import {
  DEFAULT_UNIFIED_I18N_SETTINGS,
  detectSiteId,
  UNIFIED_SETTINGS_STORAGE_KEY,
  UnifiedTranslatorEngine,
  type SiteId,
  type TranslationMode,
  type TrilingualDictRaw,
  type UnifiedI18nSettings,
} from '@/src/i18n/translator-core';
import { attachTrade2ChineseSearchHelper } from '@/src/i18n/trade2-search-helper';
import { attachPoeNinjaEnhancer } from '@/src/i18n/poe-ninja-enhancer';

const RUNTIME_DICT_PATH = 'data/poe2_runtime_i18n.json';
const RUNTIME_DICT_MAX_BYTES = 3 * 1024 * 1024;
const MOUNT_GUARD_KEY = '__poe2AllInOneUnifiedMounted__';
const ROUTE_SUBS_KEY = '__poe2AllInOneRouteSubs__';

function mergeSettings(raw: unknown): UnifiedI18nSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<UnifiedI18nSettings>;
  const sitesRaw = (src.sites && typeof src.sites === 'object' ? src.sites : {}) as Partial<UnifiedI18nSettings['sites']>;
  return {
    trade2ChineseInput: src.trade2ChineseInput !== false,
    sites: {
      trade2: { ...DEFAULT_UNIFIED_I18N_SETTINGS.sites.trade2, ...(sitesRaw.trade2 || {}) },
      poe_ninja: { ...DEFAULT_UNIFIED_I18N_SETTINGS.sites.poe_ninja, ...(sitesRaw.poe_ninja || {}) },
      pobbin: { ...DEFAULT_UNIFIED_I18N_SETTINGS.sites.pobbin, ...(sitesRaw.pobbin || {}) },
      poe2scout: { ...DEFAULT_UNIFIED_I18N_SETTINGS.sites.poe2scout, ...(sitesRaw.poe2scout || {}) },
      maxroll: { ...DEFAULT_UNIFIED_I18N_SETTINGS.sites.maxroll, ...(sitesRaw.maxroll || {}) },
      mobalytics: { ...DEFAULT_UNIFIED_I18N_SETTINGS.sites.mobalytics, ...(sitesRaw.mobalytics || {}) },
      filterblade: { ...DEFAULT_UNIFIED_I18N_SETTINGS.sites.filterblade, ...(sitesRaw.filterblade || {}) },
      craftofexile: { ...DEFAULT_UNIFIED_I18N_SETTINGS.sites.craftofexile, ...(sitesRaw.craftofexile || {}) },
    },
  };
}

/** Legacy fallback: ask background to return the full dictionary (kept for backward compatibility with old dist builds). */
async function fetchDictFromBackground(): Promise<TrilingualDictRaw | null> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ type: 'poe2AllInOne:getTrilingualDict' }, (resp: { ok?: boolean; dict?: unknown } | undefined) => {
        if (chrome.runtime.lastError || !resp || !resp.ok || !resp.dict) {
          resolve(null);
          return;
        }
        resolve(resp.dict as TrilingualDictRaw);
      });
    } catch {
      resolve(null);
    }
  });
}

/** In-memory singleton: compact runtime dictionary is fetched directly via extension URL (no 9.2 MB IPC message). */
let runtimeDictPromise: Promise<TrilingualDictRaw | null> | null = null;

async function loadRuntimeDict(): Promise<TrilingualDictRaw | null> {
  if (runtimeDictPromise) return runtimeDictPromise;
  runtimeDictPromise = (async () => {
    try {
      const resp = await fetch(chrome.runtime.getURL(RUNTIME_DICT_PATH));
      if (resp.ok) {
        const buf = await resp.arrayBuffer();
        if (buf.byteLength > 0 && buf.byteLength <= RUNTIME_DICT_MAX_BYTES) {
          return JSON.parse(new TextDecoder('utf-8').decode(buf)) as TrilingualDictRaw;
        }
        if (buf.byteLength > RUNTIME_DICT_MAX_BYTES) {
          console.warn(`[POE2 汉化] poe2_runtime_i18n.json 超过 3MB 门槛 (${buf.byteLength} bytes)，回退旧版 IPC 词典加载`);
        }
      }
    } catch {
      // fall through to legacy IPC dictionary
    }
    return fetchDictFromBackground();
  })();
  return runtimeDictPromise;
}

type RouteSubscriber = () => void;

function ensureRouteHook(): void {
  const w = window as unknown as Record<string, unknown>;
  if (w[ROUTE_SUBS_KEY]) return;
  const subs = new Set<RouteSubscriber>();
  w[ROUTE_SUBS_KEY] = subs;
  let timer: number | null = null;
  const fire = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      subs.forEach((fn) => {
        try {
          fn();
        } catch {
          // ignore subscriber errors
        }
      });
    }, 120);
  };
  window.addEventListener('popstate', fire);
  try {
    const origPush = history.pushState.bind(history);
    const origReplace = history.replaceState.bind(history);
    history.pushState = function patchedPushState(...args: Parameters<History['pushState']>) {
      const ret = origPush(...args);
      fire();
      return ret;
    };
    history.replaceState = function patchedReplaceState(...args: Parameters<History['replaceState']>) {
      const ret = origReplace(...args);
      fire();
      return ret;
    };
  } catch {
    // history patch is best-effort; popstate still works
  }
}

function subscribeRoute(cb: RouteSubscriber): () => void {
  ensureRouteHook();
  const subs = (window as unknown as Record<string, Set<RouteSubscriber>>)[ROUTE_SUBS_KEY];
  subs.add(cb);
  return () => subs.delete(cb);
}

export default defineContentScript({
  matches: [
    'https://*.pathofexile.com/trade2*',
    'https://*.pathofexile2.com/trade*',
    'https://*.pathofexile2.com/*/trade*',
    'https://*.pathofexile.tw/trade2*',
    'https://poe.ninja/poe2*',
    'https://pobb.in/*',
    'https://poe2scout.com/*',
    'https://maxroll.gg/poe2*',
    'https://mobalytics.gg/poe-2*',
    'https://*.filterblade.xyz/*',
    'https://*.craftofexile.com/*',
  ],
  runAt: 'document_idle',
  async main(ctx) {
    const w = window as unknown as Record<string, unknown>;
    if (w[MOUNT_GUARD_KEY]) return; // anti-duplicate-mount guard (SPA re-injection / double content scripts)
    w[MOUNT_GUARD_KEY] = true;

    const stored = await chrome.storage.local.get([UNIFIED_SETTINGS_STORAGE_KEY]);
    let settings = mergeSettings(stored[UNIFIED_SETTINGS_STORAGE_KEY]);

    const dict = await loadRuntimeDict();
    if (!dict) return;

    const engine = new UnifiedTranslatorEngine(dict);
    let activeSite: SiteId | null = null;
    let siteCfg = settings.sites.trade2;
    let stopObserver: (() => void) | null = null;
    let stopTrade2Search: (() => void) | null = null;
    let stopNinjaEnhancer: (() => void) | null = null;

    const applyActiveMode = () => {
      if (stopObserver) {
        stopObserver();
        stopObserver = null;
      }
      const root = document.body || document.documentElement;
      if (!root) return;
      if (siteCfg.enabled && siteCfg.mode !== 'en') {
        stopObserver = engine.attachObserver(root, () => siteCfg.mode);
      } else {
        engine.translateSubtree(root, 'en', true);
      }
    };

    const teardownSite = () => {
      if (stopObserver) {
        stopObserver();
        stopObserver = null;
      }
      if (stopTrade2Search) {
        stopTrade2Search();
        stopTrade2Search = null;
      }
      if (stopNinjaEnhancer) {
        stopNinjaEnhancer();
        stopNinjaEnhancer = null;
      }
      activeSite = null;
    };

    const setupSite = () => {
      const nextSite = detectSiteId(window.location.hostname, window.location.pathname);
      if (nextSite === activeSite) return; // same site/SPA route -> keep existing observers & widgets (no duplicates)
      teardownSite();
      if (!nextSite) return;
      activeSite = nextSite;
      siteCfg = settings.sites[nextSite];
      // P2 指南/过滤器/合成模拟站点：跳过表单与代码块，避免破坏计算器输入与过滤器编辑器
      engine.skipFormsAndCode =
        nextSite === 'maxroll' || nextSite === 'mobalytics' || nextSite === 'filterblade' || nextSite === 'craftofexile';
      applyActiveMode();

      if (nextSite === 'trade2') {
        stopTrade2Search = attachTrade2ChineseSearchHelper(document, engine, () => settings.trade2ChineseInput);
      }
      if (nextSite === 'poe_ninja') {
        stopNinjaEnhancer = attachPoeNinjaEnhancer(
          document,
          engine,
          () => siteCfg.mode,
          (nextMode: TranslationMode) => {
            siteCfg = { ...siteCfg, enabled: nextMode !== 'en', mode: nextMode };
            settings = {
              ...settings,
              sites: { ...settings.sites, poe_ninja: siteCfg },
            };
            void chrome.storage.local.set({ [UNIFIED_SETTINGS_STORAGE_KEY]: settings });
            const root = document.body || document.documentElement;
            if (root) engine.translateSubtree(root, nextMode, true);
            applyActiveMode();
          },
        );
      }
    };

    setupSite();
    const stopRouteWatch = subscribeRoute(setupSite);

    type StorageChangesLike = Record<string, { oldValue?: unknown; newValue?: unknown }>;
    const onStorageChange = (changes: StorageChangesLike, areaName: string) => {
      if (areaName !== 'local' || !(UNIFIED_SETTINGS_STORAGE_KEY in changes)) return;
      settings = mergeSettings(changes[UNIFIED_SETTINGS_STORAGE_KEY].newValue);
      if (!activeSite) return;
      siteCfg = settings.sites[activeSite];
      const root = document.body || document.documentElement;
      if (root) engine.translateSubtree(root, siteCfg.enabled ? siteCfg.mode : 'en', true);
      applyActiveMode();
    };
    chrome.storage.onChanged.addListener(onStorageChange);

    ctx.onInvalidated(() => {
      chrome.storage.onChanged.removeListener(onStorageChange);
      stopRouteWatch();
      teardownSite();
      try {
        delete w[MOUNT_GUARD_KEY];
      } catch {
        // ignore
      }
    });
  },
});
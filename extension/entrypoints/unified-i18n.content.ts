import { defineContentScript } from 'wxt/utils/define-content-script';
import {
  DEFAULT_UNIFIED_I18N_SETTINGS,
  detectSiteId,
  UNIFIED_SETTINGS_STORAGE_KEY,
  UnifiedTranslatorEngine,
  type SiteId,
  type TrilingualDictRaw,
  type UnifiedI18nSettings,
} from '@/src/i18n/translator-core';
import { extensionMessaging } from '@/utils/extension-protocol';

const RUNTIME_DICT_PATH = 'data/poe2_runtime_i18n.json';
const RUNTIME_DICT_MAX_BYTES = 3 * 1024 * 1024;
const MOUNT_GUARD_KEY = '__poe2AllInOneUnifiedMounted__';
const ROUTE_SUBS_KEY = '__poe2AllInOneRouteSubs__';

function mergeSettings(raw: unknown): UnifiedI18nSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<UnifiedI18nSettings>;
  const sitesRaw = (src.sites && typeof src.sites === 'object' ? src.sites : {}) as Partial<UnifiedI18nSettings['sites']>;
  return {
    trade2ChineseInput: src.trade2ChineseInput !== false,
    debugCollectMissing: src.debugCollectMissing === true,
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

/** Typed messenger fallback: ask background to return the local runtime dictionary if fetch is blocked. */
async function fetchDictFromBackground(): Promise<TrilingualDictRaw | null> {
  try {
    const resp = await extensionMessaging.sendMessage('poe2AllInOne:getTrilingualDict', undefined);
    if (!resp || !resp.ok || !resp.dict) return null;
    return resp.dict as TrilingualDictRaw;
  } catch {
    return null;
  }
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

interface RouteHookState {
  subs: Set<RouteSubscriber>;
  lastHref: string;
  pollTimer: number | null;
  checkNow: () => void;
}

interface NavigationApiLike {
  addEventListener?: (type: string, listener: () => void) => void;
}

function ensureRouteHook(): RouteHookState {
  const w = window as unknown as Record<string, unknown>;
  const existing = w[ROUTE_SUBS_KEY] as RouteHookState | undefined;
  if (existing) return existing;

  const subs = new Set<RouteSubscriber>();
  let debounceTimer: number | null = null;
  const state: RouteHookState = {
    subs,
    lastHref: window.location.href,
    pollTimer: null,
    checkNow: () => {},
  };
  w[ROUTE_SUBS_KEY] = state;

  const fire = () => {
    state.lastHref = window.location.href;
    if (debounceTimer !== null) window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      subs.forEach((fn) => {
        try {
          fn();
        } catch {
          // ignore subscriber errors
        }
      });
    }, 120);
  };

  state.checkNow = () => {
    if (window.location.href !== state.lastHref) {
      fire();
    }
  };

  window.addEventListener('popstate', fire);
  window.addEventListener('hashchange', fire);

  // Chrome 102+ Navigation API fires across MAIN <-> ISOLATED worlds when React/Vue SPAs call history.pushState!
  try {
    const nav = (window as unknown as { navigation?: NavigationApiLike }).navigation;
    if (nav && typeof nav.addEventListener === 'function') {
      nav.addEventListener('currententrychange', fire);
      nav.addEventListener('navigatesuccess', fire);
    }
  } catch {
    // ignore if Navigation API is unavailable
  }

  // Fallback for isolated-world same-realm history calls / tests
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
    // history patch is best-effort
  }

  return state;
}

function subscribeRoute(cb: RouteSubscriber): () => void {
  const state = ensureRouteHook();
  state.subs.add(cb);
  // Lightweight URL-change watcher catches MAIN-world history.pushState even if Navigation API is absent
  if (state.pollTimer === null) {
    state.pollTimer = window.setInterval(() => state.checkNow(), 400);
  }
  return () => {
    state.subs.delete(cb);
    if (state.subs.size === 0 && state.pollTimer !== null) {
      window.clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  };
}

export default defineContentScript({
  matches: [
    'https://poe.ninja/*',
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

    // Clean up any legacy floating panel if a page survived an in-place extension reload
    try {
      const stalePanel = document.getElementById('poe2-ninja-helper-panel');
      if (stalePanel && stalePanel.parentNode) stalePanel.parentNode.removeChild(stalePanel);
    } catch {
      // ignore
    }

    const [stored, dict] = await Promise.all([
      chrome.storage.local.get([UNIFIED_SETTINGS_STORAGE_KEY]),
      loadRuntimeDict(),
    ]);
    if (!dict || ctx.isInvalid) {
      try {
        delete w[MOUNT_GUARD_KEY];
      } catch {
        // ignore
      }
      return;
    }

    let settings = mergeSettings(stored[UNIFIED_SETTINGS_STORAGE_KEY]);
    const engine = new UnifiedTranslatorEngine(dict);
    engine.debugCollectMissing = settings.debugCollectMissing === true;

    let activeSite: SiteId | null = null;
    let siteCfg = settings.sites.poe_ninja;
    let stopObserver: (() => void) | null = null;
    let routeRescanTimer: number | null = null;

    const clearRouteRescan = () => {
      if (routeRescanTimer !== null) {
        window.clearTimeout(routeRescanTimer);
        routeRescanTimer = null;
      }
    };

    const applyActiveMode = () => {
      if (stopObserver) {
        stopObserver();
        stopObserver = null;
      }
      const root = document.body || document.documentElement;
      if (!root) return;
      if (siteCfg.enabled && siteCfg.mode !== 'en') {
        // Silent, seamless full-page translation — zero injected floating panels or page UI overlays.
        stopObserver = engine.attachObserver(root, () => siteCfg.mode);
      } else {
        engine.translateSubtree(root, 'en', true);
      }
    };

    const teardownSite = () => {
      clearRouteRescan();
      if (stopObserver) {
        stopObserver();
        stopObserver = null;
      }
      activeSite = null;
    };

    const triggerImmediateAndDeferredScan = () => {
      const root = document.body || document.documentElement;
      if (!root || !siteCfg.enabled || siteCfg.mode === 'en') return;
      engine.translateSubtree(root, siteCfg.mode, false);
      clearRouteRescan();
      // Catch delayed React hydration / route transition renders on poe.ninja SPA
      routeRescanTimer = window.setTimeout(() => {
        routeRescanTimer = null;
        if (!activeSite || !siteCfg.enabled || siteCfg.mode === 'en') return;
        const r = document.body || document.documentElement;
        if (r) engine.translateSubtree(r, siteCfg.mode, false);
      }, 260);
    };

    const setupSite = () => {
      const nextSite = detectSiteId(window.location.hostname, window.location.pathname);
      if (nextSite === activeSite) {
        // SPA route change within the same site (e.g. poe.ninja /poe2/builds -> /poe2/builds/char/...):
        // keep single observer, actively scan newly rendered/reused React DOM nodes.
        if (activeSite) triggerImmediateAndDeferredScan();
        return;
      }
      teardownSite();
      // Yield official /trade2 pages completely to native PoeXD market-translation (single-engine, zero DOM fighting).
      if (!nextSite || nextSite === 'trade2') return;
      activeSite = nextSite;
      siteCfg = settings.sites[nextSite];
      // P2 指南/过滤器/合成模拟站点：跳过表单与代码块，避免破坏计算器输入与过滤器编辑器
      engine.skipFormsAndCode =
        nextSite === 'maxroll' || nextSite === 'mobalytics' || nextSite === 'filterblade' || nextSite === 'craftofexile';
      applyActiveMode();
      // Eliminate first-paint async dictionary race: actively scan again right after hydration settles.
      triggerImmediateAndDeferredScan();
    };

    setupSite();
    const stopRouteWatch = subscribeRoute(setupSite);

    type StorageChangesLike = Record<string, { oldValue?: unknown; newValue?: unknown }>;
    const onStorageChange = (changes: StorageChangesLike, areaName: string) => {
      if (areaName !== 'local' || !(UNIFIED_SETTINGS_STORAGE_KEY in changes)) return;
      settings = mergeSettings(changes[UNIFIED_SETTINGS_STORAGE_KEY].newValue);
      engine.debugCollectMissing = settings.debugCollectMissing === true;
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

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
    },
  };
}

async function fetchDictFromBackground(): Promise<TrilingualDictRaw | null> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ type: 'poe2AllInOne:getTrilingualDict' }, (resp) => {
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

export default defineContentScript({
  matches: [
    'https://*.pathofexile.com/trade2*',
    'https://*.pathofexile2.com/trade*',
    'https://*.pathofexile2.com/*/trade*',
    'https://*.pathofexile.tw/trade2*',
    'https://poe.ninja/poe2*',
    'https://pobb.in/*',
    'https://poe2scout.com/*',
  ],
  runAt: 'document_idle',
  async main(ctx) {
    const siteId: SiteId | null = detectSiteId(window.location.hostname, window.location.pathname);
    if (!siteId) return;

    const stored = await chrome.storage.local.get([UNIFIED_SETTINGS_STORAGE_KEY]);
    let settings = mergeSettings(stored[UNIFIED_SETTINGS_STORAGE_KEY]);
    let siteCfg = settings.sites[siteId];

    const dict = await fetchDictFromBackground();
    if (!dict) return;

    const engine = new UnifiedTranslatorEngine(dict);
    let stopObserver: (() => void) | null = null;
    let stopTrade2Search: (() => void) | null = null;
    let stopNinjaEnhancer: (() => void) | null = null;

    const applyActiveMode = () => {
      if (stopObserver) {
        stopObserver();
        stopObserver = null;
      }
      if (siteCfg.enabled && siteCfg.mode !== 'en') {
        stopObserver = engine.attachObserver(document.body || document.documentElement, () => siteCfg.mode);
      } else {
        engine.translateSubtree(document.body || document.documentElement, 'en', true);
      }
    };

    applyActiveMode();

    if (siteId === 'trade2') {
      stopTrade2Search = attachTrade2ChineseSearchHelper(document, engine, () => settings.trade2ChineseInput);
    }

    if (siteId === 'poe_ninja') {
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
          engine.translateSubtree(document.body || document.documentElement, nextMode, true);
          applyActiveMode();
        },
      );
    }

    const onStorageChange = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
      if (areaName !== 'local' || !(UNIFIED_SETTINGS_STORAGE_KEY in changes)) return;
      settings = mergeSettings(changes[UNIFIED_SETTINGS_STORAGE_KEY].newValue);
      siteCfg = settings.sites[siteId];
      engine.translateSubtree(document.body || document.documentElement, siteCfg.enabled ? siteCfg.mode : 'en', true);
      applyActiveMode();
    };
    chrome.storage.onChanged.addListener(onStorageChange);

    ctx.onInvalidated(() => {
      chrome.storage.onChanged.removeListener(onStorageChange);
      stopObserver?.();
      stopTrade2Search?.();
      stopNinjaEnhancer?.();
    });
  },
});

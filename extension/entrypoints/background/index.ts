import {
  createChromeSearchRecordStorage,
  createSearchRecordModule,
  type SearchRecordOutcome,
  type SearchRecordRuntime,
} from '@/utils/search-records';
import {
  broadcastSearchRecordChange,
  registerSearchRecordBackgroundHandlers,
} from '@/utils/search-record-messaging';
import { createTradeTabBroadcastTransport } from '@/utils/background-messaging';
import { extensionMessaging } from '@/utils/extension-protocol';
import {
  createBackgroundBookmarkCoordinator,
  createChromeBookmarkCoordinatorStorage,
  type BookmarkCoordinator,
} from '@/utils/bookmark-coordinator';
import {
  broadcastBookmarkChange,
  registerBookmarkBackgroundHandlers,
} from '@/utils/bookmark-messaging';
import { createEconomyRateService, registerEconomyBackgroundHandlers } from '@/utils/economy';
import { registerMarketAnalyticsBackground } from '@/utils/market-analytics/background';
import type { SaleLedgerCoordinator } from '@/utils/market-analytics/sale-ledger-coordinator';
import { registerPobShareBackgroundHandlers } from '@/utils/pob-share-fetch';
import { createPinnedItemStore } from '@/utils/pinned-items';
import { LiveSearchCoordinator } from '@/utils/live-search-coordinator';
import { TRADE_PAGE_MATCH_PATTERNS } from '@/utils/trade-realms';
import { registerMarketTranslationBackgroundHandlers } from '@/utils/market-translation-live';
import { createMarketLiveCache } from '@/utils/market-live-cache';
import { registerDataUpdateBackgroundHandlers } from '@/utils/data-update-background';
import { registerActionSidebarToggle } from '@/utils/action-sidebar-toggle';
import {
  createInstallOnboardingState,
  createUpdateOnboardingState,
  ONBOARDING_STORAGE_KEY,
  parseOnboardingState,
} from '@/utils/onboarding';
import { legacyThemeDefaultOnUpdate, THEME_STORAGE_KEY } from '@/utils/legacy-theme-default';
import { migrateToolboxSettings } from '@/utils/toolbox-settings';

let searchRecordModule: SearchRecordRuntime | undefined;
let searchRecordReady: Promise<SearchRecordOutcome> | undefined;
let bookmarkCoordinator: BookmarkCoordinator | undefined;
let bookmarkReady: Promise<SearchRecordOutcome> | undefined;
let marketAnalyticsCoordinator: SaleLedgerCoordinator | undefined;

export default defineBackground(() => {
  console.log('PoeXD-Extention background service worker initialized.', { id: browser.runtime.id });
  // v3.2.4：Service Worker 啟動時也執行一次冪等無損遷移（只補缺失欄位），涵蓋未觸發 onInstalled 的原地重載場景
  void migrateToolboxSettings(chrome.storage.local).catch((error: unknown) =>
    console.error('[Settings] 無損遷移失敗:', error),
  );
  // 在全新安裝或版本更新時寫入引導／改版提示狀態；需在 Service Worker 啟動時同步註冊才收得到事件
  browser.runtime.onInstalled.addListener(({ reason, previousVersion }) => {
    const version = browser.runtime.getManifest().version;
    // v3.2.4：無損增量遷移（只補缺失欄位，絕不整包覆蓋使用者設定）；install/update 都會執行
    void migrateToolboxSettings(chrome.storage.local).catch((error: unknown) =>
      console.error('[Settings] 無損遷移失敗:', error),
    );
    const initial = createInstallOnboardingState(reason, version);
    if (initial) {
      void browser.storage.local
        .set({ [ONBOARDING_STORAGE_KEY]: { ...initial } })
        .catch((error: unknown) => console.error('[Onboarding] 無法寫入初次安裝狀態:', error));
      return;
    }
    if (reason === 'update') {
      // 擴充升級時清掉舊版即時翻譯快取，避免過時快取覆蓋新版內建分片
      void createMarketLiveCache({ storage: browser.storage.local })
        .clearAll()
        .catch((error: unknown) =>
          console.error('[MarketTranslation] 無法清除舊版即時翻譯快取:', error),
        );
      // 預設主題改成 ledger 前就在用、且沒選過主題的使用者，維持原本的 modern-dark
      void browser.storage.local
        .get([THEME_STORAGE_KEY])
        .then((stored) => {
          const legacy = legacyThemeDefaultOnUpdate({
            reason,
            previousVersion,
            storedTheme: stored[THEME_STORAGE_KEY],
          });
          if (legacy) return browser.storage.local.set(legacy);
        })
        .catch((error: unknown) => console.error('[Theme] 無法保留舊版預設主題:', error));
      void browser.storage.local
        .get([ONBOARDING_STORAGE_KEY])
        .then((stored) => {
          const current = parseOnboardingState(stored[ONBOARDING_STORAGE_KEY]);
          const updated = createUpdateOnboardingState({
            reason,
            version,
            previousVersion,
            current,
          });
          if (!updated) return;
          return browser.storage.local.set({ [ONBOARDING_STORAGE_KEY]: { ...updated } });
        })
        .catch((error: unknown) => console.error('[Onboarding] 無法寫入改版更新狀態:', error));
      // 升級後嘗試補算先前尚未有售出時匯率的舊紀錄（如國際服超過 24 小時的紀錄）
      void marketAnalyticsCoordinator
        ?.backfillValuations()
        .catch((error: unknown) => console.error('[MarketAnalytics] Backfill failed:', error));
    }
  });
  searchRecordModule = createSearchRecordModule(
    createChromeSearchRecordStorage(chrome.storage.local),
  );
  bookmarkCoordinator = createBackgroundBookmarkCoordinator(
    searchRecordModule,
    createChromeBookmarkCoordinatorStorage(chrome.storage.local),
  );
  bookmarkReady = bookmarkCoordinator.initialize();
  searchRecordReady = bookmarkReady;
  void bookmarkReady.then((outcome) => {
    if (!outcome.ok) {
      console.error('[Search Records] Initialization failed:', outcome.error);
    }
  });
  const listTradeTabIds = async (): Promise<number[]> => {
    const tabs: Array<{ id?: number }> = await chrome.tabs.query({
      url: [...TRADE_PAGE_MATCH_PATTERNS],
    });
    return tabs.flatMap((tab) => (tab.id === undefined ? [] : [tab.id]));
  };
  const searchRecordBroadcastTransport = createTradeTabBroadcastTransport(
    'searchRecord:change',
    listTradeTabIds,
  );
  searchRecordModule.subscribe((change) => {
    void broadcastSearchRecordChange(change, searchRecordBroadcastTransport).catch(
      (error: unknown) => {
        console.error('[Search Records] Change broadcast failed:', error);
      },
    );
  });
  registerSearchRecordBackgroundHandlers({
    getModule: () => searchRecordModule!,
    getReady: () => searchRecordReady!,
  });
  const bookmarkBroadcastTransport = createTradeTabBroadcastTransport(
    'bookmark:change',
    listTradeTabIds,
  );
  bookmarkCoordinator.subscribe((change) => {
    void broadcastBookmarkChange(change, bookmarkBroadcastTransport).catch((error: unknown) => {
      console.error('[Bookmarks] Change broadcast failed:', error);
    });
  });
  registerBookmarkBackgroundHandlers({
    getCoordinator: () => bookmarkCoordinator!,
    getReady: () => bookmarkReady!,
  });
  const economyBroadcastTransport = createTradeTabBroadcastTransport(
    'economy:change',
    listTradeTabIds,
  );
  // 匯率服務與 Market Analytics 共用，同一份快取與廣播
  const economyService = createEconomyRateService();
  registerEconomyBackgroundHandlers({
    service: economyService,
    broadcastTransport: economyBroadcastTransport,
  });
  marketAnalyticsCoordinator = registerMarketAnalyticsBackground({
    economy: economyService,
    listTradeTabIds,
  });

  const liveSearchCoordinator = new LiveSearchCoordinator();
  extensionMessaging.onMessage('liveSearch:openPrimary', ({ data, sender }) =>
    liveSearchCoordinator.openPrimary(data, sender),
  );
  extensionMessaging.onMessage('liveSearch:focusPrimary', ({ data, sender }) =>
    liveSearchCoordinator.focusPrimary(data, sender),
  );
  extensionMessaging.onMessage('liveSearch:getPageRole', ({ data, sender }) =>
    liveSearchCoordinator.getPageRole(sender?.tab?.id, data?.gameVersion, sender),
  );
  extensionMessaging.onMessage('liveSearch:enqueueConnections', ({ data, sender }) =>
    liveSearchCoordinator.enqueueConnections(data, sender),
  );
  extensionMessaging.onMessage('liveSearch:consumePendingEnqueue', ({ data, sender }) =>
    liveSearchCoordinator.consumePendingEnqueue(sender?.tab?.id, data?.gameVersion, sender),
  );
  liveSearchCoordinator.setArrivalNotifier(async (tabId, signal) => {
    try {
      await extensionMessaging.sendMessage('liveSearch:notifyArrival', signal, tabId);
    } catch {
      // Presentation arrival feedback failure is non-fatal
    }
  });
  liveSearchCoordinator.setEnqueueForwarder((tabId, items, batchId) =>
    extensionMessaging.sendMessage(
      'liveSearch:receiveEnqueuedConnections',
      batchId ? { batchId, items } : { items },
      tabId,
    ),
  );
  registerMarketTranslationBackgroundHandlers();
  registerDataUpdateBackgroundHandlers();
  registerPobShareBackgroundHandlers({ messenger: extensionMessaging });
  registerActionSidebarToggle();
  const pinnedItemStore = createPinnedItemStore({
    get: (keys) => chrome.storage.local.get([...keys]),
    set: (values) => chrome.storage.local.set(values),
  });
  extensionMessaging.onMessage('pinnedItem:execute', ({ data }) => pinnedItemStore.execute(data));

  chrome.tabs.onRemoved.addListener((tabId: number) => {
    void liveSearchCoordinator.handleTabRemoved(tabId);
  });

  chrome.tabs.onUpdated.addListener((tabId: number, changeInfo: any, tab: any) => {
    void liveSearchCoordinator.handleTabUpdated(tabId, changeInfo, tab);
  });

  // Unified Single-Engine Trilingual Dictionary cache (prefer compact <=3MB runtime dict, fallback to full dict)
  // Registered strictly via typed extensionMessaging (no raw runtime message listeners).
  let cachedTrilingualDict: any = null;
  const loadLocalTrilingualDict = async () => {
    if (cachedTrilingualDict) return cachedTrilingualDict;
    for (const rel of ['data/poe2_runtime_i18n.json', 'data/poe2_trilingual_dict.json']) {
      try {
        const resp = await fetch(chrome.runtime.getURL(rel));
        if (resp.ok) {
          cachedTrilingualDict = await resp.json();
          return cachedTrilingualDict;
        }
      } catch {
        // try next candidate
      }
    }
    throw new Error('Missing local trilingual dictionary in extension/dist/data/');
  };

  extensionMessaging.onMessage('poe2AllInOne:getTrilingualDict', async () => {
    try {
      const dict = await loadLocalTrilingualDict();
      return { ok: true, dict };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  });

  extensionMessaging.onMessage('poe2AllInOne:getTrilingualDictMeta', async () => {
    try {
      const dict = await loadLocalTrilingualDict();
      return {
        ok: true,
        meta: {
          schema_version: dict.schema_version,
          game_version: dict.game_version,
          buildid: dict.buildid,
          generated_at: dict.generated_at,
          runtime_compact: Boolean(dict.runtime_compact),
        },
      };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  });
});

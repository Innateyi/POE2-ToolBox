// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { publishedLines } from './helpers/game-data-fixtures';
import {
  startMarketTranslationRuntime,
  type MarketTranslationRuntimeDeps,
} from '@/utils/market-translation-runtime';
import {
  createMarketLiveCache,
  type MarketLiveCacheStorage,
  type MarketLiveRefreshCommit,
} from '@/utils/market-live-cache';
import { readMarketDropdownLocale } from '@/utils/market-translation';
import { requestResultTranslation } from '@/utils/market-result-translation-request';
import {
  MARKET_MESSAGE_SOURCE,
  createRequestMessage,
  type MarketTranslationMessage,
} from '@/utils/market-translation-protocol';
import {
  getTradeToastUiDictionary,
  setTradeToastUiDictionary,
} from '@/utils/trade-toast-translation';

const MOD_LINES = publishedLines(
  {
    'zh-TW': {
      '1': [['{0:d}% increased Spirit', '增加 {0:d}% 精魂']],
    },
  },
  '0.5.5.8',
);

const UI_ASSET = {
  schemaVersion: 1,
  locale: 'zh-TW',
  source: 'https://webtw.poecdn.com/js/translate.zh_TW.js',
  strings: {
    'Search Listed Items': '搜尋道具',
    'Item no longer available': '物品不存在',
  },
};

const STATS_ASSET = {
  schemaVersion: 1,
  locale: 'zh-TW',
  labels: { explicit: '隨機屬性' },
  stats: { 'explicit.stat_1': '增加#%精魂' },
  options: {},
};

const BASE_ASSETS: Record<string, unknown> = {
  'json/locales/zh-TW/trade-ui.json': UI_ASSET,
  'json/poe2/locales/zh-TW/trade-stats.json': STATS_ASSET,
  'json/poe2/locales/en/trade-stats.json': {
    schemaVersion: 1,
    locale: 'en',
    labels: {},
    stats: { 'explicit.stat_1': '#% increased Spirit' },
    options: {},
  },
  'json/poe2/locales/en/mod-lines.json': MOD_LINES.en,
  'json/poe2/locales/zh-TW/mod-lines.json': MOD_LINES['zh-TW'],
  'json/poe2/locales/en/items.json': { items: ['Gold Ring'] },
  'json/poe2/locales/zh-TW/items.json': { items: ['金光戒指'] },
};

const flushAsync = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
};

function resetDocument(doc: Document): void {
  doc.body.innerHTML = '';
  doc.head.innerHTML = '';
  delete doc.documentElement.dataset.poexdMarketDropdownLocale;
}

function createHarness(
  options: {
    storageInitial?: Record<string, unknown>;
    assets?: Record<string, unknown>;
    deps?: Partial<MarketTranslationRuntimeDeps>;
    nowMs?: number;
  } = {},
) {
  const nowMs = options.nowMs ?? 10_000_000;
  const doc = document;
  resetDocument(doc);
  const store: Record<string, unknown> = {
    marketTranslation: true,
    displayLocale: 'zh-TW',
    ...options.storageInitial,
  };
  const assets = options.assets ?? BASE_ASSETS;
  const posted: MarketTranslationMessage[] = [];
  let messageHandler: ((data: unknown) => void) | null = null;
  const unsubscribeMessages = vi.fn(() => {
    messageHandler = null;
  });
  const storageListeners = new Set<
    (changes: Readonly<Record<string, { newValue?: unknown }>>) => void
  >();
  const unsubscribeStorageSpies: Array<ReturnType<typeof vi.fn>> = [];
  const idleTasks: Array<{
    run: () => void;
    cancel: ReturnType<typeof vi.fn>;
    cancelled: boolean;
  }> = [];

  const readStorage = vi.fn(async (keys: readonly string[]) =>
    Object.fromEntries(keys.filter((key) => key in store).map((key) => [key, store[key]])),
  );
  const cacheStorage: MarketLiveCacheStorage = {
    get: (keys) => readStorage(keys),
    set: async (items) => {
      Object.assign(store, items);
    },
    remove: async (keys) => {
      for (const k of keys) delete store[k];
    },
  };
  const cache = createMarketLiveCache({ storage: cacheStorage, now: () => nowMs });

  const loadJson = vi.fn(async (path: string) => {
    if (!(path in assets)) throw new Error(`404 ${path}`);
    return assets[path];
  });
  const requestLiveRefresh = vi.fn(async () => undefined);

  const deps: MarketTranslationRuntimeDeps = {
    doc,
    hostname: 'www.pathofexile.com',
    pathname: '/trade2/search/poe2/Standard',
    browserLocale: 'en-US',
    readStorage,
    subscribeStorage: (handler) => {
      storageListeners.add(handler);
      const unsub = vi.fn(() => {
        storageListeners.delete(handler);
      });
      unsubscribeStorageSpies.push(unsub);
      return unsub;
    },
    loadJson,
    post: (message) => posted.push(message),
    subscribe: (handler) => {
      messageHandler = handler;
      return unsubscribeMessages;
    },
    requestLiveRefresh,
    scheduleIdle: (task) => {
      const entry = {
        run: task,
        cancelled: false,
        cancel: vi.fn(() => {
          entry.cancelled = true;
        }),
      };
      idleTasks.push(entry);
      return entry.cancel;
    },
    now: () => nowMs,
    ...options.deps,
  };

  return {
    doc,
    store,
    cache,
    deps,
    posted,
    readStorage,
    loadJson,
    requestLiveRefresh,
    unsubscribeMessages,
    unsubscribeStorageSpies,
    idleTasks,
    receive: (data: unknown) => messageHandler?.(data),
    seedCache: (
      version: 'poe1' | 'poe2',
      locale: 'zh-TW' | 'zh-CN',
      commit: MarketLiveRefreshCommit,
    ) => cache.writeRefresh(version, locale, commit),
    emitStorageChange: (changes: Record<string, unknown>) => {
      const payload: Record<string, { newValue?: unknown }> = {};
      for (const [key, value] of Object.entries(changes)) {
        store[key] = value;
        payload[key] = { newValue: value };
      }
      for (const listener of Array.from(storageListeners)) listener(payload);
    },
    runIdle: async () => {
      for (const task of idleTasks.splice(0)) {
        if (!task.cancelled) task.run();
      }
      await flushAsync();
    },
  };
}

function createResultRow(doc: Document, statId: string, text: string): HTMLElement {
  const row = doc.createElement('div');
  row.className = 'row';
  const mod = doc.createElement('div');
  mod.className = 'item-mod';
  const span = doc.createElement('span');
  span.className = 'lc';
  span.dataset.field = `stat.${statId}`;
  span.textContent = text;
  mod.appendChild(span);
  row.appendChild(mod);
  return row;
}

describe('startMarketTranslationRuntime', () => {
  afterEach(() => {
    resetDocument(document);
    setTradeToastUiDictionary(undefined);
    vi.restoreAllMocks();
  });

  it('先送出早期 ui 再送出完整 payload，期間與完成後皆可重播 MAIN world request', async () => {
    let releaseStats: (value: unknown) => void = () => {};
    const h = createHarness({
      deps: {
        loadJson: vi.fn((path: string) => {
          if (path === 'json/poe2/locales/zh-TW/trade-stats.json') {
            return new Promise((resolve) => {
              releaseStats = resolve;
            });
          }
          if (!(path in BASE_ASSETS)) return Promise.reject(new Error(`404 ${path}`));
          return Promise.resolve(BASE_ASSETS[path]);
        }),
      },
    });

    const started = startMarketTranslationRuntime(h.deps);
    await vi.waitFor(() => expect(h.posted).toHaveLength(1));
    expect(h.posted[0]).toEqual({
      source: MARKET_MESSAGE_SOURCE,
      type: 'ui',
      locale: 'zh-TW',
      ui: UI_ASSET.strings,
    });

    h.receive(createRequestMessage());
    expect(h.posted).toHaveLength(2);
    expect(h.posted[1]).toEqual(h.posted[0]);

    releaseStats(STATS_ASSET);
    const stop = await started;
    expect(h.posted).toHaveLength(3);
    expect(h.posted[2]).toMatchObject({
      source: MARKET_MESSAGE_SOURCE,
      type: 'payload',
      payload: {
        locale: 'zh-TW',
        ui: UI_ASSET.strings,
        bilingual: true,
        data: { stats: { stats: { 'explicit.stat_1': '增加#%精魂' } } },
      },
    });

    h.receive(createRequestMessage());
    expect(h.posted).toHaveLength(4);
    expect(h.posted[3]).toEqual(h.posted[2]);
    // 忽略非 request 訊息
    h.receive({ source: MARKET_MESSAGE_SOURCE, type: 'disabled' });
    h.receive({ type: 'request' });
    expect(h.posted).toHaveLength(4);

    stop();
  });

  it('停用、非國際服或資料載入／storage 失敗時立即送出 disabled 且不排程結果列翻譯', async () => {
    // 1) 明確停用
    const disabled = createHarness({ storageInitial: { marketTranslation: false } });
    const stop1 = await startMarketTranslationRuntime(disabled.deps);
    expect(disabled.loadJson).not.toHaveBeenCalled();
    expect(disabled.posted).toEqual([{ source: MARKET_MESSAGE_SOURCE, type: 'disabled' }]);
    expect(disabled.idleTasks).toHaveLength(0);
    stop1();

    // 2) 非國際服網域
    const twHost = createHarness({ deps: { hostname: 'pathofexile.tw' } });
    const stop2 = await startMarketTranslationRuntime(twHost.deps);
    expect(twHost.loadJson).not.toHaveBeenCalled();
    expect(twHost.posted).toEqual([{ source: MARKET_MESSAGE_SOURCE, type: 'disabled' }]);
    stop2();

    // 3) UI 字典載入失敗與 storage 讀取失敗皆立即送 disabled
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const failedUi = createHarness({
      deps: {
        loadJson: vi.fn(async () => {
          throw new Error('404');
        }),
      },
    });
    const stop3 = await startMarketTranslationRuntime(failedUi.deps);
    expect(failedUi.posted).toEqual([{ source: MARKET_MESSAGE_SOURCE, type: 'disabled' }]);
    stop3();

    const failedStorage = createHarness({
      deps: {
        readStorage: vi.fn(async () => {
          throw new Error('context invalidated');
        }),
      },
    });
    const stop4 = await startMarketTranslationRuntime(failedStorage.deps);
    expect(failedStorage.posted).toEqual([{ source: MARKET_MESSAGE_SOURCE, type: 'disabled' }]);
    expect(warn).toHaveBeenCalledTimes(2);
    stop4();
  });

  it('準備好前收到的 request 不重複送，完成後重播；auto 語系依 browserLocale 解析且 PoE1 載入 poe1 分片', async () => {
    let releaseStorage: (value: Record<string, unknown>) => void = () => {};
    const pending = createHarness({
      deps: {
        readStorage: vi.fn(
          () =>
            new Promise<Record<string, unknown>>((resolve) => {
              releaseStorage = resolve;
            }),
        ),
      },
    });
    const started = startMarketTranslationRuntime(pending.deps);
    pending.receive(createRequestMessage());
    expect(pending.posted).toEqual([]);
    releaseStorage({ marketTranslation: false });
    const stopPending = await started;
    expect(pending.posted).toHaveLength(1);
    pending.receive(createRequestMessage());
    expect(pending.posted).toHaveLength(2);
    expect(pending.posted[1]).toEqual({ source: MARKET_MESSAGE_SOURCE, type: 'disabled' });
    stopPending();

    const cn = createHarness({
      storageInitial: { marketTranslation: true, displayLocale: 'auto' },
      deps: {
        pathname: '/trade/search/Standard',
        browserLocale: 'zh-CN',
        loadJson: vi.fn(async (path: string) => {
          if (path === 'json/locales/zh-CN/trade-ui.json') {
            return { ...UI_ASSET, locale: 'zh-CN' };
          }
          throw new Error(`404 ${path}`);
        }),
      },
    });
    const stopCn = await startMarketTranslationRuntime(cn.deps);
    expect(cn.deps.loadJson).toHaveBeenCalledWith('json/locales/zh-CN/trade-ui.json');
    expect(cn.deps.loadJson).toHaveBeenCalledWith('json/poe1/locales/zh-CN/trade-stats.json');
    expect(cn.posted.at(-1)).toMatchObject({ type: 'payload', payload: { locale: 'zh-CN' } });
    stopCn();
  });

  it('非雙語下拉模式標記 <html data-poexd-market-dropdown-locale>，雙語模式不標記', async () => {
    const nonBilingual = createHarness({
      storageInitial: { marketTranslationBilingual: false },
    });
    const stop1 = await startMarketTranslationRuntime(nonBilingual.deps);
    expect(readMarketDropdownLocale(nonBilingual.doc)).toBe('zh-TW');
    expect(nonBilingual.posted.at(-1)).toMatchObject({
      type: 'payload',
      payload: { bilingual: false },
    });
    stop1();

    const bilingual = createHarness({
      storageInitial: { marketTranslationBilingual: true },
    });
    const stop2 = await startMarketTranslationRuntime(bilingual.deps);
    expect(readMarketDropdownLocale(bilingual.doc)).toBeNull();
    stop2();
  });

  it('在 payload 送出後即設定官方 toast 字典並監聽 .toast-container（無需等待閒置結果列啟動）', async () => {
    const h = createHarness({
      storageInitial: { marketTranslationBilingual: false },
    });
    const toastContainer = h.doc.createElement('div');
    toastContainer.className = 'toast-container';
    const toast = h.doc.createElement('div');
    toast.textContent = 'Item no longer available';
    toastContainer.appendChild(toast);
    h.doc.body.appendChild(toastContainer);

    const stop = await startMarketTranslationRuntime(h.deps);
    expect(getTradeToastUiDictionary()).toEqual(UI_ASSET.strings);
    expect(toast.textContent).toBe('物品不存在');

    stop();
    expect(getTradeToastUiDictionary()).toBeUndefined();
  });

  it('快取新鮮時合併即時譯文並省略背景刷新，且啟動時不讀英文快取；過期或舊格式則觸發背景刷新', async () => {
    const nowMs = 10_000_000;
    // 1) 新鮮快取：合併、不刷新、啟動不讀英文槽位；舊版留下的介面字典槽位不再併入
    const fresh = createHarness({ nowMs });
    await fresh.seedCache('poe2', 'zh-TW', {
      data: {
        stats: {
          labels: {},
          stats: { 'explicit.stat_new': '新 3.30 詞綴' },
          options: {},
        },
        enStats: { 'explicit.stat_new': 'New 3.30 stat' },
      },
    });
    fresh.store['poexd_market_live_ui_zh-TW'] = {
      schemaVersion: 1,
      locale: 'zh-TW',
      updatedAt: nowMs - 1000,
      strings: { 'New UI Key': '舊版即時介面譯文' },
    };
    fresh.readStorage.mockClear();

    const stopFresh = await startMarketTranslationRuntime(fresh.deps);
    expect(fresh.requestLiveRefresh).not.toHaveBeenCalled();
    expect(fresh.posted.at(-1)).toMatchObject({
      type: 'payload',
      payload: {
        ui: UI_ASSET.strings,
        data: {
          stats: {
            stats: {
              'explicit.stat_1': '增加#%精魂',
              'explicit.stat_new': '新 3.30 詞綴',
            },
          },
        },
      },
    });
    const freshPayload = fresh.posted.at(-1);
    expect(freshPayload?.type === 'payload' && freshPayload.payload.ui).toEqual(UI_ASSET.strings);
    const startupKeys = fresh.readStorage.mock.calls.flatMap(([keys]) => keys);
    expect(startupKeys).not.toContain('poexd_market_live_ui_zh-TW');
    expect(startupKeys).not.toContain('poexd_market_live_en_poe2_zh-TW');
    stopFresh();

    // 2) 無快取（過期）：觸發背景刷新
    const stale = createHarness({ nowMs });
    const stopStale = await startMarketTranslationRuntime(stale.deps);
    expect(stale.requestLiveRefresh).toHaveBeenCalledWith({ version: 'poe2', locale: 'zh-TW' });
    stopStale();

    // 3) 舊格式合併快取（即使未過期）：觸發背景拆分，閒置啟動時仍可讀取舊格式英文資料
    const legacy = createHarness({
      nowMs,
      storageInitial: {
        'poexd_market_live_data_poe2_zh-TW': {
          schemaVersion: 1,
          version: 'poe2',
          locale: 'zh-TW',
          updatedAt: nowMs - 1000,
          stats: {
            labels: {},
            stats: { 'explicit.stat_legacy': '舊格式詞綴' },
            options: {},
          },
          enStats: { 'explicit.stat_legacy': 'Legacy stat line' },
        },
      },
    });
    const legacyRow = createResultRow(legacy.doc, 'explicit.stat_legacy', 'Legacy stat line');
    legacy.doc.body.appendChild(legacyRow);

    const stopLegacy = await startMarketTranslationRuntime(legacy.deps);
    expect(legacy.requestLiveRefresh).toHaveBeenCalledWith({ version: 'poe2', locale: 'zh-TW' });
    await legacy.runIdle();
    expect(legacyRow.querySelector('.lc')?.textContent).toBe('舊格式詞綴');
    stopLegacy();
  });

  it('閒置時才讀取英文快取並啟動結果列翻譯、掛載額外 shadow-root 卡片，並即時響應結果中英並列切換', async () => {
    const nowMs = 10_000_000;
    const h = createHarness({ nowMs });
    await h.seedCache('poe2', 'zh-TW', {
      data: {
        stats: {
          labels: {},
          stats: { 'explicit.stat_330': '新 3.30 詞綴' },
          options: {},
        },
        enStats: { 'explicit.stat_330': 'New 3.30 stat' },
      },
    });

    const mainRow = createResultRow(h.doc, 'explicit.stat_330', 'New 3.30 stat');
    h.doc.body.appendChild(mainRow);

    // 模擬釘選物品在 shadow root 內，於結果列翻譯啟動前就先請求翻譯
    const host = h.doc.createElement('div');
    const shadow = host.attachShadow({ mode: 'open' });
    const pinnedCard = h.doc.createElement('div');
    const pinnedRow = createResultRow(h.doc, 'explicit.stat_1', '25% increased Spirit');
    pinnedCard.appendChild(pinnedRow);
    shadow.appendChild(pinnedCard);
    h.doc.body.appendChild(host);

    h.readStorage.mockClear();
    const stop = await startMarketTranslationRuntime(h.deps);
    requestResultTranslation(pinnedCard);

    // 閒置回呼執行前：未讀英文槽位、結果列尚未翻譯
    expect(h.readStorage.mock.calls.flatMap(([keys]) => keys)).not.toContain(
      'poexd_market_live_en_poe2_zh-TW',
    );
    expect(mainRow.querySelector('.lc')?.textContent).toBe('New 3.30 stat');
    expect(pinnedRow.querySelector('.lc')?.textContent).toBe('25% increased Spirit');

    // 觸發閒置啟動
    await h.runIdle();

    expect(h.readStorage.mock.calls.flatMap(([keys]) => keys)).toContain(
      'poexd_market_live_en_poe2_zh-TW',
    );
    expect(pinnedRow.querySelector('.lc')?.textContent).toBe('增加 25% 精魂');
    expect(mainRow.querySelector('.lc')?.textContent).toBe('新 3.30 詞綴');
    expect(mainRow.querySelector('.poexd-result-mod-en')).toBeNull();
    expect(pinnedRow.querySelector('.poexd-result-mod-en')).toBeNull();

    // 即時切換 marketTranslationResultBilingual：主頁與額外卡片立刻增刪英文副標
    h.emitStorageChange({ marketTranslationResultBilingual: true });
    expect(mainRow.querySelector('.poexd-result-mod-en')?.textContent).toBe('New 3.30 stat');
    expect(pinnedRow.querySelector('.poexd-result-mod-en')?.textContent).toBe(
      '25% increased Spirit',
    );

    h.emitStorageChange({ marketTranslationResultBilingual: false });
    expect(mainRow.querySelector('.poexd-result-mod-en')).toBeNull();
    expect(pinnedRow.querySelector('.poexd-result-mod-en')).toBeNull();

    stop();
  });

  it('stop() 完整清除訊息監聽、toast／結果列觀察器、額外根請求監聽與 storage 訂閱（含閒置前提前停止）', async () => {
    // 1) 閒置前呼叫 stop()：取消排程且即使回呼被觸發也不啟動結果列翻譯
    const early = createHarness();
    const earlyRow = createResultRow(early.doc, 'explicit.stat_1', '20% increased Spirit');
    early.doc.body.appendChild(earlyRow);
    const stopEarly = await startMarketTranslationRuntime(early.deps);
    const scheduledTask = early.idleTasks[0];
    stopEarly();
    expect(scheduledTask.cancel).toHaveBeenCalledTimes(1);
    scheduledTask.run();
    await flushAsync();
    expect(earlyRow.querySelector('.lc')?.textContent).toBe('20% increased Spirit');
    expect(early.unsubscribeMessages).toHaveBeenCalledTimes(1);

    // 2) 閒置啟動後呼叫 stop()：所有監聽器與觀察器全部解除
    const h = createHarness({ storageInitial: { marketTranslationBilingual: false } });
    const toastContainer = h.doc.createElement('div');
    toastContainer.className = 'toast-container';
    h.doc.body.appendChild(toastContainer);

    const stop = await startMarketTranslationRuntime(h.deps);
    await h.runIdle();
    const postedBeforeStop = h.posted.length;

    stop();

    expect(h.unsubscribeMessages).toHaveBeenCalledTimes(1);
    expect(h.unsubscribeStorageSpies.length).toBeGreaterThan(0);
    h.unsubscribeStorageSpies.forEach((spy) => expect(spy).toHaveBeenCalledTimes(1));

    // MAIN world request 不再回覆
    h.receive(createRequestMessage());
    expect(h.posted).toHaveLength(postedBeforeStop);

    // 新加入的官方 toast 不再翻譯
    const lateToast = h.doc.createElement('div');
    lateToast.textContent = 'Item no longer available';
    toastContainer.appendChild(lateToast);
    await flushAsync();
    expect(lateToast.textContent).toBe('Item no longer available');

    // 新加入的結果列與額外卡片不再翻譯
    const lateRow = createResultRow(h.doc, 'explicit.stat_1', '30% increased Spirit');
    h.doc.body.appendChild(lateRow);
    const lateCard = h.doc.createElement('div');
    const lateCardRow = createResultRow(h.doc, 'explicit.stat_1', '40% increased Spirit');
    lateCard.appendChild(lateCardRow);
    h.doc.body.appendChild(lateCard);
    requestResultTranslation(lateCard);
    await flushAsync();
    expect(lateRow.querySelector('.lc')?.textContent).toBe('30% increased Spirit');
    expect(lateCardRow.querySelector('.lc')?.textContent).toBe('40% increased Spirit');

    // storage 變更不再影響已停止的執行期
    h.emitStorageChange({ marketTranslationResultBilingual: true });
    expect(h.doc.querySelector('.poexd-result-mod-en')).toBeNull();
  });
});

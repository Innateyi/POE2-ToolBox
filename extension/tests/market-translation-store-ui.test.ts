// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { localizeTradeStoreUi, startMarketTranslationPage } from '@/utils/market-translation-page';
import {
  MARKET_MESSAGE_SOURCE,
  type MarketTranslationPayload,
} from '@/utils/market-translation-protocol';

/**
 * 新版頁框（pathofexile2.com 的 `#app`）：`static_` 由巢狀 AppWrapper provide，
 * app 層 `provides` 沒有 `static_`，只有深層 Trade 主元件的 proxy 讀得到。
 */
function mountNewFrameApp(host: Element, state: Record<string, unknown>) {
  const tradeRoot = { proxy: { static_: state }, subTree: null };
  const wrapper = {
    proxy: {},
    subTree: { children: [{ suspense: { activeBranch: { component: tradeRoot } } }] },
  };
  const appShell = { proxy: {}, subTree: { component: wrapper } };
  (host as any).__vue_app__ = {
    _context: { provides: { store: {} } },
    _container: { _vnode: { component: appShell } },
  };
}

const originalWindowFetch = window.fetch;

afterEach(() => {
  vi.restoreAllMocks();
  window.fetch = originalWindowFetch;
  delete (window as any).localeContext;
  document.body.innerHTML = '';
});

describe('localizeTradeStoreUi', () => {
  it('原地回填 provides.static_ 中已求值的英文靜態選項，保留物件參考且冪等', () => {
    const defaultLayout = { text: 'Controls at Bottom (Default)', value: null };
    const state = {
      account: {
        status: [{ id: 'league', text: 'Show my Status (Default)' }],
        languages: [{ id: '', text: 'Last Client Language (Default)' }],
        statusRetrieving: 'Fetching...',
      },
      exchangeStatus: [{ id: 'online', text: 'Online Only' }],
      searchBarLayouts: [defaultLayout],
      socketVariants: [{ text: 'Default', value: 1 }],
      notifications: [{ file: 'audio/trade/pulse.mp3', name: 'Pulse' }],
      notificationVolumes: [
        { text: 'Muted', value: 0 },
        { text: '10%', value: 10 },
      ],
      statGroups: [{ type: 'and', title: 'And', tip: 'Match all' }],
    };
    const host = document.createElement('div');
    host.setAttribute('data-v-app', '');
    (host as any).__vue_app__ = { _context: { provides: { static_: state } } };
    document.body.appendChild(host);

    const strings = {
      'Show my Status (Default)': '顯示我的上線狀態（預設）',
      'Last Client Language (Default)': '上次登入語言（預設）',
      'Fetching...': '讀取中...',
      'Online Only': '只顯示線上',
      'Controls at Bottom (Default)': '底部控制 (預設)',
      Default: '預設',
      Pulse: '脈搏',
      Muted: '靜音',
      And: '且',
      'Match all': '符合全部',
    };

    expect(localizeTradeStoreUi(document, strings)).toBe(10);
    expect(state.searchBarLayouts[0]).toBe(defaultLayout);
    expect(defaultLayout.text).toBe('底部控制 (預設)');
    expect(state.socketVariants[0].text).toBe('預設');
    expect(state.notifications[0].name).toBe('脈搏');
    expect(state.notificationVolumes[0].text).toBe('靜音');
    expect(state.notificationVolumes[1].text).toBe('10%');
    expect(state.account.status[0].text).toBe('顯示我的上線狀態（預設）');
    expect(state.account.languages[0].text).toBe('上次登入語言（預設）');
    expect(state.account.statusRetrieving).toBe('讀取中...');
    expect(state.exchangeStatus[0].text).toBe('只顯示線上');
    expect(state.statGroups[0]).toEqual({ type: 'and', title: '且', tip: '符合全部' });

    // 第二次執行為冪等，不再重複修改
    expect(localizeTradeStoreUi(document, strings)).toBe(0);
  });

  it('新版頁框 app 層沒有 static_ 時，回填深層 Trade 主元件 proxy 上的 static_', () => {
    const state = {
      exchangeStatus: [{ id: 'online', text: 'Online Only' }],
      statGroups: [{ type: 'and', title: 'And' }],
    };
    const host = document.createElement('div');
    host.id = 'app';
    host.setAttribute('data-v-app', '');
    mountNewFrameApp(host, state);
    document.body.appendChild(host);

    expect(localizeTradeStoreUi(document, { 'Online Only': '只顯示線上', And: '和' })).toBe(2);
    expect(state.exchangeStatus[0].text).toBe('只顯示線上');
    expect(state.statGroups[0].title).toBe('和');
  });

  it('元件樹裡沒有 static_ 時不更新任何欄位', () => {
    const host = document.createElement('div');
    host.setAttribute('data-v-app', '');
    (host as any).__vue_app__ = {
      _context: { provides: {} },
      _container: { _vnode: { component: { proxy: {}, subTree: null } } },
    };
    document.body.appendChild(host);

    expect(localizeTradeStoreUi(document, { 'Online Only': '只顯示線上' })).toBe(0);
  });
});

describe('startMarketTranslationPage：新版頁框', () => {
  const payload: MarketTranslationPayload = {
    locale: 'zh-TW',
    ui: { 'Online Only': '只顯示線上' },
    bilingual: true,
  };
  const post = (data: unknown) =>
    window.dispatchEvent(new MessageEvent('message', { data, source: window }));

  it('#app 在字典送達後才掛載時，掛上 data-v-app 即回填深層 static_ 並停止監聽掛載', async () => {
    (window as any).fetch = vi.fn(async () => new Response('{}'));
    vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const observe = vi.spyOn(MutationObserver.prototype, 'observe');
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
    const state = { exchangeStatus: [{ id: 'online', text: 'Online Only' }] };
    const host = document.createElement('div');
    host.id = 'app';
    document.body.appendChild(host);

    const stop = startMarketTranslationPage(window, { timeoutMs: 1500 });
    try {
      post({ source: MARKET_MESSAGE_SOURCE, type: 'payload', payload });
      expect(state.exchangeStatus[0].text).toBe('Online Only');
      const mountObserverCalls = observe.mock.calls.filter(([, options]) =>
        options?.attributeFilter?.includes('data-v-app'),
      );
      expect(mountObserverCalls).toHaveLength(1);
      const disconnectsBeforeMount = disconnect.mock.calls.length;

      mountNewFrameApp(host, state);
      host.setAttribute('data-v-app', '');
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(state.exchangeStatus[0].text).toBe('只顯示線上');
      expect(disconnect.mock.calls.length).toBeGreaterThan(disconnectsBeforeMount);
    } finally {
      stop();
    }
  });
});

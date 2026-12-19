// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MainWorldBridge } from '@/entrypoints/main-world/bridge-bootstrap';
import {
  getTradeRootComponent,
  initPoeRuntimeReader,
  resetLiveTradeDataSentForTests,
  resolveTradeRootLoaded,
  sendLiveTradeData,
} from '@/entrypoints/main-world/poe-runtime-reader';
import { parsePoeLiveTradeData, serializePoeLiveTradeData } from '@/utils/event-contracts';
import { resetTradeRequestIdleForTests } from '@/entrypoints/main-world/trade-request-idle';
import {
  getUsableLiveTradeData,
  resetTradeLabelsForTests,
  setLiveTradeData,
} from '@/utils/trade-label-resolver';

const readJson = (path: string): any =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

// 國際服 PoE 1（市集漢化關閉）的頁面資料，見 live-trade-data.test.ts
const enFilters = readJson('./fixtures/live-trade-data/poe1-en-property-filters.json');
const enStats = readJson('./fixtures/live-trade-data/poe1-en-known-stats.json');
const bundledEn = readJson('../public/json/poe1/locales/en/trade-filters.json');

interface DispatchedEvent {
  type: string;
  payload?: string;
}

function createBridge() {
  const events: DispatchedEvent[] = [];
  const listeners = new Map<string, () => void>();
  const bridge = {
    dispatchEvent: (type: string, payload?: string) => events.push({ type, payload }),
    addListener: (type: string, callback: () => void) => {
      listeners.set(type, callback);
      return () => listeners.delete(type);
    },
  } as unknown as MainWorldBridge;
  return { bridge, events, listeners };
}

/** 模擬官方 poe-next 頁面：靜態資料掛在 `#trade.__vue_app__._context.provides.static_` */
function mountPoeNextTrade(staticData: Record<string, unknown>) {
  const tradeEl = document.createElement('div');
  tradeEl.id = 'trade';
  (tradeEl as any).__vue_app__ = {
    _context: { provides: { static_: staticData } },
  };
  document.body.appendChild(tradeEl);
  return tradeEl;
}

/**
 * 模擬新版頁框（pathofexile2.com）：Vue app 掛在 `body > #app`，app 層沒有 `static_`；
 * Trade 主元件在 App > ErrorBoundary > RouterView > AppWrapper 底下約第 10 層 vnode，從 proxy 讀到 inject 的 `static_`。
 */
function mountNextFrameTrade(staticData: Record<string, unknown>) {
  const tradeRoot = {
    proxy: {
      static_: staticData,
      save: () => {},
      updateUrl: () => {},
      setPropertyFilterGroupDisabled: () => {},
      loaded: true,
    },
  };
  let node: Record<string, unknown> = { component: tradeRoot };
  for (let depth = 0; depth < 8; depth++) node = { children: [node] };
  const app = document.createElement('div');
  app.id = 'app';
  app.innerHTML = '<main class="trade__main"></main>';
  (app as any).__vue_app__ = {
    _context: { provides: {} },
    _container: { _vnode: { component: { proxy: {}, subTree: node } } },
  };
  document.body.appendChild(app);
  return tradeRoot.proxy;
}

const liveEvents = (events: DispatchedEvent[]) =>
  events.filter((event) => event.type === 'poexd-live-trade-data');

describe('parsePoeLiveTradeData', () => {
  const wire = serializePoeLiveTradeData({ propertyFilters: enFilters, knownStats: enStats });

  it('解碼頁面原始資料並走完整驗證', () => {
    const payload = parsePoeLiveTradeData(wire);
    expect(payload?.filters?.groups).toEqual(bundledEn.groups);
    expect(payload?.statLabels?.pseudoStats).toMatchObject(
      Object.fromEntries(
        Object.keys(payload!.statLabels!.pseudoStats).map((id) => [id, bundledEn.pseudoStats[id]]),
      ),
    );
  });

  it('只有一部分有效時，另一部分為 null', () => {
    const payload = parsePoeLiveTradeData(
      serializePoeLiveTradeData({ propertyFilters: { forged: true }, knownStats: enStats }),
    );
    expect(payload?.filters).toBeNull();
    expect(payload?.statLabels).not.toBeNull();
  });

  it('由分組的 knownStats 推導 id → stat 對照，取代另外序列化一份 knownStatsFlat', () => {
    const groups = [
      {
        id: 'pseudo',
        label: 'Pseudo',
        entries: [{ id: 'pseudo.a', text: 'A', type: 'pseudo' }],
      },
      {
        id: 'explicit',
        label: 'Explicit',
        entries: [
          { id: 'explicit.x', text: 'Area contains X', type: 'explicit' },
          { id: 'explicit.y', text: 'Y', type: 'explicit', option: { options: [] } },
          // 官方 knownStatsFlat 對重複 id 採後出現的寫法
          { id: 'explicit.x', text: 'Your Maps contain X', type: 'explicit' },
        ],
      },
    ];
    const payload = parsePoeLiveTradeData(
      serializePoeLiveTradeData({ propertyFilters: null, knownStats: groups }),
    );
    expect(payload?.knownStats).toEqual({
      'pseudo.a': { id: 'pseudo.a', text: 'A', type: 'pseudo' },
      'explicit.x': { id: 'explicit.x', text: 'Your Maps contain X', type: 'explicit' },
      'explicit.y': { id: 'explicit.y', text: 'Y', type: 'explicit' },
    });
  });

  it('knownStats 條目形狀不符時，推導的對照為 null', () => {
    const groups = [
      { id: 'pseudo', label: 'Pseudo', entries: [{ id: 'pseudo.a', text: 'A', type: 7 }] },
    ];
    const payload = parsePoeLiveTradeData(
      serializePoeLiveTradeData({ propertyFilters: enFilters, knownStats: groups }),
    );
    expect(payload?.knownStats).toBeNull();
    expect(payload?.filters).not.toBeNull();
  });

  it.each([
    ['不是字串', { propertyFilters: enFilters }],
    ['不是 JSON', 'not-json'],
    ['是陣列', JSON.stringify([enFilters])],
    ['兩部分都無效', serializePoeLiveTradeData({ propertyFilters: 1, knownStats: 'x' })],
  ])('%s時回傳 undefined', (_label, detail) => {
    expect(parsePoeLiveTradeData(detail)).toBeUndefined();
  });
});

describe('sendLiveTradeData（MAIN world）', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    resetLiveTradeDataSentForTests();
  });

  it('從 poe-next provides.static_ 送出 propertyFilters 與 knownStats，同一份不重送', () => {
    const staticData = { propertyFilters: enFilters, knownStats: enStats };
    mountPoeNextTrade(staticData);
    const { bridge, events } = createBridge();

    sendLiveTradeData(bridge);
    sendLiveTradeData(bridge);
    expect(liveEvents(events)).toHaveLength(1);
    expect(parsePoeLiveTradeData(liveEvents(events)[0].payload)?.filters).not.toBeNull();

    staticData.propertyFilters = structuredClone(enFilters);
    sendLiveTradeData(bridge);
    expect(liveEvents(events)).toHaveLength(2);
  });

  it('頁面沒有分組 knownStats、只有 knownStatsFlat 時，退回用它推導 known stats', () => {
    const knownStatsFlat = {
      'pseudo.a': { id: 'pseudo.a', text: 'A', type: 'pseudo' },
      'explicit.b': { id: 'explicit.b', text: 'B', type: 'explicit' },
    };
    mountPoeNextTrade({ propertyFilters: enFilters, knownStatsFlat });
    const { bridge, events } = createBridge();

    sendLiveTradeData(bridge);
    sendLiveTradeData(bridge);
    expect(liveEvents(events)).toHaveLength(1);
    const payload = parsePoeLiveTradeData(liveEvents(events)[0].payload);
    expect(payload?.knownStats).toEqual(knownStatsFlat);
    expect(payload?.filters).not.toBeNull();
    // 攤平資料沒有群組標題與 pseudo 群組，不當作市集寫法來源
    expect(payload?.statLabels).toBeNull();
  });

  it('新版頁框：從深層 Trade 主元件找到 static_ 並送出', () => {
    const proxy = mountNextFrameTrade({ propertyFilters: enFilters, knownStats: enStats });
    const { bridge, events } = createBridge();

    expect(getTradeRootComponent()).toBe(proxy);
    sendLiveTradeData(bridge);
    expect(liveEvents(events)).toHaveLength(1);
    expect(parsePoeLiveTradeData(liveEvents(events)[0].payload)?.filters).not.toBeNull();
  });

  it('頁面資料尚未載入時不送', () => {
    mountPoeNextTrade({});
    const { bridge, events } = createBridge();
    sendLiveTradeData(bridge);
    expect(events).toHaveLength(0);
  });
});

describe('initPoeRuntimeReader（MAIN world）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // 送資料前會等主執行緒閒置；讓 idle callback 也走 fake timers
    vi.stubGlobal('requestIdleCallback', (callback: () => void) => setTimeout(callback, 0));
    resetTradeRequestIdleForTests();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    document.body.innerHTML = '';
    resetLiveTradeDataSentForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('新版 poe-next 頁面上從 provides.static_ 輪詢送出即時市集資料', () => {
    mountPoeNextTrade({
      knownStatsFlat: { 'pseudo.a': { id: 'pseudo.a', text: 'A', type: 'pseudo' } },
      propertyFilters: enFilters,
      knownStats: enStats,
    });
    const { bridge, events } = createBridge();

    initPoeRuntimeReader(bridge);
    vi.advanceTimersByTime(301);

    expect(events.some((event) => event.type === 'poexd-known-stats')).toBe(false);
    expect(liveEvents(events)).toHaveLength(1);
    const decoded = parsePoeLiveTradeData(liveEvents(events)[0].payload!);
    expect(decoded?.filters?.groups).toEqual(bundledEn.groups);
  });

  it('側邊欄請求 known stats 時補送即時市集資料（已送過就不重送）', () => {
    mountPoeNextTrade({ propertyFilters: enFilters, knownStats: enStats });
    const { bridge, events, listeners } = createBridge();
    initPoeRuntimeReader(bridge);

    listeners.get('poexd-request-known-stats')?.();
    listeners.get('poexd-request-known-stats')?.();
    expect(liveEvents(events)).toHaveLength(1);
    expect(events.some((event) => event.type === 'poexd-known-stats')).toBe(false);
  });

  it('回應 content script 的請求；強制重送避免監聽掛載前派發被略過', () => {
    mountPoeNextTrade({ propertyFilters: enFilters, knownStats: enStats });
    const { bridge, events, listeners } = createBridge();
    initPoeRuntimeReader(bridge);

    listeners.get('poexd-request-live-trade-data')?.();
    listeners.get('poexd-request-live-trade-data')?.();
    expect(liveEvents(events)).toHaveLength(2);
  });
});

describe('trade-label-resolver 的頁面即時資料', () => {
  afterEach(() => resetTradeLabelsForTests());

  it('依遊戲版本分開保存，更新時不改動先前的快照', () => {
    const filters = parsePoeLiveTradeData(
      serializePoeLiveTradeData({ propertyFilters: enFilters, knownStats: enStats }),
    )!;
    setLiveTradeData('poe1', { pageLocale: 'en', ...filters });
    const first = getUsableLiveTradeData('poe1', 'en', 'www.pathofexile.com');
    expect(Object.isFrozen(first)).toBe(true);
    expect(getUsableLiveTradeData('poe2', 'en', 'www.pathofexile.com')).toBeUndefined();

    setLiveTradeData('poe1', { pageLocale: 'zh-TW', filters: null, statLabels: null });
    expect(first?.pageLocale).toBe('en');
    expect(getUsableLiveTradeData('poe1', 'zh-TW', 'pathofexile.tw')?.pageLocale).toBe('zh-TW');
  });
});

describe('poe-runtime-reader（getTradeRootComponent & resolveTradeRootLoaded）', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('在 poe-next 元件樹中優先匹配最完整的 Trade 主元件，不被較淺層僅有 save() 的元件遮蔽', () => {
    const shallowPanel = { save: vi.fn() };
    const realTradeRoot = {
      save: vi.fn(),
      updateUrl: vi.fn(),
      setPropertyFilterGroupDisabled: vi.fn(),
      loaded: { state: 'resolved' },
    };
    const tradeEl = document.createElement('div');
    tradeEl.id = 'trade';
    (tradeEl as any).__vue_app__ = {
      _container: {
        _vnode: {
          component: {
            proxy: { translate: vi.fn() },
            subTree: {
              children: [
                {
                  component: {
                    proxy: shallowPanel,
                    subTree: {
                      children: [{ component: { proxy: realTradeRoot } }],
                    },
                  },
                },
              ],
            },
          },
        },
      },
    };
    document.body.appendChild(tradeEl);

    expect(getTradeRootComponent()).toBe(realTradeRoot);
  });

  it('僅掛載外層 poe-next App 空殼而尚未掛載 Trade 子元件時回傳 null', () => {
    const tradeEl = document.createElement('div');
    tradeEl.id = 'trade';
    (tradeEl as any).__vue_app__ = {
      _container: {
        _vnode: {
          component: {
            proxy: { translate: vi.fn(), apiUrl: vi.fn() },
            subTree: { children: [] },
          },
        },
      },
    };
    document.body.appendChild(tradeEl);

    expect(getTradeRootComponent()).toBeNull();
  });

  it('同時解析舊版 boolean 與新版 poe-next Deferred loaded 狀態', () => {
    expect(resolveTradeRootLoaded(true)).toBe(true);
    expect(resolveTradeRootLoaded(false)).toBe(false);
    expect(resolveTradeRootLoaded({ state: 'resolved' })).toBe(true);
    expect(resolveTradeRootLoaded({ state: 'pending' })).toBe(false);
    expect(resolveTradeRootLoaded(undefined)).toBeNull();
  });
});

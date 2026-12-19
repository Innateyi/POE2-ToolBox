import {
  serializePoeLiveTradeData,
  serializePoeSearchQueryObserved,
} from '@/utils/event-protocol-types';
import type { MainWorldBridge } from './bridge-bootstrap';
import type { HostStaticData, HostVueInstance, HostVuexStore } from './host-types';
import { runWhenTradeRequestsIdle } from './trade-request-idle';
import { queryTradeAppElement } from '@/utils/trade-page-dom';
import {
  findTradeStaticFromHost,
  getVue3RootComponent,
  type Vue3ComponentLike,
  type Vue3VNodeLike,
} from '@/utils/vue3-host-tree';

export function getVueStore(): HostVuexStore | null {
  if (typeof document === 'undefined') return null;
  for (const sel of ['#trade', '#app']) {
    const el = document.querySelector(sel) as (Element & { __vue_app__?: HostVueInstance }) | null;
    const store = el?.__vue_app__?.config?.globalProperties?.$store;
    if (store) return store;
  }
  return null;
}

/** 官方 Vue Router 4 實例（`poe-next` 的 `updateUrl` / `save` 會呼叫它但未 await）。 */
export interface HostVueRouter {
  push?: (...args: unknown[]) => unknown;
  replace?: (...args: unknown[]) => unknown;
}

/** 取得 `poe-next` 掛在 Vue app 元素（舊版頁框 `#trade`、新版頁框 `#app`）`__vue_app__` 上的 Vue Router 4 實例；舊版無 router 時回傳 null。 */
export function getVueRouter(): HostVueRouter | null {
  if (typeof document === 'undefined') return null;
  const el = queryTradeAppElement() as TradeHostElement | null;
  const router = el?.__vue_app__?.config?.globalProperties?.$router;
  return router && typeof router === 'object' ? (router as HostVueRouter) : null;
}

/** 官方 Trade 根元件 `loaded` 的兩種形狀：舊版為 boolean，新版 `poe-next` 為 Deferred（`{ state: 'pending' | 'resolved' }`）。 */
export type HostTradeLoadedState = boolean | { state?: string; then?: unknown };

/** 官方 Trade 根元件（提供 `save`、`updateUrl`、`setPropertyFilterGroupDisabled` 等方法）。 */
export interface HostTradeRoot {
  /** 官方實作為 async：完成時才 `history.pushState`／`$router.push` 寫入新網址。 */
  save?: (dirty?: boolean) => Promise<void> | void;
  /** 官方實作為 async：以 `history.replaceState`／`$router.replace` 寫入目前表單的網址，不標記 dirty。 */
  updateUrl?: () => Promise<void> | void;
  /** 官方初始化完成前為 `false` 或 `{ state: 'pending' }`；此時 `save()` 什麼都不做（不寫網址）。 */
  loaded?: HostTradeLoadedState;
  setPropertyFilterGroupDisabled?: (payload: { group: string; disable: boolean }) => void;
  $router?: HostVueRouter;
}

type RouterMethodName = 'replace' | 'push';

interface RouterInterceptState {
  original: (...args: unknown[]) => unknown;
  hadOwn: boolean;
  wrapper: (...args: unknown[]) => unknown;
  listeners: Set<(promise: Promise<unknown>) => void>;
}

const activeRouterIntercepts = new WeakMap<
  HostVueRouter,
  Partial<Record<RouterMethodName, RouterInterceptState>>
>();

function attachRouterNavListener(
  router: HostVueRouter,
  routerMethod: RouterMethodName,
  onNavPromise: (promise: Promise<unknown>) => void,
): (() => void) | null {
  let perRouter = activeRouterIntercepts.get(router);
  let state = perRouter?.[routerMethod];
  if (!state) {
    const original = router[routerMethod];
    if (typeof original !== 'function') return null;
    const hadOwn = Object.prototype.hasOwnProperty.call(router, routerMethod);
    const listeners = new Set<(promise: Promise<unknown>) => void>();
    const wrapper = function (this: unknown, ...args: unknown[]) {
      const res = original.apply(this, args);
      if (res && typeof (res as Promise<unknown>).then === 'function') {
        const navPromise = res as Promise<unknown>;
        for (const listener of listeners) listener(navPromise);
      }
      return res;
    };
    state = { original, hadOwn, wrapper, listeners };
    if (!perRouter) {
      perRouter = {};
      activeRouterIntercepts.set(router, perRouter);
    }
    perRouter[routerMethod] = state;
    router[routerMethod] = wrapper;
  }

  const activeState = state;
  activeState.listeners.add(onNavPromise);
  let detached = false;
  return () => {
    if (detached) return;
    detached = true;
    activeState.listeners.delete(onNavPromise);
    if (activeState.listeners.size > 0) return;
    const current = activeRouterIntercepts.get(router);
    if (current?.[routerMethod] === activeState) {
      delete current[routerMethod];
    }
    if (router[routerMethod] === activeState.wrapper) {
      if (activeState.hadOwn) router[routerMethod] = activeState.original;
      else delete router[routerMethod];
    }
  };
}

/**
 * 執行官方 `updateUrl()` / `save()` 並等待 `poe-next` 的 Vue Router 4 非同步導覽完成。
 *
 * `poe-next` 的 `updateUrl()` 與 `save()` 在 `await stateUrl()` 後呼叫 `this.$router.replace/push(...)`
 * 卻未 `return` / `await` 該 Promise，若呼叫端在 `await updateUrl()` 後立刻讀 `window.location.href`，
 * 會讀到修改前的舊網址。此函式以 WeakMap 單一共享攔截器捕捉對應的 router 導覽 Promise 並等待完成，
 * 支援並發呼叫且於所有呼叫釋放後還原原方法（含原型屬性 `delete`）；舊版無 Vue Router 時直接執行 `invoke()`。
 */
export function awaitOfficialRouteMutation(
  root: HostTradeRoot | null | undefined,
  routerMethod: RouterMethodName,
  invoke: () => Promise<void> | void,
): Promise<void> | void {
  const router = root?.$router ?? getVueRouter();
  if (!router) return invoke();

  const captured: { navPromise: Promise<unknown> | null } = { navPromise: null };
  const detach = attachRouterNavListener(router, routerMethod, (promise) => {
    captured.navPromise = promise;
  });
  if (!detach) return invoke();

  let result: Promise<void> | void;
  try {
    result = invoke();
  } catch (error) {
    detach();
    // invoke() 同步丟錯前若已啟動導覽，靜默吸收其 rejection 避免 unhandled rejection
    if (captured.navPromise) void captured.navPromise.catch(() => undefined);
    throw error;
  }

  if (result && typeof (result as Promise<void>).then === 'function') {
    return (async () => {
      try {
        await result;
      } catch (error) {
        if (captured.navPromise) void captured.navPromise.catch(() => undefined);
        throw error;
      } finally {
        detach();
      }
      if (captured.navPromise) await captured.navPromise;
    })();
  }

  detach();
  if (captured.navPromise) {
    return Promise.resolve(captured.navPromise).then(() => undefined);
  }
  return result;
}

/**
 * 解析官方 Trade 根元件的 `loaded` 狀態：
 * - `boolean`（舊版）直接回傳；
 * - Deferred 物件（`poe-next`：`{ state: 'resolved' | 'pending' | ... }`）以 `state === 'resolved'` 判定；
 * - 無法判斷時回傳 `null`。
 *
 * TODO(poe-next-cleanup): 全服都是 poe-next 後可簡化為只支援 Deferred `{ state }`。
 */
export function resolveTradeRootLoaded(loaded: HostTradeRoot['loaded']): boolean | null {
  if (typeof loaded === 'boolean') return loaded;
  if (loaded && typeof loaded === 'object' && typeof loaded.state === 'string') {
    return loaded.state === 'resolved';
  }
  return null;
}

/**
 * vnode 層數上限（每層 children／suspense 都算一層）。新版頁框（pathofexile2.com）的 Trade 主元件
 * 在 App > ErrorBoundary > RouterView > AppWrapper 之下，約第 10 層；找到滿分元件就提早結束，舊版頁框不受影響。
 */
const TRADE_ROOT_SEARCH_MAX_DEPTH = 12;
const FULL_TRADE_ROOT_SCORE = 4;

/**
 * 評分候選 proxy 是否為官方 Trade 主元件：
 * 至少須具備 `save`／`updateUrl`／`setPropertyFilterGroupDisabled` 之一（否則為 0 分）；
 * 同時具備三者與有效 `loaded` 時為滿分 4，避免較淺層僅含泛型 `save()` 的元件遮蔽真正的 Trade 主元件。
 */
function scoreTradeRootProxy(candidate: unknown): number {
  if (!candidate || typeof candidate !== 'object') return 0;
  const record = candidate as HostTradeRoot;
  let methodScore = 0;
  if (typeof record.save === 'function') methodScore += 1;
  if (typeof record.updateUrl === 'function') methodScore += 1;
  if (typeof record.setPropertyFilterGroupDisabled === 'function') methodScore += 1;
  if (methodScore === 0) return 0;
  return methodScore + (resolveTradeRootLoaded(record.loaded) !== null ? 1 : 0);
}

/**
 * 在 Vue 3 元件子樹中廣度優先尋找最符合官方 Trade 主操作介面的元件 proxy：
 * - 舊版 Vue 3：第 0 層根元件本身即具備完整介面。
 * - 新版 `poe-next`：第 0 層為 `App` 外殼，實際 Trade 主元件位在子樹第 2 層（新版頁框約第 10 層）。
 */
function findNestedTradeRootProxy(rootComponent: Vue3ComponentLike): HostTradeRoot | null {
  let bestProxy: HostTradeRoot | null = null;
  let bestScore = 0;

  const consider = (candidate: unknown): boolean => {
    const score = scoreTradeRootProxy(candidate);
    if (score > bestScore) {
      bestScore = score;
      bestProxy = candidate as HostTradeRoot;
    }
    return bestScore === FULL_TRADE_ROOT_SCORE;
  };

  if (consider(rootComponent.proxy)) return bestProxy;

  const visited = new Set<unknown>();
  const queue: Array<{ node: unknown; depth: number }> = [
    { node: rootComponent.subTree, depth: 1 },
  ];
  while (queue.length > 0) {
    const { node, depth } = queue.shift()!;
    if (
      !node ||
      typeof node !== 'object' ||
      depth > TRADE_ROOT_SEARCH_MAX_DEPTH ||
      visited.has(node)
    ) {
      continue;
    }
    visited.add(node);
    const vnode = node as Vue3VNodeLike;
    if (vnode.component && !visited.has(vnode.component)) {
      visited.add(vnode.component);
      if (consider(vnode.component.proxy)) return bestProxy;
      if (vnode.component.subTree) {
        queue.push({ node: vnode.component.subTree, depth: depth + 1 });
      }
    }
    if (vnode.suspense?.activeBranch) {
      queue.push({ node: vnode.suspense.activeBranch, depth: depth + 1 });
    }
    if (vnode.ssContent) {
      queue.push({ node: vnode.ssContent, depth: depth + 1 });
    }
    if (Array.isArray(vnode.children)) {
      for (const child of vnode.children) {
        if (child && typeof child === 'object') {
          queue.push({ node: child, depth: depth + 1 });
        }
      }
    }
  }
  return bestProxy;
}

type TradeHostElement = Element & { __vue_app__?: any; _vnode?: any };

/**
 * 取得官方 Trade 主元件 proxy：
 * 在 Vue app 元素（`#trade` 或新版頁框的 `#app`）的 Vue 3 元件樹尋找具備
 * `save`／`updateUrl`／`setPropertyFilterGroupDisabled` 的最佳匹配元件；
 * 尚未掛載時回傳 null（避免外層 `App` 空殼誤報為已找到）。
 */
export function getTradeRootComponent(): HostTradeRoot | null {
  if (typeof document === 'undefined') return null;
  const el = queryTradeAppElement();
  if (!el) return null;
  const component = getVue3RootComponent(el);
  if (component) {
    const matched = findNestedTradeRootProxy(component);
    if (matched) return matched;
  }
  return null;
}

/** 讀取官方已知 stat id 清單；無法取得時回傳 null。 */
export function readKnownStatIds(): string[] | null {
  const known = findKnownStatsFlat();
  return known ? Object.keys(known) : null;
}

/** 已送出的即時市集資料（ADR-0014）：同一組物件不重送（knownStats 序列化約 1.6 MB） */
let sentLiveTradeData: { propertyFilters: unknown; knownStats: unknown } | null = null;

/**
 * 送出官方頁面自己載入的 filters 與 stats（`static_.propertyFilters`、`static_.knownStats`），
 * 由 isolated world 驗證後作為即時市集資料。兩者都還沒載入時不送。
 */
export function sendLiveTradeData(bridge: MainWorldBridge, options: { force?: boolean } = {}) {
  const staticData = findTradeStaticData();
  const propertyFilters = staticData?.propertyFilters;
  // 正常只送分組的 knownStats，known stats 由 content 端推導；頁面沒有分組資料時才退回 knownStatsFlat
  const statsSource = Array.isArray(staticData?.knownStats)
    ? staticData?.knownStats
    : (staticData?.knownStatsFlat ?? staticData?.knownStats);
  if (!propertyFilters && !statsSource) return;
  if (
    !options.force &&
    sentLiveTradeData?.propertyFilters === propertyFilters &&
    sentLiveTradeData?.knownStats === statsSource
  ) {
    return;
  }
  sentLiveTradeData = { propertyFilters, knownStats: statsSource };
  bridge.dispatchEvent(
    'poexd-live-trade-data',
    serializePoeLiveTradeData({ propertyFilters, knownStats: toStatGroups(statsSource) }),
  );
}

/**
 * 攤平的 knownStatsFlat 包成單一群組，讓 content 端走同一條推導路徑。
 * 群組 id 不是 `pseudo`，市集寫法驗證會判定無效而退回打包資料，只用來推導 known stats。
 */
function toStatGroups(source: unknown): unknown {
  if (Array.isArray(source) || !source || typeof source !== 'object') return source;
  return [{ id: 'flat', entries: Object.values(source) }];
}

/** 測試用：清除已送出紀錄 */
export function resetLiveTradeDataSentForTests() {
  sentLiveTradeData = null;
}

function findKnownStatsFlat() {
  return findTradeStaticData()?.knownStatsFlat;
}

/**
 * 官方 Trade 的靜態資料（`static_`）：
 * - `poe-next`（`#trade`）：掛在 `__vue_app__._context.provides.static_`（優先）。
 * - 新版頁框（`pathofexile2.com` 的 `#app`）：由巢狀的 AppWrapper 元件 provide，從 Trade 主元件 proxy 讀取。
 */
function findTradeStaticData(): HostStaticData | undefined {
  if (typeof document === 'undefined') return undefined;
  return (findTradeStaticFromHost(queryTradeAppElement()) as HostStaticData | null) ?? undefined;
}

export function sendCurrentQuery(bridge: MainWorldBridge) {
  try {
    const store = getVueStore();
    if (!store) {
      console.warn('[PoeXD Inject] sendCurrentQuery: 找不到 Vuex store');
      return;
    }
    if (!store.state) {
      console.warn('[PoeXD Inject] sendCurrentQuery: Vuex store 沒有 state');
      return;
    }

    const query = store.state.query || store.state.persistent;
    if (!query) {
      console.warn(
        '[PoeXD Inject] sendCurrentQuery: Vuex store 沒有 state.query 或 state.persistent',
      );
      return;
    }

    const queryJson = JSON.stringify({ query });
    bridge.dispatchEvent(
      'poexd-search-query-observed',
      serializePoeSearchQueryObserved({ queryJson, source: 'current-query' }),
    );
  } catch (e) {
    console.error('[PoeXD Inject] sendCurrentQuery 錯誤:', e);
  }
}

export function initPoeRuntimeReader(bridge: MainWorldBridge) {
  // 輪詢嘗試抓取，防範 SPA 延遲初始化（經由 findTradeStaticData 讀取 provides.static_ 或新版頁框 Trade proxy.static_）
  let attempts = 0;
  const pollInterval = setInterval(() => {
    attempts++;
    const ready = Boolean(findTradeStaticData()?.knownStatsFlat);
    if (ready || attempts >= 30) {
      clearInterval(pollInterval);
      if (ready) {
        // 序列化很貴：等官方搜尋與首批結果處理完、主執行緒閒置時再送
        runWhenTradeRequestsIdle(() => {
          sendLiveTradeData(bridge);
          sendCurrentQuery(bridge);
        });
      }
    }
  }, 300);

  // 側邊欄請求 known stats：content 端由即時市集資料推導，補送一次即可（已送過同一份時不重送）
  bridge.addListener('poexd-request-known-stats', () => {
    sendLiveTradeData(bridge);
  });
  // content script 就緒後主動請求即時市集資料：強制重送，避免先前在監聽掛載前就已派發而被略過
  bridge.addListener('poexd-request-live-trade-data', () => {
    sendLiveTradeData(bridge, { force: true });
  });
}

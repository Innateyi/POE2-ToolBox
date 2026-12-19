/**
 * 官方 Vue 3 頁面（`poe-next` 的 `#trade` 與新版頁框 `pathofexile2.com` 的 `#app`）的
 * 元件樹走訪與 `static_` 查找共用工具（供 Main World 模組與市集漢化共用）。
 */

export interface Vue3VNodeLike {
  component?: Vue3ComponentLike | null;
  children?: unknown;
  ssContent?: unknown;
  suspense?: { activeBranch?: unknown } | null;
}

export interface Vue3ComponentLike {
  proxy?: {
    $forceUpdate?: () => void;
    static_?: unknown;
    [key: string]: unknown;
  } | null;
  subTree?: unknown;
}

export interface Vue3HostLike {
  _vnode?: Vue3VNodeLike | null;
  __vue_app__?: {
    _instance?: Vue3ComponentLike | null;
    _container?: { _vnode?: Vue3VNodeLike | null } | null;
    _context?: { provides?: Record<string, unknown> | null } | null;
  } | null;
}

/** 走訪時回傳 true 代表已找到，提早停止走訪 */
export type Vue3ComponentVisitor = (instance: Vue3ComponentLike) => boolean | void;

/** 取得掛載於 Vue 3 容器元素上的根元件實例 */
export function getVue3RootComponent(
  host: Element | Vue3HostLike | null | undefined,
): Vue3ComponentLike | null {
  if (!host) return null;
  const vueHost = host as Vue3HostLike;
  return (
    vueHost.__vue_app__?._container?._vnode?.component ??
    vueHost._vnode?.component ??
    vueHost.__vue_app__?._instance ??
    null
  );
}

/** 深度優先走訪 Vue 3 元件樹（含 `<Suspense>` 的 activeBranch 與 ssContent）；visitor 回傳 true 時提早結束 */
export function walkVue3ComponentTree(
  instance: Vue3ComponentLike,
  visit: Vue3ComponentVisitor,
): boolean {
  return walkComponent(instance, visit, new Set());
}

function walkComponent(
  instance: Vue3ComponentLike,
  visit: Vue3ComponentVisitor,
  visited: Set<unknown>,
): boolean {
  if (visited.has(instance)) return false;
  visited.add(instance);
  if (visit(instance)) return true;
  return instance.subTree ? walkVNode(instance.subTree, visit, visited) : false;
}

function walkVNode(vnode: unknown, visit: Vue3ComponentVisitor, visited: Set<unknown>): boolean {
  if (!vnode || typeof vnode !== 'object' || visited.has(vnode)) return false;
  visited.add(vnode);
  const node = vnode as Vue3VNodeLike;
  if (node.component && walkComponent(node.component, visit, visited)) return true;
  if (node.suspense?.activeBranch && walkVNode(node.suspense.activeBranch, visit, visited)) {
    return true;
  }
  if (node.ssContent && walkVNode(node.ssContent, visit, visited)) return true;
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      if (walkVNode(child, visit, visited)) return true;
    }
  }
  return false;
}

const isRecordObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * 從 Vue 3 容器取得官方 Trade 的靜態資料 `static_`：
 * - `poe-next`（`#trade`）：優先讀取 `app._context.provides.static_`。
 * - 新版頁框（`pathofexile2.com` 的 `#app`）：由巢狀 AppWrapper provide，app 層讀不到，
 *   改從元件樹尋找 inject 了它的 Trade 主元件 proxy（實測在第 6 層）。
 */
export function findTradeStaticFromHost(
  host: Element | Vue3HostLike | null | undefined,
): Record<string, unknown> | null {
  if (!host) return null;
  const vueHost = host as Vue3HostLike;
  const fromProvides = vueHost.__vue_app__?._context?.provides?.static_;
  if (isRecordObject(fromProvides)) return fromProvides;
  const root = getVue3RootComponent(vueHost);
  if (!root) return null;
  let found: Record<string, unknown> | null = null;
  walkVue3ComponentTree(root, (instance) => {
    const candidate = instance.proxy?.static_;
    if (!isRecordObject(candidate)) return false;
    found = candidate;
    return true;
  });
  return found;
}

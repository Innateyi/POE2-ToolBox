/**
 * 找相似（ADR-0020 Decision 6）的官方 store adapter：每一批結果是一個合成 search，由官方結果列表渲染。
 *
 * 官方 mutation 契約（2026-11-27 讀自官方 bundle 並實機驗證）：
 * - `addSearchQuery` 把新 search 放到 `transient.searches` 最前面；`live: false, status: false` 不會連 WebSocket。
 * - `addSearchResult` 以 localId 找 search、寫入 id／total，並把 `{ id: resultId, result, items }` 放到最前面；
 *   `items` 預先帶好時官方直接渲染，不發 `/fetch`。
 * - `setSearchActive({ localId })` 切換顯示中的 search；`removeCurrentSearch` 移除顯示中的 search 並清空 active。
 * - 官方「搜尋」會先移除顯示中的 search 再建立新的，所以停在合成 search 時按搜尋會取代它。
 * - 官方「清除」依序 commit `removeCurrentSearch`、`clearSearchForm`，不發請求（2026-12-01 實測）：
 *   停在合成 search 時按清除會移除它：訂閱 store 偵測到後發 `poexd-similar-search-removed` 讓面板同步，
 *   之後再切到該批次時 `similar.activate` 以 `SIMILAR_SEARCH_MISSING` 回報，呼叫端以快取重建。
 *
 * 只動 `poexd_similar_` 前綴的 search；`reorderSimilarSearch` 透過 `_withCommit` 原地更新 `batch.result`
 * 以免重建全部結果列（失敗時呼叫端自動退回 `showSimilarBatch`）；任何寫入失敗都以 `_withCommit` 還原。
 * 請求帶 `sort` 時一併寫到合成 search 的 `sort`：官方結果列的排序箭頭只讀 active search 的 `sort`，
 * 找相似在本地依官方欄位排序後用它讓箭頭與實際順序一致（空物件代表不顯示箭頭）。
 */
import { rpcFail } from '@/utils/cross-world-rpc';
import {
  SIMILAR_SEARCH_MISSING,
  isSimilarLocalId,
  type SimilarOfficialSort,
  type SimilarReorderRequest,
  type SimilarRestoreRequest,
  type SimilarShowBatchRequest,
  type SimilarShowBatchResponse,
  type SimilarStateResponse,
} from '@/utils/similar-search-rpc';
import type { MainWorldBridge } from './bridge-bootstrap';
import type { HostResultBatch, HostSearchObject, HostVuexStore } from './host-types';
import { hasStoreMutation } from './official-livesearch-adapter';
import { getVueStore } from './poe-runtime-reader';

type Outcome<T> = { success: true; data: T } | { success: false; error: string; missing?: true };

const CREATE_MUTATIONS = ['addSearchQuery', 'addSearchResult', 'setSearchActive'];
const UPDATE_MUTATIONS = ['clearSearchResults', 'addSearchResult', 'setSearchActive'];
const RESTORE_MUTATIONS = ['setSearchActive', 'removeCurrentSearch'];

let batchSequence = 0;
/** 自己的寫入期間不回報移除（`restoreUserSearch` 也用 `removeCurrentSearch`） */
let ownWrites = 0;

function ownWrite<T>(run: () => T): T {
  ownWrites += 1;
  try {
    return run();
  } finally {
    ownWrites -= 1;
  }
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

function searchesOf(store: HostVuexStore): HostSearchObject[] {
  const searches = store.state?.transient?.searches;
  return Array.isArray(searches) ? searches : [];
}

const findSearch = (store: HostVuexStore, localId: string): HostSearchObject | undefined =>
  searchesOf(store).find((entry) => entry?.localId === localId);

const activeLocalIdOf = (store: HostVuexStore): string | null =>
  store.state?.transient?.search?.active?.localId ?? null;

function missingMutation(store: HostVuexStore, names: readonly string[]): string | undefined {
  return names.find((name) => !hasStoreMutation(store, name));
}

function requireStore(
  store: HostVuexStore | null,
  mutations: readonly string[],
): { ok: true; store: HostVuexStore } | { ok: false; error: string } {
  if (!store || typeof store.commit !== 'function' || typeof store._withCommit !== 'function') {
    return { ok: false, error: 'Vuex store unavailable' };
  }
  const missing = missingMutation(store, mutations);
  return missing
    ? { ok: false, error: `Required official mutation missing: ${missing}` }
    : { ok: true, store };
}

interface StoreSnapshot {
  searches: HostSearchObject[];
  active: HostSearchObject | null | undefined;
  target?: {
    search: HostSearchObject;
    id: HostSearchObject['id'];
    total: number;
    inexact: boolean;
    sort: unknown;
    results: HostResultBatch[];
  };
}

function snapshotOf(store: HostVuexStore, target: HostSearchObject | undefined): StoreSnapshot {
  return {
    searches: [...searchesOf(store)],
    active: store.state?.transient?.search?.active,
    ...(target
      ? {
          target: {
            search: target,
            id: target.id,
            total: target.total,
            inexact: target.inexact,
            sort: target.sort,
            results: [...target.results],
          },
        }
      : {}),
  };
}

function rollback(store: HostVuexStore, snapshot: StoreSnapshot): void {
  store._withCommit(() => {
    const searches = searchesOf(store);
    searches.splice(0, searches.length, ...snapshot.searches);
    if (snapshot.target) {
      const { search, id, total, inexact, sort, results } = snapshot.target;
      Object.assign(search, { id, total, inexact, sort, results: [...results] });
    }
    const transientSearch = store.state?.transient?.search;
    if (transientSearch) transientSearch.active = snapshot.active;
  });
}

function fillBatch(store: HostVuexStore, params: SimilarShowBatchRequest): void {
  const ids = params.items.map((entry) => entry.id.trim());
  batchSequence += 1;
  store.commit('addSearchResult', {
    localId: params.localId,
    resultId: `${params.localId}_result_${batchSequence}`,
    id: params.searchId,
    result: ids,
    items: Object.fromEntries(params.items.map((entry, index) => [ids[index], entry])),
    total: params.total,
    inexact: params.inexact ?? false,
  });
  const batch = findSearch(store, params.localId)?.results[0];
  const filled =
    batch !== undefined &&
    batch.result.join('\n') === ids.join('\n') &&
    ids.every((id) => batch.items?.[id] !== undefined);
  if (!filled) throw new Error('addSearchResult no-op: batch was not rendered as given');
}

function applySort(
  store: HostVuexStore,
  localId: string,
  sort: SimilarOfficialSort | undefined,
): void {
  if (!sort) return;
  const search = findSearch(store, localId);
  if (!search) throw new Error(`Sort target missing: ${localId}`);
  store._withCommit(() => {
    search.sort = { ...sort };
  });
}

function activate(store: HostVuexStore, localId: string): void {
  store.commit('setSearchActive', { localId });
  if (activeLocalIdOf(store) !== localId) {
    throw new Error(`setSearchActive no-op: '${localId}' is not active`);
  }
}

/** 建立（或覆寫）一批合成 search，照給定順序放入物品並設為顯示中 */
export function showSimilarBatch(
  params: SimilarShowBatchRequest,
  store: HostVuexStore | null,
): Outcome<SimilarShowBatchResponse> {
  if (!isSimilarLocalId(params.localId)) {
    return { success: false, error: `Not a Similar Item Search localId: ${params.localId}` };
  }
  const existing = store ? findSearch(store, params.localId) : undefined;
  const checked = requireStore(store, existing ? UPDATE_MUTATIONS : CREATE_MUTATIONS);
  if (!checked.ok) return { success: false, error: checked.error };
  const activeStore = checked.store;
  const previousLocalId = activeLocalIdOf(activeStore);
  const snapshot = snapshotOf(activeStore, existing);
  try {
    if (existing) {
      activeStore.commit('clearSearchResults', { localId: params.localId });
      if (existing.results.length !== 0) {
        throw new Error(`clearSearchResults no-op: '${params.localId}' results not cleared`);
      }
    } else {
      activeStore.commit('addSearchQuery', {
        localId: params.localId,
        type: 'search',
        realm: params.realm,
        league: params.league,
        id: params.searchId,
        live: false,
        status: false,
      });
      if (!findSearch(activeStore, params.localId)) throw new Error('addSearchQuery no-op');
    }
    fillBatch(activeStore, params);
    applySort(activeStore, params.localId, params.sort);
    activate(activeStore, params.localId);
  } catch (err) {
    rollback(activeStore, snapshot);
    return { success: false, error: errorText(err) };
  }
  return { success: true, data: { localId: params.localId, previousLocalId } };
}

export function activateSimilarSearch(localId: string, store: HostVuexStore | null): Outcome<null> {
  const checked = requireStore(store, ['setSearchActive']);
  if (!checked.ok) return { success: false, error: checked.error };
  if (!findSearch(checked.store, localId)) {
    return { success: false, error: `Search not found: ${localId}`, missing: true };
  }
  const snapshot = snapshotOf(checked.store, undefined);
  try {
    activate(checked.store, localId);
  } catch (err) {
    rollback(checked.store, snapshot);
    return { success: false, error: errorText(err) };
  }
  return { success: true, data: null };
}

/**
 * 原地重排既有合成批次的結果 ID 順序（不重送完整物品 JSON、不清空重建批次）。
 * 僅接受與既有已快取物品完全相同的 ID 集合；不符時回傳失敗讓呼叫端退回 `showSimilarBatch`。
 */
export function reorderSimilarSearch(
  params: SimilarReorderRequest,
  store: HostVuexStore | null,
): Outcome<null> {
  if (!isSimilarLocalId(params.localId)) {
    return { success: false, error: `Not a Similar Item Search localId: ${params.localId}` };
  }
  const checked = requireStore(store, ['setSearchActive']);
  if (!checked.ok) return { success: false, error: checked.error };
  const activeStore = checked.store;
  const target = findSearch(activeStore, params.localId);
  const batch = target?.results[0];
  if (!target || !batch || !batch.items) {
    return { success: false, error: `Reorder target not ready: ${params.localId}` };
  }
  const nextIds = params.resultIds.map((id) => id.trim());
  const nextSet = new Set(nextIds);
  const exactPermutation =
    nextIds.length === batch.result.length &&
    nextSet.size === nextIds.length &&
    batch.result.every((id) => nextSet.has(id)) &&
    nextIds.every((id) => batch.items?.[id] !== undefined);
  if (!exactPermutation) {
    return { success: false, error: `Reorder ids mismatch cached items: ${params.localId}` };
  }
  const prevResult = [...batch.result];
  const snapshot = snapshotOf(activeStore, target);
  try {
    activeStore._withCommit(() => {
      batch.result = nextIds;
    });
    applySort(activeStore, params.localId, params.sort);
    if (activeLocalIdOf(activeStore) !== params.localId) {
      activate(activeStore, params.localId);
    }
  } catch (err) {
    activeStore._withCommit(() => {
      batch.result = prevResult;
    });
    rollback(activeStore, snapshot);
    return { success: false, error: errorText(err) };
  }
  return { success: true, data: null };
}

/** 移除合成 search（只動前綴相符的），再讓使用者的搜尋（沒指定時為原本顯示中的 search）顯示；任一步驟失敗即回滾 */
export function restoreUserSearch(
  params: SimilarRestoreRequest,
  store: HostVuexStore | null,
): Outcome<{ restored: boolean }> {
  const checked = requireStore(store, RESTORE_MUTATIONS);
  if (!checked.ok) return { success: false, error: checked.error };
  const activeStore = checked.store;
  const previous = activeLocalIdOf(activeStore);
  const snapshot = snapshotOf(activeStore, undefined);
  try {
    for (const localId of params.localIds.filter(isSimilarLocalId)) {
      if (!findSearch(activeStore, localId)) continue;
      activate(activeStore, localId);
      activeStore.commit('removeCurrentSearch', undefined);
      if (findSearch(activeStore, localId)) {
        throw new Error(`removeCurrentSearch no-op: '${localId}' still exists`);
      }
    }
    // 沒指定使用者的搜尋時（例如官方搜尋已取代合成 search），切回原本顯示中的那個
    const home =
      params.homeLocalId ?? (isSimilarLocalId(previous) ? undefined : (previous ?? undefined));
    const hasHome = home !== undefined && findSearch(activeStore, home) !== undefined;
    if (hasHome) activate(activeStore, home);
    return { success: true, data: { restored: hasHome } };
  } catch (err) {
    rollback(activeStore, snapshot);
    return { success: false, error: errorText(err) };
  }
}

/**
 * 訂閱官方 store：官方（清除、搜尋）以 `removeCurrentSearch` 移除顯示中的合成 search 時回報它的 localId。
 * 回傳取消訂閱；store 不支援訂閱時回傳 no-op。
 */
export function watchSimilarSearchRemoval(
  store: HostVuexStore,
  onRemoved: (localId: string) => void,
): () => void {
  if (typeof store.subscribe !== 'function') return () => {};
  let lastActive = activeLocalIdOf(store);
  const unsubscribe = store.subscribe((mutation) => {
    const removed = lastActive;
    lastActive = activeLocalIdOf(store);
    const type = (mutation as { type?: unknown } | undefined)?.type;
    if (type !== 'removeCurrentSearch' || ownWrites > 0) return;
    if (removed && isSimilarLocalId(removed) && !findSearch(store, removed)) onRemoved(removed);
  });
  return typeof unsubscribe === 'function' ? unsubscribe : () => {};
}

/** 回報合成 search 是否還在，以及官方搜尋是否取代了顯示中的合成 search */
export function readSimilarState(
  localIds: readonly string[],
  store: HostVuexStore | null,
): SimilarStateResponse {
  if (!store) return { activeLocalId: null, missing: [...localIds], replaced: false };
  const activeLocalId = activeLocalIdOf(store);
  const missing = localIds.filter((localId) => !findSearch(store, localId));
  const replaced =
    missing.length > 0 &&
    activeLocalId !== null &&
    !localIds.includes(activeLocalId) &&
    !isSimilarLocalId(activeLocalId);
  return { activeLocalId, missing, replaced };
}

export function initOfficialSimilarSearchAdapter(
  bridge: MainWorldBridge,
  storeProvider: () => HostVuexStore | null = getVueStore,
): () => void {
  let watched: HostVuexStore | undefined;
  let stopWatching = (): void => {};
  /** 第一次寫入合成 search 時才訂閱（初始化時 store 可能還沒好） */
  const watchStore = (store: HostVuexStore | null): void => {
    if (!store || store === watched) return;
    stopWatching();
    watched = store;
    stopWatching = watchSimilarSearchRemoval(store, (localId) =>
      bridge.dispatchEvent('poexd-similar-search-removed', { localId }),
    );
  };
  const unsubs = [
    bridge.handle('similar.show-batch', (payload) => {
      const store = storeProvider();
      const outcome = ownWrite(() => showSimilarBatch(payload, store));
      if (outcome.success) watchStore(store);
      return outcome.success ? outcome.data : rpcFail('SIMILAR_SHOW_BATCH_FAILED', outcome.error);
    }),
    bridge.handle('similar.activate', (payload) => {
      const outcome = ownWrite(() => activateSimilarSearch(payload.localId, storeProvider()));
      if (outcome.success) return null;
      return rpcFail(
        outcome.missing ? SIMILAR_SEARCH_MISSING : 'SIMILAR_ACTIVATE_FAILED',
        outcome.error,
      );
    }),
    bridge.handle('similar.reorder', (payload) => {
      const outcome = ownWrite(() => reorderSimilarSearch(payload, storeProvider()));
      return outcome.success ? null : rpcFail('SIMILAR_REORDER_FAILED', outcome.error);
    }),
    bridge.handle('similar.restore', (payload) => {
      const outcome = ownWrite(() => restoreUserSearch(payload, storeProvider()));
      return outcome.success ? outcome.data : rpcFail('SIMILAR_RESTORE_FAILED', outcome.error);
    }),
    bridge.handle('similar.state', (payload) =>
      readSimilarState(payload.localIds, storeProvider()),
    ),
  ];
  return () => {
    stopWatching();
    for (const unsub of unsubs) unsub();
  };
}

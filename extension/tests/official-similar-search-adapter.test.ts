// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MainWorldBridge } from '@/entrypoints/main-world/bridge-bootstrap';
import type { HostSearchObject, HostVuexStore } from '@/entrypoints/main-world/host-types';
import {
  initOfficialSimilarSearchAdapter,
  readSimilarState,
  reorderSimilarSearch,
  restoreUserSearch,
  showSimilarBatch,
} from '@/entrypoints/main-world/official-similar-search-adapter';
import { requestMainWorld } from '@/utils/cross-world-rpc';
import { listenPoeEvent } from '@/utils/event-contracts';
import { SIMILAR_SEARCH_MISSING } from '@/utils/similar-search-rpc';
import { setupTestMainWorldBridge } from './helpers/main-world-bridge-harness';

/** 依 2026-11-27 官方 bundle 的 mutation 實作模擬：以 localId 尋找 search、新 search 與新批次都放在最前面 */
function createOfficialStore() {
  const searches: HostSearchObject[] = [];
  const search: { active: HostSearchObject | null } = { active: null };
  const failing = new Set<string>();
  const noop = new Set<string>();
  const find = (localId: unknown) => searches.find((entry) => entry.localId === localId);
  const handlers: Record<string, (payload: any) => void> = {
    addSearchQuery: (payload) => {
      searches.unshift({
        id: null,
        type: null,
        live: false,
        status: false,
        results: [],
        total: null,
        inexact: false,
        collapse: false,
        dirty: false,
        unreadHits: 0,
        ...payload,
      });
    },
    setSearchActive: (payload) => {
      search.active = payload?.localId ? (find(payload.localId) ?? null) : null;
    },
    addSearchResult: (payload) => {
      const target = find(payload.localId);
      if (!target) return;
      target.id = payload.id;
      target.inexact = target.inexact || payload.inexact;
      target.total = payload.total;
      target.results.unshift({
        id: payload.resultId,
        result: payload.result,
        items: payload.items || {},
        total: payload.total,
      });
    },
    clearSearchResults: (payload) => {
      const target = find(payload.localId);
      if (target) target.results = [];
    },
    removeCurrentSearch: () => {
      const current = search.active;
      if (!current) return;
      search.active = null;
      const index = searches.indexOf(current);
      if (index >= 0) searches.splice(index, 1);
    },
  };
  const subscribers = new Set<(mutation: unknown, state: unknown) => void>();
  const store: HostVuexStore = {
    _mutations: Object.fromEntries(Object.keys(handlers).map((name) => [name, [() => {}]])),
    state: { transient: { searches, search } },
    _withCommit: vi.fn((fn: () => void) => fn()),
    commit: vi.fn((type: string, payload: unknown) => {
      if (failing.has(type)) throw new Error(`${type} exploded`);
      if (noop.has(type)) return;
      handlers[type]?.(payload);
      for (const fn of subscribers) fn({ type, payload }, store.state);
    }),
    subscribe: (fn) => {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
  };
  return { store, searches, search, failing, noop, find };
}

const item = (id: string) => ({ id, listing: { price: { amount: 1 } }, item: { name: id } });

describe('官方 store adapter：找相似的合成搜尋批次', () => {
  let bridge: MainWorldBridge;
  let teardown: () => void;
  let official: ReturnType<typeof createOfficialStore>;
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  const userSearch = (): HostSearchObject => official.find('search_1') as HostSearchObject;

  beforeEach(() => {
    official = createOfficialStore();
    official.store.commit('addSearchQuery', {
      localId: 'search_1',
      type: 'search',
      realm: 'pc',
      league: 'Covens',
    });
    official.store.commit('addSearchResult', {
      localId: 'search_1',
      resultId: 'result_1',
      id: 'abc123',
      result: ['u1', 'u2'],
      items: { u1: item('u1') },
      total: 2,
      inexact: false,
    });
    official.store.commit('setSearchActive', { localId: 'search_1' });
    bridge = setupTestMainWorldBridge('official-similar-search-adapter');
    teardown = initOfficialSimilarSearchAdapter(bridge, () => official.store);
    fetchSpy = vi.spyOn(window, 'fetch');
  });

  afterEach(() => {
    teardown();
    vi.restoreAllMocks();
  });

  const showBatch = (localId: string, ids: string[], total = ids.length) =>
    requestMainWorld('similar.show-batch', {
      localId,
      realm: 'pc',
      league: 'Covens',
      searchId: `q_${localId}`,
      items: ids.map(item),
      total,
    });

  it('建立合成搜尋、照給定順序渲染並設為顯示中；不發請求、不動使用者的搜尋', async () => {
    const outcome = await showBatch('poexd_similar_strict', ['b', 'a', 'c'], 37);

    expect(outcome).toEqual({
      ok: true,
      data: { localId: 'poexd_similar_strict', previousLocalId: 'search_1' },
    });
    const synthetic = official.find('poexd_similar_strict');
    expect(synthetic).toMatchObject({
      live: false,
      status: false,
      id: 'q_poexd_similar_strict',
      total: 37,
    });
    expect(synthetic?.results).toHaveLength(1);
    expect(synthetic?.results[0].result).toEqual(['b', 'a', 'c']);
    expect(Object.keys(synthetic?.results[0].items ?? {})).toEqual(['b', 'a', 'c']);
    expect(official.search.active?.localId).toBe('poexd_similar_strict');
    expect(userSearch().results[0].result).toEqual(['u1', 'u2']);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('官方以 removeCurrentSearch 移除顯示中的合成 search 時發事件；自己移除時不發', async () => {
    const removed: unknown[] = [];
    const stop = listenPoeEvent('poexd-similar-search-removed', (payload) => removed.push(payload));
    await showBatch('poexd_similar_strict', ['a']);
    await showBatch('poexd_similar_relaxed_1', ['b']);

    // 官方「清除」：移除顯示中的 relaxed_1
    official.store.commit('removeCurrentSearch', undefined);
    official.store.commit('clearSearchForm', undefined);
    expect(removed).toEqual([{ localId: 'poexd_similar_relaxed_1' }]);

    // 停在使用者的搜尋時清除不算
    await requestMainWorld('similar.activate', { localId: 'search_1' });
    official.store.commit('removeCurrentSearch', undefined);
    expect(removed).toHaveLength(1);

    // 自己的 restore 也用 removeCurrentSearch，不回報
    await requestMainWorld('similar.restore', { localIds: ['poexd_similar_strict'] });
    expect(official.find('poexd_similar_strict')).toBeUndefined();
    expect(removed).toHaveLength(1);
    stop();
  });

  it('同一批再次顯示時換成新的結果，不累積批次', async () => {
    await showBatch('poexd_similar_all', ['a']);
    await showBatch('poexd_similar_all', ['c', 'a']);
    const synthetic = official.find('poexd_similar_all');
    expect(synthetic?.results.map((batch) => batch.result)).toEqual([['c', 'a']]);
    expect(official.searches.filter((entry) => entry.localId === 'poexd_similar_all')).toHaveLength(
      1,
    );
  });

  it('在批次與使用者的搜尋之間切換，結果保持原樣', async () => {
    await showBatch('poexd_similar_strict', ['a']);
    const second = await showBatch('poexd_similar_relaxed_1', ['b']);
    expect(second).toMatchObject({ data: { previousLocalId: 'poexd_similar_strict' } });

    expect(await requestMainWorld('similar.activate', { localId: 'search_1' })).toEqual({
      ok: true,
      data: null,
    });
    expect(official.search.active?.localId).toBe('search_1');
    await requestMainWorld('similar.activate', { localId: 'poexd_similar_strict' });
    expect(official.search.active?.localId).toBe('poexd_similar_strict');
    expect(official.find('poexd_similar_strict')?.results[0].result).toEqual(['a']);
    expect(userSearch().results[0].result).toEqual(['u1', 'u2']);

    // 官方「清除」以 removeCurrentSearch 移除了合成 search：回報「不存在」讓呼叫端以快取重建
    const missing = await requestMainWorld('similar.activate', { localId: 'poexd_similar_gone' });
    expect(missing).toMatchObject({ ok: false, code: SIMILAR_SEARCH_MISSING });
    expect(official.search.active?.localId).toBe('poexd_similar_strict');
  });

  it('similar.reorder 原地重排既有批次順序：不清空重建、不重送物品，ID 不符或切換失敗時回滾', async () => {
    await showBatch('poexd_similar_similarity', ['a', 'b', 'c']);
    const beforeBatchId = official.find('poexd_similar_similarity')?.results[0].id;
    const commitSpy = vi.mocked(official.store.commit);
    commitSpy.mockClear();

    const ok = await requestMainWorld('similar.reorder', {
      localId: 'poexd_similar_similarity',
      resultIds: ['c', 'a', 'b'],
    });
    expect(ok).toEqual({ ok: true, data: null });
    expect(official.find('poexd_similar_similarity')?.results[0].id).toBe(beforeBatchId);
    expect(official.find('poexd_similar_similarity')?.results[0].result).toEqual(['c', 'a', 'b']);
    // 已經在該批次上，不應呼叫 clearSearchResults / addSearchResult / setSearchActive
    expect(commitSpy).not.toHaveBeenCalled();

    // 不符既有已快取物品集合時拒絕，保留原本順序（讓呼叫端退回 show-batch）
    const mismatch = await requestMainWorld('similar.reorder', {
      localId: 'poexd_similar_similarity',
      resultIds: ['c', 'a', 'missing'],
    });
    expect(mismatch).toMatchObject({ ok: false, code: 'SIMILAR_REORDER_FAILED' });
    expect(official.find('poexd_similar_similarity')?.results[0].result).toEqual(['c', 'a', 'b']);

    // 非合成搜尋與重複 ID 在驗證層與 adapter 層皆拒絕
    expect(
      await requestMainWorld('similar.reorder', {
        localId: 'search_1',
        resultIds: ['u2', 'u1'],
      }),
    ).toMatchObject({ ok: false, code: 'INVALID_REQUEST' });
    expect(
      await requestMainWorld('similar.reorder', {
        localId: 'poexd_similar_similarity',
        resultIds: ['a', 'a', 'b'],
      }),
    ).toMatchObject({ ok: false, code: 'INVALID_REQUEST' });
    expect(
      reorderSimilarSearch(
        { localId: 'poexd_similar_similarity', resultIds: ['a', 'a', 'b'] },
        official.store,
      ),
    ).toMatchObject({ success: false });

    // 從其他分頁原地重排並切回時，若 setSearchActive 失敗需完整還原原本順序
    await requestMainWorld('similar.activate', { localId: 'search_1' });
    official.failing.add('setSearchActive');
    const failedActivate = await requestMainWorld('similar.reorder', {
      localId: 'poexd_similar_similarity',
      resultIds: ['b', 'c', 'a'],
    });
    expect(failedActivate).toMatchObject({ ok: false, code: 'SIMILAR_REORDER_FAILED' });
    expect(official.find('poexd_similar_similarity')?.results[0].result).toEqual(['c', 'a', 'b']);
    expect(official.search.active?.localId).toBe('search_1');
  });

  it('reorder／show-batch 帶 sort 時寫到合成 search 的官方 sort（排序箭頭），失敗時一併還原', async () => {
    await requestMainWorld('similar.show-batch', {
      localId: 'poexd_similar_strict',
      realm: 'pc',
      league: 'Covens',
      searchId: 'q_strict',
      items: ['a', 'b'].map(item),
      total: 2,
      sort: {},
    });
    expect(official.find('poexd_similar_strict')?.sort).toEqual({});

    const sorted = await requestMainWorld('similar.reorder', {
      localId: 'poexd_similar_strict',
      resultIds: ['b', 'a'],
      sort: { 'stat.explicit.stat_1': 'desc' },
    });
    expect(sorted).toEqual({ ok: true, data: null });
    expect(official.find('poexd_similar_strict')?.sort).toEqual({ 'stat.explicit.stat_1': 'desc' });
    expect(userSearch().sort).toBeUndefined();

    // 沒帶 sort 時保留原本的 sort
    await requestMainWorld('similar.reorder', {
      localId: 'poexd_similar_strict',
      resultIds: ['a', 'b'],
    });
    expect(official.find('poexd_similar_strict')?.sort).toEqual({ 'stat.explicit.stat_1': 'desc' });

    // 切換失敗時 sort 也回到重排前
    await requestMainWorld('similar.activate', { localId: 'search_1' });
    official.failing.add('setSearchActive');
    const failed = await requestMainWorld('similar.reorder', {
      localId: 'poexd_similar_strict',
      resultIds: ['b', 'a'],
      sort: { price: 'asc' },
    });
    expect(failed).toMatchObject({ ok: false, code: 'SIMILAR_REORDER_FAILED' });
    expect(official.find('poexd_similar_strict')?.sort).toEqual({ 'stat.explicit.stat_1': 'desc' });

    // 多個欄位或不合法方向在驗證層拒絕
    for (const sort of [{ a: 'asc', b: 'desc' }, { a: 'up' }, ['a']]) {
      expect(
        await requestMainWorld('similar.reorder', {
          localId: 'poexd_similar_strict',
          resultIds: ['a', 'b'],
          sort: sort as never,
        }),
      ).toMatchObject({ ok: false, code: 'INVALID_REQUEST' });
    }
  });

  it('回到我的搜尋：移除所有合成搜尋並讓使用者的搜尋顯示', async () => {
    await showBatch('poexd_similar_strict', ['a']);
    await showBatch('poexd_similar_relaxed_1', ['b']);
    const outcome = await requestMainWorld('similar.restore', {
      localIds: ['poexd_similar_strict', 'poexd_similar_relaxed_1', 'search_1'],
      homeLocalId: 'search_1',
    });
    expect(outcome).toEqual({ ok: true, data: { restored: true } });
    expect(official.searches.map((entry) => entry.localId)).toEqual(['search_1']);
    expect(official.search.active?.localId).toBe('search_1');
    expect(userSearch().results[0].result).toEqual(['u1', 'u2']);
  });

  it('使用者的搜尋已不在時，只移除合成搜尋並回報沒有還原', async () => {
    await showBatch('poexd_similar_strict', ['a']);
    const outcome = await requestMainWorld('similar.restore', {
      localIds: ['poexd_similar_strict'],
      homeLocalId: 'search_9',
    });
    expect(outcome).toEqual({ ok: true, data: { restored: false } });
    expect(official.find('poexd_similar_strict')).toBeUndefined();
  });

  it('沒指定使用者的搜尋時，移除其餘合成搜尋後保留原本顯示中的官方搜尋', async () => {
    await showBatch('poexd_similar_strict', ['a']);
    await showBatch('poexd_similar_relaxed_1', ['b']);
    official.store.commit('removeCurrentSearch', undefined);
    official.store.commit('addSearchQuery', {
      localId: 'search_2',
      type: 'search',
      realm: 'pc',
      league: 'Covens',
    });
    official.store.commit('setSearchActive', { localId: 'search_2' });

    const outcome = await requestMainWorld('similar.restore', {
      localIds: ['poexd_similar_strict', 'poexd_similar_relaxed_1'],
    });
    expect(outcome).toEqual({ ok: true, data: { restored: true } });
    expect(official.search.active?.localId).toBe('search_2');
    expect(official.searches.map((entry) => entry.localId)).toEqual(['search_2', 'search_1']);
  });

  it('官方搜尋取代顯示中的合成搜尋時回報 replaced', async () => {
    await showBatch('poexd_similar_strict', ['a']);
    await showBatch('poexd_similar_relaxed_1', ['b']);
    const ids = ['poexd_similar_strict', 'poexd_similar_relaxed_1'];
    expect(await requestMainWorld('similar.state', { localIds: ids })).toEqual({
      ok: true,
      data: { activeLocalId: 'poexd_similar_relaxed_1', missing: [], replaced: false },
    });

    // 官方「搜尋」：移除目前的 search，再建立並顯示新的 search
    official.store.commit('removeCurrentSearch', undefined);
    official.store.commit('addSearchQuery', {
      localId: 'search_2',
      type: 'search',
      realm: 'pc',
      league: 'Covens',
    });
    official.store.commit('setSearchActive', { localId: 'search_2' });

    expect(await requestMainWorld('similar.state', { localIds: ids })).toEqual({
      ok: true,
      data: { activeLocalId: 'search_2', missing: ['poexd_similar_relaxed_1'], replaced: true },
    });
  });

  it('切回自己的搜尋不算被取代', async () => {
    await showBatch('poexd_similar_strict', ['a']);
    await requestMainWorld('similar.activate', { localId: 'search_1' });
    expect(
      await requestMainWorld('similar.state', { localIds: ['poexd_similar_strict'] }),
    ).toMatchObject({ data: { replaced: false, missing: [] } });
  });

  it('mutation 失敗時還原：移除建到一半的合成搜尋、使用者的搜尋保持顯示', async () => {
    official.failing.add('addSearchResult');
    const outcome = await showBatch('poexd_similar_strict', ['a']);
    expect(outcome).toMatchObject({ ok: false, code: 'SIMILAR_SHOW_BATCH_FAILED' });
    expect(official.find('poexd_similar_strict')).toBeUndefined();
    expect(official.search.active?.localId).toBe('search_1');
  });

  it('更新既有批次失敗時保留原本的結果', async () => {
    await showBatch('poexd_similar_all', ['a']);
    await requestMainWorld('similar.activate', { localId: 'search_1' });
    official.failing.add('setSearchActive');
    const outcome = await showBatch('poexd_similar_all', ['c']);
    expect(outcome).toMatchObject({ ok: false, code: 'SIMILAR_SHOW_BATCH_FAILED' });
    expect(official.find('poexd_similar_all')?.results.map((batch) => batch.result)).toEqual([
      ['a'],
    ]);
    expect(official.search.active?.localId).toBe('search_1');
  });

  it('接受官方的長 search id（壓縮後的查詢字串，常超過數百字）', async () => {
    const longId = `H4sIAAAAAAAAA${'x'.repeat(400)}`;
    const outcome = await requestMainWorld('similar.show-batch', {
      localId: 'poexd_similar_strict',
      realm: 'pc',
      league: 'Covens',
      searchId: longId,
      items: ['a'].map(item),
      total: 1,
    });
    expect(outcome).toMatchObject({ ok: true });
    expect(official.find('poexd_similar_strict')?.id).toBe(longId);
  });

  it('只接受 PoeXD 前綴的合成搜尋代碼；缺少官方 mutation 時依操作拒絕', async () => {
    const foreign = await showBatch('search_1', ['a']);
    expect(foreign).toMatchObject({ ok: false, code: 'INVALID_REQUEST' });

    const noId = await requestMainWorld('similar.show-batch', {
      localId: 'poexd_similar_x',
      realm: 'pc',
      league: 'Covens',
      searchId: 'q',
      items: [{ name: 'no id' } as unknown as { id: string }],
      total: 1,
    });
    expect(noId).toMatchObject({ ok: false, code: 'INVALID_REQUEST' });

    // 缺少 clearSearchResults 不阻擋建立新批次，只阻擋覆寫既有批次
    delete (official.store._mutations as Record<string, unknown>).clearSearchResults;
    expect(await showBatch('poexd_similar_strict', ['a'])).toMatchObject({ ok: true });
    const overwrite = await showBatch('poexd_similar_strict', ['b']);
    expect(overwrite).toMatchObject({ ok: false, code: 'SIMILAR_SHOW_BATCH_FAILED' });
    expect(official.find('poexd_similar_strict')?.results[0].result).toEqual(['a']);

    // 缺少 addSearchQuery 時建立新批次失敗
    delete (official.store._mutations as Record<string, unknown>).addSearchQuery;
    const created = await showBatch('poexd_similar_relaxed_1', ['c']);
    expect(created).toMatchObject({ ok: false, code: 'SIMILAR_SHOW_BATCH_FAILED' });
    expect(official.find('poexd_similar_relaxed_1')).toBeUndefined();
  });

  it('restore 失敗（中途拋錯、no-op 或切回失敗）時完整回滾', async () => {
    await showBatch('poexd_similar_strict', ['a']);
    await showBatch('poexd_similar_relaxed_1', ['b']);

    // removeCurrentSearch 為 no-op 時失敗並還原 active
    official.noop.add('removeCurrentSearch');
    const noopRestore = await requestMainWorld('similar.restore', {
      localIds: ['poexd_similar_strict', 'poexd_similar_relaxed_1'],
      homeLocalId: 'search_1',
    });
    expect(noopRestore).toMatchObject({ ok: false, code: 'SIMILAR_RESTORE_FAILED' });
    expect(official.searches.map((entry) => entry.localId)).toEqual([
      'poexd_similar_relaxed_1',
      'poexd_similar_strict',
      'search_1',
    ]);
    expect(official.search.active?.localId).toBe('poexd_similar_relaxed_1');
    official.noop.clear();

    // 切回 homeLocalId 失敗時不靜默吞錯，而是完整回滾
    const origCommit = official.store.commit;
    official.store.commit = vi.fn((type: string, payload: unknown) => {
      if (type === 'setSearchActive' && (payload as { localId?: string })?.localId === 'search_1') {
        throw new Error('activate home failed');
      }
      origCommit(type, payload);
    });
    const failedHome = await requestMainWorld('similar.restore', {
      localIds: ['poexd_similar_strict', 'poexd_similar_relaxed_1'],
      homeLocalId: 'search_1',
    });
    expect(failedHome).toMatchObject({ ok: false, code: 'SIMILAR_RESTORE_FAILED' });
    expect(official.searches.map((entry) => entry.localId)).toEqual([
      'poexd_similar_relaxed_1',
      'poexd_similar_strict',
      'search_1',
    ]);
    expect(official.search.active?.localId).toBe('poexd_similar_relaxed_1');
  });

  it('activate 與 clearSearchResults 為 no-op 時回報失敗並回滾', async () => {
    await showBatch('poexd_similar_all', ['a']);
    official.noop.add('setSearchActive');
    const badActivate = await requestMainWorld('similar.activate', { localId: 'search_1' });
    expect(badActivate).toMatchObject({ ok: false, code: 'SIMILAR_ACTIVATE_FAILED' });
    expect(official.search.active?.localId).toBe('poexd_similar_all');
    official.noop.clear();

    official.noop.add('clearSearchResults');
    const badOverwrite = await showBatch('poexd_similar_all', ['b']);
    expect(badOverwrite).toMatchObject({ ok: false, code: 'SIMILAR_SHOW_BATCH_FAILED' });
    expect(official.find('poexd_similar_all')?.results[0].result).toEqual(['a']);
  });

  it('store 為 null、缺 _withCommit、或 active 為 null 時不誤報 replaced', async () => {
    expect(readSimilarState(['poexd_similar_strict'], null)).toEqual({
      activeLocalId: null,
      missing: ['poexd_similar_strict'],
      replaced: false,
    });

    await showBatch('poexd_similar_strict', ['a']);
    // 合成搜尋消失但沒有官方搜尋接手（active === null）
    official.store.commit('removeCurrentSearch', undefined);
    expect(await requestMainWorld('similar.state', { localIds: ['poexd_similar_strict'] })).toEqual(
      {
        ok: true,
        data: { activeLocalId: null, missing: ['poexd_similar_strict'], replaced: false },
      },
    );

    const noWithCommit = { ...official.store, _withCommit: undefined } as unknown as HostVuexStore;
    expect(
      showSimilarBatch(
        {
          localId: 'poexd_similar_strict',
          realm: 'pc',
          league: 'Covens',
          searchId: 'q',
          items: [item('a')],
          total: 1,
        },
        noWithCommit,
      ),
    ).toEqual({ success: false, error: 'Vuex store unavailable' });
    expect(restoreUserSearch({ localIds: ['poexd_similar_strict'] }, null)).toEqual({
      success: false,
      error: 'Vuex store unavailable',
    });
  });
});

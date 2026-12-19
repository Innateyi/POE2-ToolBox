// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostSearchObject, HostVuexStore } from '@/entrypoints/main-world/host-types';
import { initOfficialLiveSearchAdapter } from '@/entrypoints/main-world/official-livesearch-adapter';
import { requestMainWorld } from '@/utils/cross-world-rpc';
import { setupTestMainWorldBridge } from './helpers/main-world-bridge-harness';

const LOCAL_ID = 'poexd_live_display';

interface TransientState {
  searches: HostSearchObject[];
  search: { active: HostSearchObject | null };
}

const emptyState = (): { transient: TransientState } => ({
  transient: { searches: [], search: { active: null } },
});

/** 只實作展示容器會用到的官方 mutation；`replaceState` 換掉整個 state，與新版頁框載入時一樣不發 mutation 通知 */
function createStore() {
  const store = {
    state: emptyState(),
    _mutations: Object.fromEntries(
      [
        'addSearchQuery',
        'setSearchActive',
        'showAdvancedSearch',
        'addSearchResult',
        'setItemForSearchResult',
        'resetActiveUnreadHits',
      ].map((name) => [name, [() => {}]]),
    ),
    _withCommit: (fn: () => void) => fn(),
    commit: vi.fn((type: string, payload: any) => {
      const transient = store.state.transient;
      if (type === 'addSearchQuery') transient.searches.unshift(payload);
      if (type === 'setSearchActive') transient.search.active = payload;
      if (type === 'addSearchResult') {
        const container = transient.searches.find((s) => s.localId === payload.localId);
        container?.results?.unshift({
          id: payload.resultId,
          result: payload.result,
          items: {},
          total: payload.total,
        });
      }
      if (type === 'setItemForSearchResult') {
        const container = transient.searches.find((s) => s.localId === payload.localId);
        const batch = container?.results?.find((b) => b.id === payload.id);
        if (batch) batch.items = { ...batch.items, [payload.itemId]: payload.itemData };
      }
    }),
    replaceState() {
      store.state = emptyState();
    },
  };
  return store;
}

const renderRequest = (batchId: string) => ({
  localId: LOCAL_ID,
  batchId,
  sourceSearchId: 'src_search',
  token: `token_${batchId}`,
  itemData: { id: `item_${batchId}`, item: { name: 'Test Bow' } },
  total: 1,
});

const containerOf = (store: ReturnType<typeof createStore>) =>
  store.state.transient.searches.find((s) => s.localId === LOCAL_ID);

describe('官方換掉 state 後重建展示容器', () => {
  let store: ReturnType<typeof createStore>;
  let teardown: () => void;

  beforeEach(() => {
    store = createStore();
    const bridge = setupTestMainWorldBridge('livesearch-container-restore-nonce');
    teardown = initOfficialLiveSearchAdapter(bridge, () => store as unknown as HostVuexStore);
  });

  afterEach(() => teardown());

  it('容器在 replaceState 後消失時，渲染會以原本的聯盟與 realm 重建容器並放入結果', async () => {
    await requestMainWorld('livesearch.ensure-container', {
      localId: LOCAL_ID,
      league: 'Conquerors of Wraeclast',
      realm: 'poe2',
      resetResults: true,
    });
    store.replaceState();

    const outcome = await requestMainWorld('livesearch.render-result', renderRequest('batch_1'));

    expect(outcome).toEqual({ ok: true, data: null });
    const container = containerOf(store);
    expect(container).toMatchObject({ league: 'Conquerors of Wraeclast', realm: 'poe2' });
    expect(store.state.transient.search.active).toBe(container);
    expect(container?.results?.[0]?.items).toHaveProperty('item_batch_1');
  });

  it('同步總數與重置未讀也會先重建容器', async () => {
    await requestMainWorld('livesearch.ensure-container', {
      localId: LOCAL_ID,
      league: 'Standard',
      realm: 'pc',
    });

    store.replaceState();
    expect(
      await requestMainWorld('livesearch.sync-total', { localId: LOCAL_ID, total: 3 }),
    ).toEqual({ ok: true, data: null });
    expect(containerOf(store)?.total).toBe(3);

    store.replaceState();
    expect(await requestMainWorld('livesearch.reset-unread', { localId: LOCAL_ID })).toEqual({
      ok: true,
      data: null,
    });
    expect(store.commit).toHaveBeenLastCalledWith('resetActiveUnreadHits', undefined);
  });

  it('從沒建立過的容器不會被憑空建立', async () => {
    const outcome = await requestMainWorld('livesearch.render-result', renderRequest('batch_1'));

    expect(outcome).toMatchObject({ ok: false, code: 'RENDER_RESULT_FAILED' });
    expect(store.state.transient.searches).toEqual([]);
  });
});

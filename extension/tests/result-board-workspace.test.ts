// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.pathofexile.com/trade/search/Standard" }
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import {
  createFakeResultBoardWorkspaceHost,
  type FakeResultBoardWorkspaceHost,
  type FakeResultBoardWorkspaceHostState,
} from '@/components/sidebar/result-board-workspace/fake-host';
import {
  createResultBoardWorkspace,
  type ResultBoardWorkspace,
} from '@/components/sidebar/result-board-workspace/workspace';
import { STASH_COPY_FEEDBACK_MS } from '@/components/sidebar/result-board-workspace/actions';
import { DEFAULT_SEARCH_DEBOUNCE_MS } from '@/components/sidebar/composables/useDebouncedSearch';
import { flushPromises } from './helpers/vue-test';
import { rawResult } from './helpers/result-board-fixtures';

const workspaces: ResultBoardWorkspace[] = [];

function setup(overrides: Partial<FakeResultBoardWorkspaceHostState> = {}): {
  host: FakeResultBoardWorkspaceHost;
  ws: ResultBoardWorkspace;
} {
  const host = createFakeResultBoardWorkspaceHost(overrides);
  const ws = createResultBoardWorkspace(host, { version: 'poe1' });
  workspaces.push(ws);
  return { host, ws };
}

/** 兩位賣家：Alice 三件（同一倉庫分頁）、Bob 一件 */
function sampleEntries(searchId = 'search-1') {
  return [
    rawResult({ id: 'a1', account: 'Alice#1', searchId, stash: { name: 'Shop', x: 0, y: 0 } }),
    rawResult({ id: 'a2', account: 'Alice#1', searchId, stash: { name: 'Shop', x: 1, y: 0 } }),
    rawResult({ id: 'a3', account: 'Alice#1', searchId, stash: { name: 'Shop', x: 2, y: 0 } }),
    rawResult({ id: 'b1', account: 'Bob#2', searchId, instantBuyout: false }),
  ];
}

const nonNullSyncs = (host: FakeResultBoardWorkspaceHost) =>
  host.state.officialSyncs.filter((sync) => sync !== null);
const nullSyncs = (host: FakeResultBoardWorkspaceHost) =>
  host.state.officialSyncs.filter((sync) => sync === null).length;

afterEach(() => {
  workspaces.splice(0).forEach((ws) => ws.dispose());
  vi.useRealTimers();
});

describe('Result Board Workspace', () => {
  it('短路：沒有側邊欄、面板或官方過濾時不投影、不載入匯率與字典', async () => {
    const { host, ws } = setup();
    host.ingest(sampleEntries());
    await flushPromises();

    expect(ws.projection.view.value).toBeNull();
    expect(host.state.rateRequests).toEqual([]);
    expect(host.state.dictionaryLoads).toEqual([]);

    ws.surfaces.attachSidebar();
    await flushPromises();

    expect(ws.projection.view.value?.filteredEntries.map((entry) => entry.id)).toEqual([
      'a1',
      'a2',
      'a3',
      'b1',
    ]);
    expect(host.state.rateRequests).toEqual([{ version: 'poe1', league: 'Standard' }]);
  });

  it('側邊欄與官方面板共用同一份投影', async () => {
    const { host, ws } = setup();
    host.ingest(sampleEntries());
    await flushPromises();
    ws.surfaces.attachSidebar();
    expect(ws.official.showPanel('secondary')).toBe(true);
    await flushPromises();

    const view = ws.projection.view.value;
    expect(ws.official.secondaryView.value?.matchedCount).toBe(view?.filteredEntries.length);

    ws.filters.store.setInstantOnly(true, 'official');
    await flushPromises();

    expect(ws.projection.view.value?.filteredEntries.map((entry) => entry.id)).toEqual([
      'a1',
      'a2',
      'a3',
    ]);
    expect(ws.official.secondaryView.value?.matchedCount).toBe(3);
    expect(host.state.dictionaryLoads).toEqual(['poe1']);
  });

  it('官方面板設定篩選即進入 direct 並同步橫條；清空後退回 none 只清除一次', async () => {
    const { host, ws } = setup();
    host.ingest(sampleEntries());
    await flushPromises();
    const nullsBefore = nullSyncs(host);

    ws.filters.store.setInstantOnly(true, 'official');
    await flushPromises();

    expect(ws.official.mode.value).toBe('direct');
    expect([...(nonNullSyncs(host).at(-1)?.matchedIds ?? [])].sort()).toEqual(['a1', 'a2', 'a3']);

    ws.filters.store.setInstantOnly(false, 'official');
    await flushPromises();

    expect(ws.official.mode.value).toBe('none');
    expect(nullSyncs(host)).toBe(nullsBefore + 1);
    expect(host.state.officialSyncs.at(-1)).toBeNull();
  });

  it('官方關鍵字仍在防抖時維持 direct，到期才套用；閒置時側邊欄輸入不觸發官方同步', async () => {
    const { host, ws } = setup();
    host.ingest([
      rawResult({ id: 'v1', account: 'Alice#1', name: 'Victory Nock' }),
      rawResult({ id: 'g1', account: 'Bob#2', name: 'Gale Horn' }),
    ]);
    await flushPromises();
    const syncsBefore = host.state.officialSyncs.length;

    ws.filters.store.setKeyword('V', 'sidebar');
    await nextTick();
    ws.filters.store.setKeyword('', 'sidebar');
    await nextTick();
    expect(host.state.officialSyncs).toHaveLength(syncsBefore);

    vi.useFakeTimers();
    ws.filters.store.setKeyword('Victory', 'official');
    await nextTick();
    vi.advanceTimersByTime(DEFAULT_SEARCH_DEBOUNCE_MS - 50);
    await nextTick();
    expect(ws.official.mode.value).toBe('direct');
    expect(nonNullSyncs(host)).toEqual([]);

    vi.advanceTimersByTime(50);
    await nextTick();
    expect(ws.official.mode.value).toBe('direct');
    expect([...(nonNullSyncs(host).at(-1)?.matchedIds ?? [])]).toEqual(['v1']);

    ws.filters.store.setKeyword('', 'official');
    await nextTick();
    await nextTick();
    expect(ws.official.mode.value).toBe('none');
    expect(host.state.officialSyncs.at(-1)).toBeNull();
  });

  it('只有投影用到的篩選欄位變動才重算：輸入中的關鍵字與勾選不重建投影', async () => {
    const { host, ws } = setup();
    host.ingest(sampleEntries());
    await flushPromises();
    ws.surfaces.attachSidebar();
    await flushPromises();
    const before = ws.projection.view.value;
    expect(before).not.toBeNull();

    vi.useFakeTimers();
    ws.filters.store.setKeyword('Shop', 'sidebar');
    ws.filters.store.setModPickerQuery('Life');
    ws.filters.store.togglePickedId('a1');
    await nextTick();
    expect(ws.projection.view.value).toBe(before);

    vi.advanceTimersByTime(DEFAULT_SEARCH_DEBOUNCE_MS);
    await nextTick();
    expect(ws.projection.view.value).not.toBe(before);
    const afterKeyword = ws.projection.view.value;

    ws.filters.store.setInstantOnly(true, 'sidebar');
    await nextTick();
    expect(ws.projection.view.value).not.toBe(afterKeyword);
  });

  it('側邊欄關閉不影響官方 direct 過濾', async () => {
    const { host, ws } = setup();
    host.ingest(sampleEntries());
    await flushPromises();
    ws.surfaces.attachSidebar();
    ws.official.toggleSellerFilter();
    await flushPromises();
    const syncsBefore = host.state.officialSyncs.length;

    ws.surfaces.detachSidebar();
    await flushPromises();

    expect(ws.official.mode.value).toBe('direct');
    expect(ws.official.sellerStripView.value).not.toBeNull();
    expect(host.state.officialSyncs.slice(syncsBefore)).not.toContain(null);
  });

  it('官方「同賣家」開關啟用賣家數量篩選並顯示內嵌賣家帶', async () => {
    const { host, ws } = setup();
    host.ingest(sampleEntries());
    await flushPromises();

    ws.official.toggleSellerFilter();
    await flushPromises();

    expect(ws.official.mode.value).toBe('direct');
    expect(ws.filters.sellerFilterActive.value).toBe(true);
    expect(ws.official.sellerStripView.value?.sellers.map((seller) => seller.account)).toEqual([
      'Alice#1',
    ]);
    expect(host.state.quickFilterButtons.at(-1)).toMatchObject({
      sellerFilterActive: true,
      sellerThreshold: 2,
    });
  });

  it('側邊欄關閉時解除同步模式與鎖定賣家，官方過濾只清除一次', async () => {
    const { host, ws } = setup();
    host.ingest(sampleEntries());
    ws.surfaces.attachSidebar();
    ws.filters.store.setInstantOnly(true, 'sidebar');
    await flushPromises();

    ws.official.toggleSidebarSync();
    ws.sellers.select('Alice#1');
    await flushPromises();
    expect(ws.official.mode.value).toBe('sidebar-sync');
    expect(nonNullSyncs(host).length).toBeGreaterThan(0);
    const nullsBefore = nullSyncs(host);

    ws.surfaces.detachSidebar();
    await flushPromises();

    expect(ws.official.mode.value).toBe('none');
    expect(ws.state.filters.value.selectedSellerAccount).toBeNull();
    expect(nullSyncs(host)).toBe(nullsBefore + 1);
    expect(ws.projection.view.value).toBeNull();
  });

  it('找相似合成批次期間不開面板、不切換賣家篩選、隱藏賣家帶', async () => {
    const { host, ws } = setup();
    host.ingest(sampleEntries());
    await flushPromises();
    ws.official.toggleSellerFilter();
    ws.official.showPanel('seller-count');
    await flushPromises();
    expect(ws.official.sellerStripView.value).not.toBeNull();

    host.setSimilarBatchActive(true);
    await flushPromises();

    expect(ws.official.openPanel.value).toBeNull();
    expect(ws.official.sellerStripView.value).toBeNull();
    expect(ws.official.showPanel('secondary')).toBe(false);
    ws.official.toggleSellerFilter();
    expect(ws.filters.sellerFilterActive.value).toBe(true);

    host.setSimilarBatchActive(false);
    await flushPromises();
    expect(ws.official.sellerStripView.value).not.toBeNull();
  });

  it('換搜尋時關閉面板並重設展開與勾選', async () => {
    const { host, ws } = setup();
    host.ingest(sampleEntries());
    await flushPromises();
    ws.surfaces.attachSidebar();
    ws.official.showPanel('secondary');
    ws.selection.togglePicked(ws.projection.view.value!.filteredEntries[0]!);
    await flushPromises();
    expect(ws.state.filters.value.unpickedIds.has('a1')).toBe(true);

    host.ingest(sampleEntries('search-2'), 'search-2');
    await flushPromises();

    expect(ws.official.openPanel.value).toBeNull();
    expect(ws.state.filters.value.unpickedIds.size).toBe(0);
    expect(ws.state.session.value.searchId).toBe('search-2');
  });

  describe('偏好', () => {
    it('讀回前使用者已選的批次載入量不被儲存值覆寫', async () => {
      const { host, ws } = setup({ deferPrefs: true, storedPrefs: { loadPreset: 'all' } });

      ws.loading.selectPreset(30);
      host.resolvePrefs();
      await flushPromises();

      expect(ws.state.filters.value.loadPreset).toBe(30);
      expect(host.state.savedPrefs).toEqual([{ key: 'loadPreset', value: 30 }]);
      expect(host.state.loads).toEqual([{ batches: 3 }]);
    });

    it('讀回儲存的批次載入量；側邊欄打開時套用隱藏已售出與搜尋列', async () => {
      const { host, ws } = setup({
        storedPrefs: { loadPreset: 50, hideSold: true, searchVisible: true },
      });
      await flushPromises();

      expect(ws.state.filters.value.loadPreset).toBe(50);
      expect(ws.state.filters.value.hideSold).toBe(false);
      expect(ws.prefs.searchVisible.value).toBe(false);

      ws.surfaces.attachSidebar();
      expect(ws.state.filters.value.hideSold).toBe(true);
      expect(ws.prefs.searchVisible.value).toBe(true);
      expect(host.state.savedPrefs).toEqual([]);
    });

    it('每次打開側邊欄重新讀取，反映其他分頁的變更', async () => {
      const { host, ws } = setup({ storedPrefs: { hideSold: false } });
      ws.surfaces.attachSidebar();
      await flushPromises();
      expect(ws.state.filters.value.hideSold).toBe(false);
      ws.surfaces.detachSidebar();

      host.state.storedPrefs = { hideSold: true, loadPreset: 20 };
      ws.surfaces.attachSidebar();
      await flushPromises();

      expect(ws.state.filters.value.hideSold).toBe(true);
      expect(ws.state.filters.value.loadPreset).toBe(20);
    });

    it('官方直接模式下側邊欄打開不覆寫官方面板的隱藏已售出', async () => {
      const { host, ws } = setup({ storedPrefs: { hideSold: true } });
      host.ingest(sampleEntries());
      ws.filters.store.setInstantOnly(true, 'official');
      await flushPromises();

      ws.surfaces.attachSidebar();
      expect(ws.state.filters.value.hideSold).toBe(false);
    });

    it('變更直接寫回儲存', async () => {
      const { host, ws } = setup();
      await flushPromises();

      ws.prefs.setHideSold(true);
      ws.prefs.setSearchVisible(true);

      expect(ws.state.filters.value.hideSold).toBe(true);
      expect(host.state.savedPrefs).toEqual([
        { key: 'hideSold', value: true },
        { key: 'searchVisible', value: true },
      ]);
    });
  });

  describe('動作', () => {
    it('定位、釘選失敗以錯誤提示告知', () => {
      const { host, ws } = setup({ locateResult: false, pinResult: false });

      ws.actions.locate('a1');
      ws.actions.pin('a1');

      expect(host.state.located).toEqual(['a1']);
      expect(host.state.pinned).toEqual(['a1']);
      expect(host.state.toasts).toEqual([
        { message: 'resultBoard.locateFailed', tone: 'error' },
        { message: 'resultBoard.pinUnavailable', tone: 'error' },
      ]);
    });

    it('隱藏鎖定中的賣家時一併解除鎖定', async () => {
      const { host, ws } = setup();
      host.ingest(sampleEntries());
      ws.sellers.select('Alice#1');

      ws.sellers.hide('Alice#1');

      expect(ws.state.session.value.hiddenAccounts.has('Alice#1')).toBe(true);
      expect(ws.state.filters.value.selectedSellerAccount).toBeNull();
    });

    it('跳到賣家時把門檻降到該賣家件數並提示', async () => {
      const { host, ws } = setup();
      host.ingest(sampleEntries());
      ws.surfaces.attachSidebar();
      ws.filters.store.setSellerThreshold(5, 'sidebar');
      await flushPromises();

      ws.sellers.focus('Alice#1');

      expect(ws.state.filters.value.itemMinSellerCount).toBe(3);
      expect(host.state.toasts).toEqual([
        { message: 'resultBoard.minCountLowered', tone: 'default', params: { count: 3 } },
      ]);
      expect(ws.expansion.isSellerExpanded('Alice#1')).toBe(true);
    });

    it('手動複製成功才亮「已複製」，逾時後熄滅；失敗只提示錯誤', async () => {
      vi.useFakeTimers();
      const { host, ws } = setup();
      const target = { entryId: 'a1', partKey: 'p0' };

      await ws.selection.stashCopy.copy('"Shop"', target);
      expect(host.state.clipboard).toEqual(['"Shop"']);
      expect(ws.selection.stashCopy.copied.value).toEqual(target);
      expect(host.state.toasts.at(-1)).toEqual({
        message: 'resultBoard.regex.copied',
        tone: 'success',
      });

      vi.advanceTimersByTime(STASH_COPY_FEEDBACK_MS);
      expect(ws.selection.stashCopy.copied.value).toBeNull();

      host.state.clipboardRejects = true;
      await ws.selection.stashCopy.copy('"Shop"', target);
      expect(ws.selection.stashCopy.copied.value).toBeNull();
      expect(host.state.toasts.at(-1)).toEqual({
        message: 'resultBoard.regex.copyFailed',
        tone: 'error',
      });
    });

    it('前往倉庫分頁抵達後自動複製搜尋字串並亮起「已複製」', async () => {
      const { host, ws } = setup();
      host.ingest(sampleEntries());
      ws.surfaces.attachSidebar();
      await flushPromises();
      const alice = ws.projection.view.value!.filteredEntries.filter(
        (entry) => entry.seller.account === 'Alice#1',
      );

      await ws.actions.travelEntries(alice);
      await flushPromises();

      expect(host.state.travelled).toHaveLength(1);
      expect(host.state.clipboard).toHaveLength(1);
      expect(ws.selection.stashCopy.copied.value?.entryId).toBe(host.state.travelled[0]);
    });

    it('前往失敗時提示原因；剪貼簿被拒絕時改提示手動複製', async () => {
      const { host, ws } = setup({ travelOutcome: 'unavailable' });
      host.ingest(sampleEntries());
      ws.surfaces.attachSidebar();
      await flushPromises();
      const alice = ws.projection.view.value!.filteredEntries.slice(0, 3);

      await ws.actions.travelEntries(alice);
      expect(host.state.toasts.at(-1)?.tone).toBe('error');
      expect(host.state.clipboard).toEqual([]);

      host.state.travelOutcome = 'travelled';
      host.state.clipboardRejects = true;
      await ws.actions.travelEntries(alice);
      await flushPromises();
      expect(host.state.toasts.at(-1)).toEqual({
        message: 'resultBoard.regex.autoCopyFocusHint',
        tone: 'default',
      });
    });
  });

  it('側邊欄打開期間才監聽釘選；關閉後從官方排序、全部收合重新開始', async () => {
    const { host, ws } = setup();
    host.ingest(sampleEntries());
    await flushPromises();
    expect(host.state.pinnedSubscriptions).toBe(0);

    ws.surfaces.attachSidebar();
    host.setPinnedIds(['a1']);
    ws.projection.setSortMode('price-desc');
    ws.expansion.expandSeller('Alice#1');
    expect(host.state.pinnedSubscriptions).toBe(1);
    expect(ws.actions.isPinned('a1')).toBe(true);

    ws.surfaces.detachSidebar();
    expect(host.state.pinnedSubscriptions).toBe(0);
    expect(ws.actions.isPinned('a1')).toBe(false);
    expect(ws.projection.sortMode.value).toBe('official');
    expect(ws.expansion.isSellerExpanded('Alice#1')).toBe(false);
  });

  it('dispose 後取消所有訂閱，不再回應狀態變化', async () => {
    const { host, ws } = setup();
    ws.surfaces.attachSidebar();
    expect(host.state.pinnedSubscriptions).toBe(1);

    ws.dispose();
    host.ingest(sampleEntries());
    await nextTick();

    expect(host.state.pinnedSubscriptions).toBe(0);
    expect(ws.state.session.value.ledger.entries).toEqual([]);
  });
});

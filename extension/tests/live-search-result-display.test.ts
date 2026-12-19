// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  syncDisplayTotal,
  trimOldestBatches,
} from '@/entrypoints/main-world/official-livesearch-adapter';
import type { HostSearchObject, HostVuexStore } from '@/entrypoints/main-world/host-types';
import {
  RESULT_DISPLAY_STYLE_ID,
  RESULT_SOURCE_BADGE_CLASS,
  createLiveSearchResultDisplay,
} from '@/entrypoints/content/logic/live-search-result-display';
import { PAGE_GUIDE_MOCK_ATTR, TRADE_RESULTS_SELECTOR } from '@/utils/trade-results-root';
import {
  buildFakeTradeResults,
  buildFallbackDevOwners,
} from '@/entrypoints/content/logic/live-search-dev-fixtures';
import { LiveSearchPrimaryRuntime } from '@/entrypoints/content/logic/live-search-primary-runtime';
import type {
  HostCommandOutcome,
  ILiveSearchHostClient,
  RenderResultOptions,
} from '@/entrypoints/content/logic/live-search-host-client';
import { requestMainWorld } from '@/utils/cross-world-rpc';
import type { SyncTotalOptions } from '@/entrypoints/content/logic/live-search-host-client';
import { setupTestMainWorldBridge } from './helpers/main-world-bridge-harness';
import { createInMemoryPreferencesStorage, createPreferencesModule } from '@/utils/preferences';

function makeStore(): HostVuexStore {
  return {
    _withCommit: (fn) => fn(),
    commit: vi.fn(),
  };
}

function makeContainer(ids: string[]): HostSearchObject {
  return {
    localId: 'display',
    type: 'live',
    live: true,
    status: true,
    realm: 'pc',
    league: 'Standard',
    results: ids.map((id) => ({ id, result: [`t_${id}`], total: 1 })),
    total: ids.length,
    inexact: false,
    collapse: false,
    dirty: false,
    unreadHits: 0,
  };
}

describe('trimOldestBatches（展示筆數上限）', () => {
  it('新批次在前端時，從尾端淘汰最舊者', () => {
    const container = makeContainer(['n', 'a', 'b', 'c']);
    expect(trimOldestBatches(makeStore(), container, 'n', 2)).toBe(2);
    expect(container.results.map((b) => b.id)).toEqual(['n', 'a']);
  });

  it('新批次在尾端時，從前端淘汰最舊者', () => {
    const container = makeContainer(['a', 'b', 'c', 'n']);
    expect(trimOldestBatches(makeStore(), container, 'n', 3)).toBe(1);
    expect(container.results.map((b) => b.id)).toEqual(['b', 'c', 'n']);
  });

  it('未超過上限或上限無效時不變更', () => {
    const container = makeContainer(['n', 'a']);
    expect(trimOldestBatches(makeStore(), container, 'n', 5)).toBe(0);
    expect(trimOldestBatches(makeStore(), container, 'n', undefined)).toBe(0);
    expect(trimOldestBatches(makeStore(), container, 'n', 0)).toBe(0);
    expect(container.results).toHaveLength(2);
  });
});

describe('render payload maxResults (Cross-World RPC seam)', () => {
  const base = {
    localId: 'l',
    batchId: 'b',
    sourceSearchId: 's',
    token: 't',
    itemData: { id: 'x' },
    total: 1,
  };

  it('保留合法的正整數上限並拒絕非法上限', async () => {
    const bridge = setupTestMainWorldBridge('result-display-max-results-nonce');
    let capturedMaxResults: number | undefined;
    const unsub = bridge.handle('livesearch.render-result', (payload) => {
      capturedMaxResults = payload.maxResults;
      return null;
    });

    const okOutcome = await requestMainWorld('livesearch.render-result', {
      ...base,
      maxResults: 100,
    });
    expect(okOutcome).toEqual({ ok: true, data: null });
    expect(capturedMaxResults).toBe(100);

    const invalidOutcome = await requestMainWorld('livesearch.render-result', {
      ...base,
      maxResults: -1,
    });
    expect(invalidOutcome).toMatchObject({ ok: false, code: 'INVALID_REQUEST' });
    unsub();
  });
});

function createTradeResultsDom(parent: Element = document.body, opts?: { guideMock?: boolean }) {
  const results = document.createElement('div');
  results.className = 'results';
  if (opts?.guideMock) {
    results.setAttribute(PAGE_GUIDE_MOCK_ATTR, 'true');
  }
  parent.appendChild(results);

  const addRow = (id: string) => {
    const rs = document.createElement('div');
    rs.className = 'resultset';
    const row = document.createElement('div');
    row.className = 'row';
    row.setAttribute('data-id', id);
    const left = document.createElement('div');
    left.className = 'left';
    const right = document.createElement('div');
    right.className = 'right';
    const details = document.createElement('div');
    details.className = 'details';
    const price = document.createElement('div');
    price.className = 'price';
    price.textContent = '10 div';
    details.appendChild(price);
    right.appendChild(details);
    row.appendChild(left);
    row.appendChild(right);
    rs.appendChild(row);
    results.appendChild(rs);
    return { rs, row, left, details };
  };

  return { results, addRow };
}

describe('LiveSearch Result Display（結果展示、篩選與來源標籤）', () => {
  afterEach(() => {
    document.body.replaceChildren();
    document.getElementById(RESULT_DISPLAY_STYLE_ID)?.remove();
  });

  it('記錄結果、預估與讀取顯示筆數、以單一 <style> 依連線隱藏非目標列（含跳脫與排除導覽示意列）', () => {
    const { addRow } = createTradeResultsDom();
    const mockDom = createTradeResultsDom(document.body, { guideMock: true });
    addRow('a1');
    addRow('b1');
    addRow('a"2');
    mockDom.addRow('b1');

    const display = createLiveSearchResultDisplay({ document });
    expect(display.totalCount()).toBe(0);
    expect(display.displayTotal()).toBe(0);
    expect(display.getOwnerCounts()).toEqual({});
    expect(display.getFilter()).toBeNull();

    expect(display.projectDisplayTotal('tok1#a1', 'k1', 2)).toBe(1);
    display.record('a1', 'k1', 10, 'tok1#a1');
    display.record('b1', 'k2', 10, 'tok2#b1');
    display.record('a"2', 'k1', 10, 'tok3#a"2');

    expect(display.totalCount()).toBe(3);
    expect(display.displayTotal()).toBe(3);
    expect(display.countFor('k1')).toBe(2);
    expect(display.countFor('k2')).toBe(1);
    expect(display.getOwnerCounts()).toEqual({ k1: 2, k2: 1 });
    expect(display.projectDisplayTotal('tok4#c1', 'k2', 3)).toBe(3);

    display.setFilter('k2');
    expect(display.getFilter()).toBe('k2');
    expect(display.displayTotal()).toBe(1);
    expect(display.totalCount()).toBe(3);
    expect(display.projectDisplayTotal('tok4#c1', 'k2', 3)).toBe(2);

    const style = document.getElementById(RESULT_DISPLAY_STYLE_ID);
    expect(style).not.toBeNull();
    const css = style?.textContent ?? '';
    expect(css).toContain(TRADE_RESULTS_SELECTOR);
    expect(css).toContain('.row[data-id="a1"]');
    expect(css).toContain('.row[data-id="a\\"2"]');
    expect(css).not.toContain('.row[data-id="b1"]');
    expect(css).toContain('> .left > .copy');
    expect(css).toContain('> .left > .searchBy');
    expect(css).toContain('poexd-left-actions--secondary');
    expect(css).toContain('bottom: 34px !important');
    expect(css).toContain('bottom: 68px !important');
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}/);

    // 取消篩選後移除 display:none 隱藏規則，但保留單一 <style> 的靜態標籤樣式
    display.setFilter(null);
    expect(display.getFilter()).toBeNull();
    expect(display.displayTotal()).toBe(3);
    const styleAfterClearFilter = document.getElementById(RESULT_DISPLAY_STYLE_ID);
    expect(styleAfterClearFilter).not.toBeNull();
    expect(styleAfterClearFilter?.textContent).not.toContain('display:none');

    display.dispose();
    expect(document.getElementById(RESULT_DISPLAY_STYLE_ID)).toBeNull();
  });

  it('在真實結果列掛載來源標籤（略過導覽示意列），點擊可切換篩選並同步更新 data-active 與隱藏規則', () => {
    const { addRow } = createTradeResultsDom();
    const mockDom = createTradeResultsDom(document.body, { guideMock: true });
    const { row: rowA } = addRow('item-1');
    const { row: rowB } = addRow('item-2');
    const { row: mockRow } = mockDom.addRow('item-1');

    const onSelectOwner = vi.fn((owner: string) => {
      display.setFilter(display.getFilter() === owner ? null : owner);
    });
    const display = createLiveSearchResultDisplay({
      document,
      onSelectOwner,
      formatTooltip: (name) => `來源：${name}`,
    });

    display.setSourceNames(
      new Map([
        ['k1', '神聖衣監聽'],
        ['k2', '獵首監聽'],
      ]),
    );
    display.record('item-1', 'k1', 10, 'tok1#item-1');
    display.record('item-2', 'k2', 10, 'tok2#item-2');

    const badgeA = rowA.querySelector<HTMLButtonElement>(`:scope > .${RESULT_SOURCE_BADGE_CLASS}`);
    const badgeB = rowB.querySelector<HTMLButtonElement>(`:scope > .${RESULT_SOURCE_BADGE_CLASS}`);
    expect(badgeA?.textContent).toBe('神聖衣監聽');
    expect(badgeA?.getAttribute('title')).toBe('來源：神聖衣監聽');
    expect(badgeA?.hasAttribute('data-active')).toBe(false);
    expect(badgeB?.textContent).toBe('獵首監聽');
    expect(mockRow.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)).toBeNull();

    // 點擊標籤立即觸發篩選並同步更新 data-active 與隱藏規則
    badgeA?.click();
    expect(onSelectOwner).toHaveBeenCalledWith('k1');
    expect(badgeA?.getAttribute('data-active')).toBe('true');
    expect(badgeB?.hasAttribute('data-active')).toBe(false);
    const styleText = document.getElementById(RESULT_DISPLAY_STYLE_ID)?.textContent ?? '';
    expect(styleText).toContain('.row[data-id="item-2"]');
    expect(styleText).not.toContain('.row[data-id="item-1"]');

    // 再點一次取消篩選，data-active 與隱藏規則同步解除
    badgeA?.click();
    expect(badgeA?.hasAttribute('data-active')).toBe(false);
    expect(document.getElementById(RESULT_DISPLAY_STYLE_ID)?.textContent).not.toContain(
      'display:none',
    );

    display.dispose();
  });

  it('maxResults 淘汰同步移除篩選與標籤歸屬（含殘留 DOM 標籤清理），同 itemId 多筆時由最新存活者持有', () => {
    const { addRow } = createTradeResultsDom();
    const { row: rowA } = addRow('item-a');
    const { row: rowB } = addRow('item-b');
    const { row: rowC } = addRow('item-c');

    const display = createLiveSearchResultDisplay({ document });
    display.setSourceNames(
      new Map([
        ['k1', '連線一'],
        ['k2', '連線二'],
        ['k3', '連線三'],
      ]),
    );

    // 同一個 item-a 先後由 k1、k2 命中，limit=2 時兩筆皆存活，標籤歸最新存活者 k2
    display.record('item-a', 'k1', 2, 'tok1#item-a');
    expect(rowA.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)?.textContent).toBe('連線一');

    display.record('item-a', 'k2', 2, 'tok2#item-a');
    expect(display.totalCount()).toBe(2);
    expect(rowA.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)?.textContent).toBe('連線二');

    // 新增 item-b 淘汰 tok1#item-a，但 tok2#item-a 仍存活，所以 item-a 仍歸 k2 且標籤保留
    display.record('item-b', 'k3', 2, 'tok3#item-b');
    expect(display.countFor('k1')).toBe(0);
    expect(display.countFor('k2')).toBe(1);
    expect(display.countFor('k3')).toBe(1);
    expect(rowA.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)?.textContent).toBe('連線二');
    expect(rowB.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)?.textContent).toBe('連線三');

    // 新增 item-c 淘汰最後一筆存活的 tok2#item-a：計數、篩選歸屬與殘留 DOM 標籤一併清除
    display.setFilter('k3');
    display.record('item-c', 'k3', 2, 'tok4#item-c');
    expect(display.countFor('k2')).toBe(0);
    expect(display.totalCount()).toBe(2);
    expect(rowA.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)).toBeNull();
    expect(document.getElementById(RESULT_DISPLAY_STYLE_ID)?.textContent).not.toContain('item-a');
    expect(rowC.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)?.textContent).toBe('連線三');
    expect(rowC.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)?.getAttribute('data-active')).toBe(
      'true',
    );

    // 若同 itemId 轉移給尚無名稱的新連線，應清除舊連線的殘留標籤，不得顯示過期歸屬
    display.record('item-c', 'k-unnamed', 2, 'tok5#item-c');
    expect(rowC.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)).toBeNull();

    display.dispose();
  });

  it('setSourceNames 僅在已追蹤來源更名或新就緒時更新 DOM；未變動或無關來源零 DOM 寫入，已移除連線保留最後已知名稱直到 clear/dispose', () => {
    const { results, addRow } = createTradeResultsDom();
    const { row: rowA } = addRow('item-a');
    const { row: rowB } = addRow('item-b');

    const display = createLiveSearchResultDisplay({
      document,
      formatTooltip: (name) => `來源：${name}`,
    });

    // item-a 先記錄，尚未提供來源名稱，暫不掛標籤
    display.record('item-a', 'k1', 10, 'tok1#item-a');
    expect(rowA.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)).toBeNull();

    // 來源名稱新就緒：立即補掛標籤
    display.setSourceNames(
      new Map([
        ['k1', '初始名稱'],
        ['k2', '保留連線'],
      ]),
    );
    expect(rowA.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)?.textContent).toBe('初始名稱');
    expect(rowA.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)?.getAttribute('title')).toBe(
      '來源：初始名稱',
    );

    display.record('item-b', 'k2', 10, 'tok2#item-b');
    expect(rowB.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)?.textContent).toBe('保留連線');

    // 名稱未變動、或僅新增未追蹤的 k3：不得有任何 DOM 查詢或寫入
    const querySpy = vi.spyOn(results, 'querySelectorAll');
    display.setSourceNames(
      new Map([
        ['k1', '初始名稱'],
        ['k2', '保留連線'],
        ['k3', '未追蹤來源'],
      ]),
    );
    expect(querySpy).not.toHaveBeenCalled();

    // k2 從來源清單被移除（快照中省略），但保留最後已知名稱，不觸碰 DOM
    display.setSourceNames(new Map([['k1', '初始名稱']]));
    expect(querySpy).not.toHaveBeenCalled();
    expect(rowB.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)?.textContent).toBe('保留連線');

    // k1 更名：立即更新 k1 的標籤文字與 tooltip，不影響 k2
    display.setSourceNames(new Map([['k1', '更新後名稱']]));
    expect(rowA.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)?.textContent).toBe('更新後名稱');
    expect(rowA.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)?.getAttribute('title')).toBe(
      '來源：更新後名稱',
    );
    expect(rowB.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)?.textContent).toBe('保留連線');

    // clear() 後清除已移除連線 k2 的最後已知名稱，並清空 DOM 標籤與 <style>
    display.clear();
    expect(rowA.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)).toBeNull();
    expect(rowB.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)).toBeNull();
    expect(document.getElementById(RESULT_DISPLAY_STYLE_ID)).toBeNull();

    // clear() 後若 k2 再次被記錄（已不在最新來源清單），不會沿用舊名稱
    display.record('item-b', 'k2', 10, 'tok3#item-b');
    expect(rowB.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)).toBeNull();

    // 但仍存在於最新來源清單的 k1 在 clear() 後收到新結果仍可正常掛載標籤
    display.record('item-a', 'k1', 10, 'tok4#item-a');
    expect(rowA.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)?.textContent).toBe('更新後名稱');

    display.dispose();
  });

  it('結果列於 record 之後才掛載或已移除連線的列重繪時，透過限定範圍的觀察器自動補上來源標籤', async () => {
    const { results, addRow } = createTradeResultsDom();
    const display = createLiveSearchResultDisplay({ document });
    display.setSourceNames(
      new Map([
        ['k1', '獵首搜尋'],
        ['k2', '已移除連線'],
      ]),
    );

    display.record('item-late', 'k1', 10, 'tok1#item-late');
    display.record('item-remount', 'k2', 10, 'tok2#item-remount');

    // k2 從來源清單被移除
    display.setSourceNames(new Map([['k1', '獵首搜尋']]));

    // 結果列晚於 record 才掛載
    const { row: lateRow } = addRow('item-late');
    const { rs: remountRs } = addRow('item-remount');
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(lateRow.querySelector(`:scope > .${RESULT_SOURCE_BADGE_CLASS}`)?.textContent).toBe(
      '獵首搜尋',
    );
    expect(remountRs.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)?.textContent).toBe(
      '已移除連線',
    );

    // 官方重繪該列（移除舊列再插入新列）：已移除連線仍維持最後已知名稱
    remountRs.remove();
    const { row: remountedRow } = addRow('item-remount');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(remountedRow.querySelector(`:scope > .${RESULT_SOURCE_BADGE_CLASS}`)?.textContent).toBe(
      '已移除連線',
    );

    // clear() 會斷開觀察器：後續再掛載新列不會自動掛標籤
    display.clear();
    results.replaceChildren();
    const { row: afterClearRow } = addRow('item-late');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(afterClearRow.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)).toBeNull();

    display.dispose();
  });

  it('結果容器晚於 record 才掛載或被替換時，自動切換並重新綁定觀察器', async () => {
    const display = createLiveSearchResultDisplay({ document });
    display.setSourceNames(new Map([['k1', '神聖衣搜尋']]));

    // 此時 DOM 尚無 .results 容器
    display.record('item-1', 'k1', 10, 'tok1#item-1');

    // 先插入導覽示意容器：不得被當成真實結果容器
    const mockDom = createTradeResultsDom(document.body, { guideMock: true });
    const { row: mockRow } = mockDom.addRow('item-1');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockRow.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)).toBeNull();

    // 稍後真實 .results 容器才掛載（含既有列與後續新增列）
    const host = document.createElement('div');
    host.id = 'trade';
    document.body.appendChild(host);
    const firstDom = createTradeResultsDom(host);
    const { row: firstRow } = firstDom.addRow('item-1');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(firstRow.querySelector(`:scope > .${RESULT_SOURCE_BADGE_CLASS}`)?.textContent).toBe(
      '神聖衣搜尋',
    );

    // 模擬換聯盟或官方重建整個 .results 容器
    firstDom.results.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const secondDom = createTradeResultsDom(host);
    const { row: secondRow } = secondDom.addRow('item-1');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(secondRow.querySelector(`:scope > .${RESULT_SOURCE_BADGE_CLASS}`)?.textContent).toBe(
      '神聖衣搜尋',
    );

    // 新容器後續新增的列也會自動掛標籤
    display.record('item-2', 'k1', 10, 'tok2#item-2');
    const { row: thirdRow } = secondDom.addRow('item-2');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(thirdRow.querySelector(`:scope > .${RESULT_SOURCE_BADGE_CLASS}`)?.textContent).toBe(
      '神聖衣搜尋',
    );

    display.dispose();
  });

  it('bootstrap 期間容器同步掛載且緊接著 record 新結果時，先前已記錄的列仍會一併補上標籤', () => {
    const display = createLiveSearchResultDisplay({ document });
    display.setSourceNames(
      new Map([
        ['k1', '連線一'],
        ['k2', '連線二'],
      ]),
    );

    // 1. 容器尚未掛載前先記錄 item-1（進入 bootstrap 觀察模式）
    display.record('item-1', 'k1', 10, 'tok1#item-1');

    // 2. 容器連同 item-1、item-2 同步掛載，且在 bootstrap microtask 觸發前緊接著呼叫 record('item-2')
    const { addRow } = createTradeResultsDom();
    const { row: row1 } = addRow('item-1');
    const { row: row2 } = addRow('item-2');
    display.record('item-2', 'k2', 10, 'tok2#item-2');

    // item-1 與 item-2 皆應正確掛上來源標籤，不得遺漏 item-1
    expect(row1.querySelector(`:scope > .${RESULT_SOURCE_BADGE_CLASS}`)?.textContent).toBe(
      '連線一',
    );
    expect(row2.querySelector(`:scope > .${RESULT_SOURCE_BADGE_CLASS}`)?.textContent).toBe(
      '連線二',
    );

    display.dispose();
  });

  it('忽略結果容器外的無關 DOM 變動與自身標籤寫入引起的變動，且 dispose 後阻斷一切後續寫入', async () => {
    const tradeWrapper = document.createElement('div');
    tradeWrapper.id = 'trade';
    document.body.appendChild(tradeWrapper);
    const { results, addRow } = createTradeResultsDom(tradeWrapper);
    const sidebar = document.createElement('aside');
    sidebar.id = 'poexd-sidebar';
    document.body.appendChild(sidebar);

    const display = createLiveSearchResultDisplay({ document });
    display.setSourceNames(new Map([['k1', '連線一']]));

    const { row } = addRow('item-1');
    display.record('item-1', 'k1', 10, 'tok1#item-1');
    await new Promise((resolve) => setTimeout(resolve, 0));

    // 觀察已穩定建立後，監控結果容器與列的 DOM 查詢不因無關變動或自身標籤更新被重掃
    const resultsQuerySpy = vi.spyOn(results, 'querySelectorAll');
    const rowQuerySpy = vi.spyOn(row, 'querySelector');

    // 側邊欄與通知容器變動：不得觸發結果區掃描
    const toast = document.createElement('div');
    toast.textContent = 'toast';
    sidebar.appendChild(toast);
    document.body.appendChild(document.createElement('div'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(resultsQuerySpy).not.toHaveBeenCalled();
    expect(rowQuerySpy).not.toHaveBeenCalled();

    // 自身標籤屬性或文字變動（setFilter 切換 data-active）不應造成自我重入掃描
    display.setFilter('k1');
    resultsQuerySpy.mockClear();
    rowQuerySpy.mockClear();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(resultsQuerySpy).not.toHaveBeenCalled();
    expect(rowQuerySpy).not.toHaveBeenCalled();

    // dispose() 後清除所有標籤、樣式與觀察器，且後續操作皆為 no-op
    display.dispose();
    expect(document.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)).toBeNull();
    expect(document.getElementById(RESULT_DISPLAY_STYLE_ID)).toBeNull();

    display.setSourceNames(new Map([['k1', '新名稱']]));
    display.record('item-1', 'k1', 10, 'tok2#item-1');
    display.setFilter('k1');
    const { row: postDisposeRow } = addRow('item-1');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(display.totalCount()).toBe(0);
    expect(display.getFilter()).toBeNull();
    expect(postDisposeRow.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)).toBeNull();
    expect(document.getElementById(RESULT_DISPLAY_STYLE_ID)).toBeNull();
  });
});

describe('Dev 假資料', () => {
  it('依連線輪流分配並具備官方 result 形狀', () => {
    const owners = buildFallbackDevOwners('poe1', 'Standard');
    const items = buildFakeTradeResults(5, 'Standard', 'poe1', owners, 1_000);
    expect(items).toHaveLength(5);
    expect(new Set(items.map((i) => i.itemData.id)).size).toBe(5);
    expect(items[0].ownerKey).toBe(owners[0].canonicalKey);
    expect(items[1].ownerKey).toBe(owners[1].canonicalKey);
    expect(items[0].itemData).toMatchObject({
      listing: { price: { currency: 'chaos' } },
      item: { league: 'Standard', identified: true },
    });
  });

  it('比照新版 /fetch 格式，帶官方卡片渲染所需的 extended、rarity 與物件詞綴', () => {
    const [{ itemData }] = buildFakeTradeResults(
      1,
      'Standard',
      'poe1',
      buildFallbackDevOwners('poe1', 'Standard'),
      1_000,
    );
    const item = (itemData as any).item;
    expect(item).toMatchObject({ rarity: 'Rare', frameTypeId: 'Rare' });
    expect(item.explicitMods[0]).toMatchObject({
      description: expect.any(String),
      domain: 'explicit',
      hash: expect.stringMatching(/^stat\.explicit\.stat_\d+$/),
    });
    expect(item.extended.hashes.explicit).toHaveLength(item.explicitMods.length);
    expect(atob(item.extended.text)).toContain(item.explicitMods[0].description);
    expect((itemData as any).listing.hideout_token).toBeUndefined();
  });

  it('沒有連線歸屬時不產生資料，且數量有上限', () => {
    expect(buildFakeTradeResults(5, 'Standard', 'poe1', [])).toEqual([]);
    expect(
      buildFakeTradeResults(5000, 'Standard', 'poe1', buildFallbackDevOwners('poe1', 'Standard')),
    ).toHaveLength(1000);
  });
});

class RecordingHostClient implements ILiveSearchHostClient {
  renderCalls: RenderResultOptions[] = [];
  syncCalls: SyncTotalOptions[] = [];
  async syncTotal(options: SyncTotalOptions): Promise<HostCommandOutcome> {
    this.syncCalls.push(options);
    return { success: true };
  }
  ensureCalls = 0;
  ensurePayloads: unknown[] = [];
  nextEnsureSuccess = true;
  async ensureContainer(options?: unknown): Promise<HostCommandOutcome> {
    this.ensureCalls++;
    this.ensurePayloads.push(options);
    return this.nextEnsureSuccess ? { success: true } : { success: false, error: 'host failed' };
  }
  async renderResult(options: RenderResultOptions): Promise<HostCommandOutcome> {
    this.renderCalls.push(options);
    return { success: true };
  }
  async resetUnread(): Promise<HostCommandOutcome> {
    return { success: true };
  }
  dispose(): void {}
}

describe('Runtime 假結果渲染與篩選', () => {
  afterEach(() => {
    document.body.replaceChildren();
    document.getElementById(RESULT_DISPLAY_STYLE_ID)?.remove();
  });

  it('不建立 WebSocket、不呼叫 fetch，並帶入展示上限與連線歸屬', async () => {
    const hostClient = new RecordingHostClient();
    const webSocketFactory = vi.fn();
    const fetchClient = vi.fn();
    const runtime = new LiveSearchPrimaryRuntime('poe1', {
      hostClient,
      webSocketFactory,
      fetchClient,
      getMaxDisplayedResults: () => 50,
    });
    const owners = buildFallbackDevOwners('poe1', 'Standard');
    const outcome = await runtime.renderSyntheticResults(
      'Standard',
      buildFakeTradeResults(6, 'Standard', 'poe1', owners),
    );

    expect(outcome).toEqual({ rendered: 6, failed: 0 });
    expect(webSocketFactory).not.toHaveBeenCalled();
    expect(fetchClient).not.toHaveBeenCalled();
    expect(hostClient.ensureCalls).toBe(1);
    expect(hostClient.renderCalls.every((call) => call.maxResults === 50)).toBe(true);
    expect(runtime.getCumulativeRenderedTotal()).toBe(6);

    runtime.setResultFilter(owners[0].canonicalKey);
    expect(runtime.getSnapshot().resultFilterKey).toBe(owners[0].canonicalKey);
    expect(document.getElementById(RESULT_DISPLAY_STYLE_ID)?.textContent).toContain(
      String(
        hostClient.renderCalls[1].itemData &&
          (hostClient.renderCalls[1].itemData as { id: string }).id,
      ),
    );

    runtime.setResultFilter(null);
    expect(runtime.getSnapshot()).not.toHaveProperty('resultFilterKey');
    runtime.dispose();
  });

  it('整合 Result Display：渲染、上限淘汰、點擊來源標籤切換篩選、同步官方 total 與 snapshot、清空與釋放', async () => {
    const { addRow } = createTradeResultsDom();
    const owners = buildFallbackDevOwners('poe1', 'Standard');
    const hostClient = new RecordingHostClient();
    const origRender = hostClient.renderResult.bind(hostClient);
    hostClient.renderResult = async (opts) => {
      const outcome = await origRender(opts);
      const id = (opts.itemData as { id?: string })?.id;
      if (outcome.success && id) addRow(id);
      return outcome;
    };

    let runtime!: LiveSearchPrimaryRuntime;
    const resultDisplay = createLiveSearchResultDisplay({
      document,
      onSelectOwner: (ownerKey) => {
        runtime.setResultFilter(runtime.getResultFilter() === ownerKey ? null : ownerKey);
      },
    });
    resultDisplay.setSourceNames(
      new Map([
        [owners[0].canonicalKey, '連線甲'],
        [owners[1].canonicalKey, '連線乙'],
        [owners[2].canonicalKey, '連線丙'],
      ]),
    );

    runtime = new LiveSearchPrimaryRuntime('poe1', {
      hostClient,
      webSocketFactory: vi.fn(),
      fetchClient: vi.fn(),
      getMaxDisplayedResults: () => 4,
      resultDisplay,
    });

    const fakeItems = buildFakeTradeResults(6, 'Standard', 'poe1', owners);
    await runtime.renderSyntheticResults('Standard', fakeItems);

    // 保留最後 4 筆（index 2, 3, 4, 5 → owners[2], owners[0], owners[1], owners[2]），前 2 筆已淘汰且殘留標籤被清理
    expect(hostClient.renderCalls.map((call) => call.total)).toEqual([1, 2, 3, 4, 4, 4]);
    expect(runtime.getSnapshot().displayedResultCount).toBe(4);
    expect(runtime.getSnapshot().resultCountsByOwner).toEqual({
      [owners[2].canonicalKey]: 2,
      [owners[0].canonicalKey]: 1,
      [owners[1].canonicalKey]: 1,
    });
    const evictedRow = document.querySelector(`.row[data-id="${fakeItems[0].itemData.id}"]`);
    expect(evictedRow?.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)).toBeNull();

    // 點擊存活列（owners[2]）的來源標籤：觸發 runtime 篩選、syncTotal、snapshot、隱藏 CSS 與 data-active 同步
    const owner2Row = document.querySelector(`.row[data-id="${fakeItems[2].itemData.id}"]`);
    const owner0Row = document.querySelector(`.row[data-id="${fakeItems[3].itemData.id}"]`);
    const owner2Badge = owner2Row?.querySelector<HTMLButtonElement>(
      `:scope > .${RESULT_SOURCE_BADGE_CLASS}`,
    );
    const owner0Badge = owner0Row?.querySelector<HTMLButtonElement>(
      `:scope > .${RESULT_SOURCE_BADGE_CLASS}`,
    );
    expect(owner2Badge?.textContent).toBe('連線丙');

    owner2Badge?.click();
    expect(runtime.getSnapshot().resultFilterKey).toBe(owners[2].canonicalKey);
    expect(hostClient.syncCalls.at(-1)?.total).toBe(2);
    expect(owner2Badge?.getAttribute('data-active')).toBe('true');
    expect(owner0Badge?.hasAttribute('data-active')).toBe(false);
    const filterCss = document.getElementById(RESULT_DISPLAY_STYLE_ID)?.textContent ?? '';
    expect(filterCss).toContain(`.row[data-id="${fakeItems[3].itemData.id}"]`);
    expect(filterCss).not.toContain(`.row[data-id="${fakeItems[2].itemData.id}"]`);

    // 再次點擊同標籤取消篩選
    owner2Badge?.click();
    expect(runtime.getSnapshot().resultFilterKey).toBeUndefined();
    expect(hostClient.syncCalls.at(-1)?.total).toBe(4);
    expect(owner2Badge?.hasAttribute('data-active')).toBe(false);
    expect(document.getElementById(RESULT_DISPLAY_STYLE_ID)?.textContent).not.toContain(
      'display:none',
    );

    // 清空結果後移除標籤、篩選與樣式，且不影響後續釋放
    await runtime.clearResults();
    expect(document.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)).toBeNull();
    expect(document.getElementById(RESULT_DISPLAY_STYLE_ID)).toBeNull();
    expect(runtime.getSnapshot().displayedResultCount).toBeUndefined();

    runtime.dispose();
  });
});

describe('偏好設定：liveSearchMaxDisplayedResults', () => {
  it('預設 100，僅接受 50/100/200/500', async () => {
    const outcome = await createPreferencesModule('poe1', createInMemoryPreferencesStorage());
    if (!outcome.ok) throw new Error(outcome.error.message);
    const prefs = outcome.value;
    expect(prefs.read().liveSearchMaxDisplayedResults).toBe(100);
    expect((await prefs.update({ liveSearchMaxDisplayedResults: 200 })).ok).toBe(true);
    expect(prefs.read().liveSearchMaxDisplayedResults).toBe(200);
    const invalid = await prefs.update({
      liveSearchMaxDisplayedResults: 123 as unknown as 100,
    });
    expect(invalid.ok).toBe(false);
    expect(prefs.read().liveSearchMaxDisplayedResults).toBe(200);
  });
});

describe('官方上方顯示筆數（實際保留數，與篩選連動）', () => {
  it('syncDisplayTotal 只寫入 PoeXD 展示容器的 total', () => {
    const container = makeContainer(['a', 'b']);
    container.total = 99;
    const store: HostVuexStore = {
      ...makeStore(),
      state: { transient: { searches: [container] } },
    };
    expect(syncDisplayTotal({ localId: 'display', total: 2 }, store)).toEqual({ success: true });
    expect(container.total).toBe(2);
    expect(syncDisplayTotal({ localId: 'other', total: 1 }, store).success).toBe(false);
    expect(syncDisplayTotal({ localId: 'display', total: -1 }, store).success).toBe(false);
    expect(container.total).toBe(2);
  });

  it('Cross-World RPC 接受 livesearch.sync-total', async () => {
    const bridge = setupTestMainWorldBridge('result-display-sync-total-nonce');
    let capturedTotal: number | undefined;
    const unsub = bridge.handle('livesearch.sync-total', (payload) => {
      capturedTotal = payload.total;
      return null;
    });
    const outcome = await requestMainWorld('livesearch.sync-total', {
      localId: 'display',
      total: 42,
    });
    expect(outcome).toEqual({ ok: true, data: null });
    expect(capturedTotal).toBe(42);
    unsub();
  });

  it('渲染時 total 不超過上限，篩選時為該連線筆數並立即同步', async () => {
    const hostClient = new RecordingHostClient();
    const runtime = new LiveSearchPrimaryRuntime('poe1', {
      hostClient,
      webSocketFactory: vi.fn(),
      fetchClient: vi.fn(),
      getMaxDisplayedResults: () => 4,
    });
    const owners = buildFallbackDevOwners('poe1', 'Standard');
    await runtime.renderSyntheticResults(
      'Standard',
      buildFakeTradeResults(6, 'Standard', 'poe1', owners),
    );
    expect(hostClient.renderCalls.map((call) => call.total)).toEqual([1, 2, 3, 4, 4, 4]);
    expect(runtime.getCumulativeRenderedTotal()).toBe(6);

    // 保留的最後 4 筆依序屬於 owners[2], owners[0], owners[1], owners[2]
    runtime.setResultFilter(owners[2].canonicalKey);
    expect(hostClient.syncCalls.at(-1)?.total).toBe(2);

    await runtime.renderSyntheticResults(
      'Standard',
      buildFakeTradeResults(1, 'Standard', 'poe1', [owners[0]], 99_999),
    );
    // 新增一筆 owners[0]，淘汰最舊的 owners[2] → 篩選中的連線剩 1 筆
    expect(hostClient.renderCalls.at(-1)?.total).toBe(1);

    runtime.setResultFilter(null);
    expect(hostClient.syncCalls.at(-1)?.total).toBe(4);
    runtime.dispose();
  });

  it('snapshot 提供各連線命中數與總顯示筆數，clearResults 會重置容器與計數而不影響後續渲染', async () => {
    const { addRow } = createTradeResultsDom();
    const hostClient = new RecordingHostClient();
    const origRender = hostClient.renderResult.bind(hostClient);
    hostClient.renderResult = async (opts) => {
      const outcome = await origRender(opts);
      const id = (opts.itemData as { id?: string })?.id;
      if (outcome.success && id) addRow(id);
      return outcome;
    };
    const owners = buildFallbackDevOwners('poe1', 'Standard');
    const resultDisplay = createLiveSearchResultDisplay({ document });
    resultDisplay.setSourceNames(
      new Map(owners.map((owner, idx) => [owner.canonicalKey, `連線 ${idx + 1}`])),
    );
    const runtime = new LiveSearchPrimaryRuntime('poe1', {
      hostClient,
      webSocketFactory: vi.fn(),
      fetchClient: vi.fn(),
      resultDisplay,
    });
    await runtime.renderSyntheticResults(
      'Standard',
      buildFakeTradeResults(4, 'Standard', 'poe1', owners),
    );

    const snapBefore = runtime.getSnapshot();
    expect(snapBefore.displayedResultCount).toBe(4);
    expect(snapBefore.resultCountsByOwner).toEqual({
      [owners[0].canonicalKey]: 2,
      [owners[1].canonicalKey]: 1,
      [owners[2].canonicalKey]: 1,
    });
    expect(document.querySelectorAll(`.${RESULT_SOURCE_BADGE_CLASS}`)).toHaveLength(4);

    // 篩選狀態下若 Host 重置失敗，本地計數、篩選與來源標籤均保持原樣不清空
    runtime.setResultFilter(owners[0].canonicalKey);
    hostClient.nextEnsureSuccess = false;
    const failedOutcome = await runtime.clearResults();
    expect(failedOutcome.success).toBe(false);
    expect(document.querySelectorAll(`.${RESULT_SOURCE_BADGE_CLASS}`)).toHaveLength(4);
    expect(runtime.getSnapshot().displayedResultCount).toBe(4);
    expect(runtime.getSnapshot().resultFilterKey).toBe(owners[0].canonicalKey);

    // Host 重置成功後清空本地狀態並一併解除結果篩選
    hostClient.nextEnsureSuccess = true;
    const outcome = await runtime.clearResults();
    expect(outcome.success).toBe(true);
    expect(document.querySelectorAll(`.${RESULT_SOURCE_BADGE_CLASS}`)).toHaveLength(0);
    expect(hostClient.ensurePayloads.at(-1)).toMatchObject({
      league: 'Standard',
      resetResults: true,
    });

    const snapAfter = runtime.getSnapshot();
    expect(snapAfter.displayedResultCount).toBeUndefined();
    expect(snapAfter.resultCountsByOwner).toBeUndefined();
    expect(snapAfter.resultFilterKey).toBeUndefined();
    expect(runtime.getCumulativeRenderedTotal()).toBe(0);

    runtime.dispose();
    document.body.replaceChildren();
    document.getElementById(RESULT_DISPLAY_STYLE_ID)?.remove();
  });

  it('clearResults 會丟棄進行中 renderResult 回傳後的過期寫入，不殘留幽靈計數或來源標籤', async () => {
    const { addRow } = createTradeResultsDom();
    const { row } = addRow('stale-item-1');
    const deferredRender: { resolve: ((val: HostCommandOutcome) => void) | null } = {
      resolve: null,
    };
    const hostClient: ILiveSearchHostClient = {
      ensureContainer: vi.fn(async () => ({ success: true })),
      renderResult: vi.fn(
        () =>
          new Promise<HostCommandOutcome>((resolve) => {
            deferredRender.resolve = resolve;
          }),
      ),
      resetUnread: vi.fn(async () => ({ success: true })),
      dispose: vi.fn(),
    };
    const resultDisplay = createLiveSearchResultDisplay({ document });
    resultDisplay.setSourceNames(new Map([['poe1|standard|H4sIAAAAAAAA_race1', '競態連線']]));
    let capturedHandlers: { onToken: (token: string) => void } | null = null;
    const runtime = new LiveSearchPrimaryRuntime('poe1', {
      hostClient,
      fetchClient: vi.fn(async () => ({
        ok: true,
        json: async () => ({ result: [{ id: 'stale-item-1', item: { name: 'Stale' } }] }),
      })) as unknown as (url: string, init?: RequestInit) => Promise<Response>,
      sessionFactory: (opts) => {
        capturedHandlers = opts.handlers;
        return { start: vi.fn(), stop: vi.fn(), retry: vi.fn(), dispose: vi.fn() } as any;
      },
      resultDisplay,
    });

    await runtime.addSubscription({
      id: 'sub_clear_race',
      gameVersion: 'poe1',
      league: 'Standard',
      searchId: 'H4sIAAAAAAAA_race1',
      url: 'https://www.pathofexile.com/trade/search/Standard/H4sIAAAAAAAA_race1',
      status: 'idle',
      createdAt: Date.now(),
    });

    // 1. 送入兩筆 token：第一筆進入 in-flight renderResult，第二筆排在 queue 中
    capturedHandlers!.onToken('tok-1');
    capturedHandlers!.onToken('tok-2');
    await new Promise((r) => setTimeout(r, 10));
    expect(deferredRender.resolve).not.toBeNull();

    // 2. 在第一筆 renderResult 尚未 resolve 前按下清空結果
    await runtime.clearResults();

    // 3. 第一筆過期 renderResult 事後 resolve：不得寫入幽靈計數、不得掛上幽靈標籤，且第二筆排隊任務應已被清空
    deferredRender.resolve!({ success: true });
    await new Promise((r) => setTimeout(r, 10));

    expect(runtime.getCumulativeRenderedTotal()).toBe(0);
    expect(runtime.getSnapshot().displayedResultCount).toBeUndefined();
    expect(row.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}`)).toBeNull();
    expect(hostClient.renderResult).toHaveBeenCalledTimes(1);

    runtime.dispose();
    document.body.replaceChildren();
    document.getElementById(RESULT_DISPLAY_STYLE_ID)?.remove();
  });
});

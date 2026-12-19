import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  SimilarSearchAssets,
  SimilarSearchPage,
} from '@/entrypoints/content/logic/similar-search-host';
import { SimilarSearchSession } from '@/entrypoints/content/logic/similar-search-session';
import { HOME_BATCH_KEY } from '@/entrypoints/content/logic/similar-search-store-presenter';
import type { DisposableSimilarTransport } from '@/entrypoints/content/logic/similar-search-transport';
import { setPropertiesOff } from '@/utils/similar-item-search';
import { SIMILAR_SEARCH_MISSING, type SimilarShowBatchRequest } from '@/utils/similar-search-rpc';
import { TradeResultCache } from '@/utils/trade-result-cache';
import { createFakeBatchVisibility, createFakeSimilarHost } from './helpers/similar-search-fakes';
import { chestResult, englishStatText } from './helpers/similar-search-fixtures';

const ANCHOR = { top: 10, left: 10, bottom: 40, right: 300 };

let visibility = createFakeBatchVisibility();

beforeEach(() => {
  visibility = createFakeBatchVisibility();
});

function setup(
  totals: number[] = [3, 8],
  overrides: { assets?: Partial<SimilarSearchAssets>; page?: Partial<SimilarSearchPage> } = {},
) {
  const cache = new TradeResultCache();
  cache.ingestResult(chestResult('source', { life: 100, fire: 90, evasion: 50 }), {
    sourceSearchId: 'user-search',
  });
  let search = 0;
  const transport: DisposableSimilarTransport = {
    search: vi.fn(async () => {
      const total = totals[search++] ?? 0;
      const result = Array.from({ length: Math.min(total, 10) }, (_, n) => `r${search}_${n}`);
      return { ok: true as const, data: { id: `q${search}`, result, total } };
    }),
    fetch: vi.fn(async (ids: readonly string[]) => ({
      ok: true as const,
      data: ids.map((id) => chestResult(id, { life: 100, fire: 90, evasion: 50 })),
    })),
    dispose: vi.fn(),
  };
  const rpc = {
    show: vi.fn(async (request: SimilarShowBatchRequest) => ({
      ok: true as const,
      data: {
        localId: request.localId,
        previousLocalId: rpc.show.mock.calls.length === 1 ? 'search_1' : 'poexd_similar_x',
      },
    })),
    activate: vi.fn(async () => ({ ok: true as const, data: null })),
    restore: vi.fn(async () => ({ ok: true as const, data: { restored: true } })),
  };
  const notify = vi.fn();
  const savePreferences = vi.fn();
  const host = createFakeSimilarHost({
    rpc,
    visibility,
    createTransport: () => transport,
    ...(overrides.assets ? { assets: overrides.assets } : {}),
    page: {
      cache,
      readStatus: async () => 'available',
      savePreferences,
      notify,
      ...overrides.page,
    },
  });
  return {
    session: new SimilarSearchSession(host),
    rpc,
    transport,
    cache,
    notify,
    savePreferences,
  };
}

describe('SimilarSearchSession', () => {
  it('放寬搜尋以階級表推算每條詞綴的軟下限：T1 閃避放寬到 T3 下限（比 70% 緊時）', async () => {
    const { session, transport } = setup([0, 8], {
      assets: {
        loadTierLadders: async () => ({
          'explicit.stat_124859000': {
            steps: [
              { tier: 1, lo: 48, hi: 52, floor: 48 },
              { tier: 2, lo: 44, hi: 47, floor: 44 },
              { tier: 3, lo: 40, hi: 43, floor: 40 },
            ],
            sourceTier: 1,
          },
        }),
      },
    });
    await session.open('source', ANCHOR);
    await vi.waitFor(() => expect(session.getState().tierLadders).not.toEqual({}));
    await session.start();
    const bodies = vi.mocked(transport.search).mock.calls.map((call) => JSON.stringify(call));
    const relaxed = bodies.find((body) => body.includes('"count"'));
    expect(relaxed).toContain('{"id":"explicit.stat_124859000","value":{"min":40}}');
  });

  it('從結果列開啟：依 Source Item 建立草稿，販售狀態跟著頁面', async () => {
    const { session } = setup();
    expect(await session.open('source', ANCHOR)).toBe(true);
    const state = session.getState();
    expect(state).toMatchObject({
      open: true,
      phase: 'editing',
      anchor: ANCHOR,
      activeKey: HOME_BATCH_KEY,
    });
    expect(state.draft?.status).toBe('available');
    expect(state.draft?.stats.length).toBeGreaterThan(0);
  });

  it('建立草稿前先補齊 Source Item（例如推算武器數值）；補齊失敗時沿用原物品', async () => {
    const prepareSource = vi.fn(async (item: Record<string, unknown>) => ({
      ...item,
      extended: { ...(item.extended as object), ev: 777 },
    }));
    const { session } = setup(undefined, { assets: { prepareSource } });
    await session.open('source', ANCHOR);
    expect(prepareSource).toHaveBeenCalledTimes(1);
    expect(session.getState().draft?.properties.find((p) => p.id === 'ev')?.value).toBe(777);

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const failing = setup(undefined, {
      assets: {
        prepareSource: vi.fn(async () => {
          throw new Error('base stats missing');
        }),
      },
    });
    expect(await failing.session.open('source', ANCHOR)).toBe(true);
    // 原物品沒有閃避數值，草稿也就沒有閃避
    expect(failing.session.getState().draft?.properties).toEqual([]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('不適用的物品只提示、不開面板', async () => {
    const { session, cache, notify } = setup();
    cache.ingestResult({
      ...chestResult('unique', {}),
      item: { ...chestResult('unique', {}).item, rarity: 'Unique' },
    });
    expect(await session.open('unique', ANCHOR)).toBe(false);
    expect(notify).toHaveBeenCalledWith('notEligible', 'default');
    expect(session.getState().open).toBe(false);
  });

  it('開始後每一批都交給官方 store 顯示，物品寫進快取，結束時停在依相似度那一批', async () => {
    const { session, rpc, cache } = setup();
    await session.open('source', ANCHOR);
    await session.start();
    const state = session.getState();
    expect(state.phase).toBe('done');
    expect(state.reason).toBe('enough');
    expect(state.batches.map((batch) => batch.key)).toEqual(['strict', 'floor', 'similarity']);
    expect(state.activeKey).toBe('similarity');
    expect(rpc.show.mock.calls.map(([request]) => request.localId)).toEqual([
      'poexd_similar_strict',
      'poexd_similar_floor',
      'poexd_similar_similarity',
    ]);
    expect(rpc.show.mock.calls[2][0].searchId).toBe('q1');
    expect(cache.get('r1_0')).toMatchObject({ sourceSearchId: 'q1', league: 'Covens' });
    expect(session.activeView()?.batch.key).toBe('similarity');
  });

  it('某一批顯示失敗時提示，依相似度那批仍帶第一個官方 search id', async () => {
    const { session, rpc, notify } = setup();
    rpc.show.mockImplementationOnce(
      async () =>
        ({
          ok: false as const,
          code: 'INVALID_REQUEST',
          error: 'invalid',
        }) as never,
    );
    await session.open('source', ANCHOR);
    await session.start();
    expect(notify).toHaveBeenCalledWith('renderFailed', 'error');
    expect(session.getState().batches.map((batch) => batch.key)).toEqual(['floor', 'similarity']);
    expect(rpc.show.mock.calls[2][0].searchId).toBe('q1');
  });

  it('切換批次與回到我的搜尋；回到我的搜尋移除合成 search 並保留草稿', async () => {
    const { session, rpc } = setup();
    await session.open('source', ANCHOR);
    await session.start();
    await session.activate('strict');
    expect(rpc.activate).toHaveBeenLastCalledWith('poexd_similar_strict');
    await session.activate(HOME_BATCH_KEY);
    expect(rpc.activate).toHaveBeenLastCalledWith('search_1');
    expect(session.activeView()).toBeUndefined();

    await session.backToMySearch();
    expect(rpc.restore).toHaveBeenLastCalledWith({
      localIds: ['poexd_similar_strict', 'poexd_similar_floor', 'poexd_similar_similarity'],
      homeLocalId: 'search_1',
    });
    expect(session.getState()).toMatchObject({ phase: 'editing', batches: [], open: true });
    expect(session.getState().draft).toBeDefined();
  });

  it('使用者按官方搜尋時停止並移除其餘合成 search，不切走官方的新搜尋', async () => {
    const { session, rpc } = setup();
    await session.open('source', ANCHOR);
    await session.start();
    await session.handleOfficialSearch();
    expect(rpc.restore).toHaveBeenLastCalledWith({
      localIds: ['poexd_similar_strict', 'poexd_similar_floor', 'poexd_similar_similarity'],
    });
    expect(session.getState()).toMatchObject({ replaced: true, batches: [], phase: 'editing' });
  });

  it('手動深入搜尋保留既有批次並原地更新依相似度彙整；調整草稿後停用深入搜尋', async () => {
    const { session } = setup([15, 6]);
    await session.open('source', ANCHOR);
    await session.start();
    expect(session.getState().canSearchDeeper).toBe(true);
    expect(session.getState().batches.map((batch) => batch.key)).toEqual(['strict', 'similarity']);

    await session.searchDeeper();
    expect(session.getState().batches.map((batch) => batch.key)).toEqual([
      'strict',
      'similarity',
      'deeper-1',
    ]);
    expect(session.getState().batches.filter((batch) => batch.kind === 'similarity')).toHaveLength(
      1,
    );
    expect(session.getState().activeKey).toBe('similarity');

    // 修改草稿後前次延續狀態作廢，避免拿舊進度搜新條件
    session.updateDraft((draft) => ({ ...draft, tolerance: 70 }));
    expect(session.getState().canSearchDeeper).toBe(false);
  });

  it('關閉面板時移除合成 search；草稿調整在執行中不生效', async () => {
    const { session, rpc } = setup();
    await session.open('source', ANCHOR);
    session.updateDraft((draft) => ({ ...draft, tolerance: 60 }));
    expect(session.getState().draft?.tolerance).toBe(60);
    await session.start();
    await session.close();
    expect(rpc.restore).toHaveBeenCalled();
    expect(session.getState()).toMatchObject({ open: false, batches: [] });
  });

  it('調整容忍度、範圍或武器模式時寫回偏好；只改詞綴狀態時不寫回', async () => {
    const { session, savePreferences } = setup();
    await session.open('source', ANCHOR);
    session.updateDraft((draft) => ({ ...draft, tolerance: 70, scope: 'base' }));
    expect(savePreferences).toHaveBeenCalledWith({ tolerance: 70, scope: 'base' });
    savePreferences.mockClear();
    session.updateDraft((draft) => ({
      ...draft,
      stats: draft.stats.map((stat, idx) => (idx === 0 ? { ...stat, role: 'required' } : stat)),
    }));
    expect(savePreferences).not.toHaveBeenCalled();
    expect(session.getState().draftModified).toBe(true);

    // 重設條件還原初始草稿與偏好狀態
    session.resetDraft();
    expect(session.getState().draftModified).toBe(false);
    expect(session.getState().draft?.tolerance).toBe(80);
    expect(session.getState().draft?.scope).toBe('category');
    expect(savePreferences).toHaveBeenCalledWith({ tolerance: 80, scope: 'category' });
  });

  it('防具切換不比較防禦時寫回偏好；偏好不比較時開啟就是不比較', async () => {
    const armoured = chestResult('armoured', { life: 100, evasion: 50 }, { extended: { ev: 300 } });
    const { session, savePreferences, cache } = setup();
    cache.ingestResult(armoured, { sourceSearchId: 'user-search' });
    await session.open('armoured', ANCHOR);
    const evasionRole = () =>
      session.getState().draft?.stats.find((stat) => stat.key === 'explicit.stat_124859000')?.role;
    expect(evasionRole()).toBe('ignored');
    session.updateDraft((draft) => setPropertiesOff(draft, true));
    expect(evasionRole()).toBe('reference');
    expect(savePreferences).toHaveBeenCalledWith({ compareDefences: false });

    const next = setup([3, 8], {
      page: {
        readPreferences: () => ({
          tolerance: 80,
          scope: 'category',
          weaponMode: 'auto',
          compareDefences: false,
        }),
      },
    });
    next.cache.ingestResult(armoured, { sourceSearchId: 'user-search' });
    await next.session.open('armoured', ANCHOR);
    expect(next.session.getState().draft?.propertiesOff).toBe(true);
  });

  it('自動判斷的「不比」不是偏好：重設條件時不寫回防禦比較偏好', async () => {
    const lifeOnly = chestResult('life-only', { life: 100 }, { extended: { ev: 300 } });
    const { session, savePreferences, cache } = setup();
    cache.ingestResult(lifeOnly, { sourceSearchId: 'user-search' });
    await session.open('life-only', ANCHOR);
    expect(session.getState().draft?.propertiesOff).toBe(true);
    session.updateDraft((draft) => setPropertiesOff(draft, false));
    expect(savePreferences).toHaveBeenLastCalledWith({ compareDefences: true });
    savePreferences.mockClear();

    session.resetDraft();
    expect(session.getState().draft?.propertiesOff).toBe(true);
    expect(savePreferences).not.toHaveBeenCalled();
  });

  it('官方「清除」移除了合成 search 後，切換或再點同一分頁會以快取物品重建該批次', async () => {
    const { session, rpc } = setup([3, 8]);
    await session.open('source', ANCHOR);
    await session.start();
    const similarity = session.getState().batches.find((batch) => batch.key === 'similarity')!;
    rpc.show.mockClear();

    // 官方還在顯示目前的分頁時，再點一次不動作
    rpc.activate.mockClear();
    await session.activate('similarity');
    expect(rpc.activate).not.toHaveBeenCalled();

    // 顯示中的批次被官方清除：面板改回我的搜尋，再點該分頁時重建
    session.handleSimilarSearchRemoved('poexd_similar_similarity');
    expect(session.getState().activeKey).toBe('home');
    expect(session.activeView()).toBeUndefined();
    rpc.activate.mockResolvedValueOnce({
      ok: false,
      code: SIMILAR_SEARCH_MISSING,
      error: 'Search not found',
    } as never);
    await session.activate('similarity');
    expect(rpc.activate).toHaveBeenLastCalledWith('poexd_similar_similarity');
    expect(rpc.show).toHaveBeenCalledTimes(1);
    expect(rpc.show.mock.calls[0][0]).toMatchObject({
      localId: 'poexd_similar_similarity',
      items: similarity.results.map((result) => result.entry),
    });
    expect(session.getState().activeKey).toBe('similarity');

    // 切到其他已被清除的批次同樣重建
    rpc.activate.mockResolvedValueOnce({
      ok: false,
      code: SIMILAR_SEARCH_MISSING,
      error: 'Search not found',
    } as never);
    await session.activate('strict');
    expect(rpc.show).toHaveBeenLastCalledWith(
      expect.objectContaining({ localId: 'poexd_similar_strict' }),
    );
    expect(session.getState().activeKey).toBe('strict');
  });

  it('重建期間切到別的分頁：重建完成後讓官方改回顯示目前選的分頁', async () => {
    const { session, rpc } = setup([3, 8]);
    await session.open('source', ANCHOR);
    await session.start();
    session.handleSimilarSearchRemoved('poexd_similar_similarity');
    let finishShow!: () => void;
    rpc.show.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishShow = () =>
            resolve({ ok: true, data: { previousLocalId: 'poexd_similar_x' } } as never);
        }),
    );
    rpc.activate.mockResolvedValueOnce({
      ok: false,
      code: SIMILAR_SEARCH_MISSING,
      error: 'Search not found',
    } as never);
    const rebuilding = session.activate('similarity');
    await vi.waitFor(() =>
      expect(rpc.show).toHaveBeenLastCalledWith(
        expect.objectContaining({ localId: 'poexd_similar_similarity' }),
      ),
    );
    await session.activate('strict');
    rpc.activate.mockClear();

    finishShow();
    await rebuilding;
    expect(rpc.activate).toHaveBeenCalledWith('poexd_similar_strict');
    expect(session.getState().activeKey).toBe('strict');
  });

  it('執行中按停止搜尋會中止後續請求並保留已找到的批次與彙整結果', async () => {
    const { session, transport } = setup([3, 40]);
    let resolveSecondSearch!: (value: {
      ok: true;
      data: { id: string; result: string[]; total: number };
    }) => void;
    let call = 0;
    vi.mocked(transport.search).mockImplementation(async (_body, signal) => {
      call += 1;
      if (call === 1) {
        return { ok: true as const, data: { id: 'q1', result: ['r1_0', 'r1_1'], total: 2 } };
      }
      return new Promise((resolve) => {
        resolveSecondSearch = resolve;
        signal?.addEventListener('abort', () => {
          resolve({ ok: true as const, data: { id: 'q2', result: [], total: 0 } });
        });
      });
    });

    await session.open('source', ANCHOR);
    const running = session.start();
    await vi.waitFor(() => expect(call).toBe(2));
    session.stop();
    resolveSecondSearch({ ok: true, data: { id: 'q2', result: [], total: 0 } });
    await running;

    const state = session.getState();
    expect(state.phase).toBe('done');
    expect(state.reason).toBe('aborted');
    expect(state.batches.map((batch) => batch.key)).toEqual(['strict', 'similarity']);
    expect(state.activeKey).toBe('similarity');
  });

  it('重新開始搜尋與清除結果會重置前次的 reason 與 dropped，避免殘留錯誤語氣或舊警告', async () => {
    const { session, transport } = setup([0]);
    vi.mocked(transport.search).mockResolvedValueOnce({
      ok: false,
      rateLimited: true,
      error: '429',
    });
    await session.open('source', ANCHOR);
    await session.start();
    expect(session.getState()).toMatchObject({ phase: 'done', reason: 'rate-limited' });

    // 再次開始搜尋時，running 階段應立刻清空前次 reason 與 dropped
    let sawRunningState: { reason?: string; dropped: string[] } | undefined;
    const stopWatch = session.subscribe((next) => {
      if (next.phase === 'running' && !sawRunningState) {
        sawRunningState = { reason: next.reason, dropped: [...next.dropped] };
      }
    });
    vi.mocked(transport.search).mockResolvedValueOnce({
      ok: true,
      data: { id: 'q_ok', result: ['r1_0'], total: 10 },
    });
    await session.start();
    stopWatch();
    expect(sawRunningState).toEqual({ reason: undefined, dropped: [] });
    expect(session.getState().reason).toBe('enough');

    // 清除結果（backToMySearch）亦會重置 reason 與 dropped
    await session.backToMySearch();
    expect(session.getState()).toMatchObject({
      phase: 'editing',
      reason: undefined,
      dropped: [],
    });
  });

  it('匯率可用時提供相似度／性價比／價格三段排序切換，只更新彙整批次不重打搜尋並保留原始平手順序', async () => {
    const cache = new TradeResultCache();
    cache.ingestResult(chestResult('source', { life: 100, fire: 90, evasion: 50 }), {
      sourceSearchId: 'user-search',
      league: 'Covens',
    });
    const pricey = {
      ...chestResult('pricey', { life: 100, fire: 90, evasion: 50 }),
      listing: { price: { amount: 100, currency: 'divine' } },
    };
    const balanced = {
      ...chestResult('balanced', { life: 95, fire: 90, evasion: 50 }),
      listing: { price: { amount: 2, currency: 'divine' } },
    };
    const cheapLow = {
      ...chestResult('cheapLow', { life: 70, fire: 60, evasion: 30 }),
      listing: { price: { amount: 0.5, currency: 'divine' } },
    };
    const transport: DisposableSimilarTransport = {
      search: vi.fn(async () => ({
        ok: true as const,
        data: { id: 'q1', result: ['pricey', 'balanced', 'cheapLow'], total: 12 },
      })),
      fetch: vi.fn(async () => ({ ok: true as const, data: [pricey, balanced, cheapLow] })),
      dispose: vi.fn(),
    };
    const rpc = {
      show: vi.fn(async (request: SimilarShowBatchRequest) => ({
        ok: true as const,
        data: { localId: request.localId, previousLocalId: 'search_1' },
      })),
      activate: vi.fn(async () => ({ ok: true as const, data: null })),
      restore: vi.fn(async () => ({ ok: true as const, data: { restored: true } })),
    };
    const session = new SimilarSearchSession(
      createFakeSimilarHost({
        version: 'poe1',
        createTransport: () => transport,
        rpc,
        visibility,
        assets: {
          loadEnglishStats: async () => englishStatText,
          loadPriceInDivine: async () => (_currency, amount) => amount,
        },
        page: {
          cache,
          // 驗證 getLeague() 為 undefined 時會退回來源物品快取的 league（主控台情境）
          getLeague: () => undefined,
          readStatus: async () => undefined,
          readPreferences: () => ({ tolerance: 80, scope: 'category', weaponMode: 'auto' }),
          notify: vi.fn(),
          translate: (key) => key,
        },
      }),
    );
    await session.open('source', ANCHOR);
    await session.start();
    expect(session.getState().priceOrderAvailable).toBe(true);
    // 有匯率時預設性價比：balanced（98% / 2d）排在 pricey（100% / 100d）前面
    expect(session.getState().sortMode).toBe('value');
    expect(
      session
        .getState()
        .batches.find((b) => b.kind === 'similarity')
        ?.results.map((r) => r.id),
    ).toEqual(['balanced', 'pricey', 'cheapLow']);

    // 切到純價格：cheapLow（0.5d）排第一
    await session.setSortMode('price');
    expect(transport.search).toHaveBeenCalledTimes(1);
    expect(session.getState().sortMode).toBe('price');
    expect(
      session
        .getState()
        .batches.find((b) => b.kind === 'similarity')
        ?.results.map((r) => r.id),
    ).toEqual(['cheapLow', 'balanced', 'pricey']);
    expect(rpc.show).toHaveBeenLastCalledWith(
      expect.objectContaining({
        localId: 'poexd_similar_similarity',
        items: [cheapLow, balanced, pricey],
      }),
    );

    // 切回純相似度：還原原本順序
    await session.setSortMode('similarity');
    expect(session.getState().sortMode).toBe('similarity');
    expect(
      session
        .getState()
        .batches.find((b) => b.kind === 'similarity')
        ?.results.map((r) => r.id),
    ).toEqual(['pricey', 'balanced', 'cheapLow']);
    // 帶價結果 ≥ 2 筆時自動建立 Pareto 散佈圖（cheapLow 0.5d、balanced 2d、pricey 100d 皆為拐點）
    expect(session.getState().paretoChart?.frontier.map((p) => p.id)).toEqual([
      'cheapLow',
      'balanced',
      'pricey',
    ]);
  });

  it('開啟草稿時載入降一階建議；Pareto 圖依目前分頁情境切換，且定位優先留在本批或切回彙整', async () => {
    const { session, rpc } = setup([10]);
    const locateResult = vi.fn(() => true);
    const priced = (id: string, amount: number, life: number) => ({
      ...chestResult(id, { life, fire: 90, evasion: 50 }),
      listing: { price: { amount, currency: 'chaos' } },
    });
    let searchCall = 0;
    const sessionWithExtras = new SimilarSearchSession(
      createFakeSimilarHost({
        version: 'poe1',
        createTransport: () => ({
          search: vi.fn(async () => {
            searchCall += 1;
            // 第 1 次 strict（2 筆具價差）；第 2 次 floor（2 筆皆同價 10c，不具價差）
            if (searchCall === 1) {
              return { ok: true as const, data: { id: 'q1', result: ['r1', 'r2'], total: 2 } };
            }
            return { ok: true as const, data: { id: 'q2', result: ['f1', 'f2'], total: 2 } };
          }),
          fetch: vi.fn(async (ids: readonly string[]) => ({
            ok: true as const,
            data: ids.map((id) => {
              if (id === 'r1') return priced('r1', 20, 90);
              if (id === 'r2') return priced('r2', 80, 100);
              if (id === 'f1') return priced('f1', 10, 75);
              return priced('f2', 10, 82);
            }),
          })),
          dispose: vi.fn(),
        }),
        rpc,
        visibility,
        assets: {
          loadEnglishStats: async () => englishStatText,
          loadPriceInBase: async () => (_currency, amount) => amount,
          loadTierLadders: async () => ({
            'explicit.stat_124859000': {
              steps: [{ tier: 1, lo: 40, hi: 49, floor: 40 }],
              sourceTier: 1,
            },
          }),
        },
        page: {
          cache: (() => {
            const c = new TradeResultCache();
            c.ingestResult(chestResult('source', { life: 100, fire: 90, evasion: 50 }), {
              sourceSearchId: 'user-search',
            });
            return c;
          })(),
          getLeague: () => 'Covens',
          readStatus: async () => 'available',
          readPreferences: () => ({ tolerance: 80, scope: 'category', weaponMode: 'auto' }),
          locateResult,
          notify: vi.fn(),
          translate: (key) => key,
        },
      }),
    );
    await sessionWithExtras.open('source', ANCHOR);
    await vi.waitFor(() =>
      expect(sessionWithExtras.getState().tierLadders).toEqual({
        'explicit.stat_124859000': {
          steps: [{ tier: 1, lo: 40, hi: 49, floor: 40 }],
          sourceTier: 1,
        },
      }),
    );
    await sessionWithExtras.start();
    // 預設停在彙整分頁：全局 Pareto 包含全部 4 筆
    expect(sessionWithExtras.getState().activeKey).toBe('similarity');
    expect(sessionWithExtras.getState().paretoChart?.points.length).toBe(4);

    // 切到有價差的單一批次（strict：20c vs 80c）：顯示該批次專屬 2 點 Pareto
    await sessionWithExtras.activate('strict');
    expect(sessionWithExtras.getState().paretoChart?.points.map((p) => p.id)).toEqual(['r1', 'r2']);
    // 點擊本批次內的點：維持留在 strict 分頁直接定位，不強制切走
    await sessionWithExtras.locateResult('r1');
    expect(sessionWithExtras.getState().activeKey).toBe('strict');
    expect(locateResult).toHaveBeenCalledWith('r1');

    // 點擊不在本批次的點：自動切回 similarity 再定位
    await sessionWithExtras.locateResult('f1');
    expect(sessionWithExtras.getState().activeKey).toBe('similarity');
    expect(locateResult).toHaveBeenCalledWith('f1');

    // 切到純同價單一批次（floor：兩筆皆 10c）：不畫無意義的垂直線，隱藏 Pareto
    await sessionWithExtras.activate('floor');
    expect(sessionWithExtras.getState().paretoChart).toBeUndefined();

    // 切回我的搜尋：隱藏 Pareto
    await sessionWithExtras.activate(HOME_BATCH_KEY);
    expect(sessionWithExtras.getState().paretoChart).toBeUndefined();
    void session;
  });

  it('分頁切換採樂觀更新：RPC 未回傳前先切亮目標分頁，失敗回滾且快速連點不覆寫較新切換', async () => {
    const { session, rpc } = setup([3, 8]);
    await session.open('source', ANCHOR);
    await session.start();
    expect(session.getState().activeKey).toBe('similarity');

    // 1. 樂觀更新並在失敗時回滾
    let resolveFirst!: (value: unknown) => void;
    rpc.activate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }) as never,
    );
    const failedSwitch = session.activate('strict');
    expect(session.getState().activeKey).toBe('strict');
    resolveFirst({ ok: false, code: 'SIMILAR_ACTIVATE_FAILED', error: 'boom' });
    await failedSwitch;
    expect(session.getState().activeKey).toBe('similarity');

    // 2. 快速連點鏈式失敗（similarity → strict 敗 → floor 敗）：回滾到最後確認的 similarity 而非失敗的 strict
    let resolveB!: (value: unknown) => void;
    let resolveC!: (value: unknown) => void;
    rpc.activate
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveB = resolve;
          }) as never,
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveC = resolve;
          }) as never,
      );
    const clickB = session.activate('strict');
    const clickC = session.activate('floor');
    expect(session.getState().activeKey).toBe('floor');
    resolveB({ ok: false, code: 'SIMILAR_ACTIVATE_FAILED', error: 'b-fail' });
    await clickB;
    expect(session.getState().activeKey).toBe('floor');
    resolveC({ ok: false, code: 'SIMILAR_ACTIVATE_FAILED', error: 'c-fail' });
    await clickC;
    expect(session.getState().activeKey).toBe('similarity');

    // 3. 切回我的搜尋：在 RPC 確認前不得提早解除 isSimilarBatchActive（ADR-0020 Decision 8）
    let resolveHome!: (value: unknown) => void;
    rpc.activate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveHome = resolve;
        }) as never,
    );
    const toHome = session.activate(HOME_BATCH_KEY);
    expect(session.getState().activeKey).toBe(HOME_BATCH_KEY);
    expect(visibility.active).toBe(true);
    resolveHome({ ok: true, data: null });
    await toHome;
    expect(visibility.active).toBe(false);
  });

  it('切換彙整排序優先走輕量 reorder RPC，失敗時自動退回完整 show-batch；中途切分頁失敗亦回滾 sortMode', async () => {
    const cache = new TradeResultCache();
    cache.ingestResult(chestResult('source', { life: 100, fire: 90, evasion: 50 }), {
      sourceSearchId: 'user-search',
      league: 'Covens',
    });
    const a = {
      ...chestResult('a', { life: 100, fire: 90, evasion: 50 }),
      listing: { price: { amount: 50, currency: 'divine' } },
    };
    const b = {
      ...chestResult('b', { life: 90, fire: 80, evasion: 45 }),
      listing: { price: { amount: 1, currency: 'divine' } },
    };
    const reorder = vi.fn(async () => ({ ok: true as const, data: null }));
    const rpc = {
      show: vi.fn(async (request: SimilarShowBatchRequest) => ({
        ok: true as const,
        data: { localId: request.localId, previousLocalId: 'search_1' },
      })),
      activate: vi.fn(async () => ({ ok: true as const, data: null })),
      reorder,
      restore: vi.fn(async () => ({ ok: true as const, data: { restored: true } })),
    };
    const session = new SimilarSearchSession(
      createFakeSimilarHost({
        version: 'poe1',
        createTransport: () => ({
          search: vi.fn(async () => ({
            ok: true as const,
            data: { id: 'q1', result: ['a', 'b'], total: 10 },
          })),
          fetch: vi.fn(async () => ({ ok: true as const, data: [a, b] })),
          dispose: vi.fn(),
        }),
        rpc,
        visibility,
        assets: {
          loadEnglishStats: async () => englishStatText,
          loadPriceInDivine: async () => (_currency, amount) => amount,
        },
        page: {
          cache,
          getLeague: () => 'Covens',
          readStatus: async () => undefined,
          readPreferences: () => ({ tolerance: 80, scope: 'category', weaponMode: 'auto' }),
          notify: vi.fn(),
          translate: (key) => key,
        },
      }),
    );
    await session.open('source', ANCHOR);
    await session.start();
    rpc.show.mockClear();

    // 1. reorder 成功：只送 ID 陣列，不重打 show-batch
    await session.setSortMode('price');
    expect(reorder).toHaveBeenCalledWith({
      localId: 'poexd_similar_similarity',
      resultIds: ['b', 'a'],
      sort: {},
    });
    expect(rpc.show).not.toHaveBeenCalled();
    expect(session.getState().sortMode).toBe('price');

    // 2. reorder 失敗：自動退回 show-batch 完成重排
    reorder.mockResolvedValueOnce({
      ok: false as const,
      code: 'SIMILAR_REORDER_FAILED',
      error: 'mismatch',
    } as never);
    await session.setSortMode('similarity');
    expect(rpc.show).toHaveBeenCalledTimes(1);
    expect(session.getState().sortMode).toBe('similarity');

    // 3. 排序進行中立刻切往 strict 且 reorder 失敗：回滾 sortMode 而不搶回 activeKey
    let resolveFailReorder!: (value: unknown) => void;
    reorder.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFailReorder = resolve;
        }) as never,
    );
    rpc.show.mockClear();
    const sortTask = session.setSortMode('price');
    const tabTask = session.activate('strict');
    await tabTask;
    resolveFailReorder({ ok: false, code: 'SIMILAR_REORDER_FAILED', error: 'mismatch' });
    await sortTask;
    expect(rpc.show).not.toHaveBeenCalled();
    expect(session.getState().activeKey).toBe('strict');
    expect(session.getState().sortMode).toBe('similarity');
  });

  it('點官方排序欄位時在本地排序顯示中的批次並寫入官方 sort；同欄位反向、面板排序或失敗時清除', async () => {
    const cache = new TradeResultCache();
    cache.ingestResult(chestResult('source', { life: 100, fire: 90, evasion: 50 }), {
      sourceSearchId: 'user-search',
      league: 'Covens',
    });
    const withFee = (id: string, fee: number | undefined, divine: number) => ({
      ...chestResult(id, { life: 100, fire: 90, evasion: 50 }),
      listing: {
        price: { amount: divine, currency: 'divine' },
        ...(fee === undefined ? {} : { fee }),
      },
    });
    const entries = [withFee('a', 300, 3), withFee('b', 100, 1), withFee('c', undefined, 2)];
    const reorder = vi.fn(async () => ({ ok: true as const, data: null }));
    const rpc = {
      show: vi.fn(async (request: SimilarShowBatchRequest) => ({
        ok: true as const,
        data: { localId: request.localId, previousLocalId: 'search_1' },
      })),
      activate: vi.fn(async () => ({ ok: true as const, data: null })),
      reorder,
      restore: vi.fn(async () => ({ ok: true as const, data: { restored: true } })),
    };
    const notify = vi.fn();
    const session = new SimilarSearchSession(
      createFakeSimilarHost({
        version: 'poe1',
        createTransport: () => ({
          search: vi.fn(async () => ({
            ok: true as const,
            data: { id: 'q1', result: ['a', 'b', 'c'], total: 10 },
          })),
          fetch: vi.fn(async () => ({ ok: true as const, data: entries })),
          dispose: vi.fn(),
        }),
        rpc,
        visibility,
        assets: {
          loadEnglishStats: async () => englishStatText,
          loadPriceInDivine: async () => (_currency, amount) => amount,
        },
        page: {
          cache,
          getLeague: () => 'Covens',
          readStatus: async () => undefined,
          readPreferences: () => ({ tolerance: 80, scope: 'category', weaponMode: 'auto' }),
          notify,
          translate: (key) => key,
        },
      }),
    );
    await session.open('source', ANCHOR);
    // 顯示使用者自己的搜尋時不處理
    await session.sortActiveByField('fee');
    expect(reorder).not.toHaveBeenCalled();

    await session.start();
    // 新批次顯示時清掉官方排序箭頭
    expect(rpc.show.mock.calls.every(([request]) => request.sort !== undefined)).toBe(true);
    expect(session.getState().activeKey).toBe('similarity');
    rpc.show.mockClear();

    // 1. 手續費預設升冪，沒有值的排最後
    await session.sortActiveByField('fee');
    expect(reorder).toHaveBeenLastCalledWith({
      localId: 'poexd_similar_similarity',
      resultIds: ['b', 'a', 'c'],
      sort: { fee: 'asc' },
    });
    expect(session.getState().fieldSorts).toEqual({
      similarity: { field: 'fee', direction: 'asc' },
    });
    expect(session.activeView()?.batch.results.map((result) => result.id)).toEqual(['b', 'a', 'c']);

    // 2. 同欄位再點一次反向
    await session.sortActiveByField('fee');
    expect(reorder).toHaveBeenLastCalledWith({
      localId: 'poexd_similar_similarity',
      resultIds: ['a', 'b', 'c'],
      sort: { fee: 'desc' },
    });

    // 3. 面板選回同一個排序模式也會清掉欄位排序並重排
    await session.setSortMode(session.getState().sortMode);
    expect(reorder).toHaveBeenLastCalledWith(expect.objectContaining({ sort: {} }));
    expect(session.getState().fieldSorts).toEqual({});

    // 4. reorder 與 show-batch 都失敗時回滾順序與欄位排序並提示
    const before = session.activeView()?.batch.results.map((result) => result.id);
    reorder.mockResolvedValueOnce({ ok: false, code: 'X', error: 'x' } as never);
    rpc.show.mockResolvedValueOnce({ ok: false, code: 'X', error: 'x' } as never);
    await session.sortActiveByField('fee');
    expect(rpc.show).toHaveBeenLastCalledWith(expect.objectContaining({ sort: { fee: 'asc' } }));
    expect(session.getState().fieldSorts).toEqual({});
    expect(session.activeView()?.batch.results.map((result) => result.id)).toEqual(before);
    expect(notify).toHaveBeenCalledWith('renderFailed', 'error');

    // 5. 回到我的搜尋時清掉
    await session.sortActiveByField('fee');
    await session.backToMySearch();
    expect(session.getState().fieldSorts).toEqual({});
  });
});

describe('SimilarSearchSession 與結果看板', () => {
  it('每一批的官方 search id 都登記給結果看板略過', async () => {
    const { session } = setup();
    await session.open('source', ANCHOR);
    await session.start();
    expect(visibility.searchIds.has('q1')).toBe(true);
    expect(visibility.searchIds.has('q2')).toBe(true);
    expect(visibility.searchIds.has('user-search')).toBe(false);
  });

  it('找相似取回與官方搜尋重複的 id 時保留原本的官方 sourceSearchId', async () => {
    const { session, transport, cache } = setup([10]);
    vi.mocked(transport.search).mockResolvedValueOnce({
      ok: true,
      data: { id: 'q_dup', result: ['source', 'fresh_1'], total: 10 },
    });
    await session.open('source', ANCHOR);
    await session.start();
    expect(cache.get('source')?.sourceSearchId).toBe('user-search');
    expect(cache.entriesForSearch('user-search').map((entry) => entry.id)).toEqual(['source']);
    expect(cache.get('fresh_1')?.sourceSearchId).toBe('q_dup');
  });

  it('顯示合成批次時標記 isSimilarBatchActive，切回我的搜尋或關閉後還原；釘選物品未帶 item.league 時沿用傳入的 league', async () => {
    const cache = new TradeResultCache();
    const { item } = chestResult('pinned', { life: 100, fire: 90, evasion: 50 });
    const sanitizedPinnedItem = { ...item };
    delete (sanitizedPinnedItem as Record<string, unknown>).league;
    const createTransport = vi.fn((): DisposableSimilarTransport => ({
      search: vi.fn(async () => ({
        ok: true as const,
        data: { id: 'q_pin', result: ['r1'], total: 10 },
      })),
      fetch: vi.fn(async () => ({
        ok: true as const,
        data: [chestResult('r1', { life: 95, fire: 85, evasion: 50 })],
      })),
      dispose: vi.fn(),
    }));
    const rpc = {
      show: vi.fn(async (request: SimilarShowBatchRequest) => ({
        ok: true as const,
        data: { localId: request.localId, previousLocalId: 'search_1' },
      })),
      activate: vi.fn(async () => ({ ok: true as const, data: null })),
      restore: vi.fn(async () => ({ ok: true as const, data: { restored: true } })),
    };
    const session = new SimilarSearchSession(
      createFakeSimilarHost({
        version: 'poe1',
        createTransport,
        rpc,
        visibility,
        assets: {
          loadEnglishStats: async () => englishStatText,
        },
        page: {
          cache,
          getLeague: () => undefined,
          readStatus: async () => undefined,
          readPreferences: () => ({ tolerance: 80, scope: 'category', weaponMode: 'auto' }),
          notify: vi.fn(),
          translate: (key) => key,
        },
      }),
    );
    expect(visibility.active).toBe(false);
    await session.openItem(sanitizedPinnedItem, ANCHOR, 'Covens');
    await session.start();
    expect(createTransport).toHaveBeenCalledWith('Covens');
    expect(visibility.active).toBe(true);
    await session.activate(HOME_BATCH_KEY);
    expect(visibility.active).toBe(false);
    await session.activate('strict');
    expect(visibility.active).toBe(true);
    await session.close();
    expect(visibility.active).toBe(false);
  });

  it('沒有匯率時以過半的同幣別作價格軸：階梯、Pareto 圖與價格排序照常提供', async () => {
    const cache = new TradeResultCache();
    cache.ingestResult(chestResult('source', { life: 100, fire: 90, evasion: 50 }), {
      sourceSearchId: 'user-search',
      league: 'Covens',
    });
    const listed = (id: string, life: number, amount: number, currency = 'divine') => ({
      ...chestResult(id, { life, fire: 90, evasion: 50 }),
      listing: { price: { amount, currency }, hideout_token: `token-${id}` },
    });
    const pages: string[][] = [
      [],
      Array.from({ length: 10 }, (_, n) => `f${n}`),
      Array.from({ length: 10 }, (_, n) => `c${n}`),
      ['s1'],
      ['s2'],
      ['s3'],
    ];
    const totals = [0, 300, 300, 40, 40, 40];
    const items: Record<string, ReturnType<typeof listed>> = {};
    pages[1].forEach((id, n) => (items[id] = listed(id, 40, 1 + n * 0.1)));
    pages[2].forEach((id) => (items[id] = listed(id, 100, 80)));
    items.s1 = listed('s1', 90, 3);
    items.s2 = listed('s2', 95, 9);
    items.s3 = listed('s3', 98, 27, 'chaos');
    const bodies: Record<string, unknown>[] = [];
    let search = 0;
    const transport: DisposableSimilarTransport = {
      search: vi.fn(async (body: Record<string, unknown>) => {
        bodies.push(body);
        const index = search++;
        return {
          ok: true as const,
          data: { id: `q${index + 1}`, result: pages[index] ?? [], total: totals[index] ?? 0 },
        };
      }),
      fetch: vi.fn(async (ids: readonly string[]) => ({
        ok: true as const,
        data: ids.map((id) => items[id]),
      })),
      dispose: vi.fn(),
    };
    const session = new SimilarSearchSession(
      createFakeSimilarHost({
        version: 'poe1',
        createTransport: () => transport,
        visibility,
        rpc: {
          show: vi.fn(async (request: SimilarShowBatchRequest) => ({
            ok: true as const,
            data: { localId: request.localId, previousLocalId: 'search_1' },
          })),
          activate: vi.fn(async () => ({ ok: true as const, data: null })),
          restore: vi.fn(async () => ({ ok: true as const, data: { restored: true } })),
        },
        assets: {
          loadEnglishStats: async () => englishStatText,
        },
        page: {
          cache,
          getLeague: () => 'Covens',
          readStatus: async () => undefined,
          readPreferences: () => ({ tolerance: 80, scope: 'category', weaponMode: 'auto' }),
          notify: vi.fn(),
          translate: (key) => key,
        },
      }),
    );
    await session.open('source', ANCHOR);
    await session.start();

    const state = session.getState();
    expect(state.batches.filter((batch) => batch.kind === 'staircase').length).toBeGreaterThan(0);
    expect(
      state.batches
        .filter((batch) => batch.kind === 'staircase')
        .every((batch) => batch.priceCurrency === 'divine'),
    ).toBe(true);
    const staircasePrice = (
      bodies[3].query as { filters: { trade_filters: { filters: { price: unknown } } } }
    ).filters.trade_filters.filters.price;
    expect(staircasePrice).toMatchObject({ option: 'divine' });
    expect(state.priceOrderAvailable).toBe(true);
    expect(state.paretoChart?.baseCurrency).toBe('divine');
    expect(state.paretoChart?.points.length).toBeGreaterThanOrEqual(2);

    await session.setSortMode('price');
    const ordered = session
      .getState()
      .batches.find((batch) => batch.kind === 'similarity')
      ?.results.map((result) => result.id);
    expect(ordered?.[0]).toBe('f0');
    // 標價不是主要通貨的物品視為無法換算，排在最後
    expect(ordered?.at(-1)).toBe('s3');
  });
});

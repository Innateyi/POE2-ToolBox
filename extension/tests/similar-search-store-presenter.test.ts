import { describe, expect, it, vi } from 'vitest';
import { SimilarSearchSession } from '@/entrypoints/content/logic/similar-search-session';
import {
  HOME_BATCH_KEY,
  SyntheticStorePresenter,
} from '@/entrypoints/content/logic/similar-search-store-presenter';
import type { SimilarBatch } from '@/utils/similar-item-search';
import type { SimilarShowBatchRequest } from '@/utils/similar-search-rpc';
import { TradeResultCache } from '@/utils/trade-result-cache';
import { createFakeBatchVisibility, createFakeSimilarHost } from './helpers/similar-search-fakes';
import { chestResult } from './helpers/similar-search-fixtures';

const ANCHOR = { top: 10, left: 10, bottom: 40, right: 300 };

const batch = (key: string): SimilarBatch => ({
  key,
  kind: 'strict',
  total: 1,
  inexact: false,
  results: [
    {
      id: 'a',
      entry: chestResult('a', { life: 100 }),
      similarity: 1,
      excess: 0,
      marks: {},
    },
  ],
});

function presenterWith(previousLocalId = 'search_1') {
  const rpc = {
    show: vi.fn(async (request: SimilarShowBatchRequest) => ({
      ok: true as const,
      data: { localId: request.localId, previousLocalId },
    })),
    activate: vi.fn(async () => ({ ok: true as const, data: null })),
    reorder: vi.fn(async () => ({ ok: false as const, code: 'X', error: 'x' })),
    restore: vi.fn(async () => ({ ok: true as const, data: { restored: true } })),
  };
  const visibility = createFakeBatchVisibility();
  return { presenter: new SyntheticStorePresenter('poe1', { rpc, visibility }), rpc, visibility };
}

describe('SyntheticStorePresenter：使用者自己 search 的 localId', () => {
  it('只在寫入新批次且仍有效時記下，回到我的搜尋才切得回去', async () => {
    const { presenter, rpc } = presenterWith();
    expect(await presenter.show(batch('strict'), 'Standard', { recordHomeIf: () => true })).toBe(
      true,
    );
    await presenter.activate(HOME_BATCH_KEY);
    expect(rpc.activate).toHaveBeenCalledWith('search_1');
  });

  it('已過期的寫入、重建或重排退回完整寫入都不記', async () => {
    const stale = presenterWith();
    await stale.presenter.show(batch('strict'), 'Standard', { recordHomeIf: () => false });
    expect(stale.presenter.activate(HOME_BATCH_KEY)).toBeUndefined();

    const rebuilt = presenterWith();
    await rebuilt.presenter.show(batch('strict'), 'Standard', { sort: { fee: 'asc' } });
    expect(rebuilt.presenter.activate(HOME_BATCH_KEY)).toBeUndefined();

    const rewritten = presenterWith();
    expect(
      await rewritten.presenter.rewrite(
        batch('strict'),
        'Standard',
        {},
        { stillCurrent: () => true },
      ),
    ).toBe(true);
    expect(rewritten.rpc.show).toHaveBeenCalledTimes(1);
    expect(rewritten.presenter.activate(HOME_BATCH_KEY)).toBeUndefined();
  });

  it('官方確認分頁時立即同步啟用旗標；切回 home 確認後才解除', () => {
    const { presenter, visibility } = presenterWith();
    presenter.confirm('strict', false);
    expect(visibility.active).toBe(true);
    presenter.confirm(HOME_BATCH_KEY, false);
    expect(visibility.active).toBe(false);
  });
});

describe('SimilarSearchSession：切換排序時缺少評估', () => {
  it('提示渲染失敗並保留原本的批次，不拋出未處理的錯誤', async () => {
    const cache = new TradeResultCache();
    cache.ingestResult(chestResult('source', { life: 100, fire: 90, evasion: 50 }), {
      sourceSearchId: 'user-search',
    });
    const notify = vi.fn();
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
        rpc,
        createTransport: () => ({
          search: vi.fn(async () => ({
            ok: true as const,
            data: { id: 'q1', result: ['r1', 'r2'], total: 2 },
          })),
          fetch: vi.fn(async (ids: readonly string[]) => ({
            ok: true as const,
            data: ids.map((id) => chestResult(id, { life: 95, fire: 85, evasion: 50 })),
          })),
          dispose: vi.fn(),
        }),
        assets: { loadPriceInDivine: async () => (_currency, amount) => amount },
        page: { cache, notify },
      }),
    );
    await session.open('source', ANCHOR);
    await session.start();
    const before = session.getState().batches;
    // 模擬執行流程與面板的候選物品不一致：多一件沒有評估的物品
    const fetched = (session as unknown as { fetchedEntries: Map<string, unknown> }).fetchedEntries;
    fetched.set('orphan', chestResult('orphan', { life: 1 }));
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(session.setSortMode('price')).resolves.toBeUndefined();

    expect(notify).toHaveBeenCalledWith('renderFailed', 'error');
    expect(session.getState().batches).toBe(before);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

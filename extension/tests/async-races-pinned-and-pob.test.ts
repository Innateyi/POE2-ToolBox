// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref, type App } from 'vue';
import { ConfigProvider } from 'reka-ui';
import { dispatchPoeEvent } from '@/utils/event-contracts';
import type { PinnedItemSnapshot } from '@/utils/pinned-items';
import { createPobMenus } from '@/components/sidebar/pob-workspace/menus';
import PobBuildImportDialog from '@/components/sidebar/pob-build/PobBuildImportDialog.vue';
import { deferred, flushPromises } from './helpers/async-race-helpers';

const {
  mockClient,
  mockTravelToHideout,
  mockCurrentLeague,
  mockPreferences,
  mockSubscribeListeners,
} = vi.hoisted(() => ({
  mockSubscribeListeners: new Set<(next: PinnedItemSnapshot[]) => void>(),
  mockClient: {
    list: vi.fn<() => Promise<PinnedItemSnapshot[]>>(),
    subscribe: vi.fn<(listener: (next: PinnedItemSnapshot[]) => void) => () => void>(),
    markSold: vi.fn(async () => ({ ok: true as const })),
    unpin: vi.fn(async () => ({ ok: true as const })),
    reorder: vi.fn<() => Promise<{ ok: boolean }>>(),
    clear: vi.fn(async () => ({ ok: true as const })),
    clearSold: vi.fn(async () => ({ ok: true as const })),
  },
  mockTravelToHideout: vi.fn(),
  mockCurrentLeague: { value: 'Settlers' as string | undefined },
  mockPreferences: vi.fn(async () => ({
    ok: true as const,
    value: {
      subscribe: (fn: (s: { enablePriceComparison: boolean }) => void) => {
        fn({ enablePriceComparison: true });
        return () => {};
      },
    },
  })),
}));

vi.mock('@/utils/pinned-item-client', () => ({
  createPinnedItemClient: () => mockClient,
}));

vi.mock('@/utils/pinned-item-actions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/pinned-item-actions')>()),
  travelToHideout: (...args: unknown[]) => mockTravelToHideout(...args),
}));

vi.mock('@/utils/trade-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/trade-context')>()),
  getPoeVersion: () => 'poe1',
  getTradeLeague: () => mockCurrentLeague.value,
}));

vi.mock('@/utils/preferences', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/preferences')>()),
  getPreferences: (...args: unknown[]) => mockPreferences(...(args as [])),
}));

import { usePinnedItems } from '@/components/sidebar/pinned-items/usePinnedItems';

function makePinnedItem(id: string, league: string): PinnedItemSnapshot {
  return {
    id,
    gameVersion: 'poe1',
    league,
    realm: 'international',
    origin: window.location.origin,
    pinnedAt: 1,
    locale: 'zh-TW',
    item: { name: `Item ${id}`, typeLine: 'Ring', baseType: 'Ring' },
    listing: {
      price: { amount: 1, currency: 'divine' },
      whisper: `@seller Hi ${id}`,
      instantBuyout: false,
    },
  };
}

function mountComposable<T>(factory: () => T): { result: T; unmount: () => void } {
  let result!: T;
  const host = document.createElement('div');
  const app: App = createApp({
    setup() {
      result = factory();
      return () => null;
    },
  });
  app.mount(host);
  return { result, unmount: () => app.unmount() };
}

describe('usePinnedItems async race & SPA league hygiene (#66)', () => {
  beforeEach(() => {
    mockSubscribeListeners.clear();
    mockCurrentLeague.value = 'Settlers';
    mockClient.list.mockReset();
    mockClient.subscribe.mockReset().mockImplementation((listener) => {
      mockSubscribeListeners.add(listener);
      return () => mockSubscribeListeners.delete(listener);
    });
    mockClient.reorder.mockReset();
    mockClient.clearSold.mockReset().mockResolvedValue({ ok: true });
    mockTravelToHideout.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('prevents stale initial client.list() from overwriting newer client.subscribe() push', async () => {
    const initialList = deferred<PinnedItemSnapshot[]>();
    mockClient.list.mockReturnValue(initialList.promise);

    const { result, unmount } = mountComposable(() => usePinnedItems());
    await flushPromises();

    const newer = [makePinnedItem('newer-1', 'Settlers')];
    for (const listener of mockSubscribeListeners) listener(newer);
    expect(result.items.value.map((i) => i.id)).toEqual(['newer-1']);

    // Stale initial list resolves afterwards -> must be discarded
    initialList.resolve([makePinnedItem('stale-1', 'Settlers')]);
    await flushPromises();
    expect(result.items.value.map((i) => i.id)).toEqual(['newer-1']);

    unmount();
  });

  it('reacts to SPA league navigation events to update currentLeague and visibleItems', async () => {
    const settlersItem = makePinnedItem('a', 'Settlers');
    const standardItem = makePinnedItem('b', 'Standard');
    mockClient.list.mockResolvedValue([settlersItem, standardItem]);

    const { result, unmount } = mountComposable(() => usePinnedItems());
    await flushPromises();

    expect(result.currentLeague.value).toBe('Settlers');
    expect(result.visibleItems.value.map((i) => i.id)).toEqual(['a']);

    // Simulate SPA route navigation to Standard league
    mockCurrentLeague.value = 'Standard';
    dispatchPoeEvent('poexd-history-changed');
    await nextTick();

    expect(result.currentLeague.value).toBe('Standard');
    expect(result.visibleItems.value.map((i) => i.id)).toEqual(['b']);

    await result.clearSold();
    expect(mockClient.clearSold).toHaveBeenCalledWith('Standard');

    unmount();
  });

  it('guards travel() and reorder() against post-unmount mutations and stale fallback list()', async () => {
    const itemA = makePinnedItem('a', 'Settlers');
    const itemB = makePinnedItem('b', 'Settlers');
    mockClient.list.mockResolvedValue([itemA, itemB]);

    const travelDeferred = deferred<{ status: 'sold' }>();
    mockTravelToHideout.mockReturnValue(travelDeferred.promise);

    const reorderDeferred = deferred<{ ok: boolean }>();
    const fallbackListDeferred = deferred<PinnedItemSnapshot[]>();
    mockClient.reorder.mockReturnValue(reorderDeferred.promise);

    const { result, unmount } = mountComposable(() => usePinnedItems());
    await flushPromises();

    // Case 1: failed reorder whose fallback list is superseded by a newer subscribe push
    mockClient.list.mockReturnValueOnce(fallbackListDeferred.promise);
    const reorderPromise = result.reorder(['b', 'a']);
    reorderDeferred.resolve({ ok: false });
    await flushPromises();

    const pushed = [makePinnedItem('c', 'Settlers')];
    for (const listener of mockSubscribeListeners) listener(pushed);
    fallbackListDeferred.resolve([itemA, itemB]);
    await reorderPromise;
    expect(result.items.value.map((i) => i.id)).toEqual(['c']);

    // Case 2: travel settles after unmount -> no state mutation, no markSold
    const travelPromise = result.travel(itemA);
    unmount();
    travelDeferred.resolve({ status: 'sold' });
    await travelPromise;
    expect(mockClient.markSold).not.toHaveBeenCalled();
    expect(result.states.value[itemA.id]).toBeUndefined();
  });
});

describe('createPobMenus same-row reopen & error hygiene (#66)', () => {
  it('discards stale folder list when the same row menu is closed and reopened', async () => {
    const first = deferred<Array<{ id: string; name: string; depth: number }>>();
    const second = deferred<Array<{ id: string; name: string; depth: number }>>();
    let call = 0;
    const menus = createPobMenus(() => (++call === 1 ? first.promise : second.promise));

    menus.setRowMenuOpen('build-1', 'gear:amulet', true);
    menus.setRowMenuOpen('build-1', 'gear:amulet', false);
    menus.setRowMenuOpen('build-1', 'gear:amulet', true);

    second.resolve([{ id: 'f2', name: 'Fresh Folder', depth: 0 }]);
    await flushPromises();
    expect(menus.bookmarkFolders.value).toEqual([{ id: 'f2', name: 'Fresh Folder', depth: 0 }]);

    // Stale first load resolves late for the SAME row -> must not overwrite
    first.resolve([{ id: 'f1', name: 'Stale Folder', depth: 0 }]);
    await flushPromises();
    expect(menus.bookmarkFolders.value).toEqual([{ id: 'f2', name: 'Fresh Folder', depth: 0 }]);
  });

  it('recovers cleanly to empty array when listBookmarkFolders rejects and ignores post-dispose', async () => {
    const pending = deferred<Array<{ id: string; name: string; depth: number }>>();
    const menus = createPobMenus(() => pending.promise);

    menus.setRowMenuOpen('build-1', 'gear:ring', true);
    pending.reject(new Error('storage error'));
    await flushPromises();
    expect(menus.bookmarkFolders.value).toEqual([]);

    const pendingAfterDispose = deferred<Array<{ id: string; name: string; depth: number }>>();
    const menus2 = createPobMenus(() => pendingAfterDispose.promise);
    menus2.setRowMenuOpen('build-1', 'gear:ring', true);
    menus2.dispose();
    pendingAfterDispose.resolve([{ id: 'f1', name: 'Late', depth: 0 }]);
    await flushPromises();
    expect(menus2.bookmarkFolders.value).toBeNull();
  });
});

describe('PobBuildImportDialog debounced preview & onWatcherCleanup (#66)', () => {
  let app: App | null = null;
  let host: HTMLElement | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    app?.unmount();
    app = null;
    host?.remove();
    host = null;
    document.body.innerHTML = '';
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('debounces rapid codeInput changes and cancels pending preview on close', async () => {
    const open = ref(true);
    const previewName = vi.fn(async (code: string) => `Build for ${code}`);
    host = document.createElement('div');
    document.body.appendChild(host);

    app = createApp({
      setup() {
        return () =>
          h(ConfigProvider, {}, () =>
            h(PobBuildImportDialog, {
              open: open.value,
              isBusy: false,
              errorKey: null,
              previewName,
            }),
          );
      },
    });
    app.mount(host);
    await nextTick();

    const codeInput = document.body.querySelector<HTMLInputElement>('[data-pob-build-input]')!;
    const nameInput = document.body.querySelector<HTMLInputElement>('[data-pob-build-name-input]')!;

    codeInput.value = 'A';
    codeInput.dispatchEvent(new Event('input'));
    await nextTick();
    vi.advanceTimersByTime(100);

    codeInput.value = 'AB';
    codeInput.dispatchEvent(new Event('input'));
    await nextTick();
    vi.advanceTimersByTime(100);

    // Neither 'A' nor 'AB' has fired yet because 'A' was cancelled by onWatcherCleanup
    expect(previewName).not.toHaveBeenCalled();

    vi.advanceTimersByTime(60);
    await flushPromises();
    expect(previewName).toHaveBeenCalledTimes(1);
    expect(previewName).toHaveBeenCalledWith('AB');
    expect(nameInput.placeholder).toBe('Build for AB');

    // Type again, then close dialog before debounce fires -> previewName must NOT be called
    codeInput.value = 'ABC';
    codeInput.dispatchEvent(new Event('input'));
    await nextTick();
    open.value = false;
    await nextTick();
    vi.advanceTimersByTime(300);
    await flushPromises();
    expect(previewName).toHaveBeenCalledTimes(1);
  });
});

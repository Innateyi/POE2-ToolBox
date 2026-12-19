// @vitest-environment happy-dom
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { deferred, flushPromises } from './helpers/async-race-helpers';

const {
  historyEntriesRef,
  readCollectionMock,
  subscribeBookmarkMock,
  deriveHintsMock,
  getPreferencesMock,
  domainSnapshotListeners,
} = vi.hoisted(() => ({
  historyEntriesRef: { current: [] as any[] },
  readCollectionMock: vi.fn(),
  subscribeBookmarkMock: vi.fn(),
  deriveHintsMock: vi.fn(),
  getPreferencesMock: vi.fn(),
  domainSnapshotListeners: new Set<(s: any) => void>(),
}));

vi.mock('@/utils/trade-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/trade-context')>()),
  getPoeVersion: () => 'poe1',
}));

vi.mock('@/utils/search-record-messaging', () => ({
  createChromeSearchRecordClient: () => ({
    execute: vi.fn(async () => ({ ok: true, value: undefined })),
  }),
}));

vi.mock('@/components/sidebar/history-domain-feed', () => ({
  createHistoryDomainFeed: (_client: unknown, _version: unknown, onSnapshot: (s: any) => void) => {
    domainSnapshotListeners.add(onSnapshot);
    return {
      start: vi.fn(async () => {
        onSnapshot({ history: historyEntriesRef.current, enabled: true });
      }),
      refresh: vi.fn(async () => {
        onSnapshot({ history: historyEntriesRef.current, enabled: true });
      }),
      stop: vi.fn(() => {
        domainSnapshotListeners.delete(onSnapshot);
      }),
    };
  },
}));

vi.mock('@/utils/bookmark-messaging', () => ({
  createChromeBookmarkClient: () => ({
    readCollection: (...args: unknown[]) => readCollectionMock(...args),
    putBookmark: vi.fn(async () => ({ ok: true, changed: true })),
    putGroup: vi.fn(async () => ({ ok: true, changed: true })),
    subscribe: (...args: unknown[]) => subscribeBookmarkMock(...args),
  }),
}));

vi.mock('@/utils/preferences', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/preferences')>()),
  getPreferences: (...args: unknown[]) => getPreferencesMock(...args),
}));

vi.mock('@/components/sidebar/history-presentation', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/components/sidebar/history-presentation')>();
  return {
    ...original,
    deriveHistoryCriteriaHintsBatch: (...args: unknown[]) => deriveHintsMock(...args),
  };
});

import HistoryPane from '@/components/sidebar/HistoryPane.vue';

function makeEncodedUrl(seed: string) {
  const id = gzipSync(
    Buffer.from(JSON.stringify({ query: { status: { option: 'online' }, name: seed } })),
  ).toString('base64url');
  return `https://www.pathofexile.com/trade/search/Standard/${id}`;
}

describe('HistoryPane async race & watcher hygiene (#66)', () => {
  let app: App | null = null;
  let container: HTMLElement | null = null;

  beforeEach(() => {
    domainSnapshotListeners.clear();
    historyEntriesRef.current = [];
    readCollectionMock.mockReset();
    subscribeBookmarkMock.mockReset();
    deriveHintsMock.mockReset().mockResolvedValue({});
    getPreferencesMock.mockReset().mockResolvedValue({
      ok: true,
      value: {
        read: () => ({ sidebarPosition: 'left', historyClickAction: 'open' }),
        subscribe: (fn: (s: any) => void) => {
          fn({ sidebarPosition: 'left', historyClickAction: 'open' });
          return () => {};
        },
      },
    });
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    app?.unmount();
    app = null;
    container?.remove();
    container = null;
    vi.restoreAllMocks();
  });

  it('discards out-of-order refreshBookmarks() responses and avoids post-unmount writes', async () => {
    const firstRead = deferred<any>();
    const secondRead = deferred<any>();
    const bookmarkListener: { current: (() => void) | null } = { current: null };
    subscribeBookmarkMock.mockImplementation((fn: () => void) => {
      bookmarkListener.current = fn;
      return () => {
        bookmarkListener.current = null;
      };
    });

    let call = 0;
    readCollectionMock.mockImplementation(() => {
      call += 1;
      if (call === 1) return firstRead.promise;
      return secondRead.promise;
    });

    const url1 = makeEncodedUrl('Headhunter');
    historyEntriesRef.current = [
      { id: 'h1', url: url1, name: 'Headhunter', visitedAt: Date.now() },
    ];

    app = createApp(HistoryPane);
    app.mount(container!);
    await flushPromises();

    // Trigger a second bookmark refresh while the initial one is still in flight
    bookmarkListener.current?.();
    secondRead.resolve({
      ok: true,
      value: {
        bookmarks: [{ id: 'bm-new', name: 'Fresh Bookmark', url: url1, groupId: 'g1', order: 0 }],
        groups: [{ id: 'g1', name: 'Folder', order: 0 }],
      },
    });
    await flushPromises();
    // Stale first read resolves late -> must NOT overwrite newer bookmarks
    firstRead.resolve({
      ok: true,
      value: {
        bookmarks: [{ id: 'bm-stale', name: 'Stale Bookmark', url: url1, groupId: 'g1', order: 0 }],
        groups: [{ id: 'g1', name: 'Folder', order: 0 }],
      },
    });
    await flushPromises();
    expect(container!.querySelector('[data-history-loading]')).toBeNull();
    expect(container!.querySelector('[data-history-id="h1"] a')?.textContent?.trim()).toBe(
      'Fresh Bookmark',
    );

    // Third refresh settles after unmount -> ignored cleanly without throwing
    const thirdRead = deferred<any>();
    readCollectionMock.mockReturnValueOnce(thirdRead.promise);
    bookmarkListener.current?.();
    app.unmount();
    app = null;
    thirdRead.resolve({
      ok: true,
      value: {
        bookmarks: [{ id: 'bm-after-unmount', name: 'Ghost', url: url1, groupId: 'g1', order: 0 }],
        groups: [],
      },
    });
    await flushPromises();
  });

  it('cancels stale criteria hint watcher run via onWatcherCleanup when history updates mid-flight', async () => {
    const urlA = makeEncodedUrl('Ring-A');
    const urlB = makeEncodedUrl('Ring-B');
    const urlC = makeEncodedUrl('Ring-C');
    historyEntriesRef.current = [];
    readCollectionMock.mockResolvedValue({
      ok: true,
      value: { bookmarks: [], groups: [] },
    });
    subscribeBookmarkMock.mockReturnValue(() => {});

    app = createApp(HistoryPane);
    app.mount(container!);
    await flushPromises();

    // Now initial loading is done; trigger first hint batch (slow)
    const firstBatch = deferred<Record<string, string>>();
    const secondBatch = deferred<Record<string, string>>();
    deriveHintsMock
      .mockReturnValueOnce(firstBatch.promise)
      .mockReturnValueOnce(secondBatch.promise);

    for (const listener of domainSnapshotListeners) {
      listener({
        history: [
          { id: 'h1', url: urlA, name: 'Ring', visitedAt: Date.now() },
          { id: 'h2', url: urlB, name: 'Ring', visitedAt: Date.now() - 1000 },
        ],
        enabled: true,
      });
    }
    await flushPromises();
    expect(deriveHintsMock).toHaveBeenCalledTimes(1);

    // Update history again while firstBatch is still pending -> onWatcherCleanup cancels firstBatch
    for (const listener of domainSnapshotListeners) {
      listener({
        history: [
          { id: 'h2', url: urlB, name: 'Ring', visitedAt: Date.now() - 1000 },
          { id: 'h3', url: urlC, name: 'Ring', visitedAt: Date.now() - 2000 },
        ],
        enabled: true,
      });
    }
    await flushPromises();
    expect(deriveHintsMock).toHaveBeenCalledTimes(2);

    // Stale firstBatch resolves -> cancelled, so urlA/urlB stale hints must not be written
    firstBatch.resolve({ [urlA]: 'Stale Hint A', [urlB]: 'Stale Hint B' });
    await flushPromises();
    expect(container!.textContent).not.toContain('Stale Hint A');
    expect(container!.textContent).not.toContain('Stale Hint B');

    // Second (active) batch must also include shared urlB (not permanently dropped by inFlightHintOwner)
    expect(deriveHintsMock.mock.calls[1][0].map((item: { url: string }) => item.url)).toEqual([
      urlB,
      urlC,
    ]);
    secondBatch.resolve({ [urlB]: 'Fresh Hint B', [urlC]: 'Fresh Hint C' });
    await flushPromises();
    expect(container!.textContent).toContain('Fresh Hint B');
    expect(container!.textContent).toContain('Fresh Hint C');
  });

  it('resolves live history updates arriving while preferences are still loading', async () => {
    const prefDeferred = deferred<any>();
    getPreferencesMock.mockReturnValueOnce(prefDeferred.promise);
    const urlA = makeEncodedUrl('Amulet-A');
    const urlB = makeEncodedUrl('Amulet-B');
    historyEntriesRef.current = [];
    readCollectionMock.mockResolvedValue({
      ok: true,
      value: { bookmarks: [], groups: [] },
    });
    subscribeBookmarkMock.mockReturnValue(() => {});
    deriveHintsMock.mockResolvedValue({ [urlA]: 'Live Hint A', [urlB]: 'Live Hint B' });

    app = createApp(HistoryPane);
    app.mount(container!);
    await flushPromises();
    expect(container!.querySelector('[data-history-loading]')).not.toBeNull();

    // Live history push arrives before prefPromise settles -> must NOT be dropped
    for (const listener of domainSnapshotListeners) {
      listener({
        history: [
          { id: 'h1', url: urlA, name: 'Amulet', visitedAt: Date.now() },
          { id: 'h2', url: urlB, name: 'Amulet', visitedAt: Date.now() - 1000 },
        ],
        enabled: true,
      });
    }
    await flushPromises();

    prefDeferred.resolve({
      ok: true,
      value: {
        read: () => ({ sidebarPosition: 'left', historyClickAction: 'open' }),
        subscribe: (fn: (s: any) => void) => {
          fn({ sidebarPosition: 'left', historyClickAction: 'open' });
          return () => {};
        },
      },
    });
    await flushPromises();

    expect(container!.querySelector('[data-history-loading]')).toBeNull();
    expect(deriveHintsMock).toHaveBeenCalledTimes(1);
    expect(container!.textContent).toContain('Live Hint A');
    expect(container!.textContent).toContain('Live Hint B');
  });

  it('does not duplicate initial criteria hint resolution when isInitialLoading finishes', async () => {
    const urlA = makeEncodedUrl('Mageblood-A');
    const urlB = makeEncodedUrl('Mageblood-B');
    historyEntriesRef.current = [
      { id: 'h1', url: urlA, name: 'Mageblood', visitedAt: Date.now() },
      { id: 'h2', url: urlB, name: 'Mageblood', visitedAt: Date.now() - 1000 },
    ];
    readCollectionMock.mockResolvedValue({
      ok: true,
      value: { bookmarks: [], groups: [] },
    });
    subscribeBookmarkMock.mockReturnValue(() => {});
    deriveHintsMock.mockResolvedValue({
      [urlA]: 'Hint A',
      [urlB]: 'Hint B',
    });

    app = createApp(HistoryPane);
    app.mount(container!);
    await flushPromises();
    await nextTick();

    expect(container!.querySelector('[data-history-loading]')).toBeNull();
    // Called exactly once during onMounted; flipping isInitialLoading -> false does not re-trigger
    expect(deriveHintsMock).toHaveBeenCalledTimes(1);
  });
});

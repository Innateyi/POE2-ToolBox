import {
  computed,
  getCurrentScope,
  onScopeDispose,
  onWatcherCleanup,
  readonly,
  shallowReadonly,
  shallowRef,
  watch,
  type Ref,
} from 'vue';
import type { BookmarkCollectionGroup } from '@/utils/bookmark-collection';
import { sanitizeBookmarkName } from '@/utils/bookmark-collection-schema';
import { getFlattenedFolderTree } from '@/utils/bookmark-folder-tree';
import type { BookmarkViewItem } from '@/utils/bookmark-coordinator';
import { createChromeBookmarkClient } from '@/utils/bookmark-messaging';
import { t } from '@/utils/i18n';
import { isValidPoeCdnImageUrl } from '@/utils/poe-cdn-url';
import type { HistoryEntry } from '@/utils/search-records';
import type { PoeVersion } from '@/utils/trade-context';
import { createTradeSearchCriteriaKeyResolver } from '@/utils/trade-search-criteria-key';
import { parseHistoryUrlMeta, type HistoryUrlMeta } from '../history-presentation';

export interface UseHistoryBookmarkSyncOptions {
  version: PoeVersion;
  history: Readonly<Ref<readonly HistoryEntry[]>>;
  currentPageUrl: Readonly<Ref<string>>;
  isCriteriaWatcherReady: () => boolean;
  showToast: (message: string, tone?: 'default' | 'error') => void;
}

/**
 * 同步書籤集合並與歷史紀錄做三層比對（searchRecordId → 正規化網址 → 解碼條件 key），
 * 同時提供快取的 URL meta 解析與「從歷史加入書籤」寫入流程。
 */
export function useHistoryBookmarkSync(options: UseHistoryBookmarkSyncOptions) {
  const { version, history, currentPageUrl, isCriteriaWatcherReady, showToast } = options;
  const bookmarkClient = createChromeBookmarkClient(version);

  const bookmarks = shallowRef<BookmarkViewItem[]>([]);
  const bookmarkGroups = shallowRef<BookmarkCollectionGroup[]>([]);
  const bookmarksLoaded = shallowRef(false);

  const urlMetaByUrl = computed<ReadonlyMap<string, HistoryUrlMeta>>((previous) => {
    const next = new Map<string, HistoryUrlMeta>();
    const register = (url?: string) => {
      if (!url || next.has(url)) return;
      next.set(url, previous?.get(url) ?? parseHistoryUrlMeta(url));
    };
    register(currentPageUrl.value);
    for (const entry of history.value) register(entry.url);
    for (const bm of bookmarks.value) register(bm?.url);
    return next;
  });

  const getUrlMeta = (url: string): HistoryUrlMeta =>
    urlMetaByUrl.value.get(url) ?? parseHistoryUrlMeta(url);

  const flattenedBookmarkFolders = computed(() => getFlattenedFolderTree(bookmarkGroups.value));

  // 同一組條件可能有多個搜尋 ID：網址列與書籤是瀏覽器壓縮的，歷史記的是官方伺服器重新壓縮的。
  // 因此除了 ID／網址完全相同之外，再以解碼後的查詢內容（含排序）比對。解碼結果依搜尋 ID 快取。
  const criteriaKeyResolver = createTradeSearchCriteriaKeyResolver(undefined, {
    includeSort: true,
  });
  const criteriaKeysRevision = shallowRef(0);
  let criteriaKeysReady: Promise<void> = Promise.resolve();
  let stopBookmarkFeed: (() => void) | null = null;
  let bookmarkRefreshId = 0;
  let disposed = false;

  const peekCriteriaKey = (url: string) => {
    const { identity } = getUrlMeta(url);
    return identity ? criteriaKeyResolver.peek(identity) : undefined;
  };

  const bookmarkLookup = computed(() => {
    void criteriaKeysRevision.value;
    const byRecordId = new Map<string, BookmarkViewItem>();
    const byCleanUrl = new Map<string, BookmarkViewItem>();
    const byCriteriaKey = new Map<string, BookmarkViewItem>();
    for (const bm of bookmarks.value) {
      if (!bm) continue;
      if (bm.searchRecordId && !byRecordId.has(bm.searchRecordId)) {
        byRecordId.set(bm.searchRecordId, bm);
      }
      if (bm.url) {
        const { cleanUrl } = getUrlMeta(bm.url);
        if (!byCleanUrl.has(cleanUrl)) byCleanUrl.set(cleanUrl, bm);
        const key = peekCriteriaKey(bm.url);
        if (key && !byCriteriaKey.has(key)) byCriteriaKey.set(key, bm);
      }
    }
    return { byRecordId, byCleanUrl, byCriteriaKey };
  });

  const resolvePendingCriteriaKeys = (
    entries: readonly HistoryEntry[] = history.value,
    bms: readonly BookmarkViewItem[] = bookmarks.value,
    isCancelled?: () => boolean,
  ): Promise<void> => {
    if (entries.length === 0 || bms.length === 0) return Promise.resolve();
    const { byRecordId, byCleanUrl } = bookmarkLookup.value;
    const unmatchedHistoryIdentities = entries
      .filter(
        (h) =>
          !(h.searchRecordId && byRecordId.has(h.searchRecordId)) &&
          !byCleanUrl.has(getUrlMeta(h.url).cleanUrl),
      )
      .map((h) => getUrlMeta(h.url).identity)
      .filter((identity): identity is NonNullable<typeof identity> => Boolean(identity));
    if (unmatchedHistoryIdentities.length === 0) return Promise.resolve();

    const targetLeagues = new Set(
      unmatchedHistoryIdentities.map((id) => `${id.gameVersion}:${id.league}`),
    );
    const candidateBookmarkIdentities = bms
      .map((bm) => (bm?.url ? getUrlMeta(bm.url).identity : undefined))
      .filter(
        (identity): identity is NonNullable<typeof identity> =>
          identity !== undefined && targetLeagues.has(`${identity.gameVersion}:${identity.league}`),
      );
    const seenSearchIds = new Set<string>();
    const pending = [...unmatchedHistoryIdentities, ...candidateBookmarkIdentities].filter(
      (identity) => {
        if (criteriaKeyResolver.peek(identity)) return false;
        const sid = identity.searchId.trim();
        if (seenSearchIds.has(sid)) return false;
        seenSearchIds.add(sid);
        return true;
      },
    );
    if (pending.length === 0) return Promise.resolve();

    const prev = criteriaKeysReady;
    const next = criteriaKeyResolver.resolveMany(pending).then(() => {
      if (!disposed && !isCancelled?.()) criteriaKeysRevision.value += 1;
    });
    criteriaKeysReady = Promise.all([prev, next]).then(() => undefined);
    return criteriaKeysReady;
  };

  watch([history, bookmarks], ([entries, bms]) => {
    if (!isCriteriaWatcherReady()) return;
    let cancelled = false;
    onWatcherCleanup(() => {
      cancelled = true;
    });
    void resolvePendingCriteriaKeys(entries, bms, () => cancelled);
  });

  const resolveMatchedBookmark = (h: HistoryEntry): BookmarkViewItem | undefined => {
    const { byRecordId, byCleanUrl, byCriteriaKey } = bookmarkLookup.value;
    if (h.searchRecordId) {
      const matchedByRecord = byRecordId.get(h.searchRecordId);
      if (matchedByRecord) return matchedByRecord;
    }
    const matchedByUrl = byCleanUrl.get(getUrlMeta(h.url).cleanUrl);
    if (matchedByUrl) return matchedByUrl;
    const key = peekCriteriaKey(h.url);
    return key ? byCriteriaKey.get(key) : undefined;
  };

  const matchedBookmarkByHistoryId = computed(() => {
    const matched = new Map<string, BookmarkViewItem | undefined>();
    for (const h of history.value) {
      matched.set(h.id, resolveMatchedBookmark(h));
    }
    return matched;
  });

  const findMatchedBookmark = (h: HistoryEntry) => {
    const map = matchedBookmarkByHistoryId.value;
    return map.has(h.id) ? map.get(h.id) : resolveMatchedBookmark(h);
  };

  const isBookmarked = (h: HistoryEntry) => Boolean(findMatchedBookmark(h));

  const getHistoryName = (h: HistoryEntry) => {
    const matched = findMatchedBookmark(h);
    return matched ? matched.name : h.name;
  };

  const refreshBookmarks = async () => {
    const requestId = ++bookmarkRefreshId;
    const result = await bookmarkClient.readCollection();
    if (disposed || requestId !== bookmarkRefreshId) return;
    if (result.ok) {
      bookmarks.value = result.value.bookmarks ?? [];
      bookmarkGroups.value = result.value.groups ?? [];
      bookmarksLoaded.value = true;
    }
  };

  const start = () => {
    stopBookmarkFeed?.();
    stopBookmarkFeed = bookmarkClient.subscribe(() => void refreshBookmarks());
    return refreshBookmarks();
  };

  const stop = () => {
    disposed = true;
    stopBookmarkFeed?.();
    stopBookmarkFeed = null;
  };

  if (getCurrentScope()) {
    onScopeDispose(stop);
  }

  const waitUntilCriteriaKeysReady = () => criteriaKeysReady;

  const saveHistoryToBookmark = async (h: HistoryEntry, explicitGroupId?: string) => {
    if (getUrlMeta(h.url).isLegacy || isBookmarked(h)) return;
    let targetGroupId = explicitGroupId;
    if (!targetGroupId) {
      if (bookmarkGroups.value.length > 0) {
        targetGroupId = flattenedBookmarkFolders.value[0]?.folder.id ?? bookmarkGroups.value[0].id;
      } else {
        const newGroupId = `group_${Math.random().toString(36).slice(2, 11)}_${Date.now()}`;
        const groupOutcome = await bookmarkClient.putGroup({
          id: newGroupId,
          name: t('bookmark.defaultFolderName'),
          order: 0,
        });
        if (!groupOutcome.ok) {
          showToast(t('history.toast.bookmarkFailed'), 'error');
          return;
        }
        targetGroupId = newGroupId;
      }
    }
    const name = sanitizeBookmarkName(getHistoryName(h), t('injectedControls.unnamedSearch'));
    const existingInGroup = bookmarks.value.filter((bm) => bm.groupId === targetGroupId);
    const order =
      existingInGroup.length > 0 ? Math.max(...existingInGroup.map((bm) => bm.order)) + 1 : 0;
    const outcome = await bookmarkClient.putBookmark({
      id: `bm_${Math.random().toString(36).slice(2, 11)}_${Date.now()}`,
      name,
      groupId: targetGroupId,
      order,
      url: h.url,
      createdAt: Date.now(),
      ...(h.icon && isValidPoeCdnImageUrl(h.icon) ? { coverImageUrl: h.icon } : {}),
    });
    if (!outcome.ok) {
      showToast(t('history.toast.bookmarkFailed'), 'error');
      return;
    }
    await refreshBookmarks();
    showToast(t('bookmark.toast.added', { name }));
  };

  return {
    bookmarks: shallowReadonly(bookmarks),
    bookmarksLoaded: readonly(bookmarksLoaded),
    flattenedBookmarkFolders,
    matchedBookmarkByHistoryId,
    getUrlMeta,
    isBookmarked,
    getHistoryName,
    resolvePendingCriteriaKeys,
    waitUntilCriteriaKeysReady,
    saveHistoryToBookmark,
    start,
    stop,
  };
}

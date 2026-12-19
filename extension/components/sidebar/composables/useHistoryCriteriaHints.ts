import {
  getCurrentScope,
  onScopeDispose,
  onWatcherCleanup,
  reactive,
  toValue,
  watch,
  type MaybeRefOrGetter,
} from 'vue';
import type { HistoryEntry } from '@/utils/search-records';
import type { PoeVersion } from '@/utils/trade-context';
import { deriveHistoryCriteriaHintsBatch } from '../history-presentation';

export interface UseHistoryCriteriaHintsOptions {
  version: PoeVersion;
  getHistoryName: (entry: HistoryEntry) => string;
  isReady: () => boolean;
}

/**
 * 歷史紀錄同名項目的條件消歧提示非同步解析器。
 * 以每個 URL 的批次擁有權（token）搭配 `onWatcherCleanup` 同步釋放，
 * 確保前一批取消時既不寫入過期提示，也不會讓重疊出現的 URL 被下一批跳過而永久缺漏。
 */
export function useHistoryCriteriaHints(options: UseHistoryCriteriaHintsOptions) {
  const criteriaHintByUrl = reactive<Record<string, string>>({});
  const inFlightHintOwner = new Map<string, number>();
  let batchToken = 0;
  let disposed = false;

  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true;
      inFlightHintOwner.clear();
    });
  }

  const releaseOwnership = (urls: readonly string[], token: number) => {
    for (const url of urls) {
      if (inFlightHintOwner.get(url) === token) inFlightHintOwner.delete(url);
    }
  };

  const resolvePending = async (
    entries: readonly HistoryEntry[],
    ids: ReadonlySet<string>,
    isCancelled?: () => boolean,
    onRegisterRelease?: (release: () => void) => void,
  ): Promise<void> => {
    if (disposed) return;
    const pending: Array<{ url: string; displayName: string }> = [];
    const token = ++batchToken;
    for (const entry of entries) {
      if (
        !ids.has(entry.id) ||
        entry.url in criteriaHintByUrl ||
        inFlightHintOwner.has(entry.url)
      ) {
        continue;
      }
      inFlightHintOwner.set(entry.url, token);
      pending.push({ url: entry.url, displayName: options.getHistoryName(entry) });
    }
    if (pending.length === 0) return;

    const urls = pending.map((item) => item.url);
    const release = () => releaseOwnership(urls, token);
    onRegisterRelease?.(release);

    try {
      const updates = await deriveHistoryCriteriaHintsBatch(pending, options.version);
      if (!disposed && !isCancelled?.()) {
        Object.assign(criteriaHintByUrl, updates);
      }
    } finally {
      release();
    }
  };

  const watchEntries = (
    entriesSource: MaybeRefOrGetter<readonly HistoryEntry[]>,
    disambiguationIdsSource: MaybeRefOrGetter<ReadonlySet<string>>,
  ) =>
    watch(
      [() => toValue(entriesSource), () => toValue(disambiguationIdsSource)],
      ([entries, ids]) => {
        if (!options.isReady()) return;
        let cancelled = false;
        let release: (() => void) | undefined;
        onWatcherCleanup(() => {
          cancelled = true;
          release?.();
        });
        void resolvePending(
          entries,
          ids,
          () => cancelled,
          (fn) => (release = fn),
        );
      },
    );

  return {
    criteriaHintByUrl,
    resolvePending,
    watchEntries,
  };
}

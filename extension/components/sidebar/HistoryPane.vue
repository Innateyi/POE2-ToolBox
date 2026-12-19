<script setup lang="ts">
import { computed, onMounted, onUnmounted, shallowRef, watch } from 'vue';
import { History, MoreVertical, Search, Trash2, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { dispatchPoeEvent, listenPoeEvent } from '@/utils/event-contracts';
import { t } from '@/utils/i18n';
import { runIfNotComposing } from '@/utils/ime';
import { getPreferences, type PreferencesModule } from '@/utils/preferences';
import { DEFAULT_PREFERENCES, type SearchEntryClickAction } from '@/utils/preferences-contract';
import { createChromeSearchRecordClient } from '@/utils/search-record-messaging';
import {
  MAX_HISTORY_ENTRIES,
  type HistoryEntry,
  type SearchRecordCommand,
} from '@/utils/search-records';
import { getPoeVersion } from '@/utils/trade-context';
import { resolveTunedTradeSearchUrl } from '@/utils/trade-query-tuning';
import HistoryRow from './HistoryRow.vue';
import SearchEntrySettingsPopover from './SearchEntrySettingsPopover.vue';
import { useDebouncedRef } from './composables/useDebouncedSearch';
import { useHistoryBookmarkSync } from './composables/useHistoryBookmarkSync';
import { useHistoryCriteriaHints } from './composables/useHistoryCriteriaHints';
import { rowAnchorFromEvent, useTradeSearchPreview } from './composables/useTradeSearchPreview';
import { createHistoryDomainFeed } from './history-domain-feed';
import {
  buildGroupedHistoryViews,
  findDisambiguationEntryIds,
  groupHistoryEntriesByTime,
} from './history-presentation';
import SidebarEmptyState from './layout/SidebarEmptyState.vue';
import SidebarFilterEmptyState from './layout/SidebarFilterEmptyState.vue';
import SidebarPane from './layout/SidebarPane.vue';
import TradeSearchPreviewPopover from './search-preview/TradeSearchPreviewPopover.vue';

const UNDO_TIMEOUT_MS = 5000;
const RELATIVE_TIME_TICK_MS = 60_000;

const { active = true } = defineProps<{
  active?: boolean;
}>();

const version = getPoeVersion();
const client = createChromeSearchRecordClient();

const history = shallowRef<HistoryEntry[]>([]);
const isInitialLoading = shallowRef(true);
const enableHistory = shallowRef(true);
const searchQuery = shallowRef('');
const debouncedSearchQuery = useDebouncedRef(searchQuery);
const sidebarPosition = shallowRef<'left' | 'right'>('left');
const historyClickAction = shallowRef<SearchEntryClickAction>(
  DEFAULT_PREFERENCES.historyClickAction,
);
const isSettingsOpen = shallowRef(false);
const isToolbarMenuOpen = shallowRef(false);
const openRowMenuId = shallowRef<string | null>(null);
const currentPageUrl = shallowRef(typeof window !== 'undefined' ? window.location.href : '');
const pendingUndoEntry = shallowRef<HistoryEntry | null>(null);
const relativeTimeTick = shallowRef(0);

let criteriaWatchersReady = false;
let undoTimer: ReturnType<typeof setTimeout> | null = null;
let relativeTimeTimer: ReturnType<typeof setInterval> | null = null;
let preferencesModule: PreferencesModule | null = null;
let stopPreferences: (() => void) | undefined;
let stopRouteListener: (() => void) | undefined;
let isUnmounted = false;

const showToast = (message: string, tone: 'default' | 'error' = 'default') =>
  dispatchPoeEvent('poexd-toast', { message, tone, durationMs: 3000 });

const syncCurrentPageRoute = () => {
  if (typeof window !== 'undefined') currentPageUrl.value = window.location.href || '';
};

watch(
  () => active,
  (isActive) => {
    if (!isActive) {
      isSettingsOpen.value = false;
      isToolbarMenuOpen.value = false;
      openRowMenuId.value = null;
    }
  },
);

const {
  bookmarks,
  bookmarksLoaded,
  flattenedBookmarkFolders,
  matchedBookmarkByHistoryId,
  getUrlMeta,
  isBookmarked,
  getHistoryName,
  resolvePendingCriteriaKeys,
  waitUntilCriteriaKeysReady,
  saveHistoryToBookmark,
  start: startBookmarkSync,
  stop: stopBookmarkSync,
} = useHistoryBookmarkSync({
  version,
  history,
  currentPageUrl,
  isCriteriaWatcherReady: () => criteriaWatchersReady,
  showToast,
});

const currentPageMeta = computed(() => getUrlMeta(currentPageUrl.value));

const {
  criteriaHintByUrl,
  resolvePending: resolvePendingCriteriaHints,
  watchEntries: watchCriteriaHints,
} = useHistoryCriteriaHints({
  version,
  getHistoryName,
  isReady: () => criteriaWatchersReady,
});

const trimmedSearchQuery = computed(() => debouncedSearchQuery.value.trim());

const filteredHistory = computed(() => {
  const query = trimmedSearchQuery.value.toLowerCase();
  if (!query) return history.value;
  return history.value.filter((h) => {
    if (getHistoryName(h).toLowerCase().includes(query)) return true;
    const hint = criteriaHintByUrl[h.url];
    return Boolean(hint && hint.toLowerCase().includes(query));
  });
});

const groupedHistory = computed(() => groupHistoryEntriesByTime(filteredHistory.value));

const invalidHistoryEntries = computed(() =>
  history.value.filter((h) => getUrlMeta(h.url).isLegacy),
);

const unbookmarkedHistoryEntries = computed(() => history.value.filter((h) => !isBookmarked(h)));

const hasBookmarkedHistory = computed(() => filteredHistory.value.some((h) => isBookmarked(h)));

const disambiguationEntryIds = computed(() =>
  findDisambiguationEntryIds(filteredHistory.value, getHistoryName, version),
);

const groupedHistoryViews = computed(() => {
  void relativeTimeTick.value;
  return buildGroupedHistoryViews({
    groups: groupedHistory.value,
    getUrlMeta,
    matchedById: matchedBookmarkByHistoryId.value,
    disambiguationIds: disambiguationEntryIds.value,
    criteriaHintByUrl,
    currentPageMeta: currentPageMeta.value,
  });
});

watchCriteriaHints(filteredHistory, disambiguationEntryIds);

// 單例預覽：點擊切換，同一時間只開一個（見 GLOSSARY.md「Search Preview」）
const {
  activePreviewData,
  activeRawQuery,
  activeItem: previewHistory,
  anchorEl: previewAnchorEl,
  isOpen: isHistoryPreviewOpen,
  toggle: togglePinnedHistoryPreview,
  close: closeHistoryPreview,
} = useTradeSearchPreview<HistoryEntry>({
  version,
});

const previewSourceName = computed(() =>
  previewHistory.value ? getHistoryName(previewHistory.value) : '',
);

const canOpenPreviewSearch = computed(() =>
  Boolean(previewHistory.value && !getUrlMeta(previewHistory.value.url).isLegacy),
);

const openHistory = (url: string) => {
  if (url) window.location.href = url;
};

const openHistoryNewTab = (url: string) => {
  if (url) window.open(url, '_blank');
};

const handleOpenPreviewSearch = async (payload: {
  mode: 'current' | 'new-tab';
  modifiedQuery: Record<string, unknown> | null;
}) => {
  const h = previewHistory.value;
  if (!h) return;
  const targetUrl = await resolveTunedTradeSearchUrl(h.url, payload.modifiedQuery);
  if (!targetUrl) return;
  if (payload.mode === 'current') openHistory(targetUrl);
  else openHistoryNewTab(targetUrl);
};

const toggleHistoryPreview = (h: HistoryEntry, event: Event) => {
  togglePinnedHistoryPreview(h, rowAnchorFromEvent(event, '.history-row-item'));
};

/** 左鍵點紀錄名稱：依 Preference 開啟搜尋或切換預覽。 */
const handleHistoryPrimaryClick = (h: HistoryEntry, event: Event) => {
  if (historyClickAction.value === 'preview') {
    toggleHistoryPreview(h, event);
    return;
  }
  openHistory(h.url);
};

const domainFeed = createHistoryDomainFeed(
  client,
  version,
  (snapshot) => {
    history.value = snapshot.history;
    enableHistory.value = snapshot.enabled;
  },
  (error) => console.error('[PoeXD] 讀取 Search Record 歷史失敗:', error),
);

const clearPendingUndo = () => {
  if (undoTimer) {
    clearTimeout(undoTimer);
    undoTimer = null;
  }
  pendingUndoEntry.value = null;
};

const setRowMenuOpen = (rowId: string, open: boolean) => {
  if (open) {
    openRowMenuId.value = rowId;
  } else if (openRowMenuId.value === rowId) {
    openRowMenuId.value = null;
  }
};

watch(history, (entries) => {
  const activeIds = new Set(entries.map((entry) => entry.id));
  if (openRowMenuId.value && !activeIds.has(openRowMenuId.value)) {
    openRowMenuId.value = null;
  }
});

onMounted(async () => {
  syncCurrentPageRoute();
  relativeTimeTimer = setInterval(() => (relativeTimeTick.value += 1), RELATIVE_TIME_TICK_MS);
  if (typeof window !== 'undefined') {
    window.addEventListener('popstate', syncCurrentPageRoute);
    stopRouteListener = listenPoeEvent('poexd-history-changed', syncCurrentPageRoute);
  }
  // 並行啟動偏好設定、歷史紀錄與書籤讀取，並在書籤條件比對與副標就緒後收斂為一次完整繪製
  const prefPromise = getPreferences(version).then((prefResult) => {
    if (isUnmounted || !prefResult.ok) return;
    preferencesModule = prefResult.value;
    stopPreferences = prefResult.value.subscribe((snapshot) => {
      sidebarPosition.value = snapshot.sidebarPosition;
      historyClickAction.value = snapshot.historyClickAction;
    });
  });
  const initialDomainRead = domainFeed.start();
  const initialBookmarksRead = startBookmarkSync();

  try {
    await Promise.allSettled([initialDomainRead, initialBookmarksRead]);
    if (isUnmounted) return;
    const initialHistory = history.value;
    const initialBookmarks = bookmarks.value;
    await resolvePendingCriteriaKeys(initialHistory, initialBookmarks);
    if (isUnmounted) return;
    if (history.value !== initialHistory || bookmarks.value !== initialBookmarks) {
      await resolvePendingCriteriaKeys(history.value, bookmarks.value);
      if (isUnmounted) return;
    }
    const initialHints = resolvePendingCriteriaHints(
      filteredHistory.value,
      disambiguationEntryIds.value,
    );
    criteriaWatchersReady = true;
    await Promise.allSettled([prefPromise, initialHints]);
  } finally {
    criteriaWatchersReady = true;
    if (!isUnmounted) isInitialLoading.value = false;
  }
});

onUnmounted(() => {
  isUnmounted = true;
  if (relativeTimeTimer) clearInterval(relativeTimeTimer);
  clearPendingUndo();
  if (typeof window !== 'undefined') window.removeEventListener('popstate', syncCurrentPageRoute);
  stopRouteListener?.();
  stopBookmarkSync();
  domainFeed.stop();
  stopPreferences?.();
});

const setHistoryEnabled = async (enabled: boolean) => {
  enableHistory.value = enabled;
  const outcome = await client.execute({
    type: 'set-history-enabled',
    gameVersion: version,
    enabled,
  });
  await domainFeed.refresh();
  if (!outcome.ok) {
    console.error('[PoeXD] 儲存歷史設定失敗:', outcome.error);
  }
};

const updateHistoryClickAction = async (action: SearchEntryClickAction) => {
  historyClickAction.value = action;
  if (!preferencesModule || typeof preferencesModule.update !== 'function') return;
  const outcome = await preferencesModule.update({ historyClickAction: action });
  if (outcome.ok) return;
  historyClickAction.value = preferencesModule.read().historyClickAction;
  const alert = (window as { poexdAlert?: (msg: string, title?: string) => Promise<void> })
    .poexdAlert;
  if (typeof alert === 'function') {
    await alert(
      t('settings.alert.saveFailedMessage', { message: outcome.error.message }),
      t('common.saveFailed'),
    );
  }
};

const copyHistoryLink = async (url: string) => {
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    showToast(t('history.toast.copiedLink'));
  } catch {
    showToast(t('history.toast.copyFailed'), 'error');
  }
};

const deleteHistory = async (entryId: string) => {
  const target = history.value.find((item) => item.id === entryId);
  const outcome = await client.execute({ type: 'delete-history-entry', entryId });
  await domainFeed.refresh();
  if (!outcome.ok) {
    console.error('[PoeXD] 刪除歷史失敗:', outcome.error);
    return;
  }
  if (target && !isUnmounted) {
    clearPendingUndo();
    pendingUndoEntry.value = { ...target };
    undoTimer = setTimeout(() => {
      pendingUndoEntry.value = null;
      undoTimer = null;
    }, UNDO_TIMEOUT_MS);
  }
};

const undoDeleteHistory = async () => {
  const entry = pendingUndoEntry.value;
  if (!entry) return;
  clearPendingUndo();
  const outcome = await client.execute({
    type: 'restore-history-entry',
    entry: {
      ...entry,
      gameVersion: entry.gameVersion ?? version,
    },
  });
  await domainFeed.refresh();
  if (!outcome.ok) {
    console.error('[PoeXD] 復原歷史失敗:', outcome.error);
    showToast(t('history.toast.undoFailed'), 'error');
  }
};

const runBulkCleanup = async (
  command: SearchRecordCommand,
  successMessage: string,
  errorLabel: string,
) => {
  clearPendingUndo();
  const outcome = await client.execute(command);
  await domainFeed.refresh();
  if (!outcome.ok) {
    console.error(`[PoeXD] ${errorLabel}:`, outcome.error);
    return;
  }
  showToast(successMessage);
};

const clearInvalidHistory = async () => {
  const entryIds = invalidHistoryEntries.value.map((h) => h.id);
  if (entryIds.length === 0) return;
  await runBulkCleanup(
    { type: 'delete-history-entries', entryIds },
    t('history.toast.clearedInvalid', { count: entryIds.length }),
    '清除無效歷史失敗',
  );
};

const clearUnbookmarkedHistory = async () => {
  if (isInitialLoading.value || !bookmarksLoaded.value) return;
  // 等條件比對解析完，避免把「ID 不同但條件相同」的已收藏紀錄當成未收藏刪掉
  await waitUntilCriteriaKeysReady();
  const entryIds = unbookmarkedHistoryEntries.value.map((h) => h.id);
  const count = entryIds.length;
  if (count === 0) return;
  const confirmed = await (window as any).poexdConfirm?.(
    t('history.dialog.clearUnbookmarkedConfirm', { count }),
    t('history.dialog.clearUnbookmarkedTitle'),
  );
  if (!confirmed) return;
  await runBulkCleanup(
    { type: 'delete-history-entries', entryIds },
    t('history.toast.clearedUnbookmarked', { count }),
    '清除未收藏歷史失敗',
  );
};

const clearAllHistory = async () => {
  const confirmed = await (window as any).poexdConfirm?.(
    t('history.dialog.clearAllConfirm'),
    t('history.dialog.clearAllTitle'),
  );
  if (!confirmed) return;
  clearPendingUndo();
  const outcome = await client.execute({ type: 'clear-history', gameVersion: version });
  await domainFeed.refresh();
  if (!outcome.ok) console.error('[PoeXD] 清除歷史失敗:', outcome.error);
};
</script>

<template>
  <SidebarPane>
    <template #fixed>
      <!-- 歷史紀錄工具列（即時搜尋與更多操作選單） -->
      <div
        class="flex items-center justify-between gap-[var(--pxd-space-sm)] pb-[var(--pxd-space-md)] w-full min-w-0"
      >
        <div class="relative flex flex-1 min-w-0 items-center">
          <Search
            class="pointer-events-none absolute left-[var(--input-padding-x-sm)] size-[var(--control-icon-sm,14px)] text-muted-foreground"
          />
          <Input
            v-model="searchQuery"
            size="sm"
            :placeholder="t('history.search.placeholder')"
            :aria-label="t('history.search.placeholder')"
            data-history-search
            class="w-full pl-[var(--control-height-sm)] pr-[var(--control-height-sm)]"
            @keydown.esc="
              runIfNotComposing($event, () => (searchQuery = ''), { stop: true, prevent: true })
            "
          />
          <Button
            v-if="searchQuery"
            variant="ghost"
            size="icon-sm"
            class="absolute right-0"
            data-history-search-clear
            :title="t('common.clearSearch')"
            :aria-label="t('common.clearSearch')"
            @click="searchQuery = ''"
          >
            <X />
          </Button>
        </div>
        <!-- 歷史操作設定 Popover -->
        <SearchEntrySettingsPopover
          scope="history"
          :open="isSettingsOpen"
          :click-action="historyClickAction"
          @update:open="isSettingsOpen = $event"
          @update:click-action="updateHistoryClickAction"
        />
        <!-- 低頻設定與破壞性操作收進選單，釋放頁首空間並避免誤按 -->
        <DropdownMenu v-model:open="isToolbarMenuOpen">
          <DropdownMenuTrigger as-child>
            <Button
              variant="outline"
              size="icon-sm"
              class="shrink-0"
              data-history-menu
              :title="t('history.menuTooltip')"
              :aria-label="t('history.menuTooltip')"
            >
              <MoreVertical />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent v-if="isToolbarMenuOpen" align="end">
            <DropdownMenuCheckboxItem
              data-history-action="toggle-recording"
              :model-value="enableHistory"
              @update:model-value="setHistoryEnabled(Boolean($event))"
            >
              {{ t('history.enableLabel') }}
            </DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              v-if="invalidHistoryEntries.length > 0"
              data-history-action="clear-invalid"
              @click="clearInvalidHistory"
            >
              <Trash2 class="text-muted-foreground" />
              <span>{{ t('history.action.clearInvalid') }}</span>
              <span
                class="ml-auto pl-[var(--pxd-space-sm)] text-[length:var(--pxd-font-micro)] tabular-nums text-muted-foreground"
                >{{ invalidHistoryEntries.length }}</span
              >
            </DropdownMenuItem>
            <DropdownMenuItem
              data-history-action="clear-unbookmarked"
              :disabled="
                isInitialLoading || !bookmarksLoaded || unbookmarkedHistoryEntries.length === 0
              "
              @click="clearUnbookmarkedHistory"
            >
              <Trash2 class="text-muted-foreground" />
              <span>{{ t('history.action.clearUnbookmarked') }}</span>
              <span
                v-if="unbookmarkedHistoryEntries.length > 0"
                class="ml-auto pl-[var(--pxd-space-sm)] text-[length:var(--pxd-font-micro)] tabular-nums text-muted-foreground"
                >{{ unbookmarkedHistoryEntries.length }}</span
              >
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              data-history-action="clear-all"
              :disabled="history.length === 0"
              :title="t('history.clearAllTitle')"
              @click="clearAllHistory"
            >
              <Trash2 class="text-destructive" />
              {{ t('history.clearAllTitle') }}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div
        v-if="!enableHistory"
        data-history-stopped-notice
        class="flex items-center justify-between gap-[var(--pxd-space-sm)] pb-[var(--pxd-space-md)]"
      >
        <p class="text-[length:var(--pxd-font-caption)] text-muted-foreground min-w-0 flex-1 m-0">
          {{ t('history.stoppedNotice') }}
        </p>
        <Button
          variant="outline"
          size="sm"
          class="shrink-0"
          data-history-resume
          @click="setHistoryEnabled(true)"
        >
          {{ t('history.action.resume') }}
        </Button>
      </div>

      <Separator class="mb-[var(--pxd-space-md)]" />

      <div
        v-if="pendingUndoEntry"
        data-history-undo-bar
        role="status"
        class="flex items-center justify-between gap-[var(--pxd-space-sm)] rounded-md border border-border bg-card px-[var(--pxd-space-md)] py-[var(--pxd-space-xs)] mb-[var(--pxd-space-md)]"
      >
        <span class="min-w-0 flex-1 truncate text-[length:var(--pxd-font-caption)] text-foreground">
          {{ t('history.toast.deleted', { name: getHistoryName(pendingUndoEntry) }) }}
        </span>
        <Button
          variant="outline"
          size="sm"
          class="shrink-0"
          data-history-undo-btn
          @click="undoDeleteHistory"
        >
          {{ t('history.action.undo') }}
        </Button>
      </div>
    </template>

    <template #scroll>
      <div
        v-if="isInitialLoading"
        data-history-loading
        class="text-center text-muted-foreground text-[length:var(--pxd-font-secondary)] py-[var(--pxd-space-2xl)]"
      >
        {{ t('common.loading') }}
      </div>
      <div
        v-else-if="groupedHistoryViews.length > 0"
        class="flex flex-col gap-[var(--pxd-space-md)]"
      >
        <section
          v-for="group in groupedHistoryViews"
          :key="group.key"
          :data-history-group="group.key"
          class="flex flex-col gap-[var(--pxd-space-sm)]"
        >
          <div
            data-history-group-label
            class="px-[var(--pxd-space-xs)] text-[length:var(--pxd-font-micro)] font-medium text-muted-foreground"
          >
            {{ t(`history.group.${group.key}`) }}
          </div>
          <HistoryRow
            v-for="row in group.rows"
            :key="row.entry.id"
            :row="row"
            :is-preview-active="previewHistory?.id === row.entry.id"
            :is-menu-open="openRowMenuId === row.entry.id"
            :history-click-action="historyClickAction"
            :has-bookmarked-history="hasBookmarkedHistory"
            :flattened-bookmark-folders="flattenedBookmarkFolders"
            @primary-click="handleHistoryPrimaryClick"
            @open="openHistory"
            @open-new-tab="openHistoryNewTab"
            @toggle-preview="toggleHistoryPreview"
            @update:menu-open="setRowMenuOpen(row.entry.id, $event)"
            @save-to-bookmark="saveHistoryToBookmark"
            @copy-link="copyHistoryLink"
            @delete="deleteHistory"
          />
        </section>
        <div
          data-history-capacity
          class="pt-[var(--pxd-space-xs)] text-center text-[length:var(--pxd-font-micro)] tabular-nums text-muted-foreground"
        >
          {{ t('history.capacityCount', { count: history.length, limit: MAX_HISTORY_ENTRIES }) }}
        </div>
        <!-- 單例預覽（點擊切換，見 GLOSSARY.md「Search Preview」） -->
        <TradeSearchPreviewPopover
          :open="isHistoryPreviewOpen"
          :side="sidebarPosition === 'left' ? 'right' : 'left'"
          :preview-data="activePreviewData"
          :reference="previewAnchorEl"
          :source-name="previewSourceName"
          :raw-query="activeRawQuery"
          :can-open-search="canOpenPreviewSearch"
          @open-search="handleOpenPreviewSearch"
          @update:open="(open) => !open && closeHistoryPreview()"
        />
      </div>
      <SidebarFilterEmptyState
        v-else-if="history.length > 0 && trimmedSearchQuery"
        mode="search"
        :message="t('history.empty.noMatch')"
        :active-filters="[trimmedSearchQuery]"
        @reset="searchQuery = ''"
      />
      <SidebarEmptyState
        v-else
        :message="enableHistory ? t('history.empty.noHistory') : t('history.empty.stopped')"
      >
        <template #icon><History /></template>
      </SidebarEmptyState>
    </template>
  </SidebarPane>
</template>

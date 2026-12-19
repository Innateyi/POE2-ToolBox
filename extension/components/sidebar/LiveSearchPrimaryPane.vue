<script setup lang="ts">
import { computed, onUnmounted, shallowReadonly, shallowRef, useTemplateRef, watch } from 'vue';
import { ChevronDown, Play, Plus, Radio, Search, Square, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  ScrollAreaCorner,
  ScrollAreaRoot,
  ScrollAreaViewport,
  ScrollBar,
} from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { LiveSearchSoundNotifier } from '@/entrypoints/content/logic/live-search-sound-notifier';
import {
  countLiveSearchSourceStatuses,
  SESSION_CONNECTIONS_GROUP_ID,
  type LiveSearchBatchOutcome,
  type LiveSearchSourceController,
  type LiveSearchSourceGroup,
  type LiveSearchSourceItem,
  type LiveSearchSourceStatusFilter,
} from '@/entrypoints/content/logic/live-search-sources';
import { dispatchPoeEvent } from '@/utils/event-contracts';
import { t } from '@/utils/i18n';
import { runIfNotComposing } from '@/utils/ime';
import type { LiveSearchPrimaryController } from '@/utils/live-search-contract';
import type { PreferencesModule } from '@/utils/preferences';
import { getPoeVersion } from '@/utils/trade-context';
import { useDragTrash } from './composables/useDragTrash';
import { useTradeSearchPreview } from './composables/useTradeSearchPreview';
import DragTrashZone from './layout/DragTrashZone.vue';
import SidebarEmptyState from './layout/SidebarEmptyState.vue';
import SidebarFilterEmptyState from './layout/SidebarFilterEmptyState.vue';
import LiveSearchDroppedPanel from './live-search/LiveSearchDroppedPanel.vue';
import LiveSearchGroupSection from './live-search/LiveSearchGroupSection.vue';
import LiveSearchStatusHeader from './live-search/LiveSearchStatusHeader.vue';
import { provideLiveSearchConnectionsContext } from './live-search/live-search-connections-context';
import { useLiveSearchConnectionActions } from './live-search/useLiveSearchConnectionActions';
import { getPreviewEntityKey, useLiveSearchGroups } from './live-search/useLiveSearchGroups';
import { useLiveSearchMenuState } from './live-search/useLiveSearchMenuState';
import { useLiveSearchSubscriptions } from './live-search/useLiveSearchSubscriptions';
import { resolveBatchEnableToast } from './live-search-presentation';

const {
  controller = null,
  sourceController = null,
  preferences = null,
  soundNotifier = null,
} = defineProps<{
  controller?: LiveSearchPrimaryController | null;
  sourceController?: LiveSearchSourceController | null;
  preferences?: PreferencesModule | null;
  soundNotifier?: LiveSearchSoundNotifier | null;
}>();

const emit = defineEmits<{ 'open-add-connection': [] }>();
const handleOpenAddConnection = () => emit('open-add-connection');

const paneRootRef = useTemplateRef<HTMLElement>('paneRootRef');

function showToast(message: string, tone: 'default' | 'error' = 'default') {
  dispatchPoeEvent('poexd-toast', {
    message,
    tone,
    durationMs: 3000,
  });
}

function presentAutoRestoreOutcome(outcome: LiveSearchBatchOutcome) {
  const toast = resolveBatchEnableToast(outcome);
  showToast(toast.message, toast.tone);
}

const {
  snapshot,
  sourceSnapshot,
  sidebarPosition,
  liveSearchSoundEnabled,
  isSoundBlocked,
  activeSubscriptionCount,
  errorSubscriptionCount,
  droppedGroups,
  currentSelectedLeague,
  availableLeagues,
  isSwitchingLeague,
  resultFilterKey,
  displayedResultCount,
  resultCountsByOwner,
  getActiveSourceController,
  toggleSoundEnabled: handleToggleSoundEnabled,
  enableSound: handleEnableSound,
} = useLiveSearchSubscriptions({
  controller: () => controller,
  sourceController: () => sourceController,
  preferences: () => preferences,
  soundNotifier: () => soundNotifier,
  onAutoRestoreOutcome: presentAutoRestoreOutcome,
});

const tooltipSide = computed<'left' | 'right'>(() =>
  sidebarPosition.value === 'left' ? 'right' : 'left',
);

const {
  isFilteredBatchMenuOpen,
  activeGroupMenuId,
  activeItemMenuId,
  closeAllMenus,
  handleMenuTriggerClickCapture,
  setFilteredBatchMenuOpen,
  handleFilteredTriggerPointerDown,
  handleFilteredTriggerClick,
  setGroupMenuOpen,
  getGroupMenuTriggerBindings,
  setItemMenuOpen,
  getItemMenuTriggerBindings,
} = useLiveSearchMenuState();

const {
  searchQuery,
  statusFilter,
  collapsedGroupIds,
  isFilteredBatchBarVisible,
  setSearchQuery,
  handleStatusFilterChange,
  clearSearch,
  normalizedGroups,
  getGroupStats,
  isGroupCollapsed,
  toggleGroupCollapse,
  hasAnySources,
  filteredGroups,
  visibleGroups,
  filteredSourceIds,
} = useLiveSearchGroups(sourceSnapshot);

const {
  isBatchRunning,
  switchLeague: handleSwitchLeague,
  enableSource: handleEnableSource,
  batchEnableGroup: handleBatchEnableGroup,
  batchStopGroup: handleBatchStopGroup,
  batchEnableFiltered: handleBatchEnableFiltered,
  batchStopFiltered: handleBatchStopFiltered,
  clearPreviousConnections: handleClearPreviousConnections,
  clearStoppedSessionConnections: handleClearStoppedSessionConnections,
  retrySource: handleRetrySource,
  stopSource: handleStopSource,
  openSourceNewTab: handleOpenSourceNewTab,
  toggleMuteSource: handleToggleMuteSource,
  removeSource: handleRemoveSource,
} = useLiveSearchConnectionActions({
  controller: () => controller,
  getActiveSourceController,
  normalizedGroups,
  filteredSourceIds,
  currentSelectedLeague,
  activeSubscriptionCount,
  isSwitchingLeague,
  closeAllMenus,
  showToast,
});

const statusCounts = computed(() => countLiveSearchSourceStatuses(normalizedGroups.value));

const statusFilterOptions = computed<
  ReadonlyArray<{
    value: LiveSearchSourceStatusFilter;
    label: string;
    count: number;
  }>
>(() => [
  { value: 'all', label: t('liveSearch.primary.filterAll'), count: statusCounts.value.all },
  {
    value: 'enabled',
    label: t('liveSearch.primary.filterEnabled'),
    count: statusCounts.value.enabled,
  },
  {
    value: 'disabled',
    label: t('liveSearch.primary.filterDisabled'),
    count: statusCounts.value.disabled,
  },
  { value: 'error', label: t('liveSearch.primary.filterError'), count: statusCounts.value.error },
]);

const activeConnectionFilterLabels = computed(() => {
  const labels: string[] = [];
  if (statusFilter.value !== 'all') {
    const statusLabel = statusFilterOptions.value.find(
      (opt) => opt.value === statusFilter.value,
    )?.label;
    if (statusLabel) labels.push(t('common.filterTag.status', { status: statusLabel }));
  }
  const trimmed = searchQuery.value.trim();
  if (trimmed) labels.push(t('common.filterTag.keyword', { query: trimmed }));
  return labels;
});

function resetConnectionFilters() {
  clearSearch();
  handleStatusFilterChange('all');
}

const { activeEntityKey, activePreviewData, loadPreview, clearActivePreview } =
  useTradeSearchPreview({
    version: computed(() => getPoeVersion()),
  });

const activePreviewUrl = shallowRef<string | null>(null);

function clearScopedActivePreview(entityKey?: string) {
  if (!entityKey || activeEntityKey.value === entityKey) {
    activePreviewUrl.value = null;
  }
  clearActivePreview(entityKey);
}

function handlePreviewOpenChange(item: LiveSearchSourceItem, open: boolean) {
  const entityKey = getPreviewEntityKey(item);
  if (open) {
    if (item.compatibility === 'invalid-url') {
      clearScopedActivePreview(entityKey);
      return;
    }
    activePreviewUrl.value = item.url;
    loadPreview(entityKey, item.url);
  } else {
    clearScopedActivePreview(entityKey);
  }
}

watch(activeEntityKey, (key) => {
  if (!key) {
    activePreviewUrl.value = null;
  }
});

watch([visibleGroups, collapsedGroupIds, isSwitchingLeague], () => {
  if (!activeEntityKey.value) return;
  if (isSwitchingLeague.value) {
    clearScopedActivePreview();
    return;
  }
  let activeItem: LiveSearchSourceItem | undefined;
  for (const g of visibleGroups.value) {
    if (isGroupCollapsed(g.id)) continue;
    for (const item of g.items) {
      if (getPreviewEntityKey(item) === activeEntityKey.value) {
        activeItem = item;
        break;
      }
    }
    if (activeItem) break;
  }

  if (
    !activeItem ||
    activeItem.compatibility === 'invalid-url' ||
    activePreviewUrl.value === null ||
    activeItem.url !== activePreviewUrl.value
  ) {
    clearScopedActivePreview();
  }
});

onUnmounted(() => {
  clearScopedActivePreview();
});

function resolveDroppedSourceName(ownerKey: string): string | undefined {
  for (const group of normalizedGroups.value) {
    for (const item of group.items) {
      if (item.canonicalKey === ownerKey && item.name) {
        return item.name;
      }
    }
  }
  return undefined;
}

function handleDismissDroppedGroup(ownerKey: string) {
  controller?.dismissDroppedGroup?.(ownerKey);
}

function handleClearDroppedGroups() {
  controller?.clearDroppedGroups?.();
}

interface DraggingConnection {
  item: LiveSearchSourceItem;
  groupId: string;
}

const {
  setTrashZoneRef,
  isDragging,
  isOverTrash,
  activeDragEntity: draggingConnection,
  trashStyle,
  beginDrag,
  endDrag,
} = useDragTrash<DraggingConnection>('[data-test="search-connections-list"]');

function handleConnectionDragStart(item: LiveSearchSourceItem, groupId: string, event: DragEvent) {
  if (!item.removable) {
    event.preventDefault();
    return;
  }
  clearScopedActivePreview();
  closeAllMenus();

  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    try {
      event.dataTransfer.setData('text/plain', item.id);
    } catch {}
  }

  beginDrag({ item, groupId });
}

function completeTrashDropIfActive() {
  const target = draggingConnection.value;
  if (!target) return;
  draggingConnection.value = null;
  handleRemoveSource(target.item, target.groupId);
}

function handleTrashDrop() {
  if (isOverTrash.value || draggingConnection.value) {
    completeTrashDropIfActive();
  }
  handleConnectionDragEnd();
}

function handleConnectionDragEnd() {
  if (isOverTrash.value && draggingConnection.value) {
    completeTrashDropIfActive();
  }
  endDrag();
}

const resultFilterName = computed(() => {
  const key = resultFilterKey.value;
  if (!key) return '';
  const match =
    sourceSnapshot.value?.sessionConnections?.find((item) => item.canonicalKey === key) ??
    sourceSnapshot.value?.groups
      ?.flatMap((group) => group.items)
      .find((item) => item.canonicalKey === key);
  return match?.name?.trim() || match?.canonicalIdentity?.searchId || key;
});

function isResultFilterable(item: LiveSearchSourceItem, group: LiveSearchSourceGroup): boolean {
  if (!item.canonicalKey || typeof controller?.setResultFilter !== 'function') return false;
  // 本次連線一律可篩選；其他分組（書籤、自訂網址）在已建立監聽時亦可篩選
  return group.id === SESSION_CONNECTIONS_GROUP_ID || Boolean(item.subscriptionId);
}

function isResultFilterTarget(item: LiveSearchSourceItem): boolean {
  return Boolean(resultFilterKey.value) && item.canonicalKey === resultFilterKey.value;
}

function getItemResultCount(item: LiveSearchSourceItem): number {
  if (!item.canonicalKey) return 0;
  return resultCountsByOwner.value[item.canonicalKey] ?? 0;
}

async function handleClearResults() {
  await controller?.clearResults?.();
}

function handleToggleResultFilter(item: LiveSearchSourceItem, group: LiveSearchSourceGroup) {
  if (!isResultFilterable(item, group) || !item.canonicalKey) return;
  controller?.setResultFilter?.(
    resultFilterKey.value === item.canonicalKey ? null : item.canonicalKey,
  );
}

function clearResultFilter() {
  controller?.setResultFilter?.(null);
}

provideLiveSearchConnectionsContext({
  isBatchRunning,
  tooltipSide,
  boundaryAnchor: shallowReadonly(paneRootRef),
  activeEntityKey,
  activePreviewData,
  activeGroupMenuId,
  activeItemMenuId,
  isGroupCollapsed,
  toggleGroupCollapse,
  openAddConnection: handleOpenAddConnection,
  batchEnableGroup: handleBatchEnableGroup,
  batchStopGroup: handleBatchStopGroup,
  clearPreviousConnections: handleClearPreviousConnections,
  clearStoppedSessionConnections: handleClearStoppedSessionConnections,
  setGroupMenuOpen,
  getGroupMenuTriggerBindings,
  setItemMenuOpen,
  getItemMenuTriggerBindings,
  isItemResultFilterable: isResultFilterable,
  isItemResultFilterTarget: isResultFilterTarget,
  getItemResultCount,
  startConnectionDrag: handleConnectionDragStart,
  endConnectionDrag: handleConnectionDragEnd,
  setPreviewOpen: handlePreviewOpenChange,
  toggleResultFilter: handleToggleResultFilter,
  enableSource: handleEnableSource,
  stopSource: handleStopSource,
  retrySource: handleRetrySource,
  openSourceNewTab: handleOpenSourceNewTab,
  toggleMuteSource: handleToggleMuteSource,
  removeSource: handleRemoveSource,
});

const isDevBuild = import.meta.env.DEV;
const DEV_INJECT_COUNTS = [50, 200, 600] as const;
const isDevInjecting = shallowRef(false);
const devInjectStatus = shallowRef('');

async function handleDevInject(count: number) {
  const inject = controller?.injectDevResults;
  if (!isDevBuild || !inject || isDevInjecting.value) return;
  isDevInjecting.value = true;
  devInjectStatus.value = '…';
  const owners = (sourceSnapshot.value?.sessionConnections ?? [])
    .filter((item) => item.canonicalKey && item.canonicalIdentity)
    .map((item) => ({
      canonicalKey: item.canonicalKey as string,
      searchId: item.canonicalIdentity!.searchId,
    }));
  const startedAt = performance.now();
  try {
    const outcome = await inject(count, owners);
    const elapsed = Math.round(performance.now() - startedAt);
    devInjectStatus.value = outcome.error
      ? outcome.error
      : `ok ${outcome.rendered} / fail ${outcome.failed} · ${elapsed}ms`;
  } catch (error) {
    devInjectStatus.value = error instanceof Error ? error.message : String(error);
  } finally {
    isDevInjecting.value = false;
  }
}
</script>

<template>
  <div
    ref="paneRootRef"
    data-sidebar-pane="live-search-primary"
    class="livesearch-primary-pane flex flex-col h-full min-h-0 select-none overflow-hidden"
  >
    <!-- 若 controller 未提供，顯示安全不可用狀態 -->
    <div
      v-if="!controller"
      data-test="controller-unavailable"
      class="flex flex-col items-center justify-center p-[var(--pxd-space-lg)] m-[var(--pxd-pane-padding)] rounded-md border border-dashed border-border bg-card/50 text-center gap-[var(--pxd-space-sm)] my-auto"
    >
      <Radio class="size-[var(--control-icon-lg,20px)] text-muted-foreground/40" />
      <span class="text-[length:var(--pxd-font-body)] font-medium text-muted-foreground">
        {{ t('liveSearch.primary.notInitialized') }}
      </span>
      <span
        class="text-[length:var(--pxd-font-caption)] text-muted-foreground max-w-[240px] leading-relaxed"
      >
        {{ t('liveSearch.primary.notInitializedHint') }}
      </span>
    </div>

    <template v-else>
      <!-- 固定區：Compact Status Header / Rate Details / Search & Filter Toolbar -->
      <div
        data-test="primary-fixed-area"
        class="shrink-0 flex flex-col gap-[var(--pxd-space-sm)] p-[var(--pxd-pane-padding)] pb-[var(--pxd-space-sm)]"
      >
        <LiveSearchStatusHeader
          :current-selected-league="currentSelectedLeague"
          :available-leagues="availableLeagues"
          :is-switching-league="isSwitchingLeague"
          :is-batch-running="isBatchRunning"
          :active-subscription-count="activeSubscriptionCount"
          :error-subscription-count="errorSubscriptionCount"
          :is-sound-blocked="isSoundBlocked"
          :is-sound-enabled="liveSearchSoundEnabled"
          :can-toggle-sound="Boolean(soundNotifier)"
          :displayed-result-count="displayedResultCount"
          :can-clear-results="typeof controller?.clearResults === 'function'"
          :rate-limit="snapshot?.rateLimit"
          @switch-league="handleSwitchLeague"
          @enable-sound="handleEnableSound"
          @toggle-sound="handleToggleSoundEnabled"
          @clear-results="handleClearResults"
        />

        <!-- 速率限制略過項目區（依搜尋彙總計數；推播 token 只有數秒效期，僅供知悉與清除） -->
        <LiveSearchDroppedPanel
          v-if="droppedGroups.length > 0"
          :groups="droppedGroups"
          :resolve-source-name="resolveDroppedSourceName"
          @dismiss-group="handleDismissDroppedGroup"
          @clear-all="handleClearDroppedGroups"
        />

        <!-- 搜尋與狀態篩選固定主要工具列 -->
        <div data-test="search-connections-toolbar" class="flex flex-col gap-[var(--pxd-space-sm)]">
          <div class="flex items-center gap-[var(--pxd-space-xs)]">
            <div class="relative flex-1 min-w-0 flex items-center">
              <Search
                class="pointer-events-none absolute left-2.5 size-[var(--control-icon-sm,14px)] text-muted-foreground"
              />
              <Input
                :model-value="searchQuery"
                type="text"
                size="sm"
                data-test="search-connections-input"
                :placeholder="t('liveSearch.primary.searchPlaceholder')"
                class="w-full pl-8 pr-7 text-[length:var(--pxd-font-caption)]"
                @update:model-value="setSearchQuery(String($event ?? ''))"
                @keydown.esc="runIfNotComposing($event, clearSearch, { stop: true, prevent: true })"
              />
              <Button
                v-if="searchQuery"
                type="button"
                variant="ghost"
                size="icon-sm"
                data-test="btn-clear-search"
                class="absolute right-1"
                :title="t('common.clearSearch')"
                @click="clearSearch"
              >
                <X />
              </Button>
            </div>
          </div>

          <ToggleGroup
            type="single"
            :model-value="statusFilter"
            variant="outline"
            size="sm"
            data-test="connection-status-filter-bar"
            class="w-full grid grid-cols-4 gap-0"
            @update:model-value="handleStatusFilterChange"
          >
            <ToggleGroupItem
              v-for="opt in statusFilterOptions"
              :key="opt.value"
              :value="opt.value"
              :data-test="`filter-status-${opt.value}`"
              class="text-[length:var(--pxd-font-caption)] px-1 w-full justify-center gap-1"
              :class="opt.value === 'error' && opt.count > 0 ? 'text-destructive' : ''"
            >
              <span>{{ opt.label }}</span>
              <span
                v-if="opt.count > 0"
                class="text-[length:var(--pxd-font-caption)] opacity-70 tabular-nums"
              >
                {{ opt.count }}
              </span>
            </ToggleGroupItem>
          </ToggleGroup>

          <!-- 開發模式：注入假結果測試官方展示區（不建立連線、不 fetch） -->
          <div
            v-if="isDevBuild && controller?.injectDevResults"
            data-test="dev-inject-bar"
            class="flex items-center gap-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)]"
          >
            <span class="font-mono text-muted-foreground shrink-0">DEV</span>
            <Button
              v-for="count in DEV_INJECT_COUNTS"
              :key="count"
              type="button"
              variant="outline"
              size="sm"
              :data-test="`btn-dev-inject-${count}`"
              class="text-[length:var(--pxd-font-caption)] px-2"
              :disabled="isDevInjecting"
              @click="handleDevInject(count)"
            >
              +{{ count }}
            </Button>
            <span
              data-test="dev-inject-status"
              class="truncate min-w-0 font-mono text-muted-foreground"
            >
              {{ devInjectStatus }}
            </span>
          </div>

          <!-- 目前篩選結果統計與批次操作列 (僅在有搜尋關鍵字或狀態篩選非全部時顯示) -->
          <div
            v-if="isFilteredBatchBarVisible"
            data-test="filtered-batch-bar"
            class="flex items-center justify-between gap-[var(--pxd-space-xs)] pt-0.5 text-[length:var(--pxd-font-caption)]"
          >
            <span data-test="filtered-match-count" class="text-muted-foreground font-mono">
              {{ t('liveSearch.primary.filterMatched', { count: filteredSourceIds.length }) }}
            </span>

            <DropdownMenu :open="isFilteredBatchMenuOpen" @update:open="setFilteredBatchMenuOpen">
              <DropdownMenuTrigger as-child>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-test="btn-filtered-batch-menu"
                  class="text-[length:var(--pxd-font-caption)] gap-1 px-2"
                  :disabled="filteredSourceIds.length === 0 || isBatchRunning"
                  @pointerdown.capture="handleFilteredTriggerPointerDown"
                  @click.capture="handleMenuTriggerClickCapture"
                  @click.stop="handleFilteredTriggerClick"
                >
                  <span>{{ t('liveSearch.primary.batchAction') }}</span>
                  <ChevronDown class="size-[var(--control-icon-sm,14px)] text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>

              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  data-test="btn-batch-enable-filtered"
                  :disabled="filteredSourceIds.length === 0 || isBatchRunning"
                  class="group"
                  @click="handleBatchEnableFiltered"
                >
                  <Play
                    class="text-primary group-focus:text-accent-foreground group-data-[highlighted]:text-current"
                    aria-hidden="true"
                  />
                  {{ t('liveSearch.primary.enableFiltered') }}
                </DropdownMenuItem>
                <DropdownMenuItem
                  data-test="btn-batch-stop-filtered"
                  :disabled="filteredSourceIds.length === 0 || isBatchRunning"
                  class="group"
                  @click="handleBatchStopFiltered"
                >
                  <Square
                    class="text-muted-foreground group-focus:text-accent-foreground group-data-[highlighted]:text-current"
                    aria-hidden="true"
                  />
                  {{ t('liveSearch.primary.stopFiltered') }}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <Separator class="mt-[var(--pxd-space-xs)]" />
      </div>

      <!-- flex-1：單一搜尋連線 list (採用 ScrollArea Foundation) -->
      <TooltipProvider :delay-duration="200">
        <ScrollAreaRoot class="flex-1 box-border h-full min-h-0 relative overflow-hidden">
          <ScrollAreaViewport
            data-test="search-connections-list"
            class="flex flex-col gap-[var(--pxd-bookmark-tree-gap)] box-border h-full w-full min-h-0 px-[var(--pxd-pane-padding)] pb-[var(--pxd-pane-scroll-end-space)] pt-[var(--pxd-space-xs)]"
          >
            <!-- Persistent source loading failure -->
            <div
              v-if="sourceSnapshot?.error"
              data-test="connections-source-error"
              class="flex flex-col items-center justify-center p-[var(--pxd-space-lg)] rounded-md border border-destructive/40 bg-destructive/10 text-center text-destructive gap-[var(--pxd-space-xs)]"
            >
              <span class="font-medium text-[length:var(--pxd-font-caption)]">
                {{ t('liveSearch.primary.loadConnectionsFailed') }}
              </span>
              <span class="text-[length:var(--pxd-font-caption)] opacity-90">{{
                sourceSnapshot.error
              }}</span>
            </div>

            <div
              v-else-if="sourceSnapshot?.loading && !hasAnySources"
              data-test="connections-loading"
              class="text-[length:var(--pxd-font-caption)] text-muted-foreground p-[var(--pxd-space-lg)] text-center"
            >
              {{ t('liveSearch.primary.loadingConnections') }}
            </div>

            <SidebarFilterEmptyState
              v-else-if="filteredGroups.length === 0 && hasAnySources"
              data-test="connections-empty"
              :message="t('liveSearch.primary.noMatchingConnections')"
              :active-filters="activeConnectionFilterLabels"
              class="rounded-md border border-dashed border-border"
              @reset="resetConnectionFilters"
            />

            <SidebarEmptyState
              v-else-if="filteredGroups.length === 0"
              data-test="connections-empty"
              :message="t('liveSearch.primary.noAvailableConnections')"
              :hint="t('liveSearch.primary.emptyGuide')"
              class="rounded-md border border-dashed border-border"
            >
              <template #icon><Radio /></template>
              <template #actions>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-test="btn-empty-add-connection"
                  class="text-[length:var(--pxd-font-caption)]"
                  @click="handleOpenAddConnection"
                >
                  <Plus />
                  <span>{{ t('liveSearch.console.addConnectionTitle') }}</span>
                </Button>
              </template>
            </SidebarEmptyState>

            <template v-else>
              <LiveSearchGroupSection
                v-for="group in visibleGroups"
                :key="group.id"
                :group="group"
                :stats="getGroupStats(group.id)"
              />
            </template>
          </ScrollAreaViewport>
          <ScrollBar />
          <ScrollAreaCorner />
        </ScrollAreaRoot>
      </TooltipProvider>

      <!-- 結果區依連線篩選提示：固定於清單底部，切換篩選時不推動上方連線清單造成游標錯位 -->
      <div
        v-if="resultFilterKey"
        data-test="result-filter-banner"
        class="shrink-0 flex items-center justify-between gap-[var(--pxd-space-xs)] mx-[var(--pxd-pane-padding)] mb-[var(--pxd-space-sm)] mt-[var(--pxd-space-xs)] px-[var(--pxd-space-sm)] py-[var(--pxd-space-xs)] rounded-sm border border-primary/40 bg-primary/10 text-[length:var(--pxd-font-caption)]"
      >
        <span class="truncate min-w-0 text-foreground">
          {{ t('liveSearch.resultFilter.banner', { name: resultFilterName }) }}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          data-test="btn-clear-result-filter"
          :title="t('liveSearch.resultFilter.clear')"
          :aria-label="t('liveSearch.resultFilter.clear')"
          @click="clearResultFilter"
        >
          <X />
        </Button>
      </div>

      <!-- 拖曳刪除垃圾桶區 -->
      <DragTrashZone
        :ref="setTrashZoneRef"
        data-test="live-search-drag-trash"
        :visible="isDragging"
        :over-trash="isOverTrash"
        :sidebar-position="sidebarPosition"
        :style="trashStyle"
        @drop.prevent="handleTrashDrop"
      >
        <div
          class="text-center text-[length:var(--pxd-font-secondary)] font-bold leading-snug select-none"
        >
          {{ t('liveSearch.primary.releaseToRemove') }}
        </div>
      </DragTrashZone>
    </template>
  </div>
</template>

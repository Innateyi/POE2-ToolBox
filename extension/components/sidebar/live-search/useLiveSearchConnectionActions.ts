import { readonly, shallowRef, toValue, type MaybeRefOrGetter, type Ref } from 'vue';
import {
  formatLiveSearchDisplayLeague,
  getLiveSearchGroupSubtreeItems,
  getLiveSearchGroupSubtreeSourceIds,
  PREVIOUS_CONNECTIONS_GROUP_ID,
  SESSION_CONNECTIONS_GROUP_ID,
  type LiveSearchBatchOutcome,
  type LiveSearchSourceController,
  type LiveSearchSourceGroup,
  type LiveSearchSourceItem,
} from '@/entrypoints/content/logic/live-search-sources';
import { t } from '@/utils/i18n';
import type { LiveSearchPrimaryController } from '@/utils/live-search-contract';
import { parseTradeSearchUrl, stripLiveSuffix } from '@/utils/trade-search-identity';
import { resolveBatchEnableToast, resolveBatchStopToast } from '../live-search-presentation';
import { isItemStoppedInSession } from './useLiveSearchGroups';

export interface UseLiveSearchConnectionActionsOptions {
  controller: MaybeRefOrGetter<LiveSearchPrimaryController | null | undefined>;
  getActiveSourceController: () => LiveSearchSourceController | null;
  normalizedGroups: Readonly<Ref<readonly LiveSearchSourceGroup[]>>;
  filteredSourceIds: Readonly<Ref<readonly string[]>>;
  currentSelectedLeague: Readonly<Ref<string>>;
  activeSubscriptionCount: Readonly<Ref<number>>;
  isSwitchingLeague: Readonly<Ref<boolean>>;
  closeAllMenus: () => void;
  showToast: (message: string, tone?: 'default' | 'error') => void;
}

/**
 * 封裝線上搜尋主控台的單筆與批次連線操作（啟用、停止、重試、靜音、移除、切換聯盟、批次復原與清理）。
 */
export function useLiveSearchConnectionActions(options: UseLiveSearchConnectionActionsOptions) {
  const {
    getActiveSourceController,
    normalizedGroups,
    filteredSourceIds,
    currentSelectedLeague,
    activeSubscriptionCount,
    isSwitchingLeague,
    closeAllMenus,
    showToast,
  } = options;

  const isBatchRunning = shallowRef(false);

  function presentBatchEnableOutcome(outcome: LiveSearchBatchOutcome) {
    const toast = resolveBatchEnableToast(outcome);
    showToast(toast.message, toast.tone);
  }

  function presentBatchStopOutcome(outcome: LiveSearchBatchOutcome) {
    const toast = resolveBatchStopToast(outcome);
    showToast(toast.message, toast.tone);
  }

  async function switchLeague(league: string) {
    const sourceCtrl = getActiveSourceController();
    if (!sourceCtrl || isSwitchingLeague.value) return;
    if (league.toLowerCase() === currentSelectedLeague.value.toLowerCase()) return;
    const activeCount = activeSubscriptionCount.value;
    if (activeCount > 0) {
      const confirm = (
        window as { poexdConfirm?: (message: string, title?: string) => Promise<boolean> }
      ).poexdConfirm;
      if (confirm) {
        const confirmed = await confirm(
          t('liveSearch.primary.switchLeagueConfirm', {
            league: formatLiveSearchDisplayLeague(league),
            count: activeCount,
          }),
          t('liveSearch.primary.switchLeagueConfirmTitle'),
        );
        if (!confirmed || isSwitchingLeague.value) return;
      }
    }
    try {
      const success = await sourceCtrl.switchLeague(league);
      if (!success) {
        showToast(t('liveSearch.toast.switchLeagueFailed'), 'error');
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : t('liveSearch.toast.switchLeagueFailed'),
        'error',
      );
    }
  }

  async function enableSource(sourceId: string) {
    const sourceCtrl = getActiveSourceController();
    if (!sourceCtrl) return;
    try {
      const outcome = await sourceCtrl.enable(sourceId);
      if (!outcome.success) {
        showToast(outcome.error || t('liveSearch.toast.enableFailed'), 'error');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('common.error'), 'error');
    }
  }

  async function executeBatchEnable(task: () => Promise<LiveSearchBatchOutcome | undefined>) {
    if (isBatchRunning.value) return;
    closeAllMenus();
    isBatchRunning.value = true;
    try {
      const outcome = await task();
      if (outcome) presentBatchEnableOutcome(outcome);
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('liveSearch.toast.batchEnableFailed');
      showToast(msg, 'error');
    } finally {
      isBatchRunning.value = false;
    }
  }

  async function runBatchEnable(sourceIds: readonly string[]) {
    const sourceCtrl = getActiveSourceController();
    if (!sourceCtrl || sourceIds.length === 0) return;
    await executeBatchEnable(() =>
      typeof sourceCtrl.enableMany === 'function'
        ? sourceCtrl.enableMany(sourceIds)
        : Promise.resolve(undefined),
    );
  }

  function runBatchStop(sourceIds: readonly string[]) {
    const sourceCtrl = getActiveSourceController();
    if (!sourceCtrl || isBatchRunning.value || sourceIds.length === 0) return;

    closeAllMenus();
    if (typeof sourceCtrl.stopMany === 'function') {
      const outcome = sourceCtrl.stopMany(sourceIds);
      presentBatchStopOutcome(outcome);
    }
  }

  async function batchEnableGroup(groupId: string) {
    if (groupId === PREVIOUS_CONNECTIONS_GROUP_ID) {
      const sourceCtrl = getActiveSourceController();
      const restore = sourceCtrl?.restoreAllPreviousConnections;
      if (sourceCtrl && typeof restore === 'function') {
        await executeBatchEnable(() => restore.call(sourceCtrl));
        return;
      }
    }
    const sourceIds = getLiveSearchGroupSubtreeSourceIds(normalizedGroups.value, groupId);
    if (sourceIds.length === 0) return;
    await runBatchEnable(sourceIds);
  }

  function batchStopGroup(groupId: string) {
    const sourceIds = getLiveSearchGroupSubtreeSourceIds(normalizedGroups.value, groupId);
    if (sourceIds.length === 0) return;
    runBatchStop(sourceIds);
  }

  async function batchEnableFiltered() {
    await runBatchEnable(filteredSourceIds.value);
  }

  function batchStopFiltered() {
    runBatchStop(filteredSourceIds.value);
  }

  async function clearPreviousConnections() {
    const sourceCtrl = getActiveSourceController();
    if (!sourceCtrl || isBatchRunning.value) return;
    closeAllMenus();
    if (typeof sourceCtrl.clearPreviousConnections === 'function') {
      await sourceCtrl.clearPreviousConnections();
    }
  }

  function removeSource(item: LiveSearchSourceItem, groupId: string) {
    const sourceCtrl = getActiveSourceController();
    if (!sourceCtrl) return;
    if (groupId === PREVIOUS_CONNECTIONS_GROUP_ID) {
      if (typeof sourceCtrl.removePreviousConnection === 'function') {
        void sourceCtrl.removePreviousConnection(item.id);
        return;
      }
    }
    if (groupId === SESSION_CONNECTIONS_GROUP_ID) {
      if (typeof sourceCtrl.removeSessionConnection === 'function') {
        sourceCtrl.removeSessionConnection(item.id);
        return;
      }
    }
    if (typeof sourceCtrl.removeTemporarySearch === 'function') {
      sourceCtrl.removeTemporarySearch(item.id);
    }
  }

  function clearStoppedSessionConnections() {
    if (isBatchRunning.value) return;
    closeAllMenus();
    const subtreeItems = getLiveSearchGroupSubtreeItems(
      normalizedGroups.value,
      SESSION_CONNECTIONS_GROUP_ID,
    );
    const stoppedItems = subtreeItems.filter(isItemStoppedInSession);
    for (const item of stoppedItems) {
      removeSource(item, SESSION_CONNECTIONS_GROUP_ID);
    }
  }

  function retrySource(item: LiveSearchSourceItem) {
    const sourceCtrl = getActiveSourceController();
    if (sourceCtrl && typeof sourceCtrl.retry === 'function') {
      const outcome = sourceCtrl.retry(item.id);
      if (!outcome.success) {
        showToast(outcome.error || t('liveSearch.toast.retryFailed'), 'error');
      }
      return;
    }
    const ctrl = toValue(options.controller);
    if (ctrl && item.subscriptionId) {
      const outcome = ctrl.retry(item.subscriptionId);
      if (!outcome.success) {
        showToast(outcome.error || t('liveSearch.toast.retryFailed'), 'error');
      }
    }
  }

  function stopSource(item: LiveSearchSourceItem) {
    const sourceCtrl = getActiveSourceController();
    if (sourceCtrl && typeof sourceCtrl.stop === 'function') {
      sourceCtrl.stop(item.id);
      return;
    }
    const ctrl = toValue(options.controller);
    if (ctrl && item.subscriptionId) {
      ctrl.remove(item.subscriptionId);
    }
  }

  function openSourceNewTab(item: LiveSearchSourceItem) {
    closeAllMenus();
    if (item.compatibility === 'invalid-url' || !parseTradeSearchUrl(item.url)) return;
    const targetUrl = stripLiveSuffix(item.url);
    window.open(targetUrl, '_blank', 'noopener,noreferrer');
  }

  function toggleMuteSource(item: LiveSearchSourceItem) {
    closeAllMenus();
    const sourceCtrl = getActiveSourceController();
    if (!sourceCtrl || typeof sourceCtrl.setMuted !== 'function') return;
    const targetKey = item.canonicalKey ?? item.id;
    void sourceCtrl.setMuted(targetKey, !item.muted);
  }

  return {
    isBatchRunning: readonly(isBatchRunning),
    switchLeague,
    enableSource,
    batchEnableGroup,
    batchStopGroup,
    batchEnableFiltered,
    batchStopFiltered,
    clearPreviousConnections,
    clearStoppedSessionConnections,
    retrySource,
    stopSource,
    openSourceNewTab,
    toggleMuteSource,
    removeSource,
  };
}

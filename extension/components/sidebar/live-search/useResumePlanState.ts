import {
  getCurrentScope,
  onScopeDispose,
  onWatcherCleanup,
  readonly,
  shallowRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
} from 'vue';
import type { LiveSearchSourceController } from '@/entrypoints/content/logic/live-search-sources';
import {
  clearLiveSearchResumePlan,
  createLiveSearchResumeStore,
  type LiveSearchResumeStore,
} from '@/utils/live-search-resume-store';
import type { PoeVersion } from '@/utils/trade-context';

export interface UseResumePlanStateOptions {
  version: PoeVersion;
  sourceController: MaybeRefOrGetter<LiveSearchSourceController | null | undefined>;
}

/**
 * 追蹤 LiveSearch Resume Plan 是否存在已持久化項目，並提供清除動作；
 * 有外部 `sourceController` 時向其訂閱，無則退回獨立的 `LiveSearchResumeStore`。
 */
export function useResumePlanState(options: UseResumePlanStateOptions) {
  const hasPersistedPlan = shallowRef(false);
  const isClearingPlan = shallowRef(false);
  let standaloneResumeStore: LiveSearchResumeStore | undefined;
  let disposed = false;

  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true;
    });
  }

  watch(
    () => toValue(options.sourceController),
    (controller) => {
      let cancelled = false;
      let stopSub: (() => void) | undefined;

      onWatcherCleanup(() => {
        cancelled = true;
        stopSub?.();
        stopSub = undefined;
      });

      if (disposed) return;

      if (controller) {
        hasPersistedPlan.value = Boolean(controller.read().hasPersistedPlan);
        stopSub = controller.subscribe((snap) => {
          hasPersistedPlan.value = Boolean(snap.hasPersistedPlan);
        });
        return;
      }

      if (!standaloneResumeStore) {
        standaloneResumeStore = createLiveSearchResumeStore(options.version);
      }
      stopSub = standaloneResumeStore.subscribe((plan) => {
        hasPersistedPlan.value = plan.identities.length > 0;
      });
      void standaloneResumeStore.read().then((outcome) => {
        if (!disposed && !cancelled && outcome.ok) {
          hasPersistedPlan.value = outcome.value.identities.length > 0;
        }
      });
    },
    { immediate: true },
  );

  async function clearResumePlan() {
    if (isClearingPlan.value) return;
    isClearingPlan.value = true;
    try {
      const controller = toValue(options.sourceController);
      let success = false;
      if (controller) {
        success = controller.clearResumePlan ? await controller.clearResumePlan() : false;
      } else {
        success = await clearLiveSearchResumePlan(options.version);
      }
      if (success && !disposed) {
        hasPersistedPlan.value = false;
      }
    } catch (err) {
      console.error('[PoeXD Settings] Failed to clear resume plan:', err);
    } finally {
      if (!disposed) {
        isClearingPlan.value = false;
      }
    }
  }

  return {
    hasPersistedPlan: readonly(hasPersistedPlan),
    isClearingPlan: readonly(isClearingPlan),
    clearResumePlan,
  };
}

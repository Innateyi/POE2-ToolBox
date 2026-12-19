import {
  computed,
  getCurrentScope,
  onScopeDispose,
  onWatcherCleanup,
  readonly,
  shallowReadonly,
  shallowRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
} from 'vue';
import type { LiveSearchSoundNotifier } from '@/entrypoints/content/logic/live-search-sound-notifier';
import {
  createLiveSearchSourceController,
  type LiveSearchBatchOutcome,
  type LiveSearchSourceController,
  type LiveSearchSourceSnapshot,
} from '@/entrypoints/content/logic/live-search-sources';
import type {
  LiveSearchPrimaryController,
  LiveSearchPrimaryViewSnapshot,
} from '@/utils/live-search-contract';
import {
  DEFAULT_PREFERENCES,
  getPreferences,
  type Preferences,
  type PreferencesModule,
} from '@/utils/preferences';
import { getPoeVersion } from '@/utils/trade-context';

export interface UseLiveSearchSubscriptionsOptions {
  controller: MaybeRefOrGetter<LiveSearchPrimaryController | null | undefined>;
  sourceController: MaybeRefOrGetter<LiveSearchSourceController | null | undefined>;
  preferences: MaybeRefOrGetter<PreferencesModule | null | undefined>;
  soundNotifier: MaybeRefOrGetter<LiveSearchSoundNotifier | null | undefined>;
  onAutoRestoreOutcome?: (outcome: LiveSearchBatchOutcome) => void;
}

/**
 * 集中管理線上搜尋主控台面板對 runtime controller、sourceController（含 fallback 建立與釋放）、
 * preferences 與 soundNotifier 的訂閱與衍生統計，並在 scope 結束時自動解除所有訂閱。
 */
export function useLiveSearchSubscriptions(options: UseLiveSearchSubscriptionsOptions) {
  const snapshot = shallowRef<Readonly<LiveSearchPrimaryViewSnapshot> | null>(null);
  const sourceSnapshot = shallowRef<Readonly<LiveSearchSourceSnapshot> | null>(null);
  const sidebarPosition = shallowRef<'left' | 'right'>(
    DEFAULT_PREFERENCES.sidebarPosition ?? 'right',
  );
  const liveSearchSoundEnabled = shallowRef<boolean>(DEFAULT_PREFERENCES.liveSearchSoundEnabled);
  const isSoundBlocked = shallowRef(false);

  let activePreferencesModule: PreferencesModule | null = null;
  let stopPreferences: (() => void) | null = null;
  let fallbackSourceController: LiveSearchSourceController | null = null;
  let lastHandledAutoOutcome: LiveSearchBatchOutcome | null = null;
  let disposed = false;

  function applyPreferencesSnapshot(prefSnapshot: Readonly<Preferences>) {
    sidebarPosition.value = prefSnapshot.sidebarPosition ?? 'right';
    liveSearchSoundEnabled.value =
      prefSnapshot.liveSearchSoundEnabled ?? DEFAULT_PREFERENCES.liveSearchSoundEnabled;
  }

  function bindPreferences(mod: PreferencesModule | null | undefined) {
    stopPreferences?.();
    stopPreferences = null;
    activePreferencesModule = mod ?? null;
    if (mod && !disposed) {
      let notified = false;
      stopPreferences = mod.subscribe((next) => {
        notified = true;
        applyPreferencesSnapshot(next);
      });
      if (!notified) applyPreferencesSnapshot(mod.read());
    }
  }

  watch(
    () => toValue(options.preferences),
    (newPref) => {
      let cancelled = false;
      onWatcherCleanup(() => {
        cancelled = true;
      });
      if (newPref) {
        bindPreferences(newPref);
        return;
      }
      if (activePreferencesModule) return;
      void getPreferences(getPoeVersion())
        .then((outcome) => {
          if (disposed || cancelled || toValue(options.preferences)) return;
          if (outcome.ok) {
            bindPreferences(outcome.value);
          }
        })
        .catch(() => {
          // Use DEFAULT_PREFERENCES when storage is unavailable
        });
    },
    { immediate: true },
  );

  watch(
    [() => toValue(options.controller), () => toValue(options.sourceController)],
    ([newController, newSourceCtrl]) => {
      lastHandledAutoOutcome = null;
      let unsubscribe: (() => void) | null = null;
      let unsubSource: (() => void) | null = null;
      let ownedFallback: LiveSearchSourceController | null = null;

      onWatcherCleanup(() => {
        unsubscribe?.();
        unsubSource?.();
        if (ownedFallback) {
          ownedFallback.dispose();
          if (fallbackSourceController === ownedFallback) {
            fallbackSourceController = null;
          }
        }
      });

      if (newController) {
        unsubscribe = newController.subscribe((newSnapshot) => {
          snapshot.value = newSnapshot;
        });
      } else {
        snapshot.value = null;
      }

      if (newSourceCtrl) {
        fallbackSourceController = null;
        unsubSource = newSourceCtrl.subscribe((newSnapshot) => {
          sourceSnapshot.value = newSnapshot;
        });
      } else if (newController) {
        ownedFallback = createLiveSearchSourceController(null, newController);
        fallbackSourceController = ownedFallback;
        unsubSource = ownedFallback.subscribe((newSnapshot) => {
          sourceSnapshot.value = newSnapshot;
        });
      } else {
        fallbackSourceController = null;
        sourceSnapshot.value = null;
      }
    },
    { immediate: true },
  );

  watch(
    () => sourceSnapshot.value?.autoRestoreOutcome,
    (newOutcome) => {
      if (newOutcome && newOutcome !== lastHandledAutoOutcome) {
        lastHandledAutoOutcome = newOutcome;
        options.onAutoRestoreOutcome?.(newOutcome);
      }
    },
    { immediate: true },
  );

  watch(
    () => toValue(options.soundNotifier),
    (notifier) => {
      let stopSoundSub: (() => void) | null = null;
      onWatcherCleanup(() => {
        stopSoundSub?.();
        stopSoundSub = null;
      });
      isSoundBlocked.value = notifier?.getState() === 'blocked';
      if (!notifier) return;
      stopSoundSub = notifier.subscribe((state) => {
        isSoundBlocked.value = state === 'blocked';
      });
    },
    { immediate: true },
  );

  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true;
      stopPreferences?.();
      stopPreferences = null;
      fallbackSourceController = null;
    });
  }

  function getActiveSourceController(): LiveSearchSourceController | null {
    return toValue(options.sourceController) ?? fallbackSourceController;
  }

  async function toggleSoundEnabled() {
    const next = !liveSearchSoundEnabled.value;
    liveSearchSoundEnabled.value = next;
    if (!activePreferencesModule) return;
    const outcome = await activePreferencesModule.update({ liveSearchSoundEnabled: next });
    if (!outcome.ok) {
      applyPreferencesSnapshot(activePreferencesModule.read());
    }
  }

  function enableSound() {
    void toValue(options.soundNotifier)?.preview();
  }

  const subscriptionCounts = computed(() => {
    let active = 0;
    let error = 0;
    for (const sub of snapshot.value?.subscriptions ?? []) {
      if (sub.status === 'connecting' || sub.status === 'active' || sub.status === 'reconnecting') {
        active += 1;
      } else if (sub.status === 'error') {
        error += 1;
      }
    }
    return { active, error };
  });

  const activeSubscriptionCount = computed(() => subscriptionCounts.value.active);
  const errorSubscriptionCount = computed(() => subscriptionCounts.value.error);
  const droppedGroups = computed(() => snapshot.value?.droppedGroups ?? []);
  const currentSelectedLeague = computed(
    () => sourceSnapshot.value?.selectedLeague || snapshot.value?.runtimeLeague || 'Standard',
  );
  const availableLeagues = computed(
    () => sourceSnapshot.value?.availableLeagues ?? [currentSelectedLeague.value],
  );
  const isSwitchingLeague = computed(() => Boolean(sourceSnapshot.value?.isSwitchingLeague));
  const resultFilterKey = computed(() => snapshot.value?.resultFilterKey ?? null);
  const displayedResultCount = computed(() => snapshot.value?.displayedResultCount ?? 0);
  const resultCountsByOwner = computed(() => snapshot.value?.resultCountsByOwner ?? {});

  return {
    snapshot: shallowReadonly(snapshot),
    sourceSnapshot: shallowReadonly(sourceSnapshot),
    sidebarPosition: readonly(sidebarPosition),
    liveSearchSoundEnabled: readonly(liveSearchSoundEnabled),
    isSoundBlocked: readonly(isSoundBlocked),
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
    toggleSoundEnabled,
    enableSound,
  };
}

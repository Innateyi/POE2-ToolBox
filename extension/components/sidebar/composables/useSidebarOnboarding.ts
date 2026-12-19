import {
  computed,
  getCurrentInstance,
  getCurrentScope,
  nextTick,
  onMounted,
  onScopeDispose,
  shallowRef,
  toValue,
  type MaybeRefOrGetter,
} from 'vue';
import { watchEffectOnce } from './watch-effect-once';
import { getReleaseHighlights } from '@/utils/release-highlights';
import {
  NO_ONBOARDING,
  createChromeOnboardingStore,
  dismissUpdate,
  markExpandHintSeen,
  markPinChoiceMade,
  markTourStarted,
  type OnboardingState,
  type OnboardingStore,
} from '@/utils/onboarding';
import type { TradePageRole } from '@/utils/live-search-contract';
import type { PoeVersion } from '@/utils/trade-context';

export function formatVersionTag(version: string | undefined): string {
  if (!version) return '';
  return version.startsWith('v') ? version : `v${version}`;
}

export interface UseSidebarOnboardingOptions {
  pageRole: MaybeRefOrGetter<TradePageRole>;
  sidebarStateReady: MaybeRefOrGetter<boolean>;
  preferencesReady: MaybeRefOrGetter<boolean>;
  isCollapsed: MaybeRefOrGetter<boolean>;
  appVersion: string;
  gameVersion?: MaybeRefOrGetter<PoeVersion>;
  onStartTour: () => void;
  /** 頁面導覽進行中；導覽會開著側邊欄指頁面，釘住選擇卡片等導覽結束才出現 */
  guideActive?: MaybeRefOrGetter<boolean>;
  /** 使用者在釘住選擇卡片上選了常駐（true）或需要時打開（false） */
  onPinChoice?: (pinned: boolean) => void;
  store?: OnboardingStore;
}

/**
 * 初次安裝引導與改版更新提示狀態：管理展開提示圓點、改版通知、
 * 序列化的儲存寫入、以及展開側邊欄時自動啟動一次導覽。
 */
export function useSidebarOnboarding({
  pageRole,
  sidebarStateReady,
  preferencesReady,
  isCollapsed,
  appVersion,
  gameVersion,
  onStartTour,
  guideActive = false,
  onPinChoice,
  store,
}: UseSidebarOnboardingOptions) {
  const onboardingStore = store ?? createChromeOnboardingStore();
  const onboarding = shallowRef<OnboardingState>(NO_ONBOARDING);
  let stopStoreSubscription: (() => void) | undefined;
  let disposed = false;

  const showExpandHint = computed(
    () =>
      toValue(pageRole) === 'normal' && toValue(isCollapsed) && onboarding.value.expandHintPending,
  );
  // 僅初次安裝尚未展開過時保持展開提示；其餘時候（包含導覽中）皆維持真實貼邊 20px 微縮拉耳，滑鼠移入再滑出
  const isCollapsedTabExpanded = computed(() => showExpandHint.value);

  // 全新安裝的使用者第一次打開側邊欄時，選擇要常駐還是需要時打開；舊使用者沒有這筆狀態
  const showPinChoice = computed(
    () =>
      toValue(pageRole) === 'normal' &&
      !toValue(isCollapsed) &&
      !toValue(guideActive) &&
      !onboarding.value.tourPending &&
      onboarding.value.pinChoicePending === true,
  );

  const currentGameVersion = () => toValue(gameVersion);
  const updateNoticeVersion = computed(
    () => formatVersionTag(onboarding.value.lastSeenVersion) || appVersion,
  );
  const allUpdateHighlights = computed(() =>
    getReleaseHighlights(
      updateNoticeVersion.value,
      undefined,
      onboarding.value.highlightsSinceVersion,
    ),
  );
  // 依目前遊戲版本篩選；已在另一版本關閉過時只留本版本專屬項目
  const updateNoticeHighlights = computed(() => {
    const game = currentGameVersion();
    if (onboarding.value.updateDismissedOn && game) {
      return allUpdateHighlights.value.filter((highlight) => highlight.version === game);
    }
    return getReleaseHighlights(
      updateNoticeVersion.value,
      undefined,
      onboarding.value.highlightsSinceVersion,
      game,
    );
  });
  const showUpdateNotice = computed(() => {
    if (
      toValue(pageRole) !== 'normal' ||
      onboarding.value.tourPending ||
      onboarding.value.updatePending !== true
    ) {
      return false;
    }
    if (onboarding.value.updateDismissedOn) {
      return (
        onboarding.value.updateDismissedOn !== currentGameVersion() &&
        updateNoticeHighlights.value.length > 0
      );
    }
    return true;
  });

  // 依序寫入：store.update 是「讀取→修改→寫回」，同時送出的兩筆更新會互相蓋掉
  let onboardingWrite: Promise<unknown> = Promise.resolve();
  const updateOnboarding = (mutate: (state: OnboardingState) => OnboardingState) => {
    onboarding.value = mutate(onboarding.value);
    onboardingWrite = onboardingWrite
      .then(() => onboardingStore.update(mutate))
      .catch((error) => {
        console.error('[PoeXD Sidebar] 無法更新初次引導狀態:', error);
      });
  };

  // 只要一般頁面的側邊欄處於展開狀態（含初始即展開、手動展開、跨分頁同步或引導狀態晚到），即清除展開提示圓點
  const stopExpandHintWatch = watchEffectOnce(() => {
    if (
      toValue(pageRole) === 'normal' &&
      toValue(sidebarStateReady) &&
      !toValue(isCollapsed) &&
      onboarding.value.expandHintPending
    ) {
      updateOnboarding(markExpandHintSeen);
      return true;
    }
    return false;
  });

  // 初次安裝：第一次展開側邊欄時自動開始導覽；開始即視為完成，略過或中途離開都不再自動出現
  const stopTourWatch = watchEffectOnce(() => {
    if (
      toValue(pageRole) !== 'normal' ||
      !toValue(sidebarStateReady) ||
      !toValue(preferencesReady) ||
      toValue(isCollapsed) ||
      !onboarding.value.tourPending
    ) {
      return false;
    }
    updateOnboarding(markTourStarted);
    void nextTick(() => {
      if (!disposed) onStartTour();
    });
    return true;
  });

  const dismissUpdateNotice = () => {
    const game = currentGameVersion();
    const otherVersionPending =
      game !== undefined &&
      allUpdateHighlights.value.some(
        (highlight) => highlight.version && highlight.version !== game,
      );
    updateOnboarding((state) => dismissUpdate(state, { dismissedOn: game, otherVersionPending }));
  };

  const choosePinning = (pinned: boolean) => {
    updateOnboarding(markPinChoiceMade);
    onPinChoice?.(pinned);
  };

  const hydrate = () => {
    if (disposed || stopStoreSubscription) return;
    stopStoreSubscription = onboardingStore.subscribe((state) => {
      if (!disposed) onboarding.value = state;
    });
    void onboardingStore
      .read()
      .then((state) => {
        if (!disposed) onboarding.value = state;
      })
      .catch((error) => console.error('[PoeXD Sidebar] 無法讀取初次引導狀態:', error));
  };

  if (getCurrentInstance()) {
    onMounted(hydrate);
  } else {
    hydrate();
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true;
      stopExpandHintWatch();
      stopTourWatch();
      stopStoreSubscription?.();
      stopStoreSubscription = undefined;
    });
  }

  return {
    showExpandHint,
    isCollapsedTabExpanded,
    showUpdateNotice,
    updateNoticeVersion,
    updateNoticeHighlights,
    dismissUpdateNotice,
    showPinChoice,
    choosePinning,
  };
}

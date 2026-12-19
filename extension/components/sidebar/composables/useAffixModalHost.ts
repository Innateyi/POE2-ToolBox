import {
  computed,
  getCurrentScope,
  nextTick,
  onScopeDispose,
  readonly,
  shallowRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
} from 'vue';
import { watchEffectOnce } from './watch-effect-once';
import { getAffixSelectorPrewarmedRef } from '@/utils/affix-lexicon';
import { dispatchPoeEvent, listenPoeEvent } from '@/utils/event-contracts';
import type { TradePageRole } from '@/utils/live-search-contract';

export interface UseAffixModalHostOptions {
  pageRole: MaybeRefOrGetter<TradePageRole>;
  affixDemoMode: MaybeRefOrGetter<boolean>;
  isSharedDialogOpen: MaybeRefOrGetter<boolean>;
}

/**
 * 詞綴選擇器彈窗宿主狀態：管理開關、延遲掛載（預熱後單次觸發）、
 * 遮罩拖曳關閉、Escape 鍵保護、以及關閉彈窗後的宿主頁面卷軸還原。
 */
export function useAffixModalHost({
  pageRole,
  affixDemoMode,
  isSharedDialogOpen,
}: UseAffixModalHostOptions) {
  const isModalOpen = shallowRef(false);
  const targetGroupIndex = shallowRef(0);
  const isAffixPaneMounted = shallowRef(false);
  const isTypeDialogOpen = shallowRef(false);
  let isMouseDownOnOverlay = false;

  const openAffixModal = (groupIndex = 0) => {
    isAffixPaneMounted.value = true;
    targetGroupIndex.value = groupIndex;
    isModalOpen.value = true;
  };

  const closeModal = () => {
    isModalOpen.value = false;
  };

  const setAffixDialogOpen = (open: boolean) => {
    if (open || toValue(affixDemoMode)) return;
    if (isModalOpen.value) {
      closeModal();
    }
  };

  const handleOverlayMousedown = () => {
    if (toValue(affixDemoMode)) return;
    isMouseDownOnOverlay = true;
  };

  const handleOverlayMouseup = () => {
    if (!toValue(affixDemoMode) && isMouseDownOnOverlay) {
      closeModal();
    }
    isMouseDownOnOverlay = false;
  };

  const clearOverlayMousedown = () => {
    isMouseDownOnOverlay = false;
  };

  const handleTypeDialogOpenChange = (isOpen: boolean) => {
    isTypeDialogOpen.value = isOpen;
  };

  // 詞綴選擇器很重：頁面初始載入時不掛載；等官方頁面載完並於閒置時預熱完字典，或使用者提前開啟時才掛載
  const affixSelectorPrewarmed = getAffixSelectorPrewarmedRef();
  const stopPrewarmWatch = watchEffectOnce(() => {
    if (isAffixPaneMounted.value) return true;
    if (toValue(pageRole) === 'normal' && affixSelectorPrewarmed.value) {
      isAffixPaneMounted.value = true;
      return true;
    }
    return false;
  });

  const removeCloseAffixModalListener = listenPoeEvent('poexd-close-affix-modal', () => {
    if (!toValue(affixDemoMode)) closeModal();
  });

  const removeOpenAffixModalListener = listenPoeEvent('poexd-open-affix-modal', (detail) => {
    if (toValue(affixDemoMode)) return;
    openAffixModal(detail.groupIndex);
  });

  // 類別選擇窗由 FilterPane 自己監聽；它還沒掛載時先掛載，再把事件補送給它
  const removeSelectTypeModalListener = listenPoeEvent('poexd-trigger-select-type-modal', () => {
    if (toValue(affixDemoMode) || isAffixPaneMounted.value) return;
    isAffixPaneMounted.value = true;
    void nextTick(() => dispatchPoeEvent('poexd-trigger-select-type-modal'));
  });

  const handleGlobalKeyDown = (e: KeyboardEvent) => {
    if (
      !toValue(affixDemoMode) &&
      e.key === 'Escape' &&
      isModalOpen.value &&
      !toValue(isSharedDialogOpen) &&
      !isTypeDialogOpen.value
    ) {
      closeModal();
    }
  };

  watch(isModalOpen, (newVal) => {
    if (typeof window === 'undefined') return;
    if (newVal) {
      window.addEventListener('keydown', handleGlobalKeyDown);
    } else {
      window.removeEventListener('keydown', handleGlobalKeyDown);
    }
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('mouseup', clearOverlayMousedown);
  }

  // 記錄與還原原始 PoE 網站的卷軸位置，避免彈窗關閉後卷軸跳回頂部
  let savedHostScrollPosition: { x: number; y: number } | null = null;

  const getHostScrollPosition = () => {
    if (typeof window === 'undefined') return { x: 0, y: 0 };
    return {
      x:
        window.scrollX ??
        window.pageXOffset ??
        document.documentElement?.scrollLeft ??
        document.body?.scrollLeft ??
        0,
      y:
        window.scrollY ??
        window.pageYOffset ??
        document.documentElement?.scrollTop ??
        document.body?.scrollTop ??
        0,
    };
  };

  let scrollRestoreTimers: Array<ReturnType<typeof setTimeout>> = [];
  let scrollRestoreRafId: number | null = null;
  const clearScrollRestoreTimers = () => {
    if (scrollRestoreRafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(scrollRestoreRafId);
    }
    scrollRestoreRafId = null;
    scrollRestoreTimers.forEach((timer) => clearTimeout(timer));
    scrollRestoreTimers = [];
  };

  const restoreHostScrollPosition = (pos: { x: number; y: number }) => {
    if (typeof window === 'undefined') return;
    clearScrollRestoreTimers();

    const apply = () => {
      window.scrollTo({
        left: pos.x,
        top: pos.y,
        behavior: 'instant' as ScrollBehavior,
      });
      if (document.documentElement) {
        document.documentElement.scrollLeft = pos.x;
        document.documentElement.scrollTop = pos.y;
      }
      if (document.body) {
        document.body.scrollLeft = pos.x;
        document.body.scrollTop = pos.y;
      }
    };

    apply();
    if (typeof requestAnimationFrame !== 'undefined') {
      scrollRestoreRafId = requestAnimationFrame(() => {
        scrollRestoreRafId = null;
        apply();
      });
    }
    scrollRestoreTimers.push(setTimeout(apply, 0));
    scrollRestoreTimers.push(setTimeout(apply, 50));
    scrollRestoreTimers.push(setTimeout(apply, 150));
  };

  // 統一收斂全域 Modal active 狀態 (Affix Dialog, Shared Dialog, Type Dialog)
  const isAnyModalActive = computed(
    () => isModalOpen.value || toValue(isSharedDialogOpen) || isTypeDialogOpen.value,
  );

  watch(isAnyModalActive, (newVal, oldVal) => {
    if (newVal !== oldVal) {
      dispatchPoeEvent('poexd-modal-active-changed', newVal);

      if (newVal) {
        if (!savedHostScrollPosition) {
          savedHostScrollPosition = getHostScrollPosition();
        }
      } else if (savedHostScrollPosition) {
        const target = savedHostScrollPosition;
        savedHostScrollPosition = null;
        restoreHostScrollPosition(target);
      }
    }
  });

  if (getCurrentScope()) {
    onScopeDispose(() => {
      stopPrewarmWatch();
      clearScrollRestoreTimers();
      if (typeof document !== 'undefined') {
        document.removeEventListener('mouseup', clearOverlayMousedown);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', handleGlobalKeyDown);
      }
      removeCloseAffixModalListener();
      removeOpenAffixModalListener();
      removeSelectTypeModalListener();
    });
  }

  return {
    isModalOpen: readonly(isModalOpen),
    targetGroupIndex: readonly(targetGroupIndex),
    isAffixPaneMounted: readonly(isAffixPaneMounted),
    isTypeDialogOpen: readonly(isTypeDialogOpen),
    openAffixModal,
    closeModal,
    setAffixDialogOpen,
    handleOverlayMousedown,
    handleOverlayMouseup,
    handleTypeDialogOpenChange,
  };
}

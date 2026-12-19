import {
  getCurrentScope,
  nextTick,
  onScopeDispose,
  readonly,
  shallowRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
} from 'vue';
import { extensionMessaging } from '@/utils/extension-protocol';
import type { TradePageRole } from '@/utils/live-search-contract';

export interface UseLiveSearchArrivalFeedbackOptions {
  pageRole: MaybeRefOrGetter<TradePageRole>;
  initialArrivalSignal?: boolean;
}

const ARRIVAL_FEEDBACK_DURATION_MS = 1200;

/**
 * 線上搜尋主控台的 Viewport Arrival 光框反饋：監聽背景送入連線的抵達訊號並顯示瞬時脈衝。
 */
export function useLiveSearchArrivalFeedback({
  pageRole,
  initialArrivalSignal = false,
}: UseLiveSearchArrivalFeedbackOptions) {
  const isArrivalActive = shallowRef(false);
  let arrivalTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  let initialSignalConsumed = false;

  const clearTimer = () => {
    if (arrivalTimer !== null) {
      clearTimeout(arrivalTimer);
      arrivalTimer = null;
    }
  };

  const triggerArrivalFeedback = () => {
    if (disposed || toValue(pageRole) !== 'live-search-primary') return;
    clearTimer();
    isArrivalActive.value = false;
    void nextTick(() => {
      if (disposed || toValue(pageRole) !== 'live-search-primary') return;
      isArrivalActive.value = true;
      arrivalTimer = setTimeout(() => {
        isArrivalActive.value = false;
        arrivalTimer = null;
      }, ARRIVAL_FEEDBACK_DURATION_MS);
    });
  };

  watch(
    () => toValue(pageRole),
    (role, _prev, onCleanup) => {
      if (role !== 'live-search-primary') {
        clearTimer();
        isArrivalActive.value = false;
        return;
      }

      if (initialArrivalSignal && !initialSignalConsumed) {
        initialSignalConsumed = true;
        triggerArrivalFeedback();
      }

      let unregArrivalMessage: (() => void) | null = null;
      try {
        unregArrivalMessage = extensionMessaging.onMessage('liveSearch:notifyArrival', () => {
          triggerArrivalFeedback();
        });
      } catch {
        // Safe fallback in test or restricted environments
      }

      onCleanup(() => {
        clearTimer();
        isArrivalActive.value = false;
        unregArrivalMessage?.();
        unregArrivalMessage = null;
      });
    },
    { immediate: true },
  );

  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true;
      clearTimer();
      isArrivalActive.value = false;
    });
  }

  return {
    isArrivalActive: readonly(isArrivalActive),
    triggerArrivalFeedback,
  };
}

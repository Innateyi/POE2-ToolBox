import { readonly, shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue';
import type {
  LiveSearchDesktopNotifier,
  LiveSearchDesktopNotifyOutcome,
} from '@/entrypoints/content/logic/live-search-desktop-notifier';
import { t, type I18nKey } from '@/utils/i18n';

const DESKTOP_NOTIFY_FAILURE_KEYS = {
  unsupported: 'liveSearch.desktopNotify.unsupported',
  denied: 'liveSearch.desktopNotify.denied',
  default: 'liveSearch.desktopNotify.permissionNeeded',
  error: 'liveSearch.desktopNotify.error',
} as const satisfies Record<
  Exclude<LiveSearchDesktopNotifyOutcome, { ok: true }>['reason'],
  I18nKey
>;

export interface UseDesktopNotificationSettingsOptions {
  desktopNotifier: MaybeRefOrGetter<LiveSearchDesktopNotifier | null | undefined>;
  onEnabledChange: (enabled: boolean) => Promise<void>;
  onPermissionRejected?: () => void;
}

/**
 * 管理線上搜尋主控台的桌面通知權限提示、開關授權流程與測試推播。
 */
export function useDesktopNotificationSettings(options: UseDesktopNotificationSettingsOptions) {
  const desktopNotifyFeedbackMessage = shallowRef('');

  function refreshDesktopPermissionHint() {
    const notifier = toValue(options.desktopNotifier);
    if (!notifier) return;
    const perm = notifier.getPermission();
    if (perm === 'denied') {
      desktopNotifyFeedbackMessage.value = t('liveSearch.desktopNotify.denied');
    } else if (perm === 'unsupported') {
      desktopNotifyFeedbackMessage.value = t('liveSearch.desktopNotify.unsupported');
    } else if (
      desktopNotifyFeedbackMessage.value === t('liveSearch.desktopNotify.denied') ||
      desktopNotifyFeedbackMessage.value === t('liveSearch.desktopNotify.unsupported')
    ) {
      desktopNotifyFeedbackMessage.value = '';
    }
  }

  watch(
    () => toValue(options.desktopNotifier),
    () => {
      refreshDesktopPermissionHint();
    },
    { immediate: true },
  );

  async function updateDesktopNotificationEnabled(val: unknown) {
    if (typeof val !== 'boolean') return;
    desktopNotifyFeedbackMessage.value = '';
    if (!val) {
      await options.onEnabledChange(false);
      return;
    }

    const notifier = toValue(options.desktopNotifier);
    if (notifier) {
      let permission = notifier.getPermission();
      if (permission === 'default') {
        permission = await notifier.requestPermission();
      }
      if (permission !== 'granted') {
        options.onPermissionRejected?.();
        desktopNotifyFeedbackMessage.value = t(DESKTOP_NOTIFY_FAILURE_KEYS[permission]);
        return;
      }
    }

    await options.onEnabledChange(true);
  }

  async function testDesktopNotification() {
    const notifier = toValue(options.desktopNotifier);
    if (!notifier) return;
    desktopNotifyFeedbackMessage.value = '';
    if (notifier.getPermission() === 'default') {
      await notifier.requestPermission();
    }
    const outcome = notifier.test();
    if (outcome.ok) return;
    desktopNotifyFeedbackMessage.value = t(DESKTOP_NOTIFY_FAILURE_KEYS[outcome.reason]);
  }

  return {
    desktopNotifyFeedbackMessage: readonly(desktopNotifyFeedbackMessage),
    updateDesktopNotificationEnabled,
    testDesktopNotification,
  };
}

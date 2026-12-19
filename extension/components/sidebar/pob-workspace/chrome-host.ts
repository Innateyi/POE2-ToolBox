import { dispatchPoeEvent } from '@/utils/event-contracts';
import { enqueueLiveSearchConnections, extensionMessaging } from '@/utils/extension-protocol';
import { t } from '@/utils/i18n';
import { initialPageLoadSignal } from '@/utils/initial-page-load-signal';
import type { PobWorkspaceHost } from './host';

const TOAST_DURATION_MS = 4000;

/** 正式環境 adapter：瀏覽器 window、官方 Trade 頁面與擴充 messaging。 */
export function createChromePobWorkspaceHost(): PobWorkspaceHost {
  return {
    navigation: {
      navigate(url, target) {
        if (target === 'current') window.location.href = url;
        else window.open(url, '_blank', 'noopener,noreferrer');
      },
      readLocation: () => ({
        url: window.location.href,
        origin: window.location.origin,
        pathname: window.location.pathname,
      }),
    },
    feedback: {
      confirm: async (message, title) =>
        Boolean(await (window as any).poexdConfirm?.(message, title)),
      toast(message, tone = 'default') {
        dispatchPoeEvent('poexd-toast', { message, tone, durationMs: TOAST_DURATION_MS });
      },
    },
    sources: {
      enqueueLiveSearch: (request) =>
        enqueueLiveSearchConnections(request, {
          timeoutMessage: t('pobBuild.toast.consoleFailed'),
        }),
      fetchShareCode: (url) => extensionMessaging.sendMessage('pobShare:fetchCode', { url }),
      openSharePermissionPage: () => extensionMessaging.sendMessage('pobShare:openPermissionPage'),
      waitForInitialPageLoad: () => initialPageLoadSignal.wait(),
    },
  };
}

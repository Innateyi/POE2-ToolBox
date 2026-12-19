import type {
  LiveSearchEnqueueRequest,
  LiveSearchEnqueueResponse,
} from '@/utils/live-search-contract';
import type { PobShareFetchOutcome } from '@/utils/pob-share-fetch';
import type { PobNavigationTarget, PobPageLocation, PobToastTone, PobWorkspaceHost } from './host';

export interface FakePobWorkspaceHost extends PobWorkspaceHost {
  /** 測試可讀寫的內部狀態與呼叫紀錄。 */
  readonly state: {
    location: PobPageLocation;
    confirmAnswer: boolean;
    enqueueResponse: LiveSearchEnqueueResponse | Error;
    shareCode: PobShareFetchOutcome | Error;
    permissionPageOpened: boolean | Error;
    navigations: Array<{ url: string; target: PobNavigationTarget }>;
    confirms: Array<{ message: string; title: string }>;
    toasts: Array<{ message: string; tone: PobToastTone }>;
    enqueues: LiveSearchEnqueueRequest[];
    shareFetches: string[];
    permissionPageRequests: number;
    initialPageLoadWaits: number;
  };
}

/** 依網址拆出 origin 與 pathname，方便測試只寫一個網址。 */
export const pobPageLocation = (url: string): PobPageLocation => {
  const parsed = new URL(url);
  return { url, origin: parsed.origin, pathname: parsed.pathname };
};

/** In-memory fake adapter：PoB Workspace 測試用，不碰 window / DOM / Chrome。 */
export function createFakePobWorkspaceHost(
  overrides: Partial<FakePobWorkspaceHost['state']> = {},
): FakePobWorkspaceHost {
  const state: FakePobWorkspaceHost['state'] = {
    location: pobPageLocation('https://www.pathofexile.com/trade/search/Standard'),
    confirmAnswer: true,
    enqueueResponse: { success: true, addedCount: 1 } as LiveSearchEnqueueResponse,
    shareCode: { ok: false, error: 'network' },
    permissionPageOpened: true,
    navigations: [],
    confirms: [],
    toasts: [],
    enqueues: [],
    shareFetches: [],
    permissionPageRequests: 0,
    initialPageLoadWaits: 0,
    ...overrides,
  };

  return {
    state,
    navigation: {
      navigate: (url, target) => {
        state.navigations.push({ url, target });
      },
      readLocation: () => ({ ...state.location }),
    },
    feedback: {
      confirm: async (message, title) => {
        state.confirms.push({ message, title });
        return state.confirmAnswer;
      },
      toast: (message, tone = 'default') => {
        state.toasts.push({ message, tone });
      },
    },
    sources: {
      enqueueLiveSearch: async (request) => {
        state.enqueues.push(request);
        if (state.enqueueResponse instanceof Error) throw state.enqueueResponse;
        return state.enqueueResponse;
      },
      fetchShareCode: async (url) => {
        state.shareFetches.push(url);
        if (state.shareCode instanceof Error) throw state.shareCode;
        return state.shareCode;
      },
      openSharePermissionPage: async () => {
        state.permissionPageRequests++;
        if (state.permissionPageOpened instanceof Error) throw state.permissionPageOpened;
        return state.permissionPageOpened;
      },
      waitForInitialPageLoad: async () => {
        state.initialPageLoadWaits++;
      },
    },
  };
}

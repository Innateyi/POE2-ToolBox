import { inject, provide, type InjectionKey, type Ref } from 'vue';
import type {
  LiveSearchSourceGroup,
  LiveSearchSourceItem,
} from '@/entrypoints/content/logic/live-search-sources';
import type { TradeSearchPreviewData } from '../composables/useTradeSearchPreview';

/** 下拉選單觸發鈕的內部事件處理封裝（由 useLiveSearchMenuState 提供，避免 DOM workaround 跨層洩漏） */
export interface LiveSearchMenuTriggerBindings {
  readonly onPointerdownCapture: (event: PointerEvent | MouseEvent) => void;
  readonly onClickCapture: (event: MouseEvent) => void;
  readonly onClick: (event: MouseEvent) => void;
}

/** 線上搜尋主控台分組與連線列（LiveSearchGroupSection / LiveSearchSourceRow）共用的精簡唯讀注入契約 */
export interface LiveSearchConnectionsContext {
  readonly isBatchRunning: Readonly<Ref<boolean>>;
  readonly tooltipSide: Readonly<Ref<'left' | 'right'>>;
  readonly boundaryAnchor: Readonly<Ref<HTMLElement | null>>;
  readonly activeEntityKey: Readonly<Ref<string | null>>;
  readonly activePreviewData: Readonly<Ref<TradeSearchPreviewData | null>>;
  readonly activeGroupMenuId: Readonly<Ref<string | null>>;
  readonly activeItemMenuId: Readonly<Ref<string | null>>;
  readonly isGroupCollapsed: (groupId: string) => boolean;
  readonly toggleGroupCollapse: (groupId: string) => void;
  readonly openAddConnection: () => void;
  readonly batchEnableGroup: (groupId: string) => void;
  readonly batchStopGroup: (groupId: string) => void;
  readonly clearPreviousConnections: () => void;
  readonly clearStoppedSessionConnections: () => void;
  readonly setGroupMenuOpen: (groupId: string, open: boolean) => void;
  readonly getGroupMenuTriggerBindings: (groupId: string) => LiveSearchMenuTriggerBindings;
  readonly setItemMenuOpen: (itemId: string, open: boolean) => void;
  readonly getItemMenuTriggerBindings: (itemId: string) => LiveSearchMenuTriggerBindings;
  readonly isItemResultFilterable: (
    item: LiveSearchSourceItem,
    group: LiveSearchSourceGroup,
  ) => boolean;
  readonly isItemResultFilterTarget: (item: LiveSearchSourceItem) => boolean;
  readonly getItemResultCount: (item: LiveSearchSourceItem) => number;
  readonly startConnectionDrag: (
    item: LiveSearchSourceItem,
    groupId: string,
    event: DragEvent,
  ) => void;
  readonly endConnectionDrag: () => void;
  readonly setPreviewOpen: (item: LiveSearchSourceItem, open: boolean) => void;
  readonly toggleResultFilter: (item: LiveSearchSourceItem, group: LiveSearchSourceGroup) => void;
  readonly enableSource: (sourceId: string) => void;
  readonly stopSource: (item: LiveSearchSourceItem) => void;
  readonly retrySource: (item: LiveSearchSourceItem) => void;
  readonly openSourceNewTab: (item: LiveSearchSourceItem) => void;
  readonly toggleMuteSource: (item: LiveSearchSourceItem) => void;
  readonly removeSource: (item: LiveSearchSourceItem, groupId: string) => void;
}

export const LIVE_SEARCH_CONNECTIONS_CONTEXT_KEY: InjectionKey<LiveSearchConnectionsContext> =
  Symbol('poexd-live-search-connections');

export function provideLiveSearchConnectionsContext(
  context: LiveSearchConnectionsContext,
): LiveSearchConnectionsContext {
  provide(LIVE_SEARCH_CONNECTIONS_CONTEXT_KEY, context);
  return context;
}

export function useLiveSearchConnectionsContext(): LiveSearchConnectionsContext {
  const context = inject(LIVE_SEARCH_CONNECTIONS_CONTEXT_KEY);
  if (!context) {
    throw new Error(
      'useLiveSearchConnectionsContext requires a LiveSearchPrimaryPane connections provider',
    );
  }
  return context;
}

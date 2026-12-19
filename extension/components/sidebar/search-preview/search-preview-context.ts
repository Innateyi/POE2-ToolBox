import { inject, provide, type InjectionKey, type Ref } from 'vue';
import type { OverlayTarget } from '@/utils/criteria-overlay';
import type { StatFilterBound, StatGroupType } from '@/utils/trade-query-tuning';
import type { TradeSearchPreviewData } from '../composables/useTradeSearchPreview';

/**
 * `TradeSearchPreviewPopover` 提供給 `TradeSearchPreviewContent` 的精簡唯讀上下文，
 * 消除 Popover 與 Content 之間 16 個 props 與 13 個 emits 的一對一轉傳。
 * 當 `TradeSearchPreviewContent` 獨立掛載（例如 `TradeSearchPreviewTooltip` 或單元測試）時，
 * 未提供此上下文則退回使用自身的 props／emits。
 */
export interface TradeSearchPreviewContext {
  readonly previewData: Readonly<Ref<TradeSearchPreviewData | null>>;
  readonly resetKey: Readonly<Ref<TradeSearchPreviewData | string | number | null | undefined>>;
  readonly canOverlay: Readonly<Ref<boolean>>;
  readonly canUndo: Readonly<Ref<boolean>>;
  readonly overlayBusy: Readonly<Ref<boolean>>;
  readonly overlayHint: Readonly<Ref<string>>;
  readonly sourceName: Readonly<Ref<string>>;
  readonly closable: Readonly<Ref<boolean>>;
  readonly canOpenSearch: Readonly<Ref<boolean>>;
  readonly canTune: Readonly<Ref<boolean>>;
  readonly isModified: Readonly<Ref<boolean>>;
  readonly canOverwrite: Readonly<Ref<boolean>>;
  readonly overwriteBusy: Readonly<Ref<boolean>>;
  readonly overwriteLabel: Readonly<Ref<string>>;
  readonly overwriteTitle: Readonly<Ref<string>>;
  readonly canTuneStatus: Readonly<Ref<boolean>>;
  readonly onClose: () => void;
  readonly onOverlay: (target: OverlayTarget) => void;
  readonly onUndo: () => void;
  readonly onOpenSearch: (mode: 'current' | 'new-tab') => void;
  readonly onSetStatus: (status: string) => void;
  readonly onSetStatGroupDisabled: (groupIndex: number, disabled: boolean) => void;
  readonly onSetStatGroupBound: (
    groupIndex: number,
    bound: 'min' | 'max',
    value: number | null,
  ) => void;
  readonly onSetStatGroupType: (groupIndex: number, type: StatGroupType) => void;
  readonly onSetStatFilterDisabled: (
    groupIndex: number,
    filterIndex: number,
    disabled: boolean,
  ) => void;
  readonly onSetStatFilterBound: (
    groupIndex: number,
    filterIndex: number,
    bound: StatFilterBound,
    value: number | null,
  ) => void;
  readonly onSetStatFilterDomain: (
    groupIndex: number,
    filterIndex: number,
    domain: string,
    allowed: readonly string[],
  ) => void;
  readonly onResetTune: () => void;
  readonly onOverwriteBookmark: () => void;
}

export const TRADE_SEARCH_PREVIEW_CONTEXT_KEY: InjectionKey<TradeSearchPreviewContext> = Symbol(
  'poexd-trade-search-preview',
);

export function provideTradeSearchPreviewContext(
  context: TradeSearchPreviewContext,
): TradeSearchPreviewContext {
  provide(TRADE_SEARCH_PREVIEW_CONTEXT_KEY, context);
  return context;
}

export function useOptionalTradeSearchPreviewContext(): TradeSearchPreviewContext | null {
  return inject(TRADE_SEARCH_PREVIEW_CONTEXT_KEY, null);
}

export function formatStatTitle(lines: readonly string[], statId?: string): string {
  const text = lines.join(' / ');
  return statId ? `${text}\n${statId}` : text;
}

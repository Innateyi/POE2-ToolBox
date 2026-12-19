import { inject, provide, type InjectionKey, type Ref } from 'vue';
import type { PinnedItemSnapshot } from '@/utils/pinned-items';
import type { NormalizedOverrideSummary } from '@/utils/poe2-item-normalizer';
import type { ConversionCurrency, CurrencyRateSnapshot } from '@/utils/price-comparison';
import type { BoardEntry } from '@/utils/result-board/board-entry';
import type { SellerSummary } from '@/utils/result-board/board-projection';
import type { CurrencyDisplay } from '@/utils/result-board/board-session';
import type { StashRegexResult } from '@/utils/result-board/stash-regex';
import type { StashCopyFeedback } from './stash-section';
import type { StashRegexOverrides } from './useBoardSelection';

/** 搜尋結果看板列元件（ResultBoardSellerRow / ResultBoardStashGroup / ResultBoardItemRow）共用的精簡唯讀注入契約 */
export interface ResultBoardContext {
  readonly rates: Readonly<Ref<CurrencyRateSnapshot | undefined>>;
  readonly conversionCurrency: Readonly<Ref<ConversionCurrency>>;
  readonly currencies: Readonly<Ref<Readonly<Record<string, CurrencyDisplay>>>>;
  readonly isExpanded: (id: string) => boolean;
  readonly overrideSummary?: (id: string) => NormalizedOverrideSummary | undefined;
  readonly cardSnapshot: (id: string) => PinnedItemSnapshot | undefined;
  readonly stashRegexForEntries: (
    entries: readonly BoardEntry[],
    overrides?: StashRegexOverrides,
  ) => StashRegexResult;
  readonly stashCopy: StashCopyFeedback;
  readonly hideSeller: (account: string) => void;
  readonly travelSeller: (seller: SellerSummary) => Promise<void> | void;
  readonly travelEntries: (entries: readonly BoardEntry[]) => Promise<void> | void;
  readonly togglePicked: (entry: BoardEntry) => void;
  readonly toggleGroupPicked: (entries: readonly BoardEntry[]) => void;
  readonly toggleExpanded: (id: string) => void;
  readonly locate: (id: string) => void;
  readonly travel: (id: string) => Promise<void> | void;
  readonly pin: (id: string) => void;
  readonly focusSeller: (account: string) => void;
  readonly openSimilar: (id: string, anchor: Element) => void;
}

export const RESULT_BOARD_CONTEXT_KEY: InjectionKey<ResultBoardContext> =
  Symbol('poexd-result-board');

export function provideResultBoardContext(context: ResultBoardContext): ResultBoardContext {
  provide(RESULT_BOARD_CONTEXT_KEY, context);
  return context;
}

export function useResultBoardContext(): ResultBoardContext {
  const context = inject(RESULT_BOARD_CONTEXT_KEY);
  if (!context) {
    throw new Error('useResultBoardContext requires a ResultBoardPane provider');
  }
  return context;
}

/**
 * 雙欄右欄 `.results` 中間包裝容器追蹤器：
 * - 不論官方將 `.results` 直接掛在 `#trade` 下（`poe-next`），或包在任意未知包裝層內，
 *   都只沿 `resultsEl.parentElement` 往 `#trade` 標記 `data-poexd-results-host="true"`，
 *   讓 CSS 以 O(1) 屬性選擇器套用 `display: contents`，無需寫死包裝 id 也不用 CSS `:has()`。
 * - 只對 `#trade` 底下非官方固定區塊的少數直屬子元素掛淺層 `MutationObserver({ childList: true })`
 *   （`poe-next` 上為 0 個），以攔截延遲掛載的 `.results`，完全不碰結果列內部節點。
 */
import { setAttrIfChanged } from '@/utils/safe-dom';
import { OFFICIAL_TRADE_NAV_CLASS_SELECTOR } from '@/utils/trade-navigation-selectors';
import {
  TWO_COLUMN_RESULTS_HOST_ATTR,
  TWO_COLUMN_TOP_BTN_CLASS,
} from '@/utils/two-column-dom-contract';

const NON_WRAPPER_TRADE_CHILD_SELECTOR = `${OFFICIAL_TRADE_NAV_CLASS_SELECTOR}, .top, .results, .clear, audio, .loader, .top-btn, .${TWO_COLUMN_TOP_BTN_CLASS}`;

export interface TwoColumnResultsHostTracker {
  syncHostWrappers(tradeEl: Element | null, resultsEl: Element | null): void;
  observeWrapperCandidates(tradeEl: Element): void;
  clearHostMarks(): void;
  disconnect(): void;
}

export function createTwoColumnResultsHostTracker(
  onWrapperMutation: () => void,
): TwoColumnResultsHostTracker {
  const markedWrappers = new Set<Element>();
  const wrapperObservers = new Map<Element, MutationObserver>();

  const clearHostMarks = () => {
    for (const el of markedWrappers) {
      el.removeAttribute(TWO_COLUMN_RESULTS_HOST_ATTR);
    }
    markedWrappers.clear();
  };

  const syncHostWrappers = (tradeEl: Element | null, resultsEl: Element | null) => {
    const nextWrappers = new Set<Element>();
    if (tradeEl && resultsEl) {
      let current = resultsEl.parentElement;
      while (current && current !== tradeEl) {
        nextWrappers.add(current);
        current = current.parentElement;
      }
      // resultsEl 不在 tradeEl 底下時不誤標任何外部祖先
      if (current !== tradeEl) {
        nextWrappers.clear();
      }
    }

    for (const prev of Array.from(markedWrappers)) {
      if (!nextWrappers.has(prev)) {
        prev.removeAttribute(TWO_COLUMN_RESULTS_HOST_ATTR);
        markedWrappers.delete(prev);
      }
    }
    for (const el of nextWrappers) {
      setAttrIfChanged(el, TWO_COLUMN_RESULTS_HOST_ATTR, 'true');
      markedWrappers.add(el);
    }
  };

  const observeWrapperCandidates = (tradeEl: Element) => {
    if (typeof MutationObserver === 'undefined') return;
    const candidates = new Set<Element>();
    for (const child of Array.from(tradeEl.children)) {
      if (!child.matches(NON_WRAPPER_TRADE_CHILD_SELECTOR)) {
        candidates.add(child);
      }
    }

    for (const [el, observer] of Array.from(wrapperObservers.entries())) {
      if (!candidates.has(el) || !el.isConnected) {
        observer.disconnect();
        wrapperObservers.delete(el);
      }
    }

    for (const el of candidates) {
      if (wrapperObservers.has(el)) continue;
      const observer = new MutationObserver(() => {
        onWrapperMutation();
      });
      observer.observe(el, { childList: true });
      wrapperObservers.set(el, observer);
    }
  };

  const disconnect = () => {
    for (const observer of wrapperObservers.values()) {
      observer.disconnect();
    }
    wrapperObservers.clear();
    clearHostMarks();
  };

  return {
    syncHostWrappers,
    observeWrapperCandidates,
    clearHostMarks,
    disconnect,
  };
}

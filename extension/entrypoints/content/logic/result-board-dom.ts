/**
 * 搜尋結果看板的官方頁面 DOM 操作（`ResultBoardRuntime` 內部實作檔）：
 * 負責樣式注入、結果數旁快速篩選按鈕（二次篩選／賣家數量）、官方結果列定位高亮、`.gone` 觀察與純 CSS 官方過濾橫條。
 */
import { dispatchPoeEvent } from '@/utils/event-contracts';
import { isValidPoeCdnImageUrl } from '@/utils/poe-cdn-url';
import type { CurrencyDisplay } from '@/utils/result-board/board-session';
import { readOfficialRowCurrency } from '@/utils/trade-results-root';

import {
  QUICK_FILTERS_STYLES,
  ResultBoardQuickFiltersController,
  type QuickFilterButtonStatus,
  type QuickFilterClickKind,
  type QuickFilterKind,
} from './result-board-quick-filters';
import type {
  OfficialFilterBannerLoadAction,
  OfficialFilterSync,
} from '@/utils/result-board/board-load-preset';
import { ResultBoardSyncBannerController, SYNC_BANNER_STYLES } from './result-board-sync-banner';

export type {
  OfficialFilterBannerLoadAction,
  OfficialFilterSync,
  QuickFilterButtonStatus,
  QuickFilterClickKind,
  QuickFilterKind,
};

const LOCATE_HIGHLIGHT_MS = 2_000;
const LOCATE_MAX_CONVERGE_FRAMES = 5;
const LOCATE_STABLE_FRAMES_REQUIRED = 2;
const LOCATE_CENTER_TOLERANCE_PX = 2;
const LOCATE_USER_CANCEL_EVENTS = ['wheel', 'pointerdown', 'touchstart', 'keydown'] as const;
const STYLE_ID = 'poexd-result-board-style';
const LOCATE_CLASS = 'poexd-board-locate';
const SYNC_HIDDEN_CLASS = 'poexd-board-sync-hidden';
export const ROW_SELECTOR = '.resultset .row[data-id]';
const GONE_ROW_SELECTOR = '.row[data-id].gone';
/**
 * 官方結果列上可納入看板搜尋的文字節點（品名、基底、詞綴、階級，排除按鈕與 UI 雜訊）。
 * 品名與基底在三種版型都位於 `.item-popup__header-line`（2026-11-24 實機確認，已無 `.itemHeader`）。
 */
const ENTRY_SEARCH_TEXT_SELECTOR =
  '.item-popup__header-line, .s.lc, [data-field^="stat."], .lc.l.pr, .lc.l.su';

// 顏色一律用 oklch()（主題契約不允許原始 hex 色碼）
const STYLE_CONTENT = `
  ${QUICK_FILTERS_STYLES}
  .resultset .row.${LOCATE_CLASS} {
    outline: 2px solid oklch(0.858 0.068 82.8);
    outline-offset: -2px;
    transition: outline-color 0.3s;
  }
  .resultset .row.${SYNC_HIDDEN_CLASS} {
    display: none !important;
  }
  ${SYNC_BANNER_STYLES}
`;

export function findOfficialRow(id: string, doc: Document = document): HTMLElement | null {
  return doc.querySelector<HTMLElement>(`${ROW_SELECTOR}[data-id="${CSS.escape(id)}"]`);
}

export interface OfficialRowLocator {
  locate(id: string): boolean;
  clear(): void;
}

interface LocateScrollViewport {
  top: number;
  height: number;
  scrollTop: number;
  maxScrollTop: number;
  hasScrollMetrics: boolean;
}

function resolveLocateScrollViewport(row: HTMLElement, doc: Document): LocateScrollViewport {
  const win = doc.defaultView;
  const results = row.closest<HTMLElement>('.results');
  const overflowY = results ? win?.getComputedStyle?.(results)?.overflowY : '';
  const isContainerScroll =
    Boolean(results) && (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay');

  if (isContainerScroll && results) {
    const rect = results.getBoundingClientRect();
    const scrollHeight = results.scrollHeight;
    const clientHeight = results.clientHeight;
    return {
      top: rect.top,
      height: rect.height,
      scrollTop: results.scrollTop,
      maxScrollTop: Math.max(0, scrollHeight - clientHeight),
      hasScrollMetrics: scrollHeight > 0 && clientHeight > 0,
    };
  }

  const height = win?.innerHeight ?? 0;
  const scrollingEl = doc.scrollingElement ?? doc.documentElement;
  const scrollHeight = scrollingEl?.scrollHeight ?? 0;
  const clientHeight = height > 0 ? height : (scrollingEl?.clientHeight ?? 0);
  return {
    top: 0,
    height,
    scrollTop: win?.scrollY ?? scrollingEl?.scrollTop ?? 0,
    maxScrollTop: Math.max(0, scrollHeight - clientHeight),
    hasScrollMetrics: scrollHeight > 0 && clientHeight > 0,
  };
}

/**
 * 共用的官方結果列捲動與短暫高亮定位器（供結果看板與找相似 Pareto 圖共用）。
 *
 * 官方結果列啟用 `content-visibility: auto` 與 `contain-intrinsic-block-size` 離屏虛擬化；
 * 若用 `behavior: 'smooth'` 跨越多筆未渲染列，沿途卡片排版後高度改變會讓平滑捲動偏離目標。
 * 改採 `behavior: 'instant'` 直接跳至目標區段，再於接下來數幀 rAF 確認目標與相鄰列實際排版後
 * 是否仍有位移並補做即時校準（使用者主動捲動或再次定位時立即中止）。
 */
export function createOfficialRowLocator(
  doc: Document,
  highlightClass: string,
  durationMs: number = LOCATE_HIGHLIGHT_MS,
): OfficialRowLocator {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let activeRafId: number | null = null;
  let cancelListenersCleanup: (() => void) | null = null;

  const cancelActiveConvergence = () => {
    const win = doc.defaultView;
    if (activeRafId !== null && typeof win?.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(activeRafId);
    }
    activeRafId = null;
    cancelListenersCleanup?.();
    cancelListenersCleanup = null;
  };

  const scrollRowInstant = (row: HTMLElement) => {
    dispatchPoeEvent('poexd-locate-result-row');
    row.scrollIntoView({ behavior: 'instant', block: 'center' });
  };

  const startConvergence = (row: HTMLElement) => {
    const win = doc.defaultView;
    if (typeof win?.requestAnimationFrame !== 'function') return;

    const onUserInteract = () => cancelActiveConvergence();
    for (const eventType of LOCATE_USER_CANCEL_EVENTS) {
      win.addEventListener(eventType, onUserInteract, { passive: true, capture: true });
    }
    cancelListenersCleanup = () => {
      for (const eventType of LOCATE_USER_CANCEL_EVENTS) {
        win.removeEventListener(eventType, onUserInteract, { capture: true });
      }
    };

    let frame = 0;
    let stableFrames = 0;

    const step = () => {
      activeRafId = null;
      if (!row.isConnected) {
        cancelActiveConvergence();
        return;
      }

      frame += 1;
      const viewport = resolveLocateScrollViewport(row, doc);
      const rowRect = row.getBoundingClientRect();
      if (!(viewport.height > 0) || !(rowRect.height > 0)) {
        cancelActiveConvergence();
        return;
      }

      const rowStyle = win.getComputedStyle?.(row);
      const scrollMarginTop = Number.parseFloat(rowStyle?.scrollMarginTop ?? '0') || 0;
      const scrollMarginBottom = Number.parseFloat(rowStyle?.scrollMarginBottom ?? '0') || 0;
      // CSSOM scrollIntoView({ block: 'center' }) 對齊的是含 scroll-margin 的目標框中心
      const targetCenter =
        rowRect.top + rowRect.height / 2 + (scrollMarginBottom - scrollMarginTop) / 2;
      const centerErr = targetCenter - (viewport.top + viewport.height / 2);
      const atTopBound =
        viewport.hasScrollMetrics &&
        centerErr < -LOCATE_CENTER_TOLERANCE_PX &&
        viewport.scrollTop <= 1;
      const atBottomBound =
        viewport.hasScrollMetrics &&
        centerErr > LOCATE_CENTER_TOLERANCE_PX &&
        viewport.scrollTop >= viewport.maxScrollTop - 1;
      const centered =
        Math.abs(centerErr) <= LOCATE_CENTER_TOLERANCE_PX || atTopBound || atBottomBound;

      if (centered) {
        stableFrames += 1;
        if (stableFrames >= LOCATE_STABLE_FRAMES_REQUIRED || frame >= LOCATE_MAX_CONVERGE_FRAMES) {
          cancelActiveConvergence();
          return;
        }
      } else {
        stableFrames = 0;
        scrollRowInstant(row);
        if (frame >= LOCATE_MAX_CONVERGE_FRAMES) {
          cancelActiveConvergence();
          return;
        }
      }

      activeRafId = win.requestAnimationFrame(step);
    };

    activeRafId = win.requestAnimationFrame(step);
  };

  return {
    locate(id) {
      cancelActiveConvergence();
      const row = findOfficialRow(id, doc);
      if (!row) return false;
      scrollRowInstant(row);
      startConvergence(row);
      row.classList.add(highlightClass);
      clearTimeout(timers.get(id));
      timers.set(
        id,
        setTimeout(() => {
          row.classList.remove(highlightClass);
          timers.delete(id);
        }, durationMs),
      );
      return true;
    },
    clear() {
      cancelActiveConvergence();
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
      doc.querySelectorAll(`.${highlightClass}`).forEach((element) => {
        element.classList.remove(highlightClass);
      });
    },
  };
}

/** 官方結果列上的通貨圖示與名稱；網址不是 PoE CDN 時不採用 */
export function readRowCurrency(row: Element): CurrencyDisplay | undefined {
  const raw = readOfficialRowCurrency(row);
  if (!raw?.icon || !isValidPoeCdnImageUrl(raw.icon)) return undefined;
  return { icon: raw.icon, ...(raw.name ? { name: raw.name.slice(0, 64) } : {}) };
}

export const isUsableButton = (button: HTMLElement | null | undefined): button is HTMLElement =>
  !!button && !button.hasAttribute('disabled') && !button.classList.contains('disabled');

export const findTravelButton = (row: Element | null): HTMLElement | null =>
  row?.querySelector<HTMLElement>('.direct-btn') ?? null;

/** 官方在連結過期時把按鈕標成 `expired disabled`（提示 "Item must be refreshed"） */
export const isExpiredButton = (button: HTMLElement | null): boolean =>
  !!button && button.classList.contains('expired');

export function findLoadMoreButton(doc: Document): HTMLElement | null {
  const button = doc.querySelector<HTMLElement>('.results .load-more-btn, .load-more-btn');
  if (!button || button.hasAttribute('disabled') || button.classList.contains('disabled')) {
    return null;
  }
  return button;
}

export interface ResultBoardDomDeps {
  doc: Document;
  isEnabled: () => boolean;
  markSold: (id: string) => void;
  onQuickFilterClick?: (kind: QuickFilterClickKind, anchor: HTMLButtonElement) => void;
}

export class ResultBoardDom {
  private readonly doc: Document;
  private readonly rowLocator: OfficialRowLocator;
  private readonly quickFilters: ResultBoardQuickFiltersController;
  private readonly syncBanner: ResultBoardSyncBannerController;
  private goneObserver: MutationObserver | undefined;
  private observedResultset: Element | null = null;
  private officialFilter: OfficialFilterSync | null = null;
  private officialFilterSuspended = false;

  constructor(private readonly deps: ResultBoardDomDeps) {
    this.doc = deps.doc;
    this.rowLocator = createOfficialRowLocator(this.doc, LOCATE_CLASS);
    this.quickFilters = new ResultBoardQuickFiltersController(this.doc, deps.onQuickFilterClick);
    this.syncBanner = new ResultBoardSyncBannerController(this.doc);
  }

  ensureStyle(): void {
    if (this.doc.getElementById(STYLE_ID)) return;
    const style = this.doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = STYLE_CONTENT;
    (this.doc.head ?? this.doc.documentElement).appendChild(style);
  }

  /** 捲到官方結果列並短暫高亮；找不到時回傳 false */
  locate(id: string): boolean {
    return this.rowLocator.locate(id);
  }

  /** 讀取官方結果列上的顯示文字（含市集漢化後的品名、基底、詞綴與階級）供看板搜尋 */
  readEntrySearchLines(id: string): readonly string[] {
    const row = findOfficialRow(id, this.doc);
    if (!row) return [];
    const seen = new Set<string>();
    const lines: string[] = [];
    for (const el of row.querySelectorAll(ENTRY_SEARCH_TEXT_SELECTOR)) {
      const text = el.textContent?.trim();
      if (!text || seen.has(text)) continue;
      seen.add(text);
      lines.push(text);
    }
    return lines;
  }

  /** 按下官方結果列上 PoeXD 的釘選按鈕；沒有按鈕時回傳 false */
  clickPin(id: string): boolean {
    const button = findOfficialRow(id, this.doc)?.querySelector<HTMLElement>('.poexd-pin-btn');
    if (!button) return false;
    button.click();
    return true;
  }

  /** 官方結果數列的快速篩選按鈕組（二次篩選／賣家數量）；結果列重繪後重新放回去並避開官方 layout-btn */
  ensureShortcut(): void {
    this.quickFilters.ensure();
  }

  /** 更新官方結果數列上兩個快速篩選按鈕的啟用狀態、展開屬性與徽章計數 */
  updateQuickFilterButtons(status: QuickFilterButtonStatus): void {
    this.quickFilters.updateStatus(status);
  }

  /** 取得目前掛載在官方結果數列上的對應按鈕，供浮動篩選面板定位 */
  getQuickFilterButton(kind: QuickFilterKind): HTMLButtonElement | null {
    return this.quickFilters.getButton(kind);
  }

  /** 同步暫時過濾左側官方結果列（純 CSS 隱藏未命中列＋頂部還原橫條） */
  syncOfficialFilter(filter: OfficialFilterSync | null): void {
    this.officialFilter = filter;
    if (!filter) {
      this.clearOfficialFilterDom();
      return;
    }
    if (this.officialFilterSuspended) return;
    this.ensureStyle();
    if (this.deps.isEnabled()) this.ensureGoneObserver();
    this.applyOfficialFilterDom(filter);
  }

  /** 找相似合成批次顯示期間暫停套用官方同步過濾並隱藏快速篩選按鈕，離開批次時恢復原狀態 */
  setOfficialFilterSuspended(suspended: boolean): void {
    if (suspended === this.officialFilterSuspended) return;
    this.officialFilterSuspended = suspended;
    this.quickFilters.setSuspended(suspended);
    if (suspended) {
      this.clearOfficialFilterDom();
    } else if (this.officialFilter) {
      this.ensureStyle();
      if (this.deps.isEnabled()) this.ensureGoneObserver();
      this.applyOfficialFilterDom(this.officialFilter);
    }
  }

  /** 只觀察 `.resultset` 的 `.row` 新增與 `class` 變更，同步官方「Item no longer available」(.gone) */
  ensureGoneObserver(): void {
    if (!this.deps.isEnabled()) return;
    const resultset = this.doc.querySelector('.resultset');
    if (!resultset) {
      this.disconnectGoneObserver();
      return;
    }
    if (resultset === this.observedResultset) return;
    this.disconnectGoneObserver();
    this.observedResultset = resultset;
    const Observer = this.doc.defaultView?.MutationObserver ?? globalThis.MutationObserver;
    if (typeof Observer === 'function') {
      this.goneObserver = new Observer((mutations) => this.handleResultsetMutations(mutations));
      this.goneObserver.observe(resultset, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class'],
      });
    }
    this.scanGoneRows(resultset);
  }

  disconnectGoneObserver(): void {
    this.goneObserver?.disconnect();
    this.goneObserver = undefined;
    this.observedResultset = null;
  }

  cleanup(): void {
    this.officialFilter = null;
    this.officialFilterSuspended = false;
    this.clearOfficialFilterDom();
    this.disconnectGoneObserver();
    this.rowLocator.clear();
    this.quickFilters.cleanup();
    this.doc.getElementById(STYLE_ID)?.remove();
  }

  private applyOfficialFilterDom(filter: OfficialFilterSync): void {
    const resultset = this.doc.querySelector('.resultset');
    if (resultset) {
      for (const row of resultset.querySelectorAll('.row[data-id]')) {
        const id = row.getAttribute('data-id');
        row.classList.toggle(SYNC_HIDDEN_CLASS, !id || !filter.matchedIds.has(id));
      }
    }
    this.syncBanner.upsert(filter);
  }

  private clearOfficialFilterDom(): void {
    this.doc.querySelectorAll(`.${SYNC_HIDDEN_CLASS}`).forEach((element) => {
      element.classList.remove(SYNC_HIDDEN_CLASS);
    });
    this.syncBanner.clear();
  }

  private markRowIfGone(el: Element): boolean {
    if (!el.classList.contains('row') || !el.classList.contains('gone')) return false;
    const id = el.getAttribute('data-id');
    if (id) this.deps.markSold(id);
    return true;
  }

  private handleResultsetMutations(mutations: readonly MutationRecord[]): void {
    let addedRow = false;
    for (const mutation of mutations) {
      if (mutation.type === 'attributes') {
        const target = mutation.target;
        if (target.nodeType === 1) this.markRowIfGone(target as Element);
        continue;
      }
      if (mutation.type === 'childList') {
        for (const node of mutation.addedNodes) {
          if (node.nodeType !== 1) continue;
          const el = node as Element;
          if (el.classList.contains('row')) addedRow = true;
          if (!this.markRowIfGone(el)) this.scanGoneRows(el);
        }
      }
    }
    if (addedRow && this.officialFilter && !this.officialFilterSuspended) {
      this.applyOfficialFilterDom(this.officialFilter);
    }
  }

  private scanGoneRows(root: Element): void {
    for (const row of root.querySelectorAll(GONE_ROW_SELECTOR)) {
      const id = row.getAttribute('data-id');
      if (id) this.deps.markSold(id);
    }
  }
}

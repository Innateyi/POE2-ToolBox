// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COMPACT_LABELS_ATTR,
  QUICK_FILTER_COMPACT_WIDTH_THRESHOLD_PX,
  QUICK_FILTERS_CLASS,
  QUICK_FILTERS_STYLES,
  ResultBoardQuickFiltersController,
} from '@/entrypoints/content/logic/result-board-quick-filters';
import { dispatchPoeEvent } from '@/utils/event-contracts';

function mountRowTotal(width: number): HTMLElement {
  document.body.innerHTML = `
    <div class="results">
      <div class="row row-total">
        <h3>顯示 100 筆結果 (10000+ 筆符合)</h3>
      </div>
    </div>
  `;
  const rowTotal = document.querySelector<HTMLElement>('.row.row-total')!;
  Object.defineProperty(rowTotal, 'clientWidth', {
    get: () => width,
    configurable: true,
  });
  return rowTotal;
}

describe('ResultBoardQuickFiltersController responsive compact icon mode', () => {
  const originalResizeObserver = globalThis.ResizeObserver;
  let controller: ResultBoardQuickFiltersController | null = null;

  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(() => {
    controller?.cleanup();
    controller = null;
    globalThis.ResizeObserver = originalResizeObserver;
    vi.restoreAllMocks();
  });

  it('switches to compact icon-only mode below width threshold and restores labels when wider', () => {
    let width = QUICK_FILTER_COMPACT_WIDTH_THRESHOLD_PX - 1;
    const rowTotal = mountRowTotal(width);
    Object.defineProperty(rowTotal, 'clientWidth', { get: () => width, configurable: true });

    controller = new ResultBoardQuickFiltersController(document);
    controller.ensure();

    const container = rowTotal.querySelector<HTMLElement>(`.${QUICK_FILTERS_CLASS}`)!;
    expect(container.getAttribute(COMPACT_LABELS_ATTR)).toBe('1');

    // 視窗放大至達門檻後恢復完整文字標籤
    width = QUICK_FILTER_COMPACT_WIDTH_THRESHOLD_PX;
    window.dispatchEvent(new Event('resize'));
    expect(container.hasAttribute(COMPACT_LABELS_ATTR)).toBe(false);

    // 側邊欄拉寬擠壓結果區時即時切回小圖示模式
    width = 760;
    dispatchPoeEvent('poexd-sidebar-width-preview', 420);
    expect(container.getAttribute(COMPACT_LABELS_ATTR)).toBe('1');

    // 收合側邊欄釋放寬度後恢復完整文字標籤
    width = 1150;
    dispatchPoeEvent('poexd-sidebar-collapsed-changed', true);
    expect(container.hasAttribute(COMPACT_LABELS_ATTR)).toBe(false);
  });

  it('reacts to ResizeObserver width changes (e.g. two-column splitter drag or collapse)', () => {
    const callbacks: ResizeObserverCallback[] = [];
    const disconnectSpy = vi.fn();
    const observeSpy = vi.fn();

    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb);
      }
      observe = observeSpy;
      unobserve = vi.fn();
      disconnect = disconnectSpy;
    }

    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    const rowTotal = mountRowTotal(1153);
    controller = new ResultBoardQuickFiltersController(document);
    controller.ensure();

    const container = rowTotal.querySelector<HTMLElement>(`.${QUICK_FILTERS_CLASS}`)!;
    expect(observeSpy).toHaveBeenCalledWith(rowTotal);
    expect(container.hasAttribute(COMPACT_LABELS_ATTR)).toBe(false);

    // 拖曳雙欄分隔線使結果區窄於門檻
    const triggerResize = (inlineSize: number) => {
      for (const cb of callbacks) {
        cb(
          [
            {
              target: rowTotal,
              borderBoxSize: [{ inlineSize, blockSize: 51 }],
              contentRect: { width: inlineSize, height: 51 },
            } as unknown as ResizeObserverEntry,
          ],
          {} as ResizeObserver,
        );
      }
    };

    triggerResize(730);
    expect(container.getAttribute(COMPACT_LABELS_ATTR)).toBe('1');

    // 收合雙欄篩選欄使結果區展開超過門檻
    triggerResize(1280);
    expect(container.hasAttribute(COMPACT_LABELS_ATTR)).toBe(false);

    controller.cleanup();
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
  });

  it('keeps accessible aria-label, title with threshold, and compact CSS rules for icons and badge', () => {
    const rowTotal = mountRowTotal(720);
    controller = new ResultBoardQuickFiltersController(document);
    controller.ensure();
    controller.updateStatus({
      openPanel: null,
      secondaryActiveCount: 3,
      sellerFilterActive: true,
      sellerThreshold: 4,
    });

    const secondaryBtn = rowTotal.querySelector<HTMLButtonElement>(
      '[data-board-official-filter-toggle]',
    )!;
    const sellerToggleBtn = rowTotal.querySelector<HTMLButtonElement>(
      '[data-board-official-seller-count-toggle]',
    )!;
    const sellerMenuBtn = rowTotal.querySelector<HTMLButtonElement>(
      '[data-board-official-seller-count-menu]',
    )!;

    expect(secondaryBtn.getAttribute('aria-label')).toBeTruthy();
    expect(secondaryBtn.getAttribute('title')).toBe(secondaryBtn.getAttribute('aria-label'));
    expect(secondaryBtn.querySelector('.poexd-board-filter-badge')?.textContent).toBe('3');

    expect(sellerToggleBtn.getAttribute('aria-label')).toContain('4');
    expect(sellerToggleBtn.getAttribute('title')).toContain('4');
    expect(sellerMenuBtn.getAttribute('aria-label')).toBeTruthy();

    // 確認 compact 樣式包含小圖示隱藏標籤、分割箭頭縮窄與角標間距定位、1024px 媒體查詢與減動偏好
    expect(QUICK_FILTERS_STYLES).toContain(
      `.${QUICK_FILTERS_CLASS}[${COMPACT_LABELS_ATTR}="1"] .poexd-board-filter-btn:not(.poexd-board-filter-menu-btn)`,
    );
    expect(QUICK_FILTERS_STYLES).toContain(
      `.${QUICK_FILTERS_CLASS}[${COMPACT_LABELS_ATTR}="1"] .poexd-board-filter-btn > [data-label]`,
    );
    expect(QUICK_FILTERS_STYLES).toContain('right: -2px;');
    expect(QUICK_FILTERS_STYLES).toContain('font-variant-numeric: tabular-nums;');
    expect(QUICK_FILTERS_STYLES).toContain('transform: rotate(180deg);');
    expect(QUICK_FILTERS_STYLES).toContain('@media (max-width: 1024px)');
    expect(QUICK_FILTERS_STYLES).toContain('@media (prefers-reduced-motion: reduce)');
    expect(secondaryBtn.querySelector('svg')?.getAttribute('width')).toBe('14');
    expect(sellerToggleBtn.querySelector('svg')?.getAttribute('width')).toBe('14');
    expect(sellerMenuBtn.querySelector('svg')?.getAttribute('width')).toBe('11');
  });

  it('ignores unmeasured zero-width row-total without prematurely forcing compact mode', () => {
    const rowTotal = mountRowTotal(0);
    controller = new ResultBoardQuickFiltersController(document);
    controller.ensure();

    const container = rowTotal.querySelector<HTMLElement>(`.${QUICK_FILTERS_CLASS}`)!;
    expect(container.hasAttribute(COMPACT_LABELS_ATTR)).toBe(false);
  });

  it('stops updating compact state after cleanup', () => {
    let width = 1150;
    const rowTotal = mountRowTotal(width);
    Object.defineProperty(rowTotal, 'clientWidth', { get: () => width, configurable: true });

    controller = new ResultBoardQuickFiltersController(document);
    controller.ensure();
    controller.cleanup();

    expect(rowTotal.querySelector(`.${QUICK_FILTERS_CLASS}`)).toBeNull();
    width = 600;
    expect(() => {
      window.dispatchEvent(new Event('resize'));
      dispatchPoeEvent('poexd-sidebar-width-preview', 420);
      dispatchPoeEvent('poexd-sidebar-collapsed-changed', false);
    }).not.toThrow();
  });
});

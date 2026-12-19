/**
 * 官方結果數列（`.row.row-total`）右側的快速篩選按鈕組（二次篩選／賣家數量分割鈕）：
 * - 避開官方 `.layout-btn` 並同步高度與頂距（雙欄模式下不快取 `top: 10px` 覆寫）。
 * - 比照左側 `.poexd-total-controls` 依 `.row.row-total` 實際寬度自動切換精簡純圖示按鈕，
 *   以 `ResizeObserver` 與視窗／側欄寬度事件即時響應雙欄分隔線拖曳、收合與視窗縮放。
 */
import { listenPoeEvent } from '@/utils/event-contracts';
import { t } from '@/utils/i18n';
import {
  createSvgIcon,
  setAttrIfChanged,
  setTextIfChanged,
  type SvgIconSpec,
} from '@/utils/safe-dom';
import { TWO_COLUMN_ATTR } from '@/utils/two-column-dom-contract';

export type QuickFilterKind = 'secondary' | 'seller-count';
export type QuickFilterClickKind = QuickFilterKind | 'seller-toggle';

export interface QuickFilterButtonStatus {
  openPanel: QuickFilterKind | null;
  secondaryActiveCount: number;
  /** 賣家數量篩選目前是否生效 */
  sellerFilterActive: boolean;
  /** 賣家開關顯示的門檻數值（最低 2） */
  sellerThreshold: number;
}

export const QUICK_FILTERS_CLASS = 'poexd-board-quick-filters';
export const COMPACT_LABELS_ATTR = 'data-poexd-compact-labels';
/**
 * 右側須同時容納官方 3 顆 `.layout-btn`（約 122px）與完整文字按鈕組（約 217–238px），
 * 低於 1020px 時置中的筆數標題會開始逼近右側按鈕，切換為精簡小圖示模式避免重疊。
 */
export const QUICK_FILTER_COMPACT_WIDTH_THRESHOLD_PX = 1020;

const SPLIT_BTN_CLASS = 'poexd-board-split-btn';
const FILTER_BTN_CLASS = 'poexd-board-filter-btn';
const FILTER_MENU_BTN_CLASS = 'poexd-board-filter-menu-btn';
const FILTER_BADGE_CLASS = 'poexd-board-filter-badge';
const SECONDARY_BTN_ATTR = 'data-board-official-filter-toggle';
const SELLER_COUNT_BTN_ATTR = 'data-board-official-seller-count-toggle';
const SELLER_COUNT_MENU_ATTR = 'data-board-official-seller-count-menu';
const NATIVE_LAYOUT_BTN_SELECTOR = '.layout-btn';
const NATIVE_LAYOUT_GAP_PX = 8;
const NATIVE_LAYOUT_PITCH_PX = 38;

const FILTER_ICON: SvgIconSpec = {
  attrs: {
    viewBox: '0 0 24 24',
    width: '14',
    height: '14',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.75',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  },
  paths: ['M3 6h18', 'M7 12h10', 'M10 18h4'],
};

const USERS_ICON: SvgIconSpec = {
  attrs: {
    viewBox: '0 0 24 24',
    width: '14',
    height: '14',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.75',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  },
  paths: [
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2',
    'M12.5 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z',
    'M22 21v-2a4 4 0 0 0-3-3.87',
    'M16 3.13a4 4 0 0 1 0 7.75',
  ],
};

const CHEVRON_DOWN_ICON: SvgIconSpec = {
  attrs: {
    viewBox: '0 0 24 24',
    width: '11',
    height: '11',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  },
  paths: ['m6 9 6 6 6-6'],
};

function buildCompactButtonRules(scopeSuffix: string): string {
  const root = `.row.row-total > .${QUICK_FILTERS_CLASS}${scopeSuffix}`;
  return `
  ${root} .${FILTER_BTN_CLASS}:not(.${FILTER_MENU_BTN_CLASS}) {
    width: var(--poexd-native-btn-size, 30px);
    padding: 0;
    gap: 0;
  }
  ${root} .${FILTER_BTN_CLASS}.${FILTER_MENU_BTN_CLASS} {
    width: 20px;
  }
  ${root} .${FILTER_BTN_CLASS} > [data-label] {
    display: none;
  }
  ${root} .${FILTER_BADGE_CLASS} {
    position: absolute;
    top: -4px;
    right: -2px;
    z-index: 2;
    min-width: 14px;
    height: 14px;
    padding: 0 2px;
    border: 1px solid oklch(0.14 0.005 250);
    font-size: 11px;
    font-weight: 600;
    pointer-events: none;
  }`;
}

// 顏色一律用 oklch()（主題契約不允許原始 hex 色碼）
export const QUICK_FILTERS_STYLES = `
  .row.row-total > .${QUICK_FILTERS_CLASS} {
    position: absolute;
    top: var(--poexd-native-btn-top, 0px);
    right: var(--poexd-board-shortcut-right, 8px);
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin: 0;
  }
  .row.row-total > .${QUICK_FILTERS_CLASS}[hidden] {
    display: none !important;
  }
  .row.row-total > .${QUICK_FILTERS_CLASS} .${SPLIT_BTN_CLASS} {
    display: inline-flex;
    align-items: stretch;
    margin: 0;
  }
  .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BTN_CLASS} {
    position: relative;
    box-sizing: border-box;
    height: var(--poexd-native-btn-size, 30px);
    padding: 0 10px;
    margin: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    border: 1px solid oklch(0.387 0 0);
    border-radius: 0;
    background: oklch(0.245 0.006 250 / 0.96);
    color: oklch(0.858 0.068 82.8);
    box-shadow: inset 0 1px 0 oklch(1 0 0 / 0.05);
    font-family: FontinSmallcaps, Verdana, Arial, Helvetica, sans-serif;
    font-size: 13px;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color 140ms cubic-bezier(0.22, 1, 0.36, 1),
      border-color 140ms cubic-bezier(0.22, 1, 0.36, 1),
      color 140ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BTN_CLASS}.${FILTER_MENU_BTN_CLASS} {
    width: 24px;
    padding: 0;
    margin-left: -1px;
  }
  .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BTN_CLASS}:hover {
    z-index: 1;
    background: oklch(0.295 0.006 250);
    border-color: oklch(0.52 0.04 76);
    color: oklch(0.95 0.025 82);
  }
  .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BTN_CLASS}:active {
    background: oklch(0.19 0.005 250);
  }
  .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BTN_CLASS}:focus-visible {
    z-index: 2;
    outline: 1px solid oklch(0.858 0.068 82.8);
    outline-offset: 1px;
  }
  .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BTN_CLASS}.poexd-active {
    background: oklch(0.32 0.035 76 / 0.96);
    border-color: oklch(0.68 0.08 80);
    color: oklch(0.97 0.025 82);
  }
  .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BTN_CLASS}.poexd-active:hover {
    background: oklch(0.37 0.04 76 / 0.98);
    border-color: oklch(0.76 0.085 80);
  }
  .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BTN_CLASS} > svg {
    flex-shrink: 0;
    color: oklch(0.76 0.02 78);
    pointer-events: none;
    transition: color 140ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BTN_CLASS}:hover > svg,
  .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BTN_CLASS}.poexd-active > svg,
  .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BTN_CLASS}[aria-expanded="true"] > svg {
    color: currentColor;
  }
  .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BTN_CLASS}.${FILTER_MENU_BTN_CLASS} > svg {
    opacity: 0.65;
    transition:
      transform 160ms cubic-bezier(0.22, 1, 0.36, 1),
      opacity 140ms cubic-bezier(0.22, 1, 0.36, 1),
      color 140ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BTN_CLASS}.${FILTER_MENU_BTN_CLASS}:hover > svg,
  .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BTN_CLASS}.${FILTER_MENU_BTN_CLASS}.poexd-active > svg,
  .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BTN_CLASS}.${FILTER_MENU_BTN_CLASS}[aria-expanded="true"] > svg {
    opacity: 1;
  }
  .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BTN_CLASS}.${FILTER_MENU_BTN_CLASS}[aria-expanded="true"] > svg {
    transform: rotate(180deg);
  }
  .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BADGE_CLASS} {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    border-radius: 0;
    background: oklch(0.858 0.068 82.8);
    color: oklch(0.14 0.005 250);
    font-family: Verdana, Arial, Helvetica, sans-serif;
    font-size: 11px;
    font-weight: 600;
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }${buildCompactButtonRules(`[${COMPACT_LABELS_ATTR}="1"]`)}
  @media (max-width: 1024px) {${buildCompactButtonRules('')}
  }
  @media (max-width: 639px) {
    .row.row-total:has(> .${QUICK_FILTERS_CLASS}) {
      padding-top: 38px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BTN_CLASS},
    .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BTN_CLASS} > svg,
    .row.row-total > .${QUICK_FILTERS_CLASS} .${FILTER_BTN_CLASS}.${FILTER_MENU_BTN_CLASS} > svg {
      transition: none;
    }
  }
`;

function applyCompactLabelState(container: HTMLElement, rowWidth: number): void {
  if (!Number.isFinite(rowWidth) || rowWidth <= 0) return;
  if (rowWidth < QUICK_FILTER_COMPACT_WIDTH_THRESHOLD_PX) {
    setAttrIfChanged(container, COMPACT_LABELS_ATTR, '1');
  } else if (container.hasAttribute(COMPACT_LABELS_ATTR)) {
    container.removeAttribute(COMPACT_LABELS_ATTR);
  }
}

/** 依官方 `.layout-btn` 尺寸與位置避開右排切換鈕；未排版或測試環境則依按鈕數推算右距 */
function syncShortcutLayout(container: HTMLElement, rowTotal: Element): boolean {
  const layoutButtons = Array.from(
    rowTotal.querySelectorAll<HTMLElement>(NATIVE_LAYOUT_BTN_SELECTOR),
  );
  const measuredButtons = layoutButtons.filter(
    (btn) => Number.isFinite(btn.offsetHeight) && btn.offsetHeight >= 16 && btn.offsetHeight <= 64,
  );
  const rowWidth = (rowTotal as HTMLElement).clientWidth;

  if (measuredButtons.length > 0 && Number.isFinite(rowWidth) && rowWidth > 0) {
    const first = measuredButtons[0];
    const minLeft = Math.min(...measuredButtons.map((btn) => btn.offsetLeft));
    const right = Math.max(NATIVE_LAYOUT_GAP_PX, rowWidth - minLeft + NATIVE_LAYOUT_GAP_PX);
    container.style.setProperty('--poexd-native-btn-size', `${first.offsetHeight}px`);
    container.style.setProperty('--poexd-board-shortcut-right', `${right}px`);
    // 雙欄模式由樣式表覆寫 `.layout-btn` 為 `top: 10px !important`，不得將雙欄偏移寫入 inline style 當作單欄基準
    const isTwoColumnActive =
      container.ownerDocument?.documentElement?.getAttribute(TWO_COLUMN_ATTR) === 'active';
    if (!isTwoColumnActive) {
      const top = Number.isFinite(first.offsetTop) ? first.offsetTop : 0;
      container.style.setProperty('--poexd-native-btn-top', `${top}px`);
    }
    return true;
  }
  const fallbackRight =
    layoutButtons.length > 0
      ? NATIVE_LAYOUT_GAP_PX + layoutButtons.length * NATIVE_LAYOUT_PITCH_PX
      : NATIVE_LAYOUT_GAP_PX;
  container.style.setProperty('--poexd-board-shortcut-right', `${fallbackRight}px`);
  return false;
}

const DEFAULT_STATUS: QuickFilterButtonStatus = {
  openPanel: null,
  secondaryActiveCount: 0,
  sellerFilterActive: false,
  sellerThreshold: 2,
};

export class ResultBoardQuickFiltersController {
  private status: QuickFilterButtonStatus = { ...DEFAULT_STATUS };
  private suspended = false;
  private observedRowTotal: HTMLElement | null = null;
  private rowResizeObserver: ResizeObserver | null = null;
  private hasMeasuredNativeLayout = false;
  private viewportListenersCleanup: (() => void) | null = null;

  constructor(
    private readonly doc: Document,
    private readonly onClick?: (kind: QuickFilterClickKind, anchor: HTMLButtonElement) => void,
  ) {}

  /** 掛載或更新官方結果數列的快速篩選按鈕組，並綁定寬度觀測以即時切換小圖示模式 */
  ensure(): void {
    const rowTotal = this.doc.querySelector<HTMLElement>('.row.row-total');
    if (!rowTotal) {
      this.disconnectRowObserver();
      return;
    }
    let container = rowTotal.querySelector<HTMLElement>(`.${QUICK_FILTERS_CLASS}`);
    if (!container) {
      container = this.doc.createElement('div');
      container.className = QUICK_FILTERS_CLASS;
      const secondaryBtn = this.createButton('secondary', SECONDARY_BTN_ATTR, FILTER_ICON, {
        hasPopup: true,
      });
      const sellerSplit = this.doc.createElement('div');
      sellerSplit.className = SPLIT_BTN_CLASS;
      const sellerToggleBtn = this.createButton(
        'seller-toggle',
        SELLER_COUNT_BTN_ATTR,
        USERS_ICON,
        { hasPopup: false },
      );
      const sellerMenuBtn = this.createButton(
        'seller-count',
        SELLER_COUNT_MENU_ATTR,
        CHEVRON_DOWN_ICON,
        { hasPopup: true, iconOnly: true },
      );
      sellerMenuBtn.classList.add(FILTER_MENU_BTN_CLASS);
      sellerSplit.append(sellerToggleBtn, sellerMenuBtn);
      container.append(secondaryBtn, sellerSplit);
      rowTotal.appendChild(container);
    }
    this.syncButtonDom(container);
    this.hasMeasuredNativeLayout = syncShortcutLayout(container, rowTotal);
    applyCompactLabelState(container, rowTotal.clientWidth);
    this.observeRowTotal(rowTotal);
    this.attachViewportListeners();
  }

  /** 更新官方結果數列上快速篩選按鈕的啟用狀態、展開屬性與徽章計數 */
  updateStatus(status: QuickFilterButtonStatus): void {
    this.status = status;
    const container = this.doc.querySelector<HTMLElement>(
      `.row.row-total > .${QUICK_FILTERS_CLASS}`,
    );
    if (!container) return;
    this.syncButtonDom(container);
  }

  /** 暫停期間隱藏快速篩選按鈕組 */
  setSuspended(suspended: boolean): void {
    this.suspended = suspended;
    const container = this.doc.querySelector<HTMLElement>(
      `.row.row-total > .${QUICK_FILTERS_CLASS}`,
    );
    if (container) container.hidden = suspended;
  }

  /** 取得目前掛載在官方結果數列上的對應按鈕，供浮動篩選面板定位 */
  getButton(kind: QuickFilterKind): HTMLButtonElement | null {
    const attr = kind === 'secondary' ? SECONDARY_BTN_ATTR : SELLER_COUNT_MENU_ATTR;
    return this.doc.querySelector<HTMLButtonElement>(
      `.row.row-total > .${QUICK_FILTERS_CLASS} button[${attr}]`,
    );
  }

  /** 依目前 `.row.row-total` 寬度同步精簡圖示狀態 */
  syncCompactLabels(): void {
    const rowTotal = this.doc.querySelector<HTMLElement>('.row.row-total');
    const container = rowTotal?.querySelector<HTMLElement>(`.${QUICK_FILTERS_CLASS}`);
    if (!rowTotal || !container) return;
    applyCompactLabelState(container, rowTotal.clientWidth);
  }

  cleanup(): void {
    this.status = { ...DEFAULT_STATUS };
    this.suspended = false;
    this.hasMeasuredNativeLayout = false;
    this.disconnectRowObserver();
    this.viewportListenersCleanup?.();
    this.viewportListenersCleanup = null;
    this.doc.querySelectorAll(`.${QUICK_FILTERS_CLASS}`).forEach((element) => element.remove());
  }

  private readonly viewportChangeHandler = () => {
    this.syncCompactLabels();
  };

  private attachViewportListeners(): void {
    if (this.viewportListenersCleanup) return;
    const win = this.doc.defaultView;
    win?.addEventListener('resize', this.viewportChangeHandler);
    const stopWidthPreview = listenPoeEvent(
      'poexd-sidebar-width-preview',
      this.viewportChangeHandler,
    );
    const stopCollapsed = listenPoeEvent(
      'poexd-sidebar-collapsed-changed',
      this.viewportChangeHandler,
    );
    this.viewportListenersCleanup = () => {
      win?.removeEventListener('resize', this.viewportChangeHandler);
      stopWidthPreview();
      stopCollapsed();
    };
  }

  private observeRowTotal(rowTotal: HTMLElement): void {
    if (this.observedRowTotal === rowTotal) return;
    this.disconnectRowObserver();
    const Observer = this.doc.defaultView?.ResizeObserver ?? globalThis.ResizeObserver;
    if (typeof Observer !== 'function') return;
    this.observedRowTotal = rowTotal;
    this.rowResizeObserver = new Observer((entries) => {
      const container = rowTotal.querySelector<HTMLElement>(`.${QUICK_FILTERS_CLASS}`);
      if (!container) return;
      const entry = entries[entries.length - 1];
      const observedWidth =
        entry?.borderBoxSize?.[0]?.inlineSize ??
        (entry?.contentRect?.width && entry.contentRect.width > 0
          ? entry.contentRect.width
          : rowTotal.clientWidth);
      applyCompactLabelState(container, observedWidth);
      if (!this.hasMeasuredNativeLayout && observedWidth > 0) {
        this.hasMeasuredNativeLayout = syncShortcutLayout(container, rowTotal);
      }
    });
    this.rowResizeObserver.observe(rowTotal);
  }

  private disconnectRowObserver(): void {
    this.rowResizeObserver?.disconnect();
    this.rowResizeObserver = null;
    this.observedRowTotal = null;
  }

  private createButton(
    kind: QuickFilterClickKind,
    attr: string,
    icon: SvgIconSpec,
    options: { hasPopup: boolean; iconOnly?: boolean },
  ): HTMLButtonElement {
    const button = this.doc.createElement('button');
    button.type = 'button';
    button.className = FILTER_BTN_CLASS;
    button.setAttribute(attr, '');
    if (options.hasPopup) {
      button.setAttribute('aria-haspopup', 'dialog');
    }
    button.append(createSvgIcon(icon, this.doc));
    if (!options.iconOnly) {
      const labelEl = this.doc.createElement('span');
      labelEl.setAttribute('data-label', '');
      button.append(labelEl);
    }
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.onClick?.(kind, button);
    });
    return button;
  }

  private syncButtonDom(container: HTMLElement): void {
    container.hidden = this.suspended;
    const { openPanel, secondaryActiveCount, sellerFilterActive, sellerThreshold } = this.status;
    const secondaryBtn = container.querySelector<HTMLButtonElement>(
      `button[${SECONDARY_BTN_ATTR}]`,
    );
    if (secondaryBtn) {
      const labelEl = secondaryBtn.querySelector('[data-label]');
      const secondaryTitle = t('resultBoard.officialFilter.secondaryTitle');
      setTextIfChanged(labelEl, t('resultBoard.officialFilter.secondary'));
      setAttrIfChanged(secondaryBtn, 'title', secondaryTitle);
      setAttrIfChanged(secondaryBtn, 'aria-label', secondaryTitle);
      setAttrIfChanged(secondaryBtn, 'aria-expanded', String(openPanel === 'secondary'));
      setAttrIfChanged(secondaryBtn, 'aria-pressed', String(secondaryActiveCount > 0));
      secondaryBtn.classList.toggle(
        'poexd-active',
        openPanel === 'secondary' || secondaryActiveCount > 0,
      );
      let badge = secondaryBtn.querySelector<HTMLElement>(`.${FILTER_BADGE_CLASS}`);
      if (secondaryActiveCount > 0) {
        if (!badge) {
          badge = this.doc.createElement('span');
          badge.className = FILTER_BADGE_CLASS;
          secondaryBtn.appendChild(badge);
        }
        setTextIfChanged(badge, String(secondaryActiveCount));
      } else if (badge) {
        badge.remove();
      }
    }

    const sellerToggleBtn = container.querySelector<HTMLButtonElement>(
      `button[${SELLER_COUNT_BTN_ATTR}]`,
    );
    if (sellerToggleBtn) {
      const labelEl = sellerToggleBtn.querySelector('[data-label]');
      const sellerLabel = t('resultBoard.officialFilter.sellerCountActive', {
        count: Math.max(2, sellerThreshold),
      });
      const sellerTitle = `${sellerLabel} — ${t('resultBoard.officialFilter.sellerToggleTitle')}`;
      setTextIfChanged(labelEl, sellerLabel);
      setAttrIfChanged(sellerToggleBtn, 'title', sellerTitle);
      setAttrIfChanged(sellerToggleBtn, 'aria-label', sellerTitle);
      setAttrIfChanged(sellerToggleBtn, 'aria-pressed', String(sellerFilterActive));
      sellerToggleBtn.classList.toggle('poexd-active', sellerFilterActive);
    }

    const sellerMenuBtn = container.querySelector<HTMLButtonElement>(
      `button[${SELLER_COUNT_MENU_ATTR}]`,
    );
    if (sellerMenuBtn) {
      const menuTitle = t('resultBoard.officialFilter.sellerCountMenuTitle');
      setAttrIfChanged(sellerMenuBtn, 'title', menuTitle);
      setAttrIfChanged(sellerMenuBtn, 'aria-label', menuTitle);
      setAttrIfChanged(sellerMenuBtn, 'aria-expanded', String(openPanel === 'seller-count'));
      sellerMenuBtn.classList.toggle(
        'poexd-active',
        openPanel === 'seller-count' || sellerFilterActive,
      );
    }
  }
}

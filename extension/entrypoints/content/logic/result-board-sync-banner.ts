/**
 * 官方頁「看板篩選中」頂部橫條（`.poexd-board-sync-banner`）控制器：
 * - 顯示命中筆數與已取得筆數，載入更多時以克制的數字強調＋`+Δ` 增量徽記＋底緣 2px `scaleX` 進度線回饋變化。
 * - 提供與側邊欄看板一致的分割載入按鈕（左鍵依預設載入、右鍵 `▾` 切換 `+10 / +20 / +30 / +50 / 全部`）與「恢復官方結果」。
 */
import { t } from '@/utils/i18n';
import {
  BOARD_COUNT_PULSE_MS,
  BOARD_DELTA_HOLD_MS,
  computeLoadProgressRatio,
  LOAD_PRESETS,
  loadPresetLabel,
  type BoardLoadPreset,
  type OfficialFilterBannerLoadAction,
  type OfficialFilterSync,
} from '@/utils/result-board/board-load-preset';
import {
  createSvgIcon,
  setAttrIfChanged,
  setTextIfChanged,
  type SvgIconSpec,
} from '@/utils/safe-dom';

export const SYNC_BANNER_CLASS = 'poexd-board-sync-banner';
const SYNC_SUMMARY_CLASS = 'poexd-board-sync-summary';
const SYNC_DELTA_CLASS = 'poexd-board-sync-delta';
const SYNC_PROGRESS_CLASS = 'poexd-board-sync-progress';
const SYNC_ACTIONS_CLASS = 'poexd-board-sync-actions';
const SYNC_LOAD_SPLIT_CLASS = 'poexd-board-sync-load-split';
const SYNC_LOAD_MENU_CLASS = 'poexd-board-sync-load-menu';
const SYNC_LOAD_BTN_ATTR = 'data-board-sync-load';
const SYNC_LOAD_MENU_BTN_ATTR = 'data-board-sync-load-menu';
const SYNC_LOAD_OPTION_ATTR = 'data-board-sync-load-option';
const SYNC_RESET_BTN_ATTR = 'data-board-sync-reset';
const SYNC_CLEAR_SECONDARY_ATTR = 'data-board-sync-clear-secondary';
const SYNC_CLEAR_SELLER_ATTR = 'data-board-sync-clear-seller';
const SYNC_CLEAR_BTN_CLASS = 'poexd-board-sync-clear-btn';
const SYNC_DELTA_ATTR = 'data-board-sync-delta';
const SYNC_PROGRESS_ATTR = 'data-board-sync-progress';
const SYNC_COUNT_PULSE_CLASS = 'poexd-board-sync-count-updated';

const CHEVRON_DOWN_ICON: SvgIconSpec = {
  attrs: {
    viewBox: '0 0 24 24',
    width: '12',
    height: '12',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  },
  paths: ['m6 9 6 6 6-6'],
};

const CHECK_ICON: SvgIconSpec = {
  attrs: {
    viewBox: '0 0 24 24',
    width: '12',
    height: '12',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2.2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  },
  paths: ['M20 6 9 17l-5-5'],
};

const CLOSE_ICON: SvgIconSpec = {
  attrs: {
    viewBox: '0 0 24 24',
    width: '11',
    height: '11',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2.2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  },
  paths: ['M18 6 6 18', 'm6 6 12 12'],
};

// 顏色一律用 oklch()（主題契約不允許原始 hex 色碼）
export const SYNC_BANNER_STYLES = `
  .${SYNC_BANNER_CLASS} {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin: 6px 0;
    padding: 8px 12px;
    border: 1px solid oklch(0.52 0.04 76);
    background: oklch(0.245 0.006 250 / 0.96);
    color: oklch(0.92 0.03 82);
    font-family: Verdana, Arial, Helvetica, sans-serif;
    font-size: 13px;
    line-height: 1.4;
    font-variant-numeric: tabular-nums;
  }
  .${SYNC_BANNER_CLASS} .${SYNC_SUMMARY_CLASS} {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex-wrap: wrap;
  }
  .${SYNC_BANNER_CLASS} .${SYNC_SUMMARY_CLASS} > span:first-child {
    transition: color 0.35s ease;
  }
  .${SYNC_BANNER_CLASS} .${SYNC_SUMMARY_CLASS}.${SYNC_COUNT_PULSE_CLASS} > span:first-child {
    color: oklch(0.96 0.08 84);
    animation: poexd-board-count-tick 0.28s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .${SYNC_BANNER_CLASS} .${SYNC_DELTA_CLASS} {
    display: inline-flex;
    align-items: center;
    padding: 1px 6px;
    border: 1px solid oklch(0.68 0.08 80 / 0.55);
    background: oklch(0.32 0.035 76 / 0.72);
    color: oklch(0.96 0.065 84);
    font-size: 11px;
    font-weight: 600;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
    animation: poexd-board-delta-in 0.22s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .${SYNC_BANNER_CLASS} .${SYNC_DELTA_CLASS}[hidden] {
    display: none;
  }
  .${SYNC_BANNER_CLASS} .${SYNC_PROGRESS_CLASS} {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 2px;
    background: oklch(0.78 0.085 82);
    transform-origin: left center;
    transform: scaleX(0);
    opacity: 0;
    pointer-events: none;
    transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease;
  }
  .${SYNC_BANNER_CLASS} .${SYNC_PROGRESS_CLASS}[data-active] {
    opacity: 1;
  }
  .${SYNC_BANNER_CLASS} .${SYNC_ACTIONS_CLASS} {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .${SYNC_BANNER_CLASS} .${SYNC_LOAD_SPLIT_CLASS} {
    position: relative;
    display: inline-flex;
    align-items: stretch;
  }
  .${SYNC_BANNER_CLASS} button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 3px 10px;
    border: 1px solid oklch(0.52 0.04 76);
    border-radius: 0;
    background: oklch(0.295 0.006 250);
    color: oklch(0.95 0.025 82);
    font-size: 12px;
    line-height: 1.3;
    cursor: pointer;
    white-space: nowrap;
    transition: background-color 0.12s ease, border-color 0.12s ease;
  }
  .${SYNC_BANNER_CLASS} button[hidden] {
    display: none;
  }
  .${SYNC_BANNER_CLASS} button:hover {
    background: oklch(0.35 0.01 250);
  }
  .${SYNC_BANNER_CLASS} button:focus-visible {
    outline: 1px solid oklch(0.858 0.068 82.8);
    outline-offset: 1px;
  }
  .${SYNC_BANNER_CLASS} button.${SYNC_CLEAR_BTN_CLASS} {
    padding: 2px 8px;
    border: 1px solid oklch(0.42 0.015 76 / 0.85);
    background: oklch(0.2 0.005 250 / 0.8);
    color: oklch(0.84 0.02 82);
    font-size: 11px;
  }
  .${SYNC_BANNER_CLASS} button.${SYNC_CLEAR_BTN_CLASS}:hover {
    border-color: oklch(0.6 0.05 78);
    background: oklch(0.28 0.012 250);
    color: oklch(0.96 0.025 82);
  }
  .${SYNC_BANNER_CLASS} button.${SYNC_CLEAR_BTN_CLASS}[hidden] {
    display: none;
  }
  .${SYNC_BANNER_CLASS} button[${SYNC_LOAD_BTN_ATTR}],
  .${SYNC_BANNER_CLASS} button[${SYNC_LOAD_MENU_BTN_ATTR}] {
    border-color: oklch(0.62 0.065 80);
    background: oklch(0.32 0.035 76 / 0.96);
  }
  .${SYNC_BANNER_CLASS} button[${SYNC_LOAD_BTN_ATTR}]:hover,
  .${SYNC_BANNER_CLASS} button[${SYNC_LOAD_MENU_BTN_ATTR}]:hover {
    background: oklch(0.37 0.04 76 / 0.98);
  }
  .${SYNC_BANNER_CLASS} button[${SYNC_LOAD_MENU_BTN_ATTR}] {
    padding: 3px 6px;
    margin-left: -1px;
  }
  .${SYNC_BANNER_CLASS} .${SYNC_LOAD_MENU_CLASS} {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    z-index: 40;
    min-width: 124px;
    padding: 4px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    border: 1px solid oklch(0.52 0.04 76);
    background: oklch(0.21 0.006 250 / 0.98);
    box-shadow: 0 8px 20px oklch(0 0 0 / 0.45);
  }
  .${SYNC_BANNER_CLASS} .${SYNC_LOAD_MENU_CLASS}[hidden] {
    display: none;
  }
  .${SYNC_BANNER_CLASS} .${SYNC_LOAD_MENU_CLASS} button {
    width: 100%;
    justify-content: space-between;
    padding: 5px 8px;
    border: 0;
    background: transparent;
    color: oklch(0.92 0.025 82);
    text-align: left;
  }
  .${SYNC_BANNER_CLASS} .${SYNC_LOAD_MENU_CLASS} button:hover {
    background: oklch(0.32 0.03 76 / 0.85);
  }
  .${SYNC_BANNER_CLASS} .${SYNC_LOAD_MENU_CLASS} button[aria-checked="true"] {
    color: oklch(0.96 0.075 84);
    font-weight: 600;
  }
  @keyframes poexd-board-count-tick {
    from {
      transform: translateY(3px);
      opacity: 0.72;
    }
    to {
      transform: translateY(0);
      opacity: 1;
    }
  }
  @keyframes poexd-board-delta-in {
    from {
      transform: translateY(4px);
      opacity: 0;
    }
    to {
      transform: translateY(0);
      opacity: 1;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .${SYNC_BANNER_CLASS} .${SYNC_SUMMARY_CLASS}.${SYNC_COUNT_PULSE_CLASS} > span:first-child,
    .${SYNC_BANNER_CLASS} .${SYNC_DELTA_CLASS} {
      animation: none;
    }
    .${SYNC_BANNER_CLASS} .${SYNC_PROGRESS_CLASS} {
      transition: none;
    }
  }
`;

export class ResultBoardSyncBannerController {
  private currentFilter: OfficialFilterSync | null = null;
  private menuOpen = false;
  private lastTotalCount: number | null = null;
  private accumulatedDelta = 0;
  private deltaTimer: ReturnType<typeof setTimeout> | undefined;
  private pulseTimer: ReturnType<typeof setTimeout> | undefined;
  private outsideCleanup: (() => void) | undefined;

  constructor(private readonly doc: Document) {}

  upsert(filter: OfficialFilterSync): void {
    this.currentFilter = filter;
    const resultset = this.doc.querySelector('.resultset');
    const rowTotal = this.doc.querySelector('.row.row-total');
    const anchor = rowTotal ?? resultset;
    if (!anchor?.parentNode) return;

    let banner = this.doc.querySelector<HTMLElement>(`.${SYNC_BANNER_CLASS}`);
    if (!banner) {
      banner = this.createBannerElement();
      if (rowTotal) rowTotal.after(banner);
      else resultset?.before(banner);
    }

    this.syncSummaryAndEffects(banner, filter);
    this.syncActions(banner, filter);
  }

  clear(): void {
    this.currentFilter = null;
    this.closeMenu();
    this.resetEffectTimers();
    this.lastTotalCount = null;
    this.accumulatedDelta = 0;
    this.doc.querySelectorAll(`.${SYNC_BANNER_CLASS}`).forEach((element) => element.remove());
  }

  private createBannerElement(): HTMLElement {
    const banner = this.doc.createElement('div');
    banner.className = SYNC_BANNER_CLASS;
    banner.setAttribute('role', 'status');

    const summary = this.doc.createElement('div');
    summary.className = SYNC_SUMMARY_CLASS;
    const label = this.doc.createElement('span');
    const delta = this.doc.createElement('span');
    delta.className = SYNC_DELTA_CLASS;
    delta.setAttribute(SYNC_DELTA_ATTR, '');
    delta.hidden = true;
    summary.append(label, delta);

    const actions = this.doc.createElement('div');
    actions.className = SYNC_ACTIONS_CLASS;
    const resetBtn = this.doc.createElement('button');
    resetBtn.type = 'button';
    resetBtn.setAttribute(SYNC_RESET_BTN_ATTR, '');
    resetBtn.addEventListener('click', () => {
      this.currentFilter?.onReset();
    });
    actions.append(resetBtn);

    const progress = this.doc.createElement('div');
    progress.className = SYNC_PROGRESS_CLASS;
    progress.setAttribute(SYNC_PROGRESS_ATTR, '');
    progress.setAttribute('aria-hidden', 'true');

    banner.append(summary, actions, progress);
    return banner;
  }

  private syncSummaryAndEffects(banner: HTMLElement, filter: OfficialFilterSync): void {
    const summary = banner.querySelector<HTMLElement>(`.${SYNC_SUMMARY_CLASS}`);
    const label = summary?.querySelector('span');
    const deltaEl = summary?.querySelector<HTMLElement>(`[${SYNC_DELTA_ATTR}]`);
    const progressEl = banner.querySelector<HTMLElement>(`[${SYNC_PROGRESS_ATTR}]`);

    if (summary) {
      const secondaryBtn = this.syncClearButton(
        summary,
        SYNC_CLEAR_SECONDARY_ATTR,
        t('resultBoard.syncOfficial.clearSecondary'),
        Boolean(filter.onClearSecondary),
        () => this.currentFilter?.onClearSecondary?.(),
      );
      const sellerBtn = this.syncClearButton(
        summary,
        SYNC_CLEAR_SELLER_ATTR,
        t('resultBoard.syncOfficial.clearSeller'),
        Boolean(filter.onClearSeller),
        () => this.currentFilter?.onClearSeller?.(),
      );
      // 固定順序：二次篩選在左、賣家篩選在右，與上方快速篩選按鈕組對齊
      if (secondaryBtn && sellerBtn && secondaryBtn.nextElementSibling !== sellerBtn) {
        secondaryBtn.after(sellerBtn);
      }
    }

    if (label) {
      setTextIfChanged(
        label,
        t('resultBoard.syncOfficial.banner', {
          matched: filter.matchedIds.size,
          total: filter.totalCount,
        }),
      );
    }

    const prevTotal = this.lastTotalCount;
    const nextTotal = filter.totalCount;
    this.lastTotalCount = nextTotal;

    if (prevTotal !== null && nextTotal > prevTotal && prevTotal > 0) {
      const gained = nextTotal - prevTotal;
      this.accumulatedDelta = this.deltaTimer ? this.accumulatedDelta + gained : gained;
      if (summary) {
        summary.classList.remove(SYNC_COUNT_PULSE_CLASS);
        // 強制重排讓連續批次重新觸發短暫數值強調
        void summary.offsetWidth;
        summary.classList.add(SYNC_COUNT_PULSE_CLASS);
        clearTimeout(this.pulseTimer);
        this.pulseTimer = setTimeout(() => {
          summary.classList.remove(SYNC_COUNT_PULSE_CLASS);
          this.pulseTimer = undefined;
        }, BOARD_COUNT_PULSE_MS);
      }
      if (deltaEl) {
        setTextIfChanged(deltaEl, `+${this.accumulatedDelta}`);
        deltaEl.hidden = false;
        clearTimeout(this.deltaTimer);
        this.deltaTimer = setTimeout(() => {
          deltaEl.hidden = true;
          this.accumulatedDelta = 0;
          this.deltaTimer = undefined;
        }, BOARD_DELTA_HOLD_MS);
      }
    } else if (prevTotal !== null && nextTotal < prevTotal) {
      this.resetEffectTimers();
      this.accumulatedDelta = 0;
      if (deltaEl) deltaEl.hidden = true;
      summary?.classList.remove(SYNC_COUNT_PULSE_CLASS);
    }

    if (progressEl) {
      const loadAction = filter.loadAction;
      const ratio = loadAction?.running
        ? computeLoadProgressRatio(filter.totalCount, loadAction.listedCount)
        : null;
      if (ratio !== null) {
        progressEl.style.transform = `scaleX(${ratio})`;
        setAttrIfChanged(progressEl, 'data-active', '');
      } else {
        progressEl.removeAttribute('data-active');
      }
    }
  }

  private syncActions(banner: HTMLElement, filter: OfficialFilterSync): void {
    const actions = banner.querySelector<HTMLElement>(`.${SYNC_ACTIONS_CLASS}`);
    const resetBtn = banner.querySelector<HTMLButtonElement>(`button[${SYNC_RESET_BTN_ATTR}]`);
    if (resetBtn) {
      setTextIfChanged(resetBtn, t('resultBoard.syncOfficial.showAll'));
    }
    if (!actions) return;

    const loadAction = filter.loadAction;
    const showLoad = Boolean(loadAction && (loadAction.running || loadAction.canLoadMore));
    let split = actions.querySelector<HTMLElement>(`.${SYNC_LOAD_SPLIT_CLASS}`);

    if (!showLoad || !loadAction) {
      if (split) {
        this.closeMenu();
        split.remove();
      }
      return;
    }

    if (!split) {
      split = this.createLoadSplitElement();
      actions.prepend(split);
    }

    const loadBtn = split.querySelector<HTMLButtonElement>(`button[${SYNC_LOAD_BTN_ATTR}]`);
    const menuBtn = split.querySelector<HTMLButtonElement>(`button[${SYNC_LOAD_MENU_BTN_ATTR}]`);
    const menu = split.querySelector<HTMLElement>(`.${SYNC_LOAD_MENU_CLASS}`);

    if (loadBtn) {
      setTextIfChanged(loadBtn, loadAction.running ? loadAction.stopLabel : loadAction.label);
    }

    const canSelectPreset = !loadAction.running && Boolean(loadAction.onSelectPreset);
    if (menuBtn) {
      menuBtn.hidden = !canSelectPreset;
      setAttrIfChanged(menuBtn, 'title', t('resultBoard.load.choosePreset'));
      setAttrIfChanged(menuBtn, 'aria-label', t('resultBoard.load.choosePreset'));
      setAttrIfChanged(menuBtn, 'aria-expanded', String(canSelectPreset && this.menuOpen));
    }

    if (!canSelectPreset && this.menuOpen) {
      this.closeMenu();
    }

    if (menu && canSelectPreset) {
      this.syncMenuOptions(menu, loadAction.preset);
    }
  }

  private syncClearButton(
    container: HTMLElement,
    attr: string,
    labelText: string,
    visible: boolean,
    onClick: () => void,
  ): HTMLButtonElement | null {
    let button = container.querySelector<HTMLButtonElement>(`button[${attr}]`);
    if (!visible) {
      button?.remove();
      return null;
    }
    if (!button) {
      button = this.doc.createElement('button');
      button.type = 'button';
      button.className = SYNC_CLEAR_BTN_CLASS;
      button.setAttribute(attr, '');
      const text = this.doc.createElement('span');
      button.append(createSvgIcon(CLOSE_ICON, this.doc), text);
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.closeMenu();
        onClick();
      });
      container.append(button);
    }
    const textEl = button.querySelector('span');
    if (textEl) setTextIfChanged(textEl, labelText);
    return button;
  }

  private createLoadSplitElement(): HTMLElement {
    const split = this.doc.createElement('div');
    split.className = SYNC_LOAD_SPLIT_CLASS;

    const loadBtn = this.doc.createElement('button');
    loadBtn.type = 'button';
    loadBtn.setAttribute(SYNC_LOAD_BTN_ATTR, '');
    loadBtn.addEventListener('click', () => {
      this.closeMenu();
      const current = this.currentFilter?.loadAction;
      if (!current) return;
      if (current.running) current.onStop();
      else current.onLoad();
    });

    const menuBtn = this.doc.createElement('button');
    menuBtn.type = 'button';
    menuBtn.setAttribute(SYNC_LOAD_MENU_BTN_ATTR, '');
    menuBtn.setAttribute('aria-haspopup', 'menu');
    menuBtn.setAttribute('aria-expanded', 'false');
    menuBtn.append(createSvgIcon(CHEVRON_DOWN_ICON, this.doc));
    menuBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.toggleMenu(split);
    });

    const menu = this.doc.createElement('div');
    menu.className = SYNC_LOAD_MENU_CLASS;
    menu.setAttribute('role', 'menu');
    menu.hidden = true;

    split.append(loadBtn, menuBtn, menu);
    return split;
  }

  private syncMenuOptions(menu: HTMLElement, activePreset?: BoardLoadPreset): void {
    if (menu.children.length === 0) {
      for (const preset of LOAD_PRESETS) {
        const option = this.doc.createElement('button');
        option.type = 'button';
        option.setAttribute('role', 'menuitemradio');
        option.setAttribute(SYNC_LOAD_OPTION_ATTR, String(preset));
        const label = this.doc.createElement('span');
        const checkWrap = this.doc.createElement('span');
        checkWrap.append(createSvgIcon(CHECK_ICON, this.doc));
        option.append(label, checkWrap);
        option.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.closeMenu();
          this.currentFilter?.loadAction?.onSelectPreset?.(preset);
        });
        menu.append(option);
      }
    }

    for (let i = 0; i < LOAD_PRESETS.length; i += 1) {
      const preset = LOAD_PRESETS[i];
      const option = menu.children[i] as HTMLElement | undefined;
      if (!option) continue;
      const isSelected = activePreset === preset;
      setAttrIfChanged(option, 'aria-checked', String(isSelected));
      const label = option.firstElementChild as HTMLElement | null;
      const checkWrap = option.lastElementChild as HTMLElement | null;
      if (label) setTextIfChanged(label, loadPresetLabel(preset));
      if (checkWrap) checkWrap.style.visibility = isSelected ? 'visible' : 'hidden';
    }
  }

  private toggleMenu(split: HTMLElement): void {
    if (this.menuOpen) {
      this.closeMenu();
      return;
    }
    const menu = split.querySelector<HTMLElement>(`.${SYNC_LOAD_MENU_CLASS}`);
    const menuBtn = split.querySelector<HTMLButtonElement>(`button[${SYNC_LOAD_MENU_BTN_ATTR}]`);
    if (!menu || !menuBtn) return;

    this.menuOpen = true;
    this.syncMenuOptions(menu, this.currentFilter?.loadAction?.preset);
    menu.hidden = false;
    setAttrIfChanged(menuBtn, 'aria-expanded', 'true');

    const handlePointerDown = (event: Event) => {
      const target = event.target as Node | null;
      if (target && split.contains(target)) return;
      this.closeMenu();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') this.closeMenu();
    };
    this.doc.addEventListener('pointerdown', handlePointerDown, true);
    this.doc.addEventListener('keydown', handleKeyDown, true);
    this.outsideCleanup = () => {
      this.doc.removeEventListener('pointerdown', handlePointerDown, true);
      this.doc.removeEventListener('keydown', handleKeyDown, true);
    };
  }

  private closeMenu(): void {
    this.menuOpen = false;
    this.outsideCleanup?.();
    this.outsideCleanup = undefined;
    const split = this.doc.querySelector<HTMLElement>(
      `.${SYNC_BANNER_CLASS} .${SYNC_LOAD_SPLIT_CLASS}`,
    );
    if (!split) return;
    const menu = split.querySelector<HTMLElement>(`.${SYNC_LOAD_MENU_CLASS}`);
    const menuBtn = split.querySelector<HTMLButtonElement>(`button[${SYNC_LOAD_MENU_BTN_ATTR}]`);
    if (menu) menu.hidden = true;
    if (menuBtn) setAttrIfChanged(menuBtn, 'aria-expanded', 'false');
  }

  private resetEffectTimers(): void {
    clearTimeout(this.deltaTimer);
    this.deltaTimer = undefined;
    clearTimeout(this.pulseTimer);
    this.pulseTimer = undefined;
  }
}

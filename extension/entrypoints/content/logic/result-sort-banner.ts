/**
 * 「擴充排序中」狀態提示橫條（`.poexd-sort-banner`）DOM 建構與同步。
 *
 * 與看板篩選中橫條（`.poexd-board-sync-banner`）同位階，位於 `.row.row-total` 正下方。
 */
import { createSvgIcon, setTextIfChanged, type SvgIconSpec } from '@/utils/safe-dom';
import { TRADE_RESULTS_SELECTOR } from '@/utils/trade-results-root';
import { SORT_BANNER_CLASS } from './result-sort-styles';

export const BANNER_SORT_SVG: SvgIconSpec = {
  attrs: {
    width: '14',
    height: '14',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.75',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  },
  paths: ['m3 16 4 4 4-4', 'M7 20V4', 'm21 8-4-4-4 4', 'M17 4v16'],
};

export interface SortBannerSpec {
  titleText: string;
  scopeText: string;
  resetLabel: string;
  onReset: () => void;
}

const bannerResetHandlers = new WeakMap<HTMLElement, () => void>();

/** 掛載或更新「擴充排序中」提示橫條（位於 `.row.row-total` 正下方） */
export function upsertSortBanner(doc: Document, spec: SortBannerSpec): HTMLElement | null {
  const resultsRoot = doc.querySelector(TRADE_RESULTS_SELECTOR);
  if (!resultsRoot) return null;
  const rowTotal = resultsRoot.querySelector('.row.row-total');
  const resultset = resultsRoot.querySelector('.resultset');
  const anchor = rowTotal ?? resultset;
  if (!anchor?.parentNode) return null;

  let banner = doc.querySelector<HTMLElement>(`.${SORT_BANNER_CLASS}`);
  if (!banner) {
    banner = doc.createElement('div');
    banner.className = SORT_BANNER_CLASS;
    banner.setAttribute('role', 'status');

    const summary = doc.createElement('div');
    summary.className = 'poexd-sort-banner-summary';

    const icon = createSvgIcon(BANNER_SORT_SVG, doc);
    icon.classList.add('poexd-sort-banner-icon');

    const title = doc.createElement('span');
    title.className = 'poexd-sort-banner-title';

    const sep = doc.createElement('span');
    sep.className = 'poexd-sort-banner-sep';
    sep.setAttribute('aria-hidden', 'true');
    sep.textContent = '·';

    const scope = doc.createElement('span');
    scope.className = 'poexd-sort-banner-scope';

    summary.append(icon, title, sep, scope);

    const actions = doc.createElement('div');
    actions.className = 'poexd-sort-banner-actions';

    const resetBtn = doc.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'poexd-sort-banner-reset';
    resetBtn.setAttribute('data-poexd-sort-reset', '');
    resetBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      bannerResetHandlers.get(banner!)?.();
    });
    actions.append(resetBtn);

    banner.append(summary, actions);
    if (rowTotal) rowTotal.after(banner);
    else resultset?.before(banner);
  }

  bannerResetHandlers.set(banner, spec.onReset);
  const setBannerPart = (sel: string, text: string) => {
    const el = banner!.querySelector(sel);
    if (el) setTextIfChanged(el, text);
  };
  setBannerPart('.poexd-sort-banner-title', spec.titleText);
  setBannerPart('.poexd-sort-banner-scope', spec.scopeText);
  setBannerPart('button[data-poexd-sort-reset]', spec.resetLabel);
  return banner;
}

export function removeSortBanner(doc: Document): void {
  doc.querySelectorAll<HTMLElement>(`.${SORT_BANNER_CLASS}`).forEach((el) => {
    bannerResetHandlers.delete(el);
    el.remove();
  });
}

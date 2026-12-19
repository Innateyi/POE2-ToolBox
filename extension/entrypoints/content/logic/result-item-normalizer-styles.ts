/**
 * PoE 2 符文覆寫（Rune Override）行內附註與自訂即時懸停拆解卡樣式（ADR-0027）。
 *
 * 顏色一律使用 oklch()；從 `result-enhancement-styles.ts` 拆離，與 `result-sort-styles.ts` 並列。
 */
import { TRADE_ROOT_SELECTOR } from '@/utils/trade-page-dom';
import { RESULT_SIMILAR_MARK_ATTR } from './similar-search-styles';

export function buildItemNormalizerCss(): string {
  const base = `${TRADE_ROOT_SELECTOR} .results .row .middle :is(.itemPopupAdditional, .item-popup__property)`;
  const compactBar = `${TRADE_ROOT_SELECTOR} .results.compact .resultset:not(.exchange) .row .middle .itemPopupAdditional:has(.poexd-inline-override, .poexd-inline-lock)`;
  const defaultBar = `${TRADE_ROOT_SELECTOR} .results:not(.compact) .row .middle .itemPopupAdditional:has(.poexd-inline-override, .poexd-inline-lock)`;
  return `
      /* 官方 .itemPopupAdditional 與 .item-popup__property（盾牌格擋／權杖精魂）行內符文覆寫附註：
         官方樣式帶 #trade ID 權重（#trade ... .itemPopupAdditional .s { width: 20%; padding: 0 }），
         故以 TRADE_ROOT_SELECTOR（:is(#trade, main.trade__main)）對齊權重並同時支援新舊頁框。 */
      ${base} .s .poexd-inline-override::before,
      ${base} .s .poexd-inline-override *::before,
      ${base} .s .poexd-inline-lock::before,
      ${base} [data-field] .poexd-inline-override::before,
      ${base} [data-field] .poexd-inline-override *::before,
      ${base} [data-field] .poexd-inline-lock::before {
        content: none !important;
      }
      ${base} .poexd-inline-override {
        display: inline-flex;
        align-items: baseline;
        gap: 4px;
        margin-left: 4px;
        font-size: 1em;
        font-weight: 500;
        font-variant-numeric: tabular-nums;
        color: oklch(0.858 0.068 82.8);
        white-space: nowrap;
        cursor: help;
        text-decoration: underline dotted transparent;
        text-underline-offset: 2px;
        transition:
          color 140ms cubic-bezier(0.22, 1, 0.36, 1),
          text-decoration-color 140ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      ${base} .poexd-inline-override:hover {
        color: oklch(0.96 0.028 82);
        text-decoration-color: oklch(0.858 0.068 82.8 / 0.4);
      }
      ${base} .poexd-inline-override--down {
        color: oklch(0.75 0.13 24);
      }
      ${base} .poexd-inline-override--down:hover {
        color: oklch(0.85 0.14 24);
        text-decoration-color: oklch(0.75 0.13 24 / 0.45);
      }
      ${base} .poexd-inline-arrow {
        font-size: 0.9em;
        font-weight: 400;
        color: oklch(0.64 0.02 78);
      }
      ${base} .poexd-inline-lock {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        margin-left: 4px;
        font-size: 0.88em;
        font-weight: 500;
        font-variant-numeric: tabular-nums;
        color: oklch(0.78 0.08 64);
        white-space: nowrap;
        cursor: help;
      }
      ${base} .poexd-inline-lock svg {
        flex-shrink: 0;
        display: block;
      }

      /* 符文覆寫拆解卡（外框、定位與層級見共用懸停卡 hover-card 樣式） */
      .poexd-hover-card.poexd-override-popover {
        min-width: 264px;
        padding: 12px;
      }
      .poexd-override-popover-header {
        display: flex;
        flex-direction: column;
        gap: 4px;
        padding-bottom: 8px;
        border-bottom: 1px solid oklch(0.92 0.01 80 / 0.1);
      }
      .poexd-override-popover-header-row {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 12px;
      }
      .poexd-override-popover-title {
        color: oklch(0.94 0.015 80);
        font-weight: 500;
        font-size: 14px;
      }
      .poexd-override-popover-delta {
        flex-shrink: 0;
        font-size: 14px;
        font-weight: 500;
        color: oklch(0.858 0.068 82.8);
      }
      .poexd-override-popover-delta--down {
        color: oklch(0.75 0.13 24);
      }
      .poexd-override-popover-meta {
        margin-top: 8px;
        font-size: 12px;
        line-height: 1.45;
        color: oklch(0.7 0.012 250);
      }
      .poexd-override-popover-section {
        margin-top: 8px;
        padding-top: 8px;
        border-top: 1px solid oklch(0.92 0.01 80 / 0.1);
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .poexd-override-popover-kicker {
        font-size: 12px;
        font-weight: 500;
        color: oklch(0.68 0.018 78);
      }
      .poexd-override-popover-plan {
        font-size: 13px;
        font-weight: 500;
        color: oklch(0.93 0.015 80);
      }
      .poexd-override-stage-grid {
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .poexd-override-stage-row {
        display: grid;
        grid-template-columns: minmax(64px, auto) repeat(3, minmax(0, 1fr));
        align-items: baseline;
        gap: 8px;
        font-size: 12px;
        line-height: 1.4;
      }
      .poexd-override-stage-row--head {
        font-size: 11px;
        color: oklch(0.66 0.012 250);
        padding-bottom: 2px;
        border-bottom: 1px solid oklch(0.92 0.01 80 / 0.08);
      }
      .poexd-override-stage-row--muted {
        color: oklch(0.72 0.012 250);
      }
      .poexd-override-stage-row--accent .poexd-override-stage-v {
        color: oklch(0.858 0.068 82.8);
        font-weight: 500;
      }
      .poexd-override-stage-row--down .poexd-override-stage-v {
        color: oklch(0.75 0.13 24);
        font-weight: 500;
      }
      .poexd-override-stage-k {
        white-space: nowrap;
        color: oklch(0.74 0.012 250);
      }
      .poexd-override-stage-v {
        text-align: right;
        white-space: nowrap;
      }
      .poexd-override-stage-meta {
        margin-top: 2px;
        font-size: 11.5px;
        color: oklch(0.7 0.012 250);
      }
      .poexd-override-popover-stats {
        margin-top: 4px;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .poexd-override-popover-muted {
        color: oklch(0.7 0.012 250);
        font-size: 12px;
      }
      .poexd-override-popover-warn {
        color: oklch(0.8 0.095 64);
        font-size: 12px;
      }
      .poexd-override-popover-lock-row {
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      .poexd-override-popover-lock-row svg {
        flex-shrink: 0;
      }
      .poexd-override-popover-tags {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
      }
      .poexd-override-popover-tag {
        display: inline-block;
        padding: 1px 6px;
        font-size: 12px;
        line-height: 1.45;
        color: oklch(0.84 0.035 80);
        background: oklch(0.24 0.014 78 / 0.6);
        border: 1px solid oklch(0.92 0.01 80 / 0.14);
        border-radius: 2px;
      }
      .poexd-override-popover-kv {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 12px;
        font-size: 13px;
      }
      .poexd-override-popover-kv--muted {
        font-size: 12px;
        color: oklch(0.72 0.012 250);
      }
      .poexd-override-popover-kv--accent .poexd-override-popover-v {
        color: oklch(0.858 0.068 82.8);
        font-weight: 500;
      }
      .poexd-override-popover-kv--down .poexd-override-popover-v {
        color: oklch(0.75 0.13 24);
        font-weight: 500;
      }
      .poexd-override-popover-kv--strong {
        color: oklch(0.94 0.045 82);
        font-weight: 500;
      }
      .poexd-override-popover-k {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .poexd-override-popover-v {
        flex-shrink: 0;
        text-align: right;
      }
      .poexd-override-popover-totals {
        margin-top: 4px;
        padding-top: 4px;
        border-top: 1px solid oklch(0.92 0.01 80 / 0.1);
        display: flex;
        flex-direction: column;
        gap: 4px;
      }

      /* Compact / Compact Two 版型（右上角浮層）：維持原 inline 流動保留官方「最高品質」前綴空白，並補齊寬度與等寬數字對齊 */
      ${compactBar} {
        width: max-content;
        max-width: min(300px, 68%);
        align-items: flex-end;
      }
      ${compactBar} > .s:not(.invisible) {
        display: block;
        width: fit-content;
        margin-left: auto;
        height: 16px;
        line-height: 16px;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      ${compactBar} .poexd-inline-override {
        gap: 2px;
        margin-left: 3px;
        font-size: 0.92em;
        line-height: 16px;
      }

      /* Default 版型（下方橫列）：收折無效佔位格避免多出空白黑帶，改由可見欄位依內容自然展寬並以細線區隔 */
      ${defaultBar} {
        flex-wrap: wrap;
        align-items: center;
        justify-content: center;
        gap: 4px 0;
        padding: 4px 8px;
      }
      ${defaultBar} > .s.invisible {
        display: none;
      }
      ${defaultBar} > .s:not(.invisible) {
        display: block;
        flex: 0 0 auto;
        width: auto;
        padding: 0 12px;
        line-height: 20px;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      ${defaultBar} > .s:not(.invisible) ~ .s:not(.invisible):not([${RESULT_SIMILAR_MARK_ATTR}]) {
        border-left: 1px solid oklch(0.92 0.01 80 / 0.1);
      }
    `;
}

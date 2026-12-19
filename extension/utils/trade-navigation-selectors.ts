/**
 * 官方交易頁頂部導覽列（搜尋／以物易物／關於／設定／歷史訊息）的 DOM 選擇器契約：
 * `#trade > .trade__navigation`（內層 `ul.main` / `ul.account`）。
 */
/** 單一選擇器：下方衍生字串與呼叫端直接加作用域前綴，不可改成以逗號分隔的清單 */
export const OFFICIAL_TRADE_NAV_CLASS_SELECTOR = '.trade__navigation';

export const OFFICIAL_TRADE_NAV_NOT_SELECTOR = `:not(${OFFICIAL_TRADE_NAV_CLASS_SELECTOR})`;

export const OFFICIAL_TRADE_NAV_CHILD_SELECTOR = `#trade > ${OFFICIAL_TRADE_NAV_CLASS_SELECTOR}`;

export const OFFICIAL_TRADE_NAV_TABLIST_SELECTORS = [
  '#trade > .trade__navigation > ul.main',
  '#trade > .trade__navigation > ul.account',
] as const;

/** 以指定前綴作用域展開選擇器清單（供雙欄與主控台 CSS 規則共用）。 */
export function joinScopedSelectors(
  scopePrefix: string,
  selectors: readonly string[],
  separator = ', ',
): string {
  return selectors.map((selector) => `${scopePrefix} ${selector}`).join(separator);
}

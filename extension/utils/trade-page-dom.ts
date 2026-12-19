/**
 * 官方市集頁的 DOM 骨架。兩種結構的內層（`.top > .search-panel`、`.results`）相同，外框不同：
 *
 * - 舊版頁框（pathofexile.com 等）：`.wrapper > .content > #trade`；`#trade` 底下有 `.navigation`，
 *   Vue app 掛在 `#trade`。
 * - 新版頁框（pathofexile2.com）：`#app > nav.poe2-nav` 與 `#app > main.trade__main`；
 *   沒有 `.wrapper`／`.content`，導覽列 `.trade__navigation` 在 `main` 之外，Vue app 掛在 `#app`。
 */

/**
 * 市集根元素（舊版 `#trade`、新版 `main.trade__main`）。
 * `:is()` 的權重取參數中最高者（`#trade` 的 id），所以換掉 `#trade` 後選擇器權重不變。
 */
export const TRADE_ROOT_SELECTOR = ':is(#trade, main.trade__main)';

/** 新版頁框中包住整頁（帳號列、導覽、市集、頁尾）的容器 */
export const NEXT_PAGE_FRAME_SELECTOR = '#app:has(> main.trade__main)';

/** 側邊欄騰出空間時要推開的頁面容器：舊版 `.content`、新版 `#app` */
export const PAGE_FRAME_SELECTOR = `.content, ${NEXT_PAGE_FRAME_SELECTOR}`;

/**
 * 樣式表用的新版頁框容器。舊版頁框的 `.wrapper` 裡也可能有空的 `#app`，所以限定為 `<body>` 直屬；
 * 不用 `:has()`，避免雙欄樣式在大量結果卡變動時多做選擇器失效檢查。
 */
export const NEXT_FRAME_APP_CSS_SELECTOR = 'body > #app';

/** 新版頁框的帳號列、官網導覽列（含市集分頁）與頁尾 */
export const NEXT_FRAME_ACCOUNT_BAR_SELECTOR = `${NEXT_FRAME_APP_CSS_SELECTOR} > .account-bar`;
export const NEXT_FRAME_NAV_SELECTOR = `${NEXT_FRAME_APP_CSS_SELECTOR} > nav.poe2-nav`;
export const NEXT_FRAME_FOOTER_SELECTOR = `${NEXT_FRAME_APP_CSS_SELECTOR} > footer.footer`;

/** 樣式表用的頁面容器（同 `PAGE_FRAME_SELECTOR`，但不用 `:has()`） */
export const PAGE_FRAME_CSS_SELECTOR = `.content, ${NEXT_FRAME_APP_CSS_SELECTOR}`;

/** 官方頁首所在的容器（自動隱藏頁首時遮罩掛在這裡）：舊版 `.wrapper`、新版 `#app` */
export const HEADER_HOST_SELECTOR = `.wrapper, ${NEXT_PAGE_FRAME_SELECTOR}`;

/** 雙欄版面限制最大寬度的容器：舊版 `.wrapper`（含 Logo 與 `#trade`）、新版 `main.trade__main` */
export const LAYOUT_WRAPPER_SELECTOR = '.wrapper, main.trade__main';

/** 官方關鍵字／道具懸浮卡容器（新版 `.popup-manager`、舊版 `#poe-popup-container`，皆掛在 `<body>` 直屬） */
export const OFFICIAL_POPUP_CONTAINER_SELECTORS = [
  'body > .popup-manager',
  'body > #poe-popup-container',
] as const;

export function queryTradeRoot(root: ParentNode = document): HTMLElement | null {
  return root.querySelector<HTMLElement>(TRADE_ROOT_SELECTOR);
}

/** 掛著官方 Vue app（`__vue_app__`）的元素：舊版 `#trade`、新版 `#app` */
export function queryTradeAppElement(root: ParentNode = document): Element | null {
  return root.querySelector('#trade') ?? root.querySelector(NEXT_PAGE_FRAME_SELECTOR);
}

export function queryPageFrame(root: ParentNode = document): HTMLElement | null {
  return (
    root.querySelector<HTMLElement>('.content') ??
    root.querySelector<HTMLElement>(NEXT_PAGE_FRAME_SELECTOR)
  );
}

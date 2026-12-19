/**
 * 官方頂部標頭自動收合樣式（單欄／雙欄共用）。
 *
 * 保留頂部中央官方 Logo，hover Logo 或標頭覆蓋層時再滑出 `#statusBar`、`.linkBack` 與 `.language-select`。
 * 新版頁框（pathofexile2.com）對應的是帳號列 `#app > .account-bar`；導覽列 `nav.poe2-nav` 只留下
 * 縮小的 Logo 與市集分頁（`.poe2-nav__breadcrumbs`），隱藏官網主選單。
 */
import { CONSOLE_RESULT_ONLY_ATTR } from './live-search-console-host-guard';
import {
  TWO_COLUMN_HEADER_BACKDROP_CLASS,
  TWO_COLUMN_HEADER_OPEN_ATTR,
  TWO_COLUMN_HIDE_HEADER_ATTR,
} from '@/utils/two-column-dom-contract';
import {
  NEXT_FRAME_ACCOUNT_BAR_SELECTOR,
  NEXT_FRAME_APP_CSS_SELECTOR,
  NEXT_FRAME_NAV_SELECTOR,
  OFFICIAL_POPUP_CONTAINER_SELECTORS,
} from '@/utils/trade-page-dom';
import { joinScopedSelectors } from '@/utils/trade-navigation-selectors';

const HIDE_HEADER_SCOPE = `html[${TWO_COLUMN_HIDE_HEADER_ATTR}="true"]:not([${CONSOLE_RESULT_ONLY_ATTR}="true"])`;
const HEADER_OPEN_SCOPE = `html[${TWO_COLUMN_HIDE_HEADER_ATTR}="true"][${TWO_COLUMN_HEADER_OPEN_ATTR}="true"]:not([${CONSOLE_RESULT_ONLY_ATTR}="true"])`;
/** 官方懸浮卡容器提升層級：高於雙欄左篩選欄（15）、回頂端鈕（26）與收合標頭（40～43），低於官方燈箱與 PoeXD 浮層 */
const OFFICIAL_POPUP_ELEVATED_Z_INDEX = 50;

function buildOfficialPopupLayerCss(scopes: readonly string[]): string {
  if (scopes.length === 0) return '';
  const selectors = scopes
    .map((scope) => joinScopedSelectors(scope, OFFICIAL_POPUP_CONTAINER_SELECTORS, ',\n    '))
    .join(',\n    ');
  return `
    ${selectors} {
      z-index: ${OFFICIAL_POPUP_ELEVATED_Z_INDEX} !important;
    }`;
}

export function buildAutoHideHeaderCss(extraPopupScopes: readonly string[] = []): string {
  return `${buildNextFrameHeaderCss()}
    /* 自動收合頂部官方標頭（單欄／雙欄共用；保留頂部中央官方 Logo，hover Logo 時顯示完整標頭） */
    ${HIDE_HEADER_SCOPE} .wrapper {
      position: relative !important;
    }

    ${HIDE_HEADER_SCOPE} .wrapper > #statusBar,
    ${HIDE_HEADER_SCOPE} .wrapper > .linkBack,
    ${HIDE_HEADER_SCOPE} .wrapper > .language-select {
      position: absolute !important;
      z-index: 42 !important;
      opacity: 0 !important;
      pointer-events: none !important;
      transition: opacity 0.16s ease, transform 0.16s ease !important;
    }

    ${HIDE_HEADER_SCOPE} .wrapper > #statusBar {
      top: 4px !important;
      left: 8px !important;
      transform: translateY(-16px) !important;
    }

    ${HIDE_HEADER_SCOPE} .wrapper > .linkBack {
      top: 45px !important;
      left: 8px !important;
      transform: translateY(-16px) !important;
    }

    ${HIDE_HEADER_SCOPE} .wrapper > .logo {
      position: absolute !important;
      top: 2px !important;
      left: 50% !important;
      width: auto !important;
      height: 36px !important;
      padding: 0 !important;
      margin: 0 !important;
      z-index: 43 !important;
      opacity: 1 !important;
      pointer-events: auto !important;
      transform: translateX(-50%) !important;
      transition: top 0.16s ease, height 0.16s ease !important;
    }

    ${HIDE_HEADER_SCOPE} .wrapper > .logo a {
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      width: auto !important;
      max-width: none !important;
      height: 100% !important;
      margin: 0 !important;
      padding: 0 !important;
    }

    ${HIDE_HEADER_SCOPE} .wrapper > .logo img {
      display: block !important;
      width: auto !important;
      height: 100% !important;
      max-width: 120px !important;
      max-height: 100% !important;
      object-fit: contain !important;
    }

    ${HIDE_HEADER_SCOPE} .wrapper > .language-select {
      top: 8px !important;
      right: 8px !important;
      transform: translateY(-16px) !important;
    }

    ${HIDE_HEADER_SCOPE} :is(.wrapper, ${NEXT_FRAME_APP_CSS_SELECTOR}) > .${TWO_COLUMN_HEADER_BACKDROP_CLASS} {
      position: absolute !important;
      top: 0 !important;
      left: 0 !important;
      right: 0 !important;
      height: 76px !important;
      z-index: 40 !important;
      background: oklch(0.095 0.004 250) !important;
      border-bottom: 1px solid oklch(0.32 0.012 250) !important;
      box-shadow: 0 6px 18px oklch(0 0 0 / 0.6) !important;
      opacity: 0 !important;
      pointer-events: none !important;
      transform: translateY(-100%) !important;
      transition: opacity 0.16s ease, transform 0.16s ease !important;
    }

    /* 留出頂部收合 Logo 的上緣空間；加在 #trade 而非固定高度 31px 的 .navigation，避免單欄模式擠壓搜尋分頁與搜尋框的原生間距 */
    ${HIDE_HEADER_SCOPE} #trade {
      padding-top: 8px !important;
    }

    ${HEADER_OPEN_SCOPE} :is(.wrapper, ${NEXT_FRAME_APP_CSS_SELECTOR}) > .${TWO_COLUMN_HEADER_BACKDROP_CLASS} {
      opacity: 1 !important;
      pointer-events: auto !important;
      transform: translateY(0) !important;
    }

    ${HEADER_OPEN_SCOPE} .wrapper > #statusBar,
    ${HEADER_OPEN_SCOPE} .wrapper > .linkBack,
    ${HEADER_OPEN_SCOPE} .wrapper > .language-select {
      opacity: 1 !important;
      pointer-events: auto !important;
      transform: translateY(0) !important;
    }

    ${HEADER_OPEN_SCOPE} .wrapper > .logo {
      top: 9px !important;
      height: 54px !important;
    }

    ${HEADER_OPEN_SCOPE} .wrapper > .logo img {
      max-width: 140px !important;
    }

    /* 官方關鍵字／道具懸浮卡容器（原生 z-index: 5）須高於雙欄左篩選欄（15）、回頂端鈕（26）與自動收合頂部（40～43），合併為單一規則 */
    ${buildOfficialPopupLayerCss([...extraPopupScopes, HIDE_HEADER_SCOPE])}
  `;
}

const NEXT_NAV = NEXT_FRAME_NAV_SELECTOR;

function buildNextFrameHeaderCss(): string {
  return `
    ${HIDE_HEADER_SCOPE} ${NEXT_FRAME_APP_CSS_SELECTOR} {
      position: relative !important;
    }

    ${HIDE_HEADER_SCOPE} ${NEXT_FRAME_ACCOUNT_BAR_SELECTOR} {
      position: absolute !important;
      top: 0 !important;
      left: 0 !important;
      right: 0 !important;
      margin: 0 !important;
      z-index: 42 !important;
      opacity: 0 !important;
      pointer-events: none !important;
      transform: translateY(-16px) !important;
      transition: opacity 0.16s ease, transform 0.16s ease !important;
    }

    /* 官方導覽列固定 150px 高、底圖以 100% 拉伸並建立 z-index 堆疊；收合時改成只剩市集分頁列的高度，
       並取消堆疊，讓 Logo 在標頭展開時仍高於遮罩 */
    ${HIDE_HEADER_SCOPE} ${NEXT_NAV} {
      display: block !important;
      height: auto !important;
      min-height: 0 !important;
      max-width: none !important;
      margin: 0 !important;
      padding: 8px 0 0 !important;
      z-index: auto !important;
      background: none !important;
    }

    ${HIDE_HEADER_SCOPE} ${NEXT_NAV} > .poe2-nav__nav-section {
      display: none !important;
    }

    ${HIDE_HEADER_SCOPE} ${NEXT_NAV} > .poe2-nav__logo-container {
      position: absolute !important;
      top: -14px !important;
      left: 50% !important;
      width: auto !important;
      height: 72px !important;
      margin: 0 !important;
      z-index: 43 !important;
      transform: translateX(-50%) !important;
      transition: top 0.16s ease, height 0.16s ease !important;
    }

    /* Logo 圖四周留白很多，所以容器比舊版 Logo 高；官方以 left/transform 置中，改成由容器置中 */
    ${HIDE_HEADER_SCOPE} ${NEXT_NAV} .poe2-nav__logo {
      position: static !important;
      display: block !important;
      width: auto !important;
      height: 100% !important;
      max-width: none !important;
      transform: none !important;
    }

    ${HIDE_HEADER_SCOPE} ${NEXT_NAV} > .poe2-nav__breadcrumbs {
      margin: 0 auto !important;
      padding-top: 0 !important;
      padding-bottom: 8px !important;
    }

    ${HEADER_OPEN_SCOPE} ${NEXT_FRAME_ACCOUNT_BAR_SELECTOR} {
      opacity: 1 !important;
      pointer-events: auto !important;
      transform: translateY(0) !important;
    }

    ${HEADER_OPEN_SCOPE} ${NEXT_NAV} > .poe2-nav__logo-container {
      top: -12px !important;
      height: 96px !important;
    }
  `;
}

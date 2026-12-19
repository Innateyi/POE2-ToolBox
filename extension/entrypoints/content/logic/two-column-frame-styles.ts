/**
 * 雙欄版面的頁框樣式：把整頁鎖在視窗高度內，讓市集根元素填滿剩餘空間，
 * 再由 `two-column-layout-styles` 把市集根元素切成左篩選欄與右結果欄。
 *
 * - 舊版頁框：`.container-fluid > .content > .wrapper > #trade`，頁尾 `.content > .bottom`。
 * - 新版頁框（pathofexile2.com）：`#app > .account-bar, nav.poe2-nav, main.trade__main, footer`。
 */
import {
  NEXT_FRAME_ACCOUNT_BAR_SELECTOR,
  NEXT_FRAME_APP_CSS_SELECTOR,
  NEXT_FRAME_FOOTER_SELECTOR,
  NEXT_FRAME_NAV_SELECTOR,
} from '@/utils/trade-page-dom';
import { TWO_COLUMN_HIDE_HEADER_ATTR } from '@/utils/two-column-dom-contract';

export function buildTwoColumnFrameCss(scope: string): string {
  return `
    /* 鎖定外層視窗為 100vh，避免出現最外層捲軸；改由左篩選欄與右結果欄各自獨立捲動 */
    ${scope},
    ${scope} body {
      height: 100vh !important;
      max-height: 100vh !important;
      overflow: hidden !important;
    }

    ${scope} .container-fluid {
      height: 100vh !important;
      max-height: 100vh !important;
      overflow: hidden !important;
      box-sizing: border-box !important;
    }

    ${scope} .content {
      height: 100vh !important;
      max-height: 100vh !important;
      overflow: hidden !important;
      display: flex !important;
      flex-direction: column !important;
      float: none !important;
      box-sizing: border-box !important;
    }

    ${scope} .content > .bottom {
      display: none !important;
    }

    ${scope} .wrapper {
      flex: 1 1 auto !important;
      min-height: 0 !important;
      height: 100% !important;
      width: 100% !important;
      /* 實際上限由控制器以 inline !important 寫在 .wrapper（不寫 <html> CSS 變數，避免整份文件樣式重算） */
      max-width: none !important;
      margin-inline: auto !important;
      display: flex !important;
      flex-direction: column !important;
      overflow: hidden !important;
      position: relative !important;
    }

    /* 未啟用收合頂部時保留官方原生 .logo 高度，避免雙欄導覽列與左上角絕對定位的 #statusBar／.linkBack 重疊 */
    ${scope} .wrapper > .logo {
      flex: 0 0 auto !important;
    }

    /* 新版頁框（pathofexile2.com）：#app 鎖定視窗高度，帳號列與導覽列保留原高度，市集主體填滿剩餘空間 */
    ${scope} ${NEXT_FRAME_APP_CSS_SELECTOR} {
      height: 100vh !important;
      max-height: 100vh !important;
      overflow: hidden !important;
      display: flex !important;
      flex-direction: column !important;
      box-sizing: border-box !important;
    }

    ${scope} ${NEXT_FRAME_ACCOUNT_BAR_SELECTOR},
    ${scope} ${NEXT_FRAME_NAV_SELECTOR} {
      flex: 0 0 auto !important;
    }

    ${scope} ${NEXT_FRAME_FOOTER_SELECTOR} {
      display: none !important;
    }

    /* 實際上限由控制器以 inline !important 寫在 main.trade__main */
    ${scope} ${NEXT_FRAME_APP_CSS_SELECTOR} > main.trade__main {
      margin-inline: auto !important;
    }

    /* 未收合頂部時，官方 Logo 會往下超出導覽列，留一點空間避免壓到結果工具列 */
    ${scope}:not([${TWO_COLUMN_HIDE_HEADER_ATTR}="true"]) ${NEXT_FRAME_APP_CSS_SELECTOR} > main.trade__main {
      padding-top: 24px !important;
    }

    /* 官方 .top 底部有 8px 內距（舊版頁框沒有），雙欄時會讓左欄底部按鈕列比舊版頁框高 8px */
    ${scope} main.trade__main > .top {
      margin: 0 !important;
      padding-bottom: 0 !important;
      max-width: none !important;
    }
  `;
}

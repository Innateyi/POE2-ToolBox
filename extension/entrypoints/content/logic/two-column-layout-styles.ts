/**
 * 寬螢幕雙欄版面的純 CSS 建構模組。
 *
 * - 雙欄宿主控件屬於 `visual-class-reset-contract.md` §2.2 的 Host-Native PoE Controls 例外：
 *   不隨 PoeXD 側邊欄主題（含亮色主題）變色，統一採用方角與官方暗黑／暖金 `oklch()` 色階融入市集。
 * - 為確保左右獨立捲動區與 PoeXD 側邊欄在 80～100 筆結果下皆維持流暢：
 *   1. 禁止使用 `backdrop-filter: blur(...)`（避免每幀 GPU readback 重繪）。
 *   2. 禁止在捲動容器上使用 `container-type: inline-size`（改由控制器僅於寬度變化時寫入 `data-*` 旗標）。
 *   3. 捲動容器套用 `contain` 與 `overscroll-behavior: contain`（避免對超大內捲動區加 `will-change: scroll-position` 造成 GPU 層重配尖峰）；左篩選欄與 sticky `.row.row-total` 採不透明深色底，右欄 `.results` 則維持透明以保留官方結果卡微透背景的視覺質感。
 *   4. 為防止觸發 Chromium Blink 無障礙樹崩潰（AXBlockFlowData::ComputeNeighborOnLine），結果列一律強制保持 visible 渲染且絕不使用離屏內容虛擬化屬性。
 */
import {
  TWO_COLUMN_COLLAPSED_WIDTH,
  TWO_COLUMN_COLUMN_GAP,
  TWO_COLUMN_DEFAULT_FILTER_WIDTH,
  TWO_COLUMN_SINGLE_ROW_SEARCH_BAR_BREAKPOINT,
} from '@/utils/two-column-layout';
import { PAGE_GUIDE_MOCK_ATTR } from '@/utils/trade-results-root';
import { CONSOLE_RESULT_ONLY_ATTR } from './live-search-console-host-guard';
import { buildAutoHideHeaderCss } from './two-column-header-styles';
import { buildTwoColumnFrameCss } from './two-column-frame-styles';
import { TRADE_ROOT_SELECTOR as TRADE_ROOT } from '@/utils/trade-page-dom';
import {
  OFFICIAL_TRADE_NAV_CHILD_SELECTOR,
  OFFICIAL_TRADE_NAV_NOT_SELECTOR,
  OFFICIAL_TRADE_NAV_TABLIST_SELECTORS,
  joinScopedSelectors,
} from '@/utils/trade-navigation-selectors';

import {
  TWO_COLUMN_ATTR,
  TWO_COLUMN_COLLAPSED_ATTR,
  TWO_COLUMN_SEARCH_BAR_ATTR,
  TWO_COLUMN_CONTROLS_ATTR,
  TWO_COLUMN_FILTERS_ATTR,
  TWO_COLUMN_SPLITTER_CLASS,
  TWO_COLUMN_COLLAPSE_BTN_CLASS,
  TWO_COLUMN_TOP_BTN_CLASS,
  TWO_COLUMN_RESULTS_HOST_ATTR,
} from '@/utils/two-column-dom-contract';
export * from '@/utils/two-column-dom-contract';

const ACTIVE_SCOPE = `html[${TWO_COLUMN_ATTR}="active"]:not([${CONSOLE_RESULT_ONLY_ATTR}="true"])`;
const COLLAPSED_SCOPE = `html[${TWO_COLUMN_ATTR}="active"][${TWO_COLUMN_COLLAPSED_ATTR}="true"]:not([${CONSOLE_RESULT_ONLY_ATTR}="true"])`;

const SINGLE_SEARCH_BAR_SCOPE = `${ACTIVE_SCOPE}[${TWO_COLUMN_SEARCH_BAR_ATTR}="single"]`;
const SINGLE_CONTROLS_SCOPE = `${ACTIVE_SCOPE}[${TWO_COLUMN_CONTROLS_ATTR}="single"]`;
const WIDE_FILTERS_SCOPE = `${ACTIVE_SCOPE}[${TWO_COLUMN_FILTERS_ATTR}="wide"]`;
const NARROW_FILTERS_SCOPE = `${ACTIVE_SCOPE}[${TWO_COLUMN_FILTERS_ATTR}="narrow"]`;

export function buildTwoColumnLayoutCss(): string {
  return `
    ${buildTwoColumnFrameCss(ACTIVE_SCOPE)}

    ${buildAutoHideHeaderCss([ACTIVE_SCOPE])}

    /* 僅雙欄模式隱藏官方導覽列底部的貫穿橫線，單純收合頂部時保留原生底線 */
    ${joinScopedSelectors(ACTIVE_SCOPE, OFFICIAL_TRADE_NAV_TABLIST_SELECTORS, ',\n    ')} {
      border-bottom: none !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} {
      flex: 1 1 auto !important;
      min-height: 0 !important;
      height: auto !important;
      margin-bottom: 0 !important;
      padding-bottom: 6px !important;
      display: grid !important;
      /* 實際左欄寬由控制器以 inline !important 寫在 #trade；此處僅為首次 sync 前的預設值 */
      grid-template-columns: ${TWO_COLUMN_DEFAULT_FILTER_WIDTH}px minmax(0, 1fr) !important;
      grid-template-rows: auto minmax(0, 1fr) !important;
      column-gap: ${TWO_COLUMN_COLUMN_GAP}px !important;
      align-items: stretch !important;
      max-width: none !important;
      width: 100% !important;
      overflow: hidden !important;
      box-sizing: border-box !important;
      position: relative !important;
    }

    ${ACTIVE_SCOPE} ${OFFICIAL_TRADE_NAV_CHILD_SELECTOR} {
      grid-column: 1 / -1 !important;
      grid-row: 1 !important;
      display: flow-root !important;
      height: auto !important;
      margin-bottom: 0 !important;
      /* 右內距由控制器依 .results 實際捲軸寬度（Chrome 6px／Firefox thin／macOS 疊加 0px）動態同步 */
      box-sizing: border-box !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .clear,
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > audio,
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top-btn {
      display: none !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .loader {
      grid-column: 2 !important;
      grid-row: 2 !important;
    }

    /* 預留給官方橫幅或頂部訊息列 */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > ${OFFICIAL_TRADE_NAV_NOT_SELECTOR}:not(.top):not(.results):not([${TWO_COLUMN_RESULTS_HOST_ATTR}="true"]):not(.clear):not(audio):not(.loader):not(.top-btn):not(.${TWO_COLUMN_TOP_BTN_CLASS}) {
      grid-column: 2 !important;
    }

    /* 左欄：不透明深色表面＋貼合剩餘視窗高度 */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top {
      grid-column: 1 !important;
      grid-row: 2 !important;
      position: relative !important;
      top: auto !important;
      z-index: 15 !important;
      width: 100% !important;
      height: 100% !important;
      max-height: 100% !important;
      min-height: 0 !important;
      display: flex !important;
      flex-direction: column !important;
      box-sizing: border-box !important;
      background: oklch(0.115 0.005 250) !important;
      border: none !important;
      overflow: visible !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top > .search-panel {
      display: flex !important;
      flex-direction: column !important;
      width: 100% !important;
      height: 100% !important;
      max-height: 100% !important;
      min-height: 0 !important;
      box-sizing: border-box !important;
    }

    /* 左欄頂部：物品名稱搜尋框與聯盟／伺服器／狀態選單（2 個或 3 個選單皆自動均分） */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar:not(.search-advanced) {
      flex: 0 0 auto !important;
      display: flex !important;
      flex-direction: column !important;
      gap: 6px !important;
      width: 100% !important;
      padding: 8px !important;
      box-sizing: border-box !important;
      background: oklch(0.115 0.005 250) !important;
      border-bottom: 1px solid oklch(0.24 0.008 250) !important;
      position: relative !important;
      z-index: 6 !important;
    }

    /* 停用官方 Bootstrap clearfix 偽元素，避免在 flex 容器內額外佔用左右／上下 gap */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar:not(.search-advanced)::before,
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar:not(.search-advanced)::after {
      display: none !important;
      content: none !important;
    }

    /* 官方原生 .search-left 為 display: table，長道具名會撐寬整列將右側選單推過雙欄中線；改為 block + min-width: 0 允許 flex 收縮 */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar:not(.search-advanced) .search-left,
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar:not(.search-advanced) .search-right {
      display: block !important;
      float: none !important;
      width: 100% !important;
      max-width: 100% !important;
      min-width: 0 !important;
      margin: 0 !important;
      padding: 0 !important;
      box-sizing: border-box !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar:not(.search-advanced) .search-left .multiselect {
      max-width: 100% !important;
      min-width: 0 !important;
      box-sizing: border-box !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar:not(.search-advanced) .search-right {
      display: flex !important;
      align-items: center !important;
      gap: 4px !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar:not(.search-advanced) .search-right > * {
      display: block !important;
      flex: 1 1 0 !important;
      width: auto !important;
      min-width: 0 !important;
      padding: 0 !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar:not(.search-advanced) .multiselect__select {
      width: 22px !important;
      padding: 4px 2px !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar:not(.search-advanced) .multiselect__tags {
      padding-right: 22px !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar:not(.search-advanced) .multiselect__single {
      display: block !important;
      max-width: 100% !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
      white-space: nowrap !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar:not(.search-advanced) .search-right .multiselect__content-wrapper {
      min-width: max-content !important;
      width: auto !important;
      max-width: 300px !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar:not(.search-advanced) .search-right > :last-child .multiselect__content-wrapper {
      left: auto !important;
      right: 0 !important;
    }

    /* 左欄寬度 >= 560px 時，將搜尋框與精簡的伺服器／聯盟／交易狀態選單併回同一列，僅在極窄時才換兩列 */
    ${SINGLE_SEARCH_BAR_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar:not(.search-advanced) {
      flex-direction: row !important;
      align-items: center !important;
      gap: 6px !important;
    }
    ${SINGLE_SEARCH_BAR_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar:not(.search-advanced) .search-left {
      flex: 1 1 0 !important;
      min-width: 170px !important;
      width: auto !important;
    }
    ${SINGLE_SEARCH_BAR_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar:not(.search-advanced) .search-left .multiselect__content-wrapper {
      min-width: ${TWO_COLUMN_SINGLE_ROW_SEARCH_BAR_BREAKPOINT - 16}px !important;
      width: 100% !important;
    }
    ${SINGLE_SEARCH_BAR_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar:not(.search-advanced) .search-right {
      flex: 0 1 auto !important;
      width: auto !important;
      max-width: 65% !important;
    }
    ${SINGLE_SEARCH_BAR_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar:not(.search-advanced) .search-right > * {
      flex: 0 1 auto !important;
      min-width: 96px !important;
      max-width: 132px !important;
    }

    /* 左欄主體：不透明底色＋GPU 合成層獨立捲動 */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar.search-advanced,
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar.search-advanced.search-advanced-hidden {
      display: block !important;
      flex: 1 1 auto !important;
      min-height: 0 !important;
      height: auto !important;
      max-height: none !important;
      width: 100% !important;
      background: oklch(0.115 0.005 250) !important;
      overflow-y: auto !important;
      overflow-x: hidden !important;
      overscroll-behavior: contain !important;
      contain: paint !important;
      padding: 8px !important;
      box-sizing: border-box !important;
      scrollbar-width: thin !important;
      scrollbar-color: oklch(0.36 0.01 250) transparent !important;
    }

    /*
     * 底部留白讓最下方詞綴選單有空間展開。放在捲動內容裡而不是 padding：
     * padding 會成為篩選區的最小高度，頂部變高（例如新版頁框未收合頂部）時會把底部按鈕列擠出視窗。
     */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar.search-advanced::after {
      content: '' !important;
      display: block !important;
      clear: both !important;
      height: clamp(280px, 42vh, 460px) !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-advanced-items {
      display: flex !important;
      flex-direction: column !important;
      gap: 10px !important;
      width: 100% !important;
      height: auto !important;
      padding: 0 !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-advanced-pane.blue,
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-advanced-pane.brown {
      float: none !important;
      width: 100% !important;
      max-width: 100% !important;
      min-width: 0 !important;
      padding: 0 !important;
      margin: 0 !important;
      display: flex !important;
      flex-direction: column !important;
      box-sizing: border-box !important;
    }

    /* 單欄堆疊時維持官網預設順序（屬性過濾在上、詞綴篩選在下），僅以間距區隔兩區 */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-advanced-pane + .search-advanced-pane {
      padding-top: 8px !important;
    }

    /* 以物易物（/exchange）單欄堆疊時，攤平兩側 pane 並將「賣家篩選（.filter-group.blue）」置底，排成：想要 → 持有 → 賣家篩選 */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-advanced-items.exchange > .search-advanced-pane {
      display: contents !important;
    }
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-advanced-items.exchange .filter-group {
      width: 100% !important;
      margin: 0 !important;
      box-sizing: border-box !important;
    }
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-advanced-items.exchange > .search-advanced-pane:nth-child(2) > .filter-group {
      padding-top: 8px !important;
      border-top: 1px solid oklch(0.24 0.008 250) !important;
    }
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-advanced-items.exchange .filter-group.blue {
      order: 2 !important;
      padding-top: 8px !important;
      border-top: 1px solid oklch(0.24 0.008 250) !important;
    }

    /* 左欄拉寬至 >= 920px 時，自動恢復「左屬性過濾（藍區）＋右詞綴篩選（棕區）」或以物易物「左想要＋賣家／右持有」雙區並排 */
    ${WIDE_FILTERS_SCOPE} ${TRADE_ROOT} > .top .search-panel > .search-bar:not(.search-advanced) .search-right > * {
      max-width: 156px !important;
    }
    ${WIDE_FILTERS_SCOPE} ${TRADE_ROOT} > .top .search-advanced-items {
      display: grid !important;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important;
      gap: 12px !important;
      align-items: start !important;
    }
    ${WIDE_FILTERS_SCOPE} ${TRADE_ROOT} > .top .search-advanced-pane + .search-advanced-pane {
      padding-top: 0 !important;
    }
    ${WIDE_FILTERS_SCOPE} ${TRADE_ROOT} > .top .search-advanced-items.exchange > .search-advanced-pane {
      display: flex !important;
      gap: 10px !important;
    }
    ${WIDE_FILTERS_SCOPE} ${TRADE_ROOT} > .top .search-advanced-items.exchange > .search-advanced-pane:nth-child(2) > .filter-group,
    ${WIDE_FILTERS_SCOPE} ${TRADE_ROOT} > .top .search-advanced-items.exchange .filter-group.blue {
      order: 0 !important;
      padding-top: 0 !important;
      border-top: none !important;
    }

    /* 左欄較窄時（< 460px）將藍區雙欄屬性列與以物易物賣家篩選改為單欄避免輸入框過擠 */
    ${NARROW_FILTERS_SCOPE} ${TRADE_ROOT} > .top .search-advanced-pane.blue .filter.filter-padded,
    ${NARROW_FILTERS_SCOPE} ${TRADE_ROOT} > .top .search-advanced-items.exchange .filter-group.blue .filter.filter-property {
      width: 100% !important;
      flex: 0 0 100% !important;
      float: none !important;
      margin-left: 0 !important;
    }

    /* 左欄底部固定操作列：極窄（< 480px）時精簡為 2 列（[搜尋][清除] + [啟動線上搜尋][送入主控台]），不佔 3 列 */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .controls {
      flex: 0 0 auto !important;
      display: flex !important;
      flex-direction: row !important;
      flex-wrap: wrap !important;
      align-items: center !important;
      gap: 6px !important;
      width: 100% !important;
      padding: 8px !important;
      margin: 0 !important;
      box-sizing: border-box !important;
      background: oklch(0.11 0.005 250) !important;
      border-top: 1px solid oklch(0.25 0.008 250) !important;
      position: relative !important;
      z-index: 4 !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .controls > .clear {
      display: none !important;
    }

    /* 將官網三段容器透明化，讓按鈕依寬度直接精準排成 1 列或 2 列 */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .controls .controls-left,
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .controls .controls-center,
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .controls .controls-right {
      display: contents !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .controls .search-btn {
      order: 0 !important;
      flex: 1 1 calc(100% - 88px) !important;
      width: auto !important;
      min-width: 120px !important;
      margin: 0 !important;
      white-space: nowrap !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .controls .clear-btn {
      order: 1 !important;
      flex: 0 0 auto !important;
      width: auto !important;
      min-width: 64px !important;
      margin: 0 !important;
      padding-inline: 12px !important;
      white-space: nowrap !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .controls .livesearch-btn {
      order: 2 !important;
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
      gap: 6px !important;
      flex: 1 1 120px !important;
      width: auto !important;
      min-width: 0 !important;
      margin: 0 !important;
      padding-inline: 10px !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
      white-space: nowrap !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .controls .livesearch-btn > span:not(.plus) {
      min-width: 0 !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
      white-space: nowrap !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .controls .livesearch-btn .plus {
      flex: 0 0 auto !important;
      float: none !important;
      margin: 0 !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .controls .poexd-send-to-console-btn {
      order: 3 !important;
      flex: 1 1 100px !important;
      width: auto !important;
      min-width: 0 !important;
      margin: 0 !important;
      padding-inline: 10px !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
      white-space: nowrap !important;
    }

    /* 左欄寬度 >= 480px 時，全部底部操作按鈕直接併成精簡單排 */
    ${SINGLE_CONTROLS_SCOPE} ${TRADE_ROOT} > .top .search-panel > .controls {
      flex-wrap: nowrap !important;
    }
    ${SINGLE_CONTROLS_SCOPE} ${TRADE_ROOT} > .top .search-panel > .controls .livesearch-btn {
      order: 0 !important;
      flex: 0 1 auto !important;
    }
    ${SINGLE_CONTROLS_SCOPE} ${TRADE_ROOT} > .top .search-panel > .controls .poexd-send-to-console-btn {
      order: 1 !important;
      flex: 0 1 auto !important;
    }
    ${SINGLE_CONTROLS_SCOPE} ${TRADE_ROOT} > .top .search-panel > .controls .search-btn {
      order: 2 !important;
      flex: 1 1 110px !important;
      min-width: 84px !important;
    }
    ${SINGLE_CONTROLS_SCOPE} ${TRADE_ROOT} > .top .search-panel > .controls .clear-btn {
      order: 3 !important;
      flex: 0 0 auto !important;
    }

    /* 雙欄模式下改由分隔線上的收合按鈕控制整個左側篩選欄，隱藏官網原本的上下展開／收合鈕 */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top .search-panel > .controls .toggle-search-btn {
      display: none !important;
    }

    /* 右欄：動態標記包裝層以 display: contents 穿透（防禦未來官網改版包層） */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} [${TWO_COLUMN_RESULTS_HOST_ATTR}="true"] {
      display: contents !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results:not([${PAGE_GUIDE_MOCK_ATTR}]) {
      grid-column: 2 !important;
      grid-row: 2 !important;
      min-width: 0 !important;
      min-height: 0 !important;
      width: 100% !important;
      height: 100% !important;
      max-width: none !important;
      max-height: 100% !important;
      margin: 0 !important;
      padding-right: 0 !important;
      box-sizing: border-box !important;
      background: transparent !important;
      overflow-y: auto !important;
      overflow-x: hidden !important;
      overscroll-behavior: contain !important;
      scrollbar-gutter: stable !important;
      contain: strict !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results:not([${PAGE_GUIDE_MOCK_ATTR}])::-webkit-scrollbar {
      width: 6px !important;
      height: 6px !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results:not([${PAGE_GUIDE_MOCK_ATTR}])::-webkit-scrollbar-track {
      background: transparent !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results:not([${PAGE_GUIDE_MOCK_ATTR}])::-webkit-scrollbar-thumb {
      background: oklch(0.36 0.01 250) !important;
      border-radius: 3px !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results:not([${PAGE_GUIDE_MOCK_ATTR}])::-webkit-scrollbar-thumb:hover {
      background: oklch(0.48 0.014 250) !important;
    }

    @supports not selector(::-webkit-scrollbar) {
      ${ACTIVE_SCOPE} ${TRADE_ROOT} .results:not([${PAGE_GUIDE_MOCK_ATTR}]) {
        scrollbar-width: thin !important;
        scrollbar-color: oklch(0.36 0.01 250) transparent !important;
      }
    }

    /* 結果頂部總數／排序／看板列：純不透明深色底（避免毛玻璃濾鏡重繪），滿寬固定於右欄頂端，
       高度對齊左欄單列搜尋列（51px）並將頂部按鈕下移置中，避免操作左上排列／排序鈕時誤觸上方收合 Logo */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results > .row.row-total {
      position: sticky !important;
      top: 0 !important;
      z-index: 12 !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      width: 100% !important;
      min-height: 51px !important;
      max-width: none !important;
      margin: 0 !important;
      padding: 10px 0 !important;
      box-sizing: border-box !important;
      background: oklch(0.115 0.005 250) !important;
      border-bottom: 1px solid oklch(0.24 0.008 250) !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results > .row.row-total > .poexd-total-controls,
    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results > .row.row-total > .poexd-board-quick-filters,
    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results > .row.row-total > .layout-btn {
      top: 10px !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results > .controls {
      width: 100% !important;
      max-width: 1520px !important;
      margin: 0 auto 24px !important;
      box-sizing: border-box !important;
    }

    /* 沉浸模式（immersion）與以物易物（exchange）：保留官方 1520px 上限並置中 */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results:not(.compact) .resultset {
      width: 100% !important;
      max-width: 1520px !important;
      margin: 0 auto 12px !important;
    }

    /* 看板官方頁內嵌賣家列：依單／雙欄寬度與結果列對齊 */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results > poexd-result-board-seller-strip {
      width: 100% !important;
      max-width: 1520px !important;
      margin: 6px auto !important;
      box-sizing: border-box !important;
    }
    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results.compact:not(.two) > poexd-result-board-seller-strip {
      max-width: 920px !important;
    }

    /* Blink a11y crash prevention: keep result & exchange rows visible */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results:not([${PAGE_GUIDE_MOCK_ATTR}]) .resultset > .row,
    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results:not([${PAGE_GUIDE_MOCK_ATTR}]) .resultset.exchange > .row.exchange {
      content-visibility: visible !important;
      scroll-margin-top: 52px !important;
    }

    /* 以物易物結果列：確保在窄右欄下三段欄位可彈性收縮不溢出 */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results .resultset.exchange > .row.exchange {
      width: 100% !important;
      box-sizing: border-box !important;
    }
    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results .resultset.exchange > .row.exchange > .left,
    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results .resultset.exchange > .row.exchange > .middle,
    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results .resultset.exchange > .row.exchange > .right {
      min-width: 0 !important;
    }

    /* 單欄 compact：強制維持 1 列 1 張卡片（防止寬螢幕超過 1840px 時 flex-wrap 誤折成 2 欄） */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results.compact:not(.two) .resultset {
      display: flex !important;
      flex-direction: column !important;
      flex-wrap: nowrap !important;
      align-items: center !important;
      width: 100% !important;
      max-width: none !important;
      margin: 0 0 12px !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results.compact:not(.two) .resultset > .row {
      flex: 0 0 auto !important;
      width: 100% !important;
      max-width: 920px !important;
      box-sizing: border-box !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }

    /* 雙欄 compact-two：一律尊重使用者選擇的 2 欄版面（不因右欄較窄而擅自切回單欄），
       改用 CSS Grid 鎖定左右等寬等高（上限 1520px、單卡最高 760px）；
       停用此模式的 content-visibility 避免雙卡並排捲動時高度重算抖動，並讓 .row.controls（「讀取更多」）橫跨雙欄 */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results.two .resultset {
      display: grid !important;
      grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
      align-items: stretch !important;
      width: 100% !important;
      max-width: 1520px !important;
      margin: 0 auto 12px !important;
    }
    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results.two .resultset > .row:not(.controls) {
      width: 100% !important;
      max-width: 760px !important;
      min-width: 0 !important;
      box-sizing: border-box !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
      content-visibility: visible !important;
      contain: layout style !important;
    }
    ${ACTIVE_SCOPE} ${TRADE_ROOT} .results.two .resultset > .row.controls {
      grid-column: 1 / -1 !important;
      width: 100% !important;
      max-width: none !important;
      box-sizing: border-box !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
      border-left: none !important;
      content-visibility: visible !important;
    }

    /* 右下角「回到結果頂端」按鈕（市集原生暗黑方角＋暖金風格，不跟隨 PoeXD 主題） */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .${TWO_COLUMN_TOP_BTN_CLASS} {
      position: absolute !important;
      right: 18px !important;
      bottom: 18px !important;
      z-index: 26 !important;
      width: 32px !important;
      height: 32px !important;
      padding: 0 !important;
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
      border-radius: 0 !important;
      border: 1px solid oklch(0.387 0 0) !important;
      background: oklch(0.245 0.006 250 / 0.96) !important;
      color: oklch(0.858 0.068 82.8) !important;
      box-shadow: inset 0 1px 0 oklch(1 0 0 / 0.05), 0 4px 12px oklch(0 0 0 / 0.5) !important;
      cursor: pointer !important;
      opacity: 0 !important;
      pointer-events: none !important;
      transform: translateY(8px) !important;
      transition: opacity 0.14s ease, transform 0.14s ease, background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .${TWO_COLUMN_TOP_BTN_CLASS}[data-visible="true"] {
      opacity: 1 !important;
      pointer-events: auto !important;
      transform: translateY(0) !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .${TWO_COLUMN_TOP_BTN_CLASS}:hover {
      background: oklch(0.295 0.006 250) !important;
      border-color: oklch(0.52 0.04 76) !important;
      color: oklch(0.95 0.025 82) !important;
    }

    /* 分隔線拖曳拉桿與收合按鈕（市集原生暗黑方角＋暖金風格） */
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top > .${TWO_COLUMN_SPLITTER_CLASS} {
      position: absolute !important;
      top: 0 !important;
      /* 拉桿寬度為 gap + 4px；中心對準 gap 正中央（+gap/2）時右緣位於 +(gap + 2) */
      right: -${TWO_COLUMN_COLUMN_GAP + 2}px !important;
      width: ${TWO_COLUMN_COLUMN_GAP + 4}px !important;
      height: 100% !important;
      cursor: col-resize !important;
      z-index: 25 !important;
      display: flex !important;
      align-items: flex-start !important;
      justify-content: center !important;
      touch-action: none !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top > .${TWO_COLUMN_SPLITTER_CLASS}::before {
      content: '' !important;
      position: absolute !important;
      top: 0 !important;
      bottom: 0 !important;
      left: 50% !important;
      width: 2px !important;
      transform: translateX(-50%) !important;
      background: transparent !important;
      transition: background-color 0.15s ease !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top > .${TWO_COLUMN_SPLITTER_CLASS}:hover::before,
    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top > .${TWO_COLUMN_SPLITTER_CLASS}[data-resizing="true"]::before {
      background: oklch(0.654 0.055 78 / 0.85) !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top > .${TWO_COLUMN_SPLITTER_CLASS} > .${TWO_COLUMN_COLLAPSE_BTN_CLASS} {
      position: relative !important;
      margin-top: 8px !important;
      width: 20px !important;
      height: 36px !important;
      padding: 0 !important;
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
      border-radius: 0 !important;
      border: 1px solid oklch(0.387 0 0) !important;
      background: oklch(0.245 0.006 250 / 0.96) !important;
      color: oklch(0.858 0.068 82.8) !important;
      cursor: pointer !important;
      box-shadow: 0 2px 6px oklch(0 0 0 / 0.45) !important;
      transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease !important;
      z-index: 2 !important;
    }

    ${ACTIVE_SCOPE} ${TRADE_ROOT} > .top > .${TWO_COLUMN_SPLITTER_CLASS} > .${TWO_COLUMN_COLLAPSE_BTN_CLASS}:hover {
      background: oklch(0.295 0.006 250) !important;
      border-color: oklch(0.52 0.04 76) !important;
      color: oklch(0.95 0.025 82) !important;
    }

    /* 左側篩選欄收合狀態：縮成滿高窄直條，結果區幾乎吃滿全寬 */
    ${COLLAPSED_SCOPE} ${TRADE_ROOT} > .top {
      width: ${TWO_COLUMN_COLLAPSED_WIDTH}px !important;
      height: 100% !important;
      overflow: visible !important;
    }

    ${COLLAPSED_SCOPE} ${TRADE_ROOT} > .top > .search-panel {
      display: none !important;
    }

    ${COLLAPSED_SCOPE} ${TRADE_ROOT} > .top > .${TWO_COLUMN_SPLITTER_CLASS} {
      inset: 0 !important;
      right: 0 !important;
      width: 100% !important;
      cursor: pointer !important;
    }

    ${COLLAPSED_SCOPE} ${TRADE_ROOT} > .top > .${TWO_COLUMN_SPLITTER_CLASS}::before {
      display: none !important;
    }

    ${COLLAPSED_SCOPE} ${TRADE_ROOT} > .top > .${TWO_COLUMN_SPLITTER_CLASS} > .${TWO_COLUMN_COLLAPSE_BTN_CLASS} {
      margin-top: 8px !important;
      width: 22px !important;
      height: 36px !important;
    }
  `;
}

/**
 * 統一管理所有結果增強 `<style>` 註冊與清理。
 *
 * 顏色一律用 oklch()（主題契約不允許原始 hex 色碼）。
 * 清理一律透過 `removeTradeResultStyle` 保護導覽示意結果列。
 */
import { RESULT_MOD_ENGLISH_SUBTITLE_CLASS } from '@/utils/market-result-translator';
import { PAGE_GUIDE_REVEAL_ATTR } from '@/utils/page-guide-reveal';
import { buildResultModHighlightCss } from '@/utils/result-mod-highlight';
import { PAGE_GUIDE_MOCK_ATTR, removeTradeResultStyle } from '@/utils/trade-results-root';
import {
  RESULT_SIMILAR_MARK_ATTR,
  SIMILAR_SEARCH_BUTTON_CSS,
  SIMILAR_SEARCH_MARKS_CSS,
} from './similar-search-styles';
import { buildItemNormalizerCss } from './result-item-normalizer-styles';
import { SORT_CONTROLS_CSS } from './result-sort-styles';
import { TRADE_ROOT_SELECTOR } from '@/utils/trade-page-dom';

export const RESULT_LEFT_ACTIONS_CLASS = 'poexd-left-actions';
export const RESULT_LEFT_ACTIONS_SECONDARY_CLASS = 'poexd-left-actions--secondary';
export const RESULT_LEFT_ACTION_BUTTON_CLASS = 'poexd-left-actions-btn';
export const RESULT_PIN_BUTTON_CLASS = 'poexd-pin-btn';
export const RESULT_PINNED_ROW_CLASS = 'poexd-row-pinned';
export const RESULT_POB_COPY_BUTTON_CLASS = 'poexd-pob-copy-btn';
export const RESULT_EXTERNAL_LINKS_CLASS = 'poexd-result-links';
export const RESULT_EXTERNAL_LINK_BUTTON_CLASS = 'poexd-result-link-btn';
export const RESULT_MOD_QUICK_FILTER_HOST_CLASS = 'poexd-result-mod-host';
export const RESULT_MOD_QUICK_FILTER_ACTIONS_CLASS = 'poexd-result-mod-actions';
export const RESULT_MOD_QUICK_FILTER_BUTTON_CLASS = 'poexd-result-mod-btn';
export const RESULT_MOD_QUICK_FILTER_GROUP_ATTR = 'data-poexd-quick-group';
export const RESULT_MOD_QUICK_FILTER_OFFSET_VAR = '--poexd-result-mod-quick-filter-offset';
export const RESULT_MOD_RANGES_ATTR = 'data-poexd-result-mod-ranges';
export const RESULT_MOD_HOVER_GUIDE_ATTR = 'data-poexd-result-mod-hover-guide';

/** Lucide `pin` 的 path（與 Sidebar 導覽列的 `Pin` 圖示相同；注入頁面的 DOM 不能用 Vue 元件） */
export const PIN_ICON_PATHS = [
  'M12 17v5',
  'M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z',
] as const;

const PIN_ICON_MASK = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='black' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>${PIN_ICON_PATHS.map((d) => `<path d='${d}'/>`).join('')}</svg>`,
)}")`;

const LEGACY_NORMALIZER_STYLE_ID = 'poexd-normalized-stats-style';

export type ResultEnhancementStyleKey =
  | 'left-actions'
  | 'pin'
  | 'pob-copy'
  | 'similar-search-button'
  | 'similar-search-marks'
  | 'external-links'
  | 'mod-highlight'
  | 'mod-hover-guide'
  | 'mod-affix-popover'
  | 'mod-quick-filter'
  | 'mod-ranges'
  | 'price-comparison'
  | 'hover-card'
  | 'item-normalizer'
  | 'sort-controls';

interface StyleEntry {
  readonly id: string;
  readonly content: string;
  readonly legacyIds?: readonly string[];
}

function buildResultAttrScopedSelector(attr: string, resultsVariant: string, tail: string): string {
  return `html[${attr}="on"] ${TRADE_ROOT_SELECTOR} .results${resultsVariant}:not([${PAGE_GUIDE_MOCK_ATTR}]) ${tail},
      ${TRADE_ROOT_SELECTOR} .results${resultsVariant}[${PAGE_GUIDE_MOCK_ATTR}][${attr}="on"] ${tail}`;
}

function buildResultModRangesCss(): string {
  const scope = (resultsVariant: string, tail: string) =>
    buildResultAttrScopedSelector(RESULT_MOD_RANGES_ATTR, resultsVariant, tail);
  const fadeBackdrop = (direction: 'right' | 'left') =>
    `linear-gradient(to ${direction}, transparent 0%, oklch(0.14 0 0 / 0.92) 10px, oklch(0.14 0 0 / 0.92) 100%)`;
  const inactiveMod = `.item-mod:not(:hover):not([${PAGE_GUIDE_REVEAL_ATTR}]):not(.poexd-filter-mod-highlight)`;
  const activeMod = `.item-mod:is(:hover, [${PAGE_GUIDE_REVEAL_ATTR}])`;
  const activeBackdropMod = `${activeMod}:not(.poexd-filter-mod-highlight)`;

  return `
      ${scope('', '.item-mod > .lc.l')} {
        opacity: 1 !important;
        visibility: visible !important;
        white-space: nowrap !important;
      }

      ${scope('', '.item-mod > .lc.l .d')} {
        display: inline !important;
        opacity: 0.78 !important;
      }

      ${scope('', `${activeMod} > .lc.l .d`)} {
        opacity: 1 !important;
      }

      ${scope('.compact', `${inactiveMod} > .lc.l`)} {
        padding-left: 12px !important;
        background: ${fadeBackdrop('right')} !important;
      }

      ${scope('.compact', `${activeBackdropMod} > .lc.l`)} {
        padding-left: 5px !important;
        background: oklch(0.14 0 0 / 0.96) !important;
      }

      ${scope(':not(.compact)', `${inactiveMod} > .lc.l`)} {
        padding-right: 12px !important;
        background: ${fadeBackdrop('left')} !important;
      }

      ${scope(':not(.compact)', `${activeBackdropMod} > .lc.l`)} {
        padding-right: 5px !important;
        background: oklch(0.14 0 0 / 0.96) !important;
      }
    `;
}

function buildResultModHoverGuideCss(): string {
  const scope = (resultsVariant: string, tail: string) =>
    buildResultAttrScopedSelector(RESULT_MOD_HOVER_GUIDE_ATTR, resultsVariant, tail);
  const hoverMod = `.item-mod:not(.poexd-filter-mod-highlight):is(:hover, [${PAGE_GUIDE_REVEAL_ATTR}])`;
  const accentBar = 'inset 3px 0 0 oklch(0.858 0.068 82.8 / 0.68)';

  return `
      ${scope('', '.item-mod:not(.poexd-filter-mod-highlight)')} {
        position: relative !important;
        isolation: isolate !important;
      }

      ${scope('', `${hoverMod}::before`)} {
        content: '' !important;
        position: absolute !important;
        inset: -1px 0 !important;
        z-index: -1 !important;
        background: oklch(0.858 0.068 82.8 / 0.085) !important;
        box-shadow: ${accentBar} !important;
        pointer-events: none !important;
      }

      ${scope('.compact', `${hoverMod}::before`)} {
        inset: -1px 0 -1px -8px !important;
      }

      /* 找相似標記列已有左側 3px 語意豎線，懸停時保留橫帶但不重複疊加暖金左線；精簡模式本體已左移 -8px，橫帶齊平本體左緣避免雙倍位移 */
      ${scope('', `${hoverMod}[${RESULT_SIMILAR_MARK_ATTR}]::before`)} {
        box-shadow: none !important;
      }

      ${scope('.compact', `${hoverMod}[${RESULT_SIMILAR_MARK_ATTR}]::before`)} {
        inset: -1px 0 !important;
      }

      /* 讓 hover 狀態下 .lc.l 底色與暖金橫帶融合（無論是否啟用常駐數值範圍皆不出現深色破塊） */
      ${scope('.compact', `${hoverMod} > .lc.l`)},
      ${scope(':not(.compact)', `${hoverMod} > .lc.l`)},
      html[${RESULT_MOD_HOVER_GUIDE_ATTR}="on"][${RESULT_MOD_RANGES_ATTR}="on"] ${TRADE_ROOT_SELECTOR} .results.compact:not([${PAGE_GUIDE_MOCK_ATTR}]) ${hoverMod} > .lc.l,
      html[${RESULT_MOD_HOVER_GUIDE_ATTR}="on"][${RESULT_MOD_RANGES_ATTR}="on"] ${TRADE_ROOT_SELECTOR} .results:not(.compact):not([${PAGE_GUIDE_MOCK_ATTR}]) ${hoverMod} > .lc.l,
      ${TRADE_ROOT_SELECTOR} .results.compact[${PAGE_GUIDE_MOCK_ATTR}][${RESULT_MOD_HOVER_GUIDE_ATTR}="on"][${RESULT_MOD_RANGES_ATTR}="on"] ${hoverMod} > .lc.l,
      ${TRADE_ROOT_SELECTOR} .results:not(.compact)[${PAGE_GUIDE_MOCK_ATTR}][${RESULT_MOD_HOVER_GUIDE_ATTR}="on"][${RESULT_MOD_RANGES_ATTR}="on"] ${hoverMod} > .lc.l {
        background: oklch(0.185 0.012 82 / 0.96) !important;
      }

      /* 沉浸模式下 .lc.l 位於左緣（left: 0），補上同色左線避免蓋掉 ::before 或找相似標記的左側指示條 */
      ${scope(':not(.compact)', `${hoverMod}:not([${RESULT_SIMILAR_MARK_ATTR}]) > .lc.l`)} {
        box-shadow: ${accentBar} !important;
      }

      ${scope(':not(.compact)', `${hoverMod}[${RESULT_SIMILAR_MARK_ATTR}] > .lc.l`)} {
        box-shadow: inset 3px 0 0 var(--poexd-similar-mark-color) !important;
      }

      /* 已命中篩選高亮的詞綴列：不覆寫原色系與外框，僅以極輕純白微提亮標示目前懸停列（多條連續高亮時仍可辨識焦點） */
      ${scope('', '.item-mod.poexd-filter-mod-highlight')} {
        position: relative !important;
        isolation: isolate !important;
      }

      ${scope('', `.item-mod.poexd-filter-mod-highlight:is(:hover, [${PAGE_GUIDE_REVEAL_ATTR}])::before`)} {
        content: '' !important;
        position: absolute !important;
        inset: 0 !important;
        z-index: -1 !important;
        background: oklch(1 0 0 / 0.065) !important;
        pointer-events: none !important;
      }
    `;
}

function buildResultModAffixPopoverCss(): string {
  return `
      /* 官方詞綴前／後綴範圍（.lc.l）與階級名稱（.lc.r）僅供檢視、無點擊互動；穿透點擊避免遮擋 .s.lc 排序觸發 */
      .results .item-mod > .lc.l,
      .results .item-mod > .lc.r {
        pointer-events: none !important;
      }

      /* 懸停列拉高堆疊層級（低於雙欄固定表頭 z-index: 12），讓上方浮動詞綴名稱不被前一條詞綴遮住 */
      .results .item-mod:is(:hover, [${PAGE_GUIDE_REVEAL_ATTR}]) {
        position: relative !important;
        z-index: 10 !important;
      }

      /* 詞綴名稱（.lc.r）浮出於該列正上方靠右對齊，沉浸／精簡／雙欄、長複合詞或中英並列皆不擋本行詞綴與 +和/-不 */
      .results .item-mod:hover > .lc.r:has(.d:not(:empty)) {
        position: absolute !important;
        top: auto !important;
        bottom: calc(100% + 3px) !important;
        left: auto !important;
        right: 6px !important;
        z-index: 12 !important;
        width: max-content !important;
        max-width: calc(100% - 12px) !important;
        padding: 2px 8px !important;
        background: oklch(0.155 0.006 250 / 0.96) !important;
        border: 1px solid oklch(0.42 0.025 76 / 0.88) !important;
        border-radius: 0 !important;
        box-shadow: 0 4px 12px oklch(0 0 0 / 0.55) !important;
        text-align: right !important;
        white-space: normal !important;
        line-height: 1.35 !important;
      }
    `;
}

const STYLE_REGISTRY: Record<ResultEnhancementStyleKey, StyleEntry> = {
  'left-actions': {
    id: 'poexd-result-left-actions-style',
    content: `
      .${RESULT_LEFT_ACTIONS_CLASS} {
        position: absolute !important;
        top: 8px !important;
        left: 44px !important;
        z-index: 2 !important;
        display: flex !important;
        align-items: center !important;
        gap: 4px !important;
        height: 30px !important;
        opacity: 0 !important;
        visibility: hidden !important;
        pointer-events: none !important;
        transition: opacity 0.12s ease, visibility 0.12s ease !important;
      }

      /* 次要列：左欄底部、官方複製／以此搜尋鈕（bottom 8px、高 30px）正上方 */
      .${RESULT_LEFT_ACTIONS_CLASS}.${RESULT_LEFT_ACTIONS_SECONDARY_CLASS} {
        top: auto !important;
        bottom: 42px !important;
        left: 8px !important;
        height: 20px !important;
      }

      /* compact-two 左欄只有 100px：主要列從 40px 起、間距收窄，避免蓋到物品名稱 */
      .results.compact.two .${RESULT_LEFT_ACTIONS_CLASS}:not(.${RESULT_LEFT_ACTIONS_SECONDARY_CLASS}) {
        left: 40px !important;
        gap: 3px !important;
      }

      .results.compact.two .${RESULT_LEFT_ACTIONS_CLASS}:not(.${RESULT_LEFT_ACTIONS_SECONDARY_CLASS}) .${RESULT_LEFT_ACTION_BUTTON_CLASS} {
        padding: 0 3px !important;
      }

      .row:hover .${RESULT_LEFT_ACTIONS_CLASS},
      .row[${PAGE_GUIDE_REVEAL_ATTR}] .${RESULT_LEFT_ACTIONS_CLASS},
      .${RESULT_LEFT_ACTIONS_CLASS}:has(:focus-visible) {
        opacity: 1 !important;
        visibility: visible !important;
        pointer-events: auto !important;
      }

      .${RESULT_LEFT_ACTION_BUTTON_CLASS} {
        appearance: none !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        height: 20px !important;
        padding: 0 5px !important;
        margin: 0 !important;
        border-radius: 0 !important;
        border: 1px solid oklch(0.387 0 0) !important;
        background: oklch(0.252 0 0 / 0.96) !important;
        font-family: FontinSmallcaps, Verdana, Arial, Helvetica, sans-serif !important;
        font-size: 11px !important;
        line-height: 1 !important;
        letter-spacing: 0.03em !important;
        cursor: pointer !important;
        white-space: nowrap !important;
        transition: border-color 0.12s ease !important;
      }
    `,
  },
  pin: {
    id: 'poexd-result-pin-style',
    content: `
      .${RESULT_PIN_BUTTON_CLASS} {
        order: 0 !important;
        color: oklch(0.858 0.068 82.8) !important;
      }

      .${RESULT_PIN_BUTTON_CLASS}:hover,
      .${RESULT_PIN_BUTTON_CLASS}[aria-pressed='true'] {
        border-color: oklch(0.58 0.08 82.8) !important;
      }

      /* 已釘選時圖示填滿 */
      .${RESULT_PIN_BUTTON_CLASS}[aria-pressed='true'] svg {
        fill: currentColor;
      }

      /*
       * 標記掛在物品圖示容器上：官方已經使用 \`.left::after\`，覆寫它會讓官方 hover 按鈕位移；
       * \`.iconContainer\` 本身是 relative，官方也沒有使用它的偽元素
       */
      .row.${RESULT_PINNED_ROW_CLASS} > .left .iconContainer::after {
        content: '';
        position: absolute;
        right: 0;
        bottom: 0;
        z-index: 1;
        width: 14px;
        height: 14px;
        background-color: oklch(0.858 0.068 82.8);
        -webkit-mask: ${PIN_ICON_MASK} center / contain no-repeat;
        mask: ${PIN_ICON_MASK} center / contain no-repeat;
        pointer-events: none;
      }
    `,
  },
  'similar-search-button': {
    id: 'poexd-result-similar-search-button-style',
    content: SIMILAR_SEARCH_BUTTON_CSS,
  },
  'similar-search-marks': {
    id: 'poexd-result-similar-search-marks-style',
    content: SIMILAR_SEARCH_MARKS_CSS,
  },
  'pob-copy': {
    id: 'poexd-result-pob-copy-style',
    content: `
      .${RESULT_POB_COPY_BUTTON_CLASS} {
        order: 1 !important;
        color: oklch(0.858 0.068 82.8) !important;
      }

      .${RESULT_POB_COPY_BUTTON_CLASS}:hover {
        border-color: oklch(0.58 0.08 82.8) !important;
      }
    `,
  },
  'external-links': {
    id: 'poexd-result-external-links-style',
    content: `
      .${RESULT_EXTERNAL_LINKS_CLASS} {
        order: 2 !important;
        display: flex !important;
        align-items: center !important;
        gap: 4px !important;
        margin: 0 !important;
      }

      .${RESULT_EXTERNAL_LINK_BUTTON_CLASS} {
        color: oklch(0.82 0.03 240) !important;
      }

      .${RESULT_EXTERNAL_LINK_BUTTON_CLASS}:hover {
        border-color: oklch(0.58 0.06 240) !important;
      }
    `,
  },
  'mod-highlight': {
    id: 'poexd-filter-mod-highlight-style',
    content: buildResultModHighlightCss(),
  },
  'mod-quick-filter': {
    id: 'poexd-result-mod-quick-filter-style',
    content: `
      .${RESULT_MOD_QUICK_FILTER_HOST_CLASS} {
        position: relative !important;
      }

      .${RESULT_MOD_QUICK_FILTER_ACTIONS_CLASS} {
        position: absolute !important;
        right: 6px !important;
        top: 50% !important;
        transform: translateY(-50%) !important;
        /* 只需高過本條詞綴文字；不可高於官方下拉選單（z-index: 5） */
        z-index: 1 !important;
        display: inline-flex !important;
        align-items: center !important;
        gap: 4px !important;
        padding: 0 !important;
        border-radius: 0 !important;
        background: transparent !important;
        box-shadow: none !important;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.12s ease;
      }

      .${RESULT_MOD_QUICK_FILTER_HOST_CLASS}:hover > .${RESULT_MOD_QUICK_FILTER_ACTIONS_CLASS},
      .${RESULT_MOD_QUICK_FILTER_HOST_CLASS}[${PAGE_GUIDE_REVEAL_ATTR}] > .${RESULT_MOD_QUICK_FILTER_ACTIONS_CLASS} {
        opacity: 1 !important;
        pointer-events: auto !important;
      }

      .${RESULT_MOD_QUICK_FILTER_HOST_CLASS}:has(> .${RESULT_MOD_ENGLISH_SUBTITLE_CLASS}) > .${RESULT_MOD_QUICK_FILTER_ACTIONS_CLASS} {
        top: 0 !important;
        transform: none !important;
      }

      ${TRADE_ROOT_SELECTOR} .results.compact .${RESULT_MOD_QUICK_FILTER_HOST_CLASS}:has(> .${RESULT_MOD_ENGLISH_SUBTITLE_CLASS}) > .${RESULT_MOD_QUICK_FILTER_ACTIONS_CLASS} {
        top: -1px !important;
      }

      ${TRADE_ROOT_SELECTOR} .results:not(.compact) .${RESULT_MOD_QUICK_FILTER_HOST_CLASS}:has(> .${RESULT_MOD_ENGLISH_SUBTITLE_CLASS}) > .${RESULT_MOD_QUICK_FILTER_ACTIONS_CLASS} {
        top: 1.5px !important;
      }

      ${TRADE_ROOT_SELECTOR} .results.compact .${RESULT_MOD_QUICK_FILTER_HOST_CLASS}:hover > .lc.l,
      ${TRADE_ROOT_SELECTOR} .results.compact .${RESULT_MOD_QUICK_FILTER_HOST_CLASS}[${PAGE_GUIDE_REVEAL_ATTR}] > .lc.l {
        right: var(${RESULT_MOD_QUICK_FILTER_OFFSET_VAR}, 78px) !important;
      }

      .${RESULT_MOD_QUICK_FILTER_BUTTON_CLASS} {
        appearance: none !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        height: 19px !important;
        padding: 0 6px !important;
        border-radius: 0 !important;
        border: 1px solid oklch(0.387 0 0) !important;
        background: oklch(0.252 0 0 / 0.96) !important;
        color: oklch(0.858 0.068 82.8) !important;
        box-shadow: inset 0 1px 0 oklch(1 0 0 / 0.06) !important;
        font-family: 'Segoe UI', 'Microsoft JhengHei UI', 'Microsoft JhengHei', 'PingFang TC', system-ui, sans-serif !important;
        font-size: 11px !important;
        font-weight: 400 !important;
        line-height: normal !important;
        letter-spacing: 0.02em !important;
        cursor: pointer !important;
        white-space: nowrap !important;
        transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease !important;
      }

      .${RESULT_MOD_QUICK_FILTER_BUTTON_CLASS}[${RESULT_MOD_QUICK_FILTER_GROUP_ATTR}="and"] {
        background: oklch(0.285 0.055 246 / 0.96) !important;
        border-color: oklch(0.45 0.075 268) !important;
        color: oklch(0.913 0 0) !important;
      }

      .${RESULT_MOD_QUICK_FILTER_BUTTON_CLASS}[${RESULT_MOD_QUICK_FILTER_GROUP_ATTR}="and"]:hover:not(:disabled) {
        background: oklch(0.345 0.075 246) !important;
        border-color: oklch(0.58 0.08 260) !important;
        color: oklch(0.96 0.03 83) !important;
      }

      .${RESULT_MOD_QUICK_FILTER_BUTTON_CLASS}[${RESULT_MOD_QUICK_FILTER_GROUP_ATTR}="not"] {
        background: oklch(0.255 0.052 20 / 0.96) !important;
        border-color: oklch(0.43 0.082 22) !important;
        color: oklch(0.89 0.04 80) !important;
      }

      .${RESULT_MOD_QUICK_FILTER_BUTTON_CLASS}[${RESULT_MOD_QUICK_FILTER_GROUP_ATTR}="not"]:hover:not(:disabled) {
        background: oklch(0.325 0.078 20) !important;
        border-color: oklch(0.56 0.105 22) !important;
        color: oklch(0.96 0.03 83) !important;
      }

      .${RESULT_MOD_QUICK_FILTER_BUTTON_CLASS}:disabled {
        opacity: 0.55 !important;
        cursor: progress !important;
      }
    `,
  },
  'mod-ranges': {
    id: 'poexd-result-mod-ranges-style',
    content: buildResultModRangesCss(),
  },
  'mod-hover-guide': {
    id: 'poexd-result-mod-hover-guide-style',
    content: buildResultModHoverGuideCss(),
  },
  'mod-affix-popover': {
    id: 'poexd-result-mod-affix-popover-style',
    content: buildResultModAffixPopoverCss(),
  },
  'price-comparison': {
    id: 'poexd-price-comparison-style',
    content: `
      .poexd-price-comparison {
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        gap: 6px !important;
        padding: 5px 10px !important;
        margin: 4px 0 !important;
        /* 結果列價格換算維持原本預設外觀，不隨擴充主題變色 */
        background-color: oklch(0.2393 0 0);
        border: 1px solid oklch(0.3715 0 0);
        font-size: 14px !important;
        line-height: 1.25 !important;
        white-space: nowrap;
      }
      .poexd-price-comparison-icon {
        display: block !important;
        width: 24px !important;
        height: 24px !important;
        flex-shrink: 0 !important;
        object-fit: contain !important;
      }
      .results.compact .poexd-price-comparison {
        display: inline-flex !important;
        gap: 4px !important;
        height: 20px !important;
        padding: 0 6px !important;
        margin: 0 6px 0 0 !important;
        font-size: 11px !important;
        line-height: 1 !important;
      }
      .results.compact .poexd-price-comparison-icon {
        width: 16px !important;
        height: 16px !important;
      }
      /* 換算價對照卡：每種主要通貨一行，最下方為匯率來源 */
      .poexd-converted-price-card {
        display: flex;
        flex-direction: column;
        gap: 6px;
        min-width: 160px;
      }
      .poexd-converted-price-card-row {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 13px;
        white-space: nowrap;
      }
      .poexd-converted-price-card-row img {
        display: block;
        width: 20px;
        height: 20px;
        flex-shrink: 0;
        object-fit: contain;
      }
      .poexd-converted-price-card-source {
        padding-top: 6px;
        border-top: 1px solid oklch(0.92 0.01 80 / 0.1);
        font-size: 11px;
        color: oklch(0.72 0.01 80);
      }
    `,
  },
  'hover-card': {
    id: 'poexd-hover-card-style',
    content: `
      /* 自訂懸停卡（pointer-events: none 確保絕不阻擋點擊官方 .s[data-field] 觸發排序） */
      .poexd-hover-card {
        position: fixed;
        z-index: 99999;
        pointer-events: none;
        max-width: min(320px, calc(100vw - 16px));
        box-sizing: border-box;
        padding: 10px 12px;
        background: oklch(0.155 0.006 250 / 0.98);
        border: 1px solid oklch(0.92 0.01 80 / 0.16);
        border-radius: 2px;
        box-shadow: 0 12px 28px oklch(0 0 0 / 0.72);
        color: oklch(0.92 0.012 80);
        font-family: Verdana, Arial, Helvetica, sans-serif;
        font-size: 12.5px;
        line-height: 1.4;
        font-variant-numeric: tabular-nums;
        text-align: left;
      }
    `,
  },
  'item-normalizer': {
    id: 'poexd-normalized-stats-style-v2',
    legacyIds: [LEGACY_NORMALIZER_STYLE_ID],
    content: buildItemNormalizerCss(),
  },
  'sort-controls': {
    id: 'poexd-result-sort-controls-style',
    content: SORT_CONTROLS_CSS,
  },
};

const PAGE_GUIDE_STYLE_KEYS: readonly ResultEnhancementStyleKey[] = [
  'left-actions',
  'pin',
  'similar-search-button',
  'pob-copy',
  'external-links',
  'mod-highlight',
  'mod-quick-filter',
  'mod-ranges',
  'mod-hover-guide',
  'mod-affix-popover',
  'price-comparison',
];

const ALL_STYLE_KEYS: readonly ResultEnhancementStyleKey[] = Object.keys(
  STYLE_REGISTRY,
) as ResultEnhancementStyleKey[];

function resolveDoc(doc?: Document): Document | undefined {
  return doc ?? (typeof document !== 'undefined' ? document : undefined);
}

export function ensureResultEnhancementStyle(key: ResultEnhancementStyleKey, doc?: Document): void {
  const targetDoc = resolveDoc(doc);
  if (!targetDoc) return;
  const entry = STYLE_REGISTRY[key];
  if (targetDoc.getElementById(entry.id)) return;
  entry.legacyIds?.forEach((legacyId) => targetDoc.getElementById(legacyId)?.remove());
  const style = targetDoc.createElement('style');
  style.id = entry.id;
  style.textContent = entry.content;
  (targetDoc.head ?? targetDoc.documentElement)?.appendChild(style);
}

export function removeResultEnhancementStyle(key: ResultEnhancementStyleKey, doc?: Document): void {
  const targetDoc = resolveDoc(doc);
  if (!targetDoc) return;
  const entry = STYLE_REGISTRY[key];
  removeTradeResultStyle(entry.id, targetDoc);
  entry.legacyIds?.forEach((legacyId) => removeTradeResultStyle(legacyId, targetDoc));
}

export function removeAllResultEnhancementStyles(doc?: Document): void {
  for (const key of ALL_STYLE_KEYS) {
    removeResultEnhancementStyle(key, doc);
  }
}

/**
 * 一次注入導覽示意結果列所需的結果強化樣式。
 * 導覽的示意結果列在還沒搜尋過的頁面上也要長得和真的一樣。
 */
export function ensureResultEnhancementStyles(doc?: Document): void {
  for (const key of PAGE_GUIDE_STYLE_KEYS) {
    ensureResultEnhancementStyle(key, doc);
  }
}

/**
 * 純 CSS + `<html>` data 屬性驅動的結果增強共用語意 Adapter：
 * 集中管理開關狀態、樣式掛載與清理，避免各純樣式結果增強重複實作相同生命週期。
 */
export class ResultStyleAttributeAdapter {
  private enabled = false;

  constructor(
    private readonly doc: Document,
    private readonly styleKey: ResultEnhancementStyleKey,
    private readonly rootAttr: string,
  ) {}

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (enabled) {
      this.apply();
    } else {
      this.clear();
    }
  }

  apply(): void {
    if (!this.enabled) return;
    ensureResultEnhancementStyle(this.styleKey, this.doc);
    this.doc.documentElement?.setAttribute(this.rootAttr, 'on');
  }

  cleanup(): void {
    this.enabled = false;
    this.clear();
  }

  private clear(): void {
    this.doc.documentElement?.removeAttribute(this.rootAttr);
    removeResultEnhancementStyle(this.styleKey, this.doc);
  }
}

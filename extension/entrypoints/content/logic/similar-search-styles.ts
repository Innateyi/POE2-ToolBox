/**
 * 找相似在官方結果列上的按鈕、Similarity 標章與詞綴／屬性標記樣式（注入到頁面 `<head>`）。
 * 按鈕與標記分開管理，離開合成批次只移除標記樣式，不影響常駐的「相似」按鈕。
 */
export const RESULT_SIMILAR_BUTTON_CLASS = 'poexd-similar-btn';
export const RESULT_SIMILAR_BADGE_CLASS = 'poexd-similar-badge';
export const RESULT_SIMILAR_MARK_ATTR = 'data-poexd-similar-mark';
export const RESULT_SIMILAR_LOCATE_CLASS = 'poexd-similar-locate';

const MET = 'oklch(0.72 0.15 150)';
const WITHIN = 'oklch(0.8 0.13 85)';
const MISSING = 'oklch(0.65 0.18 25)';
/** 本身沒達到、套用 Craft Plan 後達到（PoE 1）：與缺少的紅色區分 */
const CRAFTABLE = 'oklch(0.74 0.12 300)';

export const SIMILAR_SEARCH_BUTTON_CSS = `
  .${RESULT_SIMILAR_BUTTON_CLASS} {
    /* 釘選鈕是 0：固定排在釘選之後，不受開關模組的先後影響 */
    order: 1 !important;
    color: oklch(0.8 0.1 230) !important;
  }
  .${RESULT_SIMILAR_BUTTON_CLASS}:hover {
    border-color: oklch(0.55 0.1 230) !important;
  }
`;

export const SIMILAR_SEARCH_MARKS_CSS = `
  .${RESULT_SIMILAR_BADGE_CLASS} {
    display: inline-block;
    margin-top: 4px;
    padding: 1px 6px;
    border-radius: 0;
    border: 1px solid currentColor;
    font-size: 11px;
    line-height: 16px;
    font-weight: 600;
    background: oklch(0 0 0 / 0.55);
    white-space: nowrap;
  }
  .${RESULT_SIMILAR_BADGE_CLASS}[data-level="high"] { color: ${MET}; }
  .${RESULT_SIMILAR_BADGE_CLASS}[data-level="mid"] { color: ${WITHIN}; }
  .${RESULT_SIMILAR_BADGE_CLASS}[data-level="low"] { color: ${MISSING}; }
  [${RESULT_SIMILAR_MARK_ATTR}] {
    box-shadow: inset 3px 0 0 var(--poexd-similar-mark-color);
    background-image: linear-gradient(90deg, color-mix(in oklch, var(--poexd-similar-mark-color) 22%, transparent), transparent 70%);
  }
  /* 精簡模式比照 bar 篩選高亮與懸停橫帶：以負左外距抵銷左內距，使 3px 語意豎線落在 -8px 且詞綴首字齊平不重疊 */
  .results.compact .item-mod[${RESULT_SIMILAR_MARK_ATTR}],
  .results.compact .item-property[${RESULT_SIMILAR_MARK_ATTR}] {
    padding-left: 8px;
    margin-left: -8px;
  }
  /* 附加屬性列（.itemPopupAdditional）為右靠浮層或橫排 flex 格，僅補左內距避免豎線貼字，不用負外距以免擠壓鄰格 */
  .results .itemPopupAdditional [${RESULT_SIMILAR_MARK_ATTR}] {
    padding-left: 6px;
  }
  [${RESULT_SIMILAR_MARK_ATTR}="met"] { --poexd-similar-mark-color: ${MET}; }
  [${RESULT_SIMILAR_MARK_ATTR}="within"] { --poexd-similar-mark-color: ${WITHIN}; }
  [${RESULT_SIMILAR_MARK_ATTR}="missing"] { --poexd-similar-mark-color: ${MISSING}; }
  [${RESULT_SIMILAR_MARK_ATTR}="craftable"] {
    --poexd-similar-mark-color: ${CRAFTABLE};
    background-image: repeating-linear-gradient(135deg, color-mix(in oklch, ${CRAFTABLE} 18%, transparent) 0 4px, transparent 4px 8px);
  }
  .${RESULT_SIMILAR_BADGE_CLASS}[data-craft="true"] {
    border-style: dashed;
    cursor: help;
  }
  .resultset .row.${RESULT_SIMILAR_LOCATE_CLASS} {
    outline: 2px solid oklch(0.858 0.068 82.8);
    outline-offset: -2px;
    transition: outline-color 0.3s;
  }
`;

import {
  RESULT_MOD_HOVER_GUIDE_ATTR,
  ResultStyleAttributeAdapter,
} from './result-enhancement-styles';

/**
 * 搜尋結果懸停詞綴橫向對齊高亮：
 * 透過 `html[data-poexd-result-mod-hover-guide="on"]` 與集中式樣式表在懸停 `.item-mod` 時顯示
 * 柔和橫帶與左側暖金指示線，不動結果列 DOM、零版面抖動，方便從左側詞綴橫向對齊右側階級與快捷按鈕。
 */
export class ResultModHoverGuideAdapter extends ResultStyleAttributeAdapter {
  constructor(doc: Document) {
    super(doc, 'mod-hover-guide', RESULT_MOD_HOVER_GUIDE_ATTR);
  }
}

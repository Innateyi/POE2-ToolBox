import { RESULT_MOD_RANGES_ATTR, ResultStyleAttributeAdapter } from './result-enhancement-styles';

/**
 * 搜尋結果詞綴數值範圍常駐顯示：
 * 透過 `html[data-poexd-result-mod-ranges="on"]` 與集中式樣式表展開官方 `.lc.l .d` 數值範圍，
 * 不動結果列 DOM 也不干擾官方 `.lc.r` 的錨點定位。
 */
export class ResultModRangesAdapter extends ResultStyleAttributeAdapter {
  constructor(doc: Document) {
    super(doc, 'mod-ranges', RESULT_MOD_RANGES_ATTR);
  }
}

import { defineContentScript } from 'wxt/utils/define-content-script';
import {
  POE2_SPA_SITE_MATCH_PATTERNS,
  POE2_SPA_TRADE_EXCLUDE_PATTERNS,
  watchTradeRouteBoundary,
} from '@/utils/trade-route-boundary';

/**
 * PoE 2 專屬網域整站是同一個單頁應用，從 `/home` 等頁面點進市集不會重新載入，
 * 市集頁的 content script 因此不會注入。這支在 `document_start` 監看市集以外的頁面，
 * 點擊市集連結時阻斷 SPA 路由改走原生整頁導航，程式化導航或上一頁進入時則兜底重載。
 */
export default defineContentScript({
  matches: [...POE2_SPA_SITE_MATCH_PATTERNS],
  excludeMatches: [...POE2_SPA_TRADE_EXCLUDE_PATTERNS],
  runAt: 'document_start',
  main(ctx) {
    ctx.onInvalidated(watchTradeRouteBoundary({ insideTrade: false }));
  },
});

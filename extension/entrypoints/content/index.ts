import '@/assets/main.css';
import { getPoeVersion } from '@/utils/trade-context';
import { isPoe2OnlyTradeHost, TRADE_PAGE_MATCH_PATTERNS } from '@/utils/trade-realms';
import { runLogic } from './logic/runtime';
import { waitForDocumentBoundary } from '@/utils/trade-interstitial-classifier';
import { listenPoeEvent } from '@/utils/event-contracts';
import { watchTradeRouteBoundary } from '@/utils/trade-route-boundary';

export default defineContentScript({
  matches: [...TRADE_PAGE_MATCH_PATTERNS],
  runAt: 'document_start', // 需提早執行以注入 API 攔截器
  cssInjectionMode: 'ui',

  async main(ctx) {
    const boundary = await waitForDocumentBoundary(document, window.location);
    if (boundary === 'challenge') {
      console.log(
        '[PoeXD] Cloudflare challenge / interstitial document detected; passing through.',
      );
      return;
    }

    // PoE 2 專屬網域整站為單頁應用：離開市集頁時攔截連結改走原生導航或兜底重載，讓官網其他路由不帶擴充
    if (isPoe2OnlyTradeHost(window.location.hostname)) {
      ctx.onInvalidated(
        watchTradeRouteBoundary({
          insideTrade: true,
          subscribe: (onChange) => listenPoeEvent('poexd-history-changed', onChange),
        }),
      );
    }
    await runLogic(ctx, getPoeVersion());
  },
});

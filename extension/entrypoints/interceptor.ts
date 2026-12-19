import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import {
  classifyTradeDocumentSync,
  waitForDocumentBoundary,
} from '@/utils/trade-interstitial-classifier';
import { bootstrapBridge, type MainWorldBridge } from './main-world/bridge-bootstrap';
import { initDomTagger, syncDomTaggerRoute } from './main-world/dom-tagger';
import { initCriteriaOverlayAdapter } from './main-world/criteria-overlay-adapter';
import { initPageGuideDemoAdapter } from './main-world/page-guide-demo-adapter';
import { initNetworkObserver } from './main-world/network-observer';
import { initOfficialLiveSearchAdapter } from './main-world/official-livesearch-adapter';
import { initOfficialSimilarSearchAdapter } from './main-world/official-similar-search-adapter';
import { initPoeRuntimeMutation } from './main-world/poe-runtime-mutation';
import { initPoeRuntimeReader } from './main-world/poe-runtime-reader';
import {
  createPinyinTableReceiver,
  installSmartSearchDropdownTakeover,
} from './main-world/smart-search-dropdown-takeover';
import { initTradeRequestIdle } from './main-world/trade-request-idle';

export function runInterceptorBootstrap(options?: {
  documentObj?: Document;
  windowObj?: Window;
}): MainWorldBridge | null {
  const doc = options?.documentObj || (typeof document !== 'undefined' ? document : undefined);
  const win = options?.windowObj || (typeof window !== 'undefined' ? window : undefined);

  // 同步 defensive gate：若此時已判定為 challenge，立即 abort
  const initialStatus = classifyTradeDocumentSync(doc, win?.location);
  if (initialStatus === 'challenge') {
    console.warn(
      '[PoeXD] Cloudflare challenge detected in Main World. Aborting interceptor bootstrap.',
    );
    return null;
  }

  // 同步執行 bootstrapBridge，確保此時 document.currentScript 處於原始 execution context
  const bridge = bootstrapBridge({
    windowObj: win,
    documentObj: doc,
    onRouteSync: syncDomTaggerRoute,
  });

  if (!bridge) {
    return null;
  }

  if (win?.location?.href) initTradeRequestIdle(win.location.href);
  initNetworkObserver(bridge);
  initPoeRuntimeReader(bridge);
  initPoeRuntimeMutation(bridge);
  initCriteriaOverlayAdapter(bridge);
  initPageGuideDemoAdapter(bridge);
  initOfficialLiveSearchAdapter(bridge);
  initOfficialSimilarSearchAdapter(bridge);
  initDomTagger(bridge);
  if (doc) {
    const pinyinTable = createPinyinTableReceiver();
    bridge.addListener('poexd-smart-search-pinyin-table', pinyinTable.receive);
    installSmartSearchDropdownTakeover(doc, { getPhonetic: pinyinTable.current });
  }

  return bridge;
}

export default defineUnlistedScript(() => {
  runInterceptorBootstrap();
});

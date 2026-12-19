import { defineContentScript } from 'wxt/utils/define-content-script';
import { extensionMessaging } from '@/utils/extension-protocol';
import { loadExtensionJson } from '@/utils/extension-json-cache';
import { detectBrowserLocale } from '@/utils/locale-resolution';
import {
  MARKET_TRANSLATION_MATCH_PATTERNS,
  postMarketTranslationMessage,
} from '@/utils/market-translation-protocol';
import { startMarketTranslationRuntime } from '@/utils/market-translation-runtime';

/**
 * 市集漢化 isolated world 腳本（ADR-0012）：
 * 僅負責接線瀏覽器環境與 WXT 生命週期，實際協調邏輯位於 `utils/market-translation-runtime.ts`。
 */
export default defineContentScript({
  matches: MARKET_TRANSLATION_MATCH_PATTERNS,
  runAt: 'document_start',
  main(ctx) {
    // On PoE2 trade2 pages, yield DOM translation to our Unified Single-Engine i18n
    // (unified-i18n.content.ts) backed by the 1.0.0.5.3 trilingual dict so there is zero DOM fighting.
    const pathLower = (window.location.pathname || '').toLowerCase();
    const hostLower = (window.location.hostname || '').toLowerCase();
    if (pathLower.includes('/trade2') || hostLower.includes('pathofexile2.com')) {
      return;
    }
    const stopPromise = startMarketTranslationRuntime({
      doc: document,
      hostname: window.location.hostname,
      pathname: window.location.pathname,
      browserLocale: detectBrowserLocale(),
      readStorage: (keys) => chrome.storage.local.get([...keys]),
      subscribeStorage: (handler) => {
        const listener = (changes: Record<string, { newValue?: unknown }>, areaName: string) => {
          if (areaName !== 'local') return;
          handler(changes);
        };
        chrome.storage.onChanged?.addListener(listener);
        return () => chrome.storage.onChanged?.removeListener(listener);
      },
      loadJson: loadExtensionJson,
      post: (message) => postMarketTranslationMessage(window, message),
      subscribe: (handler) => {
        const listener = (event: MessageEvent) => {
          if (event.source === window) handler(event.data);
        };
        window.addEventListener('message', listener);
        return () => window.removeEventListener('message', listener);
      },
      requestLiveRefresh: (request) =>
        extensionMessaging.sendMessage('marketTranslation:refresh', request),
    });
    ctx.onInvalidated(() => {
      void stopPromise.then((stop) => stop());
    });
  },
});

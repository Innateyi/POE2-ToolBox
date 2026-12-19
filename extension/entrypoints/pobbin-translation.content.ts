import { defineContentScript } from 'wxt/utils/define-content-script';
import { extensionMessaging } from '@/utils/extension-protocol';
import { detectBrowserLocale } from '@/utils/locale-resolution';
import { startPobbinTranslation } from '@/utils/pobbin-translator';

/**
 * pobb.in 分享頁漢化腳本：
 * 僅在開啟市集漢化與 pobb.in 分享頁漢化偏好、且目標顯示語系為繁中／簡中時啟用；
 * 否則直接結束，不修改頁面。
 */
export default defineContentScript({
  matches: ['https://pobb.in/*'],
  runAt: 'document_idle',
  main(_ctx) {
    // Yielded to Unified Single-Engine Trilingual Translator (unified-i18n.content.ts)
    // to guarantee strictly one translator owns pobb.in DOM with zero competing mutations.
  },
});

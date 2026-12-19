import { mkdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';
import { attachCssImportHotReload } from './lib/dev/css-import-watcher';

// See https://wxt.dev/api/config.html
/**
 * `pnpm dev` 開啟的瀏覽器設定：
 * - 固定設定檔並保留變更，手動通過一次 Cloudflare 驗證後就能沿用（不自動化繞過）。
 * - 固定遠端除錯埠，讓 `pnpm e2e` 以 CDP 連上同一個瀏覽器做 E2E。
 * 個人調整可放在 gitignore 的 `web-ext.config.ts`。
 */
const E2E_PROFILE_DIR = resolve('.wxt/chrome-e2e-profile');
mkdirSync(E2E_PROFILE_DIR, { recursive: true });

/**
 * 固定 Chromium 擴充 ID 的公鑰（公開資訊，非機密）。
 * 只用於開發與 GitHub Release 的自行安裝版；商店版必須移除，由商店指派 ID。
 */
const CHROMIUM_PUBLIC_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA38lV1t8dnLyIqWAW0nmMfS8tsCj8qvQRIjH/JGvKwEvFI7mSGmzON564dYdlnR2fROnIFvkCthkPXdAidfYaFQ6/2PsgEC9UmnFybomH/MSmS0rnS5ZbWL7gYhxzE/TN0v5oN1kx7SR78jNyuZ+3xC1cGM2goPhYNVmSYCo3oxtnRyjHSkOtgZIwuuLsIs31G1Mxlk/93yH77EfH1XywImWtxn/xyzf86GDOyAMJNuZgDySVCoOTOkjfn9Vi3hSCKHtTdHpLxvMsJQbONckLisMhByoRn0zmKbOpVeFCUQAVvxqZ1dClDugZKXADN6uEHhNbFhy3qA6pjjRzSl77sQIDAQAB';

/** `POEXD_STORE_BUILD=1` 時產生商店上架用建置（不含 key） */
const IS_STORE_BUILD = process.env.POEXD_STORE_BUILD === '1';

const GECKO_ID = 'poexd-trade-helper@yehshune';

/**
 * 清掉 dev 設定檔裡的 service worker 儲存區（註冊資料與腳本快取）。
 *
 * 固定設定檔加固定擴充 ID 時，Chrome 重啟後會直接沿用設定檔裡快取的 background service worker，
 * 不重讀磁碟；改 manifest 版本號也不會讓它重新註冊（已實測）。快取的舊版若記錄著上一次的
 * dev server 埠，就連不上這次的 dev server，content script 永遠不會被註冊（市集頁沒有任何介面）。
 * 開瀏覽器前先清掉儲存區，Chrome 只能從磁碟上的建置重新註冊。
 * Cookie（含 Cloudflare 驗證）存在別處，不受影響。
 */
async function clearCachedServiceWorkers(profileDir: string): Promise<void> {
  await rm(resolve(profileDir, 'Default', 'Service Worker'), { recursive: true, force: true });
}

const TRADE_SITE_MATCHES = [
  '*://*.pathofexile.com/*',
  '*://*.pathofexile2.com/*',
  '*://*.pathofexile.tw/*',
];

const UNIFIED_I18N_WAR_MATCHES = [
  '*://*.pathofexile.com/*',
  '*://*.pathofexile2.com/*',
  '*://*.pathofexile.tw/*',
  '*://poe.ninja/*',
  '*://pobb.in/*',
  '*://*.pobb.in/*',
  '*://poe2scout.com/*',
  '*://*.poe2scout.com/*',
  '*://maxroll.gg/*',
  '*://mobalytics.gg/*',
  '*://*.filterblade.xyz/*',
  '*://*.craftofexile.com/*',
];

export default defineConfig({
  modules: ['@wxt-dev/module-vue'],
  // Chrome / Edge / Firefox 一律使用 MV3，共用同一套權限模型
  manifestVersion: 3,
  zip: {
    // 排除建置產物、測試覆蓋率與既有壓縮檔，避免 sources.zip 誤包 dist/release/*.zip 形成多層巢狀壓縮
    excludeSources: ['dist/**', 'coverage/**', '**/*.zip', '**/*.7z', '**/*.crx', '**/*.xpi'],
  },
  webExt: {
    chromiumProfile: E2E_PROFILE_DIR,
    keepProfileChanges: true,
    // web-ext 以 --remote-debugging-pipe 控制瀏覽器，chromiumPort 不會開出 TCP 埠，需另外指定
    chromiumArgs: [`--remote-debugging-port=${process.env.POEXD_CDP_PORT ?? 9222}`],
    startUrls: [
      process.env.POEXD_E2E_START_URL ?? 'https://www.pathofexile.com/trade2/search/poe2',
    ],
  },
  vite: () => ({
    plugins: [tailwindcss()],
    build: {
      // 擴充 HTML 頁面從本機載入，共用 chunk 含同步多語系 UI 字典與 Vue 執行期（約 514 kB）
      chunkSizeWarningLimit: 1000,
      rolldownOptions: {
        checks: {
          // Vue SFC、Tailwind v4 與 WXT unimport 皆為 JS 外掛，建置時間主要落在外掛回呼屬正常現象
          bundlerTimings: false,
        },
      },
    },
  }),
  hooks: {
    // dev server 啟動後、瀏覽器開啟前觸發。Firefox 每次以暫時附加元件載入，沒有快取問題
    'server:started': async (wxt, server) => {
      attachCssImportHotReload(server);
      const profileDir = wxt.config.webExt.config?.chromiumProfile;
      if (wxt.config.browser === 'firefox' || !profileDir) return;
      try {
        await clearCachedServiceWorkers(profileDir);
      } catch (error) {
        // 多半是上一個 dev 瀏覽器還沒關閉、檔案被鎖住
        wxt.logger.warn(
          '無法清除 dev 設定檔的 service worker 快取，Chrome 可能執行舊版 background；' +
            '請關閉先前的 dev 瀏覽器後重啟，或在瀏覽器按 Alt+R 重新載入擴充。',
          error,
        );
      }
    },
  },
  // version 由 package.json 提供，不在此重複定義
  manifest: ({ browser }) => {
    const isFirefox = browser === 'firefox';
    return {
      ...(!isFirefox && !IS_STORE_BUILD ? { key: CHROMIUM_PUBLIC_KEY } : {}),
      default_locale: 'en',
      name: '__MSG_extName__',
      description: '__MSG_extDescription__',
      // alarms：Market Analytics 定時同步售出紀錄（ADR-0025），不會觸發權限提示
      permissions: ['storage', 'unlimitedStorage', 'alarms'],
      // Minimal host_permissions strictly covering supported PoE2 trade & ecosystem sites
      host_permissions: [
        'https://*.pathofexile.com/*',
        'https://*.pathofexile2.com/*',
        'https://*.pathofexile.tw/*',
        'https://web.poecdn.com/*',
        'https://webtw.poecdn.com/*',
        'https://poe.ninja/*',
        'https://pobb.in/*',
        'https://poe2scout.com/*',
        // P2 (V5) 最小站点权限：仅 PoE2 分区（maxroll.gg/poe2* / mobalytics.gg/poe-2*）与过滤器/合成两站
        'https://maxroll.gg/poe2*',
        'https://mobalytics.gg/poe-2*',
        'https://*.filterblade.xyz/*',
        'https://*.craftofexile.com/*',
      ],
      // pastebin 分享網址匯入：通用第三方網站維持選用權限，使用者在授權頁同意後才取用，見 utils/pob-share-url.ts
      optional_host_permissions: ['https://pastebin.com/*'],
      web_accessible_resources: [
        {
          resources: [
            'interceptor.js',
            'json/poe1/mods-tiers.json',
            'json/poe1/locales/*/stats.json',
            'json/poe1/locales/*/items.json',
            'json/poe1/locales/*/trade-filters.json',
            'json/poe1/locales/*/trade-stats.json',
            'json/poe1/locales/*/trade-static.json',
            'json/poe1/locales/*/trade-items.json',
            'json/poe1/locales/*/mod-lines.json',
            'json/poe1/locales/*/stat-text-items.json',
            'json/poe1/locales/*/stat-text-passives.json',
            'json/poe1/locales/*/stat-text-skills.json',
            'json/poe1/locales/*/passive-names.json',
            'json/poe1/stat-aliases.json',
            'json/poe1/item-art.json',
            'json/poe1/locales/*/result-labels.json',
            'json/poe1/mercenary.json',
            // 找相似 Craft Plan 的 PoB 局部公式（ADR-0020）
            'json/poe1/base-stats.json',
            'json/poe1/locales/*/mercenary.json',
            'json/poe2/mods-tiers.json',
            'json/poe2/locales/*/stats.json',
            'json/poe2/locales/*/items.json',
            'json/poe2/locales/*/trade-filters.json',
            'json/poe2/locales/*/trade-stats.json',
            'json/poe2/locales/*/trade-static.json',
            'json/poe2/locales/*/trade-items.json',
            'json/poe2/locales/*/mod-lines.json',
            'json/poe2/locales/*/stat-text-items.json',
            'json/poe2/locales/*/stat-text-passives.json',
            'json/poe2/locales/*/stat-text-skills.json',
            'json/poe2/locales/*/passive-names.json',
            'json/poe2/stat-aliases.json',
            'json/poe2/item-art.json',
            'json/poe2/locales/*/result-labels.json',
            // 符文覆寫的局部增幅規格與補裝成本的通貨交易所代碼（ADR-0027），由內容腳本讀取
            'json/poe2/socketables.json',
            'json/poe2/currency-exchange-ids.json',
            // 市集漢化（ADR-0012）：只有 zh-TW、zh-CN
            'json/locales/*/trade-ui.json',
            // Smart Search 第 4 級拼音／注音對照表（ADR-0024）
            'json/locales/pinyin.json',
            // 遊戲圖示（書籤資料夾與快捷篩選共用，PoE 1／PoE 2 分版）
            'json/game-icons/index.json',
            'json/game-icons/*.webp',
          ],
          // pobb.in 翻譯腳本的資料改經 background 傳回，不列入這裡，網站便無法藉此偵測擴充
          matches: TRADE_SITE_MATCHES,
        },
        {
          // Unified Single-Engine compact runtime i18n dictionary (<=3 MB) & full fallback
          resources: ['data/poe2_runtime_i18n.json', 'data/poe2_trilingual_dict.json'],
          matches: UNIFIED_I18N_WAR_MATCHES,
        },
      ],
      ...(isFirefox
        ? {
            browser_specific_settings: {
              gecko: {
                id: GECKO_ID,
                strict_min_version: '142.0',
                data_collection_permissions: { required: ['none'] },
              },
            },
          }
        : {}),
    };
  },
});

# `poe-next` 全面升級後可移除之舊版相容清單

國際服（`www.pathofexile.com`）的 PoE 1 與 PoE 2 市集已於 2026-12-07 遷移至 `poe-next` 單一 Vue 3 應用；台服（`pathofexile.tw`）於 2026-12-09 實機確認已是 `poe-next`；國服（`poe.game.qq.com`）PoE 1（`/trade`）與 PoE 2（`/trade2`）於 2026-12-15 實機確認均已完成遷移（同一份 `dist/js/trade.<hash>.js`、`#trade > .results`、`.trade__navigation`、`provides.static_`、Vue Router 4、`window.localeContext`、`onGlobalKeydown` `blur()→focus()`、`/dist/zh_CN.<hash>.json`，不再載入 `require.js`、`#vue3-portal` 與 `translate.zh_CN.js`）。

**新版頁框不屬於清理範圍**：PoE 2 專屬網域 `pathofexile2.com` 使用另一種頁框（2026-12-17 實機確認 `www.pathofexile.com/trade2` 不會轉到這裡，仍是 `poe-next` 的 `#trade` 頁框，兩者並存）：`body > #app > .account-bar, nav.poe2-nav, main.trade__main, footer.footer`，Vue app 掛在 `#app`，沒有 `.wrapper`／`.content`／`#trade`，且 `static_` 由巢狀 `AppWrapper` provide、掛在深層 Trade 主元件 `proxy.static_` 上。擴充以 `utils/trade-page-dom.ts` 同時支援兩種頁框，`#app` 與深層 Trade 主元件 `proxy.static_` 均保留。

---

## 一、已完成清理（2026-12-15）

- **Enter 送出前強制 `change`**：移除 `entrypoints/content/logic/search-enter-commit.ts`、`tests/search-enter-commit.test.ts`、`runtime.ts` 註冊與 `e2e/official-page-contract.ts` 引用。
- **DOM 舊版相容**：
  - `entrypoints/content/logic/two-column-layout-styles.ts`、`tests/two-column-layout.test.ts`：移除 `:not(#vue3-portal)`、`#trade > #vue3-portal` 規則與 `#vue3-portal` 專用案例（保留動態標記包裝層 `data-poexd-results-host`）。
  - `entrypoints/content/logic/live-search-console-host-guard.ts`：從 `PRESERVED_CONSOLE_RESULT_SELECTORS` 移除 `#vue3-portal`（保留新版頁框 `#app`）。
  - `utils/trade-toast-translation.ts`：移除 `#vue3-portal` 與舊版 `#trade.firstElementChild` 匿名包裝監聽。
  - `utils/trade-navigation-selectors.ts`、`e2e/official-page-contract.ts`：移除 `.navigation` / `.nav-tabs` 回退，僅保留 `.trade__navigation` 與 `ul.main` / `ul.account`。
  - `utils/trade-interstitial-classifier.ts`：移除 `.layout`（保留新版頁框 `#app`）。
- **Vue 2 與舊版 `static_` 回退**：
  - `entrypoints/main-world/poe-runtime-reader.ts`、`entrypoints/main-world/host-types.ts`、`e2e/official-page-contract.ts`、`e2e/stat-group-template.e2e.ts`：移除 Vue 2 `__vue__`（含 `$children` / `_data.static_` BFS）、`.layout` / `body` / `.search-advanced-items` 與舊版第 0 層 `proxy.static_` 回退（保留 `#trade` 的 `provides.static_` 與新版頁框 `#app` 深層 Trade 主元件的 `proxy.static_`）。
- **市集漢化 `window.__` 與第 0 層 `proxy.static_`**：
  - `utils/market-translation-page.ts`：移除 `applyUiDictionary`（`window.__` 寫入）與 `getTradeStaticState` 的第 0 層 `proxy.static_` 回退。實機確認 `pathofexile2.com` 的 `static_` 在第 6 層 Trade 主元件上、第 0 層本來就讀不到，因此 `getTradeStaticState` 讀不到 `provides.static_` 時改走訪元件樹找深層 `proxy.static_`（與 `forceRerenderVueApps` 共用 `walkComponentTree`）。
- **擴充不再即時刷新 `translate.zh_*.js`**：
  - `utils/market-translation-live.ts`、`utils/market-translation/live-parsers.ts`、`utils/market-live-cache.ts`、`utils/market-translation-runtime.ts`：移除 `ui` 來源、`parseOfficialTranslateJs` 與 `poexd_market_live_ui_*` 快取槽位；舊槽位在下次刷新與 `clearAll()` 時清除。
  - 理由（2026-12-15 實機）：`translate.zh_*.js` 停在 2026-11，內容與打包的 `trade-ui.json` 相同。國際服、台服、國服註冊的是同一組 5 份 `/dist/zh_*.<hash>.json`，各 CDN 上同 hash 的內容逐位元相同；擴充在頁面上由 `market-translation-locale-context` 抓取並併入 `getMergedUi()`，結果區與 `static_` 補翻都已使用。

---

## 二、剩餘待辦

程式碼內對應位置仍標註 `TODO(poe-next-cleanup):`，可用 `git grep "TODO(poe-next-cleanup)"` 盤點。

| 項目                                                 | 檔案                                                  | 備註／前置條件                                                                                                                                                                                                                                     |
| ---------------------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `localizeResultsAppDom` 結果區 DOM 補翻              | `utils/market-translation-page.ts`                    | 需於實機確認所有版面與錯誤列文字皆已由 `localeContext` 覆蓋後再決定是否移除                                                                                                                                                                        |
| `translate.zh_TW.js` / `translate.zh_CN.js` 下架應變 | `poexd-data` 的 `src/trade/market-translation-api.ts` | `trade-ui.json` 仍由凍結的 `translate.js` 產生（約 1,800 鍵，新版 JSON 只有約 280 鍵）。新版 JSON 檔名只寫在登入後市集頁的入口檔，CI 免登入拿不到（國際服 Cloudflare 403、台服與國服導向登入頁），故不切換；舊檔下架時保留最後一版 `trade-ui.json` |
| `resolveTradeRootLoaded()` boolean 相容              | `entrypoints/main-world/poe-runtime-reader.ts`        | 可視需要簡化為僅支援 Deferred `{ state }`                                                                                                                                                                                                          |

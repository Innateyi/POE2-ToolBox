# 商店上架資料 / Store listing kit

Chrome Web Store、Microsoft Edge Add-ons 與 Firefox Add-ons (AMO) 上架時要填的文字和圖片都放在這裡，照欄位複製貼上即可。

| 項目                               | 值                                                                                                                                            |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Chrome 商店 ID                     | `fbbkaeekjalfecgjfcephaiopffeobjg`                                                                                                            |
| 自行安裝版 ID（含 manifest `key`） | `pmebgakijignfpnafmepcfaefhbbncjk`                                                                                                            |
| Firefox (AMO) 附加元件 ID          | `poexd-trade-helper@yehshune`                                                                                                                 |
| 上傳檔案                           | Chrome / Edge：商店版 zip（`POEXD_STORE_BUILD=1 pnpm zip`，不含 `key`）<br>Firefox：`pnpm zip:firefox` 產出的 `poexd-extension-*-firefox.zip` |
| 隱私權政策 URL                     | <https://github.com/yehshune/PoeXD-Extension/blob/main/PRIVACY.md>                                                                            |
| 首頁 / 支援 URL                    | <https://github.com/yehshune/PoeXD-Extension> · <https://github.com/yehshune/PoeXD-Extension/issues> · <https://discord.gg/pSVjxmnBP7>        |
| 類別                               | Tools（工具）；Edge：Entertainment；Firefox：Games & Entertainment                                                                            |
| 商店語言                           | English（預設）、繁體中文、简体中文                                                                                                           |

> **Firefox (AMO) 說明：**
> 擴充套件已設定為純 Desktop 版本（不支援 Android）。若搭配本地桌面連接器使用，注意 Firefox 每次安裝時的 Origin 為動態 `moz-extension://<UUID>`。

## 圖片

| 用途                      | 規格          | English                                                              | 繁體中文                                                                |
| ------------------------- | ------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 螢幕截圖（最多 5 張）     | 1280×800 JPEG | [`images/en/screenshot-1..5.jpg`](images/en)                         | [`images/zh-TW/screenshot-1..5.jpg`](images/zh-TW)                      |
| 小型宣傳圖（Chrome 必填） | 440×280 PNG   | [`promo-small-440x280.png`](images/en/promo-small-440x280.png)       | [`promo-small-440x280.png`](images/zh-TW/promo-small-440x280.png)       |
| 大型宣傳圖（選填）        | 1400×560 PNG  | [`promo-marquee-1400x560.png`](images/en/promo-marquee-1400x560.png) | [`promo-marquee-1400x560.png`](images/zh-TW/promo-marquee-1400x560.png) |
| Edge 商店 logo            | 300×300 PNG   | [`images/logo-300x300.png`](images/logo-300x300.png)                 | 同左                                                                    |
| 商店圖示                  | 128×128 PNG   | [`public/icon/128.png`](../../public/icon/128.png)                   | 同左                                                                    |

繁體中文截圖順序：1 寬螢幕雙欄、市集漢化與搜尋結果強化 → 2 稀有裝備找相似與 Pareto 落地成本圖 → 3 線上搜尋主控台 → 4 PoB 購物清單 → 5 詞綴選擇器與 T 階工具。
截圖取自公開市集實際畫面，已隱藏 dev 專用工具列與頂部登入帳號列。

---

## 1. 商店說明 / Store listing

### English

**Name**（取自 `_locales/en`）：`PoeXD – PoE 1 & 2 Trade Helper`

**Summary**（≤132 字元）：

```text
Path of Exile 1 & 2 trade helper: two-column layout, similar item search, live search console, affix tools, PoB list & Chinese UI.
```

**Description**：

```text
PoeXD attaches a collapsible sidebar to the official Path of Exile trade site (PoE 1 and PoE 2 / PoE2) so you can organize searches, compare rare items, import PoB shopping lists, and monitor live listings in one place.

FEATURES
• Wide-screen two-column layout – pin official filters beside results with a resizable splitter, quick collapse, auto-hide header, and an active-only property filter bar.
• Similar Item Search – find comparable, upgrade, or craftable rare items from results, Pinned Items, Result Board, or PoB entries, with a Pareto effective-cost vs. similarity chart and PoE 1 Craft Plan estimates (bench, Harvest resist swap, quality, catalysts).
• Live Search Console – watch multiple live searches in one tab with auto-reconnect, per-connection mute, newest-first rate-limit handling, skipped-item summaries, and sound/desktop notifications.
• Affix selector & tier tools – browse affixes by item class and item level with left-click include / right-click exclude tag filters, mutex group hints, inline tiers, and T-button range pickers.
• Filter Shortcuts & Smart Search – a configurable shortcut bar in the official search panel sets rarity, level and other non-stat filters in one click; official dropdowns and the affix selector match Chinese stats without exact wording (word order, single characters, pinyin and Zhuyin keys).
• Trade result enhancements – International (poe.ninja) & Taiwan (official Currency Exchange CDN) price conversion & sorting, PoE 2 3-tier price ladder & Rune Override/sort toolbar (updated for PoE 2 1.0: auto plans, Ward, two-column DPS/hit-damage sort, completion & effective cost, rune persistence), customizable matched-affix highlights (4 styles × 5 colors), always-on mod tier & roll ranges, hover alignment & floating affix names, +And / -Not quick filters, PoB item copy, and PoEDB links.
• Result Board – filter and sort results in the sidebar or directly via inline secondary & multi-item seller quick filters on the official header, with batch load controls, official-list CSS sync, per-stash hideout travel, and auto-copied stash search regex.
• Pinned items – pin trade results and compare them later as official-style cards; sold listings are grouped automatically.
• Market Analytics – archive the sales from your official Trade history on your device, review revenue per league and account converted at sale-time exchange rates, and compare your own sale prices by mod values, estimated non-unique tiers and unique roll percentages.
• PoB shopping list – import Path of Building codes or poe.ninja / pobb.in / pastebin share links into a paper-doll gear and gem view, tune mod filters, and search the trade site in one click.
• Bookmarks, history & stat groups – nested folders with custom icons and colors, date-grouped search history, search preview before opening, overlayable stat group templates, and TFT Trade import/export.
• Market Translation – display the international trade site and pobb.in pages in Traditional or Simplified Chinese using official Taiwan or China realm wording (optional bilingual mode).
• Trade-skin themes & Game Data Updates – 12 official trade-site style themes with 4-color custom JSON sharing, compact density, UI scale, hotkeys, module toggles, and optional automatic game-data updates between store releases.
• Interface in English, Traditional Chinese, and Simplified Chinese.

PRIVACY
• No account, no user backend, no analytics, no ads. All bookmarks, PoB lists, pinned items, Market Analytics sale records, and preferences stay in your browser.
• Market Analytics reads only your own Trade history from the official site, through an open trade tab with your own login (every 60 minutes by default; adjustable from 30 minutes to 6 hours, or off).
• Optional Game Data Updates fetches public static game-data JSON files (verified by SHA-256) without cookies or personal data and can be turned off anytime in Settings.
• Fully open source under the MIT license.

PoeXD is an unofficial community tool and is not affiliated with or endorsed by Grinding Gear Games.
Guide: https://yehshune.github.io/poexd/
Discord: https://discord.gg/pSVjxmnBP7
Source code and issue tracker: https://github.com/yehshune/PoeXD-Extension
```

### 繁體中文

**名稱**（取自 `_locales/zh_TW`）：`PoeXD – PoE 1 & 2 市集中文化・交易助手`

**簡短說明**（≤132 字元）：

```text
流亡黯道 Path of Exile 官方交易市集輔助工具（PoE 1 & 2）：雙欄版面、找相似估價、繁簡漢化與中英並列、PoB 購物清單、線上搜尋主控台、詞綴標籤與書籤管理。
```

**詳細說明**：

```text
PoeXD 是專為《流亡黯道》（Path of Exile / PoE 1 & PoE2）官方交易市集打造的免費開源輔助工具，同時支援國際服（含 PoE 2 新網域 pathofexile2.com）、台服、騰訊服與韓服。除了提供國際服 POE 市集完整漢化（支援繁簡中文與中英並列），也在交易頁旁加上可收合的側邊工作台，整合雙欄版面、找相似估價、PoB 購物清單與集中即時搜尋（Live Search）。

功能項目
• 寬螢幕雙欄版面：將官方篩選欄固定於結果列表旁，支援拖曳分隔線調整寬度、一鍵收合、自動隱藏官網標頭與「只看已填屬性」精簡檢視列。
• 找相似（稀有裝備比價與升級）：從搜尋結果、釘選物品、搜尋結果看板或 PoB 購物清單一鍵尋找同級、升級或可加工裝備，內建 Pareto 落地總成本 vs 相似度圖，PoE 1 另估算工藝台、豐收轉抗、品質與催化劑加工方案。
• 線上搜尋主控台（Live Search）：在單一分頁同時監聽多組即時搜尋，斷線自動重連，支援單一連線靜音、優先抓取最新上架、API 速率與略過統計、官方／自訂提示音與背景桌面通知。
• 詞綴選擇器與 T 階工具：依物品類別（含單／雙手武器與副手）與物等瀏覽詞綴，支援標籤左鍵包含／右鍵排除、同組互斥群組提示、展開 T 階批次套用與篩選欄旁 T 階選單。
• 快捷篩選與智慧搜尋：在官方搜尋面板加上自訂快捷列，一鍵設定稀有度、等級等非詞綴篩選；官方下拉選單與詞綴選擇器改用智慧搜尋，中文詞綴不必打完整字串，可不分順序、逐字比對，也支援拼音與注音按鍵。
• 搜尋結果強化：整合國際服（poe.ninja）與台服（官方通貨交易所 CDN）匯率換算與排序、PoE 2 三層價格換算與符文覆寫試算／排序工具列（已支援 PoE 2 1.0：自動推導、符文保護、DPS／大傷雙欄排序、預估補裝與落地總成本、符文選擇記憶）、自訂詞綴高亮（4 樣式 × 5 色）、常駐詞綴階級與數值範圍、懸停詞綴橫向對齊與詞綴名稱浮動、+和 / -不 快篩、複製英文 PoB 裝備文字與 PoEDB 連結。
• 搜尋結果看板：除了側邊欄集中篩選排序，也直接在官方頁結果列內嵌次級篩選與多件賣家快篩（含門檻切換、批次載入與同步過濾橫幅），依倉庫分組找出多件直購賣家並支援分倉前往藏身處與自動複製倉庫搜尋字串。
• 釘選物品：釘選搜尋結果以官方卡片樣式回頭比價，已售出商品自動歸納。
• 市集統計：將官方交易歷史的售出紀錄永久封存於本機，依聯盟與帳號檢視營收並以成交當時匯率換算，可依詞綴數值、非傳奇裝備估計階級與傳奇擲值比對自己的成交價。
• PoB 購物清單：匯入 Path of Building 代碼或 poe.ninja、pobb.in、pastebin 分享網址，以附物品圖示與插槽連線的裝備紙娃娃整理裝備與寶石並一鍵搜尋。
• 書籤、歷史與常用詞綴群組：樹狀資料夾（自訂圖示與顏色）、依日期分組的搜尋歷史、開啟前搜尋預覽、可疊加的常用詞綴群組，以及與 TFT Trade Extension 雙向匯入匯出。
• POE 市集漢化與 pobb.in 翻譯：以台服或騰訊服官方用語顯示國際服市集介面、篩選器與搜尋結果，可獨立開啟下拉選單與結果詞綴的中英並列，並同步漢化 pobb.in 分享頁。
• 官方市集風格外觀與遊戲資料更新：12 款直角內建主題與 4 核心色 JSON 配色分享、緊湊密度、縮放比例、快捷鍵與模組開關；支援遊戲改版後免等商店審核的詞綴與 T 階資料更新（可於設定關閉）。
• 擴充介面支援繁體中文、简体中文與 English。

隱私與授權
• 免註冊帳號、無用戶後端、無廣告或分析追蹤，所有書籤、PoB 清單、市集統計的售出紀錄與設定均保存於本機瀏覽器。
• 市集統計只經已開啟的官方市集分頁、以你自己的登入狀態讀取你的交易歷史（預設每 60 分鐘，可改為 30 分鐘到 6 小時或關閉）。
• 「遊戲資料更新」僅向公開靜態端點下載公開遊戲詞綴 JSON（經 SHA-256 校驗，不帶 cookie），可隨時於設定關閉。
• 以 MIT 授權開源，原始碼與問題回報：https://github.com/yehshune/PoeXD-Extension
• 使用教學：https://yehshune.github.io/poexd/
• Discord 社群：https://discord.gg/pSVjxmnBP7

PoeXD 為玩家社群自製工具，與 Grinding Gear Games 無隸屬或背書關係。
```

### 简体中文

**名称**（取自 `_locales/zh_CN`）：`PoeXD – PoE 1 & 2 市集中文化・交易助手`

**简短说明**（≤132 字符）：

```text
流放之路 Path of Exile 官方交易市集辅助工具（PoE 1 & 2）：双栏布局、找相似估价、简繁汉化与中英对照、PoB 购物清单、线上搜索主控台、词缀标签与书签管理。
```

**详细说明**：

```text
PoeXD 是专为《流放之路》（Path of Exile / PoE 1 & PoE2）官方交易市集打造的免费开源辅助工具，同时支持国际服（含 PoE 2 新域名 pathofexile2.com）、腾讯服、台服与韩服。除了提供国际服 POE 市集完整汉化（支持简繁中文与中英对照），也在交易页旁加上可折叠的侧边工作台，整合双栏布局、找相似估价、PoB 购物清单与集中实时搜索（Live Search）。

功能项目
• 宽屏双栏布局：将官方筛选栏固定于结果列表旁，支持拖拽分隔线调整宽度、一键折叠、自动隐藏官网标题栏与「只看已填属性」精简视图栏。
• 找相似（稀有装备比价与升级）：从搜索结果、置顶物品、搜索结果看板或 PoB 购物清单一键寻找同级、升级或可加工装备，内置 Pareto 落地总成本 vs 相似度图，PoE 1 另估算工艺台、丰收转抗、品质与催化剂加工方案。
• 线上搜索主控台（Live Search）：在单个标签页同时监听多组实时搜索，断线自动重连，支持单个连接静音、优先抓取最新上架、API 速率与跳过统计、官方／自定义提示音与后台桌面通知。
• 词缀选择器与 T 阶工具：按物品类别（含单／双手武器与副手）与物等浏览词缀，支持标签左键包含／右键排除、同组互斥分组提示、展开 T 阶批量应用与筛选栏旁 T 阶菜单。
• 快捷筛选与智能搜索：在官方搜索面板加上自定义快捷栏，一键设置稀有度、等级等非词缀筛选；官方下拉菜单与词缀选择器改用智能搜索，中文词缀无需输入完整字串，可不分顺序、逐字匹配，也支持拼音与注音按键。
• 搜索结果增强：集成国际服（poe.ninja）与台服（官方通货交易所 CDN）汇率换算与排序、PoE 2 三层价格换算与符文覆写试算／排序工具栏（已支持 PoE 2 1.0：自动推导、符文保护、DPS／单次大伤双栏排序、预估补装与落地总成本、符文选择记忆）、自定义词缀高亮（4 样式 × 5 色）、常驻词缀阶级与数值范围、悬停词缀横向对齐与词缀名称浮动、+与 / -非 快筛、复制英文 PoB 装备文本与 PoEDB 链接。
• 搜索结果看板：除侧边栏集中筛选排序外，也在官方页结果栏直接内嵌次级筛选与多件卖家快筛（含阈值切换、批量加载与同步过滤横幅），按仓库分组找出多件直购卖家并支持分仓前往藏身处及自动复制仓库搜索字串。
• 置顶物品：置顶搜索结果以官方卡片样式回头比价，已售出商品自动归纳。
• 市集统计：将官方交易历史的售出记录永久保存在本地，按联盟与账号查看营收并以成交当时汇率换算，可按词缀数值、非传奇装备估计阶级与传奇 roll 值百分比比对自己的成交价。
• PoB 购物清单：导入 Path of Building 代码或 poe.ninja、pobb.in、pastebin 分享链接，以附物品图标与插槽连线的装备纸娃娃整理装备与宝石并一键搜索。
• 书签、历史与常用词缀群组：树状文件夹（自定义图标与颜色）、按日期分组的搜索历史、打开前搜索预览、可叠加的常用词缀群组，以及与 TFT Trade Extension 双向导入导出。
• POE 市集汉化与 pobb.in 翻译：以腾讯服或台服官方用语显示国际服市集界面、筛选器与搜索结果，可独立开启下拉菜单与结果词缀的中英对照，并同步汉化 pobb.in 分享页。
• 官方市集风格外观与游戏数据更新：12 款直角内置主题与 4 核心色 JSON 配色分享、紧凑密度、缩放比例、快捷键与模块开关；支持游戏改版后免等商店审核的词缀与 T 阶数据更新（可在设置关闭）。
• 扩展界面支持简体中文、繁体中文与 English。

隐私与许可
• 无需注册账号、无用户后端、无广告或统计追踪，所有书签、PoB 清单、市集统计的售出记录与设置均保存在你的浏览器本地。
• 市集统计只通过已打开的官方市集标签页、以你自己的登录状态读取你的交易历史（默认每 60 分钟，可改为 30 分钟到 6 小时或关闭）。
• 「游戏数据更新」仅向公开静态端点下载公开游戏词缀 JSON（经 SHA-256 校验，不带 cookie），可随时在设置关闭。
• 以 MIT 协议开源，源码与问题反馈：https://github.com/yehshune/PoeXD-Extension
• 使用教程：https://yehshune.github.io/poexd/zh-cn/
• Discord 社区：https://discord.gg/pSVjxmnBP7

PoeXD 为玩家社区自制工具，与 Grinding Gear Games 或腾讯无隶属或背书关系。
```

---

## 2. 隱私權實務 / Privacy practices（Chrome「隱私權」分頁）

### 單一用途 / Single purpose

```text
PoeXD enhances the official Path of Exile trade website: it lets players organize, revisit and monitor their trade searches (bookmarks, history, live search console), review their own completed sales from the official Trade history and adds display helpers to the trade page, including an optional Chinese display of the international trade site using the official Taiwan or China realm wording.
```

### 權限用途說明 / Permission justifications

| 權限                                                                                                                                                                                            | 填寫內容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage`                                                                                                                                                                                       | `Stores the user's bookmarks, folders, search history, stat group templates, pinned trade results and preferences locally in the browser. Nothing is sent to a server.`                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `alarms`                                                                                                                                                                                        | `Schedules the optional Market Analytics sync (every 60 minutes by default, adjustable from 30 minutes to 6 hours, can be turned off) that reads the user's own sales from the official Trade history through an already open official trade tab. Polling is skipped while Market Analytics is turned off.`                                                                                                                                                                                                                                                                                        |
| `unlimitedStorage`                                                                                                                                                                              | `Bookmarks and search history can grow beyond the default 10 MB quota for long-time users, and the extension also caches trade stat dictionaries, currency rates and optional downloaded game data updates locally. Market Analytics keeps the user's own sale records in IndexedDB until the user deletes them. Without this permission older records or data batches would be lost.`                                                                                                                                                                                                             |
| Host：`https://*.pathofexile.com/*`、`https://*.pathofexile2.com/*`、`https://*.pathofexile.tw/*`、`https://poe.game.qq.com/*`、`https://poe.kakaogames.com/*`、`https://poe2.kakaogames.com/*` | `Content scripts run only on the official Path of Exile trade pages (/trade*, /trade2*, and pathofexile2.com locale-prefixed /:lang/trade*, plus a lightweight SPA route-boundary listener on PoE 2-only SPA domains). Broad domain host permissions also allow the background service worker to fetch official trade data APIs (/api/trade[2]/data/*) and live search endpoints across the international, Korea (Kakao), Taiwan and China realms. Market Analytics requests the user's own Trade history (/api/trade[2]/history/<league>) through an open trade tab with the user's own session.` |
| Host：`https://web.poecdn.com/*`、`https://webtw.poecdn.com/*`、`https://poecdn.game.qq.com/*`                                                                                                  | `Used when the user enables optional Market Translation (Chinese display on the international trade site) to read the official public UI translation catalogs (/dist/zh_TW.*.json / /dist/zh_CN.*.json) that the trade page itself registers, as data only. webtw.poecdn.com (Taiwan realm) and web.poecdn.com (International realm) are also used without cookies to fetch official public hourly Currency Exchange snapshots for price conversion (including PoE 2 Rune Override augment prices), Similar Item Search and valuing past sales in Market Analytics.`                               |
| Host：`https://poe.ninja/*`                                                                                                                                                                     | `When the user enables price conversion, starts Similar Item Search, or Market Analytics values a newly captured sale on the International realm, the extension downloads public currency exchange rates from poe.ninja. Only the league name is sent. When the user pastes a poe.ninja PoB share link into the PoB shopping list, the extension fetches the raw PoB code of that link.`                                                                                                                                                                                                           |
| Host：`https://pobb.in/*`                                                                                                                                                                       | `Used to fetch the raw Path of Building code (without cookies) when the user pastes a pobb.in share link into the PoB shopping list, and when optional Market Translation is enabled to display item, gem and passive text on pobb.in share pages in Chinese using bundled official data. Nothing about the user is sent.`                                                                                                                                                                                                                                                                         |
| Optional host：`https://pastebin.com/*`                                                                                                                                                         | `Optional, requested only when the user chooses to allow it on the extension's permission page. Used without cookies to fetch the raw Path of Building code of a pastebin share link the user pasted into the PoB shopping list. Nothing else is sent.`                                                                                                                                                                                                                                                                                                                                            |

> 待辦（2026-12-15）：擴充不再抓 `poecdn.game.qq.com` 的 `translate.zh_CN.js`，這個 host 權限目前只剩騰訊服物品圖片網址白名單（`utils/poe-cdn-url.ts`），而顯示圖片不需要 host 權限。下次送審時從 `wxt.config.ts` 的 `host_permissions` 與上表移除。移除權限不會讓擴充更新後被停用。

### 遠端程式碼 / Remote code

選 **No, I am not using remote code**。所有 JavaScript 都打包在擴充功能裡；從 poe.ninja、官方網站與靜態遊戲資料端點（`poexd-data.poexd.workers.dev`／`yehshune.github.io/poexd-data-dist`）取得的只有公開 JSON 資料與官方介面翻譯目錄（`/dist/zh_*.json`，只當 JSON 資料讀取，遊戲資料 JSON 經 SHA-256 校驗且一律以純文字渲染，不會被 `eval` 或當成程式碼執行）。

### 資料使用 / Data usage

所有資料類別都**不勾**：書籤、搜尋紀錄、市集統計的售出紀錄與設定只存在使用者的瀏覽器裡，從不傳送給開發者或第三方。

三項聲明全部勾選：

- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

---

## 3. 給審查員的測試說明 / Notes for reviewers

Chrome 的「測試說明」、Edge 的「Notes for certification」與 Firefox AMO 的「Notes to reviewers」都貼這段：

```text
The official Path of Exile trade website requires users to log in with a Path of Exile account before search interfaces and trading results are loaded. A free registered account is sufficient to test all features.

Testing steps:
1. Log in to the official Path of Exile website (https://www.pathofexile.com/login or https://pathofexile2.com/). Any free registered account works (registration is free at https://www.pathofexile.com/register).
2. Once logged in, open the official trade search page:
   - PoE 2: https://pathofexile2.com/trade/search/poe2/Standard (or https://www.pathofexile.com/trade2/search/poe2/Standard)
   - PoE 1: https://www.pathofexile.com/trade/search/Standard
3. The PoeXD sidebar edge handle appears on the left side of the page; click it to expand the sidebar.
4. Run any search on the trade page, then click "New Folder" in the sidebar and use "+ Add Current Page" in the folder to bookmark the current search.
5. Click a bookmark name to open "Search Preview", or open the "History" tab to see recorded searches.
6. All personal data stays strictly in local browser storage (`chrome.storage.local`) with no user backend or trackers. Optional "Game data updates" (toggleable in Settings) fetches public static JSON files (item names, affix wording, and tier tables verified by SHA-256) from https://poexd-data.poexd.workers.dev (falling back to https://yehshune.github.io/poexd-data-dist) via CORS without cookies or user data; all game data is rendered strictly as plain text and never executed as code.
7. Optional "Chinese Trade Site": open PoeXD settings, set Language to Traditional or Simplified Chinese, turn on "Chinese Trade Site", then reload the international trade page. The interface, filters, dropdowns and results are shown in Chinese (and pobb.in share pages are also translated unless turned off in Settings).
8. Optional "Market Analytics": click the chart icon in the sidebar rail (or "Market Analytics" in the toolbar popup). It opens an extension page that lists the logged-in account's own sales from the official Trade history (https://pathofexile2.com/trade/history, https://www.pathofexile.com/trade2/history, or /trade/history). A test account without sales shows an empty ledger; "Sync now" requests the history once through the open trade tab. The data is stored only in the extension's IndexedDB.

How the "Chinese Trade Site" feature works:
- A content script runs in the page context (MAIN world) on www.pathofexile.com/trade* and pathofexile2.com[/en]/trade* only. It wraps window.fetch and, for the four official trade data endpoints (/api/trade[2]/data/items, stats, static, filters), rewrites the display text of the JSON response in memory using translation dictionaries bundled in the extension package and refreshed in the background (6-hour local cache) from the official Taiwan/China realm public data endpoints when Market Translation is enabled.
- Only display text is changed. Request URLs, request bodies, search ids and every value sent to the official API stay identical to the English page. No user data leaves the browser, and downloaded official dictionaries are parsed purely as data (no eval) and cached locally.
- Result rows are translated by replacing the text of existing DOM text nodes and title attributes; no HTML is injected.
- When the feature is off, the wrapper passes every request and response through unchanged.
- On pobb.in, a lightweight content script exits immediately unless Chinese Trade Site and its pobb.in sub-toggle are enabled; when enabled, it requests bundled official translation JSON from the background worker and replaces item/gem/passive text nodes only.

How SPA route-boundary navigation works on PoE 2 domains:
- Because pathofexile2.com and poe2.kakaogames.com are single-page applications, a lightweight content script (`trade-route-entry.js`) listens for transitions between non-trade pages (e.g. /home) and /trade pages so the trade-page content scripts initialize cleanly via normal navigation. It does not inject UI or read user data on non-trade pages.

How "Smart Search" works:
- On the official trade pages, a MAIN world content script replaces, on each official searchable dropdown instance when it is focused, the option-matching method (filterOptions) and the related match-underline and search-update methods with bundled matching code, so Chinese stats can be found without exact wording. A query starting with "~" keeps the official behaviour. Only which options are shown changes; selected values, search requests and API calls stay official. When Smart Search is turned off in Settings, the replaced methods hand every call straight back to the official functions.

Trade page fix:
- On the trade search form, pressing Enter in a filter input dispatches that input's own "change" event just before the official site's search handler runs, so the search includes the value the user just typed (the official site otherwise needs Enter twice). No request is created or modified by the extension.

Third-party code notes:
- The bundle contains a "new Function" feature check from the zod library (used for input validation). It only tests whether eval is allowed and falls back when blocked by CSP; no remote or dynamic code is executed.
- innerHTML references come from the Vue runtime (nodeOps.insertStaticContent). The extension's own code does not use innerHTML and builds DOM nodes with createElement/textContent.

Source code: https://github.com/yehshune/PoeXD-Extension (MIT).
The submitted zip is built from the tagged commit with:
- Chrome / Edge: `POEXD_STORE_BUILD=1 pnpm wxt zip -b chrome`
- Firefox: `pnpm wxt zip -b firefox`
```

---

## 4. Microsoft Edge Add-ons 差異

- 在 Partner Center 新增擴充功能，上傳**同一個商店版 zip**。Edge 會給一個不同的擴充 ID，跟 Chrome 版不通用。
- Edge 只要求：說明（≥250 字元）、300×300 logo、1280×800 截圖（選填，最多 10 張）、440×280 與 1400×560 宣傳圖（選填）。
- 「Privacy policy」填同一個 PRIVACY.md 網址；「Notes for certification」貼上面的審查員說明。
- 類別選 **Entertainment**。

---

## 5. Firefox Add-ons (AMO) 差異

- **套件上傳**：上傳 `pnpm zip:firefox` 產出的 `.output/poexd-extension-<version>-firefox.zip`。
- **附加元件 ID**：`poexd-trade-helper@yehshune`（已在 `wxt.config.ts` 指定，不可隨意更改，且 AMO 刪除過的 ID 無法再次使用）。
- **類別**：**Games & Entertainment**。
- **支援平台**：純 Desktop 桌面版（manifest 未宣告 `gecko_android`，AMO 會自動排除 Android 版）。
- **原始碼上傳（Source code）**：若 AMO 審查要求提供原始碼以驗證打包產物，上傳打包時同步產出的 `.output/poexd-extension-<version>-sources.zip`，並附上建置指令：
  ```bash
  pnpm install
  pnpm build:firefox
  ```
- **給審查員的說明（Notes to reviewers）**：貼上第 3 節的英文說明（包含官方網站需登入帳號、靜態遊戲資料更新與 Vue runtime 的 innerHTML 說明）。

---

## 6. 重新產生截圖

截圖使用 `pnpm dev` 啟動的瀏覽器搭配 `pnpm poe` CLI（CDP `127.0.0.1:9222`）擷取：

1. 備份擴充功能的 `chrome.storage.local`，或使用整理好的示範書籤與設定。
2. 以 1280×800 視窗擷取，隱藏 dev 專用工具列，必要時遮蔽帳號名稱為 `Exile#0000`。
3. 輸出為商店規格的 1280×800 JPEG（品質 90）。
4. 還原先前暫時調整的偏好設定。

商店規定截圖要能反映實際功能。UI 有明顯改動時再重拍。

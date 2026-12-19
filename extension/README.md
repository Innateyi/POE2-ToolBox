<p align="center">
  <img src="./docs/store/images/zh-TW/promo-marquee-1400x560.png" width="100%" alt="PoeXD Extension - Path of Exile 官方交易市集輔助擴充套件">
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/fbbkaeekjalfecgjfcephaiopffeobjg"><img src="https://img.shields.io/badge/Chrome-Web%20Store-1b1814?style=flat-square&labelColor=14120f" alt="Chrome Web Store"></a>
  <a href="https://microsoftedge.microsoft.com/addons/detail/hnnpgpcnmgjbmmhgogcljbnfoklblgmb"><img src="https://img.shields.io/badge/Edge-Add--ons-1b1814?style=flat-square&labelColor=14120f" alt="Edge Add-ons"></a>
  <a href="https://yehshune.github.io/poexd/"><img src="https://img.shields.io/badge/%E4%BD%BF%E7%94%A8%E6%95%99%E5%AD%B8-v1.18.1-c29a5b?style=flat-square&labelColor=14120f" alt="使用教學"></a>
  <a href="https://discord.gg/pSVjxmnBP7"><img src="https://img.shields.io/badge/Discord-%E7%A4%BE%E7%BE%A4-1b1814?style=flat-square&labelColor=14120f" alt="Discord"></a>
  <img src="https://img.shields.io/badge/PoE-1%20%26%202-1b1814?style=flat-square&labelColor=14120f" alt="PoE 1 & 2">
  <img src="https://img.shields.io/badge/License-MIT-1b1814?style=flat-square&labelColor=14120f" alt="License">
</p>

<p align="center"><b>繁體中文</b> · <a href="./README.en.md">English</a> · <a href="https://yehshune.github.io/poexd/">完整圖文教學</a> · <a href="https://yehshune.github.io/poexd/zh-cn/">简体中文教程</a></p>

**PoeXD Extension** 是《流亡黯道》（PoE 1／PoE 2）官方交易市集的開源瀏覽器擴充套件。直接在官方交易頁面旁附著側邊工作台，整合寬螢幕雙欄、找相似與加工成本試算、集中即時搜尋、詞綴標籤與 T 階、快捷篩選與智慧搜尋、PoB 購物清單、個人售出紀錄的市集統計及國際服中文漢化。

## 安裝

| 瀏覽器                    | 安裝方式                                                                                                                                                                      |
| :------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chrome、Brave 等 Chromium | [Chrome Web Store](https://chromewebstore.google.com/detail/fbbkaeekjalfecgjfcephaiopffeobjg)                                                                                 |
| Microsoft Edge            | [Edge 附加元件](https://microsoftedge.microsoft.com/addons/detail/hnnpgpcnmgjbmmhgogcljbnfoklblgmb)                                                                           |
| 手動安裝（不會自動更新）  | 到 [Releases](https://github.com/yehshune/PoeXD-Extension/releases) 下載 `chromium.zip` 解壓縮，在 `chrome://extensions/` 開啟「開發人員模式」→「載入未封裝項目」選擇該資料夾 |

商店版會自動更新，建議優先使用；Firefox 目前尚未上架。安裝後開啟[官方交易網站](https://www.pathofexile.com/trade)（亦支援 PoE 2 新網域 `pathofexile2.com`、台服、騰訊服與韓服），點擊視窗側邊的貼邊收合拉耳即可展開側邊欄並開始導覽，詳見[第一次使用](https://yehshune.github.io/poexd/#first-run)。

## 功能一覽

| 功能                                                                                                                       | 說明                                                                                                                                                                                                                                    |
| :------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [寬螢幕雙欄版面](https://yehshune.github.io/poexd/#two-column)                                                             | 篩選面板固定於結果列表旁並支援拖曳寬度、一鍵收合、自動隱藏官網標頭與「只看已填屬性」精簡列                                                                                                                                              |
| [找相似與加工成本試算](https://yehshune.github.io/poexd/#similar-search)                                                   | 依稀有裝備詞綴搜尋同級、升級或可加工商品，內建 Pareto 落地總成本 vs 相似度圖與 PoE 1 工藝／轉抗／催化劑成本估算                                                                                                                         |
| [線上搜尋主控台](https://yehshune.github.io/poexd/#live-search)                                                            | 單一分頁監聽多組即時搜尋，斷線自動重連，支援單連線靜音、優先抓最新、API 速率與略過統計、音效與桌面通知                                                                                                                                  |
| [常用詞綴群組與搜尋預覽](https://yehshune.github.io/poexd/#stat-groups)                                                    | 將常用條件存成群組疊加至目前搜尋（可復原），開啟書籤或歷史前先預覽並微調個別條件                                                                                                                                                        |
| [詞綴篩選與 T 階工具](https://yehshune.github.io/poexd/#affix)                                                             | 依物品類別與物等瀏覽詞綴，支援標籤左鍵包含／右鍵排除、同組互斥群組提示、展開 T 階批次套用與篩選欄 `T` 階選單                                                                                                                            |
| [快捷篩選](https://yehshune.github.io/poexd/#filter-shortcuts)與[智慧搜尋](https://yehshune.github.io/poexd/#smart-search) | 官方搜尋面板內的自訂快捷列一鍵設定稀有度、等級等非詞綴欄位；官方下拉選單改用智慧搜尋，中文不必打完整字串，也能用拼音或注音按鍵找詞綴                                                                                                    |
| [搜尋結果強化](https://yehshune.github.io/poexd/#results)                                                                  | 國際服（poe.ninja）與台服（官方通貨交易所）匯率換算排序、PoE 2 三層匯率、符文覆寫試算（自動推導、符文保護、預估補裝與落地總成本）與排序工具列、自訂詞綴高亮（4 樣式 × 5 色）、常駐階級範圍、懸停詞綴名浮動、`+和 / -不` 快篩與 PoB 複製 |
| [搜尋結果看板](https://yehshune.github.io/poexd/#result-board)                                                             | 官方頁內嵌次級篩選與多件賣家快篩（窄版自動摺疊）、獨立詞綴與 T 階過濾、批次載入控制、依倉庫分倉前往並自動複製倉庫搜尋字串                                                                                                               |
| [釘選物品](https://yehshune.github.io/poexd/#pinned)                                                                       | 將商品連同標價、手續費與賣家存至側邊欄以官方卡片回頭比價，已售出自動歸納                                                                                                                                                                |
| [市集統計](https://yehshune.github.io/poexd/#market-analytics)                                                             | 自動封存官方交易歷史的售出紀錄於本機，依聯盟與帳號檢視營收、以成交當時匯率換算，並可依詞綴數值、非傳奇裝備估計階級與傳奇擲值比對自己的成交價                                                                                            |
| [PoB 購物清單](https://yehshune.github.io/poexd/#pob)                                                                      | 匯入 PoB 代碼或 `poe.ninja`／`pobb.in`／`pastebin` 網址，以裝備紙娃娃與寶石清單檢視並一鍵搜尋；支援 `pobb.in` 分享頁漢化                                                                                                                |
| [書籤與歷史紀錄](https://yehshune.github.io/poexd/#bookmarks)                                                              | 樹狀資料夾（自訂圖示與顏色）、依日期分組的搜尋歷史，與 TFT Trade Extension 雙向匯入匯出，也能自動辨識瀏覽器書籤 HTML 或網址清單匯入                                                                                                     |
| [市集漢化與雙語顯示](https://yehshune.github.io/poexd/#translation)                                                        | 國際服市集以台服繁中或騰訊服簡中顯示，可獨立開啟篩選下拉選單與搜尋結果詞綴的中英並列                                                                                                                                                    |
| [設定、外觀主題與遊戲資料更新](https://yehshune.github.io/poexd/#settings)                                                 | 12 款官方市集直角主題與 4 色自訂 JSON 分享、遊戲改版後免等商店審核的詞綴資料更新、緊湊密度、模組開關、快捷鍵與備份還原                                                                                                                  |

完整變更紀錄見 [Releases](https://github.com/yehshune/PoeXD-Extension/releases)，常見問題見[手冊 FAQ](https://yehshune.github.io/poexd/#faq)。

## 社群與問題回報

日常討論與快速回報可加入 [Discord 社群](https://discord.gg/pSVjxmnBP7)；錯誤追蹤與功能需求請至 [GitHub Issues](https://github.com/yehshune/PoeXD-Extension/issues) 建立回報，附上擴充版本、瀏覽器、PoE 1 或 2、伺服器（國際服／台服／騰訊服／韓服）與重現步驟可加快排查。回報時請勿貼出 `POESESSID` 等 cookie。

## 隱私

書籤、詞綴群組、釘選物品、PoB 清單、市集統計的售出紀錄與偏好設定全部保存在你的瀏覽器本機；市集統計只用你自己的登入狀態，經已開啟的官方市集分頁讀取你的交易歷史（預設每 60 分鐘，可改為 30 分鐘到 6 小時或關閉）；本專案不設用戶後端，也沒有分析或追蹤程式碼。「遊戲資料更新」預設會向開發者發布的公開靜態端點（Cloudflare Workers／GitHub Pages）抓取公開詞綴與 T 階 JSON，不帶 cookie 也不傳送任何個人資料，可隨時於設定關閉。詳見[隱私權政策](./PRIVACY.md)；安全性問題請依 [SECURITY.md](./SECURITY.md) 私下聯繫。

## 開發

需要 Node.js `>= 22` 與 pnpm。

```bash
pnpm install
pnpm dev        # Chrome 開發模式（熱重載）
pnpm test       # 單元測試
pnpm compile    # 型別檢查
pnpm build      # 生產建置
```

完整流程與規範見[貢獻指南](./CONTRIBUTING.md)；架構與決策紀錄在 [GLOSSARY.md](./GLOSSARY.md) 與 [`docs/`](./docs/)。技術棧：WXT、Vue 3、TypeScript、Tailwind CSS 4、Vitest、Playwright。

## 支持與授權

- PoeXD 免費且開源，若對你有幫助，歡迎到[贊助頁](https://yehshune.github.io/support/)支持後續維護。
- 本專案為社群維護的非官方工具，與 Grinding Gear Games 或騰訊沒有隸屬或背書關係。「Path of Exile」為 Grinding Gear Games 的商標。
- 原始碼採用 [MIT License](./LICENSE)；`public/json/` 內的遊戲資料版權屬於 Grinding Gear Games，不在 MIT 授權範圍內，詳見 [NOTICE.md](./NOTICE.md)。

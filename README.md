# POE2 全能助手 v3.0.0（POE2-ToolBox）

面向 **Path of Exile 2 国际服（Steam / Epic `Bundles2` 架构）** 的一体化、零封号风险、轻量化安全套件：
**1219 双字体融合汉化 + 三项实时物价 + 5 档混合过滤器 & 151 项四源语音 + 原生桌面客户端 `POE2全能助手.exe` + 合体防崩 MV3 浏览器扩展**。

---

## 核心模块总览

### 1. 零封号红线与安全引擎（`core/`）
- **硬编码三层白名单（`core/safety.py`）**：
  - 仅允许写入前端本地化 / UI / 2D 图标 / 既有字体槽位：
    - `data/balance/traditional chinese/*.datc64`（**严禁 `.datcl64`**）
    - `data/balance/languages.dat`
    - `data/statdescriptions/**/*.csd`
    - `metadata/ui/uisettings.traditional chinese.xml`、`uisettings.console.xml`、`uisettings.xml`
    - `art/2ditems/**`、`art/uiimages1.txt`、`art/textures/interface/2d/2dart/uiimages/ingame/expedition/**`
    - `art/2dart/fonts/fzfwzhuziaoldmincho-d.ttf`、`fzfwzhuziaoldmincho-e.ttf`（仅复用既有槽位哈希，**绝不向 `_.index.bin` 新增路径**）
  - **纵深防御黑名单**：显式拦截 `metadata/items/`（严禁碑牌词缀贴价）、`metadata/terrain/`、`metadata/effects/`、`shaders/`、`art/models/`、`art/particles/` 及任何 `.exe`/`.dll`、内存注入或 Hook。
- **进程锁、版本锁与冷解压回读**：写前检测游戏进程退出、Steam 活跃更新状态与独占文件锁（待机挂后台的 Steam/Epic 无需退出）；写入后逐条目冷解压校验 SHA256，失败自动回滚；大更新不匹配 `1.0.0c` 时自动切换跨版本增量修复。
- **1219 `1.0.0c(1.0.0.5.3)` 安全融合双字体底板**：
  - 提供 **更纱黑体版（`patches/1.0.0c/`，20 项冷回读校验）** 与 **原版字体版（`patches/1.0.0c_original/`，18 项冷回读校验）**；
  - 完整合入 1.0.0.5.3 术语统一（`驱灵仪式`/`约马克`/`吉恩诺伯爵`/`终末堡垒`/`瓦尔冥约`/`狂热誓言`/`绝杀打击`/`起手打击`/`引爆`/`血兽树脂·丝线·油脂`/`瓦拉库` 等）与 `[Shade|幽影]`/`[BuffMagnitude|强度]`/`gemeffects` 修复；
  - 底板 0 条 A大价格层，锁定不回退 `languages.dat`（13 语言 806B）、`sanctumroomtypes.datc64`（完整 4 元组 8098B）、第 1–6 章永久奖励地图钉（含 `巨白鲨`/`全局护甲`）及 `[Reservation|保留]`。
- **三项实时物价补丁（全部默认开启，仅走 `poe.ninja` / `poe2scout` 白名单）**：
  - 通货/底材（`baseitemtypes.datc64`）+ 暗金（`words.datc64`）+ 整块先驱/暗金碑牌（基于 `poe.ninja` 重写，**强制 `--no-tablet-affixes`，零 `metadata/items/` 写入**，已彻底移除第三方裸 IP 接口）；
  - 统一 `物品名 [价格]` 5 档彩色渲染；低挂单/多变体暗金自动标为 `[~价格]`；缓存 `words.clean.datc64` 与 `baseitemtypes`/`endgamemaps` 洁净表，支持**三表字节级无损清除**；记录快照时间戳（客户端超过 24h 自动提醒过期）。
  - > **第三方查价工具兼容说明**：开启暗金/碑牌物价后，EE2/APT/PoB 导入读到的物品名会附带 `[价格]`；本助手内置查价器会自动剥离所有工具箱标注，如需配合第三方工具可在设置中单独关闭暗金/碑牌物价开关。
- **三语词典导出器（`core/dict_exporter.py`）**：
  - 从融合补丁 + Steam 原版洁净基线导出 1:1 简/繁/英词典至 `assets/i18n/poe2_trilingual_dict.json`（9.20 MB，含 JSON Schema 校验），覆盖 5,500 底材、631 暗金、1,208 技能、1,461 辅助、3,642 天赋、1,174 关键词、556 区域（含 `[★]`/`[☆]`）、11,699 条 CSD 词缀与 36 项伪词缀；**官方 trade2 stats 对齐率 98.33%（9,287 / 9,445）**。

### 2. 5 档 AA 混合精分过滤器 + 151 项四源简体中文语音
- **剑心 1219 过滤规则优化**：
  - 6 项新维金/矿石词条从 `RestEx` 兜底移入专属分桶；`Sacred Focus` 升入 `UNIQUE_SUPER`；补齐 `Dousing Charm`、`"of Ravaging"`；与 NeverSink 1.0.1a 取并集吸纳剑心 22 项 82+ 白底；1–4 档新增静音 `武圣手套`（Normal + ilvl=75 + Gloves）规则；刻意排除剑心 2 处瑕疵（`Fragments of the Past` 与小写 `Fist of Kalguur`）及 5 个未使用音频。
- **151 项四源语音包（0 条 A大语音，`assets/filter/AA音效/`，10.76 MB）**：
  - 精准分配：**文子 10 槽 + 剑心高清重制 2 槽 + 曼波唱歌 54 槽（含 `完美崇高石.mp3` 11.05s）+ 曼波纯声 42 槽 + 剑心音效 43 槽 = 151 槽**；
  - 经 `ffmpeg volumedetect` 逐条校准音量至 `[45, 220]`；
  - `sound_manifest.json` 内置 142 项历史官方 SHA256（`retired_official_sha256s`），同步时自动平滑升级旧版官方音频，同时 100% 保护玩家自定义替换的 MP3。

| 档位 | 文件名 | 适用阶段 | 核心特点 |
|---|---|---|---|
| **1 档** | `AA_1_剧情开荒.filter` | 1–65 级剧情开荒 | 保留过渡白蓝黄装、品质装、全通货/卷轴/药水/符文/任务物与全部未切割宝石；含静音 `武圣手套` |
| **2 档** | `AA_2_异界起步.filter` | T1–T14 拓图 | 隐藏常规白蓝装与卷轴，保留全部黄装、T1–16 引路石（T11+ 高亮）与实用通货；含静音 `武圣手套` |
| **3 档** | `AA_3_异界进阶.filter` | T15 攒 100D 主力 | 砍掉垃圾装与低阶图，稳留高价宝石、T11+ 与特殊引路石、80+ 试炼币、1x2/2x1/1x3/3x1 遗物、82+ 做装白底与实用通货 |
| **4 档** | `AA_4_高效速刷.filter` | 100D 冲猎首 | 极简装备屏显，不漏 1–2C 小货，精准高亮机会石底材、高阶底材 T4 黄/T3 蓝与全高价通货/精华/裂片 |
| **5 档** | `AA_5_终局打宝.filter` | 猎首/高亢奋大后期 | 防刷屏极致收紧，仅留高阶通货、5C+ 与 Lv20 宝石、T15 特殊图–T16、全传奇石板、83+ 试炼币、82+ 顶底与 T0/T1 大货 |

### 3. 轻量原生桌面客户端 `POE2全能助手.exe`（`client/`）
- **纯安装版架构与低内存待机**：纯 .NET Framework 4.8（C# 5.0，`csc.exe` 离线 0 警告编译，内置 9 帧多尺寸 Win32 应用图标）+ 本地化 WebView2 + 原生 HTML/CSS/JS 双主题 UI；程序安装目录严格只读（默认 `E:\Program Files\POE2-ToolBox`，无 E 盘自动回退 `{autopf}\POE2-ToolBox`），全部用户配置/缓存/首次基线备份/日志隔离存放在 `%LOCALAPPDATA%\POE2-ToolBox\`；**关闭主窗或隐藏悬浮窗后立即回收 `msedgewebview2.exe`，托盘待机工作集 ≤ 30 MB 且 0 残留**；所有重任务经 `core/cli.py --json` NDJSON 子进程执行并纳入 Win32 Job Object（`KILL_ON_JOB_CLOSE`）。保留 `POE2补丁工具箱.bat` 作为命令行保底入口。
- **8 大导航分区与官方风图标库**：概览与一键同步（含补丁失效/24h 过期提醒、官方通货图标汇率卡）、查价与剪贴板连扫记账板、找货工作台（本地 620+ 行情快照翻查 + 一键生成 trade2 精确搜索链接）、双字体补丁与三项物价开关、5 档过滤（vivid 鲜艳高亮 v4.0 默认 + velvet 经典丝绒）与 151 项四源音效（5 源筛选/HTML5 试听/拖拽替换/单条恢复/SHA 自改标记）、浏览器扩展中心（探测已安装浏览器 + 3 步加载引导 + 8 站点开关 + 同步词库）、备份恢复与大更新审计、网络代理/热键冲突检测/OCR 诊断/一键导出脱敏诊断包与首次运行向导。`assets/icons/` 集成 103 枚官方风 PoE2/Atlas `.webp` 图标（SVG 仅用于导航栏与纯 UI 控件），全站 0 破图。
- **三语查价器与游戏内辅助**：
  - 仅在 `PathOfExile*.exe` 前台时激活热键（支持 PoE Overlay II 默认与 EE2 一键预设）；遵守 GGG "一次按键 = 一个服务器动作"规则；
  - 查价优先发送 `Ctrl+Alt+C`（失败回退 `Ctrl+C`）并还原原剪贴板，自动剥离全部工具箱标注，解析简/繁/英物品、计算物理/元素/总 DPS、护甲/闪避/护盾、伪词缀与 T 级徽章并生成 trade2 查询体；
  - **4 层防掉线**：本地 `poe.ninja` 秒查分流 → 滑动窗口令牌桶 `RateLimiter`（严格遵守 `X-Rate-Limit-*`/`Retry-After` + 30s LRU + 单次 `/fetch` ≤ 10 条）→ 可选官网页登录 → 断网/维护自动降级本地估价；
  - **透明非抢焦悬浮窗**（`WS_EX_NOACTIVATE` + 无 `WS_EX_LAYERED` + 闲置释放）、只读增量 `Client.txt` 简/繁/英私聊提醒条 + 刷图计时器、按需加载 WinRT OCR（`zh-Hans-CN`）。

### 4. 合体版 Chrome/Edge MV3 浏览器扩展（`extension/`）
- 基于 MIT 协议的 `yehshune/PoeXD-Extension`（`v1.18.1`，commit `0ca554c67b1191169f60fb49dff2501678fedcfe`，保留原 `LICENSE` 与 `extension/NOTICE.md`）。
- **彻底根除 Blink 崩溃**：移除全部 6 处源码（含 Shadow DOM 组件）及 Tailwind v4 `@supports` 中的 `content-visibility: auto` 与 `contain-intrinsic-*`，扫描 `extension/dist/` 全部 26 份产物 **0 命中**；完整保留双栏/Result Board/LiveSearch/找相似/符文试算/PoB 购物清单，5 份实机书签 JSON 100% 无损往返。
- **统一单引擎翻译与增强**：
  - 单引擎接管不与 PoeXD 争抢 DOM，支持 **官方简体 / 官方繁体 / 英文原版 / 中英对照** 4 种模式与按站点开关的选项页；
  - 覆盖 `pathofexile.com/trade2`、`pathofexile2.com`、`pathofexile.tw`（含中文简/繁/拼音首字母搜索输入映射）、`poe.ninja/poe2`（可拖拽侧栏、中文模糊搜索方向键导航、`Alt` 锁悬浮窗、PoE2DB/Wiki 跳转、宝石一键复制）、`pobb.in`、`poe2scout.com`；
  - 增量 `MutationObserver` + `WeakSet` + 节流，跳过 `input`/`textarea`/`contenteditable`/`code`/`pre`；收紧 `host_permissions`，保留默认 MV3 CSP，词库位于 `extension/dist/data/poe2_trilingual_dict.json`。

---

## 仓库目录结构

```text
POE2全能补丁工具箱/
├── POE2全能助手.exe                # 轻量原生桌面客户端主入口（含 9 帧多尺寸图标，依赖同目录 3 个 WebView2 DLL）
├── Microsoft.Web.WebView2.*.dll    # 本地化 WebView2 托管运行时 DLL + WebView2Loader.dll
├── POE2补丁工具箱.bat              # 命令行保底入口（UTF-8，支持自更新安全重载）
├── version.json                    # 版本号（3.0.0）、仓库配置与更新摘要
├── README.md / README_使用说明.txt # 完整文档与离线纯文本速查
├── docs/
│   └── cli_protocol.md             # CLI NDJSON 协议规范（桌面客户端唯一后端接口）
├── core/                           # Python 核心引擎（安全白名单/补丁/三项物价/过滤/音效/词典/CLI）
│   ├── safety.py / config.py / bundles.py / datc64.py / csd.py / backup.py / fonts.py
│   ├── price_engine.py / filter_engine.py / installer.py / audit.py / updater.py
│   ├── dict_exporter.py            # 简/繁/英三语词典导出与 trade2 stats 对齐引擎
│   ├── cli.py                      # 交互菜单 + 非交互 NDJSON 流式后端
│   ├── price_vendor/               # poe.ninja + poe2scout 实时物价与碑牌定价（已清除裸 IP 接口）
│   └── filter_vendor/              # AA_1..5 过滤器生成器、WCAG 与 151 音效/模拟掉落校验器
├── client/                         # M2 桌面客户端工程（C# 5.0 + 原生 Web UI + 离线构建与单测）
│   ├── build.ps1                   # csc.exe 离线构建脚本（/warnaserror+）
│   ├── lib/                        # 本地化固定版本 WebView2 SDK（1.0.4402.50，SHA256 锁定）
│   ├── src/                        # 13 份 C# 5.0 源码（托盘/悬浮窗/热键/三语查价/限流/Client.txt/OCR）
│   ├── web/                        # 4 份原生双主题 Web UI（index.html/styles.css/app.js/overlay.html）
│   └── tests/                      # C# 客户端自动化单测（21 项，覆盖 112 份三语剪贴板夹具、全量 IPC 契约与异步竞态）
├── extension/                      # M3 合体 MV3 浏览器扩展工程（MIT PoeXD + 统一翻译单引擎）
│   ├── LICENSE / NOTICE.md         # MIT 许可与第三方来源/权限审计说明
│   ├── scripts/build-dist.mjs      # 一键构建 MV3 至 extension/dist/ 并执行 0 崩溃 + WAR 闭环门禁扫描
│   ├── src/i18n/                   # 统一翻译内核、trade2 中文搜索助手、poe.ninja 增强器
│   ├── entrypoints/                # unified-i18n 内容脚本、typed background 词库缓存、8 站点 options 选项页
│   ├── tests/                      # Vitest 门禁测试（453 套件全通过：MV3/防崩/5份书签/8站点翻译/WAR闭环）
│   └── dist/                       # 已构建可直接在 Chrome/Edge 加载的 MV3 扩展包（含 2.5MB 轻量运行词库）
├── assets/
│   ├── icons/                      # 103 枚官方风 PoE2/Atlas .webp 游戏图标 + 33 枚导航/UI SVG + icon_manifest.json
│   ├── i18n/                       # poe2_trilingual_dict.json (9.20 MB) + JSON Schema
│   ├── rules/                      # 跨版本汉化/地图钉/CSD 规则库
│   ├── filter/                     # filter_config.json (4.0-vivid/velvet) / sound_manifest.json / 151 项 AA音效/
│   └── fonts/                      # 更纱黑体 UI 简体双字重
├── patches/
│   ├── 1.0.0c/                     # 1219 融合安全版（更纱黑体，20 项校验）
│   └── 1.0.0c_original/            # 1219 融合安全版（原版字体，18 项校验）
├── installer/                      # Inno Setup 6 纯安装版工程（默认 E:\Program Files\POE2-ToolBox + 简体中文向导）
├── tests/
│   ├── run_unit_tests.py           # M1 单元测试套件（20 项）
│   ├── run_sandbox_tests.py        # M1 沙箱全流程验收套件（10 项，零触碰真实游戏与真实 %LOCALAPPDATA%）
│   ├── generate_clipboard_fixtures.py # 112 份三语双格式剪贴板样本生成器
│   └── fixtures/clipboard/         # en / zh_tw / zh_cn 112 份真实词典驱动测试夹具
├── backups/ / cache/ / reports/    # 运行期备份、生成过滤器与审计/进度报告
```

---

## 快速上手与命令行

- **桌面端推荐**：直接双击根目录 **`POE2全能助手.exe`**，按首次运行向导确认游戏目录、代理与热键后，即可在界面中一键安装 1219 双字体补丁、每日同步物价/过滤/151 音效，以及按 3 步引导加载 `extension/dist/` 浏览器扩展。
- **命令行保底入口**：双击 `POE2补丁工具箱.bat`，或通过 `core/cli.py --json` 调用任意子命令（完整协议见 [docs/cli_protocol.md](docs/cli_protocol.md)）：
  - `--status` / `--self-check` / `--net-diag`
  - `--apply-patch [--font sarasa|original] [--no-prices]`
  - `--daily-sync` / `--price-only` / `--clean-price`
  - `--export-dict [--sync-extension]`
  - `--sync-filters` / `--uninstall-filters` / `--restore-sfx <名称>`
  - `--backup-list` / `--restore <id>` / `--audit` / `--check-update` / `--update` / `--rollback-update`

---

## 全量自动化验收命令

1. **M1 单元测试 + 沙箱测试 + 过滤器 151 音效校验**：
```powershell
.\runtime\python\poe_python.exe .\tests\run_unit_tests.py
.\runtime\python\poe_python.exe .\tests\run_sandbox_tests.py
.\runtime\python\poe_python.exe .\core\filter_vendor\validate_filters.py
```

2. **M2 桌面端离线编译 + C# 112 夹具单测 + 沙箱冒烟测试**：
```powershell
powershell -ExecutionPolicy Bypass -File .\client\build.ps1 -OfflineOnly
powershell -ExecutionPolicy Bypass -File .\client\tests\run_client_tests.ps1
.\POE2全能助手.exe --smoke-test --cache-root .\cache\smoke_sandbox --proxy http://127.0.0.1:7890
```

3. **M3 MV3 扩展构建、防崩扫描与 Vitest 门禁**：
```powershell
Set-Location .\extension; node .\scripts\build-dist.mjs
npx vitest run tests\unified-allinone-m3.test.ts tests\bookmark-transfer.test.ts tests\bookmark-transfer-tft.test.ts
```

---

## v3.0.0 一体化升级说明（2026-12-19）

### 安装版架构（推荐）
- 运行 `dist_release\POE2全能助手_Setup_v3.0.0.exe` 安装：可自由选择安装目录（默认 `E:\Program Files\POE2-ToolBox`，无 E 盘自动回退系统目录）；开始菜单提供 `POE2 全能助手`、`浏览器扩展目录 (extension\dist)`、`命令行保底入口`、`卸载 POE2 全能助手`；可选创建桌面快捷方式（默认勾选）与开机静默自启 `--minimized`（默认不勾选）。
- **程序安装目录只读**，所有用户数据固定落在 `%LOCALAPPDATA%\POE2-ToolBox`：`config.json`、`cache\`、`backups\`（含首次基线备份）、`reports\`、`logs\`、`webview2_profile\`；自更新回滚快照位于 `cache\update_rollback\`。卸载时默认保留用户数据目录，避免误删首次基线备份。
- 安装程序内置 WebView2 Runtime 注册表检测与中文向导；开发/测试仍可用 `--data-dir / --cache-root / --config-path / --backup-root` 指向仓库内沙箱目录。
- 手动构建安装包：`powershell -ExecutionPolicy Bypass -File .\installer\build_installer.ps1`（需 Inno Setup 6；脚本内置白名单完整性自检并产出 `dist_release\SHA256SUMS.txt`）。

### 客户端与查价体验
- 全新暗金玻璃拟态主控台（8 页导航：总览 / 查价器 / 找货工作台 / 补丁与三项物价 / 过滤与 151 项音效 / 浏览器扩展 / 备份与审计 / 网络与设置）与 EE2 / PoE Overlay II 风格查价悬浮窗；品牌盾徽图标（多尺寸 ICO + `logo.svg` + `assets/icons` 图标库 `icon_manifest.json`）。
- 查价悬浮窗：词缀复选框 + Tier 徽章 + min 输入 + **Roll 百分比条**、稀有度渐变标题条、通货图标自动匹配、属性九宫格、本地估价横幅 + 价格分布直方图、实时挂单与复制密语。
- 找货工作台（零网络本地行情快照 618 条 + 实时叠加层）支持关键词/分类/预算/排序二次过滤，并新增 **一键生成并打开精确 trade2 搜索链接**（在线状态、底材英文名、符文孔下限 `rune_sockets`、预算上限 D/E 与价格升序），支持复制链接。
- V1 全链路 Bug 修复：本地行情快照真实解析（618 条 + cache/price_cache 叠加 + 合成汇率）、共享 HttpClient/CookieContainer 内存会话、Alt+Q 精确查询与降级、Per-Monitor-V2 DPI、CrashLogger 脱敏滚动、WebView 竞态串行化、非抢焦悬浮窗、热键与剪贴板备份、主题/配置热刷新、WebView2 孤儿进程回收（`WebViewProcessReaper`）、扩展轻量运行时词库（2,615,355 B ≤ 3 MB）与 SPA 路由。

### 过滤器鲜艳高亮配色 v4.0（默认 vivid）
- `assets/filter/filter_config.json` 升级为 `4.0-vivid`，内置 `vivid`（默认）与 `velvet`（旧丝绒经典）双调色板共 78 样式；全部通过 text/bg 对比 ≥ 4.2、边框/底色色距 ≥ 48 与定价标签门禁；5 档 222/222 模拟、151/151 音频 0 错 0 警。
- 调色板预览：`reports/filter_palette_preview.html`（vivid / velvet / 并排三 Tab）；客户端过滤页可切换配色并 `--sync-filters --filter-palette <vivid|velvet>` 一键重生成部署。

### 浏览器扩展 P2 站点
- 新增 `maxroll.gg/poe2`、`mobalytics.gg/poe-2`、`filterblade.xyz`、`craftofexile.com` 四个站点选项开关与统一三语翻译支持；最小 host_permissions（maxroll/mobalytics 仅限 PoE2 路径前缀），自动跳过表单（`<form>` 及表单控件）与代码块（`<code>/<pre>`）。

### 终极验收速查
```powershell
.\runtime\python\poe_python.exe tests\run_unit_tests.py             # 20/20 PASS
.\runtime\python\poe_python.exe core\filter_vendor\validate_filters.py  # 5/5 vivid 0 错 0 警
powershell -ExecutionPolicy Bypass -File .\client\build.ps1 -OfflineOnly
powershell -ExecutionPolicy Bypass -File .\client\tests\run_client_tests.ps1  # 21/21 PASS
cd extension; npx vue-tsc --noEmit; node scripts\build-dist.mjs; npx vitest run
powershell -ExecutionPolicy Bypass -File .\installer\build_installer.ps1
```
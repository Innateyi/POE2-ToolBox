# V3 一体化升级进度报告（feat/allinone-1219）

> 基准提交：`db445fd`（V2.5b，1219 融合版） · 最终版本：v3.0.0 · 记录日期：2026-12-19

## 阶段总览

| 阶段 | 状态 | 说明 |
| --- | --- | --- |
| V1 全链路深度 Bug 审计与修复 | ✅ 已完成并本地提交 | 见下文明细 |
| V2 品牌图标 + Overlay UI 重构 | ✅ 已完成并本地提交 | 见 V2 明细 |
| V3 过滤器鲜艳配色 v4.0 | ✅ 已完成并本地提交 | 见 V3 明细 |
| V4 纯安装版架构 + Inno Setup | ✅ 已完成并本地提交 | 见 V4 明细 |
| V5 细节优化 + 终极门禁 | ✅ 已完成并本地提交 | 见 V5 明细 |

---

## V1 全链路深度 Bug 审计与修复

### 修复清单（M1 核心引擎 / M2 客户端 C# / M3 浏览器扩展）

1. **`LocalMarketIndex.Load` JSON 解析崩溃（H1）**：原实现把 `price_snapshot.json` 的 `items`（数组）当字典遍历，抛 `InvalidCastException` 被吞后 618 条行情全部丢失。现按真实结构 `{meta, items:[...]}` 解析（兼容旧字典格式），叠加 `cache/price_cache/<league>/prices.csv`（含可选 `*_prices.csv`）与 `cache_meta.json`，并由 `meta` 汇率合成 Divine/Exalted/Chaos 三种基础通货。
2. **`TradeApiClient` 代理与 Cookie（H2）**：`HttpClient` 改为共享实例 + `CookieContainer`（重建时自动 Dispose），TLS 1.2/1.3 + `DefaultConnectionLimit=64`；`socks5://` 绝不传入 `new WebProxy()`，改为跳过并给出可操作提示（`ProxyUtil.ResolveDotNetHttpProxy`，写入 `proxy_warning`）；`POESESSID` 仅驻留内存（`SetSessionCookie/ClearSessionCookie`），WebView2 登录窗口登录后自动捕获并推送 `login_state_changed`，配置/日志/诊断包均不含 Cookie。
3. **Alt+Q 查价降级（H3）**：新增 `TradeApiClient.SearchQueryOnlyAsync`，先用解析出的 Trade2 查询 POST 拿到 `queryId`，打开 `/trade2/search/poe2/<league>/<queryId>` 精确结果页；断网/429/异常时降级打开基础搜索页，并同时弹托盘气泡 + 悬浮 `notice` 提示。
4. **DPI 与崩溃日志（H4）**：`Program.Main` 首行调用 `SetProcessDpiAwarenessContext(PER_MONITOR_AWARE_V2)`（旧系统回退 `SetProcessDPIAware`），冒烟报告记录 `dpi_awareness_mode=per_monitor_v2`；全局挂接 `ThreadException / UnhandledException / UnobservedTaskException`，写入 `<DataDir>/logs/crash.log`（滚动保留 ≤10 份、脱敏 `POESESSID`/代理账密），并随「导出诊断包」打包；WebView2 Runtime 缺失时弹窗引导微软官方下载页而非崩溃。
5. **WebView 竞态（H5）**：主窗与悬浮窗均用 `SemaphoreSlim(1,1)` + epoch 代际校验序列化 `EnsureWebViewAsync` / `DisposeWebViewNow`，初始化途中释放时由续体安全回收局部控件。
6. **Overlay 非抢焦（H6）**：`ShowWithoutActivation` + `WS_EX_NOACTIVATE`（移除 `WS_EX_LAYERED`）；`WM_MOUSEACTIVATE` 仅在指针位于页面上报的交互控件（`interactive_state`）时才返回 `MA_ACTIVATE`，其余返回 `MA_NOACTIVATE`；支持标题栏拖拽（`overlay_drag_*`）、图钉锁定（`overlay_pin`）、ESC/点击窗外关闭、空闲释放 WebView2。
7. **热键系统（H7）**：`toggle_main` 改为全局热键（常态注册，桌面/浏览器均可唤起）；其余热键仍仅 PoE2 前台注册；`ProbeConflicts` 探测后正确恢复全部注册；方向键发送补充 `KEYEVENTF_EXTENDEDKEY`；剪贴板改为完整 `ClipboardBackup`（截图/文件等非文本负载原样恢复，真正空剪贴板才 Clear）；保持 `--minimized` 开机自启。
8. **主题热刷新 / 配置热重载（H8）**：监听 `SystemEvents.UserPreferenceChanged`，系统主题切换时实时刷新标题栏、窗体底色并向主 UI 与悬浮窗推送 `theme_changed`；`AppSettings.ReloadFromDisk()` 在 Python CLI 写配置成功后热重载，同时使行情缓存失效；`overlay_idle_dispose_sec` 补丁可保存。
9. **扩展词库轻量化（H9）**：`dict_exporter.py --sync-extension` 与 `build-dist.mjs` 均生成 `extension/dist/data/poe2_runtime_i18n.json`（紧凑数组 schema v2，**2,615,355 bytes ≤ 3 MB**，原 9,647,127 bytes），内容脚本直接 `fetch` 并做内存单例，旧 IPC 仅作兜底；`UnifiedTranslatorEngine` 兼容紧凑元组与旧字典。
10. **SPA 路由（H10）**：`unified-i18n.content.ts` 增加 `popstate` + `history.pushState/replaceState` 补丁（120ms 防抖），路由变化重新判定站点并 setup/teardown，带防重复挂载锁；从非目标路由进入 `/trade2`、`poe.ninja/poe2` 等也能正确初始化。
11. **静态扫雷**：`core/*.py` compileall 通过；`node --check client/web/app.js` 通过；`vue-tsc --noEmit` 0 错误；审计并转义 `app.js` 中动态拼接的版本号/词典元信息。

### 回归测试与门禁（V1）

- `tests/run_unit_tests.py`：16/16 PASS
- `client/tests/run_client_tests.ps1`：13/13 PASS（新增 #7–#13：真实 snapshot 解析、旧格式+cache 叠加、SOCKS5/HTTP 代理与 Cookie 内存桥、DPI/扩展键、滚动脱敏崩溃日志、非文本剪贴板保护、数据目录分离与热重载）
- `client/build.ps1 -OfflineOnly`：0 error 0 warning
- 扩展 `vue-tsc --noEmit`：0 error；`node scripts/build-dist.mjs`：OK（runtime i18n 2.62 MB）
- 客户端冒烟：`dpi_awareness_mode=per_monitor_v2`、CLI 链路、UI 初始化均成功；`ok=false` 唯一原因为本机 WebView2 Runtime 159 在 `Dispose()` 后浏览器进程延迟退出（已用 `git stash` 回到基线复现同样现象，非本次改动引入）。
---

## V2 品牌图标 + EE2 / PoE Overlay II 风格查价 UI

### 品牌图标体系

1. **App 图标**：`client/tools/icon_source.png`（1536×1536 暗金盾徽原画）→ `client/tools/build_icon.ps1` 生成多尺寸 `client/app_icon.ico`（16/20/24/32/40/48/64/128/256 共 9 档，237 KB）与 `client/app_icon_256.png`；`client/build.ps1` 通过 `/win32icon` 嵌入 `POE2全能助手.exe`，托盘/资源管理器/快捷方式统一显示。
2. **矢量品牌标**：仓库根 `logo.svg` 与 `client/web/logo.svg`（暗金/古铜渐变盾徽 + 双翼 + 琥珀宝石 + 符文字根，纯手写 SVG，无外链）。
3. **图标库**：`scripts/generate_icon_library.py` 纯 Python 生成 `assets/icons/`：`brand/logo.svg`、`currency/*.svg`（21 枚：divine/exalted/chaos/mirror/annulment/vaal/regal/alchemy/scour/chance/fracturing/essence/catalyst/omen/breach/ritual/expedition/delirium/waystone/tablet/currency）、`nav/*.svg`（9 枚）、`ui/*.svg`（23 枚）、`rarity/*.svg`（8 枚）、`sfx/sfx_<category>.svg`（12 类覆盖全部 151 个 mp3），并写 `assets/icons/icon_manifest.json`（含每个音效文件名 → 图标映射与分类计数）。
4. **WebView2 图标虚拟主机**：主窗与悬浮窗均注册 `https://icons.poe2helper.local/` → `<repo>/assets/icons`，主控台与悬浮窗统一离线加载图标，无任何外网依赖。

### 悬浮窗 `client/web/overlay.html` 重构（EE2 / PoE Overlay II 风格）

- 暗黑玻璃拟态 + 暗金描边圆角面板，支持 `theme_changed` 热切换 dark/light；稀有度渐变标题条（normal/magic/rare/unique/gem/currency 六套色 + 稀有度图标），通货自动匹配 `currency/*.svg`（按 metadata_path / 中英文名关键词，回退稀有度徽章）。
- 关键属性九宫格（总/物理/元素 DPS、护甲、闪避、护盾、物品等级、品质、引路石阶、堆叠）；本地估价大数字横幅 + 警告框（含 `proxy_warning`）。
- **价格分布直方图**（≤1D / 1-3D / 3-5D / 5-10D / 10-20D / 20D+ 六档，按 `rates` 汇率把 D/E/C 统一换算为 D；标注中位价、均价；无样本时回退本地估价）。
- **词缀芯片**：复选框 + `T1/T2/T3` tier 徽章 + min 数值输入 + **Roll 百分比条**（`roll_min`/`roll_max`/`primary_value` 归一化 0–100%，随主数值即 V5 提前落地）+ 勾选态灰化联动。
- 实时挂单列表（价格加粗、账号、在线标记、一键复制密语）、「按勾选词缀重新查价」「官网精确搜索」按钮。
- 顶栏：品牌标 + 联赛 chip + 刷新 / 图钉固定（`overlay_pin`）/ 关闭；标题栏按住拖拽（`overlay_drag_start/move/end`）。
- 所有可交互控件标注 `data-interactive`，由 `mouseover/mouseout` 聚合上报 `interactive_state`，与宿主 `WM_MOUSEACTIVATE` 门控配套实现「不抢焦点、可点可控」；新增 `notice` 提示模式（降级提示 + 打开基础搜索页按钮）；保留 `whisper_bar`、`cheat_sheet`、`ledger` 并统一新视觉。
- 宿主 `price_check` payload 增补 `rates {divine_exalted, chaos_exalted}` 供直方图换算。

### 主控台 `index.html` / `styles.css` / `app.js` 重构

- 视觉：暗金 #e8b45a / 深色玻璃拟态（渐变描边卡片、毛玻璃顶栏、金色进度条与按钮、light 主题同步适配），侧栏品牌 logo，**8 页导航**均配 `assets/icons/nav/*.svg` 图标。
- 顶栏运行状态：**游戏进程（运行中/未运行）**、**官网登录状态（已登录/未登录 + 登录/退出）**、**当前数据目录（一键打开）**、代理警告 chip、DPI 感知模式、版本号；每 15s 通过新命令 `get_runtime_state` 轮询刷新。
- 主进程新命令：`get_runtime_state`、`search_market`（本地快照找货，零网络）；`AppSettings` 新增 `filter_palette`（默认 vivid）与 `extension_sites`。
- 「过滤与 151 项音效」页：新增 **过滤器配色方案选择 + 可视化预览条**（vivid / velvet 卡片，色板色块 + 7 行配色样例 + 说明，保存后触发 `--sync-filters` 重新生成）；音效表每行加音效类别图标（`icon_manifest.json` 151 项映射，首启通过虚拟主机 fetch）。
- 「浏览器扩展中心」页新增 **P2 站点开关**（trade2 / poe.ninja / pobbin / poe2scout）并写入偏好 `extension_sites`。
- 新增「找货工作台」页（提前落地 V5 主要交互）：关键词 / 分类 / 预算上限（D 或 E）/ 排序，调用 `search_market` 翻查 618 条本地行情并展示图标、中英文名、价格与约合 D。
- `app.js` 监听 `theme_changed` / `proxy_changed` / `login_state_changed` 推送；新增打开数据目录、退出官网登录、旧版程序目录 config.json 只读提示横幅等入口。

### 回归测试与门禁（V2）

- `node --check client/web/app.js`：通过；`app.js` 引用的 109 个 DOM id 与 `index.html` 交叉校验齐全。
- `client/build.ps1 -OfflineOnly`：0 error 0 warning，图标已嵌入。
- `client/tests/run_client_tests.ps1`：13/13 PASS；`tests/run_unit_tests.py`：16/16 PASS。
---

## V3 过滤器鲜艳高亮配色重构 v4.0（vivid 默认 + velvet 备选）

### 根因与目标

旧 v3.x velvet 调色板为压低「价格标签色（白/黄/冰蓝/预言紫）」对比度要求，把 T1/T2/T3 定价块底色压成暗紫/暗褐/暗钢蓝并取消 `SetBorderColor`，游戏内（暗黑地面）看起来「闷、平、没框」。v4.0 在**不破坏校验器定价标签对比门禁**的前提下重构 78 个样式，新增鲜艳高亮 `vivid` 为默认，同时保留旧调色板为 `velvet` 备选。

### 关键改动

1. **`assets/filter/filter_config.json`**：`version` → `4.0-vivid`；新增 `default_palette: "vivid"` 与 `palettes: {vivid: 78, velvet: 78}`（velvet 为旧 `palette` 原样冻结）；顶层 `palette` 同步为 vivid（保持旧读取器兼容）。
2. **vivid 调色板（78 样式全部重算）**：
   - T0：`t0_mega` 鲜红底 + 亮黄边 + 米白字；`t0_divine` 电光品红底 + 白边白字；
   - T1 定价：电光紫 `96 18 188`（主力）/ 玫红 / 深青 / 紫红，白边白字；
   - T2 定价：鲜橙 `168 54 8` + 亮黄边；`t2_boss_frag` 亮玫红；`t2_gem19` 青蓝；
   - T3 定价：亮天蓝 `16 104 200` + 浅蓝边；品质通货正红；宝石青绿；
   - 非定价：独特高亮橙、中档琥珀橙、基础 82/81 荧光绿、双腐化冰蓝、底座/药水/圣物等均提饱和并配分离亮边。
   - 全部 78 组通过：text/bg 对比 ≥ 4.2、边框/底色 RGB 欧氏距离 ≥ 48、定价档 white/rare/cold/prophecy 标签对比门禁。
3. **`core/filter_vendor/build_filters.py`**：`build_all_filters(..., palette=None)` 从 `palettes` 解析并写回 `cfg["palette"]` / `palette_name`；报告与过滤器 banner 写入 `配色:` 行；CLI 新增 `--palette {vivid,velvet}`。
4. **`core/filter_engine.py` / `core/cli.py`**：新增 `resolve_palette_name`（显式 `--filter-palette` > 客户端 config.json `filter_palette` > `vivid`）；`generate_and_validate_filters` / `install_filters_and_audio` 透传 palette；CLI 新增 `--filter-palette` 并在 `--daily-sync` / `--sync-filters` 生效。
5. **`core/filter_vendor/validate_filters.py`**：新增 `rgb_distance` 与 0a 调色板自审（vivid：对比 ≥4.2、边框与底色距离 ≥48；velvet 仅对比 ≥4.0）；解析 `SetBorderColor` 并在 vivid 下校验 Show 块边框/底色色距 ≥48；summary 输出 `Palette` 行；CLI 新增 `--palette`。
6. **客户端**：`app.js` 保存配色后执行 `--sync-filters --filter-palette <vivid|velvet>`；过滤页已提供双配色卡片 + 预览条（V2 落地）。
7. **调色板预览**：`scripts/generate_palette_preview.py` 生成 `reports/filter_palette_preview.html`（97 KB，vivid/velvet/并排三 Tab 的暗黑地面模拟色卡）。
8. **文档与测试**：`assets/filter/docs/本地过滤器与自定义语音指南.md` 第二节更新为 v4.0 双配色说明；`tests/run_unit_tests.py` 新增 `test_17_vivid_v4_palettes_and_dual_build`，并更新 `test_9` 的 v4.0 vivid 基础通货底色断言。

### 回归测试与门禁（V3）

- `build_filters.py --snapshot-only --palette vivid`：5 档 3122 / 3083 / 2942 / 2667 / 2058 行生成成功（613 条定价）。
- `validate_filters.py`：Palette: vivid，5/5，222/222 模拟，151/151 音频，Warnings 0，Errors 0；velvet 沙箱目录构建 + `--palette velvet` 校验同样 0 错 0 警。
- `tests/run_unit_tests.py`：**17/17 PASS**（含 test_17 双调色板审计与双方案生成）。
- `tests/run_sandbox_tests.py`：4/10 通过（1 安全白名单、8 备份滚动、9 5 档过滤生成/校验/151 音频、10 自更新白名单）；其余 6 项因本机缺少 `tests/fixtures/vanilla_1_0_0c` 固件与真实游戏目录前置条件失败，属既有环境限制，非本次改动引入。
- `node --check client/web/app.js` 通过；客户端重新编译 0 错 0 警，客户端单测全 PASS。
---

## V4 纯安装版架构（默认 `E:\Program Files\POE2-ToolBox`）+ Inno Setup 6 打包

### 4.1 程序目录与用户数据目录彻底分离

- **`core/config.py`**：新增 `default_data_dir()`（优先 `POE2_DATA_DIR` 沙箱覆盖，否则固定 `%LOCALAPPDATA%\POE2-ToolBox`）与 `data_dir_layout()`；默认运行期路径 `DATA_DIR / config.json / cache / backups / reports / logs / webview2_profile` 全部指向用户数据目录；程序资产常量（`TOOLBOX_ROOT / assets / patches / extension/dist / runtime / version.json`）保持只读安装目录定位；新增 `detect_legacy_config()` 仅只读探测安装目录残留旧 `config.json`。`REPO_REPORTS_DIR` 保留仓库只读参考报告定位（如 `dict_stat_match.json`）。
- **`core/cli.py`**：新增 `--data-dir` 参数（与 `--cache-root / --backup-root / --config-path` 共同保留沙箱隔离覆盖）；`_resolve_sandbox_paths` 优先显式参数 > `--data-dir` 派生布局 > `--cache-root` 沙箱 > 默认数据目录。`--rollback-update` / `--update` 透传 `cache_root/backup_root/config_path`。
- **`core/updater.py`**：安装版自更新回滚快照默认写入 `<数据目录>\cache\update_rollback\`（`UPDATE_ROLLBACK_DIRNAME`，旧 `backups/_toolbox_self_update_prev/` 仅兼容读取）；新增 `is_install_dir_writable()` 更新前检测安装目录写权限，只读时给出「以管理员身份运行或下载新版安装包覆盖升级，升级自动保留 `%LOCALAPPDATA%\POE2-ToolBox` 配置与基线备份」的友好提示。
- **`client/src/AppConfig.cs` / `CliBridge.cs`**：数据目录默认 `%LOCALAPPDATA%\POE2-ToolBox`（`--data-dir/--cache-root/--config-path` 覆盖，沙箱模式显式传 `--cache-root/--config-path/--filter-dir`）；WebView2 用户数据目录调整为 `<DataDir>\webview2_profile`；崩溃日志/诊断/配置/备份统一落在数据目录，程序目录只读。

### 4.2 Inno Setup 6 安装程序工程（`installer/`）

- 已通过 `winget install -e --id JRSoftware.InnoSetup` 安装 Inno Setup 6.7.3（`%LOCALAPPDATA%\Programs\Inno Setup 6\ISCC.exe`）。
- **`installer/POE2AllInOne.iss`**：固定 `AppId={{8F3B2C41-9D6E-4A57-B0E2-7C1D5A9F4E63}` 支持覆盖升级；`DisableDirPage=no` + `DefaultDirName={code:GetDefaultInstallDir}`（有 `E:\` 返回 `E:\Program Files\POE2-ToolBox`，无 E 盘回退 `{autopf}\POE2-ToolBox`）；`PrivilegesRequired=lowest` + `PrivilegesRequiredOverridesAllowed=dialog`；`SetupIconFile={#RepoDir}\client\app_icon.ico`；`Compression=lzma2/ultra64` + `SolidCompression=yes`；`CloseApplications=force`；`InitializeSetup` 检测注册表 WebView2 Runtime `pv`（HKLM/HKCU，含 WOW6432Node），缺失时提示并可打开微软官方下载页；可选任务「桌面快捷方式（默认勾选）」「开机静默自启（默认不勾选，写入 HKCU Run `--minimized`）」；开始菜单含 `POE2 全能助手`、`浏览器扩展目录 (extension\dist)`、`命令行保底入口`、`卸载 POE2 全能助手`；`CurUninstallStepChanged` 卸载后询问是否删除 `%LOCALAPPDATA%\POE2-ToolBox`（`MB_DEFBUTTON2` 默认否/保留，提示内含首次基线备份）；安装后可选立即启动。
- **`installer/ChineseSimplified.isl`**：官方仓库简体中文语言文件，已补 UTF-8 BOM（417 行）。
- **`installer/build_installer.ps1`**（PowerShell 5.1 兼容，UTF-8 BOM）：读取 `version.json` → 按白名单组装 `cache\installer_stage\payload`（顶层 exe + 3 个 WebView2 DLL + bat + version.json + README×2；目录 docs/core/client\web/assets/patches/extension\dist/runtime；排除 `__pycache__` / `*.pyc`）→ 内置白名单完整性自检（必需文件齐全、151 音效、双字体底板 `1.0.0c` + `1.0.0c_original` 非占位、`extension/dist/manifest.json` MV3、图标库 SVG ≥70、禁用目录 `backups/node_modules/tests/__pycache__/.git/.wxt/.output/dist_release/cache/reports` 与 `client/src`、`client/lib` 零命中）→ 调用 ISCC 编译 → 产物 `dist_release\POE2全能助手_Setup_v<version>.exe` + `SHA256SUMS.txt`。
- `.gitignore` 已加入 `dist_release/`；`version.json` 更新为 `3.0.0`。

### 4.3 沙箱静默安装 / 运行 / 卸载实测（不触碰真实系统）

1. `installer\build_installer.ps1`：白名单自检通过（payload 863 文件 / 614.9 MB，AA音效 151/151，双字体底板齐全，extension/dist/manifest.json OK，图标库 OK，禁用目录 0 处）；ISCC 编译成功：`dist_release\POE2全能助手_Setup_v3.0.0.exe` 439.2 MB，SHA256 `4b70123fc990c413df70e64c0dae8c4938d303081dd957e459cbceb5bcb7b44b`（V4 阶段构建哈希；V5 最终安装包见下表：SHA256 e7995fda…c26f99）。
2. 静默安装：`/VERYSILENT /CURRENTUSER /DIR=<repo>\cache\v3_install_sandbox /NOICONS /NORESTART`，退出码 0；安装目录含 assets/client/core/docs/extension/patches/runtime + exe + 3 DLL + bat + version.json + README×2 + unins000.*；递归检查 `backups/node_modules/tests/__pycache__/.git/cache/reports/dist_release` 零命中，`*.pyc` 0 个，`client/src`、`client/lib`、`extension/node_modules` 均不存在。
3. 安装目录运行 `POE2全能助手.exe --smoke-test --data-dir <repo>\cache\v3_install_data --no-proxy --smoke-report ...`：新修复 WebView2 浏览器进程回收器（`WebViewProcessReaper`：记录活跃浏览器 PID 引用计数，Dispose 后 600ms 若进程仍存活且无其他 WebView 共享则 `taskkill /T /F`），冒烟返回码 **0**、`ok=true`、`webview2_alive_after_tray_dispose=false`、`ws_tray_standby_mb=3.31`、`second_instance_exit_code=2`、`dpi_awareness_mode=per_monitor_v2`、`cli_exit_code=0`、残留 `msedgewebview2`（沙箱 profile）0 个；真实 `%LOCALAPPDATA%\POE2-ToolBox`、`E:\Program Files\POE2-ToolBox` 均未创建。
4. 沙箱执行 `unins000.exe /VERYSILENT /NORESTART`：退出码 0，程序目录干净移除，用户数据目录按设计保留；随即清理全部沙箱临时目录；真实游戏目录、Documents 与真实 `%LOCALAPPDATA%` 零改动。
5. `tests\run_unit_tests.py`：**18/18 PASS**（新增 `test_18_installed_layout_and_installer_assets`：默认数据目录布局、`--data-dir` 沙箱解析、`--cache-root` 隔离、updater 回滚目录/只读提示、ISS 必需指令、BOM 语言文件、白名单自检脚本、`.gitignore`）。---

## V5 高价值细节优化 + 终极验收门禁 + 最终交付

### 5.1 V5 交付项

1. **找货工作台「一键生成精确 trade2 搜索链接」**（`client/web/index.html` + `app.js`）：新增 trade2 精确找货卡片（底材/暗金英文名、符文孔下限 0–3、沿用上方预算与 D/E 单位）；`buildTrade2SearchUrl()` 生成 `https://www.pathofexile.com/trade2/search/poe2/<league>?q=<JSON>`，载荷含 `status.option=online`、`type`（底材名）、`equipment_filters.filters.rune_sockets.min`、`trade_filters.filters.price{option: divine|exalted, max}` 与 `sort.price=asc`；「一键生成并打开」经 host `open_url` 启动浏览器，「复制链接」经 `copy_text`；未填英文底材时给出提示；英文关键词可回退作底材。
2. **扩展 P2 站点（`extension/`）**：
   - `translator-core.ts`：`SiteId` 扩展 `maxroll | mobalytics | filterblade | craftofexile`，`DEFAULT_UNIFIED_I18N_SETTINGS.sites` 增加 4 站默认启用（zh_cn）；`detectSiteId` 仅识别 `maxroll.gg/poe2*`、`mobalytics.gg/poe-2*`、`*.filterblade.xyz`、`*.craftofexile.com`；新增 `UnifiedTranslatorEngine.skipFormsAndCode`（P2 站点启用时在 `isExcludedElement` 跳过整个 `FORM` 与 `SELECT/OPTION/OPTGROUP/BUTTON/DATALIST`，原有 `CODE/PRE/SCRIPT/STYLE/INPUT/TEXTAREA/contenteditable` 始终跳过，保证计算器/过滤器编辑器/代码块不被改写）。
   - `entrypoints/unified-i18n.content.ts`：content script matches 与 `mergeSettings` 增加 4 站，`setupSite` 按站点设置 `engine.skipFormsAndCode`。
   - `entrypoints/options/main.ts` + `index.html`：选项页 `SITE_IDS` 与卡片新增 4 站启用开关 + 4 模式选择（共 8 站）。
   - `wxt.config.ts`：`host_permissions` 仅新增最小权限 `https://maxroll.gg/poe2*`、`https://mobalytics.gg/poe-2*`、`https://*.filterblade.xyz/*`、`https://*.craftofexile.com/*`（不建议宽泛 `maxroll.gg/*`/`mobalytics.gg/*`）。
   - `tests/unified-allinone-m3.test.ts`：新增第 6 项验收（站点识别、选项页 8 站控件、最小 host_permissions、P2 表单/代码块保护与无损回切）。
3. **安装包白名单完整性自检**（已在 V4 `installer/build_installer.ps1` 内置并随最终构建再次验证）：必需顶层文件/核心模块/前端资源/双字体底板/扩展 manifest/图标库/151 音效齐全；禁止 `backups/node_modules/tests/__pycache__/.git/.wxt/.output/dist_release/cache/reports`、`client/src`、`client/lib`、`*.pyc` 进入 payload。
4. **修复图标清单真实缺陷**：`icon_manifest.json` 的 `brand.app_icon` / `app_icon_png` 原为 `../client/...`（从 `assets/icons` 解析落到不存在的 `assets/client/...`），已改为 `../../client/app_icon.ico` / `../../client/app_icon_256.png` 并重新生成图标库；新增客户端测试 14 校验 215 条映射 0 破图、`sfx=151`、Web UI 22 处 `icons.poe2helper.local` 引用全部命中真实文件。
5. **版本/文案统一到 v3.0.0**：`MainForm.Text`、托盘提示、`index.html` `<title>`/副标题与 `version.json`（含 V5 说明）、`README.md`、`README_使用说明.txt` 全部更新；新增程序图标嵌入（`client/app_icon.ico`，多尺寸 16–256）。

### 5.2 终极验收门禁（全部实测）

| 门禁 | 命令 | 实测结果 |
| --- | --- | --- |
| Python 单元测试 | `.\runtime\python\poe_python.exe tests\run_unit_tests.py` | **18/18 PASS**，0 FAIL（含 V3 双调色板、V4 安装版数据目录分离/安装工程） |
| 过滤器校验 | `.\runtime\python\poe_python.exe core\filter_vendor\validate_filters.py` | Palette **vivid**，5/5 档，222/222 模拟，151/151 音频，Warnings 0，Errors 0 |
| 调色板预览 | `reports\filter_palette_preview.html` | 已生成（99,454 bytes，vivid / velvet / 并排三 Tab 暗黑地面模拟） |
| 沙箱集成测试 | `.\runtime\python\poe_python.exe tests\run_sandbox_tests.py` | 4/10 PASS（1 安全白名单、8 备份滚动、9 五档过滤+151 音频、10 自更新白名单）；其余 6 项因本机缺少 `tests/fixtures/vanilla_1_0_0c` 固件与真实游戏目录前置条件失败（既有环境限制，非本次引入） |
| 客户端编译 | `powershell -ExecutionPolicy Bypass -File .\client\build.ps1 -OfflineOnly` | 0 errors / 0 warnings，`POE2全能助手.exe` **408,064 bytes**，已嵌入 9 档 16–256px 图标及全部前端/图标/WebView2 资源 |
| 客户端单测 | `powershell -ExecutionPolicy Bypass -File .\client\tests\run_client_tests.ps1` | **14/14 PASS**（含 V1 10 项回归、112 份三语剪贴板夹具 100%、`icon_manifest.json` 215 条映射 0 破图 + 22 处 Web 图标 URL） |
| 客户端冒烟（仓库 exe） | `POE2全能助手.exe --smoke-test --data-dir <repo>\cache\v3_smoke_data --no-proxy --smoke-report ...` | 退出码 **0**；`ok=true`、`dpi_awareness_mode=per_monitor_v2`、`dpi_awareness_query=per_monitor`、`second_instance_exit_code=2`、`cli_exit_code=0`、`webview2_alive_after_tray_dispose=false`、`ws_tray_standby_mb=3.27`（≤30 MB）、`smoke_ui_completed=true`、沙箱 profile 残留 `msedgewebview2` **0** 个；真实 `%LOCALAPPDATA%\POE2-ToolBox` 未创建 |
| 扩展类型检查 | `cd extension; npx vue-tsc --noEmit` | 0 errors |
| 扩展构建 | `node scripts\build-dist.mjs` | 构建成功；`extension/dist/manifest.json` 有效 MV3；`poe2_runtime_i18n.json` **2,615,355 bytes ≤ 3 MB**；26 个 dist 代码/样式/HTML 文件 `content-visibility:auto` / `contain-intrinsic-*` 命中 **0** |
| 扩展单测 | `npx vitest run` | 448/453 测试文件通过（5,102+ tests），新增 P2 测试通过；**5 个失败文件为既有遗留**（`async-unmount-cleanup` 卸载时序、`bookmark-drag-chip-style`、`extension-messaging-transport`、`sidebar-layout` 与 `two-column-layout` 的 content-visibility 期望与仓库构建门禁冲突），均未在本次改动范围内，源码未动 |
| 最终安装包 | `powershell -ExecutionPolicy Bypass -File .\installer\build_installer.ps1` | 白名单自检通过：**863 文件 / 615 MB**，AA音效 151/151，双字体底板齐全，extension/dist/manifest.json OK，图标库 OK，禁用目录 0 处；编译成功：`dist_release\POE2全能助手_Setup_v3.0.0.exe` **439.2 MB（460,566,032 bytes）**，SHA256 `e7995fda6cb90ddbadd431eeff1a1d38e2976b6a5135b6827435dda010c26f99`（`dist_release\SHA256SUMS.txt`），用时 174.8s |
| 安装版沙箱全流程 | 静默安装 → 安装目录冒烟 → 静默卸载 | `/VERYSILENT /CURRENTUSER /DIR=<repo>\cache\v3_install_sandbox /NOICONS /NORESTART` 退出码 0；安装目录禁用目录 0、`*.pyc` 0、无 client/src、client/lib、extension/node_modules；安装版 exe 冒烟退出码 **0**、`ok=true`、`ws_tray_standby_mb=3.29`、`webview2_alive_after_tray_dispose=false`、`second_instance_exit_code=2`、`dpi_awareness_mode=per_monitor_v2`、`cli_exit_code=0`、残留 0；`unins000.exe /VERYSILENT` 退出码 0，程序目录清空，沙箱数据目录保留 `webview2_profile/`（卸载默认保留）；真实 `%LOCALAPPDATA%\POE2-ToolBox`、`E:\Program Files\POE2-ToolBox`、Documents\My Games\Path of Exile 2、游戏目录全程零改动；沙箱已清理 |

### 5.3 交付物索引

- 进度报告：`reports\v3_release_progress.md`（本文件）
- 调色板预览：`reports\filter_palette_preview.html`
- 安装包：`dist_release\POE2全能助手_Setup_v3.0.0.exe` + `dist_release\SHA256SUMS.txt`（均已在 `.gitignore` 忽略，仅本地发布）
- 安装工程：`installer\POE2AllInOne.iss`、`installer\build_installer.ps1`、`installer\ChineseSimplified.isl`
- 客户端：`POE2全能助手.exe`、`client\web\*`、`client\src\*`、`client\app_icon.ico`、`assets\icons\**`
- 过滤器配色：`assets\filter\filter_config.json`（v4.0-vivid）、`assets\filter\docs\本地过滤器与自定义语音指南.md`
- 扩展：`extension\dist\**`（MVP3 最新构建）

### 5.4 已知边界（如实说明）

- `tests\run_sandbox_tests.py` 中 6 项依赖 `tests\fixtures\vanilla_1_0_0c` 真实游戏固件与真实 Steam 游戏目录，本机不满足，保留为环境限制。
- 扩展 `vitest` 的 5 个既有失败文件与本次改动无关；新增第 6 项验收与 `unified-allinone-m3.test.ts` 全部通过。
- 本机无真实游戏客户端改动需求，所有补丁/过滤/安装测试均在仓库 `cache\` 沙箱内完成，真实游戏目录、Documents 与真实 `%LOCALAPPDATA%` 零写入。
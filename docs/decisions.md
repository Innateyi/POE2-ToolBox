# 决策记录（POE2 全能助手 v3.1.0 界面与查价器重构 → v3.2.0 落地口径）

> 记录方式：每轮「需求盘问」后追加。格式：日期 / 编号 / 决策 / 理由 / 被否决备选。
> 适用工程：`client/`（WinForms + WebView2，.NET Framework 4.8，C# 5.0 `csc.exe` 离线编译，无 csproj / 无 NuGet）。

## 2026-12-21 · 第一轮（根决策）

### D1 · 技术栈与标题栏绘制路线：保留 WinForms + WebView2，标题栏在 HTML 内自绘
- 决策：不迁 WPF、不引入 NuGet。`MainForm` 保留 WinForms 宿主，`FormBorderStyle` 维持 `Sizable`（保留 `WS_THICKFRAME` 以获得 Aero Snap / 阴影 / 最大化动画），通过 `WM_NCCALCSIZE → 0` 去掉原生标题栏；38px 顶部标题栏由 `client/web/index.html + styles.css + app.js` 自绘，宿主只负责 Win32 拖拽、最大化、缩放热区、圆角。
- 理由：现有构建链是 .NET 4.8 自带 `csc.exe`（C# 5.0、`/warnaserror+`）+ 固定版本 WebView2（`client/lib`），无 csproj、无 NuGet；`WPF-UI` / `H.NotifyIcon.Wpf` 在该链路不可用。标题栏放在 HTML 内才能与侧边栏、状态胶囊、主题、等宽数字天然一体。
- 被否决：B) WinForms `Panel` 自绘标题栏叠在 WebView2 上（与侧边栏接缝在 WebView 边界，主题需双向同步）；C) 迁 WPF/.NET 8 + `WindowChrome`/WPF-UI（需新 csproj + NuGet，重写宿主，放弃离线构建）。

### D2 · 新色板全量落地
- 决策：主控台、标题栏、托盘菜单、查价器、三处防闪屏底色统一换成暗黑奇幻色板；旧 CSS 变量名保留、只换值。暗色：底 `#121316`、卡片/侧边栏 `#1A1C21`、抬升面 `#22252C`、琥珀金 `#EAB308`（亮 `#FACC15`、暗 `#A16207`）、正文 `#E8EAED`、次要 `#9AA3AF`。浅色暖米：底 `#F4EFE6`、卡片 `#FBF8F2`、金 `#A16207`（亮 `#854D0E`）、正文 `#1F2328`、次要 `#5F6672`。保留 `theme = system|dark|light` 解析，不覆盖用户已保存的偏好。
- 理由：只换新组件会让标题栏/托盘与主控台再次割裂；旧变量名不变可把回归面压到「字面量替换 + 3 处防闪屏底色」。
- 被否决：B) 仅新组件用新色板；C) 色板不动只做标题栏融合。

### D3 · 「区服切换」胶囊删除
- 决策：标题栏中间只保留 `● 游戏运行中/未运行`、`官网已登录`、`数据目录`（代理警告、可用更新按需出现）。不新增赛季/区服选择器。
- 理由：代码中不存在区服/赛季切换功能，只有自动检测的 `LastKnownLeague` 与 trade2 `realm=poe2`；标题栏不放不存在的入口。若日后要做赛季切换，牵动 `TradeApiClient` 与行情缓存，单独立项。
- 被否决：B) 新增赛季下拉；C) 换成过滤器档位等其它状态。

### D4 · 信息去重清单
- 决策：版本号只在侧边栏品牌区保留 1 处（`#verLabel`，可点击跳「设置与更新」）；删除 topbar 的 `#chipVersion` 与侧边栏底部「关闭窗口自动最小化到托盘」提示；任务栏窗口标题、托盘 tooltip 改为「POE2 全能助手」不带版本；更新页「当前版本」保留（属功能内容）。
- 理由：版本号原有 5 处 + HTML `<title>`；只留一处品牌标识，功能入口（更新页）不受影响。
- 被否决：B) 更新页也去掉版本号；C) 保守只删 `#chipVersion`。

### D5 · 托盘菜单精简为 5 项
- 决策：只读状态头 / 打开主面板 / 一键同步物价与过滤 / 分割线 / 悬浮查价（动态热键，带 Toggle）/ 分割线 / 退出（悬停暗红）。原「同步 5 档过滤器与 151 项音效」「网络测速诊断」不进入托盘（主面板已有入口）。
- 理由：托盘只留高频动作。
- 被否决：B) 保留网络测速诊断；C) 保留现有两项。

### D6 · 「悬浮查价」Toggle = 查价类热键与查价悬浮窗的持久总开关
- 决策：配置键 `overlay_enabled`（默认 `true`）。关闭时注销 `price_check` / `trade_search` / `wiki_lookup` 三个查价类热键并立即隐藏查价悬浮窗；不触碰 `next_whisper`、密语队列窗、仓库高亮等非查价功能。托盘文案动态读取当前 `price_check` 绑定（空则显示「未绑定」），不写死 Alt+E。
- 理由：「Toggle 状态」需要持久语义；限定在查价类热键避免误停交易密语提醒。
- 被否决：B) 仅控制当前悬浮窗显隐不持久化；C) 只停 Alt+E。

### D7 · 「仅在游戏中显示」边界
- 决策：
  1. 图钉 `_pinned` 只防「点外/超时自动隐藏」，不防离开游戏；Alt+Tab 到浏览器/微信同样隐藏。
  2. 从悬浮窗点官网链接跳浏览器 → 悬浮窗隐藏；切回游戏不自动恢复，需再按热键。
  3. `WhisperOverlayForm`、`StashHighlightForm` 一并纳入「仅游戏上下文显示」（若日后想保留密语提醒，只需把密语窗从隐藏回调中移除）。
  4. 进程名白名单写入 config：`game_process_names`，默认 `PathOfExile`（前缀匹配，覆盖 `PathOfExile` / `PathOfExileSteam` / `PathOfExile2`）。
  5. 兜底定时器 400ms，仅当前台句柄变化或前台窗口被最小化时重算；进程名按 PID 缓存，缓存命中不查进程表。
  6. 白名单包含三个浮窗自身 HWND（经 `GA_ROOT` 归一，覆盖 WebView2 子窗口）；`GetForegroundWindow()` 为空（Alt+Tab 过渡）或 `IsIconic` 为真一律视为离开。
- 理由：满足「查价器仅在游戏前台时显示」，同时不误伤窗内交互；高权限进程 `Win32Exception` 被捕获并视为非游戏。
- 被否决：B) 图钉时切走仍显示；C) 只修主查价窗。

## 2026-12-21 · 第二轮（实现边界，随第一轮一并确认）

### D8 · 前台监控复用 HotkeyManager 单一钩子
- 决策：不新增第二枚 `SetWinEventHook`。`HotkeyManager` 既有的 `EVENT_SYSTEM_FOREGROUND` 钩子（委托存字段防 GC、`Dispose` 时 `UnhookWinEvent`）在 `EvaluateForegroundNow()` 末尾触发 `ForegroundMayHaveChanged` 事件；`ForegroundWindowMonitor` 订阅该事件并自带 400ms 兜底定时器。`ForegroundWindowMonitor` 独立成类、可复用，不依赖 `HotkeyManager` 的内部状态。

### D9 · 标题栏交互与 Win10 兼容
- 决策：HTML 拖拽区 `mousedown` 超过 4px 阈值后经 WebView2 消息触发宿主 `ReleaseCapture() + SendMessage(WM_NCLBUTTONDOWN, HTCAPTION)`；双击（未拖动）触发 `window_toggle_maximize`。最大化经 `WM_GETMINMAXINFO` 对齐显示器工作区，不遮挡任务栏。四周保留 4px（按 DPI 缩放）宿主绘制缩放热区（WebView2 内缩），避免 WebView2 吃掉边缘缩放光标。`DWMWA_WINDOW_CORNER_PREFERENCE = DWMWCP_ROUND` 仅在 Win11 生效，Win10 返回的 HRESULT 忽略并优雅降级为直角。
- 默认值：窗口关闭按钮沿用「最小化到托盘」；侧边栏宽度由 228px 收到 188px（规范 180–195px）；托盘菜单跟随应用解析后的主题。

### D10 · 语法与权限边界
- 决策：严守 .NET 4.8 / C# 5.0 语法（禁用 `$""` 插值、`?.`、`nameof`、`out var`、表达式体成员、元组等）。查询前台进程名捕获高权限进程的拒绝访问异常；进程名按 PID 缓存（上限 128，溢出清空）。

### D11 · 验收口径
- 决策：`client/build.ps1 -OfflineOnly`（`/warnaserror+` 0 错 0 警告）与 `client/tests/run_client_tests.ps1` 必须全部通过；新增 `ForegroundWindowMonitor`、`TrayMenuForm` 定位算法、`HotkeyManager` 查价热键开关的单测；受色板替换影响的旧断言同步更新为新色值。

## 2026-12-21 · 第三轮（v3.2.0 发布口径，用户确认）

### D12 · 物价统一 D / C / E 简写
- 决策：物价补丁固定使用 `abbr` 风格（`D` / `C` / `E`），彻底移除客户端/CLI/配置中的「中文后缀（神圣/崇高/混沌）」可选项及旧文档描述；关闭内联杂色标签（`--no-colorize-price` / `colorize_price=False`），`[价格]` 后缀直接继承该规则 `SetTextColor`（地面标签）与游戏原生标题色（仓库/市集）。
- 理由：与 Neversink 官方还原配色及高对比标签字色统一，避免中文后缀拉宽物品名与杂色标签叠字；历史缓存 `prices.csv` 中的中文后缀由 `_prepare_abbr_prices_csv` 自动归一为 D/C/E。
- 被否决：保留中文后缀下拉或双风格并存（与「彻底移除」口径冲突）。

### D13 · 过滤器默认配色与旧版归档
- 决策：`neversink` 默认采用 NeverSink PoE2 1.0（`ER174xSj`）官方还原版 91 槽；`vivid` / `velvet` 同步为 91 槽；`filter_config.json` 版本串更新为 `4.1-neversink-official`。旧「经典优化版（78 槽）」**不再保留为第 4 套配色**，仅归档于 Git 历史（v3.1.0 / `8d0cf9c`），需要时从历史提交取回。
- 理由：三套配色已覆盖官方还原/高饱和/低饱和丝绒三种取向；不增加第 4 套可避免校验器、预览页与客户端选择器继续膨胀。

### D14 · 音效统一 -16 LUFS 与 6 档价值音量
- 决策：151 条 `AA音效/*.mp3` 统一 `-16 LUFS` / `-1.5 dBTP`；`calibrated_vol` 按掉落价值分 6 档：300（终极大奖 11 条）/ 280（顶级 27 条）/ 245（高价 34 条）/ 205（实用 40 条）/ 165（日常 29 条）/ 130（过渡 10 条）。`filter_sound_volume_scale`（倍率）功能端到端移除，不再提供 UI/CLI/配置项；整体音量交给游戏内「过滤音效音量」滑块。
- 理由：固定响度 + 价值阶梯避免用户倍率把 130 档也抬到过响，且游戏内滑块已能满足整体调节。
- 被否决：恢复倍率功能（用户明确不恢复）。

### D15 · 1221 剩余项与三处官方未译残留的处理
- 决策：
  1. 1221 的 6 个新增 `.csd` 与 44 个 `.dds` **维持不纳入**（原版索引无路径、避免改索引与补丁膨胀）。
  2. `expeditiondeals.datc64` c40 的 12 行英文（`suffix count 1`、`reroll_mods_lucky`、`prefix ignore_max count 1`、`add_mod_to_rare_highest_of_X` 等）为内部逻辑/脚本 token，非玩家可读文本，**不翻译**（r12–r38 已是「重置前缀。」）。
  3. `conquerorsmissions.datc64` c152 与 `endgamemapbiomes.datc64` c64 经对齐校验分别只有 2/53、0/16 行是合法 UTF-16LE 字符串起始指针，属于**未对齐误报列**（真实文本列分别是 c32 与 c40，均为完整中文）；`uiCastle` 等不处理，**跳过**。
  4. datc64 对齐防回归门禁：`core/datc64.py::find_string_col_by_anchors(strict_aligned=True)` 以 `aligned_boundary_ratio >= 0.9` + `is_valid_u16_string_start`（2 字节对齐/堆内/8 字节堆头之后）过滤误报列；`apply_missing_translations` 在无 EN 表交叉校验时强制 `strict_aligned=True`，`core/price_engine.py::_affinities_has_untranslated_en` 固定 `strict_aligned=True`；`scripts/sync_tencent_official_terms.py` 只按 `assets/rules/tencent_official_terms.json` 的显式列号写入（不动态扫描），`npctextaudio.datc64` 仅写 c24。严禁退回「全列扫描 + 非对齐偏移」路径（曾触发 `npctextaudio.datc64` 0xc0000005 闪退）。

### D16 · v3.2.0 版本与本地提交
- 决策：`version.json` 升至 `3.2.0`（`release_date: 2026-12-21`）；`README.md` / `README_使用说明.txt` / `version.json` 同步 D/C/E、Neversink 默认、-16 LUFS 6 档、无倍率与新 UI 说明。只做本地 commit，不 push。`patches/**/*.bin` 仍由 `.gitignore` 忽略（仅本机保留，提交前提醒备份），不强制入库。
- 发布顺序：文档与基线提交 → `client/build.ps1 -OfflineOnly` + 全量测试（0 错 0 警告）→ 重建 `dist_release` 与 `cache/installer_stage` → 回旋之刃直伤版 → 查价器 EE2 剩余 6 项。

### D17 · 回旋之刃直伤版交付与计价口径
- 决策：
  1. 新建独立「直伤」目录，不覆盖旧「腐蚀/夏乌拉之捷叠层」目录，便于对照。
  2. 计价：普通未切割技能/辅助宝石不计价；涉及成品等级/品质/多孔的主动技能石（回旋之刃、Blasphemy、Despair、Ghost Dance、Grim Bargain、War Banner、Eclipse 等）与血统辅助计入 50–60D 预算；符文/魂核/精华按 12-20 poe.ninja 参考价并在文档注明报价日期。
  3. 当前无角色 PoB/面板截图，按现有 `f92d_tree_audit.json` 与 `_work/wb_50_60d/wb_direct_results.json` 直接重建，文档中明确面板为公式估算而非 PoB 实测；待用户补发后再校准。

### D18 · 查价器 EE2 剩余 6 项增强
- 决策：在 v3.2.0 基线后继续实现并补单测：`searchStatRange`、`corrupted.exact`、未鉴定暗金 implicit-only、T1/T2 启用规则、Desaturated/Crafted 默认禁用、旧 `SearchAndFetchAsync` 的 HTTP 400 放宽同步。

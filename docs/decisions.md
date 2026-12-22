# 决策记录（POE2 全能助手 v3.1.0 界面与查价器重构 → v3.2.4 落地口径）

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

### D19 · v3.2.1 更纱混合字体（修复 HUD 血球旁时钟溢出）
- 现象与根因（只读排查结论）：
  1. `patches/1.0.0c` 的两个字体槽实际为 Sarasa UI SC Regular/SemiBold（v1.0.44，UPM 1000）；`patches/1.0.0c_original` 不注入字体槽，使用游戏原版 FZFWZhuZiAOldMinchoD/E_POE2（UPM 1000，仅 CJK，0x20–0x7E 只有空格），原版 ASCII 数字/字母由 `FallbackFont id="Any"` 首位 **Fontin Smallcaps**（UPM 2048，等宽旧式数字）渲染。
  2. 两版 `uisettings.traditional chinese.xml` / `.console.xml` 的 `<Font size>` 完全一致（Normal 36 / Small 34 / Large 48 / NormalSC 38 / SmallSC 31 等），仅 typeface 名不同；`metadata/ui/uisettings.xml`（128,804 B）与游戏基础版一致，无 HUD 时钟专属字号或全局字号倍率；`tencent_official_terms.json` 与三语词典无 clock / AM / PM / 上午 / 下午 / 冒号格式词条，排除译文与全角字符问题。
  3. 纯 Sarasa 的 ASCII 数字 advance 0.648em（Fontin Smallcaps 0.489em，+32.6%）、数字字面高 0.747em（原版 0.602/0.681em，+24.1%）、冒号高 +31%；"22:13"@36px 由 79.66px 变为 103.00px（+29.3%），固定槽位必然溢出/裁切。
- 决策（方案 A 混合字体，仅升级 `patches/1.0.0c`，`1.0.0c_original` 保持零改动）：
  1. 新增 `scripts/build_hybrid_font.py`（fontTools 开发期脚本）：从游戏 `Bundles2/Folders/art/2dart/npchovers.bundle.bin` 只读提取 `Fontin-SmallCaps.ttf`（offset 475952 / size 33460 / sha256 `0e1ae325886aab548da2c623087cb2e8be7946fe080d5b50f10287ea9e1764d4`），按 2048→1000 缩放后写入 Sarasa UI SC 两个字重；ASCII 0x20–0x7E 的 cmap 全部改指 `fontin.*` 新字形，CJK 字形/字宽不变；E（SemiBold）槽位 ASCII 同样使用 Fontin Smallcaps，与 `1.0.0c_original` 行为一致。
  2. 垂直度量对齐 Fontin Smallcaps 缩放值：`hhea` 889 / -254 / 90（1.233em），`OS/2` typo 800 / -200 / 90（1.090em），`OS/2` win 889 / 254；`name` 表保持 `Sarasa UI SC` / `Sarasa UI SC SemiBold` 不变，XML、系统字体注册与 `validate_sarasa_ttf` 无需改结构。产物：Regular 24,048,660 B / sha256 `7f363039…447e91`，SemiBold 23,977,248 B / sha256 `7a57b2f9…47985b`。
  3. 表卫生：导入字形 `glyph.program` 置空（不混入 Fontin 的 fpgm/cvt 指令）；同步补齐 `vmtx`（拉丁 advHeight=1000、tsb=880-yMax）与 `maxp.recalc`；保留 Sarasa 的 GPOS/GSUB，无旧 `kern` 表；`TTFont(checkChecksums=2)` 全表解编译校验通过；混合字体度量报告见 `reports/hybrid_font_metrics_2026_12_21.json`。
  4. 防裁切扫描：CJK Unified 4E00–9FFF（20,992 字）yMax≤863/866、yMin≥-99/-117；CJK ExtA 6,592 字 yMax≤858/864、yMin≥-101/-117，均在 win 889/-254 内；仅 11 个罕见竖排/符号字形越界（U+302A–302D、U+3031、U+FF3E、U+FF40、U+FFE8、U+2035、U+2038，最高 U+3031 1327/-550）。不抬高 win 度量（否则 Win 行高由 1.143em 涨到 1.877em 破坏 UI）；游戏按 hhea/typo 行高排版，纯 Sarasa 原版本身已有字形超过其 win 968/241（head 1323/-549）仍正常渲染，可证明不按 Win 度量裁切。
  5. 系统字体安装：`core/installer.py` 默认 `install_system_font=True`，会把同一份混合字体复制到 `%LOCALAPPDATA%\Microsoft\Windows\Fonts` 并注册 HKCU「Sarasa UI SC」；其他软件仅当显式选择该家族时会把拉丁小写显示为 Fontin Smallcaps 小型大写，Windows 默认界面字体（Segoe UI / 微软雅黑）不受影响。README 与 `core/fonts.py` 已注明。
  6. 防回归：`core/fonts.py::download_sarasa_from_github` 改为显式抛错并提示修复安装（不再下载纯 Sarasa），`core/cli.py` 提示同步更新；新增单测第 29 项校验混合字体度量、patch_meta 字体槽哈希与 `1.0.0c_original` 零改动。
  7. 底板重建：`scripts/rebuild_sarasa_font_slots.py` 以 `patches/1.0.0c_original` 为干净基底（两底板仅差 2 字体槽 + 2 XML，XML 重生成哈希与历史一致）注入 4 条目并纯 Python Oodle 重压缩写回 `patches/1.0.0c`，`1.0.0c_original` 字节零改动；新底板 `_.index.bin` 142,933,240 B / sha256 `4c5996bc…748f02`，`Tiny.V0.1.bundle.bin` 66,699,487 B / sha256 `174bbecc…21bded`，32 项冷读回一致。
  8. 版本：`version.json` 升至 `3.2.1`（`release_date: 2026-12-21`）；安装包 `dist_release/POE2全能助手_Setup_v3.2.1.exe`。
- 理由：混合字体同时保住原版暗黑奇幻旧式数字比例与更纱中文观感，彻底消除时钟宽度/高度溢出；内嵌 ASCII 不依赖引擎回退（控制台/系统字体路径同样生效）。
- 被否决：仅调垂直度量（宽度 +32.6% 仍溢出）；cmap 去 ASCII 依赖引擎回退（console XML 继承的 Any fallback 无 Fontin，且系统字体缺 ASCII）；为时钟全局缩小中文字号（违背用户口径且影响全 UI）。

### D20 · 查价器 EE2 剩余 6 项增强（D18 落地）
- 决策（全部在 v3.2.1 本地版本内落地，`version.json` 维持 `3.2.1`，重打安装包与 `SHA256SUMS.txt`）：
  1. **`searchStatRange`（范围搜索 / 同档比价）**：`TradeSearchOptions.SearchStatRange`（JSON `search_stat_range`，默认 false，浮窗新增「范围搜索」pill）。开启后，带 `(min-max)` Roll 范围的词缀提交 `{min:RollMin, max:RollMax}`（负向词缀取反为 `{min:-RollMax, max:-RollMin}`），手动重查路径按 `override.index` 回指 `item.Mods` 同样生效；关闭时保持 `min = 现值 × ValueFactor`。新增 `ItemParser.AppendModStatFilter` 统一构造，主查询 / `BuildInitialOverrides` 共用。
  2. **`corrupted.exact`**：`CorruptedFilter=auto` 改为双向精确匹配 —— 未腐化物品发 `misc_filters.corrupted.option=false`（此前不发），已腐化发 `true` 并沿用 `twice_corrupted`/`sanctified` 精确化；`any` 仍绝不发送任何腐化类过滤；通货不发送 auto 腐化过滤。
  3. **未鉴定暗金 implicit-only**：`Rarity=Unique && Unidentified` 时不发 `query.name`，保留 `type` + `rarity:unique` + `identified:false`，词缀条件只取 `Category=implicit` 的基底词缀（显性词缀不可见不可搜）。
  4. **T1/T2 启用规则**：`ItemParser.IsHighTierMod` —— 阶位 1~2 的词缀默认启用，不受低价值提示与类别限制；主查询与放宽 L2 的 `BuildInitialOverrides` 对 T1/T2 恒纳入（即使 `Selected=false`）。
  5. **Desaturated/Crafted 默认禁用**：新增 `crafted` 类别识别（`{ Crafted Prefix/Suffix Modifier ... }` 头与 `(crafted)/(工艺)` 行内标注；`desaturated` 视为 `desecrated` 别名），`IsDefaultDisabledCategory` 覆盖 crafted/desecrated/desaturated/sanctified；非 T1/T2 默认禁用（`Selected=false` 且自动查询跳过），悬浮窗手动勾选走 `modOverrides` 仍可强制搜索。
  6. **旧 `SearchAndFetchAsync` 400 放宽同步**：旧入口（3 参/5 参重载）在 HTTP 400 时不再直接降级，改为与 `SearchAndFetchAdvancedAsync` 同样的 4 次尝试循环（`BuildRelaxedTrade2Query(item, modOverrides, null, null, attempt, out reason)`），写回 `query_json / relax_level / query_error / relax_reason`，全部失败才 `BuildDegradedResult`；非 400 错误保持原降级行为。
- 测试：客户端单测新增第 39 项（范围搜索 on/off/override/负向取反、corrupted.exact 双向、未鉴定暗金 implicit-only、T1/T2 与 crafted/desecrated 规则、旧入口 400 同步静态门禁、`search_stat_range` 选项透传与浮窗开关）；第 34 项默认查询断言同步为 `corrupted:false`。39/39 PASS。
- 理由：与 EE2 行为对齐，减少「未腐化物品被腐化低价挂单污染」「暗金显性词缀锁死」「工艺词缀过约束」「旧入口 400 直接降级」四类查价失真。
- 被否决：把范围搜索做成逐词缀开关（UI 过重，且浮窗已有 Min/Max 手填）；对通货/宝石也强制 `corrupted:false`（通货不可腐化，徒增过滤器）。

### D21 · v3.2.2 新图标替换、悬浮查价选项持久化与稳定性修复
- 决策（全部在 v3.2.2 本地版本内落地）：
  1. **应用图标替换**：由源图（1024×1024 透明 PNG）经 `D:/code/POE2/_work/new_icon/build_icon.py` 生成 8 帧 ICO（256/128/64/48/32/24/20/16，PNG 压缩帧，91,318 B）替换 `client/app_icon.ico`；`client/app_icon_256.png` 与品牌位图 `assets/icons/brand/logo-64.png` / `logo-128.png`（透明圆角）同步替换，`assets/icons/brand/logo.svg` 与 `client/web/logo.svg` 改为同款米色放大镜 SVG；`index.html` 新增 PNG favicon，主窗/浮窗品牌图改用 `logo-64.png`（去掉 `.brand-logo` 额外 5px 圆角裁切）；`icon_manifest.json` 与 `scripts/generate_icon_library.py` 同步登记 `logo_64` / `logo_128`；`MainForm` 用 `SystemInformation.IconSize`、托盘用 `SystemInformation.SmallIconSize` 选帧并释放旧句柄；安装包必需文件清单与单测第 19 项白名单补齐两张品牌 PNG。
  2. **悬浮查价选项持久化（P1）**：新增 `AppSettings.OverlayTradeOpts`（config.json 键 `overlay_trade_opts`）。`requery_trade` 经 `TradeOptsParser.FromOptsDictionary` 校验后由 `RememberOverlayTradeOpts` 写回（仅变更时落盘）；`price_check` 的 `defOpts` 改为 `BuildDefaultOverlayTradeOpts()`，骨架帧与后台实时查价均沿用上次保存的范围搜索 / 腐化筛选 / 大类 / 锁底材 / 物等 / 品质 / 插槽 / 状态选项。修复前每次按热键都从 `new TradeSearchOptions()` 起步，用户勾选的「范围搜索」等开关在悬浮窗重开或下一次查价时被重置。
  3. **系统字体自检按哈希判定（P1）**：`core/fonts.py::check_system_sarasa_status` 新增 `assets_fonts_dir` 参数，比对已安装字体与内置混合字体的 SHA256（返回 `bundle_match` / `mismatched_files`），`install_system_sarasa_silent` 以同一口径判断并在覆盖旧文件时记录 `replaced_outdated`；`cli.py` / `audit.py` 传 `config.ASSETS_FONTS_DIR`。修复前仅按体积 >1024 B 判断，v3.2.0 及更早装过纯 Sarasa 的机器会被误判为「已安装」而跳过混合字体升级。
  4. **托盘菜单按锚点显示器取 DPI（P2）**：`TrayMenuForm.ResolveDpiScale(anchor)` 优先 `DpiHelper.GetDpiForPoint(anchor)`，无锚点时回退 `DeviceDpi`，修复混合 DPI 多屏下托盘菜单尺寸/圆角按主屏比例绘制的问题。
  5. **外链/浏览器启动白名单（P2）**：`open_browser_extensions` 校验 `exe_path` 仅限 Program Files / Program Files (x86) / LocalAppData 下的 `msedge.exe` / `chrome.exe` / `brave.exe`，`url` 仅限 `chrome://` / `edge://` / `brave://` / `https://`；`open_url`（主窗与悬浮窗）改为 `Uri.TryCreate` 绝对 URI + 仅 http/https（悬浮窗仅 https）。
  6. **文档与版本号**：`version.json` → `3.2.2`；README / README_使用说明 / `index.html`（`verLabel`、`updateCurrentVer`）/ `app.js` 兜底版本串统一为 3.2.2，移除残留 `v3.1.0` 字面量；安装包脚本头注释同步。
- 暂缓（仅记录，需用户批准或属大改）：混合字体仍以 `Sarasa UI SC` 原名注册系统字体（D19 已接受；彻底隔离需重命名 name 表并重建字体，属 48MB 资产重生成）；旧 `SearchAndFetchAsync` 未接 CancellationToken（已无调用方，仅保留兼容）；`desaturated` 作为 `desecrated` 别名的容错保留；`price_unit_style="cn"` 旧配置值兼容保留。
- 测试：客户端单测新增第 40 项（ICO 8 帧 / 品牌 PNG / favicon / DPI 选帧）与第 41 项（`overlay_trade_opts` 往返 + 脏值回落、Program 接线、托盘锚点 DPI、外链白名单、v3.2.2 字面量）；Python 单测第 29 项补充系统字体哈希自检断言。

### D22 · v3.2.3 未来荧黑字体底板 + 垂直防裁切 + 时钟裁切修复 + 沙箱门禁与 WinError 5 回退
- 决策（全部在 v3.2.3 本地版本内落地）：
  1. **字体底板换装 GlowSansSC-Normal**：D 槽（正文）选用 `GlowSansSC-Normal-Regular.otf`，源版本不含 SemiBold，E 槽（粗体标题）在 Medium(weight 600)/Bold(weight 700) 中选用更克制的 `GlowSansSC-Normal-Medium.otf`（2K 暗底小字号不糊边）。由 `scripts/build_glow_sans_font.py`（fontTools 4.69.1 + cu2qu，Cu2QuPen→TTGlyphPen，UPM=1000，max_err=1.0）转换为标准 TrueType `glyf` 轮廓并清空全部 TT 指令，输出 `assets/fonts/SarasaUiSC-Regular.ttf`（11,592,364 B，SHA256 `a11812ce…5d25`）与 `SarasaUiSC-SemiBold.ttf`（11,625,888 B，SHA256 `19744bbd…2870`）；name 表家族名保持 `Sarasa UI SC` / `Sarasa UI SC SemiBold`。
  2. **垂直度量防裁切**：两份字体统一收敛到已验证 POE2 安全行高窗口 —— `hhea` ascent=889 / descent=-254 / lineGap=90，`OS/2` sTypoAscender=800 / sTypoDescender=-200 / sTypoLineGap=90 / usWinAscent=889 / usWinDescent=254，OS/2 升级 v4 并在 `fsSelection` 启用 `USE_TYPO_METRICS`(0x80)。全字库扫描发现 136/141 个罕见字形（`.notdef`、U+3031/U+3032 竖排假名重复符、越南语组合字母等，占 0.42%）越界，按 yMax/yMin 做逐字纵向归一化（最小缩放 0.462~0.463，其余 0.726~0.999）并记录于 `reports/glow_sans_metrics_2026_12_22.json`；常用高汉字（警/鹰/馨/藏/赢/囊/攀）、全角标点（（）：；【】）与数字 0–9 均在 [-168, 858] 窗口内，零缩放。
  3. **时钟裁切最终方案 B2（防同名遮蔽）**：只读核查 `uisettings.traditional chinese.xml` / `uisettings.console.xml` 未发现独立控制 HUD 时钟字号或横向缩放的参数（仅有全局 Font id 字号，改动会波及全部 UI），故不采用方案 A；采用方案 B 对 ASCII `0–9` 与 `:` 共 11 个字形横向收窄至 86%（轮廓 X 与 sidebearing 同步缩放，清空 hinting），其余中文/英文/标点保持未来荧黑原始比例；`22:13` 在 36px 下由约 80px 降至 Regular 69.08px / Medium 72.32px。防同名遮蔽选用 **B2**：`assets/fonts/` 系统兜底与 bundle 注入版使用同一份收窄后字体（字节与 SHA256 完全一致），即使系统字体目录同名 `Sarasa UI SC` 遮蔽 bundle 也仍是窄数字；相比 B1 无需改名与改写 XML（两个 XML 哈希保持 `d86e5b6b…` / `3c527e9a…` 不变，与既有 `check_system_sarasa_status` / 单测槽位完全兼容）。
  4. **重建 `patches/1.0.0c`**：基于 `patches/1.0.0c_original`（零改动，快照复核一致）重建 `Tiny.V0.1.bundle.bin`（56,858,847 B，SHA256 `7a154cd4…be51e`）与 `_.index.bin`（142,933,336 B，SHA256 `9a8de8ff…a7e1`），`patch_meta.json` 同步字体槽与 32 项 `verify_entries`，`cold_verify_tiny_entries` 冷读回 32/32 通过。
  5. **系统字体覆盖 WinError 5/32 改名回退**：`core/fonts.py::install_system_sarasa_silent` 新增 `_replace_font_file_with_rename_fallback` —— 先 `config.atomic_copy_file`，捕获 `PermissionError`(WinError 5/32) 时将旧 `dst` 改名为同目录唯一 `SarasaUiSC-*.ttf.old.<时间戳>.<pid>`，再原子写入新文件并记录 `rename_fallback_used=True`（旧文件哈希不同计入 `replaced_outdated`）；若写入失败立即 best-effort 改回旧文件并抛中文可读异常；函数末尾 best-effort 清理遗留 `.old*`（吞掉 OSError/PermissionError）；`AddFontResourceW` + `WM_FONTCHANGE` 广播与 SHA256 一致跳过逻辑保持不变，不主动清理 HKCU 旧注册键。
  6. **沙箱门禁与词典回退**：`core/cli.py` 新增 `--no-system-font`（`--apply-patch` 两处改为 `install_system_font=(font_variant == "sarasa" and not args.no_system_font)`）、`--sandbox-output`（`is_sandbox_dict = bool(args.sandbox_output or args.cache_root is not None)`，不再因 `--data-dir` 误判沙箱）与 `--repair-system-font`（调用 `install_system_sarasa_silent()` 并把 PermissionError 转为中文错误与非零退出码）；非沙箱 `--export-dict` 在安装目录只读时回退到缓存目录并返回 `fallback_reason="install_dir_readonly"` 与提示，不再伪装已同步扩展。`client/src/CliBridge.cs` 沙箱分支显式追加 `--no-system-font` 与 `--sandbox-output`，非沙箱分支仅在 `DataDir`/`ConfigPath` 偏离默认安装布局时才追加 `--data-dir`/`--config-path`。
  7. **`--status` / `--self-check` 暴露 `system_font` 与 GUI 修复入口**：两者输出加入 `system_font`（`installed` / `bundle_match` / `mismatched_files` 等）；`index.html` 新增主题兼容 `banner banner-warn` 警示条 `#systemFontBanner` 与 `#btnRepairSystemFont`，`app.js` 在 `system_font.bundle_match === false` 时显示简短警示（`textContent` 写入 + `escapeHtml` 处理文件名）并调用 `--repair-system-font` 后刷新状态。
  8. **`TrilingualDict.cs` 核查结论**：`ResolveDictPath` 已在 cache 与 assets 均存在时比较 `LastWriteTimeUtc` 取较新文件（仅 cache 更新才覆盖 assets），`TryLoadFastCache` 头部同时校验源文件 mtime ticks 与 size；无需改代码，补充客户端单测锁定双向 mtime 优先级。
  9. **文档与版本号**：`version.json` → `3.2.3`；README / README_使用说明 / `index.html`（`verLabel`、`updateCurrentVer`）/ `app.js` 兜底版本串统一为 3.2.3；安装包脚本头注释同步。
- 被否决：方案 A（XML 无独立时钟字号参数，改全局字号会波及全部 UI）；方案 B1（改独立家族名需同步改写 XML `typeface`/`InstalledFont` 并重建 XML 哈希，收益仅是隔离同名遮蔽，而 B2 已让系统与 bundle 字体字节一致，隔离目标等价且风险更低）；全局纵向缩放所有字形（只需处理 0.42% 罕见越界字形，全局缩放会无谓改变常用字形）。
- 测试：Python 单测更新第 29 项（新字体字节/SHA256/垂直度量/收窄比例/`USE_TYPO_METRICS`）、新增第 30 项（`WinError 5` 改名回退/失败回滚/残留清理、`--no-system-font`/`--sandbox-output` 门禁、只读回退与 `system_font` 状态）；客户端单测新增第 42 项（CliBridge 显式门禁/默认路径省略、`TrilingualDict` mtime 优先级、前端警示与修复入口门禁）；全套验收与安装包见 `reports/` 与 `dist_release/SHA256SUMS.txt`。

### D23 · v3.2.4 字体解耦、价格展示归一化、概览排版、FontCache 回退、扩展图标与设置无损迁移/原位升级
- 决策（全部在 v3.2.4 本地版本内落地，锁定现有字体与补丁底板不改动）：
  1. **客户端 UI 字体与游戏补丁字体彻底解耦**：`client/web/styles.css` 首选字体移除 `"Sarasa UI SC"` / `Sarasa Mono SC`，统一为 `"Segoe UI", "Microsoft YaHei UI", "PingFang SC", sans-serif`（`.mono` 为 `"Cascadia Mono", "Consolas", monospace`）；`overlay.html` / `whisper.html` 保持系统字体栈。面向用户的过时「更纱黑体」展示文案统一改为 `未来荧黑（GlowSansSC-Normal）`（内部键名 `font_variant == "sarasa"`、槽位别名 `Sarasa UI SC`、文件名 `SarasaUiSC-*.ttf` 与 CLI 参数均不变）；系统字体黄色警示条补充 `（当前底板使用兼容槽位文件名 SarasaUiSC-*.ttf）` 及托盘退出后重试提示。
  2. **价格展示层归一化（不改后端原始 `price`）**：`app.js::fmtPriceUnit` 新增中文单位归一化（`神圣/神圣石→ D`、`崇高/崇高石→ E`、`混沌/混沌石→ C`，保留小数）、前缀 `~`/`～`→`≈ `，对已有 `D/E/C` 补空格幂等且不误伤 `Divine Orb` / `1Divine` / `[12D]`；新增 `priceCurrencyCode` 并在 `renderHomeHotTab` / `renderHomeMarket` 中主副价格同币种时隐藏副列（异币种保留换算值），修复除零/缺汇率保护；`localPriceCn` 对裸中文单位统一为「数值 中文名(简写)」；`overlay.html` 括号简称补空格、`~` 前缀显示为 `≈`。
  3. **概览页排版**：`#cardGamePath` 移除 `word-break:break-all`，改为 `word-break:normal; overflow-wrap:break-word` + 单行省略 + `title` 悬浮全路径；`.home-curr-card` 增补 `min-width:0; overflow:hidden; min-height:60px; line-height:1.35` 防遮挡；`.home-hot-list` 限定最大高度并内部滚动（`scrollbar-gutter: stable`），标题下补充「前 8 条 · 可滚动查看全部」提示。
  4. **系统字体修复 FontCache 回退**：`core/fonts.py` 新增可 mock 的 `_stop_font_cache_service` / `_start_font_cache_service` / `_permission_winerror` / `_is_admin_process` / `_is_real_user_fonts_dir`；仅当 `install_system_sarasa_silent(allow_fontcache_restart=True)` 由 CLI `--repair-system-font` 调用、目标为真实用户字体目录且当前进程为管理员时，遇 WinError 32 才尝试一次「停 FontCache → 重试替换 → finally 恢复启动」；`FONT_INSTALL_BUSY_HINT` 更新为托盘退出/关闭游戏与浏览器/重启提示；前端修复按钮改为 `try/finally` 无论成功失败都刷新 `--status` 与警示条。
  5. **发版前只读核查**：基于 `assets/fonts` 与源 OTF 复核 136/141 个纵向归一化字形，全部为拉丁扩展/越南语组合字母、`.notdef`、括号/花括号/`^`/`$` 及罕见 CJK 竖排/声调符号，不含常用汉字与高频标点，零误伤；时钟宽度 `00:00` Regular 2237 em（36px 80.53px）/ SemiBold 2299 em（36px 82.76px），`20:58` 2101/2179 em，`23:58` 2042/2124 em，显著窄于旧版纯更纱 4 位数字 2592 em；沙箱门禁 3 已覆盖双 TTF/XML/地图钉/圣所/CSD 冷读回哈希，但未覆盖 `--export-dict --sync-extension` 写入 `extension/dist/data/`（由单测第 30/43 项与构建脚本门禁补足，记录为后续可补项）。
  6. **浏览器扩展图标与清单**：由主客户端官方图标 `client/app_icon_256.png`（RGBA）经 Pillow 13.0.0 LANCZOS 等比生成 `16/32/48/128` 四档 RGBA PNG 写入 `extension/public/icon/`（移除孤立 `96.png`）；`wxt.config.ts` 显式声明 `icons` 与 `action.default_icon` 四档；`manifest.json` 保持无 `"key"`、权限维持 `["storage","unlimitedStorage","alarms"]` 不变；版本对齐 `3.2.4`；`scripts/build-dist.mjs` 生成 `extension/dist/version.json`（`version/extensionVersion/toolboxVersion`）。
  7. **设置统一收口与无损迁移**：新增 `extension/utils/toolbox-settings.ts`，`chrome.storage.local` 为唯一真相来源（偏好键 + `poe2AllInOneUnifiedI18nSettings` + 侧栏位置）；`background` 在 `onInstalled` 与启动时调用 `migrateToolboxSettings`，仅补齐缺失字段并写入 `poe2ToolboxSettingsSchemaVersion`，不整包覆盖；选项页保存改为 `mergeUnifiedI18n` 深度合并，内容脚本站点切换仅合并写回单站点；`poe-ninja-enhancer` 将侧栏位置从页面 `localStorage` 一次性迁移到 `chrome.storage.local` 并保留旧键回退读取；选项页新增「导出设置（JSON）/导入设置（JSON）」（含 `schemaVersion/extensionVersion/exportedAt` 与全部个人设置，严格校验结构类型，中文错误提示，合并写入并即时刷新 UI）；弹窗展示当前版本并提供设置/更新入口。
  8. **检查更新与原位升级**：本地渠道读取 `extension/dist/version.json` 与 `chrome.runtime.getManifest().version` 比较，发现更高版本时显示「发现新版本 vX.Y.Z，已保留个人设置」与「立即重载升级」（先落盘未保存表单再 `chrome.runtime.reload()`）；远端渠道复用仓库现有 `Innateyi/POE2-ToolBox` GitHub Releases 只读 API（失败静默降级、不新增权限）；选项页补充「升级时请勿在浏览器中点击“移除扩展”，保持原目录原地重载即可保留个人设置」小字指引。客户端「浏览器扩展」页展示内置扩展版本与 `extension\dist` 路径，新增「打开扩展目录」按钮与醒目原位升级说明；`installer/POE2AllInOne.iss` 维持 `ignoreversion recursesubdirs createallsubdirs` 原地覆写，不删除 `extension\dist`。
  9. **测试与版本**：`client/tests/ClientUnitTests.cs` 新增第 44 项（`fmtPriceUnit` 中文单位/`≈`/幂等/不误伤、同币种去重、字体解耦静态门禁、路径防断词样式）；`tests/run_unit_tests.py` 第 30 项补充 FontCache 回退 mock 与非真实目录/非管理员跳过断言；扩展新增 `tests/toolbox-settings.test.ts`（迁移、导入导出、版本比较、更新检查，10 项）；`version.json` → `3.2.4`，README / README_使用说明 / `index.html` / `app.js` / `package.json` / 安装脚本同步。
- 理由：UI 字体不再依赖系统同名兼容字体，价格展示口径统一且不污染原始数据；设置迁移与导入导出全链路可逆、不覆盖用户数据；升级安装包原地覆写 + 扩展内重载实现无损原位升级。
- 被否决：为扩展新增 `downloads`/`management` 权限或静默 `.crx` 安装（违反浏览器策略与最小权限原则）；修改字体 name 表或底板字节（违反锁定底板约束）；在导入时整包替换 `chrome.storage.local`（会丢失书签、历史与未包含设置）。


### D24 · v3.2.5 未来荧黑垂直居中修正 + 恢复数字 100% 原版宽度
- 决策（全部在 v3.2.5 本地版本内落地，锁定 `1.0.0c_original`、XML 与槽位别名 `Sarasa UI SC` 不变）：
  1. **垂直居中修正（文字整体偏上 2–3 px）**：实机页签截图显示汉字相对行背景与左侧图标偏上约 2–3 px。抽样 26 个常用汉字得 `GlowSansSC-Normal` 视觉中心 `C_cjk = 390.79`（Regular，范围 379–408.5）/ `387.85`（Medium/SemiBold 槽，范围 376–406.5），而旧版度量中心 `hhea 889/-254 = 317.5`、`typo 800/-200 = 300`，垂直居中后整体偏高 70–90 em。v3.2.5 将度量中心上移（等价文字下移）：`OS/2 sTypoAscender/Descender = 880/-120`（跨度 1000，中心 380，上移 80 em），`hhea ascent/descent = 943/-200`（跨度 1143 不变，中心 371.5，上移 54 em）。因 `g/j/p/q/y` 最低 `yMin` 为 Regular `-221` / SemiBold `-230`（明显低于目标 `-188`，`【】` 为 `-85` 不构成风险），采用折中值 `943/-200`：残余视觉偏移仅 19.29 em（36px 下约 0.69 px；SemiBold 16.35 em / 0.59 px），同时避免 `-188` 对拉丁下伸部的过度裁切；完整下伸部仍由 `usWinDescent = 254` 兜底。`usWinAscent = 943`（= `max(hhea.ascent, 常见字 yMax 867)`）、`usWinDescent = 254`，`lineGap` 保持 90，`fsSelection = 0xc0`（`USE_TYPO_METRICS`）不变。
  2. **恢复数字 `0–9` 与冒号 `:` 100% 原版宽度**：取消 v3.2.3 的 86% 横向收窄，保留 `GlowSansSC-Normal` 原生轮廓比例与 `advanceWidth`（Regular `0=594 / :=224`，SemiBold `0=603 / :=259`）。时钟组合宽度：`00:00` Regular 2600 em（2.600 em，36px 93.60px / 40px 104.00px）、SemiBold 2671 em（36px 96.16px / 40px 106.84px）；`20:58` 2442 / 2533 em（36px 87.91 / 91.19px）；`23:58` 2373 / 2469 em（36px 85.43 / 88.88px）；对比 86% 版 `00:00` Regular 2237 em / SemiBold 2299 em、旧版纯更纱 4 位数字 2592 em（不含冒号）。
  3. **纵向归一化范围**：安全窗口随 `usWin` 调整为 `[-254, 943]`，仅对超出窗口的冷门拉丁扩展/越南语组合字母与 `.notdef` 等做最小纵向归一化（Regular 89 个 / SemiBold 114 个，最小缩放 0.462197 / 0.461356），常用汉字（CJK 4E00–9FFF 实测 yMax≤862、yMin≥-90）、数字、拉丁常用字母与标点零缩放，全量缩放列表写入 `reports/glow_sans_metrics_2026_12_22.json`。
  4. **产物与底板重建**：`assets/fonts/SarasaUiSC-Regular.ttf`（11,592,388 B，SHA256 `fdec916f…2c8c`）与 `SarasaUiSC-SemiBold.ttf`（11,625,904 B，SHA256 `c155d0d9…40ba`）；基于 `patches/1.0.0c_original` 重建 `patches/1.0.0c`：`Tiny.V0.1.bundle.bin` 56,869,453 B / SHA256 `c0444d75…51b9`，`_.index.bin` 142,933,336 B / SHA256 `f30c73a3…5eab`，`patch_meta.json` 同步，`cold_verify_tiny_entries` 32/32 通过，`1.0.0c_original` 与两个 XML 哈希零改动。
  5. **版本与测试**：`version.json` → `3.2.5`，README / README_使用说明 / `index.html` / `app.js` / 安装脚本头注释 / 扩展 `package.json` 与 `extension/dist/{manifest.json,version.json}` 同步 3.2.5；`tests/run_unit_tests.py` 第 29 项更新新字体字节/SHA256/度量/时钟宽度/D24 报告断言，第 31E 项同步新字体与底板哈希。
- 理由：视觉中心对齐后中文页签与悬浮框文字不再偏上；数字恢复原生宽度后小字号扫读更直观，时钟宽度仍接近旧版纯更纱 4 数字口径且无裁切。
- 被否决：`hhea 955/-188`（目标值，但 Regular/SemiBold 的 `g/j/p/q/y` 分别被裁 33/42 em，折中到 `943/-200`）；`922/-221`（完全覆盖下伸部但残余偏移 40 em，修正效果不足）；仅改 `typo` 不改 `hhea`（游戏部分界面走 `hhea` 度量，偏上问题无法彻底修复）。

### D25 · v3.2.6 查价对齐（传奇超上限词缀锁死 Min / 默认即刻交易）+ 官方简体中文展示 + 浮窗去柱状图重构
- 决策（全部在 v3.2.6 本地版本内落地）：
  1. **根因修复（514 条 7C vs 12 条 2D~22D）**：`ItemParser.BuildTrade2Query` 已鉴定传奇在 `modOverrides == null`（自动查价）时没有进入任何 stat filter 分支，`stats.filters` 为空，只按 `name + type + rarity:unique` 查询，返回全服同名暗金全部挂单。新增 `else if (isUnique)` 分支：按 `ParsedMod.Selected`（排除 `Category == "rune"`）生成 stat filters。同时 `Parse` 末尾新增 `ApplyUniqueAutoSelection`：传奇非符文词缀满足超上限（`PrimaryValue > RollMax`，如 `266 > 250`）或核心高 Roll（`IsCoreHighRollMod`）时自动 `Selected = true` 且 `MinLocked = true`，`DefaultMinText = PrimaryValue`（禁止 ×0.85 放宽为 226）；符文词缀恒不勾选。
  2. **Min 锁死链路**：`BuildTrade2Query` 的 override 分支读取前端 `locked`（或 `ParsedMod.MinLocked`）并跳过 `SearchStatRange` 档位替换；`AppendModStatFilter` 在 `lockToValue` 为真时直接写入 `value.min = PrimaryValue`（负向词缀 `max = -Abs`），不再走 `(150-250)` 范围或 0.85 缩放；`overlay.html::collectModOverrides` 回传 `locked` 并在词缀行 `data-locked="1"` 锁定 Min 输入。默认交易状态保持 `securable`（即刻交易），浮窗顶部胶囊改为 `即刻交易 / 在线 / 全部` 三档，非法值归一为 `securable`；`CorruptedFilter = "auto"` 对已腐化物品发送 `misc_filters.corrupted.option = "true"`（双瓦/圣化为 false）。
  3. **官方简体中文展示层**：`TrilingualDict.cs` 新增 `StripTrailingEnglishParen` / `CleanDisplayText`；`ItemParser.ParsedMod` 新增 `DisplayTextCn`（优先三语词典 `zh_cn` 模板填入实际数值，如 `装备箭袋获得的加成提高 266%`，词典缺失时才回退清洗后的原文），DTO 新增 `display_text / min_locked / super_roll / default_min`。API 请求层继续使用英文 `name` / `type` / 规范 `stat.id`；浮窗展示层 `cnClean` 剥离 `(Widowhail)`、`(Crude Bow)`、`(Adds 13 - 16 Fire Damage)` 等英文括号并保留 `(Tier 15)` / `(rune)` 等注释型括号。
  4. **浮窗重构（`client/web/overlay.html`）**：删除 6 桶柱状图 DOM/CSS/JS（`medianOf` / `renderHistogram`），改为 `renderPriceSummary` 单行大字 `2 ~ 22 D (avg 9.5 D) · 共 12 条`；整体字号放大（正文 13–14px、价格 15–16px 加粗 + `tabular-nums`、辅助信息 ≥12px、系统 UI 字体栈不变）；挂单列表改为 `.ltable` 单行表格（价格图标+数字 | 物等/品质 | 卖家 | 上架 | 属性/密语），移除每条下方 `≈ 7 混沌石(C)` 副行。
  5. **版本与测试**：`client/tests/ClientUnitTests.cs` 新增第 45 项（Widowhail 双语剪贴板：纯简中标题/基底/词缀、266 自动勾选且 `min_locked`/`default_min=266`、符文不勾选、`corrupted=true`、`status=securable`、`SearchStatRange=true` 下 override 仍为 266、overlay 去柱状图/单行汇总/单行表格门禁）；第 41 项版本断言同步 3.2.6；`version.json` → `3.2.6`，README / README_使用说明 / `index.html` / `app.js` / 安装脚本头注释 / 扩展 `package.json` 与 `extension/dist/{manifest.json,version.json}` 同步 3.2.6。
- 理由：自动查价默认携带核心词缀并锁死实际数值，结果与官方市集按条件过滤后的即时成交挂单口径一致；官方简中展示与竞品一致且不泄露英文原文；去柱状图后浮窗信息密度与扫读效率显著提升。
- 被否决：传奇仍允许 `Min` ×0.85 放宽（会落入普通区间，返回大量低价非目标挂单）；仅改 UI 文案而不传 `corrupted=true`（会混入未腐化/双瓦挂单）；将 266 交给 `(150-250)` 档位范围搜索（超上限值会被区间吞掉）；保留柱状图并缩小（占用垂直空间且与单行汇总信息重复）。

### D26 · v3.4 悬浮窗排版与筛选（2K 可读字号 + 顶栏元属性胶囊 + 多币种汇总 + 分页按需加载 + 自适应高度）
- 决策（全部基于本项目代码干净实现，不反编译/复制任何第三方源码）：
  1. **2K 可读字号与零裁切**：`overlay.html` 正文 13–14px、标题 16–17px、价格列 15px 加粗高对比（`#FFE066`）、挂单行高 32px（`min-height: 32px; max-height: 34px`）、词缀行 30px；稀有度顶栏 `flex-wrap`，属性条改 `grid auto-fill minmax(108px,1fr)` 两行胶囊且 `.v` 允许换行（`overflow-wrap:anywhere`），右侧不再溢出裁切。
  2. **顶栏核心元属性开关**：`renderMetaBar` 在稀有度 banner 下方渲染 `物等 / 插槽 / 品质 / 已腐化(未腐化) / 未破裂·未分裂` 五枚可点击胶囊（`.meta-chip.on` 金边+左金条=生效中，`.off` 暗色=未启用，`.disabled` 不适用），点击 `toggleMetaChip` 即时切换隐藏 `#metaState` 的 `min_item_level / min_rune_sockets / min_quality / corrupted_filter / exclude_crafted_split` 并同步高亮，高级筛选区移除重复数值输入；传奇珠宝不可工艺/破裂/分裂，该胶囊显示「不适用」并自动跳过过滤。
  3. **默认规则与官网一致性**：`ItemParser.ApplyDefaultMetaFilters` 每件物品查价前重置物等/品质/插槽为 0、`CorruptedFilter="auto"`；可穿戴装备默认 `ExcludeCraftedSplit=true`（`misc_filters.crafted=false` + `fractured_item=false`）；传奇 ≥2 孔默认启用插槽、≥20Q 默认启用品质（可一键取消）；通货/宝石/引路石/石板/传奇珠宝禁用未破裂/未分裂；传奇不发送 DPS 过滤。品质过滤迁移至 Trade2 官方 schema 的 `type_filters.filters.quality`（`misc_filters` 无 `quality` 键）；「官网」按钮改走 `open_trade` 携带当前 `mod_overrides + opts`，保证官网条件与悬浮窗开关一致（搜索限流冷却 >5s 时降级基础页并提示）；边界加固后，若筛选条件未改动则直接复用当前结果的 `search_id` 打开官网页（见第 7 条）。
  4. **分页与多币种汇总**：`TradeRateLimiter.DefaultFetchListings=20`（2 批×10 走 fetch 限流桶，边界加固后由 30 收紧为 20），其余 `result_ids`（≤100）留给前端「下一页」`fetch_more` → `FetchMoreListingsAsync` → `trade_listings_more` 追加；分页栏展示 `已加载 M / 共 N 条` 与 `1/N+ 页`，修复「588 条只显示共 10 条」；`renderPriceSummary` 独立成 `.price-summary-row`，按币种分组（`ps-group`）列出区间/均值与通货图标缩写，并标注 `已拉取 M / 共 N 条命中`。
  5. **自适应高度**：`measureContentHeight` 按内容子元素自然底边测量（规避 flex 拉伸子项 `scrollHeight` 无法收缩），`scheduleFitHeight` → `overlay_fit_height` → `OverlayForm` 按 DPI 换算并 `ClampToWorkingArea` 贴合窗口高度，消除分页栏下方空黑区；用户手动拖拽高度后不再自动贴合，宽度拖拽后重新贴合。
  6. **测试**：`ClientUnitTests.cs` 第 31/37 项 quality 断言同步 `type_filters`，第 46 项样式门禁/高度预算同步 v3.4 数值，第 47 项（元属性默认规则、`type_filters.quality`、`crafted/fractured_item`、传奇不锁 DPS、分页窗口、多币种汇总 Node 断言与 C# 静态接线门禁），第 48 项（v3.4 边界加固，见第 7 条）。
  7. **v3.4 边界加固（实机验收前的 5 项防呆）**：
     - **Fetch 限流保护**：`TradeRateLimiter.DefaultFetchListings` 30 → 20（首批最多 2 批×10）；新增 `ShouldStopBeforeNextFetchBatch(nextOffset, fetchDelay)`，第 2 批（`nextOffset > 0`）拉取前先查 fetch 桶，若需等待冷却则立即 `break`，原样返回已拿到的前 10 条，`has_more` 保持 `true`，其余条数全部留给前端「下一页」`fetch_more` 按需拉取，不再硬等。
     - **「未破裂·未分裂」防误杀与 schema 校验**：`ItemParser.ItemHasFractured` 识别物品自身 `Fractured` / `IsSplit` 标记与 `category == "fractured"` 词缀；命中时 `ApplyDefaultMetaFilters` 自动关闭 `ExcludeCraftedSplit`，且 `BuildTrade2Query` 即使手动开启也跳过 `fractured_item=false`（仍可只排除 `crafted=false`）。依据官方 `/api/trade2/data/filters` 实测 schema：`misc_filters.crafted`（Crafted）仅指工艺词缀，与 `equipment_filters.rune_sockets`（Augmentable Sockets）、`misc_filters.gem_sockets`（Gem Sockets）及附魔（enchant 词缀）是互不重叠的独立字段，因此 `crafted=false` 不会误伤已插符文/魂核或带正常附魔的在售成品，默认策略保持不变。插槽过滤按物品类型分流：技能宝石 → `misc_filters.gem_sockets`（读取 `opts.MinRuneSockets`，默认不隐式锁死）；普通装备 → `equipment_filters.rune_sockets`。传奇珠宝不可工艺/破裂/分裂，`ApplyDefaultMetaFilters` 自动关闭并在 `BuildTrade2Query` 强制跳过整个过滤（Trade2 无独立 `split` 字段）。
     - **「官网」按钮复用 `search_id`**：`overlay.html` 记录当前结果 `lastSearchId` 与筛选状态快照 `lastSearchSnapshot`（`raw_clipboard + mod_overrides + opts` 的 JSON）；点击「官网」时若快照一致则回传 `reuse_search_id` + `query_dirty=false`，否则 `query_dirty=true`。`Program.cs` 的 `TradeFetchContext` 同时保存 `SearchId / RawClipboard / QuerySnapshot / League`；`TradeApiClient.CanReuseTradeSearch` 仅在 `queryDirty=false`、`search_id` 一致、原始剪贴板一致、联赛一致时复用 `BuildSearchUrl(league, searchId)`，否则才重新 `SearchQueryOnlyAsync`。新物品 / 新查询（`doRequery`、骨架帧）会使旧 `search_id` 立即失效。
     - **自适应高度生命周期与分页栏保底**：`overlay.html` 新增 `lastItemKey` + `itemHeightKey(p)`，切换到新物品（或骨架帧）时重置 `userResizedHeight=false` 并清理翻页/复用状态，手动拖拽高度仅在查看同一件物品期间生效；`.pager` 改 `position: sticky; bottom: 0; z-index: 6` + 不透明背景，`.scroll` 保持 `flex: 1 1 auto; min-height: 0; overflow-y: auto`，内容超过工作区上限（2K 125%/150% DPI 满属性黄装）时由中间词缀/挂单区压缩滚动、分页栏始终吸底可见；`OverlayForm` 的 `overlay_fit_height` 按 DPI 换算后钳制到 `wa.Height - 8` 并 `ClampToWorkingArea`。
     - **翻页 `fetch_more` 防重入/去重/汇总联动**：`loadingMore` 请求锁 + 15s 超时定时器 `fetchMoreTimer`，请求中禁用「上一页/下一页」并显示「正在加载下一批挂单…」，收到 `trade_listings_more`（或超时/报错）后解锁；`ParseListingRow` 输出挂单 `id`，前端 `mergeListingsDedup` 按 `id:` 去重（无 id 时用 `账号|上架时间|价格|币种|物品名` 复合键）；追加后调用 `renderPriceCheck(lastPayload, true)` 重算 `.price-summary-row` 的「已拉取 M / 共 N 条命中」与各币种区间/均值，并按 `next_offset` 更新 `fetched_ids` / `has_more`。
- 理由：2K 屏下可读性与信息密度兼顾；元属性开关在顶栏一眼可见并可直接切换；分页与汇总口径与官网命中数一致；窗口高度随内容贴合避免大面积空黑。
- 被否决：把 quality 继续发送在 `misc_filters`（官方 schema 无该键，官网页面条件与浮窗不一致）；继续固定 520×680 首屏硬塞 10 条（放大字号后必然裁切）；对传奇自动勾选 DPS/物理伤害（会误锁功能型传奇如遗孀之雹）；一次性拉取全部 100 条（fetch 桶易触发 429）。

### 查价浮窗与 BD 回归（2026-12-22）

- 默认查价宽度从旧默认 520 DIP 调为 996 DIP。鼠标两侧空间受限时选宽侧，按工作区和 DPI 钳制。保留用户自定义尺寸、记忆位置和跟随鼠标选择。查价模式常驻 WS_EX_NOACTIVATE，固定只阻止自动收起，ESC 仍可关闭。
- 查价页独立使用 GlowSansSC-Normal v0.93 Regular 的 WOFF 文件。由 fontTools 将原 OTF 无损封装，许可见 client/web/GlowSans-OFL.txt。数字与冒号使用独立字形范围和 86% 缩放。游戏补丁继续使用原有 SHA256 锁定的字体。
- 前端根据实际 query_json 恢复上下限、选项和移除态。同一游标 15 秒只提示等待，换代、关闭或匹配响应才解锁。分页、折叠卖家共用 PriceEngine.View。历史只在内存中存 15 次快照，危险词缀偏好存于数据目录隔离的 WebView2 配置。
- 对照 end_mageblood 及官方词表，Legacy 是选项词缀。Legacy 与半径的查询保留完整 ID。失落珠宝小天赋减少 25% 使用 -25 下限，放宽至 80% 时为 -31.25。双孔遗孀保留实读孔数。受限泉井之心同时选中至少三条时用 count 最少两条。库勒马克猛攻按每点 3.5 计入放宽排序。
- tests/fixtures/pricing_backend/bd_samples.json 是 BD 只读样本副本。10 个主样本、1 个控级技能石和 3 个变体验证共 14 次。check_bd_exe.ps1 的 -Samples 可指向外部原文件。报价随快照变化，测试验证市场 ID、类别、换算和时间，不将历史市价写入生产逻辑。

# POE2 全能助手（POE2-ToolBox）

面向 **Path of Exile 2 国际服（Steam / Epic）** 的一站式桌面辅助工具，集成双字体汉化、实时物价、5 档过滤器与 151 项中文掉落音效、游戏内悬浮查价及浏览器市集扩展。

> **下载安装**：前往 [Releases](https://github.com/Innateyi/POE2-ToolBox/releases/latest) 下载 **`POE2全能助手_Setup_v3.4.0.exe`** 直接安装使用（支持覆盖升级，自动保留全部配置、备份与登录状态）。

---

## 主要功能

- **安全融合汉化与实时物价**
  - 提供 **狮尾珍珠字体底板**（狮尾珍珠完全体 Shiwei Pearl SC Regular/SemiBold，按汉字实际视觉中心精确下移 57/1000 em 修正文字偏上，保持总行高 1000 不变；数字 0–9 与冒号收窄至 86% 防止 HUD 时钟裁切）/ **游戏原版字体** 双版本，支持通货与底材、暗金装备、先驱/暗金碑牌实时标价（统一 `D / C / E` 简写，文字颜色自动适配标签底色）、异界岛屿传言与 97 条亲和简中补译；汉化内容已按腾讯服 1.0.0.5.3 官方简中译名全量对齐（14 张表术语同步与繁转简）。
  - 仅修改前端本地化、UI、2D 图标与既有字体槽位，不触碰游戏逻辑文件；写入后自动校验并永久保护首次原版基线，支持一键清除物价或还原原版。
  - 狮尾珍珠字体底板说明：由「狮尾珍珠完全体」源字体经 scripts/build_shiwei_pearl_font.py 生成双字重产物（Regular/SemiBold，ShiweiPearlSC-*.ttf），按 96 个汉字样本视觉中心与 UPEM 计算精确下移量 +57，hhea 937/-63/0、OS/2 typo 937/-63/0、win 937/183、启用 USE_TYPO_METRICS，总行高保持 1000 不变；数字 0–9 与冒号 advance 收窄至 86%（517/516/256）防止 HUD 时钟裁切。系统兜底与游戏注入版字节完全一致（SHA256 锁定），会同时注册用户级「Shiwei Pearl SC」系统字体（Windows 默认界面字体不受影响），若系统字体与内置版本不一致可在概览页点「修复系统字体」。
- **游戏内悬浮查价与行情工具**
  - 悬停物品按 **Alt + E** 速查。移开鼠标自动收起，点词缀、滚轮调值或图钉可固定，固定后也能按 **ESC** 关闭。历史可回看当前浮窗会话最近 15 次查价。
  - 左栏切换裸装或含符文、单抗或总抗、原始或 Q20 面板。词缀按来源标色，有区间时显示 Roll 条。右栏展示 P25、中位数、P75、众数及可换算数量。展开挂单可对照自身词缀，三语词典未收录时保留原文。
  - 时效、交易态和币种联动官网与本地筛选。最低 10 条可换算挂单中，同一卖家出现至少 3 次会提示疑似压价。可一键折叠并重算统计，该标记仅供参考。
  - 阿尔瓦类物品按同赛季 poe.ninja 行情显示 D / C / E 单价、堆叠总价和 7 日涨跌。过期先显示缓存时间，再尝试刷新。缺价显示暂无。
  - 支持被腐化/双瓦/圣化/镜像状态识别与 `map_tier` 引路石查询，腐化装备品质不虚高；悬浮窗仅在 POE2 游戏前台显示，可在托盘菜单一键开关「悬浮查价」。
  - 筛选与 EE2 对齐：`范围搜索`（按词缀 `(min-max)` 档位范围做同档比价）、`腐化:自动` 精确匹配物品自身腐化状态、未鉴定暗金只按底材 + 基底词缀查询、T1/T2 词缀默认启用、工艺/亵渎词缀默认不勾选（可手动勾选）；0 命中才按预算梯度放宽；HTTP 400 校验错和 429 冷却立即停止。
  - 悬浮窗顶部筛选开关（范围搜索 / 腐化筛选 / 大类 / 锁底材 / 比例滑块等）自动保存到配置，关闭重开悬浮窗或再次按热键查价都会沿用上次设置；物等 / 插槽 / 品质 / 已腐化 / 未破裂·未分裂 五枚元属性胶囊按每件物品自动重置默认（传奇 ≥2 孔、≥20Q 默认启用，破裂/分裂底子与传奇珠宝自动跳过排除）。
  - 首轮最多 3 个不同查询，仍有下一档时可点 **继续放宽下一级**。官网市集和 Live Search 复用当前搜索 ID。PoE2DB 使用中文站，非直买挂单可复制密语。
  - 浮窗单独加载 GlowSansSC-Normal，数字和冒号缩至 86%。游戏补丁的狮尾珍珠字体、数据目录隔离和校验保持独立。请保留 EXE 同目录的客户端资源。
  - 集成独立交易密语队列悬浮窗、仓库格 (X,Y) 点击穿透高亮定位、首页热门通货看板、拾取记账板与 6 页速查表；关闭主窗自动缩到托盘低占用待机。
- **5 档过滤器与 151 项四源响度校准中文语音**
  - `AA_1`（剧情开荒）至 `AA_5`（终局打宝）随每日物价动态更新，内置 **NeverSink 1.0 官方还原（默认，91 槽）**、**鲜艳高亮** 与 **经典丝绒** 三套配色。
  - 内置 151 项中文语音（统一 `-16 LUFS` 响度，按掉落价值分 6 档 130–300 校准；整体音量请使用游戏内过滤音效音量滑块调节），支持试听、拖入自定义 MP3 替换与单项恢复，同步时自动保护玩家自改音效。
- **现代化桌面界面（v3.2.0 起）**
  - 无边框一体化标题栏（38px 视觉高度，保留 Aero Snap/阴影/最大化动画）、暗黑奇幻与暖米双主题、188px 侧边栏、GDI+ 自绘圆角托盘菜单（5 项高频动作）；快捷键支持点击输入框直接按键录制。
- **浏览器扩展（Chrome / Edge / Brave）**
  - 集成官方市集 `trade2` 增强与简/繁/英/中英对照翻译，支持 `poe.ninja`、`pobb.in`、`poe2scout` 及可选攻略站，已修复 Chromium 页面崩溃问题。
- **应用内一键更新与回滚**
  - 在「设置与更新」中可直接在线更新查价器、汉化补丁、物价引擎、过滤器与浏览器扩展，并支持一键回滚上一版本。

---

## 快速开始

1. **安装软件**：运行 [POE2全能助手_Setup_v3.4.0.exe](https://github.com/Innateyi/POE2-ToolBox/releases/latest)（默认安装至 `E:\Program Files\POE2-ToolBox`，用户配置、缓存与基线备份独立存放在 `%LOCALAPPDATA%\POE2-ToolBox`）。
2. **安装补丁与每日同步**：打开客户端，首次前往「汉化与物价」安装融合补丁；日常游戏前点击首页 **「每日一键同步」** 即可更新当日物价与过滤器。
3. **安装浏览器扩展**：进入「浏览器扩展」点击对应浏览器按钮 → 打开右上角 **开发者模式** → 点 **加载已解压的扩展程序**，粘贴已自动复制的路径确认即可。

---

## 常用快捷键

> 游戏内热键仅在 POE2 窗口前台生效，可在「设置与更新」点击输入框后直接按键录制，或一键切换 **Overlay II / EE2** 预设。

| 快捷键 | 功能 |
|---|---|
| `Alt + E` | 悬停物品悬浮查价 |
| `Alt + Q` | 打开官方市集精确搜索 |
| `Alt + W` | 打开 PoE2DB / Wiki 词条 |
| `Alt + C` | 章节永久奖励、地图星级、汇率换算、速查、仓库正则与刷图收益表 |
| `Alt + X` | 切换下一条交易密语 |
| `Alt + Shift + E` | 将物品加入拾取记账板 |
| `F5` | 一键回藏身处（`/hideout`） |
| `F7` | 显示 / 隐藏主控台（全局） |

---

## 安全说明

- **只改安全白名单资源**：严格禁止修改 `metadata/items/`、`shaders/`、地形/模型/粒子及任何游戏可执行文件，零内存读取或注入。
- **遵守官方操作规则**：游戏内快捷动作严格遵守“一次按键对应一次游戏内动作”。
- **第三方查价兼容**：开启暗金/碑牌物价后，第三方查价器读取到的名称会附带 `[价格]` 后缀（本助手内置查价会自动过滤）；如需配合第三方查价器，可在「汉化与物价」中单独关闭暗金或碑牌物价。

---

## 开发与构建

```powershell
# Python 核心单测与过滤器校验
.\runtime\python\poe_python.exe -B tests\run_unit_tests.py
.\runtime\python\poe_python.exe -B core\filter_vendor\validate_filters.py

# 编译桌面客户端并运行单测（需 .NET Framework 4.8）
powershell -ExecutionPolicy Bypass -File .\client\build.ps1 -OfflineOnly
powershell -ExecutionPolicy Bypass -File .\client\tests\run_client_tests.ps1

# 生产 EXE 双轨回放，浏览器回归使用本机 Edge 和 extension 的 playwright-core
powershell -NoProfile -File .\client\tests\check_pricing_exe.ps1
powershell -NoProfile -File .\client\tests\check_bd_exe.ps1 -FramesPath "$env:TEMP\poeFrames.json"
node .\client\tests\overlay_browser.cjs "$env:TEMP\poeFrames.json"

# 构建浏览器扩展与校验（需 Node.js）
Set-Location .\extension; node .\scripts\build-dist.mjs; npx vitest run

# 构建安装程序（需 Inno Setup 6）
powershell -ExecutionPolicy Bypass -File .\installer\build_installer.ps1
```

后端查价字段、合成夹具与前端接线示例见 [WebView2 查价契约](docs/frontend_contract.md)。裸装与含符文数值分别输出；挂单分位数只基于已取得的可比样本。

## 开源致谢

- 浏览器扩展基于 MIT 协议的 [yehshune/PoeXD-Extension](https://github.com/yehshune/PoeXD-Extension) 集成构建，完整许可与第三方声明见 [extension/NOTICE.md](extension/NOTICE.md)。
- 实时行情数据来源于 [poe.ninja](https://poe.ninja/) 与 [poe2scout](https://poe2scout.com/)；中文字体底板使用「狮尾珍珠完全体」（Shiwei Pearl SC，处理后产物 `ShiweiPearlSC-Regular.ttf` / `ShiweiPearlSC-SemiBold.ttf`，数字 0–9 与冒号收窄至 86% 防裁切）；游戏原版字体槽位的 ASCII 数字/英文来自游戏内置 Fontin Smallcaps（仅作比例还原，不单独分发）。

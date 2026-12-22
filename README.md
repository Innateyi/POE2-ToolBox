# POE2 全能助手（POE2-ToolBox）

面向 **Path of Exile 2 国际服（Steam / Epic）** 的一站式桌面辅助工具，集成双字体汉化、实时物价、5 档过滤器与 151 项中文掉落音效、游戏内悬浮查价及浏览器市集扩展。

> **下载安装**：前往 [Releases](https://github.com/Innateyi/POE2-ToolBox/releases/latest) 下载 **`POE2全能助手_Setup_v3.3.0.exe`** 直接安装使用（支持覆盖升级，自动保留全部配置、备份与登录状态）。

---

## 主要功能

- **安全融合汉化与实时物价**
  - 提供 **狮尾珍珠字体底板**（狮尾珍珠完全体 Shiwei Pearl SC Regular/SemiBold，按汉字实际视觉中心精确下移 57/1000 em 修正文字偏上，保持总行高 1000 不变；数字 0–9 与冒号收窄至 86% 防止 HUD 时钟裁切）/ **游戏原版字体** 双版本，支持通货与底材、暗金装备、先驱/暗金碑牌实时标价（统一 `D / C / E` 简写，文字颜色自动适配标签底色）、异界岛屿传言与 97 条亲和简中补译；汉化内容已按腾讯服 1.0.0.5.3 官方简中译名全量对齐（14 张表术语同步与繁转简）。
  - 仅修改前端本地化、UI、2D 图标与既有字体槽位，不触碰游戏逻辑文件；写入后自动校验并永久保护首次原版基线，支持一键清除物价或还原原版。
  - 狮尾珍珠字体底板说明：由「狮尾珍珠完全体」源字体经 scripts/build_shiwei_pearl_font.py 生成双字重产物（Regular/SemiBold，ShiweiPearlSC-*.ttf），按 96 个汉字样本视觉中心与 UPEM 计算精确下移量 +57，hhea 937/-63/0、OS/2 typo 937/-63/0、win 937/183、启用 USE_TYPO_METRICS，总行高保持 1000 不变；数字 0–9 与冒号 advance 收窄至 86%（517/516/256）防止 HUD 时钟裁切。系统兜底与游戏注入版字节完全一致（SHA256 锁定），会同时注册用户级「Shiwei Pearl SC」系统字体（Windows 默认界面字体不受影响），若系统字体与内置版本不一致可在概览页点「修复系统字体」。
- **游戏内悬浮查价与行情工具**
  - 支持简/繁/英三语物品解析，查价悬浮窗展示词缀权重评分、Roll 百分比条、单行大字价格汇总（`区间 · 均价 · 总数`）、近 7 日价格走势 Sparkline、引路石/石板危险词缀预警与 250 字符仓库正则生成器；挂单列表为紧凑单行表格，支持展开查看物品属性与简中词缀预览。
  - 浮窗统一展示官方简体中文译名（物品名、基底、词缀描述均走三语词典官方 `zh_cn` 模板并剥离双语剪贴板的英文括号）；已鉴定传奇默认按超上限/核心高 Roll 词缀自动勾选并锁死 Min（如 `266%` 不再放宽为 `226%`），符文词缀默认不勾选；默认查询「即刻交易（securable）」，可在顶部切换「即刻交易 / 在线 / 全部」。
  - 支持被腐化/双瓦/圣化/镜像状态识别与 `map_tier` 引路石查询，腐化装备品质不虚高；悬浮窗仅在 POE2 游戏前台显示，可在托盘菜单一键开关「悬浮查价」。
  - 筛选与 EE2 对齐：`范围搜索`（按词缀 `(min-max)` 档位范围做同档比价）、`腐化:自动` 精确匹配物品自身腐化状态、未鉴定暗金只按底材 + 基底词缀查询、T1/T2 词缀默认启用、工艺/亵渎词缀默认不勾选（可手动勾选）；HTTP 400 时自动阶梯放宽而非直接降级。
  - 悬浮窗顶部筛选开关（范围搜索 / 腐化筛选 / 大类 / 锁底材 / 物等 / 品质 / 插槽）自动保存到配置，关闭重开悬浮窗或再次按热键查价都会沿用上次设置。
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

1. **安装软件**：运行 [POE2全能助手_Setup_v3.3.0.exe](https://github.com/Innateyi/POE2-ToolBox/releases/latest)（默认安装至 `E:\Program Files\POE2-ToolBox`，用户配置、缓存与基线备份独立存放在 `%LOCALAPPDATA%\POE2-ToolBox`）。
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

# 构建浏览器扩展与校验（需 Node.js）
Set-Location .\extension; node .\scripts\build-dist.mjs; npx vitest run

# 构建安装程序（需 Inno Setup 6）
powershell -ExecutionPolicy Bypass -File .\installer\build_installer.ps1
```

## 开源致谢

- 浏览器扩展基于 MIT 协议的 [yehshune/PoeXD-Extension](https://github.com/yehshune/PoeXD-Extension) 集成构建，完整许可与第三方声明见 [extension/NOTICE.md](extension/NOTICE.md)。
- 实时行情数据来源于 [poe.ninja](https://poe.ninja/) 与 [poe2scout](https://poe2scout.com/)；中文字体底板使用「狮尾珍珠完全体」（Shiwei Pearl SC，处理后产物 `ShiweiPearlSC-Regular.ttf` / `ShiweiPearlSC-SemiBold.ttf`，数字 0–9 与冒号收窄至 86% 防裁切）；游戏原版字体槽位的 ASCII 数字/英文来自游戏内置 Fontin Smallcaps（仅作比例还原，不单独分发）。

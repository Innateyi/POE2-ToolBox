# POE2-ToolBox —— POE2 国际服全能补丁工具箱（安全便携版）

面向 **Path of Exile 2 国际服（Steam / Epic `Bundles2` 架构）** 的一体化、零封号风险、零系统环境依赖的补丁、实时物价与掉落过滤器/语音音效工具箱。

---

## 核心特性

1. **零封号风险硬编码白名单**（`core/safety.py` 三层强校验，任何违禁路径立即中止且零写入）：
   - 仅允许写入纯前端本地化/UI/2D图标/既有字体槽位：
     - `data/balance/traditional chinese/*.datc64`（**严禁 `.datcl64`**）
     - `data/balance/languages.dat`
     - `data/statdescriptions/**/*.csd`
     - `metadata/ui/uisettings.traditional chinese.xml`、`uisettings.console.xml`、`uisettings.xml`
     - `art/2ditems/**`、`art/uiimages1.txt`、`art/textures/interface/2d/2dart/uiimages/ingame/expedition/**`
     - `art/2dart/fonts/fzfwzhuziaoldmincho-d.ttf`、`fzfwzhuziaoldmincho-e.ttf`（仅复用原版既有字体槽位哈希，**绝不向 `_.index.bin` 新增路径**）
   - **绝对禁止**：修改任何 `.exe`/`.dll`、地形、粒子/特效/贴花、3D 模型、着色器、视距/去雾、非本地化数值/逻辑列、内存注入/Hook。
2. **强制进程锁、版本锁与事务冷读回校验**：
   - 写前强制检测 POE2 与 Steam 进程完全退出（纯 Win32 `ctypes`，不依赖外部命令行）及目录写权限；
   - 写入后强制执行冷解压回读校验（核对索引文件总数未变及逐条目 SHA256），校验失败自动回滚到本次覆盖前备份；
   - 游戏大更新后（`appmanifest_2694490.acf` `buildid` 或 `_.index.bin` 文件数不再匹配 `1.0.0c`），**硬锁定禁止**覆盖旧版 `1.0.0c` 整包，主菜单 `[2]` 自动切换为跨版本动态增量修复。
3. **极简 4 项主菜单（一站式汉化 + 物价 + 5 档混合过滤器 + 148 项本地语音音效）**：
   - **`[1]`（默认回车）每日一键同步**：
     - 国际服 `poe.ninja` 优先 + `poe2scout` 补缺；统一渲染为 `物品名 [价格]`（保留原版 5 档动态彩色，暗金与碑牌保持关闭兼容查价器，自动保留精华 `[L1]`~`[L4]` 阶位标签）；
     - **智能标签净化**：不可交易任务物品（`QuestItems`/`Quest`）彻底免标价；异界图鉴快捷揭示物品（裂隙石、谒王之约、先祖秘藏日志及传说日志）使用无色纯文本 `[价格]`，彻底根治红字需求提示外露 `<prophecy>{...}` 等标签源码；
     - 叠加岛屿传言，并自动按最新行情重新生成、校验并部署 **5 档混合过滤器** 与增量校验 **148 项语音音效**（可在 `[3] -> [2]` 随时开关自动联动）。
   - **`[2]` 一键安装 / 修复完整版（智能分流）**：
     - 精确匹配 `1.0.0c` → 自动执行 **1.0.0c 终极融合完全版覆盖安装**（A 大功能 + 全部修复 + 更纱黑体 + 实时物价 + 岛屿传言 + 5 档过滤器与音效）；
     - 游戏大更新非 `1.0.0c` → 自动切换 **跨版本动态增量修复增强**（不覆盖新版索引，安全注入更纱黑体、动态补齐第 1~6 章地图钉、修复圣所 4 元组与缺失 `.csd`/漏译词条、附带只读审计、叠加实时物价并部署 5 档过滤器与音效）。
   - **`[3]` 维护、过滤管理与恢复**（低频工具收拢）：
     - `[1]` 单独一键安装 / 同步 5 档混合过滤器与 148 项语音音效（**无需关闭游戏**，自动通过 Windows Shell API 定位真实 `文档\My Games\Path of Exile 2`，兼容 OneDrive 与自定义文档盘，强制通过 107 项模拟掉落校验后原子部署，绝不删改用户自建过滤）；
     - `[2]` 开关「`[1]`/`[2]` 自动同步过滤器」（记忆至 `config.json`）；
     - `[3]` 一键安全卸载本工具箱托管的 5 档过滤器与 `mix_sfx` 音效；
     - `[4]` 打开本地过滤器目录（内置官网订阅指南与 148 项音效对照表位于 `assets/filter/docs/`）；
     - `[5]` 一键恢复游戏备份（每版本永久保护 1 份「首次基线」+ 1 份「最近覆盖前」）或仅清除物价与岛屿传言层；
     - `[6]` 强制跨版本增量修复 / 单独注入更纱黑体；
     - `[7]` 大更新差异与漏译只读审计检测（输出 `reports/audit_*.txt` 与 `.json`）；
     - `[8]` 环境、游戏目录、过滤器目录与字体自检 / 配置。
   - **`[4]` 从 GitHub 一键更新工具箱与资源**：
     - 一键从 `Innateyi/POE2-ToolBox` 实时同步最新源码、跨版本 JSON 规则库、过滤器生成器与 148 项语音音效，以及按需同步 GitHub Release 中的 `.bin` 底板（自动 SHA256 校验、未变 MP3 零写入零重复备份、支持国内镜像加速与代理、写前自动快照与一键回滚）。

---

## 内置 5 档混合过滤器说明（自动联动实时行情）

| 档位 | 文件名 | 适用阶段 | 核心特点 |
|---|---|---|---|
| **1 档** | `POE2_Mix_1_剧情开荒.filter` | 1–65 级剧情开荒 | 保留过渡白蓝黄装、品质装、全通货/卷轴/药水/符文/任务物与全部未切割宝石 |
| **2 档** | `POE2_Mix_2_异界起步.filter` | T1–T14 拓图 | 隐藏常规白蓝装与卷轴，保留全部黄装、T1–16 引路石（T11+ 高亮）与实用通货 |
| **3 档** | `POE2_Mix_3_异界进阶.filter` | T15 攒 100D 主力 | 砍掉垃圾装与低阶图，稳留 Lv19/20 宝石、T11+ 与特殊引路石、80+ 试炼币、82+ 做装白底与全量实用通货 |
| **4 档** | `POE2_Mix_4_高效速刷.filter` | 100D 冲猎首 | 极简装备屏显，不漏 1–2C 小货，精准高亮机会石底材、高阶底材 T4 黄/T3 蓝与全高价通货/精华/裂片 |
| **5 档** | `POE2_Mix_5_终局打宝.filter` | 猎首/高亢奋大后期 | 防刷屏极致收紧，仅留高阶通货（≥3 堆叠崇高/混沌+/神圣/完美系）、Lv20 宝石、T15 特殊图–T16、83+ 试炼币与 T0/T1 大货 |

> 所有 `.filter` 均为 UTF-8 无 BOM、纯英文 `BaseType`、`CustomAlertSoundOptional` + `PlayAlertSound` 双保险，既可一键部署本地，也可直接全选粘贴上传至 `pathofexile.com` 官网订阅。详细说明见 `assets/filter/docs/官网上传与订阅使用指南.md` 与 `assets/filter/docs/音效对照表.md`。

---

## 仓库目录结构

> 本仓库收录纯净源码、跨版本 JSON 规则库、过滤器生成器/配置/文档与 148 项本地语音音效（~6.2 MB），测试套件完整可运行；大体积二进制文件（便携运行时、游戏底板 `.bin`、字体 `.ttf`）由 `.gitignore` 排除，随 Release 整包/附件分发。

```text
POE2-ToolBox/
├── POE2补丁工具箱.bat              # 唯一主入口（UTF-8，双击运行，直接回车执行 [1]，支持自更新自动重载）
├── version.json                    # 工具箱版本号、默认 GitHub 更新仓库与更新说明
├── README.md                       # 本说明文档
├── README_使用说明.txt              # 离线纯文本说明
├── core/                           # 核心引擎模块
│   ├── safety.py                   # 零封号硬白名单、Win32进程锁、写权限预检
│   ├── config.py                   # 游戏目录自动探测、Steam清单与索引版本指纹
│   ├── bundles.py                  # BundleExtractor/PatchBundle3/Oodle事务写入与冷读回
│   ├── datc64.py                   # 保结构 .datc64 安全编辑与跨版本动态列匹配
│   ├── csd.py                      # .csd 块解析与缺失汉化补齐
│   ├── backup.py                   # 版本化备份（首次基线永久保护+单份滚动快照）
│   ├── fonts.py                    # 更纱黑体校验、无UAC静默安装、XML改写与官方下载兜底
│   ├── price_engine.py             # 国际服实时通货物价([价格]5档彩色)+岛屿传言+仅清物价层
│   ├── filter_engine.py            # 5档混合过滤器实时生成、107项掉落校验、增量音效部署与安全卸载
│   ├── installer.py                # 1.0.0c 终极融合覆盖与跨版本动态修复增强
│   ├── audit.py                    # 大更新只读差异与漏译审计
│   ├── updater.py                  # 选项 [4] GitHub 实时自更新、SHA256校验与事务回滚
│   ├── cli.py                      # 极简 4 项交互菜单与命令行入口
│   ├── price_vendor/               # 精简 POE2 国际服物价与岛屿传言脚本
│   └── filter_vendor/              # 可移植 5 档混合过滤器生成器与 107 项模拟掉落校验器
├── assets/
│   ├── rules/                      # 跨版本汉化/地图钉/CSD 规则库（零硬编码行号）
│   ├── filter/                     # 过滤器配置、1.0.0c 底材库、行情快照、文档与 148 项 mix_sfx 音效
│   │   ├── filter_config.json
│   │   ├── item_metadata_map.json
│   │   ├── price_snapshot.json
│   │   ├── sound_manifest.json
│   │   ├── docs/
│   │   └── mix_sfx/                # 148 个 ASCII 命名 MP3 语音音效（6.2 MB）
│   └── fonts/                      # 放置 SarasaUiSC-Regular.ttf / SemiBold.ttf（或进 [3]->[8] 自动下载）
├── patches/1.0.0c/
│   └── patch_meta.json             # 1.0.0c 版本锁指纹与冷读回校验元数据
├── tests/
│   └── run_sandbox_tests.py        # 独立沙箱自动化验收测试套件
├── backups/                        # 运行期版本化备份目录
├── cache/                          # 同赛季物价缓存、生成的过滤器与洁净基线
└── reports/                        # 只读大更新审计报告输出目录
```

---

## GitHub 实时更新与命令行参数

- **玩家日常更新**：打开 `POE2补丁工具箱.bat` 选择 **`[4]`** 即可一键检查并同步最新版（源码 + 规则库 + 过滤器与 148 项语音音效 + 按需同步 Release 底板）。
- **常用非交互命令行参数**：
  - `POE2补丁工具箱.bat --self-check`：环境、字体与过滤器资产自检
  - `POE2补丁工具箱.bat --sync-filters`：一键生成、校验并部署 5 档过滤器与 148 项音效（无需关闭游戏）
  - `POE2补丁工具箱.bat --audit`：只读执行大更新差异与漏译审计
  - `POE2补丁工具箱.bat --check-update` / `--update`：从 GitHub 检查或一键同步更新
  - `POE2补丁工具箱.bat --export-release-dir <目录>`：维护者导出并校验 Release 底板附件与 `SHA256SUMS.txt`

---

## 本地组装便携环境（从源码构建完整便携版）

如需从本源码仓库本地组装零依赖便携目录，将以下二进制文件放入对应位置即可双击 `POE2补丁工具箱.bat` 运行：

1. `runtime/python/`：Windows x64 嵌入式 Python 3.13（`poe_python.exe` / `python.exe`）
2. `runtime/dotnet/`：Windows x64 便携 .NET 8 Runtime（`dotnet.exe`）
3. `runtime/BundleExtractor/`：`BundleExtractor.exe`、`oo2core.dll`、`vcruntime140.dll`
4. `runtime/PatchBundle3/`：`PatchBundle3.dll`、`PatchBundle3.runtimeconfig.json`、`LibBundle3.dll`、`LibGGPK3.dll`、`SystemExtensions.dll`、`oo2core.dll`、`vcruntime140.dll`
5. `assets/fonts/`：`SarasaUiSC-Regular.ttf`、`SarasaUiSC-SemiBold.ttf`（或进 `[3] -> [8]` 自动从官方 Release 下载）
6. `patches/1.0.0c/`（仅在 `1.0.0c` 覆写安装时需要）：匹配 `patch_meta.json` SHA256 的 `_.index.bin` 与 `Tiny.V0.1.bundle.bin`

---

## 沙箱验收测试

所有写入、覆盖、版本锁、跨版本、过滤器生成/部署/卸载与备份恢复测试均在独立临时沙箱中运行，绝不触碰真实游戏与文档目录：

```powershell
.\runtime\python\poe_python.exe .\tests\run_sandbox_tests.py
```

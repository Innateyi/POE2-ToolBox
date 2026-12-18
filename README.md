# POE2-ToolBox —— POE2 国际服全能补丁工具箱（安全便携版）

面向 **Path of Exile 2 国际服（Steam / Epic `Bundles2` 架构）** 的一体化、零封号风险、零系统环境依赖的补丁管理工具箱。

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
   - **绝对禁止**：地形、粒子/特效/贴花、3D 模型、着色器、视距/去雾、非本地化数值/逻辑列、内存注入/Hook/DLL 劫持。
2. **强制进程锁、版本锁与事务冷读回校验**：
   - 写前强制检测 POE2 与 Steam 进程完全退出（纯 Win32 `ctypes`，不依赖外部命令行）及目录写权限；
   - 写入后强制执行冷解压回读校验（核对索引文件总数未变及逐条目 SHA256），校验失败自动回滚到本次覆盖前备份；
   - 游戏大更新后（`appmanifest_2694490.acf` `buildid` 或 `_.index.bin` 文件数不再匹配 `1.0.0c`），**硬锁定禁止**覆盖旧版 `1.0.0c` 整包。
3. **每日物价 + 跨版本动态增强 + 只读大更新审计**：
   - **`[1]`（默认回车）每日实时通货物价 + 岛屿传言**：国际服 `poe.ninja` 优先 + `poe2scout` 补缺；统一渲染为 `物品名 [价格]`（保留原版 5 档动态配色，暗金与碑牌保持关闭以兼容查价器，自动保留精华 `[L1]`~`[L4]` 阶位标签，兼容迁移旧 `=价格`）；断网时仅允许用户手动确认沿用**同赛季已验证缓存**（严禁跨赛季套用）。
   - **`[2]` 1.0.0c 终极融合完全版覆盖安装**：支持从官版或已打 A 大 1.0.0c 补丁一键备份并覆盖（A 大功能 + 全部修复 + 更纱黑体 + 实时物价 + 岛屿传言）。
   - **`[3]` 跨版本动态修复增强**：大更新后专用，不覆盖新版索引，基于 `assets/rules/*.json` 英文 Key / Stat ID 动态叠加更纱黑体、第 1~6 章永久奖励地图钉、圣所 4 元组数组修复、缺失 `.csd` 块（绝不覆盖已有中文）、漏译词条（仅在当前值等于英文原串时回填）及实时物价。
   - **`[4]` 大更新差异与漏译只读审计**：不修改任何游戏文件，输出 `reports/audit_YYYY-MM-DD_HHMMSS.txt` 与 `.json`，明确给出是否需要重新做新版融合的结论。
   - **`[5]` 单独注入/修复更纱黑体**：支持双字重内嵌、UI XML 动态改写、当前用户级 HKCU 无 UAC 静默装字体，及内置字体缺失时从官方 `be5invis/Sarasa-Gothic` Release 自动下载校验。
   - **`[6]` 极简滚动备份与一键恢复 / 仅清物价层**：每个游戏版本（按 `buildid` 区分）永久保护 1 份「首次基线」+ 仅保留 1 份「最近覆盖前」；支持完整恢复或仅清除物价层（保留汉化与更纱黑体）。
   - **`[7]` 环境、游戏路径与字体自检/修复**。
   - **`[8]` 从 GitHub 实时更新工具箱 / 规则库 / 补丁底板**：一键从 `Innateyi/POE2-ToolBox` 实时拉取最新源码、跨版本 JSON 规则库与兼容版本清单（支持国内镜像自动回退、代理配置、全量 JSON/Python 语法校验、安全白名单隔离、写前自动快照与失败/手动回滚，以及按需同步 GitHub Release 中的 `.bin` 底板并校验 SHA256）。

---

## 仓库目录结构

> 本仓库仅收录纯净源码、跨版本 JSON 规则库、测试套件与文档；大体积二进制文件（便携运行时、游戏底板 `.bin`、字体 `.ttf`）已由 `.gitignore` 排除。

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
│   ├── installer.py                # 选项 [2] 1.0.0c覆盖与选项 [3] 跨版本动态修复增强
│   ├── audit.py                    # 选项 [4] 大更新只读差异与漏译审计
│   ├── updater.py                  # 选项 [8] GitHub 实时自更新、SHA256校验与事务回滚
│   ├── cli.py                      # 交互菜单与命令行入口
│   └── price_vendor/               # 精简 POE2 国际服物价与岛屿传言脚本
├── assets/
│   ├── rules/                      # 跨版本规则库（零硬编码行号）
│   │   ├── mappins_rewards.json
│   │   ├── csd_missing_blocks.json
│   │   ├── missing_translations.json
│   │   └── baseline_1_0_0c_schema.json
│   └── fonts/                      # 放置 SarasaUiSC-Regular.ttf / SemiBold.ttf（或选 [7] 下载）
├── patches/1.0.0c/
│   └── patch_meta.json             # 1.0.0c 版本锁指纹与冷读回校验元数据
├── tests/
│   └── run_sandbox_tests.py        # 8 项独立沙箱自动化验收测试套件
├── backups/                        # 运行期版本化备份目录
├── cache/                          # 同赛季物价缓存与洁净基线
└── reports/                        # 只读大更新审计报告输出目录
```

---

## GitHub 实时更新说明（面向玩家 & 维护者）

- **玩家日常更新**：打开 `POE2补丁工具箱.bat` 选择 **`[8]`** 即可一键检查并同步最新版（也可在命令行运行 `POE2补丁工具箱.bat --check-update` / `--update`）。
  - **绝对不碰用户数据**：自更新严格白名单隔离，绝不覆盖 `config.json`、`backups/`、`cache/`、`reports/`、`runtime/`、`assets/fonts/`。
  - **国内网络友好**：默认 `auto` 模式（直连优先，超时自动回退内置加速镜像），也支持在 `[8] -> [4]` 中自定义代理或镜像前缀；所有文件落地前均执行 ZIP 完整性、Python 语法、JSON 解析与 SHA256 强校验。
  - **随时回滚**：每次更新前自动快照到 `backups/_toolbox_self_update_prev/`，异常自动回滚，也可在 `[8] -> [R]` 一键还原。
- **维护者发布新版流程**：
  1. **仅更新代码 / 跨版本规则库 / 兼容热修 `buildid`**：递增 `version.json` 的 `toolbox_version` 并 `git push` 到 `main` 分支，所有玩家在 `[8]` 几秒内即可热更新完成。
  2. **同时更新了大体积底板 `.bin`（如新赛季/新整合底板）**：
     - 先运行 `.\POE2补丁工具箱.bat --export-release-dir .\release_upload` 导出并校验 `patch_meta.json`、`_.index.bin`、`Tiny.V0.1.bundle.bin` 与 `SHA256SUMS.txt`；
     - 推送 `main` 后在 GitHub 创建一个新 Release，将上述 3 个附件上传到 Release Assets；玩家选 `[8]` 时会自动检测到新底板并按需下载 + 校验 SHA256。

---

## 本地组装便携环境（从源码构建完整便携版）

如需从本源码仓库本地组装零依赖便携目录，将以下二进制文件放入对应位置即可双击 `POE2补丁工具箱.bat` 运行：

1. `runtime/python/`：Windows x64 嵌入式 Python 3.13（`poe_python.exe` / `python.exe`）
2. `runtime/dotnet/`：Windows x64 便携 .NET 8 Runtime（`dotnet.exe`）
3. `runtime/BundleExtractor/`：`BundleExtractor.exe`、`oo2core.dll`、`vcruntime140.dll`
4. `runtime/PatchBundle3/`：`PatchBundle3.dll`、`PatchBundle3.runtimeconfig.json`、`LibBundle3.dll`、`LibGGPK3.dll`、`SystemExtensions.dll`、`oo2core.dll`、`vcruntime140.dll`
5. `assets/fonts/`：`SarasaUiSC-Regular.ttf`、`SarasaUiSC-SemiBold.ttf`（或运行 `[7]` 自动从官方 Release 下载）
6. `patches/1.0.0c/`（仅使用 `[2]` 时需要）：匹配 `patch_meta.json` SHA256 的 `_.index.bin` 与 `Tiny.V0.1.bundle.bin`

---

## 沙箱验收测试

所有写入、覆盖、版本锁、跨版本与备份恢复测试均在独立临时沙箱中运行，绝不触碰真实游戏目录：

```powershell
$env:POE2_TEST_VANILLA_DIR = "<1.0.0c官版目录>"
$env:POE2_TEST_ADA_DIR = "<1.0.0c_A大补丁Bundles2目录>"
$env:POE2_TEST_ORIG_FILES_DIR = "<解包的1.0.0c原版文件目录>"
.\runtime\python\poe_python.exe .\tests\run_sandbox_tests.py
```

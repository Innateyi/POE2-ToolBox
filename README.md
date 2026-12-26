# POE2 补丁工具箱

适配国际服 1.0.1（1.0.1.2.2），Steam 构建 27643583。

1. 等待游戏更新完成，退出游戏。下载便携版压缩包，完整解压到新目录。
2. 运行 `POE2补丁工具箱.bat`，首次安装直接选 `3`（一键部署全套）；日常同步最新物价和过滤器直接按回车（默认选 `5`）。
3. 进入游戏，语言选择简体中文（沿用原繁体中文语言槽 `zh-TW`）；过滤器选择 `NeverSink小结巴_1_REGULAR` ~ `NeverSink小结巴_6_UBER-PLUS-STRICT`。

| 操作 | 功能 |
|---|---|
| 1 | 更新工具箱（从 GitHub 同步最新脚本、规则、NeverSink 离线基准与补丁资源） |
| 2 | 一键恢复默认（还原游戏原版客户端 + 删除托管过滤与官方小结巴音效 + 还原 POE Overlay + 卸载狮尾珍珠系统字体） |
| 3 | 一键部署（依次完成 4 汉化功能补丁 → 5 实时物价+NeverSink 1~6+小结巴音效 → 6 POE Overlay 汉化） |
| 4 | 简体中文汉化 + 功能补丁（含狮尾珍珠双字重字体、永久奖励地图钉、异界字号修复与岛屿传言） |
| 5 或回车 | 物价补丁 + NeverSink 过滤器 + 小结巴音效（**默认**，实时同步 `poe.ninja` 最新物价与官方 GitHub NeverSink 1~6 档） |
| 6 | POE Overlay 汉化补丁（安装/更新/单独还原/指定目录） |
| 0 | 退出 |

- **NeverSink 官方原版 + 纯正小结巴高燃语音**：
  - 实时从官方仓库 `NeverSinkDev/NeverSink-Filter-for-PoE2` (`main`) 同步 `1-REGULAR`（剧情开荒）至 `6-UBER-PLUS-STRICT`（终局）共 6 档原版 `DEFAULT` 视觉规则；
  - 无损注入 65 条实听验真纯正小结巴 + S 级高燃音乐（物理响度平衡校准 + SHA256 保护用户自改同名 MP3，不触碰自建过滤器）；
  - GitHub 暂不可达时自动回退本地缓存或内置 6 档离线基准；游戏运行中按回车可选择仅热刷新过滤器（游戏内点刷新即可生效）。
- **实时游戏内物价显示**：以 `poe.ninja` 为主源 + `poe2scout` 补充，格式为 `物品名 [价格]`（单位 D/C/E），标价跟随物品名字色，拉取不完整时不覆盖旧标价。
- **一键恢复默认（使用工具箱之前）**：安全幂等还原游戏客户端原版（无核验备份时自动拉起 Steam 验证）、清理工具箱托管过滤与官方音效（保留用户自改音频与自建过滤）、还原 PoE Overlay II、并卸载用户级「狮尾珍珠」系统字体。
- **POE Overlay 汉化补丁**：仅修补 PoE Overlay II Standalone 解包在外的 `plugin-host.cjs` 桥接脚本，不修改带签名主程序与 `app.asar`，离线精简词典 + 可选在线 CDN 增量补全。

命令行支持 `--apply-patch`、`--price-only`、`--daily-sync`、`--sync-ns-filter`、`--ns-filter-offline`、`--clean-price` / `--clear-prices`、`--restore-defaults`、`--overlay-patch`、`--overlay-restore`、`--overlay-status`、`--status`、`--self-check`、`--update`、`--game-dir` 等参数。

## 开发

命令行入口为 `core/cli.py`（兼容旧入口 `core/price_cli.py`）。运行 `tests/test_ns_filter_engine.py`、`tests/test_cli.py`、`tests/test_overlay_patch.py`、`tests/run_unit_tests.py` 和 `scripts/build_cli.py` 验证并打包便携版。

# POE2 补丁工具箱

适配国际服 1.0.1（1.0.1.2.2），Steam 构建 27643583。

1. 等待游戏更新完成，退出游戏。下载便携版压缩包，完整解压到新目录。
2. 运行 `POE2补丁工具箱.bat`，首次安装或游戏更新后选 `2`；日常同步物价与过滤器直接回车（默认选 `3`）。
3. 进入游戏，选择简体中文（沿用原繁体中文语言槽 `zh-TW`）；过滤器选 `POE2_1_剧情开荒` ~ `POE2_5_终局打宝`。

| 操作 | 功能 |
|---|---|
| 1 | 更新工具箱脚本、规则与补丁资源 |
| 2 | 安装功能补丁、汉化、狮尾珍珠字体与实时物价（支持 1.0.1 精确底板与跨版本增量修复） |
| 3 或回车 | 仅同步通货、底材、暗金和碑牌物价，并**同源联动**更新每日动态物价过滤器 `POE2_1..5`（默认） |
| 4 | 还原原版客户端（无原版备份时启动 Steam 验证，不触碰自建过滤器） |
| 5 | 仅清除物价标记（保留功能补丁、汉化与字体） |
| 6 | POE Overlay 汉化补丁（查价后类似装备卡片与内置市场筛选器中文化，支持一键还原） |
| 7 | 单独更新每日动态物价过滤器（`POE2_1_剧情开荒` ~ `POE2_5_终局打宝` · 按当日物价自动分档） |
| 0 | 退出 |

- **功能补丁与字体**：包含汉化修复、永久奖励地图钉、异界地图字号修复、狮尾珍珠双字重字体及岛屿传言。
- **同源实时物价显示**：采用 `物品名 [价格]`（单位 D/C/E），标价跟随物品名字色，任务物品不标价，行情拉取不完整时保留原标价。选项 `3` 同步完成后会自动导出同赛季 `unified_market_feed.json` 给过滤器直接复用，免重复请求 `poe.ninja / poe2scout`。
- **每日动态物价过滤器（POE2_1..5）**：
  - 6 阶价值档（`S+ / S / A / B / C / D`）按神圣石实时比例锚定 + 混沌下限护栏，区分「1×1 可堆叠通货」与「占格底材/传奇」双轨门槛；
  - 传奇装备采用纯度分流（纯高价进 `S+/S/A`；猎首/天星等混杂底材进「抽奖多传奇」全档必显且不误报神圣 BGM），并自动反推机会石白底；
  - 接入 `poe2way.com/market/bases` 秒级拉取全服 760+ 普通白底（80/81/82/83+）与 520+ 卓越多孔/超品质底材（0 官方 Trade2 限流风险），蓝底降一档联动；
  - 内置 65 条纯正小结巴 + S 级高燃音乐（物理响度平衡校准 + SHA256 用户自定义保护），同步后在 `%LOCALAPPDATA%\POE2-ToolBox\reports\market_filter_report.md` 生成完整升/降档日报；支持在 `%LOCALAPPDATA%\POE2-ToolBox\market_filter_overrides.json` 自定义白/黑名单与阈值。
- **POE Overlay 汉化补丁**：仅修补 PoE Overlay II Standalone 解包在外的 `plugin-host.cjs` 桥接脚本，不修改主程序与 `app.asar`，离线精简词典 + 可选在线 CDN 增量补全，自动备份支持一键还原。

命令行支持 `--apply-patch`、`--price-only`、`--daily-sync`、`--sync-market-filter`、`--market-filter-offline`、`--trade-fallback`、`--clean-price`、`--overlay-patch`、`--overlay-restore`、`--overlay-status`、`--status`、`--self-check`、`--update`、`--game-dir` 等参数。

## 开发

命令行入口为 `core/cli.py`（兼容旧入口 `core/price_cli.py`）。运行 `tests/test_market_filter_engine.py`、`tests/test_cli.py`、`tests/run_unit_tests.py` 和 `scripts/build_cli.py` 验证并打包便携版。

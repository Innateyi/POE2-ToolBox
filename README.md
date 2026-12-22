# POE2 补丁工具箱

[下载 Windows 64 位便携包](https://github.com/Innateyi/POE2-ToolBox/releases/latest/download/POE2-ToolBox-win-x64.zip) · [发布说明与文件校验值](https://github.com/Innateyi/POE2-ToolBox/releases/latest)

完整解压后双击 `POE2补丁工具箱.bat`。查价由玩家自行使用 POE Overlay II，工具箱不启动桌面助手、悬浮窗或浏览器扩展。

| 选项 | 操作 |
| --- | --- |
| 1 | 从 GitHub 更新脚本、规则、过滤资源及匹配的补丁包 |
| 2 | 一键部署或更新功能、实时物价、汉化、狮尾珍珠圆、5 档 AA 过滤器及 151 项掉落音效 |
| 3 或回车 | 只更新在线物价，沿用原有标价设置 |
| 4 | 确认后还原 Steam 原版文件，清理工具箱过滤器和音效 |
| 0 | 退出 |

操作游戏文件前请先退出游戏。首次部署后在游戏内选择繁体中文和所需的 AA 过滤器。完整说明见 [使用说明](README_使用说明.txt)。

还原会比对当前 Steam 内容清单与游戏索引、Tiny 文件。旧助手的首次备份可能已有补丁，无法通过比对时会调用 Steam 完整性验证。系统备用字体、用户配置和自定义文件保留。工具箱无法核实原版时会停止清理。

## 开发与发布

- 命令行版入口为 `core/cli.py`。旧桌面工程和扩展源码留在仓库内，便携包不包含这些程序。
- 完整便携包需要本机的 runtime、字体和补丁二进制，单独下载源码缺少这些文件。
- 运行 `python -B scripts/build_cli.py` 生成便携 ZIP。运行 `python -B tests/test_cli.py` 和 `python -B tests/run_unit_tests.py` 验证，完整字体测试需要 fontTools。
- GitHub 更新读取 `version.json` 中的仓库和分支，远端需使用 `edition=cli`。底板变更时，需将与分支 `patch_meta.json` 匹配的 `_.index.bin` 和 `Tiny.V0.1.bundle.bin` 一起放入最新 Release。部署时会从补丁包提取并校验更新后的双字重字体。更换运行时需重新分发便携包。

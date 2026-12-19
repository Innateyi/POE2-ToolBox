# POE2 全能助手 CLI NDJSON 协议规范（v2 / M1.6）

`core/cli.py` 是桌面客户端 `POE2全能助手.exe` 的唯一后端执行入口。所有耗时或写入类操作均由客户端以短生命周期子进程拉起：

```text
runtime\python\poe_python.exe core\cli.py <子命令> [参数...] --json
```

子进程纳入 Win32 Job Object（`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`），主进程退出时不会遗留任何后台 Python 进程。

---

## 1. 编码、流式输出与退出码

- **编码**：`stdout` / `stderr` 强制 UTF-8 无 BOM（`\n` 换行）。
- **格式**：启用 `--json` 时，`stdout` 每一行都是一个独立、合法、紧凑的 JSON 对象（NDJSON），每行输出后立即 `flush()`。内部模块的任何意外 `print()` 会被自动捕获并封装为 `log` 事件，绝不会破坏 NDJSON 帧结构。
- **退出码**：
  - `0`：子命令成功完成，最后一条终态事件为 `{"type":"result",...,"ok":true,...}`。
  - 非 `0`（常规为 `1`）：执行失败、参数无效或校验未通过，最后一条终态事件为 `{"type":"error",...}` 或 `{"type":"result",...,"ok":false,...}`。

---

## 2. 四种标准事件类型

### 2.1 进度事件 `progress`
```json
{"type":"progress","task":"sync_filters","pct":20,"msg":"正在生成、全量校验并部署 5 档 AA 过滤器与 151 项四源语音..."}
```
- `pct`：整数 `0..100`。

### 2.2 日志事件 `log`
```json
{"type":"log","level":"info","msg":"[Price Sync] Source: live | League: Conquerors of Wraeclast"}
```
- `level`：`"debug" | "info" | "warn" | "error"`。

### 2.3 成功/结构化结果事件 `result`
```json
{"type":"result","task":"status","ok":true,"data":{}}
```

### 2.4 错误事件 `error`
```json
{"type":"error","task":"apply_patch","code":"INVALID_GAME_DIR","msg":"指定的游戏目录无效（未找到 Bundles2\\_.index.bin）"}
```

---

## 3. 全局与沙箱隔离参数

所有子命令均支持以下隔离与网络参数：

| 参数 | 说明 |
|---|---|
| `--game-dir <路径>` | 指定游戏目录（必须包含 `Bundles2\_.index.bin`），不静默回退 |
| `--filter-dir <路径>` | 指定本地过滤器目录（默认通过 `SHGetKnownFolderPath(FOLDERID_Documents)` 探测） |
| `--cache-root <路径>` | 指定缓存根目录（沙箱测试专用）。传入时，`backup_root` 默认隔离到 `<cache-root>/backups`，`reports_dir` 隔离到 `<cache-root>/reports`，避免写入仓库默认目录 |
| `--backup-root <路径>` | 显式覆盖备份目录 |
| `--config-path <路径>` | 显式覆盖 `config.json` 路径（沙箱隔离用） |
| `--proxy <地址>` | 临时覆盖 HTTP(S) 或 SOCKS5 代理（如 `http://127.0.0.1:7890`、`socks5://127.0.0.1:10808`） |
| `--no-proxy` | 强制直连（忽略 Windows 系统代理与自定义代理） |
| `--json` | 启用 NDJSON 事件流输出 |

---

## 4. 子命令清单

| 子命令 | 说明 | 关键返回字段 (`data`) |
|---|---|---|
| `--status` | 只读探测全套状态 | `game` (`detected`, `path`, `version`, `buildid_compatible`, `patch_active`, `needs_reinstall`, `active_font_variant`, `in_game_price_layer`), `price_layer` (`has_snapshot`, `updated_at`, `age_hours`, `is_stale_24h`, `league`, `divine_exalted`, `chaos_exalted`), `filters`, `custom_sfx`, `backups_count`, `dictionary`, `config` |
| `--self-check` | 检查便携运行时/底板/规则/过滤/字体/游戏 | `ok`, `runtime`, `assets`, `filter`, `fonts`, `game`, `toolbox` |
| `--apply-patch [--font sarasa\|original] [--no-prices]` | 安装或修复 1219 安全融合补丁（自动分流 1.0.0c 覆写 / 跨版本增量） | `mode`, `font_variant`, `apply_prices`, `verified_entries`, `backup`, `price_result` |
| `--daily-sync [--snapshot-only]` | 每日一键同步（三项实时物价 + 岛屿传言 + 5 档过滤与 151 项音效） | `price_sync`, `filter_sync` |
| `--price-only` | 仅更新三项实时物价与岛屿传言（严禁 `metadata/items/`） | `status`, `price`, `island_rumours`, `transaction` |
| `--clean-price` | 无损清除三张表物价与岛屿传言（字节级还原） | `status`, `cleaned` |
| `--export-dict [--sync-extension]` | 导出简/繁/英三语词典并校验 Schema 与 stats 对齐率 | `output_path`, `counts`, `stat_match_rate`, `schema_valid`, `synced_extension_path` |
| `--sync-filters [--snapshot-only]` | 生成、校验并部署 5 档 `AA_1..5` 与 151 项四源 `AA音效` | `target_dir`, `filters_total`, `sfx_total`, `sfx_copied`, `sfx_retired_upgraded`, `sfx_user_preserved`, `sim_passed`, `sim_total` |
| `--uninstall-filters` | 安全卸载托管的 `AA_*.filter` 与官方音效（保留自改 MP3） | `status`, `removed_filters`, `removed_sfx_count`, `preserved_custom_sfx` |
| `--restore-sfx <NAME>` | 将单条官方语音（如 `神圣石` 或 `神圣石.mp3`）恢复到目标过滤器目录 | `status`, `filename`, `source_pack`, `target_path`, `sha256`, `changed` |
| `--backup-list` | 列出所有版本化备份（含首次基线 `protected: true` 标记） | `backup_root`, `count`, `backups` |
| `--restore <ID> [--force]` | 恢复指定备份（支持目录名、1 起编号或 `baseline`；`--force` 允许跨版本） | `folder_name`, `verified_files` |
| `--net-diag` | 并发测速 `pathofexile.com`、`poe.ninja`、`poe2scout.com`、`poe2db.tw`、`github.com` | `proxy_mode`, `proxy_url`, `reachable_count`, `total_count`, `all_ok`, `targets` |
| `--audit` | 只读大更新差异与漏译审计 | `version`, `missing_translations`, `csd_missing`, `report_files` |
| `--check-update` / `--update [--force] [--code-only] [--allow-mirror-code]` | 检查并同步 GitHub 最新版 | `code_update_available`, `patch_bins_update_available` 等 |
| `--rollback-update` | 回滚上一次自更新快照 | `restored_version`, `restored_files`, `removed_files` |
| `--get-config` / `--set-config '<JSON>'` | 原子读写合并默认项后的 `config.json` | `config_path`, `config` |

---

## 5. 客户端集成示例（C# 流式解析）

1. 启动 `runtime\python\poe_python.exe core\cli.py --daily-sync --json`（附带代理参数 `--proxy ...` 或 `--no-proxy`）。
2. 将子进程加入 Win32 Job Object，异步逐行读取 `StandardOutput`。
3. 按行解析 JSON：
   - `type == "progress"` → 更新进度条与文案；
   - `type == "log"` → 追加到可折叠实时日志面板；
   - `type == "result"` → 结束任务并刷新状态卡片；
   - `type == "error"` → 弹出可读错误提示并记录 `code`。

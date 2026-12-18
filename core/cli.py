#!/usr/bin/env python3
"""
POE2 国际服全能补丁工具箱 —— 统一主入口与交互菜单。
- 直接按回车默认执行 [1] 每日更新实时通货物价 + 岛屿传言
- 零系统环境依赖，全部基于工具箱内置 runtime\\python、runtime\\dotnet、BundleExtractor、PatchBundle3
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

# 兼容嵌入式 Python (python313._pth)，显式将工具箱根目录加入 sys.path
_TOOLBOX_ROOT = Path(__file__).resolve().parent.parent
if str(_TOOLBOX_ROOT) not in sys.path:
    sys.path.insert(0, str(_TOOLBOX_ROOT))

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

from core import audit, backup, bundles, config, fonts, installer, price_engine, safety, updater  # noqa: E402


# =============================================================================
# 辅助输出与交互确认
# =============================================================================
def _hr(char: str = "=", width: int = 74) -> str:
    return char * width


def _prompt_confirm_offline_cache(cached_meta: dict[str, Any]) -> bool:
    print()
    print("!" * 70)
    print("【断网/行情源不可达兜底提示】")
    print(f"  本地发现同赛季已验证缓存：赛季 = {cached_meta.get('league')}")
    print(f"  缓存时间：{cached_meta.get('fetched_at')}（条目数：{cached_meta.get('matched_items')}）")
    print("  注：系统严格禁止跨赛季套用旧价；如您确认当前仍处于上述赛季，可沿用此缓存。")
    print("!" * 70)
    ans = input("是否沿用上述同赛季缓存？[y/N]（默认 N 保持游戏原状）：").strip().lower()
    return ans in ("y", "yes")


def _prompt_game_dir(current: Path | None) -> Path | None:
    print()
    print(_hr("-"))
    print("【定位 POE2 国际服游戏目录 (Steam / Epic Bundles2)】")
    cands = config.detect_game_directories(str(current) if current else None)
    if cands:
        print("自动扫描到的游戏目录：")
        for idx, c in enumerate(cands, 1):
            print(f"  [{idx}] {c['path']}  ({c['source']})")
        print("  [M] 手动输入自定义路径")
        print("  [0] 取消返回")
        choice = input("请选择编号（默认 1）：").strip() or "1"
        if choice == "0":
            return current
        if choice.isdigit() and 1 <= int(choice) <= len(cands):
            chosen = Path(cands[int(choice) - 1]["path"]).resolve()
            cfg = config.load_config()
            cfg["game_dir"] = str(chosen)
            config.save_config(cfg)
            print(f"已保存游戏目录：{chosen}")
            return chosen
    else:
        print("未自动扫描到国际服 Path of Exile 2 目录（需包含 Bundles2\\_.index.bin）。")

    raw = input("请输入游戏根目录路径（例如 E:\\Steam\\steamapps\\common\\Path of Exile 2，回车取消）：").strip().strip('"')
    if not raw:
        return current
    p = Path(raw)
    if not config.is_valid_poe2_bundles2_dir(p):
        print(f"[错误] 无效目录：未在 {p} 下找到 Bundles2\\_.index.bin。")
        return current
    resolved = p.resolve()
    cfg = config.load_config()
    cfg["game_dir"] = str(resolved)
    config.save_config(cfg)
    print(f"已保存游戏目录：{resolved}")
    return resolved


# =============================================================================
# 选项 [7]：环境、游戏路径与字体自检/修复（亦可供 --self-check 非交互调用）
# =============================================================================
def run_self_check(
    *,
    game_dir: Path | None = None,
    auto_fix_system_font: bool = True,
    allow_font_download: bool = False,
) -> dict[str, Any]:
    """检查便携 Python / .NET 8 / BundleExtractor / PatchBundle3 / 1.0.0c 底板 / 规则库 / 字体 / 游戏目录。"""
    checks: dict[str, Any] = {}

    # 1. 便携运行时存在性与最小可运行验证（隔离 DOTNET_ROOT，零系统 PATH 依赖）
    rt_checks: dict[str, Any] = {}
    for name, path in (
        ("python", config.PYTHON_EXE),
        ("dotnet", config.DOTNET_EXE),
        ("BundleExtractor", config.BUNDLE_EXTRACTOR_EXE),
        ("oo2core.dll", config.OODLE_DLL),
        ("PatchBundle3.dll", config.PATCH_BUNDLE3_DLL),
    ):
        rt_checks[name] = {"path": str(path), "exists": path.is_file()}

    # 实测调用内置 dotnet --info（只认内置 runtime\dotnet）
    dotnet_ok = False
    dotnet_ver = ""
    if config.DOTNET_EXE.is_file():
        env = os.environ.copy()
        env["DOTNET_ROOT"] = str(config.DOTNET_DIR)
        env["DOTNET_MULTILEVEL_LOOKUP"] = "0"
        env["DOTNET_CLI_TELEMETRY_OPTOUT"] = "1"
        p = subprocess.run(
            [str(config.DOTNET_EXE), "--list-runtimes"],
            env=env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        dotnet_ok = (p.returncode == 0 and "Microsoft.NETCore.App" in p.stdout)
        dotnet_ver = p.stdout.strip().splitlines()[0] if p.stdout.strip() else p.stderr.strip()
    rt_checks["dotnet_runtime_exec"] = {"ok": dotnet_ok, "detail": dotnet_ver}
    checks["runtime"] = rt_checks

    # 2. 1.0.0c 底板与规则库完整性
    patch_ok = (
        (config.PATCHES_1_0_0C_DIR / "_.index.bin").is_file()
        and (config.PATCHES_1_0_0C_DIR / "Tiny.V0.1.bundle.bin").is_file()
        and config.PATCH_1_0_0C_META_PATH.is_file()
    )
    rules_files = [
        "mappins_rewards.json",
        "csd_missing_blocks.json",
        "missing_translations.json",
        "baseline_1_0_0c_schema.json",
    ]
    rules_ok = all((config.ASSETS_RULES_DIR / f).is_file() for f in rules_files)
    checks["assets"] = {
        "patch_1_0_0c_present": patch_ok,
        "rules_present": rules_ok,
    }

    # 3. 更纱黑体资产校验与用户级系统字体自检/静默补装
    font_check: dict[str, Any] = {}
    try:
        reg_p, sb_p = fonts.ensure_assets_fonts(allow_download=allow_font_download)
        font_check["assets_valid"] = True
        font_check["regular"] = fonts.validate_sarasa_ttf(reg_p, expect_semibold=False)
        font_check["semibold"] = fonts.validate_sarasa_ttf(sb_p, expect_semibold=True)
    except Exception as exc:
        font_check["assets_valid"] = False
        font_check["assets_error"] = str(exc)

    sys_status = fonts.check_system_sarasa_status()
    if auto_fix_system_font and font_check.get("assets_valid") and not sys_status["installed"]:
        try:
            install_res = fonts.install_system_sarasa_silent()
            font_check["system_install_action"] = install_res["action"]
            sys_status = install_res["status"]
        except Exception as exc:
            font_check["system_install_error"] = str(exc)
    font_check["system_status"] = sys_status
    checks["fonts"] = font_check

    # 4. 游戏目录与版本探测（严格只读）
    resolved_game = game_dir if config.is_valid_poe2_bundles2_dir(game_dir) else config.resolve_or_detect_game_dir()
    game_check: dict[str, Any] = {"detected": False, "path": str(resolved_game) if resolved_game else None}
    if resolved_game is not None:
        game_check["detected"] = True
        try:
            ver = config.detect_game_version(resolved_game)
            game_check["version"] = ver.to_dict()
        except Exception as exc:
            game_check["version_error"] = str(exc)
        game_check["blocking_processes"] = safety.find_blocking_processes(resolved_game)
    checks["game"] = game_check

    all_runtime_ok = (
        all(rt_checks[k]["exists"] for k in ("python", "dotnet", "BundleExtractor", "oo2core.dll", "PatchBundle3.dll"))
        and dotnet_ok
        and patch_ok
        and rules_ok
        and bool(font_check.get("assets_valid"))
    )
    local_ver = updater.load_local_version()
    upd_settings = updater.get_update_settings()
    checks["toolbox"] = {
        "version": local_ver.get("toolbox_version"),
        "release_date": local_ver.get("release_date"),
        "github_repo": upd_settings["repo"],
        "github_branch": upd_settings["branch"],
        "mirror_mode": upd_settings["mirror_mode"],
    }
    checks["ok"] = all_runtime_ok
    return checks


def _print_self_check(res: dict[str, Any]) -> None:
    print()
    print(_hr("="))
    print("【环境、游戏路径与字体自检结果】")
    tb = res.get("toolbox") or {}
    if tb:
        print(f"  工具箱版本        ：{tb.get('version')} ({tb.get('release_date')}) | GitHub={tb.get('github_repo')}@{tb.get('github_branch')}")
    rt = res["runtime"]
    print(f"  便携 Python       ：{'正常' if rt['python']['exists'] else '缺失'} ({rt['python']['path']})")
    print(f"  便携 .NET 8       ：{'正常' if rt['dotnet_runtime_exec']['ok'] else '异常'} ({rt['dotnet_runtime_exec']['detail']})")
    print(f"  BundleExtractor   ：{'正常' if rt['BundleExtractor']['exists'] else '缺失'}")
    print(f"  PatchBundle3      ：{'正常' if rt['PatchBundle3.dll']['exists'] else '缺失'}")
    print(f"  1.0.0c 安全底板   ：{'正常' if res['assets']['patch_1_0_0c_present'] else '缺失'}")
    print(f"  跨版本 JSON 规则库：{'正常' if res['assets']['rules_present'] else '缺失'}")
    fc = res["fonts"]
    print(f"  内置更纱黑体 TTF  ：{'校验通过 (TrueType+name表)' if fc.get('assets_valid') else '缺失/异常: ' + fc.get('assets_error', '')}")
    print(f"  用户系统更纱黑体  ：{'已安装' if fc['system_status']['installed'] else '未安装'}")
    gc = res["game"]
    if gc["detected"]:
        ver = gc.get("version") or {}
        print(f"  游戏目录          ：{gc['path']}")
        print(f"  版本指纹          ：{ver.get('version_tag', '未知')} | 索引文件数={ver.get('index_file_count')} | "
              f"1.0.0c精确锁={'通过' if ver.get('is_1_0_0c_exact') else '非1.0.0c'}")
        procs = gc.get("blocking_processes") or []
        print(f"  进程占用检查      ：{'检测到运行中：' + ', '.join(procs) if procs else '已全部退出（可安全写入）'}")
    else:
        print("  游戏目录          ：未配置（请在下方选择或手动输入）")
    print(_hr("="))


# =============================================================================
# 交互式菜单各项操作
# =============================================================================
def _action_1_daily_prices(game_dir: Path) -> None:
    print("\n>>> 正在执行 [1] 每日更新实时通货物价 + 岛屿传言（物品名 [价格] 5档彩色，暗金/碑牌保持关闭）...")
    res = price_engine.update_daily_prices(
        game_dir,
        confirm_cache_callback=_prompt_confirm_offline_cache,
    )
    status = res.get("status")
    if status != "ok":
        print(f"\n[提示] 未写入游戏：{res.get('reason') or res}")
        return
    pinfo = res["price"]
    rinfo = res["island_rumours"]
    print("\n[完成] 实时通货物价与岛屿传言已成功写入并通过冷读回 SHA256 校验！")
    print(f"  当前赛季  ：{pinfo.get('league', '未知')} ({'离线同赛季缓存 ' + pinfo.get('cache_fetched_at', '') if pinfo.get('used_cache') else '在线实时行情'})")
    print(f"  通货标价  ：{pinfo.get('matched_items', 0)} 条（格式：物品名 [价格]，5档动态彩色）")
    print(f"  岛屿传言  ：{rinfo.get('status')}（更新 {rinfo.get('patched_rows', 0)} 条）")
    if res["transaction"].get("backup"):
        b = res["transaction"]["backup"]
        tag = "（与现有快照一致，已跳过重复备份）" if b.get("skipped_duplicate") else f"（{b['folder_name']}）"
        print(f"  备份保护  ：{tag}")


def _action_2_install_1_0_0c(game_dir: Path) -> None:
    print("\n>>> 正在执行 [2] 一键覆盖安装 1.0.0c 终极融合完全版（A大功能+全部修复+更纱黑体+实时物价+岛屿传言）...")
    res = installer.install_1_0_0c_ultimate(
        game_dir,
        apply_prices=True,
        confirm_cache_callback=_prompt_confirm_offline_cache,
    )
    print("\n[完成] 1.0.0c 终极融合完全版覆盖成功，全部关键条目冷解压回读 SHA256 100% 一致！")
    print(f"  校验条目数：{len(res['verified_entries'])} 项（含更纱黑体双字重、UI XML、第1~6章地图钉、圣所4元组、缺失CSD）")
    b = res["backup"]
    print(f"  备份目录  ：{b['folder_name']} ({b['backup_kind']})")
    pr = res.get("price_result") or {}
    if pr.get("status") == "ok":
        print(f"  实时物价  ：已同步叠加 {pr['price'].get('matched_items', 0)} 条通货物价 + 岛屿传言！")
    elif pr:
        print(f"  实时物价  ：{pr.get('error') or pr.get('reason') or pr.get('status')}")


def _action_3_cross_version(game_dir: Path) -> None:
    print("\n>>> 正在执行 [3] 跨版本动态修复增强 + 更纱黑体 + 实时物价（不覆盖新版索引）...")
    res = installer.apply_cross_version_enhancements(
        game_dir,
        apply_prices=True,
        confirm_cache_callback=_prompt_confirm_offline_cache,
    )
    st = res["steps"]
    print("\n[完成] 跨版本动态修复增强写入并通过冷读回校验！")
    print(f"  更纱黑体  ：{st['fonts']}")
    print(f"  地图钉    ：{st['mappins']}")
    print(f"  圣所4元组 ：{st['sanctum']}")
    print(f"  缺失 CSD  ：修复 {st['csd']['files_patched']} 个文件（规则补齐 {st['csd']['blocks_filled_rules']} 块，自带简体补齐 {st['csd']['blocks_filled_sc']} 块）")
    print(f"  漏译补译  ：修复 {st['missing_translations']['tables_patched']} 张表，共 {st['missing_translations']['total_translated']} 条")
    print(f"  实时物价  ：{st['prices']}")
    print("\n--- 自动附带大更新审计摘要 ---")
    print(res["audit"]["summary_text"])
    if res["audit"].get("report_files"):
        print(f"审计报告已保存：{res['audit']['report_files']['txt']}")


def _action_4_audit(game_dir: Path) -> None:
    print("\n>>> 正在执行 [4] 大更新差异与漏译只读审计检测（不会修改游戏文件）...")
    res = audit.run_audit(game_dir, save_files=True)
    print()
    print(res["summary_text"])
    rf = res.get("report_files") or {}
    if rf:
        print(f"文本报告：{rf.get('txt')}")
        print(f"JSON报告：{rf.get('json')}")


def _action_5_fonts_only(game_dir: Path) -> None:
    print("\n>>> 正在执行 [5] 单独注入/修复更纱黑体（跨版本通用）...")
    res = fonts.inject_sarasa_fonts(game_dir)
    print("\n[完成] 更纱黑体双字重与 UI XML 已注入并通过冷读回 SHA256 校验！")
    print(f"  XML 改写状态：{res['font_meta']['xml_status']}")
    print(f"  用户系统字体：{res['system_font']}")


def _action_6_restore_or_clear(game_dir: Path) -> None:
    print()
    print(_hr("-"))
    print("【一键恢复备份 / 仅清除物价层】")
    print("  [A] 从 backups\\ 中选择版本备份，一键完整恢复并校验 SHA256")
    print("  [B] 仅清除物价与岛屿传言层（保留汉化与更纱黑体）")
    print("  [0] 返回主菜单")
    sub = input("请选择 [A/B/0]：").strip().upper()
    if sub == "A":
        bkps = backup.list_backups()
        if not bkps:
            print("\n当前 backups\\ 目录暂无任何备份。")
            return
        print("\n可用备份列表：")
        for idx, b in enumerate(bkps, 1):
            prot = " [永久保护]" if b.get("protected") else ""
            print(
                f"  [{idx}] {b['folder_name']}{prot} | 时间={b.get('created_at')} | "
                f"操作={b.get('operation')} | 文件={len(b.get('files', {}))}个"
            )
        sel = input("请输入要恢复的编号（回车取消）：").strip()
        if not sel.isdigit() or not (1 <= int(sel) <= len(bkps)):
            print("已取消恢复。")
            return
        chosen = bkps[int(sel) - 1]
        confirm = input(f"确认恢复到 [{chosen['folder_name']}]？[y/N]：").strip().lower()
        if confirm not in ("y", "yes"):
            print("已取消恢复。")
            return
        res = backup.restore_backup(Path(chosen["backup_dir"]), game_dir)
        print(f"\n[完成] 已完整恢复到 {res['folder_name']}，全部 {len(res['verified_files'])} 个文件 SHA256 100% 校验吻合！")
    elif sub == "B":
        print("\n>>> 正在清除通货物价与岛屿传言层（完整保留汉化与更纱黑体）...")
        res = price_engine.clear_price_layer_only(game_dir)
        if res["status"] == "already_clean":
            print("\n[提示] 当前游戏未检测到通货物价或岛屿传言标记，无需修改。")
        else:
            print("\n[完成] 已清除物价与岛屿传言层并通过冷读回校验！汉化与更纱黑体保持原样。")
            print(f"  明细：{json.dumps(res['cleaned'], ensure_ascii=False)}")


def _action_7_env_and_path(game_dir: Path | None) -> Path | None:
    res = run_self_check(game_dir=game_dir, auto_fix_system_font=True, allow_font_download=False)
    _print_self_check(res)

    if not res["fonts"].get("assets_valid"):
        dl = input("检测到内置更纱黑体缺失，是否尝试从 GitHub 官方 be5invis/Sarasa-Gothic Release 联网下载？[y/N]：").strip().lower()
        if dl in ("y", "yes"):
            try:
                dl_res = fonts.download_sarasa_from_github()
                print(f"[成功] 已下载并校验更纱黑体：{dl_res['release_tag']} ({dl_res['asset_name']})")
                fonts.install_system_sarasa_silent()
            except Exception as exc:
                print(f"[失败] 联网下载失败：{exc}")
                print(f"请手动下载 {fonts.FONT_REG_FILENAME} 与 {fonts.FONT_SB_FILENAME} 放入：{config.ASSETS_FONTS_DIR}")

    chg = input("是否切换/重新配置游戏目录？[y/N]：").strip().lower()
    if chg in ("y", "yes"):
        return _prompt_game_dir(game_dir)
    return Path(res["game"]["path"]) if res["game"].get("detected") and res["game"].get("path") else game_dir


def _make_console_progress_cb(prefix: str = "下载进度") -> Any:
    last_printed = [-1]

    def _cb(done: int, total: int | None, label: str) -> None:
        mb = done / (1024 * 1024)
        if total and total > 0:
            pct = min(100, int(done * 100 / total))
            if pct != last_printed[0] and (pct % 5 == 0 or done >= total):
                last_printed[0] = pct
                tmb = total / (1024 * 1024)
                print(f"\r  {prefix} [{label}]：{mb:.1f} / {tmb:.1f} MB ({pct}%)", end="", flush=True)
        else:
            step = int(mb)
            if step != last_printed[0]:
                last_printed[0] = step
                print(f"\r  {prefix} [{label}]：{mb:.1f} MB", end="", flush=True)

    return _cb


def _print_update_check_result(res: dict[str, Any]) -> None:
    print()
    print(_hr("="))
    print("【GitHub 实时更新检查结果】")
    lv = res.get("local_version") or {}
    rv = res.get("remote_version") or {}
    bc = res.get("branch_commit") or {}
    rel = res.get("release") or {}
    bins = res.get("local_patch_bins") or {}

    print(f"  GitHub 仓库       ：{res.get('repo')} (分支: {res.get('branch')}, 线路策略: {res.get('mirror_mode')})")
    print(f"  本地工具箱版本    ：{lv.get('toolbox_version', '未知')} ({lv.get('release_date', '')})")
    if rv:
        print(f"  远程最新版本      ：{rv.get('toolbox_version', '未知')} ({rv.get('release_date', '')})")
        if rv.get("notes"):
            print(f"  远程更新说明      ：{rv.get('notes')}")
    if bc:
        print(f"  主分支最新提交    ：{bc.get('short_sha', '')} | {bc.get('date', '')} | {bc.get('message', '')}")
    if rel:
        print(f"  最新 Release      ：{rel.get('tag_name', '')} ({rel.get('published_at', '')})")
        if rel.get("html_url"):
            print(f"  Release 链接      ：{rel.get('html_url')}")
    else:
        print("  最新 Release      ：暂无（已自动基于主分支检查源码与规则库更新）")

    print(f"  源码与规则库状态  ：{'【有可用更新】' if res.get('code_update_available') else '无需更新'} — {res.get('code_update_reason')}")
    if bins.get("available"):
        if bins.get("needs_download"):
            need_names = ", ".join(list(bins.get("missing", [])) + list(bins.get("mismatched", [])))
            if res.get("release_has_patch_bins"):
                print(f"  底板二进制 (.bin) ：【有可同步更新】需同步 {need_names}（来自最新 Release 附件，下载后自动校验 SHA256）")
            else:
                print(f"  底板二进制 (.bin) ：本地与远程清单不一致 ({need_names})，但最新 Release 暂未上传 .bin 附件")
        else:
            print(f"  底板二进制 (.bin) ：本地 SHA256 与远程 100% 一致（无需重复下载大文件）")
    if res.get("api_warnings"):
        print("  网络提示          ：" + "；".join(res["api_warnings"]))
    print(_hr("="))


def _configure_updater_interactive() -> None:
    cur = updater.get_update_settings()
    print()
    print(_hr("-"))
    print("【配置 GitHub 实时更新源与网络加速】")
    print(f"  当前仓库     ：{cur['repo']}")
    print(f"  当前分支     ：{cur['branch']}")
    print(f"  线路模式     ：{cur['mirror_mode']}（auto=直连优先失败自动走镜像 | direct=仅直连 | custom=自定义镜像优先）")
    print(f"  自定义镜像   ：{cur['custom_mirror'] or '(未设置)'}")
    print(f"  自定义代理   ：{cur['proxy'] or '(自动遵循系统代理)'}")
    print("  直接回车表示保持当前项不变；输入 clear 可清空自定义代理/镜像。")

    new_repo = input(f"  GitHub 仓库 [默认 {cur['repo']}]：").strip()
    new_branch = input(f"  分支名 [默认 {cur['branch']}]：").strip()
    new_mode = input(f"  线路模式 (auto/direct/custom) [默认 {cur['mirror_mode']}]：").strip().lower()
    new_mirror = input(f"  自定义镜像前缀 (如 https://ghfast.top/，输入 clear 清空)：").strip()
    new_proxy = input(f"  HTTP(S) 代理 (如 http://127.0.0.1:7890，输入 clear 清空)：").strip()

    patch: dict[str, Any] = {}
    if new_repo:
        patch["github_repo"] = new_repo
    if new_branch:
        patch["github_branch"] = new_branch
    if new_mode:
        patch["mirror_mode"] = new_mode
    if new_mirror:
        patch["custom_mirror"] = "" if new_mirror.lower() == "clear" else new_mirror
    if new_proxy:
        patch["proxy"] = "" if new_proxy.lower() == "clear" else new_proxy

    if patch:
        saved = updater.save_update_settings(patch)
        print(f"[完成] 已保存更新配置：{json.dumps(saved, ensure_ascii=False)}")
    else:
        print("未修改任何配置。")


def _action_8_github_update() -> int | None:
    """
    选项 [8]：从 GitHub 实时检查与更新工具箱/规则库/补丁底板。
    返回 RESTART_EXIT_CODE (42) 时外层循环退出并触发 .bat 自动重新加载新版 Python 模块。
    """
    cur = updater.get_update_settings()
    lv = updater.load_local_version()
    rb_info = updater.get_self_update_rollback_info()

    print()
    print(_hr("-"))
    print("【GitHub 实时更新工具箱、规则库与补丁底板】")
    print(f"  本地版本   ：{lv.get('toolbox_version', '未知')} ({lv.get('release_date', '')})")
    print(f"  更新仓库   ：{cur['repo']} @ {cur['branch']} | 线路模式：{cur['mirror_mode']}")
    print("  安全承诺   ：绝不覆盖 config.json、backups/、cache/、reports/、runtime/、assets/fonts/；写前自动备份。")
    print("  [1] (默认回车) 立即检查并更新最新版（源码 + 规则库 + 兼容版本锁，按需同步 Release 底板）")
    print("  [2] 仅检查 GitHub 远程版本状态（只读，不修改任何文件）")
    print("  [3] 强制重新同步 GitHub 最新源码与规则库")
    print("  [4] 配置 GitHub 仓库 / 国内镜像加速 / 代理")
    if rb_info:
        print(f"  [R] 回滚到上次自更新前版本 ({rb_info.get('from_version')}，快照时间 {rb_info.get('created_at')})")
    else:
        print("  [R] 回滚到上次自更新前版本（当前暂无自更新快照）")
    print("  [0] 返回主菜单")
    sub = (input("请选择 [1/2/3/4/R/0]（默认回车执行 [1]）：").strip() or "1").upper()

    if sub == "0":
        return None
    if sub == "4":
        _configure_updater_interactive()
        return None
    if sub == "R":
        if not rb_info:
            print("\n[提示] 尚未执行过工具箱自更新，暂无可回滚快照。")
            return None
        confirm = input(f"确认将工具箱代码与规则库回滚到 {rb_info.get('from_version')}？[y/N]：").strip().lower()
        if confirm not in ("y", "yes"):
            print("已取消回滚。")
            return None
        rb_res = updater.rollback_last_self_update()
        print(
            f"\n[完成] 已回滚到版本 {rb_res['restored_version']}（恢复 {len(rb_res['restored_files'])} 个文件，"
            f"移除新增 {len(rb_res['removed_files'])} 个文件）。"
        )
        print("工具箱将自动重新加载回滚后的模块...")
        return updater.RESTART_EXIT_CODE

    if sub not in ("1", "2", "3"):
        print(f"[提示] 无效选项：{sub!r}")
        return None

    print(f"\n>>> 正在连接 GitHub ({cur['repo']} @ {cur['branch']}) 检查最新版本...")
    chk = updater.check_for_updates()
    _print_update_check_result(chk)

    if sub == "2":
        return None

    need_restart = False
    bat_changed = False
    code_needed = (sub == "3") or bool(chk.get("code_update_available"))
    bins_needed = bool(chk.get("patch_bins_update_available"))

    if not code_needed and not bins_needed:
        print("\n[提示] 工具箱源码、跨版本规则库与补丁底板均为最新版本，无需更新。")
        return None

    do_code = code_needed
    do_bins = bins_needed
    if sub == "1":
        plan_lines: list[str] = []
        if code_needed:
            plan_lines.append("  1) 源码、跨版本规则库与兼容版本清单（轻量热更新，约 ~100 KB）")
        if bins_needed:
            bins = chk["local_patch_bins"]
            need_names = ", ".join(list(bins.get("missing", [])) + list(bins.get("mismatched", [])))
            dl_mb = (bins.get("download_bytes") or 0) / (1024 * 1024)
            size_hint = f"约 {dl_mb:.1f} MB" if dl_mb > 0 else "按需流式下载"
            plan_lines.append(f"  2) GitHub Release 新版补丁底板 ({need_names}，{size_hint}，下载后自动 100% 校验 SHA256)")
        print("\n即将一键同步以下最新内容：")
        for line in plan_lines:
            print(line)
        ans = input("是否立即一键更新全部内容？[Y/n]（直接回车立即开始）：").strip().lower()
        if ans not in ("", "y", "yes"):
            print("已取消更新。")
            return None

    if do_code:
        print("\n>>> 正在下载并校验 GitHub 源码与规则库更新包...")
        upd_res = updater.apply_code_and_rules_update(
            chk,
            progress_callback=_make_console_progress_cb("源码与规则包"),
        )
        print()
        if upd_res["status"] == "already_up_to_date":
            print("[提示] 本地全部白名单源码与规则文件与 GitHub 字节一致，无需修改。")
        else:
            print(
                f"[完成] 工具箱已更新：{upd_res['from_version']} -> {upd_res['to_version']} "
                f"（更新 {len(upd_res['updated_files'])} 个文件，新增 {len(upd_res['added_files'])} 个文件）"
            )
            for fn in (upd_res["updated_files"] + upd_res["added_files"])[:15]:
                print(f"    - {fn}")
            if len(upd_res["updated_files"]) + len(upd_res["added_files"]) > 15:
                print("    - ...")
            print(f"  回滚快照已保存：{upd_res['rollback_dir']}")
            if upd_res.get("deferred_patch_metas") and not do_bins:
                print("  [安全提示] 检测到远程更新了补丁底板 .bin，已暂缓更新 patch_meta.json，待同步 .bin 后一并生效。")
            need_restart = bool(upd_res.get("restart_recommended"))
            bat_changed = bool(upd_res.get("bat_changed"))

    if do_bins:
        def _bin_cb(fname: str, done: int, total: int | None, label: str) -> None:
            mb = done / (1024 * 1024)
            if total and total > 0:
                pct = min(100, int(done * 100 / total))
                print(f"\r  正在下载 {fname} [{label}]：{mb:.1f} / {total / (1024 * 1024):.1f} MB ({pct}%)", end="", flush=True)
            else:
                print(f"\r  正在下载 {fname} [{label}]：{mb:.1f} MB", end="", flush=True)

        print("\n>>> 正在一键同步 GitHub Release 最新补丁底板并逐文件校验 SHA256...")
        bin_res = updater.apply_release_patch_bins_update(chk, progress_callback=_bin_cb)
        print()
        print(f"[完成] 补丁底板已同步并 100% 通过 SHA256 校验：{', '.join(bin_res.get('downloaded', []))}")
        print("  [提示] 新版补丁底板已就绪，返回主菜单选择 [2] 即可一键覆盖写入游戏！")

    if need_restart:
        if bat_changed:
            print("\n[重要] 启动脚本 POE2补丁工具箱.bat 已更新，请关闭本窗口后重新双击 POE2补丁工具箱.bat 启动新版！")
            return 0
        print("\n[完成] 新版代码已就绪，正在自动重启工具箱以加载最新模块...")
        return updater.RESTART_EXIT_CODE
    return None


def interactive_loop(initial_game_dir: Path | None = None) -> int:
    game_dir = initial_game_dir or config.resolve_or_detect_game_dir()
    local_ver = updater.load_local_version()
    ver_label = local_ver.get("toolbox_version", "1.0.0c")
    while True:
        print()
        print(_hr("="))
        print(f"   POE2 国际服全能补丁工具箱 v{ver_label} (便携零依赖 · 零封号安全版)")
        print(_hr("="))
        if game_dir and config.is_valid_poe2_bundles2_dir(game_dir):
            try:
                ver = config.detect_game_version(game_dir)
                lock_txt = "1.0.0c 精确匹配" if ver.is_1_0_0c_exact else f"已更新 ({ver.version_tag})"
            except Exception:
                lock_txt = "版本探测异常"
            print(f"  当前游戏目录：{game_dir}")
            print(f"  客户端状态  ：{lock_txt}")
        else:
            print("  当前游戏目录：未配置（将自动探测或请选 [7] 手动设置）")
        print(_hr("-"))
        print("  [1] (默认回车) 每日更新实时通货物价 + 岛屿传言  [物品名 [价格] 5档彩色 · 跨版本]")
        print("  [2] 一键覆盖安装 1.0.0c 终极融合完全版         [A大功能+全部修复+更纱黑体+物价]")
        print("  [3] 大更新后/新版A大专用：跨版本动态修复增强   [更纱黑体+地图钉+圣所+CSD+漏译+物价]")
        print("  [4] 大更新差异与漏译审计检测                   [严格只读，输出 reports\\audit_*.txt]")
        print("  [5] 单独注入/修复更纱黑体                      [跨版本通用]")
        print("  [6] 一键恢复备份 / 仅清除物价层")
        print("  [7] 环境、游戏路径与字体自检/修复")
        print("  [8] 从 GitHub 实时更新工具箱 / 规则库 / 补丁   [自动备份 · 支持镜像加速]")
        print("  [0] 退出工具箱")
        print(_hr("="))

        try:
            choice = input("请输入选项编号（直接按回车默认执行 [1]）：").strip()
        except (EOFError, KeyboardInterrupt):
            print("\n已退出。")
            return 0

        if choice == "":
            choice = "1"
        if choice in ("0", "q", "Q", "exit"):
            print("再见！祝你掉镜子！")
            return 0

        if choice == "7":
            game_dir = _action_7_env_and_path(game_dir)
            continue

        if choice == "8":
            try:
                rc = _action_8_github_update()
                if rc is not None:
                    return rc
            except Exception as exc:
                print()
                print("!" * 74)
                print(f"[GitHub 更新中止] {exc}")
                print("!" * 74)
            try:
                input("\n按回车键返回主菜单...")
            except (EOFError, KeyboardInterrupt):
                return 0
            continue

        if choice not in ("1", "2", "3", "4", "5", "6"):
            print(f"[提示] 无效选项：{choice!r}，请输入 1~8 或 0。")
            continue

        if not game_dir or not config.is_valid_poe2_bundles2_dir(game_dir):
            game_dir = _prompt_game_dir(game_dir)
            if not game_dir or not config.is_valid_poe2_bundles2_dir(game_dir):
                print("[提示] 未设置有效游戏目录，返回主菜单。")
                continue

        try:
            if choice == "1":
                _action_1_daily_prices(game_dir)
            elif choice == "2":
                _action_2_install_1_0_0c(game_dir)
            elif choice == "3":
                _action_3_cross_version(game_dir)
            elif choice == "4":
                _action_4_audit(game_dir)
            elif choice == "5":
                _action_5_fonts_only(game_dir)
            elif choice == "6":
                _action_6_restore_or_clear(game_dir)
        except Exception as exc:
            print()
            print("!" * 74)
            print(f"[操作中止] {exc}")
            print("!" * 74)

        try:
            input("\n按回车键返回主菜单...")
        except (EOFError, KeyboardInterrupt):
            return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="POE2 国际服全能补丁工具箱")
    parser.add_argument("--game-dir", type=Path, default=None, help="指定游戏目录（覆盖 config.json）")
    parser.add_argument("--self-check", action="store_true", help="非交互执行环境与资产自检并退出")
    parser.add_argument("--audit", action="store_true", help="非交互执行只读大更新审计并退出")
    parser.add_argument("--check-update", action="store_true", help="非交互从 GitHub 检查最新版本并退出")
    parser.add_argument("--update", action="store_true", help="非交互一键从 GitHub 更新源码、规则库与新版 Release 底板")
    parser.add_argument("--code-only", action="store_true", help="配合 --update 仅更新源码与规则库，跳过 Release 底板 .bin 同步")
    parser.add_argument("--with-patch-bins", action="store_true", help="兼容保留参数（--update 默认已自动按需同步 Release 底板）")
    parser.add_argument("--rollback-update", action="store_true", help="非交互回滚上一次工具箱自更新")
    parser.add_argument("--export-release-dir", type=Path, default=None, help="作者发布辅助：导出并校验 GitHub Release 附件到指定目录")
    parser.add_argument("--repo", type=str, default=None, help="临时覆盖 GitHub 仓库 (owner/repo)")
    parser.add_argument("--branch", type=str, default=None, help="临时覆盖 GitHub 分支名")
    parser.add_argument("--mirror", type=str, default=None, help="临时覆盖线路模式 (auto / direct / 自定义镜像前缀)")
    parser.add_argument("--proxy", type=str, default=None, help="临时覆盖 HTTP(S) 代理地址")
    parser.add_argument("--json", action="store_true", help="以 JSON 格式输出结果")
    args = parser.parse_args(argv)

    if args.self_check:
        res = run_self_check(game_dir=args.game_dir, auto_fix_system_font=False)
        if args.json:
            print(json.dumps(res, ensure_ascii=False, indent=2))
        else:
            _print_self_check(res)
        return 0 if res["ok"] else 1

    if args.audit:
        gdir = args.game_dir or config.resolve_or_detect_game_dir()
        if not gdir:
            print("未检测到 POE2 游戏目录，请通过 --game-dir 指定。", file=sys.stderr)
            return 2
        res = audit.run_audit(gdir, save_files=True)
        if args.json:
            print(json.dumps({k: v for k, v in res.items() if k != "summary_text"}, ensure_ascii=False, indent=2))
        else:
            print(res["summary_text"])
        return 0

    if args.export_release_dir is not None:
        exp = updater.export_release_assets(args.export_release_dir)
        if args.json:
            print(json.dumps(exp, ensure_ascii=False, indent=2))
        else:
            print(f"[完成] 已导出并校验 GitHub Release 附件到：{exp['output_dir']}")
            for f in exp["exported_files"]:
                print(f"  - {f}")
            print(f"  - {Path(exp['checksums_file']).name}")
        return 0

    if args.rollback_update:
        rb = updater.rollback_last_self_update()
        if args.json:
            print(json.dumps(rb, ensure_ascii=False, indent=2))
        else:
            print(f"[完成] 已回滚到 {rb['restored_version']}（恢复 {len(rb['restored_files'])} 项，移除新增 {len(rb['removed_files'])} 项）")
        return 0

    if args.check_update or args.update:
        try:
            chk = updater.check_for_updates(
                repo_override=args.repo,
                branch_override=args.branch,
                mirror_override=args.mirror,
                proxy_override=args.proxy,
            )
            if args.check_update and not args.update:
                if args.json:
                    print(json.dumps(chk, ensure_ascii=False, indent=2))
                else:
                    _print_update_check_result(chk)
                return 0

            out: dict[str, Any] = {"check": chk}
            out["code_update"] = updater.apply_code_and_rules_update(
                chk,
                repo_override=args.repo,
                branch_override=args.branch,
                mirror_override=args.mirror,
                proxy_override=args.proxy,
            )
            if (not args.code_only) and chk.get("patch_bins_update_available"):
                out["patch_bins_update"] = updater.apply_release_patch_bins_update(
                    chk,
                    repo_override=args.repo,
                    mirror_override=args.mirror,
                    proxy_override=args.proxy,
                )
            if args.json:
                print(json.dumps(out, ensure_ascii=False, indent=2))
            else:
                _print_update_check_result(chk)
                cu = out["code_update"]
                print(f"[源码与规则库更新] 状态={cu['status']}，更新={len(cu['updated_files'])}，新增={len(cu['added_files'])}")
                if "patch_bins_update" in out:
                    print(f"[底板 .bin 同步] 状态={out['patch_bins_update']['status']}，文件={out['patch_bins_update']['downloaded']}")
            return 0
        except Exception as exc:
            if args.json:
                print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False, indent=2))
            else:
                print(f"[GitHub 更新失败] {exc}", file=sys.stderr)
            return 1

    return interactive_loop(initial_game_dir=args.game_dir)


if __name__ == "__main__":
    raise SystemExit(main())

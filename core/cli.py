#!/usr/bin/env python3
"""POE2 补丁工具箱命令行菜单及兼容脚本接口。"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import io
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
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

from core import (  # noqa: E402
    audit,
    backup,
    bundles,
    config,
    dict_exporter,
    price_cli,
    fonts,
    installer,
    ns_filter_engine,
    overlay_patch,
    price_engine,
    restore,
    safety,
    updater,
)


# =============================================================================
# 辅助输出与交互确认
# =============================================================================
def _hr(char: str = "=", width: int = 74) -> str:
    return char * width


def _prompt_confirm_mirror_code(mirror_label: str, url: str) -> bool:
    print()
    print("!" * 70)
    print("【安全确认：即将通过第三方镜像下载可执行更新包】")
    print(f"  镜像线路：{mirror_label}")
    print(f"  下载地址：{url}")
    print("  说明：GitHub 直连当前不可达。200MB 补丁底板 .bin 具备精确 SHA256 校验，")
    print("        但源码/规则 ZIP 来自第三方加速镜像，请确认信任后再放行。")
    print("!" * 70)
    ans = input("是否允许从该第三方镜像下载代码更新包？[y/N]（默认 N 取消）：").strip().lower()
    return ans in ("y", "yes")


def _system_font_summary(st: dict[str, Any]) -> dict[str, Any]:
    """提炼系统字体状态（--status / --self-check / GUI 修复入口共用）。"""
    return {
        "installed": bool(st.get("installed")),
        "bundle_match": bool(st.get("bundle_match", True)),
        "mismatched_files": list(st.get("mismatched_files") or []),
        "regular_file_exists": bool(st.get("regular_file_exists")),
        "semibold_file_exists": bool(st.get("semibold_file_exists")),
        "registry_ok": bool(st.get("registry_ok")),
        "user_fonts_dir": st.get("user_fonts_dir", ""),
    }


def run_self_check(
    *,
    game_dir: Path | None = None,
    filter_dir: Path | None = None,
    cache_root: Path = config.CACHE_DIR,
    config_path: Path = config.CONFIG_PATH,
    auto_fix_system_font: bool = True,
    allow_font_download: bool = False,
) -> dict[str, Any]:
    """检查便携 Python / .NET 8 / BundleExtractor / PatchBundle3 / 1.0.1 底板 / 规则库 / 字体 / 游戏目录。"""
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

    # 实测调用内置 dotnet --list-runtimes（只认内置 runtime\dotnet，加超时与异常兜底）
    dotnet_ok = False
    dotnet_ver = ""
    if config.DOTNET_EXE.is_file():
        env = os.environ.copy()
        env["DOTNET_ROOT"] = str(config.DOTNET_DIR)
        env["DOTNET_MULTILEVEL_LOOKUP"] = "0"
        env["DOTNET_CLI_TELEMETRY_OPTOUT"] = "1"
        try:
            p = subprocess.run(
                [str(config.DOTNET_EXE), "--list-runtimes"],
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=15,
            )
            dotnet_ok = (p.returncode == 0 and "Microsoft.NETCore.App" in p.stdout)
            dotnet_ver = p.stdout.strip().splitlines()[0] if p.stdout.strip() else p.stderr.strip()
        except (OSError, subprocess.SubprocessError) as exc:
            dotnet_ok = False
            dotnet_ver = f"执行失败: {exc}"
    rt_checks["dotnet_runtime_exec"] = {"ok": dotnet_ok, "detail": dotnet_ver}
    checks["runtime"] = rt_checks

    # 2. 1.0.1 底板、规则库资产完整性
    patch_ok = (
        (config.PATCH_DIR / "_.index.bin").is_file()
        and (config.PATCH_DIR / "Tiny.V0.1.bundle.bin").is_file()
        and config.PATCH_META_PATH.is_file()
    )
    rules_files = [
        "mappins_rewards.json",
        "csd_missing_blocks.json",
        "missing_translations.json",
        "baseline_schema.json",
    ]
    rules_ok = all((config.ASSETS_RULES_DIR / f).is_file() for f in rules_files)
    patch_orig_ok = (
        (config.PATCH_ORIGINAL_DIR / "_.index.bin").is_file()
        and (config.PATCH_ORIGINAL_DIR / "Tiny.V0.1.bundle.bin").is_file()
        and config.PATCH_ORIGINAL_META_PATH.is_file()
    )
    dict_present = (config.ASSETS_I18N_DIR / "poe2_trilingual_dict.json").is_file()
    overlay_assets_ok = (
        (config.ASSETS_OVERLAY_DIR / overlay_patch.DICT_NAME).is_file()
        and (config.ASSETS_OVERLAY_DIR / overlay_patch.TRANSLATOR_NAME).is_file()
    )
    checks["assets"] = {
        "patch_present": patch_ok,
        "patch_original_present": patch_orig_ok,
        "rules_present": rules_ok,
        "trilingual_dict_present": dict_present,
        "overlay_patch_assets_present": overlay_assets_ok,
    }

    # 3. 狮尾珍珠字体资产校验与用户级系统字体自检/静默补装
    font_check: dict[str, Any] = {}
    try:
        reg_p, sb_p = fonts.ensure_assets_fonts(allow_download=allow_font_download)
        font_check["assets_valid"] = True
        font_check["regular"] = fonts.validate_sarasa_ttf(reg_p, expect_semibold=False)
        font_check["semibold"] = fonts.validate_sarasa_ttf(sb_p, expect_semibold=True)
    except Exception as exc:
        font_check["assets_valid"] = False
        font_check["assets_error"] = str(exc)

    sys_status = fonts.check_system_sarasa_status(assets_fonts_dir=config.ASSETS_FONTS_DIR)
    if auto_fix_system_font and font_check.get("assets_valid") and not sys_status["installed"]:
        try:
            install_res = fonts.install_system_sarasa_silent()
            font_check["system_install_action"] = install_res["action"]
            sys_status = install_res["status"]
        except Exception as exc:
            font_check["system_install_error"] = str(exc)
    font_check["system_status"] = sys_status
    checks["fonts"] = font_check
    checks["system_font"] = _system_font_summary(sys_status)

    # 4. 游戏目录与版本探测（若显式传入了无效 --game-dir，不静默回退到其他目录）
    explicit_game_invalid = False
    if game_dir is not None:
        if config.is_valid_poe2_bundles2_dir(game_dir):
            resolved_game: Path | None = Path(game_dir).resolve()
        else:
            resolved_game = None
            explicit_game_invalid = True
    else:
        resolved_game = config.resolve_or_detect_game_dir(config_path=config_path, persist=False)

    game_check: dict[str, Any] = {"detected": False, "path": str(resolved_game) if resolved_game else None}
    if explicit_game_invalid:
        game_check["error"] = f"指定的游戏目录无效（未找到 Bundles2\\_.index.bin）：{game_dir}"
    elif resolved_game is not None:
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
        and (not explicit_game_invalid)
    )
    local_ver = updater.load_local_version()
    upd_settings = updater.get_update_settings(config_path=config_path)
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
    print("【环境、游戏路径、字体自检结果】")
    tb = res.get("toolbox") or {}
    if tb:
        print(f"  工具箱版本        ：{tb.get('version')} ({tb.get('release_date')}) | GitHub={tb.get('github_repo')}@{tb.get('github_branch')}")
    rt = res["runtime"]
    print(f"  便携 Python       ：{'正常' if rt['python']['exists'] else '缺失'} ({rt['python']['path']})")
    print(f"  便携 .NET 8       ：{'正常' if rt['dotnet_runtime_exec']['ok'] else '异常'} ({rt['dotnet_runtime_exec']['detail']})")
    print(f"  BundleExtractor   ：{'正常' if rt['BundleExtractor']['exists'] else '缺失'}")
    print(f"  PatchBundle3      ：{'正常' if rt['PatchBundle3.dll']['exists'] else '缺失'}")
    print(f"  1.0.1 安全底板   ：{'正常' if res['assets']['patch_present'] else '缺失'}")
    print(f"  跨版本 JSON 规则库：{'正常' if res['assets']['rules_present'] else '缺失'}")
    fc = res["fonts"]
    print(f"  内置狮尾珍珠 TTF  ：{'校验通过 (TrueType+name表)' if fc.get('assets_valid') else '缺失/异常: ' + fc.get('assets_error', '')}")
    sf = res.get("system_font") or {}
    sf_detail = "已安装" if sf.get("installed") else "未安装"
    if sf.get("bundle_match") is False:
        sf_detail += f"（版本不匹配：{', '.join(sf.get('mismatched_files') or [])}，请点「修复系统字体」）"
    print(f"  用户系统狮尾珍珠  ：{sf_detail}")
    gc = res["game"]
    if gc.get("error"):
        print(f"  游戏目录          ：[错误] {gc['error']}")
    elif gc["detected"]:
        ver = gc.get("version") or {}
        print(f"  游戏目录          ：{gc['path']}")
        print(
            f"  版本指纹          ：{ver.get('version_tag', '未知')} | 索引文件数={ver.get('index_file_count')} | "
            f"1.0.1精确锁={'通过' if ver.get('is_patch_exact') else '非1.0.1'}"
        )
        procs = gc.get("blocking_processes") or []
        print(f"  进程占用检查      ：{'检测到运行中：' + ', '.join(procs) if procs else '已全部退出（可安全写入）'}")
    else:
        print("  游戏目录          ：未配置（可在下方选择或手动输入）")
    print(_hr("="))


# =============================================================================
# 极简 4 项主菜单核心操作
# =============================================================================
def _detect_exact_patch_for_routing(game_dir: Path) -> tuple[bool, config.GameVersionInfo]:
    """智能分流前探测客户端是否精确匹配 1.0.1（含 BaseItemTypes 结构指纹，异常时 fail-closed）。"""
    index_bin = game_dir / "Bundles2" / "_.index.bin"
    bi_sig = None
    bi_err: str | None = None
    try:
        ext = bundles.extract_files_batch(
            index_bin,
            [price_engine.BUNDLE_TC_BASEITEMS],
            allow_missing=True,
        )
        if price_engine.BUNDLE_TC_BASEITEMS in ext:
            bi_sig = price_engine.price_patch_mod.build_structure_signature(
                ext[price_engine.BUNDLE_TC_BASEITEMS]
            )
        else:
            bi_err = "未能从游戏索引提取 BaseItemTypes.datc64"
    except Exception as exc:
        bi_sig = None
        bi_err = str(exc)
    ver = config.detect_game_version(
        game_dir,
        baseitems_sig=bi_sig,
        baseitems_check_error=bi_err,
        require_baseitems_sig=True,
    )
    return bool(ver.is_patch_exact), ver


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
        print("  最新 Release      ：暂无（已自动基于主分支检查源码、规则库更新）")

    print(f"  源码/规则包  ：{'【有可用更新】' if res.get('code_update_available') else '无需更新'} — {res.get('code_update_reason')}")
    if bins.get("available") and not res.get("update_blocked"):
        if bins.get("needs_download"):
            need_names = ", ".join(list(bins.get("missing", [])) + list(bins.get("mismatched", [])))
            if res.get("release_has_patch_bins"):
                print(f"  底板二进制 (.bin) ：【有可同步更新】需同步 {need_names}（来自最新 Release 附件，下载后自动校验 SHA256）")
            else:
                print(f"  底板二进制 (.bin) ：本地与远程清单不一致 ({need_names})，但最新 Release 暂未上传 .bin 附件")
        else:
            print("  底板二进制 (.bin) ：本地 SHA256 与远程 100% 一致（无需重复下载大文件）")
    if res.get("api_warnings"):
        print("  网络提示          ：" + "；".join(res["api_warnings"]))
    print(_hr("="))


def _update_scripts(args: argparse.Namespace, config_path: Path, cache_root: Path, backup_root: Path) -> int:
    print("正在检查 GitHub 上的脚本、规则、补丁资源…", flush=True)
    options = dict(config_path=config_path, repo_override=args.repo, mirror_override=args.mirror,
                   proxy_override=updater.DIRECT_PROXY_SENTINEL if args.no_proxy else args.proxy)
    check = updater.check_for_updates(**options, branch_override=args.branch, cache_root=cache_root)
    print(check["code_update_reason"])
    if check["update_blocked"]:
        return 0
    restart = False
    if check["code_update_available"]:
        result = updater.apply_code_and_rules_update(
            check, **options, cache_root=cache_root, backup_root=backup_root,
            confirm_mirror_callback=_prompt_confirm_mirror_code, progress_callback=_make_console_progress_cb(),
        )
        restart = result.get("restart_recommended", False)
        print(f"\n脚本和资源已同步到 {result.get('to_version', '当前版本')}。")
        if result.get("bat_changed"):
            print("启动脚本有更新，本次操作结束后请重新打开工具箱。")
            restart = False
    if check["patch_bins_update_available"]:
        progress = {}
        def show(name, done, total, label):
            if name not in progress:
                progress[name] = _make_console_progress_cb(name)
            progress[name](done, total, label)
        updater.apply_release_patch_bins_update(check, **options, progress_callback=show)
        print("\n补丁包已更新，选择 [3] 一键部署或 [4] 更新汉化补丁。")
    elif check["local_patch_bins"].get("needs_download"):
        print("对应的补丁包尚未发布，保留现有文件。")
    return updater.RESTART_EXIT_CODE if restart else 0


def _deploy(game, args, paths, reports, progress, *, apply_prices: bool | None = None):
    cfg = config.load_config(paths["config_path"])
    font_variant = (args.font or str(cfg.get("font_variant") or "sarasa")).strip().lower()
    if font_variant not in ("sarasa", "original"):
        font_variant = "sarasa"
    want_prices = (not args.no_prices) if apply_prices is None else bool(apply_prices)
    progress(10, "正在识别客户端版本…")
    exact, version = _detect_exact_patch_for_routing(game)
    if font_variant == "sarasa":
        fonts.sync_patch_fonts(config.PATCH_DIR)
    options = dict(paths, font_variant=font_variant, apply_prices=want_prices,
                   install_system_font=(font_variant == "sarasa" and not args.no_system_font),
                   proxy=args.proxy, no_proxy=args.no_proxy)
    if exact:
        progress(30, "已匹配 1.0.1，正在备份并安装简体中文汉化与功能补丁…")
        result = installer.install_exact_patch(game, version_info=version, **options)
        mode = "1.0.1_ultimate"
    else:
        progress(30, "正在执行跨版本增量修复…")
        result = installer.apply_cross_version_enhancements(game, reports_dir=reports, **options)
        mode = "cross_version"
    progress(100, "简体中文汉化与功能补丁已安装并校验。")
    price = result.get("price_result") or result.get("steps", {}).get("prices") or {}
    if options["apply_prices"] and price.get("status") not in ("ok", "ready"):
        reason = price.get("error") or price.get("reason") or price.get("online_error") or "行情不可用"
        progress(100, f"物价未同步，可选 [5] 重试。{reason}")
    return {"mode": mode, "font_variant": font_variant, "apply_prices": options["apply_prices"], **result}


def _print_overlay_status_human(st: dict[str, Any]) -> None:
    print()
    print("  【POE Overlay 汉化补丁】")
    ver = f" v{st['overlay_version']}" if st.get("overlay_version") else ""
    print(f"  安装目录：{st.get('overlay_dir') or '未检测到'}{ver}")
    run_str = f"运行中（{len(st.get('running_pids') or [])} 个进程）" if st.get("running") else "未运行"
    print(f"  补丁状态：{st.get('state_label', '')}  |  软件：{run_str}")
    dm = st.get("dict_meta") or {}
    if dm.get("counts"):
        c = dm["counts"]
        cdn_tag = f" · CDN 补全于 {dm['cdn_merged_at']}" if dm.get("cdn_merged_at") else " · 离线词典"
        print(
            f"  当前词典：底材 {c.get('base_items', 0)} · 暗金 {c.get('uniques', 0)} · "
            f"词缀 {c.get('stat_by_id', 0)}{cdn_tag}"
        )


def _overlay_menu_loop(args: argparse.Namespace, cfg_path: Path, backup_root: Path) -> None:
    overlay_dir = args.overlay_dir
    while True:
        st = overlay_patch.inspect_overlay_status(
            overlay_dir=overlay_dir,
            backup_root=backup_root,
            config_path=cfg_path,
        )
        _print_overlay_status_human(st)
        print("  [1] 安装 / 更新汉化补丁（默认回车）")
        print("  [2] 还原 PoE Overlay 原版")
        print("  [3] 重新指定 PoE Overlay 目录")
        print("  [0] 返回主菜单")
        sub = input("请选择 [1] ").strip().lower() or "1"
        if sub in ("0", "q", "b", "back"):
            return
        if sub == "3":
            raw = input("请粘贴 PoE Overlay II Standalone 安装目录，回车取消 ").strip().strip('"')
            if not raw:
                continue
            cand = Path(raw).resolve()
            if not overlay_patch.is_valid_overlay_dir(cand):
                print(f"[操作未完成] 目录无效（未找到 {overlay_patch.PLUGIN_DIR_REL / overlay_patch.PLUGIN_HOST_NAME}）。")
                continue
            overlay_dir = cand
            config.update_config({"overlay_dir": str(cand)}, config_path=cfg_path)
            print(f"已保存目录：{cand}")
            continue
        if sub not in ("1", "2"):
            print("请选择菜单中的编号。")
            continue

        target_dir = Path(st["overlay_dir"]) if st.get("detected") and st.get("overlay_dir") else None
        if target_dir is None:
            raw = input("未自动找到 PoE Overlay II Standalone，请粘贴安装目录，回车取消 ").strip().strip('"')
            if not raw:
                continue
            cand = Path(raw).resolve()
            if not overlay_patch.is_valid_overlay_dir(cand):
                print(f"[操作未完成] 目录无效（未找到 {overlay_patch.PLUGIN_DIR_REL / overlay_patch.PLUGIN_HOST_NAME}）。")
                continue
            target_dir = cand
            overlay_dir = cand

        if sub == "2":
            if input("确认还原 PoE Overlay II 为原版并移除汉化补丁？[y/N] ").strip().lower() not in ("y", "yes"):
                continue

        relaunch = False
        if overlay_patch.find_overlay_processes():
            ans = input("检测到 PoE Overlay II 正在运行，是否自动关闭并在完成后重启？[Y/n] ").strip().lower()
            if ans in ("", "y", "yes"):
                print("正在关闭 PoE Overlay II…", flush=True)
                stop_res = overlay_patch.stop_overlay_processes()
                if not stop_res.get("stopped"):
                    print(f"[提示] 部分进程未能自动退出（PID: {stop_res.get('remaining_pids')}），将继续写入文件，完成后请手动重启软件。")
                else:
                    relaunch = True

        if sub == "1":
            print("正在部署 POE Overlay 汉化补丁（离线词典 + 尝试在线增量补全）…", flush=True)
            res = overlay_patch.install_overlay_patch(
                target_dir,
                backup_root=backup_root,
                config_path=cfg_path,
                fetch_cdn=not args.overlay_no_cdn,
                proxy=args.proxy,
                no_proxy=args.no_proxy,
            )
            c = res.get("dict_counts") or {}
            cdn = res.get("cdn_delta") or {}
            if cdn.get("ok"):
                cdn_msg = (
                    f"在线补齐词缀 +{cdn.get('added_stat_by_id', 0)} / "
                    f"句式 +{cdn.get('added_en_patterns', 0)} / 静态 +{cdn.get('added_static_ids', 0)}"
                )
            elif cdn.get("attempted"):
                cdn_msg = "在线增量拉取未连通，已自动使用离线词典"
            else:
                cdn_msg = "已使用离线词典"
            print(
                f"安装完成（v{res['patch_version']}）· 底材 {c.get('base_items', 0)} · "
                f"暗金 {c.get('uniques', 0)} · 词缀 {c.get('stat_by_id', 0)}（{cdn_msg}）"
            )
            if relaunch:
                overlay_patch.start_overlay_process(target_dir)
                print("已自动重启 PoE Overlay II。")
            elif overlay_patch.find_overlay_processes():
                print("提示：请重启 PoE Overlay II 使补丁生效。")
            print("说明：类似装备卡片重启后立即变中文；市场左侧筛选器缓存约 55 分钟自动刷新（或在软件设置中切一次区服再切回国际服可立即刷新）。")
        else:
            res = overlay_patch.restore_overlay_patch(target_dir, backup_root=backup_root)
            print(f"已还原 PoE Overlay II 原版（恢复来源：{res['restored_from']}）。")
            if relaunch:
                overlay_patch.start_overlay_process(target_dir)
                print("已自动重启 PoE Overlay II。")
            elif overlay_patch.find_overlay_processes():
                print("提示：请重启 PoE Overlay II 使还原生效。")


def _print_ns_filter_summary(res: dict[str, Any], *, compact: bool = False) -> None:
    ns_ver = str(res.get("neversink_version") or "unknown")
    mode_label = {
        "github": "NeverSink 官方 GitHub 最新版",
        "cache_fallback": "本地缓存回退（GitHub 暂不可达）",
        "bundled_fallback": "内置 6 档基准回退（GitHub 暂不可达）",
    }.get(str(res.get("fetch_mode") or ""), str(res.get("source_label") or ""))
    filters = res.get("deployed_filters") or []
    legacy_rm = res.get("legacy_removed") or []
    custom_kept = res.get("sfx_preserved_custom") or []

    if compact:
        print(
            f"已同步 NeverSink {ns_ver}（{mode_label}）· {len(filters)} 档(1-REGULAR ~ 6-UBER-PLUS-STRICT) · "
            f"纯正小结巴音效 {res.get('sfx_total', 0)} 条"
            + (f" · 已清理旧 POE2_1..5 {len(legacy_rm)} 档" if legacy_rm else "")
            + (f" · 保护自改音频 {len(custom_kept)} 条" if custom_kept else "")
        )
        if res.get("online_error"):
            print(f"[提示] GitHub 暂不可达（{res['online_error']}），已自动回退使用本地/内置 NeverSink 基准。")
        return

    print(f"[完成] NeverSink {ns_ver} + 小结巴音效同步成功（{mode_label}）")
    if res.get("online_error"):
        print(f"       [离线回退] GitHub 暂不可达（{res['online_error']}），已自动沿用本地缓存或内置基准。")
    print(f"       目标目录：{res.get('target_dir')}")
    print(f"       已部署 {len(filters)} 档：{', '.join(filters)}")
    if legacy_rm:
        print(f"       已自动清理旧动态过滤：{', '.join(legacy_rm)}")
    print(
        f"       小结巴音效：共 {res.get('sfx_total', 0)} 条"
        f"（新写入 {res.get('sfx_copied', 0)} · 已最新 {res.get('sfx_skipped_same', 0)}"
        + (f" · 已清理退役音频 {res.get('sfx_retired_removed', 0)} 条" if res.get("sfx_retired_removed") else "")
        + (f" · 保护用户自改 {len(custom_kept)} 条" if custom_kept else "")
        + "）"
    )
    print("       提示：游戏内 ESC -> 选项 -> 游戏 -> 物品过滤器，点刷新即可选择 NeverSink小结巴_1..6。")


def _run_ns_filter_linked_silent(
    args: argparse.Namespace,
    *,
    cache_root: Path,
    config_path: Path,
    offline: bool = False,
    progress_cb: Any = None,
) -> dict[str, Any]:
    """NeverSink 1~6 + 小结巴音效容错同步入口：网络异常自动回退本地缓存或内置 6 档基准，绝不阻塞物价同步。"""
    try:
        return ns_filter_engine.sync_ns_filters(
            filter_dir=args.filter_dir,
            cache_root=cache_root,
            config_path=config_path,
            offline=offline,
            proxy=args.proxy,
            no_proxy=args.no_proxy,
            mirror=args.mirror,
            progress_cb=progress_cb,
        )
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def _run_overlay_auto_deploy(
    args: argparse.Namespace,
    *,
    config_path: Path,
    backup_root: Path,
) -> dict[str, Any]:
    """[3] 一键部署中的 POE Overlay 自动部署：未安装则友好跳过；运行中自动关闭→安装→重启。"""
    target = overlay_patch.detect_overlay_dir(
        config_path=config_path,
        override=args.overlay_dir,
    )
    if target is None:
        print("未检测到 PoE Overlay II Standalone，已跳过（后续安装后再选 [6] 即可）。")
        return {"status": "skipped", "reason": "not_installed"}

    relaunch = False
    if overlay_patch.find_overlay_processes():
        print("检测到 PoE Overlay II 正在运行，正在自动关闭以写入汉化补丁…", flush=True)
        stop_res = overlay_patch.stop_overlay_processes()
        relaunch = bool(stop_res.get("stopped"))
        if not relaunch:
            print(f"[提示] 部分 Overlay 进程未能自动退出（PID: {stop_res.get('remaining_pids')}），将继续写入文件，完成后请手动重启软件。")

    print("正在部署 POE Overlay 汉化补丁（离线词典 + 尝试在线增量补全）…", flush=True)
    res = overlay_patch.install_overlay_patch(
        target,
        backup_root=backup_root,
        config_path=config_path,
        fetch_cdn=not args.overlay_no_cdn,
        proxy=args.proxy,
        no_proxy=args.no_proxy,
    )
    c = res.get("dict_counts") or {}
    cdn = res.get("cdn_delta") or {}
    cdn_msg = (
        f"在线补全 +{cdn.get('added_stat_by_id', 0)} 词缀"
        if cdn.get("ok")
        else ("在线未连通，已用离线词典" if cdn.get("attempted") else "离线词典")
    )
    print(
        f"POE Overlay 汉化完成（v{res['patch_version']}）· 底材 {c.get('base_items', 0)} · "
        f"暗金 {c.get('uniques', 0)} · 词缀 {c.get('stat_by_id', 0)}（{cdn_msg}）"
    )
    if relaunch:
        overlay_patch.start_overlay_process(target)
        print("已自动重启 PoE Overlay II。")
    return {"status": "installed", "restarted": relaunch, **res}


def _print_restore_all_summary(res: dict[str, Any]) -> None:
    print()
    print("【一键恢复默认完成】")
    cl = res.get("client") or {}
    if cl.get("status") == "restored":
        print(f"  1. 游戏客户端原版：已校验恢复 ({cl.get('game_dir')})")
    else:
        print(f"  1. 游戏客户端原版：已跳过（{cl.get('reason', '')}）")
    fl = res.get("filters") or {}
    print(
        f"  2. 托管过滤与音效：已删除过滤 {len(fl.get('removed_filters') or [])} 份 · "
        f"官方音效 {fl.get('removed_sfx_count', 0)} 条"
        + (f"（保留用户自改音频 {len(fl.get('preserved_custom_sfx') or [])} 条）" if fl.get("preserved_custom_sfx") else "")
    )
    ov = res.get("overlay") or {}
    if ov.get("status") == "restored":
        print(f"  3. POE Overlay 汉化：已还原原版（来源：{ov.get('restored_from')}）" + ("，已自动重启" if ov.get("restarted") else ""))
    else:
        print(f"  3. POE Overlay 汉化：已跳过（{ov.get('reason', '')}）")
    ft = res.get("fonts") or {}
    if ft.get("action") == "uninstalled":
        busy = ft.get("busy_files") or []
        print(
            f"  4. 狮尾珍珠系统字体：已卸载（文件 {len(ft.get('removed_files') or [])} · 注册表 {len(ft.get('removed_registry_entries') or [])}）"
            + (f"；被占用未删：{', '.join(busy)}" if busy else "")
        )
    else:
        print("  4. 狮尾珍珠系统字体：未检测到已安装项，无需清理")


def _ensure_valid_game_dir(game: Path | None, cfg: Path) -> Path | None:
    if config.is_valid_poe2_bundles2_dir(game):
        return game
    raw = input("请粘贴游戏根目录，回车取消 ").strip().strip('"')
    if not raw:
        return None
    cand = Path(raw).resolve()
    if not config.is_valid_poe2_bundles2_dir(cand):
        raise ValueError("目录中没有 Bundles2/_.index.bin。")
    config.update_config({"game_dir": str(cand)}, config_path=cfg)
    return cand


def _run_price_and_ns_sync(
    game: Path,
    args: argparse.Namespace,
    paths: dict[str, Path],
    *,
    interactive_running_fallback: bool = True,
) -> dict[str, Any]:
    blocking = safety.find_blocking_processes(game)
    if blocking and interactive_running_fallback:
        print(f"\n[提示] 检测到游戏/相关进程正在运行（{', '.join(blocking)}），写入游戏内物价补丁需先退出游戏。")
        ans = input("是否先单独刷新 NeverSink 1~6 档过滤器与小结巴音效（游戏内点刷新即可生效）？[Y/n] ").strip().lower()
        if ans in ("", "y", "yes"):
            print("正在从 NeverSink 官方 GitHub 同步最新 1~6 档并注入小结巴音效…", flush=True)
            ns_res = ns_filter_engine.sync_ns_filters(
                filter_dir=args.filter_dir,
                cache_root=paths["cache_root"],
                config_path=paths["config_path"],
                offline=bool(args.ns_filter_offline),
                proxy=args.proxy,
                no_proxy=args.no_proxy,
                mirror=args.mirror,
                progress_cb=lambda _, msg: print(f"  {msg}", flush=True),
            )
            _print_ns_filter_summary(ns_res, compact=False)
            return {"price": {"status": "skipped_game_running"}, "ns_filter": ns_res}
        print("已取消，请退出游戏后重新按回车同步。")
        return {"price": {"status": "cancelled"}, "ns_filter": {"ok": False}}

    safety.assert_processes_exited(game)
    print("正在获取最新在线物价（poe.ninja + poe2scout）…", flush=True)
    pres = price_cli.sync(game, args, paths)
    info = pres["price"]
    print(
        f"已同步 {info['league']} · 通货及底材 {info.get('matched_items', 0)} 条"
        f" · 暗金 {info.get('unique_words_patched', 0)} 条 · 碑牌 {info.get('tablet_bases_patched', 0)} 条"
    )
    print("正在从 NeverSink 官方 GitHub 同步最新 1~6 档过滤器并注入小结巴音效…", flush=True)
    ns_res = _run_ns_filter_linked_silent(
        args,
        cache_root=paths["cache_root"],
        config_path=paths["config_path"],
        offline=bool(args.ns_filter_offline),
        progress_cb=lambda _, msg: print(f"  {msg}", flush=True),
    )
    if ns_res.get("ok"):
        _print_ns_filter_summary(ns_res, compact=True)
    else:
        print(f"[提示] NeverSink 过滤器同步跳过：{ns_res.get('error')}")
    pres["ns_filter"] = ns_res
    return pres


def interactive_loop(args: argparse.Namespace) -> int:
    cache, backups, reports, cfg = _resolve_sandbox_paths(args)
    paths = dict(cache_root=cache, backup_root=backups, config_path=cfg)
    game = args.game_dir or config.resolve_or_detect_game_dir(cfg, persist=False)
    version = json.loads(config.VERSION_PATH.read_text("utf-8"))["toolbox_version"]
    while True:
        try:
            print(f"\n  POE2 补丁工具箱 v{version}    {game or '未定位游戏目录'}")
            print("  [1] 更新工具箱")
            print("  [2] 一键恢复默认（使用工具箱之前）")
            print("  [3] 一键部署（以下全部）")
            print("  [4] 简体中文汉化+功能补丁")
            print("  [5] 物价补丁+NeverSink过滤器+小结巴音效（默认回车，实时同步最新物价和过滤器）")
            print("  [6] POE Overlay 汉化补丁")
            print("  [0] 退出")
            choice = input("请选择 [5] ").strip().lower() or "5"
            if choice in ("0", "q", "exit"):
                return 0
            if choice == "1":
                code = _update_scripts(args, cfg, cache, backups)
                if code:
                    return code
                continue
            if choice == "6":
                _overlay_menu_loop(args, cfg, backups)
                continue
            if choice not in ("2", "3", "4", "5"):
                print("请选择菜单中的编号。")
                continue

            game = _ensure_valid_game_dir(game, cfg)
            if game is None:
                continue

            if choice == "2":
                ans = input(
                    "确认一键恢复默认（还原游戏原版、移除托管过滤与官方小结巴音效、还原 POE Overlay、卸载狮尾珍珠字体）？[y/N] "
                ).strip().lower()
                if ans in ("y", "yes"):
                    res = restore.restore_all_defaults(
                        game,
                        **paths,
                        filter_dir=args.filter_dir,
                        overlay_dir=args.overlay_dir,
                        progress_cb=lambda msg: print(msg, flush=True),
                    )
                    _print_restore_all_summary(res)
                continue

            if choice == "3":
                safety.assert_processes_exited(game)
                print("\n[步骤 1/3] 安装简体中文汉化 + 功能补丁 + 狮尾珍珠字体…", flush=True)
                _deploy(game, args, paths, reports, lambda _, msg: print(f"  {msg}", flush=True), apply_prices=False)
                print("\n[步骤 2/3] 实时同步物价补丁 + NeverSink 1~6 档过滤器 + 小结巴音效…", flush=True)
                _run_price_and_ns_sync(game, args, paths, interactive_running_fallback=False)
                print("\n[步骤 3/3] 检查并部署 POE Overlay 汉化补丁…", flush=True)
                _run_overlay_auto_deploy(args, config_path=cfg, backup_root=backups)
                print("\n[完成] 一键部署全部完成！")
                continue

            if choice == "4":
                safety.assert_processes_exited(game)
                _deploy(game, args, paths, reports, lambda _, msg: print(msg, flush=True), apply_prices=False)
                continue

            # choice == "5"（默认回车）
            _run_price_and_ns_sync(game, args, paths, interactive_running_fallback=True)
        except (KeyboardInterrupt, EOFError):
            return 0
        except Exception as exc:
            print(f"[操作未完成] {exc}")


# =============================================================================
# NDJSON 协议输出器（M1.6：桌面客户端唯一后端接口）
# =============================================================================
class _StdoutToNdjsonLog(io.TextIOBase):
    """在 --json 模式下将内部模块的意外 print() 转为合法 NDJSON log 事件，避免污染流。"""

    def __init__(self, emitter: "_NdjsonEmitter") -> None:
        self._emitter = emitter
        self._buf = ""

    def write(self, s: str) -> int:
        if not s:
            return 0
        self._buf += s
        while "\n" in self._buf:
            line, self._buf = self._buf.split("\n", 1)
            text = line.strip()
            if text:
                self._emitter.log("info", text)
        return len(s)

    def flush(self) -> None:
        text = self._buf.strip()
        self._buf = ""
        if text:
            self._emitter.log("info", text)


class _NdjsonEmitter:
    """统一输出 NDJSON 事件（progress / log / result / error），每行一个 JSON 对象并立即 flush。"""

    def __init__(self, *, as_json: bool, task: str) -> None:
        self.as_json = as_json
        self.task = task
        self._raw_out = sys.stdout
        self._orig_stdout: Any = None

    def __enter__(self) -> "_NdjsonEmitter":
        if self.as_json:
            self._orig_stdout = sys.stdout
            self._raw_out = self._orig_stdout
            sys.stdout = _StdoutToNdjsonLog(self)  # type: ignore[assignment]
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        if self.as_json and self._orig_stdout is not None:
            try:
                sys.stdout.flush()
            except Exception:
                pass
            sys.stdout = self._orig_stdout
            self._orig_stdout = None

    def _write_event(self, payload: dict[str, Any]) -> None:
        line = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        self._raw_out.write(line + "\n")
        self._raw_out.flush()

    def progress(self, pct: int, msg: str) -> None:
        clamped = max(0, min(100, int(pct)))
        if self.as_json:
            self._write_event({"type": "progress", "task": self.task, "pct": clamped, "msg": msg})

    def log(self, level: str, msg: str) -> None:
        if self.as_json:
            self._write_event({"type": "log", "level": level, "msg": msg})

    def result(self, data: dict[str, Any], *, ok: bool = True) -> int:
        if self.as_json:
            self._write_event({"type": "result", "task": self.task, "ok": bool(ok), "data": data})
        return 0 if ok else 1

    def error(self, code: str, msg: str, *, prefix: str = "错误") -> int:
        if self.as_json:
            self._write_event({"type": "error", "task": self.task, "code": code, "msg": msg})
        else:
            print(f"[{prefix}] {msg}", file=sys.stderr)
        return 1


def _resolve_sandbox_paths(
    args: argparse.Namespace,
) -> tuple[Path, Path, Path, Path]:
    """解析数据/沙箱隔离路径：(cache_root, backup_root, reports_dir, config_path)。

    优先级：显式路径参数 > --data-dir 派生布局 > --cache-root 沙箱隔离 > config 默认数据目录
    （%LOCALAPPDATA%\\POE2-ToolBox）。
    """
    data_dir_arg = getattr(args, "data_dir", None)
    if data_dir_arg is not None:
        layout = config.data_dir_layout(Path(data_dir_arg).resolve())
        cache_root = args.cache_root.resolve() if args.cache_root is not None else layout["cache_root"]
        backup_root = args.backup_root.resolve() if args.backup_root is not None else layout["backup_root"]
        config_path = args.config_path.resolve() if args.config_path is not None else layout["config_path"]
        reports_dir = layout["reports_dir"]
        return cache_root, backup_root, reports_dir, config_path
    cache_root = args.cache_root.resolve() if args.cache_root is not None else config.CACHE_DIR
    if args.backup_root is not None:
        backup_root = args.backup_root.resolve()
    elif args.cache_root is not None:
        backup_root = cache_root / "backups"
    else:
        backup_root = config.BACKUPS_DIR
    reports_dir = (cache_root / "reports") if args.cache_root is not None else config.REPORTS_DIR
    if args.config_path is not None:
        config_path = args.config_path.resolve()
    elif args.cache_root is not None:
        config_path = cache_root / "config.json"
    else:
        config_path = config.CONFIG_PATH
    return cache_root, backup_root, reports_dir, config_path


def _resolve_game_dir_strict(
    game_dir_arg: Path | None,
    *,
    config_path: Path = config.CONFIG_PATH,
    persist: bool = True,
) -> tuple[Path | None, str | None]:
    """严格解析游戏目录：若显式传入无效 --game-dir 则立即报错，绝不静默回退到其他目录。"""
    if game_dir_arg is not None:
        if not config.is_valid_poe2_bundles2_dir(game_dir_arg):
            return None, f"指定的游戏目录无效（未找到 Bundles2\\_.index.bin）：{game_dir_arg}"
        return game_dir_arg.resolve(), None
    detected = config.resolve_or_detect_game_dir(config_path=config_path, persist=persist)
    if not detected:
        return None, "未检测到 POE2 游戏目录，请通过 --game-dir 指定。"
    return detected, None


def _inspect_dict_meta(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {"exists": False, "path": str(path)}
    try:
        # Read only header fields without parsing the entire 11MB file if possible; json.loads is ~0.08s
        data = json.loads(path.read_text(encoding="utf-8"))
        return {
            "exists": True,
            "path": str(path),
            "schema_version": data.get("schema_version"),
            "game_version": data.get("game_version"),
            "buildid": data.get("buildid"),
            "generated_at": data.get("generated_at"),
            "size_bytes": path.stat().st_size,
        }
    except Exception as exc:
        return {"exists": True, "path": str(path), "error": str(exc)}


def run_status(
    *,
    game_dir: Path | None = None,
    filter_dir: Path | None = None,
    cache_root: Path = config.CACHE_DIR,
    backup_root: Path = config.BACKUPS_DIR,
    config_path: Path = config.CONFIG_PATH,
) -> dict[str, Any]:
    """只读采集客户端总览所需的全部状态（补丁是否仍生效/字体版本/物价快照时间/词库/备份）。"""
    cfg = config.load_config(config_path)
    resolved_game: Path | None = None
    game_error: str | None = None
    if game_dir is not None:
        if config.is_valid_poe2_bundles2_dir(game_dir):
            resolved_game = game_dir.resolve()
        else:
            game_error = f"指定的游戏目录无效（未找到 Bundles2\\_.index.bin）：{game_dir}"
    else:
        resolved_game = config.resolve_or_detect_game_dir(config_path=config_path, persist=False)

    game_status: dict[str, Any] = {
        "detected": resolved_game is not None,
        "path": str(resolved_game) if resolved_game else None,
        "error": game_error,
        "version": None,
        "buildid_compatible": False,
        "patch_active": False,
        "needs_reinstall": False,
        "patch_status_reason": "",
        "active_font_variant": "unknown",
        "blocking_processes": [],
        "in_game_price_layer": {},
    }

    if resolved_game is not None:
        try:
            is_exact, ver = _detect_exact_patch_for_routing(resolved_game)
            game_status["version"] = ver.to_dict()
            game_status["buildid_compatible"] = bool(is_exact)
        except Exception as exc:
            game_status["version_error"] = str(exc)

        game_status["blocking_processes"] = safety.find_blocking_processes(resolved_game)

        # Read-only check if the current patch is currently active in Bundles2
        index_bin = resolved_game / "Bundles2" / "_.index.bin"
        probe_paths = [
            "data/balance/languages.dat",
            "data/balance/traditional chinese/mappins.datc64",
            "metadata/ui/uisettings.traditional chinese.xml",
            price_engine.BUNDLE_TC_BASEITEMS,
            price_engine.BUNDLE_TC_WORDS,
            price_engine.BUNDLE_TC_ENDGAMEMAPS,
        ]
        try:
            ext = bundles.extract_files_batch(index_bin, probe_paths, allow_missing=True)
            sarasa_meta: dict[str, Any] = {}
            orig_meta: dict[str, Any] = {}
            try:
                sarasa_meta = config.load_patch_meta("sarasa")
            except Exception:
                sarasa_meta = {}
            try:
                orig_meta = config.load_patch_meta("original")
            except Exception:
                orig_meta = {}
            sarasa_ver = sarasa_meta.get("verify_entries") or {}
            orig_ver = orig_meta.get("verify_entries") or {}

            lang_bytes = ext.get("data/balance/languages.dat")
            mp_bytes = ext.get("data/balance/traditional chinese/mappins.datc64")
            ui_bytes = ext.get("metadata/ui/uisettings.traditional chinese.xml")

            lang_sha = hashlib.sha256(lang_bytes).hexdigest().lower() if lang_bytes else ""
            mp_sha = hashlib.sha256(mp_bytes).hexdigest().lower() if mp_bytes else ""
            ui_sha = hashlib.sha256(ui_bytes).hexdigest().lower() if ui_bytes else ""

            exp_lang_sha = str((sarasa_ver.get("data/balance/languages.dat") or {}).get("sha256") or "").lower()
            exp_mp_sha = str((sarasa_ver.get("data/balance/traditional chinese/mappins.datc64") or {}).get("sha256") or "").lower()
            exp_ui_sarasa = str((sarasa_ver.get("metadata/ui/uisettings.traditional chinese.xml") or {}).get("sha256") or "").lower()
            exp_ui_orig = str((orig_ver.get("metadata/ui/uisettings.traditional chinese.xml") or {}).get("sha256") or "").lower()

            mp_has_reward_marker = False
            if mp_bytes:
                mp_text = mp_bytes.decode("utf-16-le", errors="ignore")
                mp_has_reward_marker = ("巨白鲨" in mp_text) or ("驱灵仪式" in mp_text)

            lang_ok = bool(lang_bytes and len(lang_bytes) == 806 and (not exp_lang_sha or lang_sha == exp_lang_sha))
            mp_current = bool(exp_mp_sha and mp_sha == exp_mp_sha)
            patch_active = bool(lang_ok and mp_has_reward_marker)
            patch_is_current = bool(game_status.get("buildid_compatible") and lang_ok and mp_current)

            font_variant = "unknown"
            if ui_bytes:
                if exp_ui_sarasa and ui_sha == exp_ui_sarasa:
                    font_variant = "sarasa"
                elif exp_ui_orig and ui_sha == exp_ui_orig:
                    font_variant = "original"
                else:
                    ui_txt = ui_bytes.decode("utf-16-le", errors="ignore")
                    has_new_font = "Shiwei Pearl SC" in ui_txt
                    has_sarasa_font = "Sarasa" in ui_txt
                    if has_new_font or has_sarasa_font or "FZFWZhuZiAOldMincho" in ui_txt:
                        font_variant = "sarasa" if (has_new_font or has_sarasa_font) else "original"

            game_status["patch_active"] = patch_active
            game_status["patch_is_current"] = patch_is_current
            game_status["needs_reinstall"] = not patch_is_current
            game_status["active_font_variant"] = font_variant
            game_status["patch_checks"] = {
                "languages_806b": lang_ok,
                "mappins_rewards": mp_has_reward_marker,
                "mappins_current": mp_current,
                "tiny_bundle_present": (resolved_game / "Bundles2" / "Tiny.V0.1.bundle.bin").is_file(),
            }
            patch_label = str(sarasa_meta.get("game_version") or "最新").strip()
            if patch_is_current:
                game_status["patch_status_reason"] = f"安全融合补丁生效中（适配 {patch_label}）"
            elif patch_active:
                game_status["patch_status_reason"] = f"检测到旧版工具箱补丁，建议一键升级至最新安全融合补丁（{patch_label}）"
            else:
                game_status["patch_status_reason"] = "未检测到工具箱汉化补丁（可能是首次安装，或已被 Steam 更新/验证文件覆盖，需要重新安装）"

            in_game_price: dict[str, Any] = {}
            if price_engine.BUNDLE_TC_BASEITEMS in ext:
                in_game_price["currency"] = price_engine.inspect_baseitems_price_state(
                    ext[price_engine.BUNDLE_TC_BASEITEMS]
                )
            if price_engine.BUNDLE_TC_WORDS in ext:
                in_game_price["uniques"] = price_engine.inspect_words_price_state(
                    ext[price_engine.BUNDLE_TC_WORDS]
                )
            if price_engine.BUNDLE_TC_ENDGAMEMAPS in ext:
                in_game_price["island_rumours"] = price_engine.inspect_endgamemaps_rumour_state(
                    ext[price_engine.BUNDLE_TC_ENDGAMEMAPS]
                )
            game_status["in_game_price_layer"] = in_game_price
        except Exception as exc:
            game_status["patch_probe_error"] = str(exc)

    price_status = price_engine.get_price_layer_status(cache_root=cache_root)
    backups_list = backup.list_backups(backup_root=backup_root)
    local_ver = updater.load_local_version()
    dict_main = _inspect_dict_meta(config.ASSETS_I18N_DIR / "poe2_trilingual_dict.json")
    dict_ext = _inspect_dict_meta(config.TOOLBOX_ROOT / "extension" / "dist" / "data" / "poe2_trilingual_dict.json")
    dict_ext_runtime = _inspect_dict_meta(config.TOOLBOX_ROOT / "extension" / "dist" / "data" / "poe2_runtime_i18n.json")
    rb_info = updater.get_self_update_rollback_info(cache_root=cache_root, backup_root=backup_root)
    pending_host = updater.get_pending_host_update_info(cache_root=cache_root)
    try:
        min_listing_cnt = max(1, int(cfg.get("unique_min_listing_count", 3)))
    except (TypeError, ValueError):
        min_listing_cnt = 3

    return {
        "ok": game_error is None,
        "toolbox": {
            "version": local_ver.get("toolbox_version"),
            "release_date": local_ver.get("release_date"),
        },
        "update_state": {
            "version": local_ver.get("toolbox_version"),
            "game_version": local_ver.get("game_version"),
            "github_repo": local_ver.get("github_repo"),
            "github_branch": local_ver.get("github_branch"),
            "install_dir_writable": updater.is_install_dir_writable(config.TOOLBOX_ROOT),
            "rollback_available": rb_info is not None,
            "rollback_from_version": (rb_info or {}).get("from_version"),
            "rollback_created_at": (rb_info or {}).get("created_at"),
            "pending_host_update": pending_host,
        },
        "game": game_status,
        "system_font": _system_font_summary(fonts.check_system_sarasa_status(assets_fonts_dir=config.ASSETS_FONTS_DIR)),
        "price_layer": price_status,
        "backups_count": len(backups_list),
        "dictionary": {
            "assets": dict_main,
            "extension": dict_ext,
            "extension_runtime": dict_ext_runtime,
        },
        "config": {
            "font_variant": cfg.get("font_variant", "sarasa"),
            "price_patch_currency": bool(cfg.get("price_patch_currency", True)),
            "price_patch_uniques": bool(cfg.get("price_patch_uniques", True)),
            "price_patch_tablets": bool(cfg.get("price_patch_tablets", True)),
            "price_patch_island_rumours": bool(cfg.get("price_patch_island_rumours", True)),
            "unique_min_listing_count": min_listing_cnt,
            "unique_low_confidence_mode": str(cfg.get("unique_low_confidence_mode", "tilde")),
            "price_unit_style": str(cfg.get("price_unit_style", "abbr")),
            "extension_sites": str(cfg.get("extension_sites", "trade2,poe_ninja,pobbin,poe2scout")),
            "proxy_mode": str(cfg.get("proxy_mode", "system")),
            "custom_proxy": str(cfg.get("custom_proxy", "")),
            "clipboard_sample_capture": bool(cfg.get("clipboard_sample_capture", False)),
        },
    }


NET_DIAG_TARGETS: tuple[tuple[str, str], ...] = (
    ("pathofexile.com", "https://www.pathofexile.com/api/trade2/data/stats"),
    ("poe.ninja", "https://poe.ninja/poe2/api/data/index-state"),
    ("poe2scout.com", "https://poe2scout.com/api/leagues"),
    ("poe2db.tw", "https://poe2db.tw/cn/"),
    ("github.com", "https://api.github.com/repos/yehshune/PoeXD-Extension"),
)


def _probe_one_endpoint(
    host: str,
    url: str,
    *,
    proxy_mode: str,
    proxy_url: str,
    timeout: float = 10.0,
) -> dict[str, Any]:
    t0 = time.perf_counter()
    # SOCKS5 proxies are handled via Windows built-in curl.exe since urllib only supports HTTP(S) proxies
    if proxy_mode == "custom" and proxy_url.lower().startswith("socks"):
        try:
            proc = subprocess.run(
                [
                    "curl.exe",
                    "-sS",
                    "-o",
                    os.devnull,
                    "-w",
                    "%{http_code}",
                    "--max-time",
                    str(int(timeout)),
                    "--proxy",
                    proxy_url,
                    "-A",
                    "POE2-AllInOne-Helper/2.0",
                    url,
                ],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=timeout + 3,
            )
            ms = int((time.perf_counter() - t0) * 1000)
            code = int(proc.stdout.strip()) if proc.stdout.strip().isdigit() else 0
            ok = proc.returncode == 0 and 200 <= code < 400
            return {
                "host": host,
                "url": url,
                "ok": ok,
                "status_code": code,
                "latency_ms": ms,
                "error": "" if ok else (proc.stderr.strip() or f"HTTP {code}"),
            }
        except Exception as exc:
            ms = int((time.perf_counter() - t0) * 1000)
            return {"host": host, "url": url, "ok": False, "status_code": 0, "latency_ms": ms, "error": str(exc)}

    handlers: list[Any] = []
    if proxy_mode == "direct":
        handlers.append(urllib.request.ProxyHandler({}))
    elif proxy_mode == "custom" and proxy_url:
        handlers.append(urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url}))
    opener = urllib.request.build_opener(*handlers)
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "POE2-AllInOne-Helper/2.0",
            "Accept": "application/json,text/html,*/*;q=0.8",
        },
        method="GET",
    )
    try:
        with opener.open(req, timeout=timeout) as resp:
            resp.read(256)
            code = int(getattr(resp, "status", 200) or 200)
            ms = int((time.perf_counter() - t0) * 1000)
            return {
                "host": host,
                "url": url,
                "ok": 200 <= code < 400,
                "status_code": code,
                "latency_ms": ms,
                "error": "",
            }
    except urllib.error.HTTPError as exc:
        ms = int((time.perf_counter() - t0) * 1000)
        # 403/429 still proves TCP+TLS reachability; report status_code accurately
        return {
            "host": host,
            "url": url,
            "ok": False,
            "status_code": int(exc.code),
            "latency_ms": ms,
            "error": f"HTTP {exc.code}: {exc.reason}",
        }
    except Exception as exc:
        ms = int((time.perf_counter() - t0) * 1000)
        return {
            "host": host,
            "url": url,
            "ok": False,
            "status_code": 0,
            "latency_ms": ms,
            "error": str(exc),
        }


def run_net_diag(
    *,
    proxy: str | None = None,
    no_proxy: bool = False,
    config_path: Path = config.CONFIG_PATH,
    timeout: float = 10.0,
) -> dict[str, Any]:
    """并发测速诊断 5 个核心国际服/行情/扩展端点，严格遵循统一代理配置。"""
    cfg = config.load_config(config_path)
    mode = str(cfg.get("proxy_mode") or "system").strip().lower()
    proxy_url = str(cfg.get("custom_proxy") or "").strip()
    if no_proxy:
        mode = "direct"
        proxy_url = ""
    elif proxy and proxy.strip():
        mode = "custom"
        proxy_url = proxy.strip()

    results_by_host: dict[str, dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=len(NET_DIAG_TARGETS)) as pool:
        futs = {
            pool.submit(_probe_one_endpoint, host, url, proxy_mode=mode, proxy_url=proxy_url, timeout=timeout): host
            for host, url in NET_DIAG_TARGETS
        }
        for fut in as_completed(futs):
            item = fut.result()
            results_by_host[item["host"]] = item

    ordered = [results_by_host[h] for h, _ in NET_DIAG_TARGETS]
    ok_count = sum(1 for r in ordered if r["ok"])
    return {
        "proxy_mode": mode,
        "proxy_url": proxy_url if mode == "custom" else "",
        "reachable_count": ok_count,
        "total_count": len(ordered),
        "all_ok": ok_count == len(ordered),
        "targets": ordered,
    }


def _resolve_backup_target(backup_id: str, backup_root: Path) -> Path:
    bkps = backup.list_backups(backup_root=backup_root)
    if not bkps:
        raise FileNotFoundError(f"备份目录 {backup_root} 中暂无任何可用备份。")
    raw = str(backup_id or "").strip()
    if raw.lower() == "baseline":
        for b in bkps:
            if b.get("protected"):
                return Path(b["backup_dir"])
        return Path(bkps[-1]["backup_dir"])
    if raw.isdigit():
        idx = int(raw)
        if 1 <= idx <= len(bkps):
            return Path(bkps[idx - 1]["backup_dir"])
    for b in bkps:
        if b.get("folder_name") == raw:
            return Path(b["backup_dir"])
    if "/" not in raw and "\\" not in raw and ":" not in raw and "\x00" not in raw and raw not in (".", ".."):
        cand = (backup_root / raw).resolve()
        if cand.parent == backup_root.resolve() and cand.is_dir():
            return cand
    raise FileNotFoundError(f"未找到指定备份：{raw}（请先执行 --backup-list 查看可用备份名称或编号）")


def _print_status_human(st: dict[str, Any]) -> None:
    print()
    print(_hr("="))
    print("【POE2 补丁工具箱当前状态】")
    g = st.get("game") or {}
    print(f"  游戏目录      ：{g.get('path') or '未检测到'}")
    if g.get("error"):
        print(f"  目录错误      ：{g['error']}")
    else:
        ver = g.get("version") or {}
        print(f"  版本与兼容    ：{ver.get('version_tag', '未知')} | 1.0.1精确锁={'通过' if g.get('buildid_compatible') else '跨版本'}")
        print(f"  补丁状态      ：{'已生效' if g.get('patch_active') else '未生效/需重装'}（{g.get('patch_status_reason', '')}）")
        print(f"  激活字体      ：{g.get('active_font_variant', 'unknown')}")
    pl = st.get("price_layer") or {}
    if pl.get("has_snapshot"):
        stale = " [已过期>24h]" if pl.get("is_stale_24h") else ""
        print(f"  物价快照      ：{pl.get('updated_at')} ({pl.get('league')}){stale}")
    else:
        print("  物价快照      ：尚未生成或已清除")
    sys_font_status = fonts.check_system_sarasa_status(assets_fonts_dir=config.ASSETS_FONTS_DIR)
    print(f"  系统字体状态  ：{'正常' if sys_font_status.get('installed') else '需修复'}"
          + ("（版本不匹配，请点「修复系统字体」）" if sys_font_status.get("bundle_match") is False else ""))
    print(f"  可用备份数    ：{st.get('backups_count', 0)}")
    print(_hr("="))


def _print_net_diag_human(diag: dict[str, Any]) -> None:
    print()
    print(_hr("="))
    print(f"【网络连通性诊断】代理模式={diag['proxy_mode']}" + (f" ({diag['proxy_url']})" if diag.get("proxy_url") else ""))
    for t in diag["targets"]:
        mark = "OK  " if t["ok"] else "FAIL"
        detail = f"HTTP {t['status_code']}" if t["status_code"] else t["error"]
        print(f"  [{mark}] {t['host']:18s} | {t['latency_ms']:4d} ms | {detail}")
    print(_hr("="))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="POE2 补丁工具箱")
    parser.add_argument("--game-dir", type=Path, default=None, help="指定游戏目录（覆盖 config.json）")
    parser.add_argument("--filter-dir", type=Path, help=argparse.SUPPRESS)
    parser.add_argument("--data-dir", type=Path, default=None, help="指定用户数据目录（安装版默认 %%LOCALAPPDATA%%\\POE2-ToolBox；沙箱测试请指向仓库内临时目录）")
    parser.add_argument("--cache-root", type=Path, default=None, help="指定缓存目录（沙箱测试隔离用，默认 <数据目录>/cache）")
    parser.add_argument("--backup-root", type=Path, default=None, help="指定备份目录（默认 <数据目录>/backups，传入 --cache-root 时默认隔离在 cache_root/backups）")
    parser.add_argument("--config-path", type=Path, default=None, help="指定配置文件路径（沙箱测试隔离用，默认 <数据目录>/config.json）")

    # 核心子命令（M1.6 定稿）
    parser.add_argument("--status", action="store_true", help="非交互查询补丁/版本/物价快照综合状态")
    parser.add_argument("--apply-patch", action="store_true", help="非交互安装或修复安全融合补丁（自动分流精确底板覆写 / 跨版本增量）")
    parser.add_argument("--font", choices=("sarasa", "original"), default=None, help="配合 --apply-patch 选择字体版本（sarasa=狮尾珍珠完全体（Shiwei Pearl SC） / original=原版字体）")
    parser.add_argument("--no-prices", action="store_true", help="配合 --apply-patch 仅安装汉化补丁，不叠加实时物价层")
    parser.add_argument("--no-system-font", action="store_true", help="配合 --apply-patch 禁用写入用户级系统字体目录（沙箱测试/只读环境显式开关）")
    parser.add_argument("--repair-system-font", action="store_true", help="非交互修复/更新用户级系统狮尾珍珠字体（自动处理 WinError 5 占用改名回退）")
    parser.add_argument("--sandbox-output", action="store_true", help="配合 --export-dict 显式启用沙箱输出隔离（不写 assets/i18n 与扩展目录）")
    parser.add_argument("--daily-sync", action="store_true", help="非交互同步物价与 NeverSink 小结巴过滤器")
    parser.add_argument("--price-only", action="store_true", help="非交互同步物价并联动更新 NeverSink 小结巴过滤器")
    parser.add_argument("--clean-price", "--clear-prices", dest="clean_price", action="store_true", help="非交互无损清除物价标记")
    parser.add_argument("--restore-defaults", action="store_true", help="非交互一键恢复默认（还原游戏原版/托管过滤与音效/POE Overlay/狮尾珍珠字体）")
    parser.add_argument("--export-dict", action="store_true", help="非交互导出简/繁/英三语词典并校验 Schema 与 stats 对齐率")
    parser.add_argument("--sync-extension", action="store_true", help="配合 --export-dict 将三语词典同步写入 extension/dist/data/")
    parser.add_argument("--backup-list", action="store_true", help="非交互列出所有版本化备份（含永久保护基线标记）")
    parser.add_argument("--restore", type=str, default=None, metavar="ID", help="非交互恢复指定备份（支持目录名、1起编号或 baseline）")
    parser.add_argument("--net-diag", action="store_true", help="非交互并发测速诊断官网/poe.ninja/poe2scout/poe2db/github 连通性")
    parser.add_argument("--get-config", action="store_true", help="非交互输出当前合并默认项后的配置 JSON")
    parser.add_argument("--set-config", type=str, default=None, metavar="JSON", help="非交互合并更新 config.json 中的指定键值")

    # POE Overlay II 汉化补丁子命令
    parser.add_argument("--overlay-dir", type=Path, default=None, help="指定 PoE Overlay II Standalone 安装目录")
    parser.add_argument("--overlay-status", action="store_true", help="非交互查询 PoE Overlay II 汉化补丁状态")
    parser.add_argument("--overlay-patch", action="store_true", help="非交互安装或更新 PoE Overlay II 汉化补丁")
    parser.add_argument("--overlay-restore", action="store_true", help="非交互还原 PoE Overlay II 原版")
    parser.add_argument("--overlay-no-cdn", action="store_true", help="配合 --overlay-patch 仅使用离线精简词典，不拉取在线 CDN 增量")
    parser.add_argument("--overlay-restart", action="store_true", help="配合 --overlay-patch / --overlay-restore 自动关闭并重启运行中的 PoE Overlay II")

    # NeverSink 官方 + 纯正小结巴语音过滤器子命令（1~6 档）
    parser.add_argument("--sync-ns-filter", action="store_true", help="非交互从 NeverSink 官方 GitHub 拉取 1~6 档并注入纯正小结巴高燃语音")
    parser.add_argument("--ns-filter-offline", action="store_true", help="配合 --sync-ns-filter 跳过联网拉取，仅使用本地缓存或内置 6 档基准生成")

    # 原有子命令完整保留
    parser.add_argument("--self-check", action="store_true", help="非交互执行环境与资产自检并退出")
    parser.add_argument("--audit", action="store_true", help="非交互执行只读大更新审计并退出")
    parser.add_argument("--check-update", action="store_true", help="非交互从 GitHub 检查最新版本并退出")
    parser.add_argument("--update", action="store_true", help="非交互一键从 GitHub 更新源码、规则库与新版 Release 底板")
    parser.add_argument("--force", action="store_true", help="配合 --update 强制重下源码，或配合 --restore 允许跨版本强制还原")
    parser.add_argument("--code-only", action="store_true", help="配合 --update 仅更新主分支源码、规则，跳过 Release 底板 .bin 同步")
    parser.add_argument("--allow-mirror-code", action="store_true", help="配合 --update 允许在 GitHub 直连失败时通过第三方镜像下载可执行源码包")
    parser.add_argument("--defer-host-binaries", action="store_true", help="配合 --update/--rollback-update 将运行中宿主 .exe/DLL 暂存待重启替换")
    parser.add_argument("--rollback-update", action="store_true", help="非交互回滚上一次工具箱自更新")
    parser.add_argument("--apply-staged-host-update", type=Path, default=None, metavar="MANIFEST", help="等待主进程退出并原子替换暂存的桌面宿主二进制")
    parser.add_argument("--wait-pid", type=int, default=0, help="配合 --apply-staged-host-update 等待退出的主进程 PID")
    parser.add_argument("--relaunch", action="store_true", help="配合 --apply-staged-host-update 在替换完成后重新拉起客户端")
    parser.add_argument("--export-release-dir", type=Path, default=None, help="作者发布辅助：导出并校验 GitHub Release 附件到指定目录")
    parser.add_argument("--repo", type=str, default=None, help="临时覆盖 GitHub 仓库 (owner/repo)")
    parser.add_argument("--branch", type=str, default=None, help="临时覆盖 GitHub 分支名")
    parser.add_argument("--mirror", type=str, default=None, help="临时覆盖线路模式 (auto / direct / 自定义镜像前缀)")
    parser.add_argument("--proxy", type=str, default=None, help="临时覆盖 HTTP(S)/SOCKS5 代理地址")
    parser.add_argument("--no-proxy", action="store_true", help="强制直连（忽略系统代理与自定义代理）")
    parser.add_argument("--json", action="store_true", help="以 NDJSON 事件流格式输出结果（桌面客户端标准协议）")
    args = parser.parse_args(argv)

    cache_root, backup_root, reports_dir, config_path = _resolve_sandbox_paths(args)

    # ---- 1. --status ----
    if args.status:
        with _NdjsonEmitter(as_json=args.json, task="status") as em:
            try:
                em.progress(10, "正在探测游戏目录、补丁状态...")
                st = run_status(
                    game_dir=args.game_dir,
                    cache_root=cache_root,
                    backup_root=backup_root,
                    config_path=config_path,
                )
                em.progress(100, "状态探测完成")
                if not args.json:
                    _print_status_human(st)
                    return 0 if st["ok"] else 1
                if not st["ok"]:
                    return em.error("INVALID_GAME_DIR", str(st["game"].get("error") or "状态探测异常"))
                return em.result(st, ok=True)
            except Exception as exc:
                return em.error("STATUS_FAILED", str(exc), prefix="状态探测失败")

    # ---- 2. --self-check ----
    if args.self_check:
        with _NdjsonEmitter(as_json=args.json, task="self_check") as em:
            try:
                em.progress(15, "正在检查便携运行时、补丁底板、规则库、字体...")
                res = run_self_check(
                    game_dir=args.game_dir,
                    cache_root=cache_root,
                    config_path=config_path,
                    auto_fix_system_font=False,
                )
                em.progress(100, "环境自检完成")
                if not args.json:
                    _print_self_check(res)
                    return 0 if res["ok"] else 1
                if not res["ok"]:
                    err_msg = str((res.get("game") or {}).get("error") or "环境或资产自检未通过")
                    return em.result(res, ok=False) if not (res.get("game") or {}).get("error") else em.error("SELF_CHECK_FAILED", err_msg)
                return em.result(res, ok=True)
            except Exception as exc:
                return em.error("SELF_CHECK_FAILED", str(exc), prefix="环境自检失败")

    # ---- 2.5 --repair-system-font ----
    if args.repair_system_font:
        with _NdjsonEmitter(as_json=args.json, task="repair_system_font") as em:
            try:
                em.progress(20, "正在校验内置字体并修复用户级系统字体...")
                res = fonts.install_system_sarasa_silent(
                    assets_fonts_dir=config.ASSETS_FONTS_DIR,
                    allow_fontcache_restart=True,
                )
                em.progress(100, "系统字体修复完成")
                if not args.json:
                    if res.get("action") == "already_installed":
                        print("[完成] 系统字体已是最新，无需修复。")
                    else:
                        print(
                            f"[完成] 系统字体已更新：{', '.join(res.get('copied_files') or [])}"
                            + ("（已通过改名回退覆盖被占用字体）" if res.get("rename_fallback_used") else "")
                        )
                    return 0
                return em.result(res, ok=True)
            except PermissionError as exc:
                msg = str(exc) or fonts.FONT_INSTALL_BUSY_HINT
                return em.error("REPAIR_SYSTEM_FONT_FAILED", msg, prefix="修复系统字体失败")
            except Exception as exc:
                return em.error("REPAIR_SYSTEM_FONT_FAILED", str(exc), prefix="修复系统字体失败")

    # ---- 3. --apply-patch ----
    if args.apply_patch:
        with _NdjsonEmitter(as_json=args.json, task="apply_patch") as em:
            try:
                gdir, gerr = _resolve_game_dir_strict(args.game_dir, config_path=config_path)
                if not gdir:
                    return em.error("INVALID_GAME_DIR", gerr or "游戏目录无效", prefix="补丁安装失败")
                paths = dict(backup_root=backup_root, cache_root=cache_root, config_path=config_path)
                progress_cb = em.progress if args.json else (lambda _, msg: print(msg, flush=True))
                out_payload = _deploy(gdir, args, paths, reports_dir, progress_cb)
                if not args.json:
                    return 0
                return em.result(out_payload, ok=True)
            except Exception as exc:
                return em.error("APPLY_PATCH_FAILED", str(exc), prefix="补丁安装失败")

    if args.price_only or args.daily_sync:
        with _NdjsonEmitter(as_json=args.json, task="daily_sync" if args.daily_sync else "price_only") as em:
            try:
                gdir, gerr = _resolve_game_dir_strict(args.game_dir, config_path=config_path)
                if not gdir:
                    return em.error("INVALID_GAME_DIR", gerr or "游戏目录无效", prefix="每日同步失败")
                em.progress(20, "正在获取赛季物价…")
                pres = price_cli.sync(gdir, args, dict(backup_root=backup_root, cache_root=cache_root,
                                                       config_path=config_path))
                em.progress(80, "正在同步 NeverSink 1~6 档过滤器与小结巴音效…")
                ns_res = _run_ns_filter_linked_silent(
                    args,
                    cache_root=cache_root,
                    config_path=config_path,
                    offline=bool(args.ns_filter_offline),
                )
                pres["ns_filter"] = ns_res
                em.progress(100, "实时物价与 NeverSink 小结巴过滤器同步完成")
                if not args.json:
                    pinfo = pres.get("price") or {}
                    print(f"[完成] 实时物价更新成功：赛季={pinfo.get('league')}，通货={pinfo.get('matched_items', 0)}")
                    if ns_res.get("ok"):
                        _print_ns_filter_summary(ns_res, compact=True)
                    else:
                        print(f"[提示] NeverSink 过滤器同步跳过：{ns_res.get('error')}")
                    return 0
                return em.result(pres, ok=True)
            except Exception as exc:
                return em.error("PRICE_UPDATE_FAILED", str(exc), prefix="物价更新失败")

    # ---- 5.5 --sync-ns-filter ----
    if args.sync_ns_filter:
        with _NdjsonEmitter(as_json=args.json, task="sync_ns_filter") as em:
            try:
                progress_cb = em.progress if args.json else (lambda _, msg: print(f"  {msg}", flush=True))
                res = ns_filter_engine.sync_ns_filters(
                    filter_dir=args.filter_dir,
                    cache_root=cache_root,
                    config_path=config_path,
                    offline=bool(args.ns_filter_offline),
                    proxy=args.proxy,
                    no_proxy=args.no_proxy,
                    mirror=args.mirror,
                    progress_cb=progress_cb,
                )
                em.progress(100, "NeverSink 1~6 档与小结巴音效同步完成")
                if not args.json:
                    _print_ns_filter_summary(res, compact=False)
                    return 0
                return em.result(res, ok=True)
            except Exception as exc:
                return em.error("NS_FILTER_SYNC_FAILED", str(exc), prefix="NeverSink 小结巴过滤同步失败")

    # ---- 5.8 --restore-defaults ----
    if args.restore_defaults:
        with _NdjsonEmitter(as_json=args.json, task="restore_defaults") as em:
            try:
                gdir, gerr = _resolve_game_dir_strict(args.game_dir, config_path=config_path, persist=False)
                if args.game_dir is not None and not gdir:
                    return em.error("INVALID_GAME_DIR", gerr or "游戏目录无效", prefix="恢复默认失败")
                res = restore.restore_all_defaults(
                    gdir,
                    backup_root=backup_root,
                    cache_root=cache_root,
                    config_path=config_path,
                    filter_dir=args.filter_dir,
                    overlay_dir=args.overlay_dir,
                    progress_cb=None if args.json else (lambda msg: print(msg, flush=True)),
                )
                em.progress(100, "一键恢复默认完成")
                if not args.json:
                    _print_restore_all_summary(res)
                    return 0
                return em.result(res, ok=True)
            except Exception as exc:
                return em.error("RESTORE_DEFAULTS_FAILED", str(exc), prefix="恢复默认失败")

    # ---- 6. --clean-price ----
    if args.clean_price:
        with _NdjsonEmitter(as_json=args.json, task="clean_price") as em:
            try:
                gdir, gerr = _resolve_game_dir_strict(args.game_dir, config_path=config_path)
                if not gdir:
                    return em.error("INVALID_GAME_DIR", gerr or "游戏目录无效", prefix="清除物价层失败")
                em.progress(25, "正在无损清除物价标记...")
                res = price_engine.clear_price_layer_only(
                    gdir, prices_only=True,
                    backup_root=backup_root,
                    cache_root=cache_root,
                )
                em.progress(100, "物价层清除完成")
                if not args.json:
                    print(f"[完成] 清除物价层状态：{res.get('status')}")
                    return 0
                return em.result(res, ok=True)
            except Exception as exc:
                return em.error("CLEAN_PRICE_FAILED", str(exc), prefix="清除物价层失败")

    # ---- 7. --export-dict ----
    if args.export_dict:
        with _NdjsonEmitter(as_json=args.json, task="export_dict") as em:
            try:
                em.progress(15, "正在从融合补丁与原版基线导出简/繁/英三语词典...")
                is_sandbox_dict = bool(args.sandbox_output or args.cache_root is not None)
                fallback_reason: str | None = None
                if is_sandbox_dict:
                    out_dir = cache_root / "i18n"
                    ext_out = cache_root / "extension_data" / "poe2_trilingual_dict.json"
                elif updater.is_install_dir_writable(config.TOOLBOX_ROOT):
                    out_dir = config.ASSETS_I18N_DIR
                    ext_out = config.TOOLBOX_ROOT / "extension" / "dist" / "data" / "poe2_trilingual_dict.json"
                else:
                    # 安装目录只读：明确回退到可写缓存目录并标注 fallback_reason，不伪装已同步到扩展
                    fallback_reason = "install_dir_readonly"
                    out_dir = cache_root / "i18n"
                    ext_out = cache_root / "extension_data" / "poe2_trilingual_dict.json"
                out_path = out_dir / "poe2_trilingual_dict.json"
                schema_path = out_dir / "poe2_trilingual_dict.schema.json"
                match_path = reports_dir / "dict_stat_match.json"
                res = dict_exporter.export_trilingual_dictionary(
                    game_dir=args.game_dir,
                    output_path=out_path,
                    schema_output_path=schema_path,
                    match_report_path=match_path,
                    sync_extension=bool(args.sync_extension),
                    extension_output_path=ext_out,
                    config_path=config_path,
                    proxy=args.proxy,
                    no_proxy=args.no_proxy,
                )
                res["sandbox_output"] = is_sandbox_dict
                res["fallback_reason"] = fallback_reason
                if fallback_reason:
                    res["fallback_hint"] = (
                        f"安装目录只读（{updater.INSTALL_DIR_READONLY_HINT}）；词典已回退输出到 {res.get('output_path')}，"
                        "未同步到扩展目录 extension\\dist\\data，请手动复制或使用可写安装目录。"
                    )
                em.progress(100, "三语词典导出与 Schema 校验完成")
                if not args.json:
                    print(
                        f"[完成] 三语词典已导出至 {res['output_path']} | "
                        f"stats 对齐率={float(res.get('stat_match_rate_pct', 0.0)):.2f}%"
                    )
                    if fallback_reason:
                        print(f"[提示] {res['fallback_hint']}")
                    return 0
                return em.result(res, ok=True)
            except Exception as exc:
                return em.error("EXPORT_DICT_FAILED", str(exc), prefix="三语词典导出失败")

    # ---- 11. --backup-list ----
    if args.backup_list:
        with _NdjsonEmitter(as_json=args.json, task="backup_list") as em:
            try:
                em.progress(30, "正在扫描版本化备份目录...")
                bkps = backup.list_backups(backup_root=backup_root)
                em.progress(100, f"共找到 {len(bkps)} 个备份")
                payload = {"backup_root": str(backup_root), "count": len(bkps), "backups": bkps}
                if not args.json:
                    if not bkps:
                        print(f"备份目录 {backup_root} 暂无备份。")
                    else:
                        for idx, b in enumerate(bkps, 1):
                            prot = " [永久保护]" if b.get("protected") else ""
                            print(f"  [{idx}] {b['folder_name']}{prot} | {b.get('created_at')} | {b.get('operation')}")
                    return 0
                return em.result(payload, ok=True)
            except Exception as exc:
                return em.error("BACKUP_LIST_FAILED", str(exc), prefix="获取备份列表失败")

    # ---- 12. --restore <id> ----
    if args.restore is not None:
        with _NdjsonEmitter(as_json=args.json, task="restore") as em:
            try:
                gdir, gerr = _resolve_game_dir_strict(args.game_dir, config_path=config_path)
                if not gdir:
                    return em.error("INVALID_GAME_DIR", gerr or "游戏目录无效", prefix="备份恢复失败")
                target_bkp = _resolve_backup_target(args.restore, backup_root)
                em.progress(30, f"正在恢复备份 {target_bkp.name} 并执行 SHA256 校验...")
                res = backup.restore_backup(
                    target_bkp,
                    gdir,
                    allow_version_mismatch=bool(args.force),
                )
                em.progress(100, "备份恢复与 SHA256 校验完成")
                if not args.json:
                    print(f"[完成] 已恢复备份 {res['folder_name']}（校验 {len(res['verified_files'])} 个文件）")
                    return 0
                return em.result(res, ok=True)
            except Exception as exc:
                return em.error("RESTORE_FAILED", str(exc), prefix="备份恢复失败")

    # ---- 13. --net-diag ----
    if args.net_diag:
        with _NdjsonEmitter(as_json=args.json, task="net_diag") as em:
            try:
                em.progress(15, "正在并发测试 5 个核心服务端点连通性与延迟...")
                diag = run_net_diag(
                    proxy=args.proxy,
                    no_proxy=args.no_proxy,
                    config_path=config_path,
                )
                em.progress(100, f"网络诊断完成（可达 {diag['reachable_count']}/{diag['total_count']}）")
                if not args.json:
                    _print_net_diag_human(diag)
                    return 0
                return em.result(diag, ok=True)
            except Exception as exc:
                return em.error("NET_DIAG_FAILED", str(exc), prefix="网络诊断失败")

    # ---- 14. --get-config / --set-config ----
    if args.get_config:
        with _NdjsonEmitter(as_json=args.json, task="get_config") as em:
            try:
                cfg = config.load_config(config_path)
                if not args.json:
                    print(json.dumps(cfg, ensure_ascii=False, indent=2))
                    return 0
                return em.result({"config_path": str(config_path), "config": cfg}, ok=True)
            except Exception as exc:
                return em.error("GET_CONFIG_FAILED", str(exc), prefix="读取配置失败")

    if args.set_config is not None:
        with _NdjsonEmitter(as_json=args.json, task="set_config") as em:
            try:
                patch = json.loads(args.set_config)
                if not isinstance(patch, dict):
                    raise ValueError("--set-config 参数必须是 JSON 对象")
                patch = {k: v for k, v in patch.items() if k != "filter_sound_volume_scale"}
                if "unique_min_listing_count" in patch:
                    try:
                        patch["unique_min_listing_count"] = max(1, int(patch["unique_min_listing_count"]))
                    except (TypeError, ValueError) as exc:
                        raise ValueError("unique_min_listing_count 必须是正整数") from exc
                saved = config.update_config(patch, config_path=config_path)
                if not args.json:
                    print(json.dumps(saved, ensure_ascii=False, indent=2))
                    return 0
                return em.result({"config_path": str(config_path), "config": saved}, ok=True)
            except Exception as exc:
                return em.error("SET_CONFIG_FAILED", str(exc), prefix="保存配置失败")

    # ---- 14.5 --overlay-status / --overlay-patch / --overlay-restore ----
    if args.overlay_status:
        with _NdjsonEmitter(as_json=args.json, task="overlay_status") as em:
            try:
                st = overlay_patch.inspect_overlay_status(
                    overlay_dir=args.overlay_dir,
                    backup_root=backup_root,
                    config_path=config_path,
                )
                if not args.json:
                    _print_overlay_status_human(st)
                    return 0 if st.get("detected") else 1
                return em.result(st, ok=bool(st.get("detected")))
            except Exception as exc:
                return em.error("OVERLAY_STATUS_FAILED", str(exc), prefix="Overlay 状态探测失败")

    if args.overlay_patch:
        with _NdjsonEmitter(as_json=args.json, task="overlay_patch") as em:
            try:
                target = overlay_patch.detect_overlay_dir(
                    config_path=config_path,
                    override=args.overlay_dir,
                )
                if target is None:
                    return em.error(
                        "OVERLAY_DIR_NOT_FOUND",
                        "未检测到 PoE Overlay II Standalone 安装目录，请通过 --overlay-dir 指定。",
                        prefix="Overlay 补丁安装失败",
                    )
                restarted = False
                if args.overlay_restart and overlay_patch.find_overlay_processes():
                    em.progress(15, "正在关闭运行中的 PoE Overlay II…")
                    stop_res = overlay_patch.stop_overlay_processes()
                    restarted = bool(stop_res.get("stopped"))
                em.progress(45, "正在写入精简中文词典与代理汉化模块…")
                res = overlay_patch.install_overlay_patch(
                    target,
                    backup_root=backup_root,
                    config_path=config_path,
                    fetch_cdn=not args.overlay_no_cdn,
                    proxy=args.proxy,
                    no_proxy=args.no_proxy,
                )
                if restarted:
                    em.progress(90, "正在重新启动 PoE Overlay II…")
                    overlay_patch.start_overlay_process(target)
                res["restarted"] = restarted
                em.progress(100, "POE Overlay 汉化补丁安装完成")
                if not args.json:
                    c = res.get("dict_counts") or {}
                    cdn = res.get("cdn_delta") or {}
                    cdn_note = (
                        f"在线补全 +{cdn.get('added_stat_by_id', 0)} 词缀"
                        if cdn.get("ok")
                        else ("离线词典（在线补全未连通）" if cdn.get("attempted") else "离线词典")
                    )
                    print(
                        f"[完成] 已安装 POE Overlay 汉化补丁 v{res['patch_version']} -> {res['overlay_dir']}\n"
                        f"       底材 {c.get('base_items', 0)} · 暗金 {c.get('uniques', 0)} · 词缀 {c.get('stat_by_id', 0)}（{cdn_note}）"
                    )
                    if restarted:
                        print("       已自动重启 PoE Overlay II。")
                    return 0
                return em.result(res, ok=True)
            except Exception as exc:
                return em.error("OVERLAY_PATCH_FAILED", str(exc), prefix="Overlay 补丁安装失败")

    if args.overlay_restore:
        with _NdjsonEmitter(as_json=args.json, task="overlay_restore") as em:
            try:
                target = overlay_patch.detect_overlay_dir(
                    config_path=config_path,
                    override=args.overlay_dir,
                )
                if target is None:
                    return em.error(
                        "OVERLAY_DIR_NOT_FOUND",
                        "未检测到 PoE Overlay II Standalone 安装目录，请通过 --overlay-dir 指定。",
                        prefix="Overlay 还原失败",
                    )
                restarted = False
                if args.overlay_restart and overlay_patch.find_overlay_processes():
                    em.progress(20, "正在关闭运行中的 PoE Overlay II…")
                    stop_res = overlay_patch.stop_overlay_processes()
                    restarted = bool(stop_res.get("stopped"))
                em.progress(60, "正在还原原版 plugin-host.cjs 并清理补丁文件…")
                res = overlay_patch.restore_overlay_patch(target, backup_root=backup_root)
                if restarted:
                    em.progress(90, "正在重新启动 PoE Overlay II…")
                    overlay_patch.start_overlay_process(target)
                res["restarted"] = restarted
                em.progress(100, "PoE Overlay II 已还原为原版")
                if not args.json:
                    print(f"[完成] 已还原 PoE Overlay II 原版：{res['overlay_dir']}（来源：{res['restored_from']}）")
                    if restarted:
                        print("       已自动重启 PoE Overlay II。")
                    return 0
                return em.result(res, ok=True)
            except Exception as exc:
                return em.error("OVERLAY_RESTORE_FAILED", str(exc), prefix="Overlay 还原失败")

    # ---- 15. --audit ----
    if args.audit:
        with _NdjsonEmitter(as_json=args.json, task="audit") as em:
            try:
                gdir, gerr = _resolve_game_dir_strict(args.game_dir, config_path=config_path, persist=False)
                if not gdir:
                    return em.error("INVALID_GAME_DIR", gerr or "游戏目录无效", prefix="审计失败")
                em.progress(20, "正在执行大更新只读差异与漏译审计...")
                res = audit.run_audit(gdir, reports_dir=reports_dir, save_files=True)
                em.progress(100, "只读审计完成")
                if not args.json:
                    print(res["summary_text"])
                    return 0
                return em.result({k: v for k, v in res.items() if k != "summary_text"}, ok=True)
            except Exception as exc:
                return em.error("AUDIT_FAILED", str(exc), prefix="审计失败")

    # ---- 16. --export-release-dir ----
    if args.export_release_dir is not None:
        with _NdjsonEmitter(as_json=args.json, task="export_release") as em:
            try:
                em.progress(20, "正在导出并校验 GitHub Release 附件...")
                exp = updater.export_release_assets(args.export_release_dir)
                em.progress(100, "Release 附件导出完成")
                if not args.json:
                    print(f"[完成] 已导出并校验 GitHub Release 附件到：{exp['output_dir']}")
                    for f in exp["exported_files"]:
                        print(f"  - {f}")
                    print(f"  - {Path(exp['checksums_file']).name}")
                    return 0
                return em.result(exp, ok=True)
            except Exception as exc:
                return em.error("EXPORT_RELEASE_FAILED", str(exc), prefix="导出 Release 附件失败")

    # ---- 16.5 --apply-staged-host-update ----
    if args.apply_staged_host_update is not None:
        with _NdjsonEmitter(as_json=args.json, task="apply_staged_host_update") as em:
            try:
                em.progress(20, "正在校验待替换的客户端程序...")
                res = updater.apply_staged_host_update(
                    args.apply_staged_host_update,
                    wait_pid=int(args.wait_pid or 0) or None,
                    relaunch=bool(args.relaunch),
                )
                em.progress(100, "客户端程序替换完成")
                if not args.json:
                    print(f"[完成] 已替换宿主文件：{', '.join(res.get('applied_files') or [])}")
                    return 0
                return em.result(res, ok=True)
            except Exception as exc:
                return em.error("APPLY_HOST_UPDATE_FAILED", str(exc), prefix="宿主程序替换失败")

    # ---- 17. --rollback-update ----
    if args.rollback_update:
        with _NdjsonEmitter(as_json=args.json, task="rollback_update") as em:
            try:
                em.progress(20, "正在回滚上一次自更新快照...")
                rb = updater.rollback_last_self_update(
                    cache_root=cache_root,
                    backup_root=backup_root,
                    defer_host_binaries=bool(args.defer_host_binaries),
                )
                em.progress(100, "自更新回滚完成")
                if not args.json:
                    print(f"[完成] 已回滚到 {rb['restored_version']}（恢复 {len(rb['restored_files'])} 项，移除新增 {len(rb['removed_files'])} 项）")
                    return 0
                return em.result(rb, ok=True)
            except Exception as exc:
                return em.error("ROLLBACK_UPDATE_FAILED", str(exc), prefix="自更新回滚失败")

    # ---- 18. --check-update / --update ----
    if args.check_update or args.update:
        task_name = "update" if args.update else "check_update"
        with _NdjsonEmitter(as_json=args.json, task=task_name) as em:
            try:
                eff_proxy = updater.DIRECT_PROXY_SENTINEL if args.no_proxy else args.proxy
                em.progress(15, "正在连接 GitHub 检查最新版本...")
                chk = updater.check_for_updates(
                    repo_override=args.repo,
                    branch_override=args.branch,
                    mirror_override=args.mirror,
                    proxy_override=eff_proxy,
                    config_path=config_path,
                    cache_root=cache_root,
                )
                if args.check_update and not args.update:
                    em.progress(100, "更新检查完成")
                    if not args.json:
                        _print_update_check_result(chk)
                        return 0
                    return em.result(chk, ok=True)

                out: dict[str, Any] = {"check": chk}
                if args.force or chk.get("code_update_available"):
                    em.progress(45, "正在下载并校验程序、规则更新...")
                    out["code_update"] = updater.apply_code_and_rules_update(
                        chk,
                        config_path=config_path,
                        cache_root=cache_root,
                        backup_root=backup_root,
                        repo_override=args.repo,
                        branch_override=args.branch,
                        mirror_override=args.mirror,
                        proxy_override=eff_proxy,
                        allow_mirror_code=bool(args.allow_mirror_code),
                        defer_host_binaries=bool(args.defer_host_binaries),
                    )
                else:
                    out["code_update"] = {
                        "status": "already_up_to_date",
                        "updated_files": [],
                        "added_files": [],
                        "pending_host_files": [],
                        "pending_host_manifest": "",
                        "restart_required": False,
                    }
                if (not args.code_only) and chk.get("patch_bins_update_available"):
                    em.progress(75, "正在下载并校验新版游戏补丁底板...")
                    out["patch_bins_update"] = updater.apply_release_patch_bins_update(
                        chk,
                        config_path=config_path,
                        repo_override=args.repo,
                        mirror_override=args.mirror,
                        proxy_override=eff_proxy,
                    )
                em.progress(100, "更新完成")
                if not args.json:
                    _print_update_check_result(chk)
                    cu = out["code_update"]
                    print(f"[源码/规则更新] 状态={cu['status']}，更新={len(cu['updated_files'])}，新增={len(cu['added_files'])}")
                    if "patch_bins_update" in out:
                        print(f"[底板 .bin 同步] 状态={out['patch_bins_update']['status']}，文件={out['patch_bins_update']['downloaded']}")
                    return 0
                return em.result(out, ok=True)
            except Exception as exc:
                return em.error("UPDATE_FAILED", str(exc), prefix="GitHub 更新失败")

    return interactive_loop(args)


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""
POE2 国际服全能补丁工具箱 / POE2 全能助手 —— 统一后端 CLI 与交互菜单。
- 直接按回车默认执行 [1] 每日一键同步（实时三项物价 + 岛屿传言 + 5 档 AA 混合过滤器与 151 项四源中文语音）
- [2] 一键安装/修复完整版（自动分流 1.0.0c 终极融合覆写 / 大更新跨版本增量修复 + 物价 + 过滤器与语音）
- [3] 维护、过滤管理与恢复（独立安装/卸载过滤器免关游戏、开关自动联动、备份恢复、清物价、字体、审计、自检）
- [4] 从 GitHub 一键更新工具箱与资源（源码 + 规则库 + 过滤器与 151 项 AA音效 + 按需同步 Release 底板）
- 非交互 `--json` 模式统一输出 NDJSON 事件流（progress / log / result / error），作为桌面客户端唯一后端协议
- 零系统环境依赖，全部基于工具箱内置 runtime\\python、runtime\\dotnet、BundleExtractor、PatchBundle3
"""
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
    filter_engine,
    fonts,
    installer,
    price_engine,
    safety,
    updater,
)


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


def _prompt_filter_dir() -> Path:
    cur = filter_engine.resolve_filter_dir()
    default_dir = filter_engine.detect_default_poe2_filter_dir()
    print()
    print(_hr("-"))
    print("【配置 POE2 本地过滤器目录】")
    print(f"  当前目录：{cur}")
    print(f"  系统默认：{default_dir}")
    print("  直接回车保持不变；输入 default 恢复自动探测。")
    raw = input("请输入自定义过滤器目录路径：").strip()
    if not raw:
        return cur
    if raw.strip('"').strip("'").lower() == "default":
        cfg = config.load_config()
        cfg.pop("filter_dir", None)
        config.save_config(cfg)
        print(f"已恢复自动探测：{default_dir}")
        return default_dir
    try:
        saved = filter_engine.save_filter_dir(raw)
    except (ValueError, OSError) as exc:
        print(f"[错误] 过滤器目录无效，已保持原设置：{exc}")
        return cur
    print(f"已保存过滤器目录：{saved}")
    return saved


def _print_filter_install_result(fres: dict[str, Any], *, heading: str = "过滤器与中文语音同步完成") -> None:
    upd_cnt = len(fres.get("filters_updated") or [])
    unch_cnt = len(fres.get("filters_unchanged") or [])
    preserved = fres.get("sfx_user_preserved") or []
    leg_f = fres.get("legacy_filters_removed") or []
    leg_s = int(fres.get("legacy_sfx_removed") or 0)
    sfx_folder = fres.get("sfx_folder") or "AA音效"
    print(f"\n[完成] {heading}！")
    print(f"  目标目录  ：{fres['target_dir']}")
    print(f"  行情来源  ：{fres['price_source']}（赛季={fres['league']}，时间={fres['fetched_at']}）")
    print(f"  5 档过滤  ：共 {fres['filters_total']} 档（更新 {upd_cnt} 档，内容一致跳过 {unch_cnt} 档）")
    sfx_line = (
        f"  中文语音  ：{sfx_folder}/ 共 {fres['sfx_total']} 项"
        f"（新复制/更新 {fres['sfx_copied']} 项，未变跳过 {fres['sfx_skipped']} 项"
    )
    if preserved:
        sfx_line += f"，保护用户自改 {len(preserved)} 项"
    sfx_line += "）"
    print(sfx_line)
    if preserved:
        preview = "、".join(preserved[:6]) + (" 等" if len(preserved) > 6 else "")
        print(f"  自改保护  ：已跳过覆盖您自定义的语音文件：{preview}")
    if leg_f or leg_s:
        print(f"  旧版清理  ：已平滑清理旧版 POE2_Mix 过滤 {len(leg_f)} 档与旧 mix_sfx 官方音频 {leg_s} 项")
    print(f"  自动校验  ：语法/WCAG/1.0.0c底材/模拟掉落 {fres['sim_passed']}/{fres['sim_total']} 项全部通过（0 错误）")
    print("  使用提示  ：游戏内按 ESC -> 选项 -> 游戏 -> 物品过滤器，点击刷新后选择 AA_1~AA_5 对应档位即可生效。")


def _run_linked_filter_sync_if_enabled() -> None:
    """在 [1] 或 [2] 完成后按用户配置自动联动同步 5 档 AA 过滤器与 151 项中文语音（异常不回滚游戏补丁）。"""
    if not filter_engine.is_auto_sync_enabled():
        print("\n[过滤器联动] 已在 [3] -> [2] 中关闭自动同步，已跳过（如需手动同步请进 [3] -> [1]）。")
        return
    assets_st = filter_engine.inspect_filter_assets()
    if not assets_st["ok"]:
        print(
            "\n[过滤器联动] 检测到内置过滤器或 AA音效 资产尚未同步完整，"
            "请在主菜单选择 [4] 从 GitHub 一键补齐后再试。"
        )
        return
    sfx_cnt = assets_st.get("expected_sfx_count", 151)
    print(f"\n>>> 正在自动同步生成、校验并部署 5 档 AA 混合过滤器与 {sfx_cnt} 项中文语音...")
    try:
        fres = filter_engine.install_filters_and_audio(quiet=True)
        _print_filter_install_result(fres, heading="5 档 AA 混合过滤器与中文语音已同步部署")
    except Exception as exc:
        print(f"\n[提示] 补丁已成功写入，但自动同步过滤器失败（稍后可在 [3] -> [1] 单独重试）：{exc}")


# =============================================================================
# 环境、游戏路径、过滤器与字体自检（亦可供 --self-check 非交互调用）
# =============================================================================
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
    """检查便携 Python / .NET 8 / BundleExtractor / PatchBundle3 / 1.0.0c 底板 / 规则库 / 过滤器 / 字体 / 游戏目录。"""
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

    # 2. 1.0.0c 底板、规则库与过滤器资产完整性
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
    filter_assets = filter_engine.inspect_filter_assets()
    filter_installed = filter_engine.inspect_installed_filters(
        filter_dir=filter_dir,
        cache_root=cache_root,
        config_path=config_path,
    )
    patch_orig_ok = (
        (config.PATCHES_1_0_0C_ORIGINAL_DIR / "_.index.bin").is_file()
        and (config.PATCHES_1_0_0C_ORIGINAL_DIR / "Tiny.V0.1.bundle.bin").is_file()
        and config.PATCH_1_0_0C_ORIGINAL_META_PATH.is_file()
    )
    dict_present = (config.ASSETS_I18N_DIR / "poe2_trilingual_dict.json").is_file()
    checks["assets"] = {
        "patch_1_0_0c_present": patch_ok,
        "patch_1_0_0c_original_present": patch_orig_ok,
        "rules_present": rules_ok,
        "trilingual_dict_present": dict_present,
        "filter_assets": filter_assets,
    }
    checks["filter"] = filter_installed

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
        and bool(filter_assets.get("ok"))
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
    print("【环境、游戏路径、过滤器与字体自检结果】")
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
    fa = (res["assets"].get("filter_assets") or {})
    sfx_folder = fa.get("sfx_folder") or "AA音效"
    print(
        f"  内置过滤器与语音  ：{'正常' if fa.get('ok') else '缺失/损坏'} "
        f"({sfx_folder} {fa.get('sfx_count', 0)}/{fa.get('expected_sfx_count', 151)} 项)"
    )
    fi = res.get("filter") or {}
    print(f"  过滤器部署目录    ：{fi.get('target_dir', '未知')}")
    print(
        f"  本地过滤器状态    ：{fi.get('installed_filters', 0)}/{fi.get('expected_filters', 5)} 档 | "
        f"{sfx_folder} {fi.get('installed_sfx', 0)}/{fi.get('expected_sfx', 151)} 项 | "
        f"自动联动={'开启' if fi.get('auto_sync_enabled', True) else '关闭'}"
    )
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
            f"1.0.0c精确锁={'通过' if ver.get('is_1_0_0c_exact') else '非1.0.0c'}"
        )
        procs = gc.get("blocking_processes") or []
        print(f"  进程占用检查      ：{'检测到运行中：' + ', '.join(procs) if procs else '已全部退出（可安全写入）'}")
    else:
        print("  游戏目录          ：未配置（可在下方选择或手动输入）")
    print(_hr("="))


# =============================================================================
# 极简 4 项主菜单核心操作
# =============================================================================
def _action_1_daily_sync(game_dir: Path) -> None:
    print("\n>>> 正在执行 [1] 每日一键同步（实时通货物价 + 岛屿传言 + 5 档 AA 过滤器与中文语音）...")
    res = price_engine.update_daily_prices(
        game_dir,
        confirm_cache_callback=_prompt_confirm_offline_cache,
    )
    status = res.get("status")
    if status != "ok":
        print(f"\n[提示] 物价层未写入游戏：{res.get('reason') or res}")
        return
    pinfo = res["price"]
    rinfo = res["island_rumours"]
    print("\n[完成] 实时通货物价与岛屿传言已成功写入并通过冷读回 SHA256 校验！")
    print(
        f"  当前赛季  ：{pinfo.get('league', '未知')} "
        f"({'离线同赛季缓存 ' + pinfo.get('cache_fetched_at', '') if pinfo.get('used_cache') else '在线实时行情'})"
    )
    print(f"  通货标价  ：{pinfo.get('matched_items', 0)} 条（常规5档彩色 · 异界快捷揭示物品无色纯文本 · 任务物品免标价）")
    print(f"  岛屿传言  ：{rinfo.get('status')}（更新 {rinfo.get('patched_rows', 0)} 条）")
    if res["transaction"].get("backup"):
        b = res["transaction"]["backup"]
        tag = "（与现有快照一致，已跳过重复备份）" if b.get("skipped_duplicate") else f"（{b['folder_name']}）"
        print(f"  备份保护  ：{tag}")

    _run_linked_filter_sync_if_enabled()


def _detect_exact_1_0_0c_for_routing(game_dir: Path) -> tuple[bool, config.GameVersionInfo]:
    """智能分流前探测客户端是否精确匹配 1.0.0c（含 BaseItemTypes 结构指纹，异常时 fail-closed）。"""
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
    return bool(ver.is_1_0_0c_exact), ver


def _run_cross_version_repair(game_dir: Path, *, with_filter_sync: bool = True) -> None:
    print("\n>>> 正在执行跨版本动态修复增强 + 狮尾珍珠 + 实时物价（不覆盖新版索引）...")
    res = installer.apply_cross_version_enhancements(
        game_dir,
        apply_prices=True,
        confirm_cache_callback=_prompt_confirm_offline_cache,
    )
    st = res["steps"]
    print("\n[完成] 跨版本动态修复增强写入并通过冷读回校验！")
    print(f"  狮尾珍珠  ：{st['fonts']}")
    print(f"  地图钉    ：{st['mappins']}")
    print(f"  圣所4元组 ：{st['sanctum']}")
    print(
        f"  缺失 CSD  ：修复 {st['csd']['files_patched']} 个文件"
        f"（规则补齐 {st['csd']['blocks_filled_rules']} 块，自带简体补齐 {st['csd']['blocks_filled_sc']} 块）"
    )
    print(
        f"  漏译补译  ：修复 {st['missing_translations']['tables_patched']} 张表，"
        f"共 {st['missing_translations']['total_translated']} 条"
    )
    print(f"  实时物价  ：{st['prices']}")
    print("\n--- 自动附带大更新审计摘要 ---")
    print(res["audit"]["summary_text"])
    if res["audit"].get("report_files"):
        print(f"审计报告已保存：{res['audit']['report_files']['txt']}")
    if with_filter_sync:
        _run_linked_filter_sync_if_enabled()


def _action_2_smart_install(game_dir: Path) -> None:
    print("\n>>> 正在执行 [2] 一键安装 / 修复完整版（自动识别客户端版本）...")
    is_exact, ver = _detect_exact_1_0_0c_for_routing(game_dir)
    if is_exact:
        print(f"  [智能分流] 客户端精确匹配 1.0.0c ({ver.version_tag}) -> 执行【1.0.0c 终极融合完全版安全覆写】")
        res = installer.install_1_0_0c_ultimate(
            game_dir,
            apply_prices=True,
            confirm_cache_callback=_prompt_confirm_offline_cache,
            version_info=ver,
        )
        print("\n[完成] 1.0.0c 终极融合完全版覆盖成功，全部关键条目冷解压回读 SHA256 100% 一致！")
        print(f"  校验条目数：{len(res['verified_entries'])} 项（含狮尾珍珠双字重、UI XML、第1~6章地图钉、圣所4元组、缺失CSD与5张净化表）")
        b = res["backup"]
        print(f"  备份目录  ：{b['folder_name']} ({b['backup_kind']})")
        pr = res.get("price_result") or {}
        if pr.get("status") == "ok":
            print(f"  实时物价  ：已同步叠加 {pr['price'].get('matched_items', 0)} 条通货物价 + 岛屿传言！")
        elif pr:
            print(f"  实时物价  ：{pr.get('error') or pr.get('reason') or pr.get('status')}")
        _run_linked_filter_sync_if_enabled()
    else:
        print(f"  [智能分流] 客户端已更新或非 1.0.0c ({ver.version_tag}) -> 自动切换【跨版本动态增量修复增强】（保护新版索引）")
        _run_cross_version_repair(game_dir, with_filter_sync=True)


def _ensure_game_dir(game_dir: Path | None) -> Path | None:
    if game_dir and config.is_valid_poe2_bundles2_dir(game_dir):
        return game_dir
    chosen = _prompt_game_dir(game_dir)
    if chosen and config.is_valid_poe2_bundles2_dir(chosen):
        return chosen
    print("[提示] 未设置有效游戏目录，已取消操作。")
    return None


def _sub_restore_or_clear(game_dir: Path) -> bool:
    """返回 True 表示执行了实际操作需要暂停，False 表示用户取消返回。"""
    print()
    print(_hr("-"))
    print("【一键恢复游戏备份 / 仅清除物价层】")
    print("  [A] 从 backups\\ 中选择版本备份，一键完整恢复并校验 SHA256")
    print("  [B] 仅清除物价与岛屿传言层（保留汉化与狮尾珍珠）")
    print("  [0] 返回上级菜单")
    sub = input("请选择 [A/B/0]：").strip().upper()
    if sub in ("", "0"):
        return False
    if sub == "A":
        bkps = backup.list_backups()
        if not bkps:
            print("\n当前 backups\\ 目录暂无任何备份。")
            return True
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
            return False
        chosen = bkps[int(sel) - 1]
        confirm = input(f"确认恢复到 [{chosen['folder_name']}]？[y/N]：").strip().lower()
        if confirm not in ("y", "yes"):
            print("已取消恢复。")
            return False
        try:
            res = backup.restore_backup(Path(chosen["backup_dir"]), game_dir)
        except backup.BackupVersionMismatchError as exc:
            print()
            print("!" * 74)
            print(f"[跨版本恢复安全拦截] {exc}")
            print("  若游戏已更新，强行还原旧版本 _.index.bin 将导致游戏启动崩溃！")
            print("!" * 74)
            force = input("如确认要强行跨版本恢复，请输入大写 FORCE（否则直接回车取消）：").strip()
            if force != "FORCE":
                print("已取消跨版本恢复。")
                return False
            res = backup.restore_backup(
                Path(chosen["backup_dir"]),
                game_dir,
                allow_version_mismatch=True,
            )
        print(f"\n[完成] 已完整恢复到 {res['folder_name']}，全部 {len(res['verified_files'])} 个文件 SHA256 100% 校验吻合！")
        return True
    if sub == "B":
        print("\n>>> 正在清除通货物价与岛屿传言层（完整保留汉化与狮尾珍珠）...")
        res = price_engine.clear_price_layer_only(game_dir)
        if res["status"] == "already_clean":
            print("\n[提示] 当前游戏未检测到通货物价或岛屿传言标记，无需修改。")
        else:
            print("\n[完成] 已清除物价与岛屿传言层并通过冷读回校验！汉化与狮尾珍珠保持原样。")
            print(f"  明细：{json.dumps(res['cleaned'], ensure_ascii=False)}")
        return True
    print(f"[提示] 无效选项：{sub!r}")
    return False


def _sub_env_and_paths(game_dir: Path | None) -> Path | None:
    res = run_self_check(game_dir=game_dir, auto_fix_system_font=True, allow_font_download=False)
    _print_self_check(res)

    if not res["fonts"].get("assets_valid"):
        print("[提示] 内置狮尾珍珠字体（Shiwei Pearl SC）缺失或校验失败。")
        print("       不再自动下载纯字体（会回归 HUD 时钟溢出/裁切），请重新安装/修复工具箱，")
        print(f"       或使用 scripts/build_hybrid_font.py 重新生成 {fonts.FONT_REG_FILENAME} / {fonts.FONT_SB_FILENAME}。")

    chg_g = input("是否切换/重新配置游戏目录？[y/N]：").strip().lower()
    if chg_g in ("y", "yes"):
        game_dir = _prompt_game_dir(game_dir)
    elif res["game"].get("detected") and res["game"].get("path"):
        game_dir = Path(res["game"]["path"])

    chg_f = input("是否切换/重新配置本地过滤器目录？[y/N]：").strip().lower()
    if chg_f in ("y", "yes"):
        _prompt_filter_dir()
    return game_dir


def _action_3_maintenance_menu(game_dir: Path | None) -> Path | None:
    """主菜单 [3]：维护、过滤器管理与恢复子菜单。"""
    while True:
        fi = filter_engine.inspect_installed_filters()
        auto_txt = "开启" if fi.get("auto_sync_enabled", True) else "关闭"
        sfx_folder = fi.get("sfx_folder") or "AA音效"
        exp_sfx = fi.get("expected_sfx", 151)
        print()
        print(_hr("="))
        print("【维护、过滤器管理与恢复工具】")
        print(
            f"  本地过滤器：{fi.get('installed_filters', 0)}/{fi.get('expected_filters', 5)} 档 (AA_1~AA_5) | "
            f"{sfx_folder}：{fi.get('installed_sfx', 0)}/{exp_sfx} 项 | "
            f"自动联动：{auto_txt}"
        )
        print(f"  过滤器目录：{fi.get('target_dir')}")
        print(_hr("-"))
        print(f"  [1] 单独一键安装 / 同步 5 档 AA 过滤器与 {exp_sfx} 项中文语音  [无需关闭游戏 · 自动保护自改语音]")
        print(f"  [2] 切换「[1]/[2] 自动同步过滤器」开关                     [当前：{auto_txt}]")
        print(f"  [3] 一键卸载本工具箱托管的 AA_*.filter 与 {sfx_folder}          [保留用户自建过滤与自改语音]")
        print("  [4] 打开本地过滤器目录                                     [含中文语音对照表与自定义指南]")
        print("  [5] 一键恢复游戏备份 / 仅清除物价与岛屿传言层")
        print("  [6] 强制跨版本增量修复 / 单独注入狮尾珍珠                  [1.0.0c 下保留外置底包专用]")
        print("  [7] 大更新差异与漏译只读审计检测                           [只读，输出 reports\\audit_*.txt]")
        print("  [8] 环境、游戏目录、过滤器目录与字体自检 / 配置")
        print("  [0] 返回主菜单")
        print(_hr("="))

        try:
            sub = input("请选择 [1~8 / 0]（直接回车返回主菜单）：").strip()
        except (EOFError, KeyboardInterrupt):
            return game_dir

        if sub in ("", "0", "q", "Q"):
            return game_dir

        should_pause = True
        try:
            if sub == "1":
                print(f"\n>>> 正在生成、校验并部署 5 档 AA 混合过滤器与 {exp_sfx} 项中文语音（无需关闭游戏）...")
                fres = filter_engine.install_filters_and_audio(quiet=True)
                _print_filter_install_result(fres)
            elif sub == "2":
                new_val = filter_engine.set_auto_sync_enabled(not filter_engine.is_auto_sync_enabled())
                print(f"\n[完成] 已将「[1]/[2] 自动同步过滤器」切换为：{'开启' if new_val else '关闭'}（已写入 config.json）。")
            elif sub == "3":
                target = filter_engine.resolve_filter_dir()
                confirm = input(
                    f"确认卸载 {target} 中本工具箱托管的 5 档 AA_*.filter 与 {sfx_folder} 官方语音？"
                    "（您自行替换过的语音与自建过滤均会保留）[y/N]："
                ).strip().lower()
                if confirm not in ("y", "yes"):
                    print("已取消卸载。")
                    should_pause = False
                else:
                    ures = filter_engine.uninstall_managed_filters_and_audio()
                    if ures["status"] == "nothing_to_remove":
                        print("\n[提示] 目标目录中未发现本工具箱安装的过滤器或官方语音。")
                    else:
                        preserved = ures.get("preserved_custom_sfx") or []
                        msg = (
                            f"\n[完成] 已安全卸载 {len(ures['removed_filters'])} 档过滤器与 "
                            f"{ures['removed_sfx_count']} 项官方语音（未触碰任何用户自建过滤"
                        )
                        if preserved:
                            msg += f"，并保留了 {len(preserved)} 项您自定义的语音文件"
                        msg += "）。"
                        print(msg)
            elif sub == "4":
                target = filter_engine.resolve_filter_dir()
                target.mkdir(parents=True, exist_ok=True)
                print(f"\n过滤器目录：{target}")
                docs_dir = config.ASSETS_FILTER_DIR / "docs"
                if docs_dir.is_dir():
                    print(f"使用文档目录：{docs_dir}（含本地过滤器与自定义语音指南、{exp_sfx} 项音效对照表）")
                if os.name == "nt":
                    os.startfile(str(target))  # type: ignore[attr-defined]
                    print("已在资源管理器中打开过滤器目录。")
            elif sub == "5":
                gdir = _ensure_game_dir(game_dir)
                if gdir:
                    game_dir = gdir
                    should_pause = _sub_restore_or_clear(gdir)
                else:
                    should_pause = False
            elif sub == "6":
                gdir = _ensure_game_dir(game_dir)
                if gdir:
                    game_dir = gdir
                    print("\n  [A] 强制执行跨版本动态增量修复（不覆盖原索引，适合保留新版 A 大底包）")
                    print("  [B] 仅单独注入 / 修复狮尾珍珠（跨版本通用）")
                    print("  [0] 取消")
                    m = input("请选择 [A/B/0]：").strip().upper()
                    if m == "A":
                        _run_cross_version_repair(gdir, with_filter_sync=True)
                    elif m == "B":
                        print("\n>>> 正在单独注入/修复狮尾珍珠（跨版本通用）...")
                        res = fonts.inject_sarasa_fonts(gdir)
                        print("\n[完成] 狮尾珍珠双字重与 UI XML 已注入并通过冷读回 SHA256 校验！")
                        print(f"  XML 改写状态：{res['font_meta']['xml_status']}")
                        print(f"  用户系统字体：{res['system_font']}")
                    else:
                        should_pause = False
                else:
                    should_pause = False
            elif sub == "7":
                gdir = _ensure_game_dir(game_dir)
                if gdir:
                    game_dir = gdir
                    print("\n>>> 正在执行大更新差异与漏译只读审计检测（不会修改游戏文件）...")
                    res = audit.run_audit(gdir, save_files=True)
                    print()
                    print(res["summary_text"])
                    rf = res.get("report_files") or {}
                    if rf:
                        print(f"文本报告：{rf.get('txt')}")
                        print(f"JSON报告：{rf.get('json')}")
                else:
                    should_pause = False
            elif sub == "8":
                game_dir = _sub_env_and_paths(game_dir)
                continue
            else:
                print(f"[提示] 无效选项：{sub!r}，请输入 1~8 或 0。")
                continue
        except Exception as exc:
            print()
            print("!" * 74)
            print(f"[操作中止] {exc}")
            print("!" * 74)

        if should_pause:
            try:
                input("\n按回车键返回维护菜单...")
            except (EOFError, KeyboardInterrupt):
                return game_dir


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
        print("  最新 Release      ：暂无（已自动基于主分支检查源码、规则库与过滤器更新）")

    print(f"  源码/规则/过滤包  ：{'【有可用更新】' if res.get('code_update_available') else '无需更新'} — {res.get('code_update_reason')}")
    if bins.get("available"):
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
    new_mirror = input("  自定义镜像前缀 (如 https://ghfast.top/，输入 clear 清空)：").strip()
    new_proxy = input("  HTTP(S) 代理 (如 http://127.0.0.1:7890，输入 clear 清空)：").strip()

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


def _action_4_github_update() -> tuple[int | None, bool]:
    """
    主菜单 [4]：从 GitHub 实时检查与更新工具箱、规则库、过滤器/AA音效与补丁底板。
    返回 `(exit_code_or_none, should_pause)`：
    - `exit_code == RESTART_EXIT_CODE (42)` 时由 .bat 自动重启加载新版 Python 模块；
    - `exit_code == 0` 表示 .bat 已更新，用户确认后安全退出；
    - `should_pause == False` 表示用户主动取消，无需二次按回车。
    """
    cur = updater.get_update_settings()
    lv = updater.load_local_version()
    rb_info = updater.get_self_update_rollback_info()

    print()
    print(_hr("-"))
    print("【GitHub 实时更新工具箱、过滤器/AA音效与补丁底板】")
    print(f"  本地版本   ：{lv.get('toolbox_version', '未知')} ({lv.get('release_date', '')})")
    print(f"  更新仓库   ：{cur['repo']} @ {cur['branch']} | 线路模式：{cur['mirror_mode']}")
    print("  安全承诺   ：绝不覆盖 config.json、backups/、cache/、reports/、runtime/、assets/fonts/；写前自动备份。")
    print("  [1] (默认回车) 立即检查并一键更新最新版（源码 + 规则库 + 过滤器与151项AA音效 + 按需同步 Release 底板）")
    print("  [2] 仅检查 GitHub 远程版本状态（只读，不修改任何文件）")
    print("  [3] 强制重新同步 GitHub 最新源码、规则库与过滤器/AA音效（不下载大体积 .bin 底板）")
    print("  [4] 配置 GitHub 仓库 / 国内镜像加速 / 代理")
    if rb_info:
        print(f"  [R] 回滚到上次自更新前版本 ({rb_info.get('from_version')}，快照时间 {rb_info.get('created_at')})")
    else:
        print("  [R] 回滚到上次自更新前版本（当前暂无自更新快照）")
    print("  [0] 返回主菜单")
    sub = (input("请选择 [1/2/3/4/R/0]（默认回车执行 [1]）：").strip() or "1").upper()

    if sub == "0":
        return None, False
    if sub == "4":
        _configure_updater_interactive()
        return None, True
    if sub == "R":
        if not rb_info:
            print("\n[提示] 尚未执行过工具箱自更新，暂无可回滚快照。")
            return None, True
        confirm = input(f"确认将工具箱代码、规则库与过滤资源回滚到 {rb_info.get('from_version')}？[y/N]：").strip().lower()
        if confirm not in ("y", "yes"):
            print("已取消回滚。")
            return None, False
        rb_res = updater.rollback_last_self_update()
        print(
            f"\n[完成] 已回滚到版本 {rb_res['restored_version']}（恢复 {len(rb_res['restored_files'])} 个文件，"
            f"移除新增 {len(rb_res['removed_files'])} 个文件）。"
        )
        if rb_res.get("bat_changed"):
            print("\n[重要] 启动脚本 POE2补丁工具箱.bat 已随回滚变化，请关闭本窗口后重新双击 POE2补丁工具箱.bat 启动！")
            try:
                input("按回车键退出当前窗口...")
            except (EOFError, KeyboardInterrupt):
                pass
            return 0, False
        print("工具箱将自动重新加载回滚后的模块...")
        return updater.RESTART_EXIT_CODE, False

    if sub not in ("1", "2", "3"):
        print(f"[提示] 无效选项：{sub!r}")
        return None, False

    print(f"\n>>> 正在连接 GitHub ({cur['repo']} @ {cur['branch']}) 检查最新版本...")
    chk = updater.check_for_updates()
    _print_update_check_result(chk)

    if sub == "2":
        return None, True

    need_restart = False
    bat_changed = False
    code_needed = (sub == "3") or bool(chk.get("code_update_available"))
    # [3] 仅强制同步源码/规则/过滤资源，绝不未经确认静默拉取 200MB .bin 底板！
    bins_needed = bool(chk.get("patch_bins_update_available")) if sub == "1" else False

    if not code_needed and not bins_needed:
        print("\n[提示] 工具箱源码、跨版本规则库、过滤器/AA音效与补丁底板均为最新版本，无需更新。")
        return None, True

    do_code = code_needed
    do_bins = bins_needed
    if sub == "1":
        plan_lines: list[str] = []
        if code_needed:
            plan_lines.append("  1) 源码、跨版本规则库、过滤器脚本与 151 项 AA音效（含兼容版本清单，未变文件自动跳过）")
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
            return None, False

    if do_code:
        print("\n>>> 正在下载并校验 GitHub 更新包...")
        upd_res = updater.apply_code_and_rules_update(
            chk,
            confirm_mirror_callback=_prompt_confirm_mirror_code,
            progress_callback=_make_console_progress_cb("更新包"),
        )
        print()
        if upd_res["status"] == "already_up_to_date":
            print("[提示] 本地全部白名单源码、规则与过滤音效文件均与 GitHub 字节一致，无需修改。")
        else:
            pruned_cnt = len(upd_res.get("removed_files") or upd_res.get("pruned_files") or [])
            print(
                f"[完成] 工具箱已更新：{upd_res['from_version']} -> {upd_res['to_version']} "
                f"（更新 {len(upd_res['updated_files'])} 个，新增 {len(upd_res['added_files'])} 个，"
                f"清理废弃 {pruned_cnt} 个，跳过未变 {upd_res.get('unchanged_count', 0)} 个）"
            )
            changed_preview = upd_res["updated_files"] + upd_res["added_files"]
            for fn in changed_preview[:15]:
                print(f"    - {fn}")
            if len(changed_preview) > 15:
                print(f"    - ...（其余 {len(changed_preview) - 15} 项已省略）")
            print(f"  回滚快照已保存：{upd_res['rollback_dir']}")
            if upd_res.get("deferred_patch_metas") and not do_bins:
                print("  [安全提示] 检测到远程更新了补丁底板 .bin，已暂缓更新 patch_meta.json，待同步 .bin 后一并生效。")
            need_restart = bool(upd_res.get("restart_recommended"))
            bat_changed = bool(upd_res.get("bat_changed"))

    if do_bins:
        bin_state: dict[str, Any] = {"file": None, "pct": -1}

        def _bin_cb(fname: str, done: int, total: int | None, label: str) -> None:
            if bin_state["file"] is not None and bin_state["file"] != fname:
                print()
                bin_state["pct"] = -1
            bin_state["file"] = fname
            mb = done / (1024 * 1024)
            if total and total > 0:
                pct = min(100, int(done * 100 / total))
                if pct != bin_state["pct"] and (pct % 5 == 0 or done >= total):
                    bin_state["pct"] = pct
                    print(f"\r  正在下载 {fname} [{label}]：{mb:.1f} / {total / (1024 * 1024):.1f} MB ({pct}%)", end="", flush=True)
            else:
                step = int(mb)
                if step != bin_state["pct"]:
                    bin_state["pct"] = step
                    print(f"\r  正在下载 {fname} [{label}]：{mb:.1f} MB", end="", flush=True)

        print("\n>>> 正在一键同步 GitHub Release 最新补丁底板并逐文件校验 SHA256...")
        bin_res = updater.apply_release_patch_bins_update(chk, progress_callback=_bin_cb)
        print()
        print(f"[完成] 补丁底板已同步并 100% 通过 SHA256 校验：{', '.join(bin_res.get('downloaded', []))}")
        print("  [提示] 新版补丁底板已就绪，返回主菜单选择 [2] 即可一键安装写入游戏！")

    if need_restart:
        if bat_changed:
            print("\n[重要] 启动脚本 POE2补丁工具箱.bat 已更新，请关闭本窗口后重新双击 POE2补丁工具箱.bat 启动新版！")
            try:
                input("按回车键退出当前窗口...")
            except (EOFError, KeyboardInterrupt):
                pass
            return 0, False
        print("\n[完成] 新版代码已就绪，正在自动重启工具箱以加载最新模块...")
        return updater.RESTART_EXIT_CODE, False
    return None, True


def interactive_loop(initial_game_dir: Path | None = None) -> int:
    game_dir = initial_game_dir or config.resolve_or_detect_game_dir()
    while True:
        local_ver = updater.load_local_version()
        ver_label = local_ver.get("toolbox_version", "1.0.0c")
        fi = filter_engine.inspect_installed_filters()
        auto_txt = "开启" if fi.get("auto_sync_enabled", True) else "关闭"
        sfx_folder = fi.get("sfx_folder") or "AA音效"
        exp_sfx = fi.get("expected_sfx", 151)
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
            print("  当前游戏目录：未配置（将自动探测或进 [3] -> [8] 手动设置）")
        print(
            f"  AA混合过滤  ：{fi.get('installed_filters', 0)}/{fi.get('expected_filters', 5)} 档 · "
            f"{sfx_folder} {fi.get('installed_sfx', 0)}/{exp_sfx} 项 | 自动联动：{auto_txt}"
        )
        print(_hr("-"))
        print("  [1] (默认回车) 每日一键同步         [实时物价 + 岛屿传言 + 自动同步 5 档 AA 过滤器与中文语音]")
        print("  [2] 一键安装 / 修复完整版           [智能分流(1.0.0c覆写/大更新增量) + 物价 + 过滤器与语音]")
        print("  [3] 维护、过滤管理与恢复            [单独装/卸过滤(免关游戏)·恢复备份·清物价·字体·审计·自检]")
        print(f"  [4] 从 GitHub 一键更新工具箱与资源  [源码 + 规则库 + 过滤器与{exp_sfx}项AA音效 + 按需同步底板]")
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

        if choice == "3":
            game_dir = _action_3_maintenance_menu(game_dir)
            continue

        if choice == "4":
            should_pause = True
            try:
                rc, should_pause = _action_4_github_update()
                if rc is not None:
                    return rc
            except Exception as exc:
                print()
                print("!" * 74)
                print(f"[GitHub 更新中止] {exc}")
                print("!" * 74)
            if should_pause:
                try:
                    input("\n按回车键返回主菜单...")
                except (EOFError, KeyboardInterrupt):
                    return 0
            continue

        if choice not in ("1", "2"):
            print(f"[提示] 无效选项：{choice!r}，请输入 1~4 或 0。")
            continue

        gdir = _ensure_game_dir(game_dir)
        if not gdir:
            continue
        game_dir = gdir

        try:
            if choice == "1":
                _action_1_daily_sync(game_dir)
            elif choice == "2":
                _action_2_smart_install(game_dir)
        except Exception as exc:
            print()
            print("!" * 74)
            print(f"[操作中止] {exc}")
            print("!" * 74)

        try:
            input("\n按回车键返回主菜单...")
        except (EOFError, KeyboardInterrupt):
            return 0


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
    """只读采集客户端总览所需的全部状态（补丁是否仍生效/字体版本/物价快照时间/过滤器与自改音效/词库/备份）。"""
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
            is_exact, ver = _detect_exact_1_0_0c_for_routing(resolved_game)
            game_status["version"] = ver.to_dict()
            game_status["buildid_compatible"] = bool(is_exact)
        except Exception as exc:
            game_status["version_error"] = str(exc)

        game_status["blocking_processes"] = safety.find_blocking_processes(resolved_game)

        # Read-only check if our 1219 safe patch is currently active in Bundles2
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
                sarasa_meta = config.load_patch_1_0_0c_meta("sarasa")
            except Exception:
                sarasa_meta = {}
            try:
                orig_meta = config.load_patch_1_0_0c_meta("original")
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
            mp_has_1219_marker = False
            if mp_bytes:
                mp_text = mp_bytes.decode("utf-16-le", errors="ignore")
                mp_has_reward_marker = ("巨白鲨" in mp_text) or ("驱灵仪式" in mp_text)
                mp_has_1219_marker = ("驱灵仪式" in mp_text) and ("约马克" in mp_text)

            lang_ok = bool(lang_bytes and len(lang_bytes) == 806 and (not exp_lang_sha or lang_sha == exp_lang_sha))
            mp_1219_ok = bool((exp_mp_sha and mp_sha == exp_mp_sha) or mp_has_1219_marker)
            patch_active = bool(lang_ok and mp_has_reward_marker)
            patch_is_latest_1219 = bool(lang_ok and mp_1219_ok)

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
            game_status["patch_is_latest_1219"] = patch_is_latest_1219
            game_status["needs_reinstall"] = not patch_is_latest_1219
            game_status["active_font_variant"] = font_variant
            game_status["patch_checks"] = {
                "languages_806b": lang_ok,
                "mappins_rewards": mp_has_reward_marker,
                "mappins_1219": mp_1219_ok,
                "tiny_bundle_present": (resolved_game / "Bundles2" / "Tiny.V0.1.bundle.bin").is_file(),
            }
            patch_label = str(sarasa_meta.get("game_version") or "最新").strip()
            if patch_is_latest_1219:
                game_status["patch_status_reason"] = f"安全融合补丁生效中（适配 {patch_label}）"
            elif patch_active:
                game_status["patch_status_reason"] = f"检测到旧版工具箱补丁，建议一键升级至最新安全融合补丁（{patch_label}）"
            else:
                game_status["patch_status_reason"] = "未检测到本助手汉化补丁（可能是首次安装，或已被 Steam 更新/验证文件覆盖，需要重新安装）"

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
    filter_status = filter_engine.inspect_installed_filters(
        filter_dir=filter_dir,
        cache_root=cache_root,
        config_path=config_path,
    )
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
        "filters": filter_status,
        "custom_sfx": filter_status.get("custom_sfx", []),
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
            "filter_auto_sync": bool(cfg.get("filter_auto_sync", True)),
            "filter_palette": str(cfg.get("filter_palette", "neversink")),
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
    print("【POE2 全能助手当前状态】")
    g = st.get("game") or {}
    print(f"  游戏目录      ：{g.get('path') or '未检测到'}")
    if g.get("error"):
        print(f"  目录错误      ：{g['error']}")
    else:
        ver = g.get("version") or {}
        print(f"  版本与兼容    ：{ver.get('version_tag', '未知')} | 1.0.0c精确锁={'通过' if g.get('buildid_compatible') else '跨版本'}")
        print(f"  补丁状态      ：{'已生效' if g.get('patch_active') else '未生效/需重装'}（{g.get('patch_status_reason', '')}）")
        print(f"  激活字体      ：{g.get('active_font_variant', 'unknown')}")
    pl = st.get("price_layer") or {}
    if pl.get("has_snapshot"):
        stale = " [已过期>24h]" if pl.get("is_stale_24h") else ""
        print(f"  物价快照      ：{pl.get('updated_at')} ({pl.get('league')}){stale}")
    else:
        print("  物价快照      ：尚未生成或已清除")
    fl = st.get("filters") or {}
    print(
        f"  过滤与音效    ：{fl.get('installed_filters', 0)}/{fl.get('expected_filters', 5)} 档 | "
        f"{fl.get('sfx_folder', 'AA音效')} {fl.get('installed_sfx', 0)}/{fl.get('expected_sfx', 151)} 项 | "
        f"自改语音={len(st.get('custom_sfx') or [])} 项"
    )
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
    parser = argparse.ArgumentParser(description="POE2 国际服全能补丁工具箱 / POE2 全能助手后端 CLI")
    parser.add_argument("--game-dir", type=Path, default=None, help="指定游戏目录（覆盖 config.json）")
    parser.add_argument("--filter-dir", type=Path, default=None, help="指定本地过滤器目录（覆盖 config.json）")
    parser.add_argument("--data-dir", type=Path, default=None, help="指定用户数据目录（安装版默认 %%LOCALAPPDATA%%\\POE2-ToolBox；沙箱测试请指向仓库内临时目录）")
    parser.add_argument("--cache-root", type=Path, default=None, help="指定缓存目录（沙箱测试隔离用，默认 <数据目录>/cache）")
    parser.add_argument("--backup-root", type=Path, default=None, help="指定备份目录（默认 <数据目录>/backups，传入 --cache-root 时默认隔离在 cache_root/backups）")
    parser.add_argument("--config-path", type=Path, default=None, help="指定配置文件路径（沙箱测试隔离用，默认 <数据目录>/config.json）")

    # 核心子命令（M1.6 定稿）
    parser.add_argument("--status", action="store_true", help="非交互查询补丁/版本/物价快照/过滤器/自改音效综合状态")
    parser.add_argument("--apply-patch", action="store_true", help="非交互安装或修复安全融合补丁（自动分流精确底板覆写 / 跨版本增量）")
    parser.add_argument("--font", choices=("sarasa", "original"), default=None, help="配合 --apply-patch 选择字体版本（sarasa=狮尾珍珠完全体（Shiwei Pearl SC） / original=原版字体）")
    parser.add_argument("--no-prices", action="store_true", help="配合 --apply-patch 仅安装汉化补丁，不叠加实时物价层")
    parser.add_argument("--no-system-font", action="store_true", help="配合 --apply-patch 禁用写入用户级系统字体目录（沙箱测试/只读环境显式开关）")
    parser.add_argument("--repair-system-font", action="store_true", help="非交互修复/更新用户级系统狮尾珍珠字体（自动处理 WinError 5 占用改名回退）")
    parser.add_argument("--sandbox-output", action="store_true", help="配合 --export-dict 显式启用沙箱输出隔离（不写 assets/i18n 与扩展目录）")
    parser.add_argument("--daily-sync", action="store_true", help="非交互执行每日一键同步（三项实时物价 + 岛屿传言 + 5档过滤与151项音效）")
    parser.add_argument("--price-only", action="store_true", help="非交互仅更新三项实时物价与岛屿传言层")
    parser.add_argument("--clean-price", action="store_true", help="非交互无损清除物价与岛屿传言层（三表字节级还原）")
    parser.add_argument("--export-dict", action="store_true", help="非交互导出简/繁/英三语词典并校验 Schema 与 stats 对齐率")
    parser.add_argument("--sync-extension", action="store_true", help="配合 --export-dict 将三语词典同步写入 extension/dist/data/")
    parser.add_argument("--sync-filters", action="store_true", help="非交互生成、校验并一键部署 5 档 AA 过滤器与 151 项中文语音")
    parser.add_argument("--uninstall-filters", action="store_true", help="非交互卸载托管的 5 档 AA 过滤器与官方语音（保留自改语音）")
    parser.add_argument("--restore-sfx", type=str, default=None, metavar="NAME", help="将指定单条官方语音（如 神圣石 或 神圣石.mp3）恢复到过滤器目录")
    parser.add_argument("--snapshot-only", action="store_true", help="配合 --sync-filters / --daily-sync 使用内置行情快照生成过滤器")
    parser.add_argument("--filter-palette", type=str, default=None, choices=["neversink", "vivid", "velvet"], help="过滤器配色方案（覆盖 config.json 的 filter_palette；默认 neversink 经典优化版）")
    parser.add_argument("--backup-list", action="store_true", help="非交互列出所有版本化备份（含永久保护基线标记）")
    parser.add_argument("--restore", type=str, default=None, metavar="ID", help="非交互恢复指定备份（支持目录名、1起编号或 baseline）")
    parser.add_argument("--net-diag", action="store_true", help="非交互并发测速诊断官网/poe.ninja/poe2scout/poe2db/github 连通性")
    parser.add_argument("--get-config", action="store_true", help="非交互输出当前合并默认项后的配置 JSON")
    parser.add_argument("--set-config", type=str, default=None, metavar="JSON", help="非交互合并更新 config.json 中的指定键值")

    # 原有子命令完整保留
    parser.add_argument("--self-check", action="store_true", help="非交互执行环境与资产自检并退出")
    parser.add_argument("--audit", action="store_true", help="非交互执行只读大更新审计并退出")
    parser.add_argument("--check-update", action="store_true", help="非交互从 GitHub 检查最新版本并退出")
    parser.add_argument("--update", action="store_true", help="非交互一键从 GitHub 更新源码、规则库、过滤资源与新版 Release 底板")
    parser.add_argument("--force", action="store_true", help="配合 --update 强制重下源码，或配合 --restore 允许跨版本强制还原")
    parser.add_argument("--code-only", action="store_true", help="配合 --update 仅更新主分支源码、规则与过滤资源，跳过 Release 底板 .bin 同步")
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
                em.progress(10, "正在探测游戏目录、补丁与过滤器状态...")
                st = run_status(
                    game_dir=args.game_dir,
                    filter_dir=args.filter_dir,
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
                em.progress(15, "正在检查便携运行时、补丁底板、规则库、过滤器与字体...")
                res = run_self_check(
                    game_dir=args.game_dir,
                    filter_dir=args.filter_dir,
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
                cfg = config.load_config(config_path)
                font_variant = (args.font or str(cfg.get("font_variant") or "sarasa")).strip().lower()
                if font_variant not in ("sarasa", "original"):
                    font_variant = "sarasa"
                em.progress(10, f"正在识别客户端版本（目标字体：{font_variant}）...")
                is_exact, ver = _detect_exact_1_0_0c_for_routing(gdir)
                apply_prices = not bool(args.no_prices)
                if is_exact:
                    em.progress(30, "匹配 1.0.0c 安全底板，正在备份并写入融合补丁...")
                    res = installer.install_1_0_0c_ultimate(
                        gdir,
                        font_variant=font_variant,
                        backup_root=backup_root,
                        cache_root=cache_root,
                        config_path=config_path,
                        apply_prices=apply_prices,
                        install_system_font=(font_variant == "sarasa" and not args.no_system_font),
                        version_info=ver,
                        proxy=args.proxy,
                        no_proxy=args.no_proxy,
                    )
                    mode = "1.0.0c_ultimate"
                else:
                    em.progress(30, "检测到新版本客户端，正在执行跨版本增量安全修复...")
                    res = installer.apply_cross_version_enhancements(
                        gdir,
                        font_variant=font_variant,
                        backup_root=backup_root,
                        cache_root=cache_root,
                        reports_dir=reports_dir,
                        config_path=config_path,
                        apply_prices=apply_prices,
                        install_system_font=(font_variant == "sarasa" and not args.no_system_font),
                        proxy=args.proxy,
                        no_proxy=args.no_proxy,
                    )
                    mode = "cross_version"
                em.progress(100, "补丁写入与冷解压 SHA256 校验全部通过")
                out_payload = {"mode": mode, "font_variant": font_variant, "apply_prices": apply_prices, **res}
                if not args.json:
                    print(f"[完成] 补丁安装成功（模式={mode}，字体={font_variant}）")
                    return 0
                return em.result(out_payload, ok=True)
            except Exception as exc:
                return em.error("APPLY_PATCH_FAILED", str(exc), prefix="补丁安装失败")

    # ---- 4. --daily-sync ----
    if args.daily_sync:
        with _NdjsonEmitter(as_json=args.json, task="daily_sync") as em:
            try:
                gdir, gerr = _resolve_game_dir_strict(args.game_dir, config_path=config_path)
                if not gdir:
                    return em.error("INVALID_GAME_DIR", gerr or "游戏目录无效", prefix="每日同步失败")
                em.progress(15, "正在拉取最新三项物价（通货/暗金/先驱碑牌）与岛屿传言...")
                pres = price_engine.update_daily_prices(
                    gdir,
                    backup_root=backup_root,
                    cache_root=cache_root,
                    config_path=config_path,
                    proxy=args.proxy,
                    no_proxy=args.no_proxy,
                )
                if pres.get("status") != "ok":
                    return em.error("PRICE_SYNC_FAILED", str(pres.get("reason") or pres), prefix="每日同步失败")
                em.progress(65, "物价写入完成，正在生成、校验并部署 5 档过滤器与 151 项音效...")
                fres: dict[str, Any] | None = None
                if filter_engine.is_auto_sync_enabled(config_path):
                    fres = filter_engine.install_filters_and_audio(
                        filter_dir=args.filter_dir,
                        cache_root=cache_root,
                        config_path=config_path,
                        snapshot_only=args.snapshot_only,
                        quiet=True,
                        palette=args.filter_palette,
                    )
                em.progress(100, "每日一键同步全部完成")
                payload = {"price_sync": pres, "filter_sync": fres}
                if not args.json:
                    print("[完成] 每日一键同步（实时三项物价 + 岛屿传言 + 过滤器与 151 项音效）已完成！")
                    if fres:
                        _print_filter_install_result(fres)
                    return 0
                return em.result(payload, ok=True)
            except Exception as exc:
                return em.error("DAILY_SYNC_FAILED", str(exc), prefix="每日同步失败")

    # ---- 5. --price-only ----
    if args.price_only:
        with _NdjsonEmitter(as_json=args.json, task="price_only") as em:
            try:
                gdir, gerr = _resolve_game_dir_strict(args.game_dir, config_path=config_path)
                if not gdir:
                    return em.error("INVALID_GAME_DIR", gerr or "游戏目录无效", prefix="物价更新失败")
                em.progress(20, "正在拉取 poe.ninja / poe2scout 三项实时物价并写入游戏...")
                pres = price_engine.update_daily_prices(
                    gdir,
                    backup_root=backup_root,
                    cache_root=cache_root,
                    config_path=config_path,
                    proxy=args.proxy,
                    no_proxy=args.no_proxy,
                )
                if pres.get("status") != "ok":
                    return em.error("PRICE_UPDATE_FAILED", str(pres.get("reason") or pres), prefix="物价更新失败")
                em.progress(100, "实时物价与岛屿传言层更新完成")
                if not args.json:
                    pinfo = pres.get("price") or {}
                    print(f"[完成] 实时物价更新成功：赛季={pinfo.get('league')}，通货={pinfo.get('matched_items', 0)}")
                    return 0
                return em.result(pres, ok=True)
            except Exception as exc:
                return em.error("PRICE_UPDATE_FAILED", str(exc), prefix="物价更新失败")

    # ---- 6. --clean-price ----
    if args.clean_price:
        with _NdjsonEmitter(as_json=args.json, task="clean_price") as em:
            try:
                gdir, gerr = _resolve_game_dir_strict(args.game_dir, config_path=config_path)
                if not gdir:
                    return em.error("INVALID_GAME_DIR", gerr or "游戏目录无效", prefix="清除物价层失败")
                em.progress(25, "正在无损清除三张表物价与岛屿传言层...")
                res = price_engine.clear_price_layer_only(
                    gdir,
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

    # ---- 8. --sync-filters ----
    if args.sync_filters:
        with _NdjsonEmitter(as_json=args.json, task="sync_filters") as em:
            try:
                em.progress(20, "正在生成、全量校验并部署 5 档 AA 过滤器与 151 项四源语音...")
                fres = filter_engine.install_filters_and_audio(
                    filter_dir=args.filter_dir,
                    cache_root=cache_root,
                    config_path=config_path,
                    snapshot_only=args.snapshot_only,
                    quiet=True,
                    palette=args.filter_palette,
                )
                em.progress(100, "过滤器与 151 项语音同步完成")
                if not args.json:
                    _print_filter_install_result(fres)
                    return 0
                return em.result(fres, ok=True)
            except Exception as exc:
                return em.error("SYNC_FILTERS_FAILED", str(exc), prefix="过滤器部署失败")

    # ---- 9. --uninstall-filters ----
    if args.uninstall_filters:
        with _NdjsonEmitter(as_json=args.json, task="uninstall_filters") as em:
            try:
                em.progress(30, "正在安全卸载托管过滤器与官方语音（保留用户自改语音）...")
                ures = filter_engine.uninstall_managed_filters_and_audio(
                    filter_dir=args.filter_dir,
                    cache_root=cache_root,
                    config_path=config_path,
                )
                em.progress(100, "过滤器卸载完成")
                if not args.json:
                    print(f"[完成] 过滤器卸载状态：{ures['status']}（移除过滤 {len(ures['removed_filters'])} 档，语音 {ures['removed_sfx_count']} 项）")
                    return 0
                return em.result(ures, ok=True)
            except Exception as exc:
                return em.error("UNINSTALL_FILTERS_FAILED", str(exc), prefix="过滤器卸载失败")

    # ---- 10. --restore-sfx <name> ----
    if args.restore_sfx is not None:
        with _NdjsonEmitter(as_json=args.json, task="restore_sfx") as em:
            try:
                em.progress(30, f"正在恢复官方语音：{args.restore_sfx}...")
                rres = filter_engine.restore_single_sfx(
                    args.restore_sfx,
                    filter_dir=args.filter_dir,
                    cache_root=cache_root,
                    config_path=config_path,
                )
                em.progress(100, f"语音 {rres['filename']} 已恢复官方版")
                if not args.json:
                    print(f"[完成] 已恢复官方语音：{rres['filename']} ({rres['source_pack']}) -> {rres['target_path']}")
                    return 0
                return em.result(rres, ok=True)
            except Exception as exc:
                return em.error("RESTORE_SFX_FAILED", str(exc), prefix="恢复官方语音失败")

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
                    em.progress(45, "正在下载并校验程序、规则与过滤更新...")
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
                    print(f"[源码/规则/过滤更新] 状态={cu['status']}，更新={len(cu['updated_files'])}，新增={len(cu['added_files'])}")
                    if "patch_bins_update" in out:
                        print(f"[底板 .bin 同步] 状态={out['patch_bins_update']['status']}，文件={out['patch_bins_update']['downloaded']}")
                    return 0
                return em.result(out, ok=True)
            except Exception as exc:
                return em.error("UPDATE_FAILED", str(exc), prefix="GitHub 更新失败")

    return interactive_loop(initial_game_dir=args.game_dir)


if __name__ == "__main__":
    raise SystemExit(main())

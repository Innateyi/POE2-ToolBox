"""
POE2 1.0 混合掉落过滤器 + 148 项本地语音音效统一管理引擎：
- 自动通过 Windows Shell API 定位真实「文档\\My Games\\Path of Exile 2」（兼容 OneDrive 与自定义文档盘）
- 实时联动工具箱 cache\\price_cache\\*\\prices.csv 生成 5 档混合过滤器（无缓存/断网自动回退内置快照）
- 部署前强制运行语法、1.0.0c 底材、官网规范与 107 项模拟掉落全自动校验（0 错误才落盘）
- 仅原子更新本工具箱托管的 5 个 POE2_Mix_*.filter 与 mix_sfx/*.mp3（增量跳过未变音频，绝不删改用户自建过滤）
- 支持随时独立部署/刷新与安全卸载，且全程无需关闭游戏
"""
from __future__ import annotations

import ctypes
from datetime import datetime
import json
import os
import shutil
import tempfile
from pathlib import Path
from typing import Any

from . import bundles, config
from .filter_vendor import build_filters as build_filters_mod
from .filter_vendor import validate_filters as validate_filters_mod

REQUIRED_FILTER_ASSETS: tuple[str, ...] = (
    "filter_config.json",
    "item_metadata_map.json",
    "price_snapshot.json",
    "sound_manifest.json",
)


# =============================================================================
# 1. Windows 过滤器目录探测与配置项读写
# =============================================================================
def detect_windows_documents_dir() -> Path:
    """优先通过 Windows Shell API 获取用户真实「文档」目录（兼容 OneDrive/自定义盘符）。"""
    if os.name == "nt":
        try:
            csidl_personal = 5  # My Documents
            shgfp_type_current = 0
            buf = ctypes.create_unicode_buffer(4096)
            res = ctypes.windll.shell32.SHGetFolderPathW(
                None, csidl_personal, None, shgfp_type_current, buf
            )
            if res == 0 and buf.value.strip():
                return Path(buf.value.strip())
        except Exception:
            pass
    return Path.home() / "Documents"


def detect_default_poe2_filter_dir() -> Path:
    """返回默认 POE2 本地过滤器目录（<Documents>\\My Games\\Path of Exile 2）。"""
    return detect_windows_documents_dir() / "My Games" / "Path of Exile 2"


def resolve_filter_dir(
    *,
    config_path: Path = config.CONFIG_PATH,
    override: Path | str | None = None,
) -> Path:
    if override:
        return Path(str(override).strip().strip('"')).expanduser().resolve()
    cfg = config.load_config(config_path)
    saved = str(cfg.get("filter_dir") or "").strip()
    if saved:
        try:
            return Path(saved).expanduser().resolve()
        except OSError:
            pass
    return detect_default_poe2_filter_dir()


def save_filter_dir(filter_dir: Path | str, *, config_path: Path = config.CONFIG_PATH) -> Path:
    resolved = Path(str(filter_dir).strip().strip('"')).expanduser().resolve()
    cfg = config.load_config(config_path)
    cfg["filter_dir"] = str(resolved)
    config.save_config(cfg, config_path)
    return resolved


def is_auto_sync_enabled(config_path: Path = config.CONFIG_PATH) -> bool:
    """默认开启：执行 [1]每日同步 或 [2]一键安装/修复 时自动联动生成并部署 5 档过滤器与音效。"""
    cfg = config.load_config(config_path)
    val = cfg.get("filter_auto_sync", True)
    return bool(val)


def set_auto_sync_enabled(enabled: bool, config_path: Path = config.CONFIG_PATH) -> bool:
    cfg = config.load_config(config_path)
    cfg["filter_auto_sync"] = bool(enabled)
    config.save_config(cfg, config_path)
    return bool(enabled)


# =============================================================================
# 2. 内置资产完整性与已安装状态检测（严格只读）
# =============================================================================
def _load_filter_config(assets_dir: Path = config.ASSETS_FILTER_DIR) -> dict[str, Any]:
    return json.loads((Path(assets_dir) / "filter_config.json").read_text(encoding="utf-8"))


def get_managed_filter_filenames(assets_dir: Path = config.ASSETS_FILTER_DIR) -> list[str]:
    cfg = _load_filter_config(assets_dir)
    return [str(t["filename"]) for t in cfg.get("tiers", [])]


def get_managed_sfx_filenames(assets_dir: Path = config.ASSETS_FILTER_DIR) -> list[str]:
    sfx_dir = Path(assets_dir) / "mix_sfx"
    if not sfx_dir.is_dir():
        return []
    return sorted(p.name for p in sfx_dir.iterdir() if p.is_file() and p.suffix.lower() == ".mp3")


def inspect_filter_assets(assets_dir: Path = config.ASSETS_FILTER_DIR) -> dict[str, Any]:
    """核验工具箱内置 assets/filter/ 配置 JSON 与 mix_sfx/*.mp3 资产完整性。"""
    assets_dir = Path(assets_dir)
    missing_json = [f for f in REQUIRED_FILTER_ASSETS if not (assets_dir / f).is_file()]
    sfx_dir = assets_dir / "mix_sfx"
    sfx_files = get_managed_sfx_filenames(assets_dir)

    expected_sfx: set[str] = set()
    missing_sfx: list[str] = []
    if (assets_dir / "sound_manifest.json").is_file():
        try:
            manifest = json.loads((assets_dir / "sound_manifest.json").read_text(encoding="utf-8"))
            if isinstance(manifest, dict):
                # sound_manifest 常见键为 sounds 或直接以 mp3 文件名为键
                if isinstance(manifest.get("sounds"), dict):
                    expected_sfx = {k for k in manifest["sounds"] if k.lower().endswith(".mp3")}
                else:
                    expected_sfx = {k for k in manifest if k.lower().endswith(".mp3")}
            missing_sfx = sorted(name for name in expected_sfx if not (sfx_dir / name).is_file())
        except Exception:
            pass

    ok = (not missing_json) and len(sfx_files) > 0 and (not missing_sfx)
    return {
        "ok": ok,
        "assets_dir": str(assets_dir),
        "missing_json": missing_json,
        "sfx_count": len(sfx_files),
        "expected_sfx_count": len(expected_sfx) or len(sfx_files),
        "missing_sfx": missing_sfx,
    }


def inspect_installed_filters(
    filter_dir: Path | str | None = None,
    *,
    assets_dir: Path = config.ASSETS_FILTER_DIR,
    config_path: Path = config.CONFIG_PATH,
) -> dict[str, Any]:
    """只读检测目标 POE2 文档目录中本工具箱托管过滤器与音效的安装状态。"""
    target_dir = resolve_filter_dir(config_path=config_path, override=filter_dir)
    assets_ok = inspect_filter_assets(assets_dir)
    if assets_ok["missing_json"]:
        return {
            "target_dir": str(target_dir),
            "target_dir_exists": target_dir.is_dir(),
            "assets_ok": False,
            "installed_filters": 0,
            "expected_filters": 5,
            "installed_sfx": 0,
            "expected_sfx": assets_ok["expected_sfx_count"],
            "auto_sync_enabled": is_auto_sync_enabled(config_path),
        }

    managed_filters = get_managed_filter_filenames(assets_dir)
    managed_sfx = get_managed_sfx_filenames(assets_dir)
    sfx_dst = target_dir / "mix_sfx"

    present_filters = [f for f in managed_filters if (target_dir / f).is_file()]
    present_sfx = [f for f in managed_sfx if (sfx_dst / f).is_file()]
    return {
        "target_dir": str(target_dir),
        "target_dir_exists": target_dir.is_dir(),
        "assets_ok": assets_ok["ok"],
        "installed_filters": len(present_filters),
        "expected_filters": len(managed_filters),
        "missing_filters": [f for f in managed_filters if f not in present_filters],
        "installed_sfx": len(present_sfx),
        "expected_sfx": len(managed_sfx),
        "auto_sync_enabled": is_auto_sync_enabled(config_path),
    }


# =============================================================================
# 3. 生成、107 项模拟掉落校验、一键增量安装与安全卸载
# =============================================================================
def _atomic_copy_file(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{dst.name}.", suffix=".tmp", dir=str(dst.parent))
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        shutil.copy2(src, tmp_path)
        os.replace(tmp_path, dst)
    finally:
        tmp_path.unlink(missing_ok=True)


def generate_and_validate_filters(
    *,
    assets_dir: Path = config.ASSETS_FILTER_DIR,
    price_cache_dir: Path | None = None,
    out_dir: Path | None = None,
    cache_root: Path = config.CACHE_DIR,
    snapshot_only: bool = False,
    quiet: bool = True,
) -> dict[str, Any]:
    """
    从工具箱实时物价缓存（或内置快照兜底）重新生成 5 档混合过滤器到临时/缓存目录，
    并强制运行语法、1.0.0c 底材、官网规范与 107 项模拟掉落校验（0 错误才放行）。
    """
    assets_dir = Path(assets_dir)
    assets_status = inspect_filter_assets(assets_dir)
    if not assets_status["ok"]:
        raise FileNotFoundError(
            f"工具箱内置过滤器资产不完整：missing_json={assets_status['missing_json']}, "
            f"sfx_count={assets_status['sfx_count']}, missing_sfx={assets_status['missing_sfx'][:5]}"
        )

    cache_root = Path(cache_root)
    p_cache = Path(price_cache_dir) if price_cache_dir is not None else (cache_root / "price_cache")
    gen_dir = Path(out_dir) if out_dir is not None else (cache_root / "generated_filters")

    build_report = build_filters_mod.build_all_filters(
        assets_dir=assets_dir,
        price_cache_dir=p_cache,
        out_dir=gen_dir,
        snapshot_only=snapshot_only,
        update_snapshot=False,
        quiet=quiet,
    )
    val_report = validate_filters_mod.validate_all_filters(
        filter_dir=gen_dir,
        assets_dir=assets_dir,
        sfx_root=assets_dir,
        quiet=quiet,
    )
    if not val_report["ok"]:
        err_preview = "; ".join(val_report["errors"][:5])
        raise RuntimeError(
            f"过滤器自动校验未通过（{len(val_report['errors'])} 个错误），已中止部署：{err_preview}"
        )

    return {
        "out_dir": str(gen_dir),
        "build": build_report,
        "validation": val_report,
    }


def install_filters_and_audio(
    *,
    filter_dir: Path | str | None = None,
    assets_dir: Path = config.ASSETS_FILTER_DIR,
    price_cache_dir: Path | None = None,
    cache_root: Path = config.CACHE_DIR,
    config_path: Path = config.CONFIG_PATH,
    snapshot_only: bool = False,
    quiet: bool = True,
) -> dict[str, Any]:
    """
    一键生成、校验并部署全部 5 档过滤器与 148 项本地语音音效到 POE2 文档目录。
    - 无需关闭游戏即可随时运行（游戏内点一下过滤器刷新或重新选择即生效）
    - MP3 采用体积+字节增量比对，已存在且一致的音频直接跳过，极速部署
    - 绝不删除、覆盖用户自建的其他 .filter 或其他音效文件
    """
    assets_dir = Path(assets_dir)
    target_dir = resolve_filter_dir(config_path=config_path, override=filter_dir)
    gen_res = generate_and_validate_filters(
        assets_dir=assets_dir,
        price_cache_dir=price_cache_dir,
        cache_root=cache_root,
        snapshot_only=snapshot_only,
        quiet=quiet,
    )
    gen_dir = Path(gen_res["out_dir"])

    target_dir.mkdir(parents=True, exist_ok=True)
    sfx_src_dir = assets_dir / "mix_sfx"
    sfx_dst_dir = target_dir / "mix_sfx"
    sfx_dst_dir.mkdir(parents=True, exist_ok=True)

    # 1. 原子部署 5 档托管过滤器（仅写入 POE2_Mix_*.filter，不动任何用户自建过滤）
    filters_updated: list[str] = []
    filters_unchanged: list[str] = []
    for finfo in gen_res["build"]["files"]:
        fname = finfo["filename"]
        src_f = gen_dir / fname
        dst_f = target_dir / fname
        if dst_f.is_file() and dst_f.stat().st_size == src_f.stat().st_size and dst_f.read_bytes() == src_f.read_bytes():
            filters_unchanged.append(fname)
        else:
            _atomic_copy_file(src_f, dst_f)
            filters_updated.append(fname)

    # 2. 增量同步 148 项 mix_sfx 音效（仅复制缺失或字节不一致的 MP3）
    sfx_copied = 0
    sfx_skipped = 0
    managed_sfx = get_managed_sfx_filenames(assets_dir)
    for fname in managed_sfx:
        src_p = sfx_src_dir / fname
        dst_p = sfx_dst_dir / fname
        if dst_p.is_file() and dst_p.stat().st_size == src_p.stat().st_size and dst_p.read_bytes() == src_p.read_bytes():
            sfx_skipped += 1
        else:
            _atomic_copy_file(src_p, dst_p)
            sfx_copied += 1

    # 3. 落盘安装状态记录到 cache/
    state_payload = {
        "installed_at": datetime.now().isoformat(timespec="seconds"),
        "target_dir": str(target_dir),
        "price_source": gen_res["build"]["source"],
        "league": gen_res["build"]["league"],
        "fetched_at": gen_res["build"]["fetched_at"],
        "filters_count": len(gen_res["build"]["files"]),
        "sfx_total": len(managed_sfx),
        "sim_passed": gen_res["validation"]["sim_passed"],
        "sim_total": gen_res["validation"]["sim_total"],
    }
    try:
        config.atomic_write_json(Path(cache_root) / "filter_install_state.json", state_payload)
    except Exception:
        pass

    return {
        "status": "ok",
        "target_dir": str(target_dir),
        "generated_dir": str(gen_dir),
        "filters_total": len(gen_res["build"]["files"]),
        "filters_updated": filters_updated,
        "filters_unchanged": filters_unchanged,
        "sfx_total": len(managed_sfx),
        "sfx_copied": sfx_copied,
        "sfx_skipped": sfx_skipped,
        "price_source": gen_res["build"]["source"],
        "league": gen_res["build"]["league"],
        "fetched_at": gen_res["build"]["fetched_at"],
        "priced_items": gen_res["build"]["priced_items"],
        "sim_passed": gen_res["validation"]["sim_passed"],
        "sim_total": gen_res["validation"]["sim_total"],
        "warnings": gen_res["validation"]["warnings"],
    }


def uninstall_managed_filters_and_audio(
    *,
    filter_dir: Path | str | None = None,
    assets_dir: Path = config.ASSETS_FILTER_DIR,
    config_path: Path = config.CONFIG_PATH,
) -> dict[str, Any]:
    """
    安全卸载本工具箱托管的 5 档 POE2_Mix_*.filter 与 mix_sfx/*.mp3。
    绝不删除用户自建的其他 .filter 或用户自己放进 mix_sfx/ 的其他文件。
    """
    assets_dir = Path(assets_dir)
    target_dir = resolve_filter_dir(config_path=config_path, override=filter_dir)
    removed_filters: list[str] = []
    removed_sfx = 0
    removed_sfx_dir = False

    if target_dir.is_dir():
        for fname in get_managed_filter_filenames(assets_dir):
            fp = target_dir / fname
            if fp.is_file():
                fp.unlink()
                removed_filters.append(fname)

        sfx_dst_dir = target_dir / "mix_sfx"
        if sfx_dst_dir.is_dir():
            for fname in get_managed_sfx_filenames(assets_dir):
                fp = sfx_dst_dir / fname
                if fp.is_file():
                    fp.unlink()
                    removed_sfx += 1
            # 仅当 mix_sfx 目录已空时清理目录本身
            try:
                if not any(sfx_dst_dir.iterdir()):
                    sfx_dst_dir.rmdir()
                    removed_sfx_dir = True
            except OSError:
                pass

    return {
        "status": "uninstalled" if (removed_filters or removed_sfx) else "nothing_to_remove",
        "target_dir": str(target_dir),
        "removed_filters": removed_filters,
        "removed_sfx_count": removed_sfx,
        "removed_sfx_dir": removed_sfx_dir,
    }

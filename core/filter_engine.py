"""
POE2 1.0 AA 混合掉落过滤器 + 151 项四源简体中文语音统一管理引擎：
- 通过 Win32 SHGetKnownFolderPath(FOLDERID_Documents) 定位真实「文档\\My Games\\Path of Exile 2」
  （完美兼容 OneDrive 重定向与自定义文档盘，64 位指针安全释放）
- 实时联动工具箱 cache\\price_cache\\<league>\\prices.csv 生成 5 档 AA_1..5_*.filter（无缓存/断网自动回退内置快照）
- 部署前先在临时暂存目录完成生成 + 全量语法/WCAG/1.0.0c底材/确定性模拟掉落校验，0 错误才原子晋升到 cache/ 并落盘
- SHA256 指纹保护 + retired_official_sha256s：旧版官方音频自动升级替换，用户自定义的 AA音效/*.mp3 永久保留
- 自动平滑迁移清理旧版托管的 POE2_Mix_*.filter 与 mix_sfx/ 音频（同样保留用户自定义文件）
"""
from __future__ import annotations

import ctypes
from datetime import datetime
import hashlib
import json
import os
import shutil
import tempfile
from pathlib import Path
from typing import Any

from . import config
from .filter_vendor import build_filters as build_filters_mod
from .filter_vendor import validate_filters as validate_filters_mod

REQUIRED_FILTER_ASSETS: tuple[str, ...] = (
    "filter_config.json",
    "item_metadata_map.json",
    "price_snapshot.json",
    "sound_manifest.json",
)

_DEFAULT_SFX_FOLDER = "AA音效"
_LEGACY_FILTER_HEADER_MARKERS: tuple[str, ...] = (
    "# POE2 1.0 优化混合过滤器",
    "# POE2 1.0 AA 混合掉落过滤器",
)


# =============================================================================
# 1. Windows 过滤器目录探测与配置项读写
# =============================================================================
class _GUID(ctypes.Structure):
    _fields_ = [
        ("Data1", ctypes.c_uint32),
        ("Data2", ctypes.c_uint16),
        ("Data3", ctypes.c_uint16),
        ("Data4", ctypes.c_ubyte * 8),
    ]


# FOLDERID_Documents = {FDD39AD0-238F-46AF-ADB4-6C85480369C7}
_FOLDERID_DOCUMENTS = _GUID(
    0xFDD39AD0,
    0x238F,
    0x46AF,
    (ctypes.c_ubyte * 8)(0xAD, 0xB4, 0x6C, 0x85, 0x48, 0x03, 0x69, 0xC7),
)


def detect_windows_documents_dir() -> Path:
    """通过 Win32 SHGetKnownFolderPath(FOLDERID_Documents) 获取真实「文档」目录（兼容 OneDrive / 自定义盘符）。"""
    if os.name == "nt":
        try:
            shell32 = ctypes.windll.shell32
            ole32 = ctypes.windll.ole32
            shell32.SHGetKnownFolderPath.argtypes = [
                ctypes.POINTER(_GUID),
                ctypes.c_uint32,
                ctypes.c_void_p,
                ctypes.POINTER(ctypes.c_void_p),
            ]
            shell32.SHGetKnownFolderPath.restype = ctypes.c_long
            ole32.CoTaskMemFree.argtypes = [ctypes.c_void_p]
            ole32.CoTaskMemFree.restype = None

            p_path = ctypes.c_void_p()
            hr = shell32.SHGetKnownFolderPath(
                ctypes.byref(_FOLDERID_DOCUMENTS), 0, None, ctypes.byref(p_path)
            )
            try:
                if hr == 0 and p_path.value:
                    val = ctypes.wstring_at(p_path.value).strip()
                    if val:
                        return Path(val)
            finally:
                if p_path.value:
                    ole32.CoTaskMemFree(p_path)
        except Exception:
            pass

        # Fallback: OneDrive redirected Documents if present
        onedrive_docs = Path.home() / "OneDrive" / "Documents"
        if (onedrive_docs / "My Games" / "Path of Exile 2").is_dir():
            return onedrive_docs
    return Path.home() / "Documents"


def detect_default_poe2_filter_dir() -> Path:
    """返回默认 POE2 本地过滤器目录（<Documents>\\My Games\\Path of Exile 2）。"""
    return detect_windows_documents_dir() / "My Games" / "Path of Exile 2"


def _clean_dir_input(raw: Path | str | None) -> str:
    if raw is None:
        return ""
    s = str(raw).strip()
    if len(s) >= 2 and ((s[0] == '"' and s[-1] == '"') or (s[0] == "'" and s[-1] == "'")):
        s = s[1:-1].strip()
    return s


def resolve_filter_dir(
    *,
    config_path: Path = config.CONFIG_PATH,
    override: Path | str | None = None,
) -> Path:
    ov = _clean_dir_input(override)
    if ov:
        return Path(ov).expanduser().resolve()
    cfg = config.load_config(config_path)
    saved = _clean_dir_input(cfg.get("filter_dir"))
    if saved:
        try:
            return Path(saved).expanduser().resolve()
        except OSError:
            pass
    return detect_default_poe2_filter_dir()


def save_filter_dir(filter_dir: Path | str, *, config_path: Path = config.CONFIG_PATH) -> Path:
    cleaned = _clean_dir_input(filter_dir)
    if not cleaned:
        raise ValueError("过滤器目录路径不能为空")
    resolved = Path(cleaned).expanduser().resolve()
    cfg = config.load_config(config_path)
    cfg["filter_dir"] = str(resolved)
    config.save_config(cfg, config_path)
    return resolved


def is_auto_sync_enabled(config_path: Path = config.CONFIG_PATH) -> bool:
    """默认开启：执行 [1]每日同步 或 [2]一键安装/修复 时自动联动生成并部署 5 档过滤器与音效。"""
    cfg = config.load_config(config_path)
    return bool(cfg.get("filter_auto_sync", True))


def set_auto_sync_enabled(enabled: bool, config_path: Path = config.CONFIG_PATH) -> bool:
    cfg = config.load_config(config_path)
    cfg["filter_auto_sync"] = bool(enabled)
    config.save_config(cfg, config_path)
    return bool(enabled)


# =============================================================================
# 2. 内置资产完整性与已安装状态检测（严格只读，损坏 JSON 必失败）
# =============================================================================
def _file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def _same_dir_path(a: str | Path, b: str | Path) -> bool:
    try:
        pa = os.path.normcase(str(Path(a).resolve()))
        pb = os.path.normcase(str(Path(b).resolve()))
        return pa == pb
    except Exception:
        return os.path.normcase(str(a)) == os.path.normcase(str(b))


def _load_filter_config(assets_dir: Path = config.ASSETS_FILTER_DIR) -> dict[str, Any]:
    data = json.loads((Path(assets_dir) / "filter_config.json").read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("filter_config.json 顶层必须为 JSON 对象")
    return data


def _load_sound_manifest(assets_dir: Path = config.ASSETS_FILTER_DIR) -> dict[str, Any]:
    data = json.loads((Path(assets_dir) / "sound_manifest.json").read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("sound_manifest.json 顶层必须为 JSON 对象")
    return data


def get_sfx_folder_name(assets_dir: Path = config.ASSETS_FILTER_DIR) -> str:
    try:
        cfg = _load_filter_config(assets_dir)
        val = str(cfg.get("sfx_folder") or "").strip()
        if val and "/" not in val and "\\" not in val and ".." not in val and ":" not in val and "\x00" not in val:
            return val
    except Exception:
        pass
    return _DEFAULT_SFX_FOLDER


def get_managed_filter_filenames(assets_dir: Path = config.ASSETS_FILTER_DIR) -> list[str]:
    cfg = _load_filter_config(assets_dir)
    return [str(t["filename"]) for t in cfg.get("tiers", []) if isinstance(t, dict) and t.get("filename")]


def get_managed_sfx_filenames(assets_dir: Path = config.ASSETS_FILTER_DIR) -> list[str]:
    sfx_dir = Path(assets_dir) / get_sfx_folder_name(assets_dir)
    if not sfx_dir.is_dir():
        return []
    return sorted(p.name for p in sfx_dir.iterdir() if p.is_file() and p.suffix.lower() == ".mp3")


def inspect_filter_assets(assets_dir: Path = config.ASSETS_FILTER_DIR) -> dict[str, Any]:
    """严格核验工具箱内置 assets/filter/ 配置 JSON 与 AA音效/*.mp3 资产完整性（损坏 JSON 必报 ok=False）。"""
    assets_dir = Path(assets_dir)
    missing_json = [f for f in REQUIRED_FILTER_ASSETS if not (assets_dir / f).is_file()]
    malformed_json: list[str] = []

    sfx_folder = _DEFAULT_SFX_FOLDER
    cfg_obj: dict[str, Any] | None = None
    manifest_obj: dict[str, Any] | None = None

    for fname in REQUIRED_FILTER_ASSETS:
        if fname in missing_json:
            continue
        try:
            parsed = json.loads((assets_dir / fname).read_text(encoding="utf-8"))
            if not isinstance(parsed, dict):
                malformed_json.append(f"{fname}: not a JSON object")
                continue
            if fname == "filter_config.json":
                if not isinstance(parsed.get("tiers"), list) or not parsed["tiers"]:
                    malformed_json.append(f"{fname}: missing non-empty tiers")
                if not isinstance(parsed.get("palette"), dict) or not parsed["palette"]:
                    malformed_json.append(f"{fname}: missing non-empty palette")
                sf = str(parsed.get("sfx_folder") or "").strip()
                if not sf or "/" in sf or "\\" in sf or ".." in sf or ":" in sf or "\x00" in sf:
                    malformed_json.append(f"{fname}: invalid sfx_folder")
                else:
                    sfx_folder = sf
                    cfg_obj = parsed
            elif fname == "sound_manifest.json":
                entries = parsed.get("entries")
                if not isinstance(entries, dict) or not entries:
                    malformed_json.append(f"{fname}: missing non-empty entries")
                else:
                    manifest_obj = parsed
            elif fname == "item_metadata_map.json":
                if not isinstance(parsed.get("en_by_metadata"), dict) or not parsed["en_by_metadata"]:
                    malformed_json.append(f"{fname}: missing non-empty en_by_metadata")
        except Exception as exc:
            malformed_json.append(f"{fname}: {exc}")

    sfx_dir = assets_dir / sfx_folder
    sfx_files = (
        sorted(p.name for p in sfx_dir.iterdir() if p.is_file() and p.suffix.lower() == ".mp3" and p.stat().st_size > 0)
        if sfx_dir.is_dir()
        else []
    )
    sfx_set = set(sfx_files)

    expected_sfx: set[str] = set()
    missing_sfx: list[str] = []
    if manifest_obj is not None:
        # P1-8: 已退役（status/state == "retired" 或 retired: true）的清单条目不再要求磁盘文件存在
        def _is_retired_entry(meta: Any) -> bool:
            if not isinstance(meta, dict):
                return False
            if meta.get("retired") is True:
                return True
            st = str(meta.get("status") or meta.get("state") or "").strip().lower()
            return st == "retired"

        expected_sfx = {
            k for k, v in manifest_obj["entries"].items()
            if str(k).lower().endswith(".mp3") and not _is_retired_entry(v)
        }
        missing_sfx = sorted(name for name in expected_sfx if name not in sfx_set)

    ok = (
        (not missing_json)
        and (not malformed_json)
        and (cfg_obj is not None)
        and (manifest_obj is not None)
        and len(sfx_files) > 0
        and (not missing_sfx)
    )
    return {
        "ok": ok,
        "assets_dir": str(assets_dir),
        "sfx_folder": sfx_folder,
        "missing_json": missing_json,
        "malformed_json": malformed_json,
        "sfx_count": len(sfx_files),
        "expected_sfx_count": len(expected_sfx) or len(sfx_files),
        "missing_sfx": missing_sfx,
    }


def inspect_installed_filters(
    filter_dir: Path | str | None = None,
    *,
    assets_dir: Path = config.ASSETS_FILTER_DIR,
    cache_root: Path = config.CACHE_DIR,
    config_path: Path = config.CONFIG_PATH,
) -> dict[str, Any]:
    """只读检测目标 POE2 文档目录中本工具箱托管过滤器与 AA音效 的安装状态（含用户自改音效列表）。"""
    target_dir = resolve_filter_dir(config_path=config_path, override=filter_dir)
    assets_ok = inspect_filter_assets(assets_dir)
    sfx_folder = assets_ok["sfx_folder"]
    if not assets_ok["ok"]:
        return {
            "target_dir": str(target_dir),
            "target_dir_exists": target_dir.is_dir(),
            "assets_ok": False,
            "sfx_folder": sfx_folder,
            "installed_filters": 0,
            "expected_filters": 5,
            "installed_sfx": 0,
            "expected_sfx": assets_ok["expected_sfx_count"],
            "custom_sfx": [],
            "auto_sync_enabled": is_auto_sync_enabled(config_path),
        }

    cfg = _load_filter_config(assets_dir)
    managed_filters = get_managed_filter_filenames(assets_dir)
    managed_sfx = get_managed_sfx_filenames(assets_dir)
    sfx_dst = target_dir / sfx_folder

    present_filters = [f for f in managed_filters if (target_dir / f).is_file()]
    present_sfx = [f for f in managed_sfx if (sfx_dst / f).is_file()]
    custom_sfx = list_custom_sfx(
        filter_dir=target_dir,
        assets_dir=assets_dir,
        cache_root=cache_root,
        config_path=config_path,
    )

    legacy_filters = [
        f for f in cfg.get("legacy_filter_filenames", [])
        if (target_dir / f).is_file()
    ]
    legacy_sfx_dirs = [
        d for d in cfg.get("legacy_sfx_folders", [])
        if (target_dir / d).is_dir()
    ]
    return {
        "target_dir": str(target_dir),
        "target_dir_exists": target_dir.is_dir(),
        "assets_ok": True,
        "sfx_folder": sfx_folder,
        "installed_filters": len(present_filters),
        "expected_filters": len(managed_filters),
        "missing_filters": [f for f in managed_filters if f not in present_filters],
        "installed_sfx": len(present_sfx),
        "expected_sfx": len(managed_sfx),
        "custom_sfx": custom_sfx,
        "legacy_filters_present": legacy_filters,
        "legacy_sfx_dirs_present": legacy_sfx_dirs,
        "auto_sync_enabled": is_auto_sync_enabled(config_path),
    }


def list_custom_sfx(
    filter_dir: Path | str | None = None,
    *,
    assets_dir: Path = config.ASSETS_FILTER_DIR,
    cache_root: Path = config.CACHE_DIR,
    config_path: Path = config.CONFIG_PATH,
) -> list[dict[str, str]]:
    """列出目标 AA音效 目录中与当前官方/历史官方 SHA256 均不同的用户自改 MP3。"""
    assets_dir = Path(assets_dir)
    target_dir = resolve_filter_dir(config_path=config_path, override=filter_dir)
    sfx_folder = get_sfx_folder_name(assets_dir)
    sfx_dst = target_dir / sfx_folder
    if not sfx_dst.is_dir():
        return []
    manifest = _load_sound_manifest(assets_dir)
    entries: dict[str, Any] = manifest.get("entries") or {}
    retired_shas: set[str] = {
        str(h).strip().lower()
        for h in (manifest.get("retired_official_sha256s") or [])
        if str(h).strip()
    }
    prev_state = _load_install_state(cache_root)
    same_target = bool(prev_state.get("target_dir")) and _same_dir_path(prev_state["target_dir"], target_dir)
    prev_hashes: dict[str, str] = dict(prev_state.get("managed_sfx_hashes") or {}) if same_target else {}

    custom: list[dict[str, str]] = []
    for fname in get_managed_sfx_filenames(assets_dir):
        dst_p = sfx_dst / fname
        if not dst_p.is_file():
            continue
        official_sha = str((entries.get(fname) or {}).get("sha256") or "").lower()
        prev_sha = str(prev_hashes.get(fname) or "").lower()
        dst_sha = _file_sha256(dst_p).lower()
        if dst_sha == official_sha:
            continue
        if prev_sha and dst_sha == prev_sha:
            continue
        if dst_sha in retired_shas:
            continue
        custom.append({
            "filename": fname,
            "path": str(dst_p),
            "sha256": dst_sha,
            "official_sha256": official_sha,
        })
    return custom


def restore_single_sfx(
    name: str,
    *,
    filter_dir: Path | str | None = None,
    assets_dir: Path = config.ASSETS_FILTER_DIR,
    cache_root: Path = config.CACHE_DIR,
    config_path: Path = config.CONFIG_PATH,
) -> dict[str, Any]:
    """将单条官方 MP3 音频从工具箱内置 assets/filter/AA音效/ 恢复到目标过滤器目录。"""
    raw_name = str(name or "").strip()
    if not raw_name:
        raise ValueError("音频文件名不能为空")
    if "/" in raw_name or "\\" in raw_name or ".." in raw_name or ":" in raw_name or "\x00" in raw_name:
        raise ValueError(f"非法音频文件名（禁止路径穿越）：{raw_name}")
    fname = raw_name if raw_name.lower().endswith(".mp3") else f"{raw_name}.mp3"

    assets_dir = Path(assets_dir)
    cache_root = Path(cache_root)
    sfx_folder = get_sfx_folder_name(assets_dir)
    src_dir = (assets_dir / sfx_folder).resolve()
    src_p = (src_dir / fname).resolve()
    if src_p.parent != src_dir:
        raise ValueError(f"非法音频文件路径越界：{raw_name}")
    if not src_p.is_file():
        raise FileNotFoundError(f"官方音频清单中不存在：{fname}")

    target_dir = resolve_filter_dir(config_path=config_path, override=filter_dir)
    dst_dir = (target_dir / sfx_folder).resolve()
    dst_dir.mkdir(parents=True, exist_ok=True)
    dst_p = (dst_dir / fname).resolve()
    if dst_p.parent != dst_dir:
        raise ValueError(f"非法音频目标路径越界：{raw_name}")

    src_sha = _file_sha256(src_p).lower()
    prev_dst_sha = _file_sha256(dst_p).lower() if dst_p.is_file() else ""
    changed = (prev_dst_sha != src_sha)
    if changed:
        config.atomic_copy_file(src_p, dst_p)

    # Update install state hash if tracking the same target_dir
    state_path = cache_root / "filter_install_state.json"
    state = _load_install_state(cache_root)
    if state and state.get("target_dir") and _same_dir_path(state["target_dir"], target_dir):
        hashes = dict(state.get("managed_sfx_hashes") or {})
        hashes[fname] = src_sha
        state["managed_sfx_hashes"] = hashes
        try:
            config.atomic_write_json(state_path, state)
        except Exception:
            pass

    manifest = _load_sound_manifest(assets_dir)
    entry = (manifest.get("entries") or {}).get(fname) or {}
    return {
        "status": "restored" if changed else "already_official",
        "filename": fname,
        "source_pack": str(entry.get("source_pack") or ""),
        "target_path": str(dst_p),
        "sha256": src_sha,
        "changed": changed,
    }


# =============================================================================
# 3. 暂存生成、全量校验、SHA256 防覆盖部署、旧版迁移与安全卸载
# =============================================================================
def _load_install_state(cache_root: Path) -> dict[str, Any]:
    state_path = Path(cache_root) / "filter_install_state.json"
    if not state_path.is_file():
        return {}
    try:
        data = json.loads(state_path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _is_toolbox_generated_filter(path: Path) -> bool:
    try:
        head = path.read_bytes()[:512].decode("utf-8", errors="ignore")
        return any(m in head for m in _LEGACY_FILTER_HEADER_MARKERS)
    except OSError:
        return False


def _cleanup_legacy_artifacts(
    target_dir: Path,
    cfg: dict[str, Any],
    manifest: dict[str, Any],
) -> tuple[list[str], int, list[str]]:
    """
    安全清理旧版托管的 POE2_Mix_*.filter 与 mix_sfx/*.mp3：
    - 仅删除包含工具箱标准文件头的旧版 POE2_Mix_*.filter；
    - 仅删除文件名属于旧版清单且 SHA256 与官方内置音频一致（或属于已废弃 2 项维金音频）的 MP3，
      若用户在旧 mix_sfx 中自行替换过音频则原样保留！
    """
    removed_legacy_filters: list[str] = []
    removed_legacy_sfx = 0
    removed_legacy_dirs: list[str] = []

    if not target_dir.is_dir():
        return removed_legacy_filters, removed_legacy_sfx, removed_legacy_dirs

    for fname in cfg.get("legacy_filter_filenames", []):
        fp = target_dir / fname
        if fp.is_file() and _is_toolbox_generated_filter(fp):
            try:
                fp.unlink()
                removed_legacy_filters.append(fname)
            except OSError:
                pass

    legacy_map: dict[str, str] = manifest.get("legacy_ascii_to_cn") or {}
    legacy_pruned: set[str] = set(manifest.get("legacy_pruned_ascii") or [])
    entries: dict[str, Any] = manifest.get("entries") or {}
    # P0-SFX 重排：曼波纯声 42 条旧官方音频的 SHA256 已退役并记入 retired_official_sha256s，
    # 清理旧版 mix_sfx/*.mp3 时除 legacy_ascii_to_cn 映射外还要核对退役 SHA，
    # 避免音效替换后旧官方文件因 SHA 不再等于新清单而被误判为「用户自改」残留。
    retired_shas = {
        str(x).strip().lower()
        for x in (manifest.get("retired_official_sha256s") or [])
        if str(x).strip()
    }
    handled: set[str] = set()

    for old_folder in cfg.get("legacy_sfx_folders", []):
        old_dir = target_dir / old_folder
        if not old_dir.is_dir():
            continue
        for old_ascii, new_cn in legacy_map.items():
            fp = old_dir / old_ascii
            if not fp.is_file():
                continue
            handled.add(fp.name.lower())
            expected_sha = str((entries.get(new_cn) or {}).get("sha256") or "").lower()
            try:
                actual_sha = _file_sha256(fp).lower()
                if expected_sha and actual_sha != expected_sha and actual_sha not in retired_shas:
                    # User customized this legacy audio file -> preserve!
                    continue
                fp.unlink()
                removed_legacy_sfx += 1
            except OSError:
                pass
        for pruned_name in legacy_pruned:
            fp = old_dir / pruned_name
            if fp.is_file():
                try:
                    fp.unlink()
                    removed_legacy_sfx += 1
                except OSError:
                    pass
        # 扫尾：旧目录中文件名不在既有映射、但 SHA 命中退役官方清单的托管音频同样清理
        try:
            for fp in list(old_dir.iterdir()):
                if not fp.is_file() or fp.suffix.lower() != ".mp3":
                    continue
                if fp.name.lower() in handled:
                    continue
                try:
                    if _file_sha256(fp).lower() in retired_shas:
                        fp.unlink()
                        removed_legacy_sfx += 1
                except OSError:
                    pass
        except OSError:
            pass
        try:
            if not any(old_dir.iterdir()):
                old_dir.rmdir()
                removed_legacy_dirs.append(old_folder)
        except OSError:
            pass

    return removed_legacy_filters, removed_legacy_sfx, removed_legacy_dirs


def resolve_palette_name(config_path: Path = config.CONFIG_PATH, palette: str | None = None) -> str:
    """Old configurations may still refer to discontinued palettes."""
    return "neversink"


def generate_and_validate_filters(
    *,
    assets_dir: Path = config.ASSETS_FILTER_DIR,
    price_cache_dir: Path | None = None,
    expected_league: str | None = None,
    out_dir: Path | None = None,
    cache_root: Path = config.CACHE_DIR,
    config_path: Path = config.CONFIG_PATH,
    snapshot_only: bool = False,
    quiet: bool = True,
    palette: str | None = None,
) -> dict[str, Any]:
    """
    先在独立临时暂存目录生成 5 档 AA 混合过滤器并运行全量校验（语法/1.0.0c底材/物价与底色对比度/确定性模拟掉落），
    确认 0 错误后才原子晋升到 cache/generated_filters/，绝不把校验失败的半成品写入缓存！
    """
    assets_dir = Path(assets_dir)
    assets_status = inspect_filter_assets(assets_dir)
    if not assets_status["ok"]:
        raise FileNotFoundError(
            f"工具箱内置过滤器资产不完整或损坏：missing_json={assets_status['missing_json']}, "
            f"malformed_json={assets_status['malformed_json']}, "
            f"sfx_count={assets_status['sfx_count']}, missing_sfx={assets_status['missing_sfx'][:5]}"
        )

    cache_root = Path(cache_root)
    p_cache = Path(price_cache_dir) if price_cache_dir is not None else (cache_root / "price_cache")
    gen_dir = Path(out_dir) if out_dir is not None else (cache_root / "generated_filters")
    gen_dir.parent.mkdir(parents=True, exist_ok=True)

    league_hint = expected_league
    if not league_hint:
        try:
            league_hint = str(config.load_config(config_path).get("last_known_league") or "").strip() or None
        except Exception:
            league_hint = None

    pal_name = resolve_palette_name(config_path, palette)
    stage_dir = Path(tempfile.mkdtemp(prefix=".filters_stage_", dir=str(gen_dir.parent)))
    try:
        build_report = build_filters_mod.build_all_filters(
            assets_dir=assets_dir,
            price_cache_dir=p_cache,
            expected_league=league_hint,
            out_dir=stage_dir,
            snapshot_only=snapshot_only,
            update_snapshot=False,
            quiet=quiet,
            palette=pal_name,
        )
        val_report = validate_filters_mod.validate_all_filters(
            filter_dir=stage_dir,
            assets_dir=assets_dir,
            sfx_root=assets_dir,
            quiet=quiet,
            palette=pal_name,
        )
        if not val_report["ok"]:
            err_preview = "; ".join(val_report["errors"][:5])
            raise RuntimeError(
                f"过滤器自动校验未通过（{len(val_report['errors'])} 个错误），已中止部署：{err_preview}"
            )

        # Validation passed (0 errors) -> atomically promote staged files to gen_dir
        gen_dir.mkdir(parents=True, exist_ok=True)
        for finfo in build_report["files"]:
            fname = finfo["filename"]
            dst = gen_dir / fname
            config.atomic_copy_file(stage_dir / fname, dst)
            finfo["path"] = str(dst)

        report_src = stage_dir / "last_sync_report.json"
        if report_src.is_file():
            config.atomic_write_json(gen_dir / "last_sync_report.json", build_report)

        # Remove stale legacy POE2_Mix_*.filter files inside cache/generated_filters
        cfg = _load_filter_config(assets_dir)
        for old_f in cfg.get("legacy_filter_filenames", []):
            old_p = gen_dir / old_f
            if old_p.is_file():
                try:
                    old_p.unlink()
                except OSError:
                    pass
    finally:
        shutil.rmtree(stage_dir, ignore_errors=True)

    return {
        "out_dir": str(gen_dir),
        "build": build_report,
        "validation": val_report,
    }


def _copy_filters(gen_res, gen_dir, target_dir, prev_filters):
    # 1. 原子部署 5 档托管过滤器（仅写入 AA_*.filter，不动用户自建过滤）
    filters_updated: list[str] = []
    filters_unchanged: list[str] = []
    custom_filters: list[str] = []
    managed_filter_hashes: dict[str, str] = {}
    for finfo in gen_res["build"]["files"]:
        fname = finfo["filename"]
        src_f = gen_dir / fname
        dst_f = target_dir / fname
        src_sha = _file_sha256(src_f)
        current = _file_sha256(dst_f) if dst_f.is_file() else None
        if current == src_sha:
            filters_unchanged.append(fname)
        elif current and current != prev_filters.get(fname):
            custom_filters.append(fname)
            continue
        else:
            config.atomic_copy_file(src_f, dst_f)
            filters_updated.append(fname)
        managed_filter_hashes[fname] = src_sha

    return filters_updated, filters_unchanged, custom_filters, managed_filter_hashes


def refresh_market_filters(generated, target, cache_root):
    """Daily sync only changes managed filters, never audio or legacy files."""
    build = generated["build"]
    state = _load_install_state(cache_root)
    if not state.get("target_dir") or not _same_dir_path(state["target_dir"], target):
        state = {}
    previous = state.get("item_ranks", {}) if state.get("league") == build["league"] else {}
    current = build["item_ranks"]
    common = current.keys() & previous.keys()
    target.mkdir(parents=True, exist_ok=True)
    updated, unchanged, custom, hashes = _copy_filters(
        generated, Path(generated["out_dir"]), target, state.get("managed_filter_hashes", {})
    )
    state.update(schema_version=2, target_dir=str(target), installed_at=datetime.now().isoformat(timespec="seconds"),
                 managed_filter_hashes=hashes, filter_version=build["version"], item_ranks=current,
                 palette=build["palette"], price_source=build["source"], league=build["league"],
                 fetched_at=build["fetched_at"], filters_count=len(hashes))
    config.atomic_write_json(cache_root / "filter_install_state.json", state)
    return dict(updated=updated, unchanged=unchanged, custom=custom, compared=len(common),
                up=sum(current[n] > previous[n] for n in common),
                down=sum(current[n] < previous[n] for n in common))


def install_filters_and_audio(
    *,
    filter_dir: Path | str | None = None,
    assets_dir: Path = config.ASSETS_FILTER_DIR,
    price_cache_dir: Path | None = None,
    expected_league: str | None = None,
    cache_root: Path = config.CACHE_DIR,
    config_path: Path = config.CONFIG_PATH,
    snapshot_only: bool = False,
    overwrite_custom_sfx: bool = False,
    quiet: bool = True,
    palette: str | None = None,
) -> dict[str, Any]:
    """
    一键生成、校验并部署全部 5 档 AA_1..5_*.filter 与 151 项 AA音效/*.mp3 到 POE2 文档目录：
    - 无需关闭游戏即可随时运行（游戏内点一下过滤器刷新或重新选择即生效）
    - SHA256 增量与自定义语音保护：若玩家替换过 AA音效/<中文>.mp3，同步时自动跳过保留，绝不覆盖
    - 自动安全清理旧版托管的 POE2_Mix_*.filter 与 mix_sfx/*.mp3（保留用户自定义文件）
    """
    assets_dir = Path(assets_dir)
    cache_root = Path(cache_root)
    target_dir = resolve_filter_dir(config_path=config_path, override=filter_dir)
    gen_res = generate_and_validate_filters(
        assets_dir=assets_dir,
        price_cache_dir=price_cache_dir,
        expected_league=expected_league,
        cache_root=cache_root,
        config_path=config_path,
        snapshot_only=snapshot_only,
        quiet=quiet,
        palette=palette,
    )
    gen_dir = Path(gen_res["out_dir"])
    cfg = _load_filter_config(assets_dir)
    manifest = _load_sound_manifest(assets_dir)
    sfx_folder = get_sfx_folder_name(assets_dir)

    target_dir.mkdir(parents=True, exist_ok=True)
    sfx_src_dir = assets_dir / sfx_folder
    sfx_dst_dir = target_dir / sfx_folder
    sfx_dst_dir.mkdir(parents=True, exist_ok=True)

    prev_state = _load_install_state(cache_root)
    same_target = bool(prev_state.get("target_dir")) and _same_dir_path(prev_state["target_dir"], target_dir)
    prev_sfx_hashes: dict[str, str] = dict(prev_state.get("managed_sfx_hashes") or {}) if same_target else {}

    prev_filters = (prev_state.get("managed_filter_hashes") or {}) if same_target else {}
    filters_updated, filters_unchanged, custom_filters, managed_filter_hashes = _copy_filters(
        gen_res, gen_dir, target_dir, prev_filters
    )

    # 2. 增量同步 AA音效/*.mp3，旧官方 SHA256 自动升级，真实用户自改音频严格保留
    sfx_copied = 0
    sfx_skipped = 0
    sfx_retired_upgraded: list[str] = []
    sfx_user_preserved: list[str] = []
    managed_sfx_hashes: dict[str, str] = {}
    managed_sfx = get_managed_sfx_filenames(assets_dir)
    manifest_entries: dict[str, Any] = manifest.get("entries") or {}
    retired_shas: set[str] = {
        str(h).strip().lower()
        for h in (manifest.get("retired_official_sha256s") or [])
        if str(h).strip()
    }

    for fname in managed_sfx:
        src_p = sfx_src_dir / fname
        dst_p = sfx_dst_dir / fname
        src_sha = str((manifest_entries.get(fname) or {}).get("sha256") or "").lower()
        if not src_sha:
            src_sha = _file_sha256(src_p).lower()
        prev_sha = str(prev_sfx_hashes.get(fname) or "").lower()

        if dst_p.is_file():
            dst_sha = _file_sha256(dst_p).lower()
            if dst_sha == src_sha:
                sfx_skipped += 1
                managed_sfx_hashes[fname] = src_sha
                continue
            is_retired_official = bool(retired_shas and dst_sha in retired_shas)
            if not overwrite_custom_sfx and (dst_sha != prev_sha) and not is_retired_official:
                # File on disk differs from current official, last installed, AND all retired official hashes
                # -> Genuine user-customized audio! Preserve untouched!
                sfx_user_preserved.append(fname)
                managed_sfx_hashes[fname] = prev_sha or src_sha
                continue
            if is_retired_official and dst_sha != prev_sha:
                sfx_retired_upgraded.append(fname)

        config.atomic_copy_file(src_p, dst_p)
        sfx_copied += 1
        managed_sfx_hashes[fname] = src_sha

    # 3. 安全迁移清理旧版 POE2_Mix_*.filter 与 mix_sfx/
    legacy_filters_removed, legacy_sfx_removed, legacy_dirs_removed = _cleanup_legacy_artifacts(
        target_dir, cfg, manifest
    )

    # 4. 原子落盘安装状态与 SHA256 指纹到 cache/filter_install_state.json
    state_payload = {
        "schema_version": 2,
        "installed_at": datetime.now().isoformat(timespec="seconds"),
        "target_dir": str(target_dir),
        "sfx_folder": sfx_folder,
        "filter_version": cfg.get("version", ""),
        "item_ranks": gen_res["build"]["item_ranks"],
        "palette": gen_res["build"].get("palette", ""),
        "price_source": gen_res["build"]["source"],
        "league": gen_res["build"]["league"],
        "fetched_at": gen_res["build"]["fetched_at"],
        "filters_count": len(gen_res["build"]["files"]),
        "sfx_total": len(managed_sfx),
        "sim_passed": gen_res["validation"]["sim_passed"],
        "sim_total": gen_res["validation"]["sim_total"],
        "managed_filter_hashes": managed_filter_hashes,
        "managed_sfx_hashes": managed_sfx_hashes,
    }
    config.atomic_write_json(cache_root / "filter_install_state.json", state_payload)

    return {
        "status": "ok",
        "target_dir": str(target_dir),
        "generated_dir": str(gen_dir),
        "sfx_folder": sfx_folder,
        "filters_total": len(gen_res["build"]["files"]),
        "palette": gen_res["build"].get("palette", ""),
        "filters_updated": filters_updated,
        "custom_filters": custom_filters,
        "filters_unchanged": filters_unchanged,
        "sfx_total": len(managed_sfx),
        "sfx_copied": sfx_copied,
        "sfx_skipped": sfx_skipped,
        "sfx_retired_upgraded": sfx_retired_upgraded,
        "sfx_user_preserved": sfx_user_preserved,
        "legacy_filters_removed": legacy_filters_removed,
        "legacy_sfx_removed": legacy_sfx_removed,
        "legacy_dirs_removed": legacy_dirs_removed,
        "price_source": gen_res["build"]["source"],
        "league": gen_res["build"]["league"],
        "fetched_at": gen_res["build"]["fetched_at"],
        "priced_items": gen_res["build"]["priced_items"],
        "sim_passed": gen_res["validation"]["sim_passed"],
        "sim_total": gen_res["validation"]["sim_total"],
        "used_sfx_count": gen_res["validation"].get("used_sfx_count", len(managed_sfx)),
        "warnings": gen_res["validation"]["warnings"],
    }


def uninstall_managed_filters_and_audio(
    *,
    filter_dir: Path | str | None = None,
    assets_dir: Path = config.ASSETS_FILTER_DIR,
    cache_root: Path = config.CACHE_DIR,
    config_path: Path = config.CONFIG_PATH,
) -> dict[str, Any]:
    """
    安全卸载本工具箱托管的 5 档 AA_1..5_*.filter 与 AA音效/*.mp3（并清理旧版托管遗留）：
    - 绝不删除用户自建的其他 .filter 或放入 AA音效/ 的额外文件
    - 若某项 AA音效/<中文>.mp3 的 SHA256 与官方/上次工具箱安装指纹不一致（玩家自定义替换过），自动跳过保留！
    """
    assets_dir = Path(assets_dir)
    cache_root = Path(cache_root)
    target_dir = resolve_filter_dir(config_path=config_path, override=filter_dir)
    cfg = _load_filter_config(assets_dir)
    manifest = _load_sound_manifest(assets_dir)
    sfx_folder = get_sfx_folder_name(assets_dir)

    prev_state = _load_install_state(cache_root)
    same_target = bool(prev_state.get("target_dir")) and _same_dir_path(prev_state["target_dir"], target_dir)
    prev_sfx_hashes: dict[str, str] = dict(prev_state.get("managed_sfx_hashes") or {}) if same_target else {}
    manifest_entries: dict[str, Any] = manifest.get("entries") or {}

    prev_filters = (prev_state.get("managed_filter_hashes") or {}) if same_target else {}
    preserved_custom_filters: list[str] = []
    removed_filters: list[str] = []
    removed_sfx = 0
    preserved_custom_sfx: list[str] = []
    removed_sfx_dir = False

    if target_dir.is_dir():
        for fname in get_managed_filter_filenames(assets_dir):
            fp = target_dir / fname
            if fp.is_file():
                expected = prev_filters.get(fname)
                if not expected or _file_sha256(fp) != expected:
                    preserved_custom_filters.append(fname)
                    continue
                fp.unlink()
                removed_filters.append(fname)

        sfx_dst_dir = target_dir / sfx_folder
        if sfx_dst_dir.is_dir():
            sfx_src_dir = assets_dir / sfx_folder
            managed_names = sorted(
                set(get_managed_sfx_filenames(assets_dir)) | set(prev_sfx_hashes.keys())
            )
            for fname in managed_names:
                if Path(fname).name != fname:
                    continue
                fp = sfx_dst_dir / fname
                if not fp.is_file():
                    continue
                allowed_hashes: set[str] = set()
                m_sha = str((manifest_entries.get(fname) or {}).get("sha256") or "").lower()
                if m_sha:
                    allowed_hashes.add(m_sha)
                elif (sfx_src_dir / fname).is_file():
                    allowed_hashes.add(_file_sha256(sfx_src_dir / fname).lower())
                p_sha = str(prev_sfx_hashes.get(fname) or "").lower()
                if p_sha:
                    allowed_hashes.add(p_sha)
                for r_sha in (manifest.get("retired_official_sha256s") or []):
                    if str(r_sha).strip():
                        allowed_hashes.add(str(r_sha).strip().lower())

                dst_sha = _file_sha256(fp).lower()
                if not allowed_hashes or dst_sha not in allowed_hashes:
                    preserved_custom_sfx.append(fname)
                    continue
                fp.unlink()
                removed_sfx += 1
            try:
                if not any(sfx_dst_dir.iterdir()):
                    sfx_dst_dir.rmdir()
                    removed_sfx_dir = True
            except OSError:
                pass

        # Clean up any legacy POE2_Mix_* / mix_sfx managed files too
        leg_f, leg_s, _leg_d = _cleanup_legacy_artifacts(target_dir, cfg, manifest)
        removed_filters.extend(leg_f)
        removed_sfx += leg_s

    if same_target:
        state_path = cache_root / "filter_install_state.json"
        try:
            state_path.unlink(missing_ok=True)
        except OSError:
            pass

    return {
        "status": "uninstalled" if (removed_filters or removed_sfx) else "nothing_to_remove",
        "target_dir": str(target_dir),
        "sfx_folder": sfx_folder,
        "removed_filters": removed_filters,
        "preserved_custom_filters": preserved_custom_filters,
        "removed_sfx_count": removed_sfx,
        "preserved_custom_sfx": preserved_custom_sfx,
        "removed_sfx_dir": removed_sfx_dir,
    }

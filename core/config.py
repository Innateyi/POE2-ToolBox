"""
工具箱路径管理、配置读写、国际服游戏目录自动探测与版本指纹识别。
支持 Steam / Epic (Bundles2 架构)，不依赖 PATH 或外部命令行工具。
"""
from __future__ import annotations

import ctypes
from ctypes import wintypes
from dataclasses import dataclass, asdict
import json
import os
import re
import shutil
import stat
import string
import struct
import tempfile
import time
from pathlib import Path
from typing import Any

try:
    import winreg
except ImportError:  # pragma: no cover
    winreg = None


# =============================================================================
# 安装版目录模型（v4.0）：
#   - 程序安装目录（只读）：TOOLBOX_ROOT（POE2全能助手.exe / core / client\web / assets / patches / extension\dist / runtime）
#   - 用户数据目录（可写）：默认固定为 %LOCALAPPDATA%\POE2-ToolBox
#       内含 config.json / cache / backups / reports / logs / webview2_profile
#     - 开发与自动化测试一律通过环境变量 POE2_DATA_DIR 或 CLI 参数
#       --data-dir / --cache-root / --config-path / --backup-root 指向仓库内沙箱目录，
#       绝不写入真实 %LOCALAPPDATA%\POE2-ToolBox。
# =============================================================================
TOOLBOX_ROOT: Path = Path(__file__).resolve().parent.parent
CORE_DIR: Path = TOOLBOX_ROOT / "core"
PRICE_VENDOR_DIR: Path = CORE_DIR / "price_vendor"
FILTER_VENDOR_DIR: Path = CORE_DIR / "filter_vendor"
RUNTIME_DIR: Path = TOOLBOX_ROOT / "runtime"
PYTHON_DIR: Path = RUNTIME_DIR / "python"
PYTHON_EXE: Path = PYTHON_DIR / "poe_python.exe"
DOTNET_DIR: Path = RUNTIME_DIR / "dotnet"
DOTNET_EXE: Path = DOTNET_DIR / "dotnet.exe"
BUNDLE_EXTRACTOR_DIR: Path = RUNTIME_DIR / "BundleExtractor"
BUNDLE_EXTRACTOR_EXE: Path = BUNDLE_EXTRACTOR_DIR / "BundleExtractor.exe"
OODLE_DLL: Path = BUNDLE_EXTRACTOR_DIR / "oo2core.dll"
PATCH_BUNDLE3_DIR: Path = RUNTIME_DIR / "PatchBundle3"
PATCH_BUNDLE3_DLL: Path = PATCH_BUNDLE3_DIR / "PatchBundle3.dll"

PATCH_GAME_VERSION = "1.0.1"
PATCH_DIR: Path = TOOLBOX_ROOT / "patches" / PATCH_GAME_VERSION
PATCH_META_PATH: Path = PATCH_DIR / "patch_meta.json"
PATCH_ORIGINAL_DIR: Path = TOOLBOX_ROOT / "patches" / f"{PATCH_GAME_VERSION}_original"
PATCH_ORIGINAL_META_PATH: Path = PATCH_ORIGINAL_DIR / "patch_meta.json"
ASSETS_FONTS_DIR: Path = TOOLBOX_ROOT / "assets" / "fonts"
ASSETS_PRICE_DIR: Path = TOOLBOX_ROOT / "assets" / "price"
ASSETS_RULES_DIR: Path = TOOLBOX_ROOT / "assets" / "rules"
ASSETS_FILTER_DIR: Path = TOOLBOX_ROOT / "assets" / "filter"
ASSETS_I18N_DIR: Path = TOOLBOX_ROOT / "assets" / "i18n"
ASSETS_ICONS_DIR: Path = TOOLBOX_ROOT / "assets" / "icons"
ASSETS_OVERLAY_DIR: Path = TOOLBOX_ROOT / "assets" / "overlay"
PATCHES_DIR: Path = TOOLBOX_ROOT / "patches"
EXTENSION_DIST_DIR: Path = TOOLBOX_ROOT / "extension" / "dist"
VERSION_PATH: Path = TOOLBOX_ROOT / "version.json"
# 兼容：部分只读参考资料仍位于仓库 reports\（如 dict_stat_match.json）
REPO_REPORTS_DIR: Path = TOOLBOX_ROOT / "reports"


def default_data_dir() -> Path:
    """用户数据目录：优先 POE2_DATA_DIR（开发/沙箱隔离），否则 %LOCALAPPDATA%\\POE2-ToolBox。"""
    env_override = (os.environ.get("POE2_DATA_DIR") or "").strip()
    if env_override:
        return Path(env_override)
    local_app = (os.environ.get("LOCALAPPDATA") or "").strip()
    if not local_app:
        local_app = str(Path.home() / "AppData" / "Local")
    return Path(local_app) / "POE2-ToolBox"


def data_dir_layout(data_dir: Path | str | None = None) -> dict[str, Path]:
    """返回指定（或默认）数据目录下的标准子目录布局。"""
    base = Path(data_dir).expanduser() if data_dir else default_data_dir()
    return {
        "data_dir": base,
        "config_path": base / "config.json",
        "cache_root": base / "cache",
        "backup_root": base / "backups",
        "reports_dir": base / "reports",
        "logs_dir": base / "logs",
        "webview2_profile": base / "webview2_profile",
    }


DATA_DIR: Path = default_data_dir()
BACKUPS_DIR: Path = DATA_DIR / "backups"
CACHE_DIR: Path = DATA_DIR / "cache"
REPORTS_DIR: Path = DATA_DIR / "reports"
LOGS_DIR: Path = DATA_DIR / "logs"
WEBVIEW2_PROFILE_DIR: Path = DATA_DIR / "webview2_profile"
CONFIG_PATH: Path = DATA_DIR / "config.json"
LEGACY_PORTABLE_CONFIG_PATH: Path = TOOLBOX_ROOT / "config.json"


def detect_legacy_config(config_path: Path = CONFIG_PATH) -> Path | None:
    """探测程序安装目录中是否残留旧安装 config.json（仅只读探测，不自动写入）。"""
    legacy = LEGACY_PORTABLE_CONFIG_PATH
    if legacy.is_file() and not Path(config_path).is_file():
        return legacy
    return None

VALID_FONT_VARIANTS: tuple[str, ...] = ("sarasa", "original")

DEFAULT_CONFIG: dict[str, Any] = {
    "font_variant": "sarasa",
    "price_patch_currency": True,
    "price_patch_uniques": True,
    "price_patch_tablets": True,
    "price_patch_island_rumours": True,
    "unique_min_listing_count": 3,
    "unique_low_confidence_mode": "tilde",
    "filter_auto_sync": False,
    "filter_palette": "neversink",
    "price_unit_style": "abbr",
    "extension_sites": "trade2,poe_ninja,pobbin,poe2scout",
    "proxy_mode": "system",
    "custom_proxy": "",
    "clipboard_sample_capture": False,
    "overlay_dir": "",
}

DEFAULT_GITHUB_REPO = "Innateyi/POE2-ToolBox"
STEAM_POE2_APPID = "2694490"

_CJK_RE = re.compile(r"[\u4e00-\u9fff\u3400-\u4dbf]")
_OODLE_CACHE: dict[str, Any] = {}
_MAX_OODLE_CHUNK_SIZE = 64 * 1024 * 1024


def has_cjk(text: str) -> bool:
    """判断字符串是否包含任意中日韩统一表意文字（共享工具函数）。"""
    return bool(_CJK_RE.search(text or ""))


def is_epic_game_dir(game_dir: Path | str | None) -> bool:
    """判断目录是否为 Epic Games 客户端安装目录（不仅依赖路径文字，同时检测 .egstore 与 Epic 可执行文件）。"""
    if not game_dir:
        return False
    try:
        p = Path(game_dir)
        if (p / ".egstore").is_dir():
            return True
        for exe_name in ("PathOfExileEpic.exe", "PathOfExile_x64Epic.exe", "PathOfExileEGS.exe", "PathOfExile_x64EGS.exe"):
            if (p / exe_name).is_file():
                return True
        return "epic" in str(p).lower()
    except OSError:
        return False


def _replace_with_retry(src: Path, dst: Path, *, retries: int = 5, base_delay: float = 0.08) -> None:
    """带短退避重试的原子替换，缓解 Windows Defender / OneDrive 瞬时句柄占用。"""
    last_exc: OSError | None = None
    for attempt in range(max(1, retries)):
        try:
            os.replace(src, dst)
            return
        except PermissionError as exc:
            last_exc = exc
            if attempt + 1 < retries:
                time.sleep(base_delay * (2 ** attempt))
    if last_exc is not None:
        raise last_exc


def _safe_unlink(path: Path) -> None:
    try:
        path.unlink(missing_ok=True)
    except OSError:
        pass


def _ensure_writable_file(path: Path) -> None:
    try:
        os.chmod(path, stat.S_IWRITE | stat.S_IREAD)
    except OSError:
        pass


def atomic_copy_file(src: Path, dst: Path, *, retries: int = 5) -> None:
    """跨模块统一的原子文件复制（先复制到同目录临时文件再原子 os.replace，自动清除只读位且不吞原始异常）。"""
    src = Path(src)
    dst = Path(dst)
    dst.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{dst.name}.", suffix=".tmp", dir=str(dst.parent))
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        shutil.copy2(src, tmp_path)
        _ensure_writable_file(tmp_path)
        _replace_with_retry(tmp_path, dst, retries=retries)
    finally:
        _safe_unlink(tmp_path)


def atomic_write_bytes(path: Path, data: bytes, *, retries: int = 5) -> None:
    """原子写入二进制文件。"""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        tmp_path.write_bytes(data)
        _ensure_writable_file(tmp_path)
        _replace_with_retry(tmp_path, path, retries=retries)
    finally:
        _safe_unlink(tmp_path)


def atomic_write_text(
    path: Path,
    text: str,
    *,
    encoding: str = "utf-8",
    newline: str = "\n",
    retries: int = 5,
) -> None:
    """原子写入文本文件（默认统一 UTF-8 无 BOM + LF）。"""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        with tmp_path.open("w", encoding=encoding, newline=newline) as f:
            f.write(text)
        _ensure_writable_file(tmp_path)
        _replace_with_retry(tmp_path, path, retries=retries)
    finally:
        _safe_unlink(tmp_path)


# =============================================================================
# 配置文件读写（原子写入 + UTF-8 BOM 兼容 + 损坏备份兜底 + 防覆盖合并）
# =============================================================================
def atomic_write_json(path: Path, payload: Any) -> None:
    atomic_write_text(
        Path(path),
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
        newline="\n",
    )


def _backup_corrupt_config(config_path: Path) -> None:
    try:
        if not config_path.is_file():
            return
        stamp = time.strftime("%Y%m%d_%H%M%S", time.localtime())
        bak = config_path.with_name(f"{config_path.name}.corrupt.{stamp}.bak")
        if not bak.exists():
            shutil.copy2(config_path, bak)
    except OSError:
        pass


def load_config(config_path: Path = CONFIG_PATH, *, strict_io: bool = False) -> dict[str, Any]:
    merged = dict(DEFAULT_CONFIG)
    config_path = Path(config_path)
    if not config_path.is_file():
        return merged
    raw_text: str | None = None
    last_io_exc: OSError | None = None
    for attempt in range(5):
        try:
            raw_text = config_path.read_text(encoding="utf-8-sig")
            last_io_exc = None
            break
        except PermissionError as exc:
            last_io_exc = exc
            if attempt < 4:
                time.sleep(0.06 * (2 ** attempt))
        except OSError as exc:
            last_io_exc = exc
            break
    if last_io_exc is not None or raw_text is None:
        if strict_io and last_io_exc is not None:
            raise last_io_exc
        return merged
    try:
        data = json.loads(raw_text)
        if isinstance(data, dict):
            merged.update(data)
        else:
            _backup_corrupt_config(config_path)
    except Exception:
        _backup_corrupt_config(config_path)
    return merged


def save_config(data: dict[str, Any], config_path: Path = CONFIG_PATH) -> None:
    config_path = Path(config_path)
    merged = dict(DEFAULT_CONFIG)
    if isinstance(data, dict):
        merged.update(data)
    atomic_write_json(config_path, merged)


def update_config(patch: dict[str, Any], config_path: Path = CONFIG_PATH) -> dict[str, Any]:
    """重新读取磁盘最新配置并仅合并指定键值后原子落盘，避免跨进程/长耗时任务写回过期快照覆盖用户设置。"""
    config_path = Path(config_path)
    fresh = load_config(config_path, strict_io=True)
    if isinstance(patch, dict):
        fresh.update(patch)
    save_config(fresh, config_path)
    return fresh


def get_patch_dir(font_variant: str = "sarasa") -> Path:
    fv = (font_variant or "sarasa").strip().lower()
    if fv == "sarasa":
        return PATCH_DIR
    if fv == "original":
        return PATCH_ORIGINAL_DIR
    raise ValueError(f"不支持的字体版本：{font_variant!r}（仅支持 sarasa / original）")


def load_patch_meta(font_variant: str = "sarasa") -> dict[str, Any]:
    meta_path = get_patch_dir(font_variant) / "patch_meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    if meta["game_version"] != PATCH_GAME_VERSION or meta["font_variant"] != (font_variant or "sarasa").strip().lower():
        raise ValueError(f"补丁清单与目标版本或字体不匹配：{meta_path}")
    return meta


# =============================================================================
# 国际服游戏目录自动探测 (Steam / Epic Bundles2)
# =============================================================================
def is_valid_poe2_bundles2_dir(path: Path | str | None) -> bool:
    if not path:
        return False
    try:
        p = Path(str(path).strip().strip('"'))
        return p.is_dir() and (p / "Bundles2" / "_.index.bin").is_file()
    except OSError:
        return False


def _read_registry_str(root: int, subkey: str, value_name: str) -> str | None:
    if winreg is None:
        return None
    try:
        with winreg.OpenKey(root, subkey) as key:
            val, _ = winreg.QueryValueEx(key, value_name)
            return str(val).strip() if val else None
    except OSError:
        return None


def _parse_vdf_library_paths(vdf_path: Path) -> list[Path]:
    paths: list[Path] = []
    if not vdf_path.is_file():
        return paths
    try:
        text = vdf_path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return paths
    for line in text.splitlines():
        m = re.match(r'^\s*"(?:path|\d+)"\s+"([^"]+)"', line, flags=re.IGNORECASE)
        if m:
            raw = m.group(1).replace("\\\\", "\\").strip()
            if raw and (":" in raw or raw.startswith("\\")):
                paths.append(Path(raw))
    return paths


def detect_game_directories(saved_path: str | None = None) -> list[dict[str, str]]:
    """自动扫描 Steam 注册表、libraryfolders.vdf、Epic 清单及常见盘符，定位国际服 POE2。"""
    candidates: list[dict[str, str]] = []
    seen: set[str] = set()

    def add(p: Path | str | None, source: str) -> None:
        if not p:
            return
        try:
            cand = Path(str(p).strip().strip('"'))
            if cand.is_file():
                cand = cand.parent
            if not is_valid_poe2_bundles2_dir(cand):
                return
            resolved = str(cand.resolve())
            key = resolved.casefold()
            if key not in seen:
                seen.add(key)
                candidates.append({"path": resolved, "source": source})
        except OSError:
            return

    if saved_path:
        add(saved_path, "已保存配置 (config.json)")

    for env_key in ("POE2_GAME_DIR", "POE2_DIR"):
        add(os.environ.get(env_key), f"环境变量 {env_key}")

    # 1. Steam 注册表 + libraryfolders.vdf
    steam_roots: list[Path] = []
    if winreg is not None:
        for root, subkey, name in (
            (winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam", "SteamPath"),
            (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Valve\Steam", "InstallPath"),
            (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Valve\Steam", "InstallPath"),
        ):
            val = _read_registry_str(root, subkey, name)
            if val:
                steam_roots.append(Path(val))

    for env_pf in ("ProgramFiles(x86)", "ProgramFiles"):
        pf = os.environ.get(env_pf)
        if pf:
            steam_roots.append(Path(pf) / "Steam")

    steam_libs: list[Path] = []
    seen_roots: set[str] = set()
    seen_libs: set[str] = set()
    for sroot in steam_roots:
        try:
            rk = str(sroot.resolve()).casefold() if sroot.exists() else str(sroot).casefold()
        except OSError:
            continue
        if rk in seen_roots:
            continue
        seen_roots.add(rk)
        vdf_paths = _parse_vdf_library_paths(sroot / "steamapps" / "libraryfolders.vdf")
        vdf_paths.extend(_parse_vdf_library_paths(sroot / "config" / "libraryfolders.vdf"))
        for lib in [sroot] + vdf_paths:
            try:
                lk = str(lib.resolve()).casefold() if lib.exists() else str(lib).casefold()
            except OSError:
                continue
            if lk not in seen_libs and lib.is_dir():
                seen_libs.add(lk)
                steam_libs.append(lib)

    for lib in steam_libs:
        steamapps = lib / "steamapps"
        add(steamapps / "common" / "Path of Exile 2", "Steam 游戏库")
        acf = steamapps / f"appmanifest_{STEAM_POE2_APPID}.acf"
        if acf.is_file():
            try:
                txt = acf.read_text(encoding="utf-8", errors="ignore")
                m = re.search(r'(?im)^\s*"installdir"\s+"([^"]+)"', txt)
                if m:
                    add(steamapps / "common" / m.group(1), "Steam 清单 (appmanifest_2694490.acf)")
            except OSError:
                pass

    # 2. Epic Games Launcher 清单
    program_data = os.environ.get("ProgramData", r"C:\ProgramData")
    epic_manifests = Path(program_data) / "Epic" / "EpicGamesLauncher" / "Data" / "Manifests"
    if epic_manifests.is_dir():
        for item_file in epic_manifests.glob("*.item"):
            try:
                doc = json.loads(item_file.read_text(encoding="utf-8", errors="ignore"))
                disp = str(doc.get("DisplayName", ""))
                if re.search(r"(?i)Path\s+of\s+Exile\s*2", disp):
                    add(doc.get("InstallLocation"), "Epic 游戏清单")
            except Exception:
                continue

    # 3. 常见本地磁盘快速扫查（仅扫本地/可移动盘，避免在断连网络映射盘上卡顿）
    local_drives: list[str] = []
    try:
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.GetLogicalDrives.restype = wintypes.DWORD
        kernel32.GetDriveTypeW.argtypes = [wintypes.LPCWSTR]
        kernel32.GetDriveTypeW.restype = wintypes.UINT
        mask = int(kernel32.GetLogicalDrives())
        for idx, letter in enumerate(string.ascii_uppercase):
            if mask & (1 << idx):
                dtype = int(kernel32.GetDriveTypeW(f"{letter}:\\"))
                # DRIVE_REMOVABLE=2, DRIVE_FIXED=3
                if dtype in (2, 3):
                    local_drives.append(letter)
    except Exception:
        local_drives = ["C", "D", "E", "F", "G"]

    for letter in local_drives:
        drive = Path(f"{letter}:\\")
        if not drive.exists():
            continue
        for rel in (
            r"SteamLibrary\steamapps\common\Path of Exile 2",
            r"Steam\steamapps\common\Path of Exile 2",
            r"Program Files\Steam\steamapps\common\Path of Exile 2",
            r"Program Files (x86)\Steam\steamapps\common\Path of Exile 2",
            r"Games\Steam\steamapps\common\Path of Exile 2",
            r"Epic Games\PathOfExile2",
            r"Games\Path of Exile 2",
        ):
            add(drive / rel, f"常见盘符扫描 ({letter}:)")

    return candidates


def resolve_or_detect_game_dir(config_path: Path = CONFIG_PATH, *, persist: bool = True) -> Path | None:
    cfg = load_config(config_path)
    saved = cfg.get("game_dir")
    if is_valid_poe2_bundles2_dir(saved):
        return Path(saved).resolve()
    cands = detect_game_directories()
    if cands:
        found = Path(cands[0]["path"]).resolve()
        if persist:
            cfg["game_dir"] = str(found)
            save_config(cfg, config_path)
        return found
    return None


# =============================================================================
# Steam 清单与 _.index.bin 快速版本指纹探测
# =============================================================================
def parse_steam_appmanifest(game_dir: Path) -> dict[str, str] | None:
    """读取 Steam appmanifest_2694490.acf（严格只读），解析 buildid 等元数据并核对 installdir。"""
    game_dir = Path(game_dir).resolve()
    # 标准 Steam 结构：<steamapps>/common/<installdir> -> <steamapps>/appmanifest_2694490.acf
    candidates = [
        (game_dir.parent.parent / f"appmanifest_{STEAM_POE2_APPID}.acf", True),
        (game_dir.parent / f"appmanifest_{STEAM_POE2_APPID}.acf", False),
        (game_dir / f"appmanifest_{STEAM_POE2_APPID}.acf", False),
    ]
    for acf, require_installdir_match in candidates:
        if acf.is_file():
            try:
                text = acf.read_text(encoding="utf-8", errors="ignore")
            except OSError:
                continue
            info: dict[str, str] = {"manifest_path": str(acf)}
            for key in ("appid", "name", "buildid", "TargetBuildID", "LastUpdated", "installdir", "StateFlags"):
                m = re.search(rf'(?im)^\s*"{re.escape(key)}"\s+"([^"]*)"', text)
                if m:
                    info[key.lower()] = m.group(1).strip()
            inst = info.get("installdir", "")
            if require_installdir_match and inst and inst.casefold() != game_dir.name.casefold():
                # 防止 steamapps/common/Path of Exile 2_old 误继承正式版 buildid
                continue
            return info
    return None


def get_oodle_dll(oodle_dll_path: Path = OODLE_DLL) -> Any:
    """缓存并返回 oo2core.dll 句柄（避免反复加载 DLL）。"""
    key = str(Path(oodle_dll_path).resolve()).casefold()
    cached = _OODLE_CACHE.get(key)
    if cached is not None:
        return cached
    oodle = ctypes.WinDLL(str(oodle_dll_path))
    oodle.OodleLZ_Decompress.argtypes = [
        ctypes.c_void_p, ctypes.c_ssize_t,
        ctypes.c_void_p, ctypes.c_ssize_t,
        ctypes.c_int, ctypes.c_int, ctypes.c_int,
        ctypes.c_void_p, ctypes.c_ssize_t,
        ctypes.c_void_p, ctypes.c_void_p,
        ctypes.c_void_p, ctypes.c_ssize_t, ctypes.c_int,
    ]
    oodle.OodleLZ_Decompress.restype = ctypes.c_ssize_t
    _OODLE_CACHE[key] = oodle
    return oodle


def decompress_oodle_bundle(data: bytes, *, oodle_dll_path: Path = OODLE_DLL) -> bytes:
    """
    统一且带完整边界校验的 POE2 Bundles2 Oodle 解压器（供 bundles.py 等复用）。
    严格防范截断包导致原生 C 层越界读。
    """
    if len(data) < 60:
        raise ValueError(f"Bundle 文件头损坏（不足 60 字节，实际 {len(data)} 字节）")
    uncomp_size, _total_payload, head_payload = struct.unpack_from("<III", data, 0)
    _enc, _unk10, _uncomp2, _pay2, nchunks, chunk_size = struct.unpack_from("<IIQQII", data, 12)
    if chunk_size <= 0 or chunk_size > _MAX_OODLE_CHUNK_SIZE:
        raise ValueError(f"Bundle chunk_size 非法：{chunk_size}")
    if uncomp_size > 1024 * 1024 * 1024:
        raise ValueError(f"Bundle uncomp_size 超出安全上限：{uncomp_size}")
    table_end = 60 + 4 * nchunks
    if table_end > len(data):
        raise ValueError(f"Bundle chunk 表截断：{table_end} > {len(data)}")
    if table_end != 12 + head_payload:
        raise ValueError(f"Bundle 头部偏移不一致：{table_end} != {12 + head_payload}")
    chunk_sizes = struct.unpack_from(f"<{nchunks}I", data, 60)

    oodle = get_oodle_dll(oodle_dll_path)
    out = bytearray(uncomp_size)
    out_buf = (ctypes.c_char * chunk_size)()
    pos = table_end
    out_pos = 0
    for idx, csz in enumerate(chunk_sizes):
        if pos + csz > len(data):
            raise ValueError(f"Bundle chunk {idx} 数据截断：{pos + csz} > {len(data)}")
        if out_pos >= uncomp_size:
            raise ValueError(f"Bundle chunk {idx} 超出声明解压长度：{uncomp_size}")
        comp = data[pos : pos + csz]
        pos += csz
        expected = min(chunk_size, uncomp_size - out_pos)
        res = oodle.OodleLZ_Decompress(
            comp, csz, out_buf, expected,
            1, 0, 0, None, 0, None, None, None, 0, 3,
        )
        if res != expected:
            raise RuntimeError(f"Oodle 解压 chunk {idx} 失败：{res} != {expected}")
        out[out_pos : out_pos + expected] = out_buf[:expected]
        out_pos += expected
    if out_pos != uncomp_size:
        raise RuntimeError(f"Bundle 解压总长度不完整：{out_pos} != {uncomp_size}")
    return bytes(out)


def read_index_header_counts(index_bin_path: Path, oodle_dll_path: Path = OODLE_DLL) -> tuple[int, int]:
    """
    快速解析 _.index.bin 头部，仅解压开头数个 chunk 即可读取 (bundle_count, file_count)，
    无需解压完整 ~200MB 索引（耗时约 10~30ms）。
    """
    oodle = get_oodle_dll(oodle_dll_path)

    with Path(index_bin_path).open("rb") as f:
        head = f.read(60)
        if len(head) < 60:
            raise ValueError(f"_.index.bin 文件头损坏（不足 60 字节）：{index_bin_path}")
        uncomp_size, _total_payload, head_payload = struct.unpack_from("<III", head, 0)
        _enc, _unk10, _uncomp2, _pay2, nchunks, chunk_size = struct.unpack_from("<IIQQII", head, 12)
        if chunk_size <= 0 or chunk_size > _MAX_OODLE_CHUNK_SIZE:
            raise ValueError(f"_.index.bin chunk_size 非法：{chunk_size}")
        if nchunks > 100000:
            raise ValueError(f"_.index.bin chunk 数量异常：{nchunks}")
        chunk_table_bytes = f.read(4 * nchunks)
        if len(chunk_table_bytes) < 4 * nchunks:
            raise ValueError("_.index.bin chunk 表截断")
        chunk_sizes = struct.unpack_from(f"<{nchunks}I", chunk_table_bytes, 0)
        payload_offset = 60 + 4 * nchunks
        if payload_offset != 12 + head_payload:
            raise ValueError(f"_.index.bin 头部偏移不一致：{payload_offset} != {12 + head_payload}")

        raw = bytearray()
        out_buf = (ctypes.c_char * chunk_size)()
        out_pos = 0
        chunk_idx = 0

        def ensure_bytes(needed: int) -> None:
            nonlocal out_pos, chunk_idx
            while len(raw) < needed:
                if chunk_idx >= nchunks or out_pos >= uncomp_size:
                    raise ValueError("_.index.bin 数据不足，无法读取完整头部")
                csz = chunk_sizes[chunk_idx]
                comp = f.read(csz)
                if len(comp) != csz:
                    raise ValueError(f"_.index.bin chunk {chunk_idx} 读取截断")
                expected = min(chunk_size, uncomp_size - out_pos)
                if expected <= 0:
                    raise ValueError("_.index.bin 剩余解压长度异常")
                res = oodle.OodleLZ_Decompress(
                    comp, csz, out_buf, expected,
                    1, 0, 0, None, 0, None, None, None, 0, 3
                )
                if res != expected:
                    raise RuntimeError(f"Oodle 解压 _.index.bin chunk {chunk_idx} 失败：{res} != {expected}")
                raw.extend(out_buf[:expected])
                out_pos += expected
                chunk_idx += 1

        ensure_bytes(4)
        bundle_count, = struct.unpack_from("<I", raw, 0)
        pos = 4
        for _ in range(bundle_count):
            ensure_bytes(pos + 4)
            nlen, = struct.unpack_from("<I", raw, pos)
            pos += 4
            ensure_bytes(pos + nlen + 4)
            pos += nlen + 4
        ensure_bytes(pos + 4)
        file_count, = struct.unpack_from("<I", raw, pos)
        return bundle_count, file_count


@dataclass
class GameVersionInfo:
    game_dir: str
    client_platform: str
    buildid: str | None
    index_bundle_count: int
    index_file_count: int
    baseitems_row_count: int | None
    baseitems_row_size: int | None
    baseitems_metadata_sha256: str | None
    is_patch_exact: bool
    lock_reasons: list[str]
    version_tag: str
    manifest_path: str | None = None
    target_buildid: str | None = None

    @property
    def buildid_key(self) -> str:
        return f"b{self.buildid}" if self.buildid else f"f{self.index_file_count}"

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["buildid_key"] = self.buildid_key
        return d


def detect_game_version(
    game_dir: Path,
    *,
    baseitems_sig: dict[str, Any] | None = None,
    baseitems_check_error: str | None = None,
    require_baseitems_sig: bool = False,
) -> GameVersionInfo:
    """
    综合判定当前游戏客户端版本指纹（对 1.0.1 覆写锁采用 fail-closed 策略）：
      1. Steam appmanifest_2694490.acf 的 buildid 与 TargetBuildID
      2. Bundles2\\_.index.bin 的精确 file_count 与 bundle_count
      3. BaseItemTypes.datc64 的 row_count / row_size / metadata_paths_sha256 结构签名
    注：即使 patches/1.0.1/patch_meta.json 缺失，本函数仍正常返回基础指纹（仅锁定 is_patch_exact=False），
    绝不阻塞日常物价同步、备份与跨版本增量修复。
    """
    game_dir = Path(game_dir).resolve()
    index_bin = game_dir / "Bundles2" / "_.index.bin"
    if not index_bin.is_file():
        raise FileNotFoundError(f"找不到 Bundles2\\_.index.bin：{index_bin}")

    acf = parse_steam_appmanifest(game_dir)
    buildid = acf.get("buildid") if acf else None
    target_buildid = acf.get("targetbuildid") if acf else None
    manifest_path = acf.get("manifest_path") if acf else None
    platform = "Steam" if acf else ("Epic" if is_epic_game_dir(game_dir) else "Bundles2")

    bundle_count, file_count = read_index_header_counts(index_bin)

    bi_rc = int(baseitems_sig["row_count"]) if baseitems_sig and "row_count" in baseitems_sig else None
    bi_rs = int(baseitems_sig["row_size"]) if baseitems_sig and "row_size" in baseitems_sig else None
    bi_msha = str(baseitems_sig["metadata_paths_sha256"]) if baseitems_sig and "metadata_paths_sha256" in baseitems_sig else None

    reasons: list[str] = []
    meta: dict[str, Any] | None = None
    try:
        meta = load_patch_meta()
    except Exception as exc:
        reasons.append(f"缺少或无法解析 1.0.1 patch_meta.json（已锁定禁止整包覆写）：{exc}")

    if meta is not None:
        exp_buildid = str(meta["steam_buildid"])
        compat_buildids = {exp_buildid} | {str(x) for x in meta.get("compatible_steam_buildids", []) if str(x).strip()}
        exp_file_count = int(meta["index_file_count"])
        exp_bundle_count = int(meta["index_bundle_count"]) if meta.get("index_bundle_count") is not None else None
        exp_bi = meta["baseitemtypes_signature"]

        if buildid is not None and buildid not in compat_buildids:
            compat_label = "/".join(sorted(compat_buildids))
            reasons.append(f"Steam buildid 不匹配：当前 {buildid}，1.0.1 兼容版本 {compat_label}")
        if (
            target_buildid
            and target_buildid != "0"
            and buildid
            and target_buildid != buildid
        ):
            reasons.append(f"检测到 Steam 存在待完成的客户端更新（TargetBuildID={target_buildid} != {buildid}）")
        if file_count != exp_file_count:
            reasons.append(f"_.index.bin 文件总数不匹配：当前 {file_count}，1.0.1 预期 {exp_file_count}")
        if exp_bundle_count is not None and bundle_count != exp_bundle_count:
            # PatchBundle3 增量写入会在 Bundles2\LibGGPK3\ 下追加外置卷（如 0.bundle.bin），使卷数严格增加对应个，
            # 属于合法 1.0.1 已打补丁/物价状态；仅当扣除实际存在的 LibGGPK3 卷数后仍不匹配时才判为版本变更。
            libggpk3_dir = game_dir / "Bundles2" / "LibGGPK3"
            libggpk3_bundles = (
                sum(1 for p in libggpk3_dir.rglob("*.bundle.bin") if p.is_file())
                if libggpk3_dir.is_dir()
                else 0
            )
            if not (libggpk3_bundles > 0 and bundle_count == exp_bundle_count + libggpk3_bundles):
                reasons.append(f"_.index.bin 卷数不匹配：当前 {bundle_count}，1.0.1 预期 {exp_bundle_count}")

        if baseitems_check_error:
            reasons.append(f"BaseItemTypes 结构指纹校验失败（已安全锁定）：{baseitems_check_error}")
        elif require_baseitems_sig and (bi_rc is None or bi_rs is None or bi_msha is None):
            reasons.append("缺少 BaseItemTypes 结构指纹，无法确认是否为 1.0.1（已安全锁定）")
        else:
            if bi_rc is not None and bi_rc != int(exp_bi["row_count"]):
                reasons.append(f"BaseItemTypes 行数不匹配：当前 {bi_rc}，1.0.1 预期 {exp_bi['row_count']}")
            if bi_rs is not None and bi_rs != int(exp_bi["row_size"]):
                reasons.append(f"BaseItemTypes 行宽不匹配：当前 {bi_rs}，1.0.1 预期 {exp_bi['row_size']}")
            if bi_msha is not None and bi_msha != str(exp_bi["metadata_paths_sha256"]):
                reasons.append("BaseItemTypes 元数据路径指纹不匹配 1.0.1")

    is_exact = len(reasons) == 0
    ver_name = "v1.0.1" if is_exact else "vUpdated"
    bid_part = f"b{buildid}" if buildid else f"f{file_count}"
    version_tag = f"{ver_name}_{bid_part}"

    return GameVersionInfo(
        game_dir=str(game_dir),
        client_platform=platform,
        buildid=buildid,
        index_bundle_count=bundle_count,
        index_file_count=file_count,
        baseitems_row_count=bi_rc,
        baseitems_row_size=bi_rs,
        baseitems_metadata_sha256=bi_msha,
        is_patch_exact=is_exact,
        lock_reasons=reasons,
        version_tag=version_tag,
        manifest_path=manifest_path,
        target_buildid=target_buildid,
    )

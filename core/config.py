"""
工具箱路径管理、配置读写、国际服游戏目录自动探测与版本指纹识别。
支持 Steam / Epic (Bundles2 架构)，不依赖 PATH 或外部命令行工具。
"""
from __future__ import annotations

import ctypes
from dataclasses import dataclass, asdict
import json
import os
import re
import string
import struct
import tempfile
from pathlib import Path
from typing import Any

try:
    import winreg
except ImportError:  # pragma: no cover
    winreg = None


# =============================================================================
# 便携目录常量（全部相对于工具箱根目录定位，随目录拷贝即用）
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

PATCHES_1_0_0C_DIR: Path = TOOLBOX_ROOT / "patches" / "1.0.0c"
PATCH_1_0_0C_META_PATH: Path = PATCHES_1_0_0C_DIR / "patch_meta.json"
ASSETS_FONTS_DIR: Path = TOOLBOX_ROOT / "assets" / "fonts"
ASSETS_RULES_DIR: Path = TOOLBOX_ROOT / "assets" / "rules"
ASSETS_FILTER_DIR: Path = TOOLBOX_ROOT / "assets" / "filter"
BACKUPS_DIR: Path = TOOLBOX_ROOT / "backups"
CACHE_DIR: Path = TOOLBOX_ROOT / "cache"
REPORTS_DIR: Path = TOOLBOX_ROOT / "reports"
CONFIG_PATH: Path = TOOLBOX_ROOT / "config.json"
VERSION_PATH: Path = TOOLBOX_ROOT / "version.json"

DEFAULT_GITHUB_REPO = "Innateyi/POE2-ToolBox"
STEAM_POE2_APPID = "2694490"
EXPECTED_1_0_0C_BUILDID = "27464856"
EXPECTED_1_0_0C_COMPAT_BUILDIDS = ("27464856", "27491293")
EXPECTED_1_0_0C_FILE_COUNT = 4915200


# =============================================================================
# 配置文件读写（原子写入）
# =============================================================================
def atomic_write_json(path: Path, payload: Any) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        tmp_path.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        os.replace(tmp_path, path)
    finally:
        tmp_path.unlink(missing_ok=True)


def load_config(config_path: Path = CONFIG_PATH) -> dict[str, Any]:
    if not config_path.is_file():
        return {}
    try:
        data = json.loads(config_path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_config(data: dict[str, Any], config_path: Path = CONFIG_PATH) -> None:
    atomic_write_json(config_path, data)


def load_patch_1_0_0c_meta() -> dict[str, Any]:
    return json.loads(PATCH_1_0_0C_META_PATH.read_text(encoding="utf-8"))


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
    seen_libs: set[str] = set()
    for sroot in steam_roots:
        for lib in [sroot] + _parse_vdf_library_paths(sroot / "steamapps" / "libraryfolders.vdf"):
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

    # 3. 常见盘符快速扫查
    for letter in string.ascii_uppercase:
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


def resolve_or_detect_game_dir(config_path: Path = CONFIG_PATH) -> Path | None:
    cfg = load_config(config_path)
    saved = cfg.get("game_dir")
    if is_valid_poe2_bundles2_dir(saved):
        return Path(saved).resolve()
    cands = detect_game_directories()
    if cands:
        found = Path(cands[0]["path"]).resolve()
        cfg["game_dir"] = str(found)
        save_config(cfg, config_path)
        return found
    return None


# =============================================================================
# Steam 清单与 _.index.bin 快速版本指纹探测
# =============================================================================
def parse_steam_appmanifest(game_dir: Path) -> dict[str, str] | None:
    """读取 Steam appmanifest_2694490.acf（严格只读），解析 buildid 等元数据。"""
    game_dir = Path(game_dir).resolve()
    # 标准 Steam 结构：<steamapps>/common/<installdir> -> <steamapps>/appmanifest_2694490.acf
    candidates = [
        game_dir.parent.parent / f"appmanifest_{STEAM_POE2_APPID}.acf",
        game_dir.parent / f"appmanifest_{STEAM_POE2_APPID}.acf",
        game_dir / f"appmanifest_{STEAM_POE2_APPID}.acf",
    ]
    for acf in candidates:
        if acf.is_file():
            try:
                text = acf.read_text(encoding="utf-8", errors="ignore")
            except OSError:
                continue
            info: dict[str, str] = {"manifest_path": str(acf)}
            for key in ("appid", "name", "buildid", "TargetBuildID", "LastUpdated", "installdir"):
                m = re.search(rf'(?im)^\s*"{re.escape(key)}"\s+"([^"]*)"', text)
                if m:
                    info[key.lower()] = m.group(1).strip()
            return info
    return None


def read_index_header_counts(index_bin_path: Path, oodle_dll_path: Path = OODLE_DLL) -> tuple[int, int]:
    """
    快速解析 _.index.bin 头部，仅解压开头数个 chunk 即可读取 (bundle_count, file_count)，
    无需解压完整 ~200MB 索引（耗时约 10~30ms）。
    """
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

    with Path(index_bin_path).open("rb") as f:
        head = f.read(60)
        if len(head) < 60:
            raise ValueError(f"_.index.bin 文件头损坏（不足 60 字节）：{index_bin_path}")
        uncomp_size, _total_payload, head_payload = struct.unpack_from("<III", head, 0)
        _enc, _unk10, _uncomp2, _pay2, nchunks, chunk_size = struct.unpack_from("<IIQQII", head, 12)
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
                if chunk_idx >= nchunks:
                    raise ValueError("_.index.bin 数据不足，无法读取完整头部")
                csz = chunk_sizes[chunk_idx]
                comp = f.read(csz)
                if len(comp) != csz:
                    raise ValueError(f"_.index.bin chunk {chunk_idx} 读取截断")
                expected = min(chunk_size, uncomp_size - out_pos)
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
    is_1_0_0c_exact: bool
    lock_reasons: list[str]
    version_tag: str
    manifest_path: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def detect_game_version(
    game_dir: Path,
    *,
    baseitems_sig: dict[str, Any] | None = None,
) -> GameVersionInfo:
    """
    综合判定当前游戏客户端版本指纹：
      1. Steam appmanifest_2694490.acf 的 buildid（不依赖为空的 PathOfExileSteam.exe FileVersion！）
      2. Bundles2\\_.index.bin 的精确 file_count
      3. 可选 BaseItemTypes.datc64 的 row_count / row_size / metadata_paths_sha256 结构签名
    """
    game_dir = Path(game_dir).resolve()
    index_bin = game_dir / "Bundles2" / "_.index.bin"
    if not index_bin.is_file():
        raise FileNotFoundError(f"找不到 Bundles2\\_.index.bin：{index_bin}")

    meta = load_patch_1_0_0c_meta()
    exp_buildid = str(meta["steam_buildid"])
    compat_buildids = {exp_buildid} | {str(x) for x in meta.get("compatible_steam_buildids", []) if str(x).strip()}
    exp_file_count = int(meta["index_file_count"])
    exp_bi = meta["baseitemtypes_signature"]

    acf = parse_steam_appmanifest(game_dir)
    buildid = acf.get("buildid") if acf else None
    manifest_path = acf.get("manifest_path") if acf else None
    platform = "Steam" if acf else ("Epic" if "epic" in str(game_dir).lower() else "Bundles2")

    bundle_count, file_count = read_index_header_counts(index_bin)

    bi_rc = int(baseitems_sig["row_count"]) if baseitems_sig and "row_count" in baseitems_sig else None
    bi_rs = int(baseitems_sig["row_size"]) if baseitems_sig and "row_size" in baseitems_sig else None
    bi_msha = str(baseitems_sig["metadata_paths_sha256"]) if baseitems_sig and "metadata_paths_sha256" in baseitems_sig else None

    reasons: list[str] = []
    if buildid is not None and buildid not in compat_buildids:
        compat_label = "/".join(sorted(compat_buildids))
        reasons.append(f"Steam buildid 不匹配：当前 {buildid}，1.0.0c 兼容版本 {compat_label}")
    if file_count != exp_file_count:
        reasons.append(f"_.index.bin 文件总数不匹配：当前 {file_count}，1.0.0c 预期 {exp_file_count}")
    if bi_rc is not None and bi_rc != int(exp_bi["row_count"]):
        reasons.append(f"BaseItemTypes 行数不匹配：当前 {bi_rc}，1.0.0c 预期 {exp_bi['row_count']}")
    if bi_rs is not None and bi_rs != int(exp_bi["row_size"]):
        reasons.append(f"BaseItemTypes 行宽不匹配：当前 {bi_rs}，1.0.0c 预期 {exp_bi['row_size']}")
    if bi_msha is not None and bi_msha != str(exp_bi["metadata_paths_sha256"]):
        reasons.append("BaseItemTypes 元数据路径指纹不匹配 1.0.0c")

    is_exact = len(reasons) == 0
    ver_name = "v1.0.0c" if is_exact else "vUpdated"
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
        is_1_0_0c_exact=is_exact,
        lock_reasons=reasons,
        version_tag=version_tag,
        manifest_path=manifest_path,
    )

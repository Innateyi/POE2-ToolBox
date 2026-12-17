"""
不可逾越的安全红线模块（最高优先级）：
1. 零封号风险硬白名单路径校验（任何白名单外路径立即中止并抛出 SafetyWhitelistViolation）
2. POE2 / Steam / Epic 进程退出强制检查（纯 Win32 ctypes，零系统 PATH 依赖）
3. 目标目录写权限与文件独占锁预检
"""
from __future__ import annotations

import ctypes
from ctypes import wintypes
import os
import re
import zipfile
from pathlib import Path
from typing import Iterable


class SafetyWhitelistViolation(RuntimeError):
    """尝试写入或打包白名单外的路径时抛出的硬安全异常。"""


class ProcessRunningError(RuntimeError):
    """检测到游戏或平台客户端进程仍在运行时抛出的异常。"""


class WritePermissionError(RuntimeError):
    """目标游戏目录无写权限或关键文件被占用时抛出的异常。"""


# =============================================================================
# 1. 零封号风险硬白名单（严禁放宽！）
# =============================================================================
ALLOWED_EXACT_PATHS: frozenset[str] = frozenset({
    "data/balance/languages.dat",
    "metadata/ui/uisettings.traditional chinese.xml",
    "metadata/ui/uisettings.console.xml",
    "metadata/ui/uisettings.xml",
    "art/uiimages1.txt",
    "art/2dart/fonts/fzfwzhuziaoldmincho-d.ttf",
    "art/2dart/fonts/fzfwzhuziaoldmincho-e.ttf",
})

# 仅允许纯前端本地化表（严禁 .datcl64）、技能描述 .csd、2D物品图标与先祖秘藏2D UI纹理
_ALLOWED_TC_DATC64_RE = re.compile(r"^data/balance/traditional chinese/[^/]+\.datc64$")
_ALLOWED_CSD_RE = re.compile(r"^data/statdescriptions/(?:[^/]+/)*[^/]+\.csd$")
_ALLOWED_2D_ITEMS_RE = re.compile(r"^art/2ditems/.+$")
_ALLOWED_EXPEDITION_UI_RE = re.compile(
    r"^art/textures/interface/2d/2dart/uiimages/ingame/expedition/.+$"
)

# 明确记录绝对禁止的后缀与前缀（双重防线）
_FORBIDDEN_SUFFIXES = (".datcl64", ".tdt", ".tgt", ".tgr", ".pet", ".epk", ".hlsl", ".fx", ".smd", ".ao", ".aoc", ".dll", ".exe")
_FORBIDDEN_PREFIXES = (
    "metadata/terrain/",
    "metadata/particles/",
    "metadata/effects/",
    "shaders/",
    "art/models/",
    "art/particles/",
)


def normalize_bundle_path(path: str) -> str:
    """规范化 Bundles2 内部虚拟路径为小写正斜杠格式，并拦截路径穿越。"""
    if not isinstance(path, str) or not path.strip():
        raise SafetyWhitelistViolation(f"非法空白路径：{path!r}")
    if "\x00" in path:
        raise SafetyWhitelistViolation(f"路径包含空字节：{path!r}")
    norm = path.replace("\\", "/").strip()
    while norm.startswith("/"):
        norm = norm[1:]
    # 检查驱动器盘符或路径穿越
    if ":" in norm or norm.startswith("//"):
        raise SafetyWhitelistViolation(f"检测到非法绝对路径/盘符：{path!r}")
    parts = norm.split("/")
    if any(p in ("", ".", "..") for p in parts):
        raise SafetyWhitelistViolation(f"检测到非法路径穿越或空段：{path!r}")
    return norm.lower()


def is_whitelisted_path(path: str) -> bool:
    """检查虚拟路径是否严格命中零封号硬白名单。"""
    try:
        norm = normalize_bundle_path(path)
    except SafetyWhitelistViolation:
        return False

    if any(norm.endswith(suf) for suf in _FORBIDDEN_SUFFIXES):
        return False
    if any(norm.startswith(pref) for pref in _FORBIDDEN_PREFIXES):
        return False

    if norm in ALLOWED_EXACT_PATHS:
        return True
    if _ALLOWED_TC_DATC64_RE.fullmatch(norm):
        return True
    if _ALLOWED_CSD_RE.fullmatch(norm):
        return True
    if _ALLOWED_2D_ITEMS_RE.fullmatch(norm):
        return True
    if _ALLOWED_EXPEDITION_UI_RE.fullmatch(norm):
        return True
    return False


def assert_path_whitelisted(path: str) -> str:
    """强制校验单条路径，任何违禁路径立即抛出 SafetyWhitelistViolation。"""
    norm = normalize_bundle_path(path)
    if not is_whitelisted_path(norm):
        raise SafetyWhitelistViolation(
            f"[安全红线拦截] 禁止写入或打包白名单外路径：{path!r}（规范化：{norm!r}）"
        )
    return norm


def assert_paths_whitelisted(paths: Iterable[str]) -> list[str]:
    """批量强制校验路径列表，返回规范化后的路径列表。"""
    result: list[str] = []
    violations: list[str] = []
    for p in paths:
        try:
            result.append(assert_path_whitelisted(p))
        except SafetyWhitelistViolation as exc:
            violations.append(str(exc))
    if violations:
        raise SafetyWhitelistViolation(
            f"[安全红线拦截] 共发现 {len(violations)} 个白名单外违禁路径，已立即中止操作：\n"
            + "\n".join(f"  - {v}" for v in violations[:20])
        )
    return result


def assert_zip_whitelisted(zip_path: Path) -> list[str]:
    """在交给 PatchBundle3 写入前，强制全量审计 ZIP 包中每一条路径。"""
    zip_path = Path(zip_path)
    if not zip_path.is_file():
        raise FileNotFoundError(f"补丁包不存在：{zip_path}")
    with zipfile.ZipFile(zip_path, "r") as zf:
        bad_member = zf.testzip()
        if bad_member is not None:
            raise SafetyWhitelistViolation(f"补丁包 CRC 校验损坏，条目：{bad_member}")
        names = [info.filename for info in zf.infolist() if not info.is_dir()]
    if not names:
        raise SafetyWhitelistViolation(f"补丁包为空，拒绝写入：{zip_path}")
    return assert_paths_whitelisted(names)


# =============================================================================
# 2. 纯 Win32 进程枚举（零 PATH / 外部 exe 依赖）
# =============================================================================
POE2_PROCESS_NAMES: frozenset[str] = frozenset({
    "pathofexilesteam.exe",
    "pathofexile.exe",
    "pathofexile_x64.exe",
    "pathofexile_x64steam.exe",
    "pathofexileclient.exe",
    "pathofexileepic.exe",
    "pathofexile2.exe",
})

STEAM_PROCESS_NAMES: frozenset[str] = frozenset({
    "steam.exe",
})

EPIC_PROCESS_NAMES: frozenset[str] = frozenset({
    "epicgameslauncher.exe",
})

_TH32CS_SNAPPROCESS = 0x00000002
_INVALID_HANDLE_VALUE = ctypes.c_void_p(-1).value


class _PROCESSENTRY32W(ctypes.Structure):
    _fields_ = [
        ("dwSize", wintypes.DWORD),
        ("cntUsage", wintypes.DWORD),
        ("th32ProcessID", wintypes.DWORD),
        ("th32DefaultHeapID", ctypes.c_void_p),
        ("th32ModuleID", wintypes.DWORD),
        ("cntThreads", wintypes.DWORD),
        ("th32ParentProcessID", wintypes.DWORD),
        ("pcPriClassBase", wintypes.LONG),
        ("dwFlags", wintypes.DWORD),
        ("szExeFile", wintypes.WCHAR * 260),
    ]


def list_running_processes() -> set[str]:
    """使用 Win32 Toolhelp32 API 枚举当前运行进程名（小写）。"""
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
    kernel32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    kernel32.Process32FirstW.argtypes = [wintypes.HANDLE, ctypes.POINTER(_PROCESSENTRY32W)]
    kernel32.Process32FirstW.restype = wintypes.BOOL
    kernel32.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(_PROCESSENTRY32W)]
    kernel32.Process32NextW.restype = wintypes.BOOL
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel32.CloseHandle.restype = wintypes.BOOL

    snap = kernel32.CreateToolhelp32Snapshot(_TH32CS_SNAPPROCESS, 0)
    if snap == _INVALID_HANDLE_VALUE or not snap:
        raise OSError(f"CreateToolhelp32Snapshot failed: {ctypes.get_last_error()}")

    names: set[str] = set()
    try:
        entry = _PROCESSENTRY32W()
        entry.dwSize = ctypes.sizeof(_PROCESSENTRY32W)
        if kernel32.Process32FirstW(snap, ctypes.byref(entry)):
            while True:
                if entry.szExeFile:
                    names.add(entry.szExeFile.lower())
                if not kernel32.Process32NextW(snap, ctypes.byref(entry)):
                    break
    finally:
        kernel32.CloseHandle(snap)
    return names


def find_blocking_processes(
    game_dir: Path | None = None,
    *,
    process_names_override: Iterable[str] | None = None,
) -> list[str]:
    """返回仍在运行、会阻塞安全写入的游戏或平台进程列表。"""
    running = (
        {p.lower() for p in process_names_override}
        if process_names_override is not None
        else list_running_processes()
    )
    watch = set(POE2_PROCESS_NAMES) | set(STEAM_PROCESS_NAMES)
    if game_dir is not None:
        g_low = str(game_dir).lower()
        if "epic" in g_low:
            watch |= set(EPIC_PROCESS_NAMES)
    return sorted(running & watch)


def assert_processes_exited(
    game_dir: Path | None = None,
    *,
    process_names_override: Iterable[str] | None = None,
) -> None:
    """强制要求 POE2 与 Steam（及 Epic）客户端完全退出后才允许写入游戏目录。"""
    blocking = find_blocking_processes(game_dir, process_names_override=process_names_override)
    if blocking:
        raise ProcessRunningError(
            "检测到以下进程仍在运行，为防止损坏游戏数据或触发校验异常，已强制中止写入：\n"
            + "  " + ", ".join(blocking)
            + "\n请完全关闭 POE2 游戏客户端与 Steam（托盘右键退出）后重试。"
        )


# =============================================================================
# 3. 目录写权限与文件独占锁预检
# =============================================================================
def assert_writable_game_dir(game_dir: Path, *, check_tiny_lock: bool = False) -> None:
    """验证目标游戏目录及其 Bundles2 具备写权限且关键文件未被占用。"""
    game_dir = Path(game_dir)
    bundles_dir = game_dir / "Bundles2"
    index_bin = bundles_dir / "_.index.bin"

    if not bundles_dir.is_dir() or not index_bin.is_file():
        raise WritePermissionError(
            f"无效的 POE2 国际服目录（缺少 Bundles2\\_.index.bin）：{game_dir}"
        )

    probe = bundles_dir / f".poe2_toolbox_write_probe_{os.getpid()}.tmp"
    try:
        probe.write_bytes(b"ok")
        probe.unlink()
    except OSError as exc:
        raise WritePermissionError(
            f"目标目录无写权限：{bundles_dir}\n原因：{exc}"
        ) from exc

    files_to_check = [index_bin]
    if check_tiny_lock:
        tiny_bin = bundles_dir / "Tiny.V0.1.bundle.bin"
        if tiny_bin.is_file():
            files_to_check.append(tiny_bin)

    for fp in files_to_check:
        try:
            with fp.open("r+b"):
                pass
        except OSError as exc:
            raise WritePermissionError(
                f"文件正被占用或只读，无法安全写入：{fp}\n原因：{exc}"
            ) from exc


def assert_safe_to_write(
    game_dir: Path,
    *,
    check_tiny_lock: bool = False,
    process_names_override: Iterable[str] | None = None,
) -> None:
    """写前总门禁：进程完全退出 + 目录可写 + 关键索引未被占用。"""
    assert_processes_exited(game_dir, process_names_override=process_names_override)
    assert_writable_game_dir(game_dir, check_tiny_lock=check_tiny_lock)

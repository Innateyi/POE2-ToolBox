"""
不可逾越的安全红线模块（最高优先级）：
1. 零封号风险硬白名单路径校验（任何白名单外路径立即中止并抛出 SafetyWhitelistViolation）
2. POE2 游戏进程退出检查 + Steam 活跃更新/下载/校验状态检测（日常待机无需退出 Steam / Epic，纯 Win32 ctypes）
3. 目标目录写权限与 Bundles2 文件独占锁预检（Win32 CreateFileW dwShareMode=0）
"""
from __future__ import annotations

import ctypes
from ctypes import wintypes
import os
import re
import zipfile
from pathlib import Path
from typing import Iterable

from . import config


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
    "metadata/items/",
    "metadata/terrain/",
    "metadata/particles/",
    "metadata/effects/",
    "shaders/",
    "art/models/",
    "art/particles/",
)


def normalize_bundle_path(path: str) -> str:
    """规范化 Bundles2 内部虚拟路径为小写正斜杠格式，并拦截 UNC、盘符、ADS 与路径穿越。"""
    if not isinstance(path, str) or not path.strip():
        raise SafetyWhitelistViolation(f"非法空白路径：{path!r}")
    if "\x00" in path:
        raise SafetyWhitelistViolation(f"路径包含空字节：{path!r}")
    raw_posix = path.replace("\\", "/")
    # 必须在剥离前导 '/' 之前先拦截 UNC (//server/...) 与非法绝对路径/盘符/NTFS ADS (':')
    if raw_posix.startswith("//") or ":" in raw_posix:
        raise SafetyWhitelistViolation(f"检测到非法 UNC/绝对路径/盘符或流名：{path!r}")
    if raw_posix != raw_posix.strip():
        raise SafetyWhitelistViolation(f"路径包含首尾空白字符，已拦截：{path!r}")
    norm = raw_posix.lstrip("/")
    if not norm:
        raise SafetyWhitelistViolation(f"非法空白路径：{path!r}")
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
    """在交给 PatchBundle3 写入前，强制全量审计 ZIP 包中每一条路径（要求规范化相对 POSIX 路径）。"""
    zip_path = Path(zip_path)
    if not zip_path.is_file():
        raise FileNotFoundError(f"补丁包不存在：{zip_path}")
    with zipfile.ZipFile(zip_path, "r") as zf:
        bad_member = zf.testzip()
        if bad_member is not None:
            raise SafetyWhitelistViolation(f"补丁包 CRC 校验损坏，条目：{bad_member}")
        infos = [info for info in zf.infolist() if not info.is_dir()]
    if not infos:
        raise SafetyWhitelistViolation(f"补丁包为空，拒绝写入：{zip_path}")
    names: list[str] = []
    for info in infos:
        raw_name = getattr(info, "orig_filename", info.filename)
        if "\\" in raw_name or raw_name.startswith("/") or raw_name != raw_name.strip():
            raise SafetyWhitelistViolation(
                f"[安全红线拦截] 补丁 ZIP 条目名未规范化（含反斜杠、前导斜杠或空白）：{raw_name!r}"
            )
        names.append(info.filename)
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
    "pathofexile_x64epic.exe",
    "pathofexileegs.exe",
    "pathofexile_x64egs.exe",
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


# Steam appmanifest_2694490.acf StateFlags 活跃冲突位（日常待机 StateFlags=4 完全放行，无需退出 Steam）
_STEAM_ACTIVE_FLAGS: tuple[tuple[int, str], ...] = (
    (0x000040, "游戏运行中"),      # StateAppRunning (64)
    (0x000100, "正在更新"),        # StateUpdateRunning (256)
    (0x000400, "更新已启动"),      # StateUpdateStarted (1024)
    (0x000800, "正在卸载"),        # StateUninstalling (2048)
    (0x001000, "正在备份"),        # StateBackupRunning (4096)
    (0x010000, "正在重配"),        # StateReconfiguring (65536)
    (0x020000, "正在校验完整性"),  # StateValidating (131072)
    (0x040000, "正在写入文件"),    # StateAddingFiles (262144)
    (0x080000, "正在预分配磁盘"),  # StatePreallocating (524288)
    (0x100000, "正在下载更新"),    # StateDownloading (1048576)
    (0x200000, "正在暂存补丁"),    # StateStaging (2097152)
    (0x400000, "正在提交补丁"),    # StateCommitting (4194304)
    (0x800000, "正在停止更新"),    # StateUpdateStopping (8388608)
)
_STEAM_MID_COMMIT_MASK = 0x200000 | 0x400000  # Staging | Committing


def find_steam_busy_reasons(
    game_dir: Path | None,
    *,
    running_processes: set[str] | None = None,
) -> list[str]:
    """
    检测 Steam 是否正在对 POE2 执行下载/更新/校验/暂存提交等会触碰游戏文件的操作。
    Steam 正常挂在后台待机（StateFlags=4）返回空列表，完全不需要退出 Steam。
    """
    if game_dir is None:
        return []
    try:
        acf = config.parse_steam_appmanifest(game_dir)
    except Exception:
        return []
    if not acf:
        return []
    raw_flags = acf.get("stateflags", "")
    try:
        flags = int(raw_flags)
    except (TypeError, ValueError):
        return []

    steam_running = (
        bool(running_processes & STEAM_PROCESS_NAMES)
        if running_processes is not None
        else bool(list_running_processes() & STEAM_PROCESS_NAMES)
    )
    reasons: list[str] = []
    for bit, label in _STEAM_ACTIVE_FLAGS:
        if not (flags & bit):
            continue
        if steam_running or (bit & _STEAM_MID_COMMIT_MASK):
            reasons.append(label)
    return reasons


def find_blocking_processes(
    game_dir: Path | None = None,
    *,
    process_names_override: Iterable[str] | None = None,
) -> list[str]:
    """
    返回仍在运行且会阻塞安全写入的进程列表：
    - 始终拦截 POE2 游戏客户端本体进程；
    - 日常待机的 Steam / Epic 不再阻塞，仅当 Steam 正在下载/更新/校验 POE2 时才拦截。
    """
    running = (
        {p.lower() for p in process_names_override}
        if process_names_override is not None
        else list_running_processes()
    )
    blocking = sorted(running & POE2_PROCESS_NAMES)
    busy_reasons = find_steam_busy_reasons(game_dir, running_processes=running)
    if busy_reasons:
        blocking.append(f"steam.exe ({'/'.join(busy_reasons)})")
    return blocking


def assert_processes_exited(
    game_dir: Path | None = None,
    *,
    process_names_override: Iterable[str] | None = None,
) -> None:
    """要求 POE2 游戏客户端已退出，且 Steam 未在后台执行 POE2 的下载/更新/校验任务（日常待机无需退出 Steam）。"""
    blocking = find_blocking_processes(game_dir, process_names_override=process_names_override)
    if blocking:
        has_steam_busy = any(b.startswith("steam.exe") for b in blocking)
        has_poe2 = any(not b.startswith("steam.exe") for b in blocking)
        hints: list[str] = []
        if has_poe2:
            hints.append("请先完全关闭 POE2 游戏客户端")
        if has_steam_busy:
            hints.append("请等待 Steam 完成当前 POE2 下载/更新/完整性校验任务")
        hint_txt = "，并".join(hints) + "后重试（Steam / Epic 日常挂在后台无需退出）。"
        raise ProcessRunningError(
            "检测到以下阻塞状态，为防止损坏游戏数据或触发校验异常，已中止写入：\n"
            + "  " + ", ".join(blocking)
            + f"\n{hint_txt}"
        )


# =============================================================================
# 3. 目录写权限与文件独占锁预检（Win32 CreateFileW dwShareMode=0）
# =============================================================================
_GENERIC_READ = 0x80000000
_GENERIC_WRITE = 0x40000000
_OPEN_EXISTING = 3
_FILE_ATTRIBUTE_NORMAL = 0x80


def _assert_file_exclusive_writable(fp: Path) -> None:
    """使用 Win32 CreateFileW(dwShareMode=0) 验证文件可独占读写（非 Windows 回退 r+b）。"""
    if os.name == "nt":
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.CreateFileW.argtypes = [
            wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD,
            ctypes.c_void_p, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE,
        ]
        kernel32.CreateFileW.restype = wintypes.HANDLE
        kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
        kernel32.CloseHandle.restype = wintypes.BOOL

        handle = kernel32.CreateFileW(
            str(fp),
            _GENERIC_READ | _GENERIC_WRITE,
            0,  # dwShareMode=0：真正的独占访问测试，任何外部读/写/删除句柄均会触发 ERROR_SHARING_VIOLATION
            None,
            _OPEN_EXISTING,
            _FILE_ATTRIBUTE_NORMAL,
            None,
        )
        if handle == _INVALID_HANDLE_VALUE or not handle:
            err = ctypes.get_last_error()
            raise WritePermissionError(
                f"文件正被占用或只读（无法获取独占写锁，WinError={err}）：{fp}"
            )
        kernel32.CloseHandle(handle)
        return

    try:
        with fp.open("r+b"):
            pass
    except OSError as exc:
        raise WritePermissionError(
            f"文件正被占用或只读，无法安全写入：{fp}\n原因：{exc}"
        ) from exc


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
    except OSError as exc:
        raise WritePermissionError(
            f"目标目录无写权限：{bundles_dir}\n原因：{exc}"
        ) from exc
    finally:
        try:
            probe.unlink(missing_ok=True)
        except OSError:
            pass

    files_to_check = [index_bin]
    if check_tiny_lock:
        tiny_bin = bundles_dir / "Tiny.V0.1.bundle.bin"
        if tiny_bin.is_file():
            files_to_check.append(tiny_bin)
    lib_dir = bundles_dir / "LibGGPK3"
    if lib_dir.is_dir():
        for fp in sorted(lib_dir.rglob("*")):
            if fp.is_file():
                files_to_check.append(fp)

    for fp in files_to_check:
        _assert_file_exclusive_writable(fp)


def assert_safe_to_write(
    game_dir: Path,
    *,
    check_tiny_lock: bool = False,
    process_names_override: Iterable[str] | None = None,
) -> None:
    """写前总门禁：进程完全退出 + 目录可写 + 关键索引未被占用。"""
    assert_processes_exited(game_dir, process_names_override=process_names_override)
    assert_writable_game_dir(game_dir, check_tiny_lock=check_tiny_lock)

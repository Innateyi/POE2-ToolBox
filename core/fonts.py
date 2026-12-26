"""
POE2 字体底板管理模块（v3.3.0 起换装「狮尾珍珠完全体 Swei XD Pearl CJK SC」）：
1. 字体资产（assets/fonts/ShiweiPearlSC-*.ttf，由 scripts/build_shiwei_pearl_font.py 生成）：
   - 源字体：D://code//POE2//字体//狮尾珍珠完全体.ttf（只读，绝不覆盖源文件）；
   - D 槽（正文）= ShiweiPearlSC-Regular.ttf，E 槽（标题）= ShiweiPearlSC-SemiBold.ttf（同源轮廓）；
   - 垂直度量按汉字视觉中心下移 DELTA（约 UPEM 的 6%），hhea/typo 总行高不变，修正 POE2 名牌/黑框文字偏上；
   - 数字 0-9 与冒号 ':' 按安全比例（数字 71%、冒号 60%，启用 gasp 平滑）收窄 advanceWidth 与轮廓 X，防止时钟/HUD/查价数字裁切；
   - assets/fonts 系统兜底与 bundle 注入版字节完全一致，即使系统字体同名遮蔽也保持一致；
   - name 表家族名 Shiwei Pearl SC / Shiwei Pearl SC SemiBold，与 XML/系统字体注册一致。
2. 纯 Python TrueType 校验（验证 \\x00\\x01\\x00\\x00 文件头与 name 表家族名）
3. 自动自检并用户级静默安装到 %LOCALAPPDATA%\\Microsoft\\Windows\\Fonts + HKCU 注册表（零 UAC 弹窗）；
   v3.2.3 起覆盖旧字体时若遇 WinError 5/32（文件被占用），自动改名 .old.<时间戳> 腾位后原子写入，
   写入失败立即回滚旧文件，末尾 best-effort 清理遗留 .old 文件（详见 docs/decisions.md D22）。
4. 动态安全改写 uisettings.traditional chinese.xml 与 uisettings.console.xml（保留 ClearTypeNatural 与原有 FZFW 路径）
5. 跨版本单独注入字体双字重（仅复用既有 FZFW 字体槽位哈希，绝不新增路径）
"""
from __future__ import annotations

import ctypes
from ctypes import wintypes
import errno
import os
import re
import shutil
import struct
import subprocess
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, Iterable

try:
    import winreg
except ImportError:  # pragma: no cover
    winreg = None

from . import bundles, config

FONT_REG_FILENAME = "ShiweiPearlSC-Regular.ttf"
FONT_SB_FILENAME = "ShiweiPearlSC-SemiBold.ttf"
# 旧版兼容文件名（仅用于清理 .old 残留与系统字体版本迁移检测）
LEGACY_FONT_FILENAMES = ("SarasaUiSC-Regular.ttf", "SarasaUiSC-SemiBold.ttf")

# v3.3.0 内置字体产物 SHA256（由 scripts/build_shiwei_pearl_font.py 生成并在此锁定）
FONT_REG_SHA256 = "4714e2ada03c2fb64b1bc4430ef1005394625b77d5fa01a9a853e282d394fc97"
FONT_SB_SHA256 = "808c35ef46e7bd4eab69e250335c3d8895e0255593f9aede48fa77c92353e4cf"
EXPECTED_FONT_SHA256 = {
    FONT_REG_FILENAME: FONT_REG_SHA256,
    FONT_SB_FILENAME: FONT_SB_SHA256,
}

BUNDLE_FONT_SLOT_D = "art/2dart/fonts/fzfwzhuziaoldmincho-d.ttf"
BUNDLE_FONT_SLOT_E = "art/2dart/fonts/fzfwzhuziaoldmincho-e.ttf"
BUNDLE_UI_TC = "metadata/ui/uisettings.traditional chinese.xml"
BUNDLE_UI_CONSOLE = "metadata/ui/uisettings.console.xml"

SARASA_REG_TYPEFACE = "Shiwei Pearl SC"
SARASA_SB_TYPEFACE = "Shiwei Pearl SC SemiBold"
FONT_DISPLAY_NAME = "狮尾珍珠完全体（Shiwei Pearl SC）"

# =============================================================================
# 1. 纯 Python TrueType 文件头与 name 表校验
# =============================================================================
def parse_ttf_name_table(data: bytes) -> dict[int, list[str]]:
    """纯 Python 解析 TrueType SFNT `name` 表，返回 {nameID: [strings...]}。"""
    if len(data) < 12:
        raise ValueError("TTF 文件过小")
    sfnt_version = data[:4]
    if sfnt_version != b"\x00\x01\x00\x00":
        raise ValueError(f"非 TrueType 文件头：预期 00 01 00 00，实际 {sfnt_version.hex()}")

    num_tables, = struct.unpack_from(">H", data, 4)
    if 12 + num_tables * 16 > len(data):
        raise ValueError("TTF 表目录截断")

    name_off = None
    name_len = None
    for i in range(num_tables):
        tag, _chk, off, length = struct.unpack_from(">4sIII", data, 12 + i * 16)
        if tag == b"name":
            name_off, name_len = off, length
            break
    if name_off is None or name_len is None or name_off + 6 > len(data):
        raise ValueError("TTF 缺少 name 表")
    name_end = min(len(data), name_off + name_len)

    _fmt, count, str_off = struct.unpack_from(">HHH", data, name_off)
    storage_base = name_off + str_off
    names: dict[int, list[str]] = {}
    for i in range(count):
        rec_off = name_off + 6 + i * 12
        if rec_off + 12 > name_end:
            break
        plat_id, _enc_id, _lang_id, name_id, length, offset = struct.unpack_from(">HHHHHH", data, rec_off)
        s_start = storage_base + offset
        s_end = s_start + length
        if s_start < name_off or s_end > name_end:
            continue
        raw = data[s_start:s_end]
        text = None
        if plat_id in (0, 3):
            try:
                text = raw.decode("utf-16-be")
            except UnicodeDecodeError:
                pass
        elif plat_id == 1:
            try:
                text = raw.decode("latin-1")
            except UnicodeDecodeError:
                pass
        if text:
            names.setdefault(name_id, [])
            if text not in names[name_id]:
                names[name_id].append(text)
    return names


def validate_sarasa_ttf(ttf_path: Path, *, expect_semibold: bool = False,
                        expected_sha256: str | None = None) -> dict[str, Any]:
    """验证 UI 字体 TTF 文件头 (\\x00\\x01\\x00\\x00)、name 表家族名（Shiwei Pearl SC）与可选 SHA256 锁定值。"""
    ttf_path = Path(ttf_path)
    if not ttf_path.is_file():
        raise FileNotFoundError(f"字体文件不存在：{ttf_path}")
    data = ttf_path.read_bytes()
    actual_sha = bundles.sha256_bytes(data)
    if expected_sha256 and actual_sha.lower() != expected_sha256.lower():
        raise ValueError(
            f"字体文件 SHA256 与内置锁定值不一致：{ttf_path.name} -> {actual_sha} != {expected_sha256}"
        )
    names = parse_ttf_name_table(data)
    all_names = [s for vals in names.values() for s in vals]
    family_names = names.get(1, []) + names.get(16, []) + names.get(4, [])
    has_sarasa = any(("shiwei" in s.lower() or "pearl" in s.lower()) and "sc" in s.lower() for s in family_names)
    if not has_sarasa:
        raise ValueError(f"字体 name 表未包含 Shiwei Pearl SC 家族名：{ttf_path.name} -> {family_names[:6]}")
    subfamily_names = names.get(2, []) + names.get(17, []) + names.get(4, [])
    has_sb = any("semibold" in s.lower() for s in all_names)
    if expect_semibold:
        if not has_sb:
            raise ValueError(f"字体 name 表未包含 SemiBold 字重：{ttf_path.name}")
    else:
        if any(any(w in s.lower() for w in ("semibold", "bold", "italic", "light")) for s in subfamily_names):
            raise ValueError(f"常规字重槽位检测到非 Regular 字体（疑似误放 SemiBold/Bold）：{ttf_path.name} -> {subfamily_names[:4]}")
    return {
        "path": str(ttf_path),
        "size": len(data),
        "sha256": bundles.sha256_bytes(data),
        "families": family_names[:4],
    }


# =============================================================================
# 2. 用户级系统字体自检与静默安装（零 UAC 弹窗）
# =============================================================================
def get_user_fonts_dir() -> Path:
    local_app = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
    return Path(local_app) / "Microsoft" / "Windows" / "Fonts"


def check_system_sarasa_status(
    *,
    user_fonts_dir: Path | None = None,
    check_registry: bool = True,
    assets_fonts_dir: Path | None = None,
) -> dict[str, Any]:
    """
    检查用户级系统更纱字体状态。

    v3.2.2：传入 assets_fonts_dir 时额外比对已安装文件与内置混合字体的 SHA256，
    避免 v3.2.1 之前装过的纯 Sarasa（体积同样 >1024 字节）被误判为已安装而跳过混合字体升级。
    """
    fonts_dir = Path(user_fonts_dir) if user_fonts_dir is not None else get_user_fonts_dir()
    reg_file = fonts_dir / FONT_REG_FILENAME
    sb_file = fonts_dir / FONT_SB_FILENAME
    reg_ok = reg_file.is_file() and reg_file.stat().st_size > 1024
    sb_ok = sb_file.is_file() and sb_file.stat().st_size > 1024

    reg_key_ok = True
    missing_reg_entries: list[str] = []
    if check_registry and winreg is not None:
        reg_key_ok = False
        try:
            with winreg.OpenKey(
                winreg.HKEY_CURRENT_USER,
                r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts",
            ) as key:
                found_vals: dict[str, str] = {}
                idx = 0
                while True:
                    try:
                        vname, vdata, _ = winreg.EnumValue(key, idx)
                        found_vals[str(vname).lower()] = str(vdata).lower()
                        idx += 1
                    except OSError:
                        break
                def _reg_val_matches(target_file: Path, filename: str) -> bool:
                    target_norm = os.path.normcase(os.path.abspath(str(target_file)))
                    fname_low = filename.lower()
                    for raw_val in found_vals.values():
                        v = raw_val.strip().strip('"')
                        if not v:
                            continue
                        if v.lower() == fname_low:
                            return True
                        if os.path.normcase(os.path.abspath(v)) == target_norm:
                            return True
                    return False

                has_r = _reg_val_matches(reg_file, FONT_REG_FILENAME)
                has_s = _reg_val_matches(sb_file, FONT_SB_FILENAME)
                if not has_r:
                    missing_reg_entries.append(FONT_REG_FILENAME)
                if not has_s:
                    missing_reg_entries.append(FONT_SB_FILENAME)
                reg_key_ok = has_r and has_s
        except OSError:
            missing_reg_entries = [FONT_REG_FILENAME, FONT_SB_FILENAME]
            reg_key_ok = False

    bundle_match = True
    mismatched_files: list[str] = []
    if assets_fonts_dir is not None:
        adir = Path(assets_fonts_dir)
        src_reg = adir / FONT_REG_FILENAME
        src_sb = adir / FONT_SB_FILENAME
        if src_reg.is_file() and src_sb.is_file():
            try:
                if reg_ok and bundles.sha256_file(reg_file) != bundles.sha256_file(src_reg):
                    bundle_match = False
                    mismatched_files.append(FONT_REG_FILENAME)
                if sb_ok and bundles.sha256_file(sb_file) != bundles.sha256_file(src_sb):
                    bundle_match = False
                    mismatched_files.append(FONT_SB_FILENAME)
            except OSError:
                bundle_match = False
        else:
            bundle_match = False

    legacy_files_present = [name for name in LEGACY_FONT_FILENAMES if (fonts_dir / name).is_file()]
    return {
        "user_fonts_dir": str(fonts_dir),
        "regular_file_exists": reg_ok,
        "semibold_file_exists": sb_ok,
        "registry_ok": reg_key_ok,
        "missing_registry_entries": missing_reg_entries,
        "bundle_match": bundle_match,
        "mismatched_files": mismatched_files,
        "legacy_files_present": legacy_files_present,
        "installed": reg_ok and sb_ok and reg_key_ok and bundle_match,
    }


FONT_INSTALL_BUSY_HINT = (
    "系统字体被占用或无写权限，请先从系统托盘彻底退出工具箱、关闭游戏与浏览器后重试，"
    "或重启电脑后再修复"
)


def _permission_winerror(exc: BaseException) -> int | None:
    """沿 __cause__/__context__ 链提取 PermissionError 的 WinError（如 32 文件被占用）。"""
    cur: BaseException | None = exc
    for _ in range(5):
        if cur is None:
            break
        w = getattr(cur, "winerror", None)
        if w is not None:
            try:
                return int(w)
            except (TypeError, ValueError):
                return None
        cur = cur.__cause__ or cur.__context__
    return None


def _is_admin_process() -> bool:
    """当前进程是否具备管理员权限（非 Windows 或检测失败一律视为 False）。"""
    if os.name != "nt":
        return False
    try:
        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except Exception:
        return False


def _is_real_user_fonts_dir(fonts_dir: Path) -> bool:
    """目标是否为真实用户系统字体目录（排除沙箱/自定义目录，防止误停系统服务）。"""
    try:
        target = os.path.normcase(os.path.abspath(str(Path(fonts_dir))))
        real = os.path.normcase(os.path.abspath(str(get_user_fonts_dir())))
        return target == real
    except Exception:
        return False


def _sc_run(args: list[str], *, timeout: int = 20) -> subprocess.CompletedProcess[str]:
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
    return subprocess.run(
        ["sc.exe", *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        check=False,
        creationflags=creationflags,
    )


def _font_cache_is_stopped() -> bool:
    try:
        cp = _sc_run(["query", "FontCache"], timeout=15)
        return "STOPPED" in (cp.stdout or "").upper()
    except Exception:
        return False


def _stop_font_cache_service() -> bool:
    """停止 Windows FontCache 服务（仅真实系统修复路径 + 管理员权限下调用）；返回是否已停止。"""
    if os.name != "nt":
        return False
    try:
        if _font_cache_is_stopped():
            return True
        _sc_run(["stop", "FontCache"], timeout=20)
        for _ in range(10):
            time.sleep(0.4)
            if _font_cache_is_stopped():
                return True
        return _font_cache_is_stopped()
    except Exception:
        return False


def _start_font_cache_service() -> bool:
    """恢复启动 Windows FontCache 服务（best-effort，永不抛异常）。"""
    if os.name != "nt":
        return False
    try:
        cp = _sc_run(["start", "FontCache"], timeout=20)
        return cp.returncode == 0
    except Exception:
        return False


def _unique_old_font_path(dst: Path) -> Path:
    """为将被替换的旧字体生成同目录唯一 .old.<时间戳>.<pid>.<n> 临时名（避免撞上历史残留 .old）。"""
    stamp = time.strftime("%Y%m%d%H%M%S", time.localtime())
    base = f"{dst.name}.old.{stamp}.{os.getpid():x}"
    cand = dst.with_name(base)
    n = 0
    while cand.exists():
        n += 1
        cand = dst.with_name(f"{base}.{n}")
    return cand


def _cleanup_old_font_files(fonts_dir: Path) -> list[str]:
    """best-effort 清理同目录下遗留的 ShiweiPearlSC-*.ttf.old* / SarasaUiSC-*.ttf.old* 文件（占用/无权限时静默跳过）。"""
    removed: list[str] = []
    try:
        candidates = sorted(Path(fonts_dir).glob("ShiweiPearlSC-*.ttf.old*")) + sorted(Path(fonts_dir).glob("SarasaUiSC-*.ttf.old*"))
    except OSError:
        return removed
    for p in candidates:
        try:
            if p.is_file():
                p.unlink()
                removed.append(p.name)
        except (OSError, PermissionError):
            continue
    return removed


def _is_lock_or_perm_error(exc: OSError) -> bool:
    winerr = getattr(exc, "winerror", None)
    if winerr in (5, 32, 33):
        return True
    if getattr(exc, "errno", None) in (errno.EACCES, errno.EPERM, errno.EBUSY):
        return True
    return isinstance(exc, PermissionError) and winerr is None


def _replace_font_file_with_rename_fallback(
    src: Path,
    dst: Path,
    *,
    replaced_outdated: list[str],
    rename_fallback_used: list[bool],
    allow_fontcache_restart: bool = False,
) -> Path | None:
    """
    原子覆盖单个系统字体文件；若 os.replace 因文件被占用抛 PermissionError（WinError 5/32/33 或 EBUSY）：
    1) 将已存在的 dst 改名为同目录唯一 .old.<ts> 临时旧名腾出目标路径；
    2) 将 src 原子写入空出的 dst（仅成功后再记录 rename_fallback_used=True）；
    3) 若写入新 dst 失败，立即 best-effort 把 .old.* 改回原 dst，再抛出中文可读异常。
    v3.2.4+：当调用方已通过安全门禁（CLI --repair-system-font + 真实系统字体目录 + 管理员），
    且错误确为 WinError 32（文件被 FontCache 占用）时，尝试一次「停 FontCache → 重试替换 → finally 恢复启动」；
    无论停止轮询是否超时，只要发起过 stop 就必定在 finally 恢复启动 FontCache。
    返回改名腾出（可用于多文件事务回滚）的旧文件路径，若未改名则返回 None。
    """
    try:
        return _replace_font_file_once(
            src,
            dst,
            replaced_outdated=replaced_outdated,
            rename_fallback_used=rename_fallback_used,
        )
    except PermissionError as exc:
        if _permission_winerror(exc) != 32 or not allow_fontcache_restart:
            raise
        stop_attempted = True
        stopped = False
        try:
            stopped = _stop_font_cache_service()
            if not stopped:
                raise
            return _replace_font_file_once(
                src,
                dst,
                replaced_outdated=replaced_outdated,
                rename_fallback_used=rename_fallback_used,
            )
        finally:
            if stop_attempted:
                try:
                    _start_font_cache_service()
                except Exception:
                    pass


def _replace_font_file_once(
    src: Path,
    dst: Path,
    *,
    replaced_outdated: list[str],
    rename_fallback_used: list[bool],
) -> Path | None:
    try:
        config.atomic_copy_file(src, dst)
        return None
    except OSError as exc:
        if not _is_lock_or_perm_error(exc):
            raise
        if not dst.is_file():
            raise PermissionError(
                f"{FONT_INSTALL_BUSY_HINT}（无法写入 {dst.name}：{exc}）"
            ) from exc

    old_path = _unique_old_font_path(dst)
    try:
        os.rename(dst, old_path)
    except OSError as exc:
        raise PermissionError(
            f"{FONT_INSTALL_BUSY_HINT}（无法腾出旧字体 {dst.name}：{exc}）"
        ) from exc

    old_differs = False
    try:
        old_differs = bundles.sha256_file(old_path) != bundles.sha256_file(src)
    except OSError:
        old_differs = False

    try:
        config.atomic_copy_file(src, dst)
    except OSError as exc:
        rollback_ok = False
        try:
            if old_path.exists() and not dst.exists():
                os.replace(old_path, dst)
                rollback_ok = True
        except OSError:
            rollback_ok = False
        if _is_lock_or_perm_error(exc):
            raise PermissionError(
                f"{FONT_INSTALL_BUSY_HINT}（写入 {dst.name} 失败：{exc}；"
                f"旧文件回滚{'成功' if rollback_ok else '失败，残留于 ' + old_path.name}）"
            ) from exc
        raise RuntimeError(
            f"写入字体 {dst.name} 失败：{exc}；旧文件回滚{'成功' if rollback_ok else '失败，残留于 ' + old_path.name}"
        ) from exc
    except Exception as exc:
        try:
            if old_path.exists() and not dst.exists():
                os.replace(old_path, dst)
        except OSError:
            pass
        raise

    rename_fallback_used.append(True)
    if old_differs and dst.name not in replaced_outdated:
        replaced_outdated.append(dst.name)
    return old_path


def _is_default_assets_fonts_dir(assets_fonts_dir: Path) -> bool:
    try:
        a = os.path.normcase(os.path.abspath(str(Path(assets_fonts_dir))))
        b = os.path.normcase(os.path.abspath(str(config.ASSETS_FONTS_DIR)))
        return a == b
    except Exception:
        return False


def install_system_sarasa_silent(
    *,
    assets_fonts_dir: Path = config.ASSETS_FONTS_DIR,
    user_fonts_dir: Path | None = None,
    register_hkcu: bool = True,
    notify_windows: bool = True,
    allow_fontcache_restart: bool = False,
) -> dict[str, Any]:
    """如当前用户系统缺少或版本不匹配狮尾珍珠字体，从工具箱内置目录静默安装（无需管理员 UAC）。"""
    assets_fonts_dir = Path(assets_fonts_dir)
    src_reg = assets_fonts_dir / FONT_REG_FILENAME
    src_sb = assets_fonts_dir / FONT_SB_FILENAME
    verify_builtin_sha = _is_default_assets_fonts_dir(assets_fonts_dir)
    validate_sarasa_ttf(
        src_reg,
        expect_semibold=False,
        expected_sha256=EXPECTED_FONT_SHA256.get(FONT_REG_FILENAME) if verify_builtin_sha else None,
    )
    validate_sarasa_ttf(
        src_sb,
        expect_semibold=True,
        expected_sha256=EXPECTED_FONT_SHA256.get(FONT_SB_FILENAME) if verify_builtin_sha else None,
    )

    status_before = check_system_sarasa_status(
        user_fonts_dir=user_fonts_dir,
        check_registry=register_hkcu,
        assets_fonts_dir=assets_fonts_dir,
    )
    fonts_dir = Path(user_fonts_dir) if user_fonts_dir is not None else get_user_fonts_dir()
    # v3.2.4 安全门禁：仅 CLI 显式允许 + 真实用户字体目录 + 管理员权限，才允许遇 WinError 32 停 FontCache 重试
    can_restart_fontcache = bool(
        allow_fontcache_restart
        and _is_real_user_fonts_dir(fonts_dir)
        and _is_admin_process()
    )
    if status_before["installed"]:
        _cleanup_old_font_files(fonts_dir)
        return {"action": "already_installed", "status": status_before}

    fonts_dir.mkdir(parents=True, exist_ok=True)
    dst_reg = fonts_dir / FONT_REG_FILENAME
    dst_sb = fonts_dir / FONT_SB_FILENAME

    installed_files: list[str] = []
    replaced_outdated: list[str] = list(status_before.get("mismatched_files") or [])
    rename_fallback_used: list[bool] = []
    # 事务回滚记录：(dst, pre_existing_backup_path_or_None)
    tx_backups: list[tuple[Path, Path | None]] = []
    temp_backups_to_clean: list[Path] = []
    try:
        for src, dst in ((src_reg, dst_reg), (src_sb, dst_sb)):
            if not dst.is_file() or bundles.sha256_file(dst) != bundles.sha256_file(src):
                pre_bak: Path | None = None
                if dst.is_file():
                    try:
                        cand_bak = _unique_old_font_path(dst)
                        shutil.copy2(dst, cand_bak)
                        pre_bak = cand_bak
                        temp_backups_to_clean.append(cand_bak)
                    except OSError:
                        pre_bak = None
                renamed_old = _replace_font_file_with_rename_fallback(
                    src,
                    dst,
                    replaced_outdated=replaced_outdated,
                    rename_fallback_used=rename_fallback_used,
                    allow_fontcache_restart=can_restart_fontcache,
                )
                tx_backups.append((dst, renamed_old or pre_bak))
                installed_files.append(dst.name)

        if register_hkcu and winreg is not None:
            with winreg.CreateKey(
                winreg.HKEY_CURRENT_USER,
                r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts",
            ) as key:
                winreg.SetValueEx(key, "Shiwei Pearl SC (TrueType)", 0, winreg.REG_SZ, str(dst_reg))
                winreg.SetValueEx(key, "Shiwei Pearl SC SemiBold (TrueType)", 0, winreg.REG_SZ, str(dst_sb))
    except Exception:
        # 任一字体文件或注册表写入失败时，原子回滚已覆盖的前序字体文件，避免 Regular/SemiBold 失配半状态
        for rb_dst, rb_bak in reversed(tx_backups):
            try:
                if rb_bak is not None and rb_bak.is_file():
                    config.atomic_copy_file(rb_bak, rb_dst)
                elif rb_dst.is_file():
                    rb_dst.unlink(missing_ok=True)
            except OSError:
                pass
        for tb in temp_backups_to_clean:
            try:
                tb.unlink(missing_ok=True)
            except OSError:
                pass
        _cleanup_old_font_files(fonts_dir)
        raise

    for tb in temp_backups_to_clean:
        try:
            tb.unlink(missing_ok=True)
        except OSError:
            pass

    if notify_windows:
        try:
            gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)
            gdi32.AddFontResourceW.argtypes = [wintypes.LPCWSTR]
            gdi32.AddFontResourceW.restype = ctypes.c_int
            gdi32.AddFontResourceW(str(dst_reg))
            gdi32.AddFontResourceW(str(dst_sb))
            user32 = ctypes.WinDLL("user32", use_last_error=True)
            user32.SendMessageTimeoutW.argtypes = [
                wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM,
                wintypes.UINT, wintypes.UINT, ctypes.POINTER(wintypes.DWORD),
            ]
            user32.SendMessageTimeoutW.restype = wintypes.LPARAM
            HWND_BROADCAST = 0xFFFF
            WM_FONTCHANGE = 0x001D
            out_dw = wintypes.DWORD(0)
            user32.SendMessageTimeoutW(HWND_BROADCAST, WM_FONTCHANGE, 0, 0, 0x0002, 1000, ctypes.byref(out_dw))
        except Exception:
            pass

    status_after = check_system_sarasa_status(
        user_fonts_dir=user_fonts_dir,
        check_registry=register_hkcu,
        assets_fonts_dir=assets_fonts_dir,
    )
    cleaned_old = _cleanup_old_font_files(fonts_dir)
    return {
        "action": "installed",
        "copied_files": installed_files,
        "replaced_outdated": replaced_outdated,
        "rename_fallback_used": bool(rename_fallback_used),
        "cleaned_old_files": cleaned_old,
        "status": status_after,
    }


def uninstall_system_sarasa_silent(
    *,
    user_fonts_dir: Path | None = None,
    unregister_hkcu: bool = True,
    notify_windows: bool = True,
) -> dict[str, Any]:
    """
    静默卸载工具箱安装的用户级「狮尾珍珠」系统字体（零 UAC，不影响其它字体）：
      1. 清理 HKCU\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts 中对应条目；
      2. 调用 RemoveFontResourceW 解除句柄并删除 ShiweiPearlSC-*.ttf 及残留 .old* 文件；
      3. 广播 WM_FONTCHANGE 通知系统刷新字体缓存。
    若字体文件正被某应用占用无法立即删除，记录到 busy_files 而不中断整体还原流程。
    """
    fonts_dir = Path(user_fonts_dir) if user_fonts_dir is not None else get_user_fonts_dir()
    target_names = (FONT_REG_FILENAME, FONT_SB_FILENAME)
    removed_reg: list[str] = []
    removed_files: list[str] = []
    busy_files: list[str] = []

    if unregister_hkcu and winreg is not None:
        try:
            with winreg.OpenKey(
                winreg.HKEY_CURRENT_USER,
                r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts",
                0,
                winreg.KEY_READ | winreg.KEY_SET_VALUE,
            ) as key:
                to_delete: list[str] = []
                idx = 0
                target_norms = {
                    os.path.normcase(os.path.abspath(str(fonts_dir / n))) for n in target_names
                }
                target_lows = {n.lower() for n in target_names}
                while True:
                    try:
                        vname, vdata, _ = winreg.EnumValue(key, idx)
                        idx += 1
                    except OSError:
                        break
                    vn_low = str(vname).strip().lower()
                    vd_clean = str(vdata).strip().strip('"')
                    vd_low = vd_clean.lower()
                    matched = (
                        vn_low in ("shiwei pearl sc (truetype)", "shiwei pearl sc semibold (truetype)")
                        or vd_low in target_lows
                    )
                    if not matched and vd_clean:
                        try:
                            matched = os.path.normcase(os.path.abspath(vd_clean)) in target_norms
                        except OSError:
                            matched = False
                    if matched:
                        to_delete.append(str(vname))
                for vname in to_delete:
                    try:
                        winreg.DeleteValue(key, vname)
                        removed_reg.append(vname)
                    except OSError:
                        pass
        except OSError:
            pass

    gdi32 = None
    if notify_windows and os.name == "nt":
        try:
            gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)
            gdi32.RemoveFontResourceW.argtypes = [wintypes.LPCWSTR]
            gdi32.RemoveFontResourceW.restype = wintypes.BOOL
        except Exception:
            gdi32 = None

    if fonts_dir.is_dir():
        for name in target_names:
            fp = fonts_dir / name
            if not fp.is_file():
                continue
            if gdi32 is not None:
                try:
                    gdi32.RemoveFontResourceW(str(fp))
                except Exception:
                    pass
            try:
                fp.unlink()
                removed_files.append(name)
            except OSError:
                # 占用兜底：尝试改名为 .old 并在末尾清理，仍失败则记入 busy_files
                try:
                    old_p = _unique_old_font_path(fp)
                    os.rename(fp, old_p)
                    removed_files.append(name)
                except OSError:
                    busy_files.append(name)
        cleaned_old = _cleanup_old_font_files(fonts_dir)
    else:
        cleaned_old = []

    if notify_windows and os.name == "nt" and (removed_files or removed_reg):
        try:
            user32 = ctypes.WinDLL("user32", use_last_error=True)
            user32.SendMessageTimeoutW.argtypes = [
                wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM,
                wintypes.UINT, wintypes.UINT, ctypes.POINTER(wintypes.DWORD),
            ]
            user32.SendMessageTimeoutW.restype = wintypes.LPARAM
            out_dw = wintypes.DWORD(0)
            user32.SendMessageTimeoutW(0xFFFF, 0x001D, 0, 0, 0x0002, 1000, ctypes.byref(out_dw))
        except Exception:
            pass

    return {
        "ok": True,
        "user_fonts_dir": str(fonts_dir),
        "removed_files": removed_files,
        "busy_files": busy_files,
        "removed_registry_entries": removed_reg,
        "cleaned_old_files": cleaned_old,
        "action": "uninstalled" if (removed_files or removed_reg) else "not_installed",
    }


# =============================================================================
# 3. 内置狮尾珍珠字体资产缺失保护（不再自动下载纯字体，避免时钟溢出回归）
# =============================================================================
def download_sarasa_from_github(
    assets_fonts_dir: Path = config.ASSETS_FONTS_DIR,
    *,
    timeout: int = 30,
) -> dict[str, Any]:
    """
    v3.3.0 起内置字体为「狮尾珍珠完全体」处理后产物（Shiwei Pearl SC）：
    运行时 Python 无 fontTools，无法在线下载后即时处理度量/数字宽度，因此这里显式拒绝自动下载，改为提示修复安装。
    """
    raise RuntimeError(
        "内置字体底板缺失：不再从 GitHub 自动下载纯字体（会回归 HUD 时钟溢出/上下削边问题）。\n"
        f"请重新安装/修复工具箱以恢复 {Path(assets_fonts_dir) / FONT_REG_FILENAME} 与 {FONT_SB_FILENAME}，"
        "或使用 scripts/build_shiwei_pearl_font.py 由 狮尾珍珠完全体.ttf 重新生成字体底板。"
    )


def sync_patch_fonts(patch_dir: Path, assets_dir: Path = config.ASSETS_FONTS_DIR) -> None:
    """从更新后的补丁包补齐内置双字重，仅接受当前脚本已锁定的两个字体。"""
    slots = {BUNDLE_FONT_SLOT_D: FONT_REG_FILENAME, BUNDLE_FONT_SLOT_E: FONT_SB_FILENAME}
    if all((assets_dir / name).is_file() and bundles.sha256_file(assets_dir / name) == EXPECTED_FONT_SHA256[name]
           for name in slots.values()):
        return
    payload = bundles.extract_files_batch(patch_dir / "_.index.bin", list(slots))
    for slot, name in slots.items():
        if bundles.sha256_bytes(payload[slot]) != EXPECTED_FONT_SHA256[name]:
            raise ValueError("补丁包中的字体与当前脚本版本不匹配，请更新脚本和补丁包。")
    for slot, name in slots.items():
        config.atomic_write_bytes(assets_dir / name, payload[slot])


def ensure_assets_fonts(
    *,
    assets_fonts_dir: Path = config.ASSETS_FONTS_DIR,
    allow_download: bool = False,
) -> tuple[Path, Path]:
    """确保 assets\\fonts 下的双字重狮尾珍珠字体存在并通过 TrueType 校验。"""
    reg_path = Path(assets_fonts_dir) / FONT_REG_FILENAME
    sb_path = Path(assets_fonts_dir) / FONT_SB_FILENAME
    if reg_path.is_file() and sb_path.is_file():
        validate_sarasa_ttf(reg_path, expect_semibold=False,
                            expected_sha256=EXPECTED_FONT_SHA256.get(FONT_REG_FILENAME))
        validate_sarasa_ttf(sb_path, expect_semibold=True,
                            expected_sha256=EXPECTED_FONT_SHA256.get(FONT_SB_FILENAME))
        return reg_path, sb_path

    if allow_download:
        download_sarasa_from_github(assets_fonts_dir)
        return reg_path, sb_path

    raise FileNotFoundError(
        f"工具箱内置字体缺失，请将以下两个文件放置到 {assets_fonts_dir} 目录中：\n"
        f"  - {FONT_REG_FILENAME}\n"
        f"  - {FONT_SB_FILENAME}"
    )


# =============================================================================
# 4. uisettings XML 动态安全改写与状态审计
# =============================================================================
def _decode_xml_utf16(raw: bytes) -> str:
    if raw.startswith(b"\xff\xfe"):
        return raw[2:].decode("utf-16-le")
    if raw.startswith(b"\xef\xbb\xbf"):
        return raw[3:].decode("utf-8")
    return raw.decode("utf-16-le")


def inspect_uisettings_font_state(raw: bytes, *, is_console: bool = False) -> dict[str, Any]:
    text = _decode_xml_utf16(raw)
    has_sarasa_reg = f'typeface="{SARASA_REG_TYPEFACE}"' in text
    has_sarasa_sb = f'typeface="{SARASA_SB_TYPEFACE}"' in text
    has_cleartype = 'quality="ClearTypeNatural"' in text
    has_slot_d = "FZFWZhuZiAOldMincho-D.ttf" in text
    has_slot_e = "FZFWZhuZiAOldMincho-E.ttf" in text
    has_fzfw_old = "FZFWZhuZiAOldMinchoD_POE2" in text or "FZFWZhuZiAOldMinchoE_POE2" in text
    slots_ok = True if is_console else (has_slot_d and has_slot_e)
    return {
        "has_sarasa_regular": has_sarasa_reg,
        "has_sarasa_semibold": has_sarasa_sb,
        "has_cleartype_natural": has_cleartype,
        "has_font_slot_d": has_slot_d,
        "has_font_slot_e": has_slot_e,
        "has_legacy_fzfw_typeface": has_fzfw_old,
        "is_sarasa_active": has_sarasa_reg and has_sarasa_sb and not has_fzfw_old and slots_ok,
    }


def _find_installed_font_typeface_by_slot(xml_text: str, slot_filename: str) -> str | None:
    """属性顺序无关地提取指向指定 TTF 槽位的 <InstalledFont> typeface 属性。"""
    for m in re.finditer(r"<InstalledFont\b[^>]*>", xml_text, flags=re.IGNORECASE):
        tag = m.group(0)
        if slot_filename.lower() not in tag.lower():
            continue
        mt = re.search(r'typeface="([^"]+)"', tag, flags=re.IGNORECASE)
        if mt:
            return mt.group(1)
    return None


def _replace_typeface_in_xml_attrs(xml_text: str, old_name: str, new_name: str) -> str:
    """仅替换 XML 中 typeface="..." 与 fonts="..." 列表内的精确字体名，绝不破坏标签结构。"""
    def _repl_typeface(m: re.Match[str]) -> str:
        return f'typeface="{new_name}"' if m.group(1) == old_name else m.group(0)

    def _repl_fonts(m: re.Match[str]) -> str:
        parts = [p.strip() for p in m.group(1).split(",")]
        replaced = [new_name if p == old_name else p for p in parts]
        return f'fonts="{",".join(replaced)}"'

    out = re.sub(r'typeface="([^"]+)"', _repl_typeface, xml_text)
    out = re.sub(r'fonts="([^"]+)"', _repl_fonts, out)
    return out


def _bind_ui_digits(text: str) -> str:
    """只补齐继承自默认 UI 的四个数字样式，保留已有的同名配置。"""
    root = ET.fromstring(text)
    if root.tag != "Props" or root.get("id") != "PathOfExile":
        return text
    extra = []
    for name in ("UltimatumRewardCount", "UltimatumTimerLabel"):
        if root.find(f"./Font[@id='{name}']") is None:
            extra.append(f'\t<Font id="{name}" typeface="{SARASA_REG_TYPEFACE}" size="30"/>')
    if root.find("./Props[@id='DeathRecapPanel']") is None:
        extra.extend([
            '\t<Props id="DeathRecapPanel">',
            f'\t\t<Font id="DamageValue" typeface="{SARASA_REG_TYPEFACE}" size="28"/>',
            f'\t\t<Font id="DamagePopup" typeface="{SARASA_REG_TYPEFACE}" size="22"/>',
            '\t</Props>',
        ])
    if not extra:
        return text
    pos = text.rindex("</Props>")
    return text[:pos] + "\r\n".join(extra) + "\r\n" + text[pos:]


def patch_uisettings_xml_for_sarasa(raw: bytes, label: str = "uisettings.xml") -> bytes:
    """
    动态安全改写 uisettings.traditional chinese.xml 或 uisettings.console.xml：
    - 保留 ClearTypeNatural 与原有的 value="Art/2DArt/Fonts/FZFWZhuZiAOldMincho-D/E.ttf" 路径
    - 兼容真实 POE2 `<Props id="PathOfExile" ...>` 与 `<UISettings>` 根节点
    - 兼容三种输入形态：
      1) 已是狮尾珍珠且槽位完整 -> 幂等返回原字节
      2) A大 / FZFW 或第三方 InstalledFont XML -> 按长优先替换属性中的 typeface/fonts（防前缀碰撞）
      3) 官方原版 Noto Sans CJK TC / Console XML -> 注入 InstalledFont (复用既有 FZFW-D/E 槽位) + 更新 FallbackFont 与 typeface
    """
    text = _decode_xml_utf16(raw)
    ET.fromstring(text)  # 先验证原 XML 合法

    is_console = "console" in label.lower()
    state = inspect_uisettings_font_state(raw, is_console=is_console)
    if state["is_sarasa_active"]:
        return b"\xff\xfe" + _bind_ui_digits(text).encode("utf-16-le")

    new_text = text

    # Case A: 含有 FZFWZhuZiAOldMinchoD_POE2 D / E（A大原版字体版）
    if "FZFWZhuZiAOldMinchoD_POE2 D" in new_text or "FZFWZhuZiAOldMinchoE_POE2 E" in new_text:
        new_text = (
            new_text
            .replace("FZFWZhuZiAOldMinchoD_POE2 D", SARASA_REG_TYPEFACE)
            .replace("FZFWZhuZiAOldMinchoE_POE2 E", SARASA_SB_TYPEFACE)
        )
    else:
        # Case B: 其他第三方改过 InstalledFont 的 typeface，属性顺序无关提取并按长度降序仅替换属性值（防前缀碰撞）
        tf_d = _find_installed_font_typeface_by_slot(new_text, "FZFWZhuZiAOldMincho-D.ttf")
        tf_e = _find_installed_font_typeface_by_slot(new_text, "FZFWZhuZiAOldMincho-E.ttf")
        repl_pairs: list[tuple[str, str]] = []
        if tf_d and tf_d != SARASA_REG_TYPEFACE:
            repl_pairs.append((tf_d, SARASA_REG_TYPEFACE))
        if tf_e and tf_e != SARASA_SB_TYPEFACE:
            repl_pairs.append((tf_e, SARASA_SB_TYPEFACE))
        for old_tf, new_tf in sorted(repl_pairs, key=lambda x: len(x[0]), reverse=True):
            new_text = _replace_typeface_in_xml_attrs(new_text, old_tf, new_tf)

        # Case B+: 兼容从旧版工具箱（v3.2.x Sarasa UI SC，含无 InstalledFont 标签的 console XML）升级到 Shiwei Pearl SC
        if "Sarasa UI SC" in new_text:
            new_text = _replace_typeface_in_xml_attrs(new_text, "Sarasa UI SC SemiBold", SARASA_SB_TYPEFACE)
            new_text = _replace_typeface_in_xml_attrs(new_text, "Sarasa UI SC", SARASA_REG_TYPEFACE)

        # Case C: 官方原版 XML（使用 Noto Sans CJK TC / Bold，或 console 原版使用 Fontin/Fontin Smallcaps）
        if "Noto Sans CJK TC" in new_text:
            for bold_noto in ("Noto Sans CJK TC Bold", "Noto Sans CJK TC SemiBold", "Noto Sans CJK TC Medium"):
                if bold_noto in new_text:
                    new_text = _replace_typeface_in_xml_attrs(new_text, bold_noto, SARASA_SB_TYPEFACE)

            def _repl_noto_font(match: re.Match[str]) -> str:
                tag = match.group(0)
                is_bold = (
                    'weight="700"' in tag
                    or 'bold="true"' in tag
                    or bool(re.search(r'id="[^"]*(?:Large|Title|LabelNormal)[^"]*"', tag))
                )
                tf = SARASA_SB_TYPEFACE if is_bold else SARASA_REG_TYPEFACE
                return tag.replace('typeface="Noto Sans CJK TC"', f'typeface="{tf}"')

            new_text = re.sub(
                r'<Font\b[^>]*typeface="Noto Sans CJK TC"[^>]*/?>',
                _repl_noto_font,
                new_text,
            )
            new_text = _replace_typeface_in_xml_attrs(new_text, "Noto Sans CJK TC", SARASA_REG_TYPEFACE)
        elif is_console and ('typeface="Fontin"' in new_text or 'typeface="Fontin Smallcaps"' in new_text):
            new_text = new_text.replace('typeface="Fontin Smallcaps"', f'typeface="{SARASA_SB_TYPEFACE}"')
            new_text = new_text.replace('typeface="Fontin"', f'typeface="{SARASA_REG_TYPEFACE}"')

    # 非 console XML 确保存在 FZFWD/FZFWE InstalledFont 槽位（兼容 <Props> 与 <UISettings> 根节点）与 CJK FallbackFont
    if not is_console:
        if "FZFWZhuZiAOldMincho-D.ttf" not in new_text or "FZFWZhuZiAOldMincho-E.ttf" not in new_text:
            inject_parts: list[str] = []
            if "FZFWZhuZiAOldMincho-D.ttf" not in new_text:
                inject_parts.append(
                    '\t<InstalledFont id="FZFWD" typeface="Shiwei Pearl SC" quality="ClearTypeNatural" '
                    'value="Art/2DArt/Fonts/FZFWZhuZiAOldMincho-D.ttf"/>\r\n'
                )
            if "FZFWZhuZiAOldMincho-E.ttf" not in new_text:
                inject_parts.append(
                    '\t<InstalledFont id="FZFWE" typeface="Shiwei Pearl SC SemiBold" quality="ClearTypeNatural" '
                    'value="Art/2DArt/Fonts/FZFWZhuZiAOldMincho-E.ttf"/>\r\n'
                )
            inject_lines = "".join(inject_parts)
            new_text, n_sub = re.subn(
                r"(<(?:Props|UISettings)\b[^>]*>\r?\n)",
                r"\1" + inject_lines,
                new_text,
                count=1,
            )
            if n_sub == 0:
                new_text = re.sub(
                    r"(<(?:Props|UISettings)\b[^>]*>)",
                    r"\1\r\n" + inject_lines,
                    new_text,
                    count=1,
                )

        # 确保 InstalledFont FZFWD/FZFWE 保留 ClearTypeNatural
        for slot_pat, tf in (
            (r'<InstalledFont\b[^>]*FZFWZhuZiAOldMincho-D\.ttf"[^>]*/?>', SARASA_REG_TYPEFACE),
            (r'<InstalledFont\b[^>]*FZFWZhuZiAOldMincho-E\.ttf"[^>]*/?>', SARASA_SB_TYPEFACE),
        ):
            def _ensure_ct(m: re.Match[str], _tf: str = tf) -> str:
                tag = m.group(0)
                if 'quality="ClearTypeNatural"' not in tag:
                    tag = tag.replace(f'typeface="{_tf}"', f'typeface="{_tf}" quality="ClearTypeNatural"')
                return tag
            new_text = re.sub(slot_pat, _ensure_ct, new_text, flags=re.IGNORECASE)

        # 属性顺序无关更新或插入 <FallbackFont id="CJK" .../>
        fb_m = re.search(r'<FallbackFont\b[^>]*\bid="CJK"[^>]*/?>', new_text, flags=re.IGNORECASE)
        if fb_m:
            fb_tag = fb_m.group(0)
            fm = re.search(r'fonts="([^"]*)"', fb_tag)
            if fm and SARASA_REG_TYPEFACE not in fm.group(1):
                new_fb_tag = fb_tag.replace(
                    fm.group(0),
                    f'fonts="{SARASA_REG_TYPEFACE},{SARASA_SB_TYPEFACE},{fm.group(1)}"',
                )
                new_text = new_text[: fb_m.start()] + new_fb_tag + new_text[fb_m.end() :]
        else:
            fb_line = (
                '\t<FallbackFont id="CJK" ranges="CJK" '
                'fonts="Shiwei Pearl SC,Shiwei Pearl SC SemiBold,Fontin Smallcaps,Microsoft YaHei,Simsun,PMinglu,Gulim,MS UI Gothic"/>\r\n'
            )
            new_text, n_fb = re.subn(
                r'(FZFWZhuZiAOldMincho-E\.ttf"[^>]*/?>\r?\n)',
                r"\1" + fb_line,
                new_text,
                count=1,
            )
            if n_fb == 0:
                new_text = re.sub(
                    r"(<(?:Props|UISettings)\b[^>]*>\r?\n)",
                    r"\1" + fb_line,
                    new_text,
                    count=1,
                )

    new_text = _bind_ui_digits(new_text)
    # 校验最终 XML 合法性与槽位完整
    ET.fromstring(new_text)
    if f'typeface="{SARASA_REG_TYPEFACE}"' not in new_text:
        raise RuntimeError(f"{label} 改写后未包含 {SARASA_REG_TYPEFACE}")
    if not is_console and ("FZFWZhuZiAOldMincho-D.ttf" not in new_text or "FZFWZhuZiAOldMincho-E.ttf" not in new_text):
        raise RuntimeError(f"{label} 改写后缺少 FZFW 字体槽位定义")
    return b"\xff\xfe" + new_text.encode("utf-16-le")


# =============================================================================
# 5. 跨版本单独注入狮尾珍珠字体（维护菜单 [3] -> [6] 与跨版本增量修复共用底层）
# =============================================================================
def build_sarasa_font_patch_entries(
    index_bin: Path,
    *,
    assets_fonts_dir: Path = config.ASSETS_FONTS_DIR,
    allow_download: bool = False,
) -> tuple[dict[str, bytes], dict[str, Any]]:
    """
    提取当前游戏 uisettings XML，动态改写为狮尾珍珠字体，并装载双字重 TTF 到既有 FZFW 槽位。
    仅返回待写入字典，不直接写盘（便于与跨版本增量修复合并一次性事务写入）。
    """
    reg_path, sb_path = ensure_assets_fonts(
        assets_fonts_dir=assets_fonts_dir,
        allow_download=allow_download,
    )
    reg_bytes = reg_path.read_bytes()
    sb_bytes = sb_path.read_bytes()

    extracted = bundles.extract_files_batch(
        index_bin,
        [BUNDLE_UI_TC, BUNDLE_UI_CONSOLE],
        allow_missing=True,
    )

    entries: dict[str, bytes] = {
        BUNDLE_FONT_SLOT_D: reg_bytes,
        BUNDLE_FONT_SLOT_E: sb_bytes,
    }
    xml_report: dict[str, str] = {}

    for xml_path in (BUNDLE_UI_TC, BUNDLE_UI_CONSOLE):
        if xml_path in extracted:
            entries[xml_path] = patch_uisettings_xml_for_sarasa(extracted[xml_path], xml_path)
            xml_report[xml_path] = "patched"
        else:
            xml_report[xml_path] = "missing_skipped"

    return entries, {
        "regular_ttf_sha256": bundles.sha256_bytes(reg_bytes),
        "semibold_ttf_sha256": bundles.sha256_bytes(sb_bytes),
        "xml_status": xml_report,
    }


def inject_sarasa_fonts(
    game_dir: Path,
    *,
    backup_root: Path = config.BACKUPS_DIR,
    assets_fonts_dir: Path = config.ASSETS_FONTS_DIR,
    allow_download: bool = False,
    install_system_font: bool = True,
    process_names_override: Iterable[str] | None = None,
) -> dict[str, Any]:
    """维护菜单 [3] -> [6]：跨版本单独注入/修复狮尾珍珠字体（含系统字体自检静默补装 + 事务性冷读回校验）。"""
    game_dir = Path(game_dir).resolve()
    index_bin = game_dir / "Bundles2" / "_.index.bin"

    entries, font_meta = build_sarasa_font_patch_entries(
        index_bin,
        assets_fonts_dir=assets_fonts_dir,
        allow_download=allow_download,
    )

    tx_result = bundles.apply_patch_entries_transactional(
        game_dir,
        entries,
        operation_name="inject_sarasa_fonts",
        backup_root=backup_root,
        process_names_override=process_names_override,
    )

    sys_font_result = None
    if install_system_font:
        try:
            sys_font_result = install_system_sarasa_silent(assets_fonts_dir=assets_fonts_dir)
        except Exception as exc:
            sys_font_result = {"action": "failed", "error": str(exc)}

    return {
        "status": "ok",
        "font_meta": font_meta,
        "system_font": sys_font_result,
        "transaction": tx_result,
    }

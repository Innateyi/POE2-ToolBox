"""
更纱黑体 UI 简体字体管理模块：
1. 纯 Python TrueType 校验（验证 \x00\x01\x00\x00 文件头与 name 表家族名）
2. 自动自检并用户级静默安装到 %LOCALAPPDATA%\\Microsoft\\Windows\\Fonts + HKCU 注册表（零 UAC 弹窗）
3. 若 assets\\fonts\\*.ttf 意外缺失，支持从 GitHub 官方 be5invis/Sarasa-Gothic Release 兜底下载
   （优先用 Windows 内置 tar.exe / Python zipfile 解压，不假设系统有 7z.exe，失败不阻塞物价更新）
4. 动态安全改写 uisettings.traditional chinese.xml 与 uisettings.console.xml（保留 ClearTypeNatural 与原有 FZFW 路径）
5. 跨版本单独注入更纱黑体双字重（仅复用既有 FZFW 字体槽位哈希，绝不新增路径）
"""
from __future__ import annotations

import ctypes
from ctypes import wintypes
import json
import os
import re
import shutil
import struct
import subprocess
import tempfile
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any, Iterable

try:
    import winreg
except ImportError:  # pragma: no cover
    winreg = None

from . import bundles, config

FONT_REG_FILENAME = "SarasaUiSC-Regular.ttf"
FONT_SB_FILENAME = "SarasaUiSC-SemiBold.ttf"

BUNDLE_FONT_SLOT_D = "art/2dart/fonts/fzfwzhuziaoldmincho-d.ttf"
BUNDLE_FONT_SLOT_E = "art/2dart/fonts/fzfwzhuziaoldmincho-e.ttf"
BUNDLE_UI_TC = "metadata/ui/uisettings.traditional chinese.xml"
BUNDLE_UI_CONSOLE = "metadata/ui/uisettings.console.xml"

SARASA_REG_TYPEFACE = "Sarasa UI SC"
SARASA_SB_TYPEFACE = "Sarasa UI SC SemiBold"

GITHUB_SARASA_LATEST_API = "https://api.github.com/repos/be5invis/Sarasa-Gothic/releases/latest"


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


def validate_sarasa_ttf(ttf_path: Path, *, expect_semibold: bool = False) -> dict[str, Any]:
    """验证更纱黑体 TTF 文件头 (\\x00\\x01\\x00\\x00) 与 name 表家族名。"""
    ttf_path = Path(ttf_path)
    if not ttf_path.is_file():
        raise FileNotFoundError(f"字体文件不存在：{ttf_path}")
    data = ttf_path.read_bytes()
    names = parse_ttf_name_table(data)
    all_names = [s for vals in names.values() for s in vals]
    family_names = names.get(1, []) + names.get(16, []) + names.get(4, [])
    has_sarasa = any("sarasa" in s.lower() and "sc" in s.lower() for s in family_names)
    if not has_sarasa:
        raise ValueError(f"字体 name 表未包含 Sarasa UI SC 家族名：{ttf_path.name} -> {family_names[:6]}")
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
) -> dict[str, Any]:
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
                vals_joined = "\n".join(found_vals.values())
                has_r = FONT_REG_FILENAME.lower() in vals_joined
                has_s = FONT_SB_FILENAME.lower() in vals_joined
                if not has_r:
                    missing_reg_entries.append(FONT_REG_FILENAME)
                if not has_s:
                    missing_reg_entries.append(FONT_SB_FILENAME)
                reg_key_ok = has_r and has_s
        except OSError:
            missing_reg_entries = [FONT_REG_FILENAME, FONT_SB_FILENAME]
            reg_key_ok = False

    return {
        "user_fonts_dir": str(fonts_dir),
        "regular_file_exists": reg_ok,
        "semibold_file_exists": sb_ok,
        "registry_ok": reg_key_ok,
        "missing_registry_entries": missing_reg_entries,
        "installed": reg_ok and sb_ok and reg_key_ok,
    }


def install_system_sarasa_silent(
    *,
    assets_fonts_dir: Path = config.ASSETS_FONTS_DIR,
    user_fonts_dir: Path | None = None,
    register_hkcu: bool = True,
    notify_windows: bool = True,
) -> dict[str, Any]:
    """如当前用户系统缺少更纱黑体，从工具箱内置目录静默安装（无需管理员 UAC）。"""
    src_reg = Path(assets_fonts_dir) / FONT_REG_FILENAME
    src_sb = Path(assets_fonts_dir) / FONT_SB_FILENAME
    validate_sarasa_ttf(src_reg, expect_semibold=False)
    validate_sarasa_ttf(src_sb, expect_semibold=True)

    status_before = check_system_sarasa_status(
        user_fonts_dir=user_fonts_dir,
        check_registry=register_hkcu,
    )
    if status_before["installed"]:
        return {"action": "already_installed", "status": status_before}

    fonts_dir = Path(user_fonts_dir) if user_fonts_dir is not None else get_user_fonts_dir()
    fonts_dir.mkdir(parents=True, exist_ok=True)
    dst_reg = fonts_dir / FONT_REG_FILENAME
    dst_sb = fonts_dir / FONT_SB_FILENAME

    installed_files: list[str] = []
    for src, dst in ((src_reg, dst_reg), (src_sb, dst_sb)):
        if not dst.is_file() or bundles.sha256_file(dst) != bundles.sha256_file(src):
            config.atomic_copy_file(src, dst)
            installed_files.append(dst.name)

    if register_hkcu and winreg is not None:
        with winreg.CreateKey(
            winreg.HKEY_CURRENT_USER,
            r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts",
        ) as key:
            winreg.SetValueEx(key, "Sarasa UI SC (TrueType)", 0, winreg.REG_SZ, str(dst_reg))
            winreg.SetValueEx(key, "Sarasa UI SC SemiBold (TrueType)", 0, winreg.REG_SZ, str(dst_sb))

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
    )
    return {
        "action": "installed",
        "copied_files": installed_files,
        "status": status_after,
    }


# =============================================================================
# 3. assets\fonts\*.ttf 缺失时从 GitHub 官方 Release 兜底下载
# =============================================================================
def download_sarasa_from_github(
    assets_fonts_dir: Path = config.ASSETS_FONTS_DIR,
    *,
    timeout: int = 30,
) -> dict[str, Any]:
    """
    当内置 assets\\fonts\\*.ttf 意外缺失时，从 GitHub 官方 be5invis/Sarasa-Gothic Release 下载并提取。
    使用 Windows 内置 tar.exe（libarchive 原生支持 .7z/.zip）或 Python zipfile，不假设系统有 7z.exe。
    """
    assets_fonts_dir = Path(assets_fonts_dir)
    assets_fonts_dir.mkdir(parents=True, exist_ok=True)

    req = urllib.request.Request(
        GITHUB_SARASA_LATEST_API,
        headers={"User-Agent": "POE2-Portable-Toolbox/1.0", "Accept": "application/vnd.github+json"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        release = json.loads(resp.read().decode("utf-8"))

    assets = release.get("assets", [])
    chosen = None
    # 优先选择 Hinted 版 SarasaUiSC-TTF-*.zip / .7z（明确排除 Unhinted 模糊版）
    for ext in (".zip", ".7z"):
        for a in assets:
            name = str(a.get("name", ""))
            low = name.lower()
            if "sarasauisc-ttf" in low and "unhinted" not in low and low.endswith(ext):
                chosen = a
                break
        if chosen:
            break
    if not chosen:
        raise RuntimeError(
            "未在 GitHub be5invis/Sarasa-Gothic 最新 Release 中找到 Hinted 版 SarasaUiSC-TTF 资源包。"
        )

    dl_url = str(chosen["browser_download_url"])
    asset_name = str(chosen["name"])

    with tempfile.TemporaryDirectory(prefix="poe2_sarasa_dl_") as tmp:
        tmp_dir = Path(tmp)
        archive_path = tmp_dir / asset_name
        extract_dir = tmp_dir / "extracted"
        extract_dir.mkdir(parents=True, exist_ok=True)

        dl_req = urllib.request.Request(dl_url, headers={"User-Agent": "POE2-Portable-Toolbox/1.0"})
        with urllib.request.urlopen(dl_req, timeout=max(timeout, 60)) as resp, archive_path.open("wb") as out_f:
            shutil.copyfileobj(resp, out_f)

        if asset_name.lower().endswith(".zip"):
            extract_root = extract_dir.resolve()
            with zipfile.ZipFile(archive_path, "r") as zf:
                for info in zf.infolist():
                    if info.is_dir():
                        continue
                    rel_norm = info.filename.replace("\\", "/")
                    if rel_norm.startswith("/") or ":" in rel_norm or ".." in rel_norm.split("/"):
                        raise RuntimeError(f"字体压缩包包含非法路径，已安全拦截：{info.filename}")
                    dest = (extract_root / rel_norm).resolve()
                    if not dest.is_relative_to(extract_root):
                        raise RuntimeError(f"字体压缩包存在路径穿越，已安全拦截：{info.filename}")
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    with zf.open(info, "r") as src_f, dest.open("wb") as dst_f:
                        shutil.copyfileobj(src_f, dst_f)
        else:
            tar_exe = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "tar.exe"
            if not tar_exe.is_file():
                raise RuntimeError(
                    f"下载了 {asset_name}，但当前系统缺少 System32\\tar.exe 无法解压 .7z。"
                    f"请手动下载并放置到：{assets_fonts_dir}"
                )
            proc = subprocess.run(
                [str(tar_exe), "-xf", str(archive_path), "-C", str(extract_dir)],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=120,
            )
            if proc.returncode != 0:
                raise RuntimeError(
                    f"使用 Windows tar.exe 解压 {asset_name} 失败：{proc.stderr.strip()}\n"
                    f"请手动放置 {FONT_REG_FILENAME} 与 {FONT_SB_FILENAME} 到：{assets_fonts_dir}"
                )

        found_reg = next(extract_dir.rglob(FONT_REG_FILENAME), None)
        found_sb = next(extract_dir.rglob(FONT_SB_FILENAME), None)
        if not found_reg or not found_sb:
            raise RuntimeError(f"解压后的压缩包中未找到 {FONT_REG_FILENAME} 或 {FONT_SB_FILENAME}")

        # 严格校验 TrueType 文件头与 name 表后再原子落盘
        validate_sarasa_ttf(found_reg, expect_semibold=False)
        validate_sarasa_ttf(found_sb, expect_semibold=True)

        config.atomic_copy_file(found_reg, assets_fonts_dir / FONT_REG_FILENAME)
        config.atomic_copy_file(found_sb, assets_fonts_dir / FONT_SB_FILENAME)

    return {
        "status": "downloaded",
        "release_tag": release.get("tag_name"),
        "asset_name": asset_name,
        "regular": validate_sarasa_ttf(assets_fonts_dir / FONT_REG_FILENAME, expect_semibold=False),
        "semibold": validate_sarasa_ttf(assets_fonts_dir / FONT_SB_FILENAME, expect_semibold=True),
    }


def ensure_assets_fonts(
    *,
    assets_fonts_dir: Path = config.ASSETS_FONTS_DIR,
    allow_download: bool = False,
) -> tuple[Path, Path]:
    """确保 assets\\fonts 下的双字重更纱黑体存在并通过 TrueType 校验。"""
    reg_path = Path(assets_fonts_dir) / FONT_REG_FILENAME
    sb_path = Path(assets_fonts_dir) / FONT_SB_FILENAME
    if reg_path.is_file() and sb_path.is_file():
        validate_sarasa_ttf(reg_path, expect_semibold=False)
        validate_sarasa_ttf(sb_path, expect_semibold=True)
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


def patch_uisettings_xml_for_sarasa(raw: bytes, label: str = "uisettings.xml") -> bytes:
    """
    动态安全改写 uisettings.traditional chinese.xml 或 uisettings.console.xml：
    - 保留 ClearTypeNatural 与原有的 value="Art/2DArt/Fonts/FZFWZhuZiAOldMincho-D/E.ttf" 路径
    - 兼容真实 POE2 `<Props id="PathOfExile" ...>` 与 `<UISettings>` 根节点
    - 兼容三种输入形态：
      1) 已是更纱黑体且槽位完整 -> 幂等返回原字节
      2) A大 / FZFW 或第三方 InstalledFont XML -> 按长优先替换属性中的 typeface/fonts（防前缀碰撞）
      3) 官方原版 Noto Sans CJK TC / Console XML -> 注入 InstalledFont (复用既有 FZFW-D/E 槽位) + 更新 FallbackFont 与 typeface
    """
    text = _decode_xml_utf16(raw)
    ET.fromstring(text)  # 先验证原 XML 合法

    is_console = "console" in label.lower()
    state = inspect_uisettings_font_state(raw, is_console=is_console)
    if state["is_sarasa_active"]:
        return b"\xff\xfe" + text.encode("utf-16-le")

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
                    '\t<InstalledFont id="FZFWD" typeface="Sarasa UI SC" quality="ClearTypeNatural" '
                    'value="Art/2DArt/Fonts/FZFWZhuZiAOldMincho-D.ttf"/>\r\n'
                )
            if "FZFWZhuZiAOldMincho-E.ttf" not in new_text:
                inject_parts.append(
                    '\t<InstalledFont id="FZFWE" typeface="Sarasa UI SC SemiBold" quality="ClearTypeNatural" '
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
                'fonts="Sarasa UI SC,Sarasa UI SC SemiBold,Fontin Smallcaps,Microsoft YaHei,Simsun,PMinglu,Gulim,MS UI Gothic"/>\r\n'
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

    # 校验最终 XML 合法性与槽位完整
    ET.fromstring(new_text)
    if f'typeface="{SARASA_REG_TYPEFACE}"' not in new_text:
        raise RuntimeError(f"{label} 改写后未包含 {SARASA_REG_TYPEFACE}")
    if not is_console and ("FZFWZhuZiAOldMincho-D.ttf" not in new_text or "FZFWZhuZiAOldMincho-E.ttf" not in new_text):
        raise RuntimeError(f"{label} 改写后缺少 FZFW 字体槽位定义")
    return b"\xff\xfe" + new_text.encode("utf-16-le")


# =============================================================================
# 5. 跨版本单独注入更纱黑体（维护菜单 [3] -> [6] 与跨版本增量修复共用底层）
# =============================================================================
def build_sarasa_font_patch_entries(
    index_bin: Path,
    *,
    assets_fonts_dir: Path = config.ASSETS_FONTS_DIR,
    allow_download: bool = False,
) -> tuple[dict[str, bytes], dict[str, Any]]:
    """
    提取当前游戏 uisettings XML，动态改写为更纱黑体，并装载双字重 TTF 到既有 FZFW 槽位。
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
    """维护菜单 [3] -> [6]：跨版本单独注入/修复更纱黑体（含系统字体自检静默补装 + 事务性冷读回校验）。"""
    game_dir = Path(game_dir).resolve()
    index_bin = game_dir / "Bundles2" / "_.index.bin"

    entries, font_meta = build_sarasa_font_patch_entries(
        index_bin,
        assets_fonts_dir=assets_fonts_dir,
        allow_download=allow_download,
    )

    sys_font_result = None
    if install_system_font:
        try:
            sys_font_result = install_system_sarasa_silent(assets_fonts_dir=assets_fonts_dir)
        except Exception as exc:
            sys_font_result = {"action": "failed", "error": str(exc)}

    tx_result = bundles.apply_patch_entries_transactional(
        game_dir,
        entries,
        operation_name="inject_sarasa_fonts",
        backup_root=backup_root,
        process_names_override=process_names_override,
    )
    return {
        "status": "ok",
        "font_meta": font_meta,
        "system_font": sys_font_result,
        "transaction": tx_result,
    }

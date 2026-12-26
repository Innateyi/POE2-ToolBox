"""
POE Overlay II Standalone 汉化补丁管理模块（纯 Python 标准库，零第三方依赖）：
- 自动探测 PoE Overlay II Standalone 安装目录（config.json -> 运行进程 -> 注册表卸载项 -> 常见路径）
- 仅修补解包在外的 resources/resources/plugins/plugin-host.cjs，绝不修改带签名的主程序或 app.asar
- 部署离线精简中文词典（assets/overlay/poe_overlay_zh_dict.json）+ 可选在线拉取 cdn1/cdn2.poeoverlay.com/trade2/cn 增量补全
- 完整备份、状态检测（未安装 / 已生效 / 待更新 / 已被软件更新覆盖）、一键无损还原与安全进程启停
"""
from __future__ import annotations

import ctypes
from ctypes import wintypes
from datetime import datetime
import hashlib
import json
import os
import re
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable

try:
    import winreg
except ImportError:  # pragma: no cover
    winreg = None

from . import config

PATCH_VERSION = "1.0.4"
PATCH_MARKER_START = "// >>> POE2_TOOLBOX_OVERLAY_ZH_PATCH"
PATCH_MARKER_END = "// <<< POE2_TOOLBOX_OVERLAY_ZH_PATCH <<<"

OVERLAY_EXE_NAME = "PoE Overlay II Standalone.exe"
PLUGIN_DIR_REL = Path("resources") / "resources" / "plugins"
PLUGIN_HOST_NAME = "plugin-host.cjs"
TRANSLATOR_NAME = "poe_overlay_zh_translator.cjs"
DICT_NAME = "poe_overlay_zh_dict.json"
BACKUP_HOST_NAME = "plugin-host.cjs.poe2tb.bak"

CDN_HOSTS: tuple[str, ...] = ("cdn1.poeoverlay.com", "cdn2.poeoverlay.com")
CDN_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 OAuth poeoverlay2/1.84.0"
)

_ADDON_LINE_RE = re.compile(
    r"^(?P<indent>[ \t]*)const\s+addon\s*=\s*require\(\s*addonPath\s*\)\s*;\s*$",
    re.MULTILINE,
)
_MARKER_BLOCK_RE = re.compile(
    r"[ \t]*// >>> POE2_TOOLBOX_OVERLAY_ZH_PATCH[^\n]*\n.*?"
    r"[ \t]*// <<< POE2_TOOLBOX_OVERLAY_ZH_PATCH <<<[ \t]*\n?",
    re.DOTALL,
)
_MARKER_VER_RE = re.compile(r"// >>> POE2_TOOLBOX_OVERLAY_ZH_PATCH\s+v([0-9A-Za-z._-]+)")
_BRACKET_PIPE_RE = re.compile(r"\[[^\[\]|]+\|([^\[\]]+)\]")
_BRACKET_SIMPLE_RE = re.compile(r"\[([^\[\]|]+)\]")
_NUM_RE = re.compile(r"(?<![A-Za-z0-9_])([+-]?\d+(?:\.\d+)?)(?![A-Za-z0-9_])")
_WS_RE = re.compile(r"\s+")


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _strip_poe2_markup(text: str) -> str:
    if not text or "[" not in text:
        return text
    prev = None
    cur = text
    while prev != cur and "[" in cur:
        prev = cur
        cur = _BRACKET_PIPE_RE.sub(r"\1", cur)
        cur = _BRACKET_SIMPLE_RE.sub(r"\1", cur)
    return cur


def _normalize_stat_pattern(text: str, *, keep_plus: bool = False) -> str:
    s = _strip_poe2_markup(text or "").strip()
    if not s:
        return ""
    s = s.replace("\r\n", "\n").replace("\r", "\n")
    if keep_plus:
        s = _NUM_RE.sub(lambda m: "+#" if m.group(1).startswith("+") else "#", s)
    else:
        s = _NUM_RE.sub("#", s).replace("+#", "#")
    return "\n".join(_WS_RE.sub(" ", ln).strip() for ln in s.split("\n")).lower()


# =============================================================================
# 目录校验与自动探测
# =============================================================================
def get_plugins_dir(overlay_dir: Path | str) -> Path:
    return Path(overlay_dir) / PLUGIN_DIR_REL


def get_plugin_host_path(overlay_dir: Path | str) -> Path:
    return get_plugins_dir(overlay_dir) / PLUGIN_HOST_NAME


def is_valid_overlay_dir(overlay_dir: Path | str | None) -> bool:
    """判断给定目录是否为有效的 PoE Overlay II Standalone 安装目录。"""
    if not overlay_dir:
        return False
    try:
        p = Path(overlay_dir)
        return p.is_dir() and get_plugin_host_path(p).is_file()
    except OSError:
        return False


def _normalize_candidate_dir(raw: Path | str | None) -> Path | None:
    """兼容用户传入根目录、exe 路径或 plugin-host.cjs 路径，统一归一化为安装根目录。"""
    if not raw:
        return None
    try:
        p = Path(str(raw).strip().strip('"')).expanduser()
    except Exception:
        return None
    if p.is_file():
        if p.name.lower() == OVERLAY_EXE_NAME.lower():
            p = p.parent
        elif p.name.lower() == PLUGIN_HOST_NAME:
            # <root>/resources/resources/plugins/plugin-host.cjs -> <root>
            p = p.parent.parent.parent.parent
        else:
            p = p.parent
    if is_valid_overlay_dir(p):
        return p.resolve()
    return None


def _parse_uninstall_dir(uninstall_str: str) -> Path | None:
    s = (uninstall_str or "").strip()
    if not s:
        return None
    if s.startswith('"'):
        end = s.find('"', 1)
        if end > 1:
            s = s[1:end]
    else:
        m = re.match(r"^(.+?\.exe)\b", s, flags=re.IGNORECASE)
        if m:
            s = m.group(1)
    try:
        p = Path(s)
        return p.parent if p.suffix.lower() == ".exe" else p
    except Exception:
        return None


def _detect_from_registry() -> list[tuple[Path, str]]:
    """从 Windows 注册表卸载项中探测 PoE Overlay II Standalone 安装路径与版本。"""
    found: list[tuple[Path, str]] = []
    if winreg is None:
        return found
    roots = [
        (winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Uninstall"),
        (winreg.HKEY_LOCAL_MACHINE, r"Software\Microsoft\Windows\CurrentVersion\Uninstall"),
        (winreg.HKEY_LOCAL_MACHINE, r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"),
    ]
    for hive, subkey in roots:
        try:
            with winreg.OpenKey(hive, subkey) as key:
                idx = 0
                while True:
                    try:
                        name = winreg.EnumKey(key, idx)
                        idx += 1
                    except OSError:
                        break
                    try:
                        with winreg.OpenKey(key, name) as item:
                            display_name = ""
                            display_ver = ""
                            install_loc = ""
                            uninstall_str = ""
                            for field, attr in (
                                ("DisplayName", "display_name"),
                                ("DisplayVersion", "display_ver"),
                                ("InstallLocation", "install_loc"),
                                ("UninstallString", "uninstall_str"),
                            ):
                                try:
                                    val, _ = winreg.QueryValueEx(item, field)
                                    val_s = str(val or "").strip()
                                    if attr == "display_name":
                                        display_name = val_s
                                    elif attr == "display_ver":
                                        display_ver = val_s
                                    elif attr == "install_loc":
                                        install_loc = val_s
                                    elif attr == "uninstall_str":
                                        uninstall_str = val_s
                                except OSError:
                                    pass
                            if "poe overlay ii" not in display_name.lower():
                                continue
                            for cand in (install_loc, _parse_uninstall_dir(uninstall_str)):
                                norm = _normalize_candidate_dir(cand)
                                if norm is not None:
                                    found.append((norm, display_ver))
                                    break
                    except OSError:
                        continue
        except OSError:
            continue
    return found


def find_overlay_processes() -> list[dict[str, Any]]:
    """列出正在运行的 PoE Overlay II Standalone.exe 进程（PID 与可执行文件路径）。"""
    if os.name != "nt":
        return []
    procs: list[dict[str, Any]] = []
    try:
        TH32CS_SNAPPROCESS = 0x00000002
        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000

        class PROCESSENTRY32W(ctypes.Structure):
            _fields_ = [
                ("dwSize", wintypes.DWORD),
                ("cntUsage", wintypes.DWORD),
                ("th32ProcessID", wintypes.DWORD),
                ("th32DefaultHeapID", ctypes.POINTER(ctypes.c_ulong)),
                ("th32ModuleID", wintypes.DWORD),
                ("cntThreads", wintypes.DWORD),
                ("th32ParentProcessID", wintypes.DWORD),
                ("pcPriClassBase", wintypes.LONG),
                ("dwFlags", wintypes.DWORD),
                ("szExeFile", wintypes.WCHAR * 260),
            ]

        kernel32 = ctypes.windll.kernel32
        snap = kernel32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
        if snap == wintypes.HANDLE(-1).value:
            return []
        try:
            pe = PROCESSENTRY32W()
            pe.dwSize = ctypes.sizeof(PROCESSENTRY32W)
            ok = kernel32.Process32FirstW(snap, ctypes.byref(pe))
            target_low = OVERLAY_EXE_NAME.lower()
            while ok:
                if (pe.szExeFile or "").lower() == target_low:
                    pid = int(pe.th32ProcessID)
                    exe_path = ""
                    hproc = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
                    if hproc:
                        try:
                            buf = ctypes.create_unicode_buffer(1024)
                            sz = wintypes.DWORD(len(buf))
                            if kernel32.QueryFullProcessImageNameW(hproc, 0, buf, ctypes.byref(sz)):
                                exe_path = buf.value
                        finally:
                            kernel32.CloseHandle(hproc)
                    procs.append({"pid": pid, "exe": exe_path})
                ok = kernel32.Process32NextW(snap, ctypes.byref(pe))
        finally:
            kernel32.CloseHandle(snap)
    except Exception:
        return []
    return procs


def stop_overlay_processes(*, timeout: float = 8.0) -> dict[str, Any]:
    """先温和请求退出 PoE Overlay II（让 LevelDB 正常落盘），超时后再强制结束。"""
    before = find_overlay_processes()
    if not before:
        return {"was_running": False, "stopped": True, "remaining_pids": []}
    if os.name != "nt":
        return {"was_running": True, "stopped": False, "remaining_pids": [p["pid"] for p in before]}

    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        subprocess.run(
            ["taskkill", "/IM", OVERLAY_EXE_NAME],
            capture_output=True,
            timeout=5,
            creationflags=creationflags,
        )
    except Exception:
        pass

    deadline = time.monotonic() + min(2.5, timeout * 0.4)
    while time.monotonic() < deadline:
        if not find_overlay_processes():
            return {"was_running": True, "stopped": True, "remaining_pids": []}
        time.sleep(0.2)

    try:
        subprocess.run(
            ["taskkill", "/F", "/T", "/IM", OVERLAY_EXE_NAME],
            capture_output=True,
            timeout=5,
            creationflags=creationflags,
        )
    except Exception:
        pass

    deadline2 = time.monotonic() + max(1.0, timeout - 2.5)
    while time.monotonic() < deadline2:
        if not find_overlay_processes():
            return {"was_running": True, "stopped": True, "remaining_pids": []}
        time.sleep(0.2)

    rem = [p["pid"] for p in find_overlay_processes()]
    return {"was_running": True, "stopped": len(rem) == 0, "remaining_pids": rem}


def start_overlay_process(overlay_dir: Path | str) -> bool:
    """后台独立拉起 PoE Overlay II Standalone.exe。"""
    exe = Path(overlay_dir) / OVERLAY_EXE_NAME
    if not exe.is_file():
        return False
    creationflags = (
        getattr(subprocess, "DETACHED_PROCESS", 0)
        | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    )
    subprocess.Popen(
        [str(exe)],
        cwd=str(exe.parent),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        stdin=subprocess.DEVNULL,
        creationflags=creationflags,
        close_fds=True,
    )
    return True


def detect_overlay_dir(
    *,
    config_path: Path = config.CONFIG_PATH,
    override: Path | str | None = None,
) -> Path | None:
    """按优先级自动定位 PoE Overlay II Standalone 安装目录。"""
    if override is not None:
        return _normalize_candidate_dir(override)

    # 1. config.json 中保存的 overlay_dir
    try:
        cfg = config.load_config(config_path)
        saved = _normalize_candidate_dir(cfg.get("overlay_dir"))
        if saved is not None:
            return saved
    except Exception:
        pass

    # 2. 正在运行的进程路径
    for proc in find_overlay_processes():
        norm = _normalize_candidate_dir(proc.get("exe"))
        if norm is not None:
            return norm

    # 3. 注册表卸载项
    for path, _ver in _detect_from_registry():
        if is_valid_overlay_dir(path):
            return path

    # 4. 常见安装路径兜底
    local_app = (os.environ.get("LOCALAPPDATA") or "").strip()
    candidates: list[Path] = []
    if local_app:
        candidates.append(Path(local_app) / "Programs" / "PoE Overlay II Standalone")
        candidates.append(Path(local_app) / "PoE Overlay II Standalone")
    for drive in ("C", "D", "E", "F", "G"):
        candidates.append(Path(f"{drive}:\\Program Files\\PoE Overlay II Standalone"))
        candidates.append(Path(f"{drive}:\\Program Files (x86)\\PoE Overlay II Standalone"))
        candidates.append(Path(f"{drive}:\\PoE Overlay II Standalone"))
    for cand in candidates:
        if is_valid_overlay_dir(cand):
            return cand.resolve()
    return None


def _detect_overlay_version(overlay_dir: Path) -> str:
    for path, ver in _detect_from_registry():
        try:
            if path.resolve() == overlay_dir.resolve() and ver:
                return ver
        except OSError:
            pass
    return ""


# =============================================================================
# plugin-host.cjs 钩子注入与剥离
# =============================================================================
def _build_hook_block(indent: str) -> str:
    lines = [
        f"{PATCH_MARKER_START} v{PATCH_VERSION} >>>",
        "const _poe2ZhWrapAddon = (rawAddon) => {",
        "    try {",
        f"        const tr = require(path.join(__dirname, '{TRANSLATOR_NAME}'));",
        "        const httpProxyIds = new Set();",
        "        const winApiIds = new Set();",
        "        return new Proxy(rawAddon, {",
        "            get(target, prop, receiver) {",
        "                if (prop === 'loadPlugin') {",
        "                    return (assemblyPath, typeName) => {",
        "                        const id = target.loadPlugin(assemblyPath, typeName);",
        "                        try {",
        "                            const asm = String(assemblyPath || '');",
        "                            const tn = String(typeName || '');",
        "                            if (/HttpProxy/i.test(asm) || /HttpProxy/i.test(tn)) {",
        "                                httpProxyIds.add(id);",
        "                            } else if (/WinAPI/i.test(asm) || /WinAPI/i.test(tn)) {",
        "                                winApiIds.add(id);",
        "                            }",
        "                        } catch (_) {}",
        "                        return id;",
        "                    };",
        "                }",
        "                if (prop === 'disposePlugin') {",
        "                    return (pluginId) => {",
        "                        try { httpProxyIds.delete(pluginId); winApiIds.delete(pluginId); } catch (_) {}",
        "                        return target.disposePlugin(pluginId);",
        "                    };",
        "                }",
        "                if (prop === 'callPlugin') {",
        "                    return async (pluginId, method, argsJson) => {",
        "                        if (winApiIds.has(pluginId) && method === 'getClipboard') {",
        "                            const rawResJson = await target.callPlugin(pluginId, method, argsJson);",
        "                            try {",
        "                                const resObj = JSON.parse(rawResJson);",
        "                                const nextRes = tr.transformClipboardResponse(resObj);",
        "                                if (nextRes !== resObj) {",
        "                                    return JSON.stringify(nextRes);",
        "                                }",
        "                            } catch (_) {}",
        "                            return rawResJson;",
        "                        }",
        "                        if (!httpProxyIds.has(pluginId)) {",
        "                            return target.callPlugin(pluginId, method, argsJson);",
        "                        }",
        "                        let reqArgs = null;",
        "                        let finalArgsJson = argsJson;",
        "                        try {",
        "                            reqArgs = JSON.parse(argsJson);",
        "                            const nextArgs = tr.transformRequest(method, reqArgs);",
        "                            if (nextArgs !== reqArgs) {",
        "                                reqArgs = nextArgs;",
        "                                finalArgsJson = JSON.stringify(nextArgs);",
        "                            }",
        "                        } catch (_) {}",
        "                        const rawResJson = await target.callPlugin(pluginId, method, finalArgsJson);",
        "                        try {",
        "                            const resObj = JSON.parse(rawResJson);",
        "                            const nextRes = tr.transformResponse(method, reqArgs, resObj);",
        "                            if (nextRes !== resObj) {",
        "                                return JSON.stringify(nextRes);",
        "                            }",
        "                        } catch (_) {}",
        "                        return rawResJson;",
        "                    };",
        "                }",
        "                const val = Reflect.get(target, prop, receiver);",
        "                return typeof val === 'function' ? val.bind(target) : val;",
        "            },",
        "        });",
        "    } catch (_) {",
        "        return rawAddon;",
        "    }",
        "};",
        "const addon = _poe2ZhWrapAddon(require(addonPath));",
        PATCH_MARKER_END,
    ]
    return "\n".join(indent + ln for ln in lines)


def is_plugin_host_patched(text: str) -> bool:
    return PATCH_MARKER_START in (text or "") and PATCH_MARKER_END in (text or "")


def extract_patch_version(text: str) -> str:
    m = _MARKER_VER_RE.search(text or "")
    return m.group(1) if m else ""


def strip_plugin_host_patch(text: str) -> str:
    """将已注入补丁块的 plugin-host.cjs 还原为原始 `const addon = require(addonPath);`。"""
    if not is_plugin_host_patched(text):
        return text
    return _MARKER_BLOCK_RE.sub("const addon = require(addonPath);\n", text, count=1)


def apply_plugin_host_patch(orig_text: str) -> str:
    """在原始（或已清理的）plugin-host.cjs 中幂等注入代理钩子。"""
    clean = strip_plugin_host_patch(orig_text)
    m = _ADDON_LINE_RE.search(clean)
    if not m:
        raise ValueError(
            "无法在 plugin-host.cjs 中定位 `const addon = require(addonPath);`，"
            "PoE Overlay II 新版本可能更改了插件宿主结构，已中止修改以防损坏。"
        )
    indent = m.group("indent") or ""
    hook = _build_hook_block(indent)
    return clean[: m.start()] + hook + clean[m.end() :]


# =============================================================================
# 在线 CDN 增量词典拉取与合并（只补缺，不覆盖工具箱已有译名）
# =============================================================================
def _build_urllib_opener(
    *,
    proxy: str | None = None,
    no_proxy: bool = False,
    config_path: Path = config.CONFIG_PATH,
) -> urllib.request.OpenerDirector:
    cfg = config.load_config(config_path)
    mode = str(cfg.get("proxy_mode") or "system").strip().lower()
    proxy_url = str(cfg.get("custom_proxy") or "").strip()
    if no_proxy:
        mode = "direct"
        proxy_url = ""
    elif proxy and proxy.strip():
        mode = "custom"
        proxy_url = proxy.strip()

    if mode == "direct":
        return urllib.request.build_opener(urllib.request.ProxyHandler({}))
    if mode == "custom" and proxy_url:
        return urllib.request.build_opener(
            urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url})
        )
    return urllib.request.build_opener()


def _fetch_cdn_json(
    opener: urllib.request.OpenerDirector,
    rel_path: str,
    *,
    timeout: float = 8.0,
) -> Any:
    last_err: Exception | None = None
    for host in CDN_HOSTS:
        url = f"https://{host}/{rel_path.lstrip('/')}"
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": CDN_USER_AGENT, "Accept": "application/json,*/*"},
            )
            with opener.open(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as exc:
            last_err = exc
    raise RuntimeError(f"无法拉取 {rel_path}: {last_err}")


def fetch_and_merge_cdn_delta(
    base_dict: dict[str, Any],
    *,
    proxy: str | None = None,
    no_proxy: bool = False,
    config_path: Path = config.CONFIG_PATH,
    timeout: float = 8.0,
    fetcher: Callable[[str], Any] | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """
    尝试拉取 cdn1/cdn2.poeoverlay.com/trade2/{cn,en}/{stats,static}.json，
    仅将离线词典中缺失的新增词缀/静态项增量并入（绝不覆盖工具箱已有译名）。
    网络异常时静默回退离线词典，返回 (merged_dict, meta)。
    """
    merged = json.loads(json.dumps(base_dict, ensure_ascii=False))
    meta: dict[str, Any] = {
        "attempted": True,
        "ok": False,
        "added_stat_by_id": 0,
        "added_en_patterns": 0,
        "added_static_ids": 0,
        "error": "",
    }
    try:
        if fetcher is None:
            opener = _build_urllib_opener(proxy=proxy, no_proxy=no_proxy, config_path=config_path)
            get_json = lambda rel: _fetch_cdn_json(opener, rel, timeout=timeout)
        else:
            get_json = fetcher

        cn_stats = get_json("trade2/cn/stats.json")
        cn_static = get_json("trade2/cn/static.json")
        en_stats = None
        try:
            en_stats = get_json("trade2/en/stats.json")
        except Exception:
            en_stats = None

        stat_by_id: dict[str, str] = merged.setdefault("stat_by_id", {})
        stat_by_hash: dict[str, str] = merged.setdefault("stat_by_hash", {})
        en_patterns: dict[str, str] = merged.setdefault("en_stat_patterns", {})
        en_exact: dict[str, str] = merged.setdefault("en_exact_mods", {})
        static_ids: dict[str, str] = merged.setdefault("static_ids", {})

        cn_stat_entries: dict[str, str] = {}
        if isinstance(cn_stats, list):
            for grp in cn_stats:
                for entry in (grp.get("entries") or []) if isinstance(grp, dict) else []:
                    sid = str(entry.get("id") or "").strip()
                    txt = _strip_poe2_markup(str(entry.get("text") or "")).strip()
                    if sid and txt and config.has_cjk(txt):
                        cn_stat_entries[sid] = txt
                        if sid not in stat_by_id:
                            stat_by_id[sid] = txt
                            meta["added_stat_by_id"] += 1
                        shash = sid.split(".", 1)[1] if "." in sid else sid
                        stat_by_hash.setdefault(shash, txt)

        if isinstance(en_stats, list) and cn_stat_entries:
            for grp in en_stats:
                for entry in (grp.get("entries") or []) if isinstance(grp, dict) else []:
                    sid = str(entry.get("id") or "").strip()
                    en_txt = _strip_poe2_markup(str(entry.get("text") or "")).strip()
                    zh_txt = cn_stat_entries.get(sid)
                    if not en_txt or not zh_txt:
                        continue
                    if "#" in en_txt or _NUM_RE.search(en_txt):
                        kp = _normalize_stat_pattern(en_txt, keep_plus=True)
                        kl = _normalize_stat_pattern(en_txt, keep_plus=False)
                        added = False
                        if kp and kp not in en_patterns:
                            en_patterns[kp] = zh_txt
                            added = True
                        if kl and kl not in en_patterns:
                            en_patterns[kl] = zh_txt
                            added = True
                        if added:
                            meta["added_en_patterns"] += 1
                    else:
                        ke = _WS_RE.sub(" ", en_txt).strip().lower()
                        if ke and ke not in en_exact:
                            en_exact[ke] = zh_txt
                            meta["added_en_patterns"] += 1

        if isinstance(cn_static, list):
            for grp in cn_static:
                for entry in (grp.get("entries") or []) if isinstance(grp, dict) else []:
                    eid = str(entry.get("id") or "").strip()
                    txt = _strip_poe2_markup(str(entry.get("text") or "")).strip()
                    if eid and txt and config.has_cjk(txt) and eid not in static_ids:
                        static_ids[eid] = txt
                        meta["added_static_ids"] += 1

        merged["counts"] = {
            "base_items": len(merged.get("base_items") or {}),
            "uniques": len(merged.get("uniques") or {}),
            "skills": len(merged.get("skills") or {}),
            "passives": len(merged.get("passives") or {}),
            "static_ids": len(static_ids),
            "stat_by_id": len(stat_by_id),
            "stat_by_hash": len(stat_by_hash),
            "stat_inverted_by_hash": len(merged.get("stat_inverted_by_hash") or {}),
            "en_stat_patterns": len(en_patterns),
            "en_exact_mods": len(en_exact),
        }
        merged["cdn_merged_at"] = datetime.now().strftime("%Y-%m-%dT%H:%M:%S")
        meta["ok"] = True
        return merged, meta
    except Exception as exc:
        meta["error"] = str(exc)
        return base_dict, meta


# =============================================================================
# 状态检查 / 安装 / 还原
# =============================================================================
def _overlay_backup_dir(backup_root: Path) -> Path:
    return Path(backup_root) / "overlay_patch"


def inspect_overlay_status(
    *,
    overlay_dir: Path | str | None = None,
    backup_root: Path = config.BACKUPS_DIR,
    config_path: Path = config.CONFIG_PATH,
) -> dict[str, Any]:
    resolved = detect_overlay_dir(config_path=config_path, override=overlay_dir)
    running = find_overlay_processes()
    if resolved is None:
        return {
            "detected": False,
            "overlay_dir": str(overlay_dir) if overlay_dir else "",
            "overlay_version": "",
            "state": "not_found",
            "state_label": "未检测到 PoE Overlay II Standalone 安装目录",
            "installed_patch_version": "",
            "expected_patch_version": PATCH_VERSION,
            "backup_exists": False,
            "running": bool(running),
            "running_pids": [p["pid"] for p in running],
        }

    plugins_dir = get_plugins_dir(resolved)
    host_path = plugins_dir / PLUGIN_HOST_NAME
    tr_path = plugins_dir / TRANSLATOR_NAME
    dict_path = plugins_dir / DICT_NAME
    local_bak = plugins_dir / BACKUP_HOST_NAME
    central_bak = _overlay_backup_dir(backup_root) / f"{PLUGIN_HOST_NAME}.orig"

    host_text = host_path.read_text(encoding="utf-8", errors="replace")
    patched = is_plugin_host_patched(host_text)
    inst_ver = extract_patch_version(host_text) if patched else ""
    has_assets = tr_path.is_file() and dict_path.is_file()
    has_local_residue = tr_path.is_file() or dict_path.is_file() or local_bak.is_file()
    has_backup = local_bak.is_file() or central_bak.is_file()

    was_actively_installed = False
    meta_path = _overlay_backup_dir(backup_root) / "backup_meta.json"
    if meta_path.is_file():
        try:
            bm = json.loads(meta_path.read_text(encoding="utf-8"))
            if bm.get("state") == "installed" and Path(str(bm.get("overlay_dir") or "")).resolve() == resolved.resolve():
                was_actively_installed = True
        except Exception:
            pass

    dict_meta: dict[str, Any] = {}
    if dict_path.is_file():
        try:
            d = json.loads(dict_path.read_text(encoding="utf-8"))
            dict_meta = {
                "game_version": d.get("game_version", ""),
                "generated_at": d.get("generated_at", ""),
                "cdn_merged_at": d.get("cdn_merged_at", ""),
                "counts": d.get("counts") or {},
            }
        except Exception:
            dict_meta = {"error": "词典 JSON 损坏"}

    if patched and has_assets:
        if inst_ver == PATCH_VERSION:
            state = "installed"
            label = f"已安装并生效（补丁 v{inst_ver}）"
        else:
            state = "outdated"
            label = f"检测到旧版补丁 v{inst_ver or '?'}（建议更新至 v{PATCH_VERSION}）"
    elif (not patched) and (has_local_residue or was_actively_installed):
        state = "overwritten_by_update"
        label = "已失效（检测到 PoE Overlay II 自动更新覆盖了 plugin-host.cjs，请重新安装）"
    elif patched and not has_assets:
        state = "incomplete"
        label = "补丁文件不完整（缺少翻译脚本或词典，请重新安装）"
    else:
        state = "not_installed"
        label = "未安装（原版状态）"

    return {
        "detected": True,
        "overlay_dir": str(resolved),
        "overlay_version": _detect_overlay_version(resolved),
        "plugin_host_path": str(host_path),
        "state": state,
        "state_label": label,
        "installed_patch_version": inst_ver,
        "expected_patch_version": PATCH_VERSION,
        "backup_exists": has_backup,
        "dict_meta": dict_meta,
        "running": bool(running),
        "running_pids": [p["pid"] for p in running],
    }


def install_overlay_patch(
    overlay_dir: Path | str,
    *,
    backup_root: Path = config.BACKUPS_DIR,
    config_path: Path = config.CONFIG_PATH,
    assets_dir: Path = config.ASSETS_OVERLAY_DIR,
    fetch_cdn: bool = True,
    proxy: str | None = None,
    no_proxy: bool = False,
    cdn_fetcher: Callable[[str], Any] | None = None,
) -> dict[str, Any]:
    """备份原始 plugin-host.cjs，写入精简中文词典（可选合并在线 CDN 补遗）与翻译钩子。"""
    resolved = _normalize_candidate_dir(overlay_dir)
    if resolved is None:
        raise ValueError(
            f"无效的 PoE Overlay II 目录（未找到 {PLUGIN_DIR_REL / PLUGIN_HOST_NAME}）：{overlay_dir}"
        )

    src_translator = Path(assets_dir) / TRANSLATOR_NAME
    src_dict = Path(assets_dir) / DICT_NAME
    if not src_translator.is_file():
        raise FileNotFoundError(f"缺少工具箱内置翻译模块：{src_translator}")
    if not src_dict.is_file():
        raise FileNotFoundError(f"缺少工具箱内置离线词典：{src_dict}")

    plugins_dir = get_plugins_dir(resolved)
    host_path = plugins_dir / PLUGIN_HOST_NAME
    tr_dst = plugins_dir / TRANSLATOR_NAME
    dict_dst = plugins_dir / DICT_NAME
    local_bak = plugins_dir / BACKUP_HOST_NAME
    central_dir = _overlay_backup_dir(backup_root)
    central_bak = central_dir / f"{PLUGIN_HOST_NAME}.orig"

    current_bytes = host_path.read_bytes()
    current_text = current_bytes.decode("utf-8")

    # 1. 若当前文件未打补丁（首次安装或刚被软件更新覆盖），刷新原版备份；
    #    若当前文件已打补丁，则优先基于干净原版或剥离旧标记后重打，保证 100% 幂等。
    if not is_plugin_host_patched(current_text):
        config.atomic_write_bytes(local_bak, current_bytes)
        central_dir.mkdir(parents=True, exist_ok=True)
        config.atomic_write_bytes(central_bak, current_bytes)
        config.atomic_write_json(
            central_dir / "backup_meta.json",
            {
                "overlay_dir": str(resolved),
                "plugin_host_sha256": _sha256_bytes(current_bytes),
                "backed_up_at": datetime.now().strftime("%Y-%m-%dT%H:%M:%S"),
                "state": "installed",
            },
        )
        base_text = current_text
    else:
        base_text = strip_plugin_host_patch(current_text)
        if not local_bak.is_file():
            config.atomic_write_text(local_bak, base_text, encoding="utf-8")
        central_dir.mkdir(parents=True, exist_ok=True)
        meta_path = central_dir / "backup_meta.json"
        meta_doc = {}
        if meta_path.is_file():
            try:
                meta_doc = json.loads(meta_path.read_text(encoding="utf-8"))
            except Exception:
                meta_doc = {}
        meta_doc.update({"overlay_dir": str(resolved), "state": "installed"})
        config.atomic_write_json(meta_path, meta_doc)

    # 2. 生成新 plugin-host.cjs 内容（先校验钩子定位成功，再落盘任何文件）
    patched_text = apply_plugin_host_patch(base_text)

    # 3. 加载离线词典并按需合并在线 CDN 增量补遗
    base_dict = json.loads(src_dict.read_text(encoding="utf-8"))
    if fetch_cdn:
        final_dict, cdn_meta = fetch_and_merge_cdn_delta(
            base_dict,
            proxy=proxy,
            no_proxy=no_proxy,
            config_path=config_path,
            fetcher=cdn_fetcher,
        )
    else:
        final_dict = base_dict
        cdn_meta = {
            "attempted": False,
            "ok": False,
            "added_stat_by_id": 0,
            "added_en_patterns": 0,
            "added_static_ids": 0,
            "error": "",
        }

    # 4. 原子写入：先写词典与翻译脚本，最后替换 plugin-host.cjs
    config.atomic_write_text(
        dict_dst,
        json.dumps(final_dict, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    config.atomic_copy_file(src_translator, tr_dst)
    config.atomic_write_text(host_path, patched_text, encoding="utf-8")

    # 5. 记住用户目录到 config.json
    try:
        config.update_config({"overlay_dir": str(resolved)}, config_path=config_path)
    except Exception:
        pass

    return {
        "ok": True,
        "overlay_dir": str(resolved),
        "patch_version": PATCH_VERSION,
        "plugin_host_path": str(host_path),
        "backup_path": str(local_bak),
        "dict_counts": final_dict.get("counts") or {},
        "cdn_delta": cdn_meta,
    }


def restore_overlay_patch(
    overlay_dir: Path | str,
    *,
    backup_root: Path = config.BACKUPS_DIR,
) -> dict[str, Any]:
    """还原原始 plugin-host.cjs 并清理部署的翻译脚本、词典与本地备份。"""
    resolved = _normalize_candidate_dir(overlay_dir)
    if resolved is None:
        raise ValueError(
            f"无效的 PoE Overlay II 目录（未找到 {PLUGIN_DIR_REL / PLUGIN_HOST_NAME}）：{overlay_dir}"
        )

    plugins_dir = get_plugins_dir(resolved)
    host_path = plugins_dir / PLUGIN_HOST_NAME
    tr_dst = plugins_dir / TRANSLATOR_NAME
    dict_dst = plugins_dir / DICT_NAME
    local_bak = plugins_dir / BACKUP_HOST_NAME
    central_bak = _overlay_backup_dir(backup_root) / f"{PLUGIN_HOST_NAME}.orig"

    current_text = host_path.read_text(encoding="utf-8", errors="replace")
    restored_from = "already_clean"

    if is_plugin_host_patched(current_text):
        if local_bak.is_file():
            bak_bytes = local_bak.read_bytes()
            if not is_plugin_host_patched(bak_bytes.decode("utf-8", errors="replace")):
                config.atomic_write_bytes(host_path, bak_bytes)
                restored_from = "local_backup"
            else:
                config.atomic_write_text(host_path, strip_plugin_host_patch(current_text), encoding="utf-8")
                restored_from = "stripped_marker"
        elif central_bak.is_file():
            bak_bytes = central_bak.read_bytes()
            if not is_plugin_host_patched(bak_bytes.decode("utf-8", errors="replace")):
                config.atomic_write_bytes(host_path, bak_bytes)
                restored_from = "central_backup"
            else:
                config.atomic_write_text(host_path, strip_plugin_host_patch(current_text), encoding="utf-8")
                restored_from = "stripped_marker"
        else:
            config.atomic_write_text(host_path, strip_plugin_host_patch(current_text), encoding="utf-8")
            restored_from = "stripped_marker"

    removed_files: list[str] = []
    for extra in (tr_dst, dict_dst, local_bak):
        if extra.exists():
            try:
                extra.unlink()
                removed_files.append(extra.name)
            except OSError:
                pass

    verify_text = host_path.read_text(encoding="utf-8", errors="replace")
    if is_plugin_host_patched(verify_text):
        raise RuntimeError("还原后 plugin-host.cjs 仍包含补丁标记，请手动检查文件权限。")

    meta_path = _overlay_backup_dir(backup_root) / "backup_meta.json"
    if meta_path.is_file():
        try:
            meta_doc = json.loads(meta_path.read_text(encoding="utf-8"))
            meta_doc["state"] = "restored"
            meta_doc["restored_at"] = datetime.now().strftime("%Y-%m-%dT%H:%M:%S")
            config.atomic_write_json(meta_path, meta_doc)
        except Exception:
            pass

    return {
        "ok": True,
        "overlay_dir": str(resolved),
        "restored_from": restored_from,
        "removed_files": removed_files,
    }

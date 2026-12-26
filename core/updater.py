"""
GitHub 实时自更新引擎（零外部依赖，纯内置 Python 标准库）：
1. 源码、规则库与过滤器/音效资产热更新（直接从 GitHub main 分支或最新 Release 拉取）：
   - 严格白名单：仅允许更新 core/**/*.py、assets/rules/*.json、assets/filter/*.json、
     assets/filter/docs/*.md、assets/filter/AA音效/*.mp3、patches/*/patch_meta.json、
     POE2补丁工具箱.bat、version.json、README.md、README_使用说明.txt
   - 绝对保护：永不触碰 config.json、backups/、cache/、reports/、runtime/、assets/fonts/
   - 强校验：ZIP 完整性 (testzip)、路径穿越拦截、全部 .json 解析校验、全部 .py 语法编译校验、
     核心安全白名单模块 (core/safety.py) 完整性守卫
   - 事务与回滚：写入前仅备份有变化的文件到 backups/_toolbox_self_update_prev/（未变 MP3 零写入零重复备份），
     任何失败自动回滚，也支持随时手动回滚到上次更新前版本
2. 大体积底板二进制按需同步（可选，从 GitHub Release 附件下载 _.index.bin / Tiny.V0.1.bundle.bin）：
   - 仅当本地 patches/<ver>/*.bin 缺失或 SHA256 与最新 patch_meta.json 不一致时才下载
   - 流式下载并实时校验完整 SHA256，校验 100% 通过后才原子替换
3. 国内网络兼容：
   - 自动遵循系统代理 / 环境变量代理，支持自定义代理与镜像加速前缀
   - GitHub REST API 限流或超时时自动降级到 raw/releases 重定向探测（零 API 配额依赖）
"""
from __future__ import annotations

import ctypes
from ctypes import wintypes
from datetime import datetime
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path
from typing import Any, Callable

from . import bundles, config

DEFAULT_GITHUB_REPO = config.DEFAULT_GITHUB_REPO
DEFAULT_GITHUB_BRANCH = "main"
DEFAULT_API_BASE = "https://api.github.com"
DEFAULT_RAW_BASE = "https://raw.githubusercontent.com"
DEFAULT_WEB_BASE = "https://github.com"

# 国内网络兜底加速镜像（仅在 mirror_mode="auto" 且直连失败后尝试；所有载荷均经过严格 ZIP/语法/SHA256 校验）
DEFAULT_FALLBACK_MIRRORS: tuple[str, ...] = (
    "https://ghfast.top/",
    "https://gh-proxy.com/",
)

USER_AGENT = "POE2-Portable-Toolbox-Updater/1.0"
DIRECT_PROXY_SENTINEL = "__DIRECT__"
RESTART_EXIT_CODE = 42

SELF_UPDATE_BACKUP_DIRNAME = "_toolbox_self_update_prev"  # 旧便携版快照目录名（仅作回滚兼容探测）
UPDATE_ROLLBACK_DIRNAME = "update_rollback"                # 安装版：<数据目录>/cache/update_rollback/
PENDING_HOST_UPDATE_DIRNAME = "pending_host_update"        # 运行中宿主 .exe/DLL 待重启原子替换暂存目录
PENDING_HOST_MANIFEST_NAME = "pending_host_update.json"
SELF_UPDATE_ROLLBACK_META = "self_update_rollback.json"
UPDATER_STATE_FILENAME = "updater_state.json"

_LOCKED_HOST_BINARIES: frozenset[str] = frozenset({
    "poe2全能助手.exe",
    "microsoft.web.webview2.core.dll",
    "microsoft.web.webview2.winforms.dll",
    "webview2loader.dll",
})


def is_locked_host_binary(rel_posix: str) -> bool:
    """判断相对路径是否属于运行期会被 Windows 锁定的桌面宿主二进制（.exe / WebView2 DLL）。"""
    return (rel_posix or "").replace("\\", "/").strip().lower() in _LOCKED_HOST_BINARIES

INSTALL_DIR_READONLY_HINT = (
    "程序安装目录没有写入权限（安装版安装目录默认为只读）。\n"
    "请以管理员身份运行 POE2 全能助手 后重试更新，或直接下载新版安装包覆盖升级；\n"
    "覆盖升级会自动保留 %LOCALAPPDATA%\\POE2-ToolBox\\ 下的全部配置、缓存与首次基线备份。"
)


def is_install_dir_writable(toolbox_root: Path = config.TOOLBOX_ROOT) -> bool:
    """检测程序安装目录是否可写（安装版默认位于 Program Files，普通用户可能无写权限）。"""
    root = Path(toolbox_root)
    probe = None
    try:
        if not root.is_dir():
            return False
        fd, name = tempfile.mkstemp(prefix=".poe2_write_probe_", suffix=".tmp", dir=str(root))
        os.close(fd)
        probe = Path(name)
        return True
    except OSError:
        return False
    finally:
        if probe is not None:
            try:
                probe.unlink(missing_ok=True)
            except OSError:
                pass


def _resolve_update_rollback_dir(cache_root: Path | str, backup_root: Path | str | None = None) -> Path:
    """自更新回滚快照目录：<cache_root>/update_rollback；若旧版备份目录存在则兼容读取旧快照。"""
    primary = Path(cache_root).resolve() / UPDATE_ROLLBACK_DIRNAME
    if primary.exists() or backup_root is None:
        return primary
    legacy = Path(backup_root).resolve() / SELF_UPDATE_BACKUP_DIRNAME
    if legacy.exists():
        return legacy
    return primary

_REPO_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
_BRANCH_RE = re.compile(r"^[A-Za-z0-9_./-]+$")
_SAFE_GAME_VER_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
_MAX_ZIP_ENTRIES = 12000
_MAX_ZIP_SINGLE_FILE_BYTES = 16 * 1024 * 1024
_MAX_ZIP_TOTAL_BYTES = 200 * 1024 * 1024
_ALLOWED_TOP_FILES = {
    "poe2补丁工具箱.bat": "POE2补丁工具箱.bat",
    "poe2全能助手.exe": "POE2全能助手.exe",
    "microsoft.web.webview2.core.dll": "Microsoft.Web.WebView2.Core.dll",
    "microsoft.web.webview2.winforms.dll": "Microsoft.Web.WebView2.WinForms.dll",
    "webview2loader.dll": "WebView2Loader.dll",
    "version.json": "version.json",
    "readme.md": "README.md",
    "readme_使用说明.txt": "README_使用说明.txt",
}
_REQUIRED_CORE_FILES = (
    "core/cli.py",
    "core/config.py",
    "core/safety.py",
    "core/updater.py",
)


class UpdateError(RuntimeError):
    """GitHub 检查或下载失败。"""


class UpdateValidationError(UpdateError):
    """下载内容未通过完整性/安全白名单/语法/SHA256 校验。"""


class MirrorConfirmationRequired(UpdateError):
    """直连 GitHub 失败、需要用户显式确认是否允许通过第三方镜像下载可执行源码。"""


def _is_safe_game_version(ver: str) -> bool:
    s = (ver or "").strip()
    return bool(s) and ".." not in s and bool(_SAFE_GAME_VER_RE.fullmatch(s))


def _safe_patch_subdir(toolbox_root: Path, game_ver: str) -> Path:
    if not _is_safe_game_version(game_ver):
        raise UpdateValidationError(f"无效的 game_version（含非法字符或路径穿越）：{game_ver!r}")
    patches_root = (Path(toolbox_root).resolve() / "patches").resolve()
    target = (patches_root / game_ver).resolve()
    if target.parent != patches_root:
        raise UpdateValidationError(f"game_version 目录越界：{game_ver!r}")
    return target


# =============================================================================
# 1. 白名单路径校验 & 版本配置读取
# =============================================================================
def validate_repo_slug(repo: str) -> str:
    cleaned = (repo or "").strip()
    # 兼容用户粘贴完整 GitHub URL（如 https://github.com/Innateyi/POE2-ToolBox.git）
    m = re.match(r"^https?://github\.com/([^/\s]+/[^/\s]+?)(?:\.git)?/?$", cleaned, flags=re.IGNORECASE)
    if m:
        cleaned = m.group(1)
    if not _REPO_RE.fullmatch(cleaned):
        raise ValueError(f"无效的 GitHub 仓库名：{repo!r}（格式应为 owner/repo，例如 {DEFAULT_GITHUB_REPO}）")
    owner, name = cleaned.split("/", 1)
    if owner in (".", "..") or name in (".", "..") or ".." in cleaned:
        raise ValueError(f"无效的 GitHub 仓库名（含非法段）：{repo!r}")
    return cleaned


def validate_branch_name(branch: str) -> str:
    cleaned = (branch or "").strip()
    if not cleaned or ".." in cleaned or cleaned.startswith("/") or not _BRANCH_RE.fullmatch(cleaned):
        raise ValueError(f"无效的分支名：{branch!r}")
    return cleaned


def _validate_archive_member_safe(raw_name: str) -> str:
    """严格拦截路径穿越 (../.)、绝对路径、盘符前缀、NTFS ADS (':') 与空字节。"""
    if not raw_name or "\x00" in raw_name:
        raise UpdateValidationError(f"压缩包包含非法空路径或空字符：{raw_name!r}")
    norm = raw_name.replace("\\", "/")
    if norm.startswith("/") or ":" in norm:
        raise UpdateValidationError(f"压缩包包含绝对路径、盘符或 NTFS 数据流，已拦截：{raw_name!r}")
    raw_parts = [p for p in norm.split("/") if p]
    if any(p in (".", "..") for p in raw_parts):
        raise UpdateValidationError(f"压缩包包含路径穿越 (. 或 ..)，已拦截：{raw_name!r}")
    return "/".join(raw_parts)


def normalize_allowed_update_path(rel_posix: str) -> str | None:
    """
    判定相对工具箱根目录的路径是否属于自更新安全白名单。
    允许：
      - core/**/*.py（排除 __pycache__）
      - assets/price/price_config.json、assets/price/item_metadata_map.json
      - assets/rules/*.json
      - assets/filter/*.json
      - assets/filter/docs/*.md
      - assets/filter/AA音效/*.mp3
      - patches/<single_ver>/patch_meta.json
      - POE2补丁工具箱.bat / version.json / README.md / README_使用说明.txt
    返回规范化相对路径；不在白名单返回 None（将被忽略，绝不覆盖用户数据/运行时/字体）。
    """
    if not rel_posix:
        return None
    clean = _validate_archive_member_safe(rel_posix)
    parts = clean.split("/")
    low = clean.lower()

    if len(parts) == 1:
        return _ALLOWED_TOP_FILES.get(low)

    if parts[0].lower() == "core":
        if any(p.lower() == "__pycache__" for p in parts):
            return None
        if low.endswith(".py"):
            return clean
        return None

    if len(parts) == 3 and parts[0].lower() == "assets" and parts[1].lower() in ("rules", "i18n"):
        if low.endswith(".json"):
            return clean
        return None

    if len(parts) == 3 and parts[0].lower() == "assets" and parts[1].lower() == "overlay":
        if low.endswith((".json", ".cjs")):
            return clean
        return None

    if len(parts) == 2 and parts[0].lower() == "docs" and low.endswith(".md"):
        return clean

    if parts[0].lower() == "client":
        if len(parts) == 2 and parts[1].lower() in ("app_icon.ico", "app_icon_256.png"):
            return clean
        if len(parts) >= 3 and parts[1].lower() == "web":
            if low.endswith((".html", ".css", ".js", ".json", ".svg", ".png", ".webp")):
                return clean
        return None

    if parts[0].lower() == "extension" and len(parts) >= 3 and parts[1].lower() == "dist":
        if low.endswith((".json", ".js", ".css", ".html", ".png", ".svg", ".webp", ".txt", ".md")):
            return clean
        return None

    if parts[0].lower() == "assets" and len(parts) >= 3 and parts[1].lower() == "icons":
        if low.endswith((".svg", ".webp", ".png", ".json")):
            return clean
        return None

    if clean in ("assets/price/item_metadata_map.json", "assets/price/price_config.json"):
        return clean
    if parts[0].lower() == "assets" and len(parts) >= 3 and parts[1].lower() == "filter":
        if len(parts) == 3 and low.endswith(".json"):
            return clean
        if len(parts) == 4 and parts[2].lower() == "docs" and low.endswith(".md"):
            return clean
        if len(parts) == 4 and parts[2] in ("AA音效", "小结巴音效") and low.endswith(".mp3"):
            return clean
        if len(parts) == 4 and parts[2].lower() == "neversink_base" and low.endswith(".filter"):
            return clean
        return None

    if (
        len(parts) == 3
        and parts[0].lower() == "patches"
        and parts[2].lower() == "patch_meta.json"
        and _is_safe_game_version(parts[1])
    ):
        return clean

    return None


def load_local_version(toolbox_root: Path = config.TOOLBOX_ROOT) -> dict[str, Any]:
    vpath = Path(toolbox_root) / "version.json"
    defaults: dict[str, Any] = {
        "toolbox_version": "0.0.0",
        "game_version": "1.0.1",
        "release_date": "",
        "github_repo": DEFAULT_GITHUB_REPO,
        "github_branch": DEFAULT_GITHUB_BRANCH,
        "notes": "",
    }
    if not vpath.is_file():
        return defaults
    try:
        data = json.loads(vpath.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return {**defaults, **data}
    except Exception:
        pass
    return defaults


def load_updater_state(cache_root: Path = config.CACHE_DIR) -> dict[str, Any]:
    spath = Path(cache_root) / UPDATER_STATE_FILENAME
    if not spath.is_file():
        return {}
    try:
        data = json.loads(spath.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_updater_state(state: dict[str, Any], cache_root: Path = config.CACHE_DIR) -> None:
    spath = Path(cache_root) / UPDATER_STATE_FILENAME
    config.atomic_write_json(spath, state)


def get_update_settings(
    *,
    toolbox_root: Path = config.TOOLBOX_ROOT,
    config_path: Path = config.CONFIG_PATH,
    repo_override: str | None = None,
    branch_override: str | None = None,
    mirror_override: str | None = None,
    proxy_override: str | None = None,
    api_base: str | None = None,
    raw_base: str | None = None,
    web_base: str | None = None,
) -> dict[str, Any]:
    local_ver = load_local_version(toolbox_root)
    cfg = config.load_config(config_path)
    ucfg = cfg.get("updater") if isinstance(cfg.get("updater"), dict) else {}

    repo = validate_repo_slug(
        repo_override
        or ucfg.get("github_repo")
        or local_ver.get("github_repo")
        or DEFAULT_GITHUB_REPO
    )
    branch = validate_branch_name(
        branch_override
        or ucfg.get("github_branch")
        or local_ver.get("github_branch")
        or DEFAULT_GITHUB_BRANCH
    )

    mirror_mode = str(ucfg.get("mirror_mode") or "auto").strip().lower()
    custom_mirror = str(ucfg.get("custom_mirror") or "").strip()
    if mirror_override is not None:
        mo = mirror_override.strip()
        if mo.lower() in ("", "direct", "none", "off"):
            mirror_mode = "direct"
            custom_mirror = ""
        elif mo.lower() == "auto":
            mirror_mode = "auto"
        else:
            mirror_mode = "custom"
            custom_mirror = mo if mo.endswith("/") else mo + "/"

    no_proxy = False
    if proxy_override == DIRECT_PROXY_SENTINEL:
        proxy = ""
        no_proxy = True
    elif proxy_override is not None:
        proxy = proxy_override.strip()
    else:
        updater_proxy = str(ucfg.get("proxy") or "").strip()
        if updater_proxy:
            proxy = updater_proxy
        else:
            global_pm = str(cfg.get("proxy_mode") or "system").strip().lower()
            if global_pm == "direct":
                proxy = ""
                no_proxy = True
            elif global_pm == "custom":
                proxy = str(cfg.get("custom_proxy") or "").strip()
            else:
                proxy = ""

    return {
        "repo": repo,
        "branch": branch,
        "mirror_mode": mirror_mode,
        "custom_mirror": custom_mirror,
        "proxy": proxy,
        "no_proxy": no_proxy,
        "api_base": (api_base or ucfg.get("api_base") or DEFAULT_API_BASE).rstrip("/"),
        "raw_base": (raw_base or ucfg.get("raw_base") or DEFAULT_RAW_BASE).rstrip("/"),
        "web_base": (web_base or ucfg.get("web_base") or DEFAULT_WEB_BASE).rstrip("/"),
    }


def save_update_settings(
    updates: dict[str, Any],
    *,
    config_path: Path = config.CONFIG_PATH,
) -> dict[str, Any]:
    cfg = config.load_config(config_path)
    ucfg = dict(cfg.get("updater")) if isinstance(cfg.get("updater"), dict) else {}
    if "github_repo" in updates and updates["github_repo"] is not None:
        ucfg["github_repo"] = validate_repo_slug(str(updates["github_repo"]))
    if "github_branch" in updates and updates["github_branch"] is not None:
        ucfg["github_branch"] = validate_branch_name(str(updates["github_branch"]))
    if "mirror_mode" in updates and updates["mirror_mode"] is not None:
        mode = str(updates["mirror_mode"]).strip().lower()
        if mode not in ("auto", "direct", "custom"):
            raise ValueError(f"无效的镜像模式：{mode}")
        ucfg["mirror_mode"] = mode
    if "custom_mirror" in updates and updates["custom_mirror"] is not None:
        cm = str(updates["custom_mirror"]).strip()
        if cm:
            parsed_m = urllib.parse.urlparse(cm)
            if parsed_m.scheme.lower() not in ("http", "https") or not parsed_m.netloc:
                raise ValueError(f"无效的镜像前缀 URL（必须以 http:// 或 https:// 开头）：{cm!r}")
            if not cm.endswith("/"):
                cm += "/"
        ucfg["custom_mirror"] = cm
    if "proxy" in updates and updates["proxy"] is not None:
        px = str(updates["proxy"]).strip()
        if px:
            parsed_p = urllib.parse.urlparse(px)
            if parsed_p.scheme.lower() not in ("http", "https", "socks5", "socks5h") or not parsed_p.netloc:
                raise ValueError(f"无效的代理地址（示例 http://127.0.0.1:7890）：{px!r}")
        ucfg["proxy"] = px
    cfg["updater"] = ucfg
    config.save_config(cfg, config_path)
    return ucfg


# =============================================================================
# 2. HTTP 网络层（支持代理、镜像候选回退、HTML 错误页拦截、流式进度下载）
# =============================================================================
def _build_opener(proxy: str = "", *, no_proxy: bool = False) -> urllib.request.OpenerDirector:
    handlers: list[Any] = []
    if no_proxy:
        handlers.append(urllib.request.ProxyHandler({}))
    elif proxy:
        parsed = urllib.parse.urlparse(proxy)
        scheme = (parsed.scheme or "").lower()
        if scheme in ("socks5", "socks5h", "socks4", "socks4a"):
            raise UpdateError(
                f"更新通道内置标准库暂不支持 SOCKS 代理 ({proxy})，请改用 HTTP 代理（如 http://127.0.0.1:7890）或切换直连模式。"
            )
        handlers.append(urllib.request.ProxyHandler({"http": proxy, "https": proxy}))
    return urllib.request.build_opener(*handlers)


def _rename_dir_with_retry(src: Path, dst: Path, *, attempts: int = 10, delay_sec: float = 0.1) -> None:
    last_exc: Exception | None = None
    for i in range(max(1, attempts)):
        try:
            src.rename(dst)
            return
        except OSError as exc:
            last_exc = exc
            if i + 1 < attempts:
                time.sleep(delay_sec)
    if last_exc is not None:
        raise last_exc


def _apply_mirror_prefix(url: str, mirror_prefix: str) -> str:
    if not mirror_prefix:
        return url
    prefix = mirror_prefix if mirror_prefix.endswith("/") else mirror_prefix + "/"
    return prefix + url


def _candidate_urls_for_download(url: str, settings: dict[str, Any]) -> list[tuple[str, str]]:
    """
    生成下载候选 URL 列表：[(label, actual_url), ...]。
    注意：仅 github.com 与 raw.githubusercontent.com 可走镜像前缀；本地 mock 或 api.github.com 始终直连。
    """
    parsed = urllib.parse.urlparse(url)
    host = (parsed.hostname or "").lower()
    is_mirrorable = host in ("github.com", "raw.githubusercontent.com")
    mode = settings.get("mirror_mode", "auto")
    custom = settings.get("custom_mirror", "")

    if not is_mirrorable or mode == "direct":
        return [("直连", url)]

    if mode == "custom" and custom:
        return [(f"自定义镜像({custom})", _apply_mirror_prefix(url, custom)), ("直连回退", url)]

    # mode == "auto": 优先直连，失败后依次尝试内置镜像
    cands: list[tuple[str, str]] = [("直连", url)]
    if custom:
        cands.append((f"自定义镜像({custom})", _apply_mirror_prefix(url, custom)))
    for m in DEFAULT_FALLBACK_MIRRORS:
        cands.append((f"镜像({m})", _apply_mirror_prefix(url, m)))
    return cands


def _looks_like_html(chunk: bytes) -> bool:
    head = chunk[:256].lstrip().lower()
    return head.startswith(b"<!doctype html") or head.startswith(b"<html")


def _http_get_json(
    url: str,
    *,
    settings: dict[str, Any],
    timeout: int = 12,
    accept: str = "application/vnd.github+json",
    allow_mirror: bool = False,
) -> dict[str, Any]:
    opener = _build_opener(settings.get("proxy", ""), no_proxy=bool(settings.get("no_proxy", False)))
    cands = _candidate_urls_for_download(url, settings) if allow_mirror else [("直连", url)]
    last_err: Exception | None = None
    for label, target_url in cands:
        req = urllib.request.Request(
            target_url,
            headers={"User-Agent": USER_AGENT, "Accept": accept},
        )
        try:
            with opener.open(req, timeout=timeout) as resp:
                raw = resp.read()
                if _looks_like_html(raw):
                    raise UpdateValidationError(f"{label} 返回了 HTML 页面而非 JSON")
                parsed = json.loads(raw.decode("utf-8"))
                if not isinstance(parsed, dict):
                    raise UpdateValidationError(f"{label} 返回的 JSON 根节点非对象")
                return parsed
        except urllib.error.HTTPError as exc:
            if exc.code == 404 and label.startswith("直连"):
                raise
            last_err = UpdateError(f"{label} HTTP {exc.code}: {exc.reason}")
        except Exception as exc:
            last_err = exc
    raise UpdateError(f"请求失败 ({url})：{last_err}")


def _probe_url_exists(url: str, settings: dict[str, Any], timeout: int = 8) -> bool:
    """通过 HEAD 探测 Release 附件是否真实存在（避免 API 限流降级时伪造不存在的 .bin 附件）。"""
    opener = _build_opener(settings.get("proxy", ""), no_proxy=bool(settings.get("no_proxy", False)))
    for _label, target_url in _candidate_urls_for_download(url, settings):
        req = urllib.request.Request(target_url, method="HEAD", headers={"User-Agent": USER_AGENT})
        try:
            with opener.open(req, timeout=timeout) as resp:
                if 200 <= getattr(resp, "status", 200) < 400:
                    return True
        except urllib.error.HTTPError as exc:
            if exc.code == 404 and _label.startswith("直连"):
                return False
            continue
        except Exception:
            continue
    return False


def _resolve_latest_release_tag_via_redirect(settings: dict[str, Any], timeout: int = 12) -> str | None:
    """当 api.github.com 限流或不可达时，通过 releases/latest 重定向提取最新 Release Tag（零 API 配额）。"""
    opener = _build_opener(settings.get("proxy", ""), no_proxy=bool(settings.get("no_proxy", False)))
    url = f"{settings['web_base']}/{settings['repo']}/releases/latest"
    for _label, target_url in _candidate_urls_for_download(url, settings):
        req = urllib.request.Request(target_url, headers={"User-Agent": USER_AGENT})
        try:
            with opener.open(req, timeout=timeout) as resp:
                final_url = resp.geturl()
                m = re.search(r"/releases/tag/([^/?#]+)", final_url)
                if m:
                    return urllib.parse.unquote(m.group(1))
        except Exception:
            continue
    return None


def _download_file(
    url: str,
    dst_path: Path,
    *,
    settings: dict[str, Any],
    timeout: int = 45,
    expected_sha256: str | None = None,
    expected_size: int | None = None,
    require_zip_magic: bool = False,
    require_mirror_confirm: bool = False,
    confirm_mirror_callback: Callable[[str, str], bool] | None = None,
    progress_callback: Callable[[int, int | None, str], None] | None = None,
) -> dict[str, Any]:
    """流式下载文件（支持直连+镜像回退、第三方镜像可执行码分级确认、HTML 拦截、SHA256 校验）。"""
    dst_path = Path(dst_path)
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    opener = _build_opener(settings.get("proxy", ""), no_proxy=bool(settings.get("no_proxy", False)))
    cands = _candidate_urls_for_download(url, settings)
    if require_mirror_confirm:
        direct_cands = [c for c in cands if c[0].startswith("直连")]
        mirror_cands = [c for c in cands if not c[0].startswith("直连")]
        cands = direct_cands + mirror_cands
    errors: list[str] = []

    for label, target_url in cands:
        is_mirror = not label.startswith("直连")
        if is_mirror and require_mirror_confirm:
            if confirm_mirror_callback is None:
                raise MirrorConfirmationRequired(
                    f"直连 GitHub 失败，已阻止自动从第三方镜像 ({label}) 下载可执行源码。"
                    f"如确认信任该镜像并放行，请使用 --allow-mirror-code 或在交互菜单 [4] 确认。"
                    + (f"\n直连错误：{'; '.join(errors)}" if errors else "")
                )
            if not confirm_mirror_callback(label, target_url):
                raise MirrorConfirmationRequired(f"用户已取消通过第三方镜像 ({label}) 下载可执行源码。")

        fd, tmp_name = tempfile.mkstemp(prefix=".dl_", suffix=".part", dir=str(dst_path.parent))
        os.close(fd)
        tmp_path = Path(tmp_name)
        try:
            req = urllib.request.Request(target_url, headers={"User-Agent": USER_AGENT})
            with opener.open(req, timeout=timeout) as resp:
                cl = resp.headers.get("Content-Length")
                total_bytes = int(cl) if cl and cl.isdigit() else expected_size
                hasher = hashlib.sha256()
                downloaded = 0
                head_buf = bytearray()
                head_checked = False

                with tmp_path.open("wb") as out_f:
                    while True:
                        chunk = resp.read(262144)
                        if not chunk:
                            break
                        if not head_checked:
                            head_buf.extend(chunk[: max(0, 256 - len(head_buf))])
                            if len(head_buf) >= 16:
                                head_checked = True
                                hb = bytes(head_buf)
                                if _looks_like_html(hb):
                                    raise UpdateValidationError(f"{label} 返回了 HTML 错误页而非目标文件")
                                if require_zip_magic and not hb.startswith((b"PK\x03\x04", b"PK\x05\x06")):
                                    raise UpdateValidationError(f"{label} 返回的内容不是有效 ZIP 文件")
                        out_f.write(chunk)
                        hasher.update(chunk)
                        downloaded += len(chunk)
                        if progress_callback is not None:
                            progress_callback(downloaded, total_bytes, label)

                if downloaded == 0:
                    raise UpdateValidationError(f"{label} 下载内容为空 (0 字节)")
                if not head_checked:
                    hb = bytes(head_buf)
                    if _looks_like_html(hb):
                        raise UpdateValidationError(f"{label} 返回了 HTML 错误页而非目标文件")
                    if require_zip_magic and not hb.startswith((b"PK\x03\x04", b"PK\x05\x06")):
                        raise UpdateValidationError(f"{label} 返回的内容不是有效 ZIP 文件")
                actual_sha = hasher.hexdigest().lower()
                if expected_size is not None and downloaded != expected_size:
                    raise UpdateValidationError(
                        f"{label} 文件大小校验失败：实际 {downloaded} 字节，预期 {expected_size} 字节"
                    )
                if expected_sha256 is not None and actual_sha != expected_sha256.lower():
                    raise UpdateValidationError(
                        f"{label} SHA256 校验失败：实际 {actual_sha[:12]}，预期 {expected_sha256[:12]}"
                    )
                config._replace_with_retry(tmp_path, dst_path)
                return {
                    "source_label": label,
                    "url": target_url,
                    "size": downloaded,
                    "sha256": actual_sha,
                    "used_mirror": is_mirror,
                }
        except MirrorConfirmationRequired:
            try:
                tmp_path.unlink(missing_ok=True)
            except OSError:
                pass
            raise
        except Exception as exc:
            try:
                tmp_path.unlink(missing_ok=True)
            except OSError:
                pass
            errors.append(f"{label}: {exc}")

    raise UpdateError("所有下载线路均失败：\n  - " + "\n  - ".join(errors))


# =============================================================================
# 3. 远程版本与 Release 检测
# =============================================================================
def _version_tuple(ver_str: str) -> tuple[Any, ...]:
    """版本比较键：数字段优先于同位置字母预发布段（保证 1.0.0.1 > 1.0.0-alpha）。"""
    tokens = re.findall(r"\d+|[A-Za-z]+", ver_str or "")
    out: list[tuple[int, Any]] = []
    for tok in tokens:
        if tok.isdigit():
            out.append((1, int(tok)))
        else:
            out.append((0, tok.lower()))
    return tuple(out)


def _cli_update_block(local: dict, remote: dict | None) -> str:
    if local.get("edition") != "cli":
        return ""
    if not remote or remote.get("edition") != "cli":
        version = (remote or {}).get("toolbox_version", "未知")
        return f"GitHub 当前版本 {version} 未标记为命令行版，已保留本地版本及补丁。"
    if _version_tuple(remote.get("toolbox_version", "")) < _version_tuple(local["toolbox_version"]):
        return "GitHub 命令行版低于本地版本，跳过降级。"
    return ""


_CLI_MARKET_FILTER_ASSETS = frozenset({
    "assets/filter/market_filter_config.json",
    "assets/filter/market_filter_snapshot.json",
    "assets/filter/ns_xiaojieba_manifest.json",
})


def _cli_file(rel: str) -> bool:
    if rel in ("core/filter_engine.py", "core/ns_filter_engine.py") or rel.startswith("core/filter_vendor/"):
        return False
    if rel in _CLI_MARKET_FILTER_ASSETS or (rel.startswith("assets/filter/小结巴音效/") and rel.lower().endswith(".mp3")):
        return True
    return (rel.startswith(("core/", "assets/price/", "assets/rules/", "assets/overlay/"))
            or (rel.startswith("patches/") and "_original/" not in rel)
            or rel in ("POE2补丁工具箱.bat", "README.md", "README_使用说明.txt", "version.json"))


def _inspect_local_patch_bins(
    toolbox_root: Path,
    remote_patch_meta: dict[str, Any] | None,
) -> dict[str, Any]:
    """比对本地 patches/<ver>/*.bin 与远程 patch_meta.json，判断是否需要下载大体积底板文件。"""
    if not remote_patch_meta:
        return {"available": False, "needs_download": False, "reason": "远程未提供 patch_meta.json"}

    game_ver = str(remote_patch_meta.get("game_version") or "1.0.1").strip()
    try:
        target_dir = _safe_patch_subdir(toolbox_root, game_ver)
    except UpdateValidationError as exc:
        return {"available": False, "needs_download": False, "reason": str(exc)}

    files_spec = remote_patch_meta.get("files") or {}
    if not isinstance(files_spec, dict) or not files_spec:
        return {"available": False, "needs_download": False, "reason": "patch_meta.json 未包含 files 校验项"}
    missing: list[str] = []
    mismatched: list[str] = []
    matched: list[str] = []
    download_bytes = 0
    for fname in ("_.index.bin", "Tiny.V0.1.bundle.bin"):
        spec = files_spec.get(fname)
        if not isinstance(spec, dict) or not spec.get("sha256"):
            continue
        fp = target_dir / fname
        fsize = int(spec["size"]) if spec.get("size") is not None else 0
        if not fp.is_file():
            missing.append(fname)
            download_bytes += fsize
            continue
        exp_size = spec.get("size")
        if exp_size is not None and fp.stat().st_size != int(exp_size):
            mismatched.append(fname)
            download_bytes += fsize
            continue
        if bundles.sha256_file(fp).lower() != str(spec["sha256"]).lower():
            mismatched.append(fname)
            download_bytes += fsize
        else:
            matched.append(fname)

    return {
        "available": True,
        "game_version": game_ver,
        "target_dir": str(target_dir),
        "matched": matched,
        "missing": missing,
        "mismatched": mismatched,
        "download_bytes": download_bytes,
        "needs_download": bool(missing or mismatched),
    }


def check_for_updates(
    *,
    toolbox_root: Path = config.TOOLBOX_ROOT,
    config_path: Path = config.CONFIG_PATH,
    cache_root: Path = config.CACHE_DIR,
    repo_override: str | None = None,
    branch_override: str | None = None,
    mirror_override: str | None = None,
    proxy_override: str | None = None,
    api_base: str | None = None,
    raw_base: str | None = None,
    web_base: str | None = None,
    timeout: int = 12,
) -> dict[str, Any]:
    """
    连接 GitHub 检查最新版本（源码/规则库热更新 + 可选 Release 大体积底板更新）。
    严格只读，不修改任何本地工具箱或游戏文件。
    """
    toolbox_root = Path(toolbox_root).resolve()
    settings = get_update_settings(
        toolbox_root=toolbox_root,
        config_path=config_path,
        repo_override=repo_override,
        branch_override=branch_override,
        mirror_override=mirror_override,
        proxy_override=proxy_override,
        api_base=api_base,
        raw_base=raw_base,
        web_base=web_base,
    )
    local_ver = load_local_version(toolbox_root)
    state = load_updater_state(cache_root)
    repo = settings["repo"]
    branch = settings["branch"]

    # 1. 查询最新 GitHub Release（若仓库尚未发布 Release，404 属于正常情况）
    release_info: dict[str, Any] | None = None
    api_warnings: list[str] = []
    try:
        rel_doc = _http_get_json(
            f"{settings['api_base']}/repos/{repo}/releases/latest",
            settings=settings,
            timeout=timeout,
            allow_mirror=False,
        )
        assets_map: dict[str, dict[str, Any]] = {}
        for a in rel_doc.get("assets", []) or []:
            nm = str(a.get("name") or "")
            if nm and a.get("browser_download_url"):
                assets_map[nm] = {
                    "name": nm,
                    "size": a.get("size"),
                    "download_url": str(a["browser_download_url"]),
                }
        release_info = {
            "tag_name": str(rel_doc.get("tag_name") or ""),
            "name": str(rel_doc.get("name") or ""),
            "published_at": str(rel_doc.get("published_at") or ""),
            "html_url": str(rel_doc.get("html_url") or ""),
            "body": str(rel_doc.get("body") or ""),
            "assets": assets_map,
        }
    except urllib.error.HTTPError as exc:
        if exc.code != 404:
            api_warnings.append(f"Release API 返回 HTTP {exc.code}")
    except Exception as exc:
        api_warnings.append(f"Release API 不可达，已切换 raw/重定向模式：{exc}")
        fallback_tag = _resolve_latest_release_tag_via_redirect(settings, timeout=timeout)
        if fallback_tag:
            dl_base = f"{settings['web_base']}/{repo}/releases/download/{urllib.parse.quote(fallback_tag)}"
            inferred_assets: dict[str, dict[str, Any]] = {}
            for cand_name in ("patch_meta.json", "_.index.bin", "Tiny.V0.1.bundle.bin"):
                cand_url = f"{dl_base}/{cand_name}"
                if _probe_url_exists(cand_url, settings, timeout=min(timeout, 8)):
                    inferred_assets[cand_name] = {"name": cand_name, "size": None, "download_url": cand_url}
            release_info = {
                "tag_name": fallback_tag,
                "name": fallback_tag,
                "published_at": "",
                "html_url": f"{settings['web_base']}/{repo}/releases/tag/{urllib.parse.quote(fallback_tag)}",
                "body": "",
                "assets": inferred_assets,
                "assets_inferred_without_api": True,
            }

    # 2. 查询主分支最新提交（用于捕获无 Release 的日常热更新，如新热修 buildid / 漏译词典）
    branch_commit: dict[str, Any] | None = None
    try:
        c_doc = _http_get_json(
            f"{settings['api_base']}/repos/{repo}/commits/{urllib.parse.quote(branch)}",
            settings=settings,
            timeout=timeout,
            allow_mirror=False,
        )
        commit_obj = c_doc.get("commit") or {}
        committer = commit_obj.get("committer") or commit_obj.get("author") or {}
        branch_commit = {
            "sha": str(c_doc.get("sha") or ""),
            "short_sha": str(c_doc.get("sha") or "")[:7],
            "date": str(committer.get("date") or ""),
            "message": str(commit_obj.get("message") or "").splitlines()[0] if commit_obj.get("message") else "",
        }
    except Exception as exc:
        api_warnings.append(f"分支提交 API 不可达：{exc}")

    # 3. 拉取远程 version.json 与 patches/1.0.1/patch_meta.json（走 raw，支持镜像回退！）
    remote_version: dict[str, Any] | None = None
    try:
        remote_version = _http_get_json(
            f"{settings['raw_base']}/{repo}/{urllib.parse.quote(branch)}/version.json",
            settings=settings,
            timeout=timeout,
            accept="application/json,*/*",
            allow_mirror=True,
        )
    except urllib.error.HTTPError as exc:
        if exc.code != 404:
            api_warnings.append(f"读取远程 version.json 失败 (HTTP {exc.code})")
    except Exception as exc:
        api_warnings.append(f"读取远程 version.json 失败：{exc}")

    target_game_ver = str((remote_version or {}).get("game_version") or local_ver.get("game_version") or "1.0.1").strip()
    if not _is_safe_game_version(target_game_ver):
        target_game_ver = "1.0.1"

    remote_patch_meta: dict[str, Any] | None = None
    try:
        remote_patch_meta = _http_get_json(
            f"{settings['raw_base']}/{repo}/{urllib.parse.quote(branch)}/patches/{urllib.parse.quote(target_game_ver)}/patch_meta.json",
            settings=settings,
            timeout=timeout,
            accept="application/json,*/*",
            allow_mirror=True,
        )
    except Exception:
        pass

    # 命令行版以分支清单为准，禁止旧版 Release 覆盖当前字体和底板。
    is_cli = local_ver.get("edition") == "cli"
    # 若 Release 附带了 patch_meta.json 且未推断，可优先读取 Release 的 patch_meta.json
    if not is_cli and release_info and "patch_meta.json" in release_info.get("assets", {}):
        try:
            rel_meta = _http_get_json(
                release_info["assets"]["patch_meta.json"]["download_url"],
                settings=settings,
                timeout=timeout,
                accept="application/json,*/*",
                allow_mirror=True,
            )
            if isinstance(rel_meta, dict) and rel_meta.get("files"):
                remote_patch_meta = rel_meta
        except Exception:
            pass

    if release_info is None and branch_commit is None and remote_version is None:
        warn_joined = "；".join(api_warnings) or "网络不可达"
        if "404" in warn_joined:
            raise UpdateError(
                f"GitHub 返回 404：仓库 {repo}（分支 {branch}）不存在或当前仍为私有仓库 (Private)。\n"
                "提示：如需让其他玩家直接免登录实时更新，请将该 GitHub 仓库设为 Public 并推送最新提交；\n"
                "或在菜单 [4] -> [4] 中修改为正确的公开仓库名（owner/repo）。"
            )
        raise UpdateError(
            f"无法连接到 GitHub 仓库 {repo}（直连与备用镜像均超时或不可达）。\n"
            f"详情：{warn_joined}\n"
            "提示：可在菜单 [4] -> [4] 中配置代理或自定义加速镜像前缀后重试。"
        )

    # 4. 判定是否有可用的源码/规则库更新
    local_ver_str = str(local_ver.get("toolbox_version") or "0.0.0")
    remote_ver_str = str((remote_version or {}).get("toolbox_version") or "")
    remote_sha = str((branch_commit or {}).get("sha") or "")
    applied_sha = str(state.get("applied_commit_sha") or "")

    code_update_available = False
    code_update_reason = "已是最新"

    local_ver_tup = _version_tuple(local_ver_str)
    remote_ver_tup = _version_tuple(remote_ver_str) if remote_ver_str else None

    if remote_ver_tup is not None and remote_ver_tup > local_ver_tup:
        code_update_available = True
        code_update_reason = f"发现新版本：{local_ver_str} -> {remote_ver_str}"
    elif remote_ver_tup is not None and remote_ver_tup < local_ver_tup:
        code_update_available = False
        code_update_reason = f"本地版本 ({local_ver_str}) 高于远程版本 ({remote_ver_str})，跳过降级"
    elif remote_sha and applied_sha and remote_sha != applied_sha:
        code_update_available = True
        code_update_reason = f"检测到新提交：{applied_sha[:7]} -> {remote_sha[:7]}"
    elif remote_ver_str and remote_ver_str == local_ver_str:
        code_update_available = False
        code_update_reason = f"当前版本 ({local_ver_str}) 与 GitHub 一致"
    elif remote_sha and not remote_ver_str:
        if applied_sha == remote_sha:
            code_update_available = False
            code_update_reason = f"已同步提交 {remote_sha[:7]}"
        else:
            code_update_available = False
            code_update_reason = f"远程分支提交 {remote_sha[:7]}（尚未包含新版 version.json，本地版本 {local_ver_str}）"

    meta_ver = str((remote_patch_meta or {}).get("game_version") or target_game_ver)
    if remote_patch_meta and _is_safe_game_version(meta_ver):
        local_meta_path = _safe_patch_subdir(toolbox_root, meta_ver) / "patch_meta.json"
        if local_meta_path.is_file():
            try:
                local_meta = json.loads(local_meta_path.read_text(encoding="utf-8"))
                local_compat = set(str(x) for x in local_meta.get("compatible_steam_buildids", [local_meta.get("steam_buildid")]))
                remote_compat = set(str(x) for x in remote_patch_meta.get("compatible_steam_buildids", [remote_patch_meta.get("steam_buildid")]))
                new_buildids = sorted(remote_compat - local_compat)
                if new_buildids:
                    code_update_available = True
                    code_update_reason = f"远程新增兼容游戏热修 buildid：{', '.join(new_buildids)}"
            except Exception:
                pass

    # 5. 检查大体积底板 .bin 是否需要从 Release 同步
    local_bins_status = _inspect_local_patch_bins(toolbox_root, remote_patch_meta)
    release_has_bins = bool(
        release_info
        and "_.index.bin" in release_info.get("assets", {})
        and "Tiny.V0.1.bundle.bin" in release_info.get("assets", {})
    )
    patch_bins_update_available = bool(local_bins_status.get("needs_download") and release_has_bins)

    blocked = _cli_update_block(local_ver, remote_version)
    if blocked:
        code_update_available = patch_bins_update_available = False
        code_update_reason = blocked
    elif is_cli and remote_ver_str == local_ver_str and any(
        not (toolbox_root / "assets" / "price" / name).is_file()
        for name in ("price_config.json", "item_metadata_map.json")
    ):
        code_update_available = True
        code_update_reason = "补全旧版更新器未下载的物价配置和物品映射。"
    elif is_cli and remote_sha and not applied_sha and not code_update_available:
        code_update_available = True
        code_update_reason = "首次核对 GitHub 命令行版脚本和资源。"

    archive_url = f"{settings['web_base']}/{repo}/archive/refs/heads/{urllib.parse.quote(branch)}.zip"

    rollback_info = get_self_update_rollback_info(cache_root=cache_root)
    pending_host = get_pending_host_update_info(cache_root=cache_root)

    return {
        "checked_at": datetime.now().isoformat(timespec="seconds"),
        "repo": repo,
        "branch": branch,
        "mirror_mode": settings["mirror_mode"],
        "custom_mirror": settings["custom_mirror"],
        "local_version": local_ver,
        "remote_version": remote_version,
        "branch_commit": branch_commit,
        "release": release_info,
        "remote_patch_meta": remote_patch_meta,
        "code_archive_url": archive_url,
        "update_blocked": blocked,
        "code_update_available": code_update_available,
        "code_update_reason": code_update_reason,
        "local_patch_bins": local_bins_status,
        "release_has_patch_bins": release_has_bins,
        "patch_bins_update_available": patch_bins_update_available,
        "install_dir_writable": is_install_dir_writable(toolbox_root),
        "rollback_available": rollback_info is not None,
        "rollback_info": rollback_info,
        "pending_host_update": pending_host,
        "api_warnings": api_warnings,
    }


# =============================================================================
# 4. 事务性源码与规则库自更新 + 快照回滚
# =============================================================================
def _atomic_copy_file(src: Path, dst: Path) -> None:
    config.atomic_copy_file(src, dst)


def _strip_single_root_prefix(member_paths: list[str]) -> str:
    """识别 GitHub zipball 顶层单一目录前缀（如 POE2-ToolBox-main/）。"""
    roots = {p.split("/", 1)[0] for p in member_paths if "/" in p}
    if len(roots) == 1:
        root = next(iter(roots))
        # 确保没有文件位于该顶层目录外
        if all(p == root or p.startswith(root + "/") for p in member_paths):
            return root + "/"
    return ""


def _stage_and_validate_code_zip(zip_path: Path, staging_dir: Path, *, cli_only: bool = False) -> dict[str, Path]:
    """
    校验下载的源码归档 ZIP 并仅将白名单文件解压到 staging_dir：
      1. zf.testzip() CRC 完整性校验
      2. 拦截任何路径穿越 / 绝对路径 / 符号链接
      3. 仅提取白名单文件（绝不触碰 config.json / backups / cache / reports / runtime / fonts）
      4. 核验核心模块存在 + core/safety.py 关键符号存在
      5. 全量 JSON 解析校验 + 全量 Python 语法编译校验
    """
    staging_dir = Path(staging_dir)
    staging_dir.mkdir(parents=True, exist_ok=True)

    try:
        zf = zipfile.ZipFile(zip_path, "r")
    except zipfile.BadZipFile as exc:
        raise UpdateValidationError(f"下载的更新包不是合法 ZIP 文件：{exc}") from exc

    with zf:
        bad_member = zf.testzip()
        if bad_member is not None:
            raise UpdateValidationError(f"更新包 ZIP CRC 校验损坏：{bad_member}")

        infos = zf.infolist()
        if not infos:
            raise UpdateValidationError("更新包为空")
        if len(infos) > _MAX_ZIP_ENTRIES:
            raise UpdateValidationError(f"更新包条目数过多（{len(infos)} > {_MAX_ZIP_ENTRIES}），已拒绝解压")

        validated_names: list[tuple[zipfile.ZipInfo, str]] = []
        for info in infos:
            # 拦截 POSIX symlink (0o120000)
            unix_mode = (info.external_attr >> 16) & 0o170000
            if unix_mode == 0o120000:
                raise UpdateValidationError(f"更新包包含符号链接，已安全拦截：{info.filename}")
            safe_name = _validate_archive_member_safe(info.filename)
            if not info.is_dir():
                validated_names.append((info, safe_name))

        prefix = _strip_single_root_prefix([n for _, n in validated_names])
        staged: dict[str, Path] = {}
        seen_lower: dict[str, str] = {}
        total_uncompressed = 0

        for info, safe_name in validated_names:
            rel = safe_name[len(prefix):] if prefix and safe_name.startswith(prefix) else safe_name
            allowed_rel = normalize_allowed_update_path(rel)
            if not allowed_rel or (cli_only and not _cli_file(allowed_rel)):
                continue
            low_key = allowed_rel.lower()
            if low_key in seen_lower:
                raise UpdateValidationError(
                    f"更新包存在大小写冲突或重复条目，已拒绝安装：{seen_lower[low_key]} vs {allowed_rel}"
                )
            seen_lower[low_key] = allowed_rel
            if info.file_size > _MAX_ZIP_SINGLE_FILE_BYTES:
                raise UpdateValidationError(
                    f"更新包单文件体积超过安全上限（{allowed_rel}: {info.file_size} 字节）"
                )
            with zf.open(info, "r") as zmember:
                data = zmember.read(_MAX_ZIP_SINGLE_FILE_BYTES + 1)
            if len(data) > _MAX_ZIP_SINGLE_FILE_BYTES:
                raise UpdateValidationError(
                    f"更新包单文件实际解压体积超过安全上限（{allowed_rel}）"
                )
            total_uncompressed += len(data)
            if total_uncompressed > _MAX_ZIP_TOTAL_BYTES:
                raise UpdateValidationError(
                    f"更新包解压总体积超过安全上限（>{_MAX_ZIP_TOTAL_BYTES // (1024 * 1024)} MB），已拒绝安装"
                )
            out_path = staging_dir / allowed_rel.replace("/", os.sep)
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_bytes(data)
            staged[allowed_rel] = out_path

    # 核验关键核心入口完整存在
    missing_core = [req for req in _REQUIRED_CORE_FILES if req not in staged]
    if missing_core:
        raise UpdateValidationError(
            f"更新包缺少关键核心模块，拒绝安装：{', '.join(missing_core)}"
        )

    # 核验安全白名单模块未被意外破坏
    safety_text = staged["core/safety.py"].read_text(encoding="utf-8")
    for required_symbol in ("SafetyWhitelistViolation", "assert_path_whitelisted", "assert_safe_to_write"):
        if required_symbol not in safety_text:
            raise UpdateValidationError(
                f"更新包中 core/safety.py 缺少关键安全符号 {required_symbol}，已拒绝安装！"
            )

    # 全量校验所有 .json 与 .py 文件
    for rel, fp in sorted(staged.items()):
        if rel.lower().endswith(".json"):
            try:
                json.loads(fp.read_text(encoding="utf-8"))
            except Exception as exc:
                raise UpdateValidationError(f"更新包 JSON 语法校验失败 ({rel})：{exc}") from exc
        elif rel.lower().endswith(".py"):
            try:
                src = fp.read_text(encoding="utf-8")
                compile(src, rel, "exec")
            except Exception as exc:
                raise UpdateValidationError(f"更新包 Python 语法校验失败 ({rel})：{exc}") from exc

    return staged


def get_pending_host_update_info(cache_root: Path = config.CACHE_DIR) -> dict[str, Any] | None:
    """读取待重启应用的桌面宿主（.exe/WebView2 DLL）更新清单；若文件不完整则视为无效。"""
    p_dir = Path(cache_root).resolve() / PENDING_HOST_UPDATE_DIRNAME
    manifest_path = p_dir / PENDING_HOST_MANIFEST_NAME
    if not manifest_path.is_file():
        return None
    try:
        doc = json.loads(manifest_path.read_text(encoding="utf-8"))
        if not isinstance(doc, dict):
            return None
        files = doc.get("files") or []
        if not isinstance(files, list) or not files:
            return None
        for item in files:
            if not isinstance(item, dict):
                return None
            if not is_locked_host_binary(str(item.get("rel") or "")):
                return None
            if not Path(str(item.get("staged") or "")).is_file():
                return None
        doc["manifest_path"] = str(manifest_path)
        return doc
    except Exception:
        return None


def clear_pending_host_update(cache_root: Path = config.CACHE_DIR) -> None:
    p_dir = Path(cache_root).resolve() / PENDING_HOST_UPDATE_DIRNAME
    if p_dir.exists():
        shutil.rmtree(p_dir, ignore_errors=True)


def _stage_pending_host_files(
    pending_items: list[tuple[str, Path]],
    toolbox_root: Path,
    cache_root: Path,
    *,
    action: str = "update",
) -> dict[str, Any]:
    """将运行中被锁定的宿主二进制暂存到 <cache_root>/pending_host_update/ 并写入 SHA256 清单。"""
    toolbox_root = Path(toolbox_root).resolve()
    cache_root = Path(cache_root).resolve()
    p_dir = cache_root / PENDING_HOST_UPDATE_DIRNAME
    staging_dir = cache_root / f".staging_{PENDING_HOST_UPDATE_DIRNAME}_{os.getpid()}"
    if staging_dir.exists():
        shutil.rmtree(staging_dir, ignore_errors=True)
    files_dir = staging_dir / "files"
    files_dir.mkdir(parents=True, exist_ok=True)

    entries: list[dict[str, Any]] = []
    for rel, src_path in pending_items:
        clean_rel = _validate_archive_member_safe(rel)
        if not is_locked_host_binary(clean_rel):
            raise UpdateValidationError(f"非宿主二进制不允许进入延迟替换清单：{rel}")
        canonical_rel = _ALLOWED_TOP_FILES.get(clean_rel.lower(), clean_rel)
        dst_staged = files_dir / canonical_rel
        dst_staged.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src_path, dst_staged)
        target_path = (toolbox_root / canonical_rel).resolve()
        if target_path.parent != toolbox_root:
            raise UpdateValidationError(f"延迟替换目标越界：{canonical_rel}")
        entries.append({
            "rel": canonical_rel,
            "staged": str((p_dir / "files" / canonical_rel).resolve()),
            "target": str(target_path),
            "sha256": bundles.sha256_file(dst_staged),
            "size": dst_staged.stat().st_size,
        })

    manifest = {
        "schema_version": 1,
        "action": action,
        "created_at": datetime.now().isoformat(timespec="seconds"),
        "toolbox_root": str(toolbox_root),
        "relaunch_exe": str((toolbox_root / "POE2全能助手.exe").resolve()),
        "files": entries,
    }
    config.atomic_write_json(staging_dir / PENDING_HOST_MANIFEST_NAME, manifest)
    if p_dir.exists():
        shutil.rmtree(p_dir, ignore_errors=True)
    _rename_dir_with_retry(staging_dir, p_dir)
    manifest["manifest_path"] = str((p_dir / PENDING_HOST_MANIFEST_NAME).resolve())
    return manifest


def _wait_for_pid_exit(pid: int, timeout_sec: float = 20.0) -> bool:
    """等待指定 Windows 进程退出（超时返回 False）。"""
    if pid <= 0 or pid == os.getpid():
        return True
    if os.name == "nt":
        SYNCHRONIZE = 0x00100000
        WAIT_OBJECT_0 = 0x00000000
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        kernel32.OpenProcess.restype = wintypes.HANDLE
        kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        kernel32.WaitForSingleObject.restype = wintypes.DWORD
        kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
        kernel32.CloseHandle.restype = wintypes.BOOL
        handle = kernel32.OpenProcess(SYNCHRONIZE, False, int(pid))
        if not handle:
            return True
        try:
            ms = max(100, int(timeout_sec * 1000))
            res = kernel32.WaitForSingleObject(handle, ms)
            return res == WAIT_OBJECT_0
        finally:
            kernel32.CloseHandle(handle)
    deadline = time.monotonic() + max(0.2, timeout_sec)
    while time.monotonic() < deadline:
        try:
            os.kill(pid, 0)
        except OSError:
            return True
        time.sleep(0.1)
    return False


def apply_staged_host_update(
    manifest_path: Path | str,
    *,
    wait_pid: int | None = None,
    wait_timeout_sec: float = 20.0,
    relaunch: bool = False,
) -> dict[str, Any]:
    """
    两阶段完成桌面宿主（POE2全能助手.exe / WebView2 DLL）原子替换：
    1. 严格校验清单白名单、路径防穿越与全部暂存文件 SHA256；
    2. 等待主进程 PID 退出释放文件锁；
    3. 带重试原子替换全部宿主二进制，若中途失败立即回滚已替换文件；
    4. 清理暂存目录，并按需重新拉起新版 POE2全能助手.exe。
    """
    mpath = Path(manifest_path).resolve()
    if not mpath.is_file():
        raise FileNotFoundError(f"待替换宿主更新清单不存在：{mpath}")
    doc = json.loads(mpath.read_text(encoding="utf-8"))
    if not isinstance(doc, dict) or not isinstance(doc.get("files"), list) or not doc["files"]:
        raise UpdateValidationError("宿主更新清单格式无效或为空")

    toolbox_root = Path(str(doc.get("toolbox_root") or "")).resolve()
    if not toolbox_root.is_dir():
        raise FileNotFoundError(f"目标安装目录不存在：{toolbox_root}")
    if not is_install_dir_writable(toolbox_root):
        raise PermissionError(INSTALL_DIR_READONLY_HINT)

    validated: list[tuple[str, Path, Path, str]] = []
    for item in doc["files"]:
        if not isinstance(item, dict):
            raise UpdateValidationError("清单条目格式错误")
        rel = _validate_archive_member_safe(str(item.get("rel") or ""))
        if not is_locked_host_binary(rel):
            raise UpdateValidationError(f"禁止替换非宿主白名单文件：{rel}")
        canonical_rel = _ALLOWED_TOP_FILES.get(rel.lower(), rel)
        staged_fp = Path(str(item.get("staged") or "")).resolve()
        target_fp = (toolbox_root / canonical_rel).resolve()
        if target_fp.parent != toolbox_root:
            raise UpdateValidationError(f"目标路径越界：{target_fp}")
        if not staged_fp.is_file():
            raise FileNotFoundError(f"暂存文件缺失：{staged_fp}")
        expected_sha = str(item.get("sha256") or "").strip().lower()
        actual_sha = bundles.sha256_file(staged_fp).lower()
        if not expected_sha or actual_sha != expected_sha:
            raise UpdateValidationError(f"暂存文件 SHA256 校验失败：{canonical_rel}")
        validated.append((canonical_rel, staged_fp, target_fp, expected_sha))

    if wait_pid and wait_pid > 0:
        _wait_for_pid_exit(int(wait_pid), timeout_sec=wait_timeout_sec)

    applied: list[str] = []
    backups_in_mem: list[tuple[Path, bytes | None]] = []
    try:
        for canonical_rel, staged_fp, target_fp, _sha in validated:
            prev_bytes = target_fp.read_bytes() if target_fp.is_file() else None
            last_exc: Exception | None = None
            for attempt in range(15):
                try:
                    _atomic_copy_file(staged_fp, target_fp)
                    last_exc = None
                    break
                except OSError as exc:
                    last_exc = exc
                    time.sleep(0.25)
            if last_exc is not None:
                raise last_exc
            backups_in_mem.append((target_fp, prev_bytes))
            applied.append(canonical_rel)
    except Exception as exc:
        for target_fp, prev_bytes in reversed(backups_in_mem):
            try:
                if prev_bytes is None:
                    target_fp.unlink(missing_ok=True)
                else:
                    config.atomic_write_bytes(target_fp, prev_bytes)
            except OSError:
                pass
        raise UpdateError(f"宿主程序替换失败（已回滚）：{exc}") from exc

    # 清理暂存目录
    pending_dir = mpath.parent
    if pending_dir.name == PENDING_HOST_UPDATE_DIRNAME and pending_dir.exists():
        shutil.rmtree(pending_dir, ignore_errors=True)

    relaunched = False
    relaunch_exe = (toolbox_root / "POE2全能助手.exe").resolve()
    if relaunch and relaunch_exe.is_file() and relaunch_exe.parent == toolbox_root:
        creationflags = 0
        if os.name == "nt":
            creationflags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
        subprocess.Popen([str(relaunch_exe)], cwd=str(toolbox_root), creationflags=creationflags)
        relaunched = True

    return {
        "status": "applied",
        "applied_files": applied,
        "toolbox_root": str(toolbox_root),
        "relaunched": relaunched,
    }


def get_self_update_rollback_info(
    backup_root: Path | None = None,
    *,
    cache_root: Path = config.CACHE_DIR,
) -> dict[str, Any] | None:
    rb_dir = _resolve_update_rollback_dir(cache_root, backup_root)
    meta_path = rb_dir / SELF_UPDATE_ROLLBACK_META
    if not meta_path.is_file():
        return None
    try:
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        if isinstance(meta, dict):
            meta["backup_dir"] = str(rb_dir.resolve())
            return meta
    except Exception:
        pass
    return None


def rollback_last_self_update(
    *,
    toolbox_root: Path = config.TOOLBOX_ROOT,
    backup_root: Path | None = None,
    cache_root: Path = config.CACHE_DIR,
    defer_host_binaries: bool = False,
) -> dict[str, Any]:
    """将工具箱源码与规则库一键回滚到上一次自更新前的完整快照，并同步重置 updater_state。"""
    toolbox_root = Path(toolbox_root).resolve()
    if not is_install_dir_writable(toolbox_root):
        raise PermissionError(INSTALL_DIR_READONLY_HINT)
    rb_dir = _resolve_update_rollback_dir(cache_root, backup_root)
    meta_path = rb_dir / SELF_UPDATE_ROLLBACK_META
    if not meta_path.is_file():
        raise FileNotFoundError("未找到工具箱自更新回滚快照（尚未执行过自更新）。")

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    overwritten: dict[str, dict[str, Any]] = meta.get("overwritten_files") or {}
    added: list[str] = list(meta.get("added_files") or [])

    for rel, finfo in overwritten.items():
        clean_rel = _validate_archive_member_safe(rel)
        if not (normalize_allowed_update_path(clean_rel) or clean_rel.lower().startswith("assets/filter/mix_sfx/")):
            raise UpdateValidationError(f"回滚清单包含非白名单路径：{rel}")
        src = rb_dir / "files" / clean_rel.replace("/", os.sep)
        if not src.is_file():
            raise FileNotFoundError(f"回滚备份文件缺失：{src}")
        if bundles.sha256_file(src).lower() != str(finfo["sha256"]).lower():
            raise UpdateValidationError(f"回滚备份文件 SHA256 异常：{rel}")

    restored_files: list[str] = []
    pending_host_items: list[tuple[str, Path]] = []
    for rel in sorted(overwritten.keys()):
        clean_rel = _validate_archive_member_safe(rel)
        src = rb_dir / "files" / clean_rel.replace("/", os.sep)
        dst = toolbox_root / clean_rel.replace("/", os.sep)
        if is_locked_host_binary(clean_rel):
            if defer_host_binaries:
                pending_host_items.append((clean_rel, src))
                continue
            try:
                _atomic_copy_file(src, dst)
                restored_files.append(clean_rel)
            except OSError:
                pending_host_items.append((clean_rel, src))
            continue
        _atomic_copy_file(src, dst)
        restored_files.append(clean_rel)

    removed_files: list[str] = []
    for rel in added:
        if not normalize_allowed_update_path(rel):
            continue
        fp = toolbox_root / rel.replace("/", os.sep)
        if fp.is_file():
            try:
                fp.unlink()
                removed_files.append(rel)
            except OSError:
                if not is_locked_host_binary(rel):
                    raise

    pending_manifest_path = ""
    if pending_host_items:
        p_doc = _stage_pending_host_files(pending_host_items, toolbox_root, cache_root, action="rollback")
        pending_manifest_path = str(p_doc.get("manifest_path") or "")
    else:
        clear_pending_host_update(cache_root)

    try:
        state = load_updater_state(cache_root)
        state["applied_commit_sha"] = ""
        state["applied_version"] = meta.get("from_version")
        state["rolled_back_at"] = datetime.now().isoformat(timespec="seconds")
        save_updater_state(state, cache_root)
    except Exception:
        pass

    bat_changed = any(r.lower() == "poe2补丁工具箱.bat" for r in restored_files + removed_files)
    pending_host_files = [r for r, _ in pending_host_items]
    return {
        "status": "rolled_back",
        "from_version": meta.get("to_version"),
        "restored_version": meta.get("from_version"),
        "restored_files": restored_files,
        "removed_files": removed_files,
        "pending_host_files": pending_host_files,
        "pending_host_manifest": pending_manifest_path,
        "restart_required": bool(pending_host_files),
        "bat_changed": bat_changed,
    }


def apply_code_and_rules_update(
    check_result: dict[str, Any] | None = None,
    *,
    toolbox_root: Path = config.TOOLBOX_ROOT,
    config_path: Path = config.CONFIG_PATH,
    backup_root: Path | None = None,
    cache_root: Path = config.CACHE_DIR,
    repo_override: str | None = None,
    branch_override: str | None = None,
    mirror_override: str | None = None,
    proxy_override: str | None = None,
    api_base: str | None = None,
    raw_base: str | None = None,
    web_base: str | None = None,
    allow_mirror_code: bool = False,
    defer_host_binaries: bool = False,
    confirm_mirror_callback: Callable[[str, str], bool] | None = None,
    progress_callback: Callable[[int, int | None, str], None] | None = None,
    force_write_failure_for_test: bool = False,
) -> dict[str, Any]:
    """
    从 GitHub 下载并事务性应用源码与规则库热更新：
    - 仅更新内容确实发生变化的白名单文件，并安全清理上游已删除的托管旧文件
    - 第三方镜像下载可执行源码受分级确认保护（allow_mirror_code / confirm_mirror_callback）
    - 写前原子生成回滚快照到 backups/_toolbox_self_update_prev/，任何故障立即自动回滚
    """
    toolbox_root = Path(toolbox_root).resolve()
    backup_root = Path(backup_root).resolve() if backup_root is not None else None
    cache_root = Path(cache_root).resolve()

    if not is_install_dir_writable(toolbox_root):
        raise UpdateError(INSTALL_DIR_READONLY_HINT)

    if check_result is None:
        check_result = check_for_updates(
            toolbox_root=toolbox_root,
            config_path=config_path,
            cache_root=cache_root,
            repo_override=repo_override,
            branch_override=branch_override,
            mirror_override=mirror_override,
            proxy_override=proxy_override,
            api_base=api_base,
            raw_base=raw_base,
            web_base=web_base,
        )

    settings = get_update_settings(
        toolbox_root=toolbox_root,
        config_path=config_path,
        repo_override=repo_override or check_result.get("repo"),
        branch_override=branch_override or check_result.get("branch"),
        mirror_override=mirror_override,
        proxy_override=proxy_override,
        api_base=api_base,
        raw_base=raw_base,
        web_base=web_base,
    )
    if repo_override or branch_override or web_base:
        archive_url = f"{settings['web_base']}/{settings['repo']}/archive/refs/heads/{urllib.parse.quote(settings['branch'])}.zip"
    else:
        archive_url = str(check_result["code_archive_url"])
    local_ver_before = load_local_version(toolbox_root)
    prev_state = load_updater_state(cache_root)

    with tempfile.TemporaryDirectory(prefix="poe2_self_update_") as td:
        tmp_dir = Path(td)
        zip_path = tmp_dir / "source_update.zip"
        staging_dir = tmp_dir / "staged"

        dl_info = _download_file(
            archive_url,
            zip_path,
            settings=settings,
            timeout=120,
            require_zip_magic=True,
            require_mirror_confirm=(not allow_mirror_code),
            confirm_mirror_callback=confirm_mirror_callback,
            progress_callback=progress_callback,
        )
        cli_only = local_ver_before.get("edition") == "cli"
        staged = _stage_and_validate_code_zip(zip_path, staging_dir, cli_only=cli_only)
        if cli_only:
            required = {"version.json", "core/restore.py", "core/installer.py", "core/price_engine.py",
                        "core/backup.py", "core/price_cli.py", "assets/price/price_config.json",
                        "assets/price/item_metadata_map.json", "POE2补丁工具箱.bat"}
            if not required.issubset(staged):
                raise UpdateValidationError("更新包缺少命令行版必要文件。")
            blocked = _cli_update_block(local_ver_before, json.loads(staged["version.json"].read_text("utf-8")))
            if blocked:
                raise UpdateValidationError(blocked)

        deferred_patch_metas: list[str] = []
        to_update: list[str] = []
        to_add: list[str] = []
        to_delete: list[str] = []
        unchanged: list[str] = []
        for rel, src_path in sorted(staged.items()):
            dst_path = toolbox_root / rel.replace("/", os.sep)
            if rel.lower().startswith("patches/") and rel.lower().endswith("/patch_meta.json") and dst_path.is_file():
                try:
                    old_meta = json.loads(dst_path.read_text(encoding="utf-8"))
                    new_meta = json.loads(src_path.read_text(encoding="utf-8"))
                    old_files = old_meta.get("files") or {}
                    new_files = new_meta.get("files") or {}
                    bins_changed = any(
                        str((old_files.get(fn) or {}).get("sha256") or "").lower()
                        != str((new_files.get(fn) or {}).get("sha256") or "").lower()
                        for fn in ("_.index.bin", "Tiny.V0.1.bundle.bin")
                    )
                    if bins_changed:
                        patch_dir = dst_path.parent
                        local_bins_match_new = all(
                            (patch_dir / fn).is_file()
                            and bundles.sha256_file(patch_dir / fn).lower() == str((new_files.get(fn) or {}).get("sha256") or "").lower()
                            for fn in ("_.index.bin", "Tiny.V0.1.bundle.bin")
                            if (new_files.get(fn) or {}).get("sha256")
                        )
                        if not local_bins_match_new:
                            deferred_patch_metas.append(rel)
                            continue
                except Exception:
                    pass
            if not dst_path.is_file():
                to_add.append(rel)
            elif bundles.sha256_file(dst_path).lower() != bundles.sha256_file(src_path).lower():
                to_update.append(rel)
            else:
                unchanged.append(rel)

        staged_low = {k.lower() for k in staged}
        prev_managed = list(prev_state.get("managed_files") or [])
        for old_rel in sorted(set(prev_managed)):
            try:
                clean_old = _validate_archive_member_safe(old_rel)
            except UpdateValidationError:
                continue
            if cli_only and not _cli_file(clean_old):
                continue
            if clean_old.lower() in staged_low:
                continue
            if not (normalize_allowed_update_path(clean_old) or clean_old.lower().startswith("assets/filter/mix_sfx/")):
                continue
            old_fp = toolbox_root / clean_old.replace("/", os.sep)
            if old_fp.is_file():
                to_delete.append(clean_old)
        if any(k.startswith("assets/filter/AA音效/") for k in staged):
            legacy_sfx = toolbox_root / "assets" / "filter" / "mix_sfx"
            if legacy_sfx.is_dir():
                for fp in sorted(legacy_sfx.glob("*.mp3")):
                    rel_old = f"assets/filter/mix_sfx/{fp.name}"
                    if rel_old not in to_delete:
                        to_delete.append(rel_old)

        if not to_update and not to_add and not to_delete:
            state = load_updater_state(cache_root)
            state.update({
                "last_checked_at": datetime.now().isoformat(timespec="seconds"),
                "applied_commit_sha": (check_result.get("branch_commit") or {}).get("sha") or state.get("applied_commit_sha", ""),
                "applied_version": local_ver_before.get("toolbox_version"),
                "repo": settings["repo"],
                "branch": settings["branch"],
                "managed_files": sorted(staged.keys()),
            })
            save_updater_state(state, cache_root)
            return {
                "status": "already_up_to_date",
                "download": dl_info,
                "updated_files": [],
                "added_files": [],
                "removed_files": [],
                "deferred_patch_metas": deferred_patch_metas,
                "unchanged_count": len(unchanged),
                "bat_changed": False,
                "restart_recommended": False,
            }

        rb_dir = cache_root / UPDATE_ROLLBACK_DIRNAME
        rb_parent = rb_dir.parent  # <cache_root>
        cache_root.mkdir(parents=True, exist_ok=True)
        rb_staging = rb_parent / f".staging_{UPDATE_ROLLBACK_DIRNAME}_{os.getpid()}"
        rb_old = rb_parent / f".prev_{UPDATE_ROLLBACK_DIRNAME}_{os.getpid()}"
        for p_clean in (rb_staging, rb_old):
            if p_clean.exists():
                shutil.rmtree(p_clean, ignore_errors=True)
        rb_staging.mkdir(parents=True, exist_ok=True)

        overwritten_meta: dict[str, dict[str, Any]] = {}
        try:
            for rel in to_update + to_delete:
                orig_fp = toolbox_root / rel.replace("/", os.sep)
                bkp_fp = rb_staging / "files" / rel.replace("/", os.sep)
                bkp_fp.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(orig_fp, bkp_fp)
                overwritten_meta[rel] = {
                    "size": orig_fp.stat().st_size,
                    "sha256": bundles.sha256_file(orig_fp),
                }

            remote_ver_after = load_local_version(staging_dir)
            rb_meta = {
                "created_at": datetime.now().isoformat(timespec="seconds"),
                "repo": settings["repo"],
                "branch": settings["branch"],
                "from_version": local_ver_before.get("toolbox_version"),
                "to_version": remote_ver_after.get("toolbox_version"),
                "overwritten_files": overwritten_meta,
                "added_files": to_add,
            }
            config.atomic_write_json(rb_staging / SELF_UPDATE_ROLLBACK_META, rb_meta)
            moved_old = False
            if rb_dir.exists():
                _rename_dir_with_retry(rb_dir, rb_old)
                moved_old = True
            try:
                _rename_dir_with_retry(rb_staging, rb_dir)
            except Exception:
                if moved_old and rb_old.exists() and not rb_dir.exists():
                    try:
                        _rename_dir_with_retry(rb_old, rb_dir)
                    except OSError:
                        pass
                raise
            if rb_old.exists():
                shutil.rmtree(rb_old, ignore_errors=True)
        except Exception:
            shutil.rmtree(rb_staging, ignore_errors=True)
            raise

        pending_host_items: list[tuple[str, Path]] = []
        pending_manifest_path = ""
        try:
            for rel in to_update + to_add:
                dst_fp = toolbox_root / rel.replace("/", os.sep)
                if is_locked_host_binary(rel):
                    if defer_host_binaries:
                        pending_host_items.append((rel, staged[rel]))
                        continue
                    try:
                        _atomic_copy_file(staged[rel], dst_fp)
                    except OSError:
                        pending_host_items.append((rel, staged[rel]))
                    continue
                _atomic_copy_file(staged[rel], dst_fp)
            for rel in to_delete:
                fp = toolbox_root / rel.replace("/", os.sep)
                if fp.is_file():
                    fp.unlink()
            if force_write_failure_for_test:
                raise RuntimeError("模拟自更新中途写入故障（验证自动回滚）")
            if pending_host_items:
                p_doc = _stage_pending_host_files(pending_host_items, toolbox_root, cache_root, action="update")
                pending_manifest_path = str(p_doc.get("manifest_path") or "")
            else:
                clear_pending_host_update(cache_root)
        except Exception as exc:
            try:
                clear_pending_host_update(cache_root)
                rollback_last_self_update(
                    toolbox_root=toolbox_root,
                    backup_root=backup_root,
                    cache_root=cache_root,
                    defer_host_binaries=defer_host_binaries,
                )
            except Exception as rb_exc:
                raise UpdateError(f"工具箱自更新应用失败（且回滚失败：{rb_exc}）：{exc}") from exc
            raise UpdateError(f"工具箱自更新应用失败（已自动回滚到更新前快照）：{exc}") from exc

        legacy_sfx_dir = toolbox_root / "assets" / "filter" / "mix_sfx"
        if legacy_sfx_dir.is_dir():
            try:
                if not any(legacy_sfx_dir.iterdir()):
                    legacy_sfx_dir.rmdir()
            except OSError:
                pass

        local_ver_after = load_local_version(toolbox_root)
        state = load_updater_state(cache_root)
        state.update({
            "last_checked_at": datetime.now().isoformat(timespec="seconds"),
            "applied_at": datetime.now().isoformat(timespec="seconds"),
            "applied_commit_sha": (check_result.get("branch_commit") or {}).get("sha") or "",
            "applied_release_tag": (check_result.get("release") or {}).get("tag_name") or "",
            "applied_version": local_ver_after.get("toolbox_version"),
            "repo": settings["repo"],
            "branch": settings["branch"],
            "updated_files": to_update,
            "added_files": to_add,
            "removed_files": to_delete,
            "managed_files": sorted(staged.keys()),
        })
        save_updater_state(state, cache_root)

        bat_changed = any(r.lower() == "poe2补丁工具箱.bat" for r in to_update + to_add)
        py_changed = any(r.lower().endswith(".py") for r in to_update + to_add + to_delete)
        web_changed = any(r.lower().startswith("client/web/") for r in to_update + to_add + to_delete)
        pending_host_files = [r for r, _ in pending_host_items]

        return {
            "status": "updated",
            "download": dl_info,
            "from_version": local_ver_before.get("toolbox_version"),
            "to_version": local_ver_after.get("toolbox_version"),
            "updated_files": to_update,
            "added_files": to_add,
            "removed_files": to_delete,
            "pending_host_files": pending_host_files,
            "pending_host_manifest": pending_manifest_path,
            "deferred_patch_metas": deferred_patch_metas,
            "unchanged_count": len(unchanged),
            "rollback_dir": str(rb_dir),
            "bat_changed": bat_changed,
            "web_changed": web_changed,
            "restart_required": bool(pending_host_files),
            "restart_recommended": bool(pending_host_files) or py_changed or bat_changed,
        }


# =============================================================================
# 5. 可选：从 GitHub Release 同步大体积补丁底板 (.bin)，强制全量 SHA256 校验
# =============================================================================
def apply_release_patch_bins_update(
    check_result: dict[str, Any],
    *,
    toolbox_root: Path = config.TOOLBOX_ROOT,
    config_path: Path = config.CONFIG_PATH,
    repo_override: str | None = None,
    mirror_override: str | None = None,
    proxy_override: str | None = None,
    progress_callback: Callable[[str, int, int | None, str], None] | None = None,
) -> dict[str, Any]:
    """
    从最新 GitHub Release 附件下载 _.index.bin 与 Tiny.V0.1.bundle.bin 到 patches/<game_version>/，
    严格校验文件大小与完整 SHA256 与 patch_meta.json 100% 一致后才原子落盘。
    """
    toolbox_root = Path(toolbox_root).resolve()
    if not is_install_dir_writable(toolbox_root):
        raise PermissionError(INSTALL_DIR_READONLY_HINT)
    blocked = _cli_update_block(load_local_version(toolbox_root), check_result.get("remote_version"))
    if blocked:
        raise UpdateValidationError(blocked)
    release = check_result.get("release")
    remote_meta = check_result.get("remote_patch_meta")
    if not release or not remote_meta:
        raise UpdateError("当前 GitHub Release 未提供底板 .bin 附件或缺少 patch_meta.json。")

    assets = release.get("assets") or {}
    game_ver = str(remote_meta.get("game_version") or "1.0.1").strip()
    target_dir = _safe_patch_subdir(toolbox_root, game_ver)

    files_spec = remote_meta.get("files") or {}
    target_dir.mkdir(parents=True, exist_ok=True)

    bins_status = _inspect_local_patch_bins(toolbox_root, remote_meta)
    if not bins_status.get("needs_download"):
        return {"status": "already_up_to_date", "target_dir": str(target_dir), "downloaded": []}

    settings = get_update_settings(
        toolbox_root=toolbox_root,
        config_path=config_path,
        repo_override=repo_override or check_result.get("repo"),
        mirror_override=mirror_override,
        proxy_override=proxy_override,
    )

    needed_files = list(bins_status.get("missing", [])) + list(bins_status.get("mismatched", []))
    for fname in needed_files:
        if fname not in assets or fname not in files_spec:
            raise UpdateError(f"Release 附件或 patch_meta.json 缺少 {fname}，无法同步底板。")

    # 先全部下载到同目录临时暂存，双文件 SHA256 全部通过后才原子替换！
    staged_paths: dict[str, Path] = {}
    download_meta: dict[str, Any] = {}
    staging_dir = Path(tempfile.mkdtemp(prefix=".poe2_patch_bins_", dir=str(target_dir)))
    try:
        for fname in needed_files:
            spec = files_spec[fname]
            asset = assets[fname]
            dst_stage = staging_dir / fname

            def _cb(done: int, total: int | None, label: str, _fn: str = fname) -> None:
                if progress_callback is not None:
                    progress_callback(_fn, done, total, label)

            res = _download_file(
                asset["download_url"],
                dst_stage,
                settings=settings,
                timeout=180,
                expected_sha256=str(spec["sha256"]),
                expected_size=int(spec["size"]) if spec.get("size") is not None else None,
                progress_callback=_cb,
            )
            staged_paths[fname] = dst_stage
            download_meta[fname] = res

        # 全部校验通过后再事务替换目标文件 + 更新 patch_meta.json（失败自动回滚已替换底板）
        prev_dir = staging_dir / "_prev"
        prev_dir.mkdir(parents=True, exist_ok=True)
        replaced: list[tuple[Path, Path | None]] = []
        try:
            for fname, sp in staged_paths.items():
                dst_fp = target_dir / fname
                bkp_fp: Path | None = None
                if dst_fp.is_file():
                    bkp_fp = prev_dir / fname
                    shutil.copy2(dst_fp, bkp_fp)
                config._replace_with_retry(sp, dst_fp)
                replaced.append((dst_fp, bkp_fp))
            meta_dst = target_dir / "patch_meta.json"
            meta_bkp: Path | None = None
            if meta_dst.is_file():
                meta_bkp = prev_dir / "patch_meta.json"
                shutil.copy2(meta_dst, meta_bkp)
            config.atomic_write_json(meta_dst, remote_meta)
            replaced.append((meta_dst, meta_bkp))
        except Exception as exc:
            for dst_fp, bkp_fp in reversed(replaced):
                try:
                    if bkp_fp is not None and bkp_fp.is_file():
                        _atomic_copy_file(bkp_fp, dst_fp)
                    elif dst_fp.is_file():
                        dst_fp.unlink(missing_ok=True)
                except OSError:
                    pass
            raise UpdateError(f"补丁底板替换失败（已自动回滚）：{exc}") from exc
    finally:
        shutil.rmtree(staging_dir, ignore_errors=True)

    return {
        "status": "updated",
        "release_tag": release.get("tag_name"),
        "target_dir": str(target_dir),
        "downloaded": needed_files,
        "details": download_meta,
    }


# =============================================================================
# 6. 作者发布辅助：一键校验并导出 GitHub Release 上传附件清单
# =============================================================================
def export_release_assets(
    output_dir: Path,
    *,
    toolbox_root: Path = config.TOOLBOX_ROOT,
    game_version: str = "1.0.1",
) -> dict[str, Any]:
    """
    为作者准备可直接拖入 GitHub Release 的 3 个标准附件（patch_meta.json + _.index.bin + Tiny.V0.1.bundle.bin）
    及 SHA256SUMS.txt，导出前强制核验全部 SHA256。
    """
    toolbox_root = Path(toolbox_root).resolve()
    patch_dir = _safe_patch_subdir(toolbox_root, game_version)
    meta_path = patch_dir / "patch_meta.json"
    if not meta_path.is_file():
        raise FileNotFoundError(f"找不到 {meta_path}")
    meta = json.loads(meta_path.read_text(encoding="utf-8"))

    output_dir = Path(output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)

    lines: list[str] = []
    exported: list[str] = []
    for fname in ("_.index.bin", "Tiny.V0.1.bundle.bin"):
        src = patch_dir / fname
        if not src.is_file():
            raise FileNotFoundError(f"缺少底板文件：{src}")
        actual_sha = bundles.sha256_file(src)
        exp_sha = str(meta["files"][fname]["sha256"]).lower()
        if actual_sha.lower() != exp_sha:
            raise UpdateValidationError(f"{fname} SHA256 与 patch_meta.json 不一致！")
        shutil.copy2(src, output_dir / fname)
        lines.append(f"{actual_sha}  {fname}")
        exported.append(fname)

    shutil.copy2(meta_path, output_dir / "patch_meta.json")
    lines.append(f"{bundles.sha256_file(meta_path)}  patch_meta.json")
    exported.append("patch_meta.json")

    (output_dir / "SHA256SUMS.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
    return {
        "output_dir": str(output_dir),
        "exported_files": exported,
        "checksums_file": str(output_dir / "SHA256SUMS.txt"),
    }

"""
GitHub 实时自更新引擎（零外部依赖，纯内置 Python 标准库）：
1. 源码、规则库与过滤器/音效资产热更新（直接从 GitHub main 分支或最新 Release 拉取）：
   - 严格白名单：仅允许更新 core/**/*.py、assets/rules/*.json、assets/filter/*.json、
     assets/filter/docs/*.md、assets/filter/mix_sfx/*.mp3、patches/*/patch_meta.json、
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

from datetime import datetime
import hashlib
import json
import os
import re
import shutil
import tempfile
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
RESTART_EXIT_CODE = 42

SELF_UPDATE_BACKUP_DIRNAME = "_toolbox_self_update_prev"
SELF_UPDATE_ROLLBACK_META = "self_update_rollback.json"
UPDATER_STATE_FILENAME = "updater_state.json"

_REPO_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
_BRANCH_RE = re.compile(r"^[A-Za-z0-9_./-]+$")
_ALLOWED_TOP_FILES = {
    "poe2补丁工具箱.bat": "POE2补丁工具箱.bat",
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
    return cleaned


def validate_branch_name(branch: str) -> str:
    cleaned = (branch or "").strip()
    if not cleaned or ".." in cleaned or cleaned.startswith("/") or not _BRANCH_RE.fullmatch(cleaned):
        raise ValueError(f"无效的分支名：{branch!r}")
    return cleaned


def _validate_archive_member_safe(raw_name: str) -> str:
    """严格拦截路径穿越、绝对路径、盘符前缀与反斜杠伪造。"""
    if not raw_name or "\x00" in raw_name:
        raise UpdateValidationError(f"压缩包包含非法空路径或空字符：{raw_name!r}")
    norm = raw_name.replace("\\", "/")
    if norm.startswith("/") or re.match(r"^[A-Za-z]:", norm):
        raise UpdateValidationError(f"压缩包包含绝对路径，已拦截：{raw_name!r}")
    parts = [p for p in norm.split("/") if p]
    if any(p == ".." for p in parts):
        raise UpdateValidationError(f"压缩包包含路径穿越 (..)，已拦截：{raw_name!r}")
    return "/".join(parts)


def normalize_allowed_update_path(rel_posix: str) -> str | None:
    """
    判定相对工具箱根目录的路径是否属于自更新安全白名单。
    允许：
      - core/**/*.py（排除 __pycache__）
      - assets/rules/*.json
      - assets/filter/*.json
      - assets/filter/docs/*.md
      - assets/filter/mix_sfx/*.mp3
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

    if len(parts) == 3 and parts[0].lower() == "assets" and parts[1].lower() == "rules":
        if low.endswith(".json"):
            return clean
        return None

    if parts[0].lower() == "assets" and len(parts) >= 3 and parts[1].lower() == "filter":
        if len(parts) == 3 and low.endswith(".json"):
            return clean
        if len(parts) == 4 and parts[2].lower() == "docs" and low.endswith(".md"):
            return clean
        if len(parts) == 4 and parts[2].lower() == "mix_sfx" and low.endswith(".mp3"):
            return clean
        return None

    if (
        len(parts) == 3
        and parts[0].lower() == "patches"
        and parts[2].lower() == "patch_meta.json"
        and re.fullmatch(r"[A-Za-z0-9._-]+", parts[1])
    ):
        return clean

    return None


def load_local_version(toolbox_root: Path = config.TOOLBOX_ROOT) -> dict[str, Any]:
    vpath = Path(toolbox_root) / "version.json"
    defaults: dict[str, Any] = {
        "toolbox_version": "0.0.0",
        "game_version": "1.0.0c",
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

    proxy = (proxy_override if proxy_override is not None else str(ucfg.get("proxy") or "")).strip()

    return {
        "repo": repo,
        "branch": branch,
        "mirror_mode": mirror_mode,
        "custom_mirror": custom_mirror,
        "proxy": proxy,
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
        if cm and not cm.endswith("/"):
            cm += "/"
        ucfg["custom_mirror"] = cm
    if "proxy" in updates and updates["proxy"] is not None:
        ucfg["proxy"] = str(updates["proxy"]).strip()
    cfg["updater"] = ucfg
    config.save_config(cfg, config_path)
    return ucfg


# =============================================================================
# 2. HTTP 网络层（支持代理、镜像候选回退、HTML 错误页拦截、流式进度下载）
# =============================================================================
def _build_opener(proxy: str = "") -> urllib.request.OpenerDirector:
    handlers: list[Any] = []
    if proxy:
        handlers.append(urllib.request.ProxyHandler({"http": proxy, "https": proxy}))
    return urllib.request.build_opener(*handlers)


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
    opener = _build_opener(settings.get("proxy", ""))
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
            if exc.code == 404:
                raise
            last_err = UpdateError(f"{label} HTTP {exc.code}: {exc.reason}")
        except Exception as exc:
            last_err = exc
    raise UpdateError(f"请求失败 ({url})：{last_err}")


def _resolve_latest_release_tag_via_redirect(settings: dict[str, Any], timeout: int = 12) -> str | None:
    """当 api.github.com 限流或不可达时，通过 releases/latest 重定向提取最新 Release Tag（零 API 配额）。"""
    opener = _build_opener(settings.get("proxy", ""))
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
    progress_callback: Callable[[int, int | None, str], None] | None = None,
) -> dict[str, Any]:
    """流式下载文件（支持直连+镜像自动回退、HTML 错误页拦截、实时 SHA256 校验）。"""
    dst_path = Path(dst_path)
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    opener = _build_opener(settings.get("proxy", ""))
    cands = _candidate_urls_for_download(url, settings)
    errors: list[str] = []

    for label, target_url in cands:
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
                first_chunk = b""

                with tmp_path.open("wb") as out_f:
                    while True:
                        chunk = resp.read(262144)
                        if not chunk:
                            break
                        if not first_chunk:
                            first_chunk = chunk
                            if _looks_like_html(first_chunk):
                                raise UpdateValidationError(f"{label} 返回了 HTML 错误页而非目标文件")
                            if require_zip_magic and not first_chunk.startswith((b"PK\x03\x04", b"PK\x05\x06")):
                                raise UpdateValidationError(f"{label} 返回的内容不是有效 ZIP 文件")
                        out_f.write(chunk)
                        hasher.update(chunk)
                        downloaded += len(chunk)
                        if progress_callback is not None:
                            progress_callback(downloaded, total_bytes, label)

                if downloaded == 0:
                    raise UpdateValidationError(f"{label} 下载内容为空 (0 字节)")
                actual_sha = hasher.hexdigest().lower()
                if expected_size is not None and downloaded != expected_size:
                    raise UpdateValidationError(
                        f"{label} 文件大小校验失败：实际 {downloaded} 字节，预期 {expected_size} 字节"
                    )
                if expected_sha256 is not None and actual_sha != expected_sha256.lower():
                    raise UpdateValidationError(
                        f"{label} SHA256 校验失败：实际 {actual_sha[:12]}，预期 {expected_sha256[:12]}"
                    )
                os.replace(tmp_path, dst_path)
                return {
                    "source_label": label,
                    "url": target_url,
                    "size": downloaded,
                    "sha256": actual_sha,
                }
        except Exception as exc:
            tmp_path.unlink(missing_ok=True)
            errors.append(f"{label}: {exc}")

    raise UpdateError("所有下载线路均失败：\n  - " + "\n  - ".join(errors))


# =============================================================================
# 3. 远程版本与 Release 检测
# =============================================================================
def _version_tuple(ver_str: str) -> tuple[Any, ...]:
    tokens = re.findall(r"\d+|[A-Za-z]+", ver_str or "")
    out: list[tuple[int, Any]] = []
    for tok in tokens:
        if tok.isdigit():
            out.append((0, int(tok)))
        else:
            out.append((1, tok.lower()))
    return tuple(out)


def _inspect_local_patch_bins(
    toolbox_root: Path,
    remote_patch_meta: dict[str, Any] | None,
) -> dict[str, Any]:
    """比对本地 patches/<ver>/*.bin 与远程 patch_meta.json，判断是否需要下载大体积底板文件。"""
    if not remote_patch_meta:
        return {"available": False, "needs_download": False, "reason": "远程未提供 patch_meta.json"}

    game_ver = str(remote_patch_meta.get("game_version") or "1.0.0c").strip()
    if not re.fullmatch(r"[A-Za-z0-9._-]+", game_ver):
        return {"available": False, "needs_download": False, "reason": f"无效的 game_version: {game_ver!r}"}

    files_spec = remote_patch_meta.get("files") or {}
    if not isinstance(files_spec, dict) or not files_spec:
        return {"available": False, "needs_download": False, "reason": "patch_meta.json 未包含 files 校验项"}

    target_dir = Path(toolbox_root) / "patches" / game_ver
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
            "zipball_url": f"{settings['web_base']}/{repo}/archive/refs/tags/{urllib.parse.quote(str(rel_doc.get('tag_name') or ''))}.zip",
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
            release_info = {
                "tag_name": fallback_tag,
                "name": fallback_tag,
                "published_at": "",
                "html_url": f"{settings['web_base']}/{repo}/releases/tag/{urllib.parse.quote(fallback_tag)}",
                "body": "",
                "zipball_url": f"{settings['web_base']}/{repo}/archive/refs/tags/{urllib.parse.quote(fallback_tag)}.zip",
                "assets": {
                    "_.index.bin": {"name": "_.index.bin", "size": None, "download_url": f"{dl_base}/_.index.bin"},
                    "Tiny.V0.1.bundle.bin": {"name": "Tiny.V0.1.bundle.bin", "size": None, "download_url": f"{dl_base}/Tiny.V0.1.bundle.bin"},
                    "patch_meta.json": {"name": "patch_meta.json", "size": None, "download_url": f"{dl_base}/patch_meta.json"},
                },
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

    # 3. 拉取远程 version.json 与 patches/1.0.0c/patch_meta.json（走 raw，支持镜像回退！）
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

    target_game_ver = str((remote_version or {}).get("game_version") or local_ver.get("game_version") or "1.0.0c").strip()
    if not re.fullmatch(r"[A-Za-z0-9._-]+", target_game_ver):
        target_game_ver = "1.0.0c"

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

    # 若 Release 附带了 patch_meta.json 且未推断，可优先读取 Release 的 patch_meta.json
    if release_info and "patch_meta.json" in release_info.get("assets", {}):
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

    if remote_ver_str and _version_tuple(remote_ver_str) > _version_tuple(local_ver_str):
        code_update_available = True
        code_update_reason = f"发现新版本：{local_ver_str} -> {remote_ver_str}"
    elif remote_sha and applied_sha and remote_sha != applied_sha:
        code_update_available = True
        code_update_reason = f"检测到新提交：{applied_sha[:7]} -> {remote_sha[:7]}"
    elif remote_ver_str and remote_ver_str == local_ver_str:
        # 同版本号下，如果本地已记录过 commit_sha 且相同，则明确已最新；若未记录过且远程提交信息不同，仍提示已同步当前版本
        code_update_available = False
        code_update_reason = f"当前版本 ({local_ver_str}) 与 GitHub 一致"
    elif remote_sha and not remote_ver_str:
        # 远程仓库尚未推送 version.json（例如仅初版提交）
        if applied_sha == remote_sha:
            code_update_available = False
            code_update_reason = f"已同步提交 {remote_sha[:7]}"
        else:
            code_update_available = False
            code_update_reason = f"远程分支提交 {remote_sha[:7]}（尚未包含新版 version.json，本地版本 {local_ver_str}）"

    # 核对本地 patch_meta.json 与远程 patch_meta.json 是否存在关键差异（例如新增兼容热修 buildid）
    meta_ver = str((remote_patch_meta or {}).get("game_version") or target_game_ver)
    local_meta_path = toolbox_root / "patches" / meta_ver / "patch_meta.json"
    if remote_patch_meta and local_meta_path.is_file():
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

    # 若从更早版本刚升级上来尚未拉齐内置过滤器与音效资产，主动标记为需补全同步
    if not code_update_available:
        filter_dir_local = toolbox_root / "assets" / "filter"
        sfx_dir_local = filter_dir_local / "mix_sfx"
        filter_assets_ready = (
            (filter_dir_local / "filter_config.json").is_file()
            and (filter_dir_local / "sound_manifest.json").is_file()
            and sfx_dir_local.is_dir()
            and any(sfx_dir_local.glob("*.mp3"))
        )
        if not filter_assets_ready and (toolbox_root / "core" / "filter_engine.py").is_file():
            code_update_available = True
            code_update_reason = "本地缺少内置过滤器配置或语音音效资产，需补全同步"

    # 5. 检查大体积底板 .bin 是否需要从 Release 同步
    local_bins_status = _inspect_local_patch_bins(toolbox_root, remote_patch_meta)
    release_has_bins = bool(
        release_info
        and "_.index.bin" in release_info.get("assets", {})
        and "Tiny.V0.1.bundle.bin" in release_info.get("assets", {})
    )
    patch_bins_update_available = bool(local_bins_status.get("needs_download") and release_has_bins)

    archive_url = f"{settings['web_base']}/{repo}/archive/refs/heads/{urllib.parse.quote(branch)}.zip"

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
        "code_update_available": code_update_available,
        "code_update_reason": code_update_reason,
        "local_patch_bins": local_bins_status,
        "release_has_patch_bins": release_has_bins,
        "patch_bins_update_available": patch_bins_update_available,
        "api_warnings": api_warnings,
    }


# =============================================================================
# 4. 事务性源码与规则库自更新 + 快照回滚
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


def _strip_single_root_prefix(member_paths: list[str]) -> str:
    """识别 GitHub zipball 顶层单一目录前缀（如 POE2-ToolBox-main/）。"""
    roots = {p.split("/", 1)[0] for p in member_paths if "/" in p}
    if len(roots) == 1:
        root = next(iter(roots))
        # 确保没有文件位于该顶层目录外
        if all(p == root or p.startswith(root + "/") for p in member_paths):
            return root + "/"
    return ""


def _stage_and_validate_code_zip(zip_path: Path, staging_dir: Path) -> dict[str, Path]:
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

        for info, safe_name in validated_names:
            rel = safe_name[len(prefix):] if prefix and safe_name.startswith(prefix) else safe_name
            allowed_rel = normalize_allowed_update_path(rel)
            if not allowed_rel:
                continue
            data = zf.read(info)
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


def get_self_update_rollback_info(backup_root: Path = config.BACKUPS_DIR) -> dict[str, Any] | None:
    rb_dir = Path(backup_root) / SELF_UPDATE_BACKUP_DIRNAME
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
    backup_root: Path = config.BACKUPS_DIR,
) -> dict[str, Any]:
    """将工具箱源码与规则库一键回滚到上一次自更新前的完整快照。"""
    toolbox_root = Path(toolbox_root).resolve()
    rb_dir = Path(backup_root).resolve() / SELF_UPDATE_BACKUP_DIRNAME
    meta_path = rb_dir / SELF_UPDATE_ROLLBACK_META
    if not meta_path.is_file():
        raise FileNotFoundError("未找到工具箱自更新回滚快照（尚未执行过自更新）。")

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    overwritten: dict[str, dict[str, Any]] = meta.get("overwritten_files") or {}
    added: list[str] = list(meta.get("added_files") or [])

    # 先校验全部备份源 SHA256
    for rel, finfo in overwritten.items():
        if not normalize_allowed_update_path(rel):
            raise UpdateValidationError(f"回滚清单包含非白名单路径：{rel}")
        src = rb_dir / "files" / rel.replace("/", os.sep)
        if not src.is_file():
            raise FileNotFoundError(f"回滚备份文件缺失：{src}")
        if bundles.sha256_file(src) != finfo["sha256"]:
            raise UpdateValidationError(f"回滚备份文件 SHA256 异常：{rel}")

    restored_files: list[str] = []
    for rel in sorted(overwritten.keys()):
        src = rb_dir / "files" / rel.replace("/", os.sep)
        dst = toolbox_root / rel.replace("/", os.sep)
        _atomic_copy_file(src, dst)
        restored_files.append(rel)

    removed_files: list[str] = []
    for rel in added:
        if not normalize_allowed_update_path(rel):
            continue
        fp = toolbox_root / rel.replace("/", os.sep)
        if fp.is_file():
            fp.unlink()
            removed_files.append(rel)

    return {
        "status": "rolled_back",
        "from_version": meta.get("to_version"),
        "restored_version": meta.get("from_version"),
        "restored_files": restored_files,
        "removed_files": removed_files,
    }


def apply_code_and_rules_update(
    check_result: dict[str, Any] | None = None,
    *,
    toolbox_root: Path = config.TOOLBOX_ROOT,
    config_path: Path = config.CONFIG_PATH,
    backup_root: Path = config.BACKUPS_DIR,
    cache_root: Path = config.CACHE_DIR,
    repo_override: str | None = None,
    branch_override: str | None = None,
    mirror_override: str | None = None,
    proxy_override: str | None = None,
    api_base: str | None = None,
    raw_base: str | None = None,
    web_base: str | None = None,
    progress_callback: Callable[[int, int | None, str], None] | None = None,
    force_write_failure_for_test: bool = False,
) -> dict[str, Any]:
    """
    从 GitHub 下载并事务性应用源码与规则库热更新：
    - 仅更新内容确实发生变化的白名单文件
    - 写前自动备份到 backups/_toolbox_self_update_prev/
    - 写入中途发生任何错误自动回滚
    """
    toolbox_root = Path(toolbox_root).resolve()
    backup_root = Path(backup_root).resolve()
    cache_root = Path(cache_root).resolve()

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
    archive_url = str(check_result["code_archive_url"])
    local_ver_before = load_local_version(toolbox_root)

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
            progress_callback=progress_callback,
        )
        staged = _stage_and_validate_code_zip(zip_path, staging_dir)

        # 计算精确文件差异（仅覆盖内容变化的文件，绝不无谓改写）
        # 安全守卫：若远程 patch_meta.json 对应的新底板 .bin SHA256 与本地已有 .bin 不一致，
        # 暂缓覆盖 patch_meta.json，直到用户同步对应 Release 的 .bin 文件，防止破坏现有 [2] 完整性校验！
        deferred_patch_metas: list[str] = []
        to_update: list[str] = []
        to_add: list[str] = []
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
                        (old_files.get(fn) or {}).get("sha256") != (new_files.get(fn) or {}).get("sha256")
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
            elif bundles.sha256_file(dst_path) != bundles.sha256_file(src_path):
                to_update.append(rel)
            else:
                unchanged.append(rel)

        if not to_update and not to_add:
            # 仍然记录最新 commit_sha，避免重复提示
            state = load_updater_state(cache_root)
            state.update({
                "last_checked_at": datetime.now().isoformat(timespec="seconds"),
                "applied_commit_sha": (check_result.get("branch_commit") or {}).get("sha") or state.get("applied_commit_sha", ""),
                "applied_version": local_ver_before.get("toolbox_version"),
                "repo": settings["repo"],
                "branch": settings["branch"],
            })
            save_updater_state(state, cache_root)
            return {
                "status": "already_up_to_date",
                "download": dl_info,
                "updated_files": [],
                "added_files": [],
                "deferred_patch_metas": deferred_patch_metas,
                "unchanged_count": len(unchanged),
                "bat_changed": False,
                "restart_recommended": False,
            }

        # 构造写前回滚快照（原子替换旧的 _toolbox_self_update_prev）
        backup_root.mkdir(parents=True, exist_ok=True)
        rb_dir = backup_root / SELF_UPDATE_BACKUP_DIRNAME
        rb_staging = backup_root / f".staging_{SELF_UPDATE_BACKUP_DIRNAME}_{os.getpid()}"
        if rb_staging.exists():
            shutil.rmtree(rb_staging, ignore_errors=True)
        rb_staging.mkdir(parents=True, exist_ok=True)

        overwritten_meta: dict[str, dict[str, Any]] = {}
        try:
            for rel in to_update:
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
            if rb_dir.exists():
                shutil.rmtree(rb_dir)
            rb_staging.rename(rb_dir)
        except Exception:
            shutil.rmtree(rb_staging, ignore_errors=True)
            raise

        # 事务应用更新：任何异常立即自动回滚！
        try:
            for rel in to_update + to_add:
                _atomic_copy_file(staged[rel], toolbox_root / rel.replace("/", os.sep))
            if force_write_failure_for_test:
                raise RuntimeError("模拟自更新中途写入故障（验证自动回滚）")
        except Exception as exc:
            rollback_last_self_update(toolbox_root=toolbox_root, backup_root=backup_root)
            raise UpdateError(f"工具箱自更新应用失败（已自动回滚到更新前快照）：{exc}") from exc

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
        })
        save_updater_state(state, cache_root)

        bat_changed = any(r.lower() == "poe2补丁工具箱.bat" for r in to_update + to_add)
        py_changed = any(r.lower().endswith(".py") for r in to_update + to_add)

        return {
            "status": "updated",
            "download": dl_info,
            "from_version": local_ver_before.get("toolbox_version"),
            "to_version": local_ver_after.get("toolbox_version"),
            "updated_files": to_update,
            "added_files": to_add,
            "deferred_patch_metas": deferred_patch_metas,
            "unchanged_count": len(unchanged),
            "rollback_dir": str(rb_dir),
            "bat_changed": bat_changed,
            "restart_recommended": py_changed or bat_changed,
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
    release = check_result.get("release")
    remote_meta = check_result.get("remote_patch_meta")
    if not release or not remote_meta:
        raise UpdateError("当前 GitHub Release 未提供底板 .bin 附件或缺少 patch_meta.json。")

    assets = release.get("assets") or {}
    game_ver = str(remote_meta.get("game_version") or "1.0.0c").strip()
    if not re.fullmatch(r"[A-Za-z0-9._-]+", game_ver):
        raise UpdateValidationError(f"无效的 game_version：{game_ver!r}")

    files_spec = remote_meta.get("files") or {}
    target_dir = toolbox_root / "patches" / game_ver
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

        # 全部校验通过后再原子替换目标文件 + 更新 patch_meta.json
        for fname, sp in staged_paths.items():
            os.replace(sp, target_dir / fname)
        config.atomic_write_json(target_dir / "patch_meta.json", remote_meta)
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
    game_version: str = "1.0.0c",
) -> dict[str, Any]:
    """
    为作者准备可直接拖入 GitHub Release 的 3 个标准附件（patch_meta.json + _.index.bin + Tiny.V0.1.bundle.bin）
    及 SHA256SUMS.txt，导出前强制核验全部 SHA256。
    """
    toolbox_root = Path(toolbox_root).resolve()
    patch_dir = toolbox_root / "patches" / game_version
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

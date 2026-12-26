"""
POE2 每日动态物价过滤器 — 端到端同步、SHA256 语音保护、旧 NeverSink 迁移清理与每日变动日报引擎。

管理文件边界（严格隔离，绝不误伤用户自建过滤器与自改语音）：
  - 过滤器：<文档>\\My Games\\Path of Exile 2\\POE2_1_剧情开荒.filter ~ POE2_5_终局打宝.filter
  - 语音目录：<文档>\\My Games\\Path of Exile 2\\小结巴音效\\*.mp3（65 条纯正小结巴 + S 级高燃音乐，SHA256 保护用户自改）
  - 首次迁移安全清理：仅清理此前工具箱生成且首部包含 `# [POE2-ToolBox] NeverSink` 的旧 NeverSink小结巴_3..6_*.filter
  - 报告文件：<reports_dir>\\market_filter_report.md
  - 安装状态：<cache_root>\\market_filter_install_state.json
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
from typing import Any, Callable

from . import (
    config,
    market_filter_builder as mfb,
    market_filter_data as mfd,
    market_filter_validator as mfv,
)

INSTALL_STATE_FILENAME = "market_filter_install_state.json"
REPORT_FILENAME = "market_filter_report.md"

# 仅当文件头部包含旧 NeverSink 工具箱托管标记时才执行自动迁移清理
_LEGACY_NS_FILTER_FILES: tuple[str, ...] = mfb.LEGACY_NS_FILTER_FILENAMES
_LEGACY_NS_HEADER_MARKER = mfb.LEGACY_NS_HEADER_MARKER
_LEGACY_NS_STATE_FILENAME = "ns_filter_install_state.json"

_DIFF_RANK_MAP: dict[str, int] = {
    "HIDE": -1,
    "E": 0,
    "D": 1,
    "C": 2,
    "B": 3,
    "A": 4,
    "multi_special_mid": 4,
    "multi_special_high": 5,
    "S": 5,
    "S+": 6,
    "pure_E": 0,
    "pure_D": 1,
    "pure_C": 2,
    "pure_B": 3,
    "pure_A": 4,
    "pure_S": 5,
    "pure_S+": 6,
}


def _file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def get_managed_filter_filenames(assets_dir: Path = config.ASSETS_FILTER_DIR) -> list[str]:
    cfg = mfd.load_market_filter_config(assets_dir)
    return [str(t["filename"]) for t in cfg.get("tiers", [])]


class _GUID(ctypes.Structure):
    _fields_ = [
        ("Data1", ctypes.c_uint32),
        ("Data2", ctypes.c_uint16),
        ("Data3", ctypes.c_uint16),
        ("Data4", ctypes.c_ubyte * 8),
    ]


_FOLDERID_DOCUMENTS = _GUID(
    0xFDD39AD0,
    0x238F,
    0x46AF,
    (ctypes.c_ubyte * 8)(0xAD, 0xB4, 0x6C, 0x85, 0x48, 0x03, 0x69, 0xC7),
)


def resolve_filter_dir(
    *,
    config_path: Path = config.CONFIG_PATH,
    override: Path | str | None = None,
) -> Path:
    """独立解析 POE2 文档目录（兼容 OneDrive / 自定义盘符，不依赖旧 filter_engine.py）。"""
    def _clean(raw: Path | str | None) -> str:
        if raw is None:
            return ""
        s = str(raw).strip()
        if len(s) >= 2 and ((s[0] == '"' and s[-1] == '"') or (s[0] == "'" and s[-1] == "'")):
            s = s[1:-1].strip()
        return s

    ov = _clean(override)
    if ov:
        return Path(ov).expanduser().resolve()
    try:
        saved = _clean(config.load_config(config_path).get("filter_dir"))
        if saved:
            return Path(saved).expanduser().resolve()
    except Exception:
        pass

    docs = Path.home() / "Documents"
    if os.name == "nt":
        try:
            shell32 = ctypes.windll.shell32
            ole32 = ctypes.windll.ole32
            shell32.SHGetKnownFolderPath.argtypes = [
                ctypes.POINTER(_GUID), ctypes.c_uint32, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)
            ]
            shell32.SHGetKnownFolderPath.restype = ctypes.c_long
            ole32.CoTaskMemFree.argtypes = [ctypes.c_void_p]
            ole32.CoTaskMemFree.restype = None
            p_path = ctypes.c_void_p()
            hr = shell32.SHGetKnownFolderPath(ctypes.byref(_FOLDERID_DOCUMENTS), 0, None, ctypes.byref(p_path))
            try:
                if hr == 0 and p_path.value:
                    val = ctypes.wstring_at(p_path.value).strip()
                    if val:
                        docs = Path(val)
            finally:
                if p_path.value:
                    ole32.CoTaskMemFree(p_path)
        except Exception:
            onedrive_docs = Path.home() / "OneDrive" / "Documents"
            if (onedrive_docs / "My Games" / "Path of Exile 2").is_dir():
                docs = onedrive_docs
    return docs / "My Games" / "Path of Exile 2"


def inspect_assets(assets_dir: Path = config.ASSETS_FILTER_DIR) -> dict[str, Any]:
    assets_dir = Path(assets_dir)
    cfg_ok = (assets_dir / mfd.CONFIG_FILENAME).is_file()
    meta_ok = (
        (config.ASSETS_PRICE_DIR / "item_metadata_map.json").is_file()
        or (assets_dir / "item_metadata_map.json").is_file()
    )
    manifest_path = assets_dir / mfb.MANIFEST_FILENAME
    sfx_dir = assets_dir / mfb.SFX_FOLDER_NAME
    missing_sfx: list[str] = []
    manifest_ok = False
    sfx_count = 0

    if manifest_path.is_file():
        try:
            manifest = mfb.load_sfx_manifest(assets_dir)
            entries = manifest.get("entries") or {}
            manifest_ok = len(entries) > 0
            sfx_count = len(entries)
            for fname in sorted(entries):
                fp = sfx_dir / fname
                if not fp.is_file() or fp.stat().st_size == 0:
                    missing_sfx.append(fname)
        except Exception:
            manifest_ok = False

    return {
        "ok": cfg_ok and meta_ok and manifest_ok and not missing_sfx,
        "config_ok": cfg_ok,
        "meta_ok": meta_ok,
        "manifest_ok": manifest_ok,
        "sfx_count": sfx_count,
        "missing_sfx": missing_sfx,
    }


def _load_install_state(cache_root: Path) -> dict[str, Any]:
    sp = Path(cache_root) / INSTALL_STATE_FILENAME
    if not sp.is_file():
        return {}
    try:
        data = json.loads(sp.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _cleanup_legacy_neversink_filters(target_dir: Path) -> list[str]:
    """仅删除带工具箱托管标头的旧 NeverSink小结巴_3..6_*.filter，绝不误删用户自建过滤。"""
    removed: list[str] = []
    if not target_dir.is_dir():
        return removed
    for fname in _LEGACY_NS_FILTER_FILES:
        fp = target_dir / fname
        if not fp.is_file():
            continue
        try:
            head = fp.read_bytes()[:600].decode("utf-8", errors="ignore")
            if _LEGACY_NS_HEADER_MARKER in head:
                fp.unlink()
                removed.append(fname)
        except OSError:
            pass
    return removed


def _compute_tier_diff(
    prev_ledger: dict[str, str],
    curr_ledger: dict[str, str],
) -> dict[str, Any]:
    promoted: list[dict[str, Any]] = []
    demoted: list[dict[str, Any]] = []
    common = set(prev_ledger) & set(curr_ledger)
    for k in sorted(common):
        old_t = prev_ledger[k]
        new_t = curr_ledger[k]
        if old_t == new_t:
            continue
        old_r = _DIFF_RANK_MAP.get(old_t, 0)
        new_r = _DIFF_RANK_MAP.get(new_t, 0)
        entry = {"key": k, "old": old_t, "new": new_t, "delta": new_r - old_r}
        if new_r > old_r:
            promoted.append(entry)
        elif new_r < old_r:
            demoted.append(entry)
    promoted.sort(key=lambda x: (-x["delta"], -_DIFF_RANK_MAP.get(x["new"], 0), x["key"]))
    demoted.sort(key=lambda x: (x["delta"], _DIFF_RANK_MAP.get(x["new"], 0), x["key"]))
    return {
        "compared": len(common),
        "promoted_count": len(promoted),
        "demoted_count": len(demoted),
        "promoted_top": promoted[:15],
        "demoted_top": demoted[:15],
    }


def _fmt_price_d(price_ex: float, div_ex: float, chaos_ex: float) -> str:
    if div_ex > 0 and price_ex >= div_ex:
        return f"{price_ex / div_ex:.2f}D"
    if chaos_ex > 0 and price_ex >= chaos_ex:
        return f"{price_ex / chaos_ex:.1f}C"
    return f"{price_ex:.1f}E"


def _build_top_highlights(snapshot: dict[str, Any], plan: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    div_ex = float(snapshot.get("divine_exalted") or 250.0)
    chaos_ex = float(snapshot.get("chaos_exalted") or 12.0)

    top_norm = sorted(plan["normal_rules"], key=lambda x: (-float(x.get("price_exalted") or 0), x["base_type"]))[:12]
    top_exc = sorted(plan["exceptional_rules"], key=lambda x: (-float(x.get("price_exalted") or 0), x["base_type"]))[:12]
    top_uniq = sorted(snapshot.get("uniques") or [], key=lambda x: (-float(x.get("price_exalted") or 0), x["name"]))[:12]
    top_curr = sorted(
        (snapshot.get("currencies") or {}).values(),
        key=lambda x: (-float(x.get("price_exalted") or 0), x["en"]),
    )[:12]

    return {
        "normal_bases": [
            {
                "name": f"{x['base_type']} (ilvl>={x['min_ilvl']})",
                "tier": x["tier"],
                "price": _fmt_price_d(float(x.get("price_exalted") or 0), div_ex, chaos_ex),
                "listings": int(x.get("listings") or 0),
            }
            for x in top_norm
        ],
        "exceptional_bases": [
            {
                "name": (
                    f"{x['base_type']} ({x['sockets']}孔 ilvl>={x['min_ilvl']})"
                    if x.get("kind") == "sockets"
                    else f"{x['base_type']} ({x['min_quality']}Q+ ilvl>={x['min_ilvl']})"
                ),
                "tier": x["tier"],
                "price": _fmt_price_d(float(x.get("price_exalted") or 0), div_ex, chaos_ex),
                "listings": int(x.get("listings") or 0),
            }
            for x in top_exc
        ],
        "uniques": [
            {
                "name": f"{x['name']} ({x['base_type']})",
                "price": _fmt_price_d(float(x.get("price_exalted") or 0), div_ex, chaos_ex),
                "listings": int(x.get("listing_count") or 0),
            }
            for x in top_uniq
        ],
        "currencies": [
            {
                "name": x["en"],
                "price": _fmt_price_d(float(x.get("price_exalted") or 0), div_ex, chaos_ex),
            }
            for x in top_curr
        ],
    }


def _write_markdown_report(
    report_path: Path,
    *,
    snapshot: dict[str, Any],
    plan: dict[str, Any],
    diff: dict[str, Any],
    highlights: dict[str, list[dict[str, Any]]],
    deployed_filters: list[str],
    legacy_removed: list[str],
) -> None:
    div_ex = float(snapshot.get("divine_exalted") or 250.0)
    chaos_ex = float(snapshot.get("chaos_exalted") or 12.0)
    div_c = float(snapshot.get("divine_chaos") or (div_ex / max(chaos_ex, 0.1)))
    cutoffs = plan["cutoffs_ex"]
    ucls = plan["uniques"]

    lines: list[str] = [
        "# POE2 每日动态物价过滤器同步日报",
        "",
        f"- **同步时间**：{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}",
        f"- **当前赛季**：{snapshot.get('league')}",
        f"- **实时汇率**：`1D = {div_c:.1f}C = {div_ex:.1f}E`（`1C = {chaos_ex:.2f}E`）",
        f"- **行情来源**：通货/传奇 `{snapshot.get('sources', {}).get('currency_uniques')}` ｜ 市集底材 `{snapshot.get('sources', {}).get('bases')}`",
        f"- **数据规模**：通货/材料 `{len(snapshot.get('currencies') or {})}` ｜ 碑牌 `{len(snapshot.get('tablets') or {})}` ｜ 传奇 `{len(snapshot.get('uniques') or [])}` ｜ 普通底材条目 `{len(snapshot.get('normal_bases') or [])}` ｜ 卓越底材条目 `{len(snapshot.get('exceptional_bases') or [])}`",
        f"- **部署文件**：{', '.join(deployed_filters)}",
    ]
    if legacy_removed:
        lines.append(f"- **已自动清理旧 NeverSink 托管过滤**：{', '.join(legacy_removed)}")
    if snapshot.get("warnings"):
        lines.append(f"- **提醒**：{'；'.join(snapshot['warnings'])}")

    lines.extend([
        "",
        "## 1. 当日 6 阶价值分档门槛（神圣石比例锚定 + 混沌下限）",
        "",
        "| 档位 | Exalted 门槛 | 折合 D / C |",
        "|---|---:|---:|",
    ])
    for vt in ("S+", "S", "A", "B", "C", "D"):
        cx = float(cutoffs[vt])
        lines.append(f"| **{vt}** | {cx:.1f} E | {_fmt_price_d(cx, div_ex, chaos_ex)} |")

    lines.extend([
        "",
        f"## 2. 较上次同步档位变动（比对 {diff['compared']} 项：升档 {diff['promoted_count']} / 降档 {diff['demoted_count']}）",
        "",
    ])
    if diff["promoted_top"]:
        lines.append("### 升档 Top")
        for x in diff["promoted_top"]:
            lines.append(f"- `{x['key']}`：{x['old']} → **{x['new']}**")
        lines.append("")
    if diff["demoted_top"]:
        lines.append("### 降档 Top")
        for x in diff["demoted_top"]:
            lines.append(f"- `{x['key']}`：{x['old']} → **{x['new']}**")
        lines.append("")
    if not diff["promoted_top"] and not diff["demoted_top"]:
        lines.append("- 本次与上次同赛季记录一致或为首次生成，无跨档变动。")
        lines.append("")

    lines.extend([
        "## 3. 今日高价值市集普通白底 Top 12",
        "",
        "| 底材 (物等) | 分档 | p25 地板价 | 有效挂单 |",
        "|---|---|---:|---:|",
    ])
    for row in highlights["normal_bases"]:
        lines.append(f"| {row['name']} | {row['tier']} | {row['price']} | {row['listings']} |")

    lines.extend([
        "",
        "## 4. 今日高价值市集卓越底材 Top 12",
        "",
        "| 卓越底材 (孔/品质/物等) | 分档 | p25 地板价 | 有效挂单 |",
        "|---|---|---:|---:|",
    ])
    for row in highlights["exceptional_bases"]:
        lines.append(f"| {row['name']} | {row['tier']} | {row['price']} | {row['listings']} |")

    lines.extend([
        "",
        "## 5. 传奇纯度分流与机会石白底",
        "",
        f"- **纯 S+ 传奇底材 ({len(ucls['pure_tiers']['S+'])})**：{', '.join(ucls['pure_tiers']['S+']) or '无'}",
        f"- **纯 S 传奇底材 ({len(ucls['pure_tiers']['S'])})**：{', '.join(ucls['pure_tiers']['S']) or '无'}",
        f"- **抽奖多传奇·必显 ({len(ucls['multi_special_high'])})**：{', '.join(ucls['multi_special_high']) or '无'}",
        f"- **机会石白底 S+ ({len(ucls['chance_s_plus'])})**：{', '.join(ucls['chance_s_plus']) or '无'}",
        f"- **机会石白底 S ({len(ucls['chance_s'])})**：{', '.join(ucls['chance_s']) or '无'}",
        "",
    ])

    report_path.parent.mkdir(parents=True, exist_ok=True)
    config.atomic_write_text(report_path, "\n".join(lines), encoding="utf-8", newline="\n")


def sync_market_filters(
    *,
    filter_dir: Path | str | None = None,
    assets_dir: Path = config.ASSETS_FILTER_DIR,
    cache_root: Path = config.CACHE_DIR,
    reports_dir: Path | None = None,
    config_path: Path = config.CONFIG_PATH,
    expected_league: str | None = None,
    offline: bool = False,
    trade_fallback: bool = False,
    reuse_price_cache_max_age_s: int = 0,
    proxy: str | None = None,
    no_proxy: bool = False,
    progress_cb: Callable[[int, str], None] | None = None,
) -> dict[str, Any]:
    """
    端到端一键更新 POE2 每日动态物价 5 档过滤器（POE2_1_剧情开荒 ~ POE2_5_终局打宝）：
      1. 核验配置、65 条纯正小结巴音频清单与 1.0.1 底材词表；
      2. 秒级拉取 poe.ninja + poe2scout（通货/材料/碑牌/全传奇含 BaseType）+ poe2way（全白底/卓越底材）；
      3. 在暂存目录生成 5 档过滤器并运行全量静态语法/类名/底材/语音门禁/确定性模拟掉落校验；
      4. 0 错误后原子部署 5 档 .filter 与 小结巴音效/*.mp3（SHA256 保护用户自改音频），
         首次迁移安全清理工具箱旧托管的 NeverSink小结巴_3..6_*.filter；
      5. 输出升/降档变动摘要与本地完整 Markdown 日报。
    """
    assets_dir = Path(assets_dir)
    cache_root = Path(cache_root)
    cache_root.mkdir(parents=True, exist_ok=True)
    data_dir = Path(config_path).parent if config_path else config.DATA_DIR
    eff_reports_dir = Path(reports_dir) if reports_dir is not None else (data_dir / "reports")

    asset_st = inspect_assets(assets_dir)
    if not asset_st["ok"]:
        raise FileNotFoundError(
            f"工具箱过滤器内置资产不完整：config={asset_st['config_ok']}, "
            f"meta={asset_st['meta_ok']}, manifest={asset_st['manifest_ok']}, missing_sfx={asset_st['missing_sfx'][:5]}"
        )

    cfg = mfd.load_market_filter_config(assets_dir, data_dir=data_dir)
    manifest = mfb.load_sfx_manifest(assets_dir)
    valid_en, _ = mfd.load_valid_basetypes(assets_dir)
    sfx_src_dir = assets_dir / mfb.SFX_FOLDER_NAME
    entries: dict[str, Any] = manifest.get("entries") or {}
    retired_shas = {
        str(x).strip().lower()
        for x in (manifest.get("retired_official_sha256s") or [])
        if str(x).strip()
    }

    if progress_cb:
        progress_cb(5, "正在获取今日国际服全品类物价（通货/传奇/市集白底与卓越底材）…")

    snapshot = mfd.load_or_fetch_market_snapshot(
        cfg=cfg,
        assets_dir=assets_dir,
        cache_root=cache_root,
        config_path=config_path,
        expected_league=expected_league,
        offline=offline,
        trade_fallback=trade_fallback,
        reuse_price_cache_max_age_s=reuse_price_cache_max_age_s,
        proxy=proxy,
        no_proxy=no_proxy,
        progress_cb=progress_cb,
    )

    if progress_cb:
        progress_cb(65, "正在按神圣石比例生成 5 档动态物价过滤器并执行全量校验…")

    stage_dir = Path(tempfile.mkdtemp(prefix=".market_filter_stage_", dir=str(cache_root)))
    try:
        build_res = mfb.build_all_market_filters(
            snapshot,
            cfg=cfg,
            manifest=manifest,
            out_dir=stage_dir,
            valid_en=valid_en,
        )
        val_res = mfv.validate_all_market_filters(
            stage_dir,
            cfg=cfg,
            sfx_dir=sfx_src_dir,
            valid_en=valid_en,
            plan=build_res["plan"],
        )
        if not val_res["ok"]:
            preview = "; ".join(val_res["errors"][:5])
            raise RuntimeError(f"每日动态物价过滤器校验未通过（{len(val_res['errors'])} 项），已中止落盘：{preview}")

        target_dir = resolve_filter_dir(config_path=config_path, override=filter_dir)
        target_dir.mkdir(parents=True, exist_ok=True)
        sfx_dst_dir = target_dir / mfb.SFX_FOLDER_NAME
        sfx_dst_dir.mkdir(parents=True, exist_ok=True)

        if progress_cb:
            progress_cb(85, f"正在原子部署 5 档过滤器与 {len(entries)} 条小结巴语音到 {target_dir}…")

        prev_state = _load_install_state(cache_root)
        same_target = (
            bool(prev_state.get("target_dir"))
            and Path(str(prev_state["target_dir"])).resolve() == target_dir.resolve()
        )
        prev_sfx_hashes: dict[str, str] = dict(prev_state.get("managed_sfx_hashes") or {}) if same_target else {}
        # 兼容从旧 NeverSink 状态继承已记录的托管音效哈希，确保用户自改 MP3 持续受保护
        if not prev_sfx_hashes:
            old_ns_sp = Path(cache_root) / _LEGACY_NS_STATE_FILENAME
            old_ns_state: dict[str, Any] = {}
            if old_ns_sp.is_file():
                try:
                    raw_old = json.loads(old_ns_sp.read_text(encoding="utf-8"))
                    if isinstance(raw_old, dict):
                        old_ns_state = raw_old
                except Exception:
                    pass
            if (
                old_ns_state.get("target_dir")
                and Path(str(old_ns_state["target_dir"])).resolve() == target_dir.resolve()
            ):
                prev_sfx_hashes = dict(old_ns_state.get("managed_sfx_hashes") or {})

        # 1. 部署 65 条纯正小结巴音频（SHA256 保护用户自定义替换）
        sfx_copied = 0
        sfx_skipped_same = 0
        sfx_preserved_custom: list[str] = []
        sfx_retired_removed = 0
        new_sfx_hashes: dict[str, str] = {}

        for fname in sorted(entries):
            src_mp3 = sfx_src_dir / fname
            dst_mp3 = sfx_dst_dir / fname
            official_sha = str((entries[fname] or {}).get("sha256") or "").lower() or _file_sha256(src_mp3).lower()
            prev_managed_sha = str(prev_sfx_hashes.get(fname) or "").lower()

            if not dst_mp3.is_file():
                config.atomic_copy_file(src_mp3, dst_mp3)
                sfx_copied += 1
                new_sfx_hashes[fname] = official_sha
                continue

            actual_sha = _file_sha256(dst_mp3).lower()
            if actual_sha == official_sha:
                sfx_skipped_same += 1
                new_sfx_hashes[fname] = official_sha
            elif (prev_managed_sha and actual_sha == prev_managed_sha) or (actual_sha in retired_shas):
                config.atomic_copy_file(src_mp3, dst_mp3)
                sfx_copied += 1
                new_sfx_hashes[fname] = official_sha
            else:
                sfx_preserved_custom.append(fname)
                new_sfx_hashes[fname] = prev_managed_sha or official_sha

        for fp in list(sfx_dst_dir.glob("*.mp3")):
            if fp.name in entries:
                continue
            try:
                actual_sha = _file_sha256(fp).lower()
                prev_sha = str(prev_sfx_hashes.get(fp.name) or "").lower()
                if actual_sha in retired_shas or (prev_sha and actual_sha == prev_sha):
                    fp.unlink()
                    sfx_retired_removed += 1
            except OSError:
                pass

        # 2. 原子部署 5 档 POE2_1..5_*.filter
        deployed_filters: list[str] = []
        filter_hashes: dict[str, str] = {}
        for finfo in build_res["files"]:
            fname = finfo["filename"]
            src_f = stage_dir / fname
            dst_f = target_dir / fname
            config.atomic_copy_file(src_f, dst_f)
            deployed_filters.append(fname)
            filter_hashes[fname] = _file_sha256(dst_f)

        # 3. 安全迁移清理旧托管 NeverSink小结巴_3..6_*.filter（仅删带工具箱标头的文件）
        legacy_removed = _cleanup_legacy_neversink_filters(target_dir)

        # 4. 计算同赛季升/降档变动 + 写本地完整日报
        prev_ledger = (
            dict(prev_state.get("ledger") or {})
            if str(prev_state.get("league") or "").casefold() == str(snapshot.get("league") or "").casefold()
            else {}
        )
        curr_ledger = build_res["plan"]["ledger"]
        diff = _compute_tier_diff(prev_ledger, curr_ledger)
        highlights = _build_top_highlights(snapshot, build_res["plan"])
        report_path = eff_reports_dir / REPORT_FILENAME
        _write_markdown_report(
            report_path,
            snapshot=snapshot,
            plan=build_res["plan"],
            diff=diff,
            highlights=highlights,
            deployed_filters=deployed_filters,
            legacy_removed=legacy_removed,
        )

        # 5. 保存安装与分档状态
        new_state = {
            "schema_version": 1,
            "installed_at": datetime.now().isoformat(timespec="seconds"),
            "target_dir": str(target_dir),
            "sfx_folder": mfb.SFX_FOLDER_NAME,
            "league": snapshot.get("league"),
            "fetch_mode": snapshot.get("fetch_mode"),
            "sources": snapshot.get("sources"),
            "divine_exalted": snapshot.get("divine_exalted"),
            "chaos_exalted": snapshot.get("chaos_exalted"),
            "divine_chaos": snapshot.get("divine_chaos"),
            "managed_filter_hashes": filter_hashes,
            "managed_sfx_hashes": new_sfx_hashes,
            "ledger": curr_ledger,
        }
        config.atomic_write_json(cache_root / INSTALL_STATE_FILENAME, new_state)

        if progress_cb:
            progress_cb(100, f"每日动态物价 5 档过滤器（POE2_1..5）部署完成")

        return {
            "ok": True,
            "target_dir": str(target_dir),
            "sfx_dir": str(sfx_dst_dir),
            "report_path": str(report_path),
            "league": snapshot.get("league"),
            "fetch_mode": snapshot.get("fetch_mode"),
            "sources": snapshot.get("sources"),
            "warnings": snapshot.get("warnings") or [],
            "online_error": snapshot.get("online_error"),
            "divine_exalted": snapshot.get("divine_exalted"),
            "chaos_exalted": snapshot.get("chaos_exalted"),
            "divine_chaos": snapshot.get("divine_chaos"),
            "counts": {
                "currencies": len(snapshot.get("currencies") or {}),
                "tablets": len(snapshot.get("tablets") or {}),
                "uniques": len(snapshot.get("uniques") or []),
                "normal_bases": len(snapshot.get("normal_bases") or []),
                "exceptional_bases": len(snapshot.get("exceptional_bases") or []),
                "normal_rules": len(build_res["plan"]["normal_rules"]),
                "exceptional_rules": len(build_res["plan"]["exceptional_rules"]),
            },
            "deployed_filters": deployed_filters,
            "legacy_removed": legacy_removed,
            "sfx_total": len(entries),
            "sfx_copied": sfx_copied,
            "sfx_skipped_same": sfx_skipped_same,
            "sfx_retired_removed": sfx_retired_removed,
            "sfx_preserved_custom": sfx_preserved_custom,
            "unique_sounds_referenced": len(build_res["unique_sounds_referenced"]),
            "diff": diff,
            "highlights": highlights,
            "files": build_res["files"],
        }
    finally:
        shutil.rmtree(stage_dir, ignore_errors=True)

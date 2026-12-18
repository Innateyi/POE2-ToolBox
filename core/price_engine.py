"""
POE2 国际服实时通货物价 + 岛屿传言引擎：
- 仅修改 data/balance/traditional chinese/baseitemtypes.datc64 与 endgamemaps.datc64（严格白名单）
- 格式统一为 `物品名 [价格]`（保留原版 5 档动态彩色），暗金（Words）与碑牌保持关闭不动以兼容查价器
- 不可交易任务物品（QuestItems/Quest）跳过标价；异界图鉴快捷揭示物品（裂隙石/谒王之约/日志）使用无色纯文本 `[价格]`，避免红色需求链接外露 `<prophecy>{...}` 等标签源码
- 保留原名尾部换行符与精华阶位标签 `[L1]`~`[L4]`，自动兼容并迁移旧 `=价格` 格式
- 优先 poe.ninja，缺失补 poe2scout；全部离线时检查同赛季已验证缓存并请用户确认（严禁跨赛季套用）
- 支持「仅清除物价与岛屿传言层」（保留汉化与更纱黑体，命中同结构洁净基线时 100% 字节级无损还原）
"""
from __future__ import annotations

from datetime import datetime
import csv
from decimal import Decimal, InvalidOperation
from fractions import Fraction
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any, Callable, Iterable

from . import bundles, config, datc64, safety

# 确保可导入内置精简版 POE2 国际服物价脚本
if str(config.PRICE_VENDOR_DIR) not in sys.path:
    sys.path.insert(0, str(config.PRICE_VENDOR_DIR))

import poe2_island_rumour_patch as island_mod  # noqa: E402
import poe2_name_price_patch as price_patch_mod  # noqa: E402
import poe2_price_labels as price_labels_mod  # noqa: E402
import poe2_tablet_refs as tablet_refs_mod  # noqa: E402

BUNDLE_EN_BASEITEMS = "data/balance/baseitemtypes.datc64"
BUNDLE_TC_BASEITEMS = "data/balance/traditional chinese/baseitemtypes.datc64"
BUNDLE_TC_ENDGAMEMAPS = "data/balance/traditional chinese/endgamemaps.datc64"

_PRICE_CORE_RE = price_labels_mod.PRICE_TEXT_RE
_STYLED_PRICE_RE = price_labels_mod.STYLED_PRICE_TEXT_RE
# 同步识别旧 `=价格` 与新 ` [价格]`（含多层颜色标签），绝不误判精华 `[L1]`~`[L4]`
_DETECT_PATCHED_NAME_RE = re.compile(
    rf"(?:={_STYLED_PRICE_RE}|\[{_STYLED_PRICE_RE}\]|\A{_STYLED_PRICE_RE})\Z"
)
_DETECT_SHORT_CORE_RE = re.compile(rf"{_PRICE_CORE_RE}\Z")


# =============================================================================
# 1. 物价标记与岛屿传言状态检测（同步识别 `=价格` 与 `[价格]`）
# =============================================================================
def inspect_baseitems_price_state(data: bytes) -> dict[str, Any]:
    """检测 BaseItemTypes.datc64 是否包含物价标记，返回数量与样本（绝不误判 [L1]~[L4]）。"""
    cleaned_tablet = tablet_refs_mod.clean_tablet_layer(data)
    tablet_modified = cleaned_tablet != data
    entries = price_patch_mod.scan_base_item_names(data)
    patched_samples: list[dict[str, str]] = []
    bracket_count = 0
    legacy_equals_count = 0

    for entry in entries:
        trimmed = entry.name.rstrip()
        if not trimmed:
            continue
        matched_kind = None
        if re.search(rf"\[{_STYLED_PRICE_RE}\]\Z", trimmed):
            bracket_count += 1
            matched_kind = "bracket"
        elif re.search(rf"={_STYLED_PRICE_RE}\Z", trimmed):
            legacy_equals_count += 1
            matched_kind = "legacy"
        if matched_kind and len(patched_samples) < 8:
            patched_samples.append({
                "metadata_path": entry.metadata_path,
                "name": entry.name,
            })

    total_patched = bracket_count + legacy_equals_count
    sig = price_patch_mod.build_structure_signature(data)
    return {
        "patched": total_patched > 0 or tablet_modified,
        "patched_count": total_patched,
        "bracket_format_count": bracket_count,
        "legacy_equals_count": legacy_equals_count,
        "tablet_layer_present": tablet_modified,
        "total_items": len(entries),
        "samples": patched_samples,
        "signature": sig,
    }


def baseitems_look_price_patched(data: bytes) -> bool:
    return bool(inspect_baseitems_price_state(data)["patched"])


def inspect_endgamemaps_rumour_state(data: bytes) -> dict[str, Any]:
    """只读检测 EndgameMaps.datc64 的结构兼容性与岛屿传言状态。"""
    try:
        layout, entries = island_mod.scan_rumours(data)
    except Exception as exc:
        return {
            "compatible": False,
            "patched": False,
            "patched_count": 0,
            "readable_rumours": 0,
            "reason": str(exc),
        }
    patched_cnt = sum(1 for e in entries if island_mod.has_known_hint(e.text))
    lang_key = island_mod.resolve_rumour_language_key(BUNDLE_TC_ENDGAMEMAPS, entries)
    return {
        "compatible": True,
        "language": lang_key,
        "row_count": layout.row_count,
        "row_size": layout.row_size,
        "readable_rumours": len(entries),
        "patched": patched_cnt > 0,
        "patched_count": patched_cnt,
    }


# =============================================================================
# 2. 洁净无物价基线缓存（支撑「仅清除物价层」100% 字节级 SHA256 无损还原）
# =============================================================================
def _clean_baseline_dir(buildid_key: str, cache_root: Path = config.CACHE_DIR) -> Path:
    return Path(cache_root) / "clean_price_baseline" / buildid_key


def maybe_save_clean_price_baseline(
    buildid_key: str,
    tc_baseitems_bytes: bytes | None,
    tc_endgamemaps_bytes: bytes | None,
    *,
    cache_root: Path = config.CACHE_DIR,
) -> None:
    """若当前提取的 BaseItemTypes / EndgameMaps 尚未含物价或传言标记，原子缓存其洁净字节。"""
    bdir = _clean_baseline_dir(buildid_key, cache_root)
    bdir.mkdir(parents=True, exist_ok=True)
    if tc_baseitems_bytes is not None and not baseitems_look_price_patched(tc_baseitems_bytes):
        config.atomic_write_bytes(bdir / "baseitemtypes.clean.datc64", tc_baseitems_bytes)
    if tc_endgamemaps_bytes is not None:
        st = inspect_endgamemaps_rumour_state(tc_endgamemaps_bytes)
        if st.get("compatible") and not st.get("patched"):
            config.atomic_write_bytes(bdir / "endgamemaps.clean.datc64", tc_endgamemaps_bytes)


def _endgamemaps_non_rumour_fixed_sha256(data: bytes, layout: Any, rumour_entries: list[Any]) -> str:
    """对 EndgameMaps 固定表体（屏蔽 20 个传言指针 8 字节）与所有非传言字符串列计算结构哈希，防止误回退新版汉化。"""
    buf = bytearray(data[: layout.string_base])
    for entry in rumour_entries:
        p = entry.pointer_pos
        if 4 <= p and p + 8 <= len(buf):
            buf[p : p + 8] = b"\x00" * 8
    h = hashlib.sha256(buf)
    # 同时把除传言列外的可读字符串内容纳入指纹，确保同 buildid 下补译地图名不会被旧基线覆盖回退
    rc, rl, sep = datc64.parse_datc64(data)
    rumour_offset = island_mod.RUMOUR_TEXT_OFFSET
    for col in (0, 32, 164, 172, 180):
        if col == rumour_offset or col + 8 > rl:
            continue
        for r in range(rc):
            off = int.from_bytes(data[4 + r * rl + col : 4 + r * rl + col + 8], "little")
            val = datc64.read_u16_str(data, sep, off)
            if val is not None:
                h.update(f"{r}:{col}:{val}\n".encode("utf-8"))
    return h.hexdigest()


def _same_endgamemaps_clean_baseline(saved: bytes, stripped: bytes) -> bool:
    try:
        l1, e1 = island_mod.scan_rumours(saved)
        l2, e2 = island_mod.scan_rumours(stripped)
        if (l1.row_count, l1.row_size) != (l2.row_count, l2.row_size):
            return False
        if len(e1) != len(e2):
            return False
        if not all(a.row_index == b.row_index and a.text == b.text for a, b in zip(e1, e2)):
            return False
        return _endgamemaps_non_rumour_fixed_sha256(saved, l1, e1) == _endgamemaps_non_rumour_fixed_sha256(stripped, l2, e2)
    except Exception:
        return False


# =============================================================================
# 2.5 实时物价异常值护栏（同系阶位单调性校验，根治低量刷单导致的次级精华=1D 污染）
# =============================================================================
_PRICE_VAL_RE = re.compile(r"^\s*([0-9]+(?:\.[0-9]+)?)\s*([CDE])\s*$", re.IGNORECASE)
_TIERED_ITEM_RE = re.compile(
    r"^(Lesser|Greater|Perfect)\s+(Essence of .+|.+ Rune|Jeweller's Orb|Orb of .+|Regal Orb|Exalted Orb|Chaos Orb)$"
)
_LOW_SHARD_CAP_NAMES: frozenset[str] = frozenset({
    "Scroll of Wisdom",
    "Scroll Fragment",
    "Transmutation Shard",
    "Alteration Shard",
    "Alchemy Shard",
    "Regal Shard",
    "Chance Shard",
    "Artificer's Shard",
})


def _normalize_rate_str(raw: Any) -> str:
    """将可能来自 Fraction 的 'a/b' 汇率字符串规范化为十进制字符串，避免 Decimal() 抛 InvalidOperation。"""
    s = str(raw or "").strip()
    if not s:
        return ""
    if "/" in s:
        try:
            frac = Fraction(s)
            val = Decimal(frac.numerator) / Decimal(frac.denominator)
            return f"{val:.6f}".rstrip("0").rstrip(".")
        except Exception:
            return ""
    try:
        val = Decimal(s)
        return str(val) if val.is_finite() and val > 0 else ""
    except InvalidOperation:
        return ""


def _price_str_to_exalted(price_str: str, div_ex: float, chaos_ex: float) -> float | None:
    m = _PRICE_VAL_RE.match(price_str or "")
    if not m:
        return None
    val = float(m.group(1))
    unit = m.group(2).upper()
    if unit == "D":
        return val * div_ex
    if unit == "C":
        return val * chaos_ex
    return val


def sanitize_prices_csv_anomalies(
    prices_csv_path: Path,
    *,
    divine_exalted: str = "",
    chaos_exalted: str = "",
    item_metadata_map_path: Path | None = None,
) -> list[dict[str, Any]]:
    """
    对拉取到的 prices.csv 执行极端异常值护栏清洗（原地原子写回）：
      1. 同系阶位单调性：若 Lesser <精华/符文/通货> 报价 >= 0.5D 且 >= 同系更高阶（Normal/Greater/Perfect）价格的 5 倍，
         判定为低成交量异常刷单，自动降级替换为同系更高阶的最低合法价格（防止次级心灵精华=1D 污染标价与过滤器）。
      2. 常见基础碎片/卷轴防操纵上限（> 0.5D 一律剔除异常报价）。
    返回被清洗的异常条目清单。
    """
    meta_path = item_metadata_map_path or (config.ASSETS_FILTER_DIR / "item_metadata_map.json")
    en_by_mp: dict[str, str] = {}
    if meta_path.is_file():
        try:
            en_by_mp = json.loads(meta_path.read_text(encoding="utf-8")).get("en_by_metadata") or {}
        except Exception:
            en_by_mp = {}
    if not en_by_mp:
        return []

    try:
        div_ex = float(_normalize_rate_str(divine_exalted) or "250")
    except ValueError:
        div_ex = 250.0
    try:
        chaos_ex = float(_normalize_rate_str(chaos_exalted) or "12")
    except ValueError:
        chaos_ex = 12.0
    if div_ex <= 0:
        div_ex = 250.0
    if chaos_ex <= 0:
        chaos_ex = 12.0

    with Path(prices_csv_path).open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = list(reader.fieldnames or ["metadata_path", "name", "price", "new_name"])
        rows = list(reader)

    if not rows:
        return []

    # 收集同系各阶位报价（tier: 0=Lesser, 1=Base/Normal, 2=Greater, 3=Perfect）
    tier_rank = {"Lesser": 0, "Base": 1, "Greater": 2, "Perfect": 3}
    family_prices: dict[str, dict[int, tuple[float, str]]] = {}
    row_info: list[tuple[int, str, float | None]] = []

    for idx, r in enumerate(rows):
        mp = (r.get("metadata_path") or "").strip()
        en = en_by_mp.get(mp, "")
        pr_str = (r.get("price") or "").strip()
        ex_val = _price_str_to_exalted(pr_str, div_ex, chaos_ex)
        row_info.append((idx, en, ex_val))
        if not en or ex_val is None or ex_val <= 0:
            continue
        m = _TIERED_ITEM_RE.match(en)
        if m:
            t_lbl, fam = m.group(1), m.group(2)
            rk = tier_rank[t_lbl]
            prev = family_prices.setdefault(fam, {}).get(rk)
            if prev is None or ex_val < prev[0]:
                family_prices[fam][rk] = (ex_val, pr_str)
        elif en.startswith("Essence of ") or en.endswith(" Rune"):
            prev = family_prices.setdefault(en, {}).get(1)
            if prev is None or ex_val < prev[0]:
                family_prices[en][1] = (ex_val, pr_str)

    anomalies: list[dict[str, Any]] = []
    filtered_rows: list[dict[str, str]] = []
    for idx, en, ex_val in row_info:
        r = dict(rows[idx])
        pr_str = (r.get("price") or "").strip()
        if en in _LOW_SHARD_CAP_NAMES and ex_val is not None and ex_val >= 0.5 * div_ex:
            anomalies.append({"en": en, "old_price": pr_str, "action": "dropped_low_shard_spike"})
            continue

        m = _TIERED_ITEM_RE.match(en) if en else None
        if m and ex_val is not None and ex_val >= 0.5 * div_ex:
            t_lbl, fam = m.group(1), m.group(2)
            rk = tier_rank[t_lbl]
            if rk < 3:
                higher_entries = [
                    (hrk, hex_v, hstr)
                    for hrk, (hex_v, hstr) in family_prices.get(fam, {}).items()
                    if hrk > rk and hex_v > 0
                ]
                if higher_entries:
                    # 取同系更高阶中最低合法价作参照：低阶不应达到高阶 5 倍且超过 0.5D
                    higher_entries.sort(key=lambda x: x[1])
                    ref_rk, ref_ex, ref_str = higher_entries[0]
                    if ex_val >= ref_ex * 5.0 and ref_ex < 0.25 * div_ex:
                        anomalies.append({
                            "en": en,
                            "old_price": pr_str,
                            "new_price": ref_str,
                            "reason": f"同系高阶({fam} tier={ref_rk})仅 {ref_str}，拦截低阶异常暴涨",
                        })
                        r["price"] = ref_str
        filtered_rows.append(r)

    if anomalies:
        out_lines = []
        import io
        buf = io.StringIO()
        writer = csv.DictWriter(buf, fieldnames=fieldnames, lineterminator="\n")
        writer.writeheader()
        writer.writerows(filtered_rows)
        config.atomic_write_text(Path(prices_csv_path), buf.getvalue(), encoding="utf-8", newline="\n")
    return anomalies


# =============================================================================
# 3. 赛季物价缓存管理（严格同赛季隔离，绝不跨赛季套用）
# =============================================================================
def _sanitize_league_key(league: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", (league or "").strip())
    return cleaned.strip("_").lower() or "unknown"


def _season_cache_dir(league: str, cache_root: Path = config.CACHE_DIR) -> Path:
    return Path(cache_root) / "price_cache" / _sanitize_league_key(league)


def save_verified_season_price_cache(
    league: str,
    scout_league: str,
    prices_csv_path: Path,
    *,
    divine_exalted: str = "",
    chaos_exalted: str = "",
    matched_items: int = 0,
    source_label: str = "poe-ninja+poe2scout",
    cache_root: Path = config.CACHE_DIR,
) -> Path:
    cdir = _season_cache_dir(league, cache_root)
    cdir.mkdir(parents=True, exist_ok=True)
    csv_bytes = Path(prices_csv_path).read_bytes()
    dst_csv = cdir / "prices.csv"
    config.atomic_write_bytes(dst_csv, csv_bytes)
    meta = {
        "schema_version": 1,
        "league": league,
        "scout_league": scout_league,
        "fetched_at": datetime.now().isoformat(timespec="seconds"),
        "divine_exalted": _normalize_rate_str(divine_exalted),
        "chaos_exalted": _normalize_rate_str(chaos_exalted),
        "matched_items": int(matched_items),
        "source": source_label,
        "prices_csv_sha256": bundles.sha256_bytes(csv_bytes),
    }
    config.atomic_write_json(cdir / "cache_meta.json", meta)
    return cdir


def load_verified_season_price_cache(
    expected_league: str,
    *,
    cache_root: Path = config.CACHE_DIR,
) -> dict[str, Any] | None:
    """
    严格按赛季名读取本地已验证物价缓存。
    若缓存不存在、SHA256 损坏或赛季名与 expected_league 不一致，返回 None（严禁跨赛季套用）。
    """
    if not expected_league or not expected_league.strip():
        return None
    cdir = _season_cache_dir(expected_league, cache_root)
    meta_path = cdir / "cache_meta.json"
    csv_path = cdir / "prices.csv"
    if not meta_path.is_file() or not csv_path.is_file():
        return None
    try:
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        if str(meta.get("league", "")).strip().casefold() != expected_league.strip().casefold():
            return None
        actual_sha = bundles.sha256_file(csv_path)
        if actual_sha != meta.get("prices_csv_sha256"):
            return None
        meta["prices_csv_path"] = str(csv_path)
        return meta
    except Exception:
        return None


# =============================================================================
# 4. 核心标价与去价纯函数（直接作用于 BaseItemTypes / EndgameMaps 字节）
# =============================================================================
def apply_prices_csv_to_baseitems_bytes(
    tc_baseitems_bytes: bytes,
    prices_csv_path: Path,
    *,
    divine_exalted: str = "",
    chaos_exalted: str = "",
) -> tuple[bytes, dict[str, Any]]:
    """
    使用 poe2_name_price_patch 对 BaseItemTypes.datc64 应用 `物品名 [价格]`（5档动态彩色）。
    - 保留尾部换行符与 [L1]~[L4] 精华阶位标签
    - 自动剥离旧 `=价格` 与旧 ` [价格]` 防止叠字
    - 严禁修改表结构签名（row_count / row_size / metadata_paths_sha256）
    """
    before_sig = price_patch_mod.build_structure_signature(tc_baseitems_bytes)
    with tempfile.TemporaryDirectory(prefix="poe2_apply_price_") as tmp:
        tmp_dir = Path(tmp)
        src_dat = tmp_dir / "baseitemtypes.src.datc64"
        out_dat = tmp_dir / "baseitemtypes.patched.datc64"
        out_zip = tmp_dir / "stage.zip"
        rep_json = tmp_dir / "report.json"
        src_dat.write_bytes(tc_baseitems_bytes)

        price_patch_mod.build_patch(
            source=src_dat,
            prices=Path(prices_csv_path),
            output_zip=out_zip,
            patched_dat=out_dat,
            game_path=BUNDLE_TC_BASEITEMS,
            separator="=",
            keep_existing_price=True,
            mode="append",
            patch_same_name_duplicates=True,
            report=rep_json,
            colorize_price=True,
            divine_exalted=_normalize_rate_str(divine_exalted),
            chaos_exalted=_normalize_rate_str(chaos_exalted),
        )
        patched_bytes = out_dat.read_bytes()
        report = json.loads(rep_json.read_text(encoding="utf-8"))

    after_sig = price_patch_mod.build_structure_signature(patched_bytes)
    if (
        after_sig["row_count"] != before_sig["row_count"]
        or after_sig["row_size"] != before_sig["row_size"]
        or after_sig["metadata_paths_sha256"] != before_sig["metadata_paths_sha256"]
    ):
        raise RuntimeError("BaseItemTypes.datc64 标价后表结构签名发生变化，已拦截！")

    return patched_bytes, report


def strip_prices_from_baseitems_bytes(tc_baseitems_bytes: bytes) -> tuple[bytes, int]:
    """
    从 BaseItemTypes.datc64 语义剥离所有 `=价格` 与 ` [价格]`（含多层彩色标签），
    保留中文译名、尾部换行符与 [L1]~[L4] 精华阶位标签。
    """
    cleaned = tablet_refs_mod.clean_tablet_layer(tc_baseitems_bytes)
    entries = price_patch_mod.scan_base_item_names(cleaned)
    rows: list[dict[str, str]] = []
    for entry in entries:
        stripped = price_patch_mod.strip_existing_price_suffix(entry.name, "=")
        if stripped != entry.name:
            rows.append({
                "metadata_path": entry.metadata_path,
                "new_name": stripped,
            })
    if not rows:
        return cleaned, 0
    replacements, warnings = price_patch_mod.build_replacements(
        entries=entries,
        price_rows=rows,
        separator="=",
        keep_existing_price=False,
        mode="append",
        patch_same_name_duplicates=False,
    )
    if warnings:
        raise RuntimeError("清除 BaseItemTypes 物价标记失败：" + "; ".join(warnings[:5]))
    return price_patch_mod.apply_replacements_append(cleaned, replacements), len(replacements)


def apply_island_rumour_safe(tc_endgamemaps_bytes: bytes) -> tuple[bytes | None, dict[str, Any]]:
    """
    为 EndgameMaps.datc64 叠加岛屿传言提示；若大更新后表结构不兼容，安全跳过并给出清晰报告。
    """
    try:
        layout, entries = island_mod.scan_rumours(tc_endgamemaps_bytes)
        lang_key = island_mod.resolve_rumour_language_key(BUNDLE_TC_ENDGAMEMAPS, entries)
        replacements, unchanged = island_mod.build_replacements(entries, lang_key)
        if not replacements:
            return tc_endgamemaps_bytes, {
                "status": "unchanged",
                "language": lang_key,
                "readable_rumours": len(entries),
                "patched_rows": 0,
            }
        patched = island_mod.apply_replacements(tc_endgamemaps_bytes, layout, replacements)
        return patched, {
            "status": "applied",
            "language": lang_key,
            "readable_rumours": len(entries),
            "patched_rows": len(replacements),
            "unchanged_rows": len(unchanged),
        }
    except Exception as exc:
        return None, {
            "status": "skipped_incompatible",
            "reason": f"EndgameMaps.datc64 结构不兼容，已安全跳过岛屿传言：{exc}",
        }


def strip_island_rumour_safe(tc_endgamemaps_bytes: bytes) -> tuple[bytes | None, dict[str, Any]]:
    """从 EndgameMaps.datc64 剥离岛屿传言后缀，保留原始译文。"""
    try:
        layout, entries = island_mod.scan_rumours(tc_endgamemaps_bytes)
    except Exception as exc:
        return None, {"status": "skipped_incompatible", "reason": str(exc)}

    replacements: list[island_mod.RumourReplacement] = []
    for entry in entries:
        base_text = island_mod.strip_existing_hint(entry.text)
        if base_text != entry.text:
            replacements.append(
                island_mod.RumourReplacement(
                    map_index=entry.map_index,
                    row_index=entry.row_index,
                    old_text=entry.text,
                    base_text=base_text,
                    new_text=base_text,
                    hint="",
                    old_string_offset=entry.text_offset,
                    pointer_pos=entry.pointer_pos,
                )
            )
    if not replacements:
        return tc_endgamemaps_bytes, {"status": "unchanged", "cleaned_rows": 0}
    cleaned = island_mod.apply_replacements(tc_endgamemaps_bytes, layout, replacements)
    return cleaned, {"status": "cleaned", "cleaned_rows": len(replacements)}


# =============================================================================
# 5. 在线行情抓取 + 断网同赛季缓存兜底 + 事务写入 Bundles2
# =============================================================================
def fetch_live_currency_prices(
    en_baseitems_bytes: bytes,
    tc_baseitems_bytes: bytes,
    *,
    league: str | None = None,
    poe_ninja_league: str | None = None,
    cache_root: Path = config.CACHE_DIR,
) -> dict[str, Any]:
    """
    调用内置便携 Python + build_poe2scout_price_patch.py 拉取国际服实时通货物价：
    - 优先 poe.ninja，缺失补 poe2scout
    - 暗金 (--no-uniques --preserve-words) 与碑牌 (--no-tablet-prices --no-tablet-affixes) 严格保持关闭
    - 成功后自动保存同赛季已验证缓存供断网兜底
    """
    with tempfile.TemporaryDirectory(prefix="poe2_live_price_") as tmp:
        tmp_dir = Path(tmp)
        en_dat = tmp_dir / "en_baseitemtypes.datc64"
        tc_dat = tmp_dir / "tc_baseitemtypes.datc64"
        out_dir = tmp_dir / "out"
        out_dir.mkdir(parents=True, exist_ok=True)
        en_dat.write_bytes(en_baseitems_bytes)
        tc_dat.write_bytes(tc_baseitems_bytes)

        out_zip = out_dir / "price_stage.zip"
        patched_dat = out_dir / "baseitemtypes.patched.datc64"
        report_json = out_dir / "price_patch.report.json"

        cmd = [
            str(config.PYTHON_EXE),
            str(config.PRICE_VENDOR_DIR / "build_poe2scout_price_patch.py"),
            "--compact-log",
            "--price-source", "poe-ninja",
            "--fallback-price-sources", "poe2scout",
            "--patch-scope", "currency",
            "--no-uniques",
            "--preserve-words",
            "--no-tablet-prices",
            "--no-tablet-affixes",
            "--mode", "append",
            "--en-baseitems", str(en_dat),
            "--tc-baseitems", str(tc_dat),
            "--out-dir", str(out_dir),
            "--output-zip", str(out_zip),
            "--patch-script", str(config.PRICE_VENDOR_DIR / "poe2_name_price_patch.py"),
            "--patched-dat", str(patched_dat),
            "--report", str(report_json),
            "--game-path", BUNDLE_TC_BASEITEMS,
        ]
        if league:
            cmd.extend(["--league", league])
        if poe_ninja_league:
            cmd.extend(["--poe-ninja-league", poe_ninja_league])

        env = os.environ.copy()
        env["PYTHONUTF8"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"

        proc = subprocess.run(
            cmd,
            cwd=str(config.PRICE_VENDOR_DIR),
            env=env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=180,
        )
        if proc.returncode != 0 or not patched_dat.is_file():
            err_tail = ((proc.stderr or "") + "\n" + (proc.stdout or "")).strip()[-1000:]
            raise RuntimeError(f"在线行情拉取失败（退出码={proc.returncode}）：{err_tail}")

        summary = json.loads((out_dir / "summary.json").read_text(encoding="utf-8"))
        matched = int(summary.get("matched_items", 0))
        if matched <= 0:
            raise RuntimeError("在线行情返回 0 条匹配通货，已拒绝覆盖。")

        resolved_ninja_league = str(summary.get("poe_ninja_league") or summary.get("league") or "unknown")
        resolved_scout_league = str(summary.get("league") or "")
        display_rates = summary.get("display_rates_exalted") or {}
        div_ex = _normalize_rate_str(display_rates.get("divine") or summary.get("divine_price_exalted") or "")
        chaos_ex = _normalize_rate_str(display_rates.get("chaos") or "")

        prices_csv = out_dir / "prices.csv"
        anomalies = sanitize_prices_csv_anomalies(
            prices_csv,
            divine_exalted=div_ex,
            chaos_exalted=chaos_ex,
        )
        if anomalies:
            # 若拦截并修正了极端异常报价，用清洗后的 prices.csv 重新生成 patched_baseitems_bytes
            patched_bytes, _rep = apply_prices_csv_to_baseitems_bytes(
                tc_baseitems_bytes,
                prices_csv,
                divine_exalted=div_ex,
                chaos_exalted=chaos_ex,
            )
        else:
            patched_bytes = patched_dat.read_bytes()

        save_verified_season_price_cache(
            league=resolved_ninja_league,
            scout_league=resolved_scout_league,
            prices_csv_path=prices_csv,
            divine_exalted=div_ex,
            chaos_exalted=chaos_ex,
            matched_items=matched,
            source_label="poe-ninja+poe2scout",
            cache_root=cache_root,
        )

        return {
            "patched_baseitems_bytes": patched_bytes,
            "league": resolved_ninja_league,
            "scout_league": resolved_scout_league,
            "matched_items": matched,
            "divine_exalted": div_ex,
            "chaos_exalted": chaos_ex,
            "fallback_matched_items": int(summary.get("fallback_matched_items", 0)),
            "anomalies_sanitized": anomalies,
            "used_cache": False,
            "summary": summary,
        }


def build_price_and_rumour_entries(
    index_bin: Path,
    *,
    buildid_key: str,
    tc_baseitems_override: bytes | None = None,
    tc_endgamemaps_override: bytes | None = None,
    offline_prices_csv: Path | None = None,
    expected_league: str | None = None,
    confirm_cache_callback: Callable[[dict[str, Any]], bool] | None = None,
    cache_root: Path = config.CACHE_DIR,
    config_path: Path = config.CONFIG_PATH,
    include_island_rumours: bool = True,
    save_clean_baseline: bool = True,
    force_online_failure_for_test: bool = False,
) -> tuple[dict[str, bytes], dict[str, Any]]:
    """
    准备通货物价（BaseItemTypes）与岛屿传言（EndgameMaps）的待写入条目。
    支持：
      - 直接指定 offline_prices_csv（用于沙箱测试或指定价表）
      - 优先在线拉取 poe.ninja + poe2scout（含极端异常值护栏）
      - 全源断网时自动查找同赛季已验证缓存，提示缓存时间并请用户确认（严禁跨赛季套用）
    """
    extracted = bundles.extract_files_batch(
        index_bin,
        [BUNDLE_EN_BASEITEMS, BUNDLE_TC_BASEITEMS, BUNDLE_TC_ENDGAMEMAPS],
        allow_missing=True,
    )
    tc_bi = tc_baseitems_override if tc_baseitems_override is not None else extracted.get(BUNDLE_TC_BASEITEMS)
    en_bi = extracted.get(BUNDLE_EN_BASEITEMS)
    tc_em = tc_endgamemaps_override if tc_endgamemaps_override is not None else extracted.get(BUNDLE_TC_ENDGAMEMAPS)
    if tc_bi is None:
        raise RuntimeError(f"无法从当前游戏提取 {BUNDLE_TC_BASEITEMS}")

    if save_clean_baseline:
        maybe_save_clean_price_baseline(buildid_key, tc_bi, tc_em, cache_root=cache_root)

    entries_to_write: dict[str, bytes] = {}
    price_info: dict[str, Any] = {}

    if offline_prices_csv is not None:
        patched_bi, rep = apply_prices_csv_to_baseitems_bytes(tc_bi, offline_prices_csv)
        entries_to_write[BUNDLE_TC_BASEITEMS] = patched_bi
        price_info = {
            "mode": "local_csv",
            "matched_items": int(rep.get("patched_names", 0)),
            "used_cache": False,
            "report": rep,
        }
    else:
        cfg = config.load_config(config_path)
        saved_league = str(expected_league or cfg.get("last_known_league") or "").strip()
        try:
            if force_online_failure_for_test:
                raise RuntimeError("模拟所有在线行情源不可达（断网测试）")
            if en_bi is None:
                raise RuntimeError(f"缺少英文底表 {BUNDLE_EN_BASEITEMS}，无法匹配国际服在线行情")
            live = fetch_live_currency_prices(
                en_bi,
                tc_bi,
                poe_ninja_league=expected_league,
                cache_root=cache_root,
            )
            entries_to_write[BUNDLE_TC_BASEITEMS] = live["patched_baseitems_bytes"]
            cfg["last_known_league"] = live["league"]
            cfg["last_scout_league"] = live["scout_league"]
            config.save_config(cfg, config_path)
            price_info = {
                "mode": "online",
                "league": live["league"],
                "matched_items": live["matched_items"],
                "fallback_matched_items": live["fallback_matched_items"],
                "divine_exalted": live["divine_exalted"],
                "chaos_exalted": live["chaos_exalted"],
                "anomalies_sanitized": live.get("anomalies_sanitized", []),
                "used_cache": False,
            }
        except Exception as online_exc:
            # 断网或行情源不可达 -> 严格检查本地同赛季已验证缓存（严禁跨赛季套用）
            cached = load_verified_season_price_cache(saved_league, cache_root=cache_root) if saved_league else None
            if cached is None:
                return {}, {
                    "status": "aborted_offline",
                    "online_error": str(online_exc),
                    "reason": (
                        f"所有在线行情源不可达，且本地无同赛季（{saved_league or '未知赛季'}）已验证缓存，"
                        "已保持游戏原状安全退出。"
                    ),
                }
            allow_use = False
            if confirm_cache_callback is not None:
                allow_use = bool(confirm_cache_callback(cached))
            if not allow_use:
                return {}, {
                    "status": "cancelled_by_user",
                    "online_error": str(online_exc),
                    "cache_meta": cached,
                    "reason": "用户取消沿用离线缓存，已保持游戏原状安全退出。",
                }
            patched_bi, rep = apply_prices_csv_to_baseitems_bytes(
                tc_bi,
                Path(cached["prices_csv_path"]),
                divine_exalted=_normalize_rate_str(cached.get("divine_exalted", "")),
                chaos_exalted=_normalize_rate_str(cached.get("chaos_exalted", "")),
            )
            entries_to_write[BUNDLE_TC_BASEITEMS] = patched_bi
            price_info = {
                "mode": "offline_same_season_cache",
                "league": cached["league"],
                "cache_fetched_at": cached["fetched_at"],
                "matched_items": int(rep.get("patched_names", 0)),
                "used_cache": True,
                "online_error": str(online_exc),
            }

    # 岛屿传言层（兼容则打，大更新结构不兼容则安全跳过并提示）
    rumour_info: dict[str, Any] = {"status": "disabled"}
    if include_island_rumours:
        if tc_em is None:
            rumour_info = {"status": "skipped_missing", "reason": f"未在游戏索引中找到 {BUNDLE_TC_ENDGAMEMAPS}"}
        else:
            patched_em, rumour_info = apply_island_rumour_safe(tc_em)
            if patched_em is not None:
                entries_to_write[BUNDLE_TC_ENDGAMEMAPS] = patched_em

    out_meta: dict[str, Any] = {
        "status": "ready",
        "price": price_info,
        "island_rumours": rumour_info,
    }
    if not save_clean_baseline:
        out_meta["_clean_tc_bi"] = tc_bi
        out_meta["_clean_tc_em"] = tc_em
    return entries_to_write, out_meta


def update_daily_prices(
    game_dir: Path,
    *,
    backup_root: Path = config.BACKUPS_DIR,
    cache_root: Path = config.CACHE_DIR,
    config_path: Path = config.CONFIG_PATH,
    offline_prices_csv: Path | None = None,
    expected_league: str | None = None,
    confirm_cache_callback: Callable[[dict[str, Any]], bool] | None = None,
    include_island_rumours: bool = True,
    skip_backup: bool = False,
    process_names_override: Iterable[str] | None = None,
    force_online_failure_for_test: bool = False,
) -> dict[str, Any]:
    """选项 [1]：每日一键更新实时通货物价（物品名 [价格] 5档彩色）+ 岛屿传言（跨版本通用）。"""
    game_dir = Path(game_dir).resolve()
    safety.assert_safe_to_write(game_dir, process_names_override=process_names_override)

    ver = config.detect_game_version(game_dir)
    buildid_key = ver.buildid_key
    index_bin = game_dir / "Bundles2" / "_.index.bin"

    entries, meta = build_price_and_rumour_entries(
        index_bin,
        buildid_key=buildid_key,
        offline_prices_csv=offline_prices_csv,
        expected_league=expected_league,
        confirm_cache_callback=confirm_cache_callback,
        cache_root=cache_root,
        config_path=config_path,
        include_island_rumours=include_island_rumours,
        save_clean_baseline=False,
        force_online_failure_for_test=force_online_failure_for_test,
    )
    clean_bi = meta.pop("_clean_tc_bi", None)
    clean_em = meta.pop("_clean_tc_em", None)
    if meta.get("status") != "ready" or not entries:
        return meta

    tx = bundles.apply_patch_entries_transactional(
        game_dir,
        entries,
        operation_name="daily_price_update",
        backup_root=backup_root,
        skip_backup=skip_backup,
        process_names_override=process_names_override,
    )
    # 事务成功落盘后再缓存洁净无物价基线
    try:
        maybe_save_clean_price_baseline(buildid_key, clean_bi, clean_em, cache_root=cache_root)
    except Exception:
        pass
    return {
        "status": "ok",
        "version": ver.to_dict(),
        "price": meta["price"],
        "island_rumours": meta["island_rumours"],
        "transaction": tx,
    }


def clear_price_layer_only(
    game_dir: Path,
    *,
    backup_root: Path = config.BACKUPS_DIR,
    cache_root: Path = config.CACHE_DIR,
    process_names_override: Iterable[str] | None = None,
) -> dict[str, Any]:
    """
    维护菜单 [3]->[5]->[B]：仅清除通货物价与岛屿传言层（完整保留汉化与更纱黑体）。
    若本地缓存的同版本洁净基线与语义剥离结果结构及全部条目 100% 吻合，则字节级无损还原。
    """
    game_dir = Path(game_dir).resolve()
    safety.assert_safe_to_write(game_dir, process_names_override=process_names_override)

    ver = config.detect_game_version(game_dir)
    buildid_key = ver.buildid_key
    index_bin = game_dir / "Bundles2" / "_.index.bin"

    extracted = bundles.extract_files_batch(
        index_bin,
        [BUNDLE_TC_BASEITEMS, BUNDLE_TC_ENDGAMEMAPS],
        allow_missing=True,
    )
    entries: dict[str, bytes] = {}
    cleaned_summary: dict[str, Any] = {}
    bdir = _clean_baseline_dir(buildid_key, cache_root)

    tc_bi = extracted.get(BUNDLE_TC_BASEITEMS)
    if tc_bi is not None:
        stripped_bi, cnt_bi = strip_prices_from_baseitems_bytes(tc_bi)
        restored_exact = False
        clean_bi_path = bdir / "baseitemtypes.clean.datc64"
        if clean_bi_path.is_file():
            saved_clean = clean_bi_path.read_bytes()
            if tablet_refs_mod.same_restore_baseline(saved_clean, stripped_bi):
                stripped_bi = saved_clean
                restored_exact = True
        if stripped_bi != tc_bi:
            entries[BUNDLE_TC_BASEITEMS] = stripped_bi
        cleaned_summary["baseitemtypes"] = {
            "cleaned_names": cnt_bi,
            "restored_exact_clean_bytes": restored_exact,
            "sha256": bundles.sha256_bytes(stripped_bi),
        }

    tc_em = extracted.get(BUNDLE_TC_ENDGAMEMAPS)
    if tc_em is not None:
        stripped_em, em_info = strip_island_rumour_safe(tc_em)
        restored_exact_em = False
        if stripped_em is not None:
            clean_em_path = bdir / "endgamemaps.clean.datc64"
            if clean_em_path.is_file():
                saved_clean_em = clean_em_path.read_bytes()
                if _same_endgamemaps_clean_baseline(saved_clean_em, stripped_em):
                    stripped_em = saved_clean_em
                    restored_exact_em = True
            if stripped_em != tc_em:
                entries[BUNDLE_TC_ENDGAMEMAPS] = stripped_em
            cleaned_summary["endgamemaps"] = {
                **em_info,
                "restored_exact_clean_bytes": restored_exact_em,
                "sha256": bundles.sha256_bytes(stripped_em),
            }
        else:
            cleaned_summary["endgamemaps"] = em_info

    if not entries:
        return {
            "status": "already_clean",
            "cleaned": cleaned_summary,
            "transaction": None,
        }

    tx = bundles.apply_patch_entries_transactional(
        game_dir,
        entries,
        operation_name="clear_price_layer_only",
        backup_root=backup_root,
        process_names_override=process_names_override,
    )
    return {
        "status": "cleared",
        "cleaned": cleaned_summary,
        "transaction": tx,
    }

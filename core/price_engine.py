"""
POE2 国际服三项实时物价（通货/底材 + 暗金 + 整块先驱/暗金碑牌）+ 岛屿传言引擎：
- 严格白名单：仅修改 data/balance/traditional chinese/{baseitemtypes,words,endgamemaps}.datc64
- 强制 --no-tablet-affixes，绝不生成任何 metadata/items/ 文件，彻底删除第三方裸 IP 接口
- 格式统一为 `物品名 [价格]`（跟随物品名字色），低挂单/多变体暗金支持 `[~价格]` 置信度护栏
- 不可交易任务物品跳过标价；异界图鉴快捷揭示物品使用纯文本 `[价格]`
- 优先 poe.ninja（通货/暗金/碑牌全走官方公开接口），缺失补 poe2scout；断网走同赛季已验证缓存
- 在 cache/clean_price_baseline/<buildid>/ 缓存 baseitemtypes/endgamemaps/words 三表洁净基线，
  「仅清除物价层」后三张表 100% 字节级无损还原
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

import build_poe2scout_price_patch as price_builder_mod  # noqa: E402
import poe2_island_rumour_patch as island_mod  # noqa: E402
import poe2_name_price_patch as price_patch_mod  # noqa: E402
import poe2_price_labels as price_labels_mod  # noqa: E402
import poe2_tablet_display as tablet_display_mod  # noqa: E402
import poe2_tablet_refs as tablet_refs_mod  # noqa: E402


def _resolve_price_unit_style(config_path: Path | str | None = None) -> str:
    """物价补丁统一采用 D/C/E 简写后缀（不在游戏内物品名后追加中文单位）。"""
    _ = config_path
    return tablet_display_mod.UNIT_STYLE_ABBR

BUNDLE_EN_BASEITEMS = "data/balance/baseitemtypes.datc64"
BUNDLE_TC_BASEITEMS = "data/balance/traditional chinese/baseitemtypes.datc64"
BUNDLE_TC_ENDGAMEMAPS = "data/balance/traditional chinese/endgamemaps.datc64"
BUNDLE_EN_WORDS = "data/balance/words.datc64"
BUNDLE_TC_WORDS = "data/balance/traditional chinese/words.datc64"
BUNDLE_UNIQUE_GOLD_PRICES = "data/balance/uniquegoldprices.datc64"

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


def inspect_words_price_state(data: bytes) -> dict[str, Any]:
    """检测 Words.datc64 是否包含暗金/暗金碑牌物价标记。"""
    with tempfile.TemporaryDirectory(prefix="poe2_inspect_words_") as td:
        wf = Path(td) / "words.datc64"
        wf.write_bytes(data)
        return dict(price_builder_mod.inspect_words_price_labels(wf, include_identity=True))


def words_look_price_patched(data: bytes) -> bool:
    try:
        return bool(inspect_words_price_state(data)["patched"])
    except Exception:
        return False


def strip_prices_from_words_bytes(tc_words_bytes: bytes) -> tuple[bytes, int]:
    """从 Words.datc64 语义剥离所有暗金与暗金碑牌价格标记。"""
    layout = price_builder_mod.detect_words_layout(tc_words_bytes)
    out = bytearray(tc_words_bytes)
    cleaned = price_builder_mod.clean_all_word_prices(tc_words_bytes, layout, out)
    return (bytes(out) if cleaned else tc_words_bytes), len(cleaned)


def _same_words_clean_baseline(saved: bytes, stripped: bytes) -> bool:
    try:
        s1 = inspect_words_price_state(saved)
        s2 = inspect_words_price_state(stripped)
        return (
            s1.get("row_count") == s2.get("row_count")
            and s1.get("compatibility_sha256") == s2.get("compatibility_sha256")
            and not s1.get("patched")
            and not s2.get("patched")
        )
    except Exception:
        return False


# =============================================================================
# 2. 洁净无物价基线缓存（支撑「仅清除物价层」三表 100% 字节级 SHA256 无损还原）
# =============================================================================
def _clean_baseline_dir(buildid_key: str, cache_root: Path = config.CACHE_DIR) -> Path:
    return Path(cache_root) / "clean_price_baseline" / buildid_key


def maybe_save_clean_price_baseline(
    buildid_key: str,
    tc_baseitems_bytes: bytes | None,
    tc_endgamemaps_bytes: bytes | None,
    tc_words_bytes: bytes | None = None,
    *,
    cache_root: Path = config.CACHE_DIR,
) -> None:
    """若当前提取的 BaseItemTypes / EndgameMaps / Words 尚未含物价或传言标记，原子缓存其洁净字节。"""
    bdir = _clean_baseline_dir(buildid_key, cache_root)
    bdir.mkdir(parents=True, exist_ok=True)
    if tc_baseitems_bytes is not None and not baseitems_look_price_patched(tc_baseitems_bytes):
        config.atomic_write_bytes(bdir / "baseitemtypes.clean.datc64", tc_baseitems_bytes)
    if tc_endgamemaps_bytes is not None:
        st = inspect_endgamemaps_rumour_state(tc_endgamemaps_bytes)
        if st.get("compatible") and not st.get("patched"):
            config.atomic_write_bytes(bdir / "endgamemaps.clean.datc64", tc_endgamemaps_bytes)
    if tc_words_bytes is not None and not words_look_price_patched(tc_words_bytes):
        config.atomic_write_bytes(bdir / "words.clean.datc64", tc_words_bytes)


def _price_layer_state_path(cache_root: Path = config.CACHE_DIR) -> Path:
    return Path(cache_root) / "price_layer_state.json"


def save_price_layer_state(payload: dict[str, Any], *, cache_root: Path = config.CACHE_DIR) -> Path:
    p = _price_layer_state_path(cache_root)
    config.atomic_write_json(p, payload)
    return p


def get_price_layer_status(cache_root: Path = config.CACHE_DIR) -> dict[str, Any]:
    """读取上次物价层快照时间与 >24h 过期标志（供 --status 与客户端展示）。"""
    p = _price_layer_state_path(cache_root)
    if not p.is_file():
        return {"has_snapshot": False, "updated_at": None, "age_hours": None, "is_stale_24h": False}
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
        ts = str(data.get("updated_at") or "").strip()
        age_hours: float | None = None
        is_stale = False
        if ts:
            dt = datetime.fromisoformat(ts)
            age_hours = round(max(0.0, (datetime.now() - dt).total_seconds() / 3600.0), 2)
            is_stale = age_hours > 24.0
        return {
            "has_snapshot": bool(ts and not data.get("cleared")),
            "updated_at": ts or None,
            "age_hours": age_hours,
            "is_stale_24h": is_stale,
            "league": data.get("league"),
            "divine_exalted": data.get("divine_exalted"),
            "chaos_exalted": data.get("chaos_exalted"),
            "layers": data.get("layers", {}),
            "cleared": bool(data.get("cleared", False)),
        }
    except Exception:
        return {"has_snapshot": False, "updated_at": None, "age_hours": None, "is_stale_24h": False}


def build_proxy_subprocess_env(
    *,
    proxy: str | None = None,
    no_proxy: bool = False,
    config_path: Path = config.CONFIG_PATH,
) -> dict[str, str]:
    """统一生成遵循客户端/CLI 代理模式（system / custom / direct）的子进程环境变量。"""
    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"

    cfg = config.load_config(config_path)
    mode = str(cfg.get("proxy_mode") or "system").strip().lower()
    custom_proxy = str(cfg.get("custom_proxy") or "").strip()

    if no_proxy:
        mode = "direct"
    elif proxy and proxy.strip():
        mode = "custom"
        custom_proxy = proxy.strip()

    if mode == "direct":
        for k in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy", "POE2_EXPLICIT_PROXY"):
            env.pop(k, None)
        env["POE2_FORCE_DIRECT"] = "1"
    elif mode == "custom" and custom_proxy:
        env.pop("POE2_FORCE_DIRECT", None)
        env["HTTP_PROXY"] = custom_proxy
        env["HTTPS_PROXY"] = custom_proxy
        env["http_proxy"] = custom_proxy
        env["https_proxy"] = custom_proxy
        env["POE2_EXPLICIT_PROXY"] = "1"
    else:
        env.pop("POE2_FORCE_DIRECT", None)
        env.pop("POE2_EXPLICIT_PROXY", None)
    return env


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
_PRICE_VAL_RE = re.compile(
    r"^\s*~?\s*(<)?\s*([0-9]+(?:\.[0-9]+)?)\s*(神圣石?|崇高石?|混沌石?|[CDE])\s*$",
    re.IGNORECASE,
)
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
    m = _PRICE_VAL_RE.match((price_str or "").replace("～", "~").replace("＜", "<"))
    if not m:
        return None
    val = float(m.group(2))
    if m.group(1) == "<":
        # `<1神圣` 等低置信度报价取半个单位的保守代表值
        val = val * 0.5
    unit = price_labels_mod.normalize_price_unit(m.group(3))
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
    en_baseitems_bytes: bytes | None = None,
) -> list[dict[str, Any]]:
    """
    对拉取到的 prices.csv 执行极端异常值护栏清洗（原地原子写回）：
      1. 同系阶位单调性：若 Lesser <精华/符文/通货> 报价 >= 0.5D 且 >= 同系更高阶（Normal/Greater/Perfect）价格的 5 倍，
         判定为低成交量异常刷单，自动降级替换为同系更高阶的最低合法价格（防止次级心灵精华=1D 污染标价与过滤器）。
      2. 常见基础碎片/卷轴防操纵上限（> 0.5D 一律剔除异常报价）。
    返回被清洗的异常条目清单。
    """
    meta_path = item_metadata_map_path or (config.ASSETS_PRICE_DIR / "item_metadata_map.json")
    en_by_mp: dict[str, str] = {}
    if meta_path.is_file():
        try:
            en_by_mp = json.loads(meta_path.read_text(encoding="utf-8")).get("en_by_metadata") or {}
        except Exception:
            en_by_mp = {}
    if not en_by_mp and en_baseitems_bytes:
        en_by_mp = {item.metadata_path: item.name for item in price_patch_mod.scan_base_item_names(en_baseitems_bytes)}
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
    unique_words_csv_path: Path | None = None,
    whole_tablets: dict[str, Any] | None = None,
    price_history_path: Path | None = None,
    unified_feed_path: Path | None = None,
) -> Path:
    import io

    cdir = _season_cache_dir(league, cache_root)
    cdir.mkdir(parents=True, exist_ok=True)
    csv_bytes = Path(prices_csv_path).read_bytes()
    dst_csv = cdir / "prices.csv"
    config.atomic_write_bytes(dst_csv, csv_bytes)

    unique_cached = 0
    if unique_words_csv_path is not None and Path(unique_words_csv_path).is_file():
        try:
            u_rows: list[dict[str, str]] = []
            with Path(unique_words_csv_path).open("r", encoding="utf-8-sig", newline="") as fh:
                for row in csv.DictReader(fh):
                    if str(row.get("status") or "").strip().lower() != "patched":
                        continue
                    en_nm = str(row.get("en_name") or "").strip()
                    pr = str(row.get("price") or "").strip()
                    if not en_nm or not pr:
                        continue
                    raw_cn = str(row.get("old_name") or "").strip()
                    clean_cn = price_labels_mod.strip_existing_price(raw_cn).strip()
                    u_rows.append({
                        "en_name": en_nm,
                        "name": clean_cn or raw_cn,
                        "price": pr,
                    })
            if u_rows:
                buf = io.StringIO()
                w = csv.DictWriter(buf, fieldnames=["en_name", "name", "price"], lineterminator="\n")
                w.writeheader()
                w.writerows(u_rows)
                config.atomic_write_text(cdir / "unique_prices.csv", buf.getvalue(), encoding="utf-8", newline="\n")
                unique_cached = len(u_rows)
        except Exception:
            unique_cached = 0

    tablet_cached = 0
    if isinstance(whole_tablets, dict):
        try:
            t_rows: list[dict[str, str]] = []
            seen_t: set[tuple[str, str]] = set()
            for bucket_key in ("base_names", "unique_names"):
                for item in (whole_tablets.get(bucket_key) or []):
                    if not isinstance(item, dict):
                        continue
                    mp = str(item.get("metadata_path") or "").strip()
                    en_nm = str(item.get("en_name") or item.get("en") or "").strip()
                    raw_cn = str(item.get("old_name") or item.get("name") or "").strip()
                    cn_nm = price_labels_mod.strip_existing_price(raw_cn).strip() or raw_cn
                    pr = str(item.get("price") or "").strip()
                    if not pr or (not mp and not en_nm and not cn_nm):
                        continue
                    dedup = (mp.lower(), en_nm.lower())
                    if dedup in seen_t:
                        continue
                    seen_t.add(dedup)
                    t_rows.append({
                        "metadata_path": mp,
                        "en_name": en_nm,
                        "name": cn_nm,
                        "price": pr,
                    })
            if t_rows:
                buf_t = io.StringIO()
                wt = csv.DictWriter(
                    buf_t,
                    fieldnames=["metadata_path", "en_name", "name", "price"],
                    lineterminator="\n",
                )
                wt.writeheader()
                wt.writerows(t_rows)
                config.atomic_write_text(cdir / "tablet_prices.csv", buf_t.getvalue(), encoding="utf-8", newline="\n")
                tablet_cached = len(t_rows)
        except Exception:
            tablet_cached = 0

    history_count = 0
    if price_history_path is not None and Path(price_history_path).is_file():
        try:
            hist_obj = json.loads(Path(price_history_path).read_text(encoding="utf-8"))
            entries = hist_obj.get("entries") if isinstance(hist_obj, dict) else None
            if isinstance(entries, dict) and entries:
                hist_obj["updated_at"] = datetime.now().isoformat(timespec="seconds")
                hist_obj["league"] = league
                config.atomic_write_json(cdir / "price_history.json", hist_obj)
                history_count = len(entries)
        except Exception:
            history_count = 0

    unified_feed_saved = False
    if unified_feed_path is not None and Path(unified_feed_path).is_file():
        try:
            uf_obj = json.loads(Path(unified_feed_path).read_text(encoding="utf-8"))
            if isinstance(uf_obj, dict) and uf_obj.get("currencies"):
                uf_obj["league"] = league
                uf_obj["scout_league"] = scout_league
                uf_obj["fetched_at"] = datetime.now().isoformat(timespec="seconds")
                config.atomic_write_json(cdir / "unified_market_feed.json", uf_obj)
                unified_feed_saved = True
        except Exception:
            unified_feed_saved = False

    meta = {
        "schema_version": 1,
        "league": league,
        "scout_league": scout_league,
        "fetched_at": datetime.now().isoformat(timespec="seconds"),
        "divine_exalted": _normalize_rate_str(divine_exalted),
        "chaos_exalted": _normalize_rate_str(chaos_exalted),
        "matched_items": int(matched_items),
        "unique_cached_items": int(unique_cached),
        "tablet_cached_items": int(tablet_cached),
        "price_history_items": int(history_count),
        "unified_feed_saved": bool(unified_feed_saved),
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
_CN_UNIT_SUFFIX_RE = re.compile(r"(神圣石?|混沌石?|崇高石?)(?=\s*\Z)")


def _normalize_price_str_to_abbr(price: str) -> str:
    s = (price or "").strip()
    if not s:
        return s
    return _CN_UNIT_SUFFIX_RE.sub(lambda m: price_labels_mod.normalize_price_unit(m.group(1)), s)


def _prepare_abbr_prices_csv(src_csv: Path, dst_csv: Path) -> Path:
    """将 prices.csv 中的历史中文单位后缀（神圣/混沌/崇高）归一化为 D/C/E，确保离线缓存回退也不显示中文后缀。"""
    try:
        with src_csv.open("r", encoding="utf-8-sig", newline="") as fh:
            reader = csv.DictReader(fh)
            fieldnames = list(reader.fieldnames or [])
            if not fieldnames or "price" not in fieldnames:
                return src_csv
            rows = list(reader)
        changed = False
        for row in rows:
            raw_p = row.get("price") or ""
            norm_p = _normalize_price_str_to_abbr(raw_p)
            if norm_p != raw_p:
                row["price"] = norm_p
                changed = True
        if not changed:
            return src_csv
        with dst_csv.open("w", encoding="utf-8", newline="") as out_fh:
            writer = csv.DictWriter(out_fh, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(rows)
        return dst_csv
    except Exception:
        return src_csv


def apply_prices_csv_to_baseitems_bytes(
    tc_baseitems_bytes: bytes,
    prices_csv_path: Path,
    *,
    divine_exalted: str = "",
    chaos_exalted: str = "",
) -> tuple[bytes, dict[str, Any]]:
    """
    使用 poe2_name_price_patch 对 BaseItemTypes.datc64 应用 `物品名 [价格]`（D/C/E 简写，价格沿用名称颜色，任务与地图提示沿用例外规则）。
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
        effective_csv = _prepare_abbr_prices_csv(Path(prices_csv_path), tmp_dir / "prices.abbr.csv")

        price_patch_mod.build_patch(
            source=src_dat,
            prices=effective_csv,
            output_zip=out_zip,
            patched_dat=out_dat,
            game_path=BUNDLE_TC_BASEITEMS,
            separator="=",
            keep_existing_price=True,
            mode="append",
            patch_same_name_duplicates=True,
            report=rep_json,
            colorize_price=False,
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
# 5. 在线行情抓取（三项物价默认开启，严格白名单）+ 断网同赛季缓存兜底 + 事务写入 Bundles2
# =============================================================================
def fetch_live_market_prices(
    en_baseitems_bytes: bytes,
    tc_baseitems_bytes: bytes,
    *,
    en_words_bytes: bytes | None = None,
    tc_words_bytes: bytes | None = None,
    unique_gold_prices_bytes: bytes | None = None,
    enable_currency: bool = True,
    enable_uniques: bool = True,
    enable_tablets: bool = True,
    unique_min_listing_count: int = 3,
    unique_low_confidence_mode: str = "tilde",
    league: str | None = None,
    poe_ninja_league: str | None = None,
    cache_root: Path = config.CACHE_DIR,
    config_path: Path = config.CONFIG_PATH,
    proxy: str | None = None,
    no_proxy: bool = False,
) -> dict[str, Any]:
    """
    调用内置便携 Python + build_poe2scout_price_patch.py 拉取国际服三项实时物价：
    - 通货/底材（BaseItemTypes）、暗金（Words）、整块先驱/暗金碑牌（poe.ninja only）
    - 强制 --no-tablet-affixes，绝不生成任何 metadata/items/ 路径
    - 暗金/通货/碑牌统一 `物品名 [价格]`（跟随物品名字色）；暗金支持低挂单/多变体 `[~价格]` 护栏
    - 成功后自动保存同赛季已验证缓存供断网兜底
    """
    can_words = bool(en_words_bytes and tc_words_bytes and unique_gold_prices_bytes)
    eff_uniques = bool(enable_uniques and can_words)
    eff_tablets = bool(enable_tablets)

    if enable_currency and eff_uniques:
        patch_scope = "all"
    elif enable_currency:
        patch_scope = "currency"
    elif eff_uniques:
        patch_scope = "uniques"
    else:
        patch_scope = "none"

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
        patched_words = out_dir / "words.patched.datc64"
        report_json = out_dir / "price_patch.report.json"

        cmd = [
            str(config.PYTHON_EXE),
            str(config.PRICE_VENDOR_DIR / "build_poe2scout_price_patch.py"),
            "--compact-log",
            "--price-source", "poe-ninja",
            "--fallback-price-sources", "poe2scout",
            "--patch-scope", patch_scope,
            "--unique-price-label-mode", "bracket",
            "--unique-min-listing-count", str(max(0, int(unique_min_listing_count))),
            "--unique-low-confidence-mode", str(unique_low_confidence_mode or "tilde"),
            "--no-tablet-affixes",
            "--no-colorize-price",
            "--mode", "append",
            "--price-unit-style", _resolve_price_unit_style(config_path),
            "--en-baseitems", str(en_dat),
            "--tc-baseitems", str(tc_dat),
            "--out-dir", str(out_dir),
            "--output-zip", str(out_zip),
            "--patch-script", str(config.PRICE_VENDOR_DIR / "poe2_name_price_patch.py"),
            "--patched-dat", str(patched_dat),
            "--report", str(report_json),
            "--game-path", BUNDLE_TC_BASEITEMS,
        ]
        if can_words and (eff_uniques or eff_tablets):
            en_w = tmp_dir / "en_words.datc64"
            tc_w = tmp_dir / "tc_words.datc64"
            ugp = tmp_dir / "uniquegoldprices.datc64"
            en_w.write_bytes(en_words_bytes)
            tc_w.write_bytes(tc_words_bytes)
            ugp.write_bytes(unique_gold_prices_bytes)
            cmd.extend([
                "--en-words", str(en_w),
                "--tc-words", str(tc_w),
                "--unique-gold-prices", str(ugp),
                "--patched-words", str(patched_words),
                "--words-game-path", BUNDLE_TC_WORDS,
            ])
        else:
            cmd.extend(["--no-uniques", "--preserve-words"])

        if not eff_tablets:
            cmd.append("--no-tablet-prices")
        if league:
            cmd.extend(["--league", league])
        if poe_ninja_league:
            cmd.extend(["--poe-ninja-league", poe_ninja_league])

        env = build_proxy_subprocess_env(proxy=proxy, no_proxy=no_proxy, config_path=config_path)

        proc = subprocess.run(
            cmd,
            cwd=str(config.PRICE_VENDOR_DIR),
            env=env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=240,
        )
        if proc.returncode != 0 or not patched_dat.is_file():
            err_tail = ((proc.stderr or "") + "\n" + (proc.stdout or "")).strip()[-1000:]
            raise RuntimeError(f"在线行情拉取失败（退出码={proc.returncode}）：{err_tail}")

        # Defense-in-depth: validate output zip never includes non-whitelisted / metadata/items paths
        if out_zip.is_file():
            safety.assert_zip_whitelisted(out_zip)

        summary = json.loads((out_dir / "summary.json").read_text(encoding="utf-8"))
        matched = int(summary.get("matched_items", 0))
        unique_patched_cnt = int(summary.get("unique_words_patched", 0))
        whole_tablets = summary.get("whole_tablets") or {}
        tablet_bases_cnt = len(whole_tablets.get("base_names") or [])
        tablet_uniques_cnt = len(whole_tablets.get("unique_names") or [])
        if enable_currency and matched <= 0:
            raise RuntimeError("在线行情返回 0 条匹配通货，已拒绝覆盖。")

        resolved_ninja_league = str(summary.get("poe_ninja_league") or summary.get("league") or "unknown")
        resolved_scout_league = str(summary.get("league") or "")
        display_rates = summary.get("display_rates_exalted") or {}
        div_ex = _normalize_rate_str(display_rates.get("divine") or summary.get("divine_price_exalted") or "")
        chaos_ex = _normalize_rate_str(display_rates.get("chaos") or "")

        prices_csv = out_dir / "prices.csv"
        if poe_ninja_league and resolved_ninja_league.casefold() != poe_ninja_league.casefold():
            raise RuntimeError("返回赛季与所选赛季不符，保留原行情")
        if enable_currency:
            prior = load_verified_season_price_cache(resolved_ninja_league, cache_root=cache_root)
            minimum = max(300, int((prior or {}).get("matched_items", 0) * 0.7))
            if (not prices_csv.is_file() or matched < minimum or resolved_ninja_league == "unknown"
                    or not (float(div_ex or 0) > float(chaos_ex or 0) > 0)):
                raise RuntimeError(f"行情不完整，匹配 {matched} 项，最低要求 {minimum}，已保留原数据")
        if (eff_uniques and unique_patched_cnt < 100) or (eff_tablets and tablet_bases_cnt < 4):
            raise RuntimeError("暗金或碑牌行情不完整，已保留原数据")
        anomalies: list[dict[str, Any]] = []
        if enable_currency and prices_csv.is_file():
            anomalies = sanitize_prices_csv_anomalies(
                prices_csv,
                en_baseitems_bytes=en_baseitems_bytes,
                divine_exalted=div_ex,
                chaos_exalted=chaos_ex,
            )
        if anomalies and enable_currency:
            # 若拦截并修正了极端异常报价，用清洗后的 prices.csv 重新生成 patched_baseitems_bytes，并重新叠加先驱碑牌
            patched_bytes, _rep = apply_prices_csv_to_baseitems_bytes(
                tc_baseitems_bytes,
                prices_csv,
                divine_exalted=div_ex,
                chaos_exalted=chaos_ex,
            )
            if eff_tablets and whole_tablets.get("base_prices"):
                patched_bytes, _ = price_builder_mod.price_tablet_names(
                    patched_bytes, whole_tablets["base_prices"]
                )
        else:
            patched_bytes = patched_dat.read_bytes()

        patched_words_bytes: bytes | None = None
        if patched_words.is_file():
            patched_words_bytes = patched_words.read_bytes()

        if enable_currency and prices_csv.is_file() and matched > 0:
            unique_detail_csv = out_dir / "unique_word_prices_detail.csv"
            unified_feed = out_dir / "unified_market_feed.json"
            save_verified_season_price_cache(
                league=resolved_ninja_league,
                scout_league=resolved_scout_league,
                prices_csv_path=prices_csv,
                divine_exalted=div_ex,
                chaos_exalted=chaos_ex,
                matched_items=matched,
                source_label="poe-ninja+poe2scout",
                cache_root=cache_root,
                unique_words_csv_path=unique_detail_csv if unique_detail_csv.is_file() else None,
                whole_tablets=whole_tablets,
                price_history_path=(out_dir / "price_history.json") if (out_dir / "price_history.json").is_file() else None,
                unified_feed_path=unified_feed if unified_feed.is_file() else None,
            )

        return {
            "patched_baseitems_bytes": patched_bytes,
            "patched_words_bytes": patched_words_bytes,
            "prices_csv_sha256": bundles.sha256_file(prices_csv) if enable_currency else "",
            "league": resolved_ninja_league,
            "scout_league": resolved_scout_league,
            "matched_items": matched,
            "unique_words_patched": unique_patched_cnt,
            "tablet_bases_patched": tablet_bases_cnt,
            "tablet_uniques_patched": tablet_uniques_cnt,
            "divine_exalted": div_ex,
            "chaos_exalted": chaos_ex,
            "fallback_matched_items": int(summary.get("fallback_matched_items", 0)),
            "anomalies_sanitized": anomalies,
            "used_cache": False,
            "layers": {
                "currency": enable_currency,
                "uniques": eff_uniques,
                "tablets": eff_tablets,
            },
            "summary": summary,
        }


def fetch_live_currency_prices(
    en_baseitems_bytes: bytes,
    tc_baseitems_bytes: bytes,
    *,
    league: str | None = None,
    poe_ninja_league: str | None = None,
    cache_root: Path = config.CACHE_DIR,
    proxy: str | None = None,
    no_proxy: bool = False,
) -> dict[str, Any]:
    """向后兼容封装：仅拉取通货/底材物价。"""
    return fetch_live_market_prices(
        en_baseitems_bytes,
        tc_baseitems_bytes,
        enable_currency=True,
        enable_uniques=False,
        enable_tablets=False,
        league=league,
        poe_ninja_league=poe_ninja_league,
        cache_root=cache_root,
        proxy=proxy,
        no_proxy=no_proxy,
    )


BUNDLE_AFFINITIES_EN = "data/balance/affinities.datc64"
BUNDLE_AFFINITIES_TC = "data/balance/traditional chinese/affinities.datc64"


def _affinities_has_untranslated_en(tc_aff: bytes, rule: dict[str, Any]) -> bool:
    """核验 TC 亲和表的文本列中确实存在至少 1 条规则表里的未译英文原串。"""
    try:
        anchors = {str(e.get("en") or "") for e in (rule.get("entries") or []) if e.get("en")}
        if not anchors:
            return False
        ref_cols = rule.get("ref_val_cols") or []
        preferred = int(ref_cols[0]) if ref_cols else None
        found = datc64.find_string_col_by_anchors(
            tc_aff, anchors, preferred_col=preferred, min_hits=1, strict_aligned=True
        )
        return found is not None
    except Exception:
        return False


def build_affinities_hotpatch_entry(en_aff: bytes | None, tc_aff: bytes | None) -> bytes | None:
    """P1-10 / P0-9 亲和补译热更新：构建补丁条目时顺带写入 affinities.datc64 的 97 条简中译名。

    1) 优先：用 assets/rules/missing_translations.json 的 affinities.datc64 规则，
       通过 datc64.apply_missing_translations 在当前 TC 表上「原地按列」安全补译 ——
       仅当表中仍存在严格等于英文原串的未译单元格时才产生新字节；已是中文则直接返回 None。
    2) 回退：规则缺失/无法原地补译时，才使用补丁底板 patches/1.0.1 中已补译的 affinities.datc64，
       但必须同时满足：① row_count 与 row_size（行宽）与当前 TC 表（及 EN 表）完全一致；
       ② 当前 TC 表的文本列中确实仍存在规则表里的未译英文原串（已全是中文则直接返回 None，
       绝不盲目整表覆盖）。

    P0-1（Round 4）：当 en_aff 存在但行数/行宽与 tc_aff 不一致时，立即返回 None ——
    严禁继续调用 apply_missing_translations 回退扫描 TC 表（曾把非对齐字节偏移 col=27 误判为
    字符串列并写坏数值列），也严禁跌落到路径 2 的底板整表覆盖。
    """
    if tc_aff is None:
        return None
    try:
        rc_t, rl_t, _ = datc64.parse_datc64(tc_aff)
    except Exception:
        return None

    # P0-1：EN 表存在时必须先校验 (row_count, row_size) 完全一致，否则立即安全拒绝
    if en_aff is not None:
        try:
            rc_en, rl_en, _ = datc64.parse_datc64(en_aff)
        except Exception:
            return None
        if rl_t <= 0 or rc_en != rc_t or rl_en != rl_t:
            return None

    rule: dict[str, Any] | None = None
    try:
        rules = json.loads((config.ASSETS_RULES_DIR / "missing_translations.json").read_text(encoding="utf-8"))
        rule = (rules.get("tables") or {}).get("affinities.datc64")
    except Exception:
        rule = None

    # 1) 优先：原地按列安全补译（仅英译中，占位符/已有中文绝不覆盖）
    if rule and en_aff is not None:
        try:
            new_b, _trep = datc64.apply_missing_translations("affinities.datc64", tc_aff, en_aff, rule)
            if new_b is None or new_b == tc_aff:
                return None  # 当前 TC 表已是中文 / 规则无可回填行：不生成补丁条目
            rc_n, rl_n, _ = datc64.parse_datc64(new_b)
            if rl_t > 0 and rc_n == rc_t and rl_n == rl_t:
                return new_b
        except Exception:
            pass

    # 2) 回退：补丁底板中已补译的资产（严格校验行数 + 行宽 + TC 表确实存在未译英文原串）
    try:
        if not rule or not _affinities_has_untranslated_en(tc_aff, rule):
            return None
        patch_idx = config.PATCH_DIR / "_.index.bin"
        if patch_idx.is_file():
            ext = bundles.extract_files_batch(patch_idx, [BUNDLE_AFFINITIES_TC], allow_missing=True)
            patched = ext.get(BUNDLE_AFFINITIES_TC)
            if patched:
                rc_p, rl_p, _ = datc64.parse_datc64(patched)
                rc_ok = (rl_p > 0 and rc_p == rc_t and rl_p == rl_t)
                if en_aff:
                    rc_en, rl_en, _ = datc64.parse_datc64(en_aff)
                    rc_ok = rc_ok and (rc_p == rc_en and rl_p == rl_en)
                if rc_ok and patched != tc_aff:
                    return patched
    except Exception:
        pass
    return None


def build_price_and_rumour_entries(
    index_bin: Path,
    *,
    buildid_key: str,
    tc_baseitems_override: bytes | None = None,
    tc_endgamemaps_override: bytes | None = None,
    tc_words_override: bytes | None = None,
    offline_prices_csv: Path | None = None,
    offline_uniques_prices: dict[str, Any] | None = None,
    offline_tablet_base_prices: dict[str, Any] | None = None,
    offline_tablet_unique_prices: dict[str, Any] | None = None,
    expected_league: str | None = None,
    confirm_cache_callback: Callable[[dict[str, Any]], bool] | None = None,
    cache_root: Path = config.CACHE_DIR,
    config_path: Path = config.CONFIG_PATH,
    include_island_rumours: bool | None = None,
    enable_currency: bool | None = None,
    enable_uniques: bool | None = None,
    enable_tablets: bool | None = None,
    save_clean_baseline: bool = True,
    force_online_failure_for_test: bool = False,
    proxy: str | None = None,
    no_proxy: bool = False,
) -> tuple[dict[str, bytes], dict[str, Any]]:
    """
    准备三项物价（通货/底材、暗金、整块碑牌）与岛屿传言（EndgameMaps）的待写入条目。
    - 三个物价开关默认均从 config.json 读取（默认 True），也可由调用方显式覆写
    - 仅修改白名单内的 baseitemtypes / words / endgamemaps 三表，绝不碰 metadata/items/
    """
    cfg = config.load_config(config_path)
    do_currency = bool(cfg.get("price_patch_currency", True)) if enable_currency is None else bool(enable_currency)
    do_uniques = bool(cfg.get("price_patch_uniques", True)) if enable_uniques is None else bool(enable_uniques)
    do_tablets = bool(cfg.get("price_patch_tablets", True)) if enable_tablets is None else bool(enable_tablets)
    do_rumours = bool(cfg.get("price_patch_island_rumours", True)) if include_island_rumours is None else bool(include_island_rumours)
    try:
        min_listings = max(1, int(cfg.get("unique_min_listing_count", 3)))
    except (TypeError, ValueError):
        min_listings = 3
    low_conf_mode = str(cfg.get("unique_low_confidence_mode", "tilde") or "tilde")

    req_files = [
        BUNDLE_EN_BASEITEMS,
        BUNDLE_TC_BASEITEMS,
        BUNDLE_TC_ENDGAMEMAPS,
        BUNDLE_EN_WORDS,
        BUNDLE_TC_WORDS,
        BUNDLE_UNIQUE_GOLD_PRICES,
        BUNDLE_AFFINITIES_EN,
        BUNDLE_AFFINITIES_TC,
    ]
    extracted = bundles.extract_files_batch(index_bin, req_files, allow_missing=True)
    tc_bi = tc_baseitems_override if tc_baseitems_override is not None else extracted.get(BUNDLE_TC_BASEITEMS)
    en_bi = extracted.get(BUNDLE_EN_BASEITEMS)
    tc_em = tc_endgamemaps_override if tc_endgamemaps_override is not None else extracted.get(BUNDLE_TC_ENDGAMEMAPS)
    tc_words = tc_words_override if tc_words_override is not None else extracted.get(BUNDLE_TC_WORDS)
    en_words = extracted.get(BUNDLE_EN_WORDS)
    ugp_bytes = extracted.get(BUNDLE_UNIQUE_GOLD_PRICES)
    if tc_bi is None:
        raise RuntimeError(f"无法从当前游戏提取 {BUNDLE_TC_BASEITEMS}")

    if save_clean_baseline:
        maybe_save_clean_price_baseline(buildid_key, tc_bi, tc_em, tc_words, cache_root=cache_root)

    entries_to_write: dict[str, bytes] = {}
    price_info: dict[str, Any] = {}
    # 亲和补译热更新（P1-10）：构建补丁条目时顺带带上 affinities.datc64 的 97 条简中译名
    try:
        _aff_entry = build_affinities_hotpatch_entry(
            extracted.get(BUNDLE_AFFINITIES_EN), extracted.get(BUNDLE_AFFINITIES_TC)
        )
        if _aff_entry is not None:
            entries_to_write[BUNDLE_AFFINITIES_TC] = _aff_entry
    except Exception:
        pass

    has_offline = (
        offline_prices_csv is not None
        or offline_uniques_prices is not None
        or offline_tablet_base_prices is not None
        or offline_tablet_unique_prices is not None
    )

    if has_offline:
        working_bi = tc_bi
        bi_changed = False
        rep: dict[str, Any] = {}
        if offline_prices_csv is not None:
            working_bi, rep = apply_prices_csv_to_baseitems_bytes(working_bi, offline_prices_csv)
            bi_changed = True
        tablet_base_rows: list[dict[str, str]] = []
        if offline_tablet_base_prices:
            norm_tb: dict[str, dict[str, Any]] = {}
            for k, v in offline_tablet_base_prices.items():
                if isinstance(v, dict):
                    item = dict(v)
                    item.setdefault("metadata_path", k)
                    norm_tb[k] = item
                elif v:
                    norm_tb[k] = {"metadata_path": k, "price": str(v)}
            working_bi, tablet_base_rows = price_builder_mod.price_tablet_names(
                working_bi, norm_tb
            )
            if tablet_base_rows:
                bi_changed = True
        if bi_changed:
            entries_to_write[BUNDLE_TC_BASEITEMS] = working_bi

        unique_words_patched = 0
        if (offline_uniques_prices or offline_tablet_unique_prices) and tc_words and en_words and ugp_bytes:
            with tempfile.TemporaryDirectory(prefix="poe2_offline_words_") as td:
                tdp = Path(td)
                p_ugp = tdp / "ugp.datc64"
                p_enw = tdp / "en_words.datc64"
                p_tcw = tdp / "tc_words.datc64"
                p_outw = tdp / "out_words.datc64"
                p_ugp.write_bytes(ugp_bytes)
                p_enw.write_bytes(en_words)
                p_tcw.write_bytes(tc_words)
                uniques_map = price_builder_mod.load_unique_names(p_ugp, p_enw, p_tcw)
                unique_words_patched, _u_rows, _u_miss = price_builder_mod.patch_unique_word_prices(
                    p_tcw,
                    uniques_map,
                    offline_uniques_prices or {},
                    p_outw,
                    label_mode="bracket",
                    tablet_prices=offline_tablet_unique_prices,
                    unique_min_listing_count=min_listings,
                    unique_low_confidence_mode=low_conf_mode,
                )
                if p_outw.is_file():
                    entries_to_write[BUNDLE_TC_WORDS] = p_outw.read_bytes()

        price_info = {
            "mode": "local_csv",
            "matched_items": int(rep.get("patched_names", 0)),
            "unique_words_patched": unique_words_patched,
            "tablet_bases_patched": len(tablet_base_rows),
            "used_cache": False,
            "layers": {
                "currency": offline_prices_csv is not None,
                "uniques": bool(offline_uniques_prices),
                "tablets": bool(offline_tablet_base_prices or offline_tablet_unique_prices),
            },
            "report": rep,
        }
    elif not (do_currency or do_uniques or do_tablets):
        price_info = {
            "mode": "disabled",
            "matched_items": 0,
            "unique_words_patched": 0,
            "tablet_bases_patched": 0,
            "used_cache": False,
            "layers": {"currency": False, "uniques": False, "tablets": False},
        }
    else:
        saved_league = str(expected_league or cfg.get("last_known_league") or "").strip()
        try:
            if force_online_failure_for_test:
                raise RuntimeError("模拟所有在线行情源不可达（断网测试）")
            if en_bi is None:
                raise RuntimeError(f"缺少英文底表 {BUNDLE_EN_BASEITEMS}，无法匹配国际服在线行情")
            live = fetch_live_market_prices(
                en_bi,
                tc_bi,
                en_words_bytes=en_words,
                tc_words_bytes=tc_words,
                unique_gold_prices_bytes=ugp_bytes,
                enable_currency=do_currency,
                enable_uniques=do_uniques,
                enable_tablets=do_tablets,
                unique_min_listing_count=min_listings,
                unique_low_confidence_mode=low_conf_mode,
                poe_ninja_league=expected_league,
                cache_root=cache_root,
                config_path=config_path,
                proxy=proxy,
                no_proxy=no_proxy,
            )
            if live["patched_baseitems_bytes"] != tc_bi:
                entries_to_write[BUNDLE_TC_BASEITEMS] = live["patched_baseitems_bytes"]
            if live.get("patched_words_bytes") is not None and live["patched_words_bytes"] != tc_words:
                entries_to_write[BUNDLE_TC_WORDS] = live["patched_words_bytes"]
            # 重新读取最新 config.json 并仅更新赛季键，避免耗时网络请求期间覆盖并发写入的用户配置
            config.update_config(
                {
                    "last_known_league": live["league"],
                    "last_scout_league": live["scout_league"],
                },
                config_path=config_path,
            )
            price_info = {
                "mode": "online",
                "league": live["league"],
                "prices_csv_sha256": live.get("prices_csv_sha256"),
                "matched_items": live["matched_items"],
                "unique_words_patched": live["unique_words_patched"],
                "tablet_bases_patched": live["tablet_bases_patched"],
                "tablet_uniques_patched": live["tablet_uniques_patched"],
                "fallback_matched_items": live["fallback_matched_items"],
                "divine_exalted": live["divine_exalted"],
                "chaos_exalted": live["chaos_exalted"],
                "anomalies_sanitized": live.get("anomalies_sanitized", []),
                "layers": live["layers"],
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
            matched_offline = 0
            if do_currency:
                patched_bi, rep = apply_prices_csv_to_baseitems_bytes(
                    tc_bi,
                    Path(cached["prices_csv_path"]),
                    divine_exalted=_normalize_rate_str(cached.get("divine_exalted", "")),
                    chaos_exalted=_normalize_rate_str(cached.get("chaos_exalted", "")),
                )
                matched_offline = int(rep.get("patched_names", 0))
                if patched_bi != tc_bi:
                    entries_to_write[BUNDLE_TC_BASEITEMS] = patched_bi
            price_info = {
                "mode": "offline_same_season_cache",
                "league": cached["league"],
                "cache_fetched_at": cached["fetched_at"],
                "matched_items": matched_offline,
                "divine_exalted": _normalize_rate_str(cached.get("divine_exalted", "")),
                "chaos_exalted": _normalize_rate_str(cached.get("chaos_exalted", "")),
                "layers": {"currency": do_currency, "uniques": False, "tablets": False},
                "used_cache": True,
                "online_error": str(online_exc),
            }

    # 岛屿传言层（兼容则打，大更新结构不兼容则安全跳过并提示）
    rumour_info: dict[str, Any] = {"status": "disabled"}
    if do_rumours:
        if tc_em is None:
            rumour_info = {"status": "skipped_missing", "reason": f"未在游戏索引中找到 {BUNDLE_TC_ENDGAMEMAPS}"}
        else:
            patched_em, rumour_info = apply_island_rumour_safe(tc_em)
            if patched_em is not None and patched_em != tc_em:
                entries_to_write[BUNDLE_TC_ENDGAMEMAPS] = patched_em

    out_meta: dict[str, Any] = {
        "status": "ready",
        "price": price_info,
        "island_rumours": rumour_info,
    }
    if not save_clean_baseline:
        out_meta["_clean_tc_bi"] = tc_bi
        out_meta["_clean_tc_em"] = tc_em
        out_meta["_clean_tc_words"] = tc_words
    return entries_to_write, out_meta


def update_daily_prices(
    game_dir: Path,
    *,
    backup_root: Path = config.BACKUPS_DIR,
    cache_root: Path = config.CACHE_DIR,
    config_path: Path = config.CONFIG_PATH,
    offline_prices_csv: Path | None = None,
    offline_uniques_prices: dict[str, Any] | None = None,
    offline_tablet_base_prices: dict[str, Any] | None = None,
    offline_tablet_unique_prices: dict[str, Any] | None = None,
    expected_league: str | None = None,
    confirm_cache_callback: Callable[[dict[str, Any]], bool] | None = None,
    include_island_rumours: bool | None = None,
    enable_currency: bool | None = None,
    enable_uniques: bool | None = None,
    enable_tablets: bool | None = None,
    prices_only: bool = False,
    before_write: Callable[[dict[str, Any]], None] | None = None,
    skip_backup: bool = False,
    process_names_override: Iterable[str] | None = None,
    force_online_failure_for_test: bool = False,
    proxy: str | None = None,
    no_proxy: bool = False,
) -> dict[str, Any]:
    """每日一键更新三项实时物价（通货/暗金/整块碑牌，`物品名 [价格]` 跟随物品名字色）+ 岛屿传言。"""
    game_dir = Path(game_dir).resolve()
    safety.assert_safe_to_write(game_dir, process_names_override=process_names_override)

    ver = config.detect_game_version(game_dir)
    buildid_key = ver.buildid_key
    index_bin = game_dir / "Bundles2" / "_.index.bin"

    entries, meta = build_price_and_rumour_entries(
        index_bin,
        buildid_key=buildid_key,
        offline_prices_csv=offline_prices_csv,
        offline_uniques_prices=offline_uniques_prices,
        offline_tablet_base_prices=offline_tablet_base_prices,
        offline_tablet_unique_prices=offline_tablet_unique_prices,
        expected_league=expected_league,
        confirm_cache_callback=confirm_cache_callback,
        cache_root=cache_root,
        config_path=config_path,
        include_island_rumours=False if prices_only else include_island_rumours,
        enable_currency=enable_currency,
        enable_uniques=enable_uniques,
        enable_tablets=enable_tablets,
        save_clean_baseline=False,
        force_online_failure_for_test=force_online_failure_for_test,
        proxy=proxy,
        no_proxy=no_proxy,
    )
    if prices_only:
        entries = {k: v for k, v in entries.items() if k in (BUNDLE_TC_BASEITEMS, BUNDLE_TC_WORDS)}
    clean_bi = meta.pop("_clean_tc_bi", None)
    clean_em = meta.pop("_clean_tc_em", None)
    clean_words = meta.pop("_clean_tc_words", None)
    if meta.get("status") != "ready":
        return meta
    if before_write is not None:
        before_write(meta["price"])
    if not entries:
        updated_at = datetime.now().isoformat(timespec="seconds")
        try:
            pinfo = meta["price"]
            save_price_layer_state(
                {
                    "updated_at": updated_at,
                    "cleared": False,
                    "buildid_key": buildid_key,
                    "league": pinfo.get("league"),
                    "divine_exalted": pinfo.get("divine_exalted"),
                    "chaos_exalted": pinfo.get("chaos_exalted"),
                    "matched_items": pinfo.get("matched_items", 0),
                    "unique_words_patched": pinfo.get("unique_words_patched", 0),
                    "tablet_bases_patched": pinfo.get("tablet_bases_patched", 0),
                    "tablet_uniques_patched": pinfo.get("tablet_uniques_patched", 0),
                    "layers": pinfo.get("layers", {}),
                },
                cache_root=cache_root,
            )
        except Exception:
            pass
        return {
            "status": "ok",
            "unchanged": True,
            "updated_at": updated_at,
            "version": ver.to_dict(),
            "price": meta["price"],
            "island_rumours": meta["island_rumours"],
            "transaction": {"status": "noop", "written_files": [], "backup": None},
        }

    tx = bundles.apply_patch_entries_transactional(
        game_dir,
        entries,
        operation_name="daily_price_update",
        backup_root=backup_root,
        skip_backup=skip_backup,
        process_names_override=process_names_override,
    )
    # 事务成功落盘后再缓存洁净无物价基线与快照时间
    try:
        maybe_save_clean_price_baseline(
            buildid_key, clean_bi, clean_em, clean_words, cache_root=cache_root
        )
    except Exception:
        pass
    updated_at = datetime.now().isoformat(timespec="seconds")
    try:
        pinfo = meta["price"]
        save_price_layer_state(
            {
                "updated_at": updated_at,
                "cleared": False,
                "buildid_key": buildid_key,
                "league": pinfo.get("league"),
                "divine_exalted": pinfo.get("divine_exalted"),
                "chaos_exalted": pinfo.get("chaos_exalted"),
                "matched_items": pinfo.get("matched_items", 0),
                "unique_words_patched": pinfo.get("unique_words_patched", 0),
                "tablet_bases_patched": pinfo.get("tablet_bases_patched", 0),
                "tablet_uniques_patched": pinfo.get("tablet_uniques_patched", 0),
                "layers": pinfo.get("layers", {}),
            },
            cache_root=cache_root,
        )
    except Exception:
        pass
    return {
        "status": "ok",
        "updated_at": updated_at,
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
    prices_only: bool = False,
    process_names_override: Iterable[str] | None = None,
) -> dict[str, Any]:
    """
    仅清除三项物价（通货/暗金/碑牌）与岛屿传言层（完整保留汉化与字体）。
    若本地缓存的同版本三表洁净基线与语义剥离结果 100% 吻合，则三张表均字节级无损还原。
    """
    game_dir = Path(game_dir).resolve()
    safety.assert_safe_to_write(game_dir, process_names_override=process_names_override)

    ver = config.detect_game_version(game_dir)
    buildid_key = ver.buildid_key
    index_bin = game_dir / "Bundles2" / "_.index.bin"

    extracted = bundles.extract_files_batch(
        index_bin,
        [BUNDLE_TC_BASEITEMS, BUNDLE_TC_ENDGAMEMAPS, BUNDLE_TC_WORDS],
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

    tc_em = None if prices_only else extracted.get(BUNDLE_TC_ENDGAMEMAPS)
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

    tc_words = extracted.get(BUNDLE_TC_WORDS)
    if tc_words is not None:
        stripped_w, cnt_w = strip_prices_from_words_bytes(tc_words)
        restored_exact_w = False
        clean_w_path = bdir / "words.clean.datc64"
        if clean_w_path.is_file():
            saved_clean_w = clean_w_path.read_bytes()
            if _same_words_clean_baseline(saved_clean_w, stripped_w):
                stripped_w = saved_clean_w
                restored_exact_w = True
        if stripped_w != tc_words:
            entries[BUNDLE_TC_WORDS] = stripped_w
        cleaned_summary["words"] = {
            "cleaned_names": cnt_w,
            "restored_exact_clean_bytes": restored_exact_w,
            "sha256": bundles.sha256_bytes(stripped_w),
        }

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
    try:
        save_price_layer_state(
            {"updated_at": None, "cleared": True, "cleared_at": datetime.now().isoformat(timespec="seconds")},
            cache_root=cache_root,
        )
    except Exception:
        pass
    return {
        "status": "cleared",
        "cleaned": cleaned_summary,
        "transaction": tx,
    }

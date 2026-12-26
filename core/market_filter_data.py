"""
POE2 每日动态物价过滤器 — 多源行情聚合、防刷单清洗、传奇纯度分流与缓存引擎。

数据源分工（零官方市集限流，全量约 10 秒）：
  1. 通货 / 材料 / 石板 / 宝石：优先复用同赛季刚同步的 price_cache 或直连 poe.ninja + poe2scout；
  2. 全 8 类传奇装备（保留完整 baseType + listingCount + variant_count）：poe.ninja Stash Item API
     （缺失回退 poe2scout），用于「纯高价 vs 抽奖多传奇」纯度分流与机会石白底自动反推；
  3. 全服市集做装底材（760+ 普通白底 + 520+ 卓越底材）：直连 poe2way.com/market/bases 与
     ?kind=exceptional_normal（仅 2 次 HTTP GET ~3 秒），提取 p25Ex 保守分位价 + 挂单量护栏 +
     物等单调性防刷单清洗；不可达时自动回退同赛季本地缓存，另支持 --trade-fallback 可选保守采样。
"""
from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Callable, Iterator

from . import config, updater

if str(config.PRICE_VENDOR_DIR) not in sys.path:
    sys.path.insert(0, str(config.PRICE_VENDOR_DIR))

import build_poe2scout_price_patch as price_builder_mod  # noqa: E402
from price_sources.http_client import RetryingRequests  # noqa: E402
from price_sources.league import resolve_current_leagues  # noqa: E402

POE2WAY_NORMAL_BASES_URL = "https://www.poe2way.com/market/bases"
POE2WAY_EXCEPTIONAL_BASES_URL = "https://www.poe2way.com/market/bases?kind=exceptional_normal"
TRADE2_SEARCH_URL_TMPL = "https://www.pathofexile.com/api/trade2/search/poe2/{league}"
TRADE2_FETCH_URL_TMPL = "https://www.pathofexile.com/api/trade2/fetch/{ids}?query={query_id}"

MARKET_CACHE_DIRNAME = "market_filter_cache"
MARKET_SNAPSHOT_FILENAME = "market_snapshot.json"
BUNDLED_MARKET_SNAPSHOT_FILENAME = "market_filter_snapshot.json"
CONFIG_FILENAME = "market_filter_config.json"
USER_OVERRIDES_FILENAME = "market_filter_overrides.json"

TIER_ORDER: tuple[str, ...] = ("E", "D", "C", "B", "A", "S", "S+")
TIER_RANK: dict[str, int] = {name: idx for idx, name in enumerate(TIER_ORDER)}

_NEXT_F_PUSH_RE = re.compile(r'self\.__next_f\.push\(\[1,"((?:\\.|[^"\\])*)"\]\)')
_BAND_MIN_ILVL: dict[str, int] = {
    "<75": 1,
    "75-79": 75,
    "80": 80,
    "81": 81,
    "82": 82,
    "83+": 83,
}


def _league_slug(name: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "_", (name or "").strip().lower()).strip("_")
    return cleaned or "unknown"


def _safe_float(val: Any, default: float = 0.0) -> float:
    try:
        f = float(val)
        return f if f == f else default
    except (TypeError, ValueError):
        return default


def _safe_int(val: Any, default: int = 0) -> int:
    try:
        return int(float(val))
    except (TypeError, ValueError):
        return default


def _deep_merge_dict(base: dict[str, Any], patch: dict[str, Any]) -> dict[str, Any]:
    out = dict(base)
    for k, v in patch.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge_dict(out[k], v)
        else:
            out[k] = v
    return out


# =============================================================================
# 1. 配置与用户自定义覆盖加载（支持独立 overrides 文件，工具箱更新不覆盖用户自调）
# =============================================================================
def load_market_filter_config(
    assets_dir: Path = config.ASSETS_FILTER_DIR,
    *,
    data_dir: Path | None = None,
) -> dict[str, Any]:
    cfg_path = Path(assets_dir) / CONFIG_FILENAME
    if not cfg_path.is_file():
        raise FileNotFoundError(f"缺少每日物价过滤配置：{cfg_path}")
    cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    if not isinstance(cfg, dict) or not isinstance(cfg.get("tiers"), list):
        raise ValueError(f"market_filter_config.json 格式无效：{cfg_path}")

    ov_root = Path(data_dir) if data_dir is not None else config.DATA_DIR
    ov_path = ov_root / USER_OVERRIDES_FILENAME
    if ov_path.is_file():
        try:
            user_ov = json.loads(ov_path.read_text(encoding="utf-8"))
            if isinstance(user_ov, dict):
                if "overrides" in user_ov and isinstance(user_ov["overrides"], dict):
                    cfg["overrides"] = _deep_merge_dict(cfg.get("overrides") or {}, user_ov["overrides"])
                else:
                    cfg["overrides"] = _deep_merge_dict(cfg.get("overrides") or {}, user_ov)
        except Exception:
            pass
    return cfg


def load_valid_basetypes(assets_dir: Path = config.ASSETS_FILTER_DIR) -> tuple[set[str], dict[str, str]]:
    """返回 (valid_en_names, en_by_metadata)；优先复用 assets/price/item_metadata_map.json（CLI 便携版必带）。"""
    for cand in (config.ASSETS_PRICE_DIR / "item_metadata_map.json", Path(assets_dir) / "item_metadata_map.json"):
        if cand.is_file():
            raw = json.loads(cand.read_text(encoding="utf-8"))
            en_by_meta = dict(raw.get("en_by_metadata") or {})
            return set(en_by_meta.values()), en_by_meta
    return set(), {}


# =============================================================================
# 2. 神圣比例锚定 + 混沌下限 6 阶定档引擎
# =============================================================================
def compute_tier_cutoffs_exalted(
    divine_exalted: float,
    chaos_exalted: float,
    cfg: dict[str, Any],
) -> dict[str, float]:
    """
    结合实时神圣/混沌汇率与配置比例计算 S+ / S / A / B / C / D 的 Exalted 门槛。
    公式：cutoff_ex(tier) = max(divine_ratio * divine_ex, min_chaos * chaos_ex)
    """
    div_ex = max(float(divine_exalted or 0.0), 10.0)
    chaos_ex = max(float(chaos_exalted or 0.0), 0.5)
    vt = dict(cfg.get("value_tiers") or {})
    ov_th = (cfg.get("overrides") or {}).get("thresholds") or {}
    if isinstance(ov_th, dict):
        vt = _deep_merge_dict(vt, ov_th)

    cutoffs: dict[str, float] = {}
    for tname in ("S+", "S", "A", "B", "C", "D"):
        spec = vt.get(tname) or {}
        d_ratio = _safe_float(spec.get("divine_ratio"), 0.0)
        min_c = _safe_float(spec.get("min_chaos"), 0.0)
        cutoffs[tname] = max(d_ratio * div_ex, min_c * chaos_ex)
    return cutoffs


def classify_price_tier(price_exalted: float, cutoffs_ex: dict[str, float]) -> str:
    val = _safe_float(price_exalted, 0.0)
    for tname in ("S+", "S", "A", "B", "C", "D"):
        if val >= float(cutoffs_ex.get(tname, 1e18)):
            return tname
    return "E"


def tier_at_least(tier: str, floor_tier: str) -> bool:
    return TIER_RANK.get(tier, 0) >= TIER_RANK.get(floor_tier, 0)


def downgrade_tier(tier: str, steps: int = 1) -> str:
    idx = TIER_RANK.get(tier, 0)
    return TIER_ORDER[max(0, idx - steps)]


def cap_tier(tier: str, max_tier: str) -> str:
    if TIER_RANK.get(tier, 0) > TIER_RANK.get(max_tier, 0):
        return max_tier
    return tier


# =============================================================================
# 3. poe2way.com/market/bases 秒级全底材抓取与防刷单解析
# =============================================================================
def _build_urllib_opener(
    *,
    config_path: Path = config.CONFIG_PATH,
    proxy: str | None = None,
    no_proxy: bool = False,
) -> urllib.request.OpenerDirector:
    eff_proxy = updater.DIRECT_PROXY_SENTINEL if no_proxy else proxy
    settings = updater.get_update_settings(config_path=config_path, proxy_override=eff_proxy)
    return updater._build_opener(
        str(settings.get("proxy") or ""),
        no_proxy=bool(settings.get("no_proxy", False)),
    )


def _fetch_text_url(
    url: str,
    *,
    opener: urllib.request.OpenerDirector,
    timeout: int = 20,
    max_bytes: int = 8_000_000,
    max_retries: int = 3,
) -> str:
    last_exc: Exception | None = None
    for attempt in range(max(1, max_retries)):
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": (
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                ),
                "Accept": "text/html,application/json;q=0.9,*/*;q=0.8",
                "Accept-Language": "en-US,en;q=0.9",
                "Connection": "close",
            },
        )
        try:
            with opener.open(req, timeout=timeout) as resp:
                raw = resp.read(max_bytes)
            return raw.decode("utf-8", errors="replace")
        except urllib.error.HTTPError as exc:
            last_exc = exc
            if exc.code in (400, 401, 403, 404):
                raise
        except Exception as exc:
            last_exc = exc
        if attempt + 1 < max_retries:
            time.sleep(0.8 * (attempt + 1))
    assert last_exc is not None
    raise last_exc


def parse_poe2way_bases_html(html: str) -> dict[str, Any]:
    """
    无损解析 poe2way.com/market/bases 的 Next.js RSC 数据流，提取：
      - league_name: 当前激活赛季名
      - ex_per_div: poe2way 记录的 1D 折合崇高数
      - rows: 全量底材数组（含 baseKey / cls / bands / variants / qualities / totalListings）
    """
    if not html or len(html) < 5000:
        raise ValueError("poe2way 返回页面内容过短或为空")

    chunks: list[str] = []
    for m in _NEXT_F_PUSH_RE.finditer(html):
        try:
            chunks.append(json.loads('"' + m.group(1) + '"'))
        except Exception:
            continue
    joined = "".join(chunks)
    if not joined:
        raise ValueError("poe2way 页面未找到 Next.js RSC 数据载荷")

    dec = json.JSONDecoder()
    m_rows = re.search(r'\[\s*\{\s*"baseKey"\s*:', joined)
    if not m_rows:
        raise ValueError("poe2way 页面未找到底材 rows 数组（页面结构可能已变更）")
    rows, _ = dec.raw_decode(joined, m_rows.start())
    if not isinstance(rows, list) or len(rows) < 50:
        raise ValueError(f"poe2way 解析底材数量异常：{len(rows) if isinstance(rows, list) else type(rows)}")

    league_name = ""
    m_l = re.search(r'"league"\s*:\s*\{', joined)
    if m_l:
        try:
            l_obj, _ = dec.raw_decode(joined, m_l.end() - 1)
            if isinstance(l_obj, dict):
                league_name = str(l_obj.get("name") or "").strip()
        except Exception:
            pass
    if not league_name:
        m_ls = re.search(r'"leagues"\s*:\s*\[', joined)
        if m_ls:
            try:
                ls_obj, _ = dec.raw_decode(joined, m_ls.end() - 1)
                if isinstance(ls_obj, list):
                    for item in ls_obj:
                        if isinstance(item, dict) and item.get("active") and not item.get("isHardcore"):
                            league_name = str(item.get("name") or "").strip()
                            break
            except Exception:
                pass

    ex_per_div = 0.0
    m_ex = re.search(r'"exPerDiv"\s*:\s*([0-9]+(?:\.[0-9]+)?)', joined)
    if m_ex:
        ex_per_div = _safe_float(m_ex.group(1), 0.0)

    return {
        "league": league_name,
        "ex_per_div": ex_per_div,
        "rows": rows,
    }


def _extract_normal_base_entries(
    rows: list[dict[str, Any]],
    cfg: dict[str, Any],
    valid_en: set[str],
) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    """
    从 poe2way normal rows 提取高置信度、抗刷单的普通装备底材条目 + 特殊非装备条目（如试炼币/咒符）。
    - 强制剔除 <75 / 75-79 剧情刷单占位底材（仅允许 80/81/82/83+）；
    - 优先取 sockets==0 变体价格，避免被多孔价抬高普通白底；
    - 执行物等单调性护栏：低物等不应显著高于高物等（高物等挂单 >= 5 时封顶）。
    """
    guard = cfg.get("base_pricing_guardrails") or {}
    price_stat = str(guard.get("price_stat") or "p25Ex")
    min_listings = int(guard.get("min_listings", 3))
    allowed_bands = tuple(guard.get("allowed_normal_bands") or ("80", "81", "82", "83+"))
    excluded_cls = set(guard.get("excluded_equipment_classes") or ())
    enforce_mono = bool(guard.get("enforce_ilvl_monotonicity", True))
    mono_min_hi = int(guard.get("monotonicity_min_higher_listings", 5))

    entries: list[dict[str, Any]] = []
    special_non_equip: dict[str, dict[str, Any]] = {}

    for row in rows:
        if not isinstance(row, dict):
            continue
        base_key = str(row.get("baseKey") or row.get("nameEn") or "").strip()
        if not base_key:
            continue
        if valid_en and base_key not in valid_en:
            continue
        cls_name = str(row.get("cls") or "").strip().lower()
        total_listings = _safe_int(row.get("totalListings"), 0)
        bands = row.get("bands") or {}
        if not isinstance(bands, dict):
            continue

        # 特殊非装备（试炼币 / 咒符等）单独记账，不混入普通装备做装底材
        if cls_name in ("trial-coins", "charms"):
            best_ex = 0.0
            best_pl = 0
            for bk, bv in bands.items():
                if not isinstance(bv, dict):
                    continue
                pl = _safe_int(bv.get("priceListings"), 0)
                px = _safe_float(bv.get(price_stat), 0.0)
                if pl >= min_listings and px > best_ex:
                    best_ex = px
                    best_pl = pl
            if best_ex > 0:
                special_non_equip[base_key] = {
                    "base_type": base_key,
                    "cls": cls_name,
                    "price_exalted": round(best_ex, 2),
                    "listings": best_pl,
                    "total_listings": total_listings,
                }
            continue

        if cls_name in excluded_cls or not cls_name:
            continue

        band_prices: dict[str, dict[str, Any]] = {}
        for bk in allowed_bands:
            bv = bands.get(bk)
            if not isinstance(bv, dict):
                continue
            variants = bv.get("variants") or []
            s0 = next((v for v in variants if isinstance(v, dict) and _safe_int(v.get("sockets"), -1) == 0), None)
            src = s0 if s0 is not None else bv
            pl = _safe_int(src.get("priceListings"), 0)
            px = _safe_float(src.get(price_stat), 0.0)
            med = _safe_float(src.get("medianEx"), 0.0)
            if pl < min_listings or px <= 0:
                continue
            band_prices[bk] = {
                "band": bk,
                "min_ilvl": _BAND_MIN_ILVL.get(bk, 80),
                "price_exalted": px,
                "median_exalted": med,
                "listings": pl,
                "total_listings": total_listings,
            }

        if not band_prices:
            continue

        # 物等单调性防刷单护栏（从高物等 83+ 往 80 扫，高物等有充分样本时封顶低物等异常暴涨）
        if enforce_mono:
            ordered = sorted(band_prices.values(), key=lambda x: x["min_ilvl"], reverse=True)
            cap_px: float | None = None
            for item in ordered:
                if cap_px is not None and item["price_exalted"] > cap_px * 1.15:
                    item["price_exalted"] = cap_px
                    item["monotonicity_capped"] = True
                if item["listings"] >= mono_min_hi:
                    if cap_px is None or item["price_exalted"] < cap_px:
                        cap_px = item["price_exalted"]

        for item in band_prices.values():
            entries.append({
                "base_type": base_key,
                "cls": cls_name,
                "band": item["band"],
                "min_ilvl": item["min_ilvl"],
                "price_exalted": round(item["price_exalted"], 2),
                "median_exalted": round(item["median_exalted"], 2),
                "listings": item["listings"],
                "total_listings": item["total_listings"],
            })

    return entries, special_non_equip


def _infer_cls_from_base_id(base_id: str) -> str:
    bid = (base_id or "").lower()
    if "/traps/" in bid:
        return "traps"
    if "/bows/" in bid:
        return "bows"
    if "/crossbows/" in bid:
        return "crossbows"
    if "/bodyarmours/" in bid:
        return "body-armours"
    if "/helmets/" in bid:
        return "helmets"
    if "/gloves/" in bid:
        return "gloves"
    if "/boots/" in bid:
        return "boots"
    if "/shields/" in bid or "/bucklers/" in bid:
        return "shields"
    if "/foci/" in bid:
        return "foci"
    if "/wands/" in bid:
        return "wands"
    if "/sceptres/" in bid:
        return "sceptres"
    if "/staves/" in bid:
        return "staves"
    if "/quarterstaves/" in bid:
        return "quarterstaves"
    if "/daggers/" in bid:
        return "daggers"
    if "/spears/" in bid:
        return "spears"
    if "/twohandswords/" in bid:
        return "two-hand-swords"
    if "/onehandswords/" in bid:
        return "one-hand-swords"
    if "/twohandmaces/" in bid:
        return "two-hand-maces"
    if "/onehandmaces/" in bid:
        return "one-hand-maces"
    if "/talismans/" in bid:
        return "talismans"
    return ""


def _extract_exceptional_base_entries(
    rows: list[dict[str, Any]],
    cfg: dict[str, Any],
    valid_en: set[str],
) -> list[dict[str, Any]]:
    """
    从 poe2way exceptional_normal rows 分别提取：
      - 额外插槽变体（2H/Body 需 >=3 孔，1H/头手鞋盾需 >=2 孔，避免普通常规孔数误当卓越！）
      - 超品质变体（Quality >= 24 / Quality >= 27）
    """
    guard = cfg.get("base_pricing_guardrails") or {}
    price_stat = str(guard.get("price_stat") or "p25Ex")
    min_listings = int(guard.get("min_listings", 3))
    low_band_min_listings = int(guard.get("exceptional_low_band_min_listings", 5))
    allowed_bands = tuple(guard.get("allowed_exceptional_bands") or ("75-79", "80", "81", "82", "83+"))
    two_hand_body = set(guard.get("two_hand_body_classes") or ())
    enforce_mono = bool(guard.get("enforce_ilvl_monotonicity", True))
    mono_min_hi = int(guard.get("monotonicity_min_higher_listings", 5))

    entries: list[dict[str, Any]] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        base_key = str(row.get("baseKey") or row.get("nameEn") or "").strip()
        if not base_key:
            continue
        if valid_en and base_key not in valid_en:
            continue
        cls_name = str(row.get("cls") or "").strip().lower() or _infer_cls_from_base_id(str(row.get("baseId") or ""))
        total_listings = _safe_int(row.get("totalListings"), 0)
        bands = row.get("bands") or {}
        if not isinstance(bands, dict):
            continue

        min_extra_sockets = 3 if cls_name in two_hand_body else 2
        # 按维度键 (kind, threshold) 聚合，方便执行物等单调性校验
        by_dim: dict[tuple[str, int], dict[str, dict[str, Any]]] = {}

        for bk in allowed_bands:
            bv = bands.get(bk)
            if not isinstance(bv, dict):
                continue
            req_pl = low_band_min_listings if bk == "75-79" else min_listings
            ilvl_min = _BAND_MIN_ILVL.get(bk, 80)

            for var in (bv.get("variants") or []):
                if not isinstance(var, dict):
                    continue
                socks = _safe_int(var.get("sockets"), 0)
                if socks < min_extra_sockets:
                    continue
                pl = _safe_int(var.get("priceListings"), 0)
                px = _safe_float(var.get(price_stat), 0.0)
                if pl < req_pl or px <= 0:
                    continue
                dim = ("sockets", socks)
                by_dim.setdefault(dim, {})[bk] = {
                    "base_type": base_key,
                    "cls": cls_name,
                    "kind": "sockets",
                    "sockets": socks,
                    "min_quality": 0,
                    "band": bk,
                    "min_ilvl": ilvl_min,
                    "price_exalted": px,
                    "listings": pl,
                    "total_listings": total_listings,
                }

            for qv in (bv.get("qualities") or []):
                if not isinstance(qv, dict):
                    continue
                mq = _safe_int(qv.get("minQuality"), 0)
                if mq < 21:
                    continue
                pl = _safe_int(qv.get("priceListings"), 0)
                px = _safe_float(qv.get(price_stat), 0.0)
                if pl < req_pl or px <= 0:
                    continue
                dim = ("quality", mq)
                by_dim.setdefault(dim, {})[bk] = {
                    "base_type": base_key,
                    "cls": cls_name,
                    "kind": "quality",
                    "sockets": 0,
                    "min_quality": mq,
                    "band": bk,
                    "min_ilvl": ilvl_min,
                    "price_exalted": px,
                    "listings": pl,
                    "total_listings": total_listings,
                }

        for dim_map in by_dim.values():
            if enforce_mono:
                ordered = sorted(dim_map.values(), key=lambda x: x["min_ilvl"], reverse=True)
                cap_px: float | None = None
                for item in ordered:
                    if cap_px is not None and item["price_exalted"] > cap_px * 1.15:
                        item["price_exalted"] = cap_px
                    if item["listings"] >= mono_min_hi:
                        if cap_px is None or item["price_exalted"] < cap_px:
                            cap_px = item["price_exalted"]
            for item in dim_map.values():
                item["price_exalted"] = round(item["price_exalted"], 2)
                entries.append(item)

    return entries


def fetch_poe2way_bases_live(
    *,
    expected_league: str | None = None,
    cfg: dict[str, Any],
    valid_en: set[str],
    config_path: Path = config.CONFIG_PATH,
    proxy: str | None = None,
    no_proxy: bool = False,
    timeout: int = 20,
    progress_cb: Callable[[int, str], None] | None = None,
) -> dict[str, Any]:
    """2 次 GET 抓取 poe2way 全服普通底材 + 卓越底材实时行情。"""
    opener = _build_urllib_opener(config_path=config_path, proxy=proxy, no_proxy=no_proxy)
    if progress_cb:
        progress_cb(35, "正在拉取 poe2way 全服普通做装底材行情…")
    norm_html = _fetch_text_url(POE2WAY_NORMAL_BASES_URL, opener=opener, timeout=timeout)
    norm_parsed = parse_poe2way_bases_html(norm_html)

    if progress_cb:
        progress_cb(48, "正在拉取 poe2way 全服卓越多孔/超品质底材行情…")
    exc_html = _fetch_text_url(POE2WAY_EXCEPTIONAL_BASES_URL, opener=opener, timeout=timeout)
    exc_parsed = parse_poe2way_bases_html(exc_html)

    p2w_league = norm_parsed.get("league") or exc_parsed.get("league") or ""
    if expected_league and p2w_league and _league_slug(p2w_league) != _league_slug(expected_league):
        raise ValueError(
            f"poe2way 当前赛季 ({p2w_league}) 与目标赛季 ({expected_league}) 不一致，已拒绝跨赛季混用"
        )

    normal_entries, special_non_equip = _extract_normal_base_entries(norm_parsed["rows"], cfg, valid_en)
    exc_entries = _extract_exceptional_base_entries(exc_parsed["rows"], cfg, valid_en)

    return {
        "source": "poe2way",
        "league": p2w_league or (expected_league or ""),
        "ex_per_div": norm_parsed.get("ex_per_div") or exc_parsed.get("ex_per_div") or 0.0,
        "fetched_at": datetime.now().isoformat(timespec="seconds"),
        "normal_raw_count": len(norm_parsed["rows"]),
        "exceptional_raw_count": len(exc_parsed["rows"]),
        "normal_bases": normal_entries,
        "exceptional_bases": exc_entries,
        "special_non_equip": special_non_equip,
    }


# =============================================================================
# 4. poe.ninja + poe2scout 全量通货 / 碑牌 / 暗金(含 BaseType!) 拉取引擎
# =============================================================================
@contextmanager
def _scoped_proxy_env(
    *,
    config_path: Path = config.CONFIG_PATH,
    proxy: str | None = None,
    no_proxy: bool = False,
) -> Iterator[None]:
    """临时按工具箱代理设置配置环境变量供 RetryingRequests 读取，退出时无损恢复。"""
    eff_proxy = updater.DIRECT_PROXY_SENTINEL if no_proxy else proxy
    settings = updater.get_update_settings(config_path=config_path, proxy_override=eff_proxy)
    keys = ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy",
            "POE2_FORCE_DIRECT", "POE2_EXPLICIT_PROXY")
    saved = {k: os.environ.get(k) for k in keys}
    try:
        if settings.get("no_proxy"):
            for k in keys:
                os.environ.pop(k, None)
            os.environ["POE2_FORCE_DIRECT"] = "1"
        elif str(settings.get("proxy") or "").strip():
            p = str(settings["proxy"]).strip()
            os.environ.pop("POE2_FORCE_DIRECT", None)
            os.environ["HTTP_PROXY"] = p
            os.environ["HTTPS_PROXY"] = p
            os.environ["http_proxy"] = p
            os.environ["https_proxy"] = p
            os.environ["POE2_EXPLICIT_PROXY"] = "1"
        yield
    finally:
        for k, v in saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v


def _build_retrying_client(timeout: float = 20.0) -> RetryingRequests:
    return RetryingRequests(timeout=timeout, max_retries=3, backoff=0.8, total_timeout=40.0)


def _fetch_ninja_uniques_with_basetype(
    client: RetryingRequests,
    league: str,
    divine_exalted: float,
    valid_en: set[str],
) -> list[dict[str, Any]]:
    """
    从 poe.ninja 8 个暗金分类拉取全部未腐化暗金，**完整保留 baseType / listingCount / category**，
    支撑后续「纯高价 vs 抽奖多传奇」纯度分流与机会石白底自动反推！
    """
    from concurrent.futures import ThreadPoolExecutor, as_completed

    item_types = price_builder_mod.POE_NINJA_ITEM_TYPES
    api_url = price_builder_mod.DEFAULT_POE_NINJA_ITEM_API_URL
    results: list[dict[str, Any]] = []

    def _fetch_one(item_type: str) -> tuple[str, dict[str, Any]]:
        url = price_builder_mod.poe_ninja_api_url(api_url, league, item_type)
        payload = client.get_json(url)
        price_builder_mod.validate_poe_ninja_category_payload(payload, "item", item_type)
        return item_type, payload

    payloads: dict[str, dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=min(6, len(item_types))) as pool:
        futs = {pool.submit(_fetch_one, it): it for it in item_types}
        for fut in as_completed(futs):
            it = futs[fut]
            try:
                tname, data = fut.result()
                payloads[tname] = data
            except Exception:
                continue

    # 同名多变体暗金归并：按挂单量最高（同量取较低价）选主代表价，并记录 variant_count
    by_name: dict[str, dict[str, Any]] = {}
    for item_type, data in payloads.items():
        core = data.get("core") or {}
        primary_unit = str(core.get("primary") or "divine").strip().lower()
        for line in (data.get("lines") or []):
            if not isinstance(line, dict):
                continue
            if line.get("corrupted") is True or str(line.get("corrupted") or "").strip().lower() in {"true", "1", "yes"}:
                continue
            name = str(line.get("name") or "").strip()
            base_type = str(line.get("baseType") or "").strip()
            if not name or not base_type:
                continue
            if valid_en and base_type not in valid_en:
                continue
            pv = _safe_float(line.get("primaryValue"), 0.0)
            if pv <= 0:
                continue
            price_ex = pv if primary_unit in {"exalted", "exalts", "e"} else pv * divine_exalted
            if price_ex <= 0:
                continue
            lc = _safe_int(line.get("listingCount"), 0)
            key = name.casefold()
            prev = by_name.get(key)
            rec = {
                "name": name,
                "base_type": base_type,
                "category": item_type,
                "price_exalted": round(price_ex, 2),
                "listing_count": lc,
                "variant_count": 1,
            }
            if prev is None:
                by_name[key] = rec
            else:
                vc = prev["variant_count"] + 1
                if (lc, -price_ex) > (prev["listing_count"], -prev["price_exalted"]):
                    rec["variant_count"] = vc
                    by_name[key] = rec
                else:
                    prev["variant_count"] = vc

    results = sorted(by_name.values(), key=lambda x: (-x["price_exalted"], x["name"]))
    return results


def _sanitize_currency_map(currencies: dict[str, dict[str, Any]], divine_exalted: float) -> list[str]:
    """同系阶梯单调性护栏（与 price_engine / build_filters 保持一致，拦截低阶精华/碎片刷单）。"""
    fixes: list[str] = []
    essence_re = re.compile(r"^(?:(Lesser|Greater|Perfect)\s+)?(Essence of .+)$")
    rune_re = re.compile(r"^(?:(Lesser|Greater|Perfect)\s+)?(.+\sRune.*)$")
    orb_re = re.compile(
        r"^(?:(Lesser|Greater|Perfect)\s+)?((?:Chaos|Exalted|Regal|Jeweller's)\s+Orb|Orb of (?:Augmentation|Transmutation))$"
    )
    tier_rank = {"Lesser": 0, "": 1, "Greater": 2, "Perfect": 3}

    families: dict[tuple[str, str], list[tuple[int, str]]] = {}
    for en in currencies:
        m = essence_re.fullmatch(en)
        if m:
            families.setdefault(("essence", m.group(2)), []).append((tier_rank[m.group(1) or ""], en))
            continue
        m = orb_re.fullmatch(en)
        if m:
            families.setdefault(("orb", m.group(2)), []).append((tier_rank[m.group(1) or ""], en))
            continue
        m = rune_re.fullmatch(en)
        if m and m.group(1):
            base = m.group(2)
            families.setdefault(("rune", base), []).append((tier_rank[m.group(1)], en))
            if base in currencies:
                families[("rune", base)].append((1, base))

    for members in families.values():
        uniq = sorted(set(members), key=lambda x: x[0])
        if len(uniq) < 2:
            continue
        highest_en = uniq[-1][1]
        cap_ex = currencies[highest_en]["price_exalted"]
        for _rk, en in reversed(uniq[:-1]):
            cur_ex = currencies[en]["price_exalted"]
            if cap_ex > 0 and cur_ex >= 0.5 * divine_exalted and cur_ex >= cap_ex * 5.0:
                currencies[en]["price_exalted"] = cap_ex
                fixes.append(f"{en}: {cur_ex:.1f}E -> {cap_ex:.1f}E (capped by {highest_en})")
            elif 0 < cur_ex < cap_ex:
                cap_ex = cur_ex
                highest_en = en

    for sh in ("Transmutation Shard", "Regal Shard", "Artificer's Shard", "Chance Shard", "Scroll of Wisdom"):
        if sh in currencies and currencies[sh]["price_exalted"] >= 0.5 * divine_exalted:
            old = currencies[sh]["price_exalted"]
            currencies[sh]["price_exalted"] = 0.2
            fixes.append(f"{sh}: {old:.1f}E -> 0.2E (shard cap)")
    return fixes


def fetch_ninja_scout_market_live(
    *,
    expected_league: str | None = None,
    valid_en: set[str],
    en_by_metadata: dict[str, str],
    config_path: Path = config.CONFIG_PATH,
    proxy: str | None = None,
    no_proxy: bool = False,
    progress_cb: Callable[[int, str], None] | None = None,
) -> dict[str, Any]:
    """直连 poe.ninja + poe2scout 获取全部通货/材料/先驱碑牌/暗金(含 BaseType)与实时汇率。"""
    with _scoped_proxy_env(config_path=config_path, proxy=proxy, no_proxy=no_proxy):
        return _fetch_ninja_scout_market_live_inner(
            expected_league=expected_league,
            valid_en=valid_en,
            en_by_metadata=en_by_metadata,
            progress_cb=progress_cb,
        )


def _fetch_ninja_scout_market_live_inner(
    *,
    expected_league: str | None = None,
    valid_en: set[str],
    en_by_metadata: dict[str, str],
    progress_cb: Callable[[int, str], None] | None = None,
) -> dict[str, Any]:
    from concurrent.futures import ThreadPoolExecutor, as_completed

    client = _build_retrying_client()

    if progress_cb:
        progress_cb(8, "正在探测当前国际服活跃赛季…")
    sel = resolve_current_leagues(
        client,
        price_builder_mod.DEFAULT_SCOUT_API,
        explicit_ninja=expected_league or None,
    )
    league = sel.poe_ninja
    scout_league = sel.scout

    if progress_cb:
        progress_cb(15, f"正在并行拉取 {league} 赛季 poe.ninja 通货、材料、碑牌与全 8 类传奇…")

    exch_types = price_builder_mod.POE_NINJA_EXCHANGE_TYPES
    item_types = price_builder_mod.POE_NINJA_ITEM_TYPES
    exch_api = price_builder_mod.DEFAULT_POE_NINJA_API_URL
    item_api = price_builder_mod.DEFAULT_POE_NINJA_ITEM_API_URL

    specs: list[tuple[str, str, str]] = [
        ("exchange", t, price_builder_mod.poe_ninja_api_url(exch_api, league, t))
        for t in exch_types
    ] + [
        ("unique", t, price_builder_mod.poe_ninja_api_url(item_api, league, t))
        for t in item_types
    ] + [
        ("tablet", "PrecursorTablets", price_builder_mod.poe_ninja_api_url(item_api, league, "PrecursorTablets")),
    ]

    payloads: dict[tuple[str, str], dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=min(8, len(specs))) as pool:
        futs = {
            pool.submit(client.get_json, url): (kind, tname)
            for kind, tname, url in specs
        }
        for fut in as_completed(futs):
            kind, tname = futs[fut]
            try:
                data = fut.result()
                vkind = "exchange" if kind == "exchange" else "item"
                price_builder_mod.validate_poe_ninja_category_payload(data, vkind, tname)
                payloads[(kind, tname)] = data
            except Exception:
                continue

    currency_data = payloads.get(("exchange", "Currency"))
    if not currency_data:
        raise RuntimeError("poe.ninja 核心分类 Currency 拉取失败")

    core = currency_data.get("core") or {}
    rates = core.get("rates") or {}
    divine_ex = _safe_float(rates.get("exalted"), 0.0)
    if divine_ex <= 0:
        for line in currency_data.get("lines") or []:
            if line.get("id") == "exalted":
                pv = _safe_float(line.get("primaryValue"), 0.0)
                if pv > 0:
                    divine_ex = 1.0 / pv
                    break
    if divine_ex <= 0:
        raise RuntimeError("poe.ninja 未返回有效 Divine/Exalted 汇率")

    meta_by_en: dict[str, str] = {}
    for mp, en in en_by_metadata.items():
        if en and en not in meta_by_en:
            meta_by_en[en] = mp

    # 1. 解析 15 个 Exchange 分类
    currencies: dict[str, dict[str, Any]] = {}
    chaos_ex = 0.0
    for tname in exch_types:
        data = payloads.get(("exchange", tname))
        if not data:
            continue
        items_by_id = {it.get("id"): it for it in (data.get("items") or []) if isinstance(it, dict)}
        for it in ((data.get("core") or {}).get("items") or []):
            if isinstance(it, dict) and it.get("id") not in items_by_id:
                items_by_id[it.get("id")] = it
        for line in (data.get("lines") or []):
            if not isinstance(line, dict):
                continue
            api_id = str(line.get("id") or "").strip()
            item = items_by_id.get(api_id) or {}
            en = str(item.get("name") or "").strip()
            if not api_id or not en:
                continue
            pv = _safe_float(line.get("primaryValue"), 0.0)
            if api_id == "divine":
                pex = divine_ex
            elif api_id == "exalted":
                pex = 1.0
            else:
                pex = pv * divine_ex
            if pex <= 0:
                continue
            if en == "Chaos Orb":
                chaos_ex = pex
            prev = currencies.get(en)
            if prev is None or pex > prev["price_exalted"]:
                currencies[en] = {
                    "en": en,
                    "category": str(item.get("category") or tname),
                    "metadata_path": meta_by_en.get(en, ""),
                    "price_exalted": round(pex, 4),
                    "volume": round(_safe_float(line.get("volumePrimaryValue"), 0.0), 2),
                    "source": "poe.ninja",
                }

    if chaos_ex <= 0:
        chaos_ex = max(1.0, divine_ex / 25.0)
    currencies.setdefault("Divine Orb", {
        "en": "Divine Orb", "category": "Currency", "metadata_path": meta_by_en.get("Divine Orb", ""),
        "price_exalted": round(divine_ex, 4), "volume": 0.0, "source": "poe.ninja",
    })
    currencies.setdefault("Exalted Orb", {
        "en": "Exalted Orb", "category": "Currency", "metadata_path": meta_by_en.get("Exalted Orb", ""),
        "price_exalted": 1.0, "volume": 0.0, "source": "poe.ninja",
    })

    # 2. 解析 PrecursorTablets
    tablets: dict[str, dict[str, Any]] = {}
    tab_data = payloads.get(("tablet", "PrecursorTablets"))
    if tab_data:
        t_unit = str((tab_data.get("core") or {}).get("primary") or "divine").strip().lower()
        grouped_tab: dict[str, list[tuple[str, int, float]]] = {}
        for line in (tab_data.get("lines") or []):
            if not isinstance(line, dict):
                continue
            if line.get("corrupted") is True or str(line.get("corrupted") or "").strip().lower() in {"true", "1", "yes"}:
                continue
            en = str(line.get("baseType") or line.get("name") or "").strip()
            pv = _safe_float(line.get("primaryValue"), 0.0)
            if not en or pv <= 0:
                continue
            if valid_en and en not in valid_en:
                continue
            pex = pv if t_unit in {"exalted", "exalts", "e"} else pv * divine_ex
            lc = _safe_int(line.get("listingCount"), 0)
            variant = str(line.get("variant") or "Normal").strip()
            grouped_tab.setdefault(en, []).append((variant, lc, pex))
        for en, vlist in grouped_tab.items():
            normal_v = [v for v in vlist if v[0] == "Normal"]
            chosen = normal_v[0] if normal_v else max(vlist, key=lambda x: (x[1], -x[2]))
            tablets[en] = {
                "en": en,
                "metadata_path": meta_by_en.get(en, ""),
                "price_exalted": round(chosen[2], 2),
                "listings": chosen[1],
                "source": "poe.ninja",
            }

    # 3. 解析全部 8 类传奇（含精确 baseType + listingCount + variant_count）
    by_name: dict[str, dict[str, Any]] = {}
    for tname in item_types:
        data = payloads.get(("unique", tname))
        if not data:
            continue
        u_unit = str((data.get("core") or {}).get("primary") or "divine").strip().lower()
        for line in (data.get("lines") or []):
            if not isinstance(line, dict):
                continue
            if line.get("corrupted") is True or str(line.get("corrupted") or "").strip().lower() in {"true", "1", "yes"}:
                continue
            name = str(line.get("name") or "").strip()
            base_type = str(line.get("baseType") or "").strip()
            if not name or not base_type:
                continue
            if valid_en and base_type not in valid_en:
                continue
            pv = _safe_float(line.get("primaryValue"), 0.0)
            if pv <= 0:
                continue
            pex = pv if u_unit in {"exalted", "exalts", "e"} else pv * divine_ex
            if pex <= 0:
                continue
            lc = _safe_int(line.get("listingCount"), 0)
            key = name.casefold()
            prev = by_name.get(key)
            rec = {
                "name": name,
                "base_type": base_type,
                "category": tname,
                "price_exalted": round(pex, 2),
                "listing_count": lc,
                "variant_count": 1,
            }
            if prev is None:
                by_name[key] = rec
            else:
                vc = prev["variant_count"] + 1
                if (lc, -pex) > (prev["listing_count"], -prev["price_exalted"]):
                    rec["variant_count"] = vc
                    by_name[key] = rec
                else:
                    prev["variant_count"] = vc
    uniques = sorted(by_name.values(), key=lambda x: (-x["price_exalted"], x["name"]))

    # 4. poe2scout 补缺（静音不刷屏，仅补 ninja 缺失项）
    try:
        if progress_cb:
            progress_cb(28, "正在从 poe2scout 补充细分材料与钥匙报价…")
        orig_progress = price_builder_mod.progress
        price_builder_mod.progress = lambda _msg: None
        try:
            _raw_s, scout_best, _s_u, _s_c = price_builder_mod.build_scout_prices(
                client,
                price_builder_mod.DEFAULT_SCOUT_API,
                scout_league,
                include_uniques=False,
                max_workers=6,
                include_pairs=True,
            )
        finally:
            price_builder_mod.progress = orig_progress
        for obs in scout_best.values():
            en = str(obs.en_name or "").strip()
            if not en or en in currencies:
                continue
            if valid_en and en not in valid_en:
                continue
            pex = _safe_float(obs.price_exalted, 0.0)
            if pex <= 0:
                continue
            currencies[en] = {
                "en": en,
                "category": str(obs.category or ""),
                "metadata_path": meta_by_en.get(en, ""),
                "price_exalted": round(pex, 4),
                "volume": round(_safe_float(obs.value_traded, 0.0), 2),
                "source": "poe2scout",
            }
    except Exception:
        pass

    anomalies = _sanitize_currency_map(currencies, divine_ex)
    return {
        "league": league,
        "scout_league": scout_league,
        "fetched_at": datetime.now().isoformat(timespec="seconds"),
        "divine_exalted": round(divine_ex, 4),
        "chaos_exalted": round(chaos_ex, 4),
        "divine_chaos": round(divine_ex / max(chaos_ex, 0.1), 4),
        "currencies": currencies,
        "tablets": tablets,
        "uniques": uniques,
        "anomalies": anomalies,
        "source": "poe.ninja+poe2scout",
    }


# =============================================================================
# 5. 可选 --trade-fallback 保守礼让 Trade2 底材兜底采样（仅在显式启用且 poe2way 失败时触发）
# =============================================================================
def fetch_trade2_bases_fallback(
    *,
    league: str,
    cfg: dict[str, Any],
    divine_exalted: float,
    chaos_exalted: float,
    config_path: Path = config.CONFIG_PATH,
    proxy: str | None = None,
    no_proxy: bool = False,
    max_queries: int = 12,
    progress_cb: Callable[[int, str], None] | None = None,
) -> dict[str, Any]:
    """
    严格保守礼让（永远只用 ≤50% IP 配额、遇 429 立即中止）的官方 Trade2 顶级热底材兜底采样。
    仅当 poe2way 不可达且用户显式传入 --trade-fallback 时才启用。
    """
    opener = _build_urllib_opener(config_path=config_path, proxy=proxy, no_proxy=no_proxy)
    hot_pool = list((cfg.get("exotic_special_bases") or {}).get("fallback_hot_endgame_bases") or [])[:max_queries]
    quoted_league = urllib.parse.quote(league)
    search_url = TRADE2_SEARCH_URL_TMPL.format(league=quoted_league)
    normal_entries: list[dict[str, Any]] = []

    def _convert_price_ex(amount: float, cur: str) -> float:
        c = (cur or "").lower()
        if c in ("divine", "div"):
            return amount * divine_exalted
        if c == "chaos":
            return amount * chaos_exalted
        if c in ("exalted", "exa"):
            return amount
        return 0.0

    for idx, base_name in enumerate(hot_pool, 1):
        if progress_cb:
            progress_cb(40 + int(idx * 15 / max(1, len(hot_pool))), f"Trade2 兜底采样 ({idx}/{len(hot_pool)}): {base_name}…")
        q_body = json.dumps({
            "query": {
                "status": {"option": "securable"},
                "type": base_name,
                "filters": {
                    "type_filters": {"filters": {"rarity": {"option": "normal"}, "ilvl": {"min": 82}}},
                    "misc_filters": {"filters": {"corrupted": {"option": "false"}}},
                },
            },
            "sort": {"price": "asc"},
        }).encode("utf-8")
        req = urllib.request.Request(
            search_url,
            data=q_body,
            headers={"User-Agent": "POE2-ToolBox-MarketFilter/1.0", "Content-Type": "application/json"},
        )
        try:
            with opener.open(req, timeout=12) as resp:
                s_data = json.loads(resp.read(200_000).decode("utf-8", errors="replace"))
                state_hdr = resp.headers.get("X-Rate-Limit-Ip-State") or ""
                lim_hdr = resp.headers.get("X-Rate-Limit-Ip") or ""
            ids = (s_data.get("result") or [])[:10]
            if len(ids) >= 3:
                f_url = TRADE2_FETCH_URL_TMPL.format(ids=",".join(ids), query_id=s_data.get("id", ""))
                f_req = urllib.request.Request(f_url, headers={"User-Agent": "POE2-ToolBox-MarketFilter/1.0"})
                with opener.open(f_req, timeout=12) as fresp:
                    f_data = json.loads(fresp.read(400_000).decode("utf-8", errors="replace"))
                prices_ex: list[float] = []
                for row in (f_data.get("result") or []):
                    pr = ((row.get("listing") or {}).get("price") or {})
                    pex = _convert_price_ex(_safe_float(pr.get("amount"), 0.0), str(pr.get("currency") or ""))
                    if pex > 0:
                        prices_ex.append(pex)
                prices_ex.sort()
                if len(prices_ex) >= 3:
                    # 跳过最便宜 2 条防压价，取第 3~5 条中位价
                    sample = prices_ex[2:5]
                    p_med = sample[len(sample) // 2]
                    normal_entries.append({
                        "base_type": base_name,
                        "cls": "fallback",
                        "band": "82",
                        "min_ilvl": 82,
                        "price_exalted": round(p_med, 2),
                        "median_exalted": round(p_med, 2),
                        "listings": len(prices_ex),
                        "total_listings": _safe_int(s_data.get("total"), len(prices_ex)),
                    })
            # 礼让限流检查：任何桶已用 >= 50% 则温和等待，绝不吃 429
            sleep_s = 2.5
            for s_part, l_part in zip(state_hdr.split(","), lim_hdr.split(",")):
                sp = s_part.split(":")
                lp = l_part.split(":")
                if len(sp) >= 2 and len(lp) >= 2:
                    used, cap = _safe_int(sp[0], 0), max(1, _safe_int(lp[0], 1))
                    if used * 2 >= cap:
                        sleep_s = max(sleep_s, 6.0)
            time.sleep(sleep_s)
        except urllib.error.HTTPError as e:
            if e.code == 429:
                break
            continue
        except Exception:
            continue

    return {
        "source": "trade2_fallback",
        "league": league,
        "ex_per_div": divine_exalted,
        "fetched_at": datetime.now().isoformat(timespec="seconds"),
        "normal_raw_count": len(hot_pool),
        "exceptional_raw_count": 0,
        "normal_bases": normal_entries,
        "exceptional_bases": [],
        "special_non_equip": {},
    }


# =============================================================================
# 6. 传奇纯度分流与机会石白底自动反推引擎
# =============================================================================
def classify_unique_bases(
    uniques: list[dict[str, Any]],
    cutoffs_ex: dict[str, float],
    cfg: dict[str, Any],
) -> dict[str, Any]:
    """
    将全部传奇按 BaseType 聚合执行「纯度分流」：
      - pure_tiers[tier]: 该 BaseType 旗下所有传奇都达标（或仅 1 件高价且不在已知多传奇表）-> 精准分档
      - multi_special_high: 含 S+/S 高价传奇但同时存在低价同底传奇 -> 必显抽奖多传奇（绝不误报神圣 BGM）
      - multi_special_mid: 含 A 级传奇且存在低价同底传奇 -> 1~4 档醒目抽奖多传奇
      - chance_s_plus / chance_s: 自动由非 Boss 专属可点机会石的高价传奇反推白底名单
    """
    ug = cfg.get("unique_pricing_guardrails") or {}
    min_lc = int(ug.get("min_listings", 3))
    high_min_lc = int(ug.get("high_tier_min_listings", 4))
    guaranteed_t0 = {x.casefold() for x in (ug.get("guaranteed_t0_uniques") or ())}
    known_multi = set(ug.get("known_multi_unique_bases") or ())
    non_chance_names = [x.casefold() for x in (ug.get("non_chanceable_uniques") or ())]
    non_chance_kw = tuple(ug.get("non_chanceable_base_keywords") or ())

    by_base: dict[str, list[dict[str, Any]]] = {}
    for u in uniques:
        bt = str(u.get("base_type") or "").strip()
        if not bt:
            continue
        price_ex = _safe_float(u.get("price_exalted"), 0.0)
        lc = _safe_int(u.get("listing_count"), 0)
        nm = str(u.get("name") or "").strip()
        tier = classify_price_tier(price_ex, cutoffs_ex)

        # 低挂单刷单护栏：挂单数不足且非公认终极传奇时封顶，防止 1 条假单污染整底材
        if nm.casefold() not in guaranteed_t0:
            if tier in ("S+", "S") and lc < high_min_lc:
                tier = "A" if lc >= min_lc else "B"
            elif tier == "A" and lc < min_lc:
                tier = "B"

        by_base.setdefault(bt, []).append({
            "name": nm,
            "base_type": bt,
            "category": str(u.get("category") or ""),
            "price_exalted": price_ex,
            "listing_count": lc,
            "tier": tier,
        })

    pure_tiers: dict[str, list[str]] = {t: [] for t in ("S+", "S", "A", "B", "C", "D", "E")}
    multi_special_high: list[str] = []
    multi_special_mid: list[str] = []
    base_summary: dict[str, dict[str, Any]] = {}

    chance_s_plus: set[str] = set()
    chance_s: set[str] = set()

    def _is_chanceable(u_item: dict[str, Any]) -> bool:
        bt = u_item["base_type"]
        nm_cf = u_item["name"].casefold()
        if any(kw in bt for kw in non_chance_kw):
            return False
        if any(nc == nm_cf or nm_cf.startswith(nc) for nc in non_chance_names):
            return False
        cat = u_item.get("category", "")
        if cat in ("UniqueJewels", "UniqueFlasks", "UniqueCharms", "UniqueSanctumRelics", "UniqueTablets"):
            return False
        return True

    for bt, items in sorted(by_base.items()):
        items_sorted = sorted(items, key=lambda x: (-x["price_exalted"], x["name"]))
        max_it = items_sorted[0]
        min_it = items_sorted[-1]
        max_tier = max_it["tier"]
        min_tier = min_it["tier"]
        is_multi = len(items_sorted) > 1 or (bt in known_multi)

        # 机会石白底自动反推（只要存在可机会石的 S+/S 传奇）
        for u_it in items_sorted:
            if not _is_chanceable(u_it):
                continue
            if u_it["tier"] == "S+":
                chance_s_plus.add(bt)
            elif u_it["tier"] == "S":
                chance_s.add(bt)

        # 纯度判定
        if not is_multi:
            pure_tiers[max_tier].append(bt)
            bucket_label = f"pure_{max_tier}"
        else:
            # 若该多传奇底材所有已知传奇都达标（且不在 known_multi 的强混杂保护中），视为纯高价
            all_high = (
                len(items_sorted) > 1
                and bt not in known_multi
                and tier_at_least(min_tier, "S")
            )
            if all_high:
                pure_tiers[min_tier].append(bt)
                bucket_label = f"pure_{min_tier}"
            elif tier_at_least(max_tier, "S"):
                multi_special_high.append(bt)
                bucket_label = "multi_special_high"
            elif max_tier == "A":
                multi_special_mid.append(bt)
                bucket_label = "multi_special_mid"
            else:
                pure_tiers[max_tier].append(bt)
                bucket_label = f"pure_{max_tier}"

        base_summary[bt] = {
            "base_type": bt,
            "bucket": bucket_label,
            "max_tier": max_tier,
            "min_tier": min_tier,
            "max_price_ex": max_it["price_exalted"],
            "top_unique": max_it["name"],
            "unique_count": len(items_sorted),
            "is_multi": is_multi,
        }

    chance_s -= chance_s_plus

    return {
        "pure_tiers": {k: sorted(set(v)) for k, v in pure_tiers.items()},
        "multi_special_high": sorted(set(multi_special_high)),
        "multi_special_mid": sorted(set(multi_special_mid)),
        "chance_s_plus": sorted(chance_s_plus),
        "chance_s": sorted(chance_s),
        "base_summary": base_summary,
    }


# =============================================================================
# 7. 同赛季统一快照缓存读写（支持断网离线回退与跨赛季严格隔离）
# =============================================================================
def _market_cache_dir(league: str, cache_root: Path = config.CACHE_DIR) -> Path:
    return Path(cache_root) / MARKET_CACHE_DIRNAME / _league_slug(league)


def save_market_snapshot(
    snapshot: dict[str, Any],
    *,
    cache_root: Path = config.CACHE_DIR,
) -> Path:
    league = str(snapshot.get("league") or "unknown")
    cdir = _market_cache_dir(league, cache_root)
    cdir.mkdir(parents=True, exist_ok=True)
    snap_path = cdir / MARKET_SNAPSHOT_FILENAME
    payload = dict(snapshot)
    raw = json.dumps(payload, ensure_ascii=False, sort_keys=True).encode("utf-8")
    payload["snapshot_sha256"] = hashlib.sha256(raw).hexdigest()
    config.atomic_write_json(snap_path, payload)
    return snap_path


def load_cached_market_snapshot(
    expected_league: str | None = None,
    *,
    cache_root: Path = config.CACHE_DIR,
    assets_dir: Path = config.ASSETS_FILTER_DIR,
) -> dict[str, Any] | None:
    """优先加载同赛季已验证缓存；未指定赛季时按最新 fetched_at 选最新缓存；最后回退内置快照。"""
    base_dir = Path(cache_root) / MARKET_CACHE_DIRNAME
    want_slug = _league_slug(expected_league) if expected_league else ""
    candidates: list[tuple[str, dict[str, Any]]] = []
    if base_dir.is_dir():
        for sp in base_dir.glob(f"*/{MARKET_SNAPSHOT_FILENAME}"):
            try:
                data = json.loads(sp.read_text(encoding="utf-8"))
                if not isinstance(data, dict) or not data.get("currencies"):
                    continue
                if want_slug and _league_slug(str(data.get("league") or "")) != want_slug:
                    continue
                candidates.append((str(data.get("fetched_at") or ""), data))
            except Exception:
                continue
    if candidates:
        candidates.sort(key=lambda x: x[0], reverse=True)
        return candidates[0][1]

    bundled = Path(assets_dir) / BUNDLED_MARKET_SNAPSHOT_FILENAME
    if bundled.is_file():
        try:
            data = json.loads(bundled.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("currencies"):
                if not want_slug or _league_slug(str(data.get("league") or "")) == want_slug:
                    return data
        except Exception:
            pass
    return None


def load_fresh_unified_price_feed(
    expected_league: str | None,
    *,
    cache_root: Path = config.CACHE_DIR,
    max_age_s: int = 600,
    valid_en: set[str] | None = None,
    en_by_metadata: dict[str, str] | None = None,
) -> dict[str, Any] | None:
    """
    复用 [3] 物价补丁刚刚写入 price_cache/<league>/unified_market_feed.json 的同源数据，
    避免 [3] 联动更新过滤器时重复请求 poe.ninja / poe2scout，保证游戏标价与过滤分档 100% 同源。
    """
    if max_age_s <= 0:
        return None
    price_cache_root = Path(cache_root) / "price_cache"
    if not price_cache_root.is_dir():
        return None

    want_slug = _league_slug(expected_league) if expected_league else ""
    now = datetime.now()
    best_cand: tuple[str, dict[str, Any]] | None = None
    for fp in price_cache_root.glob("*/unified_market_feed.json"):
        try:
            data = json.loads(fp.read_text(encoding="utf-8"))
            if not isinstance(data, dict):
                continue
            lg = str(data.get("league") or "").strip()
            if want_slug and _league_slug(lg) != want_slug:
                continue
            ts = str(data.get("fetched_at") or "").strip()
            if not ts:
                continue
            age = (now - datetime.fromisoformat(ts)).total_seconds()
            if age < -60 or age > max_age_s:
                continue
            div_ex = _safe_float(data.get("divine_exalted"), 0.0)
            chaos_ex = _safe_float(data.get("chaos_exalted"), 0.0)
            currs = data.get("currencies") or {}
            uniqs = data.get("uniques") or []
            if div_ex <= 0 or chaos_ex <= 0 or len(currs) < 200 or len(uniqs) < 100:
                continue
            if best_cand is None or ts > best_cand[0]:
                best_cand = (ts, data)
        except Exception:
            continue

    if best_cand is None:
        return None

    feed = dict(best_cand[1])
    meta_by_en: dict[str, str] = {}
    for mp, en in (en_by_metadata or {}).items():
        if en and en not in meta_by_en:
            meta_by_en[en] = mp

    currencies: dict[str, dict[str, Any]] = {}
    for en, info in (feed.get("currencies") or {}).items():
        if not isinstance(info, dict):
            continue
        en_s = str(info.get("en") or en).strip()
        if not en_s or (valid_en and en_s not in valid_en):
            continue
        currencies[en_s] = {
            **info,
            "en": en_s,
            "metadata_path": str(info.get("metadata_path") or meta_by_en.get(en_s, "")),
        }
    div_ex = _safe_float(feed.get("divine_exalted"), 250.0)
    chaos_ex = _safe_float(feed.get("chaos_exalted"), 12.0)
    anomalies = _sanitize_currency_map(currencies, div_ex)
    uniques = [
        u for u in (feed.get("uniques") or [])
        if isinstance(u, dict) and u.get("base_type") and (not valid_en or u["base_type"] in valid_en)
    ]
    return {
        "league": str(feed.get("league") or ""),
        "scout_league": str(feed.get("scout_league") or ""),
        "fetched_at": str(feed.get("fetched_at") or datetime.now().isoformat(timespec="seconds")),
        "divine_exalted": round(div_ex, 4),
        "chaos_exalted": round(chaos_ex, 4),
        "divine_chaos": round(div_ex / max(chaos_ex, 0.1), 4),
        "currencies": currencies,
        "tablets": dict(feed.get("tablets") or {}),
        "uniques": uniques,
        "anomalies": anomalies,
        "source": "poe.ninja+poe2scout(复用本次物价同步)",
    }


def load_or_fetch_market_snapshot(
    *,
    cfg: dict[str, Any],
    assets_dir: Path = config.ASSETS_FILTER_DIR,
    cache_root: Path = config.CACHE_DIR,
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
    端到端获取统一每日行情快照：
      - 当 [3] 物价同步刚写入同赛季 unified_market_feed.json（reuse_price_cache_max_age_s>0）时，
        直接零重复请求复用同源通货/碑牌/传奇数据，仅补拉 ~3 秒 poe2way 全底材；
      - 否则在线拉取 poe.ninja+poe2scout + poe2way；
      - poe2way 失败时自动回退同赛季缓存中的底材段（开启 --trade-fallback 时可保守 Trade2 兜底）；
      - 全断网或 --offline 模式：严格回退同赛季本地缓存或内置快照，绝不跨赛季混用。
    """
    valid_en, en_by_meta = load_valid_basetypes(assets_dir)
    saved_league = expected_league
    if not saved_league:
        try:
            saved_league = str(config.load_config(config_path).get("last_known_league") or "").strip() or None
        except Exception:
            saved_league = None

    if offline:
        cached = load_cached_market_snapshot(saved_league, cache_root=cache_root, assets_dir=assets_dir)
        if cached is None:
            raise RuntimeError(f"离线模式未找到同赛季（{saved_league or '任意'}）可用行情快照，请先在线同步一次。")
        out = dict(cached)
        out["fetch_mode"] = "offline_cache"
        return out

    warnings: list[str] = []
    ns_data = load_fresh_unified_price_feed(
        expected_league or saved_league,
        cache_root=cache_root,
        max_age_s=reuse_price_cache_max_age_s,
        valid_en=valid_en,
        en_by_metadata=en_by_meta,
    )
    if ns_data is not None:
        if progress_cb:
            progress_cb(30, f"已复用本次物价同步的 {ns_data['league']} 同源行情（零重复请求 ninja/scout）…")
    else:
        try:
            ns_data = fetch_ninja_scout_market_live(
                expected_league=expected_league,
                valid_en=valid_en,
                en_by_metadata=en_by_meta,
                config_path=config_path,
                proxy=proxy,
                no_proxy=no_proxy,
                progress_cb=progress_cb,
            )
        except Exception as exc:
            cached = load_cached_market_snapshot(saved_league, cache_root=cache_root, assets_dir=assets_dir)
            if cached is None:
                raise RuntimeError(f"在线行情源不可达且无同赛季本地缓存：{exc}") from exc
            out = dict(cached)
            out["fetch_mode"] = "cache_fallback"
            out["online_error"] = str(exc)
            return out

    league = ns_data["league"]
    prev_same_league = load_cached_market_snapshot(league, cache_root=cache_root, assets_dir=assets_dir)

    bases_data: dict[str, Any] | None = None
    try:
        bases_data = fetch_poe2way_bases_live(
            expected_league=league,
            cfg=cfg,
            valid_en=valid_en,
            config_path=config_path,
            proxy=proxy,
            no_proxy=no_proxy,
            progress_cb=progress_cb,
        )
    except Exception as exc:
        warnings.append(f"poe2way 底材源暂不可用（{exc}）")
        if prev_same_league and prev_same_league.get("normal_bases"):
            bases_data = {
                "source": "poe2way_cache_fallback",
                "league": league,
                "fetched_at": prev_same_league.get("bases_fetched_at") or prev_same_league.get("fetched_at"),
                "normal_raw_count": prev_same_league.get("normal_raw_count", 0),
                "exceptional_raw_count": prev_same_league.get("exceptional_raw_count", 0),
                "normal_bases": prev_same_league.get("normal_bases") or [],
                "exceptional_bases": prev_same_league.get("exceptional_bases") or [],
                "special_non_equip": prev_same_league.get("special_non_equip") or {},
            }
            warnings.append("已自动沿用同赛季本地缓存底材行情")
        elif trade_fallback:
            bases_data = fetch_trade2_bases_fallback(
                league=league,
                cfg=cfg,
                divine_exalted=ns_data["divine_exalted"],
                chaos_exalted=ns_data["chaos_exalted"],
                config_path=config_path,
                proxy=proxy,
                no_proxy=no_proxy,
                progress_cb=progress_cb,
            )
            warnings.append("已切换至保守礼让 Trade2 兜底采样")
        else:
            bases_data = {
                "source": "unavailable",
                "league": league,
                "fetched_at": "",
                "normal_raw_count": 0,
                "exceptional_raw_count": 0,
                "normal_bases": [],
                "exceptional_bases": [],
                "special_non_equip": {},
            }

    snapshot: dict[str, Any] = {
        "schema_version": 1,
        "fetch_mode": "online" if bases_data["source"] == "poe2way" else "partial_online",
        "league": league,
        "scout_league": ns_data["scout_league"],
        "fetched_at": ns_data["fetched_at"],
        "bases_fetched_at": bases_data.get("fetched_at") or ns_data["fetched_at"],
        "divine_exalted": ns_data["divine_exalted"],
        "chaos_exalted": ns_data["chaos_exalted"],
        "divine_chaos": ns_data["divine_chaos"],
        "sources": {
            "currency_uniques": ns_data["source"],
            "bases": bases_data["source"],
        },
        "currencies": ns_data["currencies"],
        "tablets": ns_data["tablets"],
        "uniques": ns_data["uniques"],
        "normal_bases": bases_data["normal_bases"],
        "exceptional_bases": bases_data["exceptional_bases"],
        "special_non_equip": bases_data.get("special_non_equip") or {},
        "normal_raw_count": bases_data.get("normal_raw_count", 0),
        "exceptional_raw_count": bases_data.get("exceptional_raw_count", 0),
        "anomalies": ns_data.get("anomalies") or [],
        "warnings": warnings,
        "online_error": None,
    }

    save_market_snapshot(snapshot, cache_root=cache_root)
    return snapshot

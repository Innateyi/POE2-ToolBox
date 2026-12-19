#!/usr/bin/env python3
"""
POE2 三语词典导出器（EN / 1.0.0.5.3 简体 zh-CN / 原版繁体 zh-TW）：
- 数据来源：
  1. 英文 (EN)：只读提取自游戏目录 Bundles2\\_.index.bin（data/balance/*.datc64 与 .csd）
  2. 简体 (zh-CN)：提取自仓库内已融合的 patches/1.0.0c/（1.0.0.5.3 零封号安全版）
  3. 繁体 (zh-TW)：优先读取洁净原版游戏目录；若游戏目录已打简体补丁，则只读扫描 Steam
     Bundles2\\Folders\\data\\ 未被覆盖的原版繁体卷空隙，并辅以官方 pathofexile.tw/api/trade2/data/stats 校验补全
- 对齐官方 https://www.pathofexile.com/api/trade2/data/stats，生成 trade_stat_ids 与
  reports/dict_stat_match.json 匹配率报告（门禁 ≥ 95%）
- 输出 assets/i18n/poe2_trilingual_dict.json（支持 --sync-extension 同步到 extension/dist/data/）
- 内置 JSON Schema 校验器 validate_trilingual_dict_schema()
"""
from __future__ import annotations

import argparse
from datetime import datetime
import json
import os
import re
import struct
import sys
import urllib.request
from pathlib import Path
from typing import Any

_TOOLBOX_ROOT = Path(__file__).resolve().parent.parent
if str(_TOOLBOX_ROOT) not in sys.path:
    sys.path.insert(0, str(_TOOLBOX_ROOT))

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

from core import bundles, config, csd, datc64  # noqa: E402

if str(config.PRICE_VENDOR_DIR) not in sys.path:
    sys.path.insert(0, str(config.PRICE_VENDOR_DIR))

import poe2_price_labels as price_labels_mod  # noqa: E402

DICT_SCHEMA_VERSION = 1
DEFAULT_DICT_OUTPUT = config.ASSETS_I18N_DIR / "poe2_trilingual_dict.json"
DEFAULT_SCHEMA_OUTPUT = config.ASSETS_I18N_DIR / "poe2_trilingual_dict.schema.json"
DEFAULT_STAT_MATCH_REPORT = config.REPORTS_DIR / "dict_stat_match.json"
DEFAULT_EXTENSION_DICT_OUTPUT = config.TOOLBOX_ROOT / "extension" / "dist" / "data" / "poe2_trilingual_dict.json"
DEFAULT_RUNTIME_I18N_OUTPUT = config.TOOLBOX_ROOT / "extension" / "dist" / "data" / "poe2_runtime_i18n.json"
RUNTIME_I18N_MAX_BYTES = 3 * 1024 * 1024  # <= 3 MB compact runtime dictionary for content scripts


def _trim_tail(row: list[Any]) -> list[Any]:
    while row and (row[-1] == "" or row[-1] is None):
        row.pop()
    return row


def build_runtime_i18n_doc(dict_doc: dict[str, Any]) -> dict[str, Any]:
    """Build a compact runtime i18n dictionary for the MV3 content scripts (<= 3 MB).

    Schema v2 uses positional arrays (no repeated JSON keys) so the whole runtime payload stays well under 3 MB:
      base_items:          [[metadata_path, en, zh_cn, zh_tw], ...]
      uniques/skills/...:  [[en, zh_cn, zh_tw], ...]
      trade_stats_compact: [[sid, is_explicit(0|1), en, zh_cn, zh_tw], ...]
    Drops the huge `stats` (4.8 MB), pseudo_stats, gem_tags, mappins_rewards and raw bookkeeping fields.
    """
    def compact3(rows: Any) -> list[list[Any]]:
        out: list[list[Any]] = []
        if not isinstance(rows, list):
            return out
        for row in rows:
            if not isinstance(row, dict) or not row.get("en"):
                continue
            out.append(_trim_tail([str(row.get("en") or ""), str(row.get("zh_cn") or ""), str(row.get("zh_tw") or "")]))
        return out

    base_items: list[list[Any]] = []
    if isinstance(dict_doc.get("base_items"), list):
        for row in dict_doc["base_items"]:
            if not isinstance(row, dict) or not row.get("en"):
                continue
            base_items.append(_trim_tail([
                str(row.get("metadata_path") or ""),
                str(row.get("en") or ""),
                str(row.get("zh_cn") or ""),
                str(row.get("zh_tw") or ""),
            ]))

    tsi_arr: list[list[Any]] = []
    tsi_src = dict_doc.get("trade_stats_index") or {}
    if isinstance(tsi_src, dict):
        for sid, st in tsi_src.items():
            if not isinstance(st, dict) or not st.get("en"):
                continue
            row: list[Any] = [
                str(sid),
                1 if str(st.get("type") or "") == "explicit" else 0,
                str(st.get("en") or ""),
                str(st.get("zh_cn") or ""),
                str(st.get("zh_tw") or ""),
            ]
            tsi_arr.append(_trim_tail(row))

    uniques = compact3(dict_doc.get("uniques"))
    skills = compact3(dict_doc.get("skills"))
    supports = compact3(dict_doc.get("supports"))
    passives = compact3(dict_doc.get("passives"))
    keywords = compact3(dict_doc.get("keywords"))
    world_areas = compact3(dict_doc.get("world_areas"))

    return {
        "schema_version": 2,
        "runtime_compact": True,
        "game_version": dict_doc.get("game_version", "1.0.0c"),
        "localization_version": dict_doc.get("localization_version", ""),
        "buildid": dict_doc.get("buildid", ""),
        "generated_at": dict_doc.get("generated_at", ""),
        "counts": {
            "base_items": len(base_items),
            "uniques": len(uniques),
            "skills": len(skills),
            "supports": len(supports),
            "passives": len(passives),
            "keywords": len(keywords),
            "world_areas": len(world_areas),
            "trade_stats_compact": len(tsi_arr),
        },
        "base_items": base_items,
        "uniques": uniques,
        "skills": skills,
        "supports": supports,
        "passives": passives,
        "keywords": keywords,
        "world_areas": world_areas,
        "trade_stats_compact": tsi_arr,
    }


def write_runtime_i18n(dict_doc: dict[str, Any], out_path: Path) -> int:
    """Serialize the compact runtime dictionary with no whitespace and enforce the <= 3 MB gate."""
    doc = build_runtime_i18n_doc(dict_doc)
    payload = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(payload) > RUNTIME_I18N_MAX_BYTES:
        raise ValueError(f"poe2_runtime_i18n.json 超出 3 MB 上限：{len(payload)} bytes")
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    config.atomic_write_bytes(out_path, payload)
    return len(payload)

TRADE2_STATS_EN_URL = "https://www.pathofexile.com/api/trade2/data/stats"
TRADE2_STATS_TW_URL = "https://pathofexile.tw/api/trade2/data/stats"

_DECO_PREFIX_RE = re.compile(r"^[★☆◆◇●○◎▲△▼▽■□▪▫✦✧❖]+\s*")
_STAR_TAG_RE = re.compile(r"(\[[★☆]+\])")
_REWARD_TAG_RE = re.compile(r"(\[(?:<[^>]+>\{[^{}]*\}|[^\]]+)\])")
_RADIUS_RE = re.compile(r"^(small|notable)\s+passive\s+skills\s+in\s+radius\s+also\s+grant\s+", re.I)
_BONDED_RE = re.compile(r"^bonded:\s+", re.I)
_GRANTS_SKILL_RE = re.compile(r"^grants\s+skill:\s*(?:level\s*#\s+)?(.+)$", re.I)
_CSD_LINE_RE = re.compile(r'^\s*([^\s"]+(?:\s+[^\s"]+)*)\s+"((?:\\.|[^"\\])*)"(.*)$')
_CJK_RE = re.compile(r"[\u4e00-\u9fff]")


# =============================================================================
# 1. Text Cleaning & Stat Template Normalization
# =============================================================================
def strip_poe_markup(text: str) -> str:
    """Strip PoE2 color/style/link markup while preserving human-readable display text."""
    s = (text or "").replace("\\n", "\n").replace('\\"', '"')
    # Replace placeholders {}, {0}, {0:+d} BEFORE unwrapping {{...}} tags
    s = re.sub(r"\{[0-9]*(?::[^}]*)?\}", "#", s)
    for _ in range(5):
        ns = re.sub(r"<[^>]+>\{\{([^{}]*)\}\}", r"\1", s)
        ns = re.sub(r"<[^>]+>\{([^{}]*)\}", r"\1", ns)
        if ns == s:
            break
        s = ns
    s = re.sub(r"\[[^\[\]|]+\|([^\[\]]+)\]", r"\1", s)
    s = re.sub(r"\[([^\[\]]+)\]", r"\1", s)
    return s


def clean_item_display_name(name: str, *, strip_deco: bool = True) -> str:
    """Strip toolbox price labels and optional decorative prefixes (★★/◆) from item names."""
    s = price_labels_mod.strip_existing_price(name or "").strip()
    s = strip_poe_markup(s).strip()
    if strip_deco:
        s = _DECO_PREFIX_RE.sub("", s).strip()
    return s


def normalize_stat_strict(text: str) -> str:
    """Strict canonical normalization for EN stat templates (numbers/placeholders -> #, strip tags)."""
    s = strip_poe_markup(text)
    s = re.sub(r"(?<!\w)[+\-]?\d+(?:\.\d+)?(?!\w)", "#", s)
    s = re.sub(r"[+\-]+(?=#)", "", s)
    s = re.sub(r"\b(\w+)\s+\1\b", r"\1", s, flags=re.I)
    s = re.sub(r"\s+", " ", s).strip().lower()
    return s


def normalize_stat_relaxed(text: str) -> str:
    """Secondary normalization tolerating minor PoE2 CSD vs trade2 phrasing/paren/plural variants."""
    s = normalize_stat_strict(text)
    s = re.sub(r"\s*\([^()]+\)\s*$", "", s)
    s = s.replace("skill gems", "skills").replace("skill gem", "skill")
    s = s.replace("critical strike", "critical hit")
    s = s.replace("for attacks", "with attacks").replace("for spells", "with spells")
    s = s.replace("of maximum ", "of ")
    s = re.sub(r"\b(?:to|in|this|a|an|the|your|you|per)\b", " ", s)
    s = re.sub(r"[^a-z0-9#%]+", " ", s)
    words: list[str] = []
    for w in s.split():
        if len(w) >= 4 and w.endswith("s") and not w.endswith(("ss", "us", "is", "as")):
            w = w[:-1]
        words.append(w)
    return " ".join(words)


# =============================================================================
# 2. Index Path Decoding & Vanilla Steam zh-TW Gap Extractor (Strictly Read-Only)
# =============================================================================
def _decode_index_all_paths(index_bin: Path) -> tuple[list[tuple[str, int]], dict[int, tuple[int, int, int]], dict[int, str]]:
    _, raw = bundles.decompress_bundle_oodle(index_bin)
    pos = 0
    bc, = struct.unpack_from("<I", raw, pos); pos += 4
    blist: list[tuple[str, int]] = []
    for _ in range(bc):
        nlen, = struct.unpack_from("<I", raw, pos); pos += 4
        name = raw[pos : pos + nlen].decode("utf-8"); pos += nlen
        usz, = struct.unpack_from("<I", raw, pos); pos += 4
        blist.append((name, usz))
    fc, = struct.unpack_from("<I", raw, pos); pos += 4
    fmap: dict[int, tuple[int, int, int]] = {}
    for i in range(fc):
        h, bi, off, sz = struct.unpack_from("<QIII", raw, pos + i * 20)
        fmap[h] = (bi, off, sz)
    pos += fc * 20
    tail = raw[pos:]
    tpos = 0
    prc, = struct.unpack_from("<I", tail, tpos); tpos += 4
    path_reps = [struct.unpack_from("<QIII", tail, tpos + i * 20) for i in range(prc)]
    tpos += prc * 20
    payload = config.decompress_oodle_bundle(tail[tpos:])

    h2p: dict[int, str] = {}
    for _rh, roff, rsz, _rrec in path_reps:
        seg = payload[roff : roff + rsz]
        p = 0
        bases: list[str] = []
        bp = False
        while p + 4 <= len(seg):
            cmd, = struct.unpack_from("<I", seg, p); p += 4
            if cmd == 0:
                bp = not bp
                if bp:
                    bases = []
                continue
            end = seg.find(b"\x00", p)
            if end < 0:
                break
            s = seg[p:end].decode("utf-8", "replace"); p = end + 1
            idx = cmd - 1
            full = (bases[idx] + s) if idx < len(bases) else s
            if bp:
                bases.append(full)
            else:
                fl = full.lower()
                h = bundles.murmur64a(fl.encode("utf-8"))
                if h in fmap:
                    h2p[h] = fl
    return blist, fmap, h2p


def _extract_vanilla_tw_from_steam_gaps(
    game_dir: Path,
    blist: list[tuple[str, int]],
    fmap: dict[int, tuple[int, int, int]],
    en_tables: dict[str, bytes],
) -> tuple[dict[str, bytes], dict[str, list[str]]]:
    """
    Strictly read-only: recover original Steam vanilla zh-TW .datc64 tables and large .csd
    Traditional Chinese blocks from unreferenced gaps in Bundles2\\Folders\\data\\ when the
    active game index has already been patched with Simplified Chinese.
    """
    fdir = game_dir / "Bundles2" / "Folders" / "data"
    if not fdir.is_dir():
        return {}, {}

    used_spans: dict[str, list[tuple[int, int]]] = {}
    for _h, (bi, off, sz) in fmap.items():
        bname = blist[bi][0].replace("/", "\\")
        used_spans.setdefault(bname, []).append((off, off + sz))

    # Build table match signatures: table -> (rc, rl, sep, rc_bytes, en_len, sample_col, tw_hint_chars)
    table_hints: dict[str, tuple[int, tuple[str, ...]]] = {
        "baseitemtypes.datc64": (32, ("神聖石", "混沌石", "藥劑")),
        "itemclasses.datc64": (8, ("生命藥劑", "魔力藥劑", "藥劑")),
        "words.datc64": (48, ("獵首", "獅眼", "靈石")),
        "activeskills.datc64": (8, ("裂地之擊", "火球", "攻擊")),
        "gemeffects.datc64": (32, ("輔助", "技能", "傷害")),
        "gemtags.datc64": (8, ("火焰", "冰冷", "法術")),
        "passiveskills.datc64": (50, ("魔力", "生命", "護甲")),
        "keywordpopups.datc64": (8, ("暈眩", "點燃", "冰凍")),
        "worldareas.datc64": (8, ("營地", "城鎮", "河岸")),
        "mappins.datc64": (40, ("奧格姆", "河岸", "營地")),
    }
    sigs: dict[str, tuple[int, int, int, bytes, int, int, tuple[bytes, ...]]] = {}
    for tname, (col, hints) in table_hints.items():
        eb = en_tables.get(tname)
        if not eb:
            continue
        rc, rl, sep = datc64.parse_datc64(eb)
        sigs[tname] = (rc, rl, sep, struct.pack("<I", rc), len(eb), col, tuple(h.encode("utf-16-le") for h in hints))

    tw_tables: dict[str, bytes] = {}
    tw_csd_by_key: dict[str, list[str]] = {}

    for p in sorted(fdir.rglob("*.bundle.bin")):
        try:
            fsize = p.stat().st_size
            if fsize > 40_000_000:
                continue
            rel_b = "Folders\\data\\" + str(p.relative_to(fdir)).removesuffix(".bundle.bin")
            spans = sorted(used_spans.get(rel_b, []))
            with p.open("rb") as fh:
                usz, = struct.unpack("<I", fh.read(4))
        except OSError:
            continue

        gaps: list[tuple[int, int]] = []
        cur = 0
        for a, b in spans:
            if a > cur + 200:
                gaps.append((cur, a))
            cur = max(cur, b)
        if usz > cur + 200:
            gaps.append((cur, usz))
        if not gaps:
            continue

        # Only decompress bundles that have unreferenced gaps!
        try:
            raw = config.decompress_oodle_bundle(p.read_bytes())
        except Exception:
            continue

        for ga, gb in gaps:
            chunk = raw[ga:gb]
            if len(chunk) < 200:
                continue

            # Check for .datc64 tables
            for tname, (rc, rl, sep, rc_b, en_len, _col, hint_bs) in sigs.items():
                if tname in tw_tables or len(chunk) < sep + 16:
                    continue
                pos = 0
                while True:
                    i = chunk.find(rc_b, pos)
                    if i < 0 or i + sep + 8 > len(chunk):
                        break
                    if chunk[i + sep : i + sep + 8] == b"\xbb" * 8:
                        probe_end = min(len(chunk), i + sep + max(en_len * 2, 65536))
                        var_slice = chunk[i + sep : probe_end]
                        if any(hb in var_slice for hb in hint_bs):
                            tw_tables[tname] = chunk[i:]
                            break
                    pos = i + 4

            # Check for vanilla CSD files containing Traditional Chinese blocks (skip tiny fragments)
            if len(chunk) >= 20000 and b'd\x00e\x00s\x00c\x00r\x00i\x00p\x00t\x00i\x00o\x00n\x00' in chunk[:4000]:
                if "Traditional Chinese".encode("utf-16-le") not in chunk:
                    continue
                boms = [m.start() for m in re.finditer(b"\xff\xfe", chunk)]
                if not boms:
                    boms = [0]
                for idx_i, bpos in enumerate(boms):
                    bend = boms[idx_i + 1] if idx_i + 1 < len(boms) else len(chunk)
                    sub = chunk[bpos:bend]
                    if len(sub) < 10000 or b'd\x00e\x00s\x00c\x00r\x00i\x00p\x00t\x00i\x00o\x00n\x00' not in sub[:4000]:
                        continue
                    if "Traditional Chinese".encode("utf-16-le") not in sub:
                        continue
                    try:
                        txt = csd.decode_csd(sub)
                        for sec in csd.split_csd_sections(txt):
                            if sec["type"] != "description":
                                continue
                            tc_lines = csd.get_lang_lines(sec, "Traditional Chinese")
                            if tc_lines and sec["key"] not in tw_csd_by_key:
                                tw_csd_by_key[sec["key"]] = tc_lines
                    except Exception:
                        continue

    return tw_tables, tw_csd_by_key


# =============================================================================
# 3. Official Trade2 Stats Fetcher (with Optional Offline File & Proxy Support)
# =============================================================================
def _http_get_json(url: str, *, proxy: str | None = None, no_proxy: bool = False, timeout: float = 25.0) -> Any:
    headers = {"User-Agent": "POE2-AllInOne-Helper/2.0", "Accept": "application/json"}
    handlers: list[Any] = []
    if no_proxy:
        handlers.append(urllib.request.ProxyHandler({}))
    elif proxy and proxy.strip():
        handlers.append(urllib.request.ProxyHandler({"http": proxy.strip(), "https": proxy.strip()}))
    opener = urllib.request.build_opener(*handlers)
    req = urllib.request.Request(url, headers=headers)
    with opener.open(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


# =============================================================================
# 4. Core Exporter
# =============================================================================
def _parse_csd_templates(lines: list[str] | None) -> list[tuple[str, str, str]]:
    out: list[tuple[str, str, str]] = []
    for ln in lines or []:
        m = _CSD_LINE_RE.match(ln.strip())
        if m:
            out.append((m.group(1), m.group(2), m.group(3).strip()))
    return out


def _read_dat_col(data: bytes | None, row: int, col: int) -> str:
    if data is None:
        return ""
    try:
        rc, rl, sep = datc64.parse_datc64(data)
        if row < 0 or row >= rc or col + 8 > rl:
            return ""
        off, = struct.unpack_from("<Q", data, 4 + row * rl + col)
        val = datc64.read_u16_str(data, sep, off)
        return val if val is not None else ""
    except Exception:
        return ""


def _build_table_reader(data: bytes | None) -> tuple[int, int, int, bytes] | None:
    if data is None:
        return None
    rc, rl, sep = datc64.parse_datc64(data)
    return rc, rl, sep, data


def _fast_cell(tbl: tuple[int, int, int, bytes] | None, row: int, col: int) -> str:
    if tbl is None:
        return ""
    rc, rl, sep, data = tbl
    if row < 0 or row >= rc or col + 8 > rl:
        return ""
    off, = struct.unpack_from("<Q", data, 4 + row * rl + col)
    hlen = len(data) - sep
    if off < 8 or off % 2 != 0 or off + 2 > hlen:
        return ""
    start = sep + off
    end = data.find(b"\x00\x00", start)
    while end >= 0 and (end - start) % 2:
        end = data.find(b"\x00\x00", end + 1)
    if end < 0:
        return ""
    try:
        return data[start:end].decode("utf-16-le")
    except UnicodeDecodeError:
        return ""


def export_trilingual_dictionary(
    *,
    game_dir: Path | None = None,
    patch_dir: Path = config.PATCHES_1_0_0C_DIR,
    output_path: Path = DEFAULT_DICT_OUTPUT,
    schema_output_path: Path = DEFAULT_SCHEMA_OUTPUT,
    match_report_path: Path = DEFAULT_STAT_MATCH_REPORT,
    sync_extension: bool = False,
    extension_output_path: Path = DEFAULT_EXTENSION_DICT_OUTPUT,
    offline_trade_stats_en: Path | None = None,
    offline_trade_stats_tw: Path | None = None,
    config_path: Path = config.CONFIG_PATH,
    proxy: str | None = None,
    no_proxy: bool = False,
) -> dict[str, Any]:
    """
    Build the complete EN / zh-CN (1.0.0.5.3) / zh-TW (vanilla) trilingual dictionary
    and align CSD stat templates with official api/trade2/data/stats.
    """
    gdir = (
        Path(game_dir).resolve()
        if game_dir
        else config.resolve_or_detect_game_dir(config_path=config_path, persist=False)
    )
    if not gdir or not config.is_valid_poe2_bundles2_dir(gdir):
        raise FileNotFoundError(f"未找到有效 POE2 游戏目录（缺少 Bundles2\\_.index.bin）：{gdir}")

    game_idx = gdir / "Bundles2" / "_.index.bin"
    patch_idx = Path(patch_dir) / "_.index.bin"
    patch_tiny = Path(patch_dir) / "Tiny.V0.1.bundle.bin"
    if not patch_idx.is_file() or not patch_tiny.is_file():
        raise FileNotFoundError(f"缺少融合补丁底板：{patch_dir}")

    acf = config.parse_steam_appmanifest(gdir)
    buildid = str(acf.get("buildid") or "unknown") if acf else "unknown"
    patch_meta = config.load_patch_1_0_0c_meta("sarasa")

    table_names = [
        "baseitemtypes.datc64",
        "itemclasses.datc64",
        "words.datc64",
        "uniquegoldprices.datc64",
        "activeskills.datc64",
        "gemeffects.datc64",
        "gemtags.datc64",
        "passiveskills.datc64",
        "keywordpopups.datc64",
        "worldareas.datc64",
        "mappins.datc64",
    ]

    # 1. Extract EN tables from game_dir (read-only) and CN tables from patches/1.0.0c/
    en_ext = bundles.extract_files_batch(game_idx, [f"data/balance/{t}" for t in table_names], allow_missing=True)
    en_tables = {t: en_ext[f"data/balance/{t}"] for t in table_names if f"data/balance/{t}" in en_ext}

    cn_ext = bundles.extract_files_batch(
        patch_idx,
        [f"data/balance/traditional chinese/{t}" for t in table_names if t != "uniquegoldprices.datc64"],
        allow_missing=True,
    )
    cn_tables = {
        t: cn_ext[f"data/balance/traditional chinese/{t}"]
        for t in table_names
        if f"data/balance/traditional chinese/{t}" in cn_ext
    }

    # 2. Extract vanilla zh-TW tables & CSD blocks (strictly read-only!)
    game_tc_probe = bundles.extract_files_batch(
        game_idx, ["data/balance/traditional chinese/baseitemtypes.datc64"], allow_missing=True
    )
    probe_bi = game_tc_probe.get("data/balance/traditional chinese/baseitemtypes.datc64")
    is_game_vanilla_tw = bool(probe_bi and "神聖石".encode("utf-16-le") in probe_bi)

    tw_tables: dict[str, bytes] = {}
    tw_csd_by_key: dict[str, list[str]] = {}
    if is_game_vanilla_tw:
        tw_ext = bundles.extract_files_batch(
            game_idx,
            [f"data/balance/traditional chinese/{t}" for t in table_names if t != "uniquegoldprices.datc64"],
            allow_missing=True,
        )
        tw_tables = {
            t: tw_ext[f"data/balance/traditional chinese/{t}"]
            for t in table_names
            if f"data/balance/traditional chinese/{t}" in tw_ext
        }
    else:
        g_blist, g_fmap, _ = _decode_index_all_paths(game_idx)
        tw_tables, tw_csd_by_key = _extract_vanilla_tw_from_steam_gaps(gdir, g_blist, g_fmap, en_tables)

    # 3. Build table sections
    # 3a. Item classes
    ic_en = _build_table_reader(en_tables.get("itemclasses.datc64"))
    ic_cn = _build_table_reader(cn_tables.get("itemclasses.datc64"))
    ic_tw = _build_table_reader(tw_tables.get("itemclasses.datc64"))
    item_classes: dict[int, tuple[str, str, str]] = {}
    if ic_en:
        for r in range(ic_en[0]):
            item_classes[r] = (
                _fast_cell(ic_en, r, 8),
                _fast_cell(ic_cn, r, 8),
                _fast_cell(ic_tw, r, 8),
            )

    # 3b. Base items (metadata_path / en / zh_cn / zh_tw / class)
    bi_en = _build_table_reader(en_tables.get("baseitemtypes.datc64"))
    bi_cn = _build_table_reader(cn_tables.get("baseitemtypes.datc64"))
    bi_tw = _build_table_reader(tw_tables.get("baseitemtypes.datc64"))
    base_items: list[dict[str, str]] = []
    supports_from_items: dict[str, dict[str, str]] = {}
    if bi_en:
        for r in range(bi_en[0]):
            mp = _fast_cell(bi_en, r, 0)
            en_nm = _fast_cell(bi_en, r, 32).strip()
            if not mp or not en_nm:
                continue
            cn_raw = price_labels_mod.strip_existing_price(_fast_cell(bi_cn, r, 32)).strip()
            cn_clean = clean_item_display_name(cn_raw, strip_deco=True)
            tw_clean = clean_item_display_name(_fast_cell(bi_tw, r, 32), strip_deco=True)
            cls_idx, = struct.unpack_from("<Q", bi_en[3], 4 + r * bi_en[1] + 8)
            cls_en, cls_cn, cls_tw = item_classes.get(cls_idx, ("", "", ""))
            entry = {
                "metadata_path": mp,
                "en": en_nm,
                "zh_cn": cn_clean or cn_raw,
                "zh_tw": tw_clean,
                "class": cls_en,
            }
            if cn_raw and cn_raw != entry["zh_cn"]:
                entry["zh_cn_raw"] = cn_raw
            if cls_cn:
                entry["class_cn"] = cls_cn
            if cls_tw:
                entry["class_tw"] = cls_tw
            base_items.append(entry)
            if "Support Gem" in cls_en:
                supports_from_items[en_nm.casefold()] = {
                    "id": mp,
                    "en": en_nm,
                    "zh_cn": entry["zh_cn"],
                    "zh_tw": tw_clean,
                }

    # 3c. Uniques (UniqueGoldPrices -> Words)
    ugp = en_tables.get("uniquegoldprices.datc64")
    w_en = _build_table_reader(en_tables.get("words.datc64"))
    w_cn = _build_table_reader(cn_tables.get("words.datc64"))
    w_tw = _build_table_reader(tw_tables.get("words.datc64"))
    uniques: list[dict[str, Any]] = []
    if ugp and w_en:
        ugp_rc, = struct.unpack_from("<I", ugp, 0)
        seen_w: set[int] = set()
        for r in range(ugp_rc):
            pos = 4 + r * 20
            if pos + 4 > len(ugp):
                break
            wrow, = struct.unpack_from("<I", ugp, pos)
            if wrow in seen_w or wrow >= w_en[0]:
                continue
            seen_w.add(wrow)
            en_u = _fast_cell(w_en, wrow, 48).strip() or _fast_cell(w_en, wrow, 4).strip()
            cn_u = clean_item_display_name(_fast_cell(w_cn, wrow, 48), strip_deco=False)
            tw_u = clean_item_display_name(_fast_cell(w_tw, wrow, 48), strip_deco=False)
            if en_u:
                uniques.append({"row_index": wrow, "en": en_u, "zh_cn": cn_u, "zh_tw": tw_u})

    # 3d. Skills (activeskills.datc64)
    as_en = _build_table_reader(en_tables.get("activeskills.datc64"))
    as_cn = _build_table_reader(cn_tables.get("activeskills.datc64"))
    as_tw = _build_table_reader(tw_tables.get("activeskills.datc64"))
    skills: list[dict[str, str]] = []
    skill_by_en_lower: dict[str, dict[str, str]] = {}
    if as_en:
        for r in range(as_en[0]):
            sid = _fast_cell(as_en, r, 0).strip()
            en_s = _fast_cell(as_en, r, 8).strip()
            if not en_s:
                continue
            rec = {
                "id": sid,
                "en": en_s,
                "zh_cn": _fast_cell(as_cn, r, 8).strip(),
                "zh_tw": _fast_cell(as_tw, r, 8).strip(),
            }
            skills.append(rec)
            skill_by_en_lower.setdefault(en_s.lower(), rec)

    # 3e. Supports (Support Gems from baseitemtypes + support gem descriptions from gemeffects)
    ge_en = _build_table_reader(en_tables.get("gemeffects.datc64"))
    ge_cn = _build_table_reader(cn_tables.get("gemeffects.datc64"))
    ge_tw = _build_table_reader(tw_tables.get("gemeffects.datc64"))
    supports: list[dict[str, str]] = sorted(supports_from_items.values(), key=lambda x: x["en"])
    if ge_en:
        seen_sup_ids = {s["id"] for s in supports}
        for r in range(ge_en[0]):
            gid = _fast_cell(ge_en, r, 0).strip()
            en_desc = strip_poe_markup(_fast_cell(ge_en, r, 32)).strip()
            if not gid or not en_desc or gid in seen_sup_ids:
                continue
            if "Support" in gid or en_desc.startswith("Supports "):
                supports.append({
                    "id": gid,
                    "en": en_desc,
                    "zh_cn": strip_poe_markup(_fast_cell(ge_cn, r, 32)).strip(),
                    "zh_tw": strip_poe_markup(_fast_cell(ge_tw, r, 32)).strip(),
                })
                seen_sup_ids.add(gid)

    # 3f. Gem tags
    gt_en = _build_table_reader(en_tables.get("gemtags.datc64"))
    gt_cn = _build_table_reader(cn_tables.get("gemtags.datc64"))
    gt_tw = _build_table_reader(tw_tables.get("gemtags.datc64"))
    gem_tags: list[dict[str, str]] = []
    if gt_en:
        for r in range(gt_en[0]):
            tid = _fast_cell(gt_en, r, 0).strip()
            en_t = strip_poe_markup(_fast_cell(gt_en, r, 8)).strip()
            if not tid and not en_t:
                continue
            gem_tags.append({
                "id": tid,
                "en": en_t,
                "zh_cn": strip_poe_markup(_fast_cell(gt_cn, r, 8)).strip(),
                "zh_tw": strip_poe_markup(_fast_cell(gt_tw, r, 8)).strip(),
            })

    # 3g. Passives (passiveskills.datc64)
    ps_en = _build_table_reader(en_tables.get("passiveskills.datc64"))
    ps_cn = _build_table_reader(cn_tables.get("passiveskills.datc64"))
    ps_tw = _build_table_reader(tw_tables.get("passiveskills.datc64"))
    passives: list[dict[str, str]] = []
    passive_by_en_lower: dict[str, dict[str, str]] = {}
    if ps_en:
        seen_p: set[tuple[str, str]] = set()
        for r in range(ps_en[0]):
            pid = _fast_cell(ps_en, r, 0).strip()
            en_p = _fast_cell(ps_en, r, 50).strip()
            if not en_p:
                continue
            cn_p = _fast_cell(ps_cn, r, 50).strip()
            tw_p = _fast_cell(ps_tw, r, 50).strip()
            key_p = (en_p, cn_p)
            if key_p in seen_p:
                continue
            seen_p.add(key_p)
            rec = {"id": pid, "en": en_p, "zh_cn": cn_p, "zh_tw": tw_p}
            passives.append(rec)
            passive_by_en_lower.setdefault(en_p.lower(), rec)

    # 3h. Keywords (keywordpopups.datc64)
    kp_en = _build_table_reader(en_tables.get("keywordpopups.datc64"))
    kp_cn = _build_table_reader(cn_tables.get("keywordpopups.datc64"))
    kp_tw = _build_table_reader(tw_tables.get("keywordpopups.datc64"))
    keywords: list[dict[str, str]] = []
    if kp_en:
        for r in range(kp_en[0]):
            kid = _fast_cell(kp_en, r, 0).strip()
            en_k = _fast_cell(kp_en, r, 8).strip()
            if not kid and not en_k:
                continue
            keywords.append({
                "id": kid,
                "en": en_k,
                "zh_cn": _fast_cell(kp_cn, r, 8).strip(),
                "zh_tw": _fast_cell(kp_tw, r, 8).strip(),
            })

    # 3i. World Areas (preserve [★]/[☆] star ratings!)
    wa_en = _build_table_reader(en_tables.get("worldareas.datc64"))
    wa_cn = _build_table_reader(cn_tables.get("worldareas.datc64"))
    wa_tw = _build_table_reader(tw_tables.get("worldareas.datc64"))
    world_areas: list[dict[str, str]] = []
    if wa_en:
        for r in range(wa_en[0]):
            wid = _fast_cell(wa_en, r, 0).strip()
            en_w = _fast_cell(wa_en, r, 8).strip()
            if not wid or not en_w or en_w == "NULL":
                continue
            cn_w = _fast_cell(wa_cn, r, 8).strip()
            tw_w = _fast_cell(wa_tw, r, 8).strip()
            sm = _STAR_TAG_RE.search(cn_w)
            world_areas.append({
                "id": wid,
                "en": en_w,
                "zh_cn": cn_w,
                "zh_tw": tw_w,
                "star_tag": sm.group(1) if sm else "",
            })

    # 3j. MapPins Rewards (Act 1-6 permanent rewards + flavour)
    mp_en = _build_table_reader(en_tables.get("mappins.datc64"))
    mp_cn = _build_table_reader(cn_tables.get("mappins.datc64"))
    mp_tw = _build_table_reader(tw_tables.get("mappins.datc64"))
    mappins_rewards: list[dict[str, str]] = []
    if mp_en:
        for r in range(mp_en[0]):
            mid = _fast_cell(mp_en, r, 0).strip()
            en_m = _fast_cell(mp_en, r, 40).strip()
            cn_m = _fast_cell(mp_cn, r, 40).strip()
            tw_m = _fast_cell(mp_tw, r, 40).strip()
            if not mid or not cn_m:
                continue
            rm = _REWARD_TAG_RE.search(cn_m)
            if rm or "永久" in cn_m or "巨白鲨" in cn_m:
                mappins_rewards.append({
                    "id": mid,
                    "en": en_m,
                    "zh_cn": strip_poe_markup(cn_m),
                    "zh_cn_raw": cn_m,
                    "zh_tw": tw_m,
                    "reward_tag": strip_poe_markup(rm.group(1)) if rm else "",
                    "flavour_cn": strip_poe_markup(_fast_cell(mp_cn, r, 48)).strip(),
                })

    # 4. Parse ALL .csd files from merged patch_dir (and vanilla zh-TW CSDs)
    p_blist, p_fmap, p_h2p = _decode_index_all_paths(patch_idx)
    p_tiny_bidx = next(i for i, (n, _) in enumerate(p_blist) if n == "Tiny.V0.1")
    _, p_tiny_raw = bundles.decompress_bundle_oodle(patch_tiny)

    csd_paths = sorted(p for p in p_h2p.values() if p.endswith(".csd"))
    # Prioritize core stat_descriptions first so canonical templates win!
    def _csd_priority(p: str) -> tuple[int, str]:
        if p == "data/statdescriptions/stat_descriptions.csd":
            return (0, p)
        if p.count("/") == 2:
            return (1, p)
        return (2, p)

    csd_paths.sort(key=_csd_priority)

    # Index CSD entries by stat_id -> merged record, plus fast normalization lookups
    csd_records_by_key: dict[str, dict[str, Any]] = {}
    csd_exact: dict[str, list[tuple[str, str, str, str]]] = {}    # norm_en -> [(stat_key, en_tpl, cn_tpl, tw_tpl)]
    csd_relaxed: dict[str, list[tuple[str, str, str, str]]] = {}
    csd_param_patterns: list[tuple[re.Pattern[str], str, str, str, str]] = []
    seen_param_ns: set[str] = set()

    for cpath in csd_paths:
        h = bundles.murmur64a(cpath.encode("utf-8"))
        rec = p_fmap.get(h)
        if not rec or rec[0] != p_tiny_bidx:
            continue
        _, off, sz = rec
        try:
            txt = csd.decode_csd(p_tiny_raw[off : off + sz])
            secs = csd.split_csd_sections(txt)
        except Exception:
            continue

        for sec in secs:
            if sec["type"] != "description":
                continue
            key = sec["key"]
            en_tpls = _parse_csd_templates(sec.get("en_lines"))
            if not en_tpls:
                continue
            cn_tpls = _parse_csd_templates(csd.get_lang_lines(sec, "Traditional Chinese"))
            tw_tpls = _parse_csd_templates(tw_csd_by_key.get(key))

            cn_by_cond = {cond: t for cond, t, _ in cn_tpls}
            tw_by_cond = {cond: t for cond, t, _ in tw_tpls}

            # Store canonical representation of this CSD key
            if key not in csd_records_by_key:
                e0 = strip_poe_markup(en_tpls[0][1])
                c0 = strip_poe_markup(cn_by_cond.get(en_tpls[0][0], cn_tpls[0][1] if cn_tpls else ""))
                t0 = strip_poe_markup(tw_by_cond.get(en_tpls[0][0], tw_tpls[0][1] if tw_tpls else ""))
                csd_records_by_key[key] = {
                    "stat_id": key,
                    "en": e0,
                    "zh_cn": c0,
                    "zh_tw": t0,
                    "en_norm": normalize_stat_strict(e0),
                    "source_csd": cpath,
                    "trade_stat_ids": [],
                    "trade_types": [],
                }

            for idx_i, (cond, en_raw, flags) in enumerate(en_tpls):
                en_clean = strip_poe_markup(en_raw)
                cn_raw = cn_by_cond.get(cond) or (cn_tpls[idx_i][1] if idx_i < len(cn_tpls) else (cn_tpls[0][1] if cn_tpls else ""))
                tw_raw = tw_by_cond.get(cond) or (tw_tpls[idx_i][1] if idx_i < len(tw_tpls) else (tw_tpls[0][1] if tw_tpls else ""))
                cn_clean = strip_poe_markup(cn_raw)
                tw_clean = strip_poe_markup(tw_raw)

                ns = normalize_stat_strict(en_raw)
                if not ns:
                    continue
                tup = (key, en_clean, cn_clean, tw_clean)
                csd_exact.setdefault(ns, []).append(tup)
                nr = normalize_stat_relaxed(en_raw)
                if nr:
                    csd_relaxed.setdefault(nr, []).append(tup)

                if "#" in ns and ns not in seen_param_ns and (
                    any(tok in flags for tok in ("passive_hash", "specific_skill", "display_indexable", "affliction"))
                    or ns.startswith(("allocates #", "passives in radius of #", "grants #", "sacrifice up to #", "# to level of all #"))
                ):
                    seen_param_ns.add(ns)
                    pat = "^" + re.escape(ns).replace(r"\#", r".+") + "$"
                    csd_param_patterns.append((re.compile(pat), key, en_clean, cn_clean, tw_clean))

    # 5. Fetch/Load official trade2 stats (EN + TW) and align!
    if offline_trade_stats_en and Path(offline_trade_stats_en).is_file():
        trade_en_doc = json.loads(Path(offline_trade_stats_en).read_text(encoding="utf-8"))
    else:
        trade_en_doc = _http_get_json(TRADE2_STATS_EN_URL, proxy=proxy, no_proxy=no_proxy)

    trade_tw_by_id: dict[str, str] = {}
    try:
        if offline_trade_stats_tw and Path(offline_trade_stats_tw).is_file():
            trade_tw_doc = json.loads(Path(offline_trade_stats_tw).read_text(encoding="utf-8"))
        else:
            trade_tw_doc = _http_get_json(TRADE2_STATS_TW_URL, proxy=proxy, no_proxy=no_proxy)
        for g in trade_tw_doc.get("result") or []:
            for e in g.get("entries") or []:
                if e.get("id") and e.get("text"):
                    trade_tw_by_id[str(e["id"])] = str(e["text"])
    except Exception:
        pass

    # Pseudo-stat official Chinese translations
    pseudo_cn_map = {
        "pseudo.pseudo_total_cold_resistance": "+#% 总计冰霜抗性",
        "pseudo.pseudo_total_fire_resistance": "+#% 总计火焰抗性",
        "pseudo.pseudo_total_lightning_resistance": "+#% 总计闪电抗性",
        "pseudo.pseudo_total_elemental_resistance": "+#% 总计元素抗性",
        "pseudo.pseudo_total_chaos_resistance": "+#% 总计混沌抗性",
        "pseudo.pseudo_total_resistance": "+#% 总计抗性",
        "pseudo.pseudo_total_life": "+# 总计最大生命",
        "pseudo.pseudo_total_mana": "+# 总计最大魔力",
        "pseudo.pseudo_total_energy_shield": "+# 总计最大能量护盾",
        "pseudo.pseudo_total_strength": "+# 总计力量",
        "pseudo.pseudo_total_dexterity": "+# 总计敏捷",
        "pseudo.pseudo_total_intelligence": "+# 总计智慧",
        "pseudo.pseudo_total_all_attributes": "+# 总计全属性",
        "pseudo.pseudo_total_attack_speed": "#% 总计攻击速度提高",
        "pseudo.pseudo_total_cast_speed": "#% 总计施法速度提高",
        "pseudo.pseudo_total_movement_speed": "#% 总计移动速度提高",
    }

    pseudo_stats: list[dict[str, str]] = []
    trade_stats_index: dict[str, dict[str, Any]] = {}

    total_trade_non_pseudo = 0
    matched_trade_non_pseudo = 0
    breakdown: dict[str, int] = {
        "exact": 0,
        "relaxed": 0,
        "radius_composed": 0,
        "bonded_composed": 0,
        "option_pattern": 0,
        "grants_skill": 0,
        "keystone_passive": 0,
    }
    unmatched_items: list[dict[str, str]] = []
    unmatched_reasons: dict[str, int] = {}

    # Build a synthetic CSD record for composed/special trade2 groups so they also appear in stats!
    def _record_match(
        eid: str,
        gid: str,
        raw_txt: str,
        csd_key: str,
        cn_tpl: str,
        tw_tpl: str,
        method: str,
    ) -> None:
        nonlocal matched_trade_non_pseudo
        matched_trade_non_pseudo += 1
        breakdown[method] = breakdown.get(method, 0) + 1
        tw_final = trade_tw_by_id.get(eid) or tw_tpl
        if csd_key in csd_records_by_key:
            rec = csd_records_by_key[csd_key]
            if eid not in rec["trade_stat_ids"]:
                rec["trade_stat_ids"].append(eid)
            if gid not in rec["trade_types"]:
                rec["trade_types"].append(gid)
            if not rec["zh_tw"] and tw_final:
                rec["zh_tw"] = tw_final
        trade_stats_index[eid] = {
            "id": eid,
            "type": gid,
            "en": raw_txt,
            "zh_cn": cn_tpl,
            "zh_tw": tw_final,
            "csd_stat_id": csd_key,
            "match_method": method,
        }

    def _classify_unmatched(gid: str, eid: str, txt: str) -> str:
        if "|" in eid:
            return "option_expanded_no_csd_pattern"
        if gid == "sanctum":
            return "sanctum_specific_stat"
        if gid == "skill":
            return "skill_grant_not_in_activeskills"
        if gid == "rune" and _BONDED_RE.match(txt):
            return "bonded_inner_stat_phrasing_diff"
        if "(" in txt and txt.endswith(")"):
            return "trade2_disambiguated_or_legacy_stat"
        return "trade2_api_only_or_rephrased"

    for group in trade_en_doc.get("result") or []:
        gid = str(group.get("id") or "")
        for entry in group.get("entries") or []:
            eid = str(entry.get("id") or "")
            raw_txt = str(entry.get("text") or "")
            if not eid or not raw_txt:
                continue
            if gid == "pseudo":
                pseudo_stats.append({
                    "id": eid,
                    "en": raw_txt,
                    "zh_cn": pseudo_cn_map.get(eid, ""),
                    "zh_tw": trade_tw_by_id.get(eid, ""),
                })
                continue

            total_trade_non_pseudo += 1
            ns = normalize_stat_strict(raw_txt)
            nr = normalize_stat_relaxed(raw_txt)
            is_pipe = "|" in eid

            # Pass 1: exact strict match
            if ns in csd_exact:
                ck, _et, cn_t, tw_t = csd_exact[ns][0]
                _record_match(eid, gid, raw_txt, ck, cn_t, tw_t, "exact")
                continue

            # Pass 2: relaxed match
            if nr in csd_relaxed:
                ck, _et, cn_t, tw_t = csd_relaxed[nr][0]
                _record_match(eid, gid, raw_txt, ck, cn_t, tw_t, "relaxed")
                continue

            # Pass 3: Bonded: <inner stat> (PoE2 Shaman/Rune bonded modifiers)
            cleaned_raw = re.sub(r"\s*\([^()]+\)\s*$", "", strip_poe_markup(raw_txt)).strip()
            if _BONDED_RE.match(cleaned_raw):
                inner = _BONDED_RE.sub("", cleaned_raw).strip()
                ins, inr = normalize_stat_strict(inner), normalize_stat_relaxed(inner)
                hit_b = csd_exact.get(ins) or csd_relaxed.get(inr)
                if hit_b:
                    ck, _et, cn_t, tw_t = hit_b[0]
                    _record_match(
                        eid, gid, raw_txt, ck,
                        f"羁绊：{cn_t}" if cn_t else "",
                        f"羈絆：{tw_t}" if tw_t else "",
                        "bonded_composed",
                    )
                    continue

            # Pass 4: Small/Notable Passive Skills in Radius also grant <inner stat>
            m_rad = _RADIUS_RE.match(cleaned_raw)
            if m_rad:
                kind = m_rad.group(1).lower()
                inner = _RADIUS_RE.sub("", cleaned_raw).strip()
                ins, inr = normalize_stat_strict(inner), normalize_stat_relaxed(inner)
                hit_r = csd_exact.get(ins) or csd_relaxed.get(inr)
                if hit_r:
                    ck, _et, cn_t, tw_t = hit_r[0]
                    pref_cn = "范围内的核心天赋还会提供：" if kind == "notable" else "范围内的小天赋还会提供："
                    pref_tw = "範圍內的核心天賦還會賦予：" if kind == "notable" else "範圍內的小天賦還會賦予："
                    _record_match(
                        eid, gid, raw_txt, ck,
                        (pref_cn + cn_t) if cn_t else "",
                        (pref_tw + tw_t) if tw_t else "",
                        "radius_composed",
                    )
                    continue

            # Pass 5: Grants Skill: Level # <ActiveSkill>
            m_gs = _GRANTS_SKILL_RE.match(cleaned_raw)
            if m_gs:
                sk_name = m_gs.group(1).strip().lower()
                sk = skill_by_en_lower.get(sk_name)
                if sk:
                    _record_match(
                        eid, gid, raw_txt, f"skill:{sk['id']}",
                        f"赋予技能：等级 # {sk['zh_cn']}" if sk["zh_cn"] else "",
                        f"賦予技能：等級 # {sk['zh_tw']}" if sk["zh_tw"] else "",
                        "grants_skill",
                    )
                    continue

            # Pass 6: Option-expanded trade2 stats (`stat_xxx|opt`) matched against CSD parameter patterns or passives
            if is_pipe:
                matched_pat = False
                for rx, ck, _et, cn_t, tw_t in csd_param_patterns:
                    if rx.match(ns):
                        _record_match(eid, gid, raw_txt, ck, cn_t, tw_t, "option_pattern")
                        matched_pat = True
                        break
                if matched_pat:
                    continue
                # Direct keystone/notable passive name option (e.g., Megalomaniac / Timeless / From Nothing)
                p_hit = passive_by_en_lower.get(cleaned_raw.lower())
                if p_hit:
                    _record_match(eid, gid, raw_txt, f"passive:{p_hit['id']}", p_hit["zh_cn"], p_hit["zh_tw"], "keystone_passive")
                    continue

            reason = _classify_unmatched(gid, eid, raw_txt)
            unmatched_reasons[reason] = unmatched_reasons.get(reason, 0) + 1
            unmatched_items.append({"id": eid, "group": gid, "text": raw_txt, "reason": reason})

    match_rate = round((matched_trade_non_pseudo / total_trade_non_pseudo) * 100.0, 2) if total_trade_non_pseudo else 0.0

    # Keep all CSD stat entries that matched trade2 + all core stat_descriptions entries
    stats_list = [
        rec for rec in csd_records_by_key.values()
        if rec["trade_stat_ids"] or rec["source_csd"] in (
            "data/statdescriptions/stat_descriptions.csd",
            "data/statdescriptions/map_stat_descriptions.csd",
            "data/statdescriptions/tablet_stat_descriptions.csd",
            "data/statdescriptions/passive_skill_stat_descriptions.csd",
            "data/statdescriptions/sanctum_relic_stat_descriptions.csd",
        )
    ]

    generated_at = datetime.now().isoformat(timespec="seconds")
    dict_doc: dict[str, Any] = {
        "schema_version": DICT_SCHEMA_VERSION,
        "game_version": "1.0.0c",
        "localization_version": str(patch_meta.get("source_localization_version") or "1.0.0c(1.0.0.5.3)_20261219"),
        "buildid": buildid,
        "generated_at": generated_at,
        "counts": {
            "base_items": len(base_items),
            "uniques": len(uniques),
            "skills": len(skills),
            "supports": len(supports),
            "gem_tags": len(gem_tags),
            "passives": len(passives),
            "keywords": len(keywords),
            "world_areas": len(world_areas),
            "mappins_rewards": len(mappins_rewards),
            "stats": len(stats_list),
            "trade_stats_indexed": len(trade_stats_index),
            "pseudo_stats": len(pseudo_stats),
        },
        "base_items": base_items,
        "uniques": uniques,
        "skills": skills,
        "supports": supports,
        "gem_tags": gem_tags,
        "passives": passives,
        "keywords": keywords,
        "world_areas": world_areas,
        "mappins_rewards": mappins_rewards,
        "stats": stats_list,
        "trade_stats_index": trade_stats_index,
        "pseudo_stats": pseudo_stats,
    }

    schema_errors = validate_trilingual_dict_schema(dict_doc)
    if schema_errors:
        raise ValueError("三语词典 Schema 校验失败：" + "; ".join(schema_errors[:5]))

    # Write schema, dictionary, optional extension copy, and match report atomically
    config.atomic_write_json(schema_output_path, build_trilingual_dict_json_schema())
    config.atomic_write_json(output_path, dict_doc)

    synced_ext_path: str | None = None
    synced_runtime_path: str | None = None
    runtime_bytes: int | None = None
    if sync_extension:
        config.atomic_write_json(extension_output_path, dict_doc)
        synced_ext_path = str(extension_output_path)
        synced_runtime_path = str(extension_output_path.parent / "poe2_runtime_i18n.json")
        runtime_bytes = write_runtime_i18n(dict_doc, Path(synced_runtime_path))

    match_report = {
        "generated_at": generated_at,
        "game_version": dict_doc["game_version"],
        "buildid": buildid,
        "total_trade_stats": total_trade_non_pseudo,
        "matched_trade_stats": matched_trade_non_pseudo,
        "unmatched_trade_stats": len(unmatched_items),
        "match_rate_pct": match_rate,
        "meets_95pct_gate": match_rate >= 95.0,
        "breakdown": breakdown,
        "unmatched_by_reason": unmatched_reasons,
        "unmatched_samples": unmatched_items[:300],
    }
    config.atomic_write_json(match_report_path, match_report)

    return {
        "status": "ok",
        "output_path": str(output_path),
        "schema_path": str(schema_output_path),
        "match_report_path": str(match_report_path),
        "synced_extension_path": synced_ext_path,
        "synced_runtime_i18n_path": synced_runtime_path,
        "runtime_i18n_bytes": runtime_bytes,
        "buildid": buildid,
        "counts": dict_doc["counts"],
        "stat_match_rate_pct": match_rate,
        "matched_trade_stats": matched_trade_non_pseudo,
        "total_trade_stats": total_trade_non_pseudo,
        "meets_95pct_gate": match_rate >= 95.0,
        "tw_source": "vanilla_game_index" if is_game_vanilla_tw else f"steam_folders_data_gaps({len(tw_tables)}_tables+{len(tw_csd_by_key)}_csd)",
    }


# =============================================================================
# 5. JSON Schema Definition & Validator
# =============================================================================
def build_trilingual_dict_json_schema() -> dict[str, Any]:
    return {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "title": "POE2 Trilingual Dictionary Schema",
        "type": "object",
        "required": [
            "schema_version",
            "game_version",
            "buildid",
            "generated_at",
            "counts",
            "base_items",
            "uniques",
            "skills",
            "supports",
            "gem_tags",
            "passives",
            "keywords",
            "world_areas",
            "mappins_rewards",
            "stats",
            "trade_stats_index",
            "pseudo_stats",
        ],
        "properties": {
            "schema_version": {"type": "integer", "minimum": 1},
            "game_version": {"type": "string", "minLength": 1},
            "buildid": {"type": "string", "minLength": 1},
            "generated_at": {"type": "string", "minLength": 10},
            "counts": {"type": "object"},
            "base_items": {
                "type": "array",
                "items": {
                    "type": "object",
                    "required": ["metadata_path", "en", "zh_cn", "zh_tw", "class"],
                },
            },
            "uniques": {
                "type": "array",
                "items": {"type": "object", "required": ["en", "zh_cn", "zh_tw"]},
            },
            "skills": {"type": "array"},
            "supports": {"type": "array"},
            "gem_tags": {"type": "array"},
            "passives": {"type": "array"},
            "keywords": {"type": "array"},
            "world_areas": {"type": "array"},
            "mappins_rewards": {"type": "array"},
            "stats": {
                "type": "array",
                "items": {
                    "type": "object",
                    "required": ["stat_id", "en", "zh_cn", "zh_tw", "trade_stat_ids"],
                },
            },
            "trade_stats_index": {"type": "object"},
            "pseudo_stats": {"type": "array"},
        },
    }


def validate_trilingual_dict_schema(doc: Any) -> list[str]:
    """Validate dictionary document against the POE2 Trilingual Dictionary schema."""
    errors: list[str] = []
    if not isinstance(doc, dict):
        return ["root must be an object"]

    required_top = [
        "schema_version", "game_version", "buildid", "generated_at", "counts",
        "base_items", "uniques", "skills", "supports", "gem_tags",
        "passives", "keywords", "world_areas", "mappins_rewards", "stats",
        "trade_stats_index", "pseudo_stats",
    ]
    for k in required_top:
        if k not in doc:
            errors.append(f"missing top-level key: {k}")
    if errors:
        return errors

    if not isinstance(doc["schema_version"], int) or doc["schema_version"] < 1:
        errors.append("schema_version must be integer >= 1")
    for sk in ("game_version", "buildid", "generated_at"):
        if not isinstance(doc[sk], str) or not doc[sk].strip():
            errors.append(f"{sk} must be non-empty string")
    try:
        datetime.fromisoformat(str(doc["generated_at"]))
    except ValueError:
        errors.append(f"generated_at is not valid ISO-8601: {doc['generated_at']!r}")

    list_sections = (
        "base_items", "uniques", "skills", "supports", "gem_tags",
        "passives", "keywords", "world_areas", "mappins_rewards", "stats", "pseudo_stats",
    )
    for sec in list_sections:
        if not isinstance(doc[sec], list) or len(doc[sec]) == 0:
            errors.append(f"section {sec} must be a non-empty list")

    if not isinstance(doc["trade_stats_index"], dict) or len(doc["trade_stats_index"]) == 0:
        errors.append("trade_stats_index must be a non-empty object")

    # Spot-check item schemas
    for idx, item in enumerate(doc["base_items"][:50]):
        for req in ("metadata_path", "en", "zh_cn", "zh_tw", "class"):
            if req not in item or not isinstance(item[req], str):
                errors.append(f"base_items[{idx}] missing string key {req}")
                break
    for idx, item in enumerate(doc["uniques"][:50]):
        for req in ("en", "zh_cn", "zh_tw"):
            if req not in item or not isinstance(item[req], str):
                errors.append(f"uniques[{idx}] missing string key {req}")
                break
    for idx, item in enumerate(doc["stats"][:50]):
        for req in ("stat_id", "en", "zh_cn", "zh_tw"):
            if req not in item or not isinstance(item[req], str):
                errors.append(f"stats[{idx}] missing string key {req}")
                break
        if not isinstance(item.get("trade_stat_ids"), list):
            errors.append(f"stats[{idx}].trade_stat_ids must be list")

    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Export POE2 EN/zh-CN/zh-TW Trilingual Dictionary")
    parser.add_argument("--game-dir", type=Path, default=None)
    parser.add_argument("--patch-dir", type=Path, default=config.PATCHES_1_0_0C_DIR)
    parser.add_argument("--out", type=Path, default=DEFAULT_DICT_OUTPUT)
    parser.add_argument("--match-report", type=Path, default=DEFAULT_STAT_MATCH_REPORT)
    parser.add_argument("--sync-extension", action="store_true")
    parser.add_argument("--offline-trade-stats-en", type=Path, default=None)
    parser.add_argument("--offline-trade-stats-tw", type=Path, default=None)
    parser.add_argument("--proxy", type=str, default=None)
    parser.add_argument("--no-proxy", action="store_true")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--runtime-only", action="store_true", help="仅从现有三语词典生成 ≤3MB 精简运行时词库 poe2_runtime_i18n.json（不读写游戏目录）")
    parser.add_argument("--dict-in", type=Path, default=DEFAULT_DICT_OUTPUT, help="配合 --runtime-only 的输入三语词典路径")
    parser.add_argument("--runtime-out", type=Path, default=DEFAULT_RUNTIME_I18N_OUTPUT, help="配合 --runtime-only 的输出精简词库路径")
    args = parser.parse_args(argv)

    if args.runtime_only:
        dict_doc = json.loads(args.dict_in.read_text(encoding="utf-8"))
        n = write_runtime_i18n(dict_doc, args.runtime_out)
        res = {"status": "ok", "runtime_only": True, "output_path": str(args.runtime_out), "bytes": n, "max_bytes": RUNTIME_I18N_MAX_BYTES}
        if args.json:
            print(json.dumps(res, ensure_ascii=False, indent=2))
        else:
            print(f"[OK] Runtime i18n dictionary written to {res['output_path']} ({n} bytes <= {RUNTIME_I18N_MAX_BYTES})")
        return 0

    res = export_trilingual_dictionary(
        game_dir=args.game_dir,
        patch_dir=args.patch_dir,
        output_path=args.out,
        match_report_path=args.match_report,
        sync_extension=args.sync_extension,
        offline_trade_stats_en=args.offline_trade_stats_en,
        offline_trade_stats_tw=args.offline_trade_stats_tw,
        proxy=args.proxy,
        no_proxy=args.no_proxy,
    )
    if args.json:
        print(json.dumps(res, ensure_ascii=False, indent=2))
    else:
        print(f"[OK] Trilingual dictionary exported to {res['output_path']}")
        print(f"  TW source      : {res['tw_source']}")
        print(f"  Counts         : {res['counts']}")
        print(f"  Trade2 stat alignment: {res['matched_trade_stats']}/{res['total_trade_stats']} ({res['stat_match_rate_pct']}%) | >=95% gate: {res['meets_95pct_gate']}")
    return 0 if res["meets_95pct_gate"] else 2


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
r"""
POE2 1.0 AA 混合掉落过滤器生成器 (Solid Value-Tier Palette v3.2 + NeverSink 1.0.1a + 剑心 1219 + AA音效 151项四源中文语音)

特性:
  1. 5 档成长过滤（AA_1_剧情开荒 ~ AA_5_终局打宝），专为 POE2 1.0 国际服本地使用打造。
  2. 实时联动工具箱 `cache/price_cache/<league>/prices.csv`，内置同系阶梯单调性异常价格纠偏
     与 SHA256 完整性校验，无缓存/断网时自动回退内置 `price_snapshot.json`。
  3. 默认沿用 NeverSink 分类底色与图标，价格数字分六色，神圣级白底红字，常规材料黑底。
  4. NeverSink 1.0.1a 稳健策略增强：`AlwaysShow True` 官方必显保护、1.0.1 赛季通货 `Sanguar Oil/Thread`、
     81+ 经济热销白底与 1.0 新武器/陷阱/盾牌底材、T14-16 腐化 7-8 词满词高爆率引路石、
     `HasVaalUniqueMod True` 瓦尔词缀暗金保护、未知热修新通货显眼兜底 (`RestEx`)。
  5. 本地简体中文语音：`CustomAlertSoundOptional "AA音效/<中文>.mp3" <calibrated_vol>` + 全块 `DisableDropSound`，
     151 项四源语音（曼波唱歌 54 / 剑心音效 83 / 文子 12 / 剑心高清重制 2）统一 `-16 LUFS` 响度并按 6 档掉落价值阶梯（130~300）精准适配，高价值音效随行情触发，玩家可自由替换 `AA音效/` 下同名 MP3。
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any

if __package__:
    from . import market_style
    from ..price_vendor.poe2_price_labels import strip_existing_price
else:
    import sys
    import market_style
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "price_vendor"))
    from poe2_price_labels import strip_existing_price

TOOLBOX_ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_ASSETS_DIR = TOOLBOX_ROOT / "assets" / "filter"
DEFAULT_PRICE_CACHE_DIR = TOOLBOX_ROOT / "cache" / "price_cache"
DEFAULT_OUT_DIR = TOOLBOX_ROOT / "cache" / "generated_filters"


# =============================================================================
# 1. Live Price Loader (Toolbox Sync + Anomaly Guardrail + Snapshot Fallback)
# =============================================================================
_PRICE_UNIT_LETTER = {
    "D": "D", "E": "E", "C": "C",
    "神圣": "D", "神圣石": "D",
    "崇高": "E", "崇高石": "E",
    "混沌": "C", "混沌石": "C",
}
# 兼容简中物价后缀（12神圣 / 3.57混沌 / 5崇高）与旧简写（12D），
# 以及低置信度前缀 `<1神圣` 与合并区间前缀 `~12.5神圣`。
_PRICE_PARSE_RE = re.compile(
    r"^([0-9]+(?:\.[0-9]+)?)\s*(神圣石?|崇高石?|混沌石?|[DCE])$",
    re.IGNORECASE,
)


def parse_price_to_chaos(price_str: str, divine_chaos: float, chaos_exalted: float) -> float:
    s = (price_str or "").strip().replace("～", "~").replace("＜", "<").replace(" ", "")
    if not s:
        return 0.0
    # 去掉低置信度 / 合并区间前缀，均按名义价格解析
    low_confidence = False
    while s and s[0] in "~<":
        if s[0] == "<":
            low_confidence = True
        s = s[1:]
    m = _PRICE_PARSE_RE.fullmatch(s)
    if not m:
        return 0.0
    val = float(m.group(1))
    if low_confidence:
        # `<N` 表示不足 N：取半个单位作为保守代表值（`<1神圣` = 0.5 神圣）
        val = val * 0.5
    u = _PRICE_UNIT_LETTER.get(m.group(2).upper()) or _PRICE_UNIT_LETTER.get(m.group(2))
    if u == "D":
        return val * divine_chaos
    if u == "C":
        return val
    return val / max(chaos_exalted, 1.0)


def _league_slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", (name or "").strip().lower()).strip("_")


def _file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def _safe_pos_float(val: Any, default: float) -> float:
    try:
        f = float(val)
        return f if f > 0 else default
    except (TypeError, ValueError):
        return default


def _sanitize_priced_map(by_en: dict[str, dict[str, Any]], divine_chaos: float) -> list[str]:
    """
    同系阶梯单调性与极端孤岛异常值纠偏（与 core/price_engine.py 保持一致的双重防线）：
    - 防止如 `Lesser Essence of the Mind` 错报 `1D` 而同系 `Perfect Essence of the Mind` 仅 `4.81E`。
    - 防止普通低阶通货碎片（`Transmutation/Regal/Artificer's/Chance Shard`）异常飙至 `>= 1D`。
    """
    fixes: list[str] = []

    # 1. Same-family tier monotonicity: Lesser < Normal < Greater < Perfect
    essence_re = re.compile(r"^(?:(Lesser|Greater|Perfect)\s+)?(Essence of .+)$")
    rune_re = re.compile(r"^(?:(Lesser|Greater|Perfect)\s+)?(.+\sRune.*)$")
    orb_re = re.compile(r"^(?:(Lesser|Greater|Perfect)\s+)?((?:Chaos|Exalted|Regal|Jeweller's)\s+Orb|Orb of (?:Augmentation|Transmutation))$")
    emotion_re = re.compile(r"^(?:(Ancient)\s+)?(?:(Diluted|Concentrated)\s+)?(Liquid .+)$")

    tier_rank = {"Lesser": 0, "": 1, "Greater": 2, "Perfect": 3}
    emo_rank = {"Diluted": 0, "": 1, "Concentrated": 2}

    families: dict[tuple[str, str], list[tuple[int, str]]] = {}
    for en in by_en:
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
            if base in by_en:
                families[("rune", base)].append((1, base))
            continue
        m = emotion_re.fullmatch(en)
        if m and m.group(3) != "Liquid Verisium":
            prefix = m.group(1) or ""
            families.setdefault(("emotion", f"{prefix}:{m.group(3)}"), []).append((emo_rank[m.group(2) or ""], en))

    for (_, _fam), members in families.items():
        # Deduplicate while keeping highest-rank reference
        uniq = sorted(set(members), key=lambda x: x[0])
        if len(uniq) < 2:
            continue
        # Walk from highest tier down: catch extreme thin-market outliers (>= 0.5D AND >= 5x higher tier)
        # matching core/price_engine.py (avoids false positives on legitimate 1C-3C crafting essences!)
        highest_rank, highest_en = uniq[-1]
        cap_c = by_en[highest_en]["chaos"]
        cap_str = by_en[highest_en]["price_str"]
        for rank, en in reversed(uniq[:-1]):
            cur_c = by_en[en]["chaos"]
            if cap_c > 0 and cur_c >= 0.5 * divine_chaos and cur_c >= cap_c * 5.0:
                old_str = by_en[en]["price_str"]
                by_en[en]["chaos"] = cap_c
                by_en[en]["price_str"] = cap_str
                fixes.append(f"{en}: {old_str} -> {cap_str} (capped by {highest_en})")
            elif 0 < cur_c < cap_c:
                cap_c = cur_c
                cap_str = by_en[en]["price_str"]
                highest_en = en

    # 2. Low-tier shard cap (ordinary currency shards cannot plausibly exceed 1D)
    low_shards = {"Transmutation Shard", "Regal Shard", "Artificer's Shard", "Chance Shard"}
    for sh in low_shards:
        ent = by_en.get(sh)
        if ent and ent["chaos"] >= 0.8 * divine_chaos:
            old_str = ent["price_str"]
            ent["chaos"] = 0.05
            ent["price_str"] = "<1E"
            fixes.append(f"{sh}: {old_str} -> <1E (shard cap)")

    return fixes


def find_latest_toolbox_price_cache(
    cache_root: Path,
    *,
    expected_league: str | None = None,
) -> list[tuple[Path, Path, dict[str, Any]]]:
    """Return candidate `(meta_path, csv_path, meta)` sorted with expected league first, then newest `fetched_at`."""
    if not cache_root.exists():
        return []
    want_slug = _league_slug(expected_league or "")
    candidates: list[tuple[int, str, Path, Path, dict[str, Any]]] = []
    for meta_path in cache_root.glob("*/cache_meta.json"):
        csv_path = meta_path.parent / "prices.csv"
        if not csv_path.is_file():
            continue
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            if not isinstance(meta, dict):
                continue
            expected_sha = str(meta.get("prices_csv_sha256") or "").strip().lower()
            if expected_sha and _file_sha256(csv_path).lower() != expected_sha:
                continue
            fetched_at = str(meta.get("fetched_at") or "")
            meta_slug = _league_slug(str(meta.get("league") or ""))
            if want_slug and want_slug != meta_slug:
                continue
            league_match = int(bool(want_slug))
            candidates.append((league_match, fetched_at, meta_path, csv_path, meta))
        except Exception:
            continue
    candidates.sort(key=lambda x: (x[0], x[1]), reverse=True)
    return [(mp, cp, m) for _, _, mp, cp, m in candidates]


def load_prices(
    cfg: dict[str, Any],
    *,
    assets_dir: Path = DEFAULT_ASSETS_DIR,
    price_cache_dir: Path | None = None,
    expected_league: str | None = None,
    snapshot_only: bool = False,
    update_snapshot: bool = False,
) -> dict[str, Any]:
    assets_dir = Path(assets_dir)
    meta_map_raw = json.loads((assets_dir / "item_metadata_map.json").read_text(encoding="utf-8"))
    meta_map: dict[str, str] = meta_map_raw["en_by_metadata"]
    snap_path = assets_dir / "price_snapshot.json"

    source_label = "内置行情快照 (price_snapshot.json)"
    meta: dict[str, Any] = {}
    items: list[dict[str, str]] = []

    if not snapshot_only:
        tb_root = Path(price_cache_dir) if price_cache_dir is not None else DEFAULT_PRICE_CACHE_DIR
        for _meta_path, csv_path, cand_meta in find_latest_toolbox_price_cache(
            tb_root, expected_league=expected_league
        ):
            loaded: list[dict[str, str]] = []
            try:
                with csv_path.open(encoding="utf-8-sig", newline="") as f:
                    for row in csv.DictReader(f):
                        mp = (row.get("metadata_path") or "").strip()
                        en = meta_map.get(mp, "").strip()
                        if en:
                            loaded.append({
                                "metadata_path": mp,
                                "en": en,
                                "cn": strip_existing_price((row.get("name") or "").strip()),
                                "price": (row.get("price") or "").strip(),
                            })
            except Exception:
                loaded = []
            if loaded:
                meta = cand_meta
                items = loaded
                source_label = f"POE2全能补丁工具箱实时行情 ({csv_path.parent.name})"
                if update_snapshot:
                    snap_path.write_text(
                        json.dumps({"meta": meta, "items": items}, ensure_ascii=False, indent=2) + "\n",
                        encoding="utf-8",
                        newline="\n",
                    )
                break

    if snap_path.is_file() and (not items or not update_snapshot):
        snap = json.loads(snap_path.read_text(encoding="utf-8"))
        snap_meta = snap.get("meta", {}) if isinstance(snap, dict) else {}
        if not items or (snap_meta.get("league") == meta.get("league")
                         and snap_meta.get("fetched_at", "") > meta.get("fetched_at", "")):
            meta = snap_meta
            items = snap.get("items", []) if isinstance(snap, dict) else []
            source_label = "内置行情快照 (price_snapshot.json)"

    if expected_league and _league_slug(meta.get("league", "")) != _league_slug(expected_league):
        raise ValueError("没有同赛季行情，保留现有过滤器")
    de = _safe_pos_float(meta.get("divine_exalted"), 250.0)
    ce = _safe_pos_float(meta.get("chaos_exalted"), 11.5)
    dc = de / max(ce, 0.1)

    by_en: dict[str, dict[str, Any]] = {}
    for it in items:
        en = str(it.get("en") or "").strip()
        if not en:
            continue
        p_str = str(it.get("price") or "").strip()
        c_val = parse_price_to_chaos(p_str, dc, ce)
        prev = by_en.get(en)
        if prev is None or c_val > prev["chaos"]:
            by_en[en] = {
                "en": en,
                "cn": strip_existing_price(str(it.get("cn") or "").strip()),
                "price_str": p_str,
                "chaos": c_val,
                "metadata_path": str(it.get("metadata_path") or "").strip(),
            }

    anomaly_fixes = _sanitize_priced_map(by_en, dc)

    # All known Distilled/Endgame Emotion BaseTypes from 1.0.0c metadata (avoids wildcard `BaseType "Liquid "` Hide)
    all_emotion_names = sorted({
        en for mp, en in meta_map.items()
        if ("DistilledEmotion" in mp or "EndgameDistilledEmotion" in mp) and en
    })

    return {
        "source": source_label,
        "league": str(meta.get("league") or cfg.get("league_default", "Conquerors of Wraeclast")),
        "fetched_at": str(meta.get("fetched_at") or datetime.now().strftime("%Y-%m-%dT%H:%M:%S")),
        "divine_exalted": de,
        "chaos_exalted": ce,
        "divine_chaos": dc,
        "by_en": by_en,
        "prices_csv_sha256": meta.get("prices_csv_sha256"),
        "anomaly_fixes": anomaly_fixes,
        "valid_en_names": set(meta_map.values()),
        "all_emotion_names": all_emotion_names,
    }


def categorize_priced_items(price_ctx: dict[str, Any], cfg: dict[str, Any]) -> dict[str, dict[str, list[str]]]:
    """Bucket all 600+ live-priced items into category -> tier (t0_mega/t0/t1/t2/t3_mid/t3)."""
    dc = price_ctx["divine_chaos"]
    th = cfg["price_thresholds"]
    t0_mega_c = float(th["t0_mega_divine"]) * dc
    t0_c = float(th["t0_divine"]) * dc
    t1_c = float(th["t1_chaos"])
    t2_c = float(th["t2_chaos"])
    t3_mid_c = float(th.get("t3_mid_chaos", 0.25))

    cats: dict[str, dict[str, list[str]]] = {}
    core_skip = {
        "Mirror of Kalandra", "Hinekora's Lock", "Divine Orb", "Fracturing Orb",
        "Orb of Annulment", "Orb of Chance", "Chance Shard", "Vaal Orb", "Orb of Alchemy",
        "Perfect Chaos Orb", "Greater Chaos Orb", "Chaos Orb",
        "Perfect Exalted Orb", "Greater Exalted Orb", "Exalted Orb",
        "Perfect Regal Orb", "Greater Regal Orb", "Regal Orb",
        "Perfect Orb of Augmentation", "Greater Orb of Augmentation", "Orb of Augmentation",
        "Perfect Orb of Transmutation", "Greater Orb of Transmutation", "Orb of Transmutation",
        "Perfect Jeweller's Orb", "Greater Jeweller's Orb", "Lesser Jeweller's Orb",
        "Artificer's Orb", "Arcanist's Etcher", "Gemcutter's Prism",
        "Glassblower's Bauble", "Armourer's Scrap", "Blacksmith's Whetstone",
        "Simulacrum", "Simulacrum Splinter", "Breachstone", "Breach Splinter",
        # Pinnacle / Boss map fragments handled in dedicated blocks
        "Cowardly Fate", "Deadly Fate", "Victorious Fate",
        "Ancient Crisis Fragment", "Faded Crisis Fragment", "Weathered Crisis Fragment",
        "Sevira's First Signet", "Sevira's Second Signet", "Sevira's Third Signet",
        "Origin Cradle", "Origin Spark", "Origin Core",
        "Call of the Shadows", "An Audience with the King", "Head of the King",
        "The Triskelion Reforged", "Raven's Reflection", "Breachlord Sac",
        "Sacred Bloom", "Kulemak's Invitation", "Shattered Triskelion",
        "Cryptic Key", "Transmutation Shard", "Regal Shard", "Artificer's Shard",
        "Thaumaturgic Flux (Level 20)",
        # Vaal Siphoner is Class "Incubator", NOT Stackable Currency (handled in its own Incubator block!)
        "Vaal Siphoner",
    }

    def bucket_name(chaos: float) -> str:
        if chaos >= t0_mega_c:
            return "t0_mega"
        if chaos >= t0_c:
            return "t0"
        if chaos >= t1_c:
            return "t1"
        if chaos >= t2_c:
            return "t2"
        if chaos >= t3_mid_c:
            return "t3_mid"
        return "t3"

    for en, info in sorted(price_ctx["by_en"].items(), key=lambda x: (-x[1]["chaos"], x[0])):
        if en in core_skip:
            continue
        mp = info["metadata_path"]
        c = info["chaos"]
        b = bucket_name(c)

        if "ReservationGemUncut" in mp or en.startswith("Uncut Spirit Gem"):
            cat = "uncut_spirit_gem"
        elif "SkillGemUncut" in mp or "SupportGemUncut" in mp:
            continue
        elif "VaultKey" in mp or "Reliquary Key" in en:
            cat = "vault_key"
        elif "ConquerorsReforge" in mp or en in {
            "Mark of Silas", "Raw Bloodstone", "Sanguar Resin", "Sanguar Oil", "Sanguar Thread",
            "Scarlet Hide", "Incurable Hide", "Undying Hide",
            "Crimson Iron", "Sanguine Iron", "Sovereign Iron",
            "Vermilion Gold", "Auric Gold", "Eternal Gold",
            "Bloodvial of Eldra", "Bloodvial of Rithva", "Bloodvial of Sevira",
            "Bloodvial of Komaki",
        }:
            cat = "season_currency"
        elif "Omen" in mp or en.startswith("Omen of ") or en.endswith("'s Saga") or en == "Uhtred's Omen":
            cat = "lineage_gem" if en == "Uhtred's Omen" else "omen"
        elif "Essence" in mp or "Essence of " in en:
            cat = "essence"
        elif "Emotion" in mp or ("Liquid " in en and "Verisium" not in en):
            cat = "emotion"
        elif "JewelleryQuality" in mp or "Catalyst" in en:
            cat = "temple" if en == "Vaal Catalysing Infuser" else "catalyst"
        elif "AbyssalBench" in mp:
            cat = "abyss_bone"
        elif "Incursion" in mp or en in {
            "Vaal Cultivation Orb", "Core Destabiliser", "Vaal Catalysing Infuser",
            "Vaal Armourer's Infuser", "Vaal Blacksmith's Infuser", "Vaal Arcanist's Infuser",
            "Ancient Infuser", "Architect's Orb", "Orb of Extraction", "Crystallised Corruption",
        } or "Orb of Sacrifice" in en:
            cat = "temple"
        elif "SupportGem" in mp or en == "Olroth's Conviction":
            cat = "lineage_gem"
        # Check Expedition / Verisium Alloys BEFORE Rune substring match so
        # "The Runefather's Alloy" & "The Runebinder's Alloy" stay in Stackable Currency!
        elif (
            "Verisium" in mp
            or "Verisium" in en
            or "Expedition" in mp
            or "ArcaneFlux" in mp
            or "Flux" in en
            or "Alloy" in en
            or "Starlit Ore" in en
            or en in {
                "Medved's Crest of the Circle",
                "Vorana's Crest of the Scythe",
                "Uhtred's Crest of the Chalice",
                "Olroth's Crest of the Sun",
            }
        ):
            cat = "expedition"
        elif "SoulCores/Idol" in mp or "SoulCores/Talisman" in mp or "Idol" in en or en.startswith("Carved "):
            cat = "idol"
        elif (
            "SoulCores/SoulCore" in mp
            or "Gaze" in mp
            or "ThesisOfSouls" in mp
            or "Soul Core" in en
            or en.endswith("'s Thesis")
        ):
            cat = "soul_core"
        elif "SoulCores/Rune" in mp or "Rune" in en or en.startswith("Emergent ") or en in {
            "Aldur's Legacy", "Raven-Touched Shard", "Serle's Triumph", "Astrid's Judgement",
        }:
            cat = "rune"
        else:
            cat = "other_priced"

        cats.setdefault(cat, {"t0_mega": [], "t0": [], "t1": [], "t2": [], "t3_mid": [], "t3": []})[b].append(en)

    # Safety floor for ultra-rare/low-volume items temporarily absent from live price feeds
    unpriced_floor: list[tuple[str, str, str]] = [
        ("Aldur's Saga", "omen", "t0_mega"),
        ("Omen of the Hunt", "omen", "t1"),
        ("Fox Idol", "idol", "t0_mega"),
        ("Idol of Eramir", "idol", "t1"),
        ("Brutus' Brain", "lineage_gem", "t1"),
        ("Ancient Infuser", "temple", "t2"),
        ("Architect's Orb", "temple", "t1"),
        ("Vaal Cultivation Orb", "temple", "t1"),
        ("Crystallised Corruption", "temple", "t1"),
        ("Core Destabiliser", "temple", "t1"),
        ("Orb of Extraction", "temple", "t0"),
        ("Mark of Silas", "season_currency", "t0_mega"),
        ("Sanguar Oil", "season_currency", "t2"),
        ("Sanguar Thread", "season_currency", "t2"),
        # Jianxin 1219 Expedition / Verisium / Starlit Ore (rescue from RestEx when temporarily unpriced)
        ("Medved's Crest of the Circle", "expedition", "t0"),
        ("Vorana's Crest of the Scythe", "expedition", "t0"),
        ("Uhtred's Crest of the Chalice", "expedition", "t0"),
        ("Olroth's Crest of the Sun", "expedition", "t0"),
        ("Mutated Verisium", "expedition", "t1"),
        ("Corrupted Verisium", "expedition", "t1"),
        ("Founders Verisium", "expedition", "t1"),
        ("Exceptional Verisium", "expedition", "t1"),
        ("Starlit Ore", "expedition", "t2"),
    ]
    valid_en = price_ctx.get("valid_en_names", set())
    for en, cat, bucket in unpriced_floor:
        if en not in price_ctx["by_en"] and (not valid_en or en in valid_en):
            cats.setdefault(cat, {"t0_mega": [], "t0": [], "t1": [], "t2": [], "t3_mid": [], "t3": []})[bucket].append(en)

    return cats


# =============================================================================
# 2. Filter Block Emitter Helpers
# =============================================================================
def qlist(items: list[str]) -> str:
    seen: set[str] = set()
    uniq = []
    for x in items:
        if x not in seen:
            seen.add(x)
            uniq.append(x)
    return " ".join(f'"{x}"' for x in uniq)


MAX_SOUND_VOLUME = 300
MAX_FILTER_SOUND_ENTRIES = 300


class FilterBuilder:
    def __init__(self, tier_id: int, cfg: dict[str, Any], manifest: dict[str, Any]) -> None:
        self.tier = tier_id
        self.cfg = cfg
        self.palette = cfg["palette"]
        self.ranks = {}
        self.hide_style = cfg.get("hide_style") or {
            "border": "0 0 0",
            "bg": "0 0 0 255",
            "size": 36,
        }
        self.sfx_folder = cfg["sfx_folder"]
        self.sound_entries = manifest["entries"]
        self.used_sounds: list[str] = []
        self.lines: list[str] = []

    def comment(self, text: str) -> None:
        self.lines.append(text)

    def section(self, title: str) -> None:
        self.lines.append("")
        self.lines.append(f"# ========================== {title} ========================== #")
        self.lines.append("")

    def hide(self, title: str, conds: list[str]) -> None:
        """Emit a clean Alt-inspect Hide block: solid black bg, readable 38pt, native rarity text color, no beams/sounds."""
        self.lines.append(f"Hide # {title}")
        for c in conds:
            self.lines.append(f"    {c}")
        hs = self.hide_style
        if hs.get("text"):
            self.lines.append(f"    SetTextColor {hs['text']}")
        if hs.get("border"):
            self.lines.append(f"    SetBorderColor {hs['border']}")
        self.lines.append(f"    SetBackgroundColor {hs['bg']}")
        self.lines.append(f"    SetFontSize {int(hs['size'])}")
        self.lines.append("    DisableDropSound")
        self.lines.append("")

    def block(
        self,
        action: str,
        title: str,
        conds: list[str],
        style_key: str | None = None,
        *,
        sound: str | None = None,
        disable_drop_sound: bool = True,
        override_size: int | None = None,
        override_icon: str | None = ...,
        override_beam: str | None = ...,
    ) -> None:
        if action == "Hide":
            self.hide(title, conds)
            return

        # Split mixed exact-name rules in place, preserving every condition and sound.
        # Shared unique bases and wildcard rules cannot safely identify a priced item.
        if self.ranks and style_key and not any(c.startswith("Rarity ") for c in conds):
            for i, cond in enumerate(conds):
                if not cond.startswith("BaseType == "):
                    continue
                groups = {}
                for name in re.findall(r'"([^"]+)"', cond):
                    groups.setdefault(self.ranks.get(name), []).append(name)
                if len(groups) > 1:
                    for names in groups.values():
                        split = conds.copy()
                        split[i] = "BaseType == " + qlist(names)
                        self.block(action, title, split, style_key, sound=sound,
                                   disable_drop_sound=disable_drop_sound, override_size=override_size,
                                   override_icon=override_icon, override_beam=override_beam)
                    return
                rank = next(iter(groups), None)
                break
            else:
                rank = None
        else:
            rank = None

        self.lines.append(f"{action} # {title}")
        for c in conds:
            self.lines.append(f"    {c}")

        if style_key:
            st = self.palette[style_key]
            if self.cfg.get("palette_name") == "neversink":
                st = market_style.styled(style_key, st, rank)
                if rank is not None and rank >= 4:
                    override_size = 45
                    override_beam = st["beam"]
            self.lines.append(f"    SetTextColor {st['text']}")
            self.lines.append(f"    SetBorderColor {st['border']}")
            self.lines.append(f"    SetBackgroundColor {st['bg']}")
            fsize = override_size if override_size is not None else st["size"]
            fsize = max(18, min(45, int(fsize)))
            self.lines.append(f"    SetFontSize {fsize}")
            icon = st["icon"] if override_icon is ... else override_icon
            beam = st["beam"] if override_beam is ... else override_beam
            if icon:
                self.lines.append(f"    MinimapIcon {icon}")
            if beam:
                self.lines.append(f"    PlayEffect {beam}")

        if sound:
            if sound not in self.sound_entries:
                raise KeyError(f"Unknown sound asset '{sound}' in sound_manifest.json")
            ent = self.sound_entries[sound]
            base_vol = int(ent.get("calibrated_vol", 165))
            vol = max(1, min(MAX_SOUND_VOLUME, base_vol))
            if sound not in self.used_sounds:
                self.used_sounds.append(sound)
                if len(self.used_sounds) > MAX_FILTER_SOUND_ENTRIES:
                    raise ValueError(
                        f"过滤器引用的音效条目数超过上限 {MAX_FILTER_SOUND_ENTRIES}: {len(self.used_sounds)}"
                    )
            # Single sound command per block (zero dual-sound overlap!)
            self.lines.append(f'    CustomAlertSoundOptional "{self.sfx_folder}/{sound}" {vol}')

        if disable_drop_sound:
            self.lines.append("    DisableDropSound")

        self.lines.append("")

    def render(self) -> str:
        return "\n".join(self.lines).rstrip() + "\n"


# =============================================================================
# 3. Battle-Tested Substring ItemClass Constants & Verified 1.0.0c Static Lists
# =============================================================================
# Substring Class matching prevents load failures across singular/plural or GGG class renames
# while keeping BaseType == exact match for 100% precision.
ALL_GEAR_CLASSES = (
    '"Claw" "Dagger" "Wand" "One Hand Sword" "One Hand Axe" "One Hand Mace" '
    '"Sceptre" "Spear" "Flail" "Trap" '
    '"Bow" "Stave" "Staff" "Two Hand Sword" "Two Hand Axe" "Two Hand Mace" '
    '"Quarterstave" "Quarterstaff" "Crossbow" "Talisman" "Fishing Rod" '
    '"Quiver" "Foci" "Focus" "Shield" "Buckler" "Targe" '
    '"Body Armour" "Helmet" "Glove" "Boot" "Amulet" "Ring" "Belt"'
)
TWO_HAND_BODY_CLASSES = (
    '"Body Armour" "Bow" "Crossbow" "Quarterstave" "Quarterstaff" "Stave" "Staff" '
    '"Two Hand Mace" "Two Hand Sword" "Two Hand Axe" "Talisman" "Trap"'
)
ONE_HAND_ARMOUR_CLASSES = (
    '"Claw" "Dagger" "Wand" "One Hand Mace" "One Hand Sword" "One Hand Axe" '
    '"Sceptre" "Spear" "Flail" "Quiver" "Foci" "Focus" '
    '"Tower Shield" "Crest Shield" "Buckler" "Targe" '
    '"Helmet" "Glove" "Boot"'
)
WEAPON_MOD_CLASSES = (
    '"Claw" "Dagger" "One Hand Sword" "One Hand Axe" "One Hand Mace" '
    '"Spear" "Flail" "Bow" "Two Hand Sword" "Two Hand Axe" "Two Hand Mace" '
    '"Quarterstave" "Quarterstaff" "Crossbow" "Trap"'
)
FLASK_CLASSES = '"Life Flask" "Mana Flask"'
RELIC_CLASSES = '"Relic"'

# Dedicated spoken voices for Vaal Temple orbs (all 5 dedicated MP3s actively wired!)
TEMPLE_DEDICATED_SOUNDS: dict[str, str] = {
    "Orb of Extraction": "萃取石.mp3",
    "Architect's Orb": "建筑师宝珠.mp3",
    "Vaal Cultivation Orb": "瓦尔培育宝珠.mp3",
    "Crystallised Corruption": "结晶腐化.mp3",
    "Core Destabiliser": "核心失稳装置.mp3",
    "Ancient Infuser": "远古注能装置.mp3",
    "Vaal Catalysing Infuser": "瓦尔注能装置.mp3",
    "Vaal Armourer's Infuser": "瓦尔注能装置.mp3",
    "Vaal Blacksmith's Infuser": "瓦尔注能装置.mp3",
    "Vaal Arcanist's Infuser": "瓦尔注能装置.mp3",
}

UNIQUE_3S_HIGH = [
    "Giant Maul", "Composite Bow", "Heavy Bow", "Fanatic Bow", "Crude Bow",
    "Permafrost Staff", "Desolate Crossbow", "Long Quarterstaff", "Ashbark Talisman",
    "Totemic Greatclub", "Crumbling Maul", "Pyrophyte Staff", "Shortbow",
    "Oak Greathammer", "Altar Robe", "Vaal Cuirass", "Conqueror Plate",
    "Plated Vestments", "Smuggler Coat", "Marabout Garb", "Shrouded Vest",
    "Champion Cuirass", "Corvus Mantle", "Silk Robe", "Scale Mail",
    "Gilded Vestments", "Leaden Greathammer",
]
UNIQUE_2S_HIGH = [
    "Shrine Sceptre", "Pronged Spear", "Siphoning Wand", "Winged Spear",
    "Torment Club", "Spiked Club", "Barbed Spear", "Helix Spear",
    "Crucible Tower Shield", "Tribal Mask", "Moulded Mitts", "Cinched Boots",
    "Fine Bracers", "Magus Tiara", "Gauze Wraps", "Furtive Wraps",
    "Grand Visage", "Sacred Focus", "Antler Focus", "Rope Cuffs",
    "Feathered Sandals", "Viper Cap", "Vermeil Circlet", "Martyr Crown",
    "Hunting Shoes", "Trimmed Greaves", "Spiritbone Crown", "Blacksteel Tower Shield",
    "Layered Gauntlets", "Heavy Crown", "Sectioned Bracers", "Lattice Sandals",
]
UNIQUE_LIMITED = ["Silk Robe", "Sacrificial Regalia", "Wide Belt"]
UNIQUE_SUPER = [
    "Incense Relic", "Vase Relic", "Heavy Belt", "Utility Belt", "Ring",
    "Runic Fork", "Winged Dagger", "Covetous Blade", "Heartwood Shortbow",
    "Giant Maul", "Commander Sword", "Cursed Blade", "Vampiric Longsword",
    "Golden Charm", "Silver Charm", "Anemic Flask", "Gargantuan Mana Flask",
    "Ultimate Mana Flask", "Ultimate Life Flask", "Transcendent Mana Flask",
    "Tribal Mask", "Explorer Armour", "Stellar Amulet", "Shrine Sceptre",
    "Ornate Gauntlets", "Prismatic Ring", "Grand Manchettes", "Moulded Mitts",
    "Maji Platemail", "Primed Quiver", "Engraved Bracers", "Lavish Crown",
    "Grand Regalia", "Array Buckler", "Crucible Tower Shield", "Aberrant Sledge",
    "Tethering Bands", "Unset Ring", "Morning Star", "Chain Tiara", "Sacred Focus",
]
UNIQUE_RARE = [
    "Stone Charm", "Thawing Charm", "Blacksteel Tower Shield", "Pronged Spear",
    "Tribal Bow", "Viper Cap", "Stoic Sceptre", "Grand Spear", "Cinched Boots",
    "Glass Shank", "Shaman Mantle", "Ornate Ringmail", "Lamellar Mail",
    "Totemic Greatclub", "Studded Boots", "Bloodstone Amulet", "Abyssal Signet",
    "Intricate Crest Shield", "Amber Amulet",
]
UNIQUE_HIGH = [
    "Dousing Charm", "Grounding Charm", "Amethyst Charm", "Fierce Greathelm",
    "Two-Stone Ring", "Winged Spear", "Garment", "Fine Belt", "Vaal Cuirass",
    "Ironhead Spear", "Leaden Greathammer", "Shortbow", "Jingling Crest Shield",
    "Forked Spear", "Utility Wraps", "Embroidered Gloves", "Glacial Fortress",
    "Perching Staff", "Conqueror Plate", "Mail Belt", "Riveted Mitts",
    "Plumed Cap", "Aeonic Quarterstaff", "Twilight Longsword", "Fanatic Bow",
    "Heavy Crown", "Champion Cuirass", "Composite Bow", "Lattice Sandals",
    "Smuggler Coat", "Featherweight Boots", "Heraldric Tower Shield",
    "Heroic Armour", "Sanctuary Sword", "Deified Crest Shield", "Fine Bracers",
    "Pointed Maul", "Vermeil Circlet", "Brimmed Helm",
    "Death Mask", "Arcane Raiment", "Decorated Helm", "Feathered Sandals",
    "Siphoning Wand", "Ashbark Talisman", "Heavy Bow", "Corvus Mantle",
    "Twisted Wand", "Hardwood Spear", "Veridical Chain", "Grand Cuisses",
    "Goldcast Cuffs", "Iron Crown", "Braced Sabatons", "Ancient Visor",
    "Ancient Leggings", "Felt Cap", "Velvet Cap", "Adorned Coat",
    "Hooded Mask", "Toxic Quiver", "Gauze Wraps",
    "Jade Tiara", "Spined Bracers", "Grand Visage", "Exquisite Vest",
    "Altar Robe", "Cleric Vestments", "Vaal Tower Shield", "Trimmed Greaves",
    "Tenebrous Crown", "Reckoner Jacket", "Changeling Talisman",
    "Piercing Crossbow", "Trarthan Cannon", "Flanged Mace", "Helix Spear",
    "Desolate Crossbow", "Rotwood Oar", "Permafrost Staff", "Spiked Club",
    "Barbed Spear", "Greatbow", "Double Belt", "Goliath Greathelm",
    "Broadhead Quiver", "Havoc Raiment", "Seaglass Spear", "Bloodletting Dagger",
    "Enlightened Robe", "Scalper's Jacket", "Vagabond Armour", "Loaded Belt",
    "Scarlet Pendant", "Conscripted Instrument", "Chronal Sceptre",
    "Amethyst Ring", "Sapphire Ring", "Jade Amulet", "Leather Vest",
    "Spiral Wraps", "Knight Armour", "Torment Club", "Lapis Amulet",
    "Gold Ring", "Furtive Wraps",
]

MODS_WEAPON = [
    "Flaring", "Tempered", "Carbonising", "Cremating", "Entombing", "Crystalising",
    "Vapourising", "Electrocuting", "Emperor's", "Dictator's", "Tyrannical",
    "Merciless", "Devastating", "of the Marksman", "of the Sniper", "of Acclaim",
    "of Unmaking", "of Ruin", "of Destruction", "of Splintering", "of Many",
    "of Battle", "of War", "of Infamy", "of Celebration", "of Shelling", "of Bursting",
]
MODS_CASTER = [
    "Runic", "Glyphic", "Lich's", "Pyromancer's", "Volcanic", "Crystalline",
    "Cryomancer's", "Ionising", "Electromancer's", "Smiting", "Malevolent",
    "Torturer's", "Infernal", "Flamebound", "Ruthless", "Frostbound",
    "Electrifying", "Stormbound", "of the Wizard", "of the Sorcerer",
    "of Inferno", "of Frostbite", "of Voltage", "of Thunder", "of Armageddon",
    "of Grief", "of Finesse", "of Prestidigitation", "of Unmaking", "of Ruin",
    "of Destruction", "of Ferocity", "of the Evoker", "of Immolation",
    "of Rime", "of Havoc", "of Desolation",
]
MODS_SCEPTRE = [
    "Duke's", "Prince's", "King's", "Diplomat's", "Chancellor's",
    "Motivating", "Inspirational", "Empowering", "of Metamorphosis",
    "of the Slavedriver", "of Renown", "of Sortilege", "of Ruin",
    "of Unmaking", "of Ferocity", "of Destruction",
]
MODS_AMULET = [
    "Countess'", "Marchioness'", "of the Sorcerer", "of the Overseer",
    "of Battle", "of the Sharpshooter", "of the Despot", "of the Taskmaster",
]
MODS_TABLET = [
    "Plundering", "Breeding", "of the Commander", "of the Invasion",
    "of Knowledge", "of Envy", "of Prayers", "of Omens",
    "of the Exile", "of Undertaking", "of Wisps", "of Hoards",
]

KALGUUR_SKILL_GEMS = [
    "Animus Exchange", "Animus Splinters", "Bitter Dead", "Conductive Runes",
    "Detonate Living", "Eternal March", "Explosive Transmutation",
    "Frostflame Nova", "Grim Pillars", "Hollow Shell", "Leylines",
    "Powered by Verisium", "Refutation", "Remnants of Kalguur", "Repulsion",
    "Runic Reprieve", "Skyfall", "Triskelion Cascade",
    "Verisium Manifestations", "Voltaic Barrier", "Wardbound Minions",
]
KALGUUR_SUPPORT_GEMS = [
    "Concussive Runes", "Fist Of Kalguur", "Healing Runes",
    "Runeforged Blades", "Runic Extraction", "Runic Infusion", "Scouring Flame",
]


# =============================================================================
# 4. Main Tier Generator
# =============================================================================
def generate_tier(
    tier_cfg: dict[str, Any],
    cfg: dict[str, Any],
    manifest: dict[str, Any],
    price_ctx: dict[str, Any],
    cats: dict[str, dict[str, list[str]]],
) -> str:
    t = int(tier_cfg["id"])
    fb = FilterBuilder(t, cfg, manifest)
    if cfg.get("palette_name", "neversink") == "neversink":
        # Unpriced exchange currencies keep their native NeverSink labels. Their
        # computed rates still participate in the market report.
        ranks = market_style.rank_map(price_ctx, cfg)
        fb.ranks = {name: ranks[name] for name in price_ctx["by_en"]}

    # Collect hidden exact-BaseType Stackable Currencies (zero shadowed duplicates!)
    hidden_stackable_currency: list[str] = []

    # ---- Header Banner ----
    fb.comment("# ===========================================================================")
    fb.comment(f"# POE2 1.0 AA 混合掉落过滤器 — {tier_cfg['title']}")
    fb.comment(f"# 版本: {cfg['version']} | 配色: {cfg.get('palette_name', 'neversink')} | 赛季: {price_ctx['league']}")
    fb.comment(f"# 档位说明: {tier_cfg['desc']}")
    fb.comment(
        f"# 实时物价同步: {price_ctx['source']} @ {price_ctx['fetched_at']} "
        f"(1D = {price_ctx['divine_exalted']:.1f}E ≈ {price_ctx['divine_chaos']:.1f}C, 1C = {price_ctx['chaos_exalted']:.2f}E)"
    )
    fb.comment("# 分类实色底，金币统一暗金框、金字、36 号，物价统一莓红色")
    fb.comment("# 本地中文语音 v4.1: 单指令 CustomAlertSoundOptional + 全块 DisableDropSound + 151 项四源 -16 LUFS 6档精准音量")
    fb.comment("# NeverSink 1.0.1a 策略融合: AlwaysShow保护 + 81+热销经济白底 + 腐化7-8词满词图 + HasVaalUniqueMod + 未知新通货RestEx兜底")
    fb.comment(f"# 本地音效目录: 将 {cfg['sfx_folder']} 文件夹放入 文档\\My Games\\Path of Exile 2\\ 即可启用完整中文语音")
    fb.comment("# ===========================================================================")
    fb.comment("")
    fb.comment("# -------------------------- 个人专属底材自定义区 -------------------------- #")
    fb.comment("# 如需额外高亮自己流派的特定底材，取消下方注释并把英文 BaseType 填入引号即可：")
    fb.comment("# Show # 个人自定义高光底材")
    fb.comment("#     Rarity Normal Magic Rare")
    fb.comment("#     ItemLevel >= 81")
    fb.comment('#     BaseType == "Gemini Bow" "Vile Robe"')
    fb.comment("#     SetTextColor 8 42 16")
    fb.comment("#     SetBorderColor 16 148 56")
    fb.comment("#     SetBackgroundColor 178 242 192 255")
    fb.comment("#     SetFontSize 40")
    fb.comment("#     MinimapIcon 0 Green Star")
    fb.comment("#     PlayEffect Green")
    fb.comment(f'#     CustomAlertSoundOptional "{cfg["sfx_folder"]}/高物等底材.mp3" 220')
    fb.comment("#     DisableDropSound")

    # =========================================================================
    # SECTION 1: 核心顶级通货 & 实时物价 T0 兜底
    # =========================================================================
    fb.section("核心通货与征服者赛季通货（实时物价自动分级）")

    # Dynamic safety net: any uncategorized item priced >= 5C in prices.csv
    other_mega = cats.get("other_priced", {}).get("t0_mega", [])
    other_t0 = cats.get("other_priced", {}).get("t0", [])
    other_t1 = cats.get("other_priced", {}).get("t1", [])
    if other_mega:
        fb.block("Show", "实时物价T0安全兜底(>=3D未归类大货)", [f"BaseType == {qlist(other_mega)}"], "t0_mega", sound="超级赛季通货.mp3")
    if other_t0:
        fb.block("Show", "实时物价T0安全兜底(1D-3D未归类大货)", [f"BaseType == {qlist(other_t0)}"], "t0_divine", sound="超级赛季通货.mp3")
    if other_t1:
        fb.block("Show", "实时物价T1安全兜底(>=5C未归类高货)", [f"BaseType == {qlist(other_t1)}"], "t1_currency", sound="赛季通货.mp3")

    # Conquerors Season Currency (live tiered — Mark of Silas promoted to T0!)
    sc = cats.get("season_currency", {})
    if sc.get("t0_mega"):
        fb.block(
            "Show", "超级赛季通货(实时>=3D，含希拉斯印记等)",
            ['Class "Stackable Currency"', f"BaseType == {qlist(sc['t0_mega'])}"],
            "t0_mega", sound="超级赛季通货.mp3",
        )
    if sc.get("t0"):
        fb.block(
            "Show", "神圣级赛季通货(实时1D-3D)",
            ['Class "Stackable Currency"', f"BaseType == {qlist(sc['t0'])}"],
            "t0_divine", sound="超级赛季通货.mp3",
        )
    if sc.get("t1"):
        fb.block(
            "Show", "稀有赛季通货(实时5C-1D)",
            ['Class "Stackable Currency"', f"BaseType == {qlist(sc['t1'])}"],
            "t1_season", sound="赛季通货.mp3",
        )
    if sc.get("t2"):
        fb.block(
            "Show", "实用赛季通货(实时1C-5C)",
            ['Class "Stackable Currency"', f"BaseType == {qlist(sc['t2'])}"],
            "t2_season", sound="赛季通货.mp3",
        )
    sc_low = sc.get("t3_mid", []) + sc.get("t3", [])
    if sc_low:
        if t <= 4:
            fb.block(
                "Show", "低价赛季通货(实时<1C)",
                ['Class "Stackable Currency"', f"BaseType == {qlist(sc_low)}"],
                "t3_season", sound="赛季通货.mp3",
            )
        else:
            hidden_stackable_currency.extend(sc_low)

    # T0 Iconic Currencies
    fb.block("Show", "卡兰德的魔镜", ['Class "Stackable Currency"', 'BaseType == "Mirror of Kalandra"'], "t0_mega", sound="卡兰德的魔镜.mp3")
    fb.block("Show", "辛格拉的发辫", ['Class "Stackable Currency"', 'BaseType == "Hinekora\'s Lock"'], "t0_mega", sound="辛格拉的发辫.mp3")
    fb.block("Show", "神圣石(好运来)", ['Class "Stackable Currency"', 'BaseType == "Divine Orb"'], "t0_divine", sound="神圣石.mp3")
    fb.block("Show", "破溃宝珠", ['Class "Stackable Currency"', 'BaseType == "Fracturing Orb"'], "t0_divine", sound="破溃宝珠.mp3")
    fb.block("Show", "完美混沌石", ['Class "Stackable Currency"', 'BaseType == "Perfect Chaos Orb"'], "t0_divine", sound="完美混沌石.mp3")
    fb.block("Show", "完美崇高石", ['Class "Stackable Currency"', 'BaseType == "Perfect Exalted Orb"'], "t0_divine", sound="完美崇高石.mp3")
    fb.block("Show", "剥离石", ['Class "Stackable Currency"', 'BaseType == "Orb of Annulment"'], "t1_currency", sound="剥离石.mp3")

    # T2 Profit Currencies (1C-5C) — always shown in [1]~[5]
    fb.block("Show", "高级混沌石", ['Class "Stackable Currency"', 'BaseType == "Greater Chaos Orb"'], "t2_currency", sound="高级混沌石.mp3")
    fb.block("Show", "混沌石", ['Class "Stackable Currency"', 'BaseType == "Chaos Orb"'], "t2_currency", sound="混沌石.mp3")
    fb.block("Show", "高级崇高石", ['Class "Stackable Currency"', 'BaseType == "Greater Exalted Orb"'], "t2_currency", sound="高级崇高石.mp3")
    fb.block("Show", "完美增幅石", ['Class "Stackable Currency"', 'BaseType == "Perfect Orb of Augmentation"'], "t2_currency", sound="完美增幅石.mp3")
    fb.block("Show", "完美富豪石", ['Class "Stackable Currency"', 'BaseType == "Perfect Regal Orb"'], "t2_currency", sound="完美富豪石.mp3")
    fb.block("Show", "完美蜕变石", ['Class "Stackable Currency"', 'BaseType == "Perfect Orb of Transmutation"'], "t2_currency", sound="完美蜕变石.mp3")

    # Chance Orb: single in [1]~[4], StackSize >= 3 rescue in [5]
    fb.block("Show", "机会石(堆叠>=3)", ['Class "Stackable Currency"', 'BaseType == "Orb of Chance"', "StackSize >= 3"], "t2_chance_currency", sound="机会石.mp3")
    if t <= 4:
        fb.block("Show", "机会石(单颗)", ['Class "Stackable Currency"', 'BaseType == "Orb of Chance"'], "t2_chance_currency", sound="机会石.mp3")
    else:
        hidden_stackable_currency.append("Orb of Chance")

    # Exalted Orb: single in [1]~[4] (!currency_c peach-orange), StackSize >= 3 rescue in [5] (!currency_b coral)
    fb.block("Show", "崇高石(堆叠>=3)", ['Class "Stackable Currency"', 'BaseType == "Exalted Orb"', "StackSize >= 3"], "t2_orange_currency", sound="崇高石.mp3")
    if t <= 4:
        fb.block("Show", "崇高石(单颗)", ['Class "Stackable Currency"', 'BaseType == "Exalted Orb"'], "t3_currency_mid", sound="崇高石.mp3")
    else:
        hidden_stackable_currency.append("Exalted Orb")

    # Vaal Orb (StackSize >= 3 rescue in [5]) & Alchemy Orb (!currency_d)
    fb.block("Show", "瓦尔宝珠(堆叠>=3)", ['Class "Stackable Currency"', 'BaseType == "Vaal Orb"', "StackSize >= 3"], "t2_orange_currency", sound="瓦尔宝珠.mp3")
    if t <= 4:
        fb.block("Show", "瓦尔宝珠(单颗)", ['Class "Stackable Currency"', 'BaseType == "Vaal Orb"'], "t3_vaal", sound="瓦尔宝珠.mp3")
        fb.block("Show", "点金石", ['Class "Stackable Currency"', 'BaseType == "Orb of Alchemy"'], "t3_currency", sound="点金石.mp3")
    else:
        hidden_stackable_currency.extend(["Vaal Orb", "Orb of Alchemy"])

    # Regal / Greater Transmute & Aug / Chance Shard — kept in [1]~[3], hidden in [4][5]
    if t <= 3:
        fb.block("Show", "高级富豪石", ['Class "Stackable Currency"', 'BaseType == "Greater Regal Orb"'], "t3_currency_mid", sound="高级富豪石.mp3")
        fb.block("Show", "富豪石", ['Class "Stackable Currency"', 'BaseType == "Regal Orb"'], "t3_currency_dim", sound="富豪石.mp3")
        fb.block("Show", "高级增幅石", ['Class "Stackable Currency"', 'BaseType == "Greater Orb of Augmentation"'], "t3_currency_dim", sound="高级增幅石.mp3")
        fb.block("Show", "高级蜕变石", ['Class "Stackable Currency"', 'BaseType == "Greater Orb of Transmutation"'], "t3_currency_dim", sound="高级蜕变石.mp3")
        fb.block("Show", "机会石碎片", ['Class "Stackable Currency"', 'BaseType == "Chance Shard"'], "t3_currency_dim", sound="机会石碎片.mp3")
    else:
        hidden_stackable_currency.extend([
            "Greater Regal Orb", "Regal Orb",
            "Greater Orb of Augmentation", "Greater Orb of Transmutation", "Chance Shard",
        ])

    # Basic Transmute / Aug / Shards / Wisdom Scrolls — only [1][2] (NeverSink !currency_supply2 clean style without icon/beam)
    if t <= 2:
        fb.block("Show", "增幅石", ['Class "Stackable Currency"', 'BaseType == "Orb of Augmentation"'], "t3_currency_dim", override_icon=None, override_beam=None, sound="增幅石.mp3")
        fb.block("Show", "蜕变石", ['Class "Stackable Currency"', 'BaseType == "Orb of Transmutation"'], "t3_currency_dim", override_icon=None, override_beam=None, sound="蜕变石.mp3")
    else:
        hidden_stackable_currency.extend(["Orb of Augmentation", "Orb of Transmutation"])

    if t == 1:
        fb.block("Show", "低级通货碎片", ['Class "Stackable Currency"', 'BaseType == "Transmutation Shard" "Regal Shard" "Artificer\'s Shard"'], "t3_currency_dim", override_icon=None, override_beam=None)
        fb.block("Show", "知识卷轴(剧情25级前)", ['Class "Stackable Currency"', 'BaseType == "Scroll of Wisdom"', "AreaLevel < 25"], "t3_currency_dim", override_icon=None, override_beam=None)
    else:
        hidden_stackable_currency.extend(["Transmutation Shard", "Regal Shard", "Artificer's Shard"])
    hidden_stackable_currency.append("Scroll of Wisdom")

    # Socket & Quality Currency
    fb.section("插槽与品质通货")
    fb.block("Show", "完美工匠石", ['Class "Stackable Currency"', 'BaseType == "Perfect Jeweller\'s Orb"'], "t1_currency", sound="完美工匠石.mp3")
    if t <= 4:
        fb.block("Show", "高等工匠石", ['Class "Stackable Currency"', 'BaseType == "Greater Jeweller\'s Orb"'], "t3_currency_mid", sound="高等工匠石.mp3")
    else:
        hidden_stackable_currency.append("Greater Jeweller's Orb")

    if t <= 2:
        fb.block("Show", "低等工匠石", ['Class "Stackable Currency"', 'BaseType == "Lesser Jeweller\'s Orb"'], "t3_currency_dim", sound="低等工匠石.mp3")
    else:
        hidden_stackable_currency.append("Lesser Jeweller's Orb")

    if t <= 3:
        fb.block("Show", "巧匠石", ['Class "Stackable Currency"', 'BaseType == "Artificer\'s Orb"'], "t3_currency_dim", sound="巧匠石.mp3")
    else:
        hidden_stackable_currency.append("Artificer's Orb")

    # Quality currency: GCP (StackSize >= 3 rescue in [5]) / Etcher / Bauble kept in [1]~[4]; Armourer / Whetstone kept in [1]~[3]
    fb.block("Show", "宝石匠的棱镜(堆叠>=3)", ['Class "Stackable Currency"', 'BaseType == "Gemcutter\'s Prism"', "StackSize >= 3"], "t2_currency", sound="宝石匠的棱镜.mp3")
    if t <= 4:
        fb.block("Show", "宝石匠的棱镜(单颗)", ['Class "Stackable Currency"', 'BaseType == "Gemcutter\'s Prism"'], "t3_quality_curr", sound="宝石匠的棱镜.mp3")
        fb.block("Show", "奥术师的铭刻", ['Class "Stackable Currency"', 'BaseType == "Arcanist\'s Etcher"'], "t3_quality_curr", sound="奥术师的铭刻.mp3")
        fb.block("Show", "玻璃弹珠", ['Class "Stackable Currency"', 'BaseType == "Glassblower\'s Bauble"'], "t3_quality_curr", sound="玻璃弹珠.mp3")
    else:
        hidden_stackable_currency.extend(["Gemcutter's Prism", "Arcanist's Etcher", "Glassblower's Bauble"])

    if t <= 3:
        fb.block("Show", "护甲片", ['Class "Stackable Currency"', 'BaseType == "Armourer\'s Scrap"'], "t3_quality_curr", override_size=38, override_icon=None, override_beam=None, sound="护甲片.mp3")
        fb.block("Show", "磨刀石", ['Class "Stackable Currency"', 'BaseType == "Blacksmith\'s Whetstone"'], "t3_quality_curr", override_size=38, override_icon=None, override_beam=None, sound="磨刀石.mp3")
    else:
        hidden_stackable_currency.extend(["Armourer's Scrap", "Blacksmith's Whetstone"])

    # =========================================================================
    # SECTION 2: 瓦尔神庙通货（独立瓦尔深绯色系 + 逐条专属中文报幕）
    # =========================================================================
    fb.section("瓦尔神庙通货（独立深绯色系 + 实时物价自动分级 + 专属语音）")
    tm = cats.get("temple", {})
    temple_bucket_meta = [
        ("t0_mega", "终极神庙通货(实时>=3D)", "t0_mega", 5),
        ("t0", "顶级神庙通货(实时1D-3D)", "t0_divine", 5),
        ("t1", "高价神庙通货(实时5C-1D)", "t1_temple", 5),
        ("t2", "实用神庙通货(实时1C-5C)", "t2_temple", 5),
        ("t3_mid", "中高价神庙通货(实时0.25C-1C)", "t3_currency_mid", 4),
        ("t3", "常规神庙通货(实时<0.25C)", "t3_temple", 4),
    ]
    for bkey, blabel, bstyle, max_tier in temple_bucket_meta:
        bitems = tm.get(bkey, [])
        if not bitems:
            continue
        if t > max_tier:
            hidden_stackable_currency.extend(bitems)
            continue
        # Group by dedicated sound filename so each Temple orb speaks its own exact name!
        by_snd: dict[str, list[str]] = {}
        for en in bitems:
            snd = TEMPLE_DEDICATED_SOUNDS.get(en, "献祭宝珠.mp3")
            by_snd.setdefault(snd, []).append(en)
        for snd, grp in by_snd.items():
            snd_label = snd.removesuffix(".mp3")
            fb.block(
                "Show", f"{blabel}·{snd_label}",
                ['Class "Stackable Currency"', f"BaseType == {qlist(grp)}"],
                bstyle, sound=snd,
            )

    # Vaal Siphoner belongs to Class "Incubator" (NOT Stackable Currency!)
    siphoner_info = price_ctx["by_en"].get("Vaal Siphoner")
    siphoner_c = siphoner_info["chaos"] if siphoner_info else 0.0
    th = cfg["price_thresholds"]
    if siphoner_c >= float(th["t1_chaos"]):
        fb.block("Show", "瓦尔虹吸者(实时>=5C)", ['Class "Incubator"', 'BaseType == "Vaal Siphoner"'], "t1_temple", sound="瓦尔虹吸者.mp3")
    elif siphoner_c >= float(th["t2_chaos"]):
        if t <= 4:
            fb.block("Show", "瓦尔虹吸者(实时1C-5C)", ['Class "Incubator"', 'BaseType == "Vaal Siphoner"'], "t2_temple", sound="瓦尔虹吸者.mp3")
        else:
            fb.hide("屏蔽瓦尔虹吸者", ['Class "Incubator"'])
    else:
        if t <= 3:
            fb.block("Show", "瓦尔虹吸者", ['Class "Incubator"', 'BaseType == "Vaal Siphoner"'], "t3_temple", sound="瓦尔虹吸者.mp3")
        else:
            fb.hide("屏蔽瓦尔虹吸者", ['Class "Incubator"'])

    # =========================================================================
    # SECTION 3: 高价传奇装备（纯白象牙高光由 T0 超级传奇独享）
    # =========================================================================
    fb.section("高价传奇与特殊多孔传奇")
    fb.block("Show", "双瓦传奇", ["Rarity Unique", "TwiceCorrupted True"], "t1_unique_exceptional", sound="双瓦传奇.mp3")
    fb.block("Show", "瓦尔传奇", ["Rarity Unique", "IsVaalUnique True"], "t1_unique_high", sound="瓦尔传奇.mp3")
    fb.block("Show", "瓦尔词缀异化传奇(HasVaalUniqueMod)", ["Rarity Unique", "HasVaalUniqueMod True"], "t1_unique_exceptional", sound="瓦尔传奇.mp3")
    fb.block("Show", "卡兰德之触", ["Mirrored True", "Rarity Unique", 'BaseType == "Ring"'], "t0_unique", sound="超级传奇.mp3")
    fb.block("Show", "限定传奇(老公老公~)", ["Rarity Unique", f"BaseType == {qlist(UNIQUE_LIMITED)}"], "t0_unique", sound="限定传奇.mp3")
    fb.block("Show", "超级传奇(哇哦牛的一匹!)", ["Rarity Unique", f"BaseType == {qlist(UNIQUE_SUPER)}"], "t0_unique", sound="超级传奇.mp3")
    fb.block("Show", "三孔传奇(高价值底子)", ["Rarity Unique", "Sockets == 3", f"BaseType == {qlist(UNIQUE_3S_HIGH)}"], "t1_unique_exceptional", override_size=43, sound="三孔传奇.mp3")
    if t <= 4:
        fb.block("Show", "三孔传奇(双手/胸甲)", ["Rarity Unique", "Sockets == 3", f"Class {TWO_HAND_BODY_CLASSES}"], "t1_unique_exceptional", sound="三孔传奇.mp3")
    fb.block("Show", "两孔传奇(高价值底子)", ["Rarity Unique", "Sockets == 2", f"BaseType == {qlist(UNIQUE_2S_HIGH)}"], "t1_unique_exceptional", override_size=43, sound="两孔传奇.mp3")
    if t <= 4:
        fb.block("Show", "两孔传奇(单手/头手鞋盾)", ["Rarity Unique", "Sockets == 2", f"Class {ONE_HAND_ARMOUR_CLASSES}"], "t1_unique_exceptional", sound="两孔传奇.mp3")
    fb.block("Show", "稀有传奇(哇哦传说!)", ["Rarity Unique", f"BaseType == {qlist(UNIQUE_RARE)}"], "t1_unique_high", sound="稀有高级传奇.mp3")
    if t <= 4:
        fb.block("Show", "高级传奇(哇哦传说!)", ["Rarity Unique", f"BaseType == {qlist(UNIQUE_HIGH)}"], "t2_unique_mid", sound="稀有高级传奇.mp3")
    # All Unique Jewels (Time-Lost / Timeless / Against the Darkness / Prism of Belief / Megalomaniac / etc.)
    fb.block("Show", "全部传奇珠宝(嘤嘤嘤~)", ['Class "Jewel"', "Rarity Unique"], "t0_unique", sound="传奇珠宝.mp3")

    # =========================================================================
    # SECTION 4: 咒符与药剂（NeverSink 深翠绿底 + 高阶金框 / 常规灰框）
    # =========================================================================
    fb.section("咒符与药剂")
    if t <= 2:
        fb.block("Show", "普通传奇咒符(高价咒符已由上方高价传奇捕获)", ['Class "Charm"', "Rarity Unique"], "t3_unique", sound="传奇咒符.mp3")
    fb.block("Show", "卓越咒符(品质>=21)", ['Class "Charm"', f"Quality >= {25 if t == 5 else 21}"], "t1_exceptional", sound="卓越咒符.mp3")
    if t <= 3:
        fb.block(
            "Show", "高价实用咒符(80+黄金/白银/免冻/免晕/灭火)",
            ['Class "Charm"', f"ItemLevel >= {80 if t == 3 else 1}", 'BaseType == "Thawing Charm" "Silver Charm" "Golden Charm" "Stone Charm" "Dousing Charm"'],
            "t2_charm", sound="咒符.mp3",
        )
    if t <= 2:
        fb.block("Show", "品质咒符(拆解用)", ['Class "Charm"', "Quality >= 10"], "t3_flask")
    if t == 1:
        fb.block("Show", "开荒咒符", ['Class "Charm"'], "t3_flask")
    else:
        fb.hide("屏蔽其余咒符", ['Class "Charm"'])

    if t <= 2:
        fb.block("Show", "普通传奇药剂(高价药剂已由超级传奇捕获)", [f"Class {FLASK_CLASSES}", "Rarity Unique"], "t3_unique", sound="传奇药剂.mp3")
    fb.block("Show", "卓越药剂(品质>=21，药不能停~)", [f"Class {FLASK_CLASSES}", f"Quality >= {25 if t == 5 else 21}", 'BaseType == "Ultimate Life Flask" "Ultimate Mana Flask"'], "t1_exceptional", sound="卓越药剂.mp3")
    if t <= 4:
        fb.block("Show", "82+终极生命/魔力药剂", [f"Class {FLASK_CLASSES}", "ItemLevel >= 82", 'BaseType == "Ultimate Life Flask" "Ultimate Mana Flask"'], "t2_charm")
    if t <= 2:
        fb.block("Show", "品质药剂(10品+)", [f"Class {FLASK_CLASSES}", "Quality >= 10"], "t3_flask")
    if t == 1:
        fb.block("Show", "剧情药剂", [f"Class {FLASK_CLASSES}"], "t3_flask")
    else:
        fb.hide("屏蔽其余药剂", [f"Class {FLASK_CLASSES}"])

    # =========================================================================
    # SECTION 5: 地图碎片、Boss 钥匙与圣物厅钥匙
    # =========================================================================
    fb.section("Boss 门票、圣物厅钥匙与玩法裂片")
    vk = cats.get("vault_key", {})
    if vk.get("t0_mega"):
        fb.block("Show", "顶级Boss圣物厅钥匙(实时>=3D，至高神器)", ['Class "Vault Key"', f"BaseType == {qlist(vk['t0_mega'])}"], "t0_mega", sound="顶级圣物厅钥匙.mp3")
    if vk.get("t0"):
        fb.block("Show", "神圣级Boss圣物厅钥匙(实时1D-3D)", ['Class "Vault Key"', f"BaseType == {qlist(vk['t0'])}"], "t0_divine", sound="顶级圣物厅钥匙.mp3")
    lower_keys = [n for bucket in ("t1", "t2", "t3_mid", "t3") for n in vk.get(bucket, [])]
    if lower_keys:
        fb.block("Show", "有价圣物厅钥匙", ['Class "Vault Key"', f"BaseType == {qlist(lower_keys)}"], "t2_boss_frag", sound="圣物厅钥匙.mp3")
    fb.block("Show", "暮光与其他圣物厅钥匙", ['Class "Vault Key"'], "t2_boss_frag", sound="圣物厅钥匙.mp3")

    # Boss / Pinnacle Keys & High-Value Fragments (NeverSink !fragments Purple Hexagon + multi-divine !apex_stier)
    fb.block("Show", "起源碎片", ['Class "Pinnacle Key"', 'BaseType == "Origin Cradle" "Origin Spark" "Origin Core"'], "t0_mega", sound="起源碎片.mp3")
    fb.block("Show", "征服者印记碎片", ['Class "Pinnacle Key"', 'BaseType == "Sevira\'s First Signet" "Sevira\'s Second Signet" "Sevira\'s Third Signet"'], "t1_boss_frag", override_size=44, sound="地图碎片.mp3")
    fb.block("Show", "巅峰危机碎片", ['Class "Pinnacle Key"', 'BaseType == "Ancient Crisis Fragment" "Faded Crisis Fragment" "Weathered Crisis Fragment"'], "t1_boss_frag", override_size=44, sound="巅峰危机碎片.mp3")
    fb.block("Show", "暗影呼唤", ['Class "Pinnacle Key"', 'BaseType == "Call of the Shadows"'], "t2_boss_frag", sound="暗影呼唤.mp3")
    fb.block("Show", "裂隙领主圣器", ['Class "Map Fragment"', 'BaseType == "Breachlord Sac"'], "t0_mega", sound="裂隙领主圣器.mp3")
    fb.block("Show", "渡鸦倒影", ['Class "Map Fragment"', 'BaseType == "Raven\'s Reflection"'], "t0_mega", sound="渡鸦倒影.mp3")
    fb.block("Show", "梦魇拟像", ['Class "Map Fragment"', 'BaseType == "Simulacrum"'], "t0_mega", sound="梦魇拟像.mp3")
    fb.block("Show", "库勒马克之邀", ['Class "Map Fragment"', 'BaseType == "Kulemak\'s Invitation"'], "t1_boss_frag", override_size=44, sound="库勒马克之邀.mp3")
    fb.block("Show", "君王之颅", ['Class "Map Fragment"', 'BaseType == "Head of the King"'], "t1_boss_frag", override_size=44, sound="君王之颅.mp3")
    fb.block("Show", "谒王之约", ['Class "Map Fragment"', 'BaseType == "An Audience with the King"'], "t1_boss_frag", override_size=44, sound="谒王之约.mp3")
    fb.block("Show", "裂隙石", ['Class "Breachstone"', 'BaseType == "Breachstone"'], "t1_boss_frag", sound="裂隙石.mp3")
    fb.block("Show", "致命贪婪碎片", ['Class "Map Fragment"', 'BaseType == "Cowardly Fate" "Deadly Fate" "Victorious Fate"'], "t1_boss_frag", sound="致命贪婪碎片.mp3")
    fb.block("Show", "重铸三耀之火", ['Class "Map Fragment" "Pinnacle Key"', 'BaseType == "The Triskelion Reforged"'], "t1_boss_frag", sound="重铸三耀之火.mp3")
    fb.block("Show", "神圣之花与艾斯塔祖提雕像", ['Class "Map Fragment"', 'BaseType == "Sacred Bloom" "Idol of Estazunti"'], "t1_boss_frag", sound="神圣之花.mp3")
    fb.block("Show", "其他地图碎片兜底", ['Class "Map Fragment" "Pinnacle Key" "Breachstone"'], "t2_boss_frag", sound="地图碎片.mp3")

    # Splinters (NeverSink !fragments_splinter Purple Kite; single kept in [1]~[4], [5] requires StackSize >= 5)
    fb.block("Show", "拟像裂片(堆叠>=5)", ['Class "Stackable Currency"', 'BaseType == "Simulacrum Splinter"', "StackSize >= 5"], "t2_splinter_stack", sound="拟像裂片.mp3")
    if t <= 4:
        fb.block("Show", "拟像裂片(单颗)", ['Class "Stackable Currency"', 'BaseType == "Simulacrum Splinter"'], "t3_splinter", sound="拟像裂片.mp3")
    else:
        hidden_stackable_currency.append("Simulacrum Splinter")
    fb.block("Show", "裂隙碎片(堆叠>=5)", ['Class "Stackable Currency"', 'BaseType == "Breach Splinter"', "StackSize >= 5"], "t2_splinter_stack", sound="裂隙碎片.mp3")
    if t <= 4:
        fb.block("Show", "裂隙碎片(单颗)", ['Class "Stackable Currency"', 'BaseType == "Breach Splinter"'], "t3_splinter", sound="裂隙碎片.mp3")
    else:
        hidden_stackable_currency.append("Breach Splinter")

    # =========================================================================
    # SECTION 6: 先祖秘藏 / 维金 / 溶剂 / 合金 / 孕育赠礼（位于液化情感之前，彻底杜绝 Liquid Verisium 误遮蔽！）
    # =========================================================================
    fb.section("先祖秘藏、维金、溶剂、合金与孕育赠礼（独立海青色系）")
    fb.block("Show", "先祖秘藏日志", ['Class "Expedition Logbook"', 'BaseType == "Expedition Logbook"'], "t2_boss_frag", sound="先祖秘藏日志.mp3")
    fb.block("Show", "完美溶剂", ['Class "Stackable Currency"', 'BaseType == "Perfect Flux"'], "t0_mega", sound="完美溶剂.mp3")
    fb.block("Show", "秘术溶剂(等级20)", ['Class "Stackable Currency"', 'BaseType == "Thaumaturgic Flux (Level 20)"'], "t1_expedition", sound="秘术溶剂.mp3")
    if t <= 2:
        fb.block("Show", "秘术溶剂(低级)", ['Class "Stackable Currency"', 'BaseType "Thaumaturgic Flux"'], "t3_expedition", sound="秘术溶剂.mp3")
    else:
        fb.hide("屏蔽低级秘术溶剂", ['Class "Stackable Currency"', 'BaseType "Thaumaturgic Flux"'])
    fb.block("Show", "神秘钥匙", ['Class "Stackable Currency"', 'BaseType == "Cryptic Key"'], "t1_expedition", sound="神秘钥匙.mp3")
    fb.block("Show", "破损三耀之火", ['Class "Stackable Currency"', 'BaseType == "Shattered Triskelion"'], "t2_expedition", sound="破损三耀之火.mp3")

    # Dedicated Jianxin 1219 Verisium / Crest / Starlit Ore blocks (never fall into RestEx!)
    LEGENDARY_VERISIUM = [
        "Medved's Crest of the Circle",
        "Vorana's Crest of the Scythe",
        "Uhtred's Crest of the Chalice",
        "Olroth's Crest of the Sun",
    ]
    EXCEPTIONAL_VERISIUM = [
        "Exceptional Verisium",
        "Liquid Verisium",
        "Mutated Verisium",
        "Corrupted Verisium",
        "Founders Verisium",
    ]
    fb.block(
        "Show", "传奇维金(奥罗斯/乌特雷德/梅德韦/沃拉娜纹章)",
        ['Class "Stackable Currency"', f"BaseType == {qlist(LEGENDARY_VERISIUM)}"],
        "t0_divine", sound="传奇维金.mp3",
    )
    fb.block(
        "Show", "卓越维金(液态/卓越/变异/腐化/先驱者维金)",
        ['Class "Stackable Currency"', f"BaseType == {qlist(EXCEPTIONAL_VERISIUM)}"],
        "t1_expedition", sound="卓越维金.mp3",
    )

    ex = cats.get("expedition", {})
    ex_skip = {"Perfect Flux", "Expedition Logbook", "Verisium"} | set(LEGENDARY_VERISIUM) | set(EXCEPTIONAL_VERISIUM)
    ex_all_items = [
        (bk, x)
        for bk in ("t0_mega", "t0", "t1", "t2", "t3_mid", "t3")
        for x in ex.get(bk, [])
        if x not in ex_skip and not x.startswith("Thaumaturgic Flux")
    ]
    # Split Starlit Ore, Flux, and Alloys cleanly so each speaks its exact dedicated sound!
    ex_starlit_hi = [x for bk, x in ex_all_items if "Starlit Ore" in x and bk in ("t0_mega", "t0", "t1", "t2")]
    ex_starlit_lo = [x for bk, x in ex_all_items if "Starlit Ore" in x and bk in ("t3_mid", "t3")]
    if "Starlit Ore" not in ex_starlit_hi and "Starlit Ore" not in ex_starlit_lo:
        ex_starlit_hi.append("Starlit Ore")
    if ex_starlit_hi:
        fb.block("Show", "星辉矿石(高价值)", ['Class "Stackable Currency"', f"BaseType == {qlist(ex_starlit_hi)}"], "t2_expedition", sound="星辉矿石.mp3")
    if ex_starlit_lo:
        if t <= 4:
            fb.block("Show", "星辉矿石(常规)", ['Class "Stackable Currency"', f"BaseType == {qlist(ex_starlit_lo)}"], "t3_expedition", sound="星辉矿石.mp3")
        else:
            hidden_stackable_currency.extend(ex_starlit_lo)

    ex_flux_hi = [x for bk, x in ex_all_items if "Flux" in x and "Starlit Ore" not in x and bk in ("t0_mega", "t0", "t1", "t2")]
    ex_flux_lo = [x for bk, x in ex_all_items if "Flux" in x and "Starlit Ore" not in x and bk in ("t3_mid", "t3")]
    if ex_flux_hi:
        fb.block("Show", "高价秘藏溶剂(实时>=1C)", ['Class "Stackable Currency"', f"BaseType == {qlist(ex_flux_hi)}"], "t2_expedition", sound="溶剂.mp3")
    if ex_flux_lo:
        if t <= 4:
            fb.block("Show", "常规秘藏溶剂", ['Class "Stackable Currency"', f"BaseType == {qlist(ex_flux_lo)}"], "t3_expedition", sound="溶剂.mp3")
        else:
            hidden_stackable_currency.extend(ex_flux_lo)

    ex_alloys_mega = [x for bk, x in ex_all_items if "Starlit Ore" not in x and "Flux" not in x and bk == "t0_mega"]
    ex_alloys_t0 = [x for bk, x in ex_all_items if "Starlit Ore" not in x and "Flux" not in x and bk == "t0"]
    ex_alloys_t1 = [x for bk, x in ex_all_items if "Starlit Ore" not in x and "Flux" not in x and bk == "t1"]
    ex_alloys_t2 = [x for bk, x in ex_all_items if "Starlit Ore" not in x and "Flux" not in x and bk == "t2"]
    ex_alloys_t3m = [x for bk, x in ex_all_items if "Starlit Ore" not in x and "Flux" not in x and bk == "t3_mid"]
    ex_alloys_t3 = [x for bk, x in ex_all_items if "Starlit Ore" not in x and "Flux" not in x and bk == "t3"]
    if ex_alloys_mega:
        fb.block("Show", "顶级超级合金(实时>=3D)", ['Class "Stackable Currency"', f"BaseType == {qlist(ex_alloys_mega)}"], "t0_mega", sound="超级合金.mp3")
    if ex_alloys_t0:
        fb.block("Show", "神圣级超级合金(实时1D-3D)", ['Class "Stackable Currency"', f"BaseType == {qlist(ex_alloys_t0)}"], "t0_divine", sound="超级合金.mp3")
    if ex_alloys_t1:
        fb.block("Show", "超级合金(实时5C-1D)", ['Class "Stackable Currency"', f"BaseType == {qlist(ex_alloys_t1)}"], "t1_expedition", sound="超级合金.mp3")
    if ex_alloys_t2:
        fb.block("Show", "实用秘藏合金(实时1C-5C)", ['Class "Stackable Currency"', f"BaseType == {qlist(ex_alloys_t2)}"], "t2_expedition", sound="合金.mp3")
    if ex_alloys_t3m:
        if t <= 4:
            fb.block("Show", "中高价秘藏合金(实时0.25C-1C)", ['Class "Stackable Currency"', f"BaseType == {qlist(ex_alloys_t3m)}"], "t3_currency_mid", sound="合金.mp3")
        else:
            hidden_stackable_currency.extend(ex_alloys_t3m)
    if ex_alloys_t3:
        if t <= 3:
            fb.block("Show", "常规秘藏合金(实时<0.25C)", ['Class "Stackable Currency"', f"BaseType == {qlist(ex_alloys_t3)}"], "t3_expedition", override_size=38, override_icon=None, override_beam=None, sound="合金.mp3")
        else:
            hidden_stackable_currency.extend(ex_alloys_t3)

    # Verisium (NeverSink !xeno_b/c/d blue stack ladder)
    fb.block("Show", "维金超大堆叠(>=1000)", ['Class "Stackable Currency"', 'BaseType == "Verisium"', "StackSize >= 1000"], "t2_season")
    fb.block("Show", "维金大堆叠(>=150)", ['Class "Stackable Currency"', 'BaseType == "Verisium"', "StackSize >= 150"], "t3_season")
    verisium_stack = {1: 1, 2: 1, 3: 1, 4: 50, 5: 150}[t]
    if verisium_stack <= 1:
        fb.block("Show", "维金(开荒/起步/进阶全量保留)", ['Class "Stackable Currency"', 'BaseType == "Verisium"'], "t4_verisium")
    elif verisium_stack < 150:
        fb.block("Show", f"维金堆叠(>={verisium_stack})", ['Class "Stackable Currency"', 'BaseType == "Verisium"', f"StackSize >= {verisium_stack}"], "t4_verisium")
        hidden_stackable_currency.append("Verisium")
    else:
        hidden_stackable_currency.append("Verisium")

    if t <= 4:
        fb.block(
            "Show", "高价值孕育赠礼",
            ['Class "Wombgift"', 'BaseType == "Lavish Wombgift" "Ornate Wombgift" "Banded Wombgift" "Signet Wombgift" "Revelatory Wombgift"'],
            "t2_wombgift", sound="孕育赠礼.mp3",
        )
    if t <= 2:
        fb.block("Show", "剩余孕育赠礼", ['Class "Wombgift"'], "t3_currency_dim", sound="孕育赠礼.mp3")
    else:
        fb.hide("屏蔽其余孕育赠礼", ['Class "Wombgift"'])

    # =========================================================================
    # SECTION 7: 4大做装材料（精华紫/情感蓝/催化剂绿/骨骸褐）+ 预兆玫紫
    # =========================================================================
    def emit_tiered_category(
        section_title: str,
        cat_key: str,
        cls_cond: str,
        label_cn: str,
        snd_t0: str,
        snd_t1: str,
        snd_t2: str,
        snd_t3: str,
        *,
        style_t1: str,
        style_t2: str,
        style_t3: str,
        t3_max_tier: int,
        t3_mid_max_tier: int = 4,
        catchall_conds: list[str] | None = None,
        catchall_max_tier: int = 4,
        catchall_substrings: tuple[str, ...] = (),
        defer_stackable_hide: bool = False,
        skip_class_hide: bool = False,
    ) -> None:
        fb.section(section_title)
        cd = cats.get(cat_key, {})
        b_mega = cd.get("t0_mega", [])
        b_t0 = cd.get("t0", [])
        b_t1 = cd.get("t1", [])
        b_t2 = cd.get("t2", [])
        b_t3_mid = cd.get("t3_mid", [])
        b_t3 = cd.get("t3", [])

        will_hide_catchall = bool(catchall_conds) and (t > catchall_max_tier) and (not skip_class_hide)

        def _covered_by_catchall(name: str) -> bool:
            if not will_hide_catchall or not catchall_substrings:
                return False
            return any(sub in name for sub in catchall_substrings)

        if b_mega:
            fb.block("Show", f"顶级{label_cn}(实时>=3D)", [cls_cond, f"BaseType == {qlist(b_mega)}"], "t0_mega", sound=snd_t0)
        if b_t0:
            fb.block("Show", f"超级{label_cn}(实时1D-3D)", [cls_cond, f"BaseType == {qlist(b_t0)}"], "t0_divine", sound=snd_t0)
        if b_t1:
            fb.block("Show", f"稀有{label_cn}(实时5C-1D)", [cls_cond, f"BaseType == {qlist(b_t1)}"], style_t1, sound=snd_t1)
        if b_t2:
            fb.block("Show", f"高级{label_cn}(实时1C-5C)", [cls_cond, f"BaseType == {qlist(b_t2)}"], style_t2, sound=snd_t2)
        if b_t3_mid:
            if t <= t3_mid_max_tier:
                fb.block(
                    "Show", f"中高价{label_cn}(实时0.25C-1C)",
                    [cls_cond, f"BaseType == {qlist(b_t3_mid)}"],
                    "t3_currency_mid", sound=snd_t3,
                )
            elif defer_stackable_hide:
                hidden_stackable_currency.extend(x for x in b_t3_mid if not _covered_by_catchall(x))
            elif not skip_class_hide and not will_hide_catchall:
                fb.hide(f"屏蔽中高价{label_cn}", [cls_cond, f"BaseType == {qlist(b_t3_mid)}"])
        if b_t3:
            if t <= t3_max_tier:
                fb.block(
                    "Show", f"常规{label_cn}(实时<0.25C)",
                    [cls_cond, f"BaseType == {qlist(b_t3)}"],
                    style_t3, override_size=38, override_icon=None, override_beam=None, sound=snd_t3,
                )
            elif defer_stackable_hide:
                hidden_stackable_currency.extend(x for x in b_t3 if not _covered_by_catchall(x))
            elif not skip_class_hide and not will_hide_catchall:
                fb.hide(f"屏蔽低价{label_cn}", [cls_cond, f"BaseType == {qlist(b_t3)}"])
        if catchall_conds:
            if t <= catchall_max_tier:
                fb.block(
                    "Show", f"其他未定价{label_cn}兜底",
                    catchall_conds,
                    style_t3, override_size=38, override_icon=None, override_beam=None, sound=snd_t3,
                )
            elif not skip_class_hide:
                fb.hide(f"屏蔽低价{label_cn}兜底", catchall_conds)

    emit_tiered_category(
        "精华（独立深紫罗兰色系 · 实时物价自动分级）", "essence", 'Class "Stackable Currency"', "精华",
        "超级精华.mp3", "稀有精华.mp3", "高级精华.mp3", "精华.mp3",
        style_t1="t1_essence", style_t2="t2_essence", style_t3="t3_essence",
        t3_max_tier=4, catchall_conds=['Class "Stackable Currency"', 'BaseType "Essence of "'],
        catchall_max_tier=4, catchall_substrings=("Essence of ",),
        defer_stackable_hide=True,
    )

    # Emotion: exact unpriced emotion BaseTypes (zero wildcard `Hide BaseType "Liquid "`!)
    priced_emo = set().union(*cats.get("emotion", {}).values()) if cats.get("emotion") else set()
    unpriced_emo = [e for e in price_ctx.get("all_emotion_names", []) if e not in priced_emo]
    emit_tiered_category(
        "液化情感（独立深幽蓝靛色系 · 实时物价自动分级）", "emotion", 'Class "Stackable Currency"', "液化情感",
        "超级液化情感.mp3", "稀有液化情感.mp3", "高级液化情感.mp3", "液化情感.mp3",
        style_t1="t1_emotion", style_t2="t2_emotion", style_t3="t3_emotion",
        t3_max_tier=3,
        catchall_conds=(['Class "Stackable Currency"', f"BaseType == {qlist(unpriced_emo)}"] if unpriced_emo else None),
        catchall_max_tier=3,
        defer_stackable_hide=True,
    )
    if t <= 3:
        # Future-proof Show fallback for any brand-new Emotion (safe because Expedition / Liquid Verisium is already matched above!)
        fb.block("Show", "其他未来新增液化情感兜底", ['Class "Stackable Currency"', 'BaseType "Liquid "'], "t3_emotion", override_size=38, override_icon=None, override_beam=None, sound="液化情感.mp3")

    emit_tiered_category(
        "催化剂（独立深翡翠森绿色系 · 实时物价自动分级）", "catalyst", 'Class "Stackable Currency"', "催化剂",
        "超级催化剂.mp3", "稀有催化剂.mp3", "稀有催化剂.mp3", "高级催化剂.mp3",
        style_t1="t1_catalyst", style_t2="t2_catalyst", style_t3="t3_catalyst",
        t3_max_tier=3, catchall_conds=['Class "Stackable Currency"', 'BaseType "Catalyst"'],
        catchall_max_tier=3, catchall_substrings=("Catalyst",),
        defer_stackable_hide=True,
    )
    emit_tiered_category(
        "预兆（独立深玫瑰梅紫色系 · 实时物价自动分级）", "omen", 'Class "Omen"', "预兆",
        "超级预兆.mp3", "稀有预兆.mp3", "高级预兆.mp3", "预兆.mp3",
        style_t1="t1_omen", style_t2="t2_omen", style_t3="t3_omen",
        t3_max_tier=3, catchall_conds=['Class "Omen"'], catchall_max_tier=3,
    )
    emit_tiered_category(
        "深渊骨骸（独立深古铜褐色系 · 实时物价自动分级）", "abyss_bone", 'Class "Stackable Currency"', "骨骸",
        "超级骨骸.mp3", "稀有骨骸.mp3", "高级骨骸.mp3", "骨骸.mp3",
        style_t1="t1_abyss_bone", style_t2="t2_abyss_bone", style_t3="t3_abyss_bone",
        t3_max_tier=3, catchall_conds=['Class "Stackable Currency"', 'BaseType "Jawbone" "Rib" "Collarbone" "Cranium" "Vertebrae"'],
        catchall_max_tier=3, catchall_substrings=("Jawbone", "Rib", "Collarbone", "Cranium", "Vertebrae"),
        defer_stackable_hide=True,
    )

    # Emit ONE consolidated Hide block for all remaining hidden exact-BaseType Stackable Currencies (zero dead duplicates!)
    if hidden_stackable_currency:
        fb.hide(
            "合并屏蔽本档隐藏的基础与玩法通货",
            ['Class "Stackable Currency"', f"BaseType == {qlist(hidden_stackable_currency)}"],
        )

    # =========================================================================
    # SECTION 8: 3大增幅器彻底分离（符文寒冰蓝 / 灵核电光靛紫 / 雕像赤金铜）
    # =========================================================================
    aug_consolidate = t >= 4
    emit_tiered_category(
        "增幅器·符文（独立深寒冰蓝色系 · 实时物价精确匹配）", "rune", 'Class "Augment"', "符文",
        "超级符文.mp3", "稀有符文.mp3", "高级符文.mp3", "符文.mp3",
        style_t1="t1_rune", style_t2="t2_rune", style_t3="t3_rune",
        t3_max_tier=2, catchall_conds=['Class "Augment"', 'BaseType "Rune"'],
        catchall_max_tier=2, catchall_substrings=("Rune",),
        skip_class_hide=aug_consolidate,
    )
    if t == 3 and cats.get("rune", {}).get("t3"):
        non_rune_named = [x for x in cats["rune"]["t3"] if "Rune" not in x]
        if non_rune_named:
            fb.hide("屏蔽低价特殊命名符文", ['Class "Augment"', f"BaseType == {qlist(non_rune_named)}"])

    emit_tiered_category(
        "增幅器·灵核/凝视/圣典（独立深电光靛紫色系 · 实时物价精确匹配）", "soul_core", 'Class "Augment"', "灵核",
        "超级灵核.mp3", "稀有灵核.mp3", "高级灵核.mp3", "灵核.mp3",
        style_t1="t1_soul_core", style_t2="t2_soul_core", style_t3="t3_soul_core",
        t3_max_tier=3, catchall_conds=['Class "Augment"', 'BaseType "Soul Core"'],
        catchall_max_tier=3, catchall_substrings=("Soul Core",),
        skip_class_hide=aug_consolidate,
    )
    emit_tiered_category(
        "增幅器·雕像（独立深赤金铜色系 · 实时物价精确匹配）", "idol", 'Class "Augment"', "雕像",
        "超级雕像.mp3", "稀有雕像.mp3", "高级雕像.mp3", "雕像.mp3",
        style_t1="t1_idol", style_t2="t2_idol", style_t3="t3_idol",
        t3_max_tier=3, catchall_conds=['Class "Augment"', 'BaseType "Idol"'],
        catchall_max_tier=3, catchall_substrings=("Idol",),
        skip_class_hide=aug_consolidate,
    )
    if aug_consolidate:
        fb.hide("屏蔽其余低价增幅器(符文/灵核/雕像)", ['Class "Augment"'])

    # =========================================================================
    # SECTION 9: 技能宝石（血脉宝石 + 实时物价未切割精魂宝石 + 未切割技能/辅助 + 已切割）
    # =========================================================================
    fb.section("血脉宝石、未切割技能/精魂/辅助宝石（精魂宝石接入实时物价！）")
    lg = cats.get("lineage_gem", {})
    if lg.get("t0_mega"):
        fb.block("Show", "顶级血脉宝石(实时>=3D)", ['Class "Support Gem"', f"BaseType == {qlist(lg['t0_mega'])}"], "t0_mega", sound="超级血脉宝石.mp3")
    if lg.get("t0"):
        fb.block("Show", "超级血脉宝石(实时1D-3D)", ['Class "Support Gem"', f"BaseType == {qlist(lg['t0'])}"], "t0_divine", sound="稀有血脉宝石.mp3")
    if lg.get("t1"):
        fb.block("Show", "稀有血脉宝石(实时5C-1D)", ['Class "Support Gem"', f"BaseType == {qlist(lg['t1'])}"], "t1_lineage_gem", sound="高级血脉宝石.mp3")
    if lg.get("t2"):
        fb.block("Show", "实用血脉宝石(实时1C-5C)", ['Class "Support Gem"', f"BaseType == {qlist(lg['t2'])}"], "t2_lineage_gem", sound="血脉宝石.mp3")
    lg_low = lg.get("t3_mid", []) + lg.get("t3", [])
    if lg_low:
        if t <= 4:
            fb.block("Show", "常规血脉宝石(实时<1C)", ['Class "Support Gem"', f"BaseType == {qlist(lg_low)}"], "t3_unique", sound="血脉宝石.mp3")
        else:
            fb.hide("屏蔽低价常规血脉宝石", ['Class "Support Gem"', f"BaseType == {qlist(lg_low)}"])

    # Uncut Skill Gems — Lv20 & Lv19 separated (MUST run BEFORE cut Skill Gems because "Skill Gem" is a substring of "Uncut Skill Gem"!)
    fb.block("Show", "未切割技能宝石(等级20)", ['Class "Uncut Skill Gem"', 'BaseType == "Uncut Skill Gem (Level 20)"'], "t0_divine", sound="超级技能宝石.mp3")
    if t <= 4:
        fb.block(
            "Show", "未切割技能宝石(等级19，速刷必捡)",
            ['Class "Uncut Skill Gem"', 'BaseType == "Uncut Skill Gem (Level 19)"'],
            "t2_gem19", sound="技能宝石.mp3",
        )
    if t <= 2:
        fb.block("Show", "未切割技能宝石(等级18及以下)", ['Class "Uncut Skill Gem"'], "t3_gem", sound="技能宝石.mp3")
    else:
        fb.hide("屏蔽低等级未切割技能宝石", ['Class "Uncut Skill Gem"'])

    # Uncut Spirit Gems — LIVE PRICED! (e.g. Lv8=15.73C promoted to T1 across ALL 5 tiers, Lv20 always T0 floor, Lv19 always >=T2 floor)
    usg = cats.get("uncut_spirit_gem", {})
    usg_t0_all = list(dict.fromkeys(["Uncut Spirit Gem (Level 20)"] + usg.get("t0_mega", []) + usg.get("t0", [])))
    usg_t0_set = set(usg_t0_all)
    usg_t1 = [x for x in usg.get("t1", []) if x not in usg_t0_set]
    usg_t1_set = set(usg_t1)
    usg_t2 = [x for x in usg.get("t2", []) if x not in usg_t0_set and x not in usg_t1_set]
    if "Uncut Spirit Gem (Level 19)" not in usg_t0_set and "Uncut Spirit Gem (Level 19)" not in usg_t1_set and "Uncut Spirit Gem (Level 19)" not in usg_t2:
        usg_t2.append("Uncut Spirit Gem (Level 19)")
    usg_seen = usg_t0_set | usg_t1_set | set(usg_t2)
    usg_t3_mid = [x for x in usg.get("t3_mid", []) if x not in usg_seen]

    fb.block("Show", "未切割精魂宝石(等级20/实时>=1D)", ['Class "Uncut Spirit Gem"', f"BaseType == {qlist(usg_t0_all)}"], "t0_divine", sound="超级精魂宝石.mp3")
    if usg_t1:
        fb.block("Show", "高价未切割精魂宝石(实时5C-1D，如等级8)", ['Class "Uncut Spirit Gem"', f"BaseType == {qlist(usg_t1)}"], "t1_gem", sound="精魂宝石.mp3")
    if t <= 4 and usg_t2:
        fb.block("Show", "实用未切割精魂宝石(实时1C-5C/等级19)", ['Class "Uncut Spirit Gem"', f"BaseType == {qlist(usg_t2)}"], "t2_gem19", sound="精魂宝石.mp3")
    if t <= 3 and usg_t3_mid:
        fb.block("Show", "中高价未切割精魂宝石(实时0.25C-1C)", ['Class "Uncut Spirit Gem"', f"BaseType == {qlist(usg_t3_mid)}"], "t3_gem", sound="精魂宝石.mp3")
    if t <= 2:
        fb.block("Show", "未切割精魂宝石(其余低等级)", ['Class "Uncut Spirit Gem"'], "t3_gem", sound="精魂宝石.mp3")
    else:
        fb.hide("屏蔽低等级未切割精魂宝石", ['Class "Uncut Spirit Gem"'])

    # Uncut Support Gems — Lv5 kept in [1]~[4], Lv4 in [1]~[3], Lv1-3 in [1]~[2]
    if t <= 4:
        fb.block("Show", "未切割辅助宝石(等级5)", ['Class "Uncut Support Gem"', 'BaseType == "Uncut Support Gem (Level 5)"'], "t3_gem", sound="辅助宝石.mp3")
    if t <= 3:
        fb.block("Show", "未切割辅助宝石(等级4)", ['Class "Uncut Support Gem"', 'BaseType == "Uncut Support Gem (Level 4)"'], "t3_gem", sound="辅助宝石.mp3")
    if t <= 2:
        fb.block("Show", "未切割辅助宝石(等级1-3)", ['Class "Uncut Support Gem"'], "t3_gem", sound="辅助宝石.mp3")
    else:
        fb.hide("屏蔽低等级未切割辅助宝石", ['Class "Uncut Support Gem"'])

    # Kalguuran & High-Level/Quality Cut Gems (runs AFTER all Uncut Gem terminal blocks!)
    if t <= 4:
        fb.block("Show", "卡古兰技能石", ['Class "Skill Gem"', f"BaseType == {qlist(KALGUUR_SKILL_GEMS)}"], "t3_gem", override_size=36, override_icon=None, override_beam="Cyan Temp", sound="技能宝石.mp3")
        fb.block("Show", "卡古兰辅助宝石", ['Class "Support Gem"', f"BaseType == {qlist(KALGUUR_SUPPORT_GEMS)}"], "t3_gem", override_size=36, override_icon=None, override_beam="Cyan Temp", sound="辅助宝石.mp3")
    fb.block("Show", "高品已切割技能石(15品+)", ['Class "Skill Gem" "Support Gem"', "Quality >= 15"], "t2_gem19", sound="技能宝石.mp3")
    fb.block("Show", "20级已切割技能石", ['Class "Skill Gem" "Support Gem"', "GemLevel >= 20"], "t2_gem19", sound="技能宝石.mp3")
    if t <= 2:
        fb.block("Show", "其余已切割技能石", ['Class "Skill Gem" "Support Gem"'], "t3_gem", sound="技能宝石.mp3")
    else:
        fb.hide("屏蔽其余低级已切割技能石", ['Class "Skill Gem" "Support Gem"'])

    # =========================================================================
    # SECTION 10: 引路石（分级+特殊图强化）与先驱石板（全档保留传奇石板高光）
    # =========================================================================
    fb.section("引路石（分阶过滤 + 污秽/破碎/迷雾特殊图强化）与先驱石板")
    # Tablets — ALL Unique Tablets keep dedicated `t1_tablet_unique` style across ALL 5 tiers!
    fb.block("Show", "传奇先驱石板(高价值)", ["Rarity Unique", 'Class "Tablet"', 'BaseType == "Abyss Tablet" "Irradiated Tablet" "Ritual Tablet"'], "t1_tablet_unique", override_size=44, sound="传奇先驱石板.mp3")
    fb.block("Show", "其余传奇先驱石板", ["Rarity Unique", 'Class "Tablet"'], "t1_tablet_unique", sound="传奇先驱石板.mp3")
    fb.block(
        "Show", "有价词缀魔法碑牌(高价值收益词缀)",
        ['Class "Tablet"', "Corrupted False", "Identified True", "Rarity Magic", f"HasExplicitMod >= 1 {qlist(MODS_TABLET)}"],
        "t2_tablet", sound="先驱石板.mp3",
    )
    fb.block(
        "Show", "主流先驱石板",
        ['Class "Tablet"', 'BaseType == "Ritual Tablet" "Abyss Tablet" "Temple Tablet" "Irradiated Tablet" "Overseer Tablet" "Breach Tablet" "Expedition Tablet" "Delirium Tablet"'],
        "t2_tablet", sound="先驱石板.mp3",
    )
    fb.hide("屏蔽其余低价值石板", ['Class "Tablet"'])

    # Special Waystones (Scourged / Fractured / Enchanted)
    fb.block("Show", "污秽异界引路石(特殊地图)", ['Class "Waystone"', "Scourged True"], "t2_waystone_special", sound="特殊引路石.mp3")
    fb.block("Show", "破碎词缀引路石(特殊地图)", ['Class "Waystone"', "FracturedItem True"], "t2_waystone_special", sound="特殊引路石.mp3")
    fb.block(
        "Show", "T15-16迷雾/附魔亢奋引路石",
        ['Class "Waystone"', "AnyEnchantment True", 'BaseType == "Waystone (Tier 15)" "Waystone (Tier 16)"'],
        "t2_waystone_special", sound="特殊引路石.mp3",
    )
    fb.block(
        "Show", "T14-16腐化满词高爆率引路石(7-8词特殊图)",
        [
            'Class "Waystone"',
            "Corrupted True",
            'BaseType == "Waystone (Tier 14)" "Waystone (Tier 15)" "Waystone (Tier 16)"',
            'HasExplicitMod >= 7 "a" "e" "i" "o" "u" "y"',
        ],
        "t2_waystone_special", sound="特殊引路石.mp3",
    )
    if t <= 3:
        fb.block(
            "Show", "T11-14迷雾/附魔引路石",
            ['Class "Waystone"', "AnyEnchantment True", 'BaseType == "Waystone (Tier 11)" "Waystone (Tier 12)" "Waystone (Tier 13)" "Waystone (Tier 14)"'],
            "t2_waystone_special", override_size=40, override_icon="2 Purple Square", override_beam="Yellow", sound="引路石.mp3",
        )

    # Regular Waystones by Tier (4 exact NeverSink tiers: T16 / T15 / T12-T14 / T1-T11)
    fb.block("Show", "T16 引路石", ['Class "Waystone"', 'BaseType == "Waystone (Tier 16)"'], "t2_waystone_special", sound="引路石.mp3")
    if t <= 4:
        fb.block("Show", "T15 引路石", ['Class "Waystone"', 'BaseType == "Waystone (Tier 15)"'], "t2_waystone_top", sound="引路石.mp3")
    else:
        fb.block("Show", "T15 引路石(未腐化或稀有)", ['Class "Waystone"', 'BaseType == "Waystone (Tier 15)"', "Corrupted False"], "t2_waystone_top", sound="引路石.mp3")
        fb.block("Show", "T15 引路石(腐化稀有)", ['Class "Waystone"', 'BaseType == "Waystone (Tier 15)"', "Rarity Rare"], "t2_waystone_top", sound="引路石.mp3")

    if t <= 3:
        fb.block(
            "Show", "T12-T14 引路石(进阶档留图/三合一)",
            ['Class "Waystone"', 'BaseType == "Waystone (Tier 12)" "Waystone (Tier 13)" "Waystone (Tier 14)"'],
            "t3_waystone_mid", sound="引路石.mp3",
        )
        fb.block(
            "Show", "T11 引路石(进阶档留图)",
            ['Class "Waystone"', 'BaseType == "Waystone (Tier 11)"'],
            "t3_waystone_low", sound="引路石.mp3",
        )
    if t <= 2:
        fb.block("Show", "T1-T10 低阶引路石", ['Class "Waystone"'], "t3_waystone_low", override_size=38, override_icon="2 White Square", sound="引路石.mp3")
    else:
        fb.hide("屏蔽其余低阶/腐化白蓝引路石", ['Class "Waystone"'])

    # =========================================================================
    # SECTION 11: 升华试炼（80+/83+ 试炼币 + 1x2/2x1/1x3/3x1 实用遗物）
    # =========================================================================
    fb.section("升华试炼（默认已过升华 4，只留高物等卖钱档与高实用遗物）")
    fb.block("Show", "巨灵币(83+顶级卖钱档)", ["ItemLevel >= 83", 'Class "Trial Coin"'], "t1_trial_top", sound="巨灵币.mp3")
    if t <= 4:
        fb.block("Show", "巨灵币(80-82四层卖钱档)", ["ItemLevel >= 80", 'Class "Trial Coin"'], "t2_trial", sound="巨灵币.mp3")
    if t <= 2:
        fb.block("Show", "巨灵币(<80低级过渡)", ['Class "Trial Coin"'], "t2_trial", override_size=38, sound="巨灵币.mp3")
    else:
        fb.hide("屏蔽低物等巨灵币", ['Class "Trial Coin"'])

    fb.block("Show", "贪婪战书(83+顶级卖钱档)", ["ItemLevel >= 83", 'Class "Inscribed Ultimatum" "Misc Map Item"', 'BaseType == "Inscribed Ultimatum"'], "t1_trial_top", sound="贪婪战书.mp3")
    if t <= 4:
        fb.block("Show", "贪婪战书(80-82卖钱档)", ["ItemLevel >= 80", 'Class "Inscribed Ultimatum" "Misc Map Item"', 'BaseType == "Inscribed Ultimatum"'], "t2_trial", sound="贪婪战书.mp3")
    if t <= 2:
        fb.block("Show", "贪婪战书(<80低级过渡)", ['Class "Inscribed Ultimatum" "Misc Map Item"', 'BaseType == "Inscribed Ultimatum"'], "t2_trial", override_size=38, sound="贪婪战书.mp3")
    else:
        fb.hide("屏蔽低物等贪婪战书", ['Class "Inscribed Ultimatum" "Misc Map Item"', 'BaseType == "Inscribed Ultimatum"'])

    fb.block("Show", "圣所迷宫钥匙", ['Class "Stackable Currency"', 'BaseType == "Bronze Key" "Silver Key" "Gold Key"'], "t4_quest", sound="迷宫钥匙.mp3")
    if t <= 2:
        fb.block("Show", "其余普通传奇遗物(香炉/花瓶已在超级传奇高亮)", ["Rarity Unique", f"Class {RELIC_CLASSES}"], "t3_unique", sound="传奇遗物.mp3")
    if t <= 4:
        fb.block("Show", "高实用遗物(1x2)", ["Width = 1", "Height = 2", f"Class {RELIC_CLASSES}"], "t3_relic", sound="遗物.mp3")
        fb.block("Show", "高实用遗物(2x1)", ["Width = 2", "Height = 1", f"Class {RELIC_CLASSES}"], "t3_relic", sound="遗物.mp3")
        fb.block("Show", "中型实用遗物(1x3)", ["Width = 1", "Height = 3", f"Class {RELIC_CLASSES}"], "t3_relic", sound="遗物.mp3")
        fb.block("Show", "中型实用遗物(3x1)", ["Width = 3", "Height = 1", f"Class {RELIC_CLASSES}"], "t3_relic", sound="遗物.mp3")
    if t <= 2:
        fb.block("Show", "其余大格低效遗物", [f"Class {RELIC_CLASSES}"], "t4_gear_campaign", sound="遗物.mp3")
    else:
        fb.hide("屏蔽其余低效遗物", [f"Class {RELIC_CLASSES}"])

    # =========================================================================
    # SECTION 12: 珠宝（失落青绿 / 稀有亮黄 / 魔法深蓝，完全对齐 NeverSink）
    # =========================================================================
    fb.section("珠宝")
    fb.block("Show", "失落珠宝", ['Class "Jewel"', 'BaseType "Time-Lost"'], "t1_jewel_timelost", sound="失落珠宝.mp3")
    if t <= 4:
        fb.block("Show", "稀有珠宝(蓝玉/红玉/翡翠)", ['Class "Jewel"', "Rarity Rare", 'BaseType == "Sapphire" "Ruby" "Emerald"'], "t3_jewel", sound="珠宝.mp3")
        fb.block("Show", "魔法珠宝(蓝玉/红玉/翡翠)", ['Class "Jewel"', "Rarity Normal Magic", 'BaseType == "Sapphire" "Ruby" "Emerald"'], "t3_jewel_magic", sound="珠宝.mp3")
    if t == 5:
        fb.hide("屏蔽常规珠宝", ['Class "Jewel"'])

    # =========================================================================
    # SECTION 13: 装备与高价值底材（精分底色 + 卓越/特殊首饰位于普通暗金 Hide 之前！）
    # =========================================================================
    fb.section("装备与高价值底材（卓越/双瓦/破溃/特殊首饰/82+顶级底材/精准鉴黄）")
    hv = cfg["high_value_bases"]
    hv_weapons = hv["weapons"]
    hv_armour = hv["armour_offhand"]
    hv_all = hv_weapons + hv_armour

    # Exceptional Quality & Extra-Socket Gear (MUST run BEFORE `Hide Rarity Unique` so 4S/3S/25Q Uniques are NEVER hidden!)
    fb.block("Show", "卓越四孔装备(666~)", ["Sockets >= 4", f"Class {TWO_HAND_BODY_CLASSES}"], "t0_mega", sound="卓越四孔装备.mp3")
    fb.block("Show", "卓越三孔装备(单手/头手鞋盾)", ["Sockets >= 3", f"Class {ONE_HAND_ARMOUR_CLASSES}"], "t1_exceptional", override_size=44, sound="卓越三孔装备.mp3")
    fb.block("Show", "卓越三孔装备(未腐化双手/胸甲)", ["Corrupted False", "Sockets >= 3", f"Class {TWO_HAND_BODY_CLASSES}"], "t1_exceptional", sound="卓越三孔装备.mp3")
    if t <= 4:
        fb.block("Show", "卓越两孔装备(未腐化单手/头手鞋盾)", ["Corrupted False", "Sockets >= 2", f"Class {ONE_HAND_ARMOUR_CLASSES}"], "t1_exceptional", override_size=40, sound="卓越两孔装备.mp3")
    fb.block(
        "Show", f"卓越品质装备(未腐化品质>={25 if t == 5 else 21})",
        ["Corrupted False", f"Quality >= {25 if t == 5 else 21}", f"Class {ALL_GEAR_CLASSES}"],
        "t1_exceptional", sound="卓越品质装备.mp3",
    )
    fb.block("Show", "双瓦装备(深海青蓝·666~)", ["Corrupted True", "TwiceCorrupted True", "Rarity Normal Magic Rare"], "t1_double_corrupt", sound="双瓦装备.mp3")
    fb.block("Show", "80+破溃词缀装备(淡明黄冰青框)", ["FracturedItem True", "ItemLevel >= 80", "Rarity <= Rare"], "t1_fractured", sound="高物等底材.mp3")

    # Special Jewellery (3 distinct pastel themes; MUST run BEFORE `Hide Rarity Unique`!)
    fb.block("Show", "裂隙与征服者特殊首饰(淡米黄深蓝)", [f"BaseType == {qlist(hv['special_breach_conqueror_jewellery'])}"], "t1_jewellery_breach", sound="裂隙首饰.mp3")
    fb.block("Show", "镜湖特殊首饰(淡银冰紫)", [f"BaseType == {qlist(hv['special_kalandra_jewellery'])}"], "t1_jewellery_kalandra", sound="镜湖首饰.mp3")
    fb.block("Show", "迷雾特殊项链(淡雾青灰)", [f"BaseType == {qlist(hv['special_mist_amulets'])}"], "t1_jewellery_mist", sound="迷雾项链.mp3")

    # Regular Uniques catch-all (AFTER high-value uniques, Exceptional 4S/3S/25Q, and Special Jewellery!)
    if t <= 2:
        fb.block("Show", "普通垃圾传奇(开荒/起步保留)", ["Rarity Unique", f"Class {ALL_GEAR_CLASSES}"], "t3_unique", sound="传奇装备.mp3")
    else:
        fb.hide("屏蔽其余普通传奇装备(高价/卓越/特殊首饰暗金已在上方捕获)", ["Rarity Unique", f"Class {ALL_GEAR_CLASSES}"])

    # Chance Bases (Heavy Belt / Utility Belt / Tribal Mask / Stellar Amulet) — Kept in [1]~[4]!
    if t <= 4:
        fb.block(
            "Show", "机会石核心底材(重革/实用腰带/部落面具/星辰链，嘤嘤嘤~)",
            ["Rarity Normal", "Corrupted False", f"BaseType == {qlist(hv['chance_bases'])}"],
            "t2_chance_base", sound="机会石底材.mp3",
        )

    # 82+ Top High-Value White Crafting Bases -> Emerald Green `t2_base82` (NEVER collides with Divine/T0 Unique!)
    fb.block(
        "Show", "82+高价值武器做装白底(翡翠绿·咦这个底子不错哟~)",
        ["Rarity Normal", "Corrupted False", "ItemLevel >= 82", f"BaseType == {qlist(hv_weapons)}"],
        "t2_base82", sound="高物等底材.mp3",
    )
    fb.block(
        "Show", "82+高价值防具/副手做装白底(翡翠绿·咦这个底子不错哟~)",
        ["Rarity Normal", "Corrupted False", "ItemLevel >= 82", f"BaseType == {qlist(hv_armour)}"],
        "t2_base82", sound="高物等底材.mp3",
    )
    fb.block(
        "Show", "82+高价值首饰/腰带做装白底(翡翠绿)",
        ["Rarity Normal", "Corrupted False", "ItemLevel >= 82", f"BaseType == {qlist(hv['jewellery_82_craft'])}"],
        "t2_base82", sound="高物等底材.mp3",
    )

    # 81+ Hot Economy White Crafting Bases (NeverSink 1.0.1a group2t1/group2t2) — kept in [1]~[4], tightened to 82+ only in [5]
    eco_81 = hv.get("economy_81_craft", [])
    if t <= 4 and eco_81:
        fb.block(
            "Show", "81+热门经济做装白底(薄荷绿·NeverSink 1.0.1a)",
            ["Rarity Normal", "Corrupted False", "ItemLevel >= 81", f"BaseType == {qlist(eco_81)}"],
            "t2_base81", sound="高物等底材.mp3",
        )

    # Identified High-T Explicit Mod Gear — ONLY emit when shown (ZERO dead Hide+HasExplicitMod!)
    if t <= 4:
        fb.block(
            "Show", "已鉴定双T1武器(稀有)",
            ["Identified True", "Corrupted False", "Rarity Rare", f"Class {WEAPON_MOD_CLASSES}", f"HasExplicitMod >= 2 {qlist(MODS_WEAPON)}"],
            "t2_id_double_t1",
        )
        fb.block(
            "Show", "已鉴定双T1法杖(稀有)",
            ["Identified True", "Corrupted False", "Rarity Rare", 'Class "Wand" "Stave" "Staff"', f"HasExplicitMod >= 2 {qlist(MODS_CASTER)}"],
            "t2_id_double_t1",
        )
        fb.block(
            "Show", "已鉴定双T1权杖(稀有)",
            ["Identified True", "Corrupted False", "Rarity Rare", 'Class "Sceptre"', f"HasExplicitMod >= 2 {qlist(MODS_SCEPTRE)}"],
            "t2_id_double_t1",
        )
        fb.block(
            "Show", "已鉴定高价值项链",
            ["Identified True", "Corrupted False", "Rarity Magic Rare", 'Class "Amulet"', f"HasExplicitMod >= 1 {qlist(MODS_AMULET)}"],
            "t2_id_double_t1",
        )
        fb.block(
            "Show", "已鉴定高价值戒指",
            ["Identified True", "Corrupted False", "Rarity Magic Rare", 'Class "Ring"', 'HasExplicitMod >= 1 "of Jordan"'],
            "t2_id_double_t1",
        )
        fb.block(
            "Show", "已鉴定高价值腰带",
            ["Identified True", "Corrupted False", "Rarity Magic Rare", 'Class "Belt"', 'HasExplicitMod >= 1 "of the Despot" "of the Taskmaster" "of Ravaging"'],
            "t2_id_double_t1",
        )
    if t <= 3:
        fb.block(
            "Show", "已鉴定T1武器(魔法)",
            ["Identified True", "Corrupted False", "Rarity Magic", f"Class {WEAPON_MOD_CLASSES}", f"HasExplicitMod >= 1 {qlist(MODS_WEAPON)}"],
            "t3_magic_id",
        )
        fb.block(
            "Show", "已鉴定T1法杖(魔法)",
            ["Identified True", "Corrupted False", "Rarity Magic", 'Class "Wand" "Stave" "Staff"', f"HasExplicitMod >= 1 {qlist(MODS_CASTER)}"],
            "t3_magic_id",
        )
        fb.block(
            "Show", "已鉴定T1权杖(魔法)",
            ["Identified True", "Corrupted False", "Rarity Magic", 'Class "Sceptre"', f"HasExplicitMod >= 1 {qlist(MODS_SCEPTRE)}"],
            "t3_magic_id",
        )

    # Curated High-Value Base Rare/Magic IDing
    if t == 1:
        fb.block("Show", "高价值底材过渡(普通)", ["Rarity Normal", "Corrupted False", "ItemLevel >= 50", f"BaseType == {qlist(hv_all)}"], "t4_gear_campaign")
        fb.block("Show", "高价值底材过渡(魔法)", ["Rarity Magic", "Corrupted False", "ItemLevel >= 50", f"BaseType == {qlist(hv_all)}"], "t3_magic_id")
        fb.block("Show", "高价值底材过渡(稀有)", ["Rarity Rare", "Corrupted False", "ItemLevel >= 50", f"BaseType == {qlist(hv_all)}"], "t3_rare_regular")
    elif t == 2:
        fb.block("Show", "高价值底材(异界起步80+白底)", ["Rarity Normal", "Corrupted False", "ItemLevel >= 80", f"BaseType == {qlist(hv_all)}"], "t4_gear_campaign")
        fb.block("Show", "高价值底材(异界起步魔法)", ["Rarity Magic", "Corrupted False", "ItemLevel >= 65", "UnidentifiedItemTier >= 2", f"BaseType == {qlist(hv_all)}"], "t3_magic_id")
        fb.block("Show", "高价值底材(异界起步稀有)", ["Rarity Rare", "Corrupted False", "ItemLevel >= 65", "UnidentifiedItemTier >= 1", f"BaseType == {qlist(hv_all)}"], "t3_rare_regular")
    elif t == 3:
        fb.block("Show", "高价值底材鉴黄(ilvl81+ T3+稀有)", ["Rarity Rare", "Corrupted False", "ItemLevel >= 81", "UnidentifiedItemTier >= 3", f"BaseType == {qlist(hv_all)}"], "t3_rare_id")
        fb.block("Show", "高价值底材鉴蓝(ilvl81+ T2+魔法)", ["Rarity Magic", "Corrupted False", "ItemLevel >= 81", "UnidentifiedItemTier >= 2", f"BaseType == {qlist(hv_all)}"], "t3_magic_id")
        fb.block("Show", "高价值首饰鉴黄(ilvl80+ T2+稀有)", ["Rarity Rare", "Corrupted False", "ItemLevel >= 80", "UnidentifiedItemTier >= 2", f"BaseType == {qlist(hv['jewellery_high_id'])}"], "t3_rare_id")
        fb.block("Show", "全局T5高阶稀有装备", ["Rarity Rare", "UnidentifiedItemTier >= 5", f"Class {ALL_GEAR_CLASSES}"], "t3_rare_id")
    elif t == 4:
        fb.block("Show", "高价值底材精选鉴黄(ilvl82+ T4+稀有)", ["Rarity Rare", "Corrupted False", "ItemLevel >= 82", "UnidentifiedItemTier >= 4", f"BaseType == {qlist(hv_all)}"], "t3_rare_id")
        fb.block("Show", "高价值底材精选鉴蓝(ilvl82+ T3+魔法)", ["Rarity Magic", "Corrupted False", "ItemLevel >= 82", "UnidentifiedItemTier >= 3", f"BaseType == {qlist(hv_all)}"], "t3_magic_id")
        fb.block("Show", "高价值首饰精选鉴黄(ilvl82+ T3+稀有)", ["Rarity Rare", "Corrupted False", "ItemLevel >= 82", "UnidentifiedItemTier >= 3", f"BaseType == {qlist(hv['jewellery_high_id'])}"], "t3_rare_id")

    # Campaign / Early Maps Fallback Equipment Rules
    if t <= 2:
        fb.block("Show", "开荒/异界起步高价值首饰", ["Rarity Normal Magic Rare", "ItemLevel >= 65" if t == 2 else "ItemLevel >= 1", f"BaseType == {qlist(hv['jewellery_high_id'])}"], "t3_rare_id")
        fb.block("Show", "开荒/异界起步抗性戒指", ["Rarity Normal Magic Rare", 'BaseType == "Ruby Ring" "Sapphire Ring" "Topaz Ring" "Amethyst Ring" "Prismatic Ring"'], "t4_gear_campaign")
        fb.block("Show", f"开荒/异界起步品质拆解装(品质>={5 if t == 1 else 10})", [f"Quality >= {5 if t == 1 else 10}", "Rarity Normal Magic Rare", f"Class {ALL_GEAR_CLASSES}"], "t4_gear_campaign")
        fb.block("Show", "开荒/异界起步常规稀有装备", ["Rarity Rare", f"Class {ALL_GEAR_CLASSES}"], "t3_rare_regular")
    if t == 1:
        fb.block("Show", "剧情魔法过渡装(40级前)", ["AreaLevel < 40", "Rarity Magic", f"Class {ALL_GEAR_CLASSES}"], "t3_magic_id")
        fb.block("Show", "剧情普通过渡装(20级前)", ["AreaLevel < 20", "Rarity Normal", f"Class {ALL_GEAR_CLASSES}"], "t4_gear_campaign")

    # Jianxin 1219 武圣手套 (ilvl=75 Normal Gloves, silent, Tiers 1-4, placed above Hide so 82+/exceptional still win!)
    if t <= 4:
        fb.block(
            "Show", "武圣手套(75物等普通手套底材·静音)",
            ["Rarity Normal", "ItemLevel = 75", 'Class "Glove"'],
            "t2_base81",
        )

    # NeverSink 1.0.1a `AlwaysShow True` protection: rescue game-flagged mandatory gear right before Hide Layer!
    fb.block("Show", "官方必显特殊装备保护(AlwaysShow)", ["AlwaysShow True", "Rarity <= Rare", f"Class {ALL_GEAR_CLASSES}"], "t2_alwaysshow")

    # Single consolidated lightweight Hide for all remaining junk Normal/Magic/Rare gear
    fb.hide("合并屏蔽其余无用普通/魔法/稀有装备", ["Rarity <= Rare", f"Class {ALL_GEAR_CLASSES}"])

    # =========================================================================
    # SECTION 14: 任务道具、灵魂硬币、金币四档堆叠与全局安全兜底
    # =========================================================================
    fb.section("任务物品、金币堆叠与全局兜底")
    fb.block("Show", "任务物品与副本专属道具", ['Class "Quest Item" "Instance Local Item"'], "t4_quest", sound="任务道具.mp3")
    fb.block("Show", "灵魂硬币", ['Class "Coin"', 'BaseType == "Prospero\'s Coin"'], "t1_jewellery_breach", sound="灵魂硬币.mp3")

    # Gold 4-tier NeverSink stack ladder (!gold_pilehuge / large / medium / small)
    gold_min = {1: 100, 2: 300, 3: 500, 4: 1000, 5: 3000}[t]
    fb.block("Show", "金币超大堆叠(>=5000)", ['Class "Stackable Currency"', 'BaseType == "Gold"', "StackSize >= 5000"], "t4_gold_huge")
    large_min = max(2000, gold_min)
    fb.block("Show", f"金币大堆叠(>={large_min})", ['Class "Stackable Currency"', 'BaseType == "Gold"', f"StackSize >= {large_min}"], "t4_gold")
    if gold_min < 2000:
        med_min = max(650, gold_min)
        fb.block("Show", f"金币中堆叠(>={med_min})", ['Class "Stackable Currency"', 'BaseType == "Gold"', f"StackSize >= {med_min}"], "t4_gold", override_icon=None)
    if gold_min < 650:
        fb.block("Show", f"金币小堆叠(>={gold_min})", ['Class "Stackable Currency"', 'BaseType == "Gold"', f"StackSize >= {gold_min}"], "t4_gold_small")
    fb.hide(f"低堆叠金币(<{gold_min})", ['Class "Stackable Currency"', 'BaseType == "Gold"'])

    # NeverSink 1.0.1a `RestEx` style safety net: highlight any brand-new hotfix Currency/Omen/Augment/Fragment missed by static/price lists!
    fb.block(
        "Show", "热修未知新通货/预兆/增幅器/门票显眼兜底(RestEx)",
        ['Class "Stackable Currency" "Omen" "Augment" "Map Fragment" "Pinnacle Key" "Vault Key"'],
        "t1_unknown_new", sound="赛季通货.mp3",
    )
    fb.block("Show", "其他未知新赛季通货/硬币/碎片兜底", ['Class "Currency"', 'BaseType "Coin" "Shard" "Orb" "Key"'], "t1_unknown_new", sound="赛季通货.mp3")
    fb.block("Show", "全局安全兜底(防止遗漏未来新版本未收录物品)", [], "t4_gear_campaign", disable_drop_sound=True)

    return fb.render()


def build_all_filters(
    *,
    assets_dir: Path = DEFAULT_ASSETS_DIR,
    price_cache_dir: Path | None = DEFAULT_PRICE_CACHE_DIR,
    expected_league: str | None = None,
    out_dir: Path = DEFAULT_OUT_DIR,
    snapshot_only: bool = False,
    update_snapshot: bool = False,
    quiet: bool = False,
    palette: str | None = None,
) -> dict[str, Any]:
    assets_dir = Path(assets_dir)
    out_dir = Path(out_dir)

    cfg = json.loads((assets_dir / "filter_config.json").read_text(encoding="utf-8"))
    cfg["palette_name"] = str(palette or cfg["default_palette"]).strip().lower()
    if cfg["palette_name"] != "neversink":
        raise ValueError("仅支持 neversink 实色配色")
    manifest = json.loads((assets_dir / "sound_manifest.json").read_text(encoding="utf-8"))
    price_ctx = load_prices(
        cfg,
        assets_dir=assets_dir,
        price_cache_dir=price_cache_dir,
        expected_league=expected_league,
        snapshot_only=snapshot_only,
        update_snapshot=update_snapshot,
    )
    cats = categorize_priced_items(price_ctx, cfg)

    out_dir.mkdir(parents=True, exist_ok=True)
    if not quiet:
        print(f"[Price Sync] Source: {price_ctx['source']} | League: {price_ctx['league']} | Fetched: {price_ctx['fetched_at']}")
        print(
            f"[Price Sync] Rates: 1D = {price_ctx['divine_exalted']:.1f}E (~{price_ctx['divine_chaos']:.1f}C), "
            f"1C = {price_ctx['chaos_exalted']:.2f}E | Priced items: {len(price_ctx['by_en'])}"
        )
        if price_ctx.get("anomaly_fixes"):
            print(f"[Price Guard] Sanitized {len(price_ctx['anomaly_fixes'])} outlier(s): {price_ctx['anomaly_fixes'][:3]}")

    generated_files: list[dict[str, Any]] = []
    for tier_cfg in cfg["tiers"]:
        content = generate_tier(tier_cfg, cfg, manifest, price_ctx, cats)
        out_path = out_dir / tier_cfg["filename"]
        # UTF-8 WITHOUT BOM, LF line endings
        out_path.write_text(content, encoding="utf-8", newline="\n")
        size_bytes = out_path.stat().st_size
        lines_cnt = len(content.splitlines())
        generated_files.append({
            "id": int(tier_cfg["id"]),
            "title": tier_cfg["title"],
            "filename": tier_cfg["filename"],
            "path": str(out_path),
            "lines": lines_cnt,
            "size_bytes": size_bytes,
        })
        if not quiet:
            print(f"  [OK] {out_path.name:28s} | {lines_cnt:4d} lines | {size_bytes / 1024:6.1f} KB")

    report = {
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "version": cfg.get("version", ""),
        "palette": cfg.get("palette_name", ""),
        "sfx_folder": cfg.get("sfx_folder", "AA音效"),
        "source": price_ctx["source"],
        "league": price_ctx["league"],
        "fetched_at": price_ctx["fetched_at"],
        "priced_items": len(price_ctx["by_en"]),
        "prices_csv_sha256": price_ctx.get("prices_csv_sha256"),
        "item_ranks": market_style.rank_map(price_ctx, cfg),
        "anomaly_fixes": price_ctx.get("anomaly_fixes", []),
        "rates": {
            "divine_exalted": price_ctx["divine_exalted"],
            "chaos_exalted": price_ctx["chaos_exalted"],
            "divine_chaos": round(price_ctx["divine_chaos"], 2),
        },
        "files": generated_files,
        "category_counts": {k: {bk: len(bv) for bk, bv in v.items()} for k, v in cats.items()},
    }
    (out_dir / "last_sync_report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
        newline="\n",
    )
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate POE2 1.0 AA Mixed Item Filters")
    parser.add_argument("--assets-dir", type=Path, default=DEFAULT_ASSETS_DIR)
    parser.add_argument("--price-cache-dir", type=Path, default=DEFAULT_PRICE_CACHE_DIR)
    parser.add_argument("--expected-league", type=str, default=None)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--snapshot-only", action="store_true", help="Use local price_snapshot.json without reading toolbox cache")
    parser.add_argument("--update-snapshot", action="store_true", help="Also refresh assets/filter/price_snapshot.json")
    parser.add_argument("--palette", type=str, default=None, choices=["neversink"], help="分类实色配色")
    args = parser.parse_args()

    build_all_filters(
        assets_dir=args.assets_dir,
        price_cache_dir=args.price_cache_dir,
        expected_league=args.expected_league,
        out_dir=args.out_dir,
        snapshot_only=args.snapshot_only,
        update_snapshot=args.update_snapshot,
        palette=args.palette,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

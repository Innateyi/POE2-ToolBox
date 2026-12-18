#!/usr/bin/env python3
r"""
POE2 1.0 Optimized Mixed Item Filter Generator (Toolbox Live-Price Sync Edition)

Features:
  1. 5 progression tiers tailored for POE2 1.0 International (pathofexile.com):
     [1] 剧情开荒 -> [2] 异界起步 -> [3] 异界进阶(T15攒100D) -> [4] 高效速刷(100D冲猎首) -> [5] 终局打宝(猎首大后期)
  2. Automatic live price sync from POE2全能补丁工具箱 (`prices.csv` + `cache_meta.json`),
     re-tiering 639+ market items (Season Currency, Vault Keys, Lineage Gems, Runes,
     Soul Cores, Idols, Omens, Essences, Emotions, Catalysts, Abyss Bones, Temple, Expedition).
  3. Toolbox Price-Patch Visual Compatibility: high-contrast deep-velvet backgrounds so all 5
     inline toolbox `[价格]` colors (<cold>, <prophecy>, <rare>, <fire><gradient:rare>) stay razor sharp.
  4. Website Subscription Safe Audio: `PlayAlertSound` + `CustomAlertSoundOptional "mix_sfx/<ascii>.mp3" 300`,
     zero load errors even without local sound files, UTF-8 without BOM, pure English BaseTypes.
"""
from __future__ import annotations

import argparse
import csv
import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any

TOOLBOX_ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_ASSETS_DIR = TOOLBOX_ROOT / "assets" / "filter"
DEFAULT_PRICE_CACHE_DIR = TOOLBOX_ROOT / "cache" / "price_cache"
DEFAULT_OUT_DIR = TOOLBOX_ROOT / "cache" / "generated_filters"


# =============================================================================
# 1. Live Price Loader (Toolbox Sync + Snapshot Fallback)
# =============================================================================
def parse_price_to_chaos(price_str: str, divine_chaos: float, chaos_exalted: float) -> float:
    s = (price_str or "").strip()
    if not s:
        return 0.0
    if s.startswith("<1"):
        u = s[-1]
        if u == "D":
            return 0.5 * divine_chaos
        if u == "C":
            return 0.5
        return 0.5 / max(chaos_exalted, 1.0)
    m = re.fullmatch(r"([0-9]+(?:\.[0-9]+)?)([DCE])", s)
    if not m:
        return 0.0
    val, u = float(m.group(1)), m.group(2)
    if u == "D":
        return val * divine_chaos
    if u == "C":
        return val
    return val / max(chaos_exalted, 1.0)


def find_latest_toolbox_price_cache(cache_root: Path) -> tuple[Path, Path] | None:
    if not cache_root.exists():
        return None
    candidates: list[tuple[str, Path, Path]] = []
    for meta_path in cache_root.glob("*/cache_meta.json"):
        csv_path = meta_path.parent / "prices.csv"
        if not csv_path.exists():
            continue
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            fetched_at = str(meta.get("fetched_at") or "")
            candidates.append((fetched_at, meta_path, csv_path))
        except Exception:
            continue
    if not candidates:
        return None
    candidates.sort(key=lambda x: x[0], reverse=True)
    return candidates[0][1], candidates[0][2]


def load_prices(
    cfg: dict[str, Any],
    *,
    assets_dir: Path = DEFAULT_ASSETS_DIR,
    price_cache_dir: Path | None = None,
    snapshot_only: bool = False,
    update_snapshot: bool = False,
) -> dict[str, Any]:
    assets_dir = Path(assets_dir)
    meta_map = json.loads((assets_dir / "item_metadata_map.json").read_text(encoding="utf-8"))["en_by_metadata"]
    snap_path = assets_dir / "price_snapshot.json"

    source_label = "内置行情快照 (price_snapshot.json)"
    meta: dict[str, Any] = {}
    items: list[dict[str, str]] = []

    if not snapshot_only:
        cfg_cache = str(cfg.get("toolbox_price_cache_dir") or "").strip()
        tb_root = Path(price_cache_dir) if price_cache_dir is not None else (
            Path(cfg_cache) if cfg_cache else DEFAULT_PRICE_CACHE_DIR
        )
        found = find_latest_toolbox_price_cache(tb_root)
        if found:
            meta_path, csv_path = found
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            with csv_path.open(encoding="utf-8-sig", newline="") as f:
                for row in csv.DictReader(f):
                    mp = (row.get("metadata_path") or "").strip()
                    en = meta_map.get(mp, "").strip()
                    if en:
                        items.append({
                            "metadata_path": mp,
                            "en": en,
                            "cn": (row.get("name") or "").strip(),
                            "price": (row.get("price") or "").strip(),
                        })
            source_label = f"POE2全能补丁工具箱实时行情 ({csv_path.parent.name})"
            # Only refresh tracked price_snapshot.json when explicitly requested by maintainer.
            if items and update_snapshot:
                snap_path.write_text(
                    json.dumps({"meta": meta, "items": items}, ensure_ascii=False, indent=2),
                    encoding="utf-8",
                )

    if not items and snap_path.exists():
        snap = json.loads(snap_path.read_text(encoding="utf-8"))
        meta = snap.get("meta", {})
        items = snap.get("items", [])

    de = float(meta.get("divine_exalted") or 250.0)
    ce = float(meta.get("chaos_exalted") or 11.5)
    dc = de / max(ce, 0.1)

    by_en: dict[str, dict[str, Any]] = {}
    for it in items:
        en = it["en"]
        c_val = parse_price_to_chaos(it["price"], dc, ce)
        prev = by_en.get(en)
        if prev is None or c_val > prev["chaos"]:
            by_en[en] = {
                "en": en,
                "cn": it["cn"],
                "price_str": it["price"],
                "chaos": c_val,
                "metadata_path": it["metadata_path"],
            }

    return {
        "source": source_label,
        "league": meta.get("league", cfg.get("league_default", "Conquerors of Wraeclast")),
        "fetched_at": meta.get("fetched_at", datetime.now().strftime("%Y-%m-%dT%H:%M:%S")),
        "divine_exalted": de,
        "chaos_exalted": ce,
        "divine_chaos": dc,
        "by_en": by_en,
        "valid_en_names": set(meta_map.values()),
    }


def categorize_priced_items(price_ctx: dict[str, Any], cfg: dict[str, Any]) -> dict[str, dict[str, list[str]]]:
    """Bucket all 639+ live-priced items into category -> tier (t0_mega/t0/t1/t2/t3)."""
    dc = price_ctx["divine_chaos"]
    th = cfg["price_thresholds"]
    t0_mega_c = th["t0_mega_divine"] * dc
    t0_c = th["t0_divine"] * dc
    t1_c = th["t1_chaos"]
    t2_c = th["t2_chaos"]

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
        return "t3"

    for en, info in sorted(price_ctx["by_en"].items(), key=lambda x: -x[1]["chaos"]):
        if en in core_skip:
            continue
        mp = info["metadata_path"]
        c = info["chaos"]
        b = bucket_name(c)

        if "SkillGemUncut" in mp or "ReservationGemUncut" in mp or "SupportGemUncut" in mp:
            continue
        if "VaultKey" in mp or "Reliquary Key" in en:
            cat = "vault_key"
        elif "ConquerorsReforge" in mp or en in {
            "Mark of Silas", "Raw Bloodstone", "Sanguar Resin", "Scarlet Hide",
            "Incurable Hide", "Undying Hide", "Crimson Iron", "Sanguine Iron",
            "Sovereign Iron", "Vermilion Gold", "Auric Gold", "Eternal Gold",
            "Bloodvial of Eldra", "Bloodvial of Rithva", "Bloodvial of Sevira",
            "Bloodvial of Komaki",
        }:
            cat = "season_currency"
        elif "Omen" in mp or en.startswith("Omen of ") or en.endswith("'s Saga") or en == "Uhtred's Omen":
            if en == "Uhtred's Omen":
                cat = "lineage_gem"
            elif en.endswith("'s Saga"):
                cat = "omen"
            else:
                cat = "omen"
        elif "Essence" in mp or "Essence of " in en:
            cat = "essence"
        elif "Emotion" in mp or ("Liquid " in en and "Verisium" not in en):
            cat = "emotion"
        elif "JewelleryQuality" in mp or "Catalyst" in en:
            if "Vaal Catalysing Infuser" == en:
                cat = "temple"
            else:
                cat = "catalyst"
        elif "AbyssalBench" in mp:
            cat = "abyss_bone"
        elif "Incursion" in mp or en in {
            "Vaal Cultivation Orb", "Core Destabiliser", "Vaal Catalysing Infuser",
            "Vaal Armourer's Infuser", "Vaal Blacksmith's Infuser", "Vaal Arcanist's Infuser",
            "Ancient Infuser", "Architect's Orb", "Orb of Extraction", "Crystallised Corruption",
            "Vaal Siphoner",
        } or "Orb of Sacrifice" in en:
            cat = "temple"
        elif "SupportGem" in mp or en == "Olroth's Conviction":
            cat = "lineage_gem"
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
        elif "Verisium" in mp or "Verisium" in en or "Expedition" in mp or "ArcaneFlux" in mp or "Flux" in en or "Alloy" in en or "Starlit Ore" in en:
            cat = "expedition"
        else:
            cat = "other_priced"

        cats.setdefault(cat, {"t0_mega": [], "t0": [], "t1": [], "t2": [], "t3": []})[b].append(en)

    return cats


# =============================================================================
# 2. Filter Block Emitter Helpers
# =============================================================================
def qlist(items: list[str]) -> str:
    # Deduplicate preserving order
    seen: set[str] = set()
    uniq = []
    for x in items:
        if x not in seen:
            seen.add(x)
            uniq.append(x)
    return " ".join(f'"{x}"' for x in uniq)


class FilterBuilder:
    def __init__(self, tier_id: int, cfg: dict[str, Any], manifest: dict[str, Any]) -> None:
        self.tier = tier_id
        self.cfg = cfg
        self.palette = cfg["palette_toolbox_safe"]
        self.sfx_folder = cfg["sfx_folder"]
        self.sound_entries = manifest["entries"]
        self.lines: list[str] = []

    def comment(self, text: str) -> None:
        self.lines.append(text)

    def section(self, title: str) -> None:
        self.lines.append("")
        self.lines.append(f"# ========================== {title} ========================== #")
        self.lines.append("")

    def block(
        self,
        action: str,
        title: str,
        conds: list[str],
        style_key: str | None = None,
        *,
        sound: str | None = None,
        sound_vol: int = 300,
        disable_drop_sound: bool = True,
        override_size: int | None = None,
        override_icon: str | None = ...,
        override_beam: str | None = ...,
    ) -> None:
        self.lines.append(f"{action} # {title}")
        for c in conds:
            self.lines.append(f"    {c}")

        if style_key:
            st = self.palette[style_key]
            self.lines.append(f"    SetTextColor {st['text']}")
            self.lines.append(f"    SetBorderColor {st['border']}")
            self.lines.append(f"    SetBackgroundColor {st['bg']}")
            fsize = override_size if override_size is not None else st["size"]
            fsize = max(18, min(45, int(fsize)))
            self.lines.append(f"    SetFontSize {fsize}")
            icon = st["icon"] if override_icon is ... else override_icon
            beam = st["beam"] if override_beam is ... else override_beam
            if action == "Show":
                if icon:
                    self.lines.append(f"    MinimapIcon {icon}")
                if beam:
                    self.lines.append(f"    PlayEffect {beam}")

        if action == "Show" and sound:
            if sound not in self.sound_entries:
                raise KeyError(f"Unknown sound asset '{sound}' in sound_manifest.json")
            ent = self.sound_entries[sound]
            self.lines.append(f"    PlayAlertSound {ent['fallback_id']} {ent['fallback_vol']}")
            self.lines.append(f'    CustomAlertSoundOptional "{self.sfx_folder}/{sound}" {sound_vol}')

        if disable_drop_sound:
            self.lines.append("    DisableDropSound")

        self.lines.append("")

    def render(self) -> str:
        return "\n".join(self.lines).rstrip() + "\n"


# =============================================================================
# 3. Reference Static Lists (Uniques, Explicit Mods, Equipment Classes)
# =============================================================================
ALL_GEAR_CLASSES = (
    '"Wands" "Sceptres" "Spears" "One Hand Maces" "Bows" "Staves" "Quarterstaves" '
    '"Crossbows" "Talismans" "Two Hand Maces" "Quivers" "Foci" "Shields" "Bucklers" '
    '"Body Armours" "Helmets" "Gloves" "Boots" "Amulets" "Rings" "Belts" '
    '"One Hand Swords" "Two Hand Swords" "Daggers" "Traps" "Targes"'
)
TWO_HAND_BODY_CLASSES = (
    '"Body Armours" "Bows" "Crossbows" "Quarterstaves" "Staves" '
    '"Two Hand Maces" "Talismans" "Two Hand Swords" "Traps"'
)
ONE_HAND_ARMOUR_CLASSES = (
    '"One Hand Maces" "Sceptres" "Shields" "Spears" "Wands" "Bucklers" "Foci" '
    '"Gloves" "Helmet" "Boots" "One Hand Swords" "Daggers" "Targes"'
)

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
    "Tethering Bands", "Unset Ring", "Morning Star", "Chain Tiara",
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
    "Pointed Maul", "Sacrificial Regalia", "Vermeil Circlet", "Brimmed Helm",
    "Death Mask", "Arcane Raiment", "Decorated Helm", "Feathered Sandals",
    "Siphoning Wand", "Ashbark Talisman", "Heavy Bow", "Corvus Mantle",
    "Twisted Wand", "Hardwood Spear", "Veridical Chain", "Grand Cuisses",
    "Goldcast Cuffs", "Iron Crown", "Braced Sabatons", "Ancient Visor",
    "Ancient Leggings", "Felt Cap", "Velvet Cap", "Adorned Coat",
    "Hooded Mask", "Toxic Quiver", "Gauze Wraps", "Sacred Focus",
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

# Deduplicated & syntax-fixed Identified Explicit Mod lists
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

    # ---- Header Banner ----
    fb.comment("# ===========================================================================")
    fb.comment(f"# POE2 1.0 优化混合过滤器 — {tier_cfg['title']}")
    fb.comment(f"# 版本: {cfg['version']} | 赛季: {price_ctx['league']}")
    fb.comment(f"# 档位说明: {tier_cfg['desc']}")
    fb.comment(
        f"# 实时物价同步: {price_ctx['source']} @ {price_ctx['fetched_at']} "
        f"(1D = {price_ctx['divine_exalted']:.1f}E ≈ {price_ctx['divine_chaos']:.1f}C, 1C = {price_ctx['chaos_exalted']:.2f}E)"
    )
    fb.comment("# 官网订阅兼容: 纯英文 BaseType + UTF-8 无 BOM + CustomAlertSoundOptional + PlayAlertSound 兜底")
    fb.comment("# 补丁工具箱兼容: 适配 POE2全能补丁工具箱 5 档内联彩色 [价格] 标签（深邃高对比底色，零撞色）")
    fb.comment("# 本地音效安装: 将 mix_sfx 文件夹放入 文档\\My Games\\Path of Exile 2\\ 即可启用完整混合语音")
    fb.comment("# ===========================================================================")
    fb.comment("")
    fb.comment("# -------------------------- 个人专属底材自定义区 -------------------------- #")
    fb.comment("# 如需额外高亮自己流派的特定底材，取消下方注释并把英文 BaseType 填入引号即可：")
    fb.comment("# Show # 个人自定义高光底材")
    fb.comment('#     Rarity Normal Magic Rare')
    fb.comment('#     ItemLevel >= 81')
    fb.comment('#     BaseType == "Gemini Bow" "Vile Robe"')
    fb.comment("#     SetTextColor 120 255 170")
    fb.comment("#     SetBorderColor 60 235 130")
    fb.comment("#     SetBackgroundColor 8 26 16 244")
    fb.comment("#     SetFontSize 42")
    fb.comment("#     MinimapIcon 0 Green Star")
    fb.comment("#     PlayEffect Green")
    fb.comment("#     PlayAlertSound 2 280")
    fb.comment('#     CustomAlertSoundOptional "mix_sfx/top_base_82.mp3" 300')
    fb.comment("#     DisableDropSound")

    # =========================================================================
    # SECTION 1: 核心顶级通货 & 实时物价 T0 兜底
    # =========================================================================
    fb.section("核心通货与征服者赛季通货（实时物价自动分级）")

    # Dynamic safety net: any uncategorized item priced >= 5C in toolbox prices.csv
    other_t0 = cats.get("other_priced", {}).get("t0_mega", []) + cats.get("other_priced", {}).get("t0", [])
    other_t1 = cats.get("other_priced", {}).get("t1", [])
    if other_t0:
        fb.block(
            "Show", "实时物价T0安全兜底(>=1D未归类大货)",
            [f"BaseType == {qlist(other_t0)}"],
            "t0_mega", sound="season_t0.mp3",
        )
    if other_t1:
        fb.block(
            "Show", "实时物价T1安全兜底(>=5C未归类高货)",
            [f"BaseType == {qlist(other_t1)}"],
            "t1_high", sound="season_currency.mp3",
        )

    # Conquerors Season Currency (live tiered — Mark of Silas 130D promoted to T0!)
    sc = cats.get("season_currency", {})
    sc_t0 = sc.get("t0_mega", []) + sc.get("t0", [])
    sc_t1 = sc.get("t1", [])
    sc_t2 = sc.get("t2", [])
    sc_t3 = sc.get("t3", [])
    if sc_t0:
        fb.block(
            "Show", "超级赛季通货(实时>=1D，含希拉斯印记等)",
            ['Class "Stackable Currency"', f"BaseType == {qlist(sc_t0)}"],
            "t0_mega", sound="season_t0.mp3",
        )
    if sc_t1:
        fb.block(
            "Show", "稀有赛季通货(实时5C-1D)",
            ['Class "Stackable Currency"', f"BaseType == {qlist(sc_t1)}"],
            "t1_high", sound="season_currency.mp3",
        )
    if sc_t2:
        fb.block(
            "Show", "实用赛季通货(实时1C-5C)",
            ['Class "Stackable Currency"', f"BaseType == {qlist(sc_t2)}"],
            "t2_profit", sound="season_currency.mp3",
        )
    if sc_t3:
        fb.block(
            "Show" if t <= 4 else "Hide", "低价赛季通货(实时<1C)",
            ['Class "Stackable Currency"', f"BaseType == {qlist(sc_t3)}"],
            "t3_currency", sound="season_currency.mp3" if t <= 3 else None,
        )

    # T0 Iconic Currencies
    fb.block("Show", "卡兰德的魔镜", ['Class "Stackable Currency"', 'BaseType == "Mirror of Kalandra"'], "t0_mega", sound="mirror.mp3")
    fb.block("Show", "辛格拉的发辫", ['Class "Stackable Currency"', 'BaseType == "Hinekora\'s Lock"'], "t0_mega", sound="hinekora_lock.mp3")
    fb.block("Show", "神圣石(好运来)", ['Class "Stackable Currency"', 'BaseType == "Divine Orb"'], "t0_mega", sound="divine.mp3")
    fb.block("Show", "破溃宝珠", ['Class "Stackable Currency"', 'BaseType == "Fracturing Orb"'], "t0_divine", sound="fracturing_orb.mp3")
    fb.block("Show", "完美混沌石", ['Class "Stackable Currency"', 'BaseType == "Perfect Chaos Orb"'], "t0_divine", sound="chaos_perfect.mp3")
    fb.block("Show", "完美崇高石", ['Class "Stackable Currency"', 'BaseType == "Perfect Exalted Orb"'], "t0_divine", sound="exalt_perfect.mp3")
    fb.block("Show", "剥离石", ['Class "Stackable Currency"', 'BaseType == "Orb of Annulment"'], "t1_high", sound="annul_orb.mp3")

    # T2 Profit Currencies (1C-5C) — always shown in [1]~[5] (Chance Orb hides only in [5])
    fb.block("Show", "高级混沌石", ['Class "Stackable Currency"', 'BaseType == "Greater Chaos Orb"'], "t2_profit", sound="chaos_greater.mp3")
    fb.block("Show", "混沌石", ['Class "Stackable Currency"', 'BaseType == "Chaos Orb"'], "t2_profit", sound="chaos_orb.mp3")
    fb.block("Show", "高级崇高石", ['Class "Stackable Currency"', 'BaseType == "Greater Exalted Orb"'], "t2_profit", sound="exalt_greater.mp3")
    fb.block("Show", "完美增幅石", ['Class "Stackable Currency"', 'BaseType == "Perfect Orb of Augmentation"'], "t2_profit", sound="aug_perfect.mp3")
    fb.block("Show", "完美富豪石", ['Class "Stackable Currency"', 'BaseType == "Perfect Regal Orb"'], "t2_profit", sound="regal_perfect.mp3")
    fb.block("Show", "完美蜕变石", ['Class "Stackable Currency"', 'BaseType == "Perfect Orb of Transmutation"'], "t2_profit", sound="transmute_perfect.mp3")
    fb.block(
        "Show" if t <= 4 else "Hide", "机会石(约1C)",
        ['Class "Stackable Currency"', 'BaseType == "Orb of Chance"'],
        "t2_profit", sound="chance_orb.mp3",
    )

    # Exalted Orb (stacked vs single) — Scheme 2 keeps single Exalt in [1]~[4], stack>=3 in [5]
    fb.block(
        "Show", "崇高石(堆叠>=3)",
        ['Class "Stackable Currency"', 'BaseType == "Exalted Orb"', "StackSize >= 3"],
        "t2_profit", sound="exalt_orb.mp3",
    )
    fb.block(
        "Show" if t <= 4 else "Hide", "崇高石(单颗)",
        ['Class "Stackable Currency"', 'BaseType == "Exalted Orb"'],
        "t3_currency", sound="exalt_orb.mp3",
    )

    # Alchemy & Vaal — Scheme 2 keeps in [1]~[4], hides in [5]
    fb.block(
        "Show" if t <= 4 else "Hide", "瓦尔宝珠",
        ['Class "Stackable Currency"', 'BaseType == "Vaal Orb"'],
        "t3_currency", sound="vaal_orb.mp3" if t <= 3 else None,
    )
    fb.block(
        "Show" if t <= 4 else "Hide", "点金石",
        ['Class "Stackable Currency"', 'BaseType == "Orb of Alchemy"'],
        "t3_currency", sound="alchemy_orb.mp3" if t <= 3 else None,
    )

    # Regal / Greater Transmute & Aug / Chance Shard — Scheme 2 keeps in [1]~[3], hides in [4][5]
    fb.block(
        "Show" if t <= 3 else "Hide", "高级富豪石",
        ['Class "Stackable Currency"', 'BaseType == "Greater Regal Orb"'],
        "t3_currency", sound="regal_greater.mp3" if t <= 2 else None,
    )
    fb.block(
        "Show" if t <= 3 else "Hide", "富豪石",
        ['Class "Stackable Currency"', 'BaseType == "Regal Orb"'],
        "t3_currency_dim", sound="regal_orb.mp3" if t <= 2 else None,
    )
    fb.block(
        "Show" if t <= 3 else "Hide", "高级增幅石",
        ['Class "Stackable Currency"', 'BaseType == "Greater Orb of Augmentation"'],
        "t3_currency_dim", sound="aug_greater.mp3" if t <= 2 else None,
    )
    fb.block(
        "Show" if t <= 3 else "Hide", "高级蜕变石",
        ['Class "Stackable Currency"', 'BaseType == "Greater Orb of Transmutation"'],
        "t3_currency_dim", sound="transmute_greater.mp3" if t <= 2 else None,
    )
    fb.block(
        "Show" if t <= 3 else "Hide", "机会石碎片",
        ['Class "Stackable Currency"', 'BaseType == "Chance Shard"'],
        "t3_currency_dim", sound="chance_shard.mp3" if t <= 2 else None,
    )

    # Basic Transmute / Aug / Shards / Wisdom Scrolls — only [1][2]
    fb.block("Show" if t <= 2 else "Hide", "增幅石", ['Class "Stackable Currency"', 'BaseType == "Orb of Augmentation"'], "t3_currency_dim", sound="aug_orb.mp3" if t == 1 else None)
    fb.block("Show" if t <= 2 else "Hide", "蜕变石", ['Class "Stackable Currency"', 'BaseType == "Orb of Transmutation"'], "t3_currency_dim", sound="transmute_orb.mp3" if t == 1 else None)
    fb.block("Show" if t == 1 else "Hide", "低级通货碎片", ['Class "Stackable Currency"', 'BaseType == "Transmutation Shard" "Regal Shard" "Artificer\'s Shard"'], "t4_gold")
    fb.block("Show" if t == 1 else "Hide", "知识卷轴(剧情25级前)", ['Class "Stackable Currency"', 'BaseType == "Scroll of Wisdom"', "AreaLevel < 25"], "t4_gold")
    fb.block("Hide", "知识卷轴(隐藏)", ['Class "Stackable Currency"', 'BaseType == "Scroll of Wisdom"'], "t4_gold")

    # Socket & Quality Currency
    fb.section("插槽与品质通货")
    fb.block("Show", "完美工匠石(约16C)", ['Class "Stackable Currency"', 'BaseType == "Perfect Jeweller\'s Orb"'], "t1_high", sound="jeweller_perfect.mp3")
    fb.block("Show" if t <= 4 else "Hide", "高等工匠石", ['Class "Stackable Currency"', 'BaseType == "Greater Jeweller\'s Orb"'], "t3_currency", sound="jeweller_greater.mp3" if t <= 3 else None)
    fb.block("Show" if t <= 2 else "Hide", "低等工匠石", ['Class "Stackable Currency"', 'BaseType == "Lesser Jeweller\'s Orb"'], "t3_currency_dim", sound="jeweller_lesser.mp3" if t == 1 else None)
    fb.block("Show" if t <= 3 else "Hide", "巧匠石", ['Class "Stackable Currency"', 'BaseType == "Artificer\'s Orb"'], "t3_currency_dim", sound="artificer_orb.mp3" if t <= 2 else None)
    # Quality currency: GCP / Etcher / Bauble kept in [1]~[4]; Armourer / Whetstone kept in [1]~[3]
    fb.block("Show" if t <= 4 else "Hide", "宝石匠的棱镜", ['Class "Stackable Currency"', 'BaseType == "Gemcutter\'s Prism"'], "t3_currency", sound="gcp.mp3" if t <= 3 else None)
    fb.block("Show" if t <= 4 else "Hide", "奥术师的铭刻", ['Class "Stackable Currency"', 'BaseType == "Arcanist\'s Etcher"'], "t3_currency", sound="arcanist_etcher.mp3" if t <= 3 else None)
    fb.block("Show" if t <= 4 else "Hide", "玻璃弹珠", ['Class "Stackable Currency"', 'BaseType == "Glassblower\'s Bauble"'], "t3_currency", sound="bauble.mp3" if t <= 3 else None)
    fb.block("Show" if t <= 3 else "Hide", "护甲片", ['Class "Stackable Currency"', 'BaseType == "Armourer\'s Scrap"'], "t3_currency_dim", sound="armour_scrap.mp3" if t <= 2 else None)
    fb.block("Show" if t <= 3 else "Hide", "磨刀石", ['Class "Stackable Currency"', 'BaseType == "Blacksmith\'s Whetstone"'], "t3_currency_dim", sound="whetstone.mp3" if t <= 2 else None)

    # =========================================================================
    # SECTION 2: 瓦尔神庙通货（实时物价自动分级）
    # =========================================================================
    fb.section("瓦尔神庙通货（实时物价自动分级）")
    tm = cats.get("temple", {})
    tm_t0 = tm.get("t0_mega", []) + tm.get("t0", [])
    tm_t1 = tm.get("t1", [])
    tm_t2 = tm.get("t2", [])
    tm_t3 = tm.get("t3", [])
    if tm_t0:
        fb.block("Show", "顶级神庙通货(实时>=1D，如萃取石)", ['Class "Stackable Currency"', f"BaseType == {qlist(tm_t0)}"], "t0_divine", sound="extraction_orb.mp3")
    if tm_t1:
        fb.block("Show", "高价神庙通货(实时5C-1D)", ['Class "Stackable Currency"', f"BaseType == {qlist(tm_t1)}"], "t1_high", sound="vaal_infuser.mp3")
    if tm_t2:
        fb.block("Show", "实用神庙通货(实时1C-5C)", ['Class "Stackable Currency"', f"BaseType == {qlist(tm_t2)}"], "t2_profit", sound="sacrifice_orb.mp3")
    if tm_t3:
        fb.block("Show" if t <= 4 else "Hide", "常规神庙通货(实时<1C)", ['Class "Stackable Currency"', f"BaseType == {qlist(tm_t3)}"], "t3_currency", sound="sacrifice_orb.mp3" if t <= 3 else None)
    fb.block("Show" if t <= 3 else "Hide", "瓦尔虹吸者", ['Class "Incubators"', 'BaseType == "Vaal Siphoner"'], "t3_currency", sound="vaal_siphoner.mp3" if t <= 2 else None)

    # =========================================================================
    # SECTION 3: 高价传奇装备（妹子骚气语音矩阵）
    # =========================================================================
    fb.section("高价传奇与特殊多孔传奇")
    fb.block("Show", "双瓦传奇", ["Rarity Unique", "TwiceCorrupted True"], "t0_mega", sound="double_corrupt_unique.mp3")
    fb.block("Show", "瓦尔传奇", ["Rarity Unique", "IsVaalUnique True"], "t0_divine", sound="unique_vaal.mp3")
    fb.block("Show", "卡兰德之触", ["Mirrored True", "Rarity Unique", 'BaseType == "Ring"'], "t0_mega", sound="unique_super.mp3")
    fb.block("Show", "限定传奇(老公老公~)", ["Rarity Unique", f"BaseType == {qlist(UNIQUE_LIMITED)}"], "t0_mega", sound="unique_limited.mp3")
    fb.block("Show", "超级传奇(哇哦牛的一匹!)", ["Rarity Unique", f"BaseType == {qlist(UNIQUE_SUPER)}"], "t0_mega", sound="unique_super.mp3")
    fb.block("Show", "三孔传奇(高价值底子)", ["Rarity Unique", "Sockets >= 3", f"BaseType == {qlist(UNIQUE_3S_HIGH)}"], "t0_divine", sound="unique_3s.mp3")
    fb.block("Show" if t <= 4 else "Hide", "三孔传奇(双手/胸甲)", ["Rarity Unique", "Sockets >= 3", f"Class {TWO_HAND_BODY_CLASSES}"], "t1_high", sound="unique_3s.mp3")
    fb.block("Show", "两孔传奇(高价值底子)", ["Rarity Unique", "Sockets >= 2", f"BaseType == {qlist(UNIQUE_2S_HIGH)}"], "t0_divine", sound="unique_2s.mp3")
    fb.block("Show" if t <= 4 else "Hide", "两孔传奇(单手/头手鞋盾)", ["Rarity Unique", "Sockets >= 2", f"Class {ONE_HAND_ARMOUR_CLASSES}"], "t1_high", sound="unique_2s.mp3")
    fb.block("Show", "稀有传奇(哇哦传说!)", ["Rarity Unique", f"BaseType == {qlist(UNIQUE_RARE)}"], "t1_high", sound="unique_high.mp3")
    fb.block("Show" if t <= 4 else "Hide", "高级传奇(哇哦传说!)", ["Rarity Unique", f"BaseType == {qlist(UNIQUE_HIGH)}"], "t2_profit", sound="unique_high.mp3")
    fb.block(
        "Show", "传奇珠宝(嘤嘤嘤~)",
        ['Class "Jewels"', "Rarity Unique", 'BaseType "Timeless Jewel" "Time-Lost Ruby" "Time-Lost Emerald" "Time-Lost Sapphire" "Ruby" "Emerald" "Sapphire" "Diamond"'],
        "t0_divine", sound="jewel_unique.mp3",
    )

    # =========================================================================
    # SECTION 4: 咒符与药剂
    # =========================================================================
    fb.section("咒符与药剂")
    fb.block("Show" if t <= 2 else "Hide", "普通传奇咒符(高价咒符已由上方高价传奇捕获)", ['Class "Charms"', "Rarity Unique"], "t3_unique", sound="charm_unique.mp3")
    fb.block("Show", "卓越咒符(品质>=21)", ['Class "Charms"', f"Quality >= {25 if t == 5 else 21}"], "t1_high", sound="exceptional_charm.mp3")
    fb.block(
        "Show" if t <= 3 else "Hide", "高价实用咒符(80+黄金/白银/免冻/免晕)",
        ['Class "Charms"', f"ItemLevel >= {80 if t == 3 else 1}", 'BaseType == "Thawing Charm" "Silver Charm" "Golden Charm" "Stone Charm"'],
        "t3_currency_dim", sound="charm.mp3" if t <= 2 else None,
    )
    fb.block("Show" if t <= 2 else "Hide", "品质咒符(拆解用)", ['Class "Charms"', "Quality >= 10"], "t4_gear_campaign")
    fb.block("Show" if t == 1 else "Hide", "开荒咒符", ['Class "Charms"'], "t4_gear_campaign")

    fb.block("Show" if t <= 2 else "Hide", "普通传奇药剂(高价药剂已由超级传奇捕获)", ['Class "Flasks"', "Rarity Unique"], "t3_unique", sound="flask_unique.mp3")
    fb.block("Show", "卓越药剂(品质>=21，药不能停~)", ['Class "Flasks"', f"Quality >= {25 if t == 5 else 21}", 'BaseType == "Ultimate Life Flask" "Ultimate Mana Flask"'], "t1_high", sound="exceptional_flask.mp3")
    fb.block("Show" if t <= 4 else "Hide", "82+终极生命/魔力药剂", ['Class "Flasks"', "ItemLevel >= 82", 'BaseType == "Ultimate Life Flask" "Ultimate Mana Flask"'], "t3_currency_dim")
    fb.block("Show" if t <= 2 else "Hide", "品质药剂(10品+)", ['Class "Flasks"', "Quality >= 10"], "t4_gear_campaign")
    fb.block("Show" if t == 1 else "Hide", "剧情药剂", ['Class "Flasks"'], "t4_gear_campaign")

    # =========================================================================
    # SECTION 5: 地图碎片、Boss 钥匙与圣物厅钥匙
    # =========================================================================
    fb.section("Boss 门票、圣物厅钥匙与玩法裂片")
    # Vault Keys (live tiered — 8 boss keys 1D~100.5D at T0!)
    vk = cats.get("vault_key", {})
    vk_t0 = vk.get("t0_mega", []) + vk.get("t0", [])
    if vk_t0:
        fb.block("Show", "顶级Boss圣物厅钥匙(实时>=1D，至高神器)", ['Class "Vault Keys"', f"BaseType == {qlist(vk_t0)}"], "t0_mega", sound="vault_key_t0.mp3")
    fb.block("Show", "暮光与其他圣物厅钥匙", ['Class "Vault Keys"'], "t2_profit", sound="vault_key.mp3")

    # Boss / Pinnacle Keys & High-Value Fragments
    fb.block("Show", "起源碎片", ['Class "Pinnacle Keys"', 'BaseType == "Origin Cradle" "Origin Spark" "Origin Core"'], "t0_mega", sound="origin_fragment.mp3")
    fb.block("Show", "征服者印记碎片", ['Class "Pinnacle Keys"', 'BaseType == "Sevira\'s First Signet" "Sevira\'s Second Signet" "Sevira\'s Third Signet"'], "t0_divine", sound="map_fragment.mp3")
    fb.block("Show", "巅峰危机碎片", ['Class "Pinnacle Keys"', 'BaseType == "Ancient Crisis Fragment" "Faded Crisis Fragment" "Weathered Crisis Fragment"'], "t0_divine", sound="crisis_fragment.mp3")
    fb.block("Show", "暗影呼唤", ['Class "Pinnacle Keys"', 'BaseType == "Call of the Shadows"'], "t2_profit", sound="call_of_shadows.mp3")
    fb.block("Show", "裂隙领主圣器", ['Class "Map Fragments"', 'BaseType == "Breachlord Sac"'], "t0_mega", sound="breachlord_sac.mp3")
    fb.block("Show", "渡鸦倒影", ['Class "Map Fragments"', 'BaseType == "Raven\'s Reflection"'], "t0_mega", sound="raven_reflection.mp3")
    fb.block("Show", "梦魇拟像", ['Class "Map Fragments"', 'BaseType == "Simulacrum"'], "t0_mega", sound="simulacrum.mp3")
    fb.block("Show", "库勒马克之邀", ['Class "Map Fragments"', 'BaseType == "Kulemak\'s Invitation"'], "t0_divine", sound="kulemak_invite.mp3")
    fb.block("Show", "君王之颅", ['Class "Map Fragments"', 'BaseType == "Head of the King"'], "t0_divine", sound="head_of_king.mp3")
    fb.block("Show", "谒王之约", ['Class "Map Fragments"', 'BaseType == "An Audience with the King"'], "t0_divine", sound="audience_king.mp3")
    fb.block("Show", "裂隙石", ['Class "Breachstone"', 'BaseType == "Breachstone"'], "t1_high", sound="breachstone.mp3")
    fb.block("Show", "致命贪婪碎片", ['Class "Map Fragments"', 'BaseType == "Cowardly Fate" "Deadly Fate" "Victorious Fate"'], "t1_high", sound="ultimatum_fragment.mp3")
    fb.block("Show", "神圣之花与重铸三耀之火", ['Class "Map Fragments"', 'BaseType == "Sacred Bloom" "The Triskelion Reforged" "Idol of Estazunti"'], "t1_high", sound="sacred_bloom.mp3")
    fb.block("Show", "其他地图碎片兜底", ['Class "Map Fragments" "Pinnacle Keys"'], "t2_profit", sound="map_fragment.mp3")

    # Splinters (Scheme 2 keeps single Breach & Simulacrum Splinters in [1]~[4]; [5] requires StackSize>=5)
    fb.block("Show", "拟像裂片(堆叠>=5)", ['Class "Stackable Currency"', 'BaseType == "Simulacrum Splinter"', "StackSize >= 5"], "t2_profit", sound="simulacrum_splinter.mp3")
    fb.block("Show" if t <= 4 else "Hide", "拟像裂片(单颗)", ['Class "Stackable Currency"', 'BaseType == "Simulacrum Splinter"'], "t3_currency", sound="simulacrum_splinter.mp3" if t <= 3 else None)
    fb.block("Show", "裂隙碎片(堆叠>=5)", ['Class "Stackable Currency"', 'BaseType == "Breach Splinter"', "StackSize >= 5"], "t2_profit", sound="breach_splinter.mp3")
    fb.block("Show" if t <= 4 else "Hide", "裂隙碎片(单颗)", ['Class "Stackable Currency"', 'BaseType == "Breach Splinter"'], "t3_currency", sound="breach_splinter.mp3" if t <= 3 else None)

    # =========================================================================
    # SECTION 6: 精华 / 液化情感 / 催化剂 / 预兆 / 深渊骨骸（实时物价自动分级）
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
        t3_max_tier: int,
        catchall_conds: list[str] | None = None,
        catchall_max_tier: int = 4,
    ) -> None:
        fb.section(section_title)
        cd = cats.get(cat_key, {})
        b_mega = cd.get("t0_mega", [])
        b_t0 = cd.get("t0", [])
        b_t1 = cd.get("t1", [])
        b_t2 = cd.get("t2", [])
        b_t3 = cd.get("t3", [])
        if b_mega:
            fb.block("Show", f"顶级{label_cn}(实时>=3D)", [cls_cond, f"BaseType == {qlist(b_mega)}"], "t0_mega", sound=snd_t0)
        if b_t0:
            fb.block("Show", f"超级{label_cn}(实时1D-3D)", [cls_cond, f"BaseType == {qlist(b_t0)}"], "t0_divine", sound=snd_t0)
        if b_t1:
            fb.block("Show", f"稀有{label_cn}(实时5C-1D)", [cls_cond, f"BaseType == {qlist(b_t1)}"], "t1_high", sound=snd_t1)
        if b_t2:
            fb.block("Show", f"高级{label_cn}(实时1C-5C)", [cls_cond, f"BaseType == {qlist(b_t2)}"], "t2_profit", sound=snd_t2)
        if b_t3:
            fb.block(
                "Show" if t <= t3_max_tier else "Hide",
                f"常规{label_cn}(实时<1C)",
                [cls_cond, f"BaseType == {qlist(b_t3)}"],
                "t3_currency", sound=snd_t3 if t <= min(3, t3_max_tier) else None,
            )
        if catchall_conds:
            fb.block(
                "Show" if t <= catchall_max_tier else "Hide",
                f"其他未定价{label_cn}兜底",
                catchall_conds,
                "t3_currency_dim", sound=snd_t3 if t <= 2 else None,
            )

    # Scheme 2: Essences kept in [1]~[4] (even <1C); Catalysts/Emotions/Omens/Bones <1C kept in [1]~[3]
    emit_tiered_category(
        "精华（实时物价自动分级）", "essence", 'Class "Stackable Currency"', "精华",
        "essence_super.mp3", "essence_rare.mp3", "essence_high.mp3", "essence.mp3",
        t3_max_tier=4, catchall_conds=['Class "Stackable Currency"', 'BaseType "Essence of "'], catchall_max_tier=4,
    )
    emit_tiered_category(
        "液化情感（实时物价自动分级）", "emotion", 'Class "Stackable Currency"', "液化情感",
        "emotion_rare.mp3", "emotion_rare.mp3", "emotion_high.mp3", "emotion.mp3",
        t3_max_tier=3, catchall_conds=['Class "Stackable Currency"', 'BaseType "Liquid "'], catchall_max_tier=3,
    )
    emit_tiered_category(
        "催化剂（实时物价自动分级）", "catalyst", 'Class "Stackable Currency"', "催化剂",
        "catalyst_rare.mp3", "catalyst_rare.mp3", "catalyst_high.mp3", "catalyst_high.mp3",
        t3_max_tier=3, catchall_conds=['Class "Stackable Currency"', 'BaseType "Catalyst"'], catchall_max_tier=3,
    )
    emit_tiered_category(
        "预兆（实时物价自动分级）", "omen", 'Class "Omen"', "预兆",
        "omen_super.mp3", "omen_rare.mp3", "omen_high.mp3", "omen.mp3",
        t3_max_tier=3, catchall_conds=['Class "Omen"'], catchall_max_tier=3,
    )
    emit_tiered_category(
        "深渊骨骸（实时物价自动分级）", "abyss_bone", 'Class "Stackable Currency"', "骨骸",
        "bone_super.mp3", "bone_rare.mp3", "bone_high.mp3", "bone.mp3",
        t3_max_tier=3, catchall_conds=['Class "Stackable Currency"', 'BaseType "Jawbone" "Rib" "Collarbone" "Cranium" "Vertebrae"'], catchall_max_tier=3,
    )

    # =========================================================================
    # SECTION 7: 增幅器（符文 / 灵核与凝视圣典 / 雕像 — 实时物价精确匹配，彻底根治完美符文误屏蔽BUG）
    # =========================================================================
    emit_tiered_category(
        "增幅器·符文（实时物价精确匹配，14种1D+完美符文自动T0）", "rune", 'Class "Augment"', "符文",
        "rune_super.mp3", "rune_rare.mp3", "rune_high.mp3", "rune.mp3",
        t3_max_tier=2, catchall_conds=['Class "Augment"', 'BaseType "Rune"'], catchall_max_tier=2,
    )
    emit_tiered_category(
        "增幅器·灵核/凝视/圣典（实时物价精确匹配）", "soul_core", 'Class "Augment"', "灵核",
        "soulcore_super.mp3", "soulcore_rare.mp3", "soulcore_high.mp3", "soulcore.mp3",
        t3_max_tier=3, catchall_conds=['Class "Augment"', 'BaseType "Soul Core"'], catchall_max_tier=3,
    )
    emit_tiered_category(
        "增幅器·雕像（实时物价精确匹配）", "idol", 'Class "Augment"', "雕像",
        "idol_super.mp3", "idol_rare.mp3", "idol_high.mp3", "idol.mp3",
        t3_max_tier=3, catchall_conds=['Class "Augment"', 'BaseType "Idol"'], catchall_max_tier=3,
    )

    # =========================================================================
    # SECTION 8: 先祖秘藏 / 维金 / 溶剂 / 合金 / 孕育赠礼
    # =========================================================================
    fb.section("先祖秘藏、维金、溶剂与孕育赠礼")
    fb.block("Show", "先祖秘藏日志", ['Class "Expedition Logbook"', 'BaseType == "Expedition Logbook"'], "t2_profit", sound="logbook.mp3")
    fb.block("Show", "完美溶剂(约8.5D)", ['Class "Stackable Currency"', 'BaseType == "Perfect Flux"'], "t0_mega", sound="flux_perfect.mp3")
    fb.block("Show", "秘术溶剂(等级20)", ['Class "Stackable Currency"', 'BaseType == "Thaumaturgic Flux (Level 20)"'], "t1_high", sound="arcane_flux.mp3")
    fb.block("Show" if t <= 2 else "Hide", "秘术溶剂(低级)", ['Class "Stackable Currency"', 'BaseType "Thaumaturgic Flux"'], "t3_currency_dim")
    fb.block("Show", "神秘钥匙", ['Class "Stackable Currency"', 'BaseType == "Cryptic Key"'], "t1_high", sound="mystery_key.mp3")
    fb.block("Show", "破损三耀之火", ['Class "Stackable Currency"', 'BaseType == "Shattered Triskelion"'], "t2_profit", sound="triskelion_broken.mp3")

    ex = cats.get("expedition", {})
    ex_skip = {"Perfect Flux", "Expedition Logbook", "Verisium"}
    ex_high = [x for x in (ex.get("t0_mega", []) + ex.get("t0", []) + ex.get("t1", [])) if x not in ex_skip and not x.startswith("Thaumaturgic Flux")]
    ex_mid = [x for x in ex.get("t2", []) if x not in ex_skip and not x.startswith("Thaumaturgic Flux")]
    ex_low = [x for x in ex.get("t3", []) if x not in ex_skip and not x.startswith("Thaumaturgic Flux")]
    if ex_high:
        fb.block("Show", "高价秘藏/合金/维金(实时>=5C)", ['Class "Stackable Currency"', f"BaseType == {qlist(ex_high)}"], "t1_high", sound="alloy.mp3")
    if ex_mid:
        fb.block("Show", "实用秘藏/合金/溶剂(实时1C-5C)", ['Class "Stackable Currency"', f"BaseType == {qlist(ex_mid)}"], "t2_profit", sound="flux.mp3")
    if ex_low:
        fb.block("Show" if t <= 3 else "Hide", "常规秘藏/合金/星辉矿(实时<1C)", ['Class "Stackable Currency"', f"BaseType == {qlist(ex_low)}"], "t3_currency_dim")

    verisium_stack = {1: 1, 2: 1, 3: 50, 4: 100, 5: 250}[t]
    fb.block("Show", f"维金堆叠(>={verisium_stack})", ['Class "Stackable Currency"', 'BaseType == "Verisium"', f"StackSize >= {verisium_stack}"], "t3_currency_dim")
    fb.block("Hide", "低堆叠维金", ['Class "Stackable Currency"', 'BaseType == "Verisium"'], "t4_gold")
    fb.block(
        "Show" if t <= 4 else "Hide", "高价值孕育赠礼",
        ['Class "Wombgifts"', 'BaseType == "Lavish Wombgift" "Ornate Wombgift" "Banded Wombgift" "Signet Wombgift" "Revelatory Wombgift"'],
        "t2_profit", sound="wombgift.mp3",
    )
    fb.block("Show" if t <= 2 else "Hide", "剩余孕育赠礼", ['Class "Wombgifts"'], "t3_currency_dim")

    # =========================================================================
    # SECTION 9: 技能宝石（核心修复：独立拆出 Lv19 未切割技能/精魂宝石，绝不漏 1–3C！）
    # =========================================================================
    fb.section("血脉宝石、未切割技能/精魂/辅助宝石（Lv19 独立提级高亮）")
    lg = cats.get("lineage_gem", {})
    if lg.get("t0_mega"):
        fb.block("Show", "顶级血脉宝石(实时>=3D)", ['Class "Support Gem"', f"BaseType == {qlist(lg['t0_mega'])}"], "t0_mega", sound="lineage_super.mp3")
    if lg.get("t0"):
        fb.block("Show", "超级血脉宝石(实时1D-3D)", ['Class "Support Gem"', f"BaseType == {qlist(lg['t0'])}"], "t0_divine", sound="lineage_rare.mp3")
    if lg.get("t1"):
        fb.block("Show", "稀有血脉宝石(实时5C-1D)", ['Class "Support Gem"', f"BaseType == {qlist(lg['t1'])}"], "t1_high", sound="lineage_high.mp3")
    if lg.get("t2"):
        fb.block("Show", "实用血脉宝石(实时1C-5C)", ['Class "Support Gem"', f"BaseType == {qlist(lg['t2'])}"], "t2_profit", sound="lineage_gem.mp3")
    if lg.get("t3"):
        fb.block("Show" if t <= 4 else "Hide", "常规血脉宝石(实时<1C)", ['Class "Support Gem"', f"BaseType == {qlist(lg['t3'])}"], "t3_gem", sound="lineage_gem.mp3" if t <= 3 else None)

    # Uncut Skill Gems — Lv20 & Lv19 SEPARATED!
    fb.block("Show", "未切割技能宝石(等级20，约3D)", ['Class "Uncut Skill Gems"', 'BaseType == "Uncut Skill Gem (Level 20)"'], "t0_divine", sound="gem_skill_super.mp3")
    fb.block(
        "Show" if t <= 4 else "Hide", "未切割技能宝石(等级19，约2.5C，速刷必捡！)",
        ['Class "Uncut Skill Gems"', 'BaseType == "Uncut Skill Gem (Level 19)"'],
        "t2_gem19", sound="gem_skill.mp3",
    )
    fb.block("Show" if t <= 2 else "Hide", "未切割技能宝石(等级18及以下)", ['Class "Uncut Skill Gems"', 'BaseType "Uncut Skill Gem"'], "t3_gem", sound="gem_skill.mp3" if t == 1 else None)

    # Uncut Spirit Gems — Lv20, Lv19, Lv8 (13C!) & Lv18
    fb.block("Show", "未切割精魂宝石(等级20，约2.4D)", ['Class "Uncut Spirit Gems"', 'BaseType == "Uncut Spirit Gem (Level 20)"'], "t0_divine", sound="gem_spirit_super.mp3")
    fb.block(
        "Show" if t <= 4 else "Hide", "未切割精魂宝石(等级19/等级8，均2.5C-13C！)",
        ['Class "Uncut Spirit Gems"', 'BaseType == "Uncut Spirit Gem (Level 19)" "Uncut Spirit Gem (Level 8)"'],
        "t2_gem19", sound="gem_spirit.mp3",
    )
    fb.block(
        "Show" if t <= 3 else "Hide", "未切割精魂宝石(等级14-18/等级9)",
        ['Class "Uncut Spirit Gems"', 'BaseType == "Uncut Spirit Gem (Level 18)" "Uncut Spirit Gem (Level 16)" "Uncut Spirit Gem (Level 15)" "Uncut Spirit Gem (Level 14)" "Uncut Spirit Gem (Level 9)"'],
        "t3_gem", sound="gem_spirit.mp3" if t <= 3 else None,
    )
    fb.block("Show" if t <= 2 else "Hide", "未切割精魂宝石(其余低等级)", ['Class "Uncut Spirit Gems"', 'BaseType "Uncut Spirit Gem"'], "t3_gem", sound="gem_spirit.mp3" if t == 1 else None)

    # Uncut Support Gems — Lv5 kept in [1]~[4], Lv4 in [1]~[3], Lv1-3 in [1]~[2]
    fb.block("Show" if t <= 4 else "Hide", "未切割辅助宝石(等级5)", ['Class "Uncut Support Gems"', 'BaseType == "Uncut Support Gem (Level 5)"'], "t3_gem", sound="gem_support.mp3" if t <= 3 else None)
    fb.block("Show" if t <= 3 else "Hide", "未切割辅助宝石(等级4)", ['Class "Uncut Support Gems"', 'BaseType == "Uncut Support Gem (Level 4)"'], "t3_gem")
    fb.block("Show" if t <= 2 else "Hide", "未切割辅助宝石(等级1-3)", ['Class "Uncut Support Gems"', 'BaseType "Uncut Support Gem"'], "t3_gem")

    # Kalguuran & High-Level/Quality Cut Gems
    fb.block("Show" if t <= 4 else "Hide", "卡古兰技能石", [f"BaseType == {qlist(KALGUUR_SKILL_GEMS)}"], "t3_gem", sound="gem_skill.mp3" if t <= 3 else None)
    fb.block("Show" if t <= 4 else "Hide", "卡古兰辅助宝石(修复大小写Fist Of Kalguur)", [f"BaseType == {qlist(KALGUUR_SUPPORT_GEMS)}"], "t3_gem", sound="gem_support.mp3" if t <= 3 else None)
    fb.block("Show", "高品/高等级已切割技能石(20级或15品+)", ['Class "Gems"', "Quality >= 15"], "t2_gem19", sound="gem_skill.mp3")
    fb.block("Show", "20级已切割技能石", ['Class "Gems"', "GemLevel >= 20"], "t2_gem19", sound="gem_skill.mp3")
    fb.block("Show" if t <= 2 else "Hide", "其余已切割技能石", ['Class "Gems"'], "t3_gem")

    # =========================================================================
    # SECTION 10: 引路石（分级+特殊图强化）与先驱石板
    # =========================================================================
    fb.section("引路石（分阶过滤 + 污秽/破碎/迷雾特殊图强化）与先驱石板")
    # Tablets
    fb.block("Show", "传奇先驱石板(高价值)", ["Rarity Unique", 'Class "Tablet"', 'BaseType == "Abyss Tablet" "Irradiated Tablet" "Ritual Tablet"'], "t1_high", sound="tablet_unique.mp3")
    fb.block("Show" if t <= 4 else "Hide", "其余传奇先驱石板", ["Rarity Unique", 'Class "Tablet"'], "t2_profit", sound="tablet_unique.mp3")
    fb.block(
        "Show", "有价词缀魔法碑牌(高价值收益词缀)",
        ['Class "Tablet"', "Corrupted False", "Identified True", "Rarity Magic", f"HasExplicitMod >= 1 {qlist(MODS_TABLET)}"],
        "t2_base82", sound="tablet.mp3",
    )
    fb.block(
        "Show", "主流先驱石板",
        ['Class "Tablet"', 'BaseType == "Ritual Tablet" "Abyss Tablet" "Temple Tablet" "Irradiated Tablet" "Overseer Tablet" "Breach Tablet" "Expedition Tablet" "Delirium Tablet"'],
        "t2_waystone_top", sound="tablet.mp3" if t <= 4 else None,
    )
    fb.block("Hide", "其余低价值石板", ['Class "Tablet"'], "t4_gold")

    # Special Waystones (Scourged / Fractured / Enchanted) -> A大妹子 "又有新地图啦~"
    fb.block("Show", "污秽异界引路石(特殊地图)", ['Class "Waystones"', "Scourged True"], "t2_waystone_special", sound="waystone_special.mp3")
    fb.block("Show", "破碎词缀引路石(特殊地图)", ['Class "Waystones"', "FracturedItem True"], "t2_waystone_special", sound="waystone_special.mp3")
    fb.block(
        "Show", "T15-16迷雾/附魔亢奋引路石",
        ['Class "Waystones"', "AnyEnchantment True", 'BaseType == "Waystone (Tier 15)" "Waystone (Tier 16)"'],
        "t2_waystone_special", sound="waystone_special.mp3",
    )
    if t <= 3:
        fb.block(
            "Show", "T11-14迷雾/附魔引路石",
            ['Class "Waystones"', "AnyEnchantment True", 'BaseType == "Waystone (Tier 11)" "Waystone (Tier 12)" "Waystone (Tier 13)" "Waystone (Tier 14)"'],
            "t2_waystone_top", sound="waystone.mp3",
        )

    # Regular Waystones by Tier
    fb.block("Show", "T16 引路石", ['Class "Waystones"', 'BaseType == "Waystone (Tier 16)"'], "t2_waystone_special", sound="waystone.mp3")
    if t <= 4:
        fb.block("Show", "T15 引路石", ['Class "Waystones"', 'BaseType == "Waystone (Tier 15)"'], "t2_waystone_top", sound="waystone.mp3")
    else:
        # Tier 5: Keep uncorrupted or Rare T15 maps, hide corrupted white/blue junk T15
        fb.block("Show", "T15 引路石(未腐化或稀有)", ['Class "Waystones"', 'BaseType == "Waystone (Tier 15)"', "Corrupted False"], "t2_waystone_top", sound="waystone.mp3")
        fb.block("Show", "T15 引路石(腐化稀有)", ['Class "Waystones"', 'BaseType == "Waystone (Tier 15)"', "Rarity Rare"], "t2_waystone_top", sound="waystone.mp3")
        fb.block("Hide", "T15 引路石(腐化白蓝隐藏)", ['Class "Waystones"', 'BaseType == "Waystone (Tier 15)"'], "t3_waystone_mid")

    fb.block(
        "Show" if t <= 3 else "Hide", "T11-T14 引路石(进阶档低调留图/三合一)",
        ['Class "Waystones"', 'BaseType == "Waystone (Tier 11)" "Waystone (Tier 12)" "Waystone (Tier 13)" "Waystone (Tier 14)"'],
        "t3_waystone_mid",
    )
    fb.block(
        "Show" if t <= 2 else "Hide", "T1-T10 低阶引路石",
        ['Class "Waystones"'],
        "t3_waystone_mid", sound="waystone.mp3" if t == 1 else None,
    )

    # =========================================================================
    # SECTION 11: 升华试炼（默认已过升华 4：进阶/速刷只留卖钱档 80+/83+ 试炼币与 1x2/2x1 遗物）
    # =========================================================================
    fb.section("升华试炼（默认已过升华 4，只留高物等卖钱档）")
    fb.block("Show", "巨灵币(83+顶级卖钱档)", ["ItemLevel >= 83", 'Class "Trial Coins"'], "t1_high", sound="trial_coin.mp3")
    fb.block("Show" if t <= 4 else "Hide", "巨灵币(80-82四层卖钱档)", ["ItemLevel >= 80", 'Class "Trial Coins"'], "t2_profit", sound="trial_coin.mp3" if t <= 3 else None)
    fb.block("Show" if t <= 2 else "Hide", "巨灵币(<80低级过渡)", ['Class "Trial Coins"'], "t3_currency_dim")

    fb.block("Show", "贪婪战书(83+顶级卖钱档)", ["ItemLevel >= 83", 'BaseType "Inscribed Ultimatum"'], "t1_high", sound="ultimatum_inscribed.mp3")
    fb.block("Show" if t <= 4 else "Hide", "贪婪战书(80-82卖钱档)", ["ItemLevel >= 80", 'BaseType "Inscribed Ultimatum"'], "t2_profit", sound="ultimatum_inscribed.mp3" if t <= 3 else None)
    fb.block("Show" if t <= 2 else "Hide", "贪婪战书(<80低级过渡)", ['BaseType "Inscribed Ultimatum"'], "t3_currency_dim")

    fb.block("Show", "圣所迷宫钥匙", ['BaseType == "Bronze Key" "Silver Key" "Gold Key"'], "t2_profit", sound="lab_key.mp3")
    fb.block("Show" if t <= 2 else "Hide", "其余普通传奇遗物(香炉/花瓶已在超级传奇高亮)", ["Rarity Unique", 'Class "Relics"'], "t3_unique", sound="relic_unique.mp3")
    fb.block("Show" if t <= 4 else "Hide", "高实用遗物(1x2)", ["Width = 1", "Height = 2", 'Class "Relics"'], "t3_currency", sound="relic.mp3" if t <= 3 else None)
    fb.block("Show" if t <= 4 else "Hide", "高实用遗物(2x1)", ["Width = 2", "Height = 1", 'Class "Relics"'], "t3_currency", sound="relic.mp3" if t <= 3 else None)
    fb.block("Show" if t <= 2 else "Hide", "其余大格低效遗物", ['Class "Relics"'], "t4_gear_campaign")

    # =========================================================================
    # SECTION 12: 珠宝
    # =========================================================================
    fb.section("珠宝")
    fb.block("Show", "失落珠宝", ['Class "Jewels"', 'BaseType "Time-Lost"'], "t1_high", sound="timelost_jewel.mp3")
    fb.block("Show" if t <= 4 else "Hide", "常规珠宝(蓝玉/红玉/翡翠)", ['Class "Jewels"', 'BaseType == "Sapphire" "Ruby" "Emerald"'], "t3_currency", sound="jewel.mp3" if t <= 3 else None)

    # =========================================================================
    # SECTION 13: 装备与高价值底材（核心痛点优化：仅留 1.0 高价值底材，告别垃圾刷屏！）
    # =========================================================================
    fb.section("装备与高价值底材（精选高价值白底 + 卓越/破溃/双瓦 + 精准鉴黄）")
    hv = cfg["high_value_bases"]
    hv_weapons = hv["weapons"]
    hv_armour = hv["armour_offhand"]
    hv_all = hv_weapons + hv_armour

    # Regular Uniques (catch-all after high-value uniques): Hide from [3] onwards!
    fb.block("Show" if t <= 2 else "Hide", "普通垃圾传奇(进阶起隐藏，高价暗金已在上方捕获)", ["Rarity Unique", f"Class {ALL_GEAR_CLASSES}"], "t3_unique", sound="unique_normal.mp3")

    # Exceptional Quality & Extra-Socket Gear & Double-Corrupted & Fractured
    fb.block("Show", "卓越四孔装备(666~)", ["Sockets >= 4", f"Class {TWO_HAND_BODY_CLASSES}"], "t0_mega", sound="exceptional_4s.mp3")
    fb.block("Show", "卓越三孔装备(单手/头手鞋盾)", ["Sockets >= 3", f"Class {ONE_HAND_ARMOUR_CLASSES}"], "t0_divine", sound="exceptional_3s.mp3")
    fb.block("Show", "卓越三孔装备(未腐化双手/胸甲)", ["Corrupted False", "Sockets >= 3", f"Class {TWO_HAND_BODY_CLASSES}"], "t1_high", sound="exceptional_3s.mp3")
    fb.block("Show" if t <= 4 else "Hide", "卓越两孔装备(未腐化单手/头手鞋盾)", ["Corrupted False", "Sockets >= 2", f"Class {ONE_HAND_ARMOUR_CLASSES}"], "t2_base82", sound="exceptional_2s.mp3")
    fb.block(
        "Show", f"卓越品质装备(未腐化品质>={25 if t == 5 else 21})",
        ["Corrupted False", f"Quality >= {25 if t == 5 else 21}", f"Class {ALL_GEAR_CLASSES}"],
        "t1_high", sound="exceptional_qual.mp3",
    )
    fb.block("Show", "双瓦装备(666~)", ["Corrupted True", "TwiceCorrupted True", "Rarity Normal Magic Rare"], "t1_high", sound="double_corrupt.mp3")
    fb.block("Show", "80+破溃词缀装备", ["FracturedItem True", "ItemLevel >= 80", "Rarity <= Rare"], "t2_base82", sound="top_base_82.mp3" if t <= 4 else None)

    # Chance Bases (Heavy Belt / Utility Belt / Tribal Mask / Stellar Amulet) — Kept in [1]~[4]!
    fb.block(
        "Show" if t <= 4 else "Hide", "机会石核心底材(重革/实用腰带/部落面具/星辰链，嘤嘤嘤~)",
        ["Rarity Normal", "Corrupted False", f"BaseType == {qlist(hv['chance_bases'])}"],
        "t2_base82", sound="chance_base.mp3",
    )

    # Special Jewellery (Breach / Conqueror / Kalandra / Mist) — Always high value
    fb.block("Show", "裂隙与征服者特殊首饰", [f"BaseType == {qlist(hv['special_breach_conqueror_jewellery'])}"], "t1_high", sound="breach_jewellery.mp3")
    fb.block("Show", "镜湖特殊首饰", [f"BaseType == {qlist(hv['special_kalandra_jewellery'])}"], "t1_high", sound="kalandra_jewellery.mp3")
    fb.block("Show", "迷雾特殊项链", [f"BaseType == {qlist(hv['special_mist_amulets'])}"], "t1_high", sound="mist_amulet.mp3")

    # 82+ Top High-Value White Crafting Bases (Curated!) -> A大妹子 "咦，这个底子不错哟~"
    fb.block(
        "Show", "82+高价值武器做装白底(咦这个底子不错哟~)",
        ["Rarity Normal", "Corrupted False", "ItemLevel >= 82", f"BaseType == {qlist(hv_weapons)}"],
        "t2_base82", sound="top_base_82.mp3",
    )
    fb.block(
        "Show", "82+高价值防具/副手做装白底(咦这个底子不错哟~)",
        ["Rarity Normal", "Corrupted False", "ItemLevel >= 82", f"BaseType == {qlist(hv_armour)}"],
        "t2_base82", sound="top_base_82.mp3",
    )
    fb.block(
        "Show", "82+高价值首饰/腰带做装白底",
        ["Rarity Normal", "Corrupted False", "ItemLevel >= 82", f"BaseType == {qlist(hv['jewellery_82_craft'])}"],
        "t2_base82", sound="top_base_82.mp3" if t <= 4 else None,
    )

    # Identified High-T Explicit Mod Gear (Syntax-Fixed!)
    fb.block(
        "Show" if t <= 4 else "Hide", "已鉴定双T1武器(稀有)",
        ["Identified True", "Corrupted False", "Rarity Rare", 'Class "Claws" "Daggers" "One Hand" "Spears" "Flails" "Bows" "Two Hand" "Quarterstaves" "Crossbows" "Traps"', f"HasExplicitMod >= 2 {qlist(MODS_WEAPON)}"],
        "t3_rare_id",
    )
    fb.block(
        "Show" if t <= 3 else "Hide", "已鉴定T1武器(魔法)",
        ["Identified True", "Corrupted False", "Rarity Magic", 'Class "Claws" "Daggers" "One Hand" "Spears" "Flails" "Bows" "Two Hand" "Quarterstaves" "Crossbows" "Traps"', f"HasExplicitMod >= 1 {qlist(MODS_WEAPON)}"],
        "t3_magic_id",
    )
    fb.block(
        "Show" if t <= 4 else "Hide", "已鉴定双T1法杖(稀有)",
        ["Identified True", "Corrupted False", "Rarity Rare", 'Class "Wands" "Staves"', f"HasExplicitMod >= 2 {qlist(MODS_CASTER)}"],
        "t3_rare_id",
    )
    fb.block(
        "Show" if t <= 3 else "Hide", "已鉴定T1法杖(魔法)",
        ["Identified True", "Corrupted False", "Rarity Magic", 'Class "Wands" "Staves"', f"HasExplicitMod >= 1 {qlist(MODS_CASTER)}"],
        "t3_magic_id",
    )
    fb.block(
        "Show" if t <= 4 else "Hide", "已鉴定双T1权杖(稀有)",
        ["Identified True", "Corrupted False", "Rarity Rare", 'Class "Sceptres"', f"HasExplicitMod >= 2 {qlist(MODS_SCEPTRE)}"],
        "t3_rare_id",
    )
    fb.block(
        "Show" if t <= 3 else "Hide", "已鉴定T1权杖(魔法)",
        ["Identified True", "Corrupted False", "Rarity Magic", 'Class "Sceptres"', f"HasExplicitMod >= 1 {qlist(MODS_SCEPTRE)}"],
        "t3_magic_id",
    )
    fb.block(
        "Show" if t <= 4 else "Hide", "已鉴定高价值项链(修复Marchioness引号BUG)",
        ["Identified True", "Corrupted False", "Rarity Magic Rare", 'Class "Amulets"', f"HasExplicitMod >= 1 {qlist(MODS_AMULET)}"],
        "t3_rare_id",
    )
    fb.block(
        "Show" if t <= 4 else "Hide", "已鉴定高价值戒指",
        ["Identified True", "Corrupted False", "Rarity Magic Rare", 'Class "Rings"', 'HasExplicitMod >= 1 "of Jordan"'],
        "t3_rare_id",
    )
    fb.block(
        "Show" if t <= 4 else "Hide", "已鉴定高价值腰带",
        ["Identified True", "Rarity Magic Rare", 'Class "Belts"', 'HasExplicitMod >= 1 "of the Despot" "of the Taskmaster"'],
        "t3_rare_id",
    )

    # Curated High-Value Base Rare/Magic IDing (鉴黄 — strictly trimmed!)
    if t == 1:
        fb.block("Show", "高价值底材过渡(普通)", ["Rarity Normal", "Corrupted False", "ItemLevel >= 50", f"BaseType == {qlist(hv_all)}"], "t4_gear_campaign")
        fb.block("Show", "高价值底材过渡(魔法)", ["Rarity Magic", "Corrupted False", "ItemLevel >= 50", f"BaseType == {qlist(hv_all)}"], "t3_magic_id")
        fb.block("Show", "高价值底材过渡(稀有)", ["Rarity Rare", "Corrupted False", "ItemLevel >= 50", f"BaseType == {qlist(hv_all)}"], "t3_rare_id")
    elif t == 2:
        fb.block("Show", "高价值底材(异界起步80+白底)", ["Rarity Normal", "Corrupted False", "ItemLevel >= 80", f"BaseType == {qlist(hv_all)}"], "t4_gear_campaign")
        fb.block("Show", "高价值底材(异界起步魔法)", ["Rarity Magic", "Corrupted False", "ItemLevel >= 65", "UnidentifiedItemTier >= 2", f"BaseType == {qlist(hv_all)}"], "t3_magic_id")
        fb.block("Show", "高价值底材(异界起步稀有)", ["Rarity Rare", "Corrupted False", "ItemLevel >= 65", "UnidentifiedItemTier >= 1", f"BaseType == {qlist(hv_all)}"], "t3_rare_id")
    elif t == 3:
        # [3] 异界进阶: Only curated high-value bases ilvl>=81 T3+ Rare / T2+ Magic + Global T5 Rare + 80+ high-value jewellery T2+ Rare!
        fb.block("Show", "高价值底材鉴黄(ilvl81+ T3+稀有)", ["Rarity Rare", "Corrupted False", "ItemLevel >= 81", "UnidentifiedItemTier >= 3", f"BaseType == {qlist(hv_all)}"], "t3_rare_id")
        fb.block("Show", "高价值底材鉴蓝(ilvl81+ T2+魔法)", ["Rarity Magic", "Corrupted False", "ItemLevel >= 81", "UnidentifiedItemTier >= 2", f"BaseType == {qlist(hv_all)}"], "t3_magic_id")
        fb.block("Show", "高价值首饰鉴黄(ilvl80+ T2+稀有)", ["Rarity Rare", "Corrupted False", "ItemLevel >= 80", "UnidentifiedItemTier >= 2", f"BaseType == {qlist(hv['jewellery_high_id'])}"], "t3_rare_id")
        fb.block("Show", "全局T5高阶稀有装备", ["Rarity Rare", "UnidentifiedItemTier >= 5", f"Class {ALL_GEAR_CLASSES}"], "t3_rare_id")
    elif t == 4:
        # [4] 高效速刷: Only curated high-value bases ilvl>=82 T4+ Rare / T3+ Magic (no global rare clutter!)
        fb.block("Show", "高价值底材精选鉴黄(ilvl82+ T4+稀有)", ["Rarity Rare", "Corrupted False", "ItemLevel >= 82", "UnidentifiedItemTier >= 4", f"BaseType == {qlist(hv_all)}"], "t3_rare_id")
        fb.block("Show", "高价值底材精选鉴蓝(ilvl82+ T3+魔法)", ["Rarity Magic", "Corrupted False", "ItemLevel >= 82", "UnidentifiedItemTier >= 3", f"BaseType == {qlist(hv_all)}"], "t3_magic_id")
        fb.block("Show", "高价值首饰精选鉴黄(ilvl82+ T3+稀有)", ["Rarity Rare", "Corrupted False", "ItemLevel >= 82", "UnidentifiedItemTier >= 3", f"BaseType == {qlist(hv['jewellery_high_id'])}"], "t3_rare_id")
    # Tier 5: No generic rare/magic IDing at all (only 82+ white craft bases, exceptional, fractured, double corrupt, special jewellery)

    # Campaign / Early Maps Fallback Equipment Rules (HIDDEN in [3][4][5]!)
    if t <= 2:
        fb.block("Show", "开荒/异界起步高价值首饰", ["Rarity Normal Magic Rare", "ItemLevel >= 65" if t == 2 else "ItemLevel >= 1", f"BaseType == {qlist(hv['jewellery_high_id'])}"], "t3_rare_id")
        fb.block("Show", "开荒/异界起步抗性戒指", ["Rarity Normal Magic Rare", 'BaseType == "Ruby Ring" "Sapphire Ring" "Topaz Ring" "Amethyst Ring" "Prismatic Ring"'], "t4_gear_campaign")
        fb.block("Show", f"开荒/异界起步品质拆解装(品质>={5 if t == 1 else 10})", [f"Quality >= {5 if t == 1 else 10}", "Rarity Normal Magic Rare", f"Class {ALL_GEAR_CLASSES}"], "t4_gear_campaign")
        fb.block("Show", "开荒/异界起步常规稀有装备", ["Rarity Rare", f"Class {ALL_GEAR_CLASSES}"], "t3_rare_id")
    if t == 1:
        fb.block("Show", "剧情魔法过渡装(40级前)", ["AreaLevel < 40", "Rarity Magic", f"Class {ALL_GEAR_CLASSES}"], "t3_magic_id")
        fb.block("Show", "剧情普通过渡装(20级前)", ["AreaLevel < 20", "Rarity Normal", f"Class {ALL_GEAR_CLASSES}"], "t4_gear_campaign")

    # Explicit Hide for all remaining junk Normal/Magic/Rare gear
    fb.block("Hide", "屏蔽其余无用稀有装备", ["Rarity Rare", f"Class {ALL_GEAR_CLASSES}"], "t4_gear_campaign")
    fb.block("Hide", "屏蔽其余无用魔法装备", ["Rarity Magic", f"Class {ALL_GEAR_CLASSES}"], "t4_gear_campaign")
    fb.block("Hide", "屏蔽其余无用普通装备", ["Rarity Normal", f"Class {ALL_GEAR_CLASSES}"], "t4_gear_campaign")

    # =========================================================================
    # SECTION 14: 任务道具、金币堆叠与全局安全兜底
    # =========================================================================
    fb.section("任务物品、金币堆叠与全局兜底")
    fb.block("Show", "任务物品与副本专属道具", ['Class "Quest Items" "Instance Local Items"'], "t4_quest", sound="quest_item.mp3")
    fb.block("Show", "灵魂硬币", ['BaseType == "Prospero\'s Coin"'], "t2_profit", sound="soul_coin.mp3")

    gold_min = {1: 100, 2: 300, 3: 500, 4: 1000, 5: 3000}[t]
    fb.block("Show", f"金币堆叠(>={gold_min})", ['Class "Stackable Currency"', 'BaseType == "Gold"', f"StackSize >= {gold_min}"], "t4_gold")
    fb.block("Hide", f"低堆叠金币(<{gold_min})", ['Class "Stackable Currency"', 'BaseType == "Gold"'], "t4_gold")

    fb.block("Show", "其他未知新赛季通货/硬币/碎片兜底", ['Class "Currency" "Stackable Currency"', 'BaseType "Coin" "Shard" "Orb" "Key"'], "t2_profit")
    fb.block("Show", "全局安全兜底(防止遗漏未来新版本未收录物品)", [], "t3_currency_dim", disable_drop_sound=False)

    return fb.render()


def build_all_filters(
    *,
    assets_dir: Path = DEFAULT_ASSETS_DIR,
    price_cache_dir: Path | None = DEFAULT_PRICE_CACHE_DIR,
    out_dir: Path = DEFAULT_OUT_DIR,
    snapshot_only: bool = False,
    update_snapshot: bool = False,
    quiet: bool = False,
) -> dict[str, Any]:
    assets_dir = Path(assets_dir)
    out_dir = Path(out_dir)

    cfg = json.loads((assets_dir / "filter_config.json").read_text(encoding="utf-8"))
    manifest = json.loads((assets_dir / "sound_manifest.json").read_text(encoding="utf-8"))
    price_ctx = load_prices(
        cfg,
        assets_dir=assets_dir,
        price_cache_dir=price_cache_dir,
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

    generated_files: list[dict[str, Any]] = []
    for tier_cfg in cfg["tiers"]:
        content = generate_tier(tier_cfg, cfg, manifest, price_ctx, cats)
        out_path = out_dir / tier_cfg["filename"]
        # UTF-8 WITHOUT BOM, LF line endings for clean pathofexile.com upload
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
            print(f"  [OK] {out_path.name:32s} | {lines_cnt:4d} lines | {size_bytes / 1024:6.1f} KB")

    report = {
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "source": price_ctx["source"],
        "league": price_ctx["league"],
        "fetched_at": price_ctx["fetched_at"],
        "priced_items": len(price_ctx["by_en"]),
        "rates": {
            "divine_exalted": price_ctx["divine_exalted"],
            "chaos_exalted": price_ctx["chaos_exalted"],
            "divine_chaos": round(price_ctx["divine_chaos"], 2),
        },
        "files": generated_files,
        "category_counts": {k: {bk: len(bv) for bk, bv in v.items()} for k, v in cats.items()},
    }
    (out_dir / "last_sync_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate POE2 1.0 Optimized Mixed Item Filters")
    parser.add_argument("--assets-dir", type=Path, default=DEFAULT_ASSETS_DIR)
    parser.add_argument("--price-cache-dir", type=Path, default=DEFAULT_PRICE_CACHE_DIR)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--snapshot-only", action="store_true", help="Use local price_snapshot.json without reading toolbox cache")
    parser.add_argument("--update-snapshot", action="store_true", help="Also refresh assets/filter/price_snapshot.json")
    args = parser.parse_args()

    build_all_filters(
        assets_dir=args.assets_dir,
        price_cache_dir=args.price_cache_dir,
        out_dir=args.out_dir,
        snapshot_only=args.snapshot_only,
        update_snapshot=args.update_snapshot,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

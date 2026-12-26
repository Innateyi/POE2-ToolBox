"""
POE2 每日动态物价过滤器 — 独立 5 档全周期生成器（POE2_1_剧情开荒 ~ POE2_5_终局打宝）。

核心特性：
  1. 脱离 NeverSink 静态模板与 AA 旧框架，完全由每日实时行情快照驱动分档；
  2. 6 阶价值档（S+ / S / A / B / C / D）按神圣石实时比例锚定 + 混沌下限护栏，
     并对「1x1 可堆叠通货材料」与「占格底材/传奇」采用双轨严格度显示/隐藏线；
  3. 全品类动态分档：通货/预兆/精华/情感/催化剂/符文/魂核/雕像/骨骸/神庙/维金/赛季材料/裂片/
     门票/先驱碑牌/血脉宝石/未切割宝石 + 传奇纯度分流（纯高价 vs 抽奖多传奇）+ 自动机会石白底 +
     全服普通白底(80/81/82/83+) + 蓝底降一档联动 + 卓越底材(2S/3S/24Q+/27Q+)；
  4. NeverSink DEFAULT 经典语义底色保底 + S+/S/高价做装底材/卓越/抽奖多传奇高对比强化；
  5. 65 条纯正小结巴 + S 级高燃音乐动态跨档联动（严格约束：仅 S+/S 级可触发长 BGM，
     A/B/C/D/抽奖多传奇绝不播放长 BGM，金币强制静音，全块 DisableDropSound）。
"""
from __future__ import annotations

from datetime import datetime
import json
from pathlib import Path
from typing import Any

from . import config
from . import market_filter_data as mfd

MANAGED_HEADER_MARKER = "# [POE2-ToolBox] 每日动态物价过滤器 (POE2_1..5)"
SFX_FOLDER_NAME = "小结巴音效"
MANIFEST_FILENAME = "ns_xiaojieba_manifest.json"
LEGACY_NS_HEADER_MARKER = "# [POE2-ToolBox] NeverSink + 纯正小结巴高燃音乐自动注入版"
LEGACY_NS_FILTER_FILENAMES: tuple[str, ...] = (
    "NeverSink小结巴_3_STRICT.filter",
    "NeverSink小结巴_4_VERY-STRICT.filter",
    "NeverSink小结巴_5_UBER-STRICT.filter",
    "NeverSink小结巴_6_UBER-PLUS-STRICT.filter",
)

# 物理响度平衡 + 价值档位阶梯音量：(在 -16.0 dB 参考响度下的基准音量, 最小音量, 最大音量)
_REF_MEAN_DB = -16.0
_LOUDNESS_DAMPING_DIV = 28.0
VOLUME_BANDS: dict[str, tuple[int, int, int]] = {
    "S": (240, 110, 300),
    "A": (205, 95, 275),
    "HIGH_MAP": (195, 95, 260),
    "B": (175, 85, 240),
    "C": (155, 75, 220),
    "LOW": (120, 60, 180),
}

# 所有带高燃音乐 BGM 的文件名集合（门禁校验：严禁出现在非 S+/S 规则中）
LONG_BGM_SOUNDS: frozenset[str] = frozenset({
    "卡兰德的魔镜.mp3",
    "神圣石.mp3",
    "辛格拉的发辫.mp3",
    "完美崇高石.mp3",
    "高级崇高石.mp3",
    "奏乐预兆.mp3",
    "巅峰高潮.mp3",
    "恭喜发财.mp3",
    "交响高潮.mp3",
    "强辅技能石.mp3",
    "高级强辅技能石.mp3",
    "圣物厅钥匙.mp3",
    "邀请函.mp3",
})


def load_sfx_manifest(assets_dir: Path = config.ASSETS_FILTER_DIR) -> dict[str, Any]:
    path = Path(assets_dir) / MANIFEST_FILENAME
    if not path.is_file():
        raise FileNotFoundError(f"缺少小结巴音效清单：{path}")
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not isinstance(data.get("entries"), dict):
        raise ValueError(f"小结巴音效清单格式无效：{path}")
    return data


def compute_calibrated_volume(
    sound_filename: str,
    tier_band: str,
    entries: dict[str, Any],
) -> int:
    base_vol, vmin, vmax = VOLUME_BANDS.get(tier_band, VOLUME_BANDS["C"])
    info = entries.get(sound_filename) or {}
    try:
        mean_db = float(info.get("mean_db", _REF_MEAN_DB))
    except (TypeError, ValueError):
        mean_db = _REF_MEAN_DB
    scale = 10.0 ** ((_REF_MEAN_DB - mean_db) / _LOUDNESS_DAMPING_DIV)
    vol = int(round(base_vol * scale))
    return max(vmin, min(vmax, vol))

# PoE2 1.0.1 精确物品大类常量
TWO_HAND_BODY_CLASSES = (
    '"Body Armours" "Bows" "Crossbows" "Quarterstaves" "Staves" '
    '"Talismans" "Traps" "Two Hand Maces" "Two Hand Swords"'
)
ONE_HAND_ARMOUR_CLASSES = (
    '"Boots" "Bucklers" "Crest Shields" "Daggers" "Foci" "Gloves" "Helmets" '
    '"One Hand Maces" "One Hand Swords" "Sceptres" "Spears" "Targes" "Tower Shields" "Wands"'
)
ALL_GEAR_CLASSES = (
    '"Amulets" "Belts" "Body Armours" "Boots" "Bows" "Bucklers" "Crest Shields" '
    '"Crossbows" "Daggers" "Foci" "Gloves" "Helmets" "One Hand Maces" "One Hand Swords" '
    '"Quarterstaves" "Quivers" "Rings" "Sceptres" "Spears" "Staves" "Talismans" '
    '"Targes" "Tower Shields" "Traps" "Two Hand Maces" "Two Hand Swords" "Wands"'
)
WEAPON_MOD_CLASSES = (
    '"Bows" "Crossbows" "Daggers" "One Hand Maces" "One Hand Swords" '
    '"Quarterstaves" "Spears" "Traps" "Two Hand Maces" "Two Hand Swords"'
)
CASTER_MOD_CLASSES = '"Wands" "Staves" "Foci"'
JEWELLERY_CLASSES = '"Amulets" "Rings" "Belts"'

_UNIQUE_JEWEL_BASES: frozenset[str] = frozenset({
    "Diamond", "Emerald", "Ruby", "Sapphire",
    "Time-Lost Diamond", "Time-Lost Emerald", "Time-Lost Ruby", "Time-Lost Sapphire",
    "Timeless Jewel",
})

# 核心通货/碎片单品（用于精确单品语音拆分与堆叠保底）
_CORE_STACKABLE_SOUNDS_S_BGM: dict[str, str] = {
    "Mirror of Kalandra": "卡兰德的魔镜.mp3",
    "Divine Orb": "神圣石.mp3",
    "Hinekora's Lock": "辛格拉的发辫.mp3",
    "Perfect Exalted Orb": "完美崇高石.mp3",
    "Fracturing Orb": "巅峰高潮.mp3",
    "Perfect Chaos Orb": "巅峰高潮.mp3",
    "Perfect Jeweller's Orb": "恭喜发财.mp3",
    "Architect's Orb": "恭喜发财.mp3",
    "Core Destabiliser": "恭喜发财.mp3",
    "Crystallised Corruption": "恭喜发财.mp3",
    "Orb of Extraction": "恭喜发财.mp3",
    "Vaal Cultivation Orb": "恭喜发财.mp3",
    "Perfect Flux": "交响高潮.mp3",
}
_CORE_STACKABLE_SOUNDS_SHORT: dict[str, str] = {
    "Orb of Annulment": "剥离石.mp3",
    "Greater Exalted Orb": "崇高石.mp3",
    "Exalted Orb": "崇高石.mp3",
    "Chaos Orb": "混沌石.mp3",
    "Orb of Alchemy": "点金石.mp3",
    "Regal Orb": "富豪石.mp3",
    "Greater Regal Orb": "富豪石.mp3",
    "Gemcutter's Prism": "宝石匠的棱镜.mp3",
    "Vaal Orb": "瓦尔宝珠.mp3",
    "Orb of Chance": "哥哥好帅.mp3",
    "Chance Shard": "通货碎片.mp3",
    "Cryptic Key": "神秘钥匙.mp3",
    "Greater Jeweller's Orb": "加油.mp3",
}
_FRAGMENT_SOUNDS_S_BGM: dict[str, str] = {
    "An Audience with the King": "邀请函.mp3",
    "Kulemak's Invitation": "邀请函.mp3",
    "Raven's Reflection": "邀请函.mp3",
    "Head of the King": "巅峰高潮.mp3",
    "Breachlord Sac": "巅峰高潮.mp3",
    "Origin Cradle": "巅峰高潮.mp3",
    "Origin Spark": "巅峰高潮.mp3",
    "Origin Core": "巅峰高潮.mp3",
    "Ancient Crisis Fragment": "巅峰高潮.mp3",
    "Faded Crisis Fragment": "巅峰高潮.mp3",
    "Weathered Crisis Fragment": "巅峰高潮.mp3",
}
_FRAGMENT_SOUNDS_SHORT: dict[str, str] = {
    "Simulacrum": "梦魇拟像.mp3",
    "Expedition Logbook": "先祖秘藏日志.mp3",
    "Sacred Bloom": "神圣之花.mp3",
    "Idol of Estazunti": "神圣之花.mp3",
    "Breachstone": "地图碎片.mp3",
    "Call of the Shadows": "地图碎片.mp3",
    "Sevira's First Signet": "地图碎片.mp3",
    "Sevira's Second Signet": "地图碎片.mp3",
    "Sevira's Third Signet": "地图碎片.mp3",
    "Cowardly Fate": "地图碎片.mp3",
    "Deadly Fate": "地图碎片.mp3",
    "Victorious Fate": "地图碎片.mp3",
    "The Triskelion Reforged": "地图碎片.mp3",
    "Shattered Triskelion": "地图碎片.mp3",
}
_PINNACLE_FRAGMENTS: frozenset[str] = frozenset(
    set(_FRAGMENT_SOUNDS_S_BGM) | set(_FRAGMENT_SOUNDS_SHORT)
)
_SPLINTER_NAMES: frozenset[str] = frozenset({
    "Breach Splinter",
    "Simulacrum Splinter",
})
_SEASON_CURRENCY_NAMES: frozenset[str] = frozenset({
    "Mark of Silas", "Raw Bloodstone", "Sanguar Resin", "Sanguar Oil", "Sanguar Thread",
    "Scarlet Hide", "Incurable Hide", "Undying Hide",
    "Crimson Iron", "Sanguine Iron", "Sovereign Iron",
    "Vermilion Gold", "Auric Gold", "Eternal Gold",
    "Bloodvial of Eldra", "Bloodvial of Rithva", "Bloodvial of Sevira", "Bloodvial of Komaki",
})
_TEMPLE_CURRENCY_NAMES: frozenset[str] = frozenset({
    "Vaal Cultivation Orb", "Core Destabiliser", "Vaal Catalysing Infuser",
    "Vaal Armourer's Infuser", "Vaal Blacksmith's Infuser", "Vaal Arcanist's Infuser",
    "Ancient Infuser", "Architect's Orb", "Orb of Extraction", "Crystallised Corruption",
})
_SUPPLY_SHARD_LOW: frozenset[str] = frozenset({
    "Scroll of Wisdom", "Transmutation Shard", "Regal Shard", "Artificer's Shard",
})
_UNPRICED_STACKABLE_EXEMPT: frozenset[str] = frozenset({
    "Gold",
    "Bronze Key",
    "Silver Key",
    "Gold Key",
})
_RELIC_SMALL_BASES: tuple[str, ...] = ("Incense Relic", "Seal Relic", "Urn Relic", "Vase Relic")
_RELIC_LONG_BASES: tuple[str, ...] = ("Amphora Relic",)
_RELIC_ALL_BASES: tuple[str, ...] = (
    "Amphora Relic", "Coffer Relic", "Incense Relic", "Seal Relic",
    "Tapestry Relic", "Urn Relic", "Vase Relic",
)


def _qlist(items: list[str]) -> str:
    seen: set[str] = set()
    out: list[str] = []
    for x in items:
        s = str(x or "").strip()
        if s and s not in seen:
            seen.add(s)
            out.append(s)
    return " ".join(f'"{x}"' for x in out)


def _vol_band_for_tier(value_tier: str) -> str:
    if value_tier in ("S+", "S"):
        return "S"
    if value_tier == "A":
        return "A"
    if value_tier == "B":
        return "B"
    if value_tier == "C":
        return "C"
    return "LOW"


def _apply_override_tier(name: str, default_tier: str, overrides: dict[str, Any]) -> str:
    blacklist = set(overrides.get("blacklist") or ())
    if name in blacklist:
        return "HIDE"
    force_map = overrides.get("force_tier") or {}
    if isinstance(force_map, dict) and name in force_map:
        val = str(force_map[name]).strip().upper()
        if val in ("S+", "S", "A", "B", "C", "D", "E", "HIDE"):
            return val
    return default_tier


# =============================================================================
# 1. 规则块渲染器（纯正小结巴响度校准 + 长 BGM 铁律门禁）
# =============================================================================
class MarketFilterBuilder:
    def __init__(
        self,
        tier_id: int,
        cfg: dict[str, Any],
        manifest: dict[str, Any],
    ) -> None:
        self.tier_id = int(tier_id)
        self.cfg = cfg
        self.palette: dict[str, dict[str, Any]] = cfg["palette"]
        self.sfx_entries: dict[str, Any] = manifest.get("entries") or {}
        self.sfx_folder: str = str(cfg.get("sfx_folder") or SFX_FOLDER_NAME)
        self.lines: list[str] = []
        self.used_sounds: set[str] = set()
        self.block_count = 0

    def comment(self, text: str) -> None:
        self.lines.append(text)

    def section(self, code: str, title: str) -> None:
        self.lines.append("")
        self.lines.append("#===============================================================================================================")
        self.lines.append(f"# [[{code}]] {title}")
        self.lines.append("#===============================================================================================================")
        self.lines.append("")

    def hide(self, title: str, conds: list[str]) -> None:
        self.block_count += 1
        st = self.palette["hide_clean"]
        self.lines.append(f"Hide # {title}")
        for c in conds:
            self.lines.append(f"    {c}")
        if st.get("text"):
            self.lines.append(f"    SetTextColor {st['text']}")
        if st.get("border"):
            self.lines.append(f"    SetBorderColor {st['border']}")
        self.lines.append(f"    SetBackgroundColor {st['bg']}")
        self.lines.append(f"    SetFontSize {int(st['size'])}")
        self.lines.append("    DisableDropSound")
        self.lines.append("")

    def show(
        self,
        title: str,
        conds: list[str],
        style_key: str,
        *,
        value_tag: str = "",
        sound: str | None = None,
        vol_band: str = "C",
        override_size: int | None = None,
        override_icon: str | None = ...,
        override_beam: str | None = ...,
    ) -> None:
        self.block_count += 1
        st = self.palette[style_key]

        # 防呆门禁：严禁非 S+/S 档位触发长 BGM 音乐！
        if sound and sound in LONG_BGM_SOUNDS and vol_band != "S":
            sound = "财源滚滚.mp3" if vol_band == "A" else "通货.mp3"

        hdr = f"Show # [{value_tag}] {title}" if value_tag else f"Show # {title}"
        self.lines.append(hdr)
        for c in conds:
            self.lines.append(f"    {c}")

        if st.get("text"):
            self.lines.append(f"    SetTextColor {st['text']}")
        if st.get("border"):
            self.lines.append(f"    SetBorderColor {st['border']}")
        if st.get("bg"):
            self.lines.append(f"    SetBackgroundColor {st['bg']}")

        fsize = override_size if override_size is not None else int(st["size"])
        fsize = max(18, min(45, int(fsize)))
        self.lines.append(f"    SetFontSize {fsize}")

        if sound:
            if sound not in self.sfx_entries:
                raise KeyError(f"音频文件不存在于小结巴清单：{sound}")
            vol = compute_calibrated_volume(sound, vol_band, self.sfx_entries)
            self.used_sounds.add(sound)
            self.lines.append(f'    CustomAlertSoundOptional "{self.sfx_folder}/{sound}" {vol}')

        self.lines.append("    DisableDropSound")

        icon = st.get("icon") if override_icon is ... else override_icon
        beam = st.get("beam") if override_beam is ... else override_beam
        if beam:
            self.lines.append(f"    PlayEffect {beam}")
        if icon:
            self.lines.append(f"    MinimapIcon {icon}")
        self.lines.append("")

    def render(self) -> str:
        return "\n".join(self.lines).rstrip("\n") + "\n"


# =============================================================================
# 2. 行情归类与分档规划（所有 5 档共享同一份当日行情判定结果）
# =============================================================================
def _classify_currency_category(en: str, mp: str, cat_hint: str) -> str:
    if en == "Vaal Siphoner":
        return "incubator"
    if en in _SPLINTER_NAMES:
        return "splinter"
    if en in _PINNACLE_FRAGMENTS:
        return "fragment"
    if "VaultKey" in mp or "Reliquary Key" in en:
        return "vault_key"
    if "ReservationGemUncut" in mp or "SkillGemUncut" in mp or "SupportGemUncut" in mp or en.startswith("Uncut "):
        return "uncut_gem"
    if "ConquerorsReforge" in mp or en in _SEASON_CURRENCY_NAMES:
        return "season_currency"
    if "Omen" in mp or en.startswith("Omen of ") or en.endswith("'s Saga") or en == "Uhtred's Omen":
        return "lineage_gem" if en == "Uhtred's Omen" else "omen"
    if "Essence" in mp or "Essence of " in en:
        return "essence"
    if "Emotion" in mp or ("Liquid " in en and "Verisium" not in en):
        return "emotion"
    if "JewelleryQuality" in mp or "Catalyst" in en:
        return "temple" if en == "Vaal Catalysing Infuser" else "catalyst"
    if "AbyssalBench" in mp or any(k in en for k in ("Collarbone", "Jawbone", "Rib", "Cranium")):
        return "abyss_bone"
    if "Incursion" in mp or en in _TEMPLE_CURRENCY_NAMES or "Orb of Sacrifice" in en:
        return "temple"
    if "SupportGem" in mp or en == "Olroth's Conviction" or cat_hint.lower() == "lineagesupportgems":
        return "lineage_gem"
    # Alloy/Verisium/Flux/Expedition MUST precede Rune check so Runefather's Alloy stays Stackable Currency!
    if (
        "Verisium" in mp or "Verisium" in en or "Expedition" in mp or "ArcaneFlux" in mp
        or "Flux" in en or "Alloy" in en or "Starlit Ore" in en
        or en in {
            "Medved's Crest of the Circle", "Vorana's Crest of the Scythe",
            "Uhtred's Crest of the Chalice", "Olroth's Crest of the Sun",
        }
    ):
        return "expedition"
    if "SoulCores/Idol" in mp or "SoulCores/Talisman" in mp or "Idol" in en or en.startswith("Carved "):
        return "idol"
    if "SoulCores/SoulCore" in mp or "Gaze" in mp or "ThesisOfSouls" in mp or "Soul Core" in en or en.endswith("'s Thesis"):
        return "soul_core"
    if (
        "SoulCores/Rune" in mp or "Rune" in en or en.startswith("Emergent ")
        or en in {"Aldur's Legacy", "Raven-Touched Shard", "Serle's Triumph", "Astrid's Judgement"}
    ):
        return "rune"
    return "currency"


def _sound_for_item_in_category(cat: str, en: str, vtier: str) -> str:
    is_s = vtier in ("S+", "S")
    if cat == "currency":
        if is_s and en in _CORE_STACKABLE_SOUNDS_S_BGM:
            return _CORE_STACKABLE_SOUNDS_S_BGM[en]
        if en in _CORE_STACKABLE_SOUNDS_SHORT:
            return _CORE_STACKABLE_SOUNDS_SHORT[en]
        return {"S+": "恭喜发财.mp3", "S": "恭喜发财.mp3", "A": "财源滚滚.mp3", "B": "加油.mp3"}.get(vtier, "通货.mp3")
    if cat == "omen":
        if is_s:
            return "奏乐预兆.mp3"
        return "嘤嘤嘤.mp3" if vtier == "A" else "预兆.mp3"
    if cat == "essence":
        if is_s:
            return "交响高潮.mp3"
        return "嘤嘤嘤.mp3" if vtier == "A" else "精华.mp3"
    if cat == "emotion":
        if is_s:
            return "交响高潮.mp3"
        return {"A": "嘤嘤嘤.mp3", "B": "加油.mp3"}.get(vtier, "通货.mp3")
    if cat == "catalyst":
        if is_s:
            return "交响高潮.mp3"
        return {"A": "超级催化剂.mp3", "B": "高级催化剂.mp3"}.get(vtier, "催化剂.mp3")
    if cat in ("rune", "idol"):
        if is_s:
            return "交响高潮.mp3"
        return {"A": "嘤嘤嘤.mp3", "B": "高级神器.mp3"}.get(vtier, "神器.mp3")
    if cat == "soul_core":
        if is_s:
            return "交响高潮.mp3"
        return "嘤嘤嘤.mp3" if vtier == "A" else "能量核心.mp3"
    if cat in ("abyss_bone", "expedition"):
        if is_s:
            return "交响高潮.mp3"
        return {"A": "财源滚滚.mp3", "B": "加油.mp3"}.get(vtier, "通货.mp3")
    if cat in ("temple", "season_currency", "incubator"):
        if is_s:
            return "恭喜发财.mp3"
        return {"A": "财源滚滚.mp3", "B": "加油.mp3"}.get(vtier, "通货.mp3")
    if cat == "lineage_gem":
        if is_s:
            return "强辅技能石.mp3"
        return {"A": "特品技能石.mp3", "B": "特殊技能石.mp3"}.get(vtier, "技能宝石.mp3")
    if cat == "vault_key":
        return "圣物厅钥匙.mp3" if is_s else "神秘钥匙.mp3"
    if cat == "fragment":
        if is_s and en in _FRAGMENT_SOUNDS_S_BGM:
            return _FRAGMENT_SOUNDS_S_BGM[en]
        if en in _FRAGMENT_SOUNDS_SHORT:
            return _FRAGMENT_SOUNDS_SHORT[en]
        return "巅峰高潮.mp3" if is_s else "地图碎片.mp3"
    if cat == "tablet":
        return "交响高潮.mp3" if is_s else "先驱石板.mp3"
    return "通货.mp3"


def _sound_for_unique_base(bt: str, vtier: str, *, is_multi: bool = False) -> str:
    if not is_multi and vtier in ("S+", "S"):
        return "恭喜发财.mp3"
    if bt in _UNIQUE_JEWEL_BASES or "Jewel" in bt:
        return "传奇珠宝.mp3"
    if "Flask" in bt or "Charm" in bt:
        return "药不能停.mp3"
    if "Ring" in bt or "Signet" in bt:
        return "传奇戒指.mp3"
    if "Relic" in bt:
        return "传奇碎片.mp3"
    if "Tablet" in bt:
        return "传说.mp3"
    if is_multi or vtier in ("A", "B"):
        return "传说.mp3"
    return "传奇装备.mp3"


def _compact_ilvl_base_rules(
    entries: list[dict[str, Any]],
    cutoffs_ex: dict[str, float],
    cfg: dict[str, Any],
    overrides: dict[str, Any],
    *,
    is_exceptional: bool = False,
) -> tuple[list[dict[str, Any]], dict[str, str]]:
    """
    把每个底材在 80 / 81 / 82 / 83+ 多个物等段的定价去重压缩为最少无冗余规则：
      - 若 82 与 83+ 同属 S 档，只输出 `ItemLevel >= 82`（自动覆盖 82 和 83+）；
      - 仅当更高物等比低物等高出至少 1 个价值档位时，才单独在上层输出高物等规则！
      - 低挂单刷单保护：S+/S 档要求 `listings >= high_tier_min_listings` 或 `total_listings >= 20`，否则封顶至 A 档。
    """
    guard = cfg.get("base_pricing_guardrails") or {}
    hi_min_lc = int(guard.get("high_tier_min_listings", 5))
    hi_tot_floor = int(guard.get("high_tier_total_listings_floor", 20))
    jewel_cls = set(guard.get("jewellery_classes") or ("rings", "amulets"))
    two_hand_body = set(guard.get("two_hand_body_classes") or ())

    # 按维度 key 分组：普通底材 key=(bt, cls)；卓越底材 key=(bt, cls, kind, sockets, min_quality)
    grouped: dict[tuple[Any, ...], list[dict[str, Any]]] = {}
    for e in entries:
        bt = str(e.get("base_type") or "").strip()
        if not bt:
            continue
        cls_name = str(e.get("cls") or "").strip().lower()
        px = float(e.get("price_exalted") or 0.0)
        lc = int(e.get("listings") or 0)
        tot = int(e.get("total_listings") or 0)
        vtier = mfd.classify_price_tier(px, cutoffs_ex)
        if vtier in ("S+", "S") and lc < hi_min_lc:
            vtier = "A"
        vtier = _apply_override_tier(bt, vtier, overrides)
        if vtier in ("E", "HIDE"):
            continue

        if is_exceptional:
            gkey = (bt, cls_name, e.get("kind"), int(e.get("sockets") or 0), int(e.get("min_quality") or 0))
        else:
            gkey = (bt, cls_name)
        grouped.setdefault(gkey, []).append({
            **e,
            "tier": vtier,
            "is_jewellery": cls_name in jewel_cls,
            "is_2h_body": cls_name in two_hand_body,
        })

    compacted: list[dict[str, Any]] = []
    ledger: dict[str, str] = {}

    for gkey, rows in grouped.items():
        # 按 min_ilvl 从低到高扫描，只保留每次价值档位严格上升（或最低档首条）的断点
        rows_asc = sorted(rows, key=lambda x: (int(x["min_ilvl"]), -mfd.TIER_RANK.get(x["tier"], 0)))
        best_tier_so_far = -1
        best_overall_tier = "E"
        for r in rows_asc:
            rk = mfd.TIER_RANK.get(r["tier"], 0)
            if rk > mfd.TIER_RANK.get(best_overall_tier, 0):
                best_overall_tier = r["tier"]
            if rk > best_tier_so_far:
                compacted.append(r)
                best_tier_so_far = rk

        bt = gkey[0]
        if is_exceptional:
            kind, socks, mq = gkey[2], gkey[3], gkey[4]
            tag = f"{bt}[{socks}S]" if kind == "sockets" else f"{bt}[{mq}Q+]"
            ledger[f"exceptional:{tag}"] = best_overall_tier
        else:
            ledger[f"base:{bt}"] = best_overall_tier

    # 用户显式白名单底材补充
    if not is_exceptional:
        for wb in (overrides.get("whitelist_bases") or ()):
            if isinstance(wb, str) and wb.strip():
                bt_w, ilvl_w, tier_w = wb.strip(), 82, "A"
            elif isinstance(wb, dict) and wb.get("base_type"):
                bt_w = str(wb["base_type"]).strip()
                ilvl_w = int(wb.get("min_ilvl", 82))
                tier_w = str(wb.get("tier", "A")).strip().upper()
            else:
                continue
            compacted.append({
                "base_type": bt_w,
                "cls": "whitelist",
                "min_ilvl": ilvl_w,
                "tier": tier_w if tier_w in mfd.TIER_RANK else "A",
                "price_exalted": 0.0,
                "listings": 99,
                "is_jewellery": ("Ring" in bt_w or "Amulet" in bt_w),
                "is_2h_body": False,
            })
            ledger[f"base:{bt_w}"] = tier_w

    return compacted, ledger


def build_market_plan(
    snapshot: dict[str, Any],
    cfg: dict[str, Any],
    valid_en: set[str],
) -> dict[str, Any]:
    """根据当日行情快照一次性计算出所有品类的分档方案与变动账本。"""
    div_ex = float(snapshot.get("divine_exalted") or 250.0)
    chaos_ex = float(snapshot.get("chaos_exalted") or 12.0)
    cutoffs = mfd.compute_tier_cutoffs_exalted(div_ex, chaos_ex, cfg)
    overrides = cfg.get("overrides") or {}
    ledger: dict[str, str] = {}

    # 1. 通货与可堆叠材料
    stackable_by_cat: dict[str, dict[str, list[str]]] = {}
    stackable_prices: dict[str, float] = {}
    for en, info in sorted((snapshot.get("currencies") or {}).items()):
        if en in _UNPRICED_STACKABLE_EXEMPT:
            continue
        if valid_en and en not in valid_en:
            continue
        mp = str(info.get("metadata_path") or "")
        cat_hint = str(info.get("category") or "")
        cat = _classify_currency_category(en, mp, cat_hint)
        if cat == "uncut_gem":
            continue
        pex = float(info.get("price_exalted") or 0.0)
        stackable_prices[en] = pex
        vtier = mfd.classify_price_tier(pex, cutoffs)
        vtier = _apply_override_tier(en, vtier, overrides)
        ledger[f"currency:{en}"] = vtier
        stackable_by_cat.setdefault(cat, {t: [] for t in ("S+", "S", "A", "B", "C", "D", "E", "HIDE")})[vtier].append(en)

    # 先驱碑牌（普通）
    tablet_tiers: dict[str, list[str]] = {t: [] for t in ("S+", "S", "A", "B", "C", "D", "E", "HIDE")}
    for en, info in sorted((snapshot.get("tablets") or {}).items()):
        if valid_en and en not in valid_en:
            continue
        pex = float(info.get("price_exalted") or 0.0)
        vtier = _apply_override_tier(en, mfd.classify_price_tier(pex, cutoffs), overrides)
        ledger[f"tablet:{en}"] = vtier
        tablet_tiers[vtier].append(en)

    # 2. 全传奇（纯度分流 + 自动机会石反推）
    ucls = mfd.classify_unique_bases(snapshot.get("uniques") or [], cutoffs, cfg)
    # 对用户 overrides 施加到传奇 BaseType
    for bt, sinfo in ucls["base_summary"].items():
        ledger[f"unique:{bt}"] = sinfo["bucket"]

    # 3. 普通白底（80/81/82/83+ 去重压缩）+ 卓越底材（2S/3S/24Q+/27Q+ 去重压缩）
    normal_rules, norm_ledger = _compact_ilvl_base_rules(
        snapshot.get("normal_bases") or [], cutoffs, cfg, overrides, is_exceptional=False
    )
    exceptional_rules, exc_ledger = _compact_ilvl_base_rules(
        snapshot.get("exceptional_bases") or [], cutoffs, cfg, overrides, is_exceptional=True
    )
    ledger.update(norm_ledger)
    ledger.update(exc_ledger)

    # 4. 热门高价底材池（供 3~5 档未鉴定 T4/T5 黄装与 T3+ 蓝装联动）
    hot_bases_set: set[str] = set()
    for r in normal_rules:
        if mfd.tier_at_least(r["tier"], "C"):
            hot_bases_set.add(r["base_type"])
    for r in exceptional_rules:
        if mfd.tier_at_least(r["tier"], "A"):
            hot_bases_set.add(r["base_type"])
    if len(hot_bases_set) < 20:
        for fb in ((cfg.get("exotic_special_bases") or {}).get("fallback_hot_endgame_bases") or ()):
            if not valid_en or fb in valid_en:
                hot_bases_set.add(fb)
    # 剔除用户黑名单
    blacklist = set(overrides.get("blacklist") or ())
    hot_bases_set -= blacklist

    # 5. 特殊非装备（试炼币 / 高价咒符）
    special_trial_high: list[str] = []
    special_charm_high: list[str] = []
    for bt, info in (snapshot.get("special_non_equip") or {}).items():
        if valid_en and bt not in valid_en:
            continue
        vtier = mfd.classify_price_tier(float(info.get("price_exalted") or 0.0), cutoffs)
        if info.get("cls") == "trial-coins" and mfd.tier_at_least(vtier, "A"):
            special_trial_high.append(bt)
        elif info.get("cls") == "charms" and mfd.tier_at_least(vtier, "A"):
            special_charm_high.append(bt)

    return {
        "cutoffs_ex": cutoffs,
        "stackable_by_cat": stackable_by_cat,
        "stackable_prices": stackable_prices,
        "tablet_tiers": tablet_tiers,
        "uniques": ucls,
        "normal_rules": normal_rules,
        "exceptional_rules": exceptional_rules,
        "hot_endgame_bases": sorted(hot_bases_set),
        "special_trial_high": sorted(set(special_trial_high)),
        "special_charm_high": sorted(set(special_charm_high)),
        "ledger": ledger,
    }


# =============================================================================
# 3. 单档过滤器渲染（严格按 PoE2 优先级从上至下输出 14 大区块）
# =============================================================================
def _style_for_stackable(cat: str, vtier: str) -> str:
    if vtier == "S+":
        return "apex_s_plus"
    if vtier == "S":
        return "apex_s"
    if cat in ("fragment", "vault_key", "tablet"):
        return {"A": "fragments_a", "B": "fragments_b", "C": "fragments_c"}.get(vtier, "fragments_d")
    if cat in ("omen", "season_currency", "temple", "abyss_bone", "expedition", "incubator"):
        return {"A": "xeno_a", "B": "xeno_b", "C": "xeno_c"}.get(vtier, "xeno_d")
    if cat == "lineage_gem":
        return {"A": "gem_high", "B": "gem_mid"}.get(vtier, "gem_low")
    return {"A": "currency_a", "B": "currency_b", "C": "currency_c", "D": "currency_d"}.get(vtier, "currency_e")


def _emit_grouped_by_sound(
    fb: MarketFilterBuilder,
    cat: str,
    vtier: str,
    items: list[str],
    *,
    extra_conds: list[str],
    title_prefix: str,
    style_key: str,
    silent: bool = False,
) -> None:
    if not items:
        return
    if silent:
        fb.show(
            f"{title_prefix} ({vtier})",
            extra_conds + [f"BaseType == {_qlist(items)}"],
            style_key,
            value_tag=vtier,
            sound=None,
            vol_band=_vol_band_for_tier(vtier),
        )
        return
    groups: dict[str, list[str]] = {}
    for en in items:
        snd = _sound_for_item_in_category(cat, en, vtier)
        groups.setdefault(snd, []).append(en)
    for snd, grp in groups.items():
        fb.show(
            f"{title_prefix} ({vtier}) [{Path(snd).stem}]",
            extra_conds + [f"BaseType == {_qlist(grp)}"],
            style_key,
            value_tag=vtier,
            sound=snd,
            vol_band=_vol_band_for_tier(vtier),
        )


def render_single_tier(
    tier_cfg: dict[str, Any],
    snapshot: dict[str, Any],
    plan: dict[str, Any],
    cfg: dict[str, Any],
    manifest: dict[str, Any],
) -> tuple[str, dict[str, Any]]:
    t = int(tier_cfg["id"])
    floors = (cfg.get("strictness_floors") or {}).get(str(t)) or {}
    stack_floor = str(floors.get("stackable", "C"))
    unique_floor = str(floors.get("unique", "C"))
    base_bulky_floor = str(floors.get("base_bulky", "B"))
    base_jewel_floor = str(floors.get("base_jewellery", "B"))
    magic_min_tier = str(floors.get("magic_min_tier", "A"))
    excep_floor = str(floors.get("exceptional", "B"))
    gold_min = int(floors.get("gold_min_stack", 500))
    ws_min = int(floors.get("waystone_min_tier", 11))
    keep_t15_plain = bool(floors.get("keep_t15_plain", True))

    fb = MarketFilterBuilder(t, cfg, manifest)
    cutoffs = plan["cutoffs_ex"]
    div_ex = float(snapshot.get("divine_exalted") or 250.0)
    chaos_ex = float(snapshot.get("chaos_exalted") or 12.0)
    div_c = float(snapshot.get("divine_chaos") or (div_ex / max(chaos_ex, 0.1)))

    # ---- 文件头 ----
    fb.comment("#===============================================================================================================")
    fb.comment(MANAGED_HEADER_MARKER)
    fb.comment(f"# 严格度: {tier_cfg['title']} ({tier_cfg['filename']})")
    fb.comment(f"# 赛季: {snapshot.get('league')} | 汇率: 1D = {div_c:.1f}C = {div_ex:.1f}E | 1C = {chaos_ex:.2f}E")
    fb.comment(
        f"# 价值线(E): S+>={cutoffs['S+']:.0f}E | S>={cutoffs['S']:.0f}E | A>={cutoffs['A']:.0f}E | "
        f"B>={cutoffs['B']:.0f}E | C>={cutoffs['C']:.1f}E | D>={cutoffs['D']:.1f}E"
    )
    fb.comment(
        f"# 行情源: 通货/传奇={snapshot.get('sources', {}).get('currency_uniques')} | "
        f"市集底材={snapshot.get('sources', {}).get('bases')} | 语音={SFX_FOLDER_NAME}/ (65条纯正小结巴+S级高燃)"
    )
    fb.comment(f"# 生成时间: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    fb.comment("#===============================================================================================================")

    # =========================================================================
    # [[0100]] 绝对防漏安全网（任务物品 / AlwaysShow / 鱼竿）
    # =========================================================================
    fb.section("0100", "绝对防漏安全网（AlwaysShow / 任务 / 鱼竿）")
    fb.show("官方必显保护 AlwaysShow", ["AlwaysShow True"], "quest_safe", value_tag="SAFE", sound="任务道具.mp3", vol_band="A")
    fb.show("任务与副本物品", ['Class == "Instance Local Items" "Quest Items"'], "quest_safe", value_tag="SAFE", sound="任务道具.mp3", vol_band="C")
    fb.show("秘境/迷宫钥匙", ['BaseType == "Bronze Key" "Silver Key" "Gold Key"'], "quest_safe", value_tag="SAFE", sound="神秘钥匙.mp3", vol_band="B")
    fb.show("刺客硬币", ['Class == "Coin"'], "currency_b", value_tag="B", sound="银币.mp3", vol_band="B")
    fb.show("彩蛋鱼竿", ['Class == "Fishing Rods"'], "apex_s_plus", value_tag="S+", sound="传说.mp3", vol_band="S")

    # =========================================================================
    # [[0200]] 核心通货与堆叠保底（1x1 动态分档）
    # =========================================================================
    fb.section("0200", "核心通货与动态分档（S+ ~ D + 高堆叠保底）")
    curr_buckets = plan["stackable_by_cat"].get("currency") or {}
    # 无论当前波动，魔镜与神圣石永远稳守 S+/S
    for vt in ("S+", "S", "A", "B", "C", "D", "E"):
        items = [x for x in (curr_buckets.get(vt) or []) if x not in _SUPPLY_SHARD_LOW]
        if not items:
            continue
        if mfd.tier_at_least(vt, stack_floor):
            silent = vt == "E" or (t >= 3 and vt == "D")
            _emit_grouped_by_sound(
                fb, "currency", vt, items,
                extra_conds=['Class == "Stackable Currency"'],
                title_prefix="动态通货",
                style_key=_style_for_stackable("currency", vt),
                silent=silent,
            )
        else:
            # 堆叠抬升保底：若堆叠总价达到当前严格度门槛，依然显示！
            floor_ex = float(cutoffs.get(stack_floor, cutoffs["C"]))
            by_stack: dict[int, list[str]] = {}
            for en in items:
                unit_ex = float(plan["stackable_prices"].get(en, 0.0))
                if unit_ex <= 0:
                    continue
                need = int((floor_ex + unit_ex - 1e-6) // unit_ex)
                if 2 <= need <= 20:
                    bucket_sz = 3 if need <= 3 else (5 if need <= 5 else (10 if need <= 10 else 20))
                    by_stack.setdefault(bucket_sz, []).append(en)
            for sz, grp in sorted(by_stack.items()):
                _emit_grouped_by_sound(
                    fb, "currency", stack_floor, grp,
                    extra_conds=[f"StackSize >= {sz}", 'Class == "Stackable Currency"'],
                    title_prefix=f"堆叠通货(>={sz})",
                    style_key=_style_for_stackable("currency", stack_floor),
                    silent=False,
                )
            fb.hide(f"隐藏低价通货 ({vt})", ['Class == "Stackable Currency"', f"BaseType == {_qlist(items)}"])

    # 显式黑名单通货
    if curr_buckets.get("HIDE"):
        fb.hide("自定义黑名单通货", ['Class == "Stackable Currency"', f"BaseType == {_qlist(curr_buckets['HIDE'])}"])

    # 知识卷轴与低阶通货碎片
    if t == 1:
        fb.show("开荒知识卷轴", ['Class == "Stackable Currency"', 'BaseType == "Scroll of Wisdom"'], "currency_e", value_tag="E", sound=None, vol_band="LOW")
        fb.show("开荒基础通货碎片", ['Class == "Stackable Currency"', 'BaseType == "Transmutation Shard" "Regal Shard" "Artificer\'s Shard"'], "currency_e", value_tag="E", sound=None, vol_band="LOW")
    else:
        fb.hide("隐藏知识卷轴与低阶碎片", ['Class == "Stackable Currency"', 'BaseType == "Scroll of Wisdom" "Transmutation Shard" "Regal Shard" "Artificer\'s Shard"'])

    # 瓦尔虹吸者（Incubators 大类，单独匹配绝不归入 Stackable Currency）
    inc_buckets = plan["stackable_by_cat"].get("incubator") or {}
    for vt in ("S+", "S", "A", "B", "C", "D", "E"):
        items = inc_buckets.get(vt) or []
        if not items:
            continue
        if mfd.tier_at_least(vt, stack_floor):
            _emit_grouped_by_sound(
                fb, "incubator", vt, items,
                extra_conds=['Class == "Incubators"'],
                title_prefix="瓦尔培养皿",
                style_key=_style_for_stackable("incubator", vt),
            )
        else:
            fb.hide(f"隐藏低价培养皿 ({vt})", ['Class == "Incubators"', f"BaseType == {_qlist(items)}"])

    # =========================================================================
    # [[0300]] 赛季与做装材料（预兆 / 精华 / 情感 / 催化剂 / 镶嵌物 / 骨骸 / 神庙 / 维金 / 赛季 / 裂片）
    # =========================================================================
    fb.section("0300", "动态做装与赛季材料（预兆/精华/情感/催化剂/符文/魂核/雕像/骨骸/神庙/维金/裂片）")
    material_specs: tuple[tuple[str, str, list[str]], ...] = (
        ("omen", "预兆", ['Class == "Omen"']),
        ("essence", "精华", ['Class == "Stackable Currency"']),
        ("emotion", "液化情感", ['Class == "Stackable Currency"']),
        ("catalyst", "裂隙催化剂", ['Class == "Stackable Currency"']),
        ("rune", "符文", ['Class == "Augment"']),
        ("soul_core", "灵核", ['Class == "Augment"']),
        ("idol", "雕像", ['Class == "Augment"']),
        ("abyss_bone", "深渊骨骸", ['Class == "Stackable Currency"']),
        ("temple", "瓦尔神庙宝珠", ['Class == "Stackable Currency"']),
        ("expedition", "维金与远征合金", ['Class == "Stackable Currency"']),
        ("season_currency", "征服者赛季材料", ['Class == "Stackable Currency"']),
    )
    for cat_key, cn_label, cls_cond in material_specs:
        buckets = plan["stackable_by_cat"].get(cat_key) or {}
        for vt in ("S+", "S", "A", "B", "C", "D", "E"):
            items = buckets.get(vt) or []
            if not items:
                continue
            if mfd.tier_at_least(vt, stack_floor):
                silent = vt == "E" or (t >= 3 and vt == "D")
                _emit_grouped_by_sound(
                    fb, cat_key, vt, items,
                    extra_conds=cls_cond,
                    title_prefix=cn_label,
                    style_key=_style_for_stackable(cat_key, vt),
                    silent=silent,
                )
            else:
                fb.hide(f"隐藏低价{cn_label} ({vt})", cls_cond + [f"BaseType == {_qlist(items)}"])
        if buckets.get("HIDE"):
            fb.hide(f"自定义黑名单{cn_label}", cls_cond + [f"BaseType == {_qlist(buckets['HIDE'])}"])

    # 裂隙 / 梦魇拟像裂片（按堆叠梯度高亮与严格度收紧）
    splinter_min_stack = {1: 1, 2: 1, 3: 1, 4: 2, 5: 5}[t]
    for sp_name, sp_snd in (("Simulacrum Splinter", "拟像裂片.mp3"), ("Breach Splinter", "裂隙碎片.mp3")):
        fb.show(f"大堆叠{sp_name} (>=20)", ["StackSize >= 20", f'BaseType == "{sp_name}"'], "splinter_high", value_tag="A", sound=sp_snd, vol_band="A")
        fb.show(f"中堆叠{sp_name} (>=5)", ["StackSize >= 5", f'BaseType == "{sp_name}"'], "splinter_mid", value_tag="B", sound=sp_snd, vol_band="B")
        if splinter_min_stack <= 2:
            fb.show(f"常规{sp_name} (>={splinter_min_stack})", [f"StackSize >= {splinter_min_stack}", f'BaseType == "{sp_name}"'], "splinter_low", value_tag="C", sound=sp_snd, vol_band="LOW")
        fb.hide(f"隐藏过小{sp_name}", [f'BaseType == "{sp_name}"'])

    # =========================================================================
    # [[0400]] 门票碎片、圣物厅钥匙、先驱碑牌、日志与试炼币
    # =========================================================================
    fb.section("0400", "巅峰门票、圣物厅钥匙、先驱碑牌、日志与试炼币")
    for cat_key, cn_label, cls_cond in (
        ("vault_key", "圣物厅钥匙", ['Class == "Vault Keys"']),
        ("fragment", "巅峰门票与碎片", []),
    ):
        buckets = plan["stackable_by_cat"].get(cat_key) or {}
        for vt in ("S+", "S", "A", "B", "C", "D", "E"):
            items = buckets.get(vt) or []
            if not items:
                continue
            # 巅峰门票与圣物厅钥匙在全档均放宽保护（仅 E 档且 5 档才藏）
            if mfd.tier_at_least(vt, stack_floor) or vt in ("S+", "S", "A", "B", "C"):
                _emit_grouped_by_sound(
                    fb, cat_key, vt, items,
                    extra_conds=cls_cond,
                    title_prefix=cn_label,
                    style_key=_style_for_stackable(cat_key, vt),
                )
            else:
                fb.hide(f"隐藏低价{cn_label} ({vt})", cls_cond + [f"BaseType == {_qlist(items)}"])

    # 圣物厅钥匙、巅峰钥匙与先祖秘藏日志通用保护
    fb.show("圣物厅钥匙通用保护", ['Class == "Vault Keys"'], "fragments_a", value_tag="A", sound="神秘钥匙.mp3", vol_band="A")
    fb.show("巅峰钥匙通用保护", ['Class == "Pinnacle Keys"'], "fragments_a", value_tag="A", sound="地图碎片.mp3", vol_band="A")
    fb.show("先祖秘藏日志", ['Class == "Expedition Logbook"'], "fragments_b", value_tag="B", sound="先祖秘藏日志.mp3", vol_band="B")

    # 先驱碑牌（按当日 poe.ninja 实时价分档，传奇碑牌交由 [[0700]] 传奇区处理！）
    for vt in ("S+", "S", "A", "B", "C", "D", "E"):
        items = plan["tablet_tiers"].get(vt) or []
        if not items:
            continue
        if mfd.tier_at_least(vt, stack_floor) or (t <= 3 and vt in ("C", "D")):
            _emit_grouped_by_sound(
                fb, "tablet", vt, items,
                extra_conds=["Rarity <= Rare"],
                title_prefix="先驱碑牌",
                style_key=_style_for_stackable("tablet", vt),
                silent=(vt in ("D", "E") and t >= 3),
            )
        else:
            fb.hide(f"隐藏低价先驱碑牌 ({vt})", ["Rarity <= Rare", f"BaseType == {_qlist(items)}"])

    # 高价特殊试炼币（如 poe2way 实时检测到的 Test of Time Barya 等）
    if plan["special_trial_high"]:
        fb.show(
            "高价特殊试炼币 (动态市价)",
            [f"BaseType == {_qlist(plan['special_trial_high'])}"],
            "apex_s",
            value_tag="S",
            sound="巅峰高潮.mp3",
            vol_band="S",
        )
    # 常规试炼币（巨灵币 / 贪婪战书）按严格度收紧物等
    trial_ilvl = {1: 1, 2: 65, 3: 75, 4: 80, 5: 82}[t]
    fb.show(f"高阶巨灵币 (ilvl>={trial_ilvl})", [f"ItemLevel >= {trial_ilvl}", 'BaseType == "Djinn Barya"'], "fragments_b", value_tag="B", sound="巨灵币.mp3", vol_band="B")
    fb.show(f"高阶贪婪战书 (ilvl>={trial_ilvl})", [f"ItemLevel >= {trial_ilvl}", 'BaseType == "Inscribed Ultimatum"'], "fragments_b", value_tag="B", sound="贪婪战书.mp3", vol_band="B")
    if t >= 2:
        fb.hide("隐藏低物等试炼币", ['BaseType == "Djinn Barya" "Inscribed Ultimatum"'])

    # =========================================================================
    # [[0500]] 血脉宝石与未切割技能/精魂/辅助宝石
    # =========================================================================
    fb.section("0500", "血脉辅助宝石与未切割技能/精魂/辅助宝石")
    lg_buckets = plan["stackable_by_cat"].get("lineage_gem") or {}
    for vt in ("S+", "S", "A", "B", "C", "D", "E"):
        items = lg_buckets.get(vt) or []
        if not items:
            continue
        if mfd.tier_at_least(vt, stack_floor):
            _emit_grouped_by_sound(
                fb, "lineage_gem", vt, items,
                extra_conds=['Class == "Skill Gems" "Support Gems"'],
                title_prefix="血脉辅助宝石",
                style_key=_style_for_stackable("lineage_gem", vt),
            )
        else:
            fb.hide(f"隐藏低价血脉宝石 ({vt})", ['Class == "Skill Gems" "Support Gems"', f"BaseType == {_qlist(items)}"])

    # 未切割 Lv20 永远顶级高亮 + S 级强辅高燃音
    fb.show("未切割 20 级精魂/技能宝石", ["GemLevel >= 20", 'BaseType == "Uncut Spirit Gem" "Uncut Skill Gem"'], "apex_s_plus", value_tag="S+", sound="强辅技能石.mp3", vol_band="S")
    if t <= 4:
        fb.show("未切割 19 级精魂宝石", ["GemLevel >= 19", 'BaseType == "Uncut Spirit Gem"'], "gem_high", value_tag="A", sound="特品技能石.mp3", vol_band="A")
        fb.show("未切割 19 级技能宝石", ["GemLevel >= 19", 'BaseType == "Uncut Skill Gem"'], "gem_mid", value_tag="B", sound="技能宝石.mp3", vol_band="B")
    if t <= 3:
        fb.show("未切割精魂宝石", ['BaseType == "Uncut Spirit Gem"'], "gem_mid", value_tag="C", sound="特品技能石.mp3", vol_band="C")
        fb.show("未切割高级辅助宝石", ["GemLevel >= 3", 'BaseType == "Uncut Support Gem"'], "gem_mid", value_tag="C", sound="特殊技能石.mp3", vol_band="C")
        fb.show("未切割 18+ 技能宝石", ["GemLevel >= 18", 'BaseType == "Uncut Skill Gem"'], "gem_low", value_tag="C", sound="技能宝石.mp3", vol_band="LOW")
    if t <= 2:
        fb.show("拓荒未切割辅助/技能宝石", ['BaseType == "Uncut Support Gem" "Uncut Skill Gem"'], "gem_low", value_tag="D", sound="技能宝石.mp3", vol_band="LOW")
    else:
        fb.hide("隐藏低级未切割宝石", ['BaseType == "Uncut Skill Gem" "Uncut Spirit Gem" "Uncut Support Gem"'])

    # 卡尔古尔专属技能/辅助宝石与双瓦品质宝石保护
    kg = cfg.get("kalguur_gems") or {}
    if kg.get("skill") or kg.get("support"):
        all_kg = list(kg.get("skill") or []) + list(kg.get("support") or [])
        fb.show("卡尔古尔专属宝石", ['Class == "Skill Gems" "Support Gems"', f"BaseType == {_qlist(all_kg)}"], "gem_high", value_tag="A", sound="特品技能石.mp3", vol_band="A")
    fb.show("高品/多孔成品技能宝石", ["Quality >= 20", 'Class == "Skill Gems" "Support Gems"'], "gem_high", value_tag="A", sound="特品技能石.mp3", vol_band="A")

    # =========================================================================
    # [[0600]] 引路石 (Waystones) 逐级收紧
    # =========================================================================
    fb.section("0600", "引路石 (Waystones) 逐级收紧")
    fb.show("T16 顶级引路石", ["WaystoneTier >= 16", 'Class == "Waystones"'], "waystone_top", value_tag="HIGH_MAP", sound="超级地图.mp3", vol_band="HIGH_MAP")
    fb.show("T14-15 腐化 7-8 词满词引路石", ["Corrupted True", "WaystoneTier >= 14", 'Class == "Waystones"', 'HasExplicitMod >=7 "a" "o" "e" "u" "i" "y"'], "waystone_top", value_tag="HIGH_MAP", sound="超级地图.mp3", vol_band="HIGH_MAP")
    fb.show("T14-15 附魔引路石", ["AnyEnchantment True", "WaystoneTier >= 14", 'Class == "Waystones"'], "waystone_top", value_tag="HIGH_MAP", sound="超级地图.mp3", vol_band="HIGH_MAP")
    if keep_t15_plain:
        fb.show("T15 常规引路石", ["WaystoneTier == 15", 'Class == "Waystones"'], "waystone_high", value_tag="HIGH_MAP", sound="高级地图.mp3", vol_band="HIGH_MAP")
    if ws_min <= 14:
        fb.show("T14 引路石", ["WaystoneTier == 14", 'Class == "Waystones"'], "waystone_mid", value_tag="B", sound="特殊地图.mp3", vol_band="B")
    if ws_min <= 11:
        fb.show("T11-13 引路石", ["WaystoneTier >= 11", "WaystoneTier <= 13", 'Class == "Waystones"'], "waystone_mid", value_tag="C", sound="地图.mp3", vol_band="C")
    if ws_min <= 1:
        fb.show("T1-10 拓荒引路石", ["WaystoneTier >= 1", 'Class == "Waystones"'], "waystone_low", value_tag="D", sound="地图.mp3", vol_band="LOW")
    else:
        fb.hide("隐藏低阶引路石", ['Class == "Waystones"'])

    # =========================================================================
    # [[0700]] 传奇装备（特例绝对保护 + 纯度分流动态定价）
    # =========================================================================
    fb.section("0700", "传奇装备（特例保护 + 纯高价 / 抽奖多传奇纯度分流）")
    # 7.1 特例绝对保护（在任何隐藏规则之前）
    fb.show("卡兰德之触 (镜像传奇戒指)", ["Mirrored True", "Rarity Unique", 'BaseType == "Ring"'], "unique_s_plus", value_tag="S+", sound="恭喜发财.mp3", vol_band="S")
    fb.show("双瓦传奇", ["TwiceCorrupted True", "Rarity Unique"], "unique_exceptional", value_tag="A", sound="传说.mp3", vol_band="A")
    fb.show("瓦尔异化词缀传奇 (HasVaalUniqueMod)", ["HasVaalUniqueMod True", "Rarity Unique"], "unique_exceptional", value_tag="A", sound="传说.mp3", vol_band="A")
    fb.show("带孔丝克玛传奇戒指", ["Sockets > 0", "Rarity Unique", 'BaseType == "Ring"'], "unique_a", value_tag="A", sound="传奇戒指.mp3", vol_band="A")
    fb.show("超多孔双手/胸甲传奇 (>=3孔)", ["Sockets >= 3", "Rarity Unique", f"Class == {TWO_HAND_BODY_CLASSES}"], "unique_exceptional", value_tag="A", sound="传说.mp3", vol_band="A")
    fb.show("超多孔单手/防具传奇 (>=2孔)", ["Sockets >= 2", "Rarity Unique", f"Class == {ONE_HAND_ARMOUR_CLASSES}"], "unique_exceptional", value_tag="A", sound="传说.mp3", vol_band="A")
    fb.show("超品质传奇 (Quality>=21)", ["Quality >= 21", "Rarity Unique"], "unique_exceptional", value_tag="A", sound="传说.mp3", vol_band="A")

    # 7.2 纯高价传奇 S+ / S（直接上顶级光柱 + 恭喜发财 BGM）
    ucls = plan["uniques"]
    for vt, st_key in (("S+", "unique_s_plus"), ("S", "unique_s")):
        bases = ucls["pure_tiers"].get(vt) or []
        if bases:
            fb.show(
                f"纯高价传奇 ({vt})",
                ["Rarity Unique", f"BaseType == {_qlist(bases)}"],
                st_key,
                value_tag=vt,
                sound="恭喜发财.mp3",
                vol_band="S",
            )

    # 7.3 抽奖多传奇 High（全 5 档必显！绝不漏猎首/天星，但绝不误报神圣 BGM！）
    if ucls["multi_special_high"]:
        groups_m: dict[str, list[str]] = {}
        for bt in ucls["multi_special_high"]:
            snd = _sound_for_unique_base(bt, "A", is_multi=True)
            groups_m.setdefault(snd, []).append(bt)
        for snd, grp in groups_m.items():
            fb.show(
                f"抽奖多传奇·必显(含S+/S大货) [{Path(snd).stem}]",
                ["Rarity Unique", f"BaseType == {_qlist(grp)}"],
                "unique_multi_high",
                value_tag="MULTI_S",
                sound=snd,
                vol_band="A",
            )

    # 7.4 纯高价传奇 A
    if ucls["pure_tiers"].get("A"):
        groups_a: dict[str, list[str]] = {}
        for bt in ucls["pure_tiers"]["A"]:
            snd = _sound_for_unique_base(bt, "A", is_multi=False)
            groups_a.setdefault(snd, []).append(bt)
        for snd, grp in groups_a.items():
            fb.show(
                f"纯高价传奇 (A) [{Path(snd).stem}]",
                ["Rarity Unique", f"BaseType == {_qlist(grp)}"],
                "unique_a",
                value_tag="A",
                sound=snd,
                vol_band="A",
            )

    # 7.5 抽奖多传奇 Mid（含 A 级传奇，1~4 档保留）
    if ucls["multi_special_mid"]:
        if t <= 4:
            groups_mm: dict[str, list[str]] = {}
            for bt in ucls["multi_special_mid"]:
                snd = _sound_for_unique_base(bt, "B", is_multi=True)
                groups_mm.setdefault(snd, []).append(bt)
            for snd, grp in groups_mm.items():
                fb.show(
                    f"抽奖多传奇·中阶(含A级) [{Path(snd).stem}]",
                    ["Rarity Unique", f"BaseType == {_qlist(grp)}"],
                    "unique_multi_mid",
                    value_tag="MULTI_A",
                    sound=snd,
                    vol_band="B",
                )
        else:
            fb.hide("终局隐藏中阶抽奖多传奇", ["Rarity Unique", f"BaseType == {_qlist(ucls['multi_special_mid'])}"])

    # 7.6 其余动态传奇 B / C / D / E
    for vt, st_key in (("B", "unique_b"), ("C", "unique_c"), ("D", "unique_d"), ("E", "unique_d")):
        bases = ucls["pure_tiers"].get(vt) or []
        if not bases:
            continue
        if mfd.tier_at_least(vt, unique_floor):
            groups_u: dict[str, list[str]] = {}
            for bt in bases:
                snd = _sound_for_unique_base(bt, vt, is_multi=False)
                groups_u.setdefault(snd, []).append(bt)
            for snd, grp in groups_u.items():
                fb.show(
                    f"动态传奇 ({vt}) [{Path(snd).stem}]",
                    ["Rarity Unique", f"BaseType == {_qlist(grp)}"],
                    st_key,
                    value_tag=vt,
                    sound=None if (vt in ("D", "E") and t >= 2) else snd,
                    vol_band=_vol_band_for_tier(vt),
                )
        else:
            fb.hide(f"隐藏低价传奇 ({vt})", ["Rarity Unique", f"BaseType == {_qlist(bases)}"])

    # 7.7 附魔腐化传奇保护 + 未知热修新传奇 RestEx 兜底
    if t <= 4:
        fb.show("腐化带附魔传奇", ["AnyEnchantment True", "Corrupted True", "Rarity Unique"], "unique_c", value_tag="C", sound="传奇装备.mp3", vol_band="C")
    fb.show("未知热修新传奇兜底 (RestEx)", ["Rarity Unique"], "unknown_restex", value_tag="RESTEX", sound="请更新过滤器.mp3", vol_band="A")

    # =========================================================================
    # [[0800]] 卓越底材（动态市集分档：2S/3S/4S 多孔 + 24Q+/27Q+ 超品质）
    # =========================================================================
    fb.section("0800", "卓越底材（动态市集分档：多孔 / 超品质 + 极品保底）")
    # 8.1 绝对顶级保底：4孔双手/胸甲 & 未腐化3孔单手/防具
    fb.show("极品四孔双手/胸甲", ["Sockets >= 4", f"Class == {TWO_HAND_BODY_CLASSES}"], "excep_s_plus", value_tag="S+", sound="巅峰高潮.mp3", vol_band="S")
    fb.show("极品三孔单手/头手鞋盾", ["Sockets >= 3", f"Class == {ONE_HAND_ARMOUR_CLASSES}"], "excep_s", value_tag="S", sound="交响高潮.mp3", vol_band="S")

    # 8.2 动态市集卓越底材（按 价值档位 S+->C + 维度(sockets/quality) + 物等从高到低 聚合输出）
    excep_grouped: dict[tuple[str, str, int, int], list[str]] = {}
    for er in plan["exceptional_rules"]:
        vt = er["tier"]
        if not mfd.tier_at_least(vt, excep_floor):
            continue
        kind = str(er["kind"])
        metric = int(er["sockets"]) if kind == "sockets" else int(er["min_quality"])
        ilvl = int(er["min_ilvl"])
        excep_grouped.setdefault((vt, kind, metric, ilvl), []).append(er["base_type"])

    for vt in ("S+", "S", "A", "B", "C"):
        st_key = {"S+": "excep_s_plus", "S": "excep_s", "A": "excep_a", "B": "excep_b", "C": "excep_c"}[vt]
        snd = {"S+": "巅峰高潮.mp3", "S": "交响高潮.mp3", "A": "精品装备.mp3", "B": "特殊装备.mp3", "C": None}[vt]
        matching_keys = [k for k in excep_grouped if k[0] == vt]
        # 优先更高孔/更高品质/更高物等
        matching_keys.sort(key=lambda k: (0 if k[1] == "sockets" else 1, -k[2], -k[3]))
        for _vt, kind, metric, ilvl in matching_keys:
            bases = sorted(set(excep_grouped[(_vt, kind, metric, ilvl)]))
            conds = ["Corrupted False", "Rarity Normal Magic Rare"]
            if kind == "sockets":
                conds.append(f"Sockets >= {metric}")
                tag_lbl = f"{metric}孔"
            else:
                conds.append(f"Quality >= {metric}")
                tag_lbl = f"{metric}Q+"
            if ilvl > 1:
                conds.append(f"ItemLevel >= {ilvl}")
            conds.append(f"BaseType == {_qlist(bases)}")
            fb.show(
                f"市集卓越底材({tag_lbl} ilvl>={ilvl})",
                conds,
                st_key,
                value_tag=vt,
                sound=snd,
                vol_band=_vol_band_for_tier(vt),
            )

    # 8.3 通用卓越防漏安全兜底（确保未被 poe2way 统计到的冷门极品 3S/2S/25Q+ 不被误藏）
    if t <= 4:
        fb.show("通用卓越三孔(未腐化双手/胸甲保底)", ["Corrupted False", "Sockets >= 3", "Rarity Normal Magic Rare", f"Class == {TWO_HAND_BODY_CLASSES}"], "excep_b", value_tag="B", sound="精品装备.mp3", vol_band="B")
        fb.show("通用卓越超品质(Quality>=25保底)", ["Corrupted False", "Quality >= 25", "Rarity Normal Magic Rare", f"Class == {ALL_GEAR_CLASSES}"], "excep_b", value_tag="B", sound="精品装备.mp3", vol_band="B")
    else:
        fb.show("终局卓越超品质(Quality>=27热门底材保底)", ["Corrupted False", "Quality >= 27", "Rarity Normal Magic Rare", f"BaseType == {_qlist(plan['hot_endgame_bases'])}"], "excep_a", value_tag="A", sound="精品装备.mp3", vol_band="A")
    if t <= 3:
        fb.show("常规卓越两孔(未腐化单手/防具保底)", ["Corrupted False", "Sockets >= 2", "Rarity Normal Magic Rare", f"Class == {ONE_HAND_ARMOUR_CLASSES}"], "excep_c", value_tag="C", sound="特殊装备.mp3", vol_band="C")
        fb.show("常规卓越品质(Quality>=21保底)", ["Corrupted False", "Quality >= 21", "Rarity Normal Magic Rare", f"Class == {ALL_GEAR_CLASSES}"], "excep_c", value_tag="C", sound="特殊装备.mp3", vol_band="C")

    # =========================================================================
    # [[0900]] 破溃、双瓦与异域特殊首饰底材
    # =========================================================================
    fb.section("0900", "破溃、双瓦与异域特殊首饰底材")
    fb.show("双瓦装备", ["Corrupted True", "TwiceCorrupted True", "Rarity Normal Magic Rare"], "exotic_special", value_tag="A", sound="破碎装备.mp3", vol_band="A")
    frac_ilvl = 82 if t == 5 else 80
    fb.show(f"高物等破溃装备 (ilvl>={frac_ilvl})", ["FracturedItem True", f"ItemLevel >= {frac_ilvl}", "Rarity <= Rare"], "exotic_fractured", value_tag="A", sound="特殊装备.mp3", vol_band="A")

    exotic = cfg.get("exotic_special_bases") or {}
    mist_bases = exotic.get("mist_amulets") or []
    kal_bases = exotic.get("kalandra_jewellery") or []
    breach_bases = exotic.get("breach_conqueror_jewellery") or []
    if mist_bases:
        fb.show("迷雾专属异域项链", ["Rarity <= Rare", f"BaseType == {_qlist(mist_bases)}"], "exotic_special", value_tag="A", sound="精品装备.mp3", vol_band="A")
    if kal_bases:
        fb.show("卡兰德异域首饰", ["Rarity <= Rare", f"BaseType == {_qlist(kal_bases)}"], "exotic_special", value_tag="A", sound="精品装备.mp3", vol_band="A")
    if breach_bases:
        fb.show("82+ 裂隙与征服者异域首饰", ["ItemLevel >= 82", "Rarity <= Rare", f"BaseType == {_qlist(breach_bases)}"], "exotic_special", value_tag="A", sound="精品装备.mp3", vol_band="A")
        if t <= 3:
            fb.show("常规裂隙与征服者异域首饰", ["Rarity <= Rare", f"BaseType == {_qlist(breach_bases)}"], "ut_mid", value_tag="B", sound="特殊装备.mp3", vol_band="B")

    # =========================================================================
    # [[1000]] 顶级 S+/S 市集做装白底 + 动态机会石白底 + 其余做装白/蓝底
    # =========================================================================
    fb.section("1000", "顶级 S+/S 市集白底 + 动态机会石白底 + 市集做装白/蓝底材（80/81/82/83+）")
    normal_grouped: dict[tuple[str, int], list[str]] = {}
    magic_grouped: dict[tuple[str, int], list[str]] = {}

    for nr in plan["normal_rules"]:
        vt = nr["tier"]
        ilvl = int(nr["min_ilvl"])
        req_floor = base_jewel_floor if nr.get("is_jewellery") else base_bulky_floor
        if mfd.tier_at_least(vt, req_floor):
            normal_grouped.setdefault((vt, ilvl), []).append(nr["base_type"])
        # 蓝底按同底同物等白底降 1 档联动，并受当前严格度 magic_min_tier 约束
        if mfd.tier_at_least(vt, magic_min_tier):
            m_tier = mfd.downgrade_tier(vt, 1)
            magic_grouped.setdefault((m_tier, ilvl), []).append(nr["base_type"])

    # 10.1 顶级 S+/S 级市集白底优先于机会石（避免 1D+ 的高物等白底被机会石规则降级）
    for vt in ("S+", "S"):
        st_key = {"S+": "craft_s_plus", "S": "craft_s"}[vt]
        ilvls = sorted((il for (t_k, il) in normal_grouped if t_k == vt), reverse=True)
        for il in ilvls:
            bases = sorted(set(normal_grouped[(vt, il)]))
            fb.show(
                f"市集高价白底 ({vt} · ilvl>={il})",
                ["Mirrored False", "Corrupted False", f"ItemLevel >= {il}", "Rarity Normal", f"BaseType == {_qlist(bases)}"],
                st_key,
                value_tag=vt,
                sound="交响高潮.mp3",
                vol_band="S",
            )

    # 10.2 动态机会石白底（由当日高价传奇自动反推，覆盖全物等！）
    if ucls["chance_s_plus"]:
        fb.show(
            "顶级机会石白底 (对应S+传奇)",
            ["Mirrored False", "Corrupted False", "Rarity Normal", f"BaseType == {_qlist(ucls['chance_s_plus'])}"],
            "chance_s_plus",
            value_tag="CHANCE_S+",
            sound="哥哥好帅.mp3",
            vol_band="A",
        )
    if ucls["chance_s"] and t <= 4:
        fb.show(
            "高阶机会石白底 (对应S级传奇)",
            ["Mirrored False", "Corrupted False", "Rarity Normal", f"BaseType == {_qlist(ucls['chance_s'])}"],
            "chance_s",
            value_tag="CHANCE_S",
            sound="哥哥好帅.mp3",
            vol_band="B",
        )

    # 10.3 A ~ D 级市集白底
    for vt in ("A", "B", "C", "D"):
        st_key = {"A": "craft_a", "B": "craft_b", "C": "craft_c", "D": "craft_d"}[vt]
        snd = {"A": "精品装备.mp3", "B": "特殊装备.mp3", "C": None, "D": None}[vt]
        ilvls = sorted((il for (t_k, il) in normal_grouped if t_k == vt), reverse=True)
        for il in ilvls:
            bases = sorted(set(normal_grouped[(vt, il)]))
            fb.show(
                f"市集高价白底 ({vt} · ilvl>={il})",
                ["Mirrored False", "Corrupted False", f"ItemLevel >= {il}", "Rarity Normal", f"BaseType == {_qlist(bases)}"],
                st_key,
                value_tag=vt,
                sound=snd,
                vol_band=_vol_band_for_tier(vt),
            )

    # 10.4 蓝底降一档联动
    for mt in ("S", "A", "B", "C"):
        st_key = {"S": "craft_magic_s", "A": "craft_magic_a", "B": "craft_magic_b", "C": "craft_magic_c"}[mt]
        snd = {"S": "精品装备.mp3", "A": "特殊装备.mp3", "B": None, "C": None}[mt]
        ilvls = sorted((il for (t_k, il) in magic_grouped if t_k == mt), reverse=True)
        for il in ilvls:
            bases = sorted(set(magic_grouped[(mt, il)]))
            # 注意：蓝底永不触发长 BGM，最高用 A 档响度
            vb = "A" if mt == "S" else ("B" if mt == "A" else "C")
            fb.show(
                f"市集联动蓝底 (源自高价白底降1档 · ilvl>={il})",
                ["Mirrored False", "Corrupted False", f"ItemLevel >= {il}", "Rarity Magic", f"BaseType == {_qlist(bases)}"],
                st_key,
                value_tag=f"MAGIC_{mt}",
                sound=snd,
                vol_band=vb,
            )

    # =========================================================================
    # [[1200]] 未鉴定高阶装、核心顶级重组词缀、珠宝/遗物/药剂/咒符
    # =========================================================================
    fb.section("1200", "未鉴定高阶装(联动热门底材池)、顶级词缀、珠宝、遗物与药剂咒符")
    hot_bases = plan["hot_endgame_bases"]
    if hot_bases:
        fb.show("热门底材 T5 未鉴定黄装", ["UnidentifiedItemTier >= 5", "Rarity Rare", "AreaLevel >= 65", f"BaseType == {_qlist(hot_bases)}"], "ut_high", value_tag="UT5", sound="精品装备.mp3", vol_band="B")
        if t <= 4:
            fb.show("热门底材 T4 未鉴定黄装", ["UnidentifiedItemTier >= 4", "Rarity Rare", "AreaLevel >= 65", f"BaseType == {_qlist(hot_bases)}"], "ut_mid", value_tag="UT4", sound="特殊装备.mp3", vol_band="C")
            fb.show("热门底材 T4+ 未鉴定蓝装", ["UnidentifiedItemTier >= 4", "Rarity Magic", "AreaLevel >= 65", f"BaseType == {_qlist(hot_bases)}"], "craft_magic_b", value_tag="UT4M", sound=None, vol_band="C")
        if t <= 3:
            fb.show("热门底材 T3 未鉴定黄/蓝装", ["UnidentifiedItemTier >= 3", "Rarity Magic Rare", "AreaLevel >= 65", f"BaseType == {_qlist(hot_bases)}"], "ut_mid", value_tag="UT3", sound=None, vol_band="LOW")

    # 核心顶级重组词缀（石板全 5 档保留，装备词缀 1~4 档保留）
    rmods = cfg.get("recombinator_mods") or {}
    if rmods.get("tablet"):
        fb.show("顶级词缀先驱石板", ["Identified True", 'Class "Tablet"', f"HasExplicitMod {_qlist(rmods['tablet'])}"], "mod_recomb", value_tag="MOD", sound="先驱石板.mp3", vol_band="A")
    if t <= 4:
        if rmods.get("amulet"):
            fb.show("顶级词缀项链", ["Identified True", 'Class == "Amulets"', f"HasExplicitMod {_qlist(rmods['amulet'])}"], "mod_recomb", value_tag="MOD", sound="特殊装备.mp3", vol_band="B")
        if rmods.get("sceptre"):
            fb.show("顶级词缀权杖", ["Identified True", 'Class == "Sceptres"', f"HasExplicitMod {_qlist(rmods['sceptre'])}"], "mod_recomb", value_tag="MOD", sound="特殊装备.mp3", vol_band="B")
        if rmods.get("caster"):
            fb.show("顶级词缀法杖/长杖/法器", ["Identified True", f"Class == {CASTER_MOD_CLASSES}", f"HasExplicitMod {_qlist(rmods['caster'])}"], "mod_recomb", value_tag="MOD", sound="特殊装备.mp3", vol_band="B")
        if rmods.get("weapon") and hot_bases:
            fb.show("顶级词缀热门物理/元素武器", ["Identified True", f"Class == {WEAPON_MOD_CLASSES}", f"BaseType == {_qlist(hot_bases)}", f"HasExplicitMod {_qlist(rmods['weapon'])}"], "mod_recomb", value_tag="MOD", sound="特殊装备.mp3", vol_band="B")

    # 珠宝 / 遗物 / 咒符 / 药剂
    fb.show("失落时间珠宝", ['Class == "Jewels"', 'BaseType "Time-Lost"'], "jewel_high", value_tag="A", sound="珠宝.mp3", vol_band="A")
    fb.show("腐化带附魔珠宝", ["Corrupted True", "AnyEnchantment True", 'Class == "Jewels"'], "jewel_high", value_tag="B", sound="珠宝.mp3", vol_band="B")
    if t <= 4:
        fb.show("稀有珠宝", ["Rarity Rare", 'Class == "Jewels"'], "jewel_rare", value_tag="C", sound="珠宝.mp3", vol_band="C")
    if t <= 2:
        fb.show("魔法珠宝", ["Rarity Magic", 'Class == "Jewels"'], "craft_magic_c", value_tag="D", sound=None, vol_band="LOW")
    else:
        fb.hide("隐藏低阶珠宝", ['Class == "Jewels"'])

    # 圣所遗物（使用 PoE2 原生精确 BaseType，避免无效 Class/Area 关键字！）
    if t <= 2:
        fb.show("拓荒全圣所遗物", ["Rarity Normal Magic", f"BaseType == {_qlist(list(_RELIC_ALL_BASES))}"], "jewel_rare", value_tag="C", sound="遗物.mp3", vol_band="C")
    else:
        fb.show("高效小占位遗物 (1x2 / 2x1)", ["Rarity Normal Magic", f"BaseType == {_qlist(list(_RELIC_SMALL_BASES))}"], "jewel_rare", value_tag="C", sound="遗物.mp3", vol_band="C")
        if t <= 4:
            fb.show("高效长条遗物 (1x3)", ["Rarity Normal Magic", f"BaseType == {_qlist(list(_RELIC_LONG_BASES))}"], "craft_c", value_tag="C", sound="遗物.mp3", vol_band="LOW")
        fb.hide("隐藏大占位常规遗物", ["Rarity Normal Magic", f"BaseType == {_qlist(list(_RELIC_ALL_BASES))}"])

    # 高价咒符与超品质药剂/咒符
    if plan["special_charm_high"]:
        fb.show("高价特殊咒符 (动态市价)", [f"BaseType == {_qlist(plan['special_charm_high'])}"], "excep_a", value_tag="A", sound="药不能停.mp3", vol_band="A")
    fb.show("超品质药剂/咒符 (Quality>=21)", ["Quality >= 21", 'Class == "Life Flasks" "Mana Flasks" "Charms"'], "excep_b", value_tag="B", sound="药不能停.mp3", vol_band="B")
    if t <= 2:
        fb.show("终局顶级血蓝药剂", ["ItemLevel >= 60", 'BaseType == "Ultimate Life Flask" "Ultimate Mana Flask"'], "leveling_salvage", value_tag="D", sound=None, vol_band="LOW")
        fb.show("实用咒符", ['Class == "Charms"'], "leveling_salvage", value_tag="D", sound=None, vol_band="LOW")

    # =========================================================================
    # [[1300]] 金币 (严格静音) 与 1~2 档开荒/拓荒过渡装
    # =========================================================================
    fb.section("1300", "金币堆叠 (严格静音) 与 开荒/拓荒过渡装")
    fb.show("大堆金币 (>=5000)", ["StackSize >= 5000", 'BaseType == "Gold"'], "gold_high", value_tag="GOLD", sound=None)
    if gold_min <= 1500:
        fb.show(f"中堆金币 (>={max(gold_min, 1500)})", [f"StackSize >= {max(gold_min, 1500)}", 'BaseType == "Gold"'], "gold_mid", value_tag="GOLD", sound=None)
    if gold_min < 1500:
        fb.show(f"小堆金币 (>={gold_min})", [f"StackSize >= {gold_min}", 'BaseType == "Gold"'], "gold_low", value_tag="GOLD", sound=None)
    if gold_min > 1:
        fb.hide("隐藏过小金币堆", ['BaseType == "Gold"'])

    if t == 1:
        fb.show("剧情全稀有黄装", ["AreaLevel <= 65", "Rarity Rare", f"Class == {ALL_GEAR_CLASSES}"], "leveling_rare", value_tag="LVL", sound=None)
        fb.show("剧情品质/带孔分解装", ["AreaLevel <= 65", "Sockets >= 1", "Rarity Normal Magic", f"Class == {ALL_GEAR_CLASSES}"], "leveling_salvage", value_tag="LVL", sound=None)
        fb.show("剧情品质分解装", ["AreaLevel <= 65", "Quality >= 5", "Rarity Normal Magic", f"Class == {ALL_GEAR_CLASSES}"], "leveling_salvage", value_tag="LVL", sound=None)
        fb.show("剧情过渡蓝装", ["AreaLevel <= 65", "Rarity Magic", f"Class == {ALL_GEAR_CLASSES}"], "leveling_magic", value_tag="LVL", sound=None)
        fb.show("剧情初期白装 (AreaLevel<=15)", ["AreaLevel <= 15", "Rarity Normal", f"Class == {ALL_GEAR_CLASSES}"], "craft_d", value_tag="LVL", sound=None)
        fb.show("剧情药水", ["AreaLevel <= 65", 'Class == "Life Flasks" "Mana Flasks"'], "leveling_salvage", value_tag="LVL", sound=None)
        fb.show("异界起步稀有黄装", ["AreaLevel > 65", "Rarity Rare", f"Class == {ALL_GEAR_CLASSES}"], "leveling_rare", value_tag="LVL", sound=None)
    elif t == 2:
        fb.show("拓荒稀有首饰", ["Rarity Rare", f"Class == {JEWELLERY_CLASSES}"], "leveling_rare", value_tag="MAP", sound=None)
        fb.show("拓荒常规黄装", ["Rarity Rare", f"Class == {ALL_GEAR_CLASSES}"], "leveling_rare", value_tag="MAP", sound=None)
        fb.show("拓荒品质/带孔分解装 (Quality>=10)", ["Quality >= 10", "Rarity Normal Magic", f"Class == {ALL_GEAR_CLASSES}"], "leveling_salvage", value_tag="MAP", sound=None)
        fb.show("拓荒带孔分解装 (Sockets>=1)", ["Sockets >= 1", "Rarity Normal Magic", f"Class == {ALL_GEAR_CLASSES}"], "leveling_salvage", value_tag="MAP", sound=None)

    # =========================================================================
    # [[1400]] 未知热修新通货/镶嵌物兜底 (RestEx) 与 终局轻量 Hide 收尾层
    # =========================================================================
    fb.section("1400", "热修未知新物品防漏兜底 (RestEx) 与 终局轻量 Hide 收尾层")
    fb.show("未知热修新通货/培养皿兜底 (RestEx)", ['Class == "Stackable Currency" "Incubators" "Wombgifts"'], "unknown_restex", value_tag="RESTEX", sound="请更新过滤器.mp3", vol_band="A")
    fb.show("未知热修新预兆兜底 (RestEx)", ['Class == "Omen"'], "unknown_restex", value_tag="RESTEX", sound="请更新过滤器.mp3", vol_band="A")
    fb.show("未知热修新镶嵌物兜底 (RestEx)", ['Class == "Augment"'], "unknown_restex", value_tag="RESTEX", sound="请更新过滤器.mp3", vol_band="A")
    fb.show("未知热修新石板/碎片兜底 (RestEx)", ['Class "Map Fragment" "Tablet"'], "unknown_restex", value_tag="RESTEX", sound="请更新过滤器.mp3", vol_band="A")

    fb.hide("隐藏其余普通/魔法/稀有装备", ["Rarity Normal Magic Rare", f"Class == {ALL_GEAR_CLASSES}"])
    fb.hide("隐藏其余普通药水与咒符", ['Class == "Life Flasks" "Mana Flasks" "Charms"'])

    text = fb.render()
    stats = {
        "filename": tier_cfg["filename"],
        "tier_id": t,
        "blocks": fb.block_count,
        "size_bytes": len(text.encode("utf-8")),
        "unique_sounds_used": sorted(fb.used_sounds),
        "unique_sound_count": len(fb.used_sounds),
    }
    return text, stats


def build_all_market_filters(
    snapshot: dict[str, Any],
    *,
    cfg: dict[str, Any],
    manifest: dict[str, Any],
    out_dir: Path,
    valid_en: set[str],
) -> dict[str, Any]:
    """一次规划、生成 5 档 POE2_1..5_*.filter 写入目标（暂存）目录。"""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    plan = build_market_plan(snapshot, cfg, valid_en)

    files_info: list[dict[str, Any]] = []
    all_sounds: set[str] = set()
    for tier_cfg in cfg["tiers"]:
        text, st = render_single_tier(tier_cfg, snapshot, plan, cfg, manifest)
        fp = out_dir / tier_cfg["filename"]
        fp.write_text(text, encoding="utf-8", newline="\n")
        st["path"] = str(fp)
        files_info.append(st)
        all_sounds.update(st["unique_sounds_used"])

    return {
        "files": files_info,
        "plan": plan,
        "unique_sounds_referenced": sorted(all_sounds),
        "league": snapshot.get("league"),
        "divine_exalted": snapshot.get("divine_exalted"),
        "chaos_exalted": snapshot.get("chaos_exalted"),
        "divine_chaos": snapshot.get("divine_chaos"),
        "sources": snapshot.get("sources"),
        "fetched_at": snapshot.get("fetched_at"),
    }

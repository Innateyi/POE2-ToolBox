#!/usr/bin/env python3
"""
编译 POE Overlay II 汉化补丁使用的离线精简简体中文词典：
  输出：assets/overlay/poe_overlay_zh_dict.json

数据源优先级（均与工具箱游戏内 1.0.1 汉化口径一致）：
  1. patches/1.0.1 baseitemtypes.datc64 + assets/price/item_metadata_map.json（1.0.1 精确底材）
  2. assets/i18n/poe2_trilingual_dict.json（完整底材/暗金/技能/天赋/词缀/trade_stats_index/伪词缀）
  3. scripts/terms_1_0_1.json（1.0.1 新增词条补遗）
  4. extension/dist/json/poe2/locales/zh-CN/trade-static.json（静态通货/碎片 ID 与分组译名）
  5. 内置 POE2 装备卡片静态字段表（properties / property_templates / requirements / item_classes / groups）
"""
from __future__ import annotations

import argparse
from datetime import datetime
import json
import re
import struct
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from core import bundles, config, datc64  # noqa: E402

_BRACKET_PIPE_RE = re.compile(r"\[[^\[\]|]+\|([^\[\]]+)\]")
_BRACKET_SIMPLE_RE = re.compile(r"\[([^\[\]|]+)\]")
_NUM_RE = re.compile(r"(?<![A-Za-z0-9_])([+-]?\d+(?:\.\d+)?)(?![A-Za-z0-9_])")
_WS_RE = re.compile(r"\s+")
_CJK_RE = re.compile(r"[\u4e00-\u9fff\u3400-\u4dbf]")


def strip_poe2_markup(text: str) -> str:
    """将 POE2 文本中的 [Key|Display] / [Display] 标记还原为纯显示文本。"""
    if not text or "[" not in text:
        return text
    prev = None
    cur = text
    while prev != cur and "[" in cur:
        prev = cur
        cur = _BRACKET_PIPE_RE.sub(r"\1", cur)
        cur = _BRACKET_SIMPLE_RE.sub(r"\1", cur)
    return cur


def normalize_stat_pattern(text: str, *, keep_plus: bool = False) -> str:
    """将英文词缀模板规范化为查找键（去标记、数字归为 #、统一空白与小写）。"""
    s = strip_poe2_markup(text or "").strip()
    if not s:
        return ""
    s = s.replace("\r\n", "\n").replace("\r", "\n")
    if keep_plus:
        s = _NUM_RE.sub(lambda m: "+#" if m.group(1).startswith("+") else "#", s)
    else:
        s = _NUM_RE.sub("#", s)
        s = s.replace("+#", "#")
    lines = [_WS_RE.sub(" ", ln).strip() for ln in s.split("\n")]
    return "\n".join(lines).lower()


def clean_zh_template(text: str) -> str:
    s = strip_poe2_markup(text or "").strip()
    if not s:
        return ""
    return s.replace("\r\n", "\n").replace("\r", "\n")


def _has_cjk(text: str) -> bool:
    return bool(_CJK_RE.search(text or ""))


# ---------------------------------------------------------------------------
# 内置 POE2 装备卡片静态译名表
# ---------------------------------------------------------------------------
STAT_GROUPS_ZH: dict[str, str] = {
    "pseudo": "综合词缀",
    "explicit": "显性词缀",
    "implicit": "基底词缀",
    "fractured": "分裂词缀",
    "crafted": "工艺词缀",
    "enchant": "附魔词缀",
    "rune": "符文 / 镶嵌",
    "augment": "符文 / 镶嵌",
    "desecrated": "亵渎词缀",
    "sanctum": "圣所词缀",
    "skill": "技能词缀",
    "mutated": "变异词缀",
    "veiled": "加密词缀",
    "scourge": "天灾词缀",
    "crucible": "熔炉词缀",
    "utility": "功能词缀",
}

ITEM_GROUPS_ZH: dict[str, str] = {
    "accessory": "饰品",
    "armour": "护甲",
    "currency": "通货",
    "flask": "药剂",
    "gem": "宝石",
    "jewel": "珠宝",
    "map": "引路石与地图",
    "weapon": "武器",
    "sanctum": "圣所遗物",
    "wombgift": "孕育之礼",
    "card": "命运卡",
    "monsters": "魔物",
    "microtransaction": "商城物品",
}

STATIC_GROUPS_ZH: dict[str, str] = {
    "Currency": "通货",
    "Fragments": "碎片",
    "Forgemarks": "锻印与血印",
    "Verisium": "维金",
    "Runes": "符文",
    "SoulCores": "灵魂核心",
    "Expedition": "先祖秘藏",
    "Vaal": "瓦尔",
    "Delirium": "惊悸迷雾",
    "Breach": "裂隙",
    "Ritual": "驱灵仪式",
    "Essences": "精华",
    "Abyss": "深渊",
    "Omens": "预兆",
    "DistilledEmotions": "精炼情感",
    "Catalysts": "催化剂",
    "Idols": "神像",
    "Tablets": "先驱石碑",
    "Waystones": "引路石",
    "UncutGems": "未切割宝石",
    "Splinters": "裂片",
    "Misc": "杂项",
}

PROPERTIES_ZH: dict[str, str] = {
    "Quality": "品质",
    "Quality (Physical Modifiers)": "品质（物理词缀）",
    "Quality (Elemental Damage Modifiers)": "品质（元素伤害词缀）",
    "Quality (Caster Modifiers)": "品质（施法者词缀）",
    "Quality (Attack Modifiers)": "品质（攻击词缀）",
    "Quality (Defence Modifiers)": "品质（防御词缀）",
    "Quality (Life and Mana Modifiers)": "品质（生命与魔力词缀）",
    "Quality (Resistance Modifiers)": "品质（抗性词缀）",
    "Quality (Attribute Modifiers)": "品质（属性词缀）",
    "Quality (Speed Modifiers)": "品质（速度词缀）",
    "Quality (Critical Modifiers)": "品质（暴击词缀）",
    "Quality (Chaos Modifiers)": "品质（混沌词缀）",
    "Quality (Fire Modifiers)": "品质（火焰词缀）",
    "Quality (Cold Modifiers)": "品质（冰霜词缀）",
    "Quality (Lightning Modifiers)": "品质（闪电词缀）",
    "Quality (Life Modifiers)": "品质（生命词缀）",
    "Quality (Mana Modifiers)": "品质（魔力词缀）",
    "Armour": "护甲",
    "Evasion Rating": "闪避值",
    "Energy Shield": "能量护盾",
    "Block chance": "格挡几率",
    "Chance to Block": "格挡几率",
    "Spirit": "精魂",
    "Physical Damage": "物理伤害",
    "Elemental Damage": "元素伤害",
    "Fire Damage": "火焰伤害",
    "Cold Damage": "冰霜伤害",
    "Lightning Damage": "闪电伤害",
    "Chaos Damage": "混沌伤害",
    "Critical Hit Chance": "暴击率",
    "Critical Strike Chance": "暴击率",
    "Attacks per Second": "每秒攻击次数",
    "Weapon Range": "武器范围",
    "Reload Time": "装填时间",
    "Stack Size": "堆叠数量",
    "Item Level": "物品等级",
    "Item Rarity": "物品稀有度",
    "Item Quantity": "物品数量",
    "Waystone Tier": "引路石阶级",
    "Waystone Drop Chance": "引路石掉落几率",
    "Monster Pack Size": "怪物群大小",
    "Magic Monsters": "魔法怪物",
    "Rare Monsters": "稀有怪物",
    "Area Level": "区域等级",
    "Map Tier": "地图阶级",
    "Revives Available": "可用复活次数",
    "Remaining Uses": "剩余使用次数",
    "Uses Remaining": "剩余使用次数",
    "Charm Slots": "咒符栏位",
    "Radius": "范围",
    "Level": "等级",
    "Cost": "消耗",
    "Mana Cost": "魔力消耗",
    "Life Cost": "生命消耗",
    "Spirit Cost": "精魂消耗",
    "Reservation": "保留",
    "Cast Time": "施法时间",
    "Attack Time": "攻击时间",
    "Attack Speed": "攻击速度",
    "Attack Damage": "攻击伤害",
    "Cooldown Time": "冷却时间",
    "Duration": "持续时间",
    "Effectiveness of Added Damage": "伤害效用",
    "Projectile Speed": "投射物速度",
    "Experience": "经验值",
    "Limited to": "仅限",
    "Requires": "需求",
    "Sockets": "插槽",
    "Stock": "库存",
    "Unidentified": "未鉴定",
    "Corrupted": "已腐化",
    "Double Corrupted": "双重腐化",
    "Sanctified": "已圣化",
    "Mirrored": "已复制",
    "Split": "已分裂",
    "Fractured": "已分裂词缀",
    "Desecrated": "已亵渎",
    "Note": "备注",
    "Requires Class": "需求职业",
    "Monster": "怪物",
    "Genus": "属种",
    "Group": "族群",
    "Family": "科系",
    "Mod": "词缀",
    "Foil": "闪卡",
    "Gold": "金币",
    "Gold Fee": "金币手续费",
    "Requires Level": "需求等级",
    "Grants Skill": "授予技能",
    "Gem Level": "宝石等级",
    "Gem Quality": "宝石品质",
    "Unidentified Tier": "未鉴定阶级",
    "Rune Sockets": "符文插槽",
    "Area": "区域",
    "Biome": "生态群系",
    "Tablet": "先驱石碑",
}

PROPERTY_TEMPLATES_ZH: dict[str, str] = {
    "Recovers {0} Life over {1} Seconds": "在 {1} 秒内恢复 {0} 点生命",
    "Recovers {0} Mana over {1} Seconds": "在 {1} 秒内恢复 {0} 点魔力",
    "Recovers {0} Life and {1} Mana over {2} Seconds": "在 {2} 秒内恢复 {0} 点生命与 {1} 点魔力",
    "Consumes {0} of {1} Charges on use": "使用时消耗 {0}/{1} 充能",
    "Currently has {0} Charges": "当前有 {0} 充能",
    "Lasts {0} Seconds": "持续 {0} 秒",
    "Lasts {0} Second": "持续 {0} 秒",
    "Used when {0}": "触发条件：{0}",
    "Requires Level {0}": "需求等级 {0}",
    "Requires {0}": "需求 {0}",
    "Grants Skill: {0}": "授予技能：{0}",
    "Level {0} {1}": "{0} 级 {1}",
    "Applies to {0}": "作用于 {0}",
    "Radius: {0}": "范围：{0}",
    "{0} (augmented)": "{0}（强化）",
    "{0} (unmet)": "{0}（未满足）",
    "Requires {0} {1}": "需求 {0} {1}",
    "Increases and Reductions to {0} also apply to {1}": "{0} 的提高与降低同样作用于 {1}",
    "Limited to: {0}": "仅限：{0}",
    "Place into an allocated Jewel Socket on the Passive Skill Tree. Right click to remove from the Socket.": "放入天赋树中已分配的珠宝插槽。右键点击可从插槽中取出。",
}

REQUIREMENTS_ZH: dict[str, str] = {
    "Level": "等级",
    "Str": "力量",
    "Dex": "敏捷",
    "Int": "智慧",
    "Strength": "力量",
    "Dexterity": "敏捷",
    "Intelligence": "智慧",
    "Class": "职业",
    "Class:": "职业：",
}

ITEM_CLASSES_ZH: dict[str, str] = {
    "Body Armour": "胸甲",
    "Body Armours": "胸甲",
    "Helmet": "头盔",
    "Helmets": "头盔",
    "Gloves": "手套",
    "Boots": "鞋子",
    "Shield": "盾牌",
    "Shields": "盾牌",
    "Buckler": "轻盾",
    "Bucklers": "轻盾",
    "Focus": "法器",
    "Foci": "法器",
    "Quiver": "箭袋",
    "Quivers": "箭袋",
    "Ring": "戒指",
    "Rings": "戒指",
    "Amulet": "项链",
    "Amulets": "项链",
    "Belt": "腰带",
    "Belts": "腰带",
    "Jewel": "珠宝",
    "Jewels": "珠宝",
    "Bow": "弓",
    "Bows": "弓",
    "Crossbow": "战弩",
    "Crossbows": "战弩",
    "Wand": "法杖",
    "Wands": "法杖",
    "Staff": "长杖",
    "Staves": "长杖",
    "Quarterstaff": "细杖",
    "Quarterstaves": "细杖",
    "Spear": "长矛",
    "Spears": "长矛",
    "Flail": "连枷",
    "Flails": "连枷",
    "Sceptre": "短杖",
    "Sceptres": "短杖",
    "Claw": "爪",
    "Claws": "爪",
    "Dagger": "匕首",
    "Daggers": "匕首",
    "One Hand Sword": "单手剑",
    "One Hand Swords": "单手剑",
    "Two Hand Sword": "双手剑",
    "Two Hand Swords": "双手剑",
    "One Hand Axe": "单手斧",
    "One Hand Axes": "单手斧",
    "Two Hand Axe": "双手斧",
    "Two Hand Axes": "双手斧",
    "One Hand Mace": "单手锤",
    "One Hand Maces": "单手锤",
    "Two Hand Mace": "双手锤",
    "Two Hand Maces": "双手锤",
    "Trap Tool": "陷阱工具",
    "Trap Tools": "陷阱工具",
    "Talisman": "魔符",
    "Talismans": "魔符",
    "Waystone": "引路石",
    "Waystones": "引路石",
    "Tablet": "先驱石碑",
    "Tablets": "先驱石碑",
    "Precursor Tablet": "先驱石碑",
    "Charm": "咒符",
    "Charms": "咒符",
    "Life Flask": "生命药剂",
    "Life Flasks": "生命药剂",
    "Mana Flask": "魔力药剂",
    "Mana Flasks": "魔力药剂",
    "Hybrid Flask": "复合药剂",
    "Hybrid Flasks": "复合药剂",
    "Utility Flask": "功能药剂",
    "Utility Flasks": "功能药剂",
    "Currency": "通货",
    "Stackable Currency": "可堆叠通货",
    "Map Fragment": "地图碎片",
    "Map Fragments": "地图碎片",
    "Pinnacle Key": "巅峰钥匙",
    "Pinnacle Keys": "巅峰钥匙",
    "Relic": "遗物",
    "Relics": "遗物",
    "Sanctum Relic": "圣所遗物",
    "Sanctum Relics": "圣所遗物",
    "Skill Gem": "技能宝石",
    "Skill Gems": "技能宝石",
    "Support Gem": "辅助宝石",
    "Support Gems": "辅助宝石",
    "Meta Gem": "元技能宝石",
    "Meta Gems": "元技能宝石",
    "Spirit Gem": "精魂宝石",
    "Spirit Gems": "精魂宝石",
    "Uncut Skill Gem": "未切割技能宝石",
    "Uncut Support Gem": "未切割辅助宝石",
    "Uncut Spirit Gem": "未切割精魂宝石",
    "Socketable": "可镶嵌物",
    "Rune": "符文",
    "Runes": "符文",
    "Soul Core": "灵魂核心",
    "Soul Cores": "灵魂核心",
    "Omen": "预兆",
    "Omens": "预兆",
    "Expedition Logbook": "先祖秘藏日志",
    "Trial Coins": "试炼币",
    "Inscribed Ultimatum": "铭刻通牒",
    "Djinn Barya": "巨灵之币",
    "Wombgift": "孕育之礼",
}

PROP_VALUES_ZH: dict[str, str] = {
    "Small": "小",
    "Medium": "中",
    "Large": "大",
    "Very Large": "极大",
    "Massive": "巨大",
    "Medium-Large": "中大",
    "Instant": "瞬发",
    "Attack": "攻击",
    "Spell": "法术",
    "Melee": "近战",
    "Projectile": "投射物",
    "AoE": "范围效果",
    "Fire": "火焰",
    "Cold": "冰霜",
    "Lightning": "闪电",
    "Chaos": "混沌",
    "Physical": "物理",
    "Minion": "召唤生物",
    "Totem": "图腾",
    "Aura": "光环",
    "Curse": "诅咒",
    "Mark": "印记",
    "Warcry": "战吼",
    "Slam": "猛击",
    "Strike": "打击",
    "Channelling": "持续吟唱",
    "Duration": "持续时间",
    "Trigger": "触发",
    "Persistent": "持续",
    "Buff": "增益",
    "Meta": "元技能",
    "Guard": "护卫",
    "Travel": "位移",
    "Movement": "移动",
    "Payoff": "终结",
    "Hazard": "地形陷阱",
    "Nova": "新星",
    "Bow": "弓",
    "Crossbow": "战弩",
    "Quarterstaff": "细杖",
    "Spear": "长矛",
    "Mace": "锤",
    "Flail": "连枷",
    "Sword": "剑",
    "Axe": "斧",
    "Dagger": "匕首",
    "Claw": "爪",
    "Unarmed": "空手",
    "Metres": "米",
    "Metre": "米",
    "seconds": "秒",
    "second": "秒",
    "sec": "秒",
}


def _extract_1_0_1_base_items() -> dict[str, str]:
    """从 patches/1.0.1 的 baseitemtypes.datc64 与 item_metadata_map.json 提取 1.0.1 精确底材中英对照。"""
    index_bin = config.PATCH_DIR / "_.index.bin"
    imap_path = config.ASSETS_PRICE_DIR / "item_metadata_map.json"
    if not index_bin.is_file() or not imap_path.is_file():
        return {}
    try:
        imap = json.loads(imap_path.read_text(encoding="utf-8"))
        en_by_meta = imap.get("en_by_metadata") or {}
        raw = bundles.extract_files_batch(
            index_bin,
            ["data/balance/traditional chinese/baseitemtypes.datc64"],
            allow_missing=True,
        ).get("data/balance/traditional chinese/baseitemtypes.datc64")
        if not raw:
            return {}
        rc, rs, sep = datc64.parse_datc64(raw)
        out: dict[str, str] = {}
        for i in range(rc):
            off = 4 + i * rs
            p_meta, = struct.unpack_from("<Q", raw, off + 0)
            p_name, = struct.unpack_from("<Q", raw, off + 32)
            meta = datc64.read_u16_str(raw, sep, p_meta)
            zh = datc64.read_u16_str(raw, sep, p_name)
            if meta and zh and meta in en_by_meta:
                en = str(en_by_meta[meta]).strip()
                zh_clean = strip_poe2_markup(zh).strip()
                if en and zh_clean and _has_cjk(zh_clean):
                    out[en] = zh_clean
        return out
    except Exception as exc:
        print(f"[WARN] 提取 1.0.1 baseitemtypes 失败（将仅用 trilingual_dict）：{exc}", file=sys.stderr)
        return {}


def build_compact_dict(output_path: Path | None = None) -> dict[str, Any]:
    tri_path = config.ASSETS_I18N_DIR / "poe2_trilingual_dict.json"
    if not tri_path.is_file():
        raise FileNotFoundError(f"缺少词库源文件：{tri_path}")
    tri = json.loads(tri_path.read_text(encoding="utf-8"))

    version_doc = json.loads(config.VERSION_PATH.read_text(encoding="utf-8")) if config.VERSION_PATH.is_file() else {}
    game_ver = str(version_doc.get("game_version") or tri.get("game_version") or "1.0.1")

    base_items: dict[str, str] = {}
    uniques: dict[str, str] = {}
    skills: dict[str, str] = {}
    passives: dict[str, str] = {}
    static_ids: dict[str, str] = {}
    static_groups: dict[str, str] = dict(STATIC_GROUPS_ZH)
    stat_by_id: dict[str, str] = {}
    stat_by_hash: dict[str, str] = {}
    stat_inverted_by_hash: dict[str, str] = {}
    en_stat_patterns: dict[str, str] = {}
    en_exact_mods: dict[str, str] = {}

    # 1. 先加载 trilingual_dict 的干净底材、暗金、技能、辅助、天赋
    for entry in tri.get("base_items") or []:
        en = str(entry.get("en") or "").strip()
        zh = clean_zh_template(entry.get("zh_cn") or "")
        if en and zh and _has_cjk(zh):
            base_items.setdefault(en, zh)
        cls_en = str(entry.get("class") or "").strip()
        cls_zh = str(entry.get("class_cn") or "").strip()
        if cls_en and cls_zh and _has_cjk(cls_zh):
            ITEM_CLASSES_ZH.setdefault(cls_en, cls_zh)

    # 2. 用 patches/1.0.1 的 baseitemtypes.datc64 补齐 1.0.1 新增底材（如 Enriched / Runemastered），不覆盖干净旧名
    base_101 = _extract_1_0_1_base_items()
    for en, zh in base_101.items():
        if en not in base_items:
            base_items[en] = zh

    for entry in tri.get("uniques") or []:
        en = str(entry.get("en") or "").strip()
        zh = clean_zh_template(entry.get("zh_cn") or "")
        if en and zh and _has_cjk(zh):
            uniques.setdefault(en, zh)

    for bucket in ("skills", "supports"):
        for entry in tri.get(bucket) or []:
            en = str(entry.get("en") or "").strip()
            zh = clean_zh_template(entry.get("zh_cn") or "")
            if en and zh and _has_cjk(zh):
                skills.setdefault(en, zh)
                base_items.setdefault(en, zh)

    for entry in tri.get("passives") or []:
        en = str(entry.get("en") or "").strip()
        zh = clean_zh_template(entry.get("zh_cn") or "")
        if en and zh and _has_cjk(zh):
            passives.setdefault(en, zh)

    # 3. 补充 scripts/terms_1_0_1.json 中的 1.0.1 新增条目
    terms_101_path = ROOT / "scripts" / "terms_1_0_1.json"
    if terms_101_path.is_file():
        try:
            t101 = json.loads(terms_101_path.read_text(encoding="utf-8"))
            for col_map in (t101.get("baseitemtypes") or {}).values():
                if isinstance(col_map, dict):
                    for en, zh in col_map.items():
                        en_s, zh_s = str(en).strip(), clean_zh_template(str(zh))
                        if en_s and zh_s and _has_cjk(zh_s):
                            base_items.setdefault(en_s, zh_s)
            for col_map in (t101.get("words") or {}).values():
                if isinstance(col_map, dict):
                    for en, zh in col_map.items():
                        en_s, zh_s = str(en).strip(), clean_zh_template(str(zh))
                        if en_s and zh_s and _has_cjk(zh_s):
                            uniques.setdefault(en_s, zh_s)
            for tbl in ("activeskills", "supportgemfamily"):
                for col_map in (t101.get(tbl) or {}).values():
                    if isinstance(col_map, dict):
                        for en, zh in col_map.items():
                            en_s, zh_s = str(en).strip(), clean_zh_template(str(zh))
                            if en_s and zh_s and _has_cjk(zh_s):
                                skills.setdefault(en_s, zh_s)
                                base_items.setdefault(en_s, zh_s)
            for col_map in (t101.get("passiveskills") or {}).values():
                if isinstance(col_map, dict):
                    for en, zh in col_map.items():
                        en_s, zh_s = str(en).strip(), clean_zh_template(str(zh))
                        if en_s and zh_s and _has_cjk(zh_s):
                            passives.setdefault(en_s, zh_s)
        except Exception as exc:
            print(f"[WARN] 读取 terms_1_0_1.json 失败：{exc}", file=sys.stderr)

    # 4. 补充 extension 的 trade-static.json（静态通货/碎片/符文/预兆 ID 译名）
    ext_static_path = ROOT / "extension" / "dist" / "json" / "poe2" / "locales" / "zh-CN" / "trade-static.json"
    if ext_static_path.is_file():
        try:
            ext_st = json.loads(ext_static_path.read_text(encoding="utf-8"))
            for grp, label in (ext_st.get("labels") or {}).items():
                if grp and label and _has_cjk(str(label)):
                    static_groups.setdefault(str(grp), str(label).strip())
            for grp_entries in (ext_st.get("entries") or {}).values():
                if isinstance(grp_entries, dict):
                    for sid, zh in grp_entries.items():
                        zh_s = clean_zh_template(str(zh))
                        if sid and zh_s and _has_cjk(zh_s):
                            static_ids.setdefault(str(sid), zh_s)
        except Exception as exc:
            print(f"[WARN] 读取 extension trade-static.json 失败：{exc}", file=sys.stderr)

    # 5. 构建词缀索引：stat_by_id / stat_by_hash / stat_inverted_by_hash / en_stat_patterns / en_exact_mods
    def _register_en_zh_mod(en_raw: str, zh_raw: str, *, overwrite: bool = False) -> None:
        en_clean = strip_poe2_markup(en_raw or "").strip()
        zh_clean = clean_zh_template(zh_raw or "")
        if not en_clean or not zh_clean or not _has_cjk(zh_clean):
            return
        has_placeholder = "#" in en_clean or bool(_NUM_RE.search(en_clean))
        if not has_placeholder:
            k_exact = _WS_RE.sub(" ", en_clean).strip().lower()
            if overwrite or k_exact not in en_exact_mods:
                en_exact_mods[k_exact] = zh_clean
            return
        k_plus = normalize_stat_pattern(en_clean, keep_plus=True)
        k_plain = normalize_stat_pattern(en_clean, keep_plus=False)
        if k_plus and (overwrite or k_plus not in en_stat_patterns):
            en_stat_patterns[k_plus] = zh_clean
        if k_plain and (overwrite or k_plain not in en_stat_patterns):
            en_stat_patterns[k_plain] = zh_clean

    # 5a. trade_stats_index（带精确 trade_stat_id 与 variants_cn_invert）
    for sid, entry in (tri.get("trade_stats_index") or {}).items():
        if not isinstance(entry, dict):
            continue
        zh = clean_zh_template(entry.get("zh_cn") or "")
        en = str(entry.get("en") or "").strip()
        if not zh or not _has_cjk(zh):
            continue
        stat_by_id[sid] = zh
        shash = sid.split(".", 1)[1] if "." in sid else sid
        stat_by_hash.setdefault(shash, zh)
        if en:
            _register_en_zh_mod(en, zh)
        v_cn = entry.get("variants_cn") or []
        v_inv = entry.get("variants_cn_invert") or []
        for idx, vc in enumerate(v_cn):
            if idx < len(v_inv) and v_inv[idx] and vc and _has_cjk(str(vc)):
                stat_inverted_by_hash.setdefault(shash, clean_zh_template(str(vc)))

    # 5b. pseudo_stats
    for entry in tri.get("pseudo_stats") or []:
        sid = str(entry.get("id") or "").strip()
        en = str(entry.get("en") or "").strip()
        zh = clean_zh_template(entry.get("zh_cn") or "")
        if sid and zh and _has_cjk(zh):
            stat_by_id[sid] = zh
            shash = sid.split(".", 1)[1] if "." in sid else sid
            stat_by_hash.setdefault(shash, zh)
        if en and zh:
            _register_en_zh_mod(en, zh)

    # 5c. stats（包含全部正/负变体，如 increased vs reduced、1 vs #！）
    for entry in tri.get("stats") or []:
        en_top = str(entry.get("en") or "").strip()
        zh_top = clean_zh_template(entry.get("zh_cn") or "")
        if en_top and zh_top:
            _register_en_zh_mod(en_top, zh_top)
        for v in entry.get("variants") or []:
            if isinstance(v, dict):
                ve = str(v.get("en") or "").strip()
                vz = clean_zh_template(v.get("zh_cn") or "")
                if ve and vz:
                    _register_en_zh_mod(ve, vz)

    # 5d. 补充 extension 的 trade-stats.json（如有额外 trade_stat_id 补遗，不覆盖工具箱已有译名）
    ext_stats_path = ROOT / "extension" / "dist" / "json" / "poe2" / "locales" / "zh-CN" / "trade-stats.json"
    if ext_stats_path.is_file():
        try:
            ext_ts = json.loads(ext_stats_path.read_text(encoding="utf-8"))
            stats_map = ext_ts.get("stats") or {}
            if isinstance(stats_map, dict):
                for sid, zh in stats_map.items():
                    zh_s = clean_zh_template(str(zh))
                    if sid and zh_s and _has_cjk(zh_s):
                        stat_by_id.setdefault(str(sid), zh_s)
                        shash = str(sid).split(".", 1)[1] if "." in str(sid) else str(sid)
                        stat_by_hash.setdefault(shash, zh_s)
        except Exception as exc:
            print(f"[WARN] 读取 extension trade-stats.json 失败：{exc}", file=sys.stderr)

    # 5e. 补充 extension 的 en/zh-CN stat-text-items.json 对齐词条（不覆盖已有条目）
    ext_en_st = ROOT / "extension" / "dist" / "json" / "poe2" / "locales" / "en" / "stat-text-items.json"
    ext_zh_st = ROOT / "extension" / "dist" / "json" / "poe2" / "locales" / "zh-CN" / "stat-text-items.json"
    if ext_en_st.is_file() and ext_zh_st.is_file():
        try:
            en_doc = json.loads(ext_en_st.read_text(encoding="utf-8"))
            zh_doc = json.loads(ext_zh_st.read_text(encoding="utf-8"))
            if isinstance(en_doc, dict) and isinstance(zh_doc, dict):
                for k, en_val in en_doc.items():
                    zh_val = zh_doc.get(k)
                    if isinstance(en_val, str) and isinstance(zh_val, str):
                        _register_en_zh_mod(en_val, zh_val)
                    elif isinstance(en_val, list) and isinstance(zh_val, list) and len(en_val) == len(zh_val):
                        for ev, zv in zip(en_val, zh_val):
                            if isinstance(ev, str) and isinstance(zv, str):
                                _register_en_zh_mod(ev, zv)
        except Exception as exc:
            print(f"[WARN] 读取 extension stat-text-items.json 失败：{exc}", file=sys.stderr)

    # 合并常见词缀/标签直译补遗
    for en_k, zh_v in (
        ("corrupted", "已腐化"),
        ("mirrored", "已复制"),
        ("split", "已分裂"),
        ("unidentified", "未鉴定"),
        ("sanctified", "已圣化"),
        ("cannot be modified", "不可修改"),
        ("unmodifiable", "不可修改"),
    ):
        en_exact_mods.setdefault(en_k, zh_v)

    result: dict[str, Any] = {
        "schema_version": 1,
        "game_version": game_ver,
        "generated_at": datetime.now().strftime("%Y-%m-%dT%H:%M:%S"),
        "counts": {
            "base_items": len(base_items),
            "uniques": len(uniques),
            "skills": len(skills),
            "passives": len(passives),
            "static_ids": len(static_ids),
            "stat_by_id": len(stat_by_id),
            "stat_by_hash": len(stat_by_hash),
            "stat_inverted_by_hash": len(stat_inverted_by_hash),
            "en_stat_patterns": len(en_stat_patterns),
            "en_exact_mods": len(en_exact_mods),
        },
        "base_items": base_items,
        "uniques": uniques,
        "skills": skills,
        "passives": passives,
        "static_ids": static_ids,
        "static_groups": static_groups,
        "item_groups": ITEM_GROUPS_ZH,
        "stat_groups": STAT_GROUPS_ZH,
        "properties": PROPERTIES_ZH,
        "property_templates": PROPERTY_TEMPLATES_ZH,
        "requirements": REQUIREMENTS_ZH,
        "item_classes": ITEM_CLASSES_ZH,
        "prop_values": PROP_VALUES_ZH,
        "stat_by_id": stat_by_id,
        "stat_by_hash": stat_by_hash,
        "stat_inverted_by_hash": stat_inverted_by_hash,
        "en_stat_patterns": en_stat_patterns,
        "en_exact_mods": en_exact_mods,
    }

    out = output_path or (ROOT / "assets" / "overlay" / "poe_overlay_zh_dict.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    # 紧凑序列化，兼顾启动加载速度与打包体积
    text = json.dumps(result, ensure_ascii=False, separators=(",", ":"))
    config.atomic_write_text(out, text, encoding="utf-8")
    print(f"[完成] 已生成离线精简词典：{out} ({len(text.encode('utf-8')) / 1024:.1f} KB)")
    print("  统计：", json.dumps(result["counts"], ensure_ascii=False))
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="编译 POE Overlay II 离线精简中文词典")
    parser.add_argument("--output", type=Path, default=None, help="自定义输出 JSON 路径")
    args = parser.parse_args()
    build_compact_dict(args.output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

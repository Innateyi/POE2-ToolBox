#!/usr/bin/env python3
"""
M2.5 剪贴板测试夹具矩阵生成器：
- 严格从 assets/i18n/poe2_trilingual_dict.json 读取真实 EN / zh-TW / zh-CN 名称与真实词缀模板（零虚构）
- 覆盖 3 语言 × 2 格式 (ctrl_c / ctrl_alt_c) × 14 类完整物品矩阵
- 为每个简体样本自动调用本工具箱 poe2_price_labels 派生带补丁注释变体，用于断言 100% 剥离一致性
"""
from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

TOOLBOX_ROOT = Path(__file__).resolve().parent.parent
if str(TOOLBOX_ROOT) not in sys.path:
    sys.path.insert(0, str(TOOLBOX_ROOT))

from core.price_vendor import poe2_price_labels as pl  # noqa: E402

DICT_PATH = TOOLBOX_ROOT / "assets" / "i18n" / "poe2_trilingual_dict.json"
OUT_ROOT = TOOLBOX_ROOT / "tests" / "fixtures" / "clipboard"

LANG_LABELS: dict[str, dict[str, str]] = {
    "en": {
        "cls": "Item Class",
        "rarity": "Rarity",
        "ilvl": "Item Level",
        "alvl": "Area Level",
        "wtier": "Waystone Tier",
        "qual": "Quality",
        "stack": "Stack Size",
        "lvl": "Level",
        "sockets": "Sockets",
        "phys": "Physical Damage",
        "ele": "Elemental Damage",
        "aps": "Attacks per Second",
        "crit": "Critical Hit Chance",
        "ar": "Armour",
        "ev": "Evasion Rating",
        "es": "Energy Shield",
        "unid": "Unidentified",
        "corr": "Corrupted",
        "mirr": "Mirrored",
        "r_Normal": "Normal",
        "r_Magic": "Magic",
        "r_Rare": "Rare",
        "r_Unique": "Unique",
        "r_Currency": "Currency",
        "r_Gem": "Gem",
        "adv_prefix": '{{ Prefix Modifier "{name}" (Tier: {tier}) }}',
        "adv_suffix": '{{ Suffix Modifier "{name}" (Tier: {tier}) }}',
        "adv_implicit": '{{ Implicit Modifier }}',
        "adv_rune": '{{ Rune Modifier }}',
    },
    "zh_tw": {
        "cls": "物品種類",
        "rarity": "稀有度",
        "ilvl": "物品等級",
        "alvl": "區域等級",
        "wtier": "換界石階級",
        "qual": "品質",
        "stack": "堆疊數量",
        "lvl": "等級",
        "sockets": "插槽",
        "phys": "物理傷害",
        "ele": "元素傷害",
        "aps": "每秒攻擊次數",
        "crit": "暴擊率",
        "ar": "護甲",
        "ev": "閃避值",
        "es": "能量護盾",
        "unid": "未鑑定",
        "corr": "已汙染",
        "mirr": "已複製",
        "r_Normal": "普通",
        "r_Magic": "魔法",
        "r_Rare": "稀有",
        "r_Unique": "傳奇",
        "r_Currency": "通貨",
        "r_Gem": "寶石",
        "adv_prefix": '{{ 前綴詞綴 "{name}" (階級: {tier}) }}',
        "adv_suffix": '{{ 後綴詞綴 "{name}" (階級: {tier}) }}',
        "adv_implicit": '{{ 固定詞綴 }}',
        "adv_rune": '{{ 符文詞綴 }}',
    },
    "zh_cn": {
        "cls": "物品类别",
        "rarity": "稀 有 度",
        "ilvl": "物品等级",
        "alvl": "区域等级",
        "wtier": "引路石阶级",
        "qual": "品质",
        "stack": "堆叠数量",
        "lvl": "等级",
        "sockets": "插槽",
        "phys": "物理伤害",
        "ele": "元素伤害",
        "aps": "每秒攻击次数",
        "crit": "暴击几率",
        "ar": "护甲",
        "ev": "闪避值",
        "es": "能量护盾",
        "unid": "未鉴定",
        "corr": "已腐化",
        "mirr": "已镜像",
        "r_Normal": "普通",
        "r_Magic": "魔法",
        "r_Rare": "稀有",
        "r_Unique": "传奇",
        "r_Currency": "通货",
        "r_Gem": "宝石",
        "adv_prefix": '{{ 前缀词缀 "{name}" (阶位: {tier}) }}',
        "adv_suffix": '{{ 后缀词缀 "{name}" (阶位: {tier}) }}',
        "adv_implicit": '{{ 固定词缀 }}',
        "adv_rune": '{{ 符文词缀 }}',
    },
}


def fill_stat(tpl: str, values: list[str], adv: bool = False, roll_range: str = "") -> str:
    out = tpl
    for v in values:
        out = out.replace("#", v, 1)
    if adv and roll_range:
        out = f"{out} ({roll_range})"
    return out


def main() -> int:
    doc = json.loads(DICT_PATH.read_text(encoding="utf-8"))
    bi_by_en = {x["en"]: x for x in doc["base_items"] if x.get("en")}
    un_by_en = {x["en"]: x for x in doc["uniques"] if x.get("en")}
    sk_by_en = {x["en"]: x for x in doc["skills"] if x.get("en") and x.get("zh_cn") and x.get("zh_tw")}
    sp_by_en = {x["en"]: x for x in doc["supports"] if x.get("en") and x.get("zh_cn") and x.get("zh_tw")}
    tsi = doc["trade_stats_index"]

    # Locate a real Map Fragment from base_items
    map_frag = next(
        (x for x in doc["base_items"] if x.get("class") == "Map Fragments" and x.get("en") and x.get("zh_cn") and x.get("zh_tw")),
        bi_by_en["Breachstone"],
    )

    def bi_name(en: str, lang: str) -> str:
        return bi_by_en[en][lang]

    def bi_cls(en: str, lang: str) -> str:
        row = bi_by_en[en]
        if lang == "en":
            return row["class"]
        if lang == "zh_cn":
            return row.get("class_cn") or row["class"]
        return row.get("class_tw") or row["class"]

    def un_name(en: str, lang: str) -> str:
        return un_by_en[en][lang]

    def st_tpl(stat_id: str, lang: str) -> str:
        return tsi[stat_id][lang]

    # Clean old synthetic fixtures (preserve any real_*.txt added by user!)
    for lang in ("en", "zh_tw", "zh_cn"):
        ldir = OUT_ROOT / lang
        ldir.mkdir(parents=True, exist_ok=True)
        for p in ldir.glob("*"):
            if p.is_file() and not p.name.startswith("real_"):
                p.unlink()

    total_written = 0
    variant_written = 0

    for lang in ("en", "zh_tw", "zh_cn"):
        L = LANG_LABELS[lang]
        ldir = OUT_ROOT / lang

        for fmt in ("ctrl_c", "ctrl_alt_c"):
            adv = fmt == "ctrl_alt_c"

            def mod_block(items: list[tuple[str, str, int | None, str]]) -> str:
                # items: (kind, text, tier, mod_name)
                lines: list[str] = []
                for kind, txt, tier, mname in items:
                    if adv:
                        if kind == "prefix":
                            lines.append(L["adv_prefix"].format(name=mname, tier=tier or 1))
                        elif kind == "suffix":
                            lines.append(L["adv_suffix"].format(name=mname, tier=tier or 1))
                        elif kind == "implicit":
                            lines.append(L["adv_implicit"])
                        elif kind == "rune":
                            lines.append(L["adv_rune"])
                    lines.append(txt)
                return "\n".join(lines)

            cases: list[tuple[str, str, dict[str, Any]]] = []

            # 1. Currency with Stack Size
            cases.append((
                "01_currency_stack",
                "\n--------\n".join([
                    f"{L['cls']}: {bi_cls('Divine Orb', lang)}\n{L['rarity']}: {L['r_Currency']}\n{bi_name('Divine Orb', lang)}",
                    f"{L['stack']}: 12/20",
                ]),
                {"rarity": "Currency", "base_type_en": "Divine Orb", "stack_size": 12, "stack_max": 20},
            ))

            # 2. Unique Weapon (Widowhail / Crude Bow)
            cases.append((
                "02_unique_weapon",
                "\n--------\n".join([
                    f"{L['cls']}: {bi_cls('Crude Bow', lang)}\n{L['rarity']}: {L['r_Unique']}\n{un_name('Widowhail', lang)}\n{bi_name('Crude Bow', lang)}",
                    f"{L['phys']}: 12-24\n{L['aps']}: 1.25",
                    f"{L['ilvl']}: 80",
                    mod_block([("prefix", fill_stat(st_tpl("explicit.stat_1509134228", lang), ["120"], adv, "100-150"), 1, "Unique")]),
                ]),
                {"rarity": "Unique", "name_en": "Widowhail", "base_type_en": "Crude Bow", "item_level": 80, "min_phys_dps": 22.0},
            ))

            # 3. Unique Armour (Temporalis / Silk Robe)
            cases.append((
                "03_unique_armour",
                "\n--------\n".join([
                    f"{L['cls']}: {bi_cls('Silk Robe', lang)}\n{L['rarity']}: {L['r_Unique']}\n{un_name('Temporalis', lang)}\n{bi_name('Silk Robe', lang)}",
                    f"{L['es']}: 420",
                    f"{L['ilvl']}: 82",
                    mod_block([
                        ("prefix", fill_stat(st_tpl("explicit.stat_3489782002", lang), ["180"], adv, "150-200"), 1, "Unique"),
                        ("suffix", fill_stat(st_tpl("explicit.stat_2901986750", lang), ["20"], adv, "15-25"), 1, "Unique"),
                    ]),
                ]),
                {"rarity": "Unique", "name_en": "Temporalis", "base_type_en": "Silk Robe", "energy_shield": 420, "pseudo_ele_res": 60.0},
            ))

            # 4. Unique Jewellery (Headhunter / Heavy Belt)
            cases.append((
                "04_unique_jewellery",
                "\n--------\n".join([
                    f"{L['cls']}: {bi_cls('Heavy Belt', lang)}\n{L['rarity']}: {L['r_Unique']}\n{un_name('Headhunter', lang)}\n{bi_name('Heavy Belt', lang)}",
                    f"{L['ilvl']}: 81",
                    mod_block([
                        ("prefix", fill_stat(st_tpl("explicit.stat_3299347043", lang), ["60"], adv, "40-60"), 1, "Unique"),
                        ("suffix", fill_stat(st_tpl("explicit.stat_4080418644", lang), ["45"], adv, "40-55"), 1, "Unique"),
                    ]),
                ]),
                {"rarity": "Unique", "name_en": "Headhunter", "base_type_en": "Heavy Belt", "pseudo_life": 150.0},
            ))

            # 5. Unique Jewel (Megalomaniac / Diamond)
            cases.append((
                "05_unique_jewel",
                "\n--------\n".join([
                    f"{L['cls']}: {bi_cls('Diamond', lang)}\n{L['rarity']}: {L['r_Unique']}\n{un_name('Megalomaniac', lang)}\n{bi_name('Diamond', lang)}",
                    f"{L['ilvl']}: 80",
                    mod_block([("suffix", fill_stat(st_tpl("explicit.stat_4220027924", lang), ["15"], adv, "10-20"), 1, "Unique")]),
                    L["corr"],
                ]),
                {"rarity": "Unique", "name_en": "Megalomaniac", "base_type_en": "Diamond", "corrupted": True},
            ))

            # 6. Unique Flask (Melting Maelstrom / Ultimate Mana Flask)
            cases.append((
                "06_unique_flask",
                "\n--------\n".join([
                    f"{L['cls']}: {bi_cls('Ultimate Mana Flask', lang)}\n{L['rarity']}: {L['r_Unique']}\n{un_name('Melting Maelstrom', lang)}\n{bi_name('Ultimate Mana Flask', lang)}",
                    f"{L['qual']}: +20%",
                    f"{L['ilvl']}: 79",
                ]),
                {"rarity": "Unique", "name_en": "Melting Maelstrom", "base_type_en": "Ultimate Mana Flask", "quality": 20},
            ))

            # 7. Unique Tablet (Visions of Paradise / Breach Tablet)
            cases.append((
                "07_unique_tablet",
                "\n--------\n".join([
                    f"{L['cls']}: {bi_cls('Breach Tablet', lang)}\n{L['rarity']}: {L['r_Unique']}\n{un_name('Visions of Paradise', lang)}\n{bi_name('Breach Tablet', lang)}",
                    f"{L['ilvl']}: 80",
                ]),
                {"rarity": "Unique", "name_en": "Visions of Paradise", "base_type_en": "Breach Tablet", "is_tablet": True},
            ))

            # 8. Rare Weapon with Phys + Ele + Total DPS & Tiers
            cases.append((
                "08_rare_weapon_dps",
                "\n--------\n".join([
                    f"{L['cls']}: {bi_cls('Gemini Bow', lang)}\n{L['rarity']}: {L['r_Rare']}\nStorm Wing\n{bi_name('Gemini Bow', lang)}",
                    f"{L['qual']}: +20%\n{L['phys']}: 200-400\n{L['ele']}: 50-100, 30-70\n{L['aps']}: 1.50\n{L['crit']}: 8.50%",
                    f"{L['ilvl']}: 82",
                    mod_block([
                        ("prefix", fill_stat(st_tpl("explicit.stat_1509134228", lang), ["165"], adv, "155-169"), 1, "Merciless"),
                        ("suffix", fill_stat(st_tpl("explicit.stat_681332047", lang), ["24"], adv, "22-25"), 1, "of Celebration"),
                    ]),
                ]),
                {
                    "rarity": "Rare",
                    "base_type_en": "Gemini Bow",
                    "item_level": 82,
                    "quality": 20,
                    "min_phys_dps": 449.0,
                    "min_ele_dps": 187.0,
                    "min_total_dps": 637.0,
                    "expect_stat_ids": ["explicit.stat_1509134228", "explicit.stat_681332047|explicit.stat_210067635"],
                    "expect_tier_1": adv,
                },
            ))

            # 9. Rare Armour with Tri-Defences + Pseudo Resistances & Life
            cases.append((
                "09_rare_armour_defences",
                "\n--------\n".join([
                    f"{L['cls']}: {bi_cls('Vaal Cuirass', lang)}\n{L['rarity']}: {L['r_Rare']}\nDread Shell\n{bi_name('Vaal Cuirass', lang)}",
                    f"{L['qual']}: +20%\n{L['ar']}: 650\n{L['ev']}: 420\n{L['es']}: 210",
                    f"{L['ilvl']}: 83",
                    mod_block([
                        ("prefix", fill_stat(st_tpl("explicit.stat_3299347043", lang), ["110"], adv, "100-119"), 1, "Prime"),
                        ("suffix", fill_stat(st_tpl("explicit.stat_3372524247", lang), ["42"], adv, "42-45"), 1, "of the Volcano"),
                        ("suffix", fill_stat(st_tpl("explicit.stat_4220027924", lang), ["38"], adv, "36-41"), 2, "of the Ice"),
                        ("suffix", fill_stat(st_tpl("explicit.stat_1671376347", lang), ["40"], adv, "36-41"), 2, "of the Storm"),
                    ]),
                ]),
                {
                    "rarity": "Rare",
                    "base_type_en": "Vaal Cuirass",
                    "armour": 650,
                    "evasion": 420,
                    "energy_shield": 210,
                    "pseudo_ele_res": 120.0,
                    "pseudo_life": 110.0,
                    "expect_stat_ids": ["explicit.stat_3299347043", "explicit.stat_3372524247", "explicit.stat_4220027924", "explicit.stat_1671376347"],
                },
            ))

            # 10. Normal/Unid + Quality + Sockets + Rune Augmentation
            cases.append((
                "10_quality_socket_rune",
                "\n--------\n".join([
                    f"{L['cls']}: {bi_cls('Blacksteel Gauntlets', lang)}\n{L['rarity']}: {L['r_Normal']}\n{bi_name('Blacksteel Gauntlets', lang)}",
                    f"{L['qual']}: +22%\n{L['ar']}: 240",
                    f"{L['sockets']}: S S",
                    f"{L['ilvl']}: 82",
                    mod_block([
                        ("rune", fill_stat(st_tpl("explicit.stat_3372524247", lang), ["12"], False) + " (rune)", None, ""),
                    ]),
                    L["unid"],
                ]),
                {
                    "rarity": "Normal",
                    "base_type_en": "Blacksteel Gauntlets",
                    "quality": 22,
                    "rune_sockets": 2,
                    "unidentified": True,
                    "min_runes": 1,
                },
            ))

            # 11. Corrupted + Mirrored Breach Ring
            cases.append((
                "11_corrupted_mirrored_breach_ring",
                "\n--------\n".join([
                    f"{L['cls']}: {bi_cls('Breach Ring', lang)}\n{L['rarity']}: {L['r_Rare']}\nVortex Band\n{bi_name('Breach Ring', lang)}",
                    f"{L['qual']}: +40%",
                    f"{L['ilvl']}: 82",
                    mod_block([
                        ("suffix", fill_stat(st_tpl("explicit.stat_2901986750", lang), ["18"], adv, "15-20"), 1, "of the Rainbow"),
                    ]),
                    L["corr"],
                    L["mirr"],
                ]),
                {
                    "rarity": "Rare",
                    "base_type_en": "Breach Ring",
                    "quality": 40,
                    "corrupted": True,
                    "mirrored": True,
                    "is_breach_or_kalandra_ring": True,
                    "pseudo_ele_res": 54.0,
                },
            ))

            # 12. Skill / Support / Spirit Gem (Ice Shot + Uncut Spirit Gem Lv20)
            cases.append((
                "12_skill_and_spirit_gem",
                "\n--------\n".join([
                    f"{L['cls']}: {L['r_Gem']}\n{L['rarity']}: {L['r_Gem']}\n{sk_by_en['Ice Shot'][lang]}",
                    f"{L['lvl']}: 20\n{L['qual']}: +20%",
                    L["corr"],
                ]),
                {"rarity": "Gem", "base_type_en": "Ice Shot", "gem_level": 20, "quality": 20, "corrupted": True},
            ))

            # 13. Waystone (Tier 15) + Map Fragment
            cases.append((
                "13_waystone_t15",
                "\n--------\n".join([
                    f"{L['cls']}: {bi_cls('Waystone (Tier 15)', lang)}\n{L['rarity']}: {L['r_Rare']}\nCrimson Path\n{bi_name('Waystone (Tier 15)', lang)}",
                    f"{L['wtier']}: 15",
                    f"{L['ilvl']}: 80",
                    L["corr"],
                ]),
                {"rarity": "Rare", "base_type_en": "Waystone (Tier 15)", "waystone_tier": 15, "corrupted": True},
            ))

            # 14. Expedition Verisium & Normal Precursor Tablet
            cases.append((
                "14_expedition_and_tablet",
                "\n--------\n".join([
                    f"{L['cls']}: {bi_cls('Liquid Verisium', lang)}\n{L['rarity']}: {L['r_Currency']}\n{bi_name('Liquid Verisium', lang)}",
                    f"{L['stack']}: 5/100",
                ]),
                {"rarity": "Currency", "base_type_en": "Liquid Verisium", "stack_size": 5},
            ))

            # 15. Normal Precursor Tablet (Breach Tablet)
            cases.append((
                "15_normal_precursor_tablet",
                "\n--------\n".join([
                    f"{L['cls']}: {bi_cls('Breach Tablet', lang)}\n{L['rarity']}: {L['r_Magic']}\n{bi_name('Breach Tablet', lang)}",
                    f"{L['ilvl']}: 79",
                ]),
                {"rarity": "Magic", "base_type_en": "Breach Tablet", "is_tablet": True},
            ))

            # 16. Map Fragment
            cases.append((
                "16_map_fragment",
                "\n--------\n".join([
                    f"{L['cls']}: {bi_cls(map_frag['en'], lang)}\n{L['rarity']}: {L['r_Normal']}\n{map_frag[lang]}",
                ]),
                {"rarity": "Normal", "base_type_en": map_frag["en"]},
            ))

            for cid, text, expected in cases:
                stem = f"{cid}_{fmt}"
                txt_path = ldir / f"{stem}.txt"
                meta_path = ldir / f"{stem}.meta.json"
                txt_path.write_text(text + "\n", encoding="utf-8", newline="\n")
                meta_obj = {
                    "source": "synthetic",
                    "language": lang,
                    "format": fmt,
                    "case_id": cid,
                    "expected": expected,
                }
                meta_path.write_text(json.dumps(meta_obj, ensure_ascii=False, indent=2), encoding="utf-8", newline="\n")
                total_written += 1

                # For zh_cn, auto-derive toolbox-annotated variants using real poe2_price_labels!
                if lang == "zh_cn" and fmt == "ctrl_alt_c":
                    lines = text.splitlines()
                    # Annotate item name line(s) in section 0 with diverse toolbox tags!
                    # Choose annotation style per case index so ALL annotation forms are exhaustively covered:
                    idx_num = int(cid.split("_")[0])
                    ann_lines = list(lines)
                    for li in range(min(4, len(ann_lines))):
                        if ":" in ann_lines[li] or "：" in ann_lines[li] or ann_lines[li].startswith("---"):
                            continue
                        orig_ln = ann_lines[li]
                        if idx_num % 6 == 1:
                            ann_lines[li] = "★★" + pl.format_unique_price_name(orig_ln, "520D", styled_price="<fire>{<gradient:rare>{520D}}")
                        elif idx_num % 6 == 2:
                            ann_lines[li] = pl.format_unique_price_name(orig_ln, "~2.5D", styled_price="<rare>{~2.5D}")
                        elif idx_num % 6 == 3:
                            ann_lines[li] = f"{orig_ln}=<prophecy>{{12C}}"
                        elif idx_num % 6 == 4:
                            ann_lines[li] = f"{orig_ln} <<[1.5D]>>"
                        elif idx_num % 6 == 5:
                            ann_lines[li] = f"[L3] {orig_ln} [<cold>{{4C}}]"
                        else:
                            ann_lines[li] = f"[★] {orig_ln} [15E]"
                    var_text = "\n".join(ann_lines) + "\n"
                    v_stem = f"variant_{cid}_{fmt}"
                    (ldir / f"{v_stem}.txt").write_text(var_text, encoding="utf-8", newline="\n")
                    v_meta = {
                        "source": "synthetic_patch_variant",
                        "derived_from": f"{stem}.txt",
                        "language": lang,
                        "format": fmt,
                        "case_id": cid,
                        "expected": expected,
                    }
                    (ldir / f"{v_stem}.meta.json").write_text(
                        json.dumps(v_meta, ensure_ascii=False, indent=2), encoding="utf-8", newline="\n"
                    )
                    variant_written += 1

    print(f"Generated {total_written} base trilingual fixtures + {variant_written} zh_cn patch-annotation variants under {OUT_ROOT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

# -*- coding: utf-8 -*-
"""Generate & assemble the bundled icon library for POE2 全能助手.

Official game artwork (.webp from extension/public/json/game-icons/) is used for all
game-domain visuals (currencies, rarities, market items, overview rates, 151 SFX rows).
Pure monochrome/brand vector SVGs are strictly reserved for sidebar nav, UI controls,
and the brand logo.

Outputs under assets/icons/:
  brand/logo.svg, nav/*.svg, ui/*.svg, game/*.webp, icon_manifest.json
"""
from __future__ import annotations

import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "icons"
GAME_ICONS_SRC = ROOT / "extension" / "public" / "json" / "game-icons"
SFX_DIR = ROOT / "assets" / "filter" / "AA音效"

# Official .webp files copied from extension/public/json/game-icons/ -> assets/icons/game/
REQUIRED_POE1_WEBPS = (
    "poe1-veiled-chaos.webp",
    "poe1-scarab.webp",
    "poe1-foil.webp",
    "poe1-fusing.webp",
    "poe1-searing.webp",
    "poe1-tangled.webp",
    "poe1-split.webp",
    "poe1-cluster-jewel.webp",
    "poe1-gem-transfigured.webp",
    "poe1-map.webp",
)

CURRENCIES = [
    ("divine", "神圣石", "Divine Orb", "#f2c14e", "game/poe2-divine.webp"),
    ("exalted", "崇高石", "Exalted Orb", "#f2933c", "game/poe2-exalted.webp"),
    ("chaos", "混沌石", "Chaos Orb", "#e2573f", "game/poe2-chaos.webp"),
    ("mirror", "卡兰德的魔镜", "Mirror of Kalandra", "#59d6d0", "game/poe2-mirror.webp"),
    ("annulment", "剥离石", "Orb of Annulment", "#b98cf0", "game/poe2-sanctified.webp"),
    ("vaal", "瓦尔宝珠", "Vaal Orb", "#ff6b6b", "game/poe2-vaal.webp"),
    ("regal", "富豪石", "Regal Orb", "#6fa8ff", "game/poe2-regal.webp"),
    ("alchemy", "点金石", "Orb of Alchemy", "#8fd16a", "game/poe2-alchemy.webp"),
    ("scour", "重铸石", "Orb of Scouring", "#c0c7d1", "game/poe2-foreseeing.webp"),
    ("chance", "机会石", "Orb of Chance", "#7fd6ff", "game/poe2-rarity.webp"),
    ("fracturing", "破溃宝珠", "Fracturing Orb", "#74e0ff", "game/poe2-fracturing.webp"),
    ("essence", "精华", "Essence", "#ff8ad8", "game/poe2-essence.webp"),
    ("jeweller", "工匠石", "Jeweller's Orb", "#d7e3f4", "game/poe2-jeweller.webp"),
    ("artificer", "工匠宝珠", "Artificer's Orb", "#9fd8ff", "game/poe2-artificer.webp"),
    ("prism", "宝石匠的棱镜", "Gemcutter's Prism", "#55e0d4", "game/poe2-gcp.webp"),
    ("whetstone", "磨刀石", "Blacksmith's Whetstone", "#c8ccd4", "game/poe2-whetstone.webp"),
    ("wisdom", "知识卷轴", "Scroll of Wisdom", "#d8c9a8", "game/poe2-wisdom.webp"),
    ("catalyst", "催化剂", "Catalyst", "#d9a066", "game/atlas-breach.webp"),
    ("omen", "预兆", "Omen", "#b489ff", "game/atlas-ritual.webp"),
    ("breach", "裂隙石", "Breachstone", "#c46bff", "game/atlas-breach.webp"),
    ("ritual", "祭祀", "Ritual", "#ff5d7a", "game/atlas-ritual.webp"),
    ("expedition", "远征", "Expedition", "#ffb347", "game/atlas-expedition.webp"),
    ("delirium", "谵妄", "Delirium", "#94a7ff", "game/atlas-delirium.webp"),
    ("waystone", "引路石", "Waystone", "#63c7ff", "game/poe2-waystone.webp"),
    ("tablet", "石板", "Tablet", "#e084b8", "game/atlas-boss.webp"),
    ("gold", "金币", "Gold", "#ffd866", "game/item-coin.webp"),
    ("currency", "通货", "Currency", "#e8b45a", "game/item-coin.webp"),
]

NAV_ICONS = {
    "overview": '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    "filters": '<path d="M4 5h16l-6 7v6l-4 2v-8z"/>',
    "prices": '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v10M9 9.5h6M9 14.5h6"/>',
    "i18n": '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.4 3.8 5.2 3.8 8.5S14.6 18.1 12 20.5c-2.6-2.4-3.8-5.2-3.8-8.5S9.4 5.9 12 3.5z"/>',
    "extension": '<path d="M9 4h6v3a2 2 0 104 0h1v6h-3a2 2 0 100 4h3v3H9v-3a2 2 0 10-4 0H4V7h5V4z"/>',
    "backup": '<path d="M4 12a8 8 0 108-8 8 8 0 00-6 2.7"/><path d="M4 4v4h4"/><path d="M12 8v4l3 2"/>',
    "settings": '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
    "farm": '<path d="M12 3v18M5 8h14M6.5 8l-2.5 5h5zM17.5 8l-2.5 5h5z"/><circle cx="12" cy="12" r="2.2"/>',
    "patch": '<path d="M4 20l4.5-1 9.5-9.5-3-3L8.5 16z"/><path d="M13 5.5l2.5-2.5 5 5-2.5 2.5"/><path d="M7 17l1.5 1.5"/>',
}

UI_ICONS = {
    "close": '<path d="M6 6l12 12M18 6L6 18"/>',
    "pin": '<path d="M9 3h6l-1 6 4 4H6l4-4z"/><path d="M12 13v8"/>',
    "volume": '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9a4 4 0 010 6M18.5 6.5a8 8 0 010 11"/>',
    "play": '<path d="M8 5l11 7-11 7z"/>',
    "refresh": '<path d="M20 12a8 8 0 10-2.3 5.7"/><path d="M20 5v6h-6"/>',
    "folder": '<path d="M3 6h7l2 2h9v11H3z"/>',
    "copy": '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M5 16V5h11"/>',
    "shield": '<path d="M12 3l8 3v6c0 5-3.5 8-8 10-4.5-2-8-5-8-10V6z"/><path d="M9 12l2.5 2.5L15.5 9.5"/>',
    "search": '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/>',
    "palette": '<path d="M12 3a9 9 0 000 18c1.8 0 2-1.4 1.2-2.4-.8-1.1.1-2.6 1.5-2.6H17a4 4 0 004-4c0-5-4-9-9-9z"/><circle cx="7.8" cy="11" r="1.1"/><circle cx="10.5" cy="7.2" r="1.1"/><circle cx="15.2" cy="7.6" r="1.1"/>',
    "download": '<path d="M12 4v11M7.5 11.5L12 16l4.5-4.5"/><path d="M4 20h16"/>',
    "check": '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    "warn": '<path d="M12 4l9.5 16h-19z"/><path d="M12 10v4.5M12 17.3v.2"/>',
    "trash": '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
    "upload": '<path d="M12 16V5M7.5 9.5L12 5l4.5 4.5"/><path d="M4 20h16"/>',
    "drag": '<circle cx="9" cy="6" r="1.4"/><circle cx="15" cy="6" r="1.4"/><circle cx="9" cy="12" r="1.4"/><circle cx="15" cy="12" r="1.4"/><circle cx="9" cy="18" r="1.4"/><circle cx="15" cy="18" r="1.4"/>',
    "lock": '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
    "unlock": '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 017.5-2"/>',
    "external": '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5H5V6h5"/>',
    "book": '<path d="M4 5h7l1 2 1-2h7v14h-7l-1 2-1-2H4z"/><path d="M12 7v14"/>',
    "terminal": '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 10l3 2.5L7 15M12 15h5"/>',
    "clipboard": '<rect x="5" y="5" width="14" height="16" rx="2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6M9 16h4"/>',
    "star": '<path d="M12 3l2.7 5.8 6.3.8-4.6 4.4 1.2 6.2L12 17.2 6.4 20.2l1.2-6.2L3 9.6l6.3-.8z"/>',
}

RARITY = [
    ("normal", "#c8cdd6", "Normal / 普通", "game/poe2-armour.webp"),
    ("magic", "#8888ff", "Magic / 魔法", "game/poe2-weapon.webp"),
    ("rare", "#f0e05a", "Rare / 稀有", "game/poe2-rarity.webp"),
    ("unique", "#e08a2e", "Unique / 传奇", "game/poe2-ring.webp"),
    ("gem", "#4fd6c8", "Gem / 宝石", "game/poe2-gem.webp"),
    ("currency", "#e8b45a", "Currency / 通货", "game/poe2-divine.webp"),
    ("quest", "#8fd16a", "Quest / 任务", "game/atlas-hideout.webp"),
    ("corrupted", "#ff5d5d", "Corrupted / 腐化", "game/item-twice-corrupted.webp"),
]

SFX_CATEGORIES = [
    ("legendary", "传奇", "#f0983e", "game/atlas-unique-map.webp"),
    ("currency", "通货", "#f2c14e", "game/poe2-divine.webp"),
    ("map", "地图", "#63c7ff", "game/poe2-waystone.webp"),
    ("jewel", "珠宝", "#59d6d0", "game/poe2-jewel.webp"),
    ("flask", "药剂", "#ff6b8a", "game/poe2-spirit.webp"),
    ("rune", "符文", "#b489ff", "game/poe2-crafted.webp"),
    ("omen", "预兆", "#c46bff", "game/atlas-ritual.webp"),
    ("essence", "精华", "#ff8ad8", "game/poe2-essence.webp"),
    ("quest", "任务", "#8fd16a", "game/atlas-hideout.webp"),
    ("voice", "语音", "#94a7ff", "game/poe2-rarity.webp"),
    ("high", "高价值", "#ffe08a", "game/poe2-mirror.webp"),
    ("misc", "通用", "#b8c4d6", "game/item-coin.webp"),
]

# Fine-grained official .webp icon selector for every single one of the 151 SFX files
SFX_EXACT_RULES = [
    (["魔镜", "卡兰德"], "game/poe2-mirror.webp", "currency"),
    (["神圣"], "game/poe2-divine.webp", "currency"),
    (["崇高"], "game/poe2-exalted.webp", "currency"),
    (["混沌"], "game/poe2-chaos.webp", "currency"),
    (["瓦尔"], "game/poe2-vaal.webp", "currency"),
    (["富豪"], "game/poe2-regal.webp", "currency"),
    (["点金"], "game/poe2-alchemy.webp", "currency"),
    (["破溃", "破裂"], "game/poe2-fracturing.webp", "currency"),
    (["剥离", "圣化"], "game/poe2-sanctified.webp", "currency"),
    (["机会"], "game/poe2-rarity.webp", "currency"),
    (["重铸", "预见"], "game/poe2-foreseeing.webp", "currency"),
    (["工匠石", "打孔"], "game/poe2-jeweller.webp", "currency"),
    (["工匠宝珠", "巧匠"], "game/poe2-artificer.webp", "currency"),
    (["棱镜"], "game/poe2-gcp.webp", "currency"),
    (["磨刀", "护甲片"], "game/poe2-whetstone.webp", "currency"),
    (["卷轴", "知识"], "game/poe2-wisdom.webp", "currency"),
    (["精华"], "game/poe2-essence.webp", "essence"),
    (["催化", "裂隙"], "game/atlas-breach.webp", "map"),
    (["祭坛", "仪式", "预兆", "驱灵"], "game/atlas-ritual.webp", "omen"),
    (["先祖", "探险", "远征", "日志"], "game/atlas-expedition.webp", "quest"),
    (["惊悸", "谵妄", "精炼", "情绪", "涂油"], "game/atlas-delirium.webp", "essence"),
    (["深渊", "渎灵", "骨"], "game/atlas-abyss.webp", "map"),
    (["神庙", "神殿", "瓦尔密室"], "game/atlas-incursion.webp", "map"),
    (["双瓦", "腐化"], "game/item-twice-corrupted.webp", "legendary"),
    (["石板", "碑牌", "先驱"], "game/atlas-boss.webp", "map"),
    (["首领", "Boss", "头目", "门票", "碎片", "残片", "试炼"], "game/atlas-boss.webp", "map"),
    (["引路石", "地图"], "game/poe2-waystone.webp", "map"),
    (["宝石", "技能", "辅助", "精魂"], "game/poe2-gem.webp", "jewel"),
    (["珠宝"], "game/poe2-jewel.webp", "jewel"),
    (["戒指"], "game/poe2-ring.webp", "jewel"),
    (["项链", "护身符", "咒符"], "game/poe2-amulet.webp", "jewel"),
    (["腰带"], "game/poe2-belt.webp", "jewel"),
    (["手套"], "game/poe2-gloves.webp", "misc"),
    (["靴", "鞋"], "game/poe2-boots.webp", "misc"),
    (["头盔", "头冠"], "game/poe2-helmet.webp", "misc"),
    (["盾", "法器", "聚能"], "game/poe2-shield.webp", "misc"),
    (["护甲", "胸甲", "卓越"], "game/poe2-armour.webp", "misc"),
    (["武器", "弓", "法杖", "长矛", "剑", "斧", "锤", "弩"], "game/poe2-weapon.webp", "misc"),
    (["符文", "灵魂", "核心", "镶嵌", "魂核", "神像"], "game/poe2-crafted.webp", "rune"),
    (["药剂", "药水", "灵药"], "game/poe2-spirit.webp", "flask"),
    (["金币"], "game/item-coin.webp", "currency"),
    (["传奇", "暗金", "神话", "三孔", "两孔", "一孔", "限定", "超级"], "game/atlas-unique-map.webp", "legendary"),
    (["任务", "钥匙", "遗物", "宝匣", "保险箱"], "game/atlas-strongbox.webp", "quest"),
    (["通货"], "game/item-coin.webp", "currency"),
]


def classify_sfx(name: str) -> tuple[str, str]:
    low = name.lower()
    for kws, icon_rel, cat in SFX_EXACT_RULES:
        for kw in kws:
            if kw.lower() in low:
                return cat, icon_rel
    return "misc", "game/item-coin.webp"


def write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="\n")


def sync_official_game_webps() -> int:
    if not GAME_ICONS_SRC.is_dir():
        raise FileNotFoundError(f"Missing official game-icons source directory: {GAME_ICONS_SRC}")
    dst_dir = OUT / "game"
    dst_dir.mkdir(parents=True, exist_ok=True)
    copied = 0
    for src in sorted(GAME_ICONS_SRC.glob("*.webp")):
        nm = src.name
        if nm.startswith(("poe2-", "atlas-", "item-")) or nm in REQUIRED_POE1_WEBPS:
            shutil.copy2(src, dst_dir / nm)
            copied += 1
    return copied


def main() -> int:
    # 1. Remove legacy cartoon SVG directories for game items (keep brand/, nav/, ui/, game/)
    for obsolete in ("currency", "rarity", "sfx"):
        p = OUT / obsolete
        if p.is_dir():
            shutil.rmtree(p)

    # 2. Brand logo SVG + PNG (keep brand/logo.svg & client/web/logo.svg synced; logo-64/128.png are
    #    raster renders of the beige magnifier app icon used by the WebView2 titlebar/sidebar/favicon)
    brand_dir = OUT / "brand"
    brand_dir.mkdir(parents=True, exist_ok=True)
    brand_logo = brand_dir / "logo.svg"
    web_logo = ROOT / "client" / "web" / "logo.svg"
    if not brand_logo.is_file() and web_logo.is_file():
        shutil.copy2(web_logo, brand_logo)
    elif brand_logo.is_file() and not web_logo.is_file():
        shutil.copy2(brand_logo, web_logo)
    for sz in (64, 128):
        assert (brand_dir / f"logo-{sz}.png").is_file(), f"Missing brand logo-{sz}.png"

    # 3. Copy official PoE2 / Atlas / Item .webp icons
    copied_webps = sync_official_game_webps()

    # 4. Build manifest entries pointing currencies, rarities, and all 151 SFX to real official .webp icons
    currency = {}
    for key, cn, en, color, rel in CURRENCIES:
        assert (OUT / rel).is_file(), f"Missing official webp for currency.{key}: {rel}"
        currency[key] = {"file": rel, "zh_cn": cn, "en": en, "color": color}

    # 5. Pure SVG monochrome icons strictly for sidebar nav & UI controls
    nav = {}
    nav_labels = {
        "overview": "总览", "filters": "过滤与 151 项音效", "prices": "物价与查价",
        "i18n": "三语词库与汉化", "extension": "浏览器扩展中心", "backup": "备份与回滚", "settings": "设置与关于",
        "farm": "找货工作台", "patch": "补丁与三项物价",
    }
    for key, body in NAV_ICONS.items():
        svg = (
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" '
            'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + body + "</svg>"
        )
        write_text(OUT / "nav" / f"{key}.svg", svg)
        nav[key] = {"file": f"nav/{key}.svg", "label": nav_labels.get(key, key)}

    ui = {}
    for key, body in UI_ICONS.items():
        svg = (
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" '
            'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + body + "</svg>"
        )
        write_text(OUT / "ui" / f"{key}.svg", svg)
        ui[key] = {"file": f"ui/{key}.svg"}

    rarity = {}
    for key, color, label, rel in RARITY:
        assert (OUT / rel).is_file(), f"Missing official webp for rarity.{key}: {rel}"
        rarity[key] = {"file": rel, "color": color, "label": label}

    cat_map = {c[0]: c for c in SFX_CATEGORIES}
    sfx_files = sorted(p.name for p in SFX_DIR.glob("*.mp3")) if SFX_DIR.exists() else []
    sfx = {}
    counts = {c[0]: 0 for c in SFX_CATEGORIES}
    for fname in sfx_files:
        cat, rel = classify_sfx(fname)
        assert (OUT / rel).is_file(), f"Missing official webp for sfx {fname}: {rel}"
        counts[cat] += 1
        sfx[fname] = {"icon": rel, "category": cat, "color": cat_map[cat][2]}

    manifest = {
        "schema_version": 2,
        "generated_by": "scripts/generate_icon_library.py",
        "brand": {
            "logo": "brand/logo.svg",
            "logo_64": "brand/logo-64.png",
            "logo_128": "brand/logo-128.png",
            "app_icon": "../../client/app_icon.ico",
            "app_icon_png": "../../client/app_icon_256.png",
        },
        "currency": currency,
        "nav": nav,
        "ui": ui,
        "rarity": rarity,
        "sfx_categories": {c[0]: {"label": c[1], "color": c[2], "icon": c[3]} for c in SFX_CATEGORIES},
        "sfx": sfx,
        "stats": {
            "official_webp_count": copied_webps,
            "currency": len(currency),
            "nav": len(nav),
            "ui": len(ui),
            "rarity": len(rarity),
            "sfx": len(sfx),
            "sfx_by_category": counts,
        },
    }
    write_text(OUT / "icon_manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
    print(
        f"[OK] icons synced: official_webp={copied_webps} currency={len(currency)} "
        f"nav={len(nav)} ui={len(ui)} rarity={len(rarity)} sfx={len(sfx)} -> {OUT}"
    )
    print("sfx by category:", counts)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

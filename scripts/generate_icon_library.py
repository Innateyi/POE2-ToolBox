# -*- coding: utf-8 -*-
"""Generate the bundled icon library (pure SVG, zero external deps) for POE2 全能助手.

Outputs under assets/icons/:
  brand/logo.svg, currency/*.svg, nav/*.svg, ui/*.svg, rarity/*.svg, sfx/sfx_###.svg
and assets/icons/icon_manifest.json mapping currency/nav/ui/rarity/151 sound files -> icon files.
"""
from __future__ import annotations

import json
import math
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "icons"
SFX_DIR = ROOT / "assets" / "filter" / "AA音效"

CURRENCIES = [
    ("divine", "神圣石", "Divine Orb", "#f2c14e", "#7a4a12", "divine"),
    ("exalted", "崇高石", "Exalted Orb", "#f2933c", "#6b2c0a", "exalted"),
    ("chaos", "混沌石", "Chaos Orb", "#e2573f", "#4a0f0f", "chaos"),
    ("mirror", "卡兰德的魔镜", "Mirror of Kalandra", "#59d6d0", "#0e4a52", "mirror"),
    ("annulment", "剥离石", "Orb of Annulment", "#b98cf0", "#341a5c", "annul"),
    ("vaal", "瓦尔宝珠", "Vaal Orb", "#ff6b6b", "#560b12", "vaal"),
    ("regal", "富豪石", "Regal Orb", "#6fa8ff", "#17305c", "regal"),
    ("alchemy", "点金石", "Orb of Alchemy", "#8fd16a", "#1d3d14", "alch"),
    ("scour", "重铸石", "Orb of Scouring", "#c0c7d1", "#2f3643", "scour"),
    ("chance", "机会石", "Orb of Chance", "#7fd6ff", "#123a4d", "chance"),
    ("fracturing", "破溃宝珠", "Fracturing Orb", "#74e0ff", "#0c3a4a", "fracture"),
    ("essence", "精华", "Essence", "#ff8ad8", "#54133f", "essence"),
    ("catalyst", "催化剂", "Catalyst", "#d9a066", "#4a2f12", "catalyst"),
    ("omen", "预兆", "Omen", "#b489ff", "#2c1652", "omen"),
    ("breach", "裂隙石", "Breachstone", "#c46bff", "#360f57", "breach"),
    ("ritual", "祭祀", "Ritual", "#ff5d7a", "#4f1020", "ritual"),
    ("expedition", "远征", "Expedition", "#ffb347", "#4d2c08", "expedition"),
    ("delirium", "谵妄", "Delirium", "#94a7ff", "#1c2459", "delirium"),
    ("waystone", "引路石", "Waystone", "#63c7ff", "#0c324a", "waystone"),
    ("tablet", "石板", "Tablet", "#b8c4d6", "#2a3342", "tablet"),
    ("currency", "通货", "Currency", "#e8b45a", "#4f3310", "coin"),
]

# simple geometric glyph bodies drawn in a 64x64 local box (centered around 32,32)
GLYPHS = {
    "coin": '<circle cx="32" cy="32" r="11" fill="none" stroke="currentColor" stroke-width="3"/><path d="M32 24v16M27 28h10M27 36h10" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
    "divine": '<circle cx="32" cy="32" r="12" fill="none" stroke="currentColor" stroke-width="3"/><path d="M32 21l3.2 7.2 7.8.7-5.9 5.2 1.8 7.7L32 37.8 25.1 41.8l1.8-7.7-5.9-5.2 7.8-.7z" fill="currentColor"/>',
    "exalted": '<path d="M32 17l12 15-12 15-12-15z" fill="none" stroke="currentColor" stroke-width="3"/><path d="M32 24l6 8-6 8-6-8z" fill="currentColor"/>',
    "chaos": '<path d="M32 18c8 4 12 9 12 15 0 7-5 13-12 13s-12-6-12-13c0-6 4-11 12-15z" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="32" cy="33" r="4" fill="currentColor"/>',
    "mirror": '<ellipse cx="32" cy="32" rx="13" ry="9" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="32" cy="32" r="4.5" fill="currentColor"/>',
    "annul": '<circle cx="32" cy="32" r="12" fill="none" stroke="currentColor" stroke-width="3"/><path d="M24 32h16" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/>',
    "vaal": '<path d="M32 17l11 9-4 17h-14l-4-17z" fill="currentColor" opacity="0.85"/><path d="M32 17v26M21 26h22" stroke="#1a0b0b" stroke-width="2" opacity="0.5"/>',
    "regal": '<path d="M20 40l3-15 9 7 9-7 3 15z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M20 43h24" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>',
    "alch": '<path d="M27 17h10M29 17v10l-8 12a6 6 0 005 9h12a6 6 0 005-9l-8-12V17" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><circle cx="32" cy="39" r="3" fill="currentColor"/>',
    "scour": '<path d="M24 24l16 16M40 24L24 40" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"/><circle cx="32" cy="32" r="13" fill="none" stroke="currentColor" stroke-width="2.5" opacity="0.6"/>',
    "chance": '<circle cx="32" cy="32" r="12" fill="none" stroke="currentColor" stroke-width="3"/><path d="M26 32a6 6 0 0112 0 6 6 0 01-12 0z" fill="currentColor"/><circle cx="43" cy="22" r="2.5" fill="currentColor"/>',
    "fracture": '<path d="M32 16l9 8-4 6 5 6-5 6-5 6-5-6-5-6 5-6-4-6z" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linejoin="round"/>',
    "essence": '<path d="M32 16c6 7 10 12 10 18a10 10 0 01-20 0c0-6 4-11 10-18z" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="32" cy="34" r="4" fill="currentColor"/>',
    "catalyst": '<path d="M32 18l13 7v14l-13 7-13-7V25z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><circle cx="32" cy="32" r="4" fill="currentColor"/>',
    "omen": '<path d="M18 32c4-7 9-10 14-10s10 3 14 10c-4 7-9 10-14 10s-10-3-14-10z" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="32" cy="32" r="4.5" fill="currentColor"/>',
    "breach": '<path d="M32 15l5 11 11 2-8 8 2 12-10-6-10 6 2-12-8-8 11-2z" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linejoin="round"/>',
    "ritual": '<path d="M32 18a11 11 0 100 22 11 11 0 000-22z" fill="none" stroke="currentColor" stroke-width="3"/><path d="M26 30h3v4h-3zM35 30h3v4h-3z" fill="currentColor"/>',
    "expedition": '<circle cx="32" cy="32" r="12" fill="none" stroke="currentColor" stroke-width="3"/><path d="M32 18l6 14-6 14-6-14z" fill="currentColor"/>',
    "delirium": '<path d="M20 34c4-8 9-12 12-12s8 4 12 12c-4 5-8 8-12 8s-8-3-12-8z" fill="none" stroke="currentColor" stroke-width="3"/><path d="M24 20c2 3 3 5 3 8M40 20c-2 3-3 5-3 8" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>',
    "waystone": '<rect x="21" y="17" width="22" height="30" rx="6" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="32" cy="32" r="5" fill="currentColor"/>',
    "tablet": '<rect x="18" y="21" width="28" height="22" rx="4" fill="none" stroke="currentColor" stroke-width="3"/><path d="M25 28h14M25 34h9" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
}

def currency_svg(key: str, color: str, dark: str, glyph: str) -> str:
    g = GLYPHS.get(glyph, GLYPHS["coin"])
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">'
        f'<defs><radialGradient id="bg" cx="0.35" cy="0.28" r="0.85"><stop offset="0" stop-color="{color}" stop-opacity="0.42"/>'
        f'<stop offset="0.55" stop-color="{dark}" stop-opacity="0.55"/><stop offset="1" stop-color="#07090e" stop-opacity="0.96"/></radialGradient>'
        f'<linearGradient id="rim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{color}"/><stop offset="1" stop-color="{dark}"/></linearGradient></defs>'
        f'<circle cx="32" cy="32" r="29" fill="url(#bg)" stroke="url(#rim)" stroke-width="2.5"/>'
        f'<circle cx="32" cy="32" r="23" fill="none" stroke="{color}" stroke-opacity="0.28" stroke-width="1.5"/>'
        f'<g color="{color}">{g}</g></svg>'
    )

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
    ("normal", "#c8cdd6", "Normal / 普通"),
    ("magic", "#8888ff", "Magic / 魔法"),
    ("rare", "#f0e05a", "Rare / 稀有"),
    ("unique", "#e08a2e", "Unique / 传奇"),
    ("gem", "#4fd6c8", "Gem / 宝石"),
    ("currency", "#e8b45a", "Currency / 通货"),
    ("quest", "#8fd16a", "Quest / 任务"),
    ("corrupted", "#ff5d5d", "Corrupted / 腐化"),
]

SFX_CATEGORIES = [
    ("legendary", "传奇", "#f0983e", "star"),
    ("currency", "通货", "#f2c14e", "coin"),
    ("map", "地图", "#63c7ff", "waystone"),
    ("jewel", "珠宝", "#59d6d0", "gem"),
    ("flask", "药剂", "#ff6b8a", "flask"),
    ("rune", "符文", "#b489ff", "rune"),
    ("omen", "预兆", "#c46bff", "omen"),
    ("essence", "精华", "#ff8ad8", "essence"),
    ("quest", "任务", "#8fd16a", "book"),
    ("voice", "语音", "#94a7ff", "volume"),
    ("high", "高价值", "#ffe08a", "star"),
    ("misc", "通用", "#b8c4d6", "sounds"),
]


def sfx_svg(color: str, glyph: str) -> str:
    # simple badge with waveform bars + category glyph dot
    bars = "".join(
        f'<rect x="{18 + i * 5}" y="{39 - h}" width="3" height="{h}" rx="1.5" fill="{color}"/>'
        for i, h in enumerate([5, 10, 15, 8, 12])
    )
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">'
        f'<defs><radialGradient id="bg" cx="0.35" cy="0.25" r="0.9"><stop offset="0" stop-color="{color}" stop-opacity="0.38"/>'
        f'<stop offset="1" stop-color="#090c12" stop-opacity="0.96"/></radialGradient></defs>'
        f'<circle cx="32" cy="32" r="29" fill="url(#bg)" stroke="{color}" stroke-width="2.2"/>'
        f'{bars}<circle cx="32" cy="17" r="3" fill="{color}"/>'
        f'<path d="M17 49h30" stroke="{color}" stroke-width="2" stroke-linecap="round" opacity="0.65"/></svg>'
    )


def classify_sfx(name: str):
    rules = [
        ("voice", ["唱歌", "曼波", "语音", "说话", "哈基米", "叮咚鸡", "咿呀", "欧内", "奶龙", "大狗", "鸣潮"]),
        ("legendary", ["传奇", "三孔", "两孔", "一孔", "暗金", "神话", "先祖", "完美"]),
        ("currency", ["通货", "神圣", "崇高", "混沌", "魔镜", "剥离", "瓦尔", "富豪", "点金", "重铸", "机会", "破溃", "工匠", "链接", "幻色"]),
        ("map", ["地图", "引路石", "碑牌", "石板", "裂隙", "祭坛", "首领", "Boss", "头目"]),
        ("jewel", ["珠宝", "戒指", "项链", "腰带", "护身符", "咒符"]),
        ("flask", ["药剂", "药水", "灵药"]),
        ("rune", ["符文", "灵魂", "核心", "镶嵌"]),
        ("omen", ["预兆", "征兆"]),
        ("essence", ["精华", "催化", "涂油"]),
        ("quest", ["任务", "钥匙", "遗物", "日志", "宝匣"]),
    ]
    for cat, kws in rules:
        for kw in kws:
            if kw.lower() in name.lower():
                return cat
    return "misc"


def write_text(path: Path, text: str):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="\n")


def main() -> int:
    # brand
    brand_dir = OUT / "brand"
    brand_dir.mkdir(parents=True, exist_ok=True)
    logo_src = ROOT / "logo.svg"
    if logo_src.exists():
        shutil.copyfile(logo_src, brand_dir / "logo.svg")

    currency = {}
    for key, cn, en, color, dark, glyph in CURRENCIES:
        write_text(OUT / "currency" / f"{key}.svg", currency_svg(key, color, dark, glyph))
        currency[key] = {"file": f"currency/{key}.svg", "zh_cn": cn, "en": en, "color": color}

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
    for key, color, label in RARITY:
        svg = (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">'
            f'<path d="M16 2l11 6v9c0 6-5 10-11 13C10 27 5 23 5 17V8z" fill="{color}" fill-opacity="0.2" stroke="{color}" stroke-width="2"/>'
            f'<circle cx="16" cy="16" r="4" fill="{color}"/></svg>'
        )
        write_text(OUT / "rarity" / f"{key}.svg", svg)
        rarity[key] = {"file": f"rarity/{key}.svg", "color": color, "label": label}

    # sound files -> icon mapping
    cat_map = {c[0]: c for c in SFX_CATEGORIES}
    sfx_files = sorted(p.name for p in SFX_DIR.glob("*.mp3")) if SFX_DIR.exists() else []
    # de-dup identical icons: one svg per category (12 files) keeps the bundle tiny, manifest maps all 151 files.
    sfx_cat_icons = {}
    for cat, cn, color, glyph in SFX_CATEGORIES:
        fname = f"sfx_{cat}.svg"
        write_text(OUT / "sfx" / fname, sfx_svg(color, glyph))
        sfx_cat_icons[cat] = f"sfx/{fname}"
    sfx = {}
    counts = {c[0]: 0 for c in SFX_CATEGORIES}
    for fname in sfx_files:
        cat = classify_sfx(fname)
        counts[cat] += 1
        sfx[fname] = {"icon": sfx_cat_icons[cat], "category": cat, "color": cat_map[cat][2]}

    manifest = {
        "schema_version": 1,
        "generated_by": "scripts/generate_icon_library.py",
        "brand": {"logo": "brand/logo.svg", "app_icon": "../../client/app_icon.ico", "app_icon_png": "../../client/app_icon_256.png"},
        "currency": currency,
        "nav": nav,
        "ui": ui,
        "rarity": rarity,
        "sfx_categories": {c[0]: {"label": c[1], "color": c[2], "icon": sfx_cat_icons[c[0]]} for c in SFX_CATEGORIES},
        "sfx": sfx,
        "stats": {"currency": len(currency), "nav": len(nav), "ui": len(ui), "rarity": len(rarity), "sfx": len(sfx), "sfx_by_category": counts},
    }
    write_text(OUT / "icon_manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
    print(f"[OK] icons generated: currency={len(currency)} nav={len(nav)} ui={len(ui)} rarity={len(rarity)} sfx={len(sfx)} -> {OUT}")
    print("sfx by category:", counts)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
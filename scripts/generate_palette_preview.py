#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成 reports/filter_palette_preview.html —— 91 组样式 × 三调色板（neversink 默认 / vivid / velvet）× 暗黑地图模拟预览。"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CFG = ROOT / "assets" / "filter" / "filter_config.json"
OUT = ROOT / "reports" / "filter_palette_preview.html"

TAGS = {"cold": (136, 200, 255), "prophecy": (181, 75, 255), "rare": (255, 255, 119), "fire": (185, 113, 35)}

GROUPS = [
    ("T0 定价通货（!apex_stier: t0_mega / t0_divine）", lambda k: k.startswith("t0_") and k not in ("t0_unique",)),
    ("征服者赛季通货与维金（!xeno_a~d）", lambda k: k in ("t1_season", "t2_season", "t3_season", "t4_verisium")),
    ("T1 定价通货与材料（!currency_a / !fragments_a，5C–1D）", lambda k: k.startswith("t1_") and not k.endswith(("season", "unique_high", "unique_exceptional", "exceptional", "double_corrupt", "fractured", "jewellery_breach", "jewellery_kalandra", "jewellery_mist", "tablet_unique", "trial_top", "jewel_timelost"))),
    ("T2 定价通货与材料（!currency_b / !fragments_b / 裂片，1C–5C）", lambda k: k.startswith("t2_") and not k.endswith(("season", "unique_mid", "base82", "base81", "alwaysshow", "chance_base", "id_double_t1", "waystone_special", "waystone_top", "tablet", "trial", "charm", "wombgift"))),
    ("T3 崇高/常规小通货与裂片（!currency_c/d/e / !fragments_splinter4）", lambda k: k.startswith("t3_") and not k.endswith(("season", "rare_id", "rare_regular", "magic_id", "waystone_mid", "waystone_low", "relic", "jewel", "jewel_magic", "flask"))),
    ("暗金梯队（!apex / !uniques_a / !uniques_exceptional / !uniques_x / !uniques_b）", lambda k: k in ("t0_unique", "t1_unique_high", "t1_unique_exceptional", "t2_unique_mid", "t3_unique")),
    ("卓越 / 双瓦 / 裂界 / 做装底材（!exotics / !itemproperty）", lambda k: k in ("t1_exceptional", "t1_double_corrupt", "t1_fractured", "t2_base82", "t2_base81", "t2_alwaysshow", "t2_chance_base")),
    ("首饰 / 鉴定 / 四阶引路石 / 碑牌 / 试炼", lambda k: k in ("t1_jewellery_breach", "t1_jewellery_kalandra", "t1_jewellery_mist", "t2_id_double_t1", "t3_rare_id", "t3_rare_regular", "t3_magic_id", "t2_waystone_special", "t2_waystone_top", "t3_waystone_mid", "t3_waystone_low", "t1_tablet_unique", "t2_tablet", "t1_trial_top", "t2_trial")),
    ("珠宝 / 遗物 / 药剂咒符 / 赠礼 / 任务 / 金币", lambda k: k in ("t3_relic", "t1_jewel_timelost", "t3_jewel", "t3_jewel_magic", "t2_charm", "t3_flask", "t2_wombgift", "t4_quest", "t4_gold_huge", "t4_gold", "t4_gold_small", "t4_gear_campaign")),
]

SAMPLE = {
    "t0_mega": "卡兰德的魔镜", "t0_divine": "神圣石", "t1_currency": "剥离石", "t2_currency": "混沌石",
    "t3_currency_mid": "崇高石", "t3_currency": "瓦尔宝珠", "t3_quality_curr": "宝石匠的棱镜", "t3_currency_dim": "富豪石",
    "t1_season": "血瓶·主权铁", "t2_season": "原初血石", "t3_season": "猩红铁", "t4_verisium": "维金",
    "t2_splinter_stack": "裂隙碎片 ×5", "t3_splinter": "裂隙碎片",
    "t0_unique": "猎首", "t1_unique_high": "稀有传奇", "t1_unique_exceptional": "双瓦/多孔传奇", "t2_unique_mid": "高级传奇", "t3_unique": "普通暗金",
    "t1_exceptional": "卓越三孔装备", "t1_double_corrupt": "双瓦装备", "t2_base82": "82+ 顶级白底",
    "t2_base81": "81+ 经济白底", "t2_waystone_special": "T16/特殊引路石", "t2_waystone_top": "T15 引路石",
    "t3_waystone_mid": "T12–14 引路石", "t3_waystone_low": "T1–11 引路石", "t1_tablet_unique": "传奇裂隙石板", "t2_tablet": "先驱石板",
    "t3_relic": "中型遗物", "t1_jewel_timelost": "失落珠宝", "t3_jewel": "稀有珠宝", "t3_jewel_magic": "魔法珠宝",
    "t3_rare_id": "高阶鉴黄/首饰", "t3_rare_regular": "常规黄装", "t3_magic_id": "鉴蓝装备",
    "t2_charm": "80+ 咒符/82+ 药剂", "t3_flask": "品质/开荒药剂", "t2_wombgift": "孕育赠礼", "t4_quest": "任务道具/迷宫钥匙",
    "t4_gold_huge": "金币 ×5000", "t4_gold": "金币 ×2000", "t4_gold_small": "金币 ×300", "t4_gear_campaign": "开荒白装",
}


def lum(rgb):
    def ch(c):
        x = c / 255.0
        return x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4
    return 0.2126 * ch(rgb[0]) + 0.7152 * ch(rgb[1]) + 0.0722 * ch(rgb[2])


def cr(a, b):
    l1, l2 = lum(a), lum(b)
    if l1 < l2:
        l1, l2 = l2, l1
    return (l1 + 0.05) / (l2 + 0.05)


def rgb(s):
    v = [int(x) for x in str(s).split()[:3]]
    return (v[0], v[1], v[2])


def price_tag_for(st, text_rgb):
    pt = str(st.get("price_tier") or "")
    if not st.get("priced_safe"):
        return None, None
    if pt in ("t0_mega", "t0_divine"):
        return " [12D]", text_rgb
    if pt == "t1":
        return " [3D]", text_rgb
    if pt == "t2":
        return " [3C]", text_rgb
    if pt == "t3":
        return " [9E]", text_rgb
    return "", text_rgb


def build() -> str:
    cfg = json.loads(CFG.read_text(encoding="utf-8"))
    palettes = cfg.get("palettes") or {"neversink": cfg["palette"]}
    default_pal = str(cfg.get("default_palette") or "neversink").strip().lower()
    if default_pal not in palettes:
        default_pal = next(iter(palettes))
    # 展示顺序：默认方案在前，其余按配置顺序
    pal_order = [default_pal] + [p for p in palettes if p != default_pal]
    palettes = {p: palettes[p] for p in pal_order}
    order = list(palettes.get("vivid", next(iter(palettes.values()))).keys())
    grouped: list[tuple[str, list[str]]] = []
    used: set[str] = set()
    for title, pred in GROUPS:
        keys = [k for k in order if k not in used and pred(k)]
        if keys:
            grouped.append((title, keys))
            used.update(keys)
    rest = [k for k in order if k not in used]
    if rest:
        grouped.append(("其他样式", rest))

    cards_by_palette = {}
    for pname, pal in palettes.items():
        cards = []
        for gtitle, keys in grouped:
            cards.append(f'<h2 class="grp">{gtitle}</h2><div class="grid">')
            for k in keys:
                st = pal.get(k)
                if not isinstance(st, dict):
                    continue
                tx, bd, bg = rgb(st["text"]), rgb(st["border"]), rgb(st["bg"])
                size = int(st.get("size", 38))
                tc = cr(tx, bg)
                wc = cr((255, 255, 255), bg)
                sep = sum((bd[i] - bg[i]) ** 2 for i in range(3)) ** 0.5
                tag, tag_rgb = price_tag_for(st, tx)
                name = SAMPLE.get(k, k)
                tag_html = f'<span style="color:rgb({tag_rgb[0]},{tag_rgb[1]},{tag_rgb[2]})">{tag}</span>' if tag else ""
                px = max(15, min(28, int(size * 0.56)))
                badge = '<span class="badge priced">可定价</span>' if st.get("priced_safe") else '<span class="badge free">常规</span>'
                cards.append(
                    f'<div class="cell"><div class="label" style="color:rgb({tx[0]},{tx[1]},{tx[2]});background:rgb({bg[0]},{bg[1]},{bg[2]});'
                    f'border:3px solid rgb({bd[0]},{bd[1]},{bd[2]});font-size:{px}px;">{name}{tag_html}</div>'
                    f'<div class="meta"><b>{k}</b> {badge}<br/>text <i style="background:rgb({tx[0]},{tx[1]},{tx[2]})"></i> {st["text"]} · '
                    f'border <i style="background:rgb({bd[0]},{bd[1]},{bd[2]})"></i> {st["border"]} · bg {st["bg"]} · {size}pt<br/>'
                    f'对比度 正文/价格/底 <b class="{"ok" if tc >= 4.5 else "bad"}">{tc:.2f}</b> · 边框色距 <b class="{"ok" if sep >= 48 else "bad"}">{sep:.0f}</b></div></div>'
                )
            cards.append("</div>")
        cards_by_palette[pname] = "\n".join(cards)

    legend = (
        '<span><i style="background:rgb(255,255,255)"></i>!apex_stier 白底红字</span>'
        '<span><i style="background:rgb(245,105,90)"></i>!currency_a/b 珊瑚白/黑字</span>'
        '<span><i style="background:rgb(245,139,87)"></i>!currency_c 蜜桃橙黑字</span>'
        '<span><i style="background:rgb(240,180,100)"></i>!currency_d 暖金褐黑字</span>'
        '<span><i style="background:rgb(28,55,135)"></i>!xeno 征服者钴蓝系</span>'
        '<span><i style="background:rgb(220,0,255)"></i>!fragments 碎片/碑牌/裂片紫</span>'
        '<span><i style="background:rgb(188,96,37)"></i>!uniques 暗金褐/青绿框</span>'
        '<span><i style="background:rgb(235,235,235)"></i>!maps 四阶引路石</span>'
    )
    data_js = json.dumps(cards_by_palette, ensure_ascii=False).replace("</", "<\\/")
    return f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>POE2 过滤器配色预览 · {cfg.get('version','')}（neversink / vivid / velvet）</title>
<style>
  :root {{ color-scheme: dark; }}
  body {{ margin:0; background:#0b0d11; color:#e8ecf3; font-family:"Shiwei Pearl SC","Microsoft YaHei UI","Segoe UI",sans-serif; }}
  header {{ padding:18px 24px 10px; border-bottom:1px solid rgba(232,180,90,.25); background:linear-gradient(180deg,rgba(232,180,90,.12),transparent); }}
  h1 {{ margin:0 0 6px; font-size:20px; color:#ffd98a; }}
  .sub {{ color:#96a0b3; font-size:12.5px; }}
  .tabs {{ margin-top:12px; display:flex; gap:8px; flex-wrap:wrap; }}
  .tab {{ padding:6px 16px; border-radius:999px; border:1px solid rgba(232,180,90,.35); background:rgba(255,255,255,.05); color:#e8ecf3; cursor:pointer; font-size:13px; }}
  .tab.active {{ background:linear-gradient(180deg,#f6cd78,#d99f3f); color:#1c1406; font-weight:800; border-color:#f3c66c; }}
  .legend {{ margin-top:10px; display:flex; gap:14px; flex-wrap:wrap; font-size:12px; color:#b9c4d6; }}
  .legend i {{ display:inline-block; width:12px; height:12px; border-radius:3px; margin-right:5px; vertical-align:-1px; border:1px solid rgba(255,255,255,.25); }}
  main {{ padding:16px 24px 40px; }}
  /* 模拟 POE2 偏暗地图地面：暗土/暗苔绿斑驳背景 + 暗角 */
  .ground {{ border-radius:14px; padding:8px 14px 18px; border:1px solid rgba(232,180,90,.25);
    background:
      radial-gradient(600px 240px at 18% 12%, rgba(96,88,54,.42), transparent 62%),
      radial-gradient(520px 260px at 82% 40%, rgba(44,66,48,.5), transparent 64%),
      radial-gradient(460px 220px at 40% 88%, rgba(86,58,40,.42), transparent 66%),
      repeating-linear-gradient(118deg, rgba(255,255,255,.022) 0 9px, rgba(0,0,0,.03) 9px 19px),
      linear-gradient(160deg, #171a14 0%, #1f2319 42%, #141712 100%);
    box-shadow: inset 0 0 120px rgba(0,0,0,.75);
  }}
  .grp {{ font-size:14px; color:#ffd98a; margin:18px 0 8px; border-left:3px solid #e8b45a; padding-left:8px; }}
  .grid {{ display:grid; grid-template-columns:repeat(auto-fill,minmax(310px,1fr)); gap:10px; }}
  .cell {{ background:rgba(8,10,14,.66); border:1px solid rgba(255,255,255,.07); border-radius:10px; padding:9px 10px; }}
  .label {{ display:inline-block; max-width:100%; padding:3px 10px 4px; border-radius:3px; font-weight:800; letter-spacing:.2px; line-height:1.25;
    text-shadow:0 1px 2px rgba(0,0,0,.55); font-family:"Fontin","Cambria","Times New Roman",serif; white-space:nowrap; }}
  .meta {{ margin-top:7px; font-size:10.5px; color:#9aa6ba; line-height:1.65; }}
  .meta b {{ color:#d7deea; }}
  .meta i {{ display:inline-block; width:10px; height:10px; border-radius:2px; vertical-align:-1px; margin:0 2px 0 3px; border:1px solid rgba(255,255,255,.3); }}
  .badge {{ font-size:10px; padding:0 6px; border-radius:999px; margin-left:5px; font-weight:700; }}
  .badge.priced {{ background:rgba(232,180,90,.2); color:#ffd98a; }}
  .badge.free {{ background:rgba(111,168,255,.18); color:#9cc2ff; }}
  .ok {{ color:#62d97a; }} .bad {{ color:#ff6b6b; }}
  .hidden {{ display:none; }}
  .note {{ font-size:12px; color:#96a0b3; line-height:1.7; margin:10px 0 0; }}
  .note b {{ color:#ffd98a; }}
</style></head>
<body>
<header>
  <h1>POE2 全能助手 · 过滤器配色方案预览（版本 {cfg.get('version','')}）</h1>
  <div class="sub">91 组样式 × 三调色板（neversink 官方 1.0 还原版 默认 / vivid 鲜艳高亮 v4.0 / velvet 经典丝绒）× 暗黑地图地面模拟渲染；价格后缀为清晰 <code>[D/C/E]</code> 简写并自适应继承标签前景色。</div>
  <div class="tabs">
    <button class="tab" data-p="neversink">neversink · 官方 1.0 还原版（默认）</button>
    <button class="tab" data-p="vivid">vivid · 鲜艳高亮 v4.0</button>
    <button class="tab" data-p="velvet">velvet · 经典丝绒</button>
    <button class="tab active" data-p="both">并排对比（三方案）</button>
  </div>
  <div class="legend">{legend}</div>
</header>
<main>
  <div class="ground">
    <p class="note">验证目标：<b>neversink 全部 91 槽位 100% 严格对齐官方 NeverSink PoE2 1.0（ER174xSj）标准视觉规范</b>（零偏色、零异色边框、零非官方图标，含征服者钴蓝 <code>!xeno</code>、紫风筝裂片、青绿框紫星特殊暗金、四阶引路石、四档金币等）；<b>vivid 全部 91 槽位正文对比度 ≥ 4.2 且边框色距 ≥ 48</b>。字号阶梯保持 45 &gt; 43 &gt; 42 &gt; 40 &gt; 39 &gt; 37。</p>
    <div id="viewBoth">
      <h2 style="font-size:13px;color:#ffd98a;margin:14px 0 0;">★ neversink · 经典优化版（默认）</h2>
      <div id="pv-neversink"></div>
      <h2 style="font-size:13px;color:#62d97a;margin:28px 0 0;">vivid · 鲜艳高亮 v4.0</h2>
      <div id="pv-vivid"></div>
      <h2 style="font-size:13px;color:#9cc2ff;margin:28px 0 0;">velvet · 经典丝绒</h2>
      <div id="pv-velvet"></div>
    </div>
    <div id="viewSingle" class="hidden"></div>
  </div>
</main>
<script>
  var CARDS = {data_js};
  var tabs = document.querySelectorAll('.tab');
  function showPalette(p) {{
    for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle('active', tabs[i].getAttribute('data-p') === p);
    var both = document.getElementById('viewBoth');
    var single = document.getElementById('viewSingle');
    if (p === 'both') {{
      both.classList.remove('hidden'); single.classList.add('hidden');
    }} else {{
      both.classList.add('hidden'); single.classList.remove('hidden');
      single.innerHTML = '<div class="ground" style="border:0;padding:0;box-shadow:none;">' + CARDS[p] + '</div>';
    }}
  }}
  document.getElementById('pv-neversink').innerHTML = CARDS.neversink;
  document.getElementById('pv-vivid').innerHTML = CARDS.vivid;
  document.getElementById('pv-velvet').innerHTML = CARDS.velvet;
  for (var i = 0; i < tabs.length; i++) tabs[i].addEventListener('click', function () {{ showPalette(this.getAttribute('data-p')); }});
</script>
</body></html>
"""


def main() -> int:
    html = build()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(html, encoding="utf-8", newline="\n")
    print(f"[OK] preview written: {OUT} ({OUT.stat().st_size / 1024:.1f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
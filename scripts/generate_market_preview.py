"""Render the actual AA_3 rules and current embedded price snapshot as an offline proof."""
import base64
from html import escape
from io import BytesIO
import json
from pathlib import Path
import sys
import tempfile

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from core import price_engine
from core.filter_vendor import build_filters, validate_filters

NAMES = ["Mirror of Kalandra", "Perfect Chaos Orb", "Orb of Annulment",
         "Orb of Chance", "Uul-Netol's Catalyst", "Blacksmith's Whetstone"]
BANDS = ["≥ 3D", "1D 至 3D", "5C 至 1D", "1C 至 5C", "0.25C 至 1C", "低于 0.25C"]


def main():
    cfg = json.loads((ROOT / "assets/filter/filter_config.json").read_text("utf-8"))
    ctx = build_filters.load_prices(cfg, snapshot_only=True)
    labels = price_engine.price_patch_mod
    rates = labels.compute_price_color_thresholds([], ctx["divine_exalted"], ctx["chaos_exalted"])
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp)
        report = build_filters.build_all_filters(snapshot_only=True, out_dir=out, quiet=True)
        _, _, rules = validate_filters.parse_filter(next(out.glob("AA_3_*.filter")))

    def tag(rule, label):
        fields = {a.split()[0]: a.split()[1:] for a in rule.actions}

        def color(key):
            return "rgb(" + ",".join(fields["Set" + key + "Color"][:3]) + ")"

        size = int(fields["SetFontSize"][0]) * .64
        return (f'<span class="tag" style="background:{color("Background")};color:{color("Text")};'
                f'border-color:{color("Border")};font-size:{size}px">{label}</span>')

    def price_label(name):
        item = ctx["by_en"][name]
        rank = report["item_ranks"][name]
        price = item["price_str"]
        styled = labels.format_colored_price(price, rates)
        css = styled[1:styled.index(">")]
        assert css == "rgb(" + ",".join(map(str, bytes.fromhex(cfg["price_colors"][rank]))) + ")"
        assert "<rgb(" not in item["cn"]
        cn = escape(item["cn"])
        label = f'{cn} [<em style="color:{css}">{escape(price)}</em>]'
        return label, css, rank

    sample_text = []

    def sample(label, name, cls="Stackable Currency", **props):
        item = {"Class": cls, "BaseType": name, "StackSize": 1, **props}
        rule = next(b for b in rules if validate_filters.match_block(b, item))
        assert rule.action == "Show"
        if name in ctx["by_en"]:
            sample_text.append(ctx["by_en"][name]["cn"])
            label = price_label(name)[0]
        else:
            sample_text.append(label)
        return tag(rule, label)

    drops = [
        sample("神圣石", "Divine Orb"), sample("混沌石", "Chaos Orb"), sample("崇高石", "Exalted Orb"),
        *(sample(f"{n} 金币", "Gold", StackSize=n) for n in (500, 2000, 5000)),
    ]
    other = [
        sample("裂隙碎片", "Breach Splinter"),
        sample("蓝玉", "Sapphire", "Jewels", Rarity="Magic"),
        sample("红玉", "Ruby", "Jewels", Rarity="Rare"),
        sample("未切割的技能宝石（等级 19）", "Uncut Skill Gem (Level 19)", "Uncut Skill Gems", GemLevel=19),
        sample("引路石（阶级 16）", "Waystone (Tier 16)", "Waystones"),
    ]
    rows = []
    for name in NAMES:
        rule = next(b for b in rules if b.action == "Show" and not any(c.startswith("StackSize") for c in b.conds)
                    and any(c.startswith("BaseType == ") and f'"{name}"' in c for c in b.conds))
        label, css, rank = price_label(name)
        rows.append(f"""<section><div class="band"><b style="background:{css}"></b>{BANDS[5-rank]}</div>
        <div>{tag(rule, label)}</div>
        <div class="stash">{label}</div></section>""")
    font = TTFont(ROOT / "assets/fonts/ShiweiPearlSC-Regular.ttf", recalcTimestamp=False)
    sub = subset.Subsetter()
    sub.populate(text="0123456789:.DCE []♥" + "".join(sample_text) + "".join(ctx["by_en"][k]["cn"] for k in NAMES))
    sub.subset(font)
    buf = BytesIO()
    font.flavor = "woff"
    font.save(buf)
    data = base64.b64encode(buf.getvalue()).decode()
    doc = """<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>AA_3 异界进阶 · 掉落预览</title><style>
@font-face{font-family:pearl;src:url(data:font/woff;base64,FONTDATA)}
*{box-sizing:border-box}body{margin:0;background:#101114;color:#f4ede1;font:16px/1.5 'Microsoft YaHei',sans-serif}
main{width:min(1060px,94%);margin:36px auto}header,footer{display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap}
small{font:600 13px/1.6 sans-serif;color:#d3af76;letter-spacing:2px}h1{font-size:30px;margin:6px 0 18px}
article{display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:10px 0 12px}article+article{padding:0 0 18px}
section,.head{display:grid;grid-template-columns:18% 47% 35%;align-items:center;border-bottom:1px solid #373537;min-height:79px}
.head{background:#272728;color:#c3b9a8;min-height:42px;font-size:14px}
section>div,.head>div{padding-left:22px}.band{font-size:16px;color:#d1cfca}b{display:inline-block;width:8px;height:14px;margin-right:10px}
.tag,.stash,#clock{font-family:pearl,sans-serif}.tag{display:inline-block;border:2px solid;line-height:1.28;padding:1px 10px}
.stash{font-size:24px;color:#edce9c}em{font-style:normal}
footer{padding:24px 0;color:#bcb3a5}aside{display:flex;align-items:center;gap:15px}
#clock{font-size:29px;line-height:28px;height:28px;width:60px;text-align:center;color:#ffcd81;background:#32291f;overflow:hidden}
button{font:inherit;background:#272526;color:#ecce9f;border:1px solid #77664d;padding:6px 14px;cursor:pointer}
button:hover{border-color:#f5ce8b}.rates{font-size:15px;color:#c2b8aa;text-align:right}
@media(max-width:900px){section,.head{grid-template-columns:28% 72%}.stash,.head div:last-child{display:none}.tag{font-size:clamp(15px,3.8vw,26px)!important}.band{font-size:13px}section>div,.head>div{padding-left:4px}}
</style><main><header><div><small>POE2 &nbsp; / &nbsp; AA_3 &nbsp; · &nbsp; 异界进阶</small><h1>掉落与标价预览</h1></div>
<div class="rates">RATES<br>STAMP</div></header>
<article>DROPS</article><article>EQUIPMENT</article>
<div class="head"><div>单件价值</div><div>地面标签</div><div>仓库深色背景</div></div>
ROWS
<footer><aside><span id="clock">13:25</span><button type="button" onclick="cycle()">切换时刻</button></aside>
<div>2560 × 1440 时钟模拟 · 实际位置与裁切需进游戏确认</div></footer>
<script>let i=0;function cycle(){document.getElementById('clock').textContent=['13:25','11:11','20:58','23:59','00:00'][++i%5]}</script></main></html>"""
    doc = doc.replace("EQUIPMENT", "".join(other)).replace("DROPS", "".join(drops)).replace("FONTDATA", data).replace("ROWS", "".join(rows)).replace("STAMP", ctx["fetched_at"].replace("T", " "))
    doc = doc.replace("RATES", f"1D ≈ {ctx['divine_chaos']:.1f}C ≈ {ctx['divine_exalted']:g}E")
    (ROOT / "reports").mkdir(exist_ok=True)
    (ROOT / "reports/market_preview.html").write_text(doc, encoding="utf-8")


if __name__ == "__main__":
    main()


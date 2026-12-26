"""Build the interactive preview from the same five generated filters as the game."""
import base64
from io import BytesIO
import json
from pathlib import Path
import sys
import tempfile

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from core.filter_vendor import build_filters, validate_filters

ROWS = [
    [('神圣石', 'Divine Orb'), ('剥离石', 'Orb of Annulment')],
    [('混沌石', 'Chaos Orb'), ('机会石', 'Orb of Chance'), ('瓦尔宝珠', 'Vaal Orb')],
    [('崇高石', 'Exalted Orb'), ('磨刀石', "Blacksmith's Whetstone"), ('裂隙碎片', 'Breach Splinter', 3)],
    [('蓝玉', 'Sapphire', 1, 'Jewels', 'Magic'), ('维金', 'Verisium', 31), ('点金石', 'Orb of Alchemy')],
    [('引路石（阶级 15）', 'Waystone (Tier 15)', 1, 'Waystones'), ('金币', 'Gold', 850), ('崇高石', 'Exalted Orb', 3)],
    [('嘶语催化剂', 'Sibilant Catalyst', 2), ('红玉', 'Ruby', 1, 'Jewels', 'Rare')],
    [('维金', 'Verisium', 150), ('引路石（阶级 12）', 'Waystone (Tier 12)', 1, 'Waystones'), ('金币', 'Gold', 5000)],
    [('增幅石', 'Orb of Augmentation'), ('引路石（阶级 6）', 'Waystone (Tier 6)', 1, 'Waystones'), ('护甲片', "Armourer's Scrap")],
    [('蜕变石碎片', 'Transmutation Shard'), ('金币', 'Gold', 120)],
]


def sample(rules, ctx, name, base, count=1, group="Stackable Currency", rarity="Normal"):
    item = dict(Class=group, BaseType=base, StackSize=count, Rarity=rarity, AreaLevel=80)
    rule = next(b for b in rules if validate_filters.match_block(b, item))
    if count > 1:
        name = f"{count} " + name if base == "Gold" else f"{count}x " + name
    result = dict(name=name, reason=rule.title)
    if rule.action == 'Show':
        fields = {a.split()[0]: a.split()[1:] for a in rule.actions}
        def color(tag):
            return '#' + bytes(map(int, fields['Set'+tag+'Color'][:3])).hex()
        size = int(fields['SetFontSize'][0]) * .69
        result["css"] = (f"--fill:{color('Background')};--ink:{color('Text')};"
                         f"--rim:{color('Border')};--size:{size:.2f}px")
        result["price"] = ctx['by_en'].get(base, {}).get('price_str')
        if fields.get('PlayEffect', [''])[0] in ('Red', 'Orange') and base != 'Gold':
            result["beam"] = fields["PlayEffect"][0].lower()
    return result


def build():
    cfg = json.loads((ROOT / 'assets/filter/filter_config.json').read_text('utf8'))
    ctx = build_filters.load_prices(cfg, snapshot_only=True)
    tiers = []
    with tempfile.TemporaryDirectory() as folder:
        build_filters.build_all_filters(snapshot_only=True, out_dir=Path(folder), quiet=True)
        for spec in cfg['tiers']:
            rules = validate_filters.parse_filter(Path(folder) / spec['filename'])[2]
            rows = [[sample(rules, ctx, *item) for item in row] for row in ROWS]
            tiers.append(dict(title=spec['slug'].split('_')[1], desc=spec['desc'], rows=rows))
    template = Path(__file__).with_name('filter_preview.tpl').read_text('utf8')
    data = json.dumps(tiers, ensure_ascii=False).replace('<', r'\u003c')
    doc = template.replace('~DATA~', data).replace('~STAMP~', ctx['fetched_at']).replace('~PRICE~', cfg['price_colors'][0])
    font = TTFont(ROOT / 'assets/fonts/ShiweiPearlSC-Regular.ttf', recalcTimestamp=False)
    subsetter = subset.Subsetter()
    subsetter.populate(text=doc)
    subsetter.subset(font)
    buf = BytesIO()
    font.flavor = 'woff'
    font.save(buf)
    return doc.replace('~FONT~', base64.b64encode(buf.getvalue()).decode())


if __name__ == '__main__':
    out = ROOT / 'reports/filter_palette_preview.html'
    out.parent.mkdir(exist_ok=True)
    out.write_text(build(), encoding='utf8')

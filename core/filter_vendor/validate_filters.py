#!/usr/bin/env python3
r"""
POE2 1.0 AA 混合掉落过滤器全自动校验与模拟掉落引擎 (v3.0)

校验项:
  1. 编码与格式：UTF-8 无 BOM、LF 换行、单文件 < 400 KB。
  2. PoE2 语法规范：引号闭合、运算符空格、无未加引号词元、SetFontSize 18..45、
     合法 RGB(A)、合法 MinimapIcon / PlayEffect 配色与图形。
  3. 本地简体中文语音规范：禁止严格 `CustomAlertSound`、禁止 `PlayAlertSound` 与
     `CustomAlertSoundOptional` 叠加双响、全块强制 `DisableDropSound`、
     校验 `AA音效/<中文>.mp3` 存在且非空、音量在 1..300 校准区间，并统计 5 档总音频覆盖率。
  4. 1.0.0c/1.0.1a 官方词条校验：所有 `BaseType ==` 词条均存在于 `item_metadata_map.json`，
     且杜绝合金 (`Alloy`) 误归入 `Augment`、瓦尔虹吸者误归入 `Stackable Currency`。
  5. 实色价值阶梯与自适应 `[价格]` 可读性审计：
     - 所有 Show 块 Alpha 255、字号 36..45、正文与背景对比度 >= 4.2；
     - 所有可定价 Show 块正文与 `[价格]` 后缀统一继承高对比 `SetTextColor`（自适应白底红字 / 亮底黑字 / 深底白字），要求对比度 >= 4.5；
     - 视觉层级防回归门禁：魔镜/神圣石必须为 45 号不透明高光填充（max RGB >= 180），并严格大于剥离石(42) > 混沌石(40) > 崇高石(38)。
  6. 规则卫生与性能：零死 `Hide + HasExplicitMod`、轻量干净 `Hide` 块（实黑底 28..36pt）、
     零隐藏块重复遮蔽（检测后续合并 Hide 中的死条目）。
  7. 确定性模拟掉落回归测试：覆盖 5 档核心规则 + NeverSink 1.0.1a 全部 5 项新策略
     （`AlwaysShow`、`Sanguar Oil/Thread`、81+热销经济白底与1.0新武器、T14-16腐化7-8词引路石、`HasVaalUniqueMod`、未知新通货`RestEx`）。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

TOOLBOX_ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_ASSETS_DIR = TOOLBOX_ROOT / "assets" / "filter"
DEFAULT_FILTER_DIR = TOOLBOX_ROOT / "cache" / "generated_filters"

VALID_COLORS = {"Red", "Green", "Blue", "Brown", "White", "Yellow", "Cyan", "Grey", "Orange", "Pink", "Purple"}
VALID_SHAPES = {
    "Circle", "Diamond", "Hexagon", "Square", "Star", "Triangle",
    "Cross", "Moon", "Raindrop", "Kite", "Pentagon", "UpsideDownHouse",
}
RARITY_ORDER = {"Normal": 0, "Magic": 1, "Rare": 2, "Unique": 3}

# Canonical official NeverSink PoE2 1.0 (ER174xSj) (text, border, bg) style whitelist.
# Every slot in `palettes["neversink"]` and every Show block built with `--palette neversink`
# MUST strictly match one of these verbatim official NeverSink styles (zero drift / zero invented tints).
NEVERSINK_CANONICAL_TRIPLES: frozenset[tuple[tuple[int, int, int], tuple[int, int, int], tuple[int, int, int]]] = frozenset({
    # !apex_stier
    ((255, 0, 0),     (255, 0, 0),     (255, 255, 255)),
    # !currency_a / b / c / d / e
    ((255, 255, 255), (255, 255, 255), (245, 105, 90)),
    ((0, 0, 0),       (0, 0, 0),       (245, 105, 90)),
    ((0, 0, 0),       (0, 0, 0),       (245, 139, 87)),
    ((0, 0, 0),       (0, 0, 0),       (240, 180, 100)),
    ((240, 207, 132), (240, 207, 132), (20, 20, 0)),
    # !xeno_a / b / c / d (Conquerors Season Currency & Verisium)
    ((255, 255, 255), (255, 255, 255), (28, 55, 135)),
    ((0, 0, 0),       (0, 0, 0),       (70, 130, 225)),
    ((0, 0, 0),       (0, 0, 0),       (125, 180, 240)),
    ((180, 215, 248), (180, 215, 248), (20, 20, 0)),
    # !fragments_a / b / c / fragdmuted & splinters
    ((255, 255, 255), (255, 255, 255), (220, 0, 255)),
    ((0, 0, 0),       (0, 0, 0),       (220, 0, 255)),
    ((0, 0, 0),       (0, 0, 0),       (180, 75, 225)),
    ((200, 75, 200),  (200, 75, 200),  (50, 0, 75)),
    # !uniques_a / exceptional / x / b
    ((255, 255, 255), (255, 255, 255), (188, 96, 37)),
    ((0, 0, 0),       (0, 240, 190),   (188, 96, 37)),
    ((0, 0, 0),       (0, 0, 0),       (188, 96, 37)),
    ((188, 96, 37),   (188, 96, 37),   (53, 13, 13)),
    # !typebased_gems1 / 2 / 3
    ((20, 240, 240),  (20, 240, 240),  (6, 0, 60)),
    ((20, 240, 240),  (20, 240, 240),  (20, 20, 0)),
    # !exotics_artifacthigh / btier / dtier / identifiedmod
    ((240, 0, 0),     (240, 0, 0),     (70, 0, 20)),
    ((0, 240, 190),   (0, 240, 190),   (0, 75, 30)),
    ((0, 240, 190),   (0, 240, 190),   (20, 20, 0)),
    ((0, 240, 190),   (0, 240, 190),   (47, 0, 74)),
    # !itemproperty_achancing / aecocraft / becocraft
    ((125, 255, 89),  (125, 255, 89),  (0, 50, 0)),
    ((255, 255, 255), (255, 127, 127), (65, 0, 0)),
    ((200, 200, 200), (255, 127, 127), (20, 20, 0)),
    # !maps_specialb / regularhighest / regularhigh / regularmid
    ((145, 30, 220),  (145, 30, 220),  (235, 220, 245)),
    ((0, 0, 0),       (0, 0, 0),       (235, 235, 235)),
    ((0, 0, 0),       (0, 0, 0),       (200, 200, 200)),
    ((255, 255, 255), (200, 200, 200), (20, 20, 0)),
    # !gear_jewelrare / jewelmagic / tieredjewellery / highlightedsize / highlightdrop2
    ((220, 220, 0),   (220, 220, 0),   (75, 75, 0)),
    ((0, 70, 255),    (0, 70, 255),    (30, 0, 70)),
    ((255, 255, 0),   (220, 220, 0),   (75, 75, 0)),
    ((255, 255, 119), (0, 0, 0),       (20, 20, 0)),
    ((136, 136, 255), (136, 136, 255), (30, 0, 70)),
    # !typebased_flaskcharms1high / flaskcharms / quest
    ((200, 200, 200), (245, 175, 0),   (10, 60, 40)),
    ((200, 200, 200), (100, 100, 100), (10, 60, 40)),
    ((74, 230, 58),   (74, 230, 58),   (20, 20, 0)),
    # !gold_pilehuge / large / medium / small & !utility_decoremovernormal & !utility_unknownitem
    ((255, 255, 255), (255, 255, 255), (20, 20, 0)),
    ((180, 180, 180), (0, 0, 0),       (20, 20, 0)),
    ((200, 200, 200), (127, 127, 127), (20, 20, 0)),
    ((0, 255, 255),   (0, 255, 255),   (255, 0, 255)),
})

# Native POE2 5-tier `[价格]` tag RGBs used by core/price_vendor/poe2_name_price_patch.py
PRICE_TAG_RGBS: dict[str, tuple[int, int, int]] = {
    "cold": (136, 200, 255),
    "prophecy": (181, 75, 255),
    "rare": (255, 255, 119),
    "fire": (185, 113, 35),
}

# Item classes that receive `[价格]` suffixes in prices.csv
PRICED_CLASS_SUBSTRINGS: tuple[str, ...] = (
    "Stackable Currency",
    "Omen",
    "Augment",
    "Vault Key",
    "Pinnacle Key",
    "Map Fragment",
    "Breachstone",
    "Expedition Logbook",
    "Tablet",
    "Support Gem",
    "Uncut Skill Gem",
    "Uncut Spirit Gem",
    "Uncut Support Gem",
)

# Stackable Currency BaseTypes that NEVER receive `[价格]` suffixes (safe to use non-velvet styles)
UNPRICED_STACKABLE_EXEMPT: frozenset[str] = frozenset({
    "Gold",
    "Bronze Key",
    "Silver Key",
    "Gold Key",
    "Scroll of Wisdom",
})

# Sentinel for simulated drop expectations:
# - None  -> do not check sound
# - ""    -> explicitly expect NO sound (silence)
# - str   -> explicitly expect exact sound path
SILENT = ""


@dataclass
class Block:
    line_no: int
    action: str
    title: str
    conds: list[str] = field(default_factory=list)
    actions: list[str] = field(default_factory=list)


def _rel_lum(r: int, g: int, b: int) -> float:
    def _chan(c: int) -> float:
        x = c / 255.0
        return x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4
    return 0.2126 * _chan(r) + 0.7152 * _chan(g) + 0.0722 * _chan(b)


def wcag_contrast(c1: tuple[int, int, int], c2: tuple[int, int, int]) -> float:
    l1, l2 = _rel_lum(*c1), _rel_lum(*c2)
    if l1 < l2:
        l1, l2 = l2, l1
    return (l1 + 0.05) / (l2 + 0.05)


def rgb_distance(c1: tuple[int, int, int], c2: tuple[int, int, int]) -> float:
    """V3: 边框与背景的欧氏色距（用于「鲜艳高亮 · 告别闷平无框」审计）。"""
    return sum((int(c1[i]) - int(c2[i])) ** 2 for i in range(3)) ** 0.5


def _strip_inline_comment(line: str) -> str:
    """Strip inline `# ...` comments outside of double quotes."""
    in_quote = False
    for i, ch in enumerate(line):
        if ch == '"':
            in_quote = not in_quote
        elif ch == "#" and not in_quote:
            return line[:i].strip()
    return line.strip()


def parse_filter(path: Path) -> tuple[bytes, str, list[Block]]:
    raw = path.read_bytes()
    text = raw.decode("utf-8")
    blocks: list[Block] = []
    cur: Block | None = None
    for idx, line in enumerate(text.splitlines(), 1):
        s = line.strip()
        if not s or s.startswith("#"):
            continue
        if s.startswith("Show") or s.startswith("Hide"):
            if cur:
                blocks.append(cur)
            parts = s.split("#", 1)
            act = parts[0].strip()
            title = parts[1].strip() if len(parts) > 1 else ""
            cur = Block(line_no=idx, action=act, title=title)
        elif cur is not None:
            clean = _strip_inline_comment(s)
            if not clean:
                continue
            if clean.startswith((
                "SetTextColor", "SetBorderColor", "SetBackgroundColor", "SetFontSize",
                "MinimapIcon", "PlayEffect", "PlayAlertSound", "CustomAlertSound",
                "DisableDropSound", "EnableDropSound",
            )):
                cur.actions.append(clean)
            else:
                cur.conds.append(clean)
    if cur:
        blocks.append(cur)
    return raw, text, blocks


def eval_cmp(lhs: float, op: str, rhs: float) -> bool:
    if op in ("=", "=="):
        return lhs == rhs
    if op == ">=":
        return lhs >= rhs
    if op == "<=":
        return lhs <= rhs
    if op == ">":
        return lhs > rhs
    if op == "<":
        return lhs < rhs
    return False


def match_block(blk: Block, item: dict[str, Any]) -> bool:
    for c in blk.conds:
        if c.startswith("Class "):
            vals = re.findall(r'"([^"]+)"', c)
            icls = str(item.get("Class", ""))
            if "==" in c.split('"')[0]:
                if icls not in vals:
                    return False
            else:
                if not any(v in icls for v in vals):
                    return False
        elif c.startswith("BaseType "):
            vals = re.findall(r'"([^"]+)"', c)
            ibt = str(item.get("BaseType", ""))
            if "==" in c.split('"')[0]:
                if ibt not in vals:
                    return False
            else:
                if not any(v in ibt for v in vals):
                    return False
        elif c.startswith("Rarity "):
            rest = c[len("Rarity "):].strip()
            ir = RARITY_ORDER[item.get("Rarity", "Normal")]
            m = re.match(r"^(>=|<=|==|=|>|<)\s*(\w+)$", rest)
            if m:
                if not eval_cmp(ir, m.group(1), RARITY_ORDER[m.group(2)]):
                    return False
            else:
                allowed = [RARITY_ORDER[w] for w in rest.split()]
                if ir not in allowed:
                    return False
        elif c.startswith((
            "ItemLevel ", "AreaLevel ", "StackSize ", "Quality ", "Sockets ",
            "UnidentifiedItemTier ", "GemLevel ", "Width ", "Height ",
        )):
            key, rest = c.split(" ", 1)
            m = re.match(r"^(>=|<=|==|=|>|<)?\s*(\d+)$", rest.strip())
            if not m:
                raise ValueError(f"Unparseable numeric condition: {c}")
            op = m.group(1) or "="
            rhs = int(m.group(2))
            lhs = int(item.get(key, 0))
            if not eval_cmp(lhs, op, rhs):
                return False
        elif c.startswith((
            "Corrupted ", "TwiceCorrupted ", "IsVaalUnique ", "HasVaalUniqueMod ",
            "AlwaysShow ", "Mirrored ", "Identified ", "FracturedItem ",
            "Scourged ", "AnyEnchantment ",
        )):
            key, val = c.split()[:2]
            want = val == "True"
            if bool(item.get(key, False)) != want:
                return False
        elif c.startswith("HasExplicitMod "):
            m = re.match(r'^HasExplicitMod\s+(>=|<=|==|=|>|<)?\s*(\d+)\s+(.+)$', c)
            if not m:
                raise ValueError(f"Bad HasExplicitMod: {c}")
            op = m.group(1) or ">="
            cnt_req = int(m.group(2))
            pool = re.findall(r'"([^"]+)"', m.group(3))
            mods = item.get("ExplicitMods", [])
            hits = sum(1 for x in mods if any(p in x for p in pool))
            if not eval_cmp(hits, op, cnt_req):
                return False
        else:
            raise ValueError(f"Unknown condition in simulator: {c}")
    return True


def simulate_drop(blocks: list[Block], item: dict[str, Any]) -> tuple[str, str, str | None]:
    for b in blocks:
        if match_block(b, item):
            snd = None
            for a in b.actions:
                m = re.match(r'^CustomAlertSoundOptional\s+"([^"]+)"', a)
                if m:
                    snd = m.group(1)
            return b.action, b.title, snd
    return "Show", "(default)", None


def simulate_drop_visual(blocks: list[Block], item: dict[str, Any]) -> tuple[str, str, int | None, tuple[int, int, int, int] | None]:
    for b in blocks:
        if match_block(b, item):
            fsize: int | None = None
            bg_rgba: tuple[int, int, int, int] | None = None
            for a in b.actions:
                if a.startswith("SetFontSize "):
                    nums = _safe_parse_ints(a.split()[1:])
                    if nums and len(nums) == 1:
                        fsize = nums[0]
                elif a.startswith("SetBackgroundColor "):
                    nums = _safe_parse_ints(a.split()[1:])
                    if nums and len(nums) in (3, 4):
                        bg_rgba = (nums[0], nums[1], nums[2], nums[3] if len(nums) == 4 else 255)
            return b.action, b.title, fsize, bg_rgba
    return "Show", "(default)", None, None


def _block_targets_priced_item(b: Block) -> bool:
    """Return True if this Show block matches an item class/rarity that receives toolbox `[价格]` tags."""
    class_tokens: list[str] = []
    basetype_exact_tokens: list[str] = []
    is_unique_rarity = False
    for c in b.conds:
        if c.startswith("Class "):
            class_tokens.extend(re.findall(r'"([^"]+)"', c))
        elif c.startswith("BaseType =="):
            basetype_exact_tokens.extend(re.findall(r'"([^"]+)"', c))
        elif c.startswith("Rarity ") and "Unique" in c.split():
            is_unique_rarity = True

    if is_unique_rarity:
        return True
    if not class_tokens:
        return False
    # Exclude explicit unpriced Stackable Currency items (Gold, Lab Keys, Wisdom Scrolls)
    if basetype_exact_tokens and all(bt in UNPRICED_STACKABLE_EXEMPT for bt in basetype_exact_tokens):
        return False
    # Cut Skill Gems are not priced; only Support Gems (Lineage) & Uncut Gems are priced
    if class_tokens == ["Skill Gem"]:
        return False
    return any(
        any(ps in ct or ct in ps for ps in PRICED_CLASS_SUBSTRINGS)
        for ct in class_tokens
    )


def _safe_parse_ints(tokens: list[str]) -> list[int] | None:
    try:
        return [int(x) for x in tokens]
    except ValueError:
        return None


def validate_all_filters(
    *,
    filter_dir: Path = DEFAULT_FILTER_DIR,
    assets_dir: Path = DEFAULT_ASSETS_DIR,
    sfx_root: Path | None = None,
    quiet: bool = False,
    palette: str | None = None,
) -> dict[str, Any]:
    filter_dir = Path(filter_dir)
    assets_dir = Path(assets_dir)
    # Fix default regression: fall back to `assets_dir`, NOT hardcoded DEFAULT_ASSETS_DIR!
    sfx_base = Path(sfx_root) if sfx_root is not None else assets_dir

    cfg = json.loads((assets_dir / "filter_config.json").read_text(encoding="utf-8"))
    meta_map = json.loads((assets_dir / "item_metadata_map.json").read_text(encoding="utf-8"))["en_by_metadata"]
    valid_en = set(meta_map.values())
    sfx_folder = str(cfg.get("sfx_folder") or "AA音效")

    # 解析生效配色方案（palettes.neversink 官方原版还原 默认 / palettes.vivid 鲜艳高亮 v4.0 / palettes.velvet 经典丝绒）
    palettes = cfg.get("palettes") if isinstance(cfg.get("palettes"), dict) else {}
    pal_name = str(palette or cfg.get("default_palette") or "neversink").strip().lower()
    active_palette = (palettes.get(pal_name) if palettes else None) or cfg.get("palette") or {}
    is_neversink = (pal_name == "neversink")
    # 强边框分离方案：vivid 的全部样式边框与底色欧氏色距均须 >= 48；neversink 严格对齐官方 ER174xSj 白名单
    need_border_sep = (not palettes) or (pal_name == "vivid")

    # Map background RGB -> declared price_tier from filter_config.json palette
    bg_to_price_tier: dict[tuple[int, int, int], str] = {}
    for st in active_palette.values():
        if not isinstance(st, dict) or not st.get("priced_safe"):
            continue
        nums = _safe_parse_ints(str(st.get("bg") or "").split())
        if nums and len(nums) >= 3:
            pt = str(st.get("price_tier") or "").strip()
            if pt:
                bg_to_price_tier[(nums[0], nums[1], nums[2])] = pt

    manifest_sfx: set[str] = set()
    manifest_entries: dict[str, Any] = {}
    manifest_path = assets_dir / "sound_manifest.json"
    if manifest_path.is_file():
        manifest_obj = json.loads(manifest_path.read_text(encoding="utf-8"))
        if isinstance(manifest_obj, dict) and isinstance(manifest_obj.get("entries"), dict):
            manifest_entries = manifest_obj["entries"]
            manifest_sfx = set(manifest_entries.keys())

    errors: list[str] = []
    warnings: list[str] = []

    # 0a. 调色板自审：
    # - neversink: 全部槽位必须严格命中 NeverSink PoE2 1.0 (ER174xSj) 官方标准三元组白名单，零自造偏色；
    # - vivid: 全部槽位 text/bg 对比度 >= 4.2 且 border 与 bg 分离（>=48，不闷平）；
    # - velvet: 保留经典丝绒但 text/bg >= 4.0。
    if palettes:
        if pal_name not in palettes:
            errors.append(f"filter_config.json: unknown palette '{pal_name}' (available: {', '.join(sorted(palettes))})")
        for pname, pdata in palettes.items():
            if not isinstance(pdata, dict) or not pdata:
                errors.append(f"filter_config.json: palette '{pname}' is empty or malformed")
                continue
            for sk, st in pdata.items():
                if not isinstance(st, dict):
                    continue
                tnum = _safe_parse_ints(str(st.get("text") or "").split())
                bnum = _safe_parse_ints(str(st.get("bg") or "").split())
                dnum = _safe_parse_ints(str(st.get("border") or "").split())
                if not tnum or len(tnum) < 3 or not bnum or len(bnum) < 3:
                    errors.append(f"filter_config.json: palette '{pname}.{sk}' missing text/bg RGB")
                    continue
                tx = (tnum[0], tnum[1], tnum[2])
                bg = (bnum[0], bnum[1], bnum[2])
                bd = (dnum[0], dnum[1], dnum[2]) if (dnum and len(dnum) >= 3) else None
                if pname == "neversink":
                    if bd is None or (tx, bd, bg) not in NEVERSINK_CANONICAL_TRIPLES:
                        errors.append(
                            f"filter_config.json: palette 'neversink.{sk}' not in official NeverSink 1.0 style whitelist: "
                            f"txt={tx} border={bd} bg={bg}"
                        )
                    continue
                tcr = wcag_contrast(tx, bg)
                min_cr = 4.0 if pname == "velvet" else 4.2
                if tcr < min_cr:
                    errors.append(f"filter_config.json: palette '{pname}.{sk}' text/bg contrast {tcr:.2f} < {min_cr}")
                if pname == "vivid" and bd is not None:
                    dval = rgb_distance(bd, bg)
                    if bd == bg or dval < 48:
                        errors.append(
                            f"filter_config.json: palette '{pname}.{sk}' flat border (border==bg or separation {dval:.0f} < 48): border={bd} bg={bg}"
                        )
    if palettes and pal_name not in palettes:
        pal_name = str(cfg.get("default_palette") or "neversink")

    # 0. Four-source 151-SFX manifest & disk hygiene checks
    # 只有四源（文子 12 / 剑心高清重制 2 / 曼波唱歌 54 / 剑心音效 83 = 151 条），"曼波纯声" 0 条已废弃，不再合法
    valid_source_packs = {"文子", "剑心高清重制", "曼波唱歌", "剑心音效"}
    if manifest_entries:
        for sfx_name, meta in manifest_entries.items():
            sp = str((meta or {}).get("source_pack") or "")
            if "A大" in sp or sp not in valid_source_packs:
                errors.append(f"sound_manifest.json: invalid source_pack '{sp}' for {sfx_name}")
        pex = manifest_entries.get("完美崇高石.mp3") or {}
        if str(pex.get("source_pack") or "") != "曼波唱歌":
            errors.append(f"sound_manifest.json: 完美崇高石.mp3 must use source_pack='曼波唱歌', got '{pex.get('source_pack')}'")
        pex_file = sfx_base / sfx_folder / "完美崇高石.mp3"
        if pex_file.is_file():
            actual_pex_sha = hashlib.sha256(pex_file.read_bytes()).hexdigest().lower()
            expected_pex_sha = str(pex.get("sha256") or "").lower()
            if expected_pex_sha and actual_pex_sha != expected_pex_sha:
                errors.append(f"完美崇高石.mp3 SHA mismatch: disk={actual_pex_sha[:16]} vs manifest={expected_pex_sha[:16]}")
        sfx_disk_dir = sfx_base / sfx_folder
        if sfx_disk_dir.is_dir():
            disk_mp3s = {p.name for p in sfx_disk_dir.iterdir() if p.is_file() and p.suffix.lower() == ".mp3"}
            extra_disk = sorted(disk_mp3s - manifest_sfx)
            if extra_disk:
                errors.append(f"Redundant unmanifested MP3 files in {sfx_folder}/ ({len(extra_disk)}): {', '.join(extra_disk[:10])}")

    parsed_tiers: dict[int, list[Block]] = {}
    used_sfx: set[str] = set()

    for tcfg in cfg["tiers"]:
        tid = int(tcfg["id"])
        fpath = filter_dir / tcfg["filename"]
        if not fpath.exists():
            errors.append(f"Missing filter file: {fpath}")
            continue
        raw, text, blocks = parse_filter(fpath)
        parsed_tiers[tid] = blocks

        # 1. Encoding & size checks
        if raw.startswith(b"\xef\xbb\xbf"):
            errors.append(f"{fpath.name}: Contains UTF-8 BOM")
        if b"\r\n" in raw:
            warnings.append(f"{fpath.name}: Contains CRLF (LF preferred)")
        if len(text) > 400_000:
            errors.append(f"{fpath.name}: Exceeds 400k char safety limit ({len(text)})")

        # 2. Line-level syntax audit
        for ln_no, line in enumerate(text.splitlines(), 1):
            s = line.strip()
            if not s or s.startswith("#"):
                continue
            code_part = _strip_inline_comment(s)
            if not code_part:
                continue
            if code_part.count('"') % 2 != 0:
                errors.append(f"{fpath.name}:{ln_no} Unbalanced quotes: {code_part[:100]}")
            if re.search(r'(>=|<=|==)\d', code_part):
                errors.append(f"{fpath.name}:{ln_no} Missing space after operator: {code_part[:100]}")
            if code_part.startswith(("BaseType ", "Class ", "HasExplicitMod ")):
                rem = re.sub(r'"[^"]*"', "", code_part)
                rem = re.sub(r"^(BaseType|Class|HasExplicitMod)\s*(==|=|>=|<=|>|<)?\s*\d*\s*", "", rem).strip()
                if rem:
                    errors.append(f"{fpath.name}:{ln_no} Unquoted token '{rem}': {code_part[:100]}")
            if code_part.startswith("CustomAlertSound "):
                errors.append(f"{fpath.name}:{ln_no} Uses strict CustomAlertSound instead of Optional!")
            if code_part.startswith("SetFontSize "):
                parts = code_part.split()
                nums = _safe_parse_ints(parts[1:]) if len(parts) == 2 else None
                if not nums or not (18 <= nums[0] <= 45):
                    errors.append(f"{fpath.name}:{ln_no} Invalid SetFontSize (expected 18..45): {code_part}")
            if code_part.startswith(("SetTextColor ", "SetBorderColor ", "SetBackgroundColor ")):
                nums = _safe_parse_ints(code_part.split()[1:])
                if not nums or len(nums) not in (3, 4) or any(not (0 <= n <= 255) for n in nums):
                    errors.append(f"{fpath.name}:{ln_no} Invalid color values: {code_part}")
            if code_part.startswith("MinimapIcon "):
                parts = code_part.split()
                if len(parts) != 4 or parts[1] not in ("0", "1", "2") or parts[2] not in VALID_COLORS or parts[3] not in VALID_SHAPES:
                    errors.append(f"{fpath.name}:{ln_no} Invalid MinimapIcon: {code_part}")
            if code_part.startswith("PlayEffect "):
                parts = code_part.split()
                if len(parts) not in (2, 3) or parts[1] not in VALID_COLORS:
                    errors.append(f"{fpath.name}:{ln_no} Invalid PlayEffect: {code_part}")

        # 3. Block-level checks: audio hygiene, WCAG readability + 5-color `[价格]` audit, Hide slimming, BaseType DB
        prior_stackable_hide_substrings: list[str] = []
        for b in blocks:
            has_opt_snd = False
            has_builtin_snd = False
            has_dds = False
            txt_rgb: tuple[int, int, int] | None = None
            border_rgb: tuple[int, int, int] | None = None
            bg_rgba: tuple[int, int, int, int] | None = None
            fsize: int | None = None

            for a in b.actions:
                if a.startswith("DisableDropSound"):
                    has_dds = True
                elif a.startswith("PlayAlertSound "):
                    has_builtin_snd = True
                elif a.startswith("CustomAlertSoundOptional "):
                    has_opt_snd = True
                    m = re.match(r'^CustomAlertSoundOptional\s+"([^"]+)"\s+(\d+)$', a)
                    if not m:
                        errors.append(f"{fpath.name}:{b.line_no} Malformed CustomAlertSoundOptional: {a}")
                    else:
                        sp, vol = m.group(1), int(m.group(2))
                        if (
                            not sp
                            or "\\" in sp
                            or ".." in sp
                            or sp.startswith("/")
                            or any(ch.isspace() for ch in sp)
                            or not sp.startswith(f"{sfx_folder}/")
                            or not sp.lower().endswith(".mp3")
                        ):
                            errors.append(f"{fpath.name}:{b.line_no} Invalid sound path (expected '{sfx_folder}/<name>.mp3'): {sp}")
                        if not (1 <= vol <= 300):
                            errors.append(f"{fpath.name}:{b.line_no} Uncalibrated sound volume (expected 1..300): {vol} ({sp})")
                        disk_path = sfx_base / sp
                        if not disk_path.is_file() or disk_path.stat().st_size == 0:
                            errors.append(f"{fpath.name}:{b.line_no} Missing/empty audio file on disk: {disk_path}")
                        else:
                            used_sfx.add(Path(sp).name)
                elif a.startswith("SetBorderColor "):
                    nums = _safe_parse_ints(a.split()[1:])
                    if nums and len(nums) >= 3:
                        border_rgb = (nums[0], nums[1], nums[2])
                elif a.startswith("SetTextColor "):
                    nums = _safe_parse_ints(a.split()[1:])
                    if nums and len(nums) >= 3:
                        txt_rgb = (nums[0], nums[1], nums[2])
                elif a.startswith("SetBackgroundColor "):
                    nums = _safe_parse_ints(a.split()[1:])
                    if nums and len(nums) in (3, 4):
                        bg_rgba = (nums[0], nums[1], nums[2], nums[3] if len(nums) == 4 else 255)
                elif a.startswith("SetFontSize "):
                    nums = _safe_parse_ints(a.split()[1:])
                    if nums and len(nums) == 1:
                        fsize = nums[0]

            if not has_dds:
                errors.append(f"{fpath.name}:{b.line_no} Missing DisableDropSound on block '{b.title}'")

            if has_opt_snd and has_builtin_snd:
                errors.append(f"{fpath.name}:{b.line_no} Dual sound commands (PlayAlertSound + CustomAlertSoundOptional) in '{b.title}'")

            if b.action == "Show":
                if bg_rgba is not None and bg_rgba[3] != 255:
                    errors.append(f"{fpath.name}:{b.line_no} Show block background alpha={bg_rgba[3]} != 255 in '{b.title}'")
                if fsize is not None and not (36 <= fsize <= 45):
                    errors.append(f"{fpath.name}:{b.line_no} Show block SetFontSize={fsize} outside 36..45 in '{b.title}'")
                if is_neversink:
                    if txt_rgb is not None and border_rgb is not None and bg_rgba is not None:
                        if (txt_rgb, border_rgb, bg_rgba[:3]) not in NEVERSINK_CANONICAL_TRIPLES:
                            errors.append(
                                f"{fpath.name}:{b.line_no} Show block '{b.title}' style not in official NeverSink 1.0 whitelist: "
                                f"txt={txt_rgb}, border={border_rgb}, bg={bg_rgba[:3]}"
                            )
                else:
                    if txt_rgb is not None and bg_rgba is not None:
                        cr = wcag_contrast(txt_rgb, bg_rgba[:3])
                        if cr < 4.2:
                            errors.append(
                                f"{fpath.name}:{b.line_no} Low text/bg contrast {cr:.2f} (<4.2) in '{b.title}': "
                                f"txt={txt_rgb}, bg={bg_rgba[:3]}"
                            )
                    # vivid: 边框必须与背景分离（告别 border==bg 闷平样式）
                    if need_border_sep and bg_rgba is not None and border_rgb is not None:
                        bd_sep = rgb_distance(border_rgb, bg_rgba[:3])
                        if border_rgb == bg_rgba[:3] or bd_sep < 48:
                            errors.append(
                                f"{fpath.name}:{b.line_no} Flat border (border/bg separation {bd_sep:.0f} < 48) in '{b.title}': "
                                f"border={border_rgb}, bg={bg_rgba[:3]}"
                            )
                    # 自适应 `[价格]` 标签可读性审计：物价后缀采用无杂色标记的 `D/C/E` 纯文本，
                    # 地面标签直接继承该规则的 `SetTextColor`，仓库悬浮窗直接继承游戏原生标题色。
                    if bg_rgba is not None and txt_rgb is not None and _block_targets_priced_item(b):
                        bg_rgb = bg_rgba[:3]
                        priced_cr = wcag_contrast(txt_rgb, bg_rgb)
                        min_priced_cr = 4.2 if pal_name == "velvet" else 4.5
                        if priced_cr < min_priced_cr:
                            errors.append(
                                f"{fpath.name}:{b.line_no} Priced block '{b.title}' fails adaptive price contrast >={min_priced_cr}: "
                                f"{priced_cr:.2f} (txt={txt_rgb}, bg={bg_rgb})"
                            )
            elif b.action == "Hide":
                if bg_rgba is not None and bg_rgba[3] != 255:
                    errors.append(f"{fpath.name}:{b.line_no} Hide block background alpha={bg_rgba[3]} != 255 in '{b.title}'")
                if fsize is not None and not (34 <= fsize <= 38):
                    errors.append(f"{fpath.name}:{b.line_no} Hide block SetFontSize={fsize} outside 34..38 in '{b.title}'")
                if has_opt_snd or has_builtin_snd:
                    errors.append(f"{fpath.name}:{b.line_no} Hide block should not emit sound in '{b.title}'")
                if any(a.startswith(("MinimapIcon ", "PlayEffect ")) for a in b.actions):
                    errors.append(f"{fpath.name}:{b.line_no} Hide block has bloated icon/beam in '{b.title}'")
                if any(c.startswith("HasExplicitMod ") for c in b.conds):
                    errors.append(f"{fpath.name}:{b.line_no} Dead Hide block with HasExplicitMod in '{b.title}'")

                # Check for dead shadowed exact BaseType entries in consolidated Stackable Currency Hide
                is_stack_hide = any('Stackable Currency' in c for c in b.conds if c.startswith("Class "))
                if is_stack_hide:
                    for c in b.conds:
                        if c.startswith("BaseType ") and not c.startswith("BaseType =="):
                            prior_stackable_hide_substrings.extend(re.findall(r'"([^"]+)"', c))
                        elif c.startswith("BaseType ==") and prior_stackable_hide_substrings:
                            for tok in re.findall(r'"([^"]+)"', c):
                                if any(sub in tok for sub in prior_stackable_hide_substrings):
                                    errors.append(
                                        f"{fpath.name}:{b.line_no} Dead shadowed entry '{tok}' in Hide block '{b.title}'"
                                    )

            # BaseType == 1.0.0c DB verification & cross-class guards
            is_augment_block = any(c.startswith("Class ") and '"Augment"' in c for c in b.conds)
            is_stackable_block = any(c.startswith("Class ") and '"Stackable Currency"' in c for c in b.conds)
            for c in b.conds:
                if c.startswith("BaseType =="):
                    for tok in re.findall(r'"([^"]+)"', c):
                        if tok not in valid_en:
                            errors.append(f"{fpath.name}:{b.line_no} Exact BaseType NOT in 1.0.0c DB: '{tok}'")
                        if is_augment_block and "Alloy" in tok:
                            errors.append(f"{fpath.name}:{b.line_no} Stackable Currency Alloy misclassified into Augment: '{tok}'")
                        if is_stackable_block and tok == "Vaal Siphoner":
                            errors.append(f"{fpath.name}:{b.line_no} Incubator 'Vaal Siphoner' misclassified into Stackable Currency")

    # Audio pack coverage audit across all 5 tiers
    unused_sfx = sorted(manifest_sfx - used_sfx) if manifest_sfx else []
    if unused_sfx:
        warnings.append(f"Unused sound_manifest.json audio files across 5 tiers ({len(unused_sfx)}): {', '.join(unused_sfx[:10])}")

    # 4. Deterministic Invariant Simulated Drop Test Suite across all 5 tiers!
    #    (Volatile live-market tier transitions are verified separately in unit tests with a fixed synthetic price fixture.)
    p = f"{sfx_folder}/"
    test_cases: list[tuple[str, dict[str, Any], dict[int, tuple[str, str | None]]]] = [
        ("卡兰德的魔镜(T0全档)", {"Class": "Stackable Currency", "BaseType": "Mirror of Kalandra"}, {
            1: ("Show", p + "卡兰德的魔镜.mp3"), 3: ("Show", p + "卡兰德的魔镜.mp3"), 5: ("Show", p + "卡兰德的魔镜.mp3"),
        }),
        ("神圣石(好运来·全档)", {"Class": "Stackable Currency", "BaseType": "Divine Orb"}, {
            1: ("Show", p + "神圣石.mp3"), 2: ("Show", p + "神圣石.mp3"),
            3: ("Show", p + "神圣石.mp3"), 4: ("Show", p + "神圣石.mp3"), 5: ("Show", p + "神圣石.mp3"),
        }),
        ("完美崇高石(全档)", {"Class": "Stackable Currency", "BaseType": "Perfect Exalted Orb"}, {
            1: ("Show", p + "完美崇高石.mp3"), 5: ("Show", p + "完美崇高石.mp3"),
        }),
        ("高级崇高石(全档)", {"Class": "Stackable Currency", "BaseType": "Greater Exalted Orb"}, {
            3: ("Show", p + "高级崇高石.mp3"), 5: ("Show", p + "高级崇高石.mp3"),
        }),
        ("单颗崇高石(1-4档保留，5档隐藏)", {"Class": "Stackable Currency", "BaseType": "Exalted Orb", "StackSize": 1}, {
            3: ("Show", p + "崇高石.mp3"), 4: ("Show", p + "崇高石.mp3"), 5: ("Hide", SILENT),
        }),
        ("3堆叠崇高石(5档堆叠抢救保留)", {"Class": "Stackable Currency", "BaseType": "Exalted Orb", "StackSize": 3}, {
            5: ("Show", p + "崇高石.mp3"),
        }),
        ("3堆叠机会石(5档堆叠抢救保留)", {"Class": "Stackable Currency", "BaseType": "Orb of Chance", "StackSize": 3}, {
            5: ("Show", p + "机会石.mp3"),
        }),
        ("单颗机会石(4档保留，5档隐藏)", {"Class": "Stackable Currency", "BaseType": "Orb of Chance", "StackSize": 1}, {
            4: ("Show", p + "机会石.mp3"), 5: ("Hide", SILENT),
        }),
        ("3堆叠瓦尔宝珠(5档堆叠抢救保留)", {"Class": "Stackable Currency", "BaseType": "Vaal Orb", "StackSize": 3}, {
            5: ("Show", p + "瓦尔宝珠.mp3"),
        }),
        ("3堆叠宝石匠的棱镜(5档堆叠抢救保留)", {"Class": "Stackable Currency", "BaseType": "Gemcutter's Prism", "StackSize": 3}, {
            5: ("Show", p + "宝石匠的棱镜.mp3"),
        }),
        ("点金石(1-4档保留，5档隐藏)", {"Class": "Stackable Currency", "BaseType": "Orb of Alchemy"}, {
            3: ("Show", p + "点金石.mp3"), 4: ("Show", p + "点金石.mp3"), 5: ("Hide", SILENT),
        }),
        ("富豪石(1-3档保留，4-5档隐藏)", {"Class": "Stackable Currency", "BaseType": "Regal Orb"}, {
            3: ("Show", p + "富豪石.mp3"), 4: ("Hide", SILENT), 5: ("Hide", SILENT),
        }),
        ("瓦尔神庙·建筑师宝珠(专属语音)", {"Class": "Stackable Currency", "BaseType": "Architect's Orb"}, {
            1: ("Show", p + "建筑师宝珠.mp3"), 4: ("Show", p + "建筑师宝珠.mp3"),
        }),
        ("瓦尔神庙·瓦尔培育宝珠(专属语音)", {"Class": "Stackable Currency", "BaseType": "Vaal Cultivation Orb"}, {
            1: ("Show", p + "瓦尔培育宝珠.mp3"), 4: ("Show", p + "瓦尔培育宝珠.mp3"),
        }),
        ("瓦尔神庙·结晶腐化(专属语音)", {"Class": "Stackable Currency", "BaseType": "Crystallised Corruption"}, {
            1: ("Show", p + "结晶腐化.mp3"), 4: ("Show", p + "结晶腐化.mp3"),
        }),
        ("瓦尔神庙·核心失稳装置(专属语音)", {"Class": "Stackable Currency", "BaseType": "Core Destabiliser"}, {
            1: ("Show", p + "核心失稳装置.mp3"), 4: ("Show", p + "核心失稳装置.mp3"),
        }),
        ("瓦尔神庙·远古注能装置(专属语音)", {"Class": "Stackable Currency", "BaseType": "Ancient Infuser"}, {
            1: ("Show", p + "远古注能装置.mp3"), 4: ("Show", p + "远古注能装置.mp3"),
        }),
        ("瓦尔虹吸者(Incubators独立分类)", {"Class": "Incubators", "BaseType": "Vaal Siphoner"}, {
            1: ("Show", p + "瓦尔虹吸者.mp3"), 3: ("Show", p + "瓦尔虹吸者.mp3"),
        }),
        ("液态维金(彻底修复不被Emotion Liquid子串误遮蔽)", {"Class": "Stackable Currency", "BaseType": "Liquid Verisium"}, {
            1: ("Show", p + "卓越维金.mp3"), 3: ("Show", p + "卓越维金.mp3"), 4: ("Show", p + "卓越维金.mp3"), 5: ("Show", p + "卓越维金.mp3"),
        }),
        ("传奇维金·梅德韦纹章(不再落入RestEx)", {"Class": "Stackable Currency", "BaseType": "Medved's Crest of the Circle"}, {
            1: ("Show", p + "传奇维金.mp3"), 3: ("Show", p + "传奇维金.mp3"), 5: ("Show", p + "传奇维金.mp3"),
        }),
        ("传奇维金·沃拉娜纹章(不再落入RestEx)", {"Class": "Stackable Currency", "BaseType": "Vorana's Crest of the Scythe"}, {
            1: ("Show", p + "传奇维金.mp3"), 3: ("Show", p + "传奇维金.mp3"), 5: ("Show", p + "传奇维金.mp3"),
        }),
        ("卓越维金·变异维金(不再落入RestEx)", {"Class": "Stackable Currency", "BaseType": "Mutated Verisium"}, {
            1: ("Show", p + "卓越维金.mp3"), 3: ("Show", p + "卓越维金.mp3"), 5: ("Show", p + "卓越维金.mp3"),
        }),
        ("卓越维金·腐化维金(不再落入RestEx)", {"Class": "Stackable Currency", "BaseType": "Corrupted Verisium"}, {
            1: ("Show", p + "卓越维金.mp3"), 3: ("Show", p + "卓越维金.mp3"), 5: ("Show", p + "卓越维金.mp3"),
        }),
        ("卓越维金·先驱者维金(不再落入RestEx)", {"Class": "Stackable Currency", "BaseType": "Founders Verisium"}, {
            1: ("Show", p + "卓越维金.mp3"), 3: ("Show", p + "卓越维金.mp3"), 5: ("Show", p + "卓越维金.mp3"),
        }),
        ("星辉矿石Starlit Ore(不再落入RestEx)", {"Class": "Stackable Currency", "BaseType": "Starlit Ore"}, {
            1: ("Show", p + "星辉矿石.mp3"), 3: ("Show", p + "星辉矿石.mp3"), 4: ("Show", p + "星辉矿石.mp3"),
        }),
        ("圣洁法器Sacred Focus(晋升超级传奇)", {"Class": "Foci", "BaseType": "Sacred Focus", "Rarity": "Unique"}, {
            1: ("Show", p + "超级传奇.mp3"), 3: ("Show", p + "超级传奇.mp3"), 5: ("Show", p + "超级传奇.mp3"),
        }),
        ("灭火咒符Dousing Charm(3档高价咒符)", {"Class": "Charms", "BaseType": "Dousing Charm", "ItemLevel": 80}, {
            3: ("Show", p + "咒符.mp3"),
        }),
        ("已鉴定高价值腰带of Ravaging(4档保留)", {"Class": "Belts", "BaseType": "Rawhide Belt", "Rarity": "Rare", "Identified": True, "ExplicitMods": ["of Ravaging"]}, {
            4: ("Show", SILENT),
        }),
        ("武圣手套ilvl75普通手套(1-4档静音高亮，5档隐藏)", {"Class": "Gloves", "BaseType": "Rawhide Gloves", "Rarity": "Normal", "ItemLevel": 75}, {
            1: ("Show", SILENT), 2: ("Show", SILENT), 3: ("Show", SILENT), 4: ("Show", SILENT), 5: ("Hide", SILENT),
        }),
        ("武圣手套不盖过22品质卓越手套", {"Class": "Gloves", "BaseType": "Rawhide Gloves", "Rarity": "Normal", "ItemLevel": 75, "Quality": 22}, {
            3: ("Show", p + "卓越品质装备.mp3"), 4: ("Show", p + "卓越品质装备.mp3"),
        }),
        ("剑心新增82+白底Blacksteel Gauntlets(全档保留)", {"Class": "Gloves", "BaseType": "Blacksteel Gauntlets", "Rarity": "Normal", "ItemLevel": 82}, {
            3: ("Show", p + "高物等底材.mp3"), 5: ("Show", p + "高物等底材.mp3"),
        }),
        ("剑心新增82+白底Greatbow(全档保留)", {"Class": "Bows", "BaseType": "Greatbow", "Rarity": "Normal", "ItemLevel": 82}, {
            3: ("Show", p + "高物等底材.mp3"), 5: ("Show", p + "高物等底材.mp3"),
        }),
        ("重铸三耀之火(修复专属语音重铸三耀之火.mp3)", {"Class": "Map Fragments", "BaseType": "The Triskelion Reforged"}, {
            1: ("Show", p + "重铸三耀之火.mp3"), 5: ("Show", p + "重铸三耀之火.mp3"),
        }),
        ("神圣之花(专属语音神圣之花.mp3)", {"Class": "Map Fragments", "BaseType": "Sacred Bloom"}, {
            3: ("Show", p + "神圣之花.mp3"), 5: ("Show", p + "神圣之花.mp3"),
        }),
        ("裂隙石(子串Class Breachstones)", {"Class": "Breachstones", "BaseType": "Breachstone"}, {
            3: ("Show", p + "裂隙石.mp3"), 5: ("Show", p + "裂隙石.mp3"),
        }),
        ("普罗斯佩罗灵魂硬币(Class Coin)", {"Class": "Coin", "BaseType": "Prospero's Coin"}, {
            3: ("Show", p + "灵魂硬币.mp3"), 5: ("Show", p + "灵魂硬币.mp3"),
        }),
        ("维金单颗(1-3档留，4-5档按堆叠隐藏)", {"Class": "Stackable Currency", "BaseType": "Verisium", "StackSize": 1}, {
            1: ("Show", SILENT), 2: ("Show", SILENT), 3: ("Show", SILENT), 4: ("Hide", SILENT), 5: ("Hide", SILENT),
        }),
        ("维金50堆叠(4档留，5档需>=150)", {"Class": "Stackable Currency", "BaseType": "Verisium", "StackSize": 50}, {
            4: ("Show", SILENT), 5: ("Hide", SILENT),
        }),
        ("维金150堆叠(5档保留)", {"Class": "Stackable Currency", "BaseType": "Verisium", "StackSize": 150}, {
            5: ("Show", SILENT),
        }),
        ("未切割20级技能宝石(全档T0)", {"Class": "Uncut Skill Gems", "BaseType": "Uncut Skill Gem (Level 20)"}, {
            1: ("Show", p + "超级技能宝石.mp3"), 5: ("Show", p + "超级技能宝石.mp3"),
        }),
        ("未切割19级技能宝石(1-4档必留，5档隐藏)", {"Class": "Uncut Skill Gems", "BaseType": "Uncut Skill Gem (Level 19)"}, {
            1: ("Show", p + "技能宝石.mp3"), 4: ("Show", p + "技能宝石.mp3"), 5: ("Hide", SILENT),
        }),
        ("未切割18级技能宝石(3-5档隐藏)", {"Class": "Uncut Skill Gems", "BaseType": "Uncut Skill Gem (Level 18)"}, {
            1: ("Show", p + "技能宝石.mp3"), 2: ("Show", p + "技能宝石.mp3"), 3: ("Hide", SILENT), 5: ("Hide", SILENT),
        }),
        ("未切割20级精魂宝石(全档T0)", {"Class": "Uncut Spirit Gems", "BaseType": "Uncut Spirit Gem (Level 20)"}, {
            1: ("Show", p + "超级精魂宝石.mp3"), 5: ("Show", p + "超级精魂宝石.mp3"),
        }),
        ("未切割19级精魂宝石(1-4档保底保留)", {"Class": "Uncut Spirit Gems", "BaseType": "Uncut Spirit Gem (Level 19)"}, {
            3: ("Show", p + "精魂宝石.mp3"), 4: ("Show", p + "精魂宝石.mp3"),
        }),
        ("传奇先驱石板·裂隙石板(全档含5档均保留传奇高光与语音!)", {"Class": "Tablet", "BaseType": "Breach Tablet", "Rarity": "Unique"}, {
            1: ("Show", p + "传奇先驱石板.mp3"), 4: ("Show", p + "传奇先驱石板.mp3"), 5: ("Show", p + "传奇先驱石板.mp3"),
        }),
        ("T15迷雾亢奋特殊引路石(全档特殊语音)", {"Class": "Waystones", "BaseType": "Waystone (Tier 15)", "AnyEnchantment": True}, {
            3: ("Show", p + "特殊引路石.mp3"), 4: ("Show", p + "特殊引路石.mp3"), 5: ("Show", p + "特殊引路石.mp3"),
        }),
        ("T15常规稀有引路石(全档保留)", {"Class": "Waystones", "BaseType": "Waystone (Tier 15)", "Rarity": "Rare"}, {
            3: ("Show", p + "引路石.mp3"), 4: ("Show", p + "引路石.mp3"), 5: ("Show", p + "引路石.mp3"),
        }),
        ("T12引路石(1-3档留，4-5档隐藏)", {"Class": "Waystones", "BaseType": "Waystone (Tier 12)"}, {
            2: ("Show", p + "引路石.mp3"), 3: ("Show", p + "引路石.mp3"), 4: ("Hide", SILENT), 5: ("Hide", SILENT),
        }),
        ("T5低阶引路石(3-5档隐藏)", {"Class": "Waystones", "BaseType": "Waystone (Tier 5)"}, {
            1: ("Show", p + "引路石.mp3"), 2: ("Show", p + "引路石.mp3"), 3: ("Hide", SILENT), 5: ("Hide", SILENT),
        }),
        ("75物等巨灵币(3-5档隐藏)", {"Class": "Trial Coins", "BaseType": "Djinn Barya", "ItemLevel": 75}, {
            1: ("Show", p + "巨灵币.mp3"), 2: ("Show", p + "巨灵币.mp3"), 3: ("Hide", SILENT), 5: ("Hide", SILENT),
        }),
        ("80物等巨灵币(3-4档留，5档隐藏)", {"Class": "Trial Coins", "BaseType": "Djinn Barya", "ItemLevel": 80}, {
            3: ("Show", p + "巨灵币.mp3"), 4: ("Show", p + "巨灵币.mp3"), 5: ("Hide", SILENT),
        }),
        ("83物等巨灵币(全档保留)", {"Class": "Trial Coins", "BaseType": "Djinn Barya", "ItemLevel": 83}, {
            3: ("Show", p + "巨灵币.mp3"), 5: ("Show", p + "巨灵币.mp3"),
        }),
        ("83物等贪婪战书(全档保留)", {"Class": "Inscribed Ultimatum", "BaseType": "Inscribed Ultimatum", "ItemLevel": 83}, {
            3: ("Show", p + "贪婪战书.mp3"), 5: ("Show", p + "贪婪战书.mp3"),
        }),
        ("中型遗物1x3(修复3-4档保留，5档隐藏)", {"Class": "Medium Relics", "BaseType": "Coffer Relic", "Width": 1, "Height": 3}, {
            3: ("Show", p + "遗物.mp3"), 4: ("Show", p + "遗物.mp3"), 5: ("Hide", SILENT),
        }),
        ("中型遗物3x1(修复3-4档保留，5档隐藏)", {"Class": "Medium Relics", "BaseType": "Tapestry Relic", "Width": 3, "Height": 1}, {
            3: ("Show", p + "遗物.mp3"), 4: ("Show", p + "遗物.mp3"), 5: ("Hide", SILENT),
        }),
        ("任意传奇珠宝(含Diamond/Timeless/Against the Darkness全捕获)", {"Class": "Jewels", "BaseType": "Diamond", "Rarity": "Unique"}, {
            1: ("Show", p + "传奇珠宝.mp3"), 3: ("Show", p + "传奇珠宝.mp3"), 5: ("Show", p + "传奇珠宝.mp3"),
        }),
        ("卓越4孔传奇胸甲(修复不被普通暗金Hide误吞!)", {"Class": "Body Armours", "BaseType": "Iron Cuirass", "Rarity": "Unique", "Sockets": 4}, {
            3: ("Show", p + "卓越四孔装备.mp3"), 5: ("Show", p + "卓越四孔装备.mp3"),
        }),
        ("25品质未腐化传奇装备(修复不被普通暗金Hide误吞!)", {"Class": "Boots", "BaseType": "Rawhide Boots", "Rarity": "Unique", "Quality": 25, "Corrupted": False}, {
            3: ("Show", p + "卓越品质装备.mp3"), 5: ("Show", p + "卓越品质装备.mp3"),
        }),
        ("传奇裂隙戒指(修复不被普通暗金Hide误吞!)", {"Class": "Rings", "BaseType": "Breach Ring", "Rarity": "Unique"}, {
            3: ("Show", p + "裂隙首饰.mp3"), 5: ("Show", p + "裂隙首饰.mp3"),
        }),
        ("普通垃圾暗金鞋(3-5档隐藏)", {"Class": "Boots", "BaseType": "Rawhide Boots", "Rarity": "Unique", "Sockets": 0}, {
            1: ("Show", p + "传奇装备.mp3"), 2: ("Show", p + "传奇装备.mp3"),
            3: ("Hide", SILENT), 4: ("Hide", SILENT), 5: ("Hide", SILENT),
        }),
        ("猎首超级传奇(全档)", {"Class": "Belts", "BaseType": "Heavy Belt", "Rarity": "Unique"}, {
            1: ("Show", p + "超级传奇.mp3"), 3: ("Show", p + "超级传奇.mp3"), 5: ("Show", p + "超级传奇.mp3"),
        }),
        ("终极生命药剂22品(3-4档高亮)", {"Class": "Life Flasks", "BaseType": "Ultimate Life Flask", "Quality": 22}, {
            3: ("Show", p + "卓越药剂.mp3"), 4: ("Show", p + "卓越药剂.mp3"),
        }),
        ("普通生命药剂(3-5档隐藏)", {"Class": "Life Flasks", "BaseType": "Ultimate Life Flask", "ItemLevel": 75}, {
            1: ("Show", SILENT), 3: ("Hide", SILENT), 5: ("Hide", SILENT),
        }),
        ("重革腰带机会石底材(3-4档保留，5档隐藏)", {"Class": "Belts", "BaseType": "Heavy Belt", "Rarity": "Normal"}, {
            3: ("Show", p + "机会石底材.mp3"), 4: ("Show", p + "机会石底材.mp3"), 5: ("Hide", SILENT),
        }),
        ("82物等双子弓翡翠白底(全档保留)", {"Class": "Bows", "BaseType": "Gemini Bow", "Rarity": "Normal", "ItemLevel": 82}, {
            3: ("Show", p + "高物等底材.mp3"), 4: ("Show", p + "高物等底材.mp3"), 5: ("Show", p + "高物等底材.mp3"),
        }),
        ("垃圾黄装短弓ilvl80 T2(3-5档隐藏)", {"Class": "Bows", "BaseType": "Shortbow", "Rarity": "Rare", "ItemLevel": 80, "UnidentifiedItemTier": 2}, {
            1: ("Show", SILENT), 2: ("Show", SILENT), 3: ("Hide", SILENT), 4: ("Hide", SILENT), 5: ("Hide", SILENT),
        }),
        ("垃圾白装爪/单手斧/纹章盾(3-5档隐藏)", {"Class": "Claws", "BaseType": "Nailed Fist", "Rarity": "Normal", "ItemLevel": 80}, {
            3: ("Hide", SILENT), 4: ("Hide", SILENT), 5: ("Hide", SILENT),
        }),
        ("垃圾黄装单手斧(3-5档隐藏)", {"Class": "One Hand Axes", "BaseType": "Rusted Hatchet", "Rarity": "Rare", "ItemLevel": 80, "UnidentifiedItemTier": 1}, {
            3: ("Hide", SILENT), 4: ("Hide", SILENT), 5: ("Hide", SILENT),
        }),
        ("垃圾白装纹章盾(3-5档隐藏)", {"Class": "Crest Shields", "BaseType": "Intricate Crest Shield", "Rarity": "Normal", "ItemLevel": 75}, {
            3: ("Hide", SILENT), 4: ("Hide", SILENT), 5: ("Hide", SILENT),
        }),
        ("15品质白装拆解垃圾(3-5档隐藏)", {"Class": "Bows", "BaseType": "Shortbow", "Rarity": "Normal", "Quality": 15, "ItemLevel": 80}, {
            1: ("Show", SILENT), 2: ("Show", SILENT), 3: ("Hide", SILENT), 5: ("Hide", SILENT),
        }),
        ("75物等普通抗性戒(3-5档隐藏)", {"Class": "Rings", "BaseType": "Ruby Ring", "Rarity": "Rare", "ItemLevel": 75, "UnidentifiedItemTier": 1}, {
            1: ("Show", SILENT), 2: ("Show", SILENT), 3: ("Hide", SILENT), 5: ("Hide", SILENT),
        }),
        ("任务物品(全档强提示)", {"Class": "Quest Items", "BaseType": "Quest Item"}, {
            1: ("Show", p + "任务道具.mp3"), 5: ("Show", p + "任务道具.mp3"),
        }),
        ("金币600堆叠(3档留，4-5档隐藏)", {"Class": "Stackable Currency", "BaseType": "Gold", "StackSize": 600}, {
            3: ("Show", SILENT), 4: ("Hide", SILENT), 5: ("Hide", SILENT),
        }),
        ("金币1200堆叠(4档留，5档隐藏)", {"Class": "Stackable Currency", "BaseType": "Gold", "StackSize": 1200}, {
            4: ("Show", SILENT), 5: ("Hide", SILENT),
        }),
        # NeverSink 1.0.1a Strategy Regression Tests
        ("1.0.1赛季通货Sanguar Oil(1-4档保底保留)", {"Class": "Stackable Currency", "BaseType": "Sanguar Oil"}, {
            1: ("Show", p + "赛季通货.mp3"), 3: ("Show", p + "赛季通货.mp3"), 4: ("Show", p + "赛季通货.mp3"),
        }),
        ("1.0.1赛季通货Sanguar Thread(1-4档保底保留)", {"Class": "Stackable Currency", "BaseType": "Sanguar Thread"}, {
            1: ("Show", p + "赛季通货.mp3"), 3: ("Show", p + "赛季通货.mp3"), 4: ("Show", p + "赛季通货.mp3"),
        }),
        ("瓦尔词缀异化暗金HasVaalUniqueMod(垃圾底子也全档保留!)", {"Class": "Boots", "BaseType": "Rawhide Boots", "Rarity": "Unique", "HasVaalUniqueMod": True}, {
            3: ("Show", p + "瓦尔传奇.mp3"), 5: ("Show", p + "瓦尔传奇.mp3"),
        }),
        ("T14腐化7词高爆率引路石(4-5档升格特殊图保留!)", {
            "Class": "Waystones", "BaseType": "Waystone (Tier 14)", "Corrupted": True,
            "ExplicitMods": ["of Flames", "of Ice", "of Lightning", "Brutal", "Deadly", "Frenzy", "Chaining"],
        }, {
            3: ("Show", p + "特殊引路石.mp3"), 4: ("Show", p + "特殊引路石.mp3"), 5: ("Show", p + "特殊引路石.mp3"),
        }),
        ("81物等热销经济白底Solar Amulet(3-4档保留，5档收紧至82+)", {"Class": "Amulets", "BaseType": "Solar Amulet", "Rarity": "Normal", "ItemLevel": 81}, {
            3: ("Show", p + "高物等底材.mp3"), 4: ("Show", p + "高物等底材.mp3"), 5: ("Hide", SILENT),
        }),
        ("82物等1.0新武器Holy Longsword白底(全档保留)", {"Class": "One Hand Swords", "BaseType": "Holy Longsword", "Rarity": "Normal", "ItemLevel": 82}, {
            3: ("Show", p + "高物等底材.mp3"), 4: ("Show", p + "高物等底材.mp3"), 5: ("Show", p + "高物等底材.mp3"),
        }),
        ("82物等1.0新陷阱Masterwork Trap白底(全档保留)", {"Class": "Traps", "BaseType": "Masterwork Trap", "Rarity": "Normal", "ItemLevel": 82}, {
            3: ("Show", p + "高物等底材.mp3"), 5: ("Show", p + "高物等底材.mp3"),
        }),
        ("官方必显特殊装备AlwaysShow True(3-5档不被Hide吞掉!)", {"Class": "Boots", "BaseType": "Rawhide Boots", "Rarity": "Normal", "ItemLevel": 68, "AlwaysShow": True}, {
            3: ("Show", SILENT), 4: ("Show", SILENT), 5: ("Show", SILENT),
        }),
        ("热修未知新通货RestEx兜底(未进物价表也高光保留)", {"Class": "Stackable Currency", "BaseType": "Future Hotfix Mystery Orb"}, {
            1: ("Show", p + "赛季通货.mp3"), 3: ("Show", p + "赛季通货.mp3"), 5: ("Show", p + "赛季通货.mp3"),
        }),
    ]

    # Visual hierarchy invariant guard (vivid solid fill + strong FontSize contrast!)
    for tid in sorted(parsed_tiers):
        blks = parsed_tiers[tid]
        _, _, m_sz, m_bg = simulate_drop_visual(blks, {"Class": "Stackable Currency", "BaseType": "Mirror of Kalandra"})
        _, _, d_sz, d_bg = simulate_drop_visual(blks, {"Class": "Stackable Currency", "BaseType": "Divine Orb"})
        _, _, a_sz, a_bg = simulate_drop_visual(blks, {"Class": "Stackable Currency", "BaseType": "Orb of Annulment"})
        _, _, c_sz, c_bg = simulate_drop_visual(blks, {"Class": "Stackable Currency", "BaseType": "Chaos Orb"})
        if m_sz != 45 or d_sz != 45:
            errors.append(f"[VIS FAIL] Tier {tid}: Mirror({m_sz})/Divine({d_sz}) must be SetFontSize 45")
        if m_bg is None or m_bg[3] != 255 or max(m_bg[:3]) < 180:
            errors.append(f"[VIS FAIL] Tier {tid}: Mirror bg must be vivid opaque fill, got {m_bg}")
        if d_bg is None or d_bg[3] != 255 or max(d_bg[:3]) < 180:
            errors.append(f"[VIS FAIL] Tier {tid}: Divine bg must be vivid opaque fill, got {d_bg}")
        if a_sz is None or c_sz is None or not (d_sz > a_sz > c_sz):
            errors.append(f"[VIS FAIL] Tier {tid}: FontSize hierarchy must satisfy Divine({d_sz}) > Annul({a_sz}) > Chaos({c_sz})")
        if tid <= 4:
            _, _, e_sz, _ = simulate_drop_visual(blks, {"Class": "Stackable Currency", "BaseType": "Exalted Orb", "StackSize": 1})
            if e_sz is None or not (c_sz > e_sz):
                errors.append(f"[VIS FAIL] Tier {tid}: FontSize hierarchy must satisfy Chaos({c_sz}) > Exalted({e_sz})")

    sim_passed = 0
    sim_total = 0
    for label, item, expectations in test_cases:
        for tid, (exp_act, exp_snd) in expectations.items():
            sim_total += 1
            if tid not in parsed_tiers:
                errors.append(f"[SIM FAIL] Tier {tid} '{label}': filter file missing/unparsed")
                continue
            act, matched_title, snd = simulate_drop(parsed_tiers[tid], item)
            if act != exp_act:
                errors.append(f"[SIM FAIL] Tier {tid} '{label}': expected {exp_act}, got {act} (matched: {matched_title})")
            elif exp_snd == SILENT:
                if snd is not None:
                    errors.append(f"[SIM FAIL] Tier {tid} '{label}': expected silence, got {snd} (matched: {matched_title})")
                else:
                    sim_passed += 1
            elif exp_snd is not None and snd != exp_snd:
                errors.append(f"[SIM FAIL] Tier {tid} '{label}': expected sound {exp_snd}, got {snd} (matched: {matched_title})")
            else:
                sim_passed += 1

    if not quiet:
        print("=== Validation Summary ===")
        _pal_labels = {
            "neversink": "neversink 经典优化版（默认）",
            "vivid": "vivid 鲜艳高亮 v4.0",
            "velvet": "velvet 经典丝绒",
        }
        print(f"  Palette           : {pal_name} ({_pal_labels.get(pal_name, pal_name)})")
        print(f"  Filters validated : {len(parsed_tiers)}/{len(cfg['tiers'])}")
        print(f"  Simulated checks  : {sim_passed}/{sim_total} passed")
        print(f"  Audio coverage    : {len(used_sfx)}/{len(manifest_sfx)} active across 5 tiers")
        print(f"  Warnings          : {len(warnings)}")
        print(f"  Errors            : {len(errors)}")
        for w in warnings[:20]:
            print("  [WARN]", w)
        for e in errors[:40]:
            print("  [ERR] ", e)
    return {
        "ok": len(errors) == 0,
        "palette": pal_name,
        "filters_validated": len(parsed_tiers),
        "filters_expected": len(cfg["tiers"]),
        "sim_passed": sim_passed,
        "sim_total": sim_total,
        "used_sfx_count": len(used_sfx),
        "total_sfx_count": len(manifest_sfx),
        "unused_sfx": unused_sfx,
        "warnings": warnings,
        "errors": errors,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate generated POE2 1.0 AA Mixed Item Filters")
    parser.add_argument("--filter-dir", type=Path, default=DEFAULT_FILTER_DIR)
    parser.add_argument("--assets-dir", type=Path, default=DEFAULT_ASSETS_DIR)
    parser.add_argument("--sfx-root", type=Path, default=None)
    parser.add_argument("--palette", type=str, default=None, choices=["neversink", "vivid", "velvet"], help="按指定配色方案审计（默认读取 filter_config.json 的 default_palette，即 neversink）")
    args = parser.parse_args()
    res = validate_all_filters(
        filter_dir=args.filter_dir,
        assets_dir=args.assets_dir,
        sfx_root=args.sfx_root,
        palette=args.palette,
    )
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())

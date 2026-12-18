#!/usr/bin/env python3
r"""
Comprehensive Automated Validator & Simulated Drop Tester for POE2 1.0 Optimized Mixed Filters.

Checks:
  1. UTF-8 without BOM, pathofexile.com size limit (<400 KB), LF endings.
  2. Strict PoE2 syntax: balanced quotes, no unquoted tokens, operator spacing, SetFontSize 18..45,
     valid RGB(A) values, valid MinimapIcon & PlayEffect colors/shapes.
  3. Website subscription safety: zero strict `CustomAlertSound`, every `CustomAlertSoundOptional`
     uses pure ASCII no-space relative path, paired with `PlayAlertSound` fallback, and target .mp3 exists.
  4. Official 1.0.0c BaseItemTypes verification: every `BaseType ==` token exists in game DB.
  5. Toolbox price-patch visual contrast audit: no bright red/purple/white background clashes.
  6. Real PoE2 drop-evaluation simulation across 30+ scenarios on all 5 tiers.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

TOOLBOX_ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_ASSETS_DIR = TOOLBOX_ROOT / "assets" / "filter"
DEFAULT_FILTER_DIR = TOOLBOX_ROOT / "cache" / "generated_filters"
DEFAULT_SFX_ROOT = DEFAULT_ASSETS_DIR

VALID_COLORS = {"Red", "Green", "Blue", "Brown", "White", "Yellow", "Cyan", "Grey", "Orange", "Pink", "Purple"}
VALID_SHAPES = {"Circle", "Diamond", "Hexagon", "Square", "Star", "Triangle", "Cross", "Moon", "Raindrop", "Kite", "Pentagon", "UpsideDownHouse"}
RARITY_ORDER = {"Normal": 0, "Magic": 1, "Rare": 2, "Unique": 3}


@dataclass
class Block:
    line_no: int
    action: str
    title: str
    conds: list[str] = field(default_factory=list)
    actions: list[str] = field(default_factory=list)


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
            if s.startswith((
                "SetTextColor", "SetBorderColor", "SetBackgroundColor", "SetFontSize",
                "MinimapIcon", "PlayEffect", "PlayAlertSound", "CustomAlertSound",
                "DisableDropSound", "EnableDropSound",
            )):
                cur.actions.append(s)
            else:
                cur.conds.append(s)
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
            icls = item.get("Class", "")
            if "==" in c.split('"')[0]:
                if icls not in vals:
                    return False
            else:
                if not any(v in icls for v in vals):
                    return False
        elif c.startswith("BaseType "):
            vals = re.findall(r'"([^"]+)"', c)
            ibt = item.get("BaseType", "")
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
            "Corrupted ", "TwiceCorrupted ", "IsVaalUnique ", "Mirrored ",
            "Identified ", "FracturedItem ", "Scourged ", "AnyEnchantment ",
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
            pool = set(re.findall(r'"([^"]+)"', m.group(3)))
            mods = item.get("ExplicitMods", [])
            hits = sum(1 for x in mods if x in pool)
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


def validate_all_filters(
    *,
    filter_dir: Path = DEFAULT_FILTER_DIR,
    assets_dir: Path = DEFAULT_ASSETS_DIR,
    sfx_root: Path | None = None,
    quiet: bool = False,
) -> dict[str, Any]:
    filter_dir = Path(filter_dir)
    assets_dir = Path(assets_dir)
    sfx_base = Path(sfx_root) if sfx_root is not None else assets_dir

    cfg = json.loads((assets_dir / "filter_config.json").read_text(encoding="utf-8"))
    meta_map = json.loads((assets_dir / "item_metadata_map.json").read_text(encoding="utf-8"))["en_by_metadata"]
    valid_en = set(meta_map.values())

    errors: list[str] = []
    warnings: list[str] = []
    parsed_tiers: dict[int, list[Block]] = {}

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
            errors.append(f"{fpath.name}: Contains UTF-8 BOM (strip BOM for pathofexile.com)")
        if b"\r\n" in raw:
            warnings.append(f"{fpath.name}: Contains CRLF (LF preferred)")
        if len(text) > 400_000:
            errors.append(f"{fpath.name}: Exceeds 400k char safety limit ({len(text)})")

        # 2. Line-level syntax audit
        for ln_no, line in enumerate(text.splitlines(), 1):
            s = line.strip()
            if not s or s.startswith("#"):
                continue
            code_part = s.split("#", 1)[0].strip()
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
            if s.startswith("CustomAlertSound "):
                errors.append(f"{fpath.name}:{ln_no} Uses strict CustomAlertSound instead of Optional!")
            if s.startswith("SetFontSize "):
                sz = int(s.split()[1])
                if not (18 <= sz <= 45):
                    errors.append(f"{fpath.name}:{ln_no} SetFontSize out of 18..45: {sz}")
            if s.startswith(("SetTextColor ", "SetBorderColor ", "SetBackgroundColor ")):
                nums = [int(x) for x in s.split()[1:]]
                if len(nums) not in (3, 4) or any(not (0 <= n <= 255) for n in nums):
                    errors.append(f"{fpath.name}:{ln_no} Invalid color values: {s}")
            if s.startswith("MinimapIcon "):
                parts = s.split()
                if len(parts) != 4 or parts[1] not in ("0", "1", "2") or parts[2] not in VALID_COLORS or parts[3] not in VALID_SHAPES:
                    errors.append(f"{fpath.name}:{ln_no} Invalid MinimapIcon: {s}")
            if s.startswith("PlayEffect "):
                parts = s.split()
                if len(parts) not in (2, 3) or parts[1] not in VALID_COLORS:
                    errors.append(f"{fpath.name}:{ln_no} Invalid PlayEffect: {s}")

        # 3. Block-level checks: sound pairing, ASCII sound paths, audio existence, BaseType DB, Toolbox visual contrast
        for b in blocks:
            has_opt_snd = False
            has_builtin_snd = False
            for a in b.actions:
                if a.startswith("PlayAlertSound "):
                    has_builtin_snd = True
                if a.startswith("CustomAlertSoundOptional "):
                    has_opt_snd = True
                    m = re.match(r'^CustomAlertSoundOptional\s+"([^"]+)"\s+(\d+)$', a)
                    if not m:
                        errors.append(f"{fpath.name}:{b.line_no} Malformed CustomAlertSoundOptional: {a}")
                    else:
                        sp, vol = m.group(1), int(m.group(2))
                        if not sp.isascii() or " " in sp or "\\" in sp:
                            errors.append(f"{fpath.name}:{b.line_no} Non-ASCII/space/backslash sound path: {sp}")
                        if not (0 <= vol <= 300):
                            errors.append(f"{fpath.name}:{b.line_no} Sound volume out of 0..300: {vol}")
                        disk_path = sfx_base / sp
                        if not disk_path.exists() or disk_path.stat().st_size == 0:
                            errors.append(f"{fpath.name}:{b.line_no} Missing/empty audio file on disk: {disk_path}")
                if b.action == "Show" and a.startswith("SetBackgroundColor "):
                    r, g, bl = [int(x) for x in a.split()[1:4]]
                    # Toolbox contrast check: no bright red/purple/white background that swallows 5-tier [price] tags
                    if (r > 140 and g < 60 and bl < 80) or (r > 100 and g < 60 and bl > 150) or (r > 200 and g > 200 and bl > 200):
                        errors.append(f"{fpath.name}:{b.line_no} Background RGB({r},{g},{bl}) clashes with toolbox 5-tier [price] colors!")

            if has_opt_snd and not has_builtin_snd:
                errors.append(f"{fpath.name}:{b.line_no} CustomAlertSoundOptional without PlayAlertSound fallback!")

            # Official 1.0.0c BaseItemTypes check for BaseType == lines
            for c in b.conds:
                if c.startswith("BaseType =="):
                    for tok in re.findall(r'"([^"]+)"', c):
                        if tok not in valid_en:
                            errors.append(f"{fpath.name}:{b.line_no} Exact BaseType NOT in 1.0.0c DB: '{tok}'")

    # 4. Simulated Drop Test Suite across all 5 tiers!
    test_cases: list[tuple[str, dict[str, Any], dict[int, tuple[str, str | None]]]] = [
        ("神圣石(好运来)", {"Class": "Stackable Currency", "BaseType": "Divine Orb"}, {
            1: ("Show", "mix_sfx/divine.mp3"), 2: ("Show", "mix_sfx/divine.mp3"),
            3: ("Show", "mix_sfx/divine.mp3"), 4: ("Show", "mix_sfx/divine.mp3"), 5: ("Show", "mix_sfx/divine.mp3"),
        }),
        ("希拉斯的印记(130D实时T0)", {"Class": "Stackable Currency", "BaseType": "Mark of Silas"}, {
            1: ("Show", "mix_sfx/season_t0.mp3"), 3: ("Show", "mix_sfx/season_t0.mp3"), 5: ("Show", "mix_sfx/season_t0.mp3"),
        }),
        ("未切割19级技能宝石(2.56C速刷必留!)", {"Class": "Uncut Skill Gems", "BaseType": "Uncut Skill Gem (Level 19)"}, {
            1: ("Show", "mix_sfx/gem_skill.mp3"), 2: ("Show", "mix_sfx/gem_skill.mp3"),
            3: ("Show", "mix_sfx/gem_skill.mp3"), 4: ("Show", "mix_sfx/gem_skill.mp3"), 5: ("Hide", None),
        }),
        ("未切割18级技能宝石(进阶起隐藏)", {"Class": "Uncut Skill Gems", "BaseType": "Uncut Skill Gem (Level 18)"}, {
            1: ("Show", None), 2: ("Show", None), 3: ("Hide", None), 4: ("Hide", None), 5: ("Hide", None),
        }),
        ("未切割19级精魂宝石(2.69C速刷必留!)", {"Class": "Uncut Spirit Gems", "BaseType": "Uncut Spirit Gem (Level 19)"}, {
            3: ("Show", "mix_sfx/gem_spirit.mp3"), 4: ("Show", "mix_sfx/gem_spirit.mp3"), 5: ("Hide", None),
        }),
        ("未切割8级精魂宝石(13.38C意外宝藏!)", {"Class": "Uncut Spirit Gems", "BaseType": "Uncut Spirit Gem (Level 8)"}, {
            3: ("Show", "mix_sfx/gem_spirit.mp3"), 4: ("Show", "mix_sfx/gem_spirit.mp3"),
        }),
        ("完美身躯符文(1D，根治剑心子串误隐藏BUG)", {"Class": "Augment", "BaseType": "Perfect Body Rune"}, {
            1: ("Show", "mix_sfx/rune_super.mp3"), 3: ("Show", "mix_sfx/rune_super.mp3"),
            4: ("Show", "mix_sfx/rune_super.mp3"), 5: ("Show", "mix_sfx/rune_super.mp3"),
        }),
        ("低级身躯符文(进阶起隐藏)", {"Class": "Augment", "BaseType": "Body Rune"}, {
            1: ("Show", None), 2: ("Show", None), 3: ("Hide", None), 4: ("Hide", None), 5: ("Hide", None),
        }),
        ("佳华尼辐照灵核(9.16D实时T0)", {"Class": "Augment", "BaseType": "Jiquani's Soul Core of Radiance"}, {
            3: ("Show", "mix_sfx/soulcore_super.mp3"), 5: ("Show", "mix_sfx/soulcore_super.mp3"),
        }),
        ("阿兹莫里圣物厅钥匙(100.5D实时T0)", {"Class": "Vault Keys", "BaseType": "Azmeri Reliquary Key"}, {
            3: ("Show", "mix_sfx/vault_key_t0.mp3"), 5: ("Show", "mix_sfx/vault_key_t0.mp3"),
        }),
        ("T15迷雾亢奋特殊引路石(妹子语音)", {"Class": "Waystones", "BaseType": "Waystone (Tier 15)", "AnyEnchantment": True}, {
            3: ("Show", "mix_sfx/waystone_special.mp3"), 4: ("Show", "mix_sfx/waystone_special.mp3"), 5: ("Show", "mix_sfx/waystone_special.mp3"),
        }),
        ("T15常规引路石(剑心清晰报幕)", {"Class": "Waystones", "BaseType": "Waystone (Tier 15)", "Rarity": "Rare"}, {
            3: ("Show", "mix_sfx/waystone.mp3"), 4: ("Show", "mix_sfx/waystone.mp3"), 5: ("Show", "mix_sfx/waystone.mp3"),
        }),
        ("T12引路石(进阶低调留，速刷隐藏)", {"Class": "Waystones", "BaseType": "Waystone (Tier 12)"}, {
            2: ("Show", None), 3: ("Show", None), 4: ("Hide", None), 5: ("Hide", None),
        }),
        ("T5低阶引路石(进阶起隐藏)", {"Class": "Waystones", "BaseType": "Waystone (Tier 5)"}, {
            1: ("Show", None), 2: ("Show", None), 3: ("Hide", None), 4: ("Hide", None), 5: ("Hide", None),
        }),
        ("75物等巨灵币(已过升华4，进阶起隐藏)", {"Class": "Trial Coins", "BaseType": "Djinn Barya", "ItemLevel": 75}, {
            1: ("Show", None), 2: ("Show", None), 3: ("Hide", None), 4: ("Hide", None), 5: ("Hide", None),
        }),
        ("80物等巨灵币(4层卖钱档，进阶/速刷留)", {"Class": "Trial Coins", "BaseType": "Djinn Barya", "ItemLevel": 80}, {
            3: ("Show", None), 4: ("Show", None), 5: ("Hide", None),
        }),
        ("83物等巨灵币(顶级全留)", {"Class": "Trial Coins", "BaseType": "Djinn Barya", "ItemLevel": 83}, {
            3: ("Show", "mix_sfx/trial_coin.mp3"), 5: ("Show", "mix_sfx/trial_coin.mp3"),
        }),
        ("重革腰带机会石底材(嘤嘤嘤，速刷稳留)", {"Class": "Belts", "BaseType": "Heavy Belt", "Rarity": "Normal"}, {
            3: ("Show", "mix_sfx/chance_base.mp3"), 4: ("Show", "mix_sfx/chance_base.mp3"), 5: ("Hide", None),
        }),
        ("82物等双子弓顶级白底(妹子语音全留)", {"Class": "Bows", "BaseType": "Gemini Bow", "Rarity": "Normal", "ItemLevel": 82}, {
            3: ("Show", "mix_sfx/top_base_82.mp3"), 4: ("Show", "mix_sfx/top_base_82.mp3"), 5: ("Show", "mix_sfx/top_base_82.mp3"),
        }),
        ("垃圾黄装短弓ilvl80 T2(进阶/速刷彻底隐藏)", {"Class": "Bows", "BaseType": "Shortbow", "Rarity": "Rare", "ItemLevel": 80, "UnidentifiedItemTier": 2}, {
            1: ("Show", None), 2: ("Show", None), 3: ("Hide", None), 4: ("Hide", None), 5: ("Hide", None),
        }),
        ("15品质白装拆解垃圾(进阶起彻底隐藏)", {"Class": "Bows", "BaseType": "Shortbow", "Rarity": "Normal", "Quality": 15, "ItemLevel": 80}, {
            1: ("Show", None), 2: ("Show", None), 3: ("Hide", None), 4: ("Hide", None), 5: ("Hide", None),
        }),
        ("75物等普通抗性戒(进阶起彻底隐藏)", {"Class": "Rings", "BaseType": "Ruby Ring", "Rarity": "Rare", "ItemLevel": 75, "UnidentifiedItemTier": 1}, {
            1: ("Show", None), 2: ("Show", None), 3: ("Hide", None), 4: ("Hide", None), 5: ("Hide", None),
        }),
        ("普通垃圾暗金鞋(进阶起彻底隐藏)", {"Class": "Boots", "BaseType": "Rawhide Boots", "Rarity": "Unique", "Sockets": 0}, {
            1: ("Show", "mix_sfx/unique_normal.mp3"), 2: ("Show", "mix_sfx/unique_normal.mp3"),
            3: ("Hide", None), 4: ("Hide", None), 5: ("Hide", None),
        }),
        ("猎首超级传奇(哇哦牛的一匹!)", {"Class": "Belts", "BaseType": "Heavy Belt", "Rarity": "Unique"}, {
            1: ("Show", "mix_sfx/unique_super.mp3"), 3: ("Show", "mix_sfx/unique_super.mp3"), 5: ("Show", "mix_sfx/unique_super.mp3"),
        }),
        ("普通单颗崇高石(剑心报幕，速刷保留，打宝隐藏)", {"Class": "Stackable Currency", "BaseType": "Exalted Orb", "StackSize": 1}, {
            3: ("Show", "mix_sfx/exalt_orb.mp3"), 4: ("Show", "mix_sfx/exalt_orb.mp3"), 5: ("Hide", None),
        }),
        ("高级崇高石(妹子语音，全留)", {"Class": "Stackable Currency", "BaseType": "Greater Exalted Orb"}, {
            3: ("Show", "mix_sfx/exalt_greater.mp3"), 5: ("Show", "mix_sfx/exalt_greater.mp3"),
        }),
        ("3堆叠崇高石(打宝也留)", {"Class": "Stackable Currency", "BaseType": "Exalted Orb", "StackSize": 3}, {
            5: ("Show", "mix_sfx/exalt_orb.mp3"),
        }),
        ("点金石/瓦尔/精华(方案2速刷稳留，打宝隐藏)", {"Class": "Stackable Currency", "BaseType": "Orb of Alchemy"}, {
            3: ("Show", None), 4: ("Show", None), 5: ("Hide", None),
        }),
        ("富豪石(方案2进阶稳留，速刷隐藏)", {"Class": "Stackable Currency", "BaseType": "Regal Orb"}, {
            3: ("Show", None), 4: ("Hide", None), 5: ("Hide", None),
        }),
        ("金币600堆叠(进阶留，速刷隐藏)", {"Class": "Stackable Currency", "BaseType": "Gold", "StackSize": 600}, {
            3: ("Show", None), 4: ("Hide", None), 5: ("Hide", None),
        }),
        ("金币1200堆叠(速刷留，打宝隐藏)", {"Class": "Stackable Currency", "BaseType": "Gold", "StackSize": 1200}, {
            4: ("Show", None), 5: ("Hide", None),
        }),
    ]

    sim_passed = 0
    sim_total = 0
    for label, item, expectations in test_cases:
        for tid, (exp_act, exp_snd) in expectations.items():
            sim_total += 1
            act, matched_title, snd = simulate_drop(parsed_tiers[tid], item)
            if act != exp_act:
                errors.append(f"[SIM FAIL] Tier {tid} '{label}': expected {exp_act}, got {act} (matched: {matched_title})")
            elif exp_snd is not None and snd != exp_snd:
                errors.append(f"[SIM FAIL] Tier {tid} '{label}': expected sound {exp_snd}, got {snd} (matched: {matched_title})")
            else:
                sim_passed += 1

    if not quiet:
        print(f"=== Validation Summary ===")
        print(f"  Filters validated : {len(parsed_tiers)}/5")
        print(f"  Simulated checks  : {sim_passed}/{sim_total} passed")
        print(f"  Warnings          : {len(warnings)}")
        print(f"  Errors            : {len(errors)}")
        for w in warnings[:20]:
            print("  [WARN]", w)
        for e in errors[:40]:
            print("  [ERR] ", e)
    return {
        "ok": len(errors) == 0,
        "filters_validated": len(parsed_tiers),
        "filters_expected": len(cfg["tiers"]),
        "sim_passed": sim_passed,
        "sim_total": sim_total,
        "warnings": warnings,
        "errors": errors,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate generated POE2 1.0 Optimized Mixed Item Filters")
    parser.add_argument("--filter-dir", type=Path, default=DEFAULT_FILTER_DIR)
    parser.add_argument("--assets-dir", type=Path, default=DEFAULT_ASSETS_DIR)
    parser.add_argument("--sfx-root", type=Path, default=None)
    args = parser.parse_args()
    res = validate_all_filters(
        filter_dir=args.filter_dir,
        assets_dir=args.assets_dir,
        sfx_root=args.sfx_root,
    )
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())

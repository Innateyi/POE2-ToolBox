"""
POE2 每日动态物价过滤器 — 全量静态语法、PoE2 1.0.3 类名/底材合法性、语音门禁与确定性模拟掉落校验器。

落盘前在暂存目录执行，任何错误均中止部署，绝不把损坏过滤写入游戏目录。
"""
from __future__ import annotations

from dataclasses import dataclass, field
import re
from pathlib import Path
from typing import Any

from . import market_filter_builder as mfb
from . import market_filter_data as mfd

# 来自 NeverSink PoE2 1.0.3 实测验真的全部精确 Class == 名称
VERIFIED_POE2_EXACT_CLASSES: frozenset[str] = frozenset({
    "Amulets", "Augment", "Belts", "Body Armours", "Boots", "Bows", "Bucklers",
    "Charms", "Coin", "Crest Shields", "Crossbows", "Daggers", "Expedition Logbook",
    "Fishing Rods", "Foci", "Gloves", "Helmets", "Incubators", "Instance Local Items",
    "Jewels", "Life Flasks", "Mana Flasks", "Omen", "One Hand Maces", "One Hand Swords",
    "Pinnacle Keys", "Quarterstaves", "Quest Items", "Quivers", "Rings", "Sceptres",
    "Skill Gems", "Spears", "Stackable Currency", "Staves", "Support Gems", "Talismans",
    "Targes", "Tower Shields", "Traps", "Two Hand Maces", "Two Hand Swords",
    "Vault Keys", "Wands", "Waystones", "Wombgifts",
})

VALID_COLORS: frozenset[str] = frozenset({
    "Red", "Green", "Blue", "Brown", "White", "Yellow", "Cyan", "Grey", "Orange", "Pink", "Purple",
})
VALID_SHAPES: frozenset[str] = frozenset({
    "Circle", "Diamond", "Hexagon", "Square", "Star", "Triangle",
    "Cross", "Moon", "Raindrop", "Kite", "Pentagon", "UpsideDownHouse",
})
RARITY_RANK: dict[str, int] = {"Normal": 0, "Magic": 1, "Rare": 2, "Unique": 3}

_QUOTED_RE = re.compile(r'"([^"]*)"')
_CUSTOM_OPT_RE = re.compile(r'^CustomAlertSoundOptional\s+"([^"]+)"\s+(\d+)\s*$')
_COLOR_LINE_RE = re.compile(r'^Set(?:Text|Border|Background)Color\s+(\d+)\s+(\d+)\s+(\d+)(?:\s+(\d+))?\s*$')
_FONT_RE = re.compile(r'^SetFontSize\s+(\d+)\s*$')
_ICON_RE = re.compile(r'^MinimapIcon\s+([012])\s+([A-Za-z]+)\s+([A-Za-z]+)\s*$')
_BEAM_RE = re.compile(r'^PlayEffect\s+([A-Za-z]+)(?:\s+(Temp))?\s*$')
_TAG_RE = re.compile(r"\[([A-Za-z0-9_+]+)\]")

_ACTION_PREFIXES = (
    "SetTextColor", "SetBorderColor", "SetBackgroundColor", "SetFontSize",
    "CustomAlertSound", "PlayAlertSound", "DisableDropSound", "EnableDropSound",
    "MinimapIcon", "PlayEffect", "Continue",
)


@dataclass
class FilterBlock:
    line_no: int
    action: str
    header: str
    tag: str = ""
    conds: list[str] = field(default_factory=list)
    actions: list[str] = field(default_factory=list)


def parse_filter_blocks(text: str) -> list[FilterBlock]:
    blocks: list[FilterBlock] = []
    lines = text.splitlines()
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        if line.startswith(("Show", "Hide", "Minimal")):
            action = line.split()[0]
            m_tag = _TAG_RE.search(line)
            blk = FilterBlock(line_no=i + 1, action=action, header=line, tag=m_tag.group(1) if m_tag else "")
            i += 1
            while i < n and (lines[i].startswith("    ") or lines[i].startswith("\t")):
                s = lines[i].strip()
                if s and not s.startswith("#"):
                    if any(s.startswith(p) for p in _ACTION_PREFIXES):
                        blk.actions.append(s)
                    else:
                        blk.conds.append(s)
                i += 1
            blocks.append(blk)
        else:
            i += 1
    return blocks


def _cmp_num(actual: int, op: str, expected: int) -> bool:
    if op in ("", "=", "=="):
        return actual == expected
    if op == ">=":
        return actual >= expected
    if op == "<=":
        return actual <= expected
    if op == ">":
        return actual > expected
    if op == "<":
        return actual < expected
    return False


def _match_condition(cond: str, item: dict[str, Any]) -> bool:
    parts = cond.split()
    if not parts:
        return True
    key = parts[0]

    if key == "BaseType":
        tokens = _QUOTED_RE.findall(cond)
        bt = str(item.get("BaseType") or "")
        if "==" in cond.split('"', 1)[0]:
            return bt in tokens
        return any(tok in bt for tok in tokens)

    if key == "Class":
        tokens = _QUOTED_RE.findall(cond)
        cls_v = str(item.get("Class") or "")
        if "==" in cond.split('"', 1)[0]:
            return cls_v in tokens
        return any(tok in cls_v for tok in tokens)

    if key == "Rarity":
        rest = parts[1:]
        actual_r = RARITY_RANK.get(str(item.get("Rarity") or "Normal"), 0)
        if rest and rest[0] in ("<=", ">=", "<", ">", "=", "=="):
            op = rest[0]
            target_r = RARITY_RANK.get(rest[1], 0)
            return _cmp_num(actual_r, op, target_r)
        return any(actual_r == RARITY_RANK.get(r, -1) for r in rest)

    if key in ("ItemLevel", "AreaLevel", "StackSize", "Sockets", "Quality", "GemLevel", "WaystoneTier", "UnidentifiedItemTier"):
        actual_n = int(item.get(key, 0))
        if len(parts) >= 3 and parts[1] in ("<=", ">=", "<", ">", "=", "=="):
            return _cmp_num(actual_n, parts[1], int(parts[2]))
        if len(parts) >= 2:
            return actual_n == int(parts[1])
        return False

    if key in ("Corrupted", "TwiceCorrupted", "Mirrored", "HasVaalUniqueMod", "FracturedItem", "AlwaysShow", "AnyEnchantment", "Identified"):
        want = parts[1].lower() == "true" if len(parts) >= 2 else True
        return bool(item.get(key, False)) is want

    if key == "HasExplicitMod":
        mods = [str(m) for m in (item.get("ExplicitMods") or ())]
        tokens = _QUOTED_RE.findall(cond)
        min_cnt = 1
        m_cnt = re.search(r">=\s*(\d+)", cond)
        if m_cnt:
            min_cnt = int(m_cnt.group(1))
        matched = sum(1 for mod in mods if any(tok in mod for tok in tokens))
        return matched >= min_cnt

    return True


def simulate_drop(blocks: list[FilterBlock], item: dict[str, Any]) -> tuple[str, str, str, int]:
    """返回首个命中规则的 (action, header, sound_rel_path, volume)。"""
    for blk in blocks:
        if all(_match_condition(c, item) for c in blk.conds):
            snd_rel, vol = "", 0
            for act in blk.actions:
                m = _CUSTOM_OPT_RE.match(act)
                if m:
                    snd_rel, vol = m.group(1), int(m.group(2))
                    break
            return blk.action, blk.header, snd_rel, vol
    return "Show", "(default-unmatched)", "", 0


def validate_single_filter(
    path: Path,
    *,
    tier_id: int,
    sfx_dir: Path,
    valid_en: set[str],
    sfx_folder: str = mfb.SFX_FOLDER_NAME,
    plan: dict[str, Any] | None = None,
) -> list[str]:
    errors: list[str] = []
    raw = path.read_bytes()
    if raw.startswith(b"\xef\xbb\xbf"):
        errors.append(f"{path.name}: 包含 UTF-8 BOM")
    text = raw.decode("utf-8")
    if "\r" in text:
        errors.append(f"{path.name}: 包含 CRLF 回车符（要求纯 LF）")
    if len(raw) < 12_000:
        errors.append(f"{path.name}: 文件过小 ({len(raw)} 字节)，疑似截断")
    if len(raw) > 400_000:
        errors.append(f"{path.name}: 文件过大 ({len(raw)} 字节 > 400KB)")
    if mfb.MANAGED_HEADER_MARKER not in text:
        errors.append(f"{path.name}: 缺少托管标头")

    blocks = parse_filter_blocks(text)
    if len(blocks) < 30:
        errors.append(f"{path.name}: 规则块数量异常偏少 ({len(blocks)})")

    for blk in blocks:
        # 引号闭合检查
        for line in blk.conds + blk.actions:
            if line.count('"') % 2 != 0:
                errors.append(f"{path.name} L{blk.line_no}: 存在未闭合引号: {line[:80]}")

        # 精确 Class == 与 BaseType == 合法性检查
        for c in blk.conds:
            if c.startswith("Class =="):
                for tok in _QUOTED_RE.findall(c):
                    if tok not in VERIFIED_POE2_EXACT_CLASSES:
                        errors.append(f"{path.name} L{blk.line_no}: 非法精确 Class == '{tok}'")
            elif c.startswith("BaseType =="):
                if valid_en:
                    for tok in _QUOTED_RE.findall(c):
                        if tok not in valid_en:
                            errors.append(f"{path.name} L{blk.line_no}: 未知 BaseType == '{tok}'")

        # 动作合法性 + 音频门禁
        has_disable_drop = False
        custom_sounds: list[str] = []
        is_gold_block = any('BaseType == "Gold"' in c for c in blk.conds)

        for act in blk.actions:
            if act.startswith("PlayAlertSound"):
                errors.append(f"{path.name} L{blk.line_no}: 禁止残留 PlayAlertSound: {act}")
            elif act.startswith("CustomAlertSound ") and not act.startswith("CustomAlertSoundOptional "):
                errors.append(f"{path.name} L{blk.line_no}: 禁止使用严格 CustomAlertSound（必须用 Optional）")
            elif act.startswith("CustomAlertSoundOptional"):
                custom_sounds.append(act)
            elif act == "DisableDropSound":
                has_disable_drop = True
            elif act.startswith("SetFontSize"):
                mf = _FONT_RE.match(act)
                if not mf or not (18 <= int(mf.group(1)) <= 45):
                    errors.append(f"{path.name} L{blk.line_no}: SetFontSize 越界或格式无效: {act}")
            elif act.startswith(("SetTextColor", "SetBorderColor", "SetBackgroundColor")):
                mc = _COLOR_LINE_RE.match(act)
                if not mc or any(int(g) > 255 for g in mc.groups() if g is not None):
                    errors.append(f"{path.name} L{blk.line_no}: RGBA 颜色无效: {act}")
            elif act.startswith("MinimapIcon"):
                mi = _ICON_RE.match(act)
                if not mi or mi.group(2) not in VALID_COLORS or mi.group(3) not in VALID_SHAPES:
                    errors.append(f"{path.name} L{blk.line_no}: MinimapIcon 无效: {act}")
            elif act.startswith("PlayEffect"):
                mb = _BEAM_RE.match(act)
                if not mb or mb.group(1) not in VALID_COLORS:
                    errors.append(f"{path.name} L{blk.line_no}: PlayEffect 无效: {act}")

        if not has_disable_drop:
            errors.append(f"{path.name} L{blk.line_no}: 缺少 DisableDropSound")

        if blk.action == "Hide" and custom_sounds:
            errors.append(f"{path.name} L{blk.line_no}: Hide 块不应携带音频")

        if is_gold_block and custom_sounds:
            errors.append(f"{path.name} L{blk.line_no}: 金币块必须严格静音")

        if len(custom_sounds) > 1:
            errors.append(f"{path.name} L{blk.line_no}: 单块存在多条音效（双响风险）")

        for cs in custom_sounds:
            m = _CUSTOM_OPT_RE.match(cs)
            if not m:
                errors.append(f"{path.name} L{blk.line_no}: CustomAlertSoundOptional 格式错误: {cs}")
                continue
            rel, vol_s = m.group(1), m.group(2)
            vol = int(vol_s)
            if not (1 <= vol <= 300):
                errors.append(f"{path.name} L{blk.line_no}: 音量越界 ({vol})")
            prefix = f"{sfx_folder}/"
            if not rel.startswith(prefix):
                errors.append(f"{path.name} L{blk.line_no}: 音频目录前缀异常: {rel}")
            else:
                fname = rel[len(prefix):]
                fp = sfx_dir / fname
                if not fp.is_file() or fp.stat().st_size == 0:
                    errors.append(f"{path.name} L{blk.line_no}: 引用音频缺失或为空: {fp}")
                # 门禁：非 S+/S 标签严禁播放长 BGM
                if fname in mfb.LONG_BGM_SOUNDS and blk.tag not in ("S+", "S"):
                    errors.append(f"{path.name} L{blk.line_no}: 非 S 档规则 [{blk.tag}] 禁止播放长 BGM ({fname})")

    # 确定性模拟掉落回归测试
    sim_cases: list[tuple[str, dict[str, Any], str, str | None]] = [
        ("魔镜必显+专属BGM", {"Class": "Stackable Currency", "BaseType": "Mirror of Kalandra", "Rarity": "Normal"}, "Show", f"{sfx_folder}/卡兰德的魔镜.mp3"),
        ("神圣石必显+好运来", {"Class": "Stackable Currency", "BaseType": "Divine Orb", "Rarity": "Normal"}, "Show", f"{sfx_folder}/神圣石.mp3"),
        ("知识卷轴开荒显/异界藏", {"Class": "Stackable Currency", "BaseType": "Scroll of Wisdom", "Rarity": "Normal"}, "Show" if tier_id == 1 else "Hide", None),
        ("大堆金币必显且静音", {"Class": "Stackable Currency", "BaseType": "Gold", "StackSize": 6000, "Rarity": "Normal"}, "Show", ""),
        ("极小金币开荒显/异界藏", {"Class": "Stackable Currency", "BaseType": "Gold", "StackSize": 50, "Rarity": "Normal"}, "Show" if tier_id == 1 else "Hide", ""),
        ("Lv20未切割精魂宝石必显", {"Class": "Skill Gems", "BaseType": "Uncut Spirit Gem", "GemLevel": 20, "Rarity": "Normal"}, "Show", f"{sfx_folder}/强辅技能石.mp3"),
        ("AlwaysShow必显", {"Class": "Body Armours", "BaseType": "Vile Robe", "Rarity": "Normal", "AlwaysShow": True}, "Show", None),
        ("双瓦传奇必显", {"Class": "Body Armours", "BaseType": "Silk Robe", "Rarity": "Unique", "TwiceCorrupted": True}, "Show", f"{sfx_folder}/传说.mp3"),
        ("瓦尔异化传奇必显", {"Class": "Bows", "BaseType": "Crude Bow", "Rarity": "Unique", "HasVaalUniqueMod": True}, "Show", f"{sfx_folder}/传说.mp3"),
        ("极品4孔胸甲必显", {"Class": "Body Armours", "BaseType": "Vile Robe", "Rarity": "Normal", "Sockets": 4}, "Show", f"{sfx_folder}/巅峰高潮.mp3"),
        ("T16引路石必显", {"Class": "Waystones", "BaseType": "Waystone (Tier 16)", "WaystoneTier": 16, "Rarity": "Normal"}, "Show", f"{sfx_folder}/超级地图.mp3"),
        ("T8引路石1-2档显/3-5档藏", {"Class": "Waystones", "BaseType": "Waystone (Tier 8)", "WaystoneTier": 8, "Rarity": "Normal"}, "Show" if tier_id <= 2 else "Hide", None),
        ("热修未知新通货RestEx兜底", {"Class": "Stackable Currency", "BaseType": "Unknown Hotfix Orb 99", "Rarity": "Normal"}, "Show", f"{sfx_folder}/请更新过滤器.mp3"),
        ("热修未知新传奇RestEx兜底", {"Class": "Belts", "BaseType": "Unknown Hotfix Belt 99", "Rarity": "Unique"}, "Show", f"{sfx_folder}/请更新过滤器.mp3"),
    ]
    for label, drop, want_act, want_snd in sim_cases:
        got_act, got_hdr, got_snd, _ = simulate_drop(blocks, drop)
        if got_act != want_act:
            errors.append(f"{path.name} 模拟掉落[{label}]: 期望 {want_act}，实际 {got_act} ({got_hdr})")
        if want_snd is not None and got_snd != want_snd:
            errors.append(f"{path.name} 模拟掉落[{label}]: 期望音频 '{want_snd}'，实际 '{got_snd}' ({got_hdr})")

    # 动态快照驱动回归：验证抽奖多传奇（如 Heavy Belt）全 5 档必显且绝不播恭喜发财
    if plan and "Heavy Belt" in (plan.get("uniques", {}).get("multi_special_high") or ()):
        act, hdr, snd, _ = simulate_drop(blocks, {"Class": "Belts", "BaseType": "Heavy Belt", "Rarity": "Unique"})
        if act != "Show":
            errors.append(f"{path.name} 模拟掉落[抽奖多传奇 Heavy Belt]: 期望 Show，实际 {act}")
        if snd.endswith("恭喜发财.mp3"):
            errors.append(f"{path.name} 模拟掉落[抽奖多传奇 Heavy Belt]: 不应播放恭喜发财假大货音 ({hdr})")

    # 验证动态高价 S+ 白底在全 5 档必显
    if plan:
        s_plus_norm = [r for r in (plan.get("normal_rules") or []) if r.get("tier") == "S+"]
        if s_plus_norm:
            sample = s_plus_norm[0]
            act, hdr, snd, _ = simulate_drop(blocks, {
                "Class": "Amulets",
                "BaseType": sample["base_type"],
                "Rarity": "Normal",
                "ItemLevel": max(83, int(sample.get("min_ilvl", 82))),
                "Corrupted": False,
                "Mirrored": False,
            })
            if act != "Show":
                errors.append(f"{path.name} 模拟掉落[S+市集白底 {sample['base_type']}]: 期望 Show，实际 {act}")

    return errors


def validate_all_market_filters(
    filter_dir: Path,
    *,
    cfg: dict[str, Any],
    sfx_dir: Path,
    valid_en: set[str],
    plan: dict[str, Any] | None = None,
) -> dict[str, Any]:
    all_errors: list[str] = []
    checked: list[str] = []
    sfx_folder = str(cfg.get("sfx_folder") or mfb.SFX_FOLDER_NAME)
    for tier_cfg in cfg["tiers"]:
        fp = Path(filter_dir) / tier_cfg["filename"]
        if not fp.is_file():
            all_errors.append(f"缺少生成文件：{fp}")
            continue
        checked.append(tier_cfg["filename"])
        errs = validate_single_filter(
            fp,
            tier_id=int(tier_cfg["id"]),
            sfx_dir=sfx_dir,
            valid_en=valid_en,
            sfx_folder=sfx_folder,
            plan=plan,
        )
        all_errors.extend(errs)
    return {
        "ok": len(all_errors) == 0,
        "checked_files": checked,
        "errors": all_errors,
    }

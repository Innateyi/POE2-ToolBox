"""
NeverSink 官方过滤器 + 纯正「小结巴 + 高燃音乐」无侵入自动注入与同步引擎。

核心设计：
  1. 100% 保留 NeverSink 官方 DEFAULT 配色、字号、小地图图标、光柱、严格度与隐藏逻辑：
     - 仅处理原版带 PlayAlertSound 的 Show 块；原版静音 Show 块与全部 Hide / Continue 装饰块原样不动。
  2. 100% 实听验真纯正小结巴音色 + S 级大货全员高燃音乐 BGM（0 AI 机械女声、0 男声）：
     - 神圣石（好运来）、魔镜（接着奏乐接着舞）、发辫（动感电音）、完美崇高（奏乐+好运来）、
       S 级预兆含光明预兆（11.3s 完整电音奏乐）、破溃/完美混沌/巅峰门票（8s 动感电音）、
       完美工匠/T1 超级传奇/S 级通货大货（恭喜发财）、S 级符文·灵核·雕像·精华·催化剂·情感·骨骸·合金（史诗交响）、
       S 级血脉与 20 级宝石（恭喜发财+强辅技能石）、圣物厅钥匙（交响+宝库钥匙）、Boss 邀请门票（BGM+邀请函）
       全部配备高燃音乐；其余 A/B/C/常规掉落全部使用真·小结巴奶萌原声。
  3. 原版 MP3 无损保留 + 物理响度平衡阶梯音量：
     - 依据 ns_xiaojieba_manifest.json 实测均响（mean_db，跨度 -23.2 ~ -4.9 dB）自动做响度补偿，
       避免极响电音爆耳、轻柔交响听不清，同时严格保持 S > A > 高阶地图 > B > C > 裂片杂项 的听觉层次。
     - 全部使用 CustomAlertSoundOptional + DisableDropSound，缺文件不报错且彻底消除系统掉落叠音。
  4. 跟随 NeverSink 官网作者更新：
     - 复用工具箱现有代理/镜像线路，从 NeverSinkDev/NeverSink-Filter-for-PoE2 (main) 拉取最新 3..6 档；
       离线或拉取失败时自动回退本地缓存或工具箱内置 1.0.3 基准版，绝不阻塞流程。
  5. 隔离部署、旧退役音频自动清理与 SHA256 用户自定义保护：
     - 仅管理 <文档>\\My Games\\Path of Exile 2\\NeverSink小结巴_3..6_*.filter 与 小结巴音效\\*.mp3，
       不触碰 AA 过滤器、AA音效 与官网 OnlineFilters 缓存；自动清理已退役的旧官方 AI/男声 MP3，
       但对用户后续手动替换的同名 MP3 通过 SHA256 指纹永久保护。
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
import ctypes
from dataclasses import dataclass
from datetime import datetime
import hashlib
import json
import os
import re
import shutil
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Callable

from . import config, updater

NEVERSINK_REPO = "NeverSinkDev/NeverSink-Filter-for-PoE2"
NEVERSINK_BRANCH = "main"

SFX_FOLDER_NAME = "小结巴音效"
MANIFEST_FILENAME = "ns_xiaojieba_manifest.json"
BUNDLED_NS_DIRNAME = "neversink_base"
UPSTREAM_CACHE_DIRNAME = "neversink_upstream"
UPSTREAM_META_FILENAME = "ns_filter_upstream_meta.json"
INSTALL_STATE_FILENAME = "ns_filter_install_state.json"

MANAGED_HEADER_MARKER = "# [POE2-ToolBox] NeverSink + 纯正小结巴高燃音乐自动注入版"
LEGACY_MARKET_HEADER_MARKER = "# [POE2-ToolBox] 每日动态物价过滤器"
LEGACY_MARKET_FILTER_FILENAMES: tuple[str, ...] = (
    "POE2_1_剧情开荒.filter",
    "POE2_2_异界拓荒.filter",
    "POE2_3_异界进阶.filter",
    "POE2_4_高效速刷.filter",
    "POE2_5_终局打宝.filter",
)
LEGACY_MARKET_STATE_FILENAME = "market_filter_install_state.json"

# 同步 NeverSink 官方 1~6 六档（1-REGULAR 剧情开荒 ~ 6-UBER-PLUS-STRICT 终局）+ DEFAULT 原版视觉配色
TARGET_TIERS: tuple[tuple[int, str, str, str], ...] = (
    (1, "1-REGULAR", "NeverSink's filter 2 - 1-REGULAR.filter", "NeverSink小结巴_1_REGULAR.filter"),
    (2, "2-SEMI-STRICT", "NeverSink's filter 2 - 2-SEMI-STRICT.filter", "NeverSink小结巴_2_SEMI-STRICT.filter"),
    (3, "3-STRICT", "NeverSink's filter 2 - 3-STRICT.filter", "NeverSink小结巴_3_STRICT.filter"),
    (4, "4-VERY-STRICT", "NeverSink's filter 2 - 4-VERY-STRICT.filter", "NeverSink小结巴_4_VERY-STRICT.filter"),
    (5, "5-UBER-STRICT", "NeverSink's filter 2 - 5-UBER-STRICT.filter", "NeverSink小结巴_5_UBER-STRICT.filter"),
    (6, "6-UBER-PLUS-STRICT", "NeverSink's filter 2 - 6-UBER-PLUS-STRICT.filter", "NeverSink小结巴_6_UBER-PLUS-STRICT.filter"),
)

# 物理响度平衡 + 价值档位阶梯音量：(在 -16.0 dB 参考响度下的基准音量, 最小音量, 最大音量)
# 文子原声母带偏响 (-4.9 ~ -14 dB)，剑心交响偏轻 (-20 ~ -23 dB)，用 /28 dB 补偿斜率实现平衡不爆耳
_REF_MEAN_DB = -16.0
_LOUDNESS_DAMPING_DIV = 28.0
VOLUME_BANDS: dict[str, tuple[int, int, int]] = {
    "S": (240, 110, 300),
    "A": (205, 95, 275),
    "HIGH_MAP": (195, 95, 260),
    "B": (175, 85, 240),
    "C": (155, 75, 220),
    "LOW": (120, 60, 180),
}

# 仅在 S 级才播放高燃音乐的单品通货（若 NeverSink 随行情将其降出 S 级，自动降级为无音乐小结巴短语音）
S_TIER_ONLY_CURRENCY_BGM: dict[str, str] = {
    "Mirror of Kalandra": "卡兰德的魔镜.mp3",
    "Divine Orb": "神圣石.mp3",
    "Hinekora's Lock": "辛格拉的发辫.mp3",
    "Perfect Exalted Orb": "完美崇高石.mp3",
    "Fracturing Orb": "巅峰高潮.mp3",
    "Perfect Chaos Orb": "巅峰高潮.mp3",
    "Perfect Jeweller's Orb": "恭喜发财.mp3",
    "Architect's Orb": "恭喜发财.mp3",
    "Core Destabiliser": "恭喜发财.mp3",
    "Crystallised Corruption": "恭喜发财.mp3",
    "Orb of Extraction": "恭喜发财.mp3",
    "Vaal Cultivation Orb": "恭喜发财.mp3",
    "Perfect Flux": "交响高潮.mp3",
}

# 全档位通用的无音乐小结巴短语音单品（绝不带长 BGM）
EXACT_CURRENCY_SOUND_MAP: dict[str, str] = {
    "Orb of Annulment": "剥离石.mp3",
    "Greater Exalted Orb": "崇高石.mp3",
    "Exalted Orb": "崇高石.mp3",
    "Chaos Orb": "混沌石.mp3",
    "Orb of Alchemy": "点金石.mp3",
    "Regal Orb": "富豪石.mp3",
    "Greater Regal Orb": "富豪石.mp3",
    "Gemcutter's Prism": "宝石匠的棱镜.mp3",
    "Vaal Orb": "瓦尔宝珠.mp3",
    "Orb of Chance": "哥哥好帅.mp3",
    "Chance Shard": "通货碎片.mp3",
    "Cryptic Key": "神秘钥匙.mp3",
    "Greater Jeweller's Orb": "加油.mp3",
}

# 仅在 S 级才播放高燃音乐的门票 / 碎片（非 S 级自动降回无音乐短语音）
S_TIER_ONLY_FRAGMENT_BGM: dict[str, str] = {
    "An Audience with the King": "邀请函.mp3",
    "Kulemak's Invitation": "邀请函.mp3",
    "Raven's Reflection": "邀请函.mp3",
    "Head of the King": "巅峰高潮.mp3",
    "Breachlord Sac": "巅峰高潮.mp3",
    "Origin Cradle": "巅峰高潮.mp3",
    "Origin Spark": "巅峰高潮.mp3",
    "Origin Core": "巅峰高潮.mp3",
    "Ancient Crisis Fragment": "巅峰高潮.mp3",
    "Faded Crisis Fragment": "巅峰高潮.mp3",
    "Weathered Crisis Fragment": "巅峰高潮.mp3",
}

# 全档位通用的无音乐门票 / 碎片小结巴短语音
EXACT_FRAGMENT_SOUND_MAP: dict[str, str] = {
    "Simulacrum": "梦魇拟像.mp3",
    "Expedition Logbook": "先祖秘藏日志.mp3",
    "Sacred Bloom": "神圣之花.mp3",
    "Idol of Estazunti": "神圣之花.mp3",
    "Breachstone": "地图碎片.mp3",
    "Call of the Shadows": "地图碎片.mp3",
    "Sevira's First Signet": "地图碎片.mp3",
    "Sevira's Second Signet": "地图碎片.mp3",
    "Sevira's Third Signet": "地图碎片.mp3",
    "Cowardly Fate": "地图碎片.mp3",
    "Deadly Fate": "地图碎片.mp3",
    "Victorious Fate": "地图碎片.mp3",
    "The Triskelion Reforged": "地图碎片.mp3",
}

# 所有带高燃音乐 BGM 的文件名集合（供门禁校验：严禁出现在 B/C/D 级低价值规则中）
LONG_BGM_SOUNDS: frozenset[str] = frozenset({
    "卡兰德的魔镜.mp3",
    "神圣石.mp3",
    "辛格拉的发辫.mp3",
    "完美崇高石.mp3",
    "高级崇高石.mp3",
    "奏乐预兆.mp3",
    "巅峰高潮.mp3",
    "恭喜发财.mp3",
    "交响高潮.mp3",
    "强辅技能石.mp3",
    "高级强辅技能石.mp3",
    "圣物厅钥匙.mp3",
    "邀请函.mp3",
})

# 传奇珠宝基底名集合
_UNIQUE_JEWEL_BASES: frozenset[str] = frozenset({
    "Diamond",
    "Emerald",
    "Ruby",
    "Sapphire",
    "Time-Lost Diamond",
    "Time-Lost Emerald",
    "Time-Lost Ruby",
    "Time-Lost Sapphire",
    "Timeless Jewel",
})

_QUOTED_TOKEN_RE = re.compile(r'"([^"]*)"')
_PLAY_ALERT_RE = re.compile(
    r"^(\s*)PlayAlertSound(?:Positional)?\s+(\d+|None)(?:\s+(\d+))?(.*)$"
)
_BASETYPE_EXACT_RE = re.compile(r"^(\s*)BaseType\s*==\s*(.+)$")
_VERSION_RE = re.compile(r"^#\s*VERSION:\s*(\S+)", re.MULTILINE)


# =============================================================================
# 1. 资产清单、响度计算与哈希工具
# =============================================================================
def _file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


class _GUID(ctypes.Structure):
    _fields_ = [
        ("Data1", ctypes.c_uint32),
        ("Data2", ctypes.c_uint16),
        ("Data3", ctypes.c_uint16),
        ("Data4", ctypes.c_ubyte * 8),
    ]


_FOLDERID_DOCUMENTS = _GUID(
    0xFDD39AD0,
    0x238F,
    0x46AF,
    (ctypes.c_ubyte * 8)(0xAD, 0xB4, 0x6C, 0x85, 0x48, 0x03, 0x69, 0xC7),
)


def resolve_filter_dir(
    *,
    config_path: Path = config.CONFIG_PATH,
    override: Path | str | None = None,
) -> Path:
    """独立解析 POE2 文档目录（兼容 OneDrive / 自定义文档盘符，不依赖旧 filter_engine.py）。"""
    def _clean(raw: Path | str | None) -> str:
        if raw is None:
            return ""
        s = str(raw).strip()
        if len(s) >= 2 and ((s[0] == '"' and s[-1] == '"') or (s[0] == "'" and s[-1] == "'")):
            s = s[1:-1].strip()
        return s

    ov = _clean(override)
    if ov:
        return Path(ov).expanduser().resolve()
    try:
        saved = _clean(config.load_config(config_path).get("filter_dir"))
        if saved:
            return Path(saved).expanduser().resolve()
    except Exception:
        pass

    docs = Path.home() / "Documents"
    if os.name == "nt":
        try:
            shell32 = ctypes.windll.shell32
            ole32 = ctypes.windll.ole32
            shell32.SHGetKnownFolderPath.argtypes = [
                ctypes.POINTER(_GUID), ctypes.c_uint32, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)
            ]
            shell32.SHGetKnownFolderPath.restype = ctypes.c_long
            ole32.CoTaskMemFree.argtypes = [ctypes.c_void_p]
            ole32.CoTaskMemFree.restype = None
            p_path = ctypes.c_void_p()
            hr = shell32.SHGetKnownFolderPath(ctypes.byref(_FOLDERID_DOCUMENTS), 0, None, ctypes.byref(p_path))
            try:
                if hr == 0 and p_path.value:
                    val = ctypes.wstring_at(p_path.value).strip()
                    if val:
                        docs = Path(val)
            finally:
                if p_path.value:
                    ole32.CoTaskMemFree(p_path)
        except Exception:
            onedrive_docs = Path.home() / "OneDrive" / "Documents"
            if (onedrive_docs / "My Games" / "Path of Exile 2").is_dir():
                docs = onedrive_docs
    return docs / "My Games" / "Path of Exile 2"


def load_manifest(assets_dir: Path = config.ASSETS_FILTER_DIR) -> dict[str, Any]:
    path = Path(assets_dir) / MANIFEST_FILENAME
    if not path.is_file():
        raise FileNotFoundError(f"缺少小结巴音效清单：{path}")
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not isinstance(data.get("entries"), dict):
        raise ValueError(f"小结巴音效清单格式无效：{path}")
    return data


def inspect_assets(assets_dir: Path = config.ASSETS_FILTER_DIR) -> dict[str, Any]:
    """检查工具箱内置的纯正小结巴音效、清单与 4 档 NeverSink 离线基准是否完整。"""
    assets_dir = Path(assets_dir)
    sfx_dir = assets_dir / SFX_FOLDER_NAME
    base_dir = assets_dir / BUNDLED_NS_DIRNAME
    manifest_path = assets_dir / MANIFEST_FILENAME

    missing_sfx: list[str] = []
    missing_base: list[str] = []
    manifest_ok = False
    sfx_count = 0

    if manifest_path.is_file():
        try:
            manifest = load_manifest(assets_dir)
            manifest_ok = True
            entries = manifest.get("entries") or {}
            sfx_count = len(entries)
            for fname in sorted(entries):
                fp = sfx_dir / fname
                if not fp.is_file() or fp.stat().st_size == 0:
                    missing_sfx.append(fname)
        except Exception:
            manifest_ok = False

    for _, _, upstream_name, _ in TARGET_TIERS:
        bp = base_dir / upstream_name
        if not bp.is_file() or bp.stat().st_size == 0:
            missing_base.append(upstream_name)

    return {
        "ok": manifest_ok and sfx_count > 0 and not missing_sfx and not missing_base,
        "manifest_ok": manifest_ok,
        "sfx_count": sfx_count,
        "missing_sfx": missing_sfx,
        "missing_base": missing_base,
        "sfx_dir": str(sfx_dir),
        "base_dir": str(base_dir),
    }


def compute_calibrated_volume(
    sound_filename: str,
    tier_band: str,
    entries: dict[str, Any],
) -> int:
    """
    结合实测均响（mean_db）与价值档位阶梯计算安全播放音量（严格钳制在档位区间内）。
    较响的音频自动下调不爆耳，较轻的交响/原声自动补偿，同时保持 S > A > B/C > 杂项 的听觉层次。
    """
    base_vol, vmin, vmax = VOLUME_BANDS.get(tier_band, VOLUME_BANDS["C"])
    info = entries.get(sound_filename) or {}
    try:
        mean_db = float(info.get("mean_db", _REF_MEAN_DB))
    except (TypeError, ValueError):
        mean_db = _REF_MEAN_DB
    scale = 10.0 ** ((_REF_MEAN_DB - mean_db) / _LOUDNESS_DAMPING_DIV)
    vol = int(round(base_vol * scale))
    return max(vmin, min(vmax, vol))


# =============================================================================
# 2. NeverSink 规则解析、层级判定与精细 BaseType 拆分引擎
# =============================================================================
@dataclass
class _RuleBlock:
    header: str
    body: list[str]


def _parse_filter_segments(text: str) -> list[tuple[str, Any]]:
    """
    无损拆分 NeverSink 过滤器为序列：
      ("raw", line_str)       -> 注释、空行、被注释掉的 #Show/#Hide
      ("block", _RuleBlock)   -> 生效的 Show / Hide / Minimal 规则块
    """
    segments: list[tuple[str, Any]] = []
    lines = text.splitlines()
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        stripped = line.lstrip()
        if (
            line == stripped
            and re.match(r"^(Show|Hide|Minimal)(?:\s|#|$)", stripped)
        ):
            header = line
            body: list[str] = []
            i += 1
            while i < n and (lines[i].startswith("\t") or lines[i].startswith("    ")):
                body.append(lines[i])
                i += 1
            segments.append(("block", _RuleBlock(header=header, body=body)))
        else:
            segments.append(("raw", line))
            i += 1
    return segments


def _extract_block_meta(block: _RuleBlock) -> dict[str, Any]:
    hdr = block.header
    mt = re.search(r"\$type->(\S+)", hdr)
    mr = re.search(r"\$tier->(\S+)", hdr)
    ms = re.search(r"!(\S+)", hdr)

    action_kind = hdr.split()[0]
    has_continue = False
    has_disable_drop = False
    sound_idx: int | None = None
    sound_id: str | None = None
    sound_vol: int = 300
    sound_indent: str = "\t"
    basetype_idx: int | None = None
    basetype_exact: bool = False
    basetype_tokens: list[str] = []
    basetype_indent: str = "\t"
    classes: list[str] = []
    conds_text: list[str] = []

    for idx, line in enumerate(block.body):
        s = line.strip()
        if not s or s.startswith("#"):
            continue
        if s == "Continue":
            has_continue = True
        elif s.startswith("DisableDropSound"):
            has_disable_drop = True
        elif s.startswith("PlayAlertSound"):
            m = _PLAY_ALERT_RE.match(line)
            if m and sound_idx is None:
                sound_idx = idx
                sound_indent = m.group(1) or "\t"
                sound_id = m.group(2)
                sound_vol = int(m.group(3)) if m.group(3) else 300
        elif s.startswith("BaseType"):
            m_eq = _BASETYPE_EXACT_RE.match(line)
            if m_eq:
                basetype_idx = idx
                basetype_exact = True
                basetype_indent = m_eq.group(1) or "\t"
                basetype_tokens = _QUOTED_TOKEN_RE.findall(m_eq.group(2))
            else:
                basetype_tokens = _QUOTED_TOKEN_RE.findall(s)
        elif s.startswith("Class"):
            classes = _QUOTED_TOKEN_RE.findall(s)
        else:
            conds_text.append(s)

    return {
        "action": action_kind,
        "type": mt.group(1) if mt else "",
        "tier": mr.group(1) if mr else "",
        "style": ms.group(1) if ms else "",
        "has_continue": has_continue,
        "has_disable_drop": has_disable_drop,
        "sound_idx": sound_idx,
        "sound_id": sound_id,
        "sound_vol": sound_vol,
        "sound_indent": sound_indent,
        "basetype_idx": basetype_idx,
        "basetype_exact": basetype_exact,
        "basetype_tokens": basetype_tokens,
        "basetype_indent": basetype_indent,
        "classes": classes,
        "conds_text": conds_text,
    }


def _resolve_volume_band(meta: dict[str, Any]) -> str:
    """结合 NeverSink 规则的 $type / $tier / !style / PlayAlertSound 判定价值音量档位。"""
    t = meta["type"]
    r = meta["tier"]
    st = meta["style"]
    sid = meta["sound_id"]
    orig_vol = int(meta["sound_vol"])

    if sid == "6" or st == "apex_stier" or r in ("s", "t1", "skill20", "spirit20", "upgradedgemstwice", "relickeyssafe"):
        if t == "currency->splinter":
            return "A"
        return "S"

    if sid == "5" or st in ("maps_regularhighest", "maps_specialb"):
        return "HIGH_MAP"

    if sid == "1" or st in (
        "currency_a", "uniques_a", "fragments_a", "xeno_a",
        "itemproperty_achancing", "itemproperty_aecocraft", "fragments_splinter1",
    ):
        return "A"

    if orig_vol <= 150 or st in (
        "fragments_splinter4", "fragments_splinter5", "currency_d", "xeno_d",
        "uniques_c", "maps_regularmid", "maps_regularlow",
    ):
        return "LOW"

    if st in (
        "currency_b", "xeno_b", "fragments_b", "exotics_btier", "exotics_artifacthigh",
        "exotics_identifiedmod", "uniques_x", "uniques_exceptional", "uniques_xbossdrop",
        "typebased_gems1", "fragments_splinter2", "utility_unknownitem", "itemproperty_becocraft",
    ):
        return "B"

    if st in (
        "currency_c", "xeno_c", "fragments_c", "exotics_ctier", "exotics_dtier",
        "uniques_b", "typebased_gems2", "typebased_quest", "gear_jewelrare",
        "gear_jewelmagic", "gear_tieredjewellery", "maps_regularhigh", "maps_specialc",
        "fragments_splinter3",
    ):
        return "C"

    if sid == "4":
        return "LOW"
    return "C"


def _tier_bucket_4(tier: str, style: str, sound_id: str | None) -> str:
    """将 NeverSink 的 s/a/b/c/d 归一为 4 阶（s / a / b / c），用于四档品类语音。"""
    if tier == "s" or style == "apex_stier" or sound_id == "6":
        return "s"
    if tier == "a" or style in ("currency_a", "uniques_a") or sound_id == "1":
        return "a"
    if tier == "b" or style in ("currency_b", "uniques_x"):
        return "b"
    return "c"


def _sound_for_currency_item(item: str, bucket: str) -> str:
    if bucket == "s" and item in S_TIER_ONLY_CURRENCY_BGM:
        return S_TIER_ONLY_CURRENCY_BGM[item]
    if item in EXACT_CURRENCY_SOUND_MAP:
        return EXACT_CURRENCY_SOUND_MAP[item]
    if "Essence" in item:
        return {"s": "交响高潮.mp3", "a": "嘤嘤嘤.mp3"}.get(bucket, "精华.mp3")
    if any(k in item for k in ("Collarbone", "Jawbone", "Rib", "Cranium", "Alloy", "Flux")):
        return {"s": "交响高潮.mp3", "a": "财源滚滚.mp3", "b": "加油.mp3"}.get(bucket, "通货.mp3")
    if bucket == "s":
        return "恭喜发财.mp3"
    if bucket == "a":
        return "财源滚滚.mp3"
    if bucket == "b":
        return "加油.mp3"
    return "通货.mp3"


def _sound_for_socketable_item(item: str, bucket: str) -> str:
    # S 级镶嵌物全配史诗交响高潮，A 级配小结巴电音嘤嘤嘤，B/C 级按灵核(能量核心) vs 符文·雕像(神器)细分
    if bucket == "s":
        return "交响高潮.mp3"
    if bucket == "a":
        return "嘤嘤嘤.mp3"
    if "Soul Core" in item or item.endswith("'s Thesis") or item.endswith("'s Gaze"):
        return "能量核心.mp3"
    return "高级神器.mp3" if bucket == "b" else "神器.mp3"


def _sound_for_unique_item(item: str, tier: str, style: str, sound_id: str | None) -> str:
    is_t1 = tier == "t1" or style == "apex_stier" or sound_id == "6"
    is_t2 = tier in ("t2", "multispecialhigh", "sekhemaring") or style == "uniques_a" or sound_id == "1"

    if item in _UNIQUE_JEWEL_BASES or "Jewel" in item:
        return "恭喜发财.mp3" if is_t1 else "传奇珠宝.mp3"
    if "Flask" in item or "Charm" in item:
        return "恭喜发财.mp3" if is_t1 else "药不能停.mp3"
    if "Ring" in item or "Signet" in item:
        return "恭喜发财.mp3" if is_t1 else "传奇戒指.mp3"
    if "Relic" in item:
        return "恭喜发财.mp3" if is_t1 else "传奇碎片.mp3"
    if "Tablet" in item:
        return "恭喜发财.mp3" if is_t1 else "传说.mp3"
    if is_t1:
        return "恭喜发财.mp3"
    if is_t2:
        return "传说.mp3"
    return "传奇装备.mp3"


def _sound_for_fragment_item(item: str, bucket: str) -> str:
    if bucket == "s" and item in S_TIER_ONLY_FRAGMENT_BGM:
        return S_TIER_ONLY_FRAGMENT_BGM[item]
    if item in EXACT_FRAGMENT_SOUND_MAP:
        return EXACT_FRAGMENT_SOUND_MAP[item]
    if "Tablet" in item:
        return "交响高潮.mp3" if bucket == "s" else "先驱石板.mp3"
    return "巅峰高潮.mp3" if bucket == "s" else "地图碎片.mp3"


def _resolve_block_sounds(meta: dict[str, Any]) -> tuple[str | None, dict[str, list[str]] | None]:
    """
    判定单个带音效 Show 块的播报策略（100% 纯正小结巴 + S 级全员高燃音乐）：
      - 返回 (single_sound_name, None)：整个规则块直接替换为单条自定义语音；
      - 返回 (None, {sound_name: [BaseType, ...]})：按 BaseType 精准拆分为紧邻的同样式子块。
    """
    t = meta["type"]
    r = meta["tier"]
    st = meta["style"]
    sid = meta["sound_id"]
    basetypes = meta["basetype_tokens"]
    exact_bt = bool(meta["basetype_exact"] and basetypes)
    bucket = _tier_bucket_4(r, st, sid)

    # 1. 未知热修物品兜底（RestEx）-> 请更新过滤器.mp3（小结巴「哇哦，不错哟~」）
    if r == "restex" or st == "utility_unknownitem":
        return ("请更新过滤器.mp3", None)

    # 2. 常规通货与开荒通货 -> 按核心单品精准拆分
    if t in ("currency", "currency->leveling"):
        if exact_bt:
            groups: dict[str, list[str]] = {}
            for item in basetypes:
                snd = _sound_for_currency_item(item, bucket)
                groups.setdefault(snd, []).append(item)
            return (None, groups)
        return ({"s": "恭喜发财.mp3", "a": "财源滚滚.mp3", "b": "加油.mp3"}.get(bucket, "通货.mp3"), None)

    # 3. 精炼液化情感（S 级史诗交响 / A 级嘤嘤嘤 / B 级加油 / C-D 级通货）
    if t == "currency->emotions":
        return ({"s": "交响高潮.mp3", "a": "嘤嘤嘤.mp3", "b": "加油.mp3"}.get(bucket, "通货.mp3"), None)

    # 4. 裂隙催化剂（S 级史诗交响 / A 级超级催化剂 / B 级高级催化剂 / C-D 级催化剂）
    if t == "currency->catalysts":
        return ({"s": "交响高潮.mp3", "a": "超级催化剂.mp3", "b": "高级催化剂.mp3"}.get(bucket, "催化剂.mp3"), None)

    # 5. 精华（S 级史诗交响 / A 级嘤嘤嘤 / B-C-D 级小结巴「精华」）
    if t == "currency->essence":
        return ({"s": "交响高潮.mp3", "a": "嘤嘤嘤.mp3"}.get(bucket, "精华.mp3"), None)

    # 6. 预兆（S 级含光明预兆 Omen of Light 等全配 11.3s 超燃电音「奏乐预兆.mp3」！）
    if t == "currency->omen":
        omen_snd = {"s": "奏乐预兆.mp3", "a": "嘤嘤嘤.mp3"}.get(bucket, "预兆.mp3")
        if exact_bt and "Head of the King" in basetypes:
            groups = {}
            for item in basetypes:
                snd = "巅峰高潮.mp3" if item == "Head of the King" else omen_snd
                groups.setdefault(snd, []).append(item)
            return (None, groups)
        return (omen_snd, None)

    # 7. 裂隙裂片 / 梦魇拟像裂片 -> 精准拆分
    if t == "currency->splinter":
        if exact_bt:
            groups = {}
            for item in basetypes:
                if "Simulacrum" in item:
                    snd = "拟像裂片.mp3"
                elif "Breach" in item:
                    snd = "裂隙碎片.mp3"
                else:
                    snd = "地图碎片.mp3"
                groups.setdefault(snd, []).append(item)
            return (None, groups)
        return ("裂隙碎片.mp3", None)

    # 8. 镶嵌物（符文 / 灵核 / 雕像）-> 彻底淘汰男声与 AI，纯小结巴 + S 级交响
    if t == "sockets->general":
        if exact_bt:
            groups = {}
            for item in basetypes:
                snd = _sound_for_socketable_item(item, bucket)
                groups.setdefault(snd, []).append(item)
            return (None, groups)
        return ({"s": "交响高潮.mp3", "a": "嘤嘤嘤.mp3", "b": "高级神器.mp3"}.get(bucket, "神器.mp3"), None)

    if t == "legacytemp":
        return ("嘤嘤嘤.mp3", None)

    # 9. 孕育赠礼 / 征服者赛季通货 / 维金堆叠
    if t == "specialcurrency->wombgifts":
        return ("财源滚滚.mp3" if bucket in ("s", "a") else "加油.mp3", None)

    if t == "xenotiering":
        return ({"s": "恭喜发财.mp3", "a": "财源滚滚.mp3", "b": "加油.mp3"}.get(bucket, "通货.mp3"), None)

    if t == "verisium":
        return ("财源滚滚.mp3" if r == "massive" else "加油.mp3" if r == "huge" else "通货.mp3", None)

    # 10. 传奇（T1 配恭喜发财 BGM；T2/多孔/双瓦/瓦尔配小结巴「传说」；戒指/珠宝/药剂/遗物专属细分）
    if t == "uniques":
        if r in ("twicecorrupteduniques", "vaalmodunique", "vaaltypeuniques", "oversocketuniques1", "oversocketuniques2", "overqualityuniques"):
            return ("传说.mp3", None)
        if r == "sekhemaring":
            return ("传奇戒指.mp3", None)
        if r == "loreweaverecipe":
            return ("传奇戒指.mp3", None)
        if exact_bt:
            groups = {}
            for item in basetypes:
                snd = _sound_for_unique_item(item, r, st, sid)
                groups.setdefault(snd, []).append(item)
            return (None, groups)
        return (_sound_for_unique_item("", r, st, sid), None)

    # 11. 血脉宝石 / 未切割宝石 / 特殊宝石（S 级配恭喜发财+强辅，A 级配交响+强辅）
    if t == "gems->lineage":
        return ({"s": "强辅技能石.mp3", "a": "高级强辅技能石.mp3", "b": "特品技能石.mp3"}.get(bucket, "特殊技能石.mp3"), None)

    if t == "gems->uncut":
        bt_joined = " ".join(basetypes)
        if r in ("spirit20", "skill20"):
            return ("强辅技能石.mp3", None)
        if "Spirit" in bt_joined or "spirit" in r:
            return ("特品技能石.mp3", None)
        if "Support" in bt_joined or "support" in r:
            return ("特殊技能石.mp3", None)
        return ("技能宝石.mp3", None)

    if t in ("gems", "gems->special"):
        if r == "upgradedgemstwice" or bucket == "s":
            return ("强辅技能石.mp3", None)
        return ("技能宝石.mp3", None)

    # 12. 换界石（按高阶/T15/特殊/常规 4 档纯小结巴细分！）
    if t == "waystones":
        if r in ("waystone_t16", "corrupted8high", "enchanted1") or st == "maps_specialb":
            return ("超级地图.mp3", None)
        if r == "waystone_t15" or st == "maps_regularhighest":
            return ("高级地图.mp3", None)
        if r in ("enchanted2", "enchanted34", "corrupted8") or st == "maps_specialc":
            return ("特殊地图.mp3", None)
        return ("地图.mp3", None)

    # 13. 门票 / 碎片 / 石板 / 钥匙 / 试炼币
    if t == "fragments->generic":
        if exact_bt:
            groups = {}
            for item in basetypes:
                snd = _sound_for_fragment_item(item, bucket)
                groups.setdefault(snd, []).append(item)
            return (None, groups)
        return ("巅峰高潮.mp3" if bucket == "s" else "地图碎片.mp3", None)

    if t == "maplike->special":
        if r == "logbookshigh" or "Expedition Logbook" in meta["classes"]:
            return ("先祖秘藏日志.mp3", None)
        if r == "vaultkeysrare":
            return ("圣物厅钥匙.mp3", None)
        if "vaultkey" in r or "Reliquary Key" in " ".join(basetypes):
            return ("神秘钥匙.mp3", None)
        return ("邀请函.mp3" if bucket == "s" else "地图碎片.mp3", None)

    if t == "miscmapitemsextra":
        if r == "relickeyssafe" or "Vault Keys" in meta["classes"]:
            return ("圣物厅钥匙.mp3", None)
        if "ultimatum" in r or "Inscribed Ultimatum" in basetypes:
            return ("贪婪战书.mp3", None)
        if "sanctum" in r or r == "trialspecial" or any("Barya" in b for b in basetypes):
            return ("巨灵币.mp3", None)
        return ("地图碎片.mp3", None)

    # 14. 珠宝 / 遗物 / 护符 / 药剂
    if t == "jewels->generic":
        return ("珠宝.mp3", None)

    if t == "relics->generic":
        return ("遗物.mp3", None)

    if t in ("endgame->charms", "endgame->flasks"):
        return ("药不能停.mp3", None)

    # 15. 异域基底 / 卓越装 / 双瓦装 / 机会底材 / 高物等白底 / 高阶未鉴定 / 重组词缀
    if t == "exoticbases":
        if r == "assassincoins" or "Coin" in meta["classes"]:
            return ("银币.mp3", None)
        return ("特殊装备.mp3", None)

    if t == "exotic->exceptional":
        if r.startswith("chancing"):
            return ("哥哥好帅.mp3", None)
        return ("精品装备.mp3", None)

    if t == "exotic->state":
        if "twicecorrupted" in r:
            return ("破碎装备.mp3", None)
        return ("特殊装备.mp3", None)

    if t == "chancing":
        return ("哥哥好帅.mp3", None)

    if t == "endgame->normalcraft->economy":
        return ("精品装备.mp3", None)

    if t in ("exoticmods", "ut->rare", "ut->magic", "leveling->rare->universal", "special->alwaysshow"):
        return ("特殊装备.mp3", None)

    # 16. 任务物品 / 迷宫钥匙 / 鱼竿
    if t == "questlikeexception":
        if r == "questlike" or any("Key" in b for b in basetypes):
            return ("神秘钥匙.mp3", None)
        return ("任务道具.mp3", None)

    if t == "artifact":
        return ("传说.mp3", None)

    # 17. 前向兼容兜底（未来 NeverSink 若新增全新 $type）
    if sid == "6":
        return ("恭喜发财.mp3", None)
    if sid == "5":
        return ("超级地图.mp3", None)
    if sid == "4":
        return ("地图.mp3", None)
    if sid == "1":
        return ("财源滚滚.mp3", None)
    if sid == "2":
        return ("通货.mp3", None)
    return ("特殊装备.mp3", None)


def _format_basetype_line(indent: str, tokens: list[str]) -> str:
    quoted = " ".join(f'"{tok}"' for tok in tokens)
    return f"{indent}BaseType == {quoted}"


def _build_replaced_block_lines(
    block: _RuleBlock,
    meta: dict[str, Any],
    sound_filename: str,
    volume: int,
    *,
    override_basetypes: list[str] | None = None,
    split_note: str | None = None,
) -> list[str]:
    header = block.header
    if split_note:
        header = f"{header} [SFX:{split_note}]"

    new_body: list[str] = []
    sound_written = False
    for idx, line in enumerate(block.body):
        if override_basetypes is not None and idx == meta["basetype_idx"]:
            new_body.append(_format_basetype_line(meta["basetype_indent"], override_basetypes))
            continue
        if idx == meta["sound_idx"]:
            indent = meta["sound_indent"]
            new_body.append(f'{indent}CustomAlertSoundOptional "{SFX_FOLDER_NAME}/{sound_filename}" {volume}')
            if not meta["has_disable_drop"]:
                new_body.append(f"{indent}DisableDropSound")
            sound_written = True
            continue
        if _PLAY_ALERT_RE.match(line):
            continue
        new_body.append(line)

    if not sound_written:
        indent = meta["sound_indent"]
        new_body.append(f'{indent}CustomAlertSoundOptional "{SFX_FOLDER_NAME}/{sound_filename}" {volume}')
        if not meta["has_disable_drop"]:
            new_body.append(f"{indent}DisableDropSound")

    return [header] + new_body


def extract_neversink_version(text: str) -> str:
    m = _VERSION_RE.search(text or "")
    return m.group(1).strip() if m else "unknown"


def transform_neversink_filter(
    source_text: str,
    manifest: dict[str, Any],
    *,
    tier_label: str = "",
    source_label: str = "bundled",
) -> tuple[str, dict[str, Any]]:
    """
    将一份原版 NeverSink DEFAULT 过滤器文本无损注入纯正「小结巴 + 高燃音乐」语音。
    返回 (transformed_text, stats_dict)。
    """
    entries: dict[str, Any] = manifest.get("entries") or {}
    ns_ver = extract_neversink_version(source_text)
    segments = _parse_filter_segments(source_text)

    out_lines: list[str] = [
        "#===============================================================================================================",
        MANAGED_HEADER_MARKER,
        f"# 基底版本: NeverSink PoE2 {ns_ver} ({tier_label or 'DEFAULT'}) | 来源: {source_label}",
        f"# 语音目录: {SFX_FOLDER_NAME}/ (100% 实听验真纯正小结巴 + S 级全员高燃音乐 · 物理响度平衡校准)",
        f"# 生成时间: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}",
        "#===============================================================================================================",
        "",
    ]

    stats: dict[str, Any] = {
        "neversink_version": ns_ver,
        "source_label": source_label,
        "total_blocks_in": 0,
        "hide_blocks_untouched": 0,
        "silent_show_blocks_untouched": 0,
        "continue_blocks_untouched": 0,
        "sounded_blocks_processed": 0,
        "blocks_split_count": 0,
        "subblocks_emitted": 0,
        "unique_sounds_used": set(),
    }

    for kind, payload in segments:
        if kind == "raw":
            out_lines.append(payload)
            continue

        block: _RuleBlock = payload
        stats["total_blocks_in"] += 1
        meta = _extract_block_meta(block)

        # 严格尊重静音与隐藏边界：Hide / Continue / 无 PlayAlertSound 的 Show 块一字不动
        if meta["action"] != "Show":
            stats["hide_blocks_untouched"] += 1
            out_lines.append(block.header)
            out_lines.extend(block.body)
            continue
        if meta["has_continue"]:
            stats["continue_blocks_untouched"] += 1
            out_lines.append(block.header)
            out_lines.extend(block.body)
            continue
        if meta["sound_idx"] is None or meta["sound_id"] == "None":
            stats["silent_show_blocks_untouched"] += 1
            out_lines.append(block.header)
            out_lines.extend(block.body)
            continue

        stats["sounded_blocks_processed"] += 1
        tier_band = _resolve_volume_band(meta)
        single_snd, split_groups = _resolve_block_sounds(meta)

        if split_groups is not None and len(split_groups) > 1:
            stats["blocks_split_count"] += 1
            for g_idx, (snd_name, items) in enumerate(split_groups.items()):
                if snd_name not in entries:
                    raise ValueError(f"映射音频不存在于小结巴清单中：{snd_name}")
                vol = compute_calibrated_volume(snd_name, tier_band, entries)
                stats["unique_sounds_used"].add(snd_name)
                stats["subblocks_emitted"] += 1
                sub_lines = _build_replaced_block_lines(
                    block,
                    meta,
                    snd_name,
                    vol,
                    override_basetypes=items,
                    split_note=Path(snd_name).stem,
                )
                if g_idx > 0:
                    out_lines.append("")
                out_lines.extend(sub_lines)
        else:
            if split_groups is not None and len(split_groups) == 1:
                snd_name = next(iter(split_groups.keys()))
            else:
                snd_name = single_snd or "通货.mp3"
            if snd_name not in entries:
                raise ValueError(f"映射音频不存在于小结巴清单中：{snd_name}")
            vol = compute_calibrated_volume(snd_name, tier_band, entries)
            stats["unique_sounds_used"].add(snd_name)
            stats["subblocks_emitted"] += 1
            out_lines.extend(_build_replaced_block_lines(block, meta, snd_name, vol))

    stats["unique_sounds_used"] = sorted(stats["unique_sounds_used"])
    stats["unique_sound_count"] = len(stats["unique_sounds_used"])
    text_out = "\n".join(out_lines).rstrip("\n") + "\n"
    return text_out, stats


# =============================================================================
# 3. 校验器（落盘前确保 0 语法错误、0 缺失音频、0 残余 PlayAlertSound、0 误改静音/隐藏块）
# =============================================================================
_CUSTOM_OPT_RE = re.compile(r'^\s*CustomAlertSoundOptional\s+"([^"]+)"\s+(\d+)\s*$')


def validate_transformed_filter(
    transformed_text: str,
    source_text: str,
    *,
    sfx_dir: Path,
    expected_sfx_folder: str = SFX_FOLDER_NAME,
) -> list[str]:
    """对转换后的单个过滤器执行严格静态与不变量校验，返回错误列表（空列表代表 0 错误）。"""
    errors: list[str] = []
    raw_bytes = transformed_text.encode("utf-8")
    if raw_bytes.startswith(b"\xef\xbb\xbf"):
        errors.append("文件包含 UTF-8 BOM")
    if "\r" in transformed_text:
        errors.append("文件包含 CRLF 回车符（要求纯 LF）")
    if len(raw_bytes) < 50_000:
        errors.append(f"生成文件过小 ({len(raw_bytes)} 字节)，疑似截断")

    src_segs = _parse_filter_segments(source_text)
    dst_segs = _parse_filter_segments(transformed_text)

    src_hides = sum(1 for k, p in src_segs if k == "block" and _extract_block_meta(p)["action"] == "Hide")
    dst_hides = sum(1 for k, p in dst_segs if k == "block" and _extract_block_meta(p)["action"] == "Hide")
    if src_hides != dst_hides:
        errors.append(f"Hide 块数量变化：原版 {src_hides} vs 生成 {dst_hides}")

    src_silent_shows = sum(
        1
        for k, p in src_segs
        if k == "block"
        and _extract_block_meta(p)["action"] == "Show"
        and not _extract_block_meta(p)["has_continue"]
        and (_extract_block_meta(p)["sound_idx"] is None or _extract_block_meta(p)["sound_id"] == "None")
    )
    dst_silent_shows = 0

    for idx, (k, payload) in enumerate(dst_segs):
        if k != "block":
            continue
        block: _RuleBlock = payload
        meta = _extract_block_meta(block)

        for line in block.body:
            code_part = line.split("#", 1)[0]
            if code_part.count('"') % 2 != 0:
                errors.append(f"块 #{idx} 存在未闭合引号：{line.strip()[:80]}")

        if meta["action"] != "Show" or meta["has_continue"]:
            continue

        if meta["sound_idx"] is not None:
            errors.append(f"块 #{idx} ({block.header[:60]}) 仍残留 PlayAlertSound")

        custom_lines = [l for l in block.body if l.strip().startswith("CustomAlertSound")]
        disable_lines = [l for l in block.body if l.strip().startswith("DisableDropSound")]

        if not custom_lines:
            dst_silent_shows += 1
            continue

        if len(custom_lines) > 1:
            errors.append(f"块 #{idx} 出现多条 CustomAlertSound（可能双响）")
        if not disable_lines:
            errors.append(f"块 #{idx} ({block.header[:60]}) 缺少 DisableDropSound")

        m = _CUSTOM_OPT_RE.match(custom_lines[0])
        if not m:
            errors.append(f"块 #{idx} 音效指令格式非 CustomAlertSoundOptional：{custom_lines[0].strip()}")
            continue

        rel_audio, vol_s = m.group(1), m.group(2)
        vol = int(vol_s)
        if not (1 <= vol <= 300):
            errors.append(f"块 #{idx} 音量越界：{vol}")

        prefix = f"{expected_sfx_folder}/"
        if not rel_audio.startswith(prefix):
            errors.append(f"块 #{idx} 音频路径前缀异常：{rel_audio}")
        else:
            fname = rel_audio[len(prefix):]
            fp = sfx_dir / fname
            if not fp.is_file() or fp.stat().st_size == 0:
                errors.append(f"块 #{idx} 引用音频缺失或为空：{fp}")

    if src_silent_shows != dst_silent_shows:
        errors.append(f"静音 Show 块数量变化：原版 {src_silent_shows} vs 生成 {dst_silent_shows}")

    return errors


# =============================================================================
# 4. NeverSink 官方 GitHub 自动拉取 + 缓存与内置基准回退
# =============================================================================
def _is_valid_neversink_filter_text(text: str) -> bool:
    if not text or len(text) < 50_000 or len(text) > 2_500_000:
        return False
    if "NeverSink's Indepth Loot Filter" not in text:
        return False
    if "# VERSION:" not in text:
        return False
    return ("\nShow " in text or "\nShow\t" in text or "\nShow#" in text) and "\nHide " in text


def _download_single_upstream_file(
    upstream_filename: str,
    *,
    settings: dict[str, Any],
    repo: str = NEVERSINK_REPO,
    branch: str = NEVERSINK_BRANCH,
    timeout: int = 15,
) -> tuple[str, str]:
    """从 GitHub raw（复用工具箱代理与国内镜像回退）下载单份 NeverSink 原版过滤器。"""
    quoted_name = urllib.parse.quote(upstream_filename)
    raw_base = str(settings.get("raw_base") or updater.DEFAULT_RAW_BASE).rstrip("/")
    url = f"{raw_base}/{repo}/{branch}/{quoted_name}"

    opener = updater._build_opener(
        str(settings.get("proxy") or ""),
        no_proxy=bool(settings.get("no_proxy", False)),
    )
    cands = updater._candidate_urls_for_download(url, settings)
    last_err: Exception | None = None
    for label, target_url in cands:
        req = urllib.request.Request(
            target_url,
            headers={"User-Agent": updater.USER_AGENT, "Accept": "text/plain"},
        )
        try:
            with opener.open(req, timeout=timeout) as resp:
                raw = resp.read(2_600_000)
            if updater._looks_like_html(raw):
                raise RuntimeError(f"{label} 返回了 HTML 错误页")
            text = raw.decode("utf-8")
            if not _is_valid_neversink_filter_text(text):
                raise RuntimeError(f"{label} 内容未通过 NeverSink 过滤器签名校验")
            return text, label
        except Exception as exc:
            last_err = exc
    raise RuntimeError(f"下载 {upstream_filename} 失败：{last_err}")


def fetch_neversink_sources(
    *,
    assets_dir: Path = config.ASSETS_FILTER_DIR,
    cache_root: Path = config.CACHE_DIR,
    config_path: Path = config.CONFIG_PATH,
    offline: bool = False,
    proxy: str | None = None,
    no_proxy: bool = False,
    mirror: str | None = None,
    timeout: int = 15,
    progress_cb: Callable[[int, str], None] | None = None,
) -> dict[str, Any]:
    """
    获取 4 档 NeverSink 原版文本：
      1. 在线模式（默认）：尝试从 GitHub NeverSinkDev/NeverSink-Filter-for-PoE2 拉取最新 4 档并写入缓存。
      2. 若离线或拉取失败：优先回退到上次成功缓存的 <cache_root>/neversink_upstream/，
         若无缓存则回退到工具箱内置的 assets/filter/neversink_base/ (1.0.3)。
    """
    assets_dir = Path(assets_dir)
    cache_root = Path(cache_root)
    upstream_cache_dir = cache_root / UPSTREAM_CACHE_DIRNAME
    bundled_dir = assets_dir / BUNDLED_NS_DIRNAME

    eff_proxy = updater.DIRECT_PROXY_SENTINEL if no_proxy else proxy
    settings = updater.get_update_settings(
        config_path=config_path,
        proxy_override=eff_proxy,
        mirror_override=mirror,
    )

    online_error: str | None = None
    if not offline:
        try:
            texts: dict[str, str] = {}
            routes: dict[str, str] = {}
            if progress_cb:
                progress_cb(15, f"正在并行拉取 NeverSink 官方最新 1~6 档过滤器…")
            with ThreadPoolExecutor(max_workers=3) as pool:
                futs = {
                    pool.submit(
                        _download_single_upstream_file,
                        upstream_name,
                        settings=settings,
                        timeout=timeout,
                    ): (label, upstream_name)
                    for _, label, upstream_name, _ in TARGET_TIERS
                }
                done_cnt = 0
                for fut in as_completed(futs):
                    label, upstream_name = futs[fut]
                    txt, route = fut.result()
                    texts[upstream_name] = txt
                    routes[upstream_name] = route
                    done_cnt += 1
                    if progress_cb:
                        progress_cb(15 + int(done_cnt * 40 / len(TARGET_TIERS)), f"已获取 NeverSink {label}（{done_cnt}/{len(TARGET_TIERS)}）")

            upstream_cache_dir.mkdir(parents=True, exist_ok=True)
            versions: dict[str, str] = {}
            for upstream_name, txt in texts.items():
                dst = upstream_cache_dir / upstream_name
                tmp = upstream_cache_dir / f".{upstream_name}.tmp"
                tmp.write_text(txt, encoding="utf-8", newline="\n")
                config._replace_with_retry(tmp, dst)
                versions[upstream_name] = extract_neversink_version(txt)

            meta = {
                "fetched_at": datetime.now().isoformat(timespec="seconds"),
                "repo": NEVERSINK_REPO,
                "branch": NEVERSINK_BRANCH,
                "routes": routes,
                "versions": versions,
            }
            config.atomic_write_json(cache_root / UPSTREAM_META_FILENAME, meta)
            return {
                "mode": "github",
                "source_label": f"GitHub({NEVERSINK_REPO})",
                "texts": texts,
                "versions": versions,
                "routes": routes,
                "online_error": None,
            }
        except Exception as exc:
            online_error = str(exc)

    if upstream_cache_dir.is_dir():
        cached_texts: dict[str, str] = {}
        cached_ok = True
        for _, _, upstream_name, _ in TARGET_TIERS:
            fp = upstream_cache_dir / upstream_name
            if not fp.is_file():
                cached_ok = False
                break
            try:
                txt = fp.read_text(encoding="utf-8")
                if not _is_valid_neversink_filter_text(txt):
                    cached_ok = False
                    break
                cached_texts[upstream_name] = txt
            except Exception:
                cached_ok = False
                break
        if cached_ok:
            versions = {k: extract_neversink_version(v) for k, v in cached_texts.items()}
            return {
                "mode": "cache_fallback",
                "source_label": "本地缓存回退",
                "texts": cached_texts,
                "versions": versions,
                "routes": {},
                "online_error": online_error,
            }

    bundled_texts: dict[str, str] = {}
    for _, _, upstream_name, _ in TARGET_TIERS:
        fp = bundled_dir / upstream_name
        if not fp.is_file():
            raise FileNotFoundError(f"工具箱内置 NeverSink 基准文件缺失：{fp}")
        txt = fp.read_text(encoding="utf-8")
        if not _is_valid_neversink_filter_text(txt):
            raise ValueError(f"工具箱内置 NeverSink 基准文件损坏：{fp}")
        bundled_texts[upstream_name] = txt

    versions = {k: extract_neversink_version(v) for k, v in bundled_texts.items()}
    return {
        "mode": "bundled_fallback",
        "source_label": "内置基准回退",
        "texts": bundled_texts,
        "versions": versions,
        "routes": {},
        "online_error": online_error,
    }


# =============================================================================
# 5. 一键同步：拉取 -> 注入 -> 全量校验 -> SHA256 保护原子部署 + 旧退役音频清理
# =============================================================================
def _load_install_state(cache_root: Path) -> dict[str, Any]:
    sp = Path(cache_root) / INSTALL_STATE_FILENAME
    if not sp.is_file():
        return {}
    try:
        data = json.loads(sp.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _has_header_marker(path: Path, marker: str) -> bool:
    try:
        with path.open("r", encoding="utf-8", errors="ignore") as fh:
            head = fh.read(4096)
        return marker in head
    except OSError:
        return False


def _cleanup_legacy_market_filters(target_dir: Path, cache_root: Path) -> list[str]:
    """仅当首部包含本工具箱旧动态物价过滤器标记时才自动清理 POE2_1..5_*.filter。"""
    removed: list[str] = []
    for fname in LEGACY_MARKET_FILTER_FILENAMES:
        fp = target_dir / fname
        if fp.is_file() and _has_header_marker(fp, LEGACY_MARKET_HEADER_MARKER):
            try:
                fp.unlink()
                removed.append(fname)
            except OSError:
                pass
    try:
        (cache_root / LEGACY_MARKET_STATE_FILENAME).unlink(missing_ok=True)
    except OSError:
        pass
    return removed


def get_managed_filter_filenames() -> list[str]:
    return [out_name for _, _, _, out_name in TARGET_TIERS]


def uninstall_ns_filters(
    *,
    filter_dir: Path | str | None = None,
    assets_dir: Path = config.ASSETS_FILTER_DIR,
    cache_root: Path = config.CACHE_DIR,
    config_path: Path = config.CONFIG_PATH,
) -> dict[str, Any]:
    """
    一键卸载工具箱托管的 NeverSink小结巴_*.filter、旧 POE2_1..5_*.filter 与官方小结巴音效：
      - 过滤器仅当包含工具箱托管头部标记或命中上次写入哈希时删除，绝不误伤用户自建过滤器；
      - 小结巴音效/*.mp3 仅当 SHA256 命中官方清单/退役清单/上次托管哈希时删除，完整保留用户自改音频；
      - 若 小结巴音效/ 清空则一并删除目录，并清理工具箱过滤器缓存状态。
    """
    assets_dir = Path(assets_dir)
    cache_root = Path(cache_root)
    target_dir = resolve_filter_dir(config_path=config_path, override=filter_dir)
    prev_state = _load_install_state(cache_root)
    same_target = bool(
        prev_state.get("target_dir")
        and Path(str(prev_state["target_dir"])).resolve() == target_dir.resolve()
    )
    prev_filter_hashes: dict[str, str] = dict(prev_state.get("managed_filter_hashes") or {}) if same_target else {}
    prev_sfx_hashes: dict[str, str] = dict(prev_state.get("managed_sfx_hashes") or {}) if same_target else {}

    official_sfx_shas: dict[str, str] = {}
    retired_shas: set[str] = set()
    try:
        manifest = load_manifest(assets_dir)
        for fname, info in (manifest.get("entries") or {}).items():
            sha = str((info or {}).get("sha256") or "").strip().lower()
            if sha:
                official_sfx_shas[fname] = sha
        retired_shas = {
            str(x).strip().lower()
            for x in (manifest.get("retired_official_sha256s") or [])
            if str(x).strip()
        }
    except Exception:
        pass

    removed_filters: list[str] = []
    preserved_filters: list[str] = []
    removed_sfx: list[str] = []
    preserved_custom_sfx: list[str] = []
    sfx_dir_removed = False

    if target_dir.is_dir():
        for fname in get_managed_filter_filenames():
            fp = target_dir / fname
            if not fp.is_file():
                continue
            prev_sha = str(prev_filter_hashes.get(fname) or "").lower()
            if _has_header_marker(fp, MANAGED_HEADER_MARKER) or (prev_sha and _file_sha256(fp).lower() == prev_sha):
                try:
                    fp.unlink()
                    removed_filters.append(fname)
                except OSError:
                    preserved_filters.append(fname)
            else:
                preserved_filters.append(fname)

        for fname in LEGACY_MARKET_FILTER_FILENAMES:
            fp = target_dir / fname
            if fp.is_file() and _has_header_marker(fp, LEGACY_MARKET_HEADER_MARKER):
                try:
                    fp.unlink()
                    removed_filters.append(fname)
                except OSError:
                    preserved_filters.append(fname)

        sfx_dst_dir = target_dir / SFX_FOLDER_NAME
        if sfx_dst_dir.is_dir():
            for fp in sorted(sfx_dst_dir.glob("*.mp3")):
                try:
                    actual_sha = _file_sha256(fp).lower()
                except OSError:
                    preserved_custom_sfx.append(fp.name)
                    continue
                off_sha = official_sfx_shas.get(fp.name, "")
                prev_sha = str(prev_sfx_hashes.get(fp.name) or "").lower()
                if (off_sha and actual_sha == off_sha) or (prev_sha and actual_sha == prev_sha) or (actual_sha in retired_shas):
                    try:
                        fp.unlink()
                        removed_sfx.append(fp.name)
                    except OSError:
                        preserved_custom_sfx.append(fp.name)
                else:
                    preserved_custom_sfx.append(fp.name)
            try:
                if not any(sfx_dst_dir.iterdir()):
                    sfx_dst_dir.rmdir()
                    sfx_dir_removed = True
            except OSError:
                pass

    for stale in (
        cache_root / INSTALL_STATE_FILENAME,
        cache_root / UPSTREAM_META_FILENAME,
        cache_root / LEGACY_MARKET_STATE_FILENAME,
    ):
        try:
            stale.unlink(missing_ok=True)
        except OSError:
            pass
    shutil.rmtree(cache_root / UPSTREAM_CACHE_DIRNAME, ignore_errors=True)

    return {
        "ok": True,
        "target_dir": str(target_dir),
        "removed_filters": removed_filters,
        "preserved_filters": preserved_filters,
        "removed_sfx_count": len(removed_sfx),
        "preserved_custom_sfx": preserved_custom_sfx,
        "sfx_dir_removed": sfx_dir_removed,
    }


def sync_ns_filters(
    *,
    filter_dir: Path | str | None = None,
    assets_dir: Path = config.ASSETS_FILTER_DIR,
    cache_root: Path = config.CACHE_DIR,
    config_path: Path = config.CONFIG_PATH,
    offline: bool = False,
    proxy: str | None = None,
    no_proxy: bool = False,
    mirror: str | None = None,
    timeout: int = 15,
    progress_cb: Callable[[int, str], None] | None = None,
) -> dict[str, Any]:
    """
    端到端一键同步 NeverSink（3~6 档 DEFAULT）+ 纯正「小结巴 + 高燃音乐」语音：
      1. 校验内置纯正小结巴音频与清单完整性；
      2. 从官方 GitHub 拉取最新 4 档 NeverSink（失败自动回退本地缓存或内置 1.0.3）；
      3. 在临时暂存目录完成精细单品拆分、物理响度阶梯音量注入与全量静态不变量校验；
      4. 原子部署 4 档 NeverSink小结巴_*.filter 与 小结巴音效/*.mp3 到 POE2 文档目录，
         自动清理已退役的旧官方 AI/男声 MP3，并通过 SHA256 指纹永久保护用户日后自改的同名 MP3。
    """
    assets_dir = Path(assets_dir)
    cache_root = Path(cache_root)
    cache_root.mkdir(parents=True, exist_ok=True)

    asset_check = inspect_assets(assets_dir)
    if not asset_check["ok"]:
        raise FileNotFoundError(
            f"工具箱内置小结巴语音或基准资产不完整：manifest_ok={asset_check['manifest_ok']}, "
            f"missing_sfx={asset_check['missing_sfx'][:5]}, missing_base={asset_check['missing_base']}"
        )

    manifest = load_manifest(assets_dir)
    sfx_src_dir = assets_dir / SFX_FOLDER_NAME
    entries: dict[str, Any] = manifest.get("entries") or {}
    retired_shas = {
        str(x).strip().lower()
        for x in (manifest.get("retired_official_sha256s") or [])
        if str(x).strip()
    }

    if progress_cb:
        progress_cb(5, "正在获取 NeverSink 官方最新 1~6 档过滤器…")
    fetched = fetch_neversink_sources(
        assets_dir=assets_dir,
        cache_root=cache_root,
        config_path=config_path,
        offline=offline,
        proxy=proxy,
        no_proxy=no_proxy,
        mirror=mirror,
        timeout=timeout,
        progress_cb=progress_cb,
    )

    if progress_cb:
        progress_cb(60, f"正在注入 {len(entries)} 条纯正小结巴高燃语音并执行语法与不变量校验…")

    stage_dir = Path(tempfile.mkdtemp(prefix=".ns_xiaojieba_stage_", dir=str(cache_root)))
    per_tier_stats: dict[str, Any] = {}
    all_used_sounds: set[str] = set()
    try:
        for _, label, upstream_name, out_name in TARGET_TIERS:
            src_text = fetched["texts"][upstream_name]
            out_text, st = transform_neversink_filter(
                src_text,
                manifest,
                tier_label=label,
                source_label=fetched["source_label"],
            )
            errs = validate_transformed_filter(
                out_text,
                src_text,
                sfx_dir=sfx_src_dir,
                expected_sfx_folder=SFX_FOLDER_NAME,
            )
            if errs:
                raise RuntimeError(f"{out_name} 校验未通过（{len(errs)} 项）：{errs[0]}")

            stage_path = stage_dir / out_name
            stage_path.write_text(out_text, encoding="utf-8", newline="\n")
            per_tier_stats[out_name] = st
            all_used_sounds.update(st["unique_sounds_used"])

        target_dir = resolve_filter_dir(config_path=config_path, override=filter_dir)
        target_dir.mkdir(parents=True, exist_ok=True)
        sfx_dst_dir = target_dir / SFX_FOLDER_NAME
        sfx_dst_dir.mkdir(parents=True, exist_ok=True)

        if progress_cb:
            progress_cb(80, f"正在原子部署 6 档过滤器与 {len(entries)} 条纯正小结巴音效到 {target_dir}…")

        prev_state = _load_install_state(cache_root)
        prev_sfx_hashes: dict[str, str] = (
            dict(prev_state.get("managed_sfx_hashes") or {})
            if prev_state.get("target_dir")
            and Path(str(prev_state["target_dir"])).resolve() == target_dir.resolve()
            else {}
        )

        # 1. 部署当前 65 条官方纯正小结巴音频（自动升级旧版官方音频，永久保护用户自改 MP3）
        sfx_copied = 0
        sfx_skipped_same = 0
        sfx_preserved_custom: list[str] = []
        sfx_retired_removed = 0
        new_sfx_hashes: dict[str, str] = {}

        for fname in sorted(entries):
            src_mp3 = sfx_src_dir / fname
            dst_mp3 = sfx_dst_dir / fname
            official_sha = str((entries[fname] or {}).get("sha256") or "").lower() or _file_sha256(src_mp3).lower()
            prev_managed_sha = str(prev_sfx_hashes.get(fname) or "").lower()

            if not dst_mp3.is_file():
                config.atomic_copy_file(src_mp3, dst_mp3)
                sfx_copied += 1
                new_sfx_hashes[fname] = official_sha
                continue

            actual_sha = _file_sha256(dst_mp3).lower()
            if actual_sha == official_sha:
                sfx_skipped_same += 1
                new_sfx_hashes[fname] = official_sha
            elif (prev_managed_sha and actual_sha == prev_managed_sha) or (actual_sha in retired_shas):
                config.atomic_copy_file(src_mp3, dst_mp3)
                sfx_copied += 1
                new_sfx_hashes[fname] = official_sha
            else:
                sfx_preserved_custom.append(fname)
                new_sfx_hashes[fname] = prev_managed_sha or official_sha

        # 2. 自动清理旧版已退役的 AI 机械女声/男声 MP3（仅当 SHA256 命中退役清单或上次托管哈希时删除，不误删用户自定义文件）
        for fp in list(sfx_dst_dir.glob("*.mp3")):
            if fp.name in entries:
                continue
            try:
                actual_sha = _file_sha256(fp).lower()
                prev_sha = str(prev_sfx_hashes.get(fp.name) or "").lower()
                if actual_sha in retired_shas or (prev_sha and actual_sha == prev_sha):
                    fp.unlink()
                    sfx_retired_removed += 1
            except OSError:
                pass

        # 3. 原子部署 6 档 .filter 文件并自动清理旧动态过滤 POE2_1..5_*.filter
        deployed_filters: list[str] = []
        filter_hashes: dict[str, str] = {}
        for _, _, _, out_name in TARGET_TIERS:
            src_f = stage_dir / out_name
            dst_f = target_dir / out_name
            config.atomic_copy_file(src_f, dst_f)
            deployed_filters.append(out_name)
            filter_hashes[out_name] = _file_sha256(dst_f)

        legacy_removed = _cleanup_legacy_market_filters(target_dir, cache_root)

        versions_list = sorted(set(fetched["versions"].values()))
        version_summary = versions_list[0] if len(versions_list) == 1 else ", ".join(versions_list)

        state = {
            "schema_version": 2,
            "installed_at": datetime.now().isoformat(timespec="seconds"),
            "target_dir": str(target_dir),
            "sfx_folder": SFX_FOLDER_NAME,
            "neversink_version": version_summary,
            "fetch_mode": fetched["mode"],
            "managed_filter_hashes": filter_hashes,
            "managed_sfx_hashes": new_sfx_hashes,
        }
        config.atomic_write_json(cache_root / INSTALL_STATE_FILENAME, state)

        if progress_cb:
            progress_cb(100, f"NeverSink 纯正小结巴 6 档过滤与 {len(entries)} 条语音部署完成")

        return {
            "ok": True,
            "target_dir": str(target_dir),
            "sfx_dir": str(sfx_dst_dir),
            "fetch_mode": fetched["mode"],
            "source_label": fetched["source_label"],
            "online_error": fetched["online_error"],
            "neversink_version": version_summary,
            "versions": fetched["versions"],
            "deployed_filters": deployed_filters,
            "legacy_removed": legacy_removed,
            "sfx_total": len(entries),
            "sfx_copied": sfx_copied,
            "sfx_skipped_same": sfx_skipped_same,
            "sfx_retired_removed": sfx_retired_removed,
            "sfx_preserved_custom": sfx_preserved_custom,
            "unique_sounds_referenced": len(all_used_sounds),
            "per_tier_stats": per_tier_stats,
        }
    finally:
        shutil.rmtree(stage_dir, ignore_errors=True)

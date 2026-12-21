#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
音效库重组脚本（POE2 全能补丁工具箱 · 新需求 2）。

目标：清零 42 条「曼波纯声」，保留 54 条「曼波唱歌」+ 43 条「剑心音效」+ 10 条「文子」+ 2 条「剑心高清重制」：
  - 4 条「曼波纯声」→ 「文子」（源：D:\\code\\POE2\\过滤器\\POE2_1.0_优化混合过滤\\AA音效\\）
  - 38 条「曼波纯声」→ 「剑心音效」（源：D:\\code\\POE2\\补丁及过滤器参考\\1219\\Poe2 - 剑心过滤 - 1.0赛季 - 2026.12.19\\剑心音效\\）

流程：
  1. 先把 42 个旧「曼波纯声」MP3 的 SHA256 追加进 assets/filter/sound_manifest.json 的
     retired_official_sha256s（保留原有 202 条并去重）。
  2. 复制 42 个新源文件到 assets/filter/AA音效/，更新条目 source_pack / spoken_desc /
     is_funny_override / sha256 / size_bytes / loudness_normalized=False / source_counts。
  3. 随后运行 scripts/normalize_sfx_loudness.py（两遍 loudnorm 到 -12 LUFS / -1.0 dBTP），
     由其刷新 sha256 / size_bytes / duration_sec / measured_*_db / calibrated_vol 与响度报告。

用法：
    python scripts/reorganize_sfx.py --dry-run   # 只读预览
    python scripts/reorganize_sfx.py             # 执行替换（之后请运行 normalize_sfx_loudness.py）
    python scripts/reorganize_sfx.py --verify    # 只校验最终构成（151 条 & 曼波纯声 == 0）
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
from datetime import datetime
from pathlib import Path

TOOLBOX_ROOT = Path(__file__).resolve().parent.parent
if str(TOOLBOX_ROOT) not in sys.path:
    sys.path.insert(0, str(TOOLBOX_ROOT))

from core import config  # noqa: E402

ASSETS_FILTER_DIR = config.ASSETS_FILTER_DIR
MANIFEST_PATH = ASSETS_FILTER_DIR / "sound_manifest.json"
SFX_DIR = ASSETS_FILTER_DIR / "AA音效"
REPORT_PATH = ASSETS_FILTER_DIR / "sfx_loudness_report.json"

DEFAULT_JIANXIN_SRC = Path(
    r"D:\code\POE2\补丁及过滤器参考\1219\Poe2 - 剑心过滤 - 1.0赛季 - 2026.12.19\剑心音效"
)
DEFAULT_WENZI_SRC = Path(r"D:\code\POE2\过滤器\POE2_1.0_优化混合过滤\AA音效")

WENZI_REPLACE = [
    "传奇装备.mp3",
    "高物等底材.mp3",
]

JIANXIN_REPLACE = [
    "传奇先驱石板.mp3", "传奇维金.mp3", "先驱石板.mp3", "卓越维金.mp3", "失落珠宝.mp3",
    "孕育赠礼.mp3", "完美增幅石.mp3", "完美富豪石.mp3", "完美蜕变石.mp3", "巨灵币.mp3",
    "建筑师宝珠.mp3", "引路石.mp3", "机会石.mp3", "核心失稳装置.mp3", "梦魇拟像.mp3",
    "混沌石.mp3", "灵魂硬币.mp3", "献祭宝珠.mp3", "瓦尔传奇.mp3", "瓦尔注能装置.mp3",
    "神圣之花.mp3", "结晶腐化.mp3", "萃取石.mp3", "裂隙首饰.mp3", "贪婪战书.mp3",
    "赛季通货.mp3", "远古注能装置.mp3", "迷雾项链.mp3", "镜湖首饰.mp3", "高级催化剂.mp3",
    "高级崇高石.mp3", "高级液化情感.mp3", "高级混沌石.mp3", "高级灵核.mp3", "高级符文.mp3",
    "高级精华.mp3", "高级血脉宝石.mp3", "高级雕像.mp3", "高级预兆.mp3", "高级骨骸.mp3",
]

EXPECTED_TOTAL = 151
EXPECTED_COUNTS = {"曼波唱歌": 54, "剑心音效": 83, "文子": 12, "剑心高清重制": 2, "曼波纯声": 0}

TARGET_I = -16.0
TARGET_TP = -1.5
TARGET_LRA = 7.0
MP3_BITRATE = "192k"

# 全 151 条音效按游戏内实际掉落价值严格分 6 档音量（全部 MP3 已先统一至 -16.0 LUFS / -1.5 dBTP）：
#   T0 终极大奖 = 300 | T0 顶级 >=1D = 280 | T1 高价 5C-1D = 245
#   T2 实用 1C-5C = 205 | T3 日常 <1C = 165 | T4 过渡低阶 = 130
SFX_VOLUME_TIER_MAP: dict[int, tuple[str, ...]] = {
    300: (
        "卡兰德的魔镜.mp3", "辛格拉的发辫.mp3", "神圣石.mp3", "完美崇高石.mp3", "完美混沌石.mp3",
        "限定传奇.mp3", "超级传奇.mp3", "超级赛季通货.mp3", "顶级圣物厅钥匙.mp3",
        "卓越四孔装备.mp3", "双瓦传奇.mp3",
    ),
    280: (
        "破溃宝珠.mp3", "完美溶剂.mp3", "传奇珠宝.mp3", "传奇维金.mp3",
        "卓越三孔装备.mp3", "三孔传奇.mp3", "两孔传奇.mp3",
        "超级技能宝石.mp3", "超级精魂宝石.mp3", "超级血脉宝石.mp3",
        "超级预兆.mp3", "超级精华.mp3", "超级符文.mp3", "超级灵核.mp3",
        "超级雕像.mp3", "超级骨骸.mp3", "超级催化剂.mp3", "超级液化情感.mp3", "超级合金.mp3",
        "起源碎片.mp3", "巅峰危机碎片.mp3", "裂隙领主圣器.mp3", "渡鸦倒影.mp3",
        "梦魇拟像.mp3", "库勒马克之邀.mp3", "君王之颅.mp3", "谒王之约.mp3",
    ),
    245: (
        "剥离石.mp3", "完美工匠石.mp3", "瓦尔传奇.mp3", "稀有高级传奇.mp3",
        "稀有血脉宝石.mp3", "稀有预兆.mp3", "稀有精华.mp3", "稀有符文.mp3",
        "稀有灵核.mp3", "稀有雕像.mp3", "稀有骨骸.mp3", "稀有催化剂.mp3", "稀有液化情感.mp3",
        "传奇先驱石板.mp3", "裂隙石.mp3", "致命贪婪碎片.mp3", "重铸三耀之火.mp3", "神圣之花.mp3",
        "卓越维金.mp3", "萃取石.mp3", "建筑师宝珠.mp3", "瓦尔培育宝珠.mp3",
        "结晶腐化.mp3", "核心失稳装置.mp3",
        "双瓦装备.mp3", "卓越品质装备.mp3", "卓越两孔装备.mp3", "卓越咒符.mp3", "卓越药剂.mp3",
        "失落珠宝.mp3", "神秘钥匙.mp3", "秘术溶剂.mp3", "特殊引路石.mp3", "任务道具.mp3",
    ),
    205: (
        "高级混沌石.mp3", "高级崇高石.mp3", "混沌石.mp3",
        "完美增幅石.mp3", "完美富豪石.mp3", "完美蜕变石.mp3", "机会石.mp3",
        "先祖秘藏日志.mp3", "圣物厅钥匙.mp3", "暗影呼唤.mp3", "地图碎片.mp3",
        "破损三耀之火.mp3", "星辉矿石.mp3",
        "裂隙首饰.mp3", "镜湖首饰.mp3", "迷雾项链.mp3", "机会石底材.mp3", "高物等底材.mp3",
        "高级血脉宝石.mp3", "高级预兆.mp3", "高级精华.mp3", "高级符文.mp3",
        "高级灵核.mp3", "高级雕像.mp3", "高级骨骸.mp3", "高级催化剂.mp3", "高级液化情感.mp3",
        "远古注能装置.mp3", "瓦尔注能装置.mp3", "献祭宝珠.mp3", "灵魂硬币.mp3", "赛季通货.mp3",
        "巨灵币.mp3", "贪婪战书.mp3", "先驱石板.mp3", "孕育赠礼.mp3",
        "溶剂.mp3", "合金.mp3", "精魂宝石.mp3", "技能宝石.mp3",
    ),
    165: (
        "崇高石.mp3", "瓦尔宝珠.mp3", "点金石.mp3",
        "宝石匠的棱镜.mp3", "奥术师的铭刻.mp3", "玻璃弹珠.mp3",
        "高等工匠石.mp3", "高级富豪石.mp3",
        "引路石.mp3", "拟像裂片.mp3", "裂隙碎片.mp3",
        "血脉宝石.mp3", "预兆.mp3", "精华.mp3", "符文.mp3",
        "灵核.mp3", "雕像.mp3", "骨骸.mp3", "液化情感.mp3", "瓦尔虹吸者.mp3",
        "咒符.mp3", "珠宝.mp3", "遗物.mp3", "迷宫钥匙.mp3",
        "传奇装备.mp3", "传奇咒符.mp3", "传奇药剂.mp3", "传奇遗物.mp3", "辅助宝石.mp3",
    ),
    130: (
        "富豪石.mp3", "高级增幅石.mp3", "高级蜕变石.mp3", "机会石碎片.mp3",
        "低等工匠石.mp3", "巧匠石.mp3", "护甲片.mp3", "磨刀石.mp3",
        "增幅石.mp3", "蜕变石.mp3",
    ),
}
SFX_VOLUME_BY_NAME: dict[str, int] = {
    fname: vol for vol, names in SFX_VOLUME_TIER_MAP.items() for fname in names
}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def new_calibrated_vol(name: str, old_vol: int = 0) -> int:
    """按掉落价值梯队返回精准校准音量（T0大奖=300 / T0=280 / T1=245 / T2=205 / T3=165 / T4=130）。"""
    if name in SFX_VOLUME_BY_NAME:
        return SFX_VOLUME_BY_NAME[name]
    return 185


def compute_source_counts(entries: dict[str, dict]) -> dict[str, int]:
    # 先铺齐已知音源包（含已清零的「曼波纯声」=0），再按条目累加，保证 source_counts 键稳定
    counts: dict[str, int] = {pack: 0 for pack in EXPECTED_COUNTS}
    for ent in entries.values():
        pack = str(ent.get("source_pack") or "")
        counts[pack] = counts.get(pack, 0) + 1
    return counts


def load_manifest(path: Path = MANIFEST_PATH) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def save_manifest(manifest: dict, path: Path = MANIFEST_PATH) -> None:
    entries = manifest.get("entries", {})
    manifest["total_files"] = len(entries)
    manifest["source_counts"] = compute_source_counts(entries)
    manifest["total_size_bytes"] = sum(int(e.get("size_bytes", 0)) for e in entries.values())
    manifest["updated_at"] = datetime.now().isoformat(timespec="seconds")
    config.atomic_write_json(path, manifest)


def verify_counts(manifest: dict) -> tuple[bool, list[str]]:
    errors: list[str] = []
    entries = manifest.get("entries", {})
    if len(entries) != EXPECTED_TOTAL:
        errors.append(f"entries 总数 {len(entries)} != {EXPECTED_TOTAL}")
    counts = compute_source_counts(entries)
    for pack, want in EXPECTED_COUNTS.items():
        got = counts.get(pack, 0)
        if got != want:
            errors.append(f"source_pack {pack} 数量 {got} != {want}")
    return len(errors) == 0, errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dry-run", action="store_true", help="只读预览：不复制、不写盘")
    parser.add_argument("--verify", action="store_true", help="只校验最终构成（151 条 & 曼波纯声 == 0）")
    parser.add_argument("--manifest", type=Path, default=MANIFEST_PATH)
    parser.add_argument("--sfx-dir", type=Path, default=SFX_DIR)
    parser.add_argument("--jianxin-src", type=Path, default=DEFAULT_JIANXIN_SRC)
    parser.add_argument("--wenzi-src", type=Path, default=DEFAULT_WENZI_SRC)
    args = parser.parse_args(argv)

    manifest = load_manifest(args.manifest)
    entries: dict[str, dict] = manifest.get("entries", {})

    if args.verify:
        ok, errors = verify_counts(manifest)
        print(json.dumps({"ok": ok, "source_counts": compute_source_counts(entries), "errors": errors}, ensure_ascii=False))
        return 0 if ok else 1

    plan: list[tuple[str, str, Path, dict]] = []
    conflicts: list[str] = []
    for name in WENZI_REPLACE:
        if name in JIANXIN_REPLACE:
            conflicts.append(f"重复登记：{name}")
        plan.append((name, "文子", args.wenzi_src / name, entries.get(name, {})))
    for name in JIANXIN_REPLACE:
        plan.append((name, "剑心音效", args.jianxin_src / name, entries.get(name, {})))
    if conflicts:
        raise SystemExit("；".join(conflicts))
    if len(plan) != 42:
        raise SystemExit(f"替换清单应为 42 条，实际 {len(plan)} 条")

    retired: list[str] = list(manifest.get("retired_official_sha256s") or [])
    retired_set = set(retired)
    report: list[dict] = []
    counts = {"replaced": 0, "would_replace": 0, "skipped_not_mambopure": 0, "missing_entry": 0, "missing_source": 0, "missing_dest": 0}

    for name, new_pack, src, ent in plan:
        if not ent:
            counts["missing_entry"] += 1
            report.append({"file": name, "status": "missing_entry"})
            continue
        if ent.get("source_pack") != "曼波纯声":
            counts["skipped_not_mambopure"] += 1
            report.append({"file": name, "status": "skipped_not_mambopure", "source_pack": ent.get("source_pack")})
            continue
        if not src.is_file():
            counts["missing_source"] += 1
            report.append({"file": name, "status": "missing_source", "src": str(src)})
            continue
        dst = args.sfx_dir / name
        old_sha = ""
        if dst.is_file():
            old_sha = sha256_file(dst)
        elif not args.dry_run:
            counts["missing_dest"] += 1
            report.append({"file": name, "status": "missing_dest"})
            continue
        if args.dry_run:
            counts["would_replace"] += 1
            report.append({
                "file": name, "status": "would_replace", "new_source_pack": new_pack,
                "src": str(src), "old_sha256": old_sha, "old_would_retire": bool(old_sha and old_sha not in retired_set),
            })
            continue

        if old_sha and old_sha not in retired_set:
            retired.append(old_sha)
            retired_set.add(old_sha)
        shutil.copyfile(src, dst)
        raw_sha = sha256_file(dst)
        label = ent.get("cn_label") or Path(name).stem
        ent["source_pack"] = new_pack
        if new_pack == "文子":
            ent["spoken_desc"] = f"文子清晰报幕：{label}"
            ent["is_funny_override"] = True
        else:
            ent["spoken_desc"] = f"剑心清晰中文报幕：{label}"
            ent["is_funny_override"] = False
        ent["sha256"] = raw_sha
        ent["size_bytes"] = dst.stat().st_size
        ent["loudness_normalized"] = False
        counts["replaced"] += 1
        report.append({
            "file": name, "status": "replaced", "new_source_pack": new_pack,
            "old_sha256": old_sha, "raw_sha256": raw_sha, "size_bytes": ent["size_bytes"],
        })

    if not args.dry_run and counts["replaced"] > 0:
        manifest["retired_official_sha256s"] = retired
        manifest["sfx_reorg"] = {
            "version": 1,
            "replaced": counts["replaced"],
            "target_counts": EXPECTED_COUNTS,
            "updated_at": datetime.now().isoformat(timespec="seconds"),
        }
        save_manifest(manifest, args.manifest)

    summary = {
        **counts,
        "total_entries": len(entries),
        "source_counts_after": compute_source_counts(entries) if not args.dry_run else compute_source_counts(entries),
        "retired_sha256_count": len(retired),
        "next_step": "python scripts/normalize_sfx_loudness.py",
    }
    out_path = args.manifest.parent / "sfx_reorg_report.json"
    if not args.dry_run:
        config.atomic_write_json(out_path, {
            "generated_at": datetime.now().isoformat(timespec="seconds"),
            "summary": summary,
            "files": report,
        })
    print(json.dumps(summary, ensure_ascii=False))
    return 0 if counts["missing_entry"] == 0 and counts["missing_source"] == 0 and counts["missing_dest"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
离线 151 条官方掉落音效 MP3 响度标准化脚本（POE2 全能补丁工具箱 · 模块 5）。

规则：
  1. 读取 assets/filter/sound_manifest.json 与 assets/filter/AA音效/*.mp3。
  2. 严格保护用户自改语音：仅当磁盘文件 SHA256 等于清单登记的官方 sha256（或已在
     retired_official_sha256s 中）时才处理；否则跳过并记为 user_modified_preserved。
  3. 调用本机 ffmpeg：
       - 第一遍 loudnorm 测量（I=-16.0 LUFS / TP=-1.5 dBTP / LRA=7, print_format=json）
       - 第二遍 loudnorm（带 measured_* 线性增益）+ alimiter 安全限幅，重编码为 MP3
  4. 处理成功后：先把旧 SHA256 追加进 retired_official_sha256s，再更新该条目的
     sha256 / size_bytes / duration_sec / measured_mean_db / measured_max_db /
     calibrated_vol（按掉落价值严格 6 档递进：T0 大奖 300 / T0 顶级 280 / T1 高价 245 /
     T2 实用 205 / T3 日常 165 / T4 过渡 130）并写入报告 assets/filter/sfx_loudness_report.json。

用法：
    python scripts/normalize_sfx_loudness.py --dry-run      # 只读预览，不调用 ffmpeg、不写盘
    python scripts/normalize_sfx_loudness.py               # 正式处理并回写清单
    python scripts/normalize_sfx_loudness.py --only 神圣石.mp3 --reprocess   # 单项强制重处理
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime
from pathlib import Path

TOOLBOX_ROOT = Path(__file__).resolve().parent.parent
if str(TOOLBOX_ROOT) not in sys.path:
    sys.path.insert(0, str(TOOLBOX_ROOT))
_SCRIPTS_DIR = str(Path(__file__).resolve().parent)
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from core import config  # noqa: E402

# 复用 reorganize_sfx.py 的公共工具函数（sha256 / 音量梯队 / source_counts），避免两处实现漂移
try:
    from reorganize_sfx import (  # noqa: E402
        compute_source_counts,
        new_calibrated_vol,
        sha256_file,
    )
except ImportError:  # pragma: no cover - 以包方式导入时的回退
    from scripts.reorganize_sfx import (  # type: ignore # noqa: E402
        compute_source_counts,
        new_calibrated_vol,
        sha256_file,
    )

ASSETS_FILTER_DIR = config.ASSETS_FILTER_DIR
MANIFEST_PATH = ASSETS_FILTER_DIR / "sound_manifest.json"
SFX_DIR = ASSETS_FILTER_DIR / "AA音效"
REPORT_PATH = ASSETS_FILTER_DIR / "sfx_loudness_report.json"

TARGET_I = -16.0
TARGET_TP = -1.5
TARGET_LRA = 7.0
MP3_BITRATE = "192k"


def _run(cmd: list[str], timeout: int = 180) -> subprocess.CompletedProcess:
    return subprocess.run(
        cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout
    )


def measure_loudnorm(ffmpeg: str, src: Path) -> dict[str, float]:
    proc = _run([
        ffmpeg, "-hide_banner", "-nostats", "-i", str(src),
        "-af", f"loudnorm=I={TARGET_I}:TP={TARGET_TP}:LRA={TARGET_LRA}:print_format=json",
        "-f", "null", "-",
    ])
    m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", proc.stderr or "", re.S)
    if not m:
        raise RuntimeError(f"loudnorm 第一遍未返回 JSON：{(proc.stderr or '')[-300:]}")
    data = json.loads(m.group(0))
    out = {}
    for k in ("input_i", "input_tp", "input_lra", "input_thresh", "target_offset"):
        try:
            out[k] = float(data.get(k))
        except (TypeError, ValueError):
            out[k] = -99.0 if k != "input_lra" else 0.0
    return out


def measure_volumedetect(ffmpeg: str, src: Path) -> tuple[float, float, float]:
    """返回 (mean_volume_db, max_volume_db, duration_sec)。"""
    proc = _run([
        ffmpeg, "-hide_banner", "-nostats", "-i", str(src), "-af", "volumedetect", "-f", "null", "-",
    ])
    text = (proc.stderr or "")
    mm = re.search(r"mean_volume:\s*(-?[\d.]+)\s*dB", text)
    mx = re.search(r"max_volume:\s*(-?[\d.]+)\s*dB", text)
    du = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", text)
    mean_db = float(mm.group(1)) if mm else -99.0
    max_db = float(mx.group(1)) if mx else -99.0
    dur = 0.0
    if du:
        dur = int(du.group(1)) * 3600 + int(du.group(2)) * 60 + float(du.group(3))
    return mean_db, max_db, round(dur, 2)


def normalize_one(ffmpeg: str, src: Path, dst_tmp: Path) -> dict[str, float]:
    m1 = measure_loudnorm(ffmpeg, src)
    af = (
        f"loudnorm=I={TARGET_I}:TP={TARGET_TP}:LRA={TARGET_LRA}"
        f":measured_I={m1['input_i']}:measured_TP={m1['input_tp']}:measured_LRA={m1['input_lra']}"
        f":measured_thresh={m1['input_thresh']}:offset={m1['target_offset']}:linear=true:print_format=summary,"
        f"alimiter=limit=0.84:attack=5:release=50:level=disabled"
    )
    proc = _run([
        ffmpeg, "-hide_banner", "-nostats", "-y", "-i", str(src),
        "-af", af, "-c:a", "libmp3lame", "-b:a", MP3_BITRATE, "-map_metadata", "-1",
        str(dst_tmp),
    ])
    if proc.returncode != 0 or not dst_tmp.is_file() or dst_tmp.stat().st_size == 0:
        raise RuntimeError(f"ffmpeg loudnorm 第二遍失败：{(proc.stderr or '')[-300:]}")
    mean_db, max_db, dur = measure_volumedetect(ffmpeg, dst_tmp)
    return {"input_i": m1["input_i"], "input_tp": m1["input_tp"], "mean_db": mean_db, "max_db": max_db, "duration_sec": dur}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dry-run", action="store_true", help="只读预览：不调用 ffmpeg、不修改任何文件")
    parser.add_argument("--ffmpeg", default=None, help="ffmpeg 可执行文件路径（默认取 PATH 或本机 WinGet 安装）")
    parser.add_argument("--manifest", type=Path, default=MANIFEST_PATH)
    parser.add_argument("--sfx-dir", type=Path, default=SFX_DIR)
    parser.add_argument("--report", type=Path, default=REPORT_PATH)
    parser.add_argument("--only", action="append", default=None, help="仅处理指定文件名（可重复）")
    parser.add_argument("--reprocess", action="store_true", help="即使条目已标记 loudness_normalized 也重新处理")
    args = parser.parse_args(argv)

    ffmpeg = args.ffmpeg or shutil.which("ffmpeg")
    if not ffmpeg:
        cand = Path.home() / "AppData/Local/Microsoft/WinGet/Packages"
        for p in cand.glob("yt-dlp.FFmpeg_*/ffmpeg-*/bin/ffmpeg.exe"):
            ffmpeg = str(p)
            break
    if not args.dry_run and not ffmpeg:
        raise SystemExit("找不到 ffmpeg，请用 --ffmpeg 指定（或先安装 ffmpeg）")

    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    entries: dict[str, dict] = manifest.get("entries", {})
    retired: list[str] = list(manifest.get("retired_official_sha256s") or [])
    retired_set = set(retired)

    files_report: list[dict] = []
    counts = {"normalized": 0, "would_normalize": 0, "already_normalized": 0, "user_modified_preserved": 0, "missing": 0, "failed": 0}

    for name in sorted(entries.keys()):
        if args.only and name not in args.only:
            continue
        ent = entries[name]
        path = args.sfx_dir / name
        old_vol = int(ent.get("calibrated_vol", 140))
        planned_vol = new_calibrated_vol(name, old_vol)
        item: dict = {
            "file": name,
            "old_sha256": ent.get("sha256", ""),
            "old_mean_db": ent.get("measured_mean_db"),
            "old_max_db": ent.get("measured_max_db"),
            "old_calibrated_vol": old_vol,
            "new_calibrated_vol": planned_vol,
        }
        if not path.is_file():
            item["status"] = "missing"
            counts["missing"] += 1
            files_report.append(item)
            continue
        cur_sha = sha256_file(path)
        if cur_sha != ent.get("sha256") and cur_sha not in retired_set:
            # 磁盘文件既非当前官方版本，也不属于任何已退役官方版本 → 用户自改语音，严格保留
            item["status"] = "user_modified_preserved"
            item["new_calibrated_vol"] = old_vol  # 未重新处理，实际音量保持原值
            item["disk_sha256"] = cur_sha
            counts["user_modified_preserved"] += 1
            files_report.append(item)
            continue
        if ent.get("loudness_normalized") and not args.reprocess and cur_sha == ent.get("sha256"):
            item["status"] = "already_normalized"
            item["new_calibrated_vol"] = old_vol  # 已归一化条目不会再次抬升音量，报告须反映实际生效值
            item["new_mean_db"] = ent.get("measured_mean_db")
            item["new_max_db"] = ent.get("measured_max_db")
            counts["already_normalized"] += 1
            files_report.append(item)
            continue
        if args.dry_run:
            item["status"] = "would_normalize"
            counts["would_normalize"] += 1
            files_report.append(item)
            continue

        fd, tmp_name = tempfile.mkstemp(prefix=".sfx_norm_", suffix=".mp3", dir=str(args.sfx_dir))
        os.close(fd)
        tmp_path = Path(tmp_name)
        try:
            res = normalize_one(ffmpeg, path, tmp_path)
            new_sha = sha256_file(tmp_path)
            os.replace(tmp_path, path)
            if cur_sha not in retired_set:
                retired.append(cur_sha)
                retired_set.add(cur_sha)
            ent["sha256"] = new_sha
            ent["size_bytes"] = path.stat().st_size
            ent["duration_sec"] = res["duration_sec"]
            ent["measured_mean_db"] = round(res["mean_db"], 1)
            ent["measured_max_db"] = round(res["max_db"], 1)
            ent["calibrated_vol"] = planned_vol
            ent["loudness_normalized"] = True
            ent["loudness_target_lufs"] = TARGET_I
            item.update({
                "status": "normalized",
                "new_sha256": new_sha,
                "new_size_bytes": ent["size_bytes"],
                "new_mean_db": ent["measured_mean_db"],
                "new_max_db": ent["measured_max_db"],
                "input_lufs": round(res["input_i"], 2),
                "duration_sec": ent["duration_sec"],
            })
            counts["normalized"] += 1
        except Exception as exc:  # noqa: BLE001
            item["status"] = "failed"
            item["error"] = str(exc)[:300]
            counts["failed"] += 1
        finally:
            tmp_path.unlink(missing_ok=True)
        files_report.append(item)

    if not args.dry_run and counts["normalized"] > 0:
        manifest["retired_official_sha256s"] = retired
        manifest["total_size_bytes"] = sum(int(e.get("size_bytes", 0)) for e in entries.values())
        manifest["source_counts"] = compute_source_counts(entries)
        manifest["total_files"] = len(entries)
        manifest["loudness_normalization"] = {
            "version": 2,
            "target_lufs": TARGET_I,
            "target_tp_db": TARGET_TP,
            "mp3_bitrate": MP3_BITRATE,
            "updated_at": datetime.now().isoformat(timespec="seconds"),
        }
        config.atomic_write_json(args.manifest, manifest)

    report = {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "dry_run": bool(args.dry_run),
        "ffmpeg": ffmpeg or "(not found)",
        "target": {"lufs": TARGET_I, "true_peak_db": TARGET_TP, "lra": TARGET_LRA, "mp3_bitrate": MP3_BITRATE},
        "summary": {**counts, "total_entries": len(entries), "retired_sha256_count": len(retired)},
        "files": files_report,
    }
    if not args.dry_run:
        config.atomic_write_json(args.report, report)

    print(json.dumps(report["summary"], ensure_ascii=False))
    return 0 if counts["failed"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
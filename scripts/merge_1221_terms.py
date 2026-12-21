#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把 1221 参考补丁中确认值得吸收的术语改进（sentinel_stat_descriptions.csd 14 行）
按行级三路合并进 patches/1.0.0c 与 patches/1.0.0c_original 两个底板：

1. 以我方补丁内的 CSD 原文为基底，只替换 14 行 `# "..."` 描述文本，其余字节（BOM / CRLF / 制表符）原样保留；
2. 新条目追加到 Tiny.V0.1.bundle.bin 末尾并把 _.index.bin 对应记录改指向新偏移（与
   scripts/build_affinities_translation.py 同一套纯 Python Oodle 重压缩流程，不产生 LibGGPK3 外置卷）；
3. 先在临时目录做完整冷读回校验，通过后再原子覆盖底板，并同步 patch_meta.json 的 files / verify_entries。

说明：1221 的 passive_skill_variant_stat_descriptions.csd 2 行改动未纳入——
  - `GenesisTreeBeltArchonDurationCrafted` 一行在 1221 中多了一个引号（“增助之”']），属于笔误；
  - `GenesisTreeBeltMinionDurationCrafted` 一行只改了该文件，stat_descriptions.csd 中同一术语仍为旧译，合并后反而自相矛盾。

运行：python scripts/merge_1221_terms.py [--check]
       --check 仅校验当前两个底板是否已合并且与 patch_meta.json 一致，不写任何文件。
"""
from __future__ import annotations

import argparse
import json
import os
import struct
import sys
import tempfile
from pathlib import Path

TOOLBOX_ROOT = Path(__file__).resolve().parent.parent
if str(TOOLBOX_ROOT) not in sys.path:
    sys.path.insert(0, str(TOOLBOX_ROOT))

from core import bundles, config  # noqa: E402

TARGET_PATH = "data/statdescriptions/sentinel_stat_descriptions.csd"
TINY_FILE = "Tiny.V0.1.bundle.bin"
TINY_BUNDLE_NAME = "Tiny.V0.1"
PATCH_VARIANTS = ("sarasa", "original")

# 1221 相对原版/我方改写的 14 行（只取文本改动，不带 1221 额外引入的行尾制表符）
TERM_REPLACEMENTS: list[tuple[str, str]] = [
    (
        '# "<<ExpedRuneAdaptive>> [AdaptiveRune|自适应符文]"',
        '# "<<ExpedRuneAdaptive>> [AdaptiveRune|适性符文]"',
    ),
    (
        '# "<<ExpedRuneBond>> [BondRune|联结符文]"',
        '# "<<ExpedRuneBond>> [BondRune|团结符文]"',
    ),
    (
        '# "<<ExpedRuneElectrocuting>> [ElectrocutingRune|电殛符文]"',
        '# "<<ExpedRuneElectrocuting>> [ElectrocutingRune|电刑符文]"',
    ),
    (
        '# "<<ExpedRuneFire>> [FireRune|火焰符文]"',
        '# "<<ExpedRuneFire>> [FireRune|烈焰符文]"',
    ),
    (
        '# "<<ExpedRuneLightning>> [LightningRune|闪电符文]"',
        '# "<<ExpedRuneLightning>> [LightningRune|雷霆符文]"',
    ),
    (
        '# "<<ExpedRuneMomentum>> [MomentumRune|动量符文]"',
        '# "<<ExpedRuneMomentum>> [MomentumRune|动能符文]"',
    ),
    (
        '# "<<ExpedRuneMoon>> [MoonRune|月亮符文]"',
        '# "<<ExpedRuneMoon>> [MoonRune|暗月符文]"',
    ),
    (
        '# "<<ExpedRuneOath>> [OathRune|誓言符文]"',
        '# "<<ExpedRuneOath>> [OathRune|誓约符文]"',
    ),
    (
        '# "<<ExpedRuneOpulent>> [OpulentRune|丰饶符文]"',
        '# "<<ExpedRuneOpulent>> [OpulentRune|丰收符文]"',
    ),
    (
        '# "<<ExpedRunePrismatic>> [PrismaticRune|棱光符文]"',
        '# "<<ExpedRunePrismatic>> [PrismaticRune|棱镜符文]"',
    ),
    (
        '# "<<ExpedRuneProtective>> [ProtectiveRune|守护符文]"',
        '# "<<ExpedRuneProtective>> [ProtectiveRune|防护符文]"',
    ),
    (
        '# "<<ExpedRuneStone>> [StoneRune|磐石符文]"',
        '# "<<ExpedRuneStone>> [StoneRune|岩石符文]"',
    ),
    (
        '# "<<ExpedRuneVision>> [VisionRune|视界符文]"',
        '# "<<ExpedRuneVision>> [VisionRune|幻象符文]"',
    ),
    (
        '1|# "强化总计 {0} 点[Power|威力值]的怪物"',
        '1|# "赋予怪物总计 {0} 点[Power|威力值]"',
    ),
]


def merge_csd_bytes(blob: bytes) -> tuple[bytes, int, bool]:
    """在 UTF-16LE 文本中按行精确替换 14 处术语，保留 BOM / CRLF / 缩进。

    返回 (合并后字节, 替换行数, 是否已是合并版本)。已是合并版本时原样返回 blob。
    """
    text = blob.decode("utf-16-le")
    lines = text.split("\n")
    orig_lines = list(lines)
    replaced = 0
    seen_new = 0
    for i, line in enumerate(lines):
        body = line[:-1] if line.endswith("\r") else line
        stripped = body.strip()
        for old, new in TERM_REPLACEMENTS:
            if stripped == new:
                seen_new += 1
            if stripped == old:
                indent = body[: len(body) - len(body.lstrip())]
                eol = line[len(body):]
                lines[i] = indent + new + eol
                replaced += 1
                break
    if replaced == 0 and seen_new == len(TERM_REPLACEMENTS):
        return blob, 0, True
    if replaced != len(TERM_REPLACEMENTS) or seen_new:
        raise RuntimeError(
            f"{TARGET_PATH} 行级合并异常：replaced={replaced}/{len(TERM_REPLACEMENTS)} already_new={seen_new}"
        )
    merged = "\n".join(lines).encode("utf-16-le")
    # 回读校验：只应有 14 行不同，且差异行恰好是替换表里的 old/new
    got = merged.decode("utf-16-le").split("\n")
    diff_old = {o for o, _ in TERM_REPLACEMENTS}
    diff_new = {n for _, n in TERM_REPLACEMENTS}
    changed = 0
    for a, b in zip(orig_lines, got):
        if a != b:
            changed += 1
            if a.strip() not in diff_old or b.strip() not in diff_new:
                raise RuntimeError(f"回读校验发现非预期行改动：{a!r} -> {b!r}")
    if changed != len(TERM_REPLACEMENTS):
        raise RuntimeError(f"回读校验行改动数异常：{changed}")
    return merged, replaced, False


def _parse_index_raw(idx_raw: bytes) -> tuple[list[dict[str, object]], int, int]:
    pos = 0
    bc, = struct.unpack_from("<I", idx_raw, pos)
    pos += 4
    bundles_meta: list[dict[str, object]] = []
    for i in range(bc):
        nlen, = struct.unpack_from("<I", idx_raw, pos)
        pos += 4
        name = idx_raw[pos : pos + nlen].decode("utf-8")
        pos += nlen
        size_off = pos
        pos += 4
        bundles_meta.append({"index": i, "name": name, "size_off": size_off})
    fc, = struct.unpack_from("<I", idx_raw, pos)
    pos += 4
    return bundles_meta, fc, pos


def _find_record(idx_raw: bytes, rec_start: int, file_count: int, path_hash: int) -> int:
    for i in range(file_count):
        off = rec_start + i * 20
        h, = struct.unpack_from("<Q", idx_raw, off)
        if h == path_hash:
            return off
    return -1


def _atomic_replace_bytes(path: Path, data: bytes) -> None:
    fd, tmp_name = tempfile.mkstemp(prefix=".poe2_1221_", suffix=".tmp", dir=str(path.parent))
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        tmp_path.write_bytes(data)
        os.replace(tmp_path, path)
    finally:
        tmp_path.unlink(missing_ok=True)


def _patch_variant(variant: str, *, check_only: bool) -> dict[str, object]:
    patch_dir = config.get_patch_1_0_0c_dir(variant)
    meta_path = patch_dir / "patch_meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    idx_path = patch_dir / "_.index.bin"
    tiny_path = patch_dir / TINY_FILE

    idx_bytes = idx_path.read_bytes()
    tiny_bytes = tiny_path.read_bytes()
    idx_raw = config.decompress_oodle_bundle(idx_bytes)
    tiny_raw = config.decompress_oodle_bundle(tiny_bytes)
    bundles_meta, file_count, rec_start = _parse_index_raw(idx_raw)
    tiny_idx = next(int(b["index"]) for b in bundles_meta if b["name"] == TINY_BUNDLE_NAME)
    tiny_size_off = int(next(b["size_off"] for b in bundles_meta if b["name"] == TINY_BUNDLE_NAME))

    path_hash = bundles.murmur64a(TARGET_PATH.lower().encode("utf-8"))
    rec_off = _find_record(idx_raw, rec_start, file_count, path_hash)
    if rec_off < 0:
        raise RuntimeError(f"[{variant}] 索引中找不到 {TARGET_PATH}")
    _h, bidx, off, sz = struct.unpack_from("<QIII", idx_raw, rec_off)
    if bidx != tiny_idx or off + sz > len(tiny_raw):
        raise RuntimeError(f"[{variant}] {TARGET_PATH} 未指向 Tiny.V0.1：bundle={bidx} off={off} sz={sz}")
    current_blob = tiny_raw[off : off + sz]

    merged_blob, _replaced, already = merge_csd_bytes(current_blob)

    action = "already-applied"
    if not already:
        if check_only:
            raise RuntimeError(f"[{variant}] 尚未合并 1221 的 14 行术语改进")
        idx_mut = bytearray(idx_raw)
        new_off = len(tiny_raw)
        struct.pack_into("<QIII", idx_mut, rec_off, path_hash, tiny_idx, new_off, len(merged_blob))
        struct.pack_into("<I", idx_mut, tiny_size_off, len(tiny_raw) + len(merged_blob))
        new_idx_raw = bytes(idx_mut)
        new_tiny_raw = tiny_raw + merged_blob
        idx_bytes_new = bundles.rebuild_bundle_bytes(new_idx_raw, idx_bytes)
        tiny_bytes_new = bundles.rebuild_bundle_bytes(new_tiny_raw, tiny_bytes)
        if config.decompress_oodle_bundle(idx_bytes_new) != new_idx_raw:
            raise RuntimeError(f"[{variant}] 重建 _.index.bin 冷解压回读不一致")
        if config.decompress_oodle_bundle(tiny_bytes_new) != new_tiny_raw:
            raise RuntimeError(f"[{variant}] 重建 {TINY_FILE} 冷解压回读不一致")
        action = "appended-to-tiny"

        expected_entries = dict(meta.get("verify_entries", {}))
        expected_entries[TARGET_PATH] = {"size": len(merged_blob), "sha256": bundles.sha256_bytes(merged_blob)}
        with tempfile.TemporaryDirectory(prefix=f"poe2_1221_verify_{variant}_") as tmp:
            tmp_dir = Path(tmp)
            (tmp_dir / "_.index.bin").write_bytes(idx_bytes_new)
            (tmp_dir / TINY_FILE).write_bytes(tiny_bytes_new)
            bundles.cold_verify_tiny_entries(tmp_dir, expected_entries)
        _atomic_replace_bytes(idx_path, idx_bytes_new)
        _atomic_replace_bytes(tiny_path, tiny_bytes_new)

    # 校验底板：patch_meta.json 的 files / verify_entries 必须与磁盘一致
    old_meta = json.loads(meta_path.read_text(encoding="utf-8"))
    meta["files"] = {
        "_.index.bin": {"size": idx_path.stat().st_size, "sha256": bundles.sha256_file(idx_path)},
        TINY_FILE: {"size": tiny_path.stat().st_size, "sha256": bundles.sha256_file(tiny_path)},
    }
    verify_entries = meta.setdefault("verify_entries", {})
    verify_entries[TARGET_PATH] = {"size": len(merged_blob), "sha256": bundles.sha256_bytes(merged_blob)}
    if check_only:
        if old_meta != meta:
            raise RuntimeError(f"[{variant}] patch_meta.json 与底板/合并结果不一致（请先运行不带 --check 的合并）")
    else:
        config.atomic_write_json(meta_path, meta)
    bundles.cold_verify_tiny_entries(patch_dir, meta["verify_entries"])
    return {
        "variant": variant,
        "action": action,
        "patch_dir": str(patch_dir),
        "index_size": meta["files"]["_.index.bin"]["size"],
        "tiny_size": meta["files"][TINY_FILE]["size"],
        "sentinel_size": len(merged_blob),
        "sentinel_sha256": bundles.sha256_bytes(merged_blob),
        "verified_entries": len(meta["verify_entries"]),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="只读校验，不写任何文件")
    args = parser.parse_args(argv)
    results = [_patch_variant(v, check_only=args.check) for v in PATCH_VARIANTS]
    print(json.dumps({"status": "ok", "check": bool(args.check), "variants": results}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

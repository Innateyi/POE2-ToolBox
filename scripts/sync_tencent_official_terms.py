#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
按腾讯服（国服）1.0.0.5.3 官方简体译名，补译游戏内残留英文、把繁体残留转为简体，
并同步官方物品/传奇/天赋译名，写入 patches/1.0.0c 与 patches/1.0.0c_original 两个底板。

数据文件：assets/rules/tencent_official_terms.json（译名来源见该文件 sources 字段）
  - baseitemtypes.datc64 / words.datc64 / passiveskills.datc64：poexd-data-dist 1.0.0.5.3
    腾讯服官方简体译名（保留工具箱 ★☆◆ 徽标、[L1]~[L4] 阶位等装饰标记）
  - betrayaltraitorrewards.datc64 / leagueinfo.datc64 / essencemods.datc64：
    官方表本身未翻译的英文条目，按腾讯服官方术语人工补译
  - 繁转简：仅转换确实含繁体字的单元格（保护 瞭望塔 / 乾坤 等官方简体写法）

写入方式（与 scripts/merge_1221_terms.py、scripts/build_affinities_translation.py 一致）：
  新表追加到 Tiny.V0.1.bundle.bin 末尾并把 _.index.bin 对应记录改指向新偏移；
  纯 Python Oodle 重压缩；先在临时目录做完整冷读回校验，通过后再原子覆盖底板，
  并同步 patch_meta.json 的 files / verify_entries。

运行：python scripts/sync_tencent_official_terms.py [--check]
       --check 只读校验两个底板是否已同步且与 patch_meta.json 一致，不写任何文件。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import struct
import sys
import tempfile
from pathlib import Path

TOOLBOX_ROOT = Path(__file__).resolve().parent.parent
if str(TOOLBOX_ROOT) not in sys.path:
    sys.path.insert(0, str(TOOLBOX_ROOT))

from core import bundles, config, datc64  # noqa: E402

TERMS_PATH = config.ASSETS_RULES_DIR / "tencent_official_terms.json"
TINY_FILE = "Tiny.V0.1.bundle.bin"
TINY_BUNDLE_NAME = "Tiny.V0.1"
PATCH_VARIANTS = ("sarasa", "original")


# ---------------------------------------------------------------------------
# 索引 / 底板读写工具
# ---------------------------------------------------------------------------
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
    fd, tmp_name = tempfile.mkstemp(prefix=".poe2_tencent_", suffix=".tmp", dir=str(path.parent))
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        tmp_path.write_bytes(data)
        os.replace(tmp_path, path)
    finally:
        tmp_path.unlink(missing_ok=True)


# ---------------------------------------------------------------------------
# 文本转换
# ---------------------------------------------------------------------------
def _has_cjk(text: str) -> bool:
    return any("\u4e00" <= ch <= "\u9fff" for ch in text)


def _trad2simp(text: str, char_map: dict[str, str], protected: list[str]) -> str:
    """保守单字繁转简：只替换 char_map 中的繁体字，保护指定词组（如 瞭望塔 / 乾坤）。"""
    t = text
    holders: list[tuple[str, str]] = []
    for i, phrase in enumerate(protected):
        if phrase in t:
            token = f"\x01{i}\x02"
            t = t.replace(phrase, token)
            holders.append((token, phrase))
    t = "".join(char_map.get(ch, ch) for ch in t)
    for token, phrase in holders:
        t = t.replace(token, phrase)
    return t


def _apply_table_rule(path: str, cur_bytes: bytes, rule: dict, trad_cfg: dict | None) -> tuple[bytes, int, list[str]]:
    """对单张表应用术语规则；返回 (新字节, 编辑条数, 仍残留英文的样本)。"""
    ed = datc64.DatC64Editor(cur_bytes, Path(path).name)
    rc, rl = ed.rc, ed.rl
    errors: list[str] = []

    for col_s, mapping in (rule.get("col_replacements") or {}).items():
        col = int(col_s)
        for r in range(rc):
            val = ed.get_str(r, col)
            if val in mapping:
                ed.set_str(r, col, mapping[val])

    for col_s, rows in (rule.get("row_replacements") or {}).items():
        col = int(col_s)
        for row_s, pair in rows.items():
            r = int(row_s)
            old, new = pair
            val = ed.get_str(r, col)
            if val == old:
                ed.set_str(r, col, new)
            elif val != new:
                errors.append(f"r{r} c{col} 当前值既非旧译也非新译: {val!r}")

    if trad_cfg is not None:
        char_map = trad_cfg["char_map"]
        protected = trad_cfg["protected_phrases"]
        for col in trad_cfg.get("columns", {}).get(path, []):
            for r in range(rc):
                val = ed.get_str(r, col)
                if not val:
                    continue
                new_val = _trad2simp(val, char_map, protected)
                if new_val != val:
                    ed.set_str(r, col, new_val)

    if ed.edits_applied == 0:
        return cur_bytes, 0, errors
    return ed.to_bytes(), ed.edits_applied, errors


def _verify_table(path: str, data: bytes, rule: dict, trad_cfg: dict | None) -> dict[str, int]:
    """回读校验：目标列不得再出现非 DNT 英文；繁转简列不得再残留可转换繁体字。"""
    rc, rl, _sep = datc64.parse_datc64(data)
    ed = datc64.DatC64Editor(data, Path(path).name)
    stats: dict[str, int] = {}
    bad: list[str] = []

    check_cols = sorted({int(c) for c in (rule.get("col_replacements") or {})} |
                        {int(c) for c in (rule.get("row_replacements") or {})})
    for col in check_cols:
        remain = 0
        for r in range(rc):
            v = ed.get_str(r, col)
            if not v or _has_cjk(v):
                continue
            if v.startswith(("[DNT", "[UNUSED", "WIP")):
                continue
            if len(v) >= 2 and re.search(r"[A-Za-z]{3,}", v):
                remain += 1
                if len(bad) < 5:
                    bad.append(f"c{col} r{r} {v[:60]!r}")
        stats[f"c{col}_english"] = remain

    if trad_cfg is not None:
        char_map = trad_cfg["char_map"]
        protected = trad_cfg["protected_phrases"]
        for col in trad_cfg.get("columns", {}).get(path, []):
            remain_t = 0
            for r in range(rc):
                v = ed.get_str(r, col)
                if v and _trad2simp(v, char_map, protected) != v:
                    remain_t += 1
                    if len(bad) < 5:
                        bad.append(f"c{col} r{r} trad {v[:40]!r}")
            stats[f"c{col}_trad"] = remain_t

    if bad:
        raise RuntimeError(f"{path} 校验失败，仍存在未处理文本：{bad}")
    return stats


def _sync_variant(variant: str, terms: dict, *, check_only: bool) -> dict[str, object]:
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
    tiny_idx = int(next(b["index"] for b in bundles_meta if b["name"] == TINY_BUNDLE_NAME))
    tiny_size_off = int(next(b["size_off"] for b in bundles_meta if b["name"] == TINY_BUNDLE_NAME))

    trad_cfg = terms.get("trad2simp")
    tables = dict(terms["tables"])
    # 繁转简列涉及的其它表（无术语替换规则时补空规则，确保同样被写入/校验）
    for p in (trad_cfg or {}).get("columns", {}):
        tables.setdefault(p, {})
    idx_mut = bytearray(idx_raw)
    tiny_new = bytearray(tiny_raw)
    appended: dict[str, bytes] = {}
    table_report: dict[str, dict[str, object]] = {}
    touched_any = False

    for path, rule in tables.items():
        path_hash = bundles.murmur64a(path.lower().encode("utf-8"))
        rec_off = _find_record(idx_raw, rec_start, file_count, path_hash)
        if rec_off < 0:
            raise RuntimeError(f"[{variant}] 索引中找不到 {path}")
        _h, bidx, off, sz = struct.unpack_from("<QIII", idx_raw, rec_off)
        if bidx == tiny_idx and off + sz <= len(tiny_raw):
            cur_bytes = bytes(tiny_raw[off : off + sz])
            in_tiny = True
        else:
            if not rule.get("base_asset"):
                raise RuntimeError(f"[{variant}] {path} 未指向 Tiny.V0.1 且未提供 base_asset：bundle={bidx} off={off} sz={sz}")
            cur_bytes = (TOOLBOX_ROOT / rule["base_asset"]).read_bytes()
            in_tiny = False

        new_bytes, edits, errors = _apply_table_rule(path, cur_bytes, rule, trad_cfg)
        if errors:
            raise RuntimeError(f"[{variant}] {path} 规则应用失败：{errors[:3]}")
        # 首次加入底板（in_tiny=False）即使无编辑也必须写入 Tiny 并改指记录
        already = in_tiny and edits == 0

        if already:
            action = "already-applied"
            final_bytes = cur_bytes
        else:
            if check_only:
                raise RuntimeError(f"[{variant}] {path} 尚未同步腾讯服官方译名（edits={edits}）")
            action = "appended-to-tiny"
            final_bytes = new_bytes
            new_off = len(tiny_new)
            if new_off % 2 == 1:
                tiny_new.append(0)
                new_off += 1
            tiny_new.extend(final_bytes)
            tiny_new.extend(b"\x00\x00\x00\x00")
            struct.pack_into("<QIII", idx_mut, rec_off, path_hash, tiny_idx, new_off, len(final_bytes))
            struct.pack_into("<I", idx_mut, tiny_size_off, len(tiny_new))
            appended[path] = final_bytes
            touched_any = True

        stats = _verify_table(path, final_bytes, rule, trad_cfg)
        table_report[path] = {
            "action": action,
            "edits": edits,
            "size": len(final_bytes),
            "sha256": bundles.sha256_bytes(final_bytes),
            "checks": stats,
        }

    new_idx_raw = bytes(idx_mut)
    new_tiny_raw = bytes(tiny_new)
    if touched_any:
        idx_bytes_new = bundles.rebuild_bundle_bytes(new_idx_raw, idx_bytes)
        tiny_bytes_new = bundles.rebuild_bundle_bytes(new_tiny_raw, tiny_bytes)
        if config.decompress_oodle_bundle(idx_bytes_new) != new_idx_raw:
            raise RuntimeError(f"[{variant}] 重建 _.index.bin 冷解压回读不一致")
        if config.decompress_oodle_bundle(tiny_bytes_new) != new_tiny_raw:
            raise RuntimeError(f"[{variant}] 重建 {TINY_FILE} 冷解压回读不一致")

        expected_entries = dict(meta.get("verify_entries", {}))
        for p, b in appended.items():
            expected_entries[p] = {"size": len(b), "sha256": bundles.sha256_bytes(b)}
        with tempfile.TemporaryDirectory(prefix=f"poe2_tencent_verify_{variant}_") as tmp:
            tmp_dir = Path(tmp)
            (tmp_dir / "_.index.bin").write_bytes(idx_bytes_new)
            (tmp_dir / TINY_FILE).write_bytes(tiny_bytes_new)
            bundles.cold_verify_tiny_entries(tmp_dir, expected_entries)
        _atomic_replace_bytes(idx_path, idx_bytes_new)
        _atomic_replace_bytes(tiny_path, tiny_bytes_new)

    old_meta = json.loads(meta_path.read_text(encoding="utf-8"))
    meta["files"] = {
        "_.index.bin": {"size": idx_path.stat().st_size, "sha256": bundles.sha256_file(idx_path)},
        TINY_FILE: {"size": tiny_path.stat().st_size, "sha256": bundles.sha256_file(tiny_path)},
    }
    verify_entries = meta.setdefault("verify_entries", {})
    for p, rep in table_report.items():
        verify_entries[p] = {"size": rep["size"], "sha256": rep["sha256"]}
    if check_only:
        if old_meta != meta:
            raise RuntimeError(f"[{variant}] patch_meta.json 与底板/同步结果不一致（请先运行不带 --check 的同步）")
    else:
        config.atomic_write_json(meta_path, meta)
    bundles.cold_verify_tiny_entries(patch_dir, meta["verify_entries"])

    return {
        "variant": variant,
        "touched": touched_any,
        "patch_dir": str(patch_dir),
        "index_size": meta["files"]["_.index.bin"]["size"],
        "tiny_size": meta["files"][TINY_FILE]["size"],
        "verified_entries": len(meta["verify_entries"]),
        "tables": table_report,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="只读校验，不写任何文件")
    args = parser.parse_args(argv)
    terms = json.loads(TERMS_PATH.read_text(encoding="utf-8"))
    results = [_sync_variant(v, terms, check_only=args.check) for v in PATCH_VARIANTS]
    print(json.dumps({"status": "ok", "check": bool(args.check), "variants": results}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

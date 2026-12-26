"""
重建 patches/1.0.1（狮尾珍珠双字重版）底板：
- 以 patches/1.0.1_original（纯原版字体底板）为干净基底（绝不改动 1.0.1_original）
- 注入 2 个字体槽（狮尾珍珠完全体 Shiwei Pearl SC 正文/标题）与 2 个字体版 XML
- 同步 patch_meta.json 的 files / verify_entries，并做完整冷读回校验
- 纯 Python Oodle 重压缩，不依赖外部 PatchBundle3 / 游戏进程

用法：
  python scripts/rebuild_sarasa_font_slots.py           # 重建并写回 patches/1.0.1
  python scripts/rebuild_sarasa_font_slots.py --check   # 只读校验现有底板与 meta 是否一致
"""
from __future__ import annotations

import argparse
import json
import os
import struct
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from core import bundles, config, fonts, safety  # noqa: E402

TINY_FILE = "Tiny.V0.1.bundle.bin"
TINY_BUNDLE_NAME = "Tiny.V0.1"
SARASA_PATCH_ID = "1.0.1_1.0.1.2.2_ultimate_safe_sarasa"

EXPECTED_XML_SHA = {
    fonts.BUNDLE_UI_TC: "16104dea44b91bbfc30ee6d46d2d3cd6d775c8f95af85d8de21bf33f7e605008",
    fonts.BUNDLE_UI_CONSOLE: "3320d5fd0c794fbc6db2adbe60b471a83d7654a4efb465c268dc7a40e53bfff1",
}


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
    fd, tmp_name = tempfile.mkstemp(prefix=".poe2_font_slot_", suffix=".tmp", dir=str(path.parent))
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        tmp_path.write_bytes(data)
        os.replace(tmp_path, path)
    finally:
        tmp_path.unlink(missing_ok=True)


def _snapshot_dir(d: Path) -> dict[str, str]:
    out = {}
    for name in ("_.index.bin", TINY_FILE, "patch_meta.json"):
        p = d / name
        if p.is_file():
            out[name] = bundles.sha256_file(p)
    return out


def build_target_meta(orig_meta: dict, entries_meta: dict[str, dict], idx_bytes: bytes, tiny_bytes: bytes) -> dict:
    meta = json.loads(json.dumps(orig_meta))  # deep copy
    meta["patch_id"] = SARASA_PATCH_ID
    meta["font_variant"] = "sarasa"
    meta["files"] = {
        "_.index.bin": {"size": len(idx_bytes), "sha256": bundles.sha256_bytes(idx_bytes)},
        TINY_FILE: {"size": len(tiny_bytes), "sha256": bundles.sha256_bytes(tiny_bytes)},
    }
    ve = dict(meta.get("verify_entries", {}))
    for path, info in entries_meta.items():
        ve[path] = {"size": info["size"], "sha256": info["sha256"]}
    meta["verify_entries"] = ve
    return meta


def rebuild(check_only: bool = False) -> dict:
    orig_dir = config.get_patch_dir("original")
    dst_dir = config.get_patch_dir("sarasa")
    if not check_only:
        dst_dir.mkdir(exist_ok=True, parents=True)
    orig_meta_path = orig_dir / "patch_meta.json"
    orig_meta = json.loads(orig_meta_path.read_text(encoding="utf-8"))
    if orig_meta.get("font_variant") != "original":
        raise RuntimeError("基底 1.0.1_original patch_meta font_variant 非 original")
    orig_verify = dict(orig_meta.get("verify_entries", {}))
    for slot in (fonts.BUNDLE_FONT_SLOT_D, fonts.BUNDLE_FONT_SLOT_E):
        if slot in orig_verify:
            raise RuntimeError(f"基底 1.0.1_original 不应包含字体槽：{slot}")

    orig_idx_bytes = (orig_dir / "_.index.bin").read_bytes()
    orig_tiny_bytes = (orig_dir / TINY_FILE).read_bytes()
    orig_snapshot_before = _snapshot_dir(orig_dir)

    # 提取原版 XML（只读）
    extracted = bundles.extract_files_batch(
        orig_dir / "_.index.bin",
        [fonts.BUNDLE_UI_TC, fonts.BUNDLE_UI_CONSOLE],
        allow_missing=False,
    )
    new_tc_xml = fonts.patch_uisettings_xml_for_sarasa(extracted[fonts.BUNDLE_UI_TC], fonts.BUNDLE_UI_TC)
    new_con_xml = fonts.patch_uisettings_xml_for_sarasa(extracted[fonts.BUNDLE_UI_CONSOLE], fonts.BUNDLE_UI_CONSOLE)

    reg_p, sb_p = fonts.ensure_assets_fonts()
    reg_bytes = reg_p.read_bytes()
    sb_bytes = sb_p.read_bytes()

    entries: dict[str, bytes] = {
        fonts.BUNDLE_UI_TC: new_tc_xml,
        fonts.BUNDLE_UI_CONSOLE: new_con_xml,
        fonts.BUNDLE_FONT_SLOT_D: reg_bytes,
        fonts.BUNDLE_FONT_SLOT_E: sb_bytes,
    }
    for path in entries:
        safety.assert_path_whitelisted(path)

    idx_raw = config.decompress_oodle_bundle(orig_idx_bytes)
    tiny_raw = config.decompress_oodle_bundle(orig_tiny_bytes)
    bundles_meta, file_count, rec_start = _parse_index_raw(idx_raw)
    tiny_idx = next(int(b["index"]) for b in bundles_meta if b["name"] == TINY_BUNDLE_NAME)
    tiny_size_off = int(next(b["size_off"] for b in bundles_meta if b["name"] == TINY_BUNDLE_NAME))

    idx_mut = bytearray(idx_raw)
    tiny_mut = bytearray(tiny_raw)
    entries_meta: dict[str, dict] = {}
    for path, blob in entries.items():
        norm = path.replace("\\", "/").lower()
        h = bundles.murmur64a(norm.encode("utf-8"))
        rec_off = _find_record(idx_raw, rec_start, file_count, h)
        if rec_off < 0:
            raise RuntimeError(f"基底索引中找不到条目：{norm}")
        new_off = len(tiny_mut)
        tiny_mut += blob
        struct.pack_into("<QIII", idx_mut, rec_off, h, tiny_idx, new_off, len(blob))
        entries_meta[path] = {"size": len(blob), "sha256": bundles.sha256_bytes(blob)}
    struct.pack_into("<I", idx_mut, tiny_size_off, len(tiny_mut))

    new_idx_raw = bytes(idx_mut)
    new_tiny_raw = bytes(tiny_mut)
    new_idx_bytes = bundles.rebuild_bundle_bytes(new_idx_raw, orig_idx_bytes)
    new_tiny_bytes = bundles.rebuild_bundle_bytes(new_tiny_raw, orig_tiny_bytes)
    if config.decompress_oodle_bundle(new_idx_bytes) != new_idx_raw:
        raise RuntimeError("重建 _.index.bin 冷解压回读不一致")
    if config.decompress_oodle_bundle(new_tiny_bytes) != new_tiny_raw:
        raise RuntimeError("重建 Tiny.V0.1.bundle.bin 冷解压回读不一致")

    meta = build_target_meta(orig_meta, entries_meta, new_idx_bytes, new_tiny_bytes)

    # 确定性校验：字体版 XML 哈希应与锁定值一致
    for path in (fonts.BUNDLE_UI_TC, fonts.BUNDLE_UI_CONSOLE):
        got = entries_meta[path]["sha256"]
        if path == fonts.BUNDLE_UI_TC and got != EXPECTED_XML_SHA[path]:
            raise RuntimeError(f"TC XML 哈希偏离预期：{got}")
        if path == fonts.BUNDLE_UI_CONSOLE and got != EXPECTED_XML_SHA[path]:
            raise RuntimeError(f"Console XML 哈希偏离预期：{got}")

    # 覆盖原版全部校验项及字体版额外注入的文件。
    with tempfile.TemporaryDirectory(prefix="poe2_font_slots_verify_") as tmp:
        tmp_dir = Path(tmp)
        (tmp_dir / "_.index.bin").write_bytes(new_idx_bytes)
        (tmp_dir / TINY_FILE).write_bytes(new_tiny_bytes)
        verified = bundles.cold_verify_tiny_entries(tmp_dir, meta["verify_entries"])
    expected = orig_verify.keys() | entries.keys()
    if verified.keys() != expected:
        raise RuntimeError(f"冷读回校验条目不匹配：{verified.keys() ^ expected}")

    if check_only:
        dst_meta = json.loads((dst_dir / "patch_meta.json").read_text(encoding="utf-8"))
        if dst_meta != meta:
            raise RuntimeError("patches/1.0.1 patch_meta.json 与按原版基底重建结果不一致，请运行不带 --check 的重建")
        if bundles.sha256_file(dst_dir / "_.index.bin") != meta["files"]["_.index.bin"]["sha256"]:
            raise RuntimeError("patches/1.0.1 _.index.bin 与重建结果不一致")
        if bundles.sha256_file(dst_dir / TINY_FILE) != meta["files"][TINY_FILE]["sha256"]:
            raise RuntimeError(f"patches/1.0.1 {TINY_FILE} 与重建结果不一致")
        action = "check-ok"
    else:
        _atomic_replace_bytes(dst_dir / "_.index.bin", new_idx_bytes)
        _atomic_replace_bytes(dst_dir / TINY_FILE, new_tiny_bytes)
        config.atomic_write_json(dst_dir / "patch_meta.json", meta)
        bundles.cold_verify_tiny_entries(dst_dir, meta["verify_entries"])
        action = "rebuilt"

    orig_snapshot_after = _snapshot_dir(orig_dir)
    if orig_snapshot_before != orig_snapshot_after:
        raise RuntimeError("1.0.1_original 在重建过程中发生变化，已中止！")

    return {
        "status": "ok",
        "action": action,
        "target_dir": str(dst_dir),
        "index_size": meta["files"]["_.index.bin"]["size"],
        "index_sha256": meta["files"]["_.index.bin"]["sha256"],
        "tiny_size": meta["files"][TINY_FILE]["size"],
        "tiny_sha256": meta["files"][TINY_FILE]["sha256"],
        "font_entries": {k: entries_meta[k] for k in (fonts.BUNDLE_FONT_SLOT_D, fonts.BUNDLE_FONT_SLOT_E)},
        "xml_entries": {k: entries_meta[k] for k in (fonts.BUNDLE_UI_TC, fonts.BUNDLE_UI_CONSOLE)},
        "verified_entries": len(verified),
        "original_unchanged": True,
        "original_snapshot": orig_snapshot_after,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--check", action="store_true", help="只读校验，不写任何文件")
    args = ap.parse_args(argv)
    print(json.dumps(rebuild(check_only=args.check), ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

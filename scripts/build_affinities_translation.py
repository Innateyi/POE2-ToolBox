#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
离线构建 affinities.datc64（97 条亲和名称）简体中文补译资产：

1. 读取游戏当前 1.0.0c 英文表 data/balance/affinities.datc64（97 行，列 20 为名称），
   按 档位(Lesser/Moderate/Greater) + 概念词 生成并写入 assets/rules/missing_translations.json 的
   tables["affinities.datc64"]（en/cn 成对，ref_val_cols=[20]，ref_id_col=None）。
2. 用 core.datc64.apply_missing_translations 把补译应用到繁体中文表
   data/balance/traditional chinese/affinities.datc64（只回填仍等于英文原串的单元格）。
3. 把新的条目追加进 patches/1.0.0c 与 patches/1.0.0c_original 的 Tiny.V0.1.bundle.bin，
   并把 _.index.bin 中该路径的哈希记录改指向 Tiny.V0.1（用 core.bundles 的纯 Python Oodle 重压缩，
   参数与旧底板一致，不产生 LibGGPK3 外置卷）；先写临时目录做完整冷读回校验，通过后再原子覆盖。
4. 同步 patch_meta.json 的 files 哈希与 verify_entries，以及
   assets/rules/baseline_1_0_0c_schema.json 的 tables["affinities.datc64"]。

运行：python scripts/build_affinities_translation.py [--check]
       --check 仅校验当前三个落点是否一致，不写任何文件。
"""
from __future__ import annotations

import argparse
import copy
import json
import shutil
import struct
import sys
import tempfile
from pathlib import Path

TOOLBOX_ROOT = Path(__file__).resolve().parent.parent
if str(TOOLBOX_ROOT) not in sys.path:
    sys.path.insert(0, str(TOOLBOX_ROOT))

from core import bundles, config, datc64  # noqa: E402

TABLE_NAME = "affinities.datc64"
TC_PATH = f"data/balance/traditional chinese/{TABLE_NAME}"
EN_PATH = f"data/balance/{TABLE_NAME}"
NAME_COL = 20
EXPECTED_ROWS = 97

TIER_CN = {"Lesser": "低阶", "Moderate": "中阶", "Greater": "高阶"}
CONCEPT_CN = {
    # 19 个基础概念（Lesser / Greater 档共用）
    "Molten": "熔火",
    "Glacial": "冰川",
    "Fulmination": "雷爆",
    "Entropy": "熵能",
    "Impact": "冲击",
    "Leadership": "统御",
    "Vitae": "生机",
    "Anima": "灵能",
    "Resilience": "坚韧",
    "Elusion": "规避",
    "Aegis": "庇护",
    "Menace": "威吓",
    "Agility": "灵巧",
    "Influence": "势力",
    "Assault": "强攻",
    "Arcana": "奥法",
    "Defiance": "抗争",
    "Wasting": "损耗",
    "Bewitchment": "蛊惑",
    # 40 个仅 Moderate 档出现的概念
    "Scorching": "灼烧",
    "Infernal": "炼狱",
    "Arctic": "极地",
    "Gelid": "极寒",
    "Static": "静电",
    "Charged": "充能",
    "Viscera": "血肉",
    "Lancing": "切削",
    "Subdual": "压制",
    "Crushing": "粉碎",
    "Osteomancy": "骨术",
    "Root": "根须",
    "Horde": "兽群",
    "Bond": "羁绊",
    "Adjuration": "祈令",
    "Thirst": "饥渴",
    "Hunger": "渴望",
    "Sanguimancy": "血咒",
    "Welling": "涌动",
    "Satiety": "饱足",
    "Initiative": "先机",
    "Marksman": "神射",
    "Reaper": "收割",
    "Skulking": "潜行",
    "Tumble": "翻滚",
    "Alacrity": "迅捷",
    "Vigour": "活力",
    "Morale": "士气",
    "Enhancement": "强化",
    "Bastion": "壁垒",
    "Berserk": "盛怒",
    "Flow": "流转",
    "Boast": "夸耀",
    "Monument": "丰碑",
    "Siege": "攻城",
    "Slinger": "投石",
    "Idolatry": "崇拜",
    "Principle": "法则",
    "Dispersion": "弥散",
    "Insulation": "绝缘",
    "Conduction": "传导",
    "Order": "秩序",
    "Virulence": "毒力",
    "Anemia": "贫血",
    "Ruination": "毁灭",
    "Liturgy": "圣礼",
}

MISSING_TRANSLATIONS_PATH = config.ASSETS_RULES_DIR / "missing_translations.json"
BASELINE_SCHEMA_PATH = config.ASSETS_RULES_DIR / "baseline_1_0_0c_schema.json"
PATCH_VARIANTS = ("sarasa", "original")


def build_entries(en_bytes: bytes) -> list[dict[str, object]]:
    """根据英文表 97 行名称生成 en/cn 成对补译条目（顺序与行序一致）。"""
    rc, _rl, _sep = datc64.parse_datc64(en_bytes)
    if rc != EXPECTED_ROWS:
        raise RuntimeError(f"英文 {TABLE_NAME} 行数异常：{rc} != {EXPECTED_ROWS}")
    ed = datc64.DatC64Editor(en_bytes, TABLE_NAME)
    entries: list[dict[str, object]] = []
    missing: list[str] = []
    for r in range(rc):
        ename = ed.get_str(r, NAME_COL).strip()
        if not ename:
            raise RuntimeError(f"第 {r} 行名称为空")
        parts = ename.split(" ")
        if len(parts) < 3 or parts[0] not in TIER_CN or parts[-1] != "Affinity":
            missing.append(ename)
            continue
        concept = " ".join(parts[1:-1])
        if concept not in CONCEPT_CN:
            missing.append(ename)
            continue
        cn = f"{TIER_CN[parts[0]]}{CONCEPT_CN[concept]}亲和"
        entries.append({"en": ename, "cn": cn, "ref_col": NAME_COL})
    if missing:
        raise RuntimeError(f"以下亲和名称尚未纳入术语表：{missing}")
    if len({e["cn"] for e in entries}) != len(entries):
        raise RuntimeError("生成的简体中文名称存在重复")
    return entries


def ensure_missing_translations(
    entries: list[dict[str, object]], *, check_only: bool
) -> tuple[list[dict[str, object]], bool]:
    doc = json.loads(MISSING_TRANSLATIONS_PATH.read_text(encoding="utf-8"))
    tables = doc.setdefault("tables", {})
    rule = tables.get(TABLE_NAME)
    changed = False
    if rule is None:
        rule = {"ref_id_col": None, "ref_val_cols": [NAME_COL], "entries": entries}
        tables[TABLE_NAME] = rule
        changed = True
    elif not check_only:
        # 幂等刷新：保留其他表不受影响，仅对齐大小写/内容到最新术语表
        if rule.get("entries") != entries or rule.get("ref_val_cols") != [NAME_COL]:
            rule["entries"] = entries
            rule["ref_val_cols"] = [NAME_COL]
            rule["ref_id_col"] = None
            changed = True
    if changed and not check_only:
        config.atomic_write_json(MISSING_TRANSLATIONS_PATH, doc)
    return doc["tables"][TABLE_NAME]["entries"], changed


def ensure_baseline_schema(tc_bytes: bytes, *, check_only: bool) -> bool:
    rc, rl, _sep = datc64.parse_datc64(tc_bytes)
    baseline = json.loads(BASELINE_SCHEMA_PATH.read_text(encoding="utf-8"))
    tables = baseline.setdefault("tables", {})
    want = {"row_count": rc, "row_size": rl, "id_col": None, "text_cols": [NAME_COL]}
    if tables.get(TABLE_NAME) == want:
        return False
    if not check_only:
        # 保持表顺序稳定：将 affinities.datc64 追加在末尾
        tables[TABLE_NAME] = want
        config.atomic_write_json(BASELINE_SCHEMA_PATH, baseline)
    return True


def verify_patched_bytes(tc_bytes: bytes, entries: list[dict[str, object]]) -> dict[str, object]:
    rc, rl, _sep = datc64.parse_datc64(tc_bytes)
    if rc != EXPECTED_ROWS or rl != 184:
        raise RuntimeError(f"补译后 {TABLE_NAME} 结构变化：rc={rc} rl={rl}")
    ed = datc64.DatC64Editor(tc_bytes, TABLE_NAME)
    cn_by_en = {str(e["en"]): str(e["cn"]) for e in entries}
    translated = 0
    untranslated: list[str] = []
    for r in range(rc):
        val = ed.get_str(r, NAME_COL)
        if val in cn_by_en.values():
            translated += 1
        elif not datc64.has_cjk(val):
            untranslated.append(val)
    if translated != EXPECTED_ROWS or untranslated:
        raise RuntimeError(
            f"补译校验失败：translated={translated}/{EXPECTED_ROWS} untranslated={untranslated[:5]}"
        )
    return {"row_count": rc, "row_size": rl, "translated": translated}


TINY_FILE = "Tiny.V0.1.bundle.bin"
TINY_BUNDLE_NAME = "Tiny.V0.1"


def _parse_index_raw(idx_raw: bytes) -> tuple[int, list[dict[str, object]], int, int]:
    """解析解压后的索引：返回 (bundle_count, bundle 元数据列表, file_count, 记录区起始偏移)。"""
    pos = 0
    bc, = struct.unpack_from("<I", idx_raw, pos); pos += 4
    bundles_meta: list[dict[str, object]] = []
    for i in range(bc):
        name_len_off = pos
        nlen, = struct.unpack_from("<I", idx_raw, pos); pos += 4
        name = idx_raw[pos : pos + nlen].decode("utf-8"); pos += nlen
        size_off = pos
        usz, = struct.unpack_from("<I", idx_raw, pos); pos += 4
        bundles_meta.append({"index": i, "name": name, "name_off": name_len_off, "size_off": size_off, "usz": usz})
    fc, = struct.unpack_from("<I", idx_raw, pos); pos += 4
    return bc, bundles_meta, fc, pos


def _find_record_offset(idx_raw: bytes, rec_start: int, file_count: int, path_hash: int) -> int:
    for i in range(file_count):
        off = rec_start + i * 20
        h, = struct.unpack_from("<Q", idx_raw, off)
        if h == path_hash:
            return off
    return -1


def _entry_in_tiny(idx_raw: bytes, tiny_raw: bytes, path_hash: int, expected: bytes) -> tuple[bool, dict[str, int]]:
    """检查 affinity 条目是否已指向 Tiny.V0.1 且字节等于 expected。"""
    _bc, bundles_meta, fc, rec_start = _parse_index_raw(idx_raw)
    tiny_idx = next(b["index"] for b in bundles_meta if b["name"] == TINY_BUNDLE_NAME)
    rec_off = _find_record_offset(idx_raw, rec_start, fc, path_hash)
    if rec_off < 0:
        return False, {"tiny_idx": tiny_idx}
    _h, bi, off, sz = struct.unpack_from("<QIII", idx_raw, rec_off)
    ok = bi == tiny_idx and sz == len(expected) and 0 <= off and off + sz <= len(tiny_raw) and tiny_raw[off : off + sz] == expected
    return ok, {"tiny_idx": tiny_idx, "rec_off": rec_off, "bundle_idx": bi, "offset": off, "size": sz}


def _patch_one_patch_base(variant: str, patched_tc: bytes, entries: list[dict[str, object]]) -> dict[str, object]:
    patch_dir = config.get_patch_1_0_0c_dir(variant)
    meta_path = patch_dir / "patch_meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    idx_path = patch_dir / "_.index.bin"
    tiny_path = patch_dir / TINY_FILE

    idx_bytes = idx_path.read_bytes()
    tiny_bytes = tiny_path.read_bytes()
    idx_raw = config.decompress_oodle_bundle(idx_bytes)
    tiny_raw = config.decompress_oodle_bundle(tiny_bytes)

    path_hash = bundles.murmur64a(TC_PATH.lower().encode("utf-8"))
    already, info = _entry_in_tiny(idx_raw, tiny_raw, path_hash, patched_tc)
    action = "already-applied"
    if not already:
        # 与既有 128 条一致：写进 Tiny.V0.1 末尾，并把索引记录改指向 Tiny.V0.1
        idx_mut = bytearray(idx_raw)
        tiny_idx = int(info["tiny_idx"])
        rec_off = int(info["rec_off"])
        new_off = len(tiny_raw)
        struct.pack_into("<QIII", idx_mut, rec_off, path_hash, tiny_idx, new_off, len(patched_tc))
        struct.pack_into("<I", idx_mut, bundles_meta_size_off(idx_raw, tiny_idx), len(tiny_raw) + len(patched_tc))
        new_idx_raw = bytes(idx_mut)
        new_tiny_raw = tiny_raw + patched_tc

        # 用 Python Oodle 重压缩（同模板参数，产出与旧法逐字节一致的 bundle；不产生 LibGGPK3 外置卷）
        idx_bytes_new = bundles.rebuild_bundle_bytes(new_idx_raw, idx_bytes)
        tiny_bytes_new = bundles.rebuild_bundle_bytes(new_tiny_raw, tiny_bytes)
        if config.decompress_oodle_bundle(idx_bytes_new) != new_idx_raw:
            raise RuntimeError(f"[{variant}] 重建 _.index.bin 冷解压回读不一致")
        if config.decompress_oodle_bundle(tiny_bytes_new) != new_tiny_raw:
            raise RuntimeError(f"[{variant}] 重建 {TINY_FILE} 冷解压回读不一致")
        action = "appended-to-tiny"

        # 先在临时目录落盘并做完整冷读回（全部 verify_entries + 新条目）通过后再原子覆盖底板
        expected_entries = dict(meta.get("verify_entries", {}))
        expected_entries[TC_PATH] = {"size": len(patched_tc), "sha256": bundles.sha256_bytes(patched_tc)}
        with tempfile.TemporaryDirectory(prefix=f"poe2_aff_verify_{variant}_") as tmp:
            tmp_dir = Path(tmp)
            (tmp_dir / "_.index.bin").write_bytes(idx_bytes_new)
            (tmp_dir / TINY_FILE).write_bytes(tiny_bytes_new)
            verified = bundles.cold_verify_tiny_entries(tmp_dir, expected_entries)
        _atomic_replace_bytes(idx_path, idx_bytes_new)
        _atomic_replace_bytes(tiny_path, tiny_bytes_new)
    else:
        verified = bundles.cold_verify_tiny_entries(patch_dir, dict(meta.get("verify_entries", {})))

    meta["files"] = {
        "_.index.bin": {"size": idx_path.stat().st_size, "sha256": bundles.sha256_file(idx_path)},
        TINY_FILE: {"size": tiny_path.stat().st_size, "sha256": bundles.sha256_file(tiny_path)},
    }
    verify_entries = meta.setdefault("verify_entries", {})
    verify_entries[TC_PATH] = {"size": len(patched_tc), "sha256": bundles.sha256_bytes(patched_tc)}
    config.atomic_write_json(meta_path, meta)
    return {
        "variant": variant,
        "action": action,
        "patch_dir": str(patch_dir),
        "index_size": meta["files"]["_.index.bin"]["size"],
        "tiny_size": meta["files"][TINY_FILE]["size"],
        "affinities_sha256": bundles.sha256_bytes(patched_tc),
        "verified_entries": len(verified),
    }


def _atomic_replace_bytes(path: Path, data: bytes) -> None:
    """把 data 原子写到 path（先写同目录临时文件再 os.replace）。"""
    import os

    fd, tmp_name = tempfile.mkstemp(prefix=".poe2_aff_", suffix=".tmp", dir=str(path.parent))
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        tmp_path.write_bytes(data)
        os.replace(tmp_path, path)
    finally:
        tmp_path.unlink(missing_ok=True)


def bundles_meta_size_off(idx_raw: bytes, bundle_index: int) -> int:
    """返回 bundle 列表中指定序号 bundle 的 uncompressed_size 字段偏移。"""
    _bc, bundles_meta, _fc, _rec = _parse_index_raw(idx_raw)
    return int(bundles_meta[bundle_index]["size_off"])


def _check_variant(variant: str, patched_tc: bytes, entries: list[dict[str, object]]) -> None:
    patch_dir = config.get_patch_1_0_0c_dir(variant)
    meta = json.loads((patch_dir / "patch_meta.json").read_text(encoding="utf-8"))
    idx_path = patch_dir / "_.index.bin"
    tiny_path = patch_dir / TINY_FILE
    idx_raw = config.decompress_oodle_bundle(idx_path.read_bytes())
    tiny_raw = config.decompress_oodle_bundle(tiny_path.read_bytes())
    path_hash = bundles.murmur64a(TC_PATH.lower().encode("utf-8"))
    ok, info = _entry_in_tiny(idx_raw, tiny_raw, path_hash, patched_tc)
    if not ok:
        raise RuntimeError(f"[{variant}] 底板中 {TABLE_NAME} 未指向 Tiny.V0.1 或字节不等于补译版本: {info}")
    expected_entries = dict(meta.get("verify_entries", {}))
    expected_entries[TC_PATH] = {"size": len(patched_tc), "sha256": bundles.sha256_bytes(patched_tc)}
    bundles.cold_verify_tiny_entries(patch_dir, expected_entries)
    if meta.get("files", {}).get("_.index.bin", {}).get("sha256") != bundles.sha256_file(idx_path):
        raise RuntimeError(f"[{variant}] patch_meta.json 的 _.index.bin SHA256 与磁盘不一致")
    if meta.get("files", {}).get(TINY_FILE, {}).get("sha256") != bundles.sha256_file(tiny_path):
        raise RuntimeError(f"[{variant}] patch_meta.json 的 {TINY_FILE} SHA256 与磁盘不一致")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="只读校验，不写任何文件")
    parser.add_argument("--game-dir", type=Path, default=None, help="POE2 游戏目录（默认按配置自动识别）")
    args = parser.parse_args(argv)

    game_dir = args.game_dir or config.resolve_or_detect_game_dir(config_path=config.CONFIG_PATH, persist=False)
    if not game_dir:
        raise SystemExit("未找到 POE2 游戏目录，请用 --game-dir 指定")
    game_index = Path(game_dir) / "Bundles2" / "_.index.bin"
    if not game_index.is_file():
        raise SystemExit(f"找不到游戏索引：{game_index}")

    # 1. 读英文表（锚点）与当前繁体中文表（原版未译时与英文逐字节一致）
    game_ext = bundles.extract_files_batch(game_index, [EN_PATH, TC_PATH], allow_missing=True)
    en_bytes = game_ext.get(EN_PATH)
    tc_orig = game_ext.get(TC_PATH)
    if en_bytes is None or tc_orig is None:
        raise SystemExit("游戏索引中缺少 affinities.datc64（英文或繁中）")

    entries = build_entries(en_bytes)
    entries, mt_changed = ensure_missing_translations(entries, check_only=args.check)

    # 2. 应用补译
    rule = {
        "ref_id_col": None,
        "ref_val_cols": [NAME_COL],
        "entries": entries,
    }
    patched_tc, rep = datc64.apply_missing_translations(TABLE_NAME, tc_orig, en_bytes, rule)
    if args.check:
        # check 模式：允许原始表尚未写入补丁底板（此时 translated 可能为 0），仅要求规则/基线一致
        if rep.get("translated", 0) not in (0, EXPECTED_ROWS):
            raise RuntimeError(f"补译条目数异常：{rep}")
    else:
        if rep.get("translated") != EXPECTED_ROWS:
            raise RuntimeError(f"补译失败：{rep}")
    verify = verify_patched_bytes(patched_tc, entries) if rep.get("translated") == EXPECTED_ROWS else {
        "row_count": EXPECTED_ROWS, "row_size": 184, "translated": 0, "note": "check-only: game 原版尚未补译"
    }
    schema_changed = ensure_baseline_schema(
        patched_tc if rep.get("translated") == EXPECTED_ROWS else tc_orig,
        check_only=args.check,
    )

    results = []
    if args.check:
        # 用已写入底板的表做真实校验
        for variant in PATCH_VARIANTS:
            patch_dir = config.get_patch_1_0_0c_dir(variant)
            got = bundles.extract_files_batch(patch_dir / "_.index.bin", [TC_PATH], allow_missing=False).get(TC_PATH)
            # 表内容校验（命名集合）
            ed = datc64.DatC64Editor(got, TABLE_NAME)
            vals = {ed.get_str(r, NAME_COL) for r in range(ed.rc)}
            want = {str(e["cn"]) for e in entries}
            if vals != want:
                raise RuntimeError(f"[{variant}] 底板 affinities 译名与 missing_translations 不一致：缺 {len(want - vals)} 多 {len(vals - want)}")
            _check_variant(variant, got, entries)
            results.append({"variant": variant, "checked": True})
    else:
        for variant in PATCH_VARIANTS:
            results.append(_patch_one_patch_base(variant, patched_tc, entries))
            _check_variant(variant, patched_tc, entries)

    print(json.dumps({
        "status": "ok",
        "check": bool(args.check),
        "missing_translations_changed": mt_changed,
        "baseline_schema_changed": schema_changed,
        "entries": len(entries),
        "apply_report": rep,
        "verify": verify,
        "patch_bases": results,
    }, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
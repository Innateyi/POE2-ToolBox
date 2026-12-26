"""从 1.0.1 官版还原包、原作者双切简体包及干净客户端重建两个字体版本。"""
import argparse
import json
from pathlib import Path
import struct
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from core import bundles, config, csd, datc64, fonts, price_engine as price, safety
from scripts import merge_1221_terms as sentinel, rebuild_sarasa_font_slots as slots
from scripts.sync_tencent_official_terms import _apply_table_rule

INDEX = "_.index.bin"
TINY = slots.TINY_FILE
TC = "data/balance/traditional chinese/"
LANG = "data/balance/languages.dat"
EXTRA_VANILLA_TABLES = (
    TC + "conquerorstroopveterancy.datc64",
    TC + "endgamequickactionbuttons.datc64",
    TC + "playertradewhisperformats.datc64",
)
SOURCE = {
    "vanilla": {
        INDEX: "54e351e41af084d7a425dd2566285ece5ff8f0ceed04c5207e1c4e489e69e59f",
        TINY: "ce16cdd2c8baca636db403ea4d1c61e5c06fc02431293215fbe6dd971b29007b",
    },
    "author": {
        INDEX: "1ca09de43eed03fce079962831924545a9ce89a6dc17773e8db2ffe1a8ccd8c8",
        TINY: "50d261c8221c9a4f3f5b31a3115a0f61a55c9f61695c4a18cfe4d7318fbed378",
    },
}


def rules(name):
    return json.loads((config.ASSETS_RULES_DIR / (name + ".json")).read_bytes())


def spec(data):
    return {"size": len(data), "sha256": bundles.sha256_bytes(data)}


def correct_descriptions(data, corrections):
    """仅对 1.0.1 底板中逐行匹配的旧译修正分支和占位符。"""
    sections = csd.split_csd_sections(csd.decode_csd(data))
    pending = set(corrections)
    for section in sections:
        if section["type"] != "description" or section["key"] not in corrections:
            continue
        key = section["key"]
        rule = corrections[key]
        lines = csd.get_lang_lines(section, "Traditional Chinese") or []
        current = [line.strip() for line in lines if line.strip()]
        if current == rule["before"]:
            csd.set_lang_lines(section, "Traditional Chinese", rule["after"])
        elif current != [line.strip() for line in rule["after"]]:
            raise ValueError(f"词缀原文变化，请重新核对 {key}")
        pending.remove(key)
    if pending:
        raise ValueError(f"未找到待校对的词缀 {pending}")
    return csd.encode_csd(csd.render_csd_sections(sections))


def localized_entries(official, read):
    lang = official[LANG]
    tc, sc = (label.encode("utf-16-le") for label in ("繁體中文", "简体中文"))
    if len(lang) != 806 or lang.count(tc) != 1 or lang.count(sc) != 1:
        raise ValueError("官方语言槽发生变化")
    lang = bytearray(lang)
    i, j = lang.index(tc), lang.index(sc)
    lang[i:i+8], lang[j:j+8] = sc, tc
    entries = {LANG: bytes(lang)}
    terms = rules("tencent_official_terms")
    extra = json.loads(Path(__file__).with_name("terms_1_0_1.json").read_bytes())
    missing = rules("missing_translations")["tables"]
    tables = set(missing) | {k + ".datc64" for k in extra}
    tables.update(Path(k).name for k in terms["tables"] | terms["trad2simp"]["columns"])
    for name in sorted(tables):
        path = TC + name
        if path == price.BUNDLE_AFFINITIES_TC:
            raw = official[price.BUNDLE_AFFINITIES_EN]
            data, report = datc64.apply_missing_translations(name, raw, raw, missing[name])
            if report["translated"] != 97:
                raise ValueError(report)
            entries[path] = data
            continue
        data = read(path)
        if name == "mappins.datc64":
            data, report = datc64.apply_mappins_rewards(data, official["data/balance/" + name], rules("mappins_rewards"))
            if report["already_tagged"] + report["tagged_added"] != 70:
                raise ValueError(report)
        if name == "sanctumroomtypes.datc64":
            data, report = datc64.fix_sanctum_room_types(data, official["data/balance/" + name])
            if datc64.inspect_sanctum_room_types(data)["needs_fix"]:
                raise ValueError(report)
        data, _, errors = _apply_table_rule(path, data, terms["tables"].get(path, {}), terms["trad2simp"])
        if errors:
            raise ValueError((name, errors[:3]))
        if Path(name).stem in extra:
            rule = {"col_replacements": extra[Path(name).stem]}
            data, _, _ = _apply_table_rule(path, data, rule, None)
        if name in missing:
            data, _ = datc64.apply_missing_translations(name, data, None, missing[name])
        if name == "clientstrings.datc64":
            data = datc64.enlarge_map_prompts(data)
        if data != read(path):
            entries[path] = data

    paths = rules("csd_missing_blocks")["files"]
    paths.setdefault(sentinel.TARGET_PATH, {})
    corrections = json.loads(Path(__file__).with_name("csd_corrections_1_0_1.json").read_bytes())
    for path in corrections:
        paths.setdefault(path, {})
    for skill in ("create_shadow_illusion", "create_void_illusion", "nightmare", "triggered_volatile_shades_explosion"):
        paths.setdefault(f"data/statdescriptions/specific_skill_stat_descriptions/{skill}.csd", {})
    for path, mapping in sorted(paths.items()):
        raw = read(path)
        data, _ = csd.patch_csd_missing_blocks(raw, mapping)
        data = data.replace("[shade|幽影]".encode("utf-16-le"), "[Shade|幽影]".encode("utf-16-le"))
        if path == sentinel.TARGET_PATH:
            data = sentinel.merge_csd_bytes(data)[0]
        if path in corrections:
            data = correct_descriptions(data, corrections[path])
        if data != raw:
            entries[path] = data
    return entries


def build(vanilla, author, game):
    for source, folder in (("vanilla", vanilla), ("author", author), ("vanilla", game)):
        for file, digest in SOURCE[source].items():
            if bundles.sha256_file(folder / file) != digest:
                raise ValueError(f"1.0.1 源文件不匹配 {folder / file}")
    official = bundles.extract_files_batch(game / INDEX, [
        LANG, price.BUNDLE_EN_BASEITEMS, price.BUNDLE_AFFINITIES_EN,
        "data/balance/mappins.datc64", "data/balance/sanctumroomtypes.datc64",
        *EXTRA_VANILLA_TABLES,
    ])
    schema = rules("baseline_schema")
    index_file = (vanilla / INDEX).read_bytes()
    tiny_file = (vanilla / TINY).read_bytes()
    index = bytearray(config.decompress_oodle_bundle(index_file))
    ref = config.decompress_oodle_bundle((author / INDEX).read_bytes())
    payload = bytearray(config.decompress_oodle_bundle(tiny_file))
    src = config.decompress_oodle_bundle((author / TINY).read_bytes())
    parts, count, start = slots._parse_index_raw(index)
    other, total, offset = slots._parse_index_raw(ref)
    if (parts, count, start) != (other, total, offset) or not src.startswith(payload):
        raise ValueError("作者包与官版索引或 Tiny 不一致")
    if count != schema["index_file_count"] or len(parts) != schema["index_bundle_count"]:
        raise ValueError("索引计数异常")
    tiny = next(p for p in parts if p["name"] == slots.TINY_BUNDLE_NAME)
    records = {}
    affinity = bundles.murmur64a(price.BUNDLE_AFFINITIES_TC.encode())
    extra_vanilla = {bundles.murmur64a(p.encode()): p for p in EXTRA_VANILLA_TABLES}
    # 仅迁移作者包重定向到 Tiny 的记录及额外官版补译表，保留官版目录树、其余卷和原始文件记录。
    for i in range(start, start + count * 20, 20):
        h_idx = struct.unpack_from("<Q", index, i)[0]
        if index[i:i+20] == ref[i:i+20] and h_idx != affinity and h_idx not in extra_vanilla:
            continue
        h, volume, pos, size = struct.unpack_from("<QIII", ref, i)
        if h_idx != h:
            raise ValueError("记录顺序不一致")
        if h != affinity and h not in extra_vanilla and (volume != tiny["index"] or pos < len(payload) or pos + size > len(src)):
            raise ValueError(f"意外的外部卷或偏移 {h:x}")
        records[h] = (i, pos, size)
    if len(records) != 1844 + len(extra_vanilla):
        raise ValueError("重定向条目数异常")

    def read(path):
        if path in EXTRA_VANILLA_TABLES:
            return official[path]
        _, pos, size = records[bundles.murmur64a(path.encode())]
        return src[pos:pos+size]

    entries = localized_entries(official, read)
    overrides = {bundles.murmur64a(safety.assert_path_whitelisted(p).encode()): data for p, data in entries.items()}
    if not overrides.keys() <= records.keys() or affinity not in overrides or not extra_vanilla.keys() <= overrides.keys():
        raise ValueError("补丁条目缺失")
    for h, (i, pos, size) in records.items():
        data = overrides[h] if h in overrides else src[pos:pos+size]
        struct.pack_into("<III", index, i+8, tiny["index"], len(payload), len(data))
        payload.extend(data)
    struct.pack_into("<I", index, tiny["size_off"], len(payload))
    checks = [fonts.BUNDLE_UI_TC, fonts.BUNDLE_UI_CONSOLE, LANG, sentinel.TARGET_PATH,
              "data/statdescriptions/stat_descriptions.csd",
              "data/statdescriptions/specific_skill_stat_descriptions/eviscerate.csd"]
    checks += [TC + name + ".datc64" for name in (
        "mappins sanctumroomtypes baseitemtypes endgamemaps acts cosmeticspaneltab memorylinetype races "
        "ritualrunetypes characterpaneltabs gemeffects worldareas words affinities betrayaltraitorrewards "
        "leagueinfo essencemods passiveskills clientstrings flavourtext mtxtypes npctalkdialoguetextaudio "
        "npctextaudio mods keywordpopups").split()]
    checks = sorted(set(checks) | entries.keys())

    def result(path):
        return entries[path] if path in entries else read(path)

    for name, table in schema["tables"].items():
        if datc64.parse_datc64(result(TC + name))[:2] != (table["row_count"], table["row_size"]):
            raise ValueError(name)
    if price.inspect_baseitems_price_state(result(price.BUNDLE_TC_BASEITEMS))["patched_count"] or \
            price.inspect_words_price_state(result(price.BUNDLE_TC_WORDS))["patched_count"]:
        raise ValueError("底板残留物价")
    signature = price.price_patch_mod.build_structure_signature(result(price.BUNDLE_TC_BASEITEMS))
    if signature["metadata_paths_sha256"] != schema["baseitemtypes_signature"]["metadata_paths_sha256"]:
        raise ValueError("物品路径发生变化")
    meta = {k: v for k, v in schema.items() if k not in ("schema_version", "tables")}
    meta.update(patch_id="1.0.1_1.0.1.2.2_ultimate_safe_original", font_variant="original",
                steam_appid=config.STEAM_POE2_APPID, source_localization_version="1.0.1(1.0.1.2.2)",
                baseitemtypes_signature=signature, verify_entries={k: spec(result(k)) for k in checks})
    outputs = {INDEX: bundles.rebuild_bundle_bytes(bytes(index), index_file),
               TINY: bundles.rebuild_bundle_bytes(bytes(payload), tiny_file)}
    meta["files"] = {name: spec(data) for name, data in outputs.items()}
    with tempfile.TemporaryDirectory() as tmp:
        for name, data in outputs.items():
            (Path(tmp) / name).write_bytes(data)
        bundles.cold_verify_tiny_entries(Path(tmp), meta["verify_entries"])
    folder = config.PATCH_ORIGINAL_DIR
    folder.mkdir(parents=True, exist_ok=True)
    for name, data in outputs.items():
        slots._atomic_replace_bytes(folder / name, data)
    config.atomic_write_json(folder / "patch_meta.json", meta)
    items = price.price_patch_mod.scan_base_item_names(official[price.BUNDLE_EN_BASEITEMS])
    mapping = {i.metadata_path: i.name for i in items}
    if len(mapping) != 5533:
        raise ValueError("物品映射不完整")
    config.atomic_write_text(config.ASSETS_PRICE_DIR / "item_metadata_map.json",
        json.dumps(dict(schema_version=1, game_version=meta["game_version"], en_by_metadata=mapping),
                   ensure_ascii=False, separators=(",", ":")) + "\n")
    print(slots.rebuild())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("vanilla", "author", "game"):
        parser.add_argument(arg, type=Path, help="对应的 Bundles2 目录")
    args = parser.parse_args()
    build(args.vanilla, args.author, args.game)

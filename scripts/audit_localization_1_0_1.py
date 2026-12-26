"""只读核查 1.0.1 中文槽。从底板索引枚举所有描述与本地化表，原版卷从游戏目录读取。"""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from core import config, csd, datc64, dict_exporter

TC = "data/balance/traditional chinese/"
COLUMNS = Path(__file__).with_name("localization_columns_1_0_1.json")
SPECIAL = re.compile(r"^(?:\(DNT\)|\[DNT|\[UNUSED|\[DO NOT TRANSLATE\]|WIP\b|Art/)", re.I)
MARKUP = re.compile(r"<<[^>]+>>|<[^<>]*>|\{[0-9:+.a-z-]*\}|\[[^][|\r\n]+\||\\[nrt]")
WORD = re.compile("[a-zA-Z]{2,}")


def classify(text):
    if not text or SPECIAL.match(text.strip()):
        return None
    visible = MARKUP.sub(" ", text)
    if not WORD.search(visible):
        return None
    return "mixed" if config.has_cjk(visible) else "english"


def scan(folder, game_bundles):
    spec = json.loads(COLUMNS.read_bytes())
    bundles, records, paths = dict_exporter._decode_index_all_paths(folder / "_.index.bin", prefix="data/")
    groups = defaultdict(list)
    tables = set()
    for h, path in paths.items():
        if path.startswith(TC) and path.endswith(".datc64"):
            tables.add(Path(path).stem)
        elif not path.endswith(".csd"):
            continue
        volume, offset, size = records[h]
        groups[bundles[volume][0]].append((path, offset, size))
    del records, paths
    if tables != spec["columns"].keys():
        raise ValueError(f"语言表清单已变化，请核对 {tables ^ spec['columns'].keys()}")
    result = dict(tables=len(tables), cells=0, files=0, blocks=0, missing=[], english=[], mixed=[])
    for volume, entries in groups.items():
        source = folder if volume == "Tiny.V0.1" else game_bundles
        raw = config.decompress_oodle_bundle((source / (volume + ".bundle.bin")).read_bytes())
        for path, offset, size in entries:
            data = raw[offset:offset+size]
            if len(data) != size:
                raise ValueError(f"读取不完整 {path}")
            if path.endswith(".csd"):
                result["files"] += 1
                for section in csd.split_csd_sections(csd.decode_csd(data)):
                    if section["type"] != "description":
                        continue
                    result["blocks"] += 1
                    lines = csd.get_lang_lines(section, "Traditional Chinese") or []
                    if csd._en_block_needs_translation(section["en_lines"]) and not any(map(config.has_cjk, lines)):
                        result["missing"].append([path, section["key"]])
                    for line in lines:
                        for text in csd._QUOTED_STR_RE.findall(line):
                            kind = classify(text)
                            if kind:
                                result[kind].append([path, section["key"], text])
                continue
            name = Path(path).stem
            table = datc64.DatC64Editor(data, name)
            for column in spec["columns"][name]:
                keep = set(spec["preserved"].get(f"{name}:{column}", []))
                for row in range(table.rc):
                    text = table.get_str(row, column)
                    result["cells"] += 1
                    kind = classify(text)
                    if kind and text not in keep:
                        result[kind].append([name, column, row, text])
    if result["files"] != 850 or result["blocks"] != 21640:
        raise ValueError("1.0.1 描述文件或区块数异常")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundles", type=Path, help="1.0.1 客户端 Bundles2 目录")
    parser.add_argument("--patch", type=Path, default=config.PATCH_DIR)
    parser.add_argument("--report", type=Path, help="输出含中英混排待复核项的 JSON")
    args = parser.parse_args()
    report = scan(args.patch, args.bundles)
    if args.report:
        args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print({key: len(value) if isinstance(value, list) else value for key, value in report.items()})
    for problem in (report["missing"] + report["english"])[:10]:
        print(str(problem)[:180])
    sys.exit(int(bool(report["missing"] or report["english"])))

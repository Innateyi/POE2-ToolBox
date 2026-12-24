"""Refresh map hints in the original-font source, then regenerate the Pearl patch."""
import json
from pathlib import Path
import struct
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from core import bundles, config, datc64, safety
from scripts import rebuild_sarasa_font_slots as slots

ENTRY = "data/balance/traditional chinese/clientstrings.datc64"


def rebuild():
    safety.assert_path_whitelisted(ENTRY)
    folder = config.get_patch_dir("original")
    meta_path = folder / "patch_meta.json"
    meta = json.loads(meta_path.read_text("utf-8"))
    for name, info in meta["files"].items():
        if bundles.sha256_file(folder / name) != info["sha256"]:
            raise RuntimeError(f"源文件不匹配 {name}")
    index, tiny = folder / "_.index.bin", folder / slots.TINY_FILE
    original = bundles.extract_file_bytes(index, ENTRY)
    updated = datc64.enlarge_map_prompts(original)
    if updated != original:
        old_index, old_tiny = index.read_bytes(), tiny.read_bytes()
        raw = bytearray(config.decompress_oodle_bundle(old_index))
        payload = config.decompress_oodle_bundle(old_tiny)
        parts, count, start = slots._parse_index_raw(raw)
        part = next(p for p in parts if p["name"] == slots.TINY_BUNDLE_NAME)
        h = bundles.murmur64a(ENTRY.encode())
        pos = slots._find_record(raw, start, count, h)
        if pos < 0 or bundles.sha256_bytes(original) != meta["verify_entries"][ENTRY]["sha256"]:
            raise RuntimeError("源表缺失或校验错误")
        struct.pack_into("<QIII", raw, pos, h, part["index"], len(payload), len(updated))
        struct.pack_into("<I", raw, part["size_off"], len(payload) + len(updated))
        files = {index.name: bundles.rebuild_bundle_bytes(bytes(raw), old_index),
                 tiny.name: bundles.rebuild_bundle_bytes(payload + updated, old_tiny)}
        meta["verify_entries"][ENTRY] = {"size":len(updated), "sha256":bundles.sha256_bytes(updated)}
        with tempfile.TemporaryDirectory() as dirname:
            stage = Path(dirname)
            for name, blob in files.items():
                (stage / name).write_bytes(blob)
                meta["files"][name] = {"size":len(blob), "sha256":bundles.sha256_bytes(blob)}
            bundles.cold_verify_tiny_entries(stage, meta["verify_entries"])
        slots._atomic_replace_bytes(index, files[index.name])
        slots._atomic_replace_bytes(tiny, files[tiny.name])
        config.atomic_write_json(meta_path, meta)
    return slots.rebuild()


if __name__ == "__main__":
    print(rebuild())

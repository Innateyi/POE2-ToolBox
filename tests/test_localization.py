"""对两种字体底板实际引用的中文槽做回归检查。"""
import json
from pathlib import Path
import re
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from core import bundles, config, csd, datc64
from scripts.audit_localization_1_0_1 import TC, classify
from scripts.build_patch_1_0_1 import correct_descriptions

ATLAS = "data/statdescriptions/atlas_stat_descriptions.csd"
VARIANT = "data/statdescriptions/atlas_variant_stat_descriptions.csd"


def rows(raw, column):
    table = datc64.DatC64Editor(raw)
    return {table.get_str(i, column) for i in range(table.rc)}


class Localization(unittest.TestCase):
    def test_visible_text(self):
        self.assertIsNone(classify("有 {0}% 的几率添加 2 条[Abyssalify|渎灵词缀]"))
        self.assertIsNone(classify("<<keybind:generic_league_key>>"))
        self.assertIsNone(classify("(DNT) Chaos Volatile"))
        self.assertEqual(classify("Add a [Abyssalify|Desecrated Modifier]"), "english")
        self.assertEqual(classify("[Rarity|Rare]装备"), "mixed")

    def test_patch(self):
        rules = json.loads((config.ASSETS_RULES_DIR / "csd_missing_blocks.json").read_bytes())["files"]
        fixes = json.loads((ROOT / "scripts/csd_corrections_1_0_1.json").read_bytes())
        names = [
            TC + n + ".datc64"
            for n in (
                "passiveskills",
                "clientstrings",
                "keywordpopups",
                "conquerorstroopveterancy",
                "endgamequickactionbuttons",
                "playertradewhisperformats",
                "npctalkdialoguetextaudio",
            )
        ]
        for variant in ("original", "sarasa"):
            with self.subTest(variant=variant):
                folder = config.get_patch_dir(variant)
                files = bundles.extract_files_batch(folder / "_.index.bin", sorted(set(names) | rules.keys() | fixes.keys()))
                self.assertTrue({"邪恶武装：渎灵", "邪恶武装：双重渎灵", "邪恶武装：插槽"} <= rows(files[names[0]], 50))
                cs8 = rows(files[names[1]], 8)
                self.assertIn("按 {0} 开始放置炸药", rows(files[names[1]], 16))
                self.assertIn("精魂", rows(files[names[2]], 8))
                self.assertTrue({"生命和伤害总增 50%", "生命和伤害总增 100%"} <= rows(files[names[3]], 16))
                self.assertTrue({"发射武器", "摧毁城堡"} <= rows(files[names[4]], 82))
                whispers = rows(files[names[5]], 8)
                self.assertIn("你好，我想购买 {{ITEM}} 在 {{LEAGUE}}", whispers)
                self.assertFalse(any(ch in s for s in whispers for ch in "購買標價倉庫頁"))
                self.assertFalse(any("[Armour|护盾]" in s or "<b-{CTRL + F}" in s or "流亡之路" in s for s in cs8))
                self.assertTrue(any("核心天赋比一般的天赋点大，比基石天赋点小" in s for s in cs8))
                self.assertTrue(any("GeForce RTX 显卡" in s for s in cs8))
                self.assertFalse(any("<continues>" in s for s in rows(files[names[6]], 24)))
                for path in rules:
                    self.assertEqual(csd.audit_csd_missing_tc(files[path])["missing_tc_count"], 0, path)
                for path, mapping in fixes.items():
                    self.assertEqual(correct_descriptions(files[path], mapping), files[path], path)
                expected = {
                    (ATLAS, "1 dummy_display_abyss_tier_5_rare_selector"):
                        "升级[ContainsAbyss|深渊]怪物掉落的 5 阶[Rarity|稀有][Equipment|装备]",
                    (VARIANT, "1 map_abyss_monsters_drop_desecrated_tier_5_rares"): "添加 1 条[Abyssalify|渎灵词缀]",
                    (VARIANT, "1 map_abyss_monsters_drop_desecrated_tier_5_rares_chance_%"):
                        "有 {0}% 的几率添加 2 条[Abyssalify|渎灵词缀]",
                    (VARIANT, "1 map_abyss_monsters_dropped_tier_5_rares_have_maximum_sockets"):
                        "必定拥有最大数量的插槽",
                }
                for path in (ATLAS, VARIANT):
                    for section in csd.split_csd_sections(csd.decode_csd(files[path])):
                        key = (path, section.get("key"))
                        if key in expected:
                            lines = csd.get_lang_lines(section, "Traditional Chinese")
                            self.assertEqual(re.findall(r'"([^"]*)"', "\n".join(lines)), [expected.pop(key)])
                self.assertFalse(expected)


if __name__ == "__main__":
    unittest.main()

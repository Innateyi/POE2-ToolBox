"""Check the real endgame map prompts shipped in the portable patch."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from core import bundles, config, datc64

ENTRY = "data/balance/traditional chinese/clientstrings.datc64"


class MapLabels(unittest.TestCase):
    def test_reveal_prompts(self):
        for variant in ("sarasa", "original"):
            index = config.get_patch_dir(variant) / "_.index.bin"
            raw = bundles.extract_file_bytes(index, ENTRY)
            table = datc64.DatC64Editor(raw)
            labels = {table.get_str(i, 0): table.get_str(i, 8) for i in range(table.rc)}
            hints = {k:v for k,v in labels.items() if k.startswith(("EndgameOceanReveal", "EndgameForestReveal", "EndgameBreachCityReveal", "EndgameRevealTooFar"))}
            self.assertEqual(hints["EndgameOceanRevealNeedQuestLogbook1"], "<size:34>{需要沃拉娜的日志}")
            self.assertEqual(len(hints), 14)
            for key, value in hints.items():
                self.assertRegex(value, r"^<size:34>\{[^{}]+\}$", key)
            self.assertNotIn("揭示次内容", hints["EndgameOceanRevealNeedToKillOlroth"])
            self.assertEqual(raw, datc64.enlarge_map_prompts(raw))


if __name__ == "__main__":
    unittest.main()

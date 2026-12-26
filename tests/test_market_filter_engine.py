"""POE2 每日动态物价过滤器全链路单元测试（全沙箱隔离，不触碰真实目录）。"""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from core import (
    config,
    market_filter_builder as mfb,
    market_filter_data as mfd,
    market_filter_engine as mfe,
    market_filter_validator as mfv,
    ns_filter_engine,
)


class MarketFilterEngineTest(unittest.TestCase):
    def setUp(self):
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.root = Path(td.name)
        self.filter_dir = self.root / "poe2_docs"
        self.cache_root = self.root / "cache"
        self.reports_dir = self.root / "reports"
        self.config_path = self.root / "config.json"

    def test_assets_and_filenames_complete(self):
        st = mfe.inspect_assets()
        self.assertTrue(st["ok"], st)
        self.assertEqual(st["sfx_count"], 65)
        self.assertEqual(
            mfe.get_managed_filter_filenames(),
            [
                "POE2_1_剧情开荒.filter",
                "POE2_2_异界拓荒.filter",
                "POE2_3_异界进阶.filter",
                "POE2_4_高效速刷.filter",
                "POE2_5_终局打宝.filter",
            ],
        )
        bundled = config.ASSETS_FILTER_DIR / mfd.BUNDLED_MARKET_SNAPSHOT_FILENAME
        self.assertTrue(bundled.is_file(), "缺少内置离线行情快照 market_filter_snapshot.json")

    def test_divine_ratio_and_chaos_floor_inflation_scaling(self):
        cfg = mfd.load_market_filter_config()
        # 赛季初期：1D = 8C (80E), 1C = 10E -> Chaos 下限保护生效（S+ 至少 45C=450E，而非 240E）
        early = mfd.compute_tier_cutoffs_exalted(80.0, 10.0, cfg)
        self.assertAlmostEqual(early["S+"], 450.0)
        self.assertAlmostEqual(early["S"], 150.0)
        self.assertAlmostEqual(early["A"], 40.0)

        # 赛季中后期：1D = 40C (600E), 1C = 15E -> 神圣比例主导（S+ = 3D = 1800E, S = 1D = 600E）
        late = mfd.compute_tier_cutoffs_exalted(600.0, 15.0, cfg)
        self.assertAlmostEqual(late["S+"], 1800.0)
        self.assertAlmostEqual(late["S"], 600.0)
        self.assertAlmostEqual(late["A"], 150.0)

    def test_poe2way_parser_and_anti_meme_guardrails(self):
        cfg = mfd.load_market_filter_config()
        valid_en, _ = mfd.load_valid_basetypes()

        # 构造模拟 Next.js RSC 载荷：包含 55 条底材，内含 <75 刷单占位、低挂单虚高、物等倒挂、正常高价
        rows = [
            {
                "baseKey": "Charred Shortsword",
                "cls": "one-hand-swords",
                "totalListings": 500,
                "bands": {
                    "<75": {"priceListings": 20, "p25Ex": 9500.0, "medianEx": 9600.0,
                            "variants": [{"sockets": 0, "priceListings": 20, "p25Ex": 9500.0, "medianEx": 9600.0}]},
                },
            },
            {
                "baseKey": "Greatsword",
                "cls": "two-hand-swords",
                "totalListings": 400,
                "bands": {
                    "80": {"priceListings": 3, "p25Ex": 2000.0, "medianEx": 2000.0,
                           "variants": [{"sockets": 0, "priceListings": 3, "p25Ex": 2000.0, "medianEx": 2000.0}]},
                    "82": {"priceListings": 50, "p25Ex": 400.0, "medianEx": 420.0,
                           "variants": [{"sockets": 0, "priceListings": 50, "p25Ex": 400.0, "medianEx": 420.0}]},
                },
            },
            {
                "baseKey": "Twisted Amulet",
                "cls": "amulets",
                "totalListings": 60,
                "bands": {
                    "82": {"priceListings": 6, "p25Ex": 2500.0, "medianEx": 2600.0,
                           "variants": [{"sockets": 0, "priceListings": 6, "p25Ex": 2500.0, "medianEx": 2600.0}]},
                },
            },
            {
                "baseKey": "Vile Robe",
                "cls": "body-armours",
                "totalListings": 900,
                "bands": {
                    "82": {"priceListings": 2, "p25Ex": 5000.0, "medianEx": 5000.0,
                           "variants": [{"sockets": 0, "priceListings": 2, "p25Ex": 5000.0, "medianEx": 5000.0}]},
                },
            },
        ]
        # 填充到 >=50 条满足解析下限
        for i in range(50):
            rows.append({
                "baseKey": f"DummyPadBase{i}",
                "cls": "helmets",
                "totalListings": 1,
                "bands": {},
            })

        payload_str = json.dumps({
            "league": {"id": 14, "name": "Conquerors of Wraeclast"},
            "exPerDiv": 350.0,
            "rows": rows,
        })
        escaped = json.dumps(payload_str)
        fake_html = f'<script>self.__next_f.push([1,{escaped}])</script>'

        parsed = mfd.parse_poe2way_bases_html(fake_html)
        self.assertEqual(parsed["league"], "Conquerors of Wraeclast")
        self.assertAlmostEqual(parsed["ex_per_div"], 350.0)

        entries, _ = mfd._extract_normal_base_entries(parsed["rows"], cfg, valid_en)
        by_key = {(e["base_type"], e["band"]): e for e in entries}

        # <75 刷单占位完全剔除
        self.assertFalse(any(e["base_type"] == "Charred Shortsword" for e in entries))
        # 挂单 <3 完全剔除
        self.assertNotIn(("Vile Robe", "82"), by_key)
        # 物等倒挂（80 级 2000E 但 82 级 50 条仅 400E）被单调性封顶到 400E
        self.assertLessEqual(by_key[("Greatsword", "80")]["price_exalted"], 400.0)
        # 真实高价 Twisted Amulet 82 保留 2500E
        self.assertAlmostEqual(by_key[("Twisted Amulet", "82")]["price_exalted"], 2500.0)

    def test_unique_purity_split_and_chancing_derivation(self):
        cfg = mfd.load_market_filter_config()
        cutoffs = mfd.compute_tier_cutoffs_exalted(300.0, 12.0, cfg)
        uniques = [
            # 纯高价单传奇
            {"name": "The Last Flame", "base_type": "Incense Relic", "category": "UniqueSanctumRelics", "price_exalted": 5000.0, "listing_count": 20},
            # 混杂多传奇（猎首 + 垃圾重革腰带）
            {"name": "Headhunter", "base_type": "Heavy Belt", "category": "UniqueAccessories", "price_exalted": 15000.0, "listing_count": 40},
            {"name": "Meginord's Girdle", "base_type": "Heavy Belt", "category": "UniqueAccessories", "price_exalted": 1.0, "listing_count": 200},
            # Boss 专属（不可机会石）
            {"name": "Temporalis", "base_type": "Silk Robe", "category": "UniqueArmours", "price_exalted": 30000.0, "listing_count": 10},
            # 低挂单刷单（仅 1 条挂 2000E，非保底名单 -> 封顶降级）
            {"name": "Fake Manipulated", "base_type": "Crude Bow", "category": "UniqueWeapons", "price_exalted": 2000.0, "listing_count": 1},
        ]
        ucls = mfd.classify_unique_bases(uniques, cutoffs, cfg)
        self.assertIn("Incense Relic", ucls["pure_tiers"]["S+"])
        self.assertIn("Heavy Belt", ucls["multi_special_high"])
        self.assertNotIn("Heavy Belt", ucls["pure_tiers"]["S+"])
        self.assertIn("Heavy Belt", ucls["chance_s_plus"])
        # 圣所遗物与 Boss 专属 Temporalis 绝不进入机会石白底
        self.assertNotIn("Incense Relic", ucls["chance_s_plus"])
        self.assertNotIn("Silk Robe", ucls["chance_s_plus"])
        # 仅 1 条挂单的刷单传奇绝不进入纯 S+/S
        self.assertNotIn("Crude Bow", ucls["pure_tiers"]["S+"])
        self.assertNotIn("Crude Bow", ucls["pure_tiers"]["S"])

    def test_offline_sync_all_five_tiers_overrides_and_dynamic_audio(self):
        # 写入用户自定义覆盖：强行把普通白底 "Warmonger Bow" 抬到 S+，把 "Orb of Transmutation" 加入黑名单
        ov_path = self.root / mfd.USER_OVERRIDES_FILENAME
        ov_path.write_text(
            json.dumps({
                "force_tier": {"Warmonger Bow": "S+"},
                "blacklist": ["Orb of Transmutation"],
            }, ensure_ascii=False),
            encoding="utf-8",
        )

        res = mfe.sync_market_filters(
            filter_dir=self.filter_dir,
            cache_root=self.cache_root,
            reports_dir=self.reports_dir,
            config_path=self.config_path,
            offline=True,
        )
        self.assertTrue(res["ok"])
        self.assertEqual(len(res["deployed_filters"]), 5)
        self.assertTrue(Path(res["report_path"]).is_file())
        self.assertEqual(len(list((self.filter_dir / "小结巴音效").glob("*.mp3"))), 65)

        # 验证覆盖生效：5 档终局打宝中 Warmonger Bow 82+ 必显且触发 S 级交响高潮，Orb of Transmutation 被隐藏
        f5_blocks = mfv.parse_filter_blocks((self.filter_dir / "POE2_5_终局打宝.filter").read_text(encoding="utf-8"))
        act_wb, _, snd_wb, _ = mfv.simulate_drop(f5_blocks, {
            "Class": "Bows", "BaseType": "Warmonger Bow", "Rarity": "Normal",
            "ItemLevel": 82, "Corrupted": False, "Mirrored": False,
        })
        self.assertEqual(act_wb, "Show")
        self.assertEqual(snd_wb, "小结巴音效/交响高潮.mp3")

        # 蓝底联动降一档：Warmonger Bow 为白底 S+ -> 蓝底在 5 档中降级为 Magic S（Show，且绝不播长 BGM！）
        act_wbm, _, snd_wbm, _ = mfv.simulate_drop(f5_blocks, {
            "Class": "Bows", "BaseType": "Warmonger Bow", "Rarity": "Magic",
            "ItemLevel": 82, "Corrupted": False, "Mirrored": False,
        })
        self.assertEqual(act_wbm, "Show")
        self.assertNotIn(Path(snd_wbm).name, mfb.LONG_BGM_SOUNDS)

        act_tr, _, _, _ = mfv.simulate_drop(f5_blocks, {
            "Class": "Stackable Currency", "BaseType": "Orb of Transmutation", "Rarity": "Normal",
        })
        self.assertEqual(act_tr, "Hide")

    def test_legacy_neversink_cleanup_and_user_custom_protection(self):
        self.filter_dir.mkdir(parents=True, exist_ok=True)
        # 1. 旧工具箱托管的 NeverSink 文件 -> 应被自动清理
        old_managed = self.filter_dir / "NeverSink小结巴_4_VERY-STRICT.filter"
        old_managed.write_text(f"{ns_filter_engine.MANAGED_HEADER_MARKER}\nShow\n", encoding="utf-8")
        # 2. 同名但无工具箱标头的用户自建文件 -> 必须完整保留！
        user_ns = self.filter_dir / "NeverSink小结巴_3_STRICT.filter"
        user_ns.write_text("# My hand-edited filter\nShow\n", encoding="utf-8")
        # 3. 其它自建过滤器 -> 必须完整保留
        user_other = self.filter_dir / "MyPersonal.filter"
        user_other.write_text("# Keep me\n", encoding="utf-8")
        # 4. 用户自改音效 -> 必须完整保留
        sfx_dir = self.filter_dir / "小结巴音效"
        sfx_dir.mkdir(parents=True, exist_ok=True)
        custom_div = sfx_dir / "神圣石.mp3"
        custom_div.write_bytes(b"my-custom-divine-audio")

        res = mfe.sync_market_filters(
            filter_dir=self.filter_dir,
            cache_root=self.cache_root,
            reports_dir=self.reports_dir,
            config_path=self.config_path,
            offline=True,
        )
        self.assertFalse(old_managed.exists())
        self.assertEqual(res["legacy_removed"], ["NeverSink小结巴_4_VERY-STRICT.filter"])
        self.assertEqual(user_ns.read_text(encoding="utf-8"), "# My hand-edited filter\nShow\n")
        self.assertEqual(user_other.read_text(encoding="utf-8"), "# Keep me\n")
        self.assertEqual(custom_div.read_bytes(), b"my-custom-divine-audio")
        self.assertIn("神圣石.mp3", res["sfx_preserved_custom"])

    def test_daily_diff_tracks_promotions_and_demotions(self):
        # 首次同步建基线
        res1 = mfe.sync_market_filters(
            filter_dir=self.filter_dir,
            cache_root=self.cache_root,
            reports_dir=self.reports_dir,
            config_path=self.config_path,
            offline=True,
        )
        self.assertEqual(res1["diff"]["compared"], 0)

        # 修改快照模拟次日行情变动（Exalted 涨/降、某物品升档），再同步验证 Diff 日报
        bundled = json.loads((config.ASSETS_FILTER_DIR / mfd.BUNDLED_MARKET_SNAPSHOT_FILENAME).read_text(encoding="utf-8"))
        changed = json.loads(json.dumps(bundled))
        if "Chaos Orb" in changed["currencies"]:
            changed["currencies"]["Chaos Orb"]["price_exalted"] = 1200.0  # 暴涨到 S+
        if "Omen of Light" in changed["currencies"]:
            changed["currencies"]["Omen of Light"]["price_exalted"] = 1.0  # 暴跌到 E

        with patch.object(mfd, "load_or_fetch_market_snapshot", return_value=changed):
            res2 = mfe.sync_market_filters(
                filter_dir=self.filter_dir,
                cache_root=self.cache_root,
                reports_dir=self.reports_dir,
                config_path=self.config_path,
                offline=True,
            )
        self.assertGreater(res2["diff"]["compared"], 100)
        self.assertGreaterEqual(res2["diff"]["promoted_count"], 1)
        self.assertGreaterEqual(res2["diff"]["demoted_count"], 1)
        rep_txt = Path(res2["report_path"]).read_text(encoding="utf-8")
        self.assertIn("currency:Chaos Orb", rep_txt)

    def test_unified_price_cache_reuse_skips_duplicate_ninja_fetch(self):
        # 模拟 [3] 物价补丁刚刚写入 price_cache/<league>/unified_market_feed.json
        bundled = json.loads((config.ASSETS_FILTER_DIR / mfd.BUNDLED_MARKET_SNAPSHOT_FILENAME).read_text(encoding="utf-8"))
        feed_dir = self.cache_root / "price_cache" / "conquerors_of_wraeclast"
        feed_dir.mkdir(parents=True, exist_ok=True)
        from datetime import datetime
        unified = {
            "schema_version": 1,
            "league": bundled["league"],
            "scout_league": bundled.get("scout_league", "conquerors"),
            "fetched_at": datetime.now().isoformat(timespec="seconds"),
            "divine_exalted": bundled["divine_exalted"],
            "chaos_exalted": bundled["chaos_exalted"],
            "divine_chaos": bundled["divine_chaos"],
            "currencies": bundled["currencies"],
            "tablets": bundled["tablets"],
            "uniques": bundled["uniques"],
            "source": "poe.ninja+poe2scout",
        }
        (feed_dir / "unified_market_feed.json").write_text(json.dumps(unified, ensure_ascii=False), encoding="utf-8")

        fake_bases = {
            "source": "poe2way",
            "league": bundled["league"],
            "ex_per_div": bundled["divine_exalted"],
            "fetched_at": datetime.now().isoformat(timespec="seconds"),
            "normal_raw_count": 100,
            "exceptional_raw_count": 100,
            "normal_bases": bundled["normal_bases"],
            "exceptional_bases": bundled["exceptional_bases"],
            "special_non_equip": bundled.get("special_non_equip") or {},
        }
        with patch.object(mfd, "fetch_ninja_scout_market_live", side_effect=AssertionError("不应重复请求 ninja/scout")), \
                patch.object(mfd, "fetch_poe2way_bases_live", return_value=fake_bases) as p2w_mock:
            res = mfe.sync_market_filters(
                filter_dir=self.filter_dir,
                cache_root=self.cache_root,
                reports_dir=self.reports_dir,
                config_path=self.config_path,
                expected_league=bundled["league"],
                reuse_price_cache_max_age_s=600,
            )
        self.assertTrue(res["ok"])
        p2w_mock.assert_called_once()
        self.assertIn("复用本次物价同步", res["sources"]["currency_uniques"])


if __name__ == "__main__":
    unittest.main()

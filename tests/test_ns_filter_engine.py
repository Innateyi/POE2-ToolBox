"""NeverSink 官方过滤 + 65 条纯正小结巴高燃音乐语音引擎单元测试（全沙箱隔离）。"""
import hashlib
import re
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from core import config, ns_filter_engine, updater


def _find_block_sound(filter_text: str, *, base_token: str, required_line: str = "") -> tuple[str, int] | None:
    """在生成的过滤器文本中查找第一个匹配指定 BaseType（及可选精确条件行）的生效 Show 块音效与音量。"""
    lines = filter_text.splitlines()
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        if line.startswith("Show"):
            body = []
            i += 1
            while i < n and (lines[i].startswith("\t") or lines[i].startswith("    ")):
                body.append(lines[i].strip())
                i += 1
            bt_lines = [l for l in body if l.startswith("BaseType")]
            if any(f'"{base_token}"' in l for l in bt_lines):
                if required_line and not any(l == required_line for l in body):
                    continue
                for l in body:
                    m = re.match(r'^CustomAlertSoundOptional\s+"([^"]+)"\s+(\d+)$', l)
                    if m:
                        return m.group(1), int(m.group(2))
                return ("", 0)
        else:
            i += 1
    return None


def _find_block_by_cond(filter_text: str, *, required_lines: tuple[str, ...]) -> tuple[str, int] | None:
    lines = filter_text.splitlines()
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        if line.startswith("Show"):
            body = []
            i += 1
            while i < n and (lines[i].startswith("\t") or lines[i].startswith("    ")):
                body.append(lines[i].strip())
                i += 1
            if "Continue" in body:
                continue
            if all(req in body for req in required_lines):
                for l in body:
                    m = re.match(r'^CustomAlertSoundOptional\s+"([^"]+)"\s+(\d+)$', l)
                    if m:
                        return m.group(1), int(m.group(2))
                return ("", 0)
        else:
            i += 1
    return None


class NsFilterEngineTest(unittest.TestCase):
    def setUp(self):
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.root = Path(td.name)
        self.filter_dir = self.root / "poe2_docs"
        self.cache_root = self.root / "cache"
        self.config_path = self.root / "config.json"

    def test_bundled_assets_and_manifest_complete(self):
        st = ns_filter_engine.inspect_assets()
        self.assertTrue(st["ok"], st)
        self.assertEqual(st["sfx_count"], 65)
        self.assertEqual(st["missing_sfx"], [])
        self.assertEqual(st["missing_base"], [])
        # 确认清单内已不含旧版男声符文与 AI 机械音文件名
        manifest = ns_filter_engine.load_manifest()
        entries = manifest["entries"]
        for banned in ("符文.mp3", "合金.mp3", "三孔传奇.mp3", "超级预兆.mp3", "建筑师宝珠.mp3"):
            self.assertNotIn(banned, entries)
        self.assertGreater(len(manifest.get("retired_official_sha256s") or []), 100)

    def test_offline_sync_all_six_tiers_pure_xiaojieba_and_bgm(self):
        # 模拟旧版动态物价过滤 POE2_1..5 残留 + 用户自建同名测试（仅清有托管标记的旧文件）
        self.filter_dir.mkdir(parents=True, exist_ok=True)
        old_mkt = self.filter_dir / "POE2_5_终局打宝.filter"
        old_mkt.write_text(ns_filter_engine.LEGACY_MARKET_HEADER_MARKER + "\nShow\n", encoding="utf-8")
        user_other = self.filter_dir / "MyOwnFilter.filter"
        user_other.write_text("Show\n", encoding="utf-8")

        res = ns_filter_engine.sync_ns_filters(
            filter_dir=self.filter_dir,
            cache_root=self.cache_root,
            config_path=self.config_path,
            offline=True,
        )
        self.assertTrue(res["ok"])
        self.assertEqual(res["fetch_mode"], "bundled_fallback")
        self.assertEqual(len(res["deployed_filters"]), 6)
        self.assertEqual(res["legacy_removed"], ["POE2_5_终局打宝.filter"])
        self.assertFalse(old_mkt.exists())
        self.assertTrue(user_other.is_file())
        self.assertEqual(res["sfx_total"], 65)
        self.assertEqual(res["sfx_copied"], 65)

        txt6 = (self.filter_dir / "NeverSink小结巴_6_UBER-PLUS-STRICT.filter").read_text(encoding="utf-8")
        self.assertNotIn("\r", txt6)
        self.assertIn(ns_filter_engine.MANAGED_HEADER_MARKER, txt6)

        # 验证 S 级全员高燃音乐（含光明预兆 Omen of Light！）+ A/B/C 真小结巴精准映射与安全响度区间
        expectations = [
            ("Divine Orb", 'Class == "Incubators" "Stackable Currency"', "小结巴音效/神圣石.mp3", (110, 300)),
            ("Mirror of Kalandra", 'Class == "Incubators" "Stackable Currency"', "小结巴音效/卡兰德的魔镜.mp3", (110, 300)),
            ("Hinekora's Lock", 'Class == "Incubators" "Stackable Currency"', "小结巴音效/辛格拉的发辫.mp3", (110, 300)),
            ("Perfect Exalted Orb", 'Class == "Incubators" "Stackable Currency"', "小结巴音效/完美崇高石.mp3", (110, 300)),
            ("Fracturing Orb", 'Class == "Incubators" "Stackable Currency"', "小结巴音效/巅峰高潮.mp3", (110, 300)),
            ("Perfect Jeweller's Orb", 'Class == "Incubators" "Stackable Currency"', "小结巴音效/恭喜发财.mp3", (110, 300)),
            ("Orb of Annulment", 'Class == "Incubators" "Stackable Currency"', "小结巴音效/剥离石.mp3", (110, 300)),
            ("Omen of Light", 'Class == "Omen"', "小结巴音效/奏乐预兆.mp3", (110, 140)),  # -4.9 dB 自动限幅防爆耳
            ("Soul Core of Azcapa", 'Class == "Augment"', "小结巴音效/交响高潮.mp3", (260, 300)),  # -21.4 dB 自动提亮
            ("Greater Rune of Alacrity", 'Class == "Augment"', "小结巴音效/交响高潮.mp3", (260, 300)),
            ("An Audience with the King", "", "小结巴音效/邀请函.mp3", (110, 300)),
            ("Olroth's Reliquary Key", "", "小结巴音效/圣物厅钥匙.mp3", (95, 275)),
            ("Chaos Orb", 'Class == "Incubators" "Stackable Currency"', "小结巴音效/混沌石.mp3", (85, 240)),
            ("Greater Exalted Orb", 'Class == "Incubators" "Stackable Currency"', "小结巴音效/崇高石.mp3", (85, 240)),
            ("Exalted Orb", 'Class == "Incubators" "Stackable Currency"', "小结巴音效/崇高石.mp3", (75, 220)),
            ("Breach Splinter", "StackSize >= 20", "小结巴音效/裂隙碎片.mp3", (95, 275)),
            ("Simulacrum Splinter", "StackSize >= 20", "小结巴音效/拟像裂片.mp3", (95, 275)),
            ("Breach Splinter", "StackSize >= 2", "小结巴音效/裂隙碎片.mp3", (60, 180)),
            ("Heavy Belt", "Rarity Normal", "小结巴音效/哥哥好帅.mp3", (95, 275)),
        ]
        for token, req, expected_snd, (vmin, vmax) in expectations:
            got = _find_block_sound(txt6, base_token=token, required_line=req)
            self.assertIsNotNone(got, f"未找到规则：{token}")
            snd, vol = got
            self.assertEqual(snd, expected_snd, f"{token} 音频不匹配")
            self.assertTrue(vmin <= vol <= vmax, f"{token} 音量 {vol} 超出 [{vmin}, {vmax}]")

        # 验证高阶换界石 T16 -> 超级地图，T15 -> 高级地图
        self.assertEqual(
            _find_block_by_cond(txt6, required_lines=("WaystoneTier >= 16", 'Class == "Waystones"'))[0],
            "小结巴音效/超级地图.mp3",
        )
        self.assertEqual(
            _find_block_by_cond(txt6, required_lines=("WaystoneTier 15", 'Class == "Waystones"'))[0],
            "小结巴音效/高级地图.mp3",
        )

        # 门禁断言：严禁任何 B/C/D 级规则触发长 BGM 音乐（如《好运来》/《恭喜发财》/《奏乐》等）
        for fn in res["deployed_filters"]:
            ftxt = (self.filter_dir / fn).read_text(encoding="utf-8")
            flines = ftxt.splitlines()
            i = 0
            while i < len(flines):
                if flines[i].startswith("Show"):
                    hdr = flines[i]
                    body = []
                    i += 1
                    while i < len(flines) and (flines[i].startswith("\t") or flines[i].startswith("    ")):
                        body.append(flines[i].strip())
                        i += 1
                    is_low_tier = any(
                        tag in hdr
                        for tag in (
                            "$tier->b ", "$tier->c ", "$tier->d ", "!currency_b", "!currency_c", "!currency_d",
                            "!fragments_b", "!fragments_c", "!xeno_b", "!xeno_c", "!xeno_d",
                            "$tier->vaultkeys ", "$tier->t3", "$tier->hideable",
                        )
                    )
                    if is_low_tier:
                        for bl in body:
                            m = re.match(r'^CustomAlertSoundOptional\s+"小结巴音效/([^"]+)"', bl)
                            if m:
                                self.assertNotIn(
                                    m.group(1),
                                    ns_filter_engine.LONG_BGM_SOUNDS,
                                    f"{fn} 低价值规则不应使用长 BGM：{hdr} -> {m.group(1)}",
                                )
                else:
                    i += 1

        # 确认金币保持原版静音，RestEx 触发请更新过滤器，且无任何 PlayAlertSound 残留
        self.assertEqual(_find_block_sound(txt6, base_token="Gold", required_line="StackSize >= 5000"), ("", 0))
        self.assertIn('CustomAlertSoundOptional "小结巴音效/请更新过滤器.mp3"', txt6)
        self.assertEqual([l for l in txt6.splitlines() if l.strip().startswith("PlayAlertSound")], [])

    def test_retired_ai_cleanup_custom_preserved_and_isolated(self):
        self.filter_dir.mkdir(parents=True, exist_ok=True)
        aa_filter = self.filter_dir / "AA_5_终局打宝.filter"
        aa_filter.write_bytes(b"aa-filter-keep")
        aa_sfx = self.filter_dir / "AA音效" / "神圣石.mp3"
        aa_sfx.parent.mkdir(parents=True, exist_ok=True)
        aa_sfx.write_bytes(b"aa-sfx-keep")
        online_f = self.filter_dir / "OnlineFilters" / "neversink.filter"
        online_f.parent.mkdir(parents=True, exist_ok=True)
        online_f.write_bytes(b"online-keep")

        # 模拟旧版遗留在 小结巴音效/ 中的退役官方文件 + 用户自放的自定义文件
        sfx_dst = self.filter_dir / "小结巴音效"
        sfx_dst.mkdir(parents=True, exist_ok=True)
        retired_payload = b"old-ai-tts-fake-bytes"
        retired_sha = hashlib.sha256(retired_payload).hexdigest()
        old_ai = sfx_dst / "符文.mp3"
        old_ai.write_bytes(retired_payload)
        user_extra = sfx_dst / "我自己的彩蛋.mp3"
        user_extra.write_bytes(b"user-owned-extra")

        manifest = ns_filter_engine.load_manifest()
        patched_manifest = dict(manifest)
        patched_manifest["retired_official_sha256s"] = list(manifest.get("retired_official_sha256s") or []) + [retired_sha]

        with patch.object(ns_filter_engine, "load_manifest", return_value=patched_manifest):
            res1 = ns_filter_engine.sync_ns_filters(
                filter_dir=self.filter_dir,
                cache_root=self.cache_root,
                config_path=self.config_path,
                offline=True,
            )
        self.assertEqual(res1["sfx_copied"], 65)
        self.assertEqual(res1["sfx_retired_removed"], 1)
        self.assertFalse(old_ai.exists())  # 旧官方 AI/男声被自动清理
        self.assertEqual(user_extra.read_bytes(), b"user-owned-extra")  # 用户自放文件完整保留

        # 用户自行替换 小结巴音效/神圣石.mp3 并删除 小结巴音效/崇高石.mp3
        custom_div = sfx_dst / "神圣石.mp3"
        custom_div.write_bytes(b"my-custom-divine-sound")
        (sfx_dst / "崇高石.mp3").unlink()

        res2 = ns_filter_engine.sync_ns_filters(
            filter_dir=self.filter_dir,
            cache_root=self.cache_root,
            config_path=self.config_path,
            offline=True,
        )
        self.assertEqual(custom_div.read_bytes(), b"my-custom-divine-sound")
        self.assertEqual(res2["sfx_preserved_custom"], ["神圣石.mp3"])
        self.assertEqual(res2["sfx_copied"], 1)
        self.assertEqual(res2["sfx_skipped_same"], 63)
        self.assertTrue((sfx_dst / "崇高石.mp3").is_file())

        # 验证隔离目录原封不动
        self.assertEqual(aa_filter.read_bytes(), b"aa-filter-keep")
        self.assertEqual(aa_sfx.read_bytes(), b"aa-sfx-keep")
        self.assertEqual(online_f.read_bytes(), b"online-keep")

    def test_online_failure_falls_back_to_cache_then_bundled(self):
        with patch.object(ns_filter_engine, "_download_single_upstream_file", side_effect=RuntimeError("timeout")):
            res = ns_filter_engine.sync_ns_filters(
                filter_dir=self.filter_dir,
                cache_root=self.cache_root,
                config_path=self.config_path,
                offline=False,
            )
        self.assertTrue(res["ok"])
        self.assertEqual(res["fetch_mode"], "bundled_fallback")
        self.assertIn("timeout", res["online_error"])

        base_dir = config.ASSETS_FILTER_DIR / ns_filter_engine.BUNDLED_NS_DIRNAME

        def fake_dl(fname, **kwargs):
            txt = (base_dir / fname).read_text(encoding="utf-8")
            txt = re.sub(r"^(#\s*VERSION:\s*)\S+", r"\g<1>1.0.9", txt, count=1, flags=re.MULTILINE)
            return txt, "直连"

        with patch.object(ns_filter_engine, "_download_single_upstream_file", side_effect=fake_dl):
            res_on = ns_filter_engine.sync_ns_filters(
                filter_dir=self.filter_dir,
                cache_root=self.cache_root,
                config_path=self.config_path,
                offline=False,
            )
        self.assertEqual(res_on["fetch_mode"], "github")
        self.assertEqual(res_on["neversink_version"], "1.0.9")

        with patch.object(ns_filter_engine, "_download_single_upstream_file", side_effect=RuntimeError("net down")):
            res_fb = ns_filter_engine.sync_ns_filters(
                filter_dir=self.filter_dir,
                cache_root=self.cache_root,
                config_path=self.config_path,
                offline=False,
            )
        self.assertEqual(res_fb["fetch_mode"], "cache_fallback")
        self.assertEqual(res_fb["neversink_version"], "1.0.9")

    def test_economy_crafting_rule_forward_compat_and_updater_whitelist(self):
        manifest = ns_filter_engine.load_manifest()
        sample = (
            "# NeverSink's Indepth Loot Filter - for Path of Exile 2\n"
            "# VERSION:  1.0.3a\n"
            "Show # %D9 $type->endgame->normalcraft->economy $tier->group1t1 !itemproperty_aecocraft\n"
            "\tItemLevel >= 82\n"
            "\tRarity Normal\n"
            '\tBaseType == "Amethyst Ring" "Vile Robe"\n'
            "\tPlayAlertSound 1 300\n"
        )
        out, _ = ns_filter_engine.transform_neversink_filter(sample, manifest, tier_label="6-UBER-PLUS-STRICT")
        self.assertIn('CustomAlertSoundOptional "小结巴音效/精品装备.mp3"', out)
        self.assertIn("DisableDropSound", out)

        self.assertEqual(
            updater.normalize_allowed_update_path("assets/filter/小结巴音效/奏乐预兆.mp3"),
            "assets/filter/小结巴音效/奏乐预兆.mp3",
        )
        self.assertEqual(
            updater.normalize_allowed_update_path("assets/filter/neversink_base/NeverSink's filter 2 - 6-UBER-PLUS-STRICT.filter"),
            "assets/filter/neversink_base/NeverSink's filter 2 - 6-UBER-PLUS-STRICT.filter",
        )

    def test_uninstall_ns_filters_preserves_custom_audio_and_user_filters(self):
        res = ns_filter_engine.sync_ns_filters(
            filter_dir=self.filter_dir,
            cache_root=self.cache_root,
            config_path=self.config_path,
            offline=True,
        )
        self.assertEqual(len(res["deployed_filters"]), 6)

        user_filter = self.filter_dir / "MyPersonal.filter"
        user_filter.write_text("Show\n", encoding="utf-8")
        custom_div = self.filter_dir / "小结巴音效" / "神圣石.mp3"
        custom_div.write_bytes(b"my-custom-divine-sound")

        un = ns_filter_engine.uninstall_ns_filters(
            filter_dir=self.filter_dir,
            cache_root=self.cache_root,
            config_path=self.config_path,
        )
        self.assertEqual(len(un["removed_filters"]), 6)
        self.assertEqual(un["removed_sfx_count"], 64)
        self.assertEqual(un["preserved_custom_sfx"], ["神圣石.mp3"])
        self.assertFalse(un["sfx_dir_removed"])
        self.assertTrue(user_filter.is_file())
        self.assertEqual(custom_div.read_bytes(), b"my-custom-divine-sound")

        # 移走自改 MP3 后再次卸载应清空并移除目录
        custom_div.unlink()
        un2 = ns_filter_engine.uninstall_ns_filters(
            filter_dir=self.filter_dir,
            cache_root=self.cache_root,
            config_path=self.config_path,
        )
        self.assertTrue(un2["sfx_dir_removed"])
        self.assertFalse((self.filter_dir / "小结巴音效").exists())


if __name__ == "__main__":
    unittest.main()

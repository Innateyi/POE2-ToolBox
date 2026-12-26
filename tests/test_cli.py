"""命令行菜单、更新和原版还原回归，所有写入均在临时目录。"""
import hashlib
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from core import backup, cli, config, filter_engine, price_engine, restore, safety, updater


class ConsoleTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.game = self.root / "steamapps/common/test"
        self.data = self.game / "Bundles2"
        self.data.mkdir(parents=True)
        self.options = dict(cache_root=self.root / "cache", backup_root=self.root / "backups",
                            config_path=self.root / "config.json", filter_dir=self.root / "filters")
        self.args = ["--data-dir", str(self.root), "--game-dir", str(self.game),
                     "--filter-dir", str(self.options["filter_dir"])]
        acf = self.root / "steamapps/appmanifest_2694490.acf"
        acf.write_text('"appid" "2694490"\n"buildid" "101"\n"StateFlags" "4"\n'
                       '"2694491" { "manifest" "20" }\n')
        payload = bytearray(b"\xd0\x17\xf6\x71")
        for name in restore.FILES:
            (self.data / name).write_bytes(b"patched")
            path = ("Bundles2\\" + name).encode()
            payload += bytes([10, len(path)]) + path + b"\x10\x05\x18\x00\x22\x14" + bytes(20)
            payload += b"\x2a\x14" + hashlib.sha1(b"clean").digest()
        depot = self.root / "depotcache/2694491_20.manifest"
        depot.parent.mkdir()
        depot.write_bytes(payload)
        self.enterContext(patch.object(config, "read_index_header_counts", return_value=(3, 6)))
        self.enterContext(patch.object(safety, "list_running_processes", return_value=set()))
        self.launch = self.enterContext(patch.object(restore.os, "startfile", create=True))

    def test_restore_rejects_patched_first_snapshot_and_reuses_clean_one(self):
        root = self.options["backup_root"]
        backup.create_pre_write_backup(self.game, operation_name="legacy", backup_root=root)
        (self.data / "LibGGPK3").mkdir()
        (self.data / "LibGGPK3/0.bundle.bin").write_bytes(b"prices")
        def verify(uri):
            self.assertEqual(uri, "steam://validate/2694490")
            for name in restore.FILES:
                (self.data / name).write_bytes(b"clean")
        self.launch.side_effect = verify
        with patch("core.restore.time.sleep", return_value=None):
            restore.restore_original(self.game, **self.options)
        self.launch.assert_called_once()
        self.assertFalse((self.data / "LibGGPK3").exists())
        self.assertEqual(len(backup.list_backups(root / "original")), 1)
        for name in restore.FILES:
            (self.data / name).write_bytes(b"patched again")
        restore.restore_original(self.game, **self.options)
        self.launch.assert_called_once()
        self.assertTrue(restore.matches(self.data, restore.original_hashes(self.game)))

    def test_version_lock_uses_current_build_and_table_signature(self):
        manifest = self.root / "steamapps/appmanifest_2694490.acf"
        meta = config.load_patch_meta()
        self.assertEqual(meta["game_version"], "1.0.1")
        self.assertEqual(meta["compatible_steam_buildids"], ["27643583"])
        signature = meta["baseitemtypes_signature"]
        self.assertEqual((signature["row_count"], signature["row_size"]), (5957, 365))
        with patch.object(config, "read_index_header_counts", return_value=(30411, 4933340)):
            for build, target, sig, expected in [
                ("27643583", "27643583", signature, True),
                ("27491293", "27643583", signature, False),
                ("27643583", "99999999", signature, False),
                ("27643583", "0", dict(signature, row_count=5921), False),
                ("27643583", "0", dict(signature, metadata_paths_sha256="0"*64), False),
                ("27643583", "0", None, False),
            ]:
                manifest.write_text(f'"appid" "2694490"\n"buildid" "{build}"\n"TargetBuildID" "{target}"\n')
                version = config.detect_game_version(self.game, baseitems_sig=sig, require_baseitems_sig=True)
                self.assertEqual(version.is_patch_exact, expected, version)

    def test_bad_depot_and_cancel_leave_files_alone(self):
        (self.root / "depotcache/2694491_20.manifest").write_bytes(b"unknown")
        with self.assertRaisesRegex(RuntimeError, "清单"):
            restore.restore_original(self.game, **self.options)
        with patch("builtins.input", side_effect=["2", "n", "0"]):
            cli.main(self.args)
        self.launch.assert_not_called()
        self.assertFalse(self.options["backup_root"].exists())

    def test_custom_files_survive(self):
        opts = self.options.copy()
        opts.pop("backup_root")
        filters = opts["filter_dir"]
        filters.mkdir()
        custom = filters / filter_engine.get_managed_filter_filenames()[0]
        custom.write_bytes(b"custom")
        filter_engine.install_filters_and_audio(**opts, snapshot_only=True)
        changed = filters / filter_engine.get_managed_filter_filenames()[1]
        changed.write_bytes(b"changed")
        sound = next((filters / "AA音效").glob("*.mp3"))
        sound.write_bytes(b"mine")
        result = filter_engine.uninstall_managed_filters_and_audio(**opts)
        self.assertEqual(len(result["removed_filters"]), 3)
        self.assertEqual(custom.read_bytes(), b"custom")
        self.assertEqual(changed.read_bytes(), b"changed")
        self.assertEqual(sound.read_bytes(), b"mine")

    def test_menu_4_pure_localization_and_menu_3_one_click_deploy(self):
        self.enterContext(patch.object(cli, "_detect_exact_patch_for_routing", return_value=(True, None)))
        self.enterContext(patch.object(cli.fonts, "sync_patch_fonts"))
        install = self.enterContext(patch.object(cli.installer, "install_exact_patch",
                                                return_value={"price_result": {"status": "skipped"}}))
        # [4] 简体中文汉化+功能补丁：默认狮尾珍珠字体、不跑物价、不触碰过滤器目录
        with patch("builtins.input", side_effect=["4", "0"]):
            self.assertEqual(cli.main(self.args), 0)
        install.assert_called_once()
        self.assertFalse(install.call_args.kwargs["apply_prices"])
        self.assertEqual(install.call_args.kwargs["font_variant"], "sarasa")
        self.assertFalse(self.options["filter_dir"].exists())

        # [3] 一键部署：顺序执行 4(无重复物价) -> 5(物价+NeverSink) -> 6(未装 Overlay 时友好跳过)
        ns_stub = {
            "ok": True, "neversink_version": "1.0.3b", "fetch_mode": "github",
            "deployed_filters": cli.ns_filter_engine.get_managed_filter_filenames(),
            "legacy_removed": [], "sfx_total": 65, "sfx_preserved_custom": [], "online_error": None,
        }
        with patch.object(cli.price_cli, "sync", return_value={"price": {"league": "test", "matched_items": 500}}) as psync, \
                patch.object(cli.ns_filter_engine, "sync_ns_filters", return_value=ns_stub) as nsync, \
                patch.object(cli.overlay_patch, "detect_overlay_dir", return_value=None), \
                patch("builtins.input", side_effect=["3", "0"]):
            self.assertEqual(cli.main(self.args), 0)
        self.assertEqual(install.call_count, 2)
        self.assertFalse(install.call_args.kwargs["apply_prices"])
        psync.assert_called_once()
        nsync.assert_called_once()

    def test_price_only_commands_and_default_menu_5(self):
        meta = {"status": "ready", "price": {"mode": "online", "matched_items": 618, "league": "test",
                "prices_csv_sha256": "abc"}, "island_rumours": {"status": "disabled"}}
        entries = {price_engine.BUNDLE_AFFINITIES_TC: b"translation", price_engine.BUNDLE_TC_BASEITEMS: b"price",
                   price_engine.BUNDLE_TC_ENDGAMEMAPS: b"maps", price_engine.BUNDLE_TC_WORDS: b"unique"}
        config.update_config({"filter_auto_sync": True}, config_path=self.options["config_path"])
        self.enterContext(patch.object(filter_engine, "generate_and_validate_filters", side_effect=AssertionError))
        ns_stub = {
            "ok": True, "neversink_version": "1.0.3b", "fetch_mode": "bundled_fallback",
            "deployed_filters": cli.ns_filter_engine.get_managed_filter_filenames(),
            "legacy_removed": [], "sfx_total": 65, "sfx_preserved_custom": [], "online_error": None,
        }
        with patch.object(price_engine, "build_price_and_rumour_entries", return_value=(entries, meta)) as build, \
                patch.object(cli.bundles, "apply_patch_entries_transactional", return_value={}) as apply, \
                patch.object(cli.ns_filter_engine, "sync_ns_filters", return_value=ns_stub) as ns_sync:
            for flag in ("", "--daily-sync", "--price-only"):
                with patch("builtins.input", side_effect=["", "0"]):
                    self.assertEqual(cli.main(self.args[:4] + ([flag] if flag else [])), 0)
                self.assertFalse(build.call_args.kwargs["include_island_rumours"])
                self.assertEqual(apply.call_args.args[1], {price_engine.BUNDLE_TC_BASEITEMS: b"price",
                                                           price_engine.BUNDLE_TC_WORDS: b"unique"})
            self.assertEqual(apply.call_count, 3)
            self.assertEqual(ns_sync.call_count, 3)
        self.assertFalse(self.options["filter_dir"].exists())

    def test_ns_filter_cli_flag_and_running_game_fallback(self):
        # 1. 非交互 --sync-ns-filter --ns-filter-offline 生成 6 档 NeverSink + 65 语音
        self.assertEqual(cli.main(self.args + ["--sync-ns-filter", "--ns-filter-offline"]), 0)
        fdir = self.options["filter_dir"]
        for fname in cli.ns_filter_engine.get_managed_filter_filenames():
            self.assertTrue((fdir / fname).is_file(), fname)
        self.assertEqual(len(list((fdir / "小结巴音效").glob("*.mp3"))), 65)

        # 2. 游戏运行中按默认回车 [5]：询问并单独热刷新 NeverSink，不写 Bundles2
        with patch.object(safety, "find_blocking_processes", return_value=["PathOfExileSteam.exe"]), \
                patch.object(cli.price_cli, "sync", side_effect=AssertionError("游戏运行中不应写物价")), \
                patch.object(cli.ns_filter_engine, "sync_ns_filters", return_value={
                    "ok": True, "neversink_version": "1.0.3b", "fetch_mode": "bundled_fallback",
                    "target_dir": str(fdir), "deployed_filters": cli.ns_filter_engine.get_managed_filter_filenames(),
                    "legacy_removed": [], "sfx_total": 65, "sfx_copied": 0, "sfx_skipped_same": 65,
                    "sfx_retired_removed": 0, "sfx_preserved_custom": [], "online_error": None,
                }) as ns_only, \
                patch("builtins.input", side_effect=["", "y", "0"]):
            self.assertEqual(cli.main(self.args), 0)
        ns_only.assert_called_once()

        # 3. 联动时即使 NeverSink 同步抛异常也绝不阻塞物价同步
        meta = {"status": "ready", "price": {"mode": "online", "matched_items": 100, "league": "test",
                "prices_csv_sha256": "abc"}, "island_rumours": {"status": "disabled"}}
        entries = {price_engine.BUNDLE_TC_BASEITEMS: b"price", price_engine.BUNDLE_TC_WORDS: b"unique"}
        with patch.object(price_engine, "build_price_and_rumour_entries", return_value=(entries, meta)), \
                patch.object(cli.bundles, "apply_patch_entries_transactional", return_value={}), \
                patch.object(cli.ns_filter_engine, "sync_ns_filters", side_effect=RuntimeError("boom")):
            self.assertEqual(cli.main(self.args + ["--price-only"]), 0)

    def test_restore_all_defaults_sandbox(self):
        # 准备沙箱客户端、6 档 NeverSink 过滤+自改 MP3、模拟用户字体目录
        for name in restore.FILES:
            (self.data / name).write_bytes(b"clean")
        cli.ns_filter_engine.sync_ns_filters(
            filter_dir=self.options["filter_dir"],
            cache_root=self.options["cache_root"],
            config_path=self.options["config_path"],
            offline=True,
        )
        custom_mp3 = self.options["filter_dir"] / "小结巴音效" / "神圣石.mp3"
        custom_mp3.write_bytes(b"custom-keep")
        fake_fonts = self.root / "user_fonts"
        fake_fonts.mkdir()
        (fake_fonts / cli.fonts.FONT_REG_FILENAME).write_bytes(b"reg-font")
        (fake_fonts / cli.fonts.FONT_SB_FILENAME).write_bytes(b"sb-font")

        with patch.object(cli.overlay_patch, "inspect_overlay_status", return_value={"detected": False}):
            res = restore.restore_all_defaults(
                self.game,
                backup_root=self.options["backup_root"],
                cache_root=self.options["cache_root"],
                config_path=self.options["config_path"],
                filter_dir=self.options["filter_dir"],
                user_fonts_dir=fake_fonts,
                unregister_hkcu=False,
                notify_windows=False,
            )
        self.assertTrue(res["ok"])
        self.assertEqual(res["client"]["status"], "restored")
        self.assertEqual(len(res["filters"]["removed_filters"]), 6)
        self.assertEqual(res["filters"]["preserved_custom_sfx"], ["神圣石.mp3"])
        self.assertEqual(custom_mp3.read_bytes(), b"custom-keep")
        self.assertEqual(res["overlay"]["status"], "skipped")
        self.assertEqual(res["fonts"]["action"], "uninstalled")
        self.assertFalse((fake_fonts / cli.fonts.FONT_REG_FILENAME).exists())
        self.assertFalse((fake_fonts / cli.fonts.FONT_SB_FILENAME).exists())

    def test_reject_incomplete_market_before_game_write(self):
        meta = dict(status="ready", price=dict(mode="online", league="season"))
        with patch.object(price_engine, "build_price_and_rumour_entries",
                          return_value=({price_engine.BUNDLE_TC_BASEITEMS:b"price"}, meta)), \
                patch.object(cli.bundles, "apply_patch_entries_transactional") as apply:
            self.assertEqual(cli.main(self.args[:4] + ["--price-only"]), 1)
        apply.assert_not_called()

    def test_matching_tiers_and_clean_prices(self):
        vendor = price_engine.price_patch_mod
        labels = price_engine.price_labels_mod
        colors = vendor.compute_price_color_thresholds([], 200, 10)
        for price in ("1E", "<1E", "2.5E", "0.25C", "1C", "~0.5D", "3D", "600E"):
            self.assertEqual(vendor.format_colored_price(price, colors), price)
            name = f"物品 [<rgb(189,40,73)>{{{price}}}]"
            for _ in range(2):
                base = vendor.strip_existing_price_suffix(name, "=")
                self.assertEqual(base, "物品")
                self.assertEqual(labels.format_unique_price_name(labels.strip_existing_price(name), price),
                                 f"物品 [{price}]")
                name = vendor.append_price_suffix(base, "=", price)
                self.assertEqual(name, f"物品 [{price}]")
        self.assertTrue(vendor.is_price_excluded_metadata_path("Metadata/Items/QuestItems/X"))
        self.assertTrue(vendor.is_plain_price_metadata_path("Metadata/Items/MapFragments/CurrencyBreachFragment"))

    def test_cross_league_filter_rejected(self):
        with self.assertRaisesRegex(ValueError, "同赛季"):
            filter_engine.generate_and_validate_filters(cache_root=self.options["cache_root"],
                config_path=self.options["config_path"], expected_league="Different Season", snapshot_only=True)

    def test_filter_options_are_unavailable(self):
        for flag in ("--sync-filters", "--restore-sfx", "--filter-palette"):
            with self.assertRaises(SystemExit):
                cli.main([flag])
        self.assertEqual(price_engine.price_patch_mod.DEFAULT_PALETTE, ("inherit",)*6)

    def test_cli_update_ignores_desktop_and_old_versions(self):
        local = dict(edition="cli", toolbox_version="4.0.0")
        self.assertTrue(updater._cli_update_block(local, {"toolbox_version": "5.0.0"}))
        self.assertTrue(updater._cli_update_block(local, dict(local, toolbox_version="3.9.9")))
        self.assertFalse(updater._cli_update_block(local, dict(local, toolbox_version="4.0.1")))
        archive = self.root / "update.zip"
        with zipfile.ZipFile(archive, "w") as z:
            for name in updater._REQUIRED_CORE_FILES:
                z.write(config.TOOLBOX_ROOT / name, "main/" + name)
            z.writestr("main/POE2全能助手.exe", b"exe")
            z.writestr("main/client/web/index.html", b"web")
            z.writestr("main/extension/dist/index.js", b"extension")
            z.writestr("main/assets/i18n/poe2_trilingual_dict.json", b"{}")
            z.writestr("main/assets/filter/sound_manifest.json", b"{}")
        staged = updater._stage_and_validate_code_zip(archive, self.root / "stage", cli_only=True)
        self.assertEqual(set(staged), set(updater._REQUIRED_CORE_FILES))


if __name__ == "__main__":
    unittest.main()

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

    def test_bad_depot_and_cancel_leave_files_alone(self):
        (self.root / "depotcache/2694491_20.manifest").write_bytes(b"unknown")
        with self.assertRaisesRegex(RuntimeError, "清单"):
            restore.restore_original(self.game, **self.options)
        with patch("builtins.input", side_effect=["4", "n", "0"]):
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

    def test_default_price_only(self):
        meta = {"status": "ready", "price": {"mode": "online", "matched_items": 1, "league": "test"},
                "island_rumours": {"status": "disabled"}}
        entries = {price_engine.BUNDLE_AFFINITIES_TC: b"translation", price_engine.BUNDLE_TC_BASEITEMS: b"price"}
        with patch("builtins.input", side_effect=["", "0"]), \
                patch.object(price_engine, "build_price_and_rumour_entries", return_value=(entries, meta)) as build, \
                patch.object(cli.bundles, "apply_patch_entries_transactional", return_value={}) as apply, \
                patch.object(filter_engine, "install_filters_and_audio") as filters:
            cli.main(self.args)
        self.assertFalse(build.call_args.kwargs["include_island_rumours"])
        self.assertEqual(apply.call_args.args[1], {price_engine.BUNDLE_TC_BASEITEMS: b"price"})
        filters.assert_not_called()

    def test_deploy_includes_filters_even_if_auto_sync_disabled(self):
        config.update_config({"filter_auto_sync": False, "font_variant": "original"},
                             config_path=self.options["config_path"])
        with patch("builtins.input", side_effect=["2", "0"]), \
                patch.object(cli, "_detect_exact_1_0_0c_for_routing", return_value=(True, None)), \
                patch.object(cli.installer, "install_1_0_0c_ultimate", return_value={"price_result": {}}) as install, \
                patch.object(filter_engine, "install_filters_and_audio", return_value={
                    "filters_total": 5, "sfx_total": 151, "sfx_user_preserved": [],
                    "price_source": "test", "fetched_at": "test",
                }) as filters:
            cli.main(self.args)
        self.assertTrue(install.call_args.kwargs["apply_prices"])
        self.assertEqual(install.call_args.kwargs["font_variant"], "sarasa")
        filters.assert_called_once()
        self.assertEqual(filters.call_args.kwargs["filter_dir"], self.options["filter_dir"])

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
        self.assertEqual(set(staged), set(updater._REQUIRED_CORE_FILES) | {"assets/filter/sound_manifest.json"})


if __name__ == "__main__":
    unittest.main()

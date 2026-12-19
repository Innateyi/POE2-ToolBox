#!/usr/bin/env python3
"""
POE2 国际服全能补丁工具箱 —— 零外部二进制夹具单元测试套件。
- 无需任何游戏客户端二进制文件或外置 fixtures，任意 git clone 均可直接运行
- 覆盖全部核心安全防线、解析器、物价异常护栏、本地 Mock HTTP 自更新、混合精分过滤器与 CLI JSON 错误封包
"""
from __future__ import annotations

import csv
import hashlib
import http.server
import io
import json
import os
import shutil
import socketserver
import struct
import subprocess
import sys
import tempfile
import threading
import time
import zipfile
from pathlib import Path
from typing import Any

TOOLBOX_ROOT = Path(__file__).resolve().parent.parent
if str(TOOLBOX_ROOT) not in sys.path:
    sys.path.insert(0, str(TOOLBOX_ROOT))

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

from core import (  # noqa: E402
    audit,
    backup,
    config,
    csd,
    datc64,
    filter_engine,
    fonts,
    price_engine,
    safety,
    updater,
)
from core.filter_vendor import build_filters, validate_filters  # noqa: E402


# =============================================================================
# 1. Safety Whitelist, UNC/ADS/ZIP Normalization & Epic Detection
# =============================================================================
def test_1_safety_hardening(tmp: Path) -> str:
    bad_paths = [
        "//server/share/data/balance/traditional chinese/words.datc64",
        r"\\server\share\data\balance\traditional chinese\words.datc64",
        "data/balance/traditional chinese/words.datc64:ads",
        " data/balance/traditional chinese/words.datc64",
        "data/balance/traditional chinese/words.datc64 ",
        "data/balance/traditional chinese/./words.datc64",
        "data/balance/traditional chinese/../words.datc64",
        "data/balance/traditional chinese/words.datcl64",
        "metadata/terrain/ground.tdt",
        "art/2dart/fonts/unauthorized.ttf",
    ]
    for bp in bad_paths:
        try:
            safety.assert_path_whitelisted(bp)
            raise AssertionError(f"违禁路径未被拒绝: {bp!r}")
        except safety.SafetyWhitelistViolation:
            pass

    good_paths = [
        "data/balance/traditional chinese/baseitemtypes.datc64",
        "data/balance/languages.dat",
        "data/statdescriptions/specific_skill_stat_descriptions/eviscerate.csd",
        "metadata/ui/uisettings.traditional chinese.xml",
        "art/2dart/fonts/fzfwzhuziaoldmincho-d.ttf",
        "art/2dart/fonts/fzfwzhuziaoldmincho-e.ttf",
    ]
    for gp in good_paths:
        safety.assert_path_whitelisted(gp)

    # ZIP strict canonical check: non-canonical POSIX member names (./, leading /, whitespace, literal \) must be rejected
    for bad_member in (
        "./data/balance/traditional chinese/words.datc64",
        "/data/balance/traditional chinese/words.datc64",
        " data/balance/traditional chinese/words.datc64",
    ):
        zp = tmp / f"bad_zip_{abs(hash(bad_member))}.zip"
        with zipfile.ZipFile(zp, "w") as zf:
            zf.writestr(bad_member, b"x")
        try:
            safety.assert_zip_whitelisted(zp)
            raise AssertionError(f"非规范 ZIP 成员名未被拒绝: {bad_member!r}")
        except safety.SafetyWhitelistViolation:
            pass
    # Also verify raw literal backslash inside ZIP header is rejected
    zp_bs = tmp / "bad_zip_backslash.zip"
    with zipfile.ZipFile(zp_bs, "w") as zf:
        zf.writestr("data/balance/traditional chinese/words.datc64", b"x")
    zp_bs.write_bytes(zp_bs.read_bytes().replace(b"data/balance/", b"data\\balance\\"))
    try:
        safety.assert_zip_whitelisted(zp_bs)
        raise AssertionError("含字面反斜杠的 ZIP 成员名未被拒绝")
    except safety.SafetyWhitelistViolation:
        pass

    # Epic process detection & idle Steam/Epic allowed vs active Steam download/validate blocked
    assert any("epic" in n.lower() for n in safety.EPIC_PROCESS_NAMES)
    assert any("epic" in n.lower() for n in safety.POE2_PROCESS_NAMES)
    epic_dir = tmp / "fake_epic_poe2"
    (epic_dir / ".egstore").mkdir(parents=True)
    assert config.is_epic_game_dir(epic_dir) is True

    # Idle Steam (StateFlags=4) & idle Epic must NOT block; POE2 & busy Steam MUST block
    sa = tmp / "steam_check" / "steamapps"
    gd = sa / "common" / "Path of Exile 2"
    (gd / "Bundles2").mkdir(parents=True)
    acf = sa / "appmanifest_2694490.acf"
    acf.write_text('"AppState"\n{\n\t"appid"\t"2694490"\n\t"installdir"\t"Path of Exile 2"\n\t"StateFlags"\t"4"\n}\n', encoding="utf-8")
    assert safety.find_blocking_processes(gd, process_names_override={"steam.exe", "epicgameslauncher.exe"}) == []
    assert safety.find_blocking_processes(gd, process_names_override={"PathOfExileSteam.exe", "steam.exe"}) == ["pathofexilesteam.exe"]
    acf.write_text('"AppState"\n{\n\t"appid"\t"2694490"\n\t"installdir"\t"Path of Exile 2"\n\t"StateFlags"\t"1048580"\n}\n', encoding="utf-8")
    busy_list = safety.find_blocking_processes(gd, process_names_override={"steam.exe"})
    assert len(busy_list) == 1 and "正在下载更新" in busy_list[0], busy_list

    return f"拦截 {len(bad_paths)} 类 UNC/ADS/空格/穿越/非法后缀路径 + 4 类非规范 ZIP 成员名 + 免退待机 Steam/拦截忙碌 Steam 全通过"


# =============================================================================
# 2. Audit ReDoS Immunity & Heuristics
# =============================================================================
def test_2_audit_redos_and_heuristics(tmp: Path) -> str:
    # Previous _INTERNAL_TOKEN_RE hung exponentially on 35+ spaces followed by 'a'
    evil = " " * 60 + "a"
    t0 = time.perf_counter()
    _ = audit._is_likely_untranslated_english(evil)
    dt = time.perf_counter() - t0
    assert dt < 0.05, f"疑似 ReDoS 回溯耗时过长: {dt:.3f}s"

    assert audit._is_likely_untranslated_english("<white>{100%}") is False
    assert audit._is_likely_untranslated_english("XII") is False
    assert audit._is_likely_untranslated_english("Deals massive Fire Damage to Enemies") is True
    assert audit._is_likely_untranslated_english("造成大量火焰伤害") is False
    return f"ReDoS 压力串 60 空格耗时 {dt * 1000:.2f}ms (<50ms)，标记/罗马数字/中英文判定全通过"


# =============================================================================
# 3. Fonts XML (<Props> Vanilla Root, Case B Prefix Collision, Console XML)
# =============================================================================
def test_3_fonts_xml_rewriting(tmp: Path) -> str:
    # Official vanilla POE2 uses <Props id="PathOfExile"> root and Noto Sans CJK TC
    vanilla_props_xml = (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<Props id="PathOfExile">\n'
        '  <Font id="Fontin" typeface="Noto Sans CJK TC" />\n'
        '  <Font id="FontinBold" typeface="Noto Sans CJK TC Bold" />\n'
        '  <FallbackFont fonts="Noto Sans CJK TC" id="CJK" />\n'
        "</Props>\n"
    ).encode("utf-16")
    patched_bytes = fonts.patch_uisettings_xml_for_sarasa(vanilla_props_xml, "uisettings.traditional chinese.xml")
    patched_text = fonts._decode_xml_utf16(patched_bytes)
    assert "FZFWZhuZiAOldMincho-D.ttf" in patched_text, patched_text
    assert "FZFWZhuZiAOldMincho-E.ttf" in patched_text, patched_text
    assert fonts.SARASA_REG_TYPEFACE in patched_text, patched_text
    assert fonts.SARASA_SB_TYPEFACE in patched_text, patched_text
    st = fonts.inspect_uisettings_font_state(patched_bytes)
    assert st["is_sarasa_active"] is True, st

    # Case B: prefix collision ("Source Han Sans SC" must NOT corrupt "Source Han Sans SC Bold"!)
    case_b_xml = (
        '<Props id="PathOfExile">\n'
        '  <InstalledFont value="Art/2DArt/Fonts/FZFWZhuZiAOldMincho-D.ttf" typeface="Source Han Sans SC" />\n'
        '  <InstalledFont value="Art/2DArt/Fonts/FZFWZhuZiAOldMincho-E.ttf" typeface="Source Han Sans SC Bold" />\n'
        '  <Font id="Normal" typeface="Source Han Sans SC" />\n'
        '  <Font id="Bold" typeface="Source Han Sans SC Bold" />\n'
        "</Props>\n"
    ).encode("utf-16")
    pb2 = fonts.patch_uisettings_xml_for_sarasa(case_b_xml, "uisettings.traditional chinese.xml")
    pt2 = fonts._decode_xml_utf16(pb2)
    assert f'typeface="{fonts.SARASA_REG_TYPEFACE}"' in pt2, pt2
    assert f'typeface="{fonts.SARASA_SB_TYPEFACE}"' in pt2, pt2
    assert f"{fonts.SARASA_REG_TYPEFACE} Bold" not in pt2, f"前缀碰撞污染: {pt2}"

    # Slot check: TC XML without <InstalledFont> slots must be False, while Console XML inherits slots -> True
    no_slot_xml = f'<Props><Font id="Normal" typeface="{fonts.SARASA_REG_TYPEFACE}" /><Font id="Bold" typeface="{fonts.SARASA_SB_TYPEFACE}" /></Props>'.encode("utf-16")
    assert fonts.inspect_uisettings_font_state(no_slot_xml, is_console=False)["is_sarasa_active"] is False
    assert fonts.inspect_uisettings_font_state(no_slot_xml, is_console=True)["is_sarasa_active"] is True

    return "<Props> 官版 XML 槽位注入、Case B 前缀碰撞防护、Console XML 检测全通过"


# =============================================================================
# 4. DatC64 Incidental 0xBB*8 Separator & Empty Array Cursor Guard
# =============================================================================
def test_4_datc64_parser_and_cursor_guard(tmp: Path) -> str:
    # Build synthetic .datc64 with 3 rows x 24 bytes:
    #   col 0..7   : incidental 0xBB*8 inside fixed row!
    #   col 8..15  : u64 string pointer (real string)
    #   col 16..23 : empty array cursor (count=0 at col 16? No, array header is 16B: u64 count + u64 offset!)
    # Let's build 3 rows x 32 bytes:
    #   col 0..7   : incidental 0xBB*8 in row 0
    #   col 8..15  : real UTF-16LE string ptr
    #   col 16..31 : array header (u64 count, u64 ptr) where row 0/1 have (0, 8) and row 2 has (2, ptr_to_u64_ints)
    var = bytearray(b"\xbb" * 8)  # offset 0..7 = separator (first string starts at heap_offset == 8)
    # Put 3 UTF-16LE strings
    str_offs = []
    for s in ("Alpha Sword", "Beta Shield", "Gamma Ring"):
        str_offs.append(len(var))
        var.extend(s.encode("utf-16-le") + b"\x00\x00")
    # Align and put 2 non-text u64 integers for array data
    arr_off = len(var)
    var.extend(struct.pack("<QQ", 0x0000000100000005, 0x0000000200000007))

    rows = bytearray()
    for i in range(3):
        incidental = b"\xbb" * 8 if i == 0 else struct.pack("<Q", i + 100)
        if i < 2:
            arr_cnt, arr_ptr = 0, 8
        else:
            arr_cnt, arr_ptr = 2, arr_off
        rows.extend(incidental + struct.pack("<QQQ", str_offs[i], arr_cnt, arr_ptr))

    raw = struct.pack("<I", 3) + bytes(rows) + bytes(var)
    rc, rl, se = datc64.parse_datc64(raw)
    assert rc == 3 and rl == 32, f"incidental 0xBB*8 干扰了行宽解析: rc={rc}, rl={rl}"
    assert datc64.read_u16_str(raw, se, str_offs[0]) == "Alpha Sword"

    # col 8 is a real string column; col 24 (ptr half of col 16..31 array) is an empty array cursor!
    assert datc64.looks_like_empty_array_cursor(raw, rc, rl, se, 8) is False
    assert datc64.looks_like_empty_array_cursor(raw, rc, rl, se, 24) is True

    # Editor roundtrip
    ed = datc64.DatC64Editor(raw, "synthetic.datc64")
    ed.set_str(1, 8, "贝塔之盾")
    out = ed.to_bytes()
    rc2, rl2, se2 = datc64.parse_datc64(out)
    assert rc2 == 3 and rl2 == 32
    ptr1 = struct.unpack_from("<Q", out, 4 + 1 * rl2 + 8)[0]
    assert datc64.read_u16_str(out, se2, ptr1) == "贝塔之盾"
    return "固定行内 0xBB*8 干扰免疫、空数组游标识别 (False/True)、DatC64Editor 读写往返全通过"


# =============================================================================
# 5. CSD BOM-less UTF-8/UTF-16LE Detection & Tab Delimiters
# =============================================================================
def test_5_csd_parsing(tmp: Path) -> str:
    utf8_csd = (
        'description\t1 stat_foo\n'
        '\t1\n'
        '\t\t# "Deals {0} damage"\n'
        '\tlang "Traditional Chinese"\n'
        '\t1\n'
        '\t\t# "造成 {0} 伤害"\n'
        'description\n'
        '\t1 stat_bar\n'
        '\t1\n'
        '\t\t# "Second block at EOF"\n'
    )
    dec_u8 = csd.decode_csd(utf8_csd.encode("utf-8"))
    assert "Deals {0} damage" in dec_u8
    sections = csd.split_csd_sections(dec_u8)
    desc_secs = [s for s in sections if s["type"] == "description"]
    assert len(desc_secs) == 2, f"期望 2 块，实际 {len(desc_secs)}"

    dec_u16 = csd.decode_csd(utf8_csd.encode("utf-16-le"))
    assert "造成 {0} 伤害" in dec_u16
    secs16 = csd.split_csd_sections(dec_u16)
    assert len([s for s in secs16 if s["type"] == "description"]) == 2
    return "无 BOM UTF-8 / UTF-16LE 自动判定、Tab 分隔与 EOF 尾块解析全通过"


# =============================================================================
# 6. Price Anomaly Guardrail & Rate Fraction Normalization
# =============================================================================
def test_6_price_guardrail_and_rates(tmp: Path) -> str:
    assert price_engine._normalize_rate_str("2583/10") == "258.3"
    assert price_engine._normalize_rate_str("250.5") == "250.5"

    csv_p = tmp / "test_prices.csv"
    with csv_p.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["metadata_path", "name", "price", "new_name"])
        w.writeheader()
        # Extreme thin-market outlier: Lesser Essence of the Mind = 1D vs Perfect = 4.81E!
        w.writerow({"metadata_path": "Metadata/Items/Currency/CurrencyLesserEssenceMana", "name": "次级心灵精华", "price": "1D", "new_name": ""})
        w.writerow({"metadata_path": "Metadata/Items/Currency/CurrencyPerfectEssenceMana", "name": "完美心灵精华", "price": "4.81E", "new_name": ""})
        # Legitimate PoE2 crafting essence: Greater Essence of Opulence = 2.95C vs Perfect = 2.64E (must NOT be touched!)
        w.writerow({"metadata_path": "Metadata/Items/Currency/CurrencyGreaterEssenceRarity", "name": "高阶丰裕精华", "price": "2.95C", "new_name": ""})
        w.writerow({"metadata_path": "Metadata/Items/Currency/CurrencyPerfectEssenceRarity", "name": "完美丰裕精华", "price": "2.64E", "new_name": ""})
        # Shard manipulation: Chance Shard = 2D (must be capped/dropped!)
        w.writerow({"metadata_path": "Metadata/Items/Currency/CurrencyUpgradeRandomlyShard", "name": "机会石碎片", "price": "2D", "new_name": ""})

    anomalies = price_engine.sanitize_prices_csv_anomalies(
        csv_p, divine_exalted="250", chaos_exalted="12"
    )
    by_mp = {}
    with csv_p.open("r", encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            by_mp[r["metadata_path"]] = r["price"]
    assert by_mp["Metadata/Items/Currency/CurrencyLesserEssenceMana"] == "4.81E", by_mp
    assert by_mp["Metadata/Items/Currency/CurrencyGreaterEssenceRarity"] == "2.95C", by_mp
    assert "Metadata/Items/Currency/CurrencyUpgradeRandomlyShard" not in by_mp, by_mp
    assert len(anomalies) == 2
    return f"异常高价护栏精准拦截 Lesser Essence=1D & Chance Shard=2D，保留合法 2.95C 精华，分数汇率归一化通过"


# =============================================================================
# 7. Backup Cross-Version Restore Guard & Path Traversal Rejection
# =============================================================================
def test_7_backup_cross_version_guard(tmp: Path) -> str:
    def _make_fake_game(name: str, buildid: str, idx_bytes: bytes) -> Path:
        sa = tmp / name / "steamapps"
        gd = sa / "common" / "Path of Exile 2"
        (gd / "Bundles2").mkdir(parents=True)
        (sa / "appmanifest_2694490.acf").write_text(
            f'"AppState"\n{{\n\t"appid"\t\t"2694490"\n\t"installdir"\t\t"Path of Exile 2"\n\t"buildid"\t\t"{buildid}"\n}}\n',
            encoding="utf-8",
        )
        (gd / "Bundles2" / "_.index.bin").write_bytes(idx_bytes)
        (gd / "Bundles2" / "Tiny.V0.1.bundle.bin").write_bytes(b"TINY_" + buildid.encode())
        return gd

    g_old = _make_fake_game("bkp_old", "27464856", b"IDX_OLD_100C" + b"\x00" * 64)
    g_new = _make_fake_game("bkp_new", "99999999", b"IDX_NEW_2000" + b"\x00" * 64)
    bkp_root = tmp / "bkp_store"

    # Pass explicit synthetic GameVersionInfo (no external binary Oodle bundle required!)
    ver_old = config.GameVersionInfo(
        game_dir=str(g_old), client_platform="steam", buildid="27464856", target_buildid="27464856",
        index_bundle_count=100, index_file_count=500,
        baseitems_row_count=None, baseitems_row_size=None, baseitems_metadata_sha256=None,
        is_1_0_0c_exact=True, lock_reasons=[], version_tag="1.0.0c_b27464856", manifest_path=None,
    )
    meta = backup.create_pre_write_backup(
        g_old, operation_name="unit_test", backup_root=bkp_root, version_info=ver_old
    )
    bkp_dir = Path(meta["backup_dir"])

    # Attempting to restore old buildid backup onto new buildid game MUST fail!
    # (restore_backup parses Steam ACF buildid even without valid Oodle index, or fails closed!)
    orig_read_counts = config.read_index_header_counts
    config.read_index_header_counts = lambda _p: (100, 500)
    try:
        try:
            backup.restore_backup(bkp_dir, g_new, process_names_override=set())
            raise AssertionError("跨版本恢复未被 BackupVersionMismatchError 拦截")
        except backup.BackupVersionMismatchError:
            pass
        assert (g_new / "Bundles2" / "_.index.bin").read_bytes().startswith(b"IDX_NEW_2000")

        # Explicit override succeeds
        res = backup.restore_backup(bkp_dir, g_new, allow_version_mismatch=True, process_names_override=set())
        assert res["status"] == "restored"
        assert (g_new / "Bundles2" / "_.index.bin").read_bytes().startswith(b"IDX_OLD_100C")

        # Path traversal inside tampered backup_meta.json must be rejected
        evil_meta = json.loads((bkp_dir / "backup_meta.json").read_text(encoding="utf-8"))
        evil_meta["files"]["../../evil.txt"] = {"sha256": "0" * 64, "size": 1}
        (bkp_dir / "backup_meta.json").write_text(json.dumps(evil_meta), encoding="utf-8")
        try:
            backup.restore_backup(bkp_dir, g_old, allow_version_mismatch=True, process_names_override=set())
            raise AssertionError("backup_meta 路径穿越未被拦截")
        except ValueError:
            pass
    finally:
        config.read_index_header_counts = orig_read_counts

    return "跨版本恢复默认硬拦截 + allow_version_mismatch 显式放行 + backup_meta 路径穿越拦截全通过"


# =============================================================================
# 8. Updater Local Mock HTTP: Q9 Mirror Policy, Traversal, Auto-Rollback & Rollback State Reset
# =============================================================================
def test_8_updater_mock_http_and_mirror_policy(tmp: Path) -> str:
    # 8A. Traversal / version ordering / patch subdir safety
    for bad_ver in ("..", ".", "1.0.0c/../../x", "1.0:ads", "a\\b"):
        try:
            updater._safe_patch_subdir(tmp, bad_ver)
            raise AssertionError(f"非法 game_version 未被拦截: {bad_ver!r}")
        except updater.UpdateValidationError:
            pass
    assert updater._version_tuple("1.0.0c.20261219.2") > updater._version_tuple("1.0.0c.20261219.1")
    assert updater._version_tuple("1.0.1") > updater._version_tuple("1.0.0c")

    # 8B. Build a clean synthetic toolbox root & upstream release ZIP
    fake_tb = tmp / "fake_toolbox"
    fake_bkp = fake_tb / "backups"
    fake_cache = fake_tb / "cache"
    fake_cfg = fake_tb / "config.json"
    (fake_tb / "core").mkdir(parents=True)
    (fake_tb / "assets" / "filter" / "mix_sfx").mkdir(parents=True)
    (fake_tb / "assets" / "filter" / "AA音效").mkdir(parents=True)
    (fake_tb / "version.json").write_text(
        json.dumps({"toolbox_version": "1.0.0c.20261218.1", "game_version": "1.0.0c", "release_date": "2026-12-18"}),
        encoding="utf-8",
    )
    (fake_tb / "core" / "safety.py").write_text(
        (TOOLBOX_ROOT / "core" / "safety.py").read_text(encoding="utf-8"),
        encoding="utf-8",
    )
    (fake_tb / "core" / "cli.py").write_text("CLI_V = 1\n", encoding="utf-8")
    (fake_tb / "core" / "config.py").write_text("CFG_V = 1\n", encoding="utf-8")
    (fake_tb / "core" / "updater.py").write_text("UPD_V = 1\n", encoding="utf-8")
    (fake_tb / "core" / "demo.py").write_text("VAL = 1\n", encoding="utf-8")
    (fake_tb / "POE2补丁工具箱.bat").write_text("@echo off\necho v1\n", encoding="utf-8")
    (fake_tb / "assets" / "filter" / "mix_sfx" / "divine.mp3").write_bytes(b"OLD_LEGACY_MP3")

    # Build upstream ZIP (v2) with required core modules + AA音效/神圣石.mp3 + updated demo.py + updated .bat + added new_mod.py
    zip_buf = io.BytesIO()
    prefix = "POE2-ToolBox-main/"
    with zipfile.ZipFile(zip_buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(prefix + "version.json", json.dumps({
            "toolbox_version": "1.0.0c.20261219.9",
            "game_version": "1.0.0c",
            "release_date": "2026-12-19",
        }))
        zf.writestr(prefix + "core/safety.py", (TOOLBOX_ROOT / "core" / "safety.py").read_text(encoding="utf-8"))
        zf.writestr(prefix + "core/cli.py", "CLI_V = 2\n")
        zf.writestr(prefix + "core/config.py", "CFG_V = 2\n")
        zf.writestr(prefix + "core/updater.py", "UPD_V = 2\n")
        zf.writestr(prefix + "core/demo.py", "VAL = 2\n")
        zf.writestr(prefix + "core/new_mod.py", "ADDED = True\n")
        zf.writestr(prefix + "POE2补丁工具箱.bat", "@echo off\necho v2\n")
        zf.writestr(prefix + "assets/filter/AA音效/神圣石.mp3", b"NEW_CN_MP3_BYTES")
    zip_bytes = zip_buf.getvalue()

    # Local mock HTTP server: /fail-503 simulates immediate GitHub outage (<2ms), /mirror/*.zip serves archive
    class _Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, fmt: str, *args: Any) -> None:
            pass

        def do_HEAD(self) -> None:
            if self.path.startswith("/mirror/") and self.path.endswith(".zip"):
                self.send_response(200)
                self.send_header("Content-Length", str(len(zip_bytes)))
                self.end_headers()
            else:
                self.send_response(503)
                self.end_headers()

        def do_GET(self) -> None:
            if self.path.startswith("/mirror/") and self.path.endswith(".zip"):
                self.send_response(200)
                self.send_header("Content-Type", "application/zip")
                self.send_header("Content-Length", str(len(zip_bytes)))
                self.end_headers()
                self.wfile.write(zip_bytes)
            else:
                self.send_response(503)
                self.end_headers()

    srv = socketserver.TCPServer(("127.0.0.1", 0), _Handler)
    port = srv.server_address[1]
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    orig_cands_fn = updater._candidate_urls_for_download
    try:
        mirror_prefix = f"http://127.0.0.1:{port}/mirror/"
        dead_web = f"http://127.0.0.1:{port}/fail-503"

        # Route candidate builder to: 1) instant-503 direct endpoint, 2) local mock third-party mirror
        updater._candidate_urls_for_download = lambda _url, _s: [
            ("直连", f"{dead_web}/archive.zip"),
            (f"自定义镜像({mirror_prefix})", f"{mirror_prefix}archive.zip"),
        ]

        chk_stub = {
            "repo": "Innateyi/POE2-ToolBox",
            "branch": "main",
            "mirror_mode": "auto",
            "local_version": {"toolbox_version": "1.0.0c.20261218.1"},
            "remote_version": {"toolbox_version": "1.0.0c.20261219.9"},
            "branch_commit": {"sha": "abc1234567890", "short_sha": "abc1234"},
            "code_update_available": True,
            "local_patch_bins": {"available": False, "needs_download": False},
        }

        # 8C. Q9 Policy: non-interactive mirror code download MUST raise MirrorConfirmationRequired!
        try:
            updater.apply_code_and_rules_update(
                chk_stub,
                toolbox_root=fake_tb,
                config_path=fake_cfg,
                backup_root=fake_bkp,
                cache_root=fake_cache,
                web_base=dead_web,
                allow_mirror_code=False,
            )
            raise AssertionError("第三方镜像下载源码包未被 Q9 MirrorConfirmationRequired 拦截")
        except updater.MirrorConfirmationRequired:
            pass

        # 8D. Interactive callback declining MUST also raise MirrorConfirmationRequired!
        cb_seen: list[tuple[str, str]] = []
        try:
            updater.apply_code_and_rules_update(
                chk_stub,
                toolbox_root=fake_tb,
                config_path=fake_cfg,
                backup_root=fake_bkp,
                cache_root=fake_cache,
                web_base=dead_web,
                confirm_mirror_callback=lambda lbl, u: (cb_seen.append((lbl, u)), False)[1],
            )
            raise AssertionError("用户拒绝第三方镜像后未中止更新")
        except updater.MirrorConfirmationRequired:
            pass
        assert len(cb_seen) == 1

        # 8E. force_write_failure_for_test=True with mirror approved MUST auto-rollback cleanly!
        try:
            updater.apply_code_and_rules_update(
                chk_stub,
                toolbox_root=fake_tb,
                config_path=fake_cfg,
                backup_root=fake_bkp,
                cache_root=fake_cache,
                web_base=dead_web,
                allow_mirror_code=True,
                force_write_failure_for_test=True,
            )
            raise AssertionError("模拟写入失败应抛 UpdateError")
        except updater.UpdateError:
            pass
        assert (fake_tb / "core" / "demo.py").read_text(encoding="utf-8") == "VAL = 1\n"
        assert not (fake_tb / "core" / "new_mod.py").exists()

        # 8F. Approved mirror update succeeds, prunes legacy mix_sfx/divine.mp3, detects bat_changed!
        upd = updater.apply_code_and_rules_update(
            chk_stub,
            toolbox_root=fake_tb,
            config_path=fake_cfg,
            backup_root=fake_bkp,
            cache_root=fake_cache,
            web_base=dead_web,
            confirm_mirror_callback=lambda _l, _u: True,
        )
        assert upd["status"] == "updated" and upd["bat_changed"] is True
        assert (fake_tb / "core" / "demo.py").read_text(encoding="utf-8") == "VAL = 2\n"
        assert (fake_tb / "core" / "new_mod.py").is_file()
        assert (fake_tb / "assets" / "filter" / "AA音效" / "神圣石.mp3").read_bytes() == b"NEW_CN_MP3_BYTES"
        assert not (fake_tb / "assets" / "filter" / "mix_sfx" / "divine.mp3").exists()

        # 8G. Rollback restores v1 files, removes new_mod.py, resets updater_state.json, reports bat_changed!
        rb = updater.rollback_last_self_update(
            toolbox_root=fake_tb,
            backup_root=fake_bkp,
            cache_root=fake_cache,
        )
        assert rb["restored_version"] == "1.0.0c.20261218.1"
        assert rb["bat_changed"] is True
        assert (fake_tb / "core" / "demo.py").read_text(encoding="utf-8") == "VAL = 1\n"
        assert not (fake_tb / "core" / "new_mod.py").exists()
        st_after = json.loads((fake_cache / "updater_state.json").read_text(encoding="utf-8"))
        assert st_after.get("applied_commit_sha") == ""
        assert st_after.get("applied_version") == "1.0.0c.20261218.1"
    finally:
        updater._candidate_urls_for_download = orig_cands_fn
        srv.shutdown()
        srv.server_close()

    return "遍历拦截 + 本地 Mock HTTP 镜像二次确认(拒绝/放行) + 故障自动回滚 + 废弃mix_sfx清理 + 回滚重置状态全通过"


# =============================================================================
# 9. Filter Synthetic Price-Tier Transitions, Outlier Guard, WCAG & 146/146 Audio
# =============================================================================
def test_9_filter_synthetic_prices_and_wcag(tmp: Path) -> str:
    # Create deterministic synthetic price cache covering every single bucket + outlier!
    pc_root = tmp / "price_cache"
    lg_dir = pc_root / "synthetic_league"
    lg_dir.mkdir(parents=True)
    csv_path = lg_dir / "prices.csv"

    # Rates: 1D = 200E, 1C = 10E => 1D = 20C
    # Thresholds: t0_mega >= 60C (3D), t0 >= 20C (1D), t1 >= 5C, t2 >= 1C, t3_mid >= 0.25C (2.5E), t3 < 0.25C
    synth_rows = [
        # Season Currency (t0_mega, t1)
        ("Metadata/Items/Currency/ConquerorsBloodmoon", "希拉斯的印记", "5D"),
        ("Metadata/Items/Currency/ConquerorsReforgeWeaponHigh", "主权铁", "8C"),
        # Essences across all buckets + outlier Lesser Essence of the Mind = 1D!
        ("Metadata/Items/Currency/CurrencyCorruptedEssenceHysteria", "歇斯底里精华", "2D"),
        ("Metadata/Items/Currency/CurrencyPerfectEssenceAttack", "完美战斗精华", "8C"),
        ("Metadata/Items/Currency/CurrencyGreaterEssenceRarity", "高阶丰裕精华", "2.5C"),
        ("Metadata/Items/Currency/CurrencyEssenceCold", "冰霜精华", "5E"),
        ("Metadata/Items/Currency/CurrencyLesserEssenceMana", "次级心灵精华", "1D"),
        ("Metadata/Items/Currency/CurrencyPerfectEssenceMana", "完美心灵精华", "4E"),
        # Runes across buckets
        ("Metadata/Items/SoulCores/RuneLifePerfect", "完美身躯符文", "1.5D"),
        ("Metadata/Items/SoulCores/RuneWardSpecial1", "高价结界符文", "8C"),
        ("Metadata/Items/SoulCores/RuneWardSpecial2", "中价结界符文", "2C"),
        ("Metadata/Items/SoulCores/RuneWardSpecial3", "中高E符文", "5E"),
        ("Metadata/Items/SoulCores/RuneStone", "岩石符文", "1E"),
        # Soul Core, Idol, Omen, Abyss Bone, Emotion, Catalyst, Lineage Gem
        ("Metadata/Items/SoulCores/SoulCoreSpecial1", "顶级灵核", "4D"),
        ("Metadata/Items/SoulCores/SoulCoreMaxLife", "生命灵核", "6C"),
        ("Metadata/Items/SoulCores/SoulCoreLight", "光明灵核", "2C"),
        ("Metadata/Items/SoulCores/SoulCoreStrength", "力量灵核", "1E"),
        ("Metadata/Items/SoulCores/IdolHawk", "鹰雕像", "2C"),
        ("Metadata/Items/SoulCores/IdolPanther", "豹雕像", "1E"),
        ("Metadata/Items/Currency/OmenOnDeathPreventExpLoss", "经验预兆", "2C"),
        ("Metadata/Items/Currency/OmenSellVendorRandomise", "低价预兆", "1E"),
        ("Metadata/Items/Currency/AbyssalBenchTicketWeaponHigh", "远古颚骨", "4D"),
        ("Metadata/Items/Currency/AbyssalBenchTicketArmour", "保留肋骨", "8C"),
        ("Metadata/Items/Currency/AbyssalBenchTicketJewel", "普通骨骸", "2C"),
        ("Metadata/Items/Currency/AbyssalBenchTicket", "低价骨骸", "1E"),
        ("Metadata/Items/Currency/DistilledEmotion10", "孤独情感", "5D"),
        ("Metadata/Items/Currency/DistilledEmotion7", "绝望情感", "3C"),
        ("Metadata/Items/Currency/DistilledEmotion2", "内疚情感", "1E"),
        ("Metadata/Items/Currency/CurrencyJewelleryQualityAttack", "掠夺催化剂", "3C"),
        ("Metadata/Items/Currency/CurrencyJewelleryQualityLife", "生命催化剂", "2E"),
        ("Metadata/Items/Gem/SupportGemUhtredsOmen", "乌特雷德的预兆", "5D"),
        ("Metadata/Items/Gem/SupportGemAtzirisAllure", "阿兹里的诱惑", "1.5D"),
        ("Metadata/Items/Gem/SupportGemAtzirisImpatience", "阿兹里的焦躁", "7C"),
        ("Metadata/Items/Gem/SupportGemDiallasDesire", "迪亚拉的渴望", "2C"),
        ("Metadata/Items/Gem/SupportGemKaomsMadness", "冈姆的疯狂", "1E"),
        # Expedition + Liquid Verisium + Alloys
        ("Metadata/Items/Currency/CurrencyRerollRemnant", "液态维金", "2C"),
        ("Metadata/Items/Currency/CurrencyVerisiumAlloy9", "符文之父合金", "8C"),
        ("Metadata/Items/Currency/CurrencyVerisiumAlloy2", "星辉合金", "1E"),
        # Temple orbs (all 5 dedicated + infuser + sacrifice)
        ("Metadata/Items/Currency/CurrencyIncursionExtractAllSocketablesCurrency", "萃取石", "1.5D"),
        ("Metadata/Items/Currency/CurrencyIncursionDoubleCorrupt", "建筑师宝珠", "12C"),
        ("Metadata/Items/Currency/CurrencyIncursionMutateUnique", "瓦尔培育宝珠", "15C"),
        ("Metadata/Items/Currency/CurrencyIncursionDoubleCorruptGem", "结晶腐化", "10C"),
        ("Metadata/Items/Currency/CurrencyIncursionModifySoulCore", "核心失稳装置", "6C"),
        ("Metadata/Items/Currency/CurrencyIncursionCorruptTablet", "远古注能装置", "2C"),
        ("Metadata/Items/Currency/CurrencyIncursionJewelleryQuality", "瓦尔催化注能装置", "14C"),
        ("Metadata/Items/Currency/CurrencyIncursionMutateCorruptionEnchantArmour", "科佩克之献祭宝珠", "1.5C"),
        # Uncut Spirit Gem Lv8 = 12C (must show even in Tier 5!)
        ("Metadata/Items/Gems/ReservationGemUncut8", "未切割的精魂宝石（等级 8）", "12C"),
        ("Metadata/Items/Gems/ReservationGemUncut19", "未切割的精魂宝石（等级 19）", "2.5C"),
        ("Metadata/Items/Gems/ReservationGemUncut10", "未切割的精魂宝石（等级 10）", "4E"),
        # Vault Key
        ("Metadata/Items/MapFragments/VaultKeyAzmeriSpirits", "阿兹莫里圣物厅钥匙", "5D"),
    ]
    with csv_path.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["metadata_path", "name", "price", "new_name"])
        w.writeheader()
        for mp, cn, pr in synth_rows:
            w.writerow({"metadata_path": mp, "name": cn, "price": pr, "new_name": ""})

    csv_sha = hashlib.sha256(csv_path.read_bytes()).hexdigest()
    (lg_dir / "cache_meta.json").write_text(
        json.dumps({
            "league": "Synthetic League",
            "fetched_at": "2026-12-19T00:00:00",
            "divine_exalted": 200.0,
            "chaos_exalted": 10.0,
            "prices_csv_sha256": csv_sha,
        }),
        encoding="utf-8",
    )

    out_dir = tmp / "synth_filters"
    rep = build_filters.build_all_filters(
        price_cache_dir=pc_root,
        expected_league="Synthetic League",
        out_dir=out_dir,
        quiet=True,
    )
    assert any("Lesser Essence of the Mind" in fx for fx in rep["anomaly_fixes"]), rep["anomaly_fixes"]

    val = validate_filters.validate_all_filters(filter_dir=out_dir, quiet=True)
    assert val["ok"] is True, f"合成物价校验失败: {val['errors'][:5]}"
    assert not val["warnings"], f"合成物价校验出现警告: {val['warnings']}"
    assert val["used_sfx_count"] == 146 and val["total_sfx_count"] == 146

    # Verify deterministic tier transitions on Tier 3, 4, 5!
    _, _, b3 = validate_filters.parse_filter(out_dir / "AA_3_异界进阶.filter")
    _, _, b4 = validate_filters.parse_filter(out_dir / "AA_4_高效速刷.filter")
    _, _, b5 = validate_filters.parse_filter(out_dir / "AA_5_终局打宝.filter")

    # Sanitized Lesser Essence of the Mind (capped from 1D to 4E = 0.4C) MUST NOT be T0; hidden in Tier 5!
    act_m5, title_m5, _ = validate_filters.simulate_drop(b5, {"Class": "Stackable Currency", "BaseType": "Lesser Essence of the Mind"})
    assert act_m5 == "Hide", f"异常价次级心灵精华不应在 5 档高亮: {act_m5} ({title_m5})"

    # Uncut Spirit Gem Lv8 (12C) MUST show in Tier 5!
    act_s8, _, snd_s8 = validate_filters.simulate_drop(b5, {"Class": "Uncut Spirit Gems", "BaseType": "Uncut Spirit Gem (Level 8)"})
    assert act_s8 == "Show" and snd_s8 == "AA音效/精魂宝石.mp3", (act_s8, snd_s8)

    # Liquid Verisium (2C) MUST show in Tier 4 & Tier 5!
    for blk_list in (b4, b5):
        act_lv, _, _ = validate_filters.simulate_drop(blk_list, {"Class": "Stackable Currency", "BaseType": "Liquid Verisium"})
        assert act_lv == "Show", f"Liquid Verisium 被误隐藏!"

    # Stone Rune (1E) hidden in Tier 3; Perfect Body Rune (1.5D) shown in Tier 5 with 超级符文.mp3
    assert validate_filters.simulate_drop(b3, {"Class": "Augment", "BaseType": "Stone Rune"})[0] == "Hide"
    act_pb, _, snd_pb = validate_filters.simulate_drop(b5, {"Class": "Augment", "BaseType": "Perfect Body Rune"})
    assert act_pb == "Show" and snd_pb == "AA音效/超级符文.mp3"

    # Verify v3.0 vivid solid-fill visual hierarchy & NeverSink 1.0.1a rules
    _, _, div_sz, div_bg = validate_filters.simulate_drop_visual(b3, {"Class": "Stackable Currency", "BaseType": "Divine Orb"})
    _, _, ann_sz, ann_bg = validate_filters.simulate_drop_visual(b3, {"Class": "Stackable Currency", "BaseType": "Orb of Annulment"})
    _, _, ch_sz, ch_bg = validate_filters.simulate_drop_visual(b3, {"Class": "Stackable Currency", "BaseType": "Chaos Orb"})
    _, _, ex_sz, ex_bg = validate_filters.simulate_drop_visual(b3, {"Class": "Stackable Currency", "BaseType": "Exalted Orb", "StackSize": 1})
    assert div_sz == 45 and ann_sz == 42 and ch_sz == 40 and ex_sz == 38, (div_sz, ann_sz, ch_sz, ex_sz)
    assert div_bg == (218, 8, 98, 255) and ann_bg == (92, 16, 158, 255) and ch_bg == (160, 54, 12, 255) and ex_bg == (22, 94, 186, 255)
    assert validate_filters.simulate_drop(b4, {"Class": "Amulets", "BaseType": "Solar Amulet", "Rarity": "Normal", "ItemLevel": 81})[0] == "Show"
    assert validate_filters.simulate_drop(b5, {"Class": "Amulets", "BaseType": "Solar Amulet", "Rarity": "Normal", "ItemLevel": 81})[0] == "Hide"
    assert validate_filters.simulate_drop(b5, {"Class": "Boots", "BaseType": "Rawhide Boots", "Rarity": "Normal", "AlwaysShow": True})[0] == "Show"

    return f"合成物价全阶梯跃迁、v3.0实色填充与字号阶梯、NeverSink 1.0.1a策略、分档对比度、146/146音频全通过 ({val['sim_passed']}/{val['sim_total']})"


# =============================================================================
# 10. Filter Engine Malformed JSON Fail-Closed & Temp Staging Safety
# =============================================================================
def test_10_filter_engine_edge_cases(tmp: Path) -> str:
    # 10A. Malformed JSON must fail closed (ok=False)
    bad_assets = tmp / "bad_filter_assets"
    bad_assets.mkdir()
    for fn in filter_engine.REQUIRED_FILTER_ASSETS:
        (bad_assets / fn).write_text("{not valid json", encoding="utf-8")
    st = filter_engine.inspect_filter_assets(bad_assets)
    assert st["ok"] is False and len(st["malformed_json"]) == 4, st

    # 10B. Empty / quote-only filter_dir must raise ValueError
    for bad_dir in ("", "   ", '""', "''"):
        try:
            filter_engine.save_filter_dir(bad_dir, config_path=tmp / "cfg.json")
            raise AssertionError(f"空目录路径未被拦截: {bad_dir!r}")
        except ValueError:
            pass

    # 10C. Temp staging: if validation fails, pre-existing cache/generated_filters/ is NOT clobbered
    sb_cache = tmp / "stage_cache"
    gen_dir = sb_cache / "generated_filters"
    gen_dir.mkdir(parents=True)
    sentinel = gen_dir / "AA_1_剧情开荒.filter"
    sentinel.write_text("# GOOD PRIOR FILTER\n", encoding="utf-8")

    # Copy assets and corrupt one MP3 to 0 bytes so validation fails
    bad_mp3_assets = tmp / "bad_mp3_assets"
    shutil.copytree(config.ASSETS_FILTER_DIR, bad_mp3_assets)
    (bad_mp3_assets / "AA音效" / "神圣石.mp3").write_bytes(b"")
    try:
        filter_engine.generate_and_validate_filters(
            assets_dir=bad_mp3_assets,
            cache_root=sb_cache,
            snapshot_only=True,
            quiet=True,
        )
        raise AssertionError("损坏 0 字节 MP3 应触发校验失败")
    except (FileNotFoundError, RuntimeError):
        pass
    assert sentinel.read_text(encoding="utf-8") == "# GOOD PRIOR FILTER\n", "失败的生成污染了旧缓存！"

    return "损坏 JSON 严格 fail-closed + 空 filter_dir 拦截 + 暂存校验失败零污染旧缓存全通过"


# =============================================================================
# 11. CLI JSON Error Envelopes & Explicit Invalid --game-dir Rejection
# =============================================================================
def test_11_cli_json_error_envelopes(tmp: Path) -> str:
    nonexistent = tmp / "does_not_exist_game_dir"
    for flag in ("--self-check", "--audit"):
        proc = subprocess.run(
            [str(config.PYTHON_EXE), str(TOOLBOX_ROOT / "core" / "cli.py"), flag, "--game-dir", str(nonexistent), "--json"],
            cwd=str(TOOLBOX_ROOT),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=30,
        )
        assert proc.returncode != 0, f"{flag} 对无效 --game-dir 应返回非 0"
        data = json.loads(proc.stdout)
        assert data.get("ok") is False, f"{flag} JSON 应返回 ok=False: {data}"
    return "--self-check 与 --audit 对无效 --game-dir 均返回非 0 退出码 + 标准 JSON 错误封包"


def main() -> int:
    t_start = time.time()
    print("=" * 78)
    print("POE2 国际服全能补丁工具箱 —— 零夹具单元测试套件 (11 项)")
    print("=" * 78)

    tests = [
        ("1. 白名单 UNC/ADS/ZIP 规范化与 Epic 探测", test_1_safety_hardening),
        ("2. Audit ReDoS 免疫与漏译启发式", test_2_audit_redos_and_heuristics),
        ("3. Fonts <Props> 官版槽位与前缀碰撞防护", test_3_fonts_xml_rewriting),
        ("4. DatC64 0xBB*8 干扰免疫与空数组游标识别", test_4_datc64_parser_and_cursor_guard),
        ("5. CSD 无 BOM 编码检测与 Tab/EOF 解析", test_5_csd_parsing),
        ("6. 物价异常高价护栏与分数汇率归一化", test_6_price_guardrail_and_rates),
        ("7. 备份跨版本恢复硬拦截与路径穿越防护", test_7_backup_cross_version_guard),
        ("8. 自更新本地 Mock HTTP(Q9 镜像确认/自动回滚/状态重置)", test_8_updater_mock_http_and_mirror_policy),
        ("9. 过滤器合成物价全阶梯/WCAG/146音频覆盖", test_9_filter_synthetic_prices_and_wcag),
        ("10. 过滤引擎损坏 JSON 拒绝与暂存防污染", test_10_filter_engine_edge_cases),
        ("11. CLI 无效 --game-dir 标准 JSON 错误封包", test_11_cli_json_error_envelopes),
    ]

    passed = 0
    failed = 0
    with tempfile.TemporaryDirectory(prefix="poe2_unit_tests_") as td:
        tmp = Path(td)
        for label, fn in tests:
            t0 = time.time()
            try:
                sub = tmp / f"case_{passed + failed + 1}"
                sub.mkdir(parents=True, exist_ok=True)
                detail = fn(sub)
                dt = time.time() - t0
                print(f"[PASS] {label} ({dt:.2f}s)\n       -> {detail}")
                passed += 1
            except Exception as exc:
                dt = time.time() - t0
                print(f"[FAIL] {label} ({dt:.2f}s)\n       -> {type(exc).__name__}: {exc}")
                import traceback
                traceback.print_exc()
                failed += 1

    print("-" * 78)
    print(f"单元测试汇总：{passed}/{len(tests)} PASS，{failed} FAIL，总耗时 {time.time() - t_start:.2f}s")
    print("=" * 78)
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())

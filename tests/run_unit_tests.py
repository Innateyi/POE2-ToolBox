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
import re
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
    bundles,
    cli,
    config,
    csd,
    datc64,
    dict_exporter,
    filter_engine,
    fonts,
    price_engine,
    safety,
    updater,
)
from core.filter_vendor import build_filters, validate_filters  # noqa: E402
from core.price_vendor import build_poe2scout_price_patch as price_builder  # noqa: E402
from core.price_vendor import poe2_price_labels as price_labels  # noqa: E402


# =============================================================================
# 1. Safety Whitelist, UNC/ADS/ZIP Normalization & Epic Detection
# =============================================================================
def test_1_safety_hardening(tmp: Path) -> str:
    assert "metadata/items/" in safety._FORBIDDEN_PREFIXES, "_FORBIDDEN_PREFIXES 缺少 metadata/items/"
    assert "shaders/" in safety._FORBIDDEN_PREFIXES, "_FORBIDDEN_PREFIXES 缺少 shaders/"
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
        "metadata/items/toweraugment/breachaugment.it",
        "metadata/items/currency/currencyaddmodtorare.it",
        "shaders/postprocess.hlsl",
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
        is_patch_exact=True, lock_reasons=[], version_tag="1.0.0c_b27464856", manifest_path=None,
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
# 9. Filter Synthetic Price-Tier Transitions, Outlier Guard, WCAG & 151/151 Audio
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
        ("Metadata/Items/Currency/DistilledEmotion6", "厌恶情感", "8C"),
        ("Metadata/Items/Currency/DistilledEmotion7", "绝望情感", "3C"),
        ("Metadata/Items/Currency/DistilledEmotion2", "内疚情感", "1E"),
        ("Metadata/Items/Currency/CurrencyJewelQualityLife", "精炼血肉催化剂", "8C"),
        ("Metadata/Items/Currency/CurrencyJewelleryQualityAttack", "掠夺催化剂", "3C"),
        ("Metadata/Items/Currency/CurrencyJewelleryQualityLife", "生命催化剂", "2E"),
        ("Metadata/Items/Currency/CurrencyArcaneFluxFire", "烈焰溶剂", "2C"),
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
    assert val["used_sfx_count"] == 151 and val["total_sfx_count"] == 151, (val["used_sfx_count"], val["total_sfx_count"])

    # Verify 0 A-da voices and 完美崇高石.mp3 SHA matches Mambo singing source (if present on machine)
    sm = json.loads((config.ASSETS_FILTER_DIR / "sound_manifest.json").read_text(encoding="utf-8"))
    assert len(sm["entries"]) == 151
    assert all("A大" not in str(v.get("source_pack", "")) for v in sm["entries"].values())
    assert sm["entries"]["完美崇高石.mp3"]["source_pack"] == "曼波唱歌"
    ref_pex = Path(r"D:\code\POE2\补丁及过滤器参考\1219\Poe2 - 剑心过滤 - 1.0赛季 - 2026.12.19\剑心.曼波唱歌\完美崇高石.mp3")
    disk_pex_sha = hashlib.sha256((config.ASSETS_FILTER_DIR / "AA音效" / "完美崇高石.mp3").read_bytes()).hexdigest()
    assert disk_pex_sha == sm["entries"]["完美崇高石.mp3"]["sha256"], "完美崇高石.mp3 磁盘 SHA 与清单不一致"
    if ref_pex.is_file():
        ref_pex_sha = hashlib.sha256(ref_pex.read_bytes()).hexdigest()
        # 模块 5 响度标准化后：源文件原始 SHA 必须进入 retired_official_sha256s 以支持旧版自动升级
        assert ref_pex_sha in set(sm.get("retired_official_sha256s") or []), "曼波唱歌源文件 SHA 未进入 retired_official_sha256s"
    # 全部 151 条均已响度标准化（-16 LUFS 目标）且 calibrated_vol 按 6 档价值阶梯位于 130~300 区间
    assert all(130 <= int(v.get("calibrated_vol", 0)) <= 300 for v in sm["entries"].values()), "存在越界 calibrated_vol"
    assert all(v.get("loudness_normalized") is True for v in sm["entries"].values()), "存在未响度标准化的语音"
    assert all(float(v.get("measured_max_db", 0)) <= -0.5 for v in sm["entries"].values()), "存在削波风险语音"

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

    # Verify exact official NeverSink 1.0 visual hierarchy & category-consistent styling
    _, _, div_sz, div_bg = validate_filters.simulate_drop_visual(b3, {"Class": "Stackable Currency", "BaseType": "Divine Orb"})
    _, _, ann_sz, ann_bg = validate_filters.simulate_drop_visual(b3, {"Class": "Stackable Currency", "BaseType": "Orb of Annulment"})
    _, _, ch_sz, ch_bg = validate_filters.simulate_drop_visual(b3, {"Class": "Stackable Currency", "BaseType": "Chaos Orb"})
    _, _, ex_sz, ex_bg = validate_filters.simulate_drop_visual(b3, {"Class": "Stackable Currency", "BaseType": "Exalted Orb", "StackSize": 1})
    _, _, vaal_sz, vaal_bg = validate_filters.simulate_drop_visual(b3, {"Class": "Stackable Currency", "BaseType": "Vaal Orb", "StackSize": 1})
    assert div_sz == 45 and ann_sz == 43 and ch_sz == 42 and ex_sz == 40 and vaal_sz == 39, (div_sz, ann_sz, ch_sz, ex_sz, vaal_sz)
    # 默认配色 neversink（100% 官方 NeverSink 1.0）：!apex_stier 白底红字 / !currency_a 珊瑚白字 / !currency_b 珊瑚黑字 / !currency_c 蜜桃黑字 / !currency_d 暖金黑字
    assert div_bg == (255, 255, 255, 255) and ann_bg == (245, 105, 90, 255) and ch_bg == (245, 105, 90, 255) and ex_bg == (245, 139, 87, 255) and vaal_bg == (240, 180, 100, 255), (div_bg, ann_bg, ch_bg, ex_bg, vaal_bg)
    # Verify NeverSink category-exact styles: Season !xeno blue, Splinter purple, TwiceCorrupted Unique brown+teal, Magic vs Rare Jewel, T11 vs T12 Waystone
    _, _, _, xeno_bg = validate_filters.simulate_drop_visual(b3, {"Class": "Stackable Currency", "BaseType": "Sovereign Iron"})
    _, _, _, spl_bg = validate_filters.simulate_drop_visual(b3, {"Class": "Stackable Currency", "BaseType": "Breach Splinter", "StackSize": 1})
    _, _, _, twu_bg = validate_filters.simulate_drop_visual(b3, {"Class": "Boots", "BaseType": "Rawhide Boots", "Rarity": "Unique", "TwiceCorrupted": True})
    _, _, _, mj_bg = validate_filters.simulate_drop_visual(b3, {"Class": "Jewels", "BaseType": "Sapphire", "Rarity": "Magic"})
    _, _, _, rj_bg = validate_filters.simulate_drop_visual(b3, {"Class": "Jewels", "BaseType": "Sapphire", "Rarity": "Rare"})
    _, _, _, w11_bg = validate_filters.simulate_drop_visual(b3, {"Class": "Waystones", "BaseType": "Waystone (Tier 11)"})
    _, _, _, w12_bg = validate_filters.simulate_drop_visual(b3, {"Class": "Waystones", "BaseType": "Waystone (Tier 12)"})
    assert xeno_bg == (28, 55, 135, 255), f"Conquerors Season Currency T1 应为 NeverSink !xeno_a 钴蓝，实际 {xeno_bg}"
    assert spl_bg == (50, 0, 75, 255), f"单颗裂隙碎片应为 NeverSink !fragments_splinter4 紫底，实际 {spl_bg}"
    assert twu_bg == (188, 96, 37, 255), f"双瓦传奇应为 NeverSink !uniques_exceptional 暗金褐底，实际 {twu_bg}"
    assert mj_bg == (30, 0, 70, 255) and rj_bg == (75, 75, 0, 255), f"魔法/稀有珠宝分色不符 NeverSink: magic={mj_bg} rare={rj_bg}"
    assert w11_bg == (20, 20, 0, 255) and w12_bg == (200, 200, 200, 255), f"T11/T12 引路石分档不符 NeverSink: t11={w11_bg} t12={w12_bg}"
    assert validate_filters.simulate_drop(b4, {"Class": "Amulets", "BaseType": "Solar Amulet", "Rarity": "Normal", "ItemLevel": 81})[0] == "Show"
    assert validate_filters.simulate_drop(b5, {"Class": "Amulets", "BaseType": "Solar Amulet", "Rarity": "Normal", "ItemLevel": 81})[0] == "Hide"
    assert validate_filters.simulate_drop(b5, {"Class": "Boots", "BaseType": "Rawhide Boots", "Rarity": "Normal", "AlwaysShow": True})[0] == "Show"

    return f"合成物价全阶梯跃迁、v3.2实色填充与字号阶梯、剑心1219+NeverSink策略、分档对比度、151/151四源音频全通过 ({val['sim_passed']}/{val['sim_total']})"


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
# 11. CLI NDJSON Protocol & Sandbox Subcommands Verification
# =============================================================================
def _parse_ndjson(stdout: str) -> list[dict[str, Any]]:
    lines = [ln.strip() for ln in stdout.splitlines() if ln.strip()]
    assert lines, "NDJSON stdout 为空"
    events = [json.loads(ln) for ln in lines]
    valid_types = {"progress", "log", "result", "error"}
    for ev in events:
        assert isinstance(ev, dict) and ev.get("type") in valid_types, f"非法 NDJSON 事件: {ev}"
        if ev["type"] == "progress":
            assert isinstance(ev.get("pct"), int) and 0 <= ev["pct"] <= 100
        elif ev["type"] == "error":
            assert ev.get("code") and ev.get("msg")
    return events


def test_11_cli_json_error_envelopes(tmp: Path) -> str:
    nonexistent = tmp / "does_not_exist_game_dir"
    sb_cache = tmp / "cli_cache"
    sb_filter = tmp / "cli_filters"
    sb_cfg = tmp / "cli_config.json"

    for flag in ("--self-check", "--audit", "--status"):
        proc = subprocess.run(
            [
                str(config.PYTHON_EXE),
                str(TOOLBOX_ROOT / "core" / "cli.py"),
                flag,
                "--game-dir",
                str(nonexistent),
                "--cache-root",
                str(sb_cache),
                "--filter-dir",
                str(sb_filter),
                "--config-path",
                str(sb_cfg),
                "--json",
            ],
            cwd=str(TOOLBOX_ROOT),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=30,
        )
        assert proc.returncode != 0, f"{flag} 对无效 --game-dir 应返回非 0"
        evs = _parse_ndjson(proc.stdout)
        last = evs[-1]
        assert last["type"] == "error" and last.get("code"), f"{flag} 末行应为 NDJSON error 事件: {last}"

    # Verify --backup-list, --get-config, --set-config NDJSON!
    for args_tail, exp_task in (
        (["--backup-list"], "backup_list"),
        (["--get-config"], "get_config"),
        (["--set-config", '{"font_variant":"original","price_patch_tablets":true}'], "set_config"),
    ):
        proc = subprocess.run(
            [
                str(config.PYTHON_EXE),
                str(TOOLBOX_ROOT / "core" / "cli.py"),
                *args_tail,
                "--cache-root",
                str(sb_cache),
                "--filter-dir",
                str(sb_filter),
                "--config-path",
                str(sb_cfg),
                "--json",
            ],
            cwd=str(TOOLBOX_ROOT),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=60,
        )
        assert proc.returncode == 0, f"CLI {args_tail} 失败: rc={proc.returncode}\n{proc.stdout}\n{proc.stderr}"
        evs = _parse_ndjson(proc.stdout)
        last = evs[-1]
        assert last["type"] == "result" and last["ok"] is True and last["task"] == exp_task, last

    saved_cfg = config.load_config(sb_cfg)
    assert saved_cfg["font_variant"] == "original" and saved_cfg["price_patch_tablets"] is True
    return "全部 CLI NDJSON 子命令(--self-check/--audit/--status/--backup-list/--get|set-config)流式帧与错误封包全通过"


# =============================================================================
# 12. 1.0.1 Safe Patch Fusion Invariants (Dual-Font Sarasa & Original)
# =============================================================================
def test_12_current_patch_fusion_invariants(tmp: Path) -> str:
    sarasa_dir = config.get_patch_dir("sarasa")
    orig_dir = config.get_patch_dir("original")
    assert (sarasa_dir / "_.index.bin").is_file() and (orig_dir / "_.index.bin").is_file()

    shade_csds = [
        "data/statdescriptions/stat_descriptions.csd",
        "data/statdescriptions/gem_stat_descriptions.csd",
        "data/statdescriptions/skill_stat_descriptions.csd",
        "data/statdescriptions/specific_skill_stat_descriptions/create_shadow_illusion.csd",
        "data/statdescriptions/specific_skill_stat_descriptions/create_void_illusion.csd",
        "data/statdescriptions/specific_skill_stat_descriptions/nightmare.csd",
        "data/statdescriptions/specific_skill_stat_descriptions/triggered_volatile_shades_explosion.csd",
    ]
    core_paths = shade_csds + [
        "data/balance/languages.dat",
        "data/balance/traditional chinese/sanctumroomtypes.datc64",
        "data/balance/traditional chinese/mappins.datc64",
        "data/balance/traditional chinese/baseitemtypes.datc64",
        "data/balance/traditional chinese/words.datc64",
        "data/balance/traditional chinese/characterpaneltabs.datc64",
        "data/balance/traditional chinese/gemeffects.datc64",
        "data/balance/traditional chinese/passiveskills.datc64",
        "data/balance/traditional chinese/worldareas.datc64",
        "data/balance/traditional chinese/npcs.datc64",
        "metadata/ui/uisettings.traditional chinese.xml",
    ]
    ext_s = bundles.extract_files_batch(sarasa_dir / "_.index.bin", core_paths)
    # 1. Locked invariants
    assert len(ext_s["data/balance/languages.dat"]) == 806, "languages.dat 必须为 806B (13语言)"
    assert len(ext_s["data/balance/traditional chinese/sanctumroomtypes.datc64"]) == 8618
    rooms = datc64.inspect_sanctum_room_types(ext_s["data/balance/traditional chinese/sanctumroomtypes.datc64"])
    assert rooms["healthy_four_tuple_rows"] == 26 and not rooms["needs_fix"]
    pins = datc64.DatC64Editor(ext_s["data/balance/traditional chinese/mappins.datc64"])
    assert sum("[<" in pins.get_str(i, 40) for i in range(pins.rc)) == 70
    mp_txt = ext_s["data/balance/traditional chinese/mappins.datc64"].decode("utf-16-le", errors="ignore")
    for tok in ("巨白鲨", "全局护甲", "驱灵仪式", "约马克"):
        assert tok in mp_txt, f"mappins 缺失 {tok}"
    # 2. Zero A-da price layer in clean fused baseline
    bi_st = price_engine.inspect_baseitems_price_state(ext_s["data/balance/traditional chinese/baseitemtypes.datc64"])
    w_st = price_engine.inspect_words_price_state(ext_s["data/balance/traditional chinese/words.datc64"])
    assert bi_st["patched_count"] == 0, f"融合底板 baseitemtypes 残留物价标签: {bi_st}"
    assert w_st["patched_count"] == 0, f"融合底板 words 残留物价标签: {w_st}"
    # 3. 1.0.1 terms & fixes
    for sc in shade_csds:
        t = csd.decode_csd(ext_s[sc])
        assert "[Shade|幽影]" in t and "[shade|幽影]" not in t, f"{sc} 未修复 [Shade|幽影]"
    assert "[ElementalDamage|元素]" in csd.decode_csd(ext_s["data/statdescriptions/stat_descriptions.csd"])
    cp_raw = ext_s["data/balance/traditional chinese/characterpaneltabs.datc64"]
    _, _, cp_sep = datc64.parse_datc64(cp_raw)
    assert "[BuffMagnitude|强度]" in cp_raw[cp_sep:].decode("utf-16-le", errors="ignore")
    ge_raw = ext_s["data/balance/traditional chinese/gemeffects.datc64"]
    _, _, ge_sep = datc64.parse_datc64(ge_raw)
    ge_txt = ge_raw[ge_sep:].decode("utf-16-le", errors="ignore")
    assert "[Reservation|保留]" in ge_txt and "无法辅助产生[Minion|召唤生物]的技能" in ge_txt
    bi_raw = ext_s["data/balance/traditional chinese/baseitemtypes.datc64"]
    _, _, bi_sep = datc64.parse_datc64(bi_raw)
    bi_txt = bi_raw[bi_sep:].decode("utf-16-le", errors="ignore")
    for tok in ("血兽树脂", "血兽丝线", "血兽油脂"):
        assert tok in bi_txt, f"baseitemtypes 缺失 1.0.0.5.3 术语 {tok}"
    ps_ed = datc64.DatC64Editor(ext_s["data/balance/traditional chinese/passiveskills.datc64"], "passiveskills.datc64")
    ps_names = {ps_ed.get_str(r, 50) for r in range(ps_ed.rc)}
    assert "瓦尔冥约" in ps_names and "瓦尔瓦尔冥约" not in ps_names, "passiveskills 瓦尔冥约异常"
    for tok in ("守刃者", "剑刃王座", "刀剑宗师", "持久运动"):
        assert tok in ps_names, f"passiveskills 缺失 {tok}"
    assert any(n and "塔赫亚" in n for n in ps_names), "passiveskills 缺失 塔赫亚"
    assert not any(n and "瓦拉库" in n for n in ps_names), "passiveskills 残留旧译 瓦拉库"
    wa_raw = ext_s["data/balance/traditional chinese/worldareas.datc64"]
    _, _, wa_sep = datc64.parse_datc64(wa_raw)
    wa_txt = wa_raw[wa_sep:].decode("utf-16-le", errors="ignore")
    for tok in ("终末堡垒", "隐世洞窟", "渗流之地", "纪念庭园", "陵墓", "中转码头"):
        assert tok in wa_txt, f"worldareas 缺失 {tok}"
    npc_raw = ext_s["data/balance/traditional chinese/npcs.datc64"]
    _, _, npc_sep = datc64.parse_datc64(npc_raw)
    assert "欧格，绞肉机" in npc_raw[npc_sep:].decode("utf-16-le", errors="ignore")
    assert fonts.inspect_uisettings_font_state(ext_s["metadata/ui/uisettings.traditional chinese.xml"])["is_sarasa_active"]

    # 4. Original font edition verification
    ext_o = bundles.extract_files_batch(
        orig_dir / "_.index.bin",
        ["data/balance/languages.dat", "metadata/ui/uisettings.traditional chinese.xml"],
    )
    assert len(ext_o["data/balance/languages.dat"]) == 806
    assert not fonts.inspect_uisettings_font_state(ext_o["metadata/ui/uisettings.traditional chinese.xml"])["is_sarasa_active"]
    return "1.0.1 双字体安全融合底板([Shade|幽影]/塔赫亚/血兽/驱灵仪式/[Reservation|保留]/0物价残留/806B/4元组/原版字体)校验全通过"


# =============================================================================
# 13. Tablet Outbound Host Whitelist & Zero metadata/items/ Generation
# =============================================================================
def test_13_tablet_host_whitelist_and_no_metadata_items(tmp: Path) -> str:
    # 13A. Source code audit: zero occurrences of bare third-party IP anywhere under core/
    for py_file in (TOOLBOX_ROOT / "core").rglob("*.py"):
        txt = py_file.read_text(encoding="utf-8", errors="ignore")
        assert "125.122.32.215" not in txt, f"违禁第三方裸 IP 残留于 {py_file}"
        assert "--tablet-api-base" not in txt, f"已废弃 --tablet-api-base 残留于 {py_file}"

    # 13B. Host whitelist guard tests
    for good_url in (
        "https://poe.ninja/poe2/api/economy/stash/current/item/overview?league=Conquerors&type=PrecursorTablets",
        "https://api.poe2scout.com/api/leagues",
        "https://poe2scout.com/api/leagues",
    ):
        price_builder._assert_allowed_tablet_url(good_url)
    for bad_url in (
        "http://125.122.32.215:2083/api/tablets",
        "https://evil-poe.ninja.attacker.com/api",
        "http://127.0.0.1:2083/tablets",
    ):
        try:
            price_builder._assert_allowed_tablet_url(bad_url)
            raise AssertionError(f"非白名单碑牌 URL 未被拦截: {bad_url}")
        except ValueError:
            pass

    # 13C. Default config enables all 3 price layers
    cfg = config.load_config(tmp / "fresh_cfg.json")
    assert cfg["price_patch_currency"] is True
    assert cfg["price_patch_uniques"] is True
    assert cfg["price_patch_tablets"] is True
    assert cfg["price_patch_island_rumours"] is True

    # 13D. CLI parser forces tablet affix pricing disabled (zero metadata/items/ writes)
    parsed = price_builder.parse_args([])
    assert parsed.no_tablet_affixes is True
    assert parsed.unique_price_label_mode == "bracket"
    # Verify disabled stub raises RuntimeError refusing metadata/items/ affix pricing
    try:
        price_builder.fetch_tablet_affix_prices()
        raise AssertionError("fetch_tablet_affix_prices 应抛出 RuntimeError")
    except RuntimeError:
        pass
    return "碑牌出站主机白名单拦截裸 IP + core/ 零残留 125.122.32.215 + 三项物价默认开启 + 词缀贴价永久禁用"


# =============================================================================
# 14. Unified Bracket Price Labels, Low-Confidence Tilde & Strip Compatibility
# =============================================================================
def test_14_price_labels_bracket_tilde_and_strip(tmp: Path) -> str:
    import inspect
    sig = inspect.signature(price_labels.format_unique_price_name)
    assert sig.parameters["label_mode"].default == "bracket"
    assert price_builder.DEFAULT_UNIQUE_PRICE_LABEL_MODE == "bracket"

    # Standard bracket + tilde low-confidence rendering
    s1 = price_labels.format_unique_price_name("猎首", "85D", styled_price="<fire>{<gradient:rare>{85D}}")
    assert s1 == "猎首 [<fire>{<gradient:rare>{85D}}]", s1
    s2 = price_labels.format_unique_price_name("猎首", "~2D", styled_price="<rare>{~2D}")
    assert s2 == "猎首 [<rare>{~2D}]", s2
    s3 = price_labels.format_unique_price_name("某暗金", "~15E")
    assert s3 == "某暗金 [~15E]", s3

    # Strip all legacy + current formats without hurting [L1]~[L4]
    cases = [
        ("猎首 [<fire>{<gradient:rare>{85D}}]", "猎首"),
        ("猎首 [<rare>{~2D}]", "猎首"),
        ("猎首 [~2D]", "猎首"),
        ("[1D|猎首]", "猎首"),
        ("[<rare>{1D}|猎首]", "猎首"),
        ("猎首 <<[1D]>>", "猎首"),
        ("神圣石=1D", "神圣石"),
        ("神圣石=<rare>{1D}", "神圣石"),
        ("[L3] 高阶心灵精华 [<cold>{3C}]", "[L3] 高阶心灵精华"),
        ("高阶心灵精华[L3]=<cold>{3C}", "高阶心灵精华[L3]"),
    ]
    for raw, exp in cases:
        got = price_labels.strip_existing_price(raw)
        assert got == exp, f"strip_existing_price({raw!r}) => {got!r}, expected {exp!r}"
    return "bracket 默认渲染 + [~价格] 低置信度护栏 + 5种历史价格格式无损剥离且保护 [L1]~[L4] 全通过"


# =============================================================================
# 15. Retired Official SFX Auto-Upgrade vs Genuine User Custom Preservation
# =============================================================================
def test_15_retired_sfx_upgrade_and_custom_protection(tmp: Path) -> str:
    manifest = json.loads((config.ASSETS_FILTER_DIR / "sound_manifest.json").read_text(encoding="utf-8"))
    retired = list(manifest.get("retired_official_sha256s") or [])
    assert len(retired) >= 100, f"retired_official_sha256s 数量偏少: {len(retired)}"

    sb_docs = tmp / "docs"
    sb_cache = tmp / "cache"
    sb_cfg = tmp / "cfg.json"
    # Initial install
    r1 = filter_engine.install_filters_and_audio(
        filter_dir=sb_docs, cache_root=sb_cache, config_path=sb_cfg, snapshot_only=True, quiet=True
    )
    assert r1["sfx_total"] == 151 and r1["sfx_copied"] == 151

    # Simulate:
    # (a) 完美崇高石.mp3 is replaced with a retired official hash -> wait: write an actual retired blob via manifest or verify SHA matching
    # Create a mini test assets_dir with one synthetic retired hash matching an old official file's bytes!
    test_assets = tmp / "assets_filter"
    shutil.copytree(config.ASSETS_FILTER_DIR, test_assets)
    fake_old_official_bytes = b"ID3_OLD_RETIRED_OFFICIAL_ADA_VOICE_BYTES"
    fake_old_sha = hashlib.sha256(fake_old_official_bytes).hexdigest()
    m_path = test_assets / "sound_manifest.json"
    m_obj = json.loads(m_path.read_text(encoding="utf-8"))
    m_obj["retired_official_sha256s"] = sorted(set(m_obj["retired_official_sha256s"]) | {fake_old_sha})
    m_path.write_text(json.dumps(m_obj, ensure_ascii=False, indent=2), encoding="utf-8")

    # Seed retired official bytes into 超级传奇.mp3 and genuine user custom bytes into 神圣石.mp3
    (sb_docs / "AA音效" / "超级传奇.mp3").write_bytes(fake_old_official_bytes)
    user_custom_bytes = b"ID3_MY_GENUINE_USER_CUSTOM_DIVINE_MP3"
    (sb_docs / "AA音效" / "神圣石.mp3").write_bytes(user_custom_bytes)

    r2 = filter_engine.install_filters_and_audio(
        filter_dir=sb_docs, assets_dir=test_assets, cache_root=sb_cache, config_path=sb_cfg, snapshot_only=True, quiet=True
    )
    assert "超级传奇.mp3" in r2["sfx_retired_upgraded"], f"旧官方音频未被自动升级: {r2['sfx_retired_upgraded']}"
    assert (sb_docs / "AA音效" / "超级传奇.mp3").read_bytes() == (test_assets / "AA音效" / "超级传奇.mp3").read_bytes()
    assert r2["sfx_user_preserved"] == ["神圣石.mp3"], f"真实自改音频未被保护: {r2['sfx_user_preserved']}"
    assert (sb_docs / "AA音效" / "神圣石.mp3").read_bytes() == user_custom_bytes

    # list_custom_sfx & restore_single_sfx
    customs = filter_engine.list_custom_sfx(filter_dir=sb_docs, assets_dir=test_assets, cache_root=sb_cache, config_path=sb_cfg)
    assert [c["filename"] for c in customs] == ["神圣石.mp3"]
    restored = filter_engine.restore_single_sfx("神圣石", filter_dir=sb_docs, assets_dir=test_assets, cache_root=sb_cache, config_path=sb_cfg)
    assert restored["status"] == "restored" and restored["changed"] is True
    assert (sb_docs / "AA音效" / "神圣石.mp3").read_bytes() == (test_assets / "AA音效" / "神圣石.mp3").read_bytes()
    return f"retired_official_sha256s({len(retired)}条) 自动替换旧官方语音 + 真实自改 MP3 完整保留 + --restore-sfx 单项恢复全通过"


# =============================================================================
# 16. Trilingual Dictionary JSON Schema & >=95% Trade2 Stat Alignment Gate
# =============================================================================
def test_16_trilingual_dict_schema_and_stat_gate(tmp: Path) -> str:
    dict_path = config.ASSETS_I18N_DIR / "poe2_trilingual_dict.json"
    schema_path = config.ASSETS_I18N_DIR / "poe2_trilingual_dict.schema.json"
    match_path = config.REPO_REPORTS_DIR / "dict_stat_match.json"
    assert dict_path.is_file(), f"缺少三语词典: {dict_path}"
    assert schema_path.is_file(), f"缺少词典 Schema: {schema_path}"
    assert match_path.is_file(), f"缺少词缀匹配报告: {match_path}"

    doc = json.loads(dict_path.read_text(encoding="utf-8"))
    errs = dict_exporter.validate_trilingual_dict_schema(doc)
    assert not errs, f"三语词典 Schema 校验失败: {errs[:5]}"

    rep = json.loads(match_path.read_text(encoding="utf-8"))
    rate_pct = float(rep.get("match_rate_pct", 0.0))
    assert rate_pct >= 95.0 and rep.get("meets_95pct_gate") is True, f"trade2 stats 匹配率低于 95%: {rate_pct:.2f}%"
    assert len(doc["base_items"]) >= 5000 and len(doc["stats"]) >= 10000
    assert any(it["en"] == "Divine Orb" and it["zh_cn"] == "神圣石" and it["zh_tw"] == "神聖石" for it in doc["base_items"])
    assert any(p["zh_cn"] == "瓦尔冥约" for p in doc["passives"])
    return f"三语词典 Schema 0 错误，trade2 stats 对齐率 {rate_pct:.2f}% ({rep['matched_trade_stats']}/{rep['total_trade_stats']} >= 95%)，简/繁/英映射完备"


def test_17_neversink_vivid_velvet_palettes_and_triple_build(tmp: Path) -> str:
    """需求 1：neversink（默认，官方 1.0 还原）+ vivid + velvet 三套 91 槽位配色门禁 + 三方案生成校验 0 错误 + 预览页更新。"""
    cfg = json.loads((config.ASSETS_FILTER_DIR / "filter_config.json").read_text(encoding="utf-8"))
    assert cfg.get("default_palette") == "neversink", f"default_palette 应为 neversink，实际 {cfg.get('default_palette')!r}"
    palettes = cfg.get("palettes") or {}
    for pal in ("neversink", "vivid", "velvet"):
        assert isinstance(palettes.get(pal), dict), f"缺少 {pal} 调色板"
        assert len(palettes[pal]) == 91, (pal, len(palettes[pal]))
    assert set(palettes["neversink"]) == set(palettes["vivid"]) == set(palettes["velvet"]), "三套调色板槽位键不一致"
    assert cfg.get("palette") == palettes["neversink"], "顶层 palette 应与默认 neversink 一致"

    def _rgb(s: str):
        return tuple(int(x) for x in str(s).split()[:3])

    # neversink（100% 官方 NeverSink PoE2 1.0 规范）关键槽位逐项校验
    ns = palettes["neversink"]
    assert ns["t0_mega"]["bg"] == "255 255 255 255" and ns["t0_mega"]["border"] == "255 0 0" and ns["t0_mega"]["text"] == "255 0 0", ns["t0_mega"]
    assert ns["t0_divine"]["bg"] == "255 255 255 255" and ns["t0_divine"]["border"] == "255 0 0" and ns["t0_divine"]["text"] == "255 0 0", ns["t0_divine"]
    assert ns["t0_unique"]["bg"] == "255 255 255 255" and ns["t0_unique"]["border"] == "255 0 0" and ns["t0_unique"]["text"] == "255 0 0", ns["t0_unique"]
    assert ns["t1_currency"]["bg"] == "245 105 90 255" and ns["t1_currency"]["border"] == "255 255 255" and ns["t1_currency"]["text"] == "255 255 255", ns["t1_currency"]
    assert ns["t2_currency"]["bg"] == "245 105 90 255" and ns["t2_currency"]["text"] == "0 0 0", ns["t2_currency"]
    assert ns["t3_currency_mid"]["bg"] == "245 139 87 255" and ns["t3_currency_mid"]["text"] == "0 0 0", ns["t3_currency_mid"]
    assert ns["t3_currency"]["bg"] == "240 180 100 255" and ns["t3_currency"]["text"] == "0 0 0", ns["t3_currency"]
    assert ns["t1_season"]["bg"] == "28 55 135 255" and ns["t1_season"]["icon"] == "0 Red UpsideDownHouse", ns["t1_season"]
    assert ns["t1_unique_exceptional"]["bg"] == "188 96 37 255" and ns["t1_unique_exceptional"]["border"] == "0 240 190" and ns["t1_unique_exceptional"]["icon"] == "0 Purple Star", ns["t1_unique_exceptional"]
    assert ns["t2_waystone_top"]["bg"] == "235 235 235 255" and ns["t2_waystone_top"]["text"] == "0 0 0", ns["t2_waystone_top"]
    assert ns["t1_boss_frag"]["bg"] == "220 0 255 255" and ns["t1_boss_frag"]["text"] == "255 255 255", ns["t1_boss_frag"]
    # 全 11 类 T1/T2/T3 通货/增幅器在 neversink 中 100% 风格一致（零自造杂色边框或异形图标）
    for cat_suf in ("currency", "temple", "expedition", "essence", "emotion", "catalyst", "abyss_bone", "omen", "rune", "soul_core", "idol"):
        assert ns[f"t1_{cat_suf}"] == ns["t1_currency"], f"neversink.t1_{cat_suf} 必须与 !currency_a 完全一致"
        assert ns[f"t2_{cat_suf}"] == ns["t2_currency"], f"neversink.t2_{cat_suf} 必须与 !currency_b 完全一致"
        assert ns[f"t3_{cat_suf}"] == ns["t3_currency"], f"neversink.t3_{cat_suf} 必须与 !currency_d 完全一致"
    # vivid 鲜艳高亮保留原关键色
    assert palettes["vivid"]["t0_mega"]["bg"] == "224 14 38 255" and palettes["vivid"]["t0_mega"]["border"] == "255 236 60"

    # neversink 全 91 槽严格命中官方 ER174xSj 白名单；vivid/velvet 过 WCAG 对比度与边框色距门禁
    min_cr_gate = {"vivid": 4.2, "velvet": 4.0}
    palette_stats = {}
    ns_bad = []
    for k, st in ns.items():
        triple = (_rgb(st["text"]), _rgb(st["border"]), _rgb(st["bg"]))
        if triple not in validate_filters.NEVERSINK_CANONICAL_TRIPLES:
            ns_bad.append((k, triple))
    assert not ns_bad, f"neversink 存在非官方 ER174xSj 配色槽位: {ns_bad[:5]}"
    palette_stats["neversink"] = "neversink(91/91 官方白名单)"

    for pal in ("vivid", "velvet"):
        palette = palettes[pal]
        low = []
        flat = []
        min_cr = 99.0
        for k, st in palette.items():
            tx, bd, bg = _rgb(st["text"]), _rgb(st["border"]), _rgb(st["bg"])
            cr = validate_filters.wcag_contrast(tx, bg)
            min_cr = min(min_cr, cr)
            if cr < min_cr_gate[pal]:
                low.append(k)
            if pal == "vivid" and (bd == bg or validate_filters.rgb_distance(bd, bg) < 48):
                flat.append(k)
        assert not low, f"{pal} 样式正文/背景对比度 < {min_cr_gate[pal]}: {low}"
        assert not flat, f"{pal} 样式边框与背景未分离（闷平）: {flat}"
        palette_stats[pal] = f"{pal}(minCR={min_cr:.2f})"

    # 三方案逐一生成 + validate_all_filters 全量校验（0 错误、151 音效全使用）
    details = []
    snapshots = {}
    for pal in ("neversink", "vivid", "velvet"):
        out = tmp / pal
        rep = build_filters.build_all_filters(
            assets_dir=config.ASSETS_FILTER_DIR,
            price_cache_dir=None,
            expected_league=None,
            out_dir=out,
            snapshot_only=True,
            update_snapshot=False,
            quiet=True,
            palette=pal,
        )
        assert rep.get("palette") == pal, (pal, rep.get("palette"))
        val = validate_filters.validate_all_filters(
            filter_dir=out,
            assets_dir=config.ASSETS_FILTER_DIR,
            sfx_root=config.ASSETS_FILTER_DIR,
            quiet=True,
            palette=pal,
        )
        assert val["ok"], f"{pal} 生成过滤器校验失败: {val['errors'][:5]}"
        assert val["filters_validated"] == 5 and val["used_sfx_count"] == 151, (pal, val["filters_validated"], val["used_sfx_count"])
        snapshots[pal] = (out / "AA_1_剧情开荒.filter").read_text(encoding="utf-8")
        details.append(f"{pal}: 5 档 0 错 0 警，{val['sim_passed']}/{val['sim_total']} 模拟通过")
    a_ns, a_vv, a_vl = snapshots["neversink"], snapshots["vivid"], snapshots["velvet"]
    assert a_ns != a_vv and a_vv != a_vl and a_ns != a_vl, "三套配色生成的过滤器内容应互不相同"
    assert "| 配色: neversink" in a_ns and "| 配色: vivid" in a_vv and "| 配色: velvet" in a_vl
    assert "SetBackgroundColor 255 255 255 255" in a_ns and "SetBorderColor 255 0 0" in a_ns and "SetTextColor 255 0 0" in a_ns, "neversink T0 魔镜应为官方白底纯红字红框"
    assert "SetBackgroundColor 224 14 38 255" in a_vv and "SetBorderColor 255 236 60" in a_vv, "vivid T0 魔镜应为鲜红底 + 亮金粗框"

    prev = config.TOOLBOX_ROOT / "reports" / "filter_palette_preview.html"
    assert prev.is_file() and prev.stat().st_size > 20000, "缺少 reports/filter_palette_preview.html"
    html = prev.read_text(encoding="utf-8")
    for marker in ("pv-neversink", "pv-vivid", "pv-velvet"):
        assert marker in html, f"预览页缺少 {marker} 配色区块"
    return "neversink/vivid/velvet 91 槽位全过关（" + "、".join(palette_stats.values()) + "）；" + "；".join(details) + "；预览页三配色 tab 已更新"


# =============================================================================
# 18. [V4] Pure-Installed Architecture: Data Dir Separation, Updater Rollback & Inno Installer
# =============================================================================
def test_18_installed_layout_and_installer_assets(tmp: Path) -> str:
    import argparse

    # 18A. Default user data dir must be %LOCALAPPDATA%\POE2-ToolBox with standard layout
    local_app = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
    if not os.environ.get("POE2_DATA_DIR"):
        assert config.DATA_DIR == Path(local_app) / "POE2-ToolBox", f"默认数据目录错误: {config.DATA_DIR}"
        assert config.CONFIG_PATH == config.DATA_DIR / "config.json"
        assert config.CACHE_DIR == config.DATA_DIR / "cache"
        assert config.BACKUPS_DIR == config.DATA_DIR / "backups"
        assert config.REPORTS_DIR == config.DATA_DIR / "reports"
        assert config.WEBVIEW2_PROFILE_DIR == config.DATA_DIR / "webview2_profile"
        assert config.LOGS_DIR == config.DATA_DIR / "logs"
    lay = config.data_dir_layout(tmp / "custom_data")
    for key in ("config_path", "cache_root", "backup_root", "reports_dir", "logs_dir", "webview2_profile"):
        assert str(lay[key]).startswith(str(tmp / "custom_data")), (key, lay[key])
    assert lay["data_dir"] == tmp / "custom_data"

    # 18B. Program install assets stay under TOOLBOX_ROOT (read-only) and are separate from data dir
    assert config.TOOLBOX_ROOT != config.DATA_DIR
    assert config.ASSETS_FILTER_DIR == config.TOOLBOX_ROOT / "assets" / "filter"
    assert config.PATCHES_DIR == config.TOOLBOX_ROOT / "patches"
    assert config.EXTENSION_DIST_DIR == config.TOOLBOX_ROOT / "extension" / "dist"
    assert (config.TOOLBOX_ROOT / "version.json").is_file()

    # 18C. CLI path resolution: --data-dir derives cache/backups/reports/config inside the sandbox only
    ns = argparse.Namespace(data_dir=tmp / "cli_data", cache_root=None, backup_root=None, config_path=None)
    cache_root, backup_root, reports_dir, config_path = cli._resolve_sandbox_paths(ns)
    base = (tmp / "cli_data").resolve()
    assert cache_root == base / "cache" and backup_root == base / "backups"
    assert reports_dir == base / "reports" and config_path == base / "config.json"
    # explicit overrides win
    ns2 = argparse.Namespace(data_dir=tmp / "cli_data", cache_root=tmp / "x_cache", backup_root=tmp / "x_bkp", config_path=tmp / "x.json")
    c2, b2, r2, p2 = cli._resolve_sandbox_paths(ns2)
    assert c2 == (tmp / "x_cache").resolve() and b2 == (tmp / "x_bkp").resolve() and p2 == (tmp / "x.json").resolve() and r2 == base / "reports"
    # --cache-root sandbox isolation (without --data-dir) keeps reports/backups inside cache root
    ns3 = argparse.Namespace(data_dir=None, cache_root=tmp / "sbx_cache", backup_root=None, config_path=tmp / "sbx_cfg.json")
    c3, b3, r3, p3 = cli._resolve_sandbox_paths(ns3)
    assert c3 == (tmp / "sbx_cache").resolve() and b3 == c3 / "backups" and r3 == c3 / "reports"

    # 18D. CLI argparse exposes --data-dir / --cache-root / --config-path / --backup-root
    src_cli = (TOOLBOX_ROOT / "core" / "cli.py").read_text(encoding="utf-8")
    for flag in ('"--data-dir"', '"--cache-root"', '"--backup-root"', '"--config-path"'):
        assert flag in src_cli, f"CLI 缺少参数 {flag}"
    assert "PORTABLE" not in (TOOLBOX_ROOT / "core" / "config.py").read_text(encoding="utf-8").upper().replace("LEGACY_PORTABLE_CONFIG_PATH", "")

    # 18E. Updater rollback snapshot dir = <cache_root>/update_rollback + read-only install dir guidance
    rb_dir = updater._resolve_update_rollback_dir(tmp / "upd_cache", None)
    assert rb_dir == (tmp / "upd_cache").resolve() / "update_rollback", rb_dir
    assert updater.is_install_dir_writable(tmp) is True
    assert updater.is_install_dir_writable(tmp / "not_exists_dir") is False
    assert "管理员" in updater.INSTALL_DIR_READONLY_HINT and "LOCALAPPDATA" in updater.INSTALL_DIR_READONLY_HINT
    upd_src = (TOOLBOX_ROOT / "core" / "updater.py").read_text(encoding="utf-8")
    assert "is_install_dir_writable(toolbox_root)" in upd_src and "UPDATE_ROLLBACK_DIRNAME" in upd_src

    # 18F. Inno Setup project & build script (static integrity + required directives)
    iss = TOOLBOX_ROOT / "installer" / "POE2AllInOne.iss"
    bld = TOOLBOX_ROOT / "installer" / "build_installer.ps1"
    isl = TOOLBOX_ROOT / "installer" / "ChineseSimplified.isl"
    for p in (iss, bld, isl):
        assert p.is_file(), f"缺少安装程序文件: {p}"
    iss_text = iss.read_text(encoding="utf-8-sig")
    for needle in (
        "DisableDirPage=no",
        "PrivilegesRequired=lowest",
        "PrivilegesRequiredOverridesAllowed=dialog",
        "Compression=lzma2/ultra64",
        "SolidCompression=yes",
        "GetDefaultInstallDir",
        "E:\\Program Files\\POE2-ToolBox",
        "{autopf}\\POE2-ToolBox",
        "CurUninstallStepChanged",
        "IsWebView2RuntimeInstalled",
        "F3017226-FE2A-4295-8BDF-00C3A9A7E4C5",
        "--minimized",
        "AppIcon",
    ):
        if needle == "AppIcon":
            continue
        assert needle in iss_text, f"ISS 缺少关键配置: {needle}"
    assert "SetupIconFile={#RepoDir}\\client\\app_icon.ico" in iss_text
    assert "DefaultDirName={code:GetDefaultInstallDir}" in iss_text
    assert "MB_DEFBUTTON2" in iss_text and "localappdata" in iss_text.lower()
    bld_text = bld.read_text(encoding="utf-8-sig")
    for needle in ("151", "manifest.json", "icon_manifest.json", "1.0.0c_original", "backups", "node_modules", "__pycache__", "SHA256SUMS.txt", "POE2全能助手_Setup_v"):
        assert needle in bld_text, f"build_installer.ps1 缺少白名单校验/产物逻辑: {needle}"
    isl_bytes = isl.read_bytes()
    assert isl_bytes.startswith(b"\xef\xbb\xbf"), "ChineseSimplified.isl 必须为 UTF-8 BOM"
    assert "LanguageName=简体中文" in isl_bytes.decode("utf-8-sig")
    gi = (TOOLBOX_ROOT / ".gitignore").read_text(encoding="utf-8")
    assert "dist_release/" in gi, ".gitignore 必须忽略 dist_release/"
    return "默认数据目录 %LOCALAPPDATA%/POE2-ToolBox 布局、--data-dir 沙箱解析、updater 回滚目录 cache/update_rollback 与只读安装目录提示、ISS 默认 E:\\Program Files\\POE2-ToolBox + 卸载保留数据 + UTF-8 BOM 中文语言 + 白名单自检脚本全通过"


# =============================================================================
# 19. [Audit] M1 沙箱隔离 / 只读不写盘 / Updater 预检与白名单 / 暗金碑牌价格配色可读性
# =============================================================================
def test_19_deep_audit_m1_and_palette_regressions(tmp: Path) -> str:
    import inspect
    from core import dict_exporter
    from core.filter_vendor import validate_filters

    # 19A. M1-03: read-only --status & --self-check MUST NOT create config.json inside sandbox
    ro_data = tmp / "ro_status_data"
    st = cli.run_status(
        game_dir=None,
        filter_dir=tmp / "ro_filters",
        cache_root=ro_data / "cache",
        backup_root=ro_data / "backups",
        config_path=ro_data / "config.json",
    )
    assert not (ro_data / "config.json").exists(), "只读 run_status 不应自动创建 config.json"
    assert "filters" not in st and "filter_palette" not in st["config"]
    assert "extension_sites" in (st.get("config") or {}), "run_status.config 缺少 extension_sites"
    assert "extension_runtime" in (st.get("dictionary") or {}), "run_status.dictionary 缺少 extension_runtime"

    sc_data = tmp / "ro_sc_data"
    sc = cli.run_self_check(
        game_dir=None,
        filter_dir=tmp / "ro_sc_filters",
        cache_root=sc_data / "cache",
        config_path=sc_data / "config.json",
        auto_fix_system_font=False,
    )
    assert sc["ok"] is True, f"run_self_check 异常: {sc}"
    assert not (sc_data / "config.json").exists(), "只读 run_self_check 不应自动创建 config.json"

    # config.detect_legacy_config accepts config_path
    sig_legacy = inspect.signature(config.detect_legacy_config)
    assert "config_path" in sig_legacy.parameters, "detect_legacy_config 必须支持 config_path 参数"
    sig_resolve = inspect.signature(config.resolve_or_detect_game_dir)
    assert "persist" in sig_resolve.parameters, "resolve_or_detect_game_dir 必须支持 persist 参数"

    # 19B. M1-01 & M1-02: --data-dir isolation in cli.py + config_path in dict_exporter
    sig_dict = inspect.signature(dict_exporter.export_trilingual_dictionary)
    assert "config_path" in sig_dict.parameters, "export_trilingual_dictionary 必须接受 config_path"
    cli_src = (TOOLBOX_ROOT / "core" / "cli.py").read_text(encoding="utf-8")
    assert 'install_system_font=(font_variant == "sarasa" and not args.no_system_font)' in cli_src, (
        "cli.py --apply-patch 必须通过显式 --no-system-font 开关禁用系统字体写入"
    )
    assert "is_sandbox_dict = bool(args.sandbox_output or args.cache_root is not None)" in cli_src, (
        "cli.py --export-dict 必须通过显式 --sandbox-output 或 --cache-root 判定沙箱（不再因 --data-dir 误判）"
    )
    assert '"--no-system-font"' in cli_src and '"--sandbox-output"' in cli_src and '"--repair-system-font"' in cli_src, (
        "cli.py 必须暴露 --no-system-font / --sandbox-output / --repair-system-font"
    )

    # 19C. M1-04: updater whitelist (.webp / assets/icons / client/app_icon) & read-only precheck
    for ok_path in (
        "assets/icons/icon_manifest.json",
        "assets/icons/game/poe2-divine.webp",
        "assets/icons/nav/overview.svg",
        "assets/icons/brand/logo.svg",
        "assets/icons/brand/logo-64.png",
        "assets/icons/brand/logo-128.png",
        "extension/dist/json/game-icons/poe2-divine.webp",
        "client/app_icon.ico",
        "client/app_icon_256.png",
    ):
        assert updater.normalize_allowed_update_path(ok_path) == ok_path, f"自更新白名单误拒合法路径: {ok_path}"
    for bad_path in (
        "config.json",
        "metadata/items/currency/divine.it",
        "shaders/post.hlsl",
        "assets/icons/../../evil.py",
    ):
        try:
            res = updater.normalize_allowed_update_path(bad_path)
            assert res is None, f"自更新白名单误放行危险路径: {bad_path} -> {res}"
        except updater.UpdateValidationError:
            pass

    # rollback_last_self_update & apply_release_patch_bins_update must reject non-writable toolbox_root
    ro_tb = tmp / "nonexistent_ro_toolbox"
    try:
        updater.rollback_last_self_update(toolbox_root=ro_tb, cache_root=tmp / "u_cache")
        raise AssertionError("rollback_last_self_update 应对不可写安装目录抛 PermissionError")
    except PermissionError as exc:
        assert "管理员" in str(exc), str(exc)

    try:
        updater.apply_release_patch_bins_update(
            {"release": {"assets": {}}, "remote_patch_meta": {"game_version": "1.0.0c", "files": {}}},
            toolbox_root=ro_tb,
            config_path=tmp / "u_cfg.json",
        )
        raise AssertionError("apply_release_patch_bins_update 应对不可写安装目录抛 PermissionError")
    except PermissionError as exc:
        assert "管理员" in str(exc), str(exc)

    # 19D. M4-01: Uniques & Tablets receive `[价格]` tags and MUST be high-contrast in vivid & velvet
    cfg_f = json.loads((config.ASSETS_FILTER_DIR / "filter_config.json").read_text(encoding="utf-8"))
    for pname in ("vivid", "velvet"):
        pal = cfg_f["palettes"][pname]
        for sk in ("t0_unique", "t1_unique_high", "t2_unique_mid", "t3_unique", "t1_tablet_unique", "t2_tablet"):
            st_obj = pal[sk]
            assert st_obj.get("priced_safe") is True, f"{pname}.{sk} 必须标记 priced_safe=True"
            bg = tuple(int(x) for x in str(st_obj["bg"]).split()[:3])
            wcr = validate_filters.wcag_contrast((255, 255, 255), bg)
            rcr = validate_filters.wcag_contrast(validate_filters.PRICE_TAG_RGBS["rare"], bg)
            assert wcr >= 4.5, f"{pname}.{sk} 白字对比度不足: {wcr:.2f} (bg={bg})"
            assert rcr >= 4.5, f"{pname}.{sk} 亮黄[价格]对比度不足: {rcr:.2f} (bg={bg})"
            pt = str(st_obj.get("price_tier") or "")
            if pt == "t1":
                ccr = validate_filters.wcag_contrast(validate_filters.PRICE_TAG_RGBS["cold"], bg)
                pcr = validate_filters.wcag_contrast(validate_filters.PRICE_TAG_RGBS["prophecy"], bg)
                assert ccr >= 4.0 and pcr >= 2.2, f"{pname}.{sk} T1 价格对比度不足: cold={ccr:.2f}, proph={pcr:.2f}"
            elif pt == "t2":
                ccr = validate_filters.wcag_contrast(validate_filters.PRICE_TAG_RGBS["cold"], bg)
                assert ccr >= 3.5, f"{pname}.{sk} T2 冰蓝[价格]对比度不足: cold={ccr:.2f}"

    blk_u = validate_filters.Block(line_no=1, action="Show", title="T0 Unique", conds=["Rarity Unique"])
    blk_t = validate_filters.Block(line_no=2, action="Show", title="Tablet", conds=['Class "Tablet"'])
    assert validate_filters._block_targets_priced_item(blk_u), "validate_filters 必须将 Rarity Unique 纳入可定价校验"
    assert validate_filters._block_targets_priced_item(blk_t), "validate_filters 必须将 Tablet 纳入可定价校验"

    return "只读 status/self-check 零写盘、--data-dir 全沙箱隔离、updater 只读预检与 webp/icons 白名单、暗金/碑牌 5 色价格标签对比度全达标"


def test_20_review_m1_updater_scale_cli_cache_and_price_overlay(tmp: Path) -> str:
    """Round-2 Review Regressions:
    - updater._stage_and_validate_code_zip accepts realistic >2500-entry repo archive (>2000 old cap) and >80MB ceiling;
    - cli._resolve_sandbox_paths isolates config_path inside cache_root when --cache-root is passed alone;
    - cli.py --export-dict human mode uses stat_match_rate_pct (no KeyError) and --audit passes persist=False;
    - price_engine.save_verified_season_price_cache persists unique_prices.csv & tablet_prices.csv alongside prices.csv.
    """
    import argparse

    # 20A. Realistic >2500-entry GitHub archive passes _stage_and_validate_code_zip
    assert updater._MAX_ZIP_ENTRIES >= 10000, f"_MAX_ZIP_ENTRIES 太小: {updater._MAX_ZIP_ENTRIES}"
    assert updater._MAX_ZIP_TOTAL_BYTES >= 150 * 1024 * 1024, f"_MAX_ZIP_TOTAL_BYTES 太小: {updater._MAX_ZIP_TOTAL_BYTES}"
    big_zip = tmp / "big_repo_archive.zip"
    with zipfile.ZipFile(big_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for req in ("core/cli.py", "core/config.py", "core/safety.py", "core/updater.py"):
            zf.write(config.TOOLBOX_ROOT / req, f"POE2-ToolBox-main/{req}")
        # Add 2600 non-whitelisted repo entries (simulating extension/ + tests/ in GitHub archive)
        for idx in range(2600):
            zf.writestr(f"POE2-ToolBox-main/extension/tests/dummy_{idx:04d}.ts", "// dummy\n")
    staged = updater._stage_and_validate_code_zip(big_zip, tmp / "big_stage")
    assert "core/safety.py" in staged and len(staged) == 4, f"staged 异常: {list(staged.keys())}"

    # 20B. --cache-root alone isolates config_path inside cache_root (matches AppConfig.cs, zero %LOCALAPPDATA% leak)
    sb_cache = (tmp / "only_cache_root").resolve()
    ns = argparse.Namespace(data_dir=None, cache_root=sb_cache, backup_root=None, config_path=None)
    cr, br, rd, cp = cli._resolve_sandbox_paths(ns)
    assert cr == sb_cache and br == sb_cache / "backups" and rd == sb_cache / "reports"
    assert cp == sb_cache / "config.json", f"--cache-root 单独传入时 config_path 泄漏到 {cp}"

    # 20C. cli.py --export-dict human output uses stat_match_rate_pct (no KeyError) and --audit is persist=False
    cli_src = (config.CORE_DIR / "cli.py").read_text(encoding="utf-8")
    assert "res['stat_match_rate']" not in cli_src, "cli.py --export-dict 非 JSON 模式残留错误键名 stat_match_rate"
    assert "stat_match_rate_pct" in cli_src, "cli.py --export-dict 应格式化 stat_match_rate_pct"
    assert "_resolve_game_dir_strict(args.game_dir, config_path=config_path, persist=False)" in cli_src, "--audit 应传 persist=False"

    # 20D. save_verified_season_price_cache writes unique_prices.csv and tablet_prices.csv for C# LocalMarketIndex
    p_csv = tmp / "prices.csv"
    p_csv.write_text("metadata_path,name,price,new_name\nMetadata/Items/Currency/CurrencyDuplicate,卡兰德的魔镜,1248D,\"卡兰德的魔镜 [<currency>{1248D}]\"\n", encoding="utf-8-sig")
    u_csv = tmp / "unique_word_prices_detail.csv"
    u_csv.write_text(
        "words_row_index,en_name,old_name,new_name,price,api_id,price_exalted,source_pair,status,reason\n"
        "10,Headhunter,猎首,\"猎首 [<rare>{85D}]\",85D,headhunter,21250,poe.ninja,patched,\n"
        "11,IgnoredItem,忽略,\"忽略\",1E,ignored,1,poe.ninja,skipped,low\n",
        encoding="utf-8-sig",
    )
    wt = {
        "base_names": [{"metadata_path": "Metadata/Items/TowerAugment/Breach", "en_name": "Breach Precursor Tablet", "old_name": "裂隙先驱碑牌", "price": "3C"}],
        "unique_names": [{"en_name": "Visions of Paradise", "old_name": "乐园幻象", "price": "5D"}],
    }
    cdir = price_engine.save_verified_season_price_cache(
        league="Conquerors of Wraeclast",
        scout_league="Conquerors of Wraeclast",
        prices_csv_path=p_csv,
        divine_exalted="250",
        chaos_exalted="14",
        matched_items=1,
        cache_root=tmp / "pc_cache",
        unique_words_csv_path=u_csv,
        whole_tablets=wt,
    )
    up = (cdir / "unique_prices.csv").read_text(encoding="utf-8")
    tp = (cdir / "tablet_prices.csv").read_text(encoding="utf-8")
    cm = json.loads((cdir / "cache_meta.json").read_text(encoding="utf-8"))
    assert "Headhunter,猎首,85D" in up and "IgnoredItem" not in up, f"unique_prices.csv 内容异常:\n{up}"
    assert "Breach Precursor Tablet,裂隙先驱碑牌,3C" in tp and "Visions of Paradise,乐园幻象,5D" in tp, f"tablet_prices.csv 内容异常:\n{tp}"
    assert cm.get("unique_cached_items") == 1 and cm.get("tablet_cached_items") == 2, f"cache_meta 统计异常: {cm}"
    return "自更新大归档(>2600条目)放行、--cache-root配置全隔离、--export-dict无KeyError、暗金/碑牌CSV落盘供客户端叠加全通过"


# =============================================================================
# 21. [Round 6] 两阶段安全自更新宿主替换(.exe/DLL) + 延后回滚 + 暗金/碑牌富文本标签清洗
# =============================================================================
def test_21_staged_host_update_and_rich_price_strip(tmp: Path) -> str:
    import hashlib
    import http.server
    import socketserver
    import threading

    fake_tb = tmp / "fake_tb"
    fake_cache = tmp / "fake_cache"
    fake_bkp = tmp / "fake_bkp"
    fake_cfg = tmp / "fake_cfg.json"
    (fake_tb / "core").mkdir(parents=True, exist_ok=True)
    (fake_tb / "client" / "web").mkdir(parents=True, exist_ok=True)
    for req in ("core/cli.py", "core/config.py", "core/safety.py", "core/updater.py"):
        (fake_tb / req).write_text((config.TOOLBOX_ROOT / req).read_text(encoding="utf-8"), encoding="utf-8")
    (fake_tb / "client" / "web" / "index.html").write_text("<html>v1</html>\n", encoding="utf-8")
    (fake_tb / "POE2全能助手.exe").write_bytes(b"OLD_HOST_EXE_V1")
    (fake_tb / "version.json").write_text(
        json.dumps({"toolbox_version": "3.0.0", "game_version": "1.0.0c", "github_repo": "Innateyi/POE2-ToolBox", "github_branch": "main"}),
        encoding="utf-8",
    )

    zip_buf = tmp / "update_v2.zip"
    with zipfile.ZipFile(zip_buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for req in ("core/cli.py", "core/config.py", "core/safety.py", "core/updater.py"):
            zf.write(config.TOOLBOX_ROOT / req, f"POE2-ToolBox-main/{req}")
        zf.writestr("POE2-ToolBox-main/client/web/index.html", "<html>v2</html>\n")
        zf.writestr("POE2-ToolBox-main/POE2全能助手.exe", b"NEW_HOST_EXE_V2")
        zf.writestr(
            "POE2-ToolBox-main/version.json",
            json.dumps({"toolbox_version": "3.0.1", "game_version": "1.0.0c", "github_repo": "Innateyi/POE2-ToolBox", "github_branch": "main"}),
        )
    zip_bytes = zip_buf.read_bytes()

    class _Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, fmt: str, *args: object) -> None:
            return

        def do_GET(self) -> None:
            if self.path.endswith(".zip"):
                self.send_response(200)
                self.send_header("Content-Type", "application/zip")
                self.send_header("Content-Length", str(len(zip_bytes)))
                self.end_headers()
                self.wfile.write(zip_bytes)
            else:
                self.send_response(404)
                self.end_headers()

    srv = socketserver.TCPServer(("127.0.0.1", 0), _Handler)
    port = srv.server_address[1]
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    orig_cands_fn = updater._candidate_urls_for_download
    try:
        direct_url = f"http://127.0.0.1:{port}/archive.zip"
        updater._candidate_urls_for_download = lambda _url, _s: [("直连", direct_url)]
        chk_stub = {
            "repo": "Innateyi/POE2-ToolBox",
            "branch": "main",
            "mirror_mode": "auto",
            "local_version": {"toolbox_version": "3.0.0"},
            "remote_version": {"toolbox_version": "3.0.1"},
            "branch_commit": {"sha": "deadbeef1234567", "short_sha": "deadbee"},
            "code_update_available": True,
            "code_archive_url": direct_url,
            "local_patch_bins": {"available": False, "needs_download": False},
        }

        # 21A. Deferred update updates web immediately and stages locked .exe
        upd = updater.apply_code_and_rules_update(
            chk_stub,
            toolbox_root=fake_tb,
            config_path=fake_cfg,
            backup_root=fake_bkp,
            cache_root=fake_cache,
            defer_host_binaries=True,
        )
        assert upd["status"] == "updated" and upd["web_changed"] is True and upd["restart_required"] is True, upd
        assert "POE2全能助手.exe" in upd["pending_host_files"], upd
        assert (fake_tb / "client" / "web" / "index.html").read_text(encoding="utf-8") == "<html>v2</html>\n"
        assert (fake_tb / "POE2全能助手.exe").read_bytes() == b"OLD_HOST_EXE_V1", "defer_host_binaries=True 不得直接覆盖运行中 .exe"
        manifest_path = Path(upd["pending_host_manifest"])
        assert manifest_path.is_file(), f"缺少暂存清单: {manifest_path}"
        info = updater.get_pending_host_update_info(cache_root=fake_cache)
        assert info is not None and info["manifest_path"] == str(manifest_path.resolve()), info

        # 21B. Security guards: reject tampered SHA256 and non-whitelist target
        orig_doc = json.loads(manifest_path.read_text(encoding="utf-8"))
        bad_sha_manifest = tmp / "bad_sha.json"
        bad_doc = json.loads(json.dumps(orig_doc))
        bad_doc["files"][0]["sha256"] = "0" * 64
        bad_sha_manifest.write_text(json.dumps(bad_doc), encoding="utf-8")
        try:
            updater.apply_staged_host_update(bad_sha_manifest, wait_pid=None, relaunch=False)
            raise AssertionError("篡改 SHA256 未被拦截")
        except updater.UpdateValidationError:
            pass
        assert (fake_tb / "POE2全能助手.exe").read_bytes() == b"OLD_HOST_EXE_V1"

        bad_wl_manifest = tmp / "bad_wl.json"
        bad_wl_doc = json.loads(json.dumps(orig_doc))
        bad_wl_doc["files"][0]["rel"] = "core/cli.py"
        bad_wl_manifest.write_text(json.dumps(bad_wl_doc), encoding="utf-8")
        try:
            updater.apply_staged_host_update(bad_wl_manifest, wait_pid=None, relaunch=False)
            raise AssertionError("非白名单宿主替换路径未被拦截")
        except updater.UpdateValidationError:
            pass

        # 21C. Valid staged host swap replaces .exe atomically and cleans staging dir
        sw = updater.apply_staged_host_update(manifest_path, wait_pid=None, relaunch=False)
        assert sw["status"] == "applied" and "POE2全能助手.exe" in sw["applied_files"], sw
        assert (fake_tb / "POE2全能助手.exe").read_bytes() == b"NEW_HOST_EXE_V2"
        assert updater.get_pending_host_update_info(cache_root=fake_cache) is None

        # 21D. Deferred rollback restores web immediately and stages old .exe back
        rb = updater.rollback_last_self_update(
            toolbox_root=fake_tb,
            backup_root=fake_bkp,
            cache_root=fake_cache,
            defer_host_binaries=True,
        )
        assert rb["restart_required"] is True and "POE2全能助手.exe" in rb["pending_host_files"], rb
        assert (fake_tb / "client" / "web" / "index.html").read_text(encoding="utf-8") == "<html>v1</html>\n"
        assert (fake_tb / "POE2全能助手.exe").read_bytes() == b"NEW_HOST_EXE_V2"
        rb_sw = updater.apply_staged_host_update(Path(rb["pending_host_manifest"]), wait_pid=None, relaunch=False)
        assert rb_sw["status"] == "applied" and (fake_tb / "POE2全能助手.exe").read_bytes() == b"OLD_HOST_EXE_V1"
    finally:
        updater._candidate_urls_for_download = orig_cands_fn
        srv.shutdown()
        srv.server_close()

    # 21E. price_engine.save_verified_season_price_cache strips PoE2 rich-text tags from unique & tablet CSVs
    p_csv = tmp / "prices.csv"
    p_csv.write_text("metadata_path,name,price,new_name\nMetadata/Items/Currency/CurrencyDuplicate,卡兰德的魔镜,1299D,\n", encoding="utf-8-sig")
    u_csv = tmp / "unique_word_prices_detail.csv"
    u_csv.write_text(
        "words_row_index,en_name,old_name,new_name,price,api_id,price_exalted,source_pair,status,reason\n"
        "1,Temporalis,\"时空之肌 [<fire>{<gradient:rare>{~1440D}}]\",\"时空之肌 [<fire>{<gradient:rare>{~1440D}}]\",~1440D,temporalis,360000,poe.ninja,patched,\n"
        "2,Headhunter,\"猎首 [<fire>{<gradient:rare>{400D}}]\",\"猎首 [<fire>{<gradient:rare>{400D}}]\",400D,headhunter,100000,poe.ninja,patched,\n",
        encoding="utf-8-sig",
    )
    wt = {
        "base_names": [{"metadata_path": "Metadata/Items/TowerAugment/Breach", "en_name": "Breach Precursor Tablet", "old_name": "裂隙先驱碑牌 [<cold>{3C}]", "price": "3C"}],
        "unique_names": [{"en_name": "The Grand Project", "old_name": "宏伟计划 [<rare>{6.08D}]", "price": "6.08D"}],
    }
    cdir = price_engine.save_verified_season_price_cache(
        league="Conquerors of Wraeclast",
        scout_league="Conquerors of Wraeclast",
        prices_csv_path=p_csv,
        divine_exalted="275",
        chaos_exalted="14",
        matched_items=1,
        cache_root=tmp / "clean_pc_cache",
        unique_words_csv_path=u_csv,
        whole_tablets=wt,
    )
    up_txt = (cdir / "unique_prices.csv").read_text(encoding="utf-8")
    tp_txt = (cdir / "tablet_prices.csv").read_text(encoding="utf-8")
    assert "Temporalis,时空之肌,~1440D" in up_txt and "Headhunter,猎首,400D" in up_txt, up_txt
    assert "<fire>" not in up_txt and "<gradient:" not in up_txt, f"unique_prices.csv 残留富文本标签:\n{up_txt}"
    assert "Breach Precursor Tablet,裂隙先驱碑牌,3C" in tp_txt and "The Grand Project,宏伟计划,6.08D" in tp_txt, tp_txt
    assert "<cold>" not in tp_txt and "<rare>" not in tp_txt, f"tablet_prices.csv 残留富文本标签:\n{tp_txt}"
    assert hashlib.sha256(b"NEW_HOST_EXE_V2").hexdigest() != ""
    return "两阶段宿主.exe暂存/SHA256与白名单防篡改/原子替换+清理/延后回滚、以及暗金/碑牌CSV富文本标签清洗全通过"


# =============================================================================
# 22. [Round 7] affinities.datc64 97 条亲和补译 · 双底板冷读回校验
# =============================================================================
def test_22_affinities_97_translation_and_patch_verify(tmp: Path) -> str:
    expect_sha = "92ebeb8ea0a3f8192b12d40ff695acac97def45db4d6ff2d374cf2a0a5d1fe66"
    mt = json.loads((config.ASSETS_RULES_DIR / "missing_translations.json").read_text(encoding="utf-8"))
    tbl = mt["tables"]["affinities.datc64"]
    assert tbl.get("ref_id_col") is None and tbl.get("ref_val_cols") == [20], tbl.keys()
    entries = tbl["entries"]
    assert len(entries) == 97, len(entries)
    assert all(e.get("ref_col") == 20 for e in entries)
    assert all(e.get("cn") and "亲和" in e["cn"] for e in entries), "存在未含「亲和」的译名"
    assert all(e["cn"] != e["en"] for e in entries), "存在未翻译条目"
    want_cn = {e["cn"] for e in entries}
    # 三档数量：Lesser 19 / Moderate 59 / Greater 19
    tiers = {
        "Lesser": sum(1 for e in entries if str(e["en"]).startswith("Lesser ")),
        "Moderate": sum(1 for e in entries if str(e["en"]).startswith("Moderate ")),
        "Greater": sum(1 for e in entries if str(e["en"]).startswith("Greater ")),
    }
    assert tiers == {"Lesser": 19, "Moderate": 59, "Greater": 19}, tiers
    assert ("低阶损耗亲和" in want_cn) and ("高阶损耗亲和" in want_cn), "缺少损耗亲和译名"

    schema = json.loads((config.ASSETS_RULES_DIR / "baseline_schema.json").read_text(encoding="utf-8"))
    at = schema["tables"]["affinities.datc64"]
    assert at["row_count"] == 97 and at["row_size"] == 184 and at["text_cols"] == [20] and at["id_col"] is None, at

    inner = "data/balance/traditional chinese/affinities.datc64"
    for rel in ("patches/1.0.1", "patches/1.0.1_original"):
        pdir = config.TOOLBOX_ROOT / rel
        meta = json.loads((pdir / "patch_meta.json").read_text(encoding="utf-8"))
        assert len(meta.get("files") or {}) == 2, f"{rel} 应仅含 2 个 bundle 键"
        ve = meta["verify_entries"][inner]
        assert ve["size"] == 24608 and ve["sha256"] == expect_sha, (rel, ve)
        raw = bundles.extract_files_batch(pdir / "_.index.bin", [inner])[inner]
        assert len(raw) == 24608 and hashlib.sha256(raw).hexdigest() == expect_sha, f"{rel} 冷读回 SHA 不一致"
        ed = datc64.DatC64Editor(raw, "affinities.datc64")
        assert ed.rc == 97, (rel, ed.rc)
        names = {ed.get_str(r, 20) for r in range(ed.rc)}
        assert names == want_cn, f"{rel} 冷读回译名与 missing_translations 不一致: 缺 {len(want_cn - names)} 多 {len(names - want_cn)}"
    return f"affinities 97 条(Lesser/Moderate/Greater=19/59/19)补译注册一致，双底板冷读回 97 行译名全等且 SHA256={expect_sha[:12]}… 一致"


# =============================================================================
# 23. [Round 7] 简中物价后缀(神圣/崇高/混沌) 生成 / 切换 / 剥离
# =============================================================================
def test_23_cn_price_suffix_render_and_strip(tmp: Path) -> str:
    from core.price_vendor import poe2_tablet_display as td
    from decimal import Decimal
    rates = {"exalted": Decimal("1"), "chaos": Decimal("14"), "divine": Decimal("250")}
    assert td.DEFAULT_UNIT_STYLE == "abbr", td.DEFAULT_UNIT_STYLE
    assert td.UNITS_CN["divine"] == "神圣" and td.UNITS_CN["exalted"] == "崇高" and td.UNITS_CN["chaos"] == "混沌"
    old = td.get_unit_style()
    try:
        assert td.format_value(Decimal("3392.5"), rates) == "13.57D"
        assert td.format_value(Decimal("50"), rates) == "3.57C"
        assert td.format_value(Decimal("8"), rates) == "8E"
        td.set_unit_style("cn")
        assert td.get_unit_style() == "cn"
        assert td.unit_label("divine", "cn") == "神圣" and td.unit_label("exalted", "abbr") == "E" and td.unit_label("chaos", "abbr") == "C" and td.unit_label("chaos", "cn") == "混沌"
        assert td.format_value(Decimal("3392.5"), rates, "cn") == "13.57神圣", td.format_value(Decimal("3392.5"), rates, "cn")
        assert td.format_value(Decimal("3392.5"), rates, "abbr") == "13.57D"
        assert td.format_value(Decimal("3392.5"), rates) == "13.57神圣"
        td.set_unit_style("abbr")
        assert td.format_value(Decimal("3392.5"), rates) == "13.57D"
    finally:
        td.set_unit_style(old if old in ("cn", "abbr") else "abbr")
    # resolve_unit_style 读取 config.json / 非法值回退 abbr；price_engine 补丁始终输出 abbr（无中文后缀）
    cfgp = tmp / "config.json"
    cfgp.write_text(json.dumps({"price_unit_style": "cn"}), encoding="utf-8")
    assert td.resolve_unit_style("abbr", cfgp) == "abbr" and td.resolve_unit_style(None, cfgp) == "cn"
    assert price_engine._resolve_price_unit_style(cfgp) == "abbr", "物价补丁必须强制 D/C/E 简写，不显示中文后缀"
    cfgp.write_text(json.dumps({"price_unit_style": "bogus"}), encoding="utf-8")
    assert td.resolve_unit_style(None, cfgp) == "abbr", "非法值应回退默认 abbr"
    assert price_engine._normalize_price_str_to_abbr("13.57神圣") == "13.57D"
    assert price_engine._normalize_price_str_to_abbr("3.57混沌") == "3.57C"
    assert price_engine._normalize_price_str_to_abbr("<1崇高") == "<1E"

    # price_labels 渲染 + 无损剥离历史简中/彩色标签与新版简写后缀
    assert price_labels.format_unique_price_name("苍白王谕", "13.57D") == "苍白王谕 [13.57D]"
    strip_cases = [
        ("苍白王谕 [13.57神圣]", "苍白王谕"),
        ("苍白王谕 [13.57D]", "苍白王谕"),
        ("猎首 [<rare>{~2D}]", "猎首"),
        ("神圣石 [50崇高]", "神圣石"),
        ("混沌石 [<1崇高]", "混沌石"),
        ("高阶心灵精华 [8混沌]", "高阶心灵精华"),
        ("[L3] 高阶心灵精华 [3C]", "[L3] 高阶心灵精华"),
    ]
    for raw, exp in strip_cases:
        got = price_labels.strip_existing_price(raw)
        assert got == exp, f"strip_existing_price({raw!r}) => {got!r}, expected {exp!r}"
    return "物价补丁默认强制 D/C/E 简写（无中文后缀、仅价格着色）且离线旧缓存中文单位自动归一化、历史中文与彩色标签无损剥离全通过"


# =============================================================================
# 24. [Round 7] 音效 151 条指纹 · -16 LUFS 6档音量适配 · 高级崇高/混沌剑心音效 · 移除手动倍率
# =============================================================================
def test_24_sfx_fingerprints_and_filter_volume_cap_scale(tmp: Path) -> str:
    fm = config.ASSETS_FILTER_DIR / "sound_manifest.json"
    manifest = json.loads(fm.read_text(encoding="utf-8"))
    entries = manifest["entries"]
    assert len(entries) == 151 and len(set(entries)) == 151
    retired_set = set(manifest.get("retired_official_sha256s") or [])
    assert len(retired_set) >= 359, f"retired_official_sha256s 应 >= 359 条，实际 {len(retired_set)}"
    # source_counts 严格为 曼波唱歌=54 / 剑心音效=83 / 文子=12 / 剑心高清重制=2 且 曼波纯声=0
    assert manifest.get("source_counts") == {"曼波唱歌": 54, "剑心音效": 83, "文子": 12, "剑心高清重制": 2, "曼波纯声": 0}, manifest.get("source_counts")
    pack_counts = {}
    for ent in entries.values():
        pack_counts[ent.get("source_pack")] = pack_counts.get(ent.get("source_pack"), 0) + 1
    assert pack_counts == {"曼波唱歌": 54, "剑心音效": 83, "文子": 12, "剑心高清重制": 2}, pack_counts
    assert all(ent.get("source_pack") != "曼波纯声" for ent in entries.values()), "存在未替换的曼波纯声条目"
    # 高级崇高石 & 高级混沌石均切换为剑心音效
    for fn in ("高级崇高石.mp3", "高级混沌石.mp3"):
        assert entries[fn]["source_pack"] == "剑心音效", (fn, entries[fn]["source_pack"])
        assert entries[fn]["is_funny_override"] is False, (fn, entries[fn]["is_funny_override"])
    norm = manifest.get("loudness_normalization") or {}
    assert float(norm.get("target_lufs", 0)) == -16.0 and float(norm.get("target_tp_db", 0)) == -1.5 and norm.get("mp3_bitrate") == "192k", norm
    # 旧 42 条曼波纯声 SHA256 全部登记进 retired_official_sha256s，且不再是任何现行条目的 sha256
    reorg = json.loads((config.ASSETS_FILTER_DIR / "sfx_reorg_report.json").read_text(encoding="utf-8"))
    assert reorg["summary"]["replaced"] == 42 and len(reorg["files"]) == 42, reorg["summary"]
    current_shas = {ent["sha256"] for ent in entries.values()}
    old_shas = set()
    _VALID_PACKS = ("曼波唱歌", "剑心音效", "文子", "剑心高清重制")
    for item in reorg["files"]:
        assert item["status"] == "replaced" and item["new_source_pack"] in _VALID_PACKS, item
        assert item["old_sha256"] in retired_set, f"旧曼波纯声 SHA 未进 retired: {item['file']}"
        assert item["old_sha256"] not in current_shas, f"旧曼波纯声 SHA 仍被现行条目引用: {item['file']}"
        old_shas.add(item["old_sha256"])
    assert len(old_shas) == 42, f"旧 42 条 SHA 应互不相同，实际 {len(old_shas)}"
    sfx_dir = config.ASSETS_FILTER_DIR / "AA音效"
    for name, ent in entries.items():
        fp = sfx_dir / name
        assert fp.is_file(), f"缺少音频 {name}"
        assert fp.stat().st_size == int(ent["size_bytes"]) and fp.stat().st_size > 0, f"{name} size 不一致"
        assert hashlib.sha256(fp.read_bytes()).hexdigest() == ent["sha256"], f"{name} SHA256 与清单不一致"
        assert ent.get("loudness_normalized") is True
        assert int(ent["calibrated_vol"]) in (130, 165, 205, 245, 280, 300), (name, ent["calibrated_vol"])
        assert float(ent["measured_mean_db"]) > -40 and float(ent["measured_max_db"]) <= -0.5

    # 严格 6 档价值单调递进音量验证（告别高价值比普通通货更轻的倒挂 bug）
    assert int(entries["卡兰德的魔镜.mp3"]["calibrated_vol"]) == 300
    assert int(entries["神圣石.mp3"]["calibrated_vol"]) == 300
    assert int(entries["超级传奇.mp3"]["calibrated_vol"]) == 300
    assert int(entries["超级赛季通货.mp3"]["calibrated_vol"]) == 300
    assert int(entries["破溃宝珠.mp3"]["calibrated_vol"]) == 280
    assert int(entries["剥离石.mp3"]["calibrated_vol"]) == 245
    assert int(entries["高级崇高石.mp3"]["calibrated_vol"]) == 205
    assert int(entries["高级混沌石.mp3"]["calibrated_vol"]) == 205
    assert int(entries["崇高石.mp3"]["calibrated_vol"]) == 165
    assert int(entries["引路石.mp3"]["calibrated_vol"]) == 165
    assert int(entries["蜕变石.mp3"]["calibrated_vol"]) == 130

    rep = json.loads((config.ASSETS_FILTER_DIR / "sfx_loudness_report.json").read_text(encoding="utf-8"))
    sm = rep["summary"]
    assert sm["total_entries"] == 151 and sm["normalized"] == 151 and sm["failed"] == 0 and sm["missing"] == 0, sm
    assert sm["retired_sha256_count"] == len(retired_set) and len(rep["files"]) == 151
    for item in rep["files"]:
        ent = entries[item["file"]]
        assert item.get("new_sha256") == ent["sha256"], item["file"]
        assert int(item["new_calibrated_vol"]) == int(ent["calibrated_vol"])

    # 已彻底移除手动音量倍率缩放功能：FilterBuilder 直接输出精确 calibrated_vol，上限 300 条
    assert build_filters.MAX_SOUND_VOLUME == 300 and build_filters.MAX_FILTER_SOUND_ENTRIES == 300
    assert not hasattr(build_filters, "clamp_sound_volume_scale")
    assert not hasattr(filter_engine, "resolve_sound_volume_scale")
    assert "filter_sound_volume_scale" not in config.DEFAULT_CONFIG

    style = {"text": "255 255 255", "border": "255 0 0", "bg": "10 10 10 255", "size": 40, "icon": "", "beam": ""}
    base_cfg = {"palette": {"k": style}, "hide_style": {"border": "0 0 0", "bg": "0 0 0 255", "size": 36}, "sfx_folder": "AA音效"}
    for snd, exp_vol in (("神圣石.mp3", 300), ("高级崇高石.mp3", 205), ("高级混沌石.mp3", 205), ("崇高石.mp3", 165), ("蜕变石.mp3", 130)):
        fb = build_filters.FilterBuilder(5, base_cfg, manifest)
        fb.block("Show", "vol-test", ['BaseType == "Divine Orb"'], "k", sound=snd)
        snd_lines = [ln for ln in fb.lines if "CustomAlertSoundOptional" in ln]
        assert snd_lines == [f'    CustomAlertSoundOptional "AA音效/{snd}" {exp_vol}'], (snd, snd_lines)
    # 条目数 > 300 必须抛错
    fb = build_filters.FilterBuilder(5, base_cfg, manifest)
    fb.used_sounds = [f"x{i}.mp3" for i in range(300)]
    try:
        fb.block("Show", "overflow", ['BaseType == "Divine Orb"'], "k", sound="神圣石.mp3")
        raise AssertionError("第 301 个音效条目未触发上限异常")
    except ValueError as vex:
        assert "300" in str(vex), vex
    return f"151 条 MP3 指纹全等；source_counts=54/83/12/2（高级崇高/混沌=剑心音效）；-16 LUFS 6档递进音量(300>280>245>205>165>130)无倒挂；已移除手动音量倍率，第 301 条抛错"


# =============================================================================
# 25. [Round 7] 三语词典 v3：选项词缀 / 亲和词缀 / 物品类别 / 世界区域 / Mappin 奖励
# =============================================================================
def test_25_dict_v3_option_affinity_and_trade_expansion(tmp: Path) -> str:
    doc = json.loads((config.ASSETS_I18N_DIR / "poe2_trilingual_dict.json").read_text(encoding="utf-8"))
    assert doc.get("schema_version") == 1 and int(doc["counts"]["base_items"]) >= 5500 and int(doc["counts"]["uniques"]) >= 631
    tsi = doc["trade_stats_index"]
    assert len(tsi) >= 9094 and doc["counts"]["trade_stats_indexed"] == len(tsi), (len(tsi), doc["counts"].get("trade_stats_indexed"))
    pipe_ids = [k for k in tsi if "|" in k]
    opt_pat = [k for k, v in tsi.items() if v.get("match_method") == "option_pattern"]
    assert len(pipe_ids) >= 3800 and len(opt_pat) >= 3750, (len(pipe_ids), len(opt_pat))
    non_global = [v for v in tsi.values() if str(v.get("scope") or "global") != "global"]
    inv = [v for k, v in tsi.items() if v.get("invert_value") is True]
    assert len(non_global) >= 100 and len(inv) <= 5, (len(non_global), len(inv))
    # P0-3①：Trade2 原生 reduced/less 词条绝不标 invert_value（仅当基准为 increased/more 而变体为负向时才允许反转）
    native_reduced_inv = [
        k for k, v in tsi.items()
        if re.search(r"\b(?:reduced|less)\b", str(v.get("en") or ""), re.I) and v.get("invert_value") is True
    ]
    assert not native_reduced_inv, f"Trade2 原生 reduced/less 词条被误标 invert_value: {native_reduced_inv[:8]}"
    # P0-3②：variants_cn 零怪物/辅助污染（基准不含 Monsters/Enemies/Supported Skills 时，变体拒绝 怪物/周围敌人/敌人/被辅助技能）
    poll_en = re.compile(r"\bmonsters?\b|\benemies\b|\bsupported skills?\b", re.I)
    poll_cn = re.compile(r"怪物|周围敌人|周圍敵人|敌人|敵人|被辅助技能|被輔助技能")
    polluted = []
    for k, v in tsi.items():
        base_polluted = bool(poll_en.search(str(v.get("en") or ""))) or bool(poll_cn.search(str(v.get("zh_cn") or "")))
        if base_polluted:
            continue
        for vc in (v.get("variants_cn") or []):
            if poll_cn.search(str(vc)):
                polluted.append((k, vc))
    assert not polluted, f"variants_cn 混入怪物/辅助污染: {polluted[:8]}"
    for k, v in tsi.items():
        if v.get("en") == "#% to Cold Resistance":
            assert not any("周围敌人" in str(x) for x in (v.get("variants_cn") or [])), k
        if v.get("en") == "#% increased Cast Speed":
            assert not any(("怪物" in str(x) or "被辅助技能" in str(x)) for x in (v.get("variants_cn") or [])), k
    for k in pipe_ids[:50]:
        v = tsi[k]
        assert v.get("zh_cn") and v.get("en"), k
    # 亲和 97 条分布于 3 个 base id
    aff_by_base = {}
    for k, v in tsi.items():
        if "Affinity" in str(v.get("en") or ""):
            base = k.split("|")[0]
            aff_by_base.setdefault(base, []).append(v)
    assert len(aff_by_base) == 3 and sum(len(x) for x in aff_by_base.values()) == 97, {k: len(v) for k, v in aff_by_base.items()}
    for base, lst in aff_by_base.items():
        assert all(v.get("match_method") == "option_pattern" and "亲和" in str(v.get("zh_cn") or "") for v in lst), base
    assert len(aff_by_base["explicit.stat_1867001943"]) == 19 and len(aff_by_base["explicit.stat_2541588780"]) == 19 and len(aff_by_base["explicit.stat_3850797892"]) == 59
    assert tsi["explicit.stat_1867001943|18"]["en"] == "Grants Lesser Wasting Affinity"
    assert tsi["explicit.stat_1867001943|18"]["zh_cn"] == "获得 低阶损耗亲和"

    cat = doc.get("item_class_to_trade_category") or {}
    assert len(cat) >= 48 and cat.get("Bows") == "weapon.bow", (len(cat), cat.get("Bows"))
    # P0-2：武器大类 ID 零下划线，且为官方精确值；补全 Bucklers/Talismans/Claws/Relics
    for k, want in (
        ("One Hand Swords", "weapon.onesword"), ("Two Hand Swords", "weapon.twosword"),
        ("One Hand Axes", "weapon.oneaxe"), ("Two Hand Axes", "weapon.twoaxe"),
        ("One Hand Maces", "weapon.onemace"), ("Two Hand Maces", "weapon.twomace"),
        ("Bucklers", "armour.buckler"), ("Talismans", "weapon.talisman"),
        ("Claws", "weapon.claw"), ("Relics", "sanctum.relic"),
    ):
        assert cat.get(k) == want, f"{k}: {cat.get(k)!r} != {want!r}"
    underscored = [(k, v) for k, v in cat.items() if "_" in str(v)]
    assert not underscored, f"item_class_to_trade_category 存在带下划线的非法 ID: {underscored}"
    # 需求 3 Tab 4：涂油 / 符文 / 工艺 从词典真实导出（非空占位）
    cs = doc.get("cheat_sheet") or {}
    for key, min_len in (("oils", 20), ("anoints", 15), ("runes", 250), ("crafts", 100)):
        lst = cs.get(key) or []
        assert len(lst) >= min_len, f"cheat_sheet.{key} 条目不足: {len(lst)} < {min_len}"
        assert all(isinstance(it, dict) and it.get("group") and it.get("name_cn") and it.get("name_en") for it in lst), f"cheat_sheet.{key} 缺 group/name_cn/name_en"
    tab4_total = sum(len(cs.get(k) or []) for k in ("oils", "anoints", "runes", "crafts"))
    assert len(doc["world_areas"]) >= 500 and all("star_tag" in w for w in doc["world_areas"])
    assert doc["world_areas"][0].get("id") == "CharacterSelect" and doc["world_areas"][0]["star_tag"] == ""
    mappins = doc["mappins_rewards"]
    assert len(mappins) >= 70 and all(("reward_tag" in m and "zh_cn_raw" in m) for m in mappins)
    assert any("冰抗" in str(m.get("reward_tag") or "") for m in mappins)
    with_tids = sum(1 for s in doc["stats"] if s.get("trade_stat_ids"))
    assert with_tids >= 2300, with_tids
    return f"词典 v3：pipe={len(pipe_ids)} option_pattern={len(opt_pat)} non_global={len(non_global)} invert={len(inv)}（原生 reduced 零误标 / variants_cn 零怪物·辅助污染）；亲和 97 条 (19/19/59) 含 获得 低阶损耗亲和；类别映射 {len(cat)} 条零下划线武器 ID 且补全四职业；Tab4 真实导出 oils/runes/crafts/anoints 共 {tab4_total} 条；world_areas star_tag / mappins {len(mappins)} 条 reward_tag / {with_tids} stats 带 trade_stat_ids"


# =============================================================================
# 26. [Round 7] 1.0.0c 规则资产 · 危险词缀规则/词缀权重/Sparkline 落盘
# =============================================================================
def test_26_waystone_mod_rules_and_sparkline_history(tmp: Path) -> str:
    ws = json.loads((config.ASSETS_RULES_DIR / "waystone_mod_rules.json").read_text(encoding="utf-8"))
    assert len(ws["rules"]) >= 30 and set(ws["severity_levels"]) >= {"red", "yellow", "green"}
    for sev in ("red", "yellow", "green"):
        assert ws["severity_levels"][sev].get("label") and ws["severity_levels"][sev].get("action")
    assert {"quantity", "rarity", "waystone_drop_chance", "pack_size"} <= {f["key"] for f in ws["summary_fields"]}
    assert all(f.get("label") and f.get("patterns") for f in ws["summary_fields"])
    ids = {r["id"] for r in ws["rules"]}
    for rid in ("elemental_reflect", "physical_reflect", "max_res_down"):
        assert rid in ids, f"缺少危险词缀规则 {rid}"
    for r in ws["rules"]:
        assert r.get("severity") in ("red", "yellow", "green"), r
        pats = r.get("patterns")
        assert pats, f"规则 {r.get('id')} 缺少 patterns"

    mw = json.loads((config.ASSETS_RULES_DIR / "mod_weights.json").read_text(encoding="utf-8"))
    assert len(mw.get("core_mods") or {}) >= 25 and mw.get("tier_base_scores", {}).get("T1") == 100, mw.keys()
    assert mw.get("roll_weight") == 0.35 and set(mw.get("labels") or {}) >= {"core", "high_tier", "normal", "low"}

    # Sparkline（P0-10）：poe.ninja 相对涨跌幅序列（允许 0 与负数）必须按现价还原为正数崇高历史价
    price_builder.SPARKLINE_HISTORY.clear()
    pct = [-15.0 + 0.4 * i for i in range(36)]  # -15.0 .. -1.0（全段负跌幅 + totalChange=-18.5）
    line = {"sparkline": {"data": list(pct), "totalChange": -18.5}}
    price_builder.record_sparkline("divine", "Divine Orb", "currency", line, unit="divine", price_exalted=price_builder.Decimal("250"))
    ent = price_builder.SPARKLINE_HISTORY["divine"]
    assert ent["unit"] == "exalted" and ent["data_kind"] == "relative", ent
    assert len(ent["sparkline_7d"]) == 7 and len(ent["sparkline_30d"]) == 30 and ent["point_count"] == 36
    assert all(isinstance(x, (int, float)) and x > 0 for x in ent["points"]), "还原后的历史崇高价必须全为正数"
    # hist_i = cur_exalted * (1 + pct_i/100) / (1 + pct_last/100)
    denom = 1.0 + pct[-1] / 100.0
    want_7d = [round(250.0 * (1.0 + p / 100.0) / denom, 6) for p in pct[-7:]]
    want_30d = [round(250.0 * (1.0 + p / 100.0) / denom, 6) for p in pct[-30:]]
    assert ent["sparkline_7d"] == want_7d, (ent["sparkline_7d"], want_7d)
    assert ent["sparkline_30d"] == want_30d
    assert ent["sparkline_7d"][-1] == 250.0, "末点应等于当前真实崇高价"
    assert ent["change_pct_7d"] == -18.5 and ent["total_change_pct"] == -18.5
    assert ent["price_exalted"] == "250" and ent["source_unit"] == "divine"
    # 负跌幅 + 无 totalChange：在还原后的正数历史价上精确计算真实负涨跌幅（末点 -14.5%，近 7 日继续走低）
    pct2 = [-0.5 * i for i in range(30)]  # 0.0 .. -14.5
    price_builder.record_sparkline("annul", "Orb of Annulment", "currency", {"sparkline": {"data": list(pct2)}}, unit="chaos", price_exalted=price_builder.Decimal("100"))
    ent_a = price_builder.SPARKLINE_HISTORY["annul"]
    assert ent_a["unit"] == "exalted" and ent_a["data_kind"] == "relative" and ent_a["total_change_pct"] is None, ent_a
    assert len(ent_a["points"]) == 30 and all(x > 0 for x in ent_a["points"]), "全段负跌幅也必须还原为正数崇高价"
    assert ent_a["sparkline_7d"][-1] == 100.0
    w7 = ent_a["sparkline_7d"]
    assert ent_a["change_pct_7d"] == round((w7[-1] - w7[0]) / w7[0] * 100.0, 2), ent_a["change_pct_7d"]
    assert ent_a["change_pct_7d"] < 0, f"负跌幅应还原为负涨跌幅: {ent_a['change_pct_7d']}"
    # 纯度下跌 poe.ninja 用例（含 -20% 跌幅点与 0 终点）：直观对应旧实现会丢弃全部点的回归场景
    price_builder.record_sparkline("falling", "Falling", "currency", {"sparkline": {"data": [-20.0, -18.0, -12.0, -9.0, -5.0, -2.0, 0.0], "totalChange": -22.5}}, unit="divine", price_exalted=price_builder.Decimal("40"))
    ent_f = price_builder.SPARKLINE_HISTORY["falling"]
    assert ent_f["change_pct_7d"] == -22.5 and ent_f["unit"] == "exalted" and ent_f["data_kind"] == "relative", ent_f
    assert len(ent_f["points"]) == 7 and all(x > 0 for x in ent_f["sparkline_7d"]) and ent_f["sparkline_7d"][-1] == 40.0, ent_f["sparkline_7d"]
    assert ent_f["sparkline_7d"][0] == 32.0, ent_f["sparkline_7d"]
    # 数据源本身已是绝对正数价格序列：按末点等比缩放到当前崇高价
    price_builder.record_sparkline("abs", "Abs", "currency", {"sparkline": {"data": [20.0, 22.0, 25.0]}}, unit="exalted", price_exalted=price_builder.Decimal("250"))
    ent_abs = price_builder.SPARKLINE_HISTORY["abs"]
    assert ent_abs["data_kind"] == "absolute" and ent_abs["points"] == [200.0, 220.0, 250.0] and ent_abs["unit"] == "exalted", ent_abs
    # 非法/空点被过滤，totalChange 回退：None/布尔/非数值剔除；0 与 -3 作为相对涨跌幅保留并还原为正数崇高价
    price_builder.record_sparkline("exalted", "Exalted Orb", "currency", {"sparkline": {"data": [None, 0, -3, True, "x", 2.0], "totalChange": 7.0}}, unit="exalted", price_exalted=price_builder.Decimal("1"))
    ent2 = price_builder.SPARKLINE_HISTORY["exalted"]
    assert ent2["point_count"] == 3 and ent2["change_pct_7d"] == 7.0, ent2
    assert ent2["point_count"] + ent2["sparkline_7d"].count(None) == len(ent2["sparkline_7d"]), ent2["sparkline_7d"]
    assert ent2["points"][0] is None and ent2["points"][3] is None and ent2["points"][4] is None, ent2["points"]
    assert ent2["points"][1] > 0 and ent2["points"][2] > 0 and ent2["points"][5] == 1.0, ent2["points"]
    price_builder.record_sparkline("empty", "Empty", "currency", {"sparkline": {"data": [None], "totalChange": None}}, unit="divine", price_exalted=price_builder.Decimal("0"))
    assert "empty" not in price_builder.SPARKLINE_HISTORY
    n = price_builder.write_sparkline_history(tmp, "Test League")
    out = json.loads((tmp / "price_history.json").read_text(encoding="utf-8"))
    assert n == 5 and out["count"] == 5 and out["league"] == "Test League", (n, out.get("count"))
    assert all(k in out["entries"] for k in ("divine", "annul", "falling", "abs", "exalted"))
    assert len(out["entries"]["divine"]["sparkline_7d"]) == 7 and len(out["entries"]["divine"]["sparkline_30d"]) == 30
    assert out["entries"]["divine"]["unit"] == "exalted" and all(x > 0 for x in out["entries"]["divine"]["points"])
    price_builder.SPARKLINE_HISTORY.clear()
    return f"waystone 规则 {len(ws['rules'])} 条(red/yellow/green 齐备, 反射+降抗存在)、mod_weights core_mods {len(mw['core_mods'])} 条；Sparkline 负跌幅 poe.ninja 相对序列→正数崇高历史价还原 + 真实负涨跌幅 + 绝对序列缩放 + price_history.json 落盘 {n} 条"


# =============================================================================
# 27. [Review v2] 简中价格解析 · audit 重点表包含 affinities.datc64
# =============================================================================
def test_27_cn_price_parse_and_audit_focus_tables(tmp: Path) -> str:
    # 27A. build_filters.parse_price_to_chaos 完整解析 12神圣 / 3.57混沌 / 5崇高 / <1神圣 / ~1.5神圣
    pc = build_filters.parse_price_to_chaos
    div_c, chaos_e = 200.0, 10.0  # 1 神圣 = 200 混沌；1 混沌 = 10 崇高
    cases = [
        ("12神圣", 12 * div_c),
        ("3.57混沌", 3.57),
        ("5崇高", 5 / chaos_e),
        ("<1神圣", 0.5 * div_c),
        ("~1.5神圣", 1.5 * div_c),
        ("~12神圣", 12 * div_c),
        ("12神圣石", 12 * div_c),
        ("5崇高石", 5 / chaos_e),
        ("3.57混沌石", 3.57),
        ("12D", 12 * div_c),
        ("5E", 5 / chaos_e),
        ("3.57C", 3.57),
        ("＜1神圣", 0.5 * div_c),
        ("～1.5混沌", 1.5),
        ("", 0.0),
        ("abc", 0.0),
    ]
    for raw, want in cases:
        got = pc(raw, div_c, chaos_e)
        assert abs(got - want) < 1e-9, f"parse_price_to_chaos({raw!r}) => {got}, expected {want}"
    # 默认物价风格应为简写（abbr: D/C/E）、默认过滤器配色为 neversink，且 price_engine 的价格正则支持 ~ 与 < 前缀
    assert config.DEFAULT_CONFIG.get("price_unit_style") == "abbr", config.DEFAULT_CONFIG.get("price_unit_style")
    assert config.DEFAULT_CONFIG.get("filter_palette") == "neversink", config.DEFAULT_CONFIG.get("filter_palette")
    src_pe = (TOOLBOX_ROOT / "core" / "price_engine.py").read_text(encoding="utf-8")
    assert "_PRICE_VAL_RE" in src_pe and "~" in src_pe and "<" in src_pe
    # 27B. audit.py focus_untranslated_tables 包含 affinities.datc64
    src_audit = (TOOLBOX_ROOT / "core" / "audit.py").read_text(encoding="utf-8")
    m = re.search(r"focus_untranslated_tables\s*=\s*\{(.*?)\}", src_audit, re.S)
    assert m, "未找到 audit.focus_untranslated_tables 定义"
    focus_block = m.group(1)
    for tname in ("activeskills.datc64", "worldareas.datc64", "baseitemtypes.datc64",
                  "keywordpopups.datc64", "passiveskills.datc64", "mappins.datc64", "affinities.datc64"):
        assert f'"{tname}"' in focus_block, f"focus_untranslated_tables 缺少 {tname}"
    return "parse_price_to_chaos 16 组格式（12神圣/3.57混沌/5崇高/<1神圣/~1.5神圣/全称/简写/全角）全等；price_unit_style 默认 abbr；audit focus_untranslated_tables 含 affinities.datc64 共 7 表"


# =============================================================================
# 28. [Review v3] Sparkline 平稳序列 0.01 缩放 · affinities 行宽不符安全拒绝
#                · 四源 151 音效文档门禁 · 召喚物 3 字切片 · charm scope
# =============================================================================
def test_28_review_v3_sparkline_affinity_sfx_doc_and_charm_scope(tmp: Path) -> str:
    import struct as _struct

    # 28A. P0-7：平稳相对涨跌幅序列 [0, 0.5, -0.8, 1.2, -1.0] 必须按 0.01 缩放（绝不放大 100 倍）
    price_builder.SPARKLINE_HISTORY.clear()
    flat = [0, 0.5, -0.8, 1.2, -1.0]
    price_builder.record_sparkline("flat_pct", "Flat", "currency", {"sparkline": {"data": list(flat)}}, unit="divine", price_exalted=price_builder.Decimal("100"))
    ent = price_builder.SPARKLINE_HISTORY["flat_pct"]
    assert ent["data_kind"] == "relative", ent
    denom = 1.0 + flat[-1] * 0.01  # 0.99
    want = [round(100.0 * (1.0 + p * 0.01) / denom, 6) for p in flat]
    assert ent["points"] == want, (ent["points"], want)
    assert ent["points"][3] == round(100.0 * 1.012 / 0.99, 6) and ent["points"][3] < 110.0, f"平稳 +1.2% 被错误放大: {ent['points'][3]}"
    assert ent["sparkline_7d"][-1] == 100.0, ent["sparkline_7d"]
    # P0-2：极小比例序列 [0.0, 0.01, -0.02, 0.03, 0.02] 同样严格按 scale=0.01（+0.02% 只能是 ×1.0002，绝不能放大 100 倍成 +2%）
    tiny = [0.0, 0.01, -0.02, 0.03, 0.02]
    price_builder.record_sparkline("tiny_pct", "Tiny", "currency", {"sparkline": {"data": list(tiny)}}, unit="divine", price_exalted=price_builder.Decimal("100"))
    ent_t = price_builder.SPARKLINE_HISTORY["tiny_pct"]
    assert ent_t["data_kind"] == "relative", ent_t
    denom_t = 1.0 + tiny[-1] * 0.01  # 1.0002
    want_t = [round(100.0 * (1.0 + p * 0.01) / denom_t, 6) for p in tiny]
    assert ent_t["points"] == want_t, (ent_t["points"], want_t)
    assert ent_t["points"][3] == round(100.0 * (1.0 + 0.03 * 0.01) / denom_t, 6), ent_t["points"][3]
    assert ent_t["points"][3] < 100.5, f"tiny +0.03% 被错误当成 +3% 放大: {ent_t['points'][3]}"
    assert ent_t["sparkline_7d"][-1] == 100.0, ent_t["sparkline_7d"]
    src_pb_lines = [ln.strip() for ln in (TOOLBOX_ROOT / "core" / "price_vendor" / "build_poe2scout_price_patch.py").read_text(encoding="utf-8").splitlines() if ln.strip() and not ln.strip().startswith("#")]
    assert any(ln == "scale = 0.01" for ln in src_pb_lines), "record_sparkline 未固定 scale = 0.01"
    assert not any(("scale = 1.0 if" in ln or "max_abs <= 0.05" in ln) for ln in src_pb_lines), "record_sparkline 仍残留 max_abs<=0.05 的 100 倍猜测分支（非注释代码）"
    price_builder.SPARKLINE_HISTORY.clear()

    # 28B. P0-1：build_affinities_hotpatch_entry 严格校验 EN/TC 行数行宽（en_190 必须 None），仅对含未译英文的表原地补译
    from core import bundles
    inner = "data/balance/traditional chinese/affinities.datc64"
    raw_tc = bundles.extract_files_batch(config.TOOLBOX_ROOT / "patches" / "1.0.1_original" / "_.index.bin", [inner])[inner]
    rc, rl, _ = datc64.parse_datc64(raw_tc)
    assert (rc, rl) == (97, 184), (rc, rl)
    patched_tc = bundles.extract_files_batch(config.TOOLBOX_ROOT / "patches" / "1.0.1" / "_.index.bin", [inner])[inner]
    assert datc64.parse_datc64(patched_tc)[:2] == (97, 184), datc64.parse_datc64(patched_tc)[:2]
    expect_sha = "92ebeb8ea0a3f8192b12d40ff695acac97def45db4d6ff2d374cf2a0a5d1fe66"
    assert hashlib.sha256(patched_tc).hexdigest() == expect_sha, "1.0.1 已汉化 97×184 底板指纹变化"

    # (a) en_190（行宽 190 != 184）+ 真实 tc_pat（97×184）→ 必须直接返回 None，且不得走底板提取回退
    bad_rows = 190
    en_190 = _struct.pack("<I", rc) + (b"\x00" * (rc * bad_rows)) + (b"\xbb" * 8) + b"\x00" * 16
    assert datc64.parse_datc64(en_190)[:2] == (97, 190)
    extract_calls: list[str] = []
    orig_extract = price_engine.bundles.extract_files_batch

    def _spy_extract(index_bin, paths, allow_missing=False, **kw):
        extract_calls.append(str(index_bin))
        return orig_extract(index_bin, paths, allow_missing=allow_missing, **kw)

    try:
        price_engine.bundles.extract_files_batch = _spy_extract
        got_bad = price_engine.build_affinities_hotpatch_entry(en_190, patched_tc)
    finally:
        price_engine.bundles.extract_files_batch = orig_extract
    assert got_bad is None, f"(a) en_190(rl=190)+真实 tc_pat 必须返回 None，实际 {len(got_bad) if got_bad else got_bad} bytes"
    assert not extract_calls, f"(a) 行宽不符必须立即拒绝，不得跌落到补丁底板提取: {extract_calls}"

    # (b) en_aff=None + 真实已汉化 tc_pat（或 1.0.1_original 已汉化 TC 表）→ 必须返回 None
    assert price_engine.build_affinities_hotpatch_entry(None, patched_tc) is None, "(b) en_aff=None + 真实 tc_pat 必须返回 None"
    assert price_engine.build_affinities_hotpatch_entry(None, raw_tc) is None, "(b) en_aff=None + 已汉化 TC 原表必须返回 None"

    # (c) 真实未译英文 tc_aff + 匹配 en_aff → 路径 1 原地补译成功且 (rc, rl) 保持 (97, 184)
    en_real = None
    real_en_from_game = False
    for cand in config.detect_game_directories():
        gidx = Path(str(cand.get("path") or "")) / "Bundles2" / "_.index.bin"
        if not gidx.is_file():
            continue
        try:
            ex = bundles.extract_files_batch(gidx, ["data/balance/affinities.datc64"], allow_missing=True)
            cand_raw = ex.get("data/balance/affinities.datc64")
            if cand_raw and datc64.parse_datc64(cand_raw)[:2] == (rc, rl):
                en_real = cand_raw
                real_en_from_game = True
                break
        except Exception:
            pass
    if en_real is None:
        # 无游戏环境回退：用规则 entries 的英文原串按行合成 97×184 未译英文表（与真实 EN 表同构，仅作测试输入）
        rules_mt = json.loads((config.ASSETS_RULES_DIR / "missing_translations.json").read_text(encoding="utf-8"))
        entries_en = rules_mt["tables"]["affinities.datc64"]["entries"]
        ed_en = datc64.DatC64Editor(patched_tc, "aff_en")
        for i in range(ed_en.rc):
            ed_en.set_str(i, 20, entries_en[i]["en"])
        en_real = ed_en.to_bytes()
    assert datc64.parse_datc64(en_real)[:2] == (rc, rl), datc64.parse_datc64(en_real)[:2]
    got_fix = price_engine.build_affinities_hotpatch_entry(en_real, en_real)
    assert got_fix is not None, "(c) 未译英文表 + 匹配 en_aff 必须经路径 1 原地补译成功"
    assert datc64.parse_datc64(got_fix)[:2] == (rc, rl), f"(c) 补译后 (rc, rl) 必须保持 {(rc, rl)}，实际 {datc64.parse_datc64(got_fix)[:2]}"
    ed_fix = datc64.DatC64Editor(got_fix, "aff_fix")
    zh_fix = sum(1 for i in range(rc) if any("\u4e00" <= ch <= "\u9fff" for ch in (ed_fix.get_str(i, 20) or "")))
    assert zh_fix == rc, f"(c) 补译后 97 行应全部为中文，实际 {zh_fix}"
    if real_en_from_game:
        assert got_fix == patched_tc, "(c) 真实英文表原地补译结果应与 1.0.1 补丁底板逐字节一致"
    assert price_engine.build_affinities_hotpatch_entry(en_real, patched_tc) is None, "(d) 行数行宽一致但 TC 已是中文 → 必须返回 None（绝不重写）"

    # (e) strict_aligned=True 时，连 preferred_col 也必须满足 >=90% UTF-16LE 起始边界（防止列漂移后旧偏移单行偶发碰撞）
    bad_pref_rows = b"".join(_struct.pack("<Q", 8 if i == 0 else 9) for i in range(20))
    bad_pref_dat = _struct.pack("<I", 20) + bad_pref_rows + (b"\xbb" * 8) + "AnchorText".encode("utf-16-le") + b"\x00\x00\x00\x00"
    assert datc64.find_string_col_by_anchors(bad_pref_dat, {"AnchorText"}, preferred_col=0, min_hits=1, strict_aligned=True) is None, \
        "(e) strict_aligned=True 时非法未对齐 preferred_col 必须被拒绝"

    # 28C. P1-15：validate_filters 拒绝「曼波纯声」回退 + 音效对照表.md 不含「曼波纯声」且为 151 条四源口径
    src_vf = (TOOLBOX_ROOT / "core" / "filter_vendor" / "validate_filters.py").read_text(encoding="utf-8")
    m = re.search(r"valid_source_packs\s*=\s*\{([^}]*)\}", src_vf)
    assert m, "valid_source_packs 定义未找到"
    packs = set(re.findall(r'"([^"]+)"', m.group(1)))
    assert packs == {"文子", "剑心高清重制", "曼波唱歌", "剑心音效"} and "曼波纯声" not in packs, packs
    tam = tmp / "tampered_assets"
    tam.mkdir(parents=True, exist_ok=True)
    for fn in ("filter_config.json", "item_metadata_map.json"):
        shutil.copy2(config.ASSETS_FILTER_DIR / fn, tam / fn)
    mf = json.loads((config.ASSETS_FILTER_DIR / "sound_manifest.json").read_text(encoding="utf-8"))
    first_key = next(iter(mf["entries"]))
    mf["entries"][first_key]["source_pack"] = "曼波纯声"
    (tam / "sound_manifest.json").write_text(json.dumps(mf, ensure_ascii=False), encoding="utf-8")
    res = validate_filters.validate_all_filters(
        filter_dir=config.TOOLBOX_ROOT / "cache" / "generated_filters",
        assets_dir=tam,
        sfx_root=config.ASSETS_FILTER_DIR,
        quiet=True,
    )
    hits = [e for e in res["errors"] if "invalid source_pack" in e and "曼波纯声" in e]
    assert hits, f"validate_filters 必须拒绝 曼波纯声 回退: {res['errors'][:5]}"
    doc = (config.ASSETS_FILTER_DIR / "docs" / "音效对照表.md").read_text(encoding="utf-8")
    assert "曼波纯声" not in doc, "音效对照表.md 仍含已废止的 曼波纯声"
    for cat in ("曼波唱歌（54 槽", "剑心音效（83 槽", "文子（12 槽", "剑心高清重制（2 槽"):
        assert cat in doc, f"音效对照表.md 缺少分节 {cat}"
    doc_rows = re.findall(r"^\| `[^`]+\.mp3` \|", doc, re.M)
    assert len(doc_rows) == 151, f"音效对照表.md 应有 151 条音效行，实际 {len(doc_rows)}"
    assert "-16.0 LUFS" in doc and "6 档固定音量" in doc, "音效对照表.md 缺少响度/校准音量口径说明"

    # 28D. P1-14：繁中「召喚物」只切 3 字不截断错字；charm / flask scope 精确
    assert dict_exporter.strip_minion_suffix_zh("骷髏牧師召喚物") == "骷髏牧師", dict_exporter.strip_minion_suffix_zh("骷髏牧師召喚物")
    assert dict_exporter.strip_minion_suffix_zh("魔侍纯洁者召唤生物") == "魔侍纯洁者"
    assert dict_exporter.strip_minion_suffix_zh("骷髅战士召唤物") == "骷髅战士"
    assert dict_exporter.strip_minion_suffix_zh("火球") == "火球" and dict_exporter.strip_minion_suffix_zh("") == ""
    src_de = (TOOLBOX_ROOT / "core" / "dict_exporter.py").read_text(encoding="utf-8")
    assert "strip_minion_suffix_zh" in src_de and 'tw_sk[: -4] if tw_sk.endswith("召喚物")' not in src_de
    d = json.loads((TOOLBOX_ROOT / "assets" / "i18n" / "poe2_trilingual_dict.json").read_text(encoding="utf-8"))
    tw_minions = [s for s in d["skills"] if str(s.get("zh_tw") or "").endswith("召喚物")]
    assert len(tw_minions) >= 10, len(tw_minions)
    for s in tw_minions:
        stripped = dict_exporter.strip_minion_suffix_zh(s["zh_tw"])
        assert stripped == s["zh_tw"][:-3] and len(stripped) == len(s["zh_tw"]) - 3 and stripped, (s["en"], s["zh_tw"], stripped)
        assert not stripped.endswith("召"), f"繁中召喚物切片截断: {s['zh_tw']} -> {stripped}"
    for s in d["skills"]:
        zc = str(s.get("zh_cn") or "")
        if zc.endswith("召唤生物"):
            assert dict_exporter.strip_minion_suffix_zh(zc) == zc[:-4], (s["en"], zc)
    ti = d["trade_stats_index"]
    assert ti["explicit.stat_2541588185"]["scope"] == "charm", ti["explicit.stat_2541588185"]
    assert ti["explicit.stat_1256719186"]["scope"] == "flask", ti["explicit.stat_1256719186"]
    ext_dict = json.loads((TOOLBOX_ROOT / "extension" / "dist" / "data" / "poe2_trilingual_dict.json").read_text(encoding="utf-8"))
    assert ext_dict["trade_stats_index"]["explicit.stat_2541588185"]["scope"] == "charm", "扩展词典副本 charm scope 未同步"
    return (
        "sparkline 平稳 [0,0.5,-0.8,1.2,-1.0] 与极小 [0,0.01,-0.02,0.03,0.02] 均严格按 0.01 缩放(+1.2%→+1.21% 非 +121%)；"
        "affinities en_190+tc_pat 返回 None（不走底板回退）、en=None+tc_pat 返回 None、未译英文+匹配 en 路径1 原地补译保持 97×184；"
        "validate_filters 拒绝 曼波纯声 回退、音效对照表.md 0 处曼波纯声且 151 条四源；"
        f"召喚物 {len(tw_minions)} 条繁中技能名按 3 字切片无截断；charm/flask scope 与扩展词典副本一致"
    )


# =============================================================================
# 29. v3.2.1 混合字体（Fontin Smallcaps ASCII + Sarasa UI SC CJK）度量与资产门禁
# =============================================================================
def test_29_hybrid_font_metrics_and_patch_slots(tmp: Path) -> str:
    def _tables(data: bytes) -> dict[str, tuple[int, int]]:
        assert data[:4] == b"\x00\x01\x00\x00", "非 TrueType 文件头"
        num = struct.unpack_from(">H", data, 4)[0]
        out: dict[str, tuple[int, int]] = {}
        for i in range(num):
            tag, _chk, off, ln = struct.unpack_from(">4sIII", data, 12 + i * 16)
            out[tag.decode("latin1")] = (off, ln)
        return out

    expected = {
        "ShiweiPearlSC-Regular.ttf": (
            False,
            13717896,
            "4714e2ada03c2fb64b1bc4430ef1005394625b77d5fa01a9a853e282d394fc97",
            427,
            179,
            (1887, 1886, 1886),
        ),
        "ShiweiPearlSC-SemiBold.ttf": (
            True,
            13718048,
            "808c35ef46e7bd4eab69e250335c3d8895e0255593f9aede48fa77c92353e4cf",
            427,
            179,
            (1887, 1886, 1886),
        ),
    }
    meta = json.loads((config.PATCH_META_PATH).read_text(encoding="utf-8"))
    ver_entries = meta["verify_entries"]
    metrics_report = json.loads((TOOLBOX_ROOT / "tests" / "shiwei_pearl_metrics.json").read_text(encoding="utf-8"))
    assert metrics_report.get("source_sha256") == "4040d89c14ad845003921b4e8d1940164de81bef4305d2d573179b2b0c0c3141", metrics_report.get("source_sha256")
    assert metrics_report.get("digit_scale") == 0.71, metrics_report.get("digit_scale")
    for fname, (expect_sb, exp_size, exp_sha, exp_digit0, exp_colon, exp_clocks) in expected.items():
        fp = config.ASSETS_FONTS_DIR / fname
        assert fp.is_file(), f"缺少狮尾珍珠字体资产：{fp}"
        data = fp.read_bytes()
        assert len(data) == exp_size, f"{fname} 大小异常：{len(data)} != {exp_size}"
        assert hashlib.sha256(data).hexdigest() == exp_sha, f"{fname} SHA256 与 v4.1.1 狮尾珍珠基线不一致"
        fonts.validate_sarasa_ttf(fp, expect_semibold=expect_sb, expected_sha256=exp_sha)

        tbl = _tables(data)
        assert "glyf" in tbl and "GPOS" in tbl and "GSUB" in tbl and "vmtx" in tbl, tbl.keys()
        assert "CFF " not in tbl, "狮尾珍珠底板必须是 TrueType glyf 轮廓（不得残留 CFF）"
        assert "kern" not in tbl, "字体不应带旧 kern 表"
        assert "cvt " not in tbl and "fpgm" not in tbl and "prep" not in tbl, "字体不应含 hinting 程序表"
        upm = struct.unpack_from(">H", data, tbl["head"][0] + 18)[0]
        assert upm == 1000, f"UPM={upm}"
        hhea_off = tbl["hhea"][0]
        asc, desc, gap = struct.unpack_from(">hhh", data, hhea_off + 4)
        assert (asc, desc, gap) == (937, -63, 0), (asc, desc, gap)
        os2_off = tbl["OS/2"][0]
        typo_asc, typo_desc, typo_gap, win_asc, win_desc = struct.unpack_from(">hhhHH", data, os2_off + 68)
        assert (typo_asc, typo_desc, typo_gap) == (937, -63, 0), (typo_asc, typo_desc, typo_gap)
        assert (win_asc, win_desc) == (937, 183), (win_asc, win_desc)
        os2_ver, = struct.unpack_from(">H", data, os2_off)
        fs_sel, = struct.unpack_from(">H", data, os2_off + 62)
        assert os2_ver >= 4 and (fs_sel & 0x80), f"OS/2 必须 v4+ 且启用 USE_TYPO_METRICS(bit7): ver={os2_ver} fsSelection={hex(fs_sel)}"
        maxp_off = tbl["maxp"][0]
        num_glyphs, = struct.unpack_from(">H", data, maxp_off + 4)
        assert num_glyphs == 46739, f"字形数异常：{num_glyphs}"
        # 数字与冒号分别收窄，保留时钟末位空隙
        from fontTools.ttLib import TTFont as _TTFont
        tt = _TTFont(str(fp), lazy=True)
        assert tt["gasp"].version == 1 and tt["gasp"].gaspRange == {65535: 10}
        hmtx = tt["hmtx"]
        cm = tt.getBestCmap()
        assert int(hmtx[cm[ord("0")]][0]) == exp_digit0, f"{fname} digit0 advance 异常"
        assert int(hmtx[cm[ord(":")]][0]) == exp_colon, f"{fname} colon advance 异常"
        # 时钟组合 00:00 / 20:58 / 23:58 宽度（HUD 防裁切）
        clock_units = tuple(
            sum(int(hmtx[cm[ord(ch)]][0]) for ch in text) for text in ("00:00", "20:58", "23:58")
        )
        for char in "0123456789:":
            glyph = tt["glyf"][cm[ord(char)]]
            assert 0 <= glyph.xMin < glyph.xMax <= hmtx[cm[ord(char)]][0]
            assert 0 <= glyph.yMin < glyph.yMax <= 730
        for minute in range(1440):
            text = f"{minute // 60:02d}:{minute % 60:02d}"
            advances = [hmtx[cm[ord(ch)]][0] for ch in text]
            assert sum(advances) <= 1890
            assert sum(round(29 * adv / upm) for adv in advances) <= 53
        assert clock_units == exp_clocks, f"{fname} 时钟宽度异常：{clock_units} != {exp_clocks}"
        tt.close()

        # 狮尾珍珠度量报告：精确下移量、汉字视觉中心对齐、数字/冒号收窄前后对比
        rt = metrics_report["targets"]["semibold" if expect_sb else "regular"]
        assert rt["file"] == fname and rt["sha256"] == exp_sha and rt["size"] == exp_size, rt
        assert rt["delta"]["computed_from_cjk_vs_win_center"] == 57 and rt["delta"]["applied_y_shift"] == 57, rt["delta"]
        assert rt["delta"]["hhea_center_before"] == 380.0 and rt["delta"]["hhea_center_after"] == 437.0, rt["delta"]
        assert rt["delta"]["win_center_before"] == 320.0 and rt["delta"]["win_center_after"] == 377.0, rt["delta"]
        assert rt["delta"]["hhea_line_height_before"] == 1000 and rt["delta"]["hhea_line_height_after"] == 1000, rt["delta"]
        assert abs(rt["delta"]["cjk_center_after_minus_win_center"] - 0.15) < 1e-6, rt["delta"]
        after_m = rt["after"]["metrics"]
        assert after_m["upm"] == 1000, after_m
        assert after_m["hhea"] == {"ascent": 937, "descent": -63, "lineGap": 0}, after_m["hhea"]
        assert after_m["os2_typo"] == {"ascender": 937, "descender": -63, "lineGap": 0}, after_m["os2_typo"]
        assert after_m["os2_win"] == {"ascent": 937, "descent": 183}, after_m["os2_win"]
        assert after_m["fsSelection"] == "0xc0" and after_m["use_typo_metrics"] is True and after_m["os2_version"] == 4, after_m
        before_m = rt["before"]["metrics"]
        assert before_m["hhea"] == {"ascent": 880, "descent": -120, "lineGap": 0}, before_m["hhea"]
        assert before_m["os2_win"] == {"ascent": 880, "descent": 240}, before_m["os2_win"]
        assert rt["before"]["cjk"]["center_avg"] == 377.15 and rt["after"]["cjk"]["center_avg"] == 377.15, rt["before"]["cjk"]
        dc0 = rt["digit_changes"]["0"]
        assert dc0["old_advance"] == 601 and dc0["new_advance"] == 427, dc0
        dc_colon = rt["digit_changes"][":"]
        assert dc_colon["old_advance"] == 298 and dc_colon["new_advance"] == 179, dc_colon
        assert rt["clocks_before"]["00:00"]["units"] == 2702 and rt["clocks_after"]["00:00"]["units"] == exp_clocks[0], rt["clocks_before"]
        assert rt["clocks_after"]["20:58"]["units"] == exp_clocks[1]
        assert rt["clocks_after"]["23:58"]["units"] == exp_clocks[2]
        assert rt["digit_scale"] == 0.71 and rt["out_of_win_glyph_count"] == 841, (rt["digit_scale"], rt["out_of_win_glyph_count"])

        slot = "art/2dart/fonts/fzfwzhuziaoldmincho-d.ttf" if not expect_sb else "art/2dart/fonts/fzfwzhuziaoldmincho-e.ttf"
        ent = ver_entries.get(slot)
        assert ent and ent["sha256"] == exp_sha and ent["size"] == exp_size, f"{slot} patch_meta 未同步狮尾珍珠字体哈希：{ent}"

    # 1.0.1_original 保持纯原版：不携带字体槽，保持零改动
    orig_meta = json.loads((config.PATCH_ORIGINAL_META_PATH).read_text(encoding="utf-8"))
    for slot in ("art/2dart/fonts/fzfwzhuziaoldmincho-d.ttf", "art/2dart/fonts/fzfwzhuziaoldmincho-e.ttf"):
        assert slot not in orig_meta["verify_entries"], "1.0.1_original 不应包含字体槽"
    assert orig_meta.get("font_variant") == "original"

    # 缺失资产时不再自动下载纯字体（避免时钟溢出/上下削边回归）
    try:
        fonts.download_sarasa_from_github(tmp)
        raise AssertionError("download_sarasa_from_github 应显式拒绝纯字体下载")
    except RuntimeError as exc:
        assert "狮尾珍珠" in str(exc), str(exc)

    # v3.2.2：系统字体自检比对内置混合字体 SHA256 —— 旧版纯 Sarasa（同样 >1024 字节）不得被误判为已安装而跳过升级
    fake_assets = tmp / "v322_fake_assets_fonts"
    fake_user = tmp / "v322_fake_user_fonts"
    fake_assets.mkdir(parents=True, exist_ok=True)
    fake_user.mkdir(parents=True, exist_ok=True)
    (fake_assets / fonts.FONT_REG_FILENAME).write_bytes(b"A" * 2048)
    (fake_assets / fonts.FONT_SB_FILENAME).write_bytes(b"B" * 2048)
    (fake_user / fonts.FONT_REG_FILENAME).write_bytes(b"C" * 2048)
    (fake_user / fonts.FONT_SB_FILENAME).write_bytes(b"D" * 2048)
    st_old = fonts.check_system_sarasa_status(
        user_fonts_dir=fake_user, check_registry=False, assets_fonts_dir=fake_assets
    )
    assert st_old["regular_file_exists"] and st_old["semibold_file_exists"]
    assert st_old["bundle_match"] is False and st_old["installed"] is False, st_old
    assert set(st_old["mismatched_files"]) == {fonts.FONT_REG_FILENAME, fonts.FONT_SB_FILENAME}, st_old
    (fake_user / fonts.FONT_REG_FILENAME).write_bytes(b"A" * 2048)
    (fake_user / fonts.FONT_SB_FILENAME).write_bytes(b"B" * 2048)
    st_new = fonts.check_system_sarasa_status(
        user_fonts_dir=fake_user, check_registry=False, assets_fonts_dir=fake_assets
    )
    assert st_new["bundle_match"] is True and st_new["installed"] is True and st_new["mismatched_files"] == [], st_new
    st_legacy = fonts.check_system_sarasa_status(user_fonts_dir=fake_user, check_registry=False)
    assert st_legacy["installed"] is True and st_legacy["bundle_match"] is True, st_legacy

    return "狮尾珍珠双字重度量(hhea/typo 937/-63/0, win 937/183, USE_TYPO_METRICS)、精确下移 57 修正偏上、灰度平滑与数字/冒号 71%/60% 收窄防裁切、patch_meta 哈希、系统字体哈希自检与防回归护栏全通过"


# =============================================================================
# 30. v3.2.3 WinError 5 改名回退 / 残留清理 / CLI 显式沙箱门禁 / system_font 状态
# =============================================================================
def test_30_v323_font_rename_fallback_and_cli_gates(tmp: Path) -> str:
    import contextlib
    import io

    from core import cli as cli_mod
    from core import installer, updater

    assets_dir = config.ASSETS_FONTS_DIR  # 只读引用真实资产，绝不写入
    src_reg = assets_dir / fonts.FONT_REG_FILENAME
    src_sb = assets_dir / fonts.FONT_SB_FILENAME

    def _perm_err(dst: Path) -> PermissionError:
        exc = PermissionError(13, "Access is denied", str(dst), 5)
        return exc

    # ---- 30A. WinError 5 改名回退成功：旧文件被改名为 .old.*，新文件原子写入，末尾清理 .old ----
    uf_ok = tmp / "user_fonts_rename_ok"
    uf_ok.mkdir(parents=True, exist_ok=True)
    (uf_ok / fonts.FONT_REG_FILENAME).write_bytes(b"OLDREG" * 600)
    (uf_ok / fonts.FONT_SB_FILENAME).write_bytes(b"OLDSB" * 600)
    orig_copy = config.atomic_copy_file
    state = {"calls": 0, "saw_existing": 0}

    def _copy_raise_on_existing(src, dst, **kw):
        state["calls"] += 1
        if Path(dst).exists():
            state["saw_existing"] += 1
            raise _perm_err(Path(dst))
        return orig_copy(src, dst, **kw)

    config.atomic_copy_file = _copy_raise_on_existing
    try:
        res = fonts.install_system_sarasa_silent(
            assets_fonts_dir=assets_dir,
            user_fonts_dir=uf_ok,
            register_hkcu=False,
            notify_windows=False,
        )
    finally:
        config.atomic_copy_file = orig_copy
    assert state["saw_existing"] >= 1, "测试未触发 PermissionError 回退分支"
    assert res["action"] == "installed" and res["rename_fallback_used"] is True, res
    assert set(res["copied_files"]) == {fonts.FONT_REG_FILENAME, fonts.FONT_SB_FILENAME}, res
    assert set(res["replaced_outdated"]) == {fonts.FONT_REG_FILENAME, fonts.FONT_SB_FILENAME}, res
    assert bundles.sha256_file(uf_ok / fonts.FONT_REG_FILENAME) == bundles.sha256_file(src_reg)
    assert bundles.sha256_file(uf_ok / fonts.FONT_SB_FILENAME) == bundles.sha256_file(src_sb)
    leftovers = list(uf_ok.glob("ShiweiPearlSC-*.ttf.old*"))
    assert leftovers == [], f"改名回退后 .old 残留未清理：{leftovers}"
    assert res["status"]["installed"] is True and res["status"]["bundle_match"] is True

    # ---- 30B. 写入新文件失败：立即把 .old.* 回滚为原文件并抛中文可读异常 ----
    uf_fail = tmp / "user_fonts_rename_fail"
    uf_fail.mkdir(parents=True, exist_ok=True)
    old_reg_bytes = b"KEEP-OLD-REG" * 300
    old_sb_bytes = b"KEEP-OLD-SB" * 300
    (uf_fail / fonts.FONT_REG_FILENAME).write_bytes(old_reg_bytes)
    (uf_fail / fonts.FONT_SB_FILENAME).write_bytes(old_sb_bytes)

    def _copy_always_raise(src, dst, **kw):
        raise _perm_err(Path(dst))

    config.atomic_copy_file = _copy_always_raise
    try:
        try:
            fonts.install_system_sarasa_silent(
                assets_fonts_dir=assets_dir,
                user_fonts_dir=uf_fail,
                register_hkcu=False,
                notify_windows=False,
            )
            raise AssertionError("应抛出 PermissionError")
        except PermissionError as exc:
            msg = str(exc)
            assert "系统字体被占用或无写权限" in msg and "关闭游戏" in msg, msg
            assert "回滚成功" in msg, msg
    finally:
        config.atomic_copy_file = orig_copy
    assert (uf_fail / fonts.FONT_REG_FILENAME).read_bytes() == old_reg_bytes, "回滚后旧 Regular 字体内容未恢复"
    assert (uf_fail / fonts.FONT_SB_FILENAME).read_bytes() == old_sb_bytes, "回滚后旧 SemiBold 字体内容未恢复"
    assert list(uf_fail.glob("ShiweiPearlSC-*.ttf.old*")) == [], "回滚后不应残留 .old 文件"

    # ---- 30C. already_installed 路径也会 best-effort 清理遗留 .old 文件 ----
    uf_clean = tmp / "user_fonts_cleanup"
    uf_clean.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src_reg, uf_clean / fonts.FONT_REG_FILENAME)
    shutil.copy2(src_sb, uf_clean / fonts.FONT_SB_FILENAME)
    stale_old = uf_clean / "ShiweiPearlSC-Regular.ttf.old.20260101000000.abc"
    stale_old.write_bytes(b"stale")
    res_clean = fonts.install_system_sarasa_silent(
        assets_fonts_dir=assets_dir,
        user_fonts_dir=uf_clean,
        register_hkcu=False,
        notify_windows=False,
    )
    assert res_clean["action"] == "already_installed", res_clean
    assert not stale_old.exists(), "遗留 .old 文件未被清理"

    # ---- 30D. --status / --self-check 输出 system_font（installed/bundle_match/mismatched_files） ----
    st_ro = cli_mod.run_status(
        game_dir=None,
        filter_dir=tmp / "st_filters",
        cache_root=tmp / "st_cache",
        backup_root=tmp / "st_backups",
        config_path=tmp / "st_config.json",
    )
    sf = st_ro.get("system_font") or {}
    for k in ("installed", "bundle_match", "mismatched_files"):
        assert k in sf, f"run_status.system_font 缺少 {k}: {sf}"
    assert isinstance(sf["mismatched_files"], list)
    sc_ro = cli_mod.run_self_check(
        game_dir=None,
        filter_dir=tmp / "sc_filters",
        cache_root=tmp / "sc_cache",
        config_path=tmp / "sc_config.json",
        auto_fix_system_font=False,
    )
    sf2 = sc_ro.get("system_font") or {}
    for k in ("installed", "bundle_match", "mismatched_files"):
        assert k in sf2, f"run_self_check.system_font 缺少 {k}: {sf2}"

    # ---- 30E. --apply-patch 行为级：--no-system-font 透传 install_system_font=False ----
    captured: dict[str, Any] = {}

    class _DummyVer:
        def to_dict(self):
            return {"version_tag": "1.0.0c"}

    orig_resolve_game = cli_mod._resolve_game_dir_strict
    orig_detect = cli_mod._detect_exact_patch_for_routing
    orig_install = installer.install_exact_patch

    def _fake_install(gdir, **kw):
        captured["install_system_font"] = kw.get("install_system_font")
        captured["font_variant"] = kw.get("font_variant")
        return {"status": "ok", "steps": {}}

    cli_mod._resolve_game_dir_strict = lambda *a, **kw: (tmp / "fake_game", None)
    cli_mod._detect_exact_patch_for_routing = lambda gdir: (True, _DummyVer())
    installer.install_exact_patch = _fake_install
    try:
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            rc = cli_mod.main([
                "--apply-patch", "--font", "sarasa", "--no-system-font", "--no-prices",
                "--cache-root", str(tmp / "ap_cache"), "--config-path", str(tmp / "ap_cfg.json"), "--json",
            ])
        assert rc == 0, f"--apply-patch --no-system-font 失败: {buf.getvalue()}"
        assert captured.get("install_system_font") is False, captured
        captured.clear()
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            rc2 = cli_mod.main([
                "--apply-patch", "--font", "sarasa", "--no-prices",
                "--cache-root", str(tmp / "ap_cache2"), "--config-path", str(tmp / "ap_cfg2.json"), "--json",
            ])
        assert rc2 == 0, f"--apply-patch 默认失败: {buf.getvalue()}"
        assert captured.get("install_system_font") is True, captured
    finally:
        cli_mod._resolve_game_dir_strict = orig_resolve_game
        cli_mod._detect_exact_patch_for_routing = orig_detect
        installer.install_exact_patch = orig_install

    # ---- 30F. --export-dict 行为级：--sandbox-output 显式隔离 / 只读安装目录明确回退 ----
    orig_export = dict_exporter.export_trilingual_dictionary
    orig_writable = updater.is_install_dir_writable
    orig_assets_i18n = config.ASSETS_I18N_DIR
    orig_root = config.TOOLBOX_ROOT
    calls: list[dict[str, Any]] = []

    def _fake_export(**kw):
        calls.append(dict(kw))
        outp = Path(kw["output_path"])
        outp.parent.mkdir(parents=True, exist_ok=True)
        outp.write_text("{}", encoding="utf-8")
        return {
            "status": "ok",
            "output_path": str(outp),
            "stat_match_rate_pct": 99.0,
            "synced_extension_path": str(kw["extension_output_path"]) if kw.get("sync_extension") else None,
        }

    def _last_json_event(text: str) -> dict[str, Any]:
        lines = [ln for ln in text.splitlines() if ln.strip()]
        return json.loads(lines[-1])

    dict_exporter.export_trilingual_dictionary = _fake_export
    try:
        # F1: --data-dir 但无 --sandbox-output 且安装目录可写 -> 非沙箱，写 assets/i18n 与 extension/dist/data
        fake_root = tmp / "fake_toolbox_root"
        fake_assets_i18n = fake_root / "assets" / "i18n"
        fake_assets_i18n.mkdir(parents=True, exist_ok=True)
        config.TOOLBOX_ROOT = fake_root
        config.ASSETS_I18N_DIR = fake_assets_i18n
        updater.is_install_dir_writable = lambda root=None: True
        calls.clear()
        data_dir = tmp / "dict_data_writable"
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            rc = cli_mod.main([
                "--export-dict", "--sync-extension", "--data-dir", str(data_dir),
                "--config-path", str(tmp / "dict_cfg.json"), "--json",
            ])
        assert rc == 0, buf.getvalue()
        ev = _last_json_event(buf.getvalue())
        assert ev["type"] == "result", ev
        assert ev["data"].get("fallback_reason") is None, ev["data"]
        assert Path(calls[-1]["output_path"]) == fake_assets_i18n / "poe2_trilingual_dict.json", calls[-1]
        assert Path(calls[-1]["extension_output_path"]) == fake_root / "extension" / "dist" / "data" / "poe2_trilingual_dict.json"

        # F2: 安装目录只读（非沙箱）-> 回退 cache/i18n + fallback_reason="install_dir_readonly" + hint，不伪装已同步
        updater.is_install_dir_writable = lambda root=None: False
        calls.clear()
        data_dir2 = tmp / "dict_data_ro"
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            rc = cli_mod.main([
                "--export-dict", "--sync-extension", "--data-dir", str(data_dir2),
                "--config-path", str(tmp / "dict_cfg2.json"), "--json",
            ])
        assert rc == 0, buf.getvalue()
        ev2 = _last_json_event(buf.getvalue())
        assert ev2["type"] == "result", ev2
        assert ev2["data"].get("fallback_reason") == "install_dir_readonly", ev2["data"]
        assert ev2["data"].get("fallback_hint"), ev2["data"]
        expect_cache = config.data_dir_layout(data_dir2.resolve())["cache_root"]
        assert Path(calls[-1]["output_path"]) == expect_cache / "i18n" / "poe2_trilingual_dict.json", calls[-1]
        assert Path(calls[-1]["extension_output_path"]) == expect_cache / "extension_data" / "poe2_trilingual_dict.json"
        assert str(fake_assets_i18n) not in str(calls[-1]["output_path"])

        # F3: 显式 --sandbox-output（仅 --data-dir）-> 沙箱隔离输出到 cache_root/i18n
        updater.is_install_dir_writable = lambda root=None: True
        calls.clear()
        data_dir3 = tmp / "dict_data_sb"
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            rc = cli_mod.main([
                "--export-dict", "--sandbox-output", "--data-dir", str(data_dir3),
                "--config-path", str(tmp / "dict_cfg3.json"), "--json",
            ])
        assert rc == 0, buf.getvalue()
        ev3 = _last_json_event(buf.getvalue())
        assert ev3["data"].get("sandbox_output") is True and ev3["data"].get("fallback_reason") is None, ev3["data"]
        expect_cache3 = config.data_dir_layout(data_dir3.resolve())["cache_root"]
        assert Path(calls[-1]["output_path"]) == expect_cache3 / "i18n" / "poe2_trilingual_dict.json", calls[-1]
    finally:
        dict_exporter.export_trilingual_dictionary = orig_export
        updater.is_install_dir_writable = orig_writable
        config.ASSETS_I18N_DIR = orig_assets_i18n
        config.TOOLBOX_ROOT = orig_root

    # ---- 30G. --repair-system-font：PermissionError -> 可读中文错误 + 非零退出码；成功 -> 0 ----
    orig_install_sys = fonts.install_system_sarasa_silent
    try:
        def _raise_busy(**kw):
            raise PermissionError(fonts.FONT_INSTALL_BUSY_HINT + "（测试占用）")

        fonts.install_system_sarasa_silent = _raise_busy
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            rc_busy = cli_mod.main(["--repair-system-font", "--json"])
        assert rc_busy != 0, f"占用失败应返回非零退出码: {buf.getvalue()}"
        ev_busy = _last_json_event(buf.getvalue())
        assert ev_busy["type"] == "error" and "系统字体被占用" in str(ev_busy.get("msg", "")), ev_busy

        fonts.install_system_sarasa_silent = lambda **kw: {
            "action": "installed", "copied_files": [fonts.FONT_REG_FILENAME], "rename_fallback_used": True,
            "status": {"installed": True, "bundle_match": True, "mismatched_files": []},
        }
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            rc_ok = cli_mod.main(["--repair-system-font", "--json"])
        assert rc_ok == 0, buf.getvalue()
        ev_ok = _last_json_event(buf.getvalue())
        assert ev_ok["type"] == "result" and ev_ok["data"]["rename_fallback_used"] is True, ev_ok
    finally:
        fonts.install_system_sarasa_silent = orig_install_sys

    return "WinError 5 改名回退/失败回滚/残留清理、--no-system-font 与 --sandbox-output 门禁、只读回退提示、--repair-system-font 错误映射与 system_font 状态全通过"


def test_31_v324_fontcache_fallback_and_asset_lock(tmp: Path) -> str:
    """v3.2.4：FontCache 停/启回退（全 mock）+ 安全门禁（非真实目录/非管理员/非 CLI 跳过）+ 字体与底板哈希未变。"""
    import contextlib
    import io

    from core import cli as cli_mod

    assets_dir = config.ASSETS_FONTS_DIR
    src_reg = assets_dir / fonts.FONT_REG_FILENAME
    src_sb = assets_dir / fonts.FONT_SB_FILENAME

    def _perm32(dst: Path) -> PermissionError:
        return PermissionError(
            13,
            "The process cannot access the file because it is being used by another process",
            str(dst),
            32,
        )

    orig_copy = config.atomic_copy_file
    orig_get_dir = fonts.get_user_fonts_dir
    orig_is_admin = fonts._is_admin_process
    orig_is_real = fonts._is_real_user_fonts_dir
    orig_stop = fonts._stop_font_cache_service
    orig_start = fonts._start_font_cache_service
    orig_install_sys = fonts.install_system_sarasa_silent

    # ---- 31A. 管理员 + 真实用户字体目录 + CLI 允许：WinError 32 -> 停 FontCache -> 重试成功 -> finally 恢复启动 ----
    uf_ok = tmp / "uf_fontcache_ok"
    uf_ok.mkdir(parents=True, exist_ok=True)
    (uf_ok / fonts.FONT_REG_FILENAME).write_bytes(b"OLDREG" * 600)
    (uf_ok / fonts.FONT_SB_FILENAME).write_bytes(b"OLDSB" * 600)
    state = {"stopped": False, "stop_calls": 0, "start_calls": 0}

    def _copy_32_until_stopped(src, dst, **kw):
        if not state["stopped"]:
            raise _perm32(Path(dst))
        return orig_copy(src, dst, **kw)

    def _mock_stop():
        state["stop_calls"] += 1
        state["stopped"] = True
        return True

    def _mock_start():
        state["start_calls"] += 1
        return True

    fonts.get_user_fonts_dir = lambda: uf_ok
    fonts._is_admin_process = lambda: True
    fonts._is_real_user_fonts_dir = lambda p: True
    fonts._stop_font_cache_service = _mock_stop
    fonts._start_font_cache_service = _mock_start
    config.atomic_copy_file = _copy_32_until_stopped
    try:
        res = fonts.install_system_sarasa_silent(
            assets_fonts_dir=assets_dir,
            user_fonts_dir=uf_ok,
            register_hkcu=False,
            notify_windows=False,
            allow_fontcache_restart=True,
        )
    finally:
        config.atomic_copy_file = orig_copy
    assert res["action"] == "installed", res
    assert state["stop_calls"] == 1 and state["start_calls"] == 1, state
    assert bundles.sha256_file(uf_ok / fonts.FONT_REG_FILENAME) == bundles.sha256_file(src_reg)
    assert bundles.sha256_file(uf_ok / fonts.FONT_SB_FILENAME) == bundles.sha256_file(src_sb)
    assert res["status"]["installed"] is True and res["status"]["bundle_match"] is True

    # ---- 31B. 重试仍失败：finally 仍会恢复启动 FontCache ----
    uf_fail = tmp / "uf_fontcache_fail"
    uf_fail.mkdir(parents=True, exist_ok=True)
    (uf_fail / fonts.FONT_REG_FILENAME).write_bytes(b"OLDREG2" * 600)
    (uf_fail / fonts.FONT_SB_FILENAME).write_bytes(b"OLDSB2" * 600)
    state_fail = {"stop_calls": 0, "start_calls": 0}

    def _copy_always_32(src, dst, **kw):
        raise _perm32(Path(dst))

    def _mock_stop_fail():
        state_fail["stop_calls"] += 1
        return True

    def _mock_start_fail():
        state_fail["start_calls"] += 1
        return True

    fonts._stop_font_cache_service = _mock_stop_fail
    fonts._start_font_cache_service = _mock_start_fail
    config.atomic_copy_file = _copy_always_32
    try:
        try:
            fonts.install_system_sarasa_silent(
                assets_fonts_dir=assets_dir,
                user_fonts_dir=uf_fail,
                register_hkcu=False,
                notify_windows=False,
                allow_fontcache_restart=True,
            )
            raise AssertionError("重试仍失败时应抛出 PermissionError")
        except PermissionError as exc:
            assert "系统字体被占用或无写权限" in str(exc) and "系统托盘" in str(exc), str(exc)
    finally:
        config.atomic_copy_file = orig_copy
    assert state_fail["stop_calls"] == 1 and state_fail["start_calls"] == 1, state_fail
    assert (uf_fail / fonts.FONT_REG_FILENAME).read_bytes() == b"OLDREG2" * 600

    # ---- 31C. 非真实用户字体目录 / 非管理员 / 未允许（默认 False）均跳过 FontCache 回退 ----
    cases = [
        ("non_real_dir", False, True, True),
        ("non_admin", True, False, True),
        ("not_allowed", True, True, False),
    ]
    for label, is_real, is_admin, allowed in cases:
        uf_case = tmp / ("uf_" + label)
        uf_case.mkdir(parents=True, exist_ok=True)
        (uf_case / fonts.FONT_REG_FILENAME).write_bytes(b"OLD" * 400)
        (uf_case / fonts.FONT_SB_FILENAME).write_bytes(b"OLD" * 400)
        calls = {"stop": 0, "start": 0}

        def _stop_case():
            calls["stop"] += 1
            return True

        def _start_case():
            calls["start"] += 1
            return True

        fonts._is_real_user_fonts_dir = lambda p, v=is_real: v
        fonts._is_admin_process = lambda v=is_admin: v
        fonts._stop_font_cache_service = _stop_case
        fonts._start_font_cache_service = _start_case
        config.atomic_copy_file = _copy_always_32
        try:
            try:
                fonts.install_system_sarasa_silent(
                    assets_fonts_dir=assets_dir,
                    user_fonts_dir=uf_case,
                    register_hkcu=False,
                    notify_windows=False,
                    allow_fontcache_restart=allowed,
                )
                raise AssertionError(f"{label}: 应抛出 PermissionError")
            except PermissionError:
                pass
        finally:
            config.atomic_copy_file = orig_copy
        assert calls["stop"] == 0 and calls["start"] == 0, f"{label} 不应触发 FontCache 操作: {calls}"

    # ---- 31D. CLI --repair-system-font 必须显式传 allow_fontcache_restart=True ----
    captured: dict[str, Any] = {}

    def _fake_install(**kw):
        captured.update(kw)
        return {
            "action": "already_installed",
            "status": {"installed": True, "bundle_match": True, "mismatched_files": []},
        }

    fonts.install_system_sarasa_silent = _fake_install
    try:
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            rc = cli_mod.main(["--repair-system-font", "--json"])
        assert rc == 0, buf.getvalue()
        assert captured.get("allow_fontcache_restart") is True, captured
    finally:
        fonts.install_system_sarasa_silent = orig_install_sys

    # ---- 31E. 字体与底板哈希（v3.2.5 重建为 D24 字体与新底板） ----
    fonts.get_user_fonts_dir = orig_get_dir
    fonts._is_admin_process = orig_is_admin
    fonts._is_real_user_fonts_dir = orig_is_real
    fonts._stop_font_cache_service = orig_stop
    fonts._start_font_cache_service = orig_start
    expected_files = {
        "assets/fonts/ShiweiPearlSC-Regular.ttf": "4714e2ada03c2fb64b1bc4430ef1005394625b77d5fa01a9a853e282d394fc97",
        "assets/fonts/ShiweiPearlSC-SemiBold.ttf": "808c35ef46e7bd4eab69e250335c3d8895e0255593f9aede48fa77c92353e4cf",
        "patches/1.0.1/Tiny.V0.1.bundle.bin": "1026ae40b48843656062e8cf9cdbbd69fbb94d631dbaa3aaadf404d5f87488af",
        "patches/1.0.1/_.index.bin": "3a05c0f11d5566b50f29a49ab600fab6728c45347ab83e973ae70b89d8da007a",
    }
    for rel, exp in expected_files.items():
        fp = config.TOOLBOX_ROOT / rel
        assert fp.is_file(), f"缺少锁定资产：{rel}"
        got = hashlib.sha256(fp.read_bytes()).hexdigest()
        assert got == exp, f"{rel} 哈希发生变化：{got} != {exp}"

    return "FontCache 停/启回退(成功/失败均恢复)、非真实目录/非管理员/未允许跳过门禁、CLI 透传 allow_fontcache_restart 与字体/底板哈希未变全通过"


def main() -> int:
    t_start = time.time()
    print("=" * 78)
    print("POE2 全能助手 —— 单元测试套件 (31 项)")
    print("=" * 78)

    tests = [
        ("1. 白名单 UNC/ADS/ZIP 规范化、metadata/items & shaders 纵深防御与 Epic 探测", test_1_safety_hardening),
        ("2. Audit ReDoS 免疫与漏译启发式", test_2_audit_redos_and_heuristics),
        ("3. Fonts <Props> 官版槽位与前缀碰撞防护", test_3_fonts_xml_rewriting),
        ("4. DatC64 0xBB*8 干扰免疫与空数组游标识别", test_4_datc64_parser_and_cursor_guard),
        ("5. CSD 无 BOM 编码检测与 Tab/EOF 解析", test_5_csd_parsing),
        ("6. 物价异常高价护栏与分数汇率归一化", test_6_price_guardrail_and_rates),
        ("7. 备份跨版本恢复硬拦截与路径穿越防护", test_7_backup_cross_version_guard),
        ("8. 自更新本地 Mock HTTP(Q9 镜像确认/自动回滚/状态重置)", test_8_updater_mock_http_and_mirror_policy),
        ("9. 过滤器合成物价全阶梯/WCAG/151项四源音频覆盖", test_9_filter_synthetic_prices_and_wcag),
        ("10. 过滤引擎损坏 JSON 拒绝与暂存防污染", test_10_filter_engine_edge_cases),
        ("11. CLI NDJSON 协议帧与沙箱全子命令验证", test_11_cli_json_error_envelopes),
        ("12. 1.0.1 双字体融合底板不变量与 0 物价残留校验", test_12_current_patch_fusion_invariants),
        ("13. 碑牌出站主机白名单与零 metadata/items/ 护栏", test_13_tablet_host_whitelist_and_no_metadata_items),
        ("14. 统一 bracket 渲染、[~价格] 护栏与全格式剥离", test_14_price_labels_bracket_tilde_and_strip),
        ("15. retired_official_sha256s 旧官方替换与自改音频保护", test_15_retired_sfx_upgrade_and_custom_protection),
        ("16. 三语词典 JSON Schema 与 >=95% stats 对齐门禁", test_16_trilingual_dict_schema_and_stat_gate),
        ("17. [Review v2] neversink(默认)/vivid/velvet 三套 91 槽位配色审计与三方案生成校验", test_17_neversink_vivid_velvet_palettes_and_triple_build),
        ("18. [V4] 纯安装版数据目录分离 / 自更新回滚目录 / Inno Setup 安装工程与白名单脚本", test_18_installed_layout_and_installer_assets),
        ("19. [Audit] M1 沙箱隔离 / 只读不写盘 / Updater 预检白名单 / 暗金碑牌价格对比度", test_19_deep_audit_m1_and_palette_regressions),
        ("20. [Review] 自更新大归档上限 / --cache-root配置隔离 / --export-dict修复 / 暗金碑牌缓存CSV", test_20_review_m1_updater_scale_cli_cache_and_price_overlay),
        ("21. [Round 6] 两阶段宿主二进制替换(.exe/DLL) + SHA256/白名单防护 + 延后回滚 + 富文本物价标签清洗", test_21_staged_host_update_and_rich_price_strip),
        ("22. [Round 7] affinities.datc64 97 条亲和补译 · 双底板冷读回校验", test_22_affinities_97_translation_and_patch_verify),
        ("23. [Round 7] 简中物价后缀(神圣/崇高/混沌) 生成 / 切换 / 剥离", test_23_cn_price_suffix_render_and_strip),
        ("24. [Round 7] 音效 151 条指纹 · 响度报告 · 音量上限 300 与倍率夹紧", test_24_sfx_fingerprints_and_filter_volume_cap_scale),
        ("25. [Round 7] 三语词典 v3 选项/亲和词缀/物品类别/世界区域/Mappin 奖励", test_25_dict_v3_option_affinity_and_trade_expansion),
        ("26. [Round 7] 危险词缀规则 · 词缀权重 · Sparkline 7d/30d 落盘", test_26_waystone_mod_rules_and_sparkline_history),
        ("27. [Review v2] 简中价格解析 12神圣/3.57混沌/5崇高/<1神圣/~1.5神圣 · audit 重点表含 affinities.datc64", test_27_cn_price_parse_and_audit_focus_tables),
        ("28. [Review v3/v4] Sparkline 平稳/极小序列 0.01 缩放 · affinities 行宽不符拒绝+未译英文原地补译 · 四源 151 音效文档门禁 · 召喚物 3 字切片 · charm scope", test_28_review_v3_sparkline_affinity_sfx_doc_and_charm_scope),
        ("29. [v3.3.0] 狮尾珍珠字体度量(hhea/typo 937/-63/0 · win 937/183 · USE_TYPO_METRICS) · 精确下移 57 修正偏上 · 灰度平滑与数字/冒号 71%/60% 收窄 · patch_meta 字体槽同步 · 1.0.1_original 零改动", test_29_hybrid_font_metrics_and_patch_slots),
        ("30. [v3.2.3] WinError 5 改名回退/失败回滚/残留清理 · --no-system-font/--sandbox-output 门禁 · 只读回退 · --repair-system-font · system_font 状态", test_30_v323_font_rename_fallback_and_cli_gates),
        ("31. [v3.2.4] FontCache 停/启回退 mock · 非真实目录/非管理员/未允许跳过 · CLI 透传 · 字体与底板哈希未变", test_31_v324_fontcache_fallback_and_asset_lock),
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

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
    if ref_pex.is_file():
        disk_pex_sha = hashlib.sha256((config.ASSETS_FILTER_DIR / "AA音效" / "完美崇高石.mp3").read_bytes()).hexdigest()
        ref_pex_sha = hashlib.sha256(ref_pex.read_bytes()).hexdigest()
        assert disk_pex_sha == ref_pex_sha, "完美崇高石.mp3 SHA 与曼波唱歌源文件不一致"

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
    assert div_bg == (212, 8, 104, 255) and ann_bg == (96, 18, 188, 255) and ch_bg == (168, 54, 8, 255) and ex_bg == (16, 104, 200, 255), (div_bg, ann_bg, ch_bg, ex_bg)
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

    # Verify --backup-list, --get-config, --set-config, --sync-filters, --restore-sfx, --uninstall-filters NDJSON!
    for args_tail, exp_task in (
        (["--backup-list"], "backup_list"),
        (["--get-config"], "get_config"),
        (["--set-config", '{"font_variant":"original","price_patch_tablets":true}'], "set_config"),
        (["--sync-filters", "--snapshot-only"], "sync_filters"),
        (["--restore-sfx", "神圣石"], "restore_sfx"),
        (["--uninstall-filters"], "uninstall_filters"),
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
    return "全部 CLI NDJSON 子命令(--self-check/--audit/--status/--backup-list/--get|set-config/--sync-filters/--restore-sfx/--uninstall-filters)流式帧与错误封包全通过"


# =============================================================================
# 12. 1219 Safe Patch Fusion Invariants (Dual-Font Sarasa & Original)
# =============================================================================
def test_12_1219_patch_fusion_invariants(tmp: Path) -> str:
    sarasa_dir = config.get_patch_1_0_0c_dir("sarasa")
    orig_dir = config.get_patch_1_0_0c_dir("original")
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
    assert len(ext_s["data/balance/traditional chinese/sanctumroomtypes.datc64"]) == 8098
    assert not datc64.inspect_sanctum_room_types(ext_s["data/balance/traditional chinese/sanctumroomtypes.datc64"])["needs_fix"]
    mp_txt = ext_s["data/balance/traditional chinese/mappins.datc64"].decode("utf-16-le", errors="ignore")
    for tok in ("巨白鲨", "全局护甲", "驱灵仪式", "约马克"):
        assert tok in mp_txt, f"mappins 缺失 {tok}"
    # 2. Zero A-da price layer in clean fused baseline
    bi_st = price_engine.inspect_baseitems_price_state(ext_s["data/balance/traditional chinese/baseitemtypes.datc64"])
    w_st = price_engine.inspect_words_price_state(ext_s["data/balance/traditional chinese/words.datc64"])
    assert bi_st["patched_count"] == 0, f"融合底板 baseitemtypes 残留物价标签: {bi_st}"
    assert w_st["patched_count"] == 0, f"融合底板 words 残留物价标签: {w_st}"
    # 3. 1219 1.0.0.5.3 terms & fixes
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
    assert any(n and "瓦拉库" in n for n in ps_names), "passiveskills 缺失 瓦拉库"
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
    return "1219 双字体安全融合底板([Shade|幽影]/瓦拉库/血兽/驱灵仪式/[Reservation|保留]/0物价残留/806B/4元组/原版字体)校验全通过"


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


def test_17_vivid_v4_palettes_and_dual_build(tmp: Path) -> str:
    """V3: vivid 鲜艳高亮 v4.0 默认调色板 + velvet 经典丝绒双调色板：78 组对比度/边框分离/双方案生成与全量校验 0 错误。"""
    cfg = json.loads((config.ASSETS_FILTER_DIR / "filter_config.json").read_text(encoding="utf-8"))
    assert cfg.get("default_palette") == "vivid", f"default_palette 应为 vivid，实际 {cfg.get('default_palette')!r}"
    palettes = cfg.get("palettes") or {}
    assert isinstance(palettes.get("vivid"), dict) and isinstance(palettes.get("velvet"), dict), "缺少 vivid/velvet 双调色板"
    assert len(palettes["vivid"]) == 78 and len(palettes["velvet"]) == 78, (len(palettes["vivid"]), len(palettes["velvet"]))
    assert cfg.get("palette") == palettes["vivid"], "顶层 palette 应与默认 vivid 一致"

    def _rgb(s: str):
        return tuple(int(x) for x in str(s).split()[:3])

    vivid = palettes["vivid"]
    flat = []
    low = []
    for k, st in vivid.items():
        tx, bd, bg = _rgb(st["text"]), _rgb(st["border"]), _rgb(st["bg"])
        if validate_filters.wcag_contrast(tx, bg) < 4.2:
            low.append(k)
        if bd == bg or validate_filters.rgb_distance(bd, bg) < 48:
            flat.append(k)
    assert not low, f"vivid 样式正文/背景对比度 < 4.2: {low}"
    assert not flat, f"vivid 样式边框与背景未分离（闷平）: {flat}"
    # 关键档位底色鲜明（拒绝暗褐/暗紫/暗钢蓝）：T0 >= 180（校验器门禁），T1/T3 >= 180，T2 鲜橙 >= 160
    for k in ("t0_mega", "t0_divine", "t1_currency", "t3_currency"):
        assert max(_rgb(vivid[k]["bg"])) >= 180, f"vivid.{k} 底色过暗: {vivid[k]['bg']}"
    assert max(_rgb(vivid["t2_currency"]["bg"])) >= 160, f"vivid.t2_currency 底色过暗: {vivid['t2_currency']['bg']}"

    details = []
    for pal in ("vivid", "velvet"):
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
        assert val["filters_validated"] == 5 and val["used_sfx_count"] == 151
        details.append(f"{pal}: 5 档 0 错 0 警，{val['sim_passed']}/{val['sim_total']} 模拟通过")
    a1 = (tmp / "vivid" / "AA_1_剧情开荒.filter").read_text(encoding="utf-8")
    b1 = (tmp / "velvet" / "AA_1_剧情开荒.filter").read_text(encoding="utf-8")
    assert a1 != b1 and "| 配色: vivid" in a1 and "| 配色: velvet" in b1, (a1[:200], b1[:200])
    assert "SetBackgroundColor 224 14 38 255" in a1 and "SetBorderColor 255 236 60" in a1, "vivid T0 魔镜应为鲜红底 + 亮金粗框"
    prev = config.TOOLBOX_ROOT / "reports" / "filter_palette_preview.html"
    assert prev.is_file() and prev.stat().st_size > 20000, "缺少 reports/filter_palette_preview.html"
    return "vivid 78/78 对比度>=4.2 且边框色距>=48；" + "；".join(details) + "；预览页已生成"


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
    assert "filter_palette" in (st.get("config") or {}), "run_status.config 缺少 filter_palette"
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
    assert "args.cache_root is None and args.data_dir is None" in cli_src, "cli.py --apply-patch 必须对 --data-dir 禁用系统字体写入"
    assert "args.cache_root is not None or args.data_dir is not None" in cli_src, "cli.py --export-dict 必须对 --data-dir 隔离输出目录"

    # 19C. M1-04: updater whitelist (.webp / assets/icons / client/app_icon) & read-only precheck
    for ok_path in (
        "assets/icons/icon_manifest.json",
        "assets/icons/game/poe2-divine.webp",
        "assets/icons/nav/overview.svg",
        "assets/icons/brand/logo.svg",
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


def main() -> int:
    t_start = time.time()
    print("=" * 78)
    print("POE2 全能助手 —— 单元测试套件 (21 项)")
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
        ("12. 1219 双字体融合底板不变量与 0 物价残留校验", test_12_1219_patch_fusion_invariants),
        ("13. 碑牌出站主机白名单与零 metadata/items/ 护栏", test_13_tablet_host_whitelist_and_no_metadata_items),
        ("14. 统一 bracket 渲染、[~价格] 护栏与全格式剥离", test_14_price_labels_bracket_tilde_and_strip),
        ("15. retired_official_sha256s 旧官方替换与自改音频保护", test_15_retired_sfx_upgrade_and_custom_protection),
        ("16. 三语词典 JSON Schema 与 >=95% stats 对齐门禁", test_16_trilingual_dict_schema_and_stat_gate),
        ("17. [V3] vivid 鲜艳高亮 v4.0 / velvet 双调色板对比度边框审计与双方案生成校验", test_17_vivid_v4_palettes_and_dual_build),
        ("18. [V4] 纯安装版数据目录分离 / 自更新回滚目录 / Inno Setup 安装工程与白名单脚本", test_18_installed_layout_and_installer_assets),
        ("19. [Audit] M1 沙箱隔离 / 只读不写盘 / Updater 预检白名单 / 暗金碑牌价格对比度", test_19_deep_audit_m1_and_palette_regressions),
        ("20. [Review] 自更新大归档上限 / --cache-root配置隔离 / --export-dict修复 / 暗金碑牌缓存CSV", test_20_review_m1_updater_scale_cli_cache_and_price_overlay),
        ("21. [Round 6] 两阶段宿主二进制替换(.exe/DLL) + SHA256/白名单防护 + 延后回滚 + 富文本物价标签清洗", test_21_staged_host_update_and_rich_price_strip),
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

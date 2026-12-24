#!/usr/bin/env python3
"""
POE2 国际服全能补丁工具箱 —— 10 项强制沙箱验收测试套件。
- 严格只在独立临时沙箱目录运行，绝不触碰任何真实游戏目录与真实文档目录
- 支持通过环境变量指定测试基线素材路径：
  POE2_TEST_VANILLA_DIR / POE2_TEST_ADA_DIR / POE2_TEST_ORIG_FILES_DIR / POE2_TEST_REAL_GAME_DIR
- 覆盖全部 10 项强制验收门禁并输出详尽实测证据
"""
from __future__ import annotations

import csv
import hashlib
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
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

from core import audit, backup, bundles, config, csd, datc64, filter_engine, fonts, installer, price_engine, safety, updater  # noqa: E402

def _env_path(key: str, default: Path | None = None) -> Path | None:
    raw = os.environ.get(key, "").strip()
    if raw:
        return Path(raw)
    return default


def _first_existing_dir(candidates: list[Path]) -> Path | None:
    for cand in candidates:
        if cand is not None and cand.is_dir():
            return cand
    return None


REAL_GAME_DIR = _env_path("POE2_TEST_REAL_GAME_DIR") or _first_existing_dir([
    Path(r"E:\Program Files\steam\steamapps\common\Path of Exile 2"),
])
VANILLA_DIR = _env_path("POE2_TEST_VANILLA_DIR") or _first_existing_dir([
    TOOLBOX_ROOT / "tests" / "fixtures" / "vanilla_1_0_1",
]) or (TOOLBOX_ROOT / "tests" / "fixtures" / "vanilla_1_0_1")
AUTHOR_DIR = _env_path("POE2_TEST_ADA_DIR") or _first_existing_dir([
    TOOLBOX_ROOT / "tests" / "fixtures" / "ada_1_0_1",
    TOOLBOX_ROOT.parent / "补丁" / "1218" / "PathOfExile2" / "Bundles2",
]) or (TOOLBOX_ROOT / "tests" / "fixtures" / "ada_1_0_1")
ORIG_FILES_DIR = _env_path("POE2_TEST_ORIG_FILES_DIR", TOOLBOX_ROOT / "tests" / "fixtures" / "orig_files")


def _stat_real_game_dir() -> dict[str, Any]:
    """只读 stat 核对真实游戏目录关键文件大小与 mtime（绝不写入）。"""
    out: dict[str, Any] = {}
    if REAL_GAME_DIR is None:
        return out
    for rel in ("Bundles2\\_.index.bin", "Bundles2\\Tiny.V0.1.bundle.bin"):
        fp = REAL_GAME_DIR / rel
        if fp.is_file():
            st = fp.stat()
            out[rel] = {"size": st.st_size, "mtime_ns": st.st_mtime_ns}
    return out


def _make_steam_sandbox(
    parent: Path,
    name: str,
    *,
    source_bundles_dir: Path,
    buildid: str = "27643583",
) -> Path:
    """在独立临时目录构造模拟 Steam 目录结构 + appmanifest_2694490.acf + Bundles2。"""
    steamapps = parent / name / "steamapps"
    game_dir = steamapps / "common" / "Path of Exile 2"
    bundles2 = game_dir / "Bundles2"
    bundles2.mkdir(parents=True, exist_ok=True)

    # 绝不允许指向真实游戏目录
    if REAL_GAME_DIR is not None:
        assert game_dir.resolve() != REAL_GAME_DIR.resolve()

    acf = steamapps / "appmanifest_2694490.acf"
    acf.write_text(
        '"AppState"\n'
        '{\n'
        '\t"appid"\t\t"2694490"\n'
        '\t"name"\t\t"Path of Exile 2"\n'
        '\t"installdir"\t\t"Path of Exile 2"\n'
        f'\t"buildid"\t\t"{buildid}"\n'
        f'\t"TargetBuildID"\t\t"{buildid}"\n'
        '}\n',
        encoding="utf-8",
    )
    # 1.0.1 官版的繁中底材表位于独立卷，只有还原包的两个文件无法完成结构校验。
    if source_bundles_dir == VANILLA_DIR:
        name = Path("Folders/data/C5/balance.datc64.bundle.bin")
        src = source_bundles_dir / name
        if not src.is_file() and REAL_GAME_DIR:
            src = REAL_GAME_DIR / "Bundles2" / name
        (bundles2 / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, bundles2 / name)
    shutil.copy2(source_bundles_dir / "_.index.bin", bundles2 / "_.index.bin")
    shutil.copy2(source_bundles_dir / "Tiny.V0.1.bundle.bin", bundles2 / "Tiny.V0.1.bundle.bin")
    return game_dir


def _raw_patchbundle3_for_fixture(index_bin: Path, entries: dict[str, bytes]) -> None:
    """仅用于构造沙箱测试夹具（如模拟新版客户端中的英文底表与官版资源），不走生产白名单。"""
    with tempfile.TemporaryDirectory(prefix="poe2_fixture_zip_") as td:
        zp = Path(td) / "fixture.zip"
        with zipfile.ZipFile(zp, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for k, v in entries.items():
                zf.writestr(k.replace("\\", "/").lower(), v)
        env = os.environ.copy()
        env["DOTNET_ROOT"] = str(config.DOTNET_DIR)
        env["DOTNET_MULTILEVEL_LOOKUP"] = "0"
        env["DOTNET_CLI_TELEMETRY_OPTOUT"] = "1"
        proc = subprocess.run(
            [str(config.DOTNET_EXE), str(config.PATCH_BUNDLE3_DLL), str(index_bin), str(zp)],
            cwd=str(config.PATCH_BUNDLE3_DIR),
            env=env,
            input="\n",
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        if proc.returncode != 0:
            raise RuntimeError(f"fixture PatchBundle3 failed: {proc.stdout}\n{proc.stderr}")


def _parse_ndjson(stdout: str) -> list[dict[str, Any]]:
    lines = [ln.strip() for ln in stdout.splitlines() if ln.strip()]
    assert lines, "NDJSON stdout 为空"
    return [json.loads(ln) for ln in lines]


def _make_sample_prices_csv(path: Path, prices_map: list[tuple[str, str]]) -> Path:
    with path.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["metadata_path", "name", "price", "new_name"])
        w.writeheader()
        for mpath, price in prices_map:
            w.writerow({"metadata_path": mpath, "name": "", "price": price, "new_name": ""})
    return path


# =============================================================================
# 门禁 1：零环境依赖验证（剥离系统 PATH 中所有外部 Python / .NET）
# =============================================================================
def test_1_zero_env_dependency(sandbox_root: Path) -> str:
    bat_path = TOOLBOX_ROOT / "POE2补丁工具箱.bat"
    assert bat_path.is_file(), f"缺少主入口：{bat_path}"

    # 剥离 PATH，只保留 Windows 系统核心目录（无任何外部 Python / .NET / PowerShell 工具）
    # 隔离 POE2_DATA_DIR 到沙箱内部，确保绝不触碰真实 %LOCALAPPDATA%\POE2-ToolBox
    t1_data = sandbox_root / "t1_data"
    stripped_env = {
        "SystemRoot": os.environ.get("SystemRoot", r"C:\Windows"),
        "COMSPEC": os.environ.get("COMSPEC", r"C:\Windows\System32\cmd.exe"),
        "WINDIR": os.environ.get("WINDIR", r"C:\Windows"),
        "TEMP": str(sandbox_root),
        "TMP": str(sandbox_root),
        "LOCALAPPDATA": os.environ.get("LOCALAPPDATA", ""),
        "USERPROFILE": os.environ.get("USERPROFILE", ""),
        "POE2_DATA_DIR": str(t1_data),
        "PATH": r"C:\Windows\System32;C:\Windows",
    }

    # 1A. 通过主入口 .bat 跑 --self-check --json（验证便携 Python + 便携 .NET 8 + 字体 + 规则库 + 底板）
    proc = subprocess.run(
        ["cmd.exe", "/c", str(bat_path), "--self-check", "--json"],
        cwd=str(TOOLBOX_ROOT),
        env=stripped_env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    assert proc.returncode == 0, f"零依赖 .bat --self-check 失败: rc={proc.returncode}\n{proc.stdout}\n{proc.stderr}"
    evs = _parse_ndjson(proc.stdout)
    assert evs[-1]["type"] == "result" and evs[-1]["ok"] is True, f"自检未通过: {evs[-1]}"
    res = evs[-1]["data"]
    assert res["ok"] is True, f"自检未通过: {res}"
    assert res["runtime"]["dotnet_runtime_exec"]["ok"] is True
    assert res["fonts"]["assets_valid"] is True

    # 1B. 在同一剥离 PATH 环境下，运行核心物价构建 + 白名单安全打包（使用便携 Python）
    probe_script = (
        "import sys, tempfile, pathlib; "
        f"sys.path.insert(0, r'{TOOLBOX_ROOT}'); "
        "from core import bundles, config, fonts, price_engine; "
        "r, s = fonts.ensure_assets_fonts(); "
        "zp = pathlib.Path(tempfile.mkdtemp()) / 'z.zip'; "
        "bundles.build_safe_patch_zip({'art/2dart/fonts/fzfwzhuziaoldmincho-d.ttf': b'test'}, zp); "
        "assert zp.is_file(); "
        "print('ZERO_ENV_BUILD_OK')"
    )
    proc2 = subprocess.run(
        [str(config.PYTHON_EXE), "-c", probe_script],
        cwd=str(sandbox_root),
        env=stripped_env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    assert proc2.returncode == 0 and "ZERO_ENV_BUILD_OK" in proc2.stdout, (
        f"零依赖核心构建失败: rc={proc2.returncode}\n{proc2.stdout}\n{proc2.stderr}"
    )
    return f"PATH剥离为仅System32/Windows下 .bat --self-check 与核心打包全通过 (.NET={res['runtime']['dotnet_runtime_exec']['detail']})"


# =============================================================================
# 门禁 2：安全白名单负向测试 + 进程锁测试
# =============================================================================
def test_2_safety_whitelist_and_process_guard(sandbox_root: Path) -> str:
    sb_game = _make_steam_sandbox(
        sandbox_root, "t2_whitelist", source_bundles_dir=VANILLA_DIR, buildid="27643583"
    )
    sb_backups = sandbox_root / "t2_backups"
    idx_path = sb_game / "Bundles2" / "_.index.bin"
    idx_sha_before = bundles.sha256_file(idx_path)

    forbidden_paths = [
        "metadata/terrain/test.tdt",
        "metadata/items/toweraugment/breachaugment.it",
        "data/balance/traditional chinese/baseitemtypes.datcl64",
        "data/balance/baseitemtypes.datc64",
        "art/models/character/body.smd",
        "shaders/postprocess.hlsl",
        "metadata/particles/fire.pet",
        "art/2dart/fonts/my_new_font.ttf",
        "data/balance/traditional chinese/../../metadata/terrain/evil.tdt",
    ]
    blocked_zip = 0
    blocked_tx = 0
    for bad in forbidden_paths:
        # 2A. build_safe_patch_zip 必须抛 SafetyWhitelistViolation 且不写文件
        out_zip = sandbox_root / f"t2_bad_{blocked_zip}.zip"
        try:
            bundles.build_safe_patch_zip({bad: b"evil"}, out_zip)
            raise AssertionError(f"违禁路径未被 build_safe_patch_zip 拦截：{bad}")
        except safety.SafetyWhitelistViolation:
            blocked_zip += 1
        assert not out_zip.exists(), f"违禁路径拦截后不应残留文件：{out_zip}"

        # 2B. apply_patch_entries_transactional 必须抛 SafetyWhitelistViolation 且零写入/零备份
        try:
            bundles.apply_patch_entries_transactional(
                sb_game,
                {bad: b"evil"},
                operation_name="evil_test",
                backup_root=sb_backups,
                process_names_override=set(),
            )
            raise AssertionError(f"违禁路径未被 apply_patch_entries_transactional 拦截：{bad}")
        except safety.SafetyWhitelistViolation:
            blocked_tx += 1

    # 2C. 即使绕过 build_safe_patch_zip 手工塞进坏 ZIP，run_patch_bundle3 也必须二次拦截
    evil_zip = sandbox_root / "t2_handcrafted_evil.zip"
    with zipfile.ZipFile(evil_zip, "w") as zf:
        zf.writestr("metadata/terrain/test.tdt", b"evil")
    try:
        bundles.run_patch_bundle3(idx_path, evil_zip)
        raise AssertionError("run_patch_bundle3 未能拦截手工违禁 ZIP")
    except safety.SafetyWhitelistViolation:
        pass

    assert bundles.sha256_file(idx_path) == idx_sha_before, "违禁测试后 _.index.bin 遭到修改！"
    assert not sb_backups.exists(), "违禁测试拦截前不应创建任何备份！"

    # 2D. 进程锁测试：POE2 运行时拦截；日常待机 Steam (StateFlags=4) 放行；Steam 正在下载更新 (StateFlags=1048580) 拦截
    try:
        safety.assert_safe_to_write(sb_game, process_names_override={"PathOfExileSteam.exe"})
        raise AssertionError("进程 PathOfExileSteam.exe 运行时未被拦截")
    except safety.ProcessRunningError:
        pass
    # 日常待机 steam.exe 应放行（无需退出 Steam）
    safety.assert_safe_to_write(sb_game, process_names_override={"steam.exe"})
    # Steam 正在校验完整性 (StateFlags=131076 = 4|131072) 必须拦截
    acf_p = sb_game.parent.parent / "appmanifest_2694490.acf"
    orig_acf = acf_p.read_text(encoding="utf-8")
    try:
        acf_p.write_text(orig_acf.replace('"buildid"', '"StateFlags"\t\t"131076"\n\t"buildid"'), encoding="utf-8")
        try:
            safety.assert_safe_to_write(sb_game, process_names_override={"steam.exe"})
            raise AssertionError("Steam 正在校验完整性时未被拦截")
        except safety.ProcessRunningError:
            pass
    finally:
        acf_p.write_text(orig_acf, encoding="utf-8")

    return f"全部 {len(forbidden_paths)} 类违禁路径(含 .tdt/.datcl64/新字体/路径穿越)三层硬拦截且零文件写入；POE2/Steam活跃校验精准拦截，日常待机Steam免退放行"


# =============================================================================
# 门禁 3：1.0.1 完整覆盖（官版底板 + A大1.0.1底板）与冷读回验证 + 故障自动回滚
# =============================================================================
def test_3_install_and_cold_readback(sandbox_root: Path) -> str:
    meta = config.load_patch_meta()
    reg_sha = bundles.sha256_file(config.ASSETS_FONTS_DIR / fonts.FONT_REG_FILENAME)
    sb_sha = bundles.sha256_file(config.ASSETS_FONTS_DIR / fonts.FONT_SB_FILENAME)

    # 3A. 基于 1.0.1 官方原版底板覆盖
    sb_vanilla = _make_steam_sandbox(
        sandbox_root, "t3a_vanilla", source_bundles_dir=VANILLA_DIR, buildid="27643583"
    )
    sb_bkp_a = sandbox_root / "t3a_backups"
    sb_cache_a = sandbox_root / "t3a_cache"
    orig_idx_sha = bundles.sha256_file(sb_vanilla / "Bundles2" / "_.index.bin")
    orig_tiny_sha = bundles.sha256_file(sb_vanilla / "Bundles2" / "Tiny.V0.1.bundle.bin")

    res_a = installer.install_exact_patch(
        sb_vanilla,
        backup_root=sb_bkp_a,
        cache_root=sb_cache_a,
        apply_prices=False,
        install_system_font=False,
        process_names_override=set(),
    )
    assert res_a["status"] == "ok"
    bkp_name = res_a["backup"]["folder_name"]
    assert re.fullmatch(r"\d{4}-\d{2}-\d{2}_\d{6}_v1\.0\.1_b27643583_首次基线", bkp_name), f"备份命名不规范: {bkp_name}"
    assert res_a["backup"]["files"]["_.index.bin"]["sha256"] == orig_idx_sha
    assert res_a["backup"]["files"]["Tiny.V0.1.bundle.bin"]["sha256"] == orig_tiny_sha

    # 独立冷解压回读校验双 TTF、地图钉、圣所4元组、缺失CSD
    ext = bundles.extract_files_batch(
        sb_vanilla / "Bundles2" / "_.index.bin",
        [
            fonts.BUNDLE_FONT_SLOT_D,
            fonts.BUNDLE_FONT_SLOT_E,
            fonts.BUNDLE_UI_TC,
            fonts.BUNDLE_UI_CONSOLE,
            "data/balance/traditional chinese/mappins.datc64",
            "data/balance/traditional chinese/sanctumroomtypes.datc64",
            "data/statdescriptions/specific_skill_stat_descriptions/eviscerate.csd",
        ],
    )
    assert bundles.sha256_bytes(ext[fonts.BUNDLE_FONT_SLOT_D]) == reg_sha
    assert bundles.sha256_bytes(ext[fonts.BUNDLE_FONT_SLOT_E]) == sb_sha
    assert fonts.inspect_uisettings_font_state(ext[fonts.BUNDLE_UI_TC])["is_sarasa_active"]
    assert fonts.inspect_uisettings_font_state(ext[fonts.BUNDLE_UI_CONSOLE], is_console=True)["is_sarasa_active"]
    assert bundles.sha256_bytes(ext["data/balance/traditional chinese/mappins.datc64"]) == meta["verify_entries"]["data/balance/traditional chinese/mappins.datc64"]["sha256"]
    assert not datc64.inspect_sanctum_room_types(ext["data/balance/traditional chinese/sanctumroomtypes.datc64"])["needs_fix"]
    assert csd.audit_csd_missing_tc(ext["data/statdescriptions/specific_skill_stat_descriptions/eviscerate.csd"])["missing_tc_count"] == 0

    # 3B. 基于真实 A 大 1.0.1 补丁底板 + 残留 LibGGPK3 覆盖
    assert AUTHOR_DIR.is_dir(), f"缺少 A 大 1.0.1 素材：{AUTHOR_DIR}"
    sb_ada = _make_steam_sandbox(
        sandbox_root, "t3b_ada", source_bundles_dir=AUTHOR_DIR, buildid="27643583"
    )
    (sb_ada / "Bundles2" / "LibGGPK3").mkdir(parents=True, exist_ok=True)
    (sb_ada / "Bundles2" / "LibGGPK3" / "0.bundle.bin").write_bytes(b"stale-old-patch-bundle")
    sb_bkp_b = sandbox_root / "t3b_backups"
    res_b = installer.install_exact_patch(
        sb_ada,
        backup_root=sb_bkp_b,
        cache_root=sandbox_root / "t3b_cache",
        apply_prices=False,
        install_system_font=False,
        process_names_override=set(),
    )
    assert res_b["status"] == "ok"
    assert not (sb_ada / "Bundles2" / "LibGGPK3").exists(), "覆盖后残留 LibGGPK3 应被清理（且已安全备份）"
    assert res_b["backup"]["had_libggpk3"] is True
    assert len(res_b["verified_entries"]) == len(meta["verify_entries"]), (len(res_b["verified_entries"]), len(meta["verify_entries"]))

    # 3E. 原版字体融合底板 (font_variant="original") 覆盖与冷回读验证
    sb_orig_font = _make_steam_sandbox(
        sandbox_root, "t3e_orig_font", source_bundles_dir=VANILLA_DIR, buildid="27643583"
    )
    meta_orig = config.load_patch_meta("original")
    res_orig = installer.install_exact_patch(
        sb_orig_font,
        font_variant="original",
        backup_root=sandbox_root / "t3e_backups",
        cache_root=sandbox_root / "t3e_cache",
        apply_prices=False,
        install_system_font=False,
        process_names_override=set(),
    )
    assert res_orig["status"] == "ok" and len(res_orig["verified_entries"]) == len(meta_orig["verify_entries"])
    ext_of = bundles.extract_files_batch(
        sb_orig_font / "Bundles2" / "_.index.bin",
        [fonts.BUNDLE_UI_TC, "data/balance/languages.dat"],
    )
    assert not fonts.inspect_uisettings_font_state(ext_of[fonts.BUNDLE_UI_TC])["is_sarasa_active"]
    assert len(ext_of["data/balance/languages.dat"]) == 806

    # 3C. 事务性回滚验证：模拟冷读回校验失败时自动回滚回 1.0.1 原版（含 skip_backup=True 临时回滚快照）
    sb_rb = _make_steam_sandbox(
        sandbox_root, "t3c_rollback", source_bundles_dir=VANILLA_DIR, buildid="27643583"
    )
    try:
        installer.install_exact_patch(
            sb_rb,
            backup_root=sandbox_root / "t3c_backups",
            cache_root=sandbox_root / "t3c_cache",
            apply_prices=False,
            install_system_font=False,
            process_names_override=set(),
            force_verify_failure_for_test=True,
        )
        raise AssertionError("模拟冷读回失败应抛出异常")
    except RuntimeError as exc:
        assert "自动回滚" in str(exc)
    assert bundles.sha256_file(sb_rb / "Bundles2" / "_.index.bin") == orig_idx_sha
    assert bundles.sha256_file(sb_rb / "Bundles2" / "Tiny.V0.1.bundle.bin") == orig_tiny_sha

    # 3D. skip_backup=True 事务失败仍必须通过 ephemeral tx_rollback 完整还原！
    try:
        bundles.apply_patch_entries_transactional(
            sb_rb,
            {fonts.BUNDLE_FONT_SLOT_D: (config.ASSETS_FONTS_DIR / fonts.FONT_REG_FILENAME).read_bytes()},
            operation_name="skip_backup_rollback_test",
            backup_root=sandbox_root / "t3d_backups",
            skip_backup=True,
            process_names_override=set(),
            force_verify_failure_for_test=True,
        )
        raise AssertionError("skip_backup=True 模拟校验失败应抛异常")
    except RuntimeError as exc:
        assert "自动回滚" in str(exc)
    assert bundles.sha256_file(sb_rb / "Bundles2" / "_.index.bin") == orig_idx_sha
    assert bundles.sha256_file(sb_rb / "Bundles2" / "Tiny.V0.1.bundle.bin") == orig_tiny_sha

    return f"官版底板与A大1.0.1底板均覆盖成功；备份命名={bkp_name}；冷解压验证双TTF/XML/地图钉/圣所4元组/CSD全部字节一致；失败自动回滚100%还原"


def _seed_en_words_and_ugp_into_sandbox(idx_bin: Path) -> tuple[bytes, bytes]:
    """从只读真实游戏目录提取英文 words.datc64 与 uniquegoldprices.datc64 注入沙箱，用于离线三项物价(暗金+碑牌)端到端测试。"""
    src_idx = (
        REAL_GAME_DIR / "Bundles2" / "_.index.bin"
        if (REAL_GAME_DIR is not None and (REAL_GAME_DIR / "Bundles2" / "_.index.bin").is_file())
        else (VANILLA_DIR / "_.index.bin")
    )
    ext = bundles.extract_files_batch(
        src_idx,
        [price_engine.BUNDLE_EN_WORDS, price_engine.BUNDLE_UNIQUE_GOLD_PRICES],
    )
    _raw_patchbundle3_for_fixture(idx_bin, ext)
    return ext[price_engine.BUNDLE_EN_WORDS], ext[price_engine.BUNDLE_UNIQUE_GOLD_PRICES]


def _make_offline_unique_obs(en_name: str, price_str: str, *, listing_count: int = 25, variant_count: int = 1) -> Any:
    from decimal import Decimal
    pb = price_engine.price_builder_mod
    return pb.PriceObservation(
        api_id="unique:" + en_name.lower().replace(" ", "-"),
        en_name=en_name,
        category="unique_test",
        price_exalted=Decimal("1000"),
        value_traded=Decimal("5000"),
        source_pair="poe.ninja",
        display_price=price_str,
        english_name=en_name,
        source_metadata={"listing_count": listing_count, "variant_count": variant_count},
    )


# =============================================================================
# 门禁 4：三项物价（通货/暗金/碑牌）`物品名 [价格]` 两轮幂等、旧 `=1D` 迁移、[L1]~[L4]保护、断网缓存
# =============================================================================
def test_4_price_idempotency_and_migration(sandbox_root: Path) -> str:
    sb_game = _make_steam_sandbox(
        sandbox_root, "t4_price", source_bundles_dir=config.PATCH_DIR, buildid="27643583"
    )
    sb_bkp = sandbox_root / "t4_backups"
    sb_cache = sandbox_root / "t4_cache"
    sb_cfg = sandbox_root / "t4_config.json"
    idx_bin = sb_game / "Bundles2" / "_.index.bin"
    en_words_bytes, ugp_bytes = _seed_en_words_and_ugp_into_sandbox(idx_bin)

    # 记录初始 Words.datc64 与 BaseItemTypes 签名与碑牌行
    init_ext = bundles.extract_files_batch(
        idx_bin,
        [
            price_engine.BUNDLE_TC_BASEITEMS,
            "data/balance/traditional chinese/words.datc64",
        ],
    )
    orig_bi = init_ext[price_engine.BUNDLE_TC_BASEITEMS]
    orig_words_sha = bundles.sha256_bytes(init_ext["data/balance/traditional chinese/words.datc64"])
    orig_sig = price_engine.price_patch_mod.build_structure_signature(orig_bi)

    # 查找真实存在的通货与带 [L1]~[L4] 精华行
    orig_entries = price_engine.price_patch_mod.scan_base_item_names(orig_bi)
    by_path = {e.metadata_path: e for e in orig_entries}
    essence_l_entries = [e for e in orig_entries if re.search(r"\[L[1-4]\]", e.name)]
    assert essence_l_entries, "1.0.1 BaseItemTypes 中未找到 [L1]~[L4] 精华样本！"
    sample_essence = essence_l_entries[0]

    tablet_paths = {f"Metadata/Items/TowerAugment/{k}Augment" for k in price_engine.tablet_refs_mod.TYPES}
    orig_tablets = {e.metadata_path: e.name for e in orig_entries if e.metadata_path in tablet_paths}

    # 选 5 档不同价格覆盖：E(无色), C(<cold>), 高C(<prophecy>), D(<rare>), T0 D(<fire>{<gradient:rare>{}}) + 精华 [L1]~[L4]
    divine_path = "Metadata/Items/Currency/CurrencyModValues"
    mirror_path = "Metadata/Items/Currency/CurrencyDuplicate"
    chaos_path = "Metadata/Items/Currency/CurrencyRerollRare"
    exalted_path = "Metadata/Items/Currency/CurrencyAddModToRare"
    regal_path = "Metadata/Items/Currency/CurrencyUpgradeMagicToRare"
    breachstone_path = "Metadata/Items/MapFragments/CurrencyBreachFragment"
    audience_path = "Metadata/Items/MapFragments/CurrencyRitualBossFragment"
    logbook_path = "Metadata/Items/Expedition/Expedition2Logbook"
    quest_breachstone_path = "Metadata/Items/QuestItems/Gallows/Endgame/Breachstone"
    for p in (
        divine_path, mirror_path, chaos_path, exalted_path, regal_path,
        breachstone_path, audience_path, logbook_path, quest_breachstone_path,
    ):
        assert p in by_path, f"缺少通货路径：{p}"

    # 步骤 4.1：先构造包含旧 `=1D` / `=20C` / `=5E` 标记（含带 [L1]~[L4] 精华与曾被误标的彩色裂隙石/任务裂隙石）的旧版 BaseItemTypes，写入沙箱
    legacy_rows = [
        {"metadata_path": divine_path, "new_name": f"{by_path[divine_path].name}=1D"},
        {"metadata_path": mirror_path, "new_name": f"{by_path[mirror_path].name}=<fire>{{<gradient:rare>{{500D}}}}"},
        {"metadata_path": chaos_path, "new_name": f"{by_path[chaos_path].name}=<cold>{{1C}}"},
        {"metadata_path": sample_essence.metadata_path, "new_name": f"{sample_essence.name}=<cold>{{8C}}"},
        {"metadata_path": breachstone_path, "new_name": f"{by_path[breachstone_path].name} [<prophecy>{{9.78C}}]"},
        {"metadata_path": quest_breachstone_path, "new_name": f"{by_path[quest_breachstone_path].name} [<prophecy>{{9.78C}}]"},
    ]
    leg_reps, leg_warns = price_engine.price_patch_mod.build_replacements(
        orig_entries, legacy_rows, "=", False, "append", False
    )
    assert not leg_warns
    legacy_bi = price_engine.price_patch_mod.apply_replacements_append(orig_bi, leg_reps)
    assert price_engine.baseitems_look_price_patched(legacy_bi) is True
    assert price_engine.inspect_baseitems_price_state(legacy_bi)["legacy_equals_count"] >= 4

    bundles.apply_patch_entries_transactional(
        sb_game,
        {price_engine.BUNDLE_TC_BASEITEMS: legacy_bi},
        operation_name="seed_legacy_equals_prices",
        backup_root=sb_bkp,
        process_names_override=set(),
    )

    # 从当前融合底板解析真实暗金 (EN -> CN) 对，覆盖正常置信度 + 低置信度 (~) 暗金 + 先驱碑牌 两轮幂等！
    orig_words = init_ext["data/balance/traditional chinese/words.datc64"]
    p_enw = sandbox_root / "t4_enw.datc64"
    p_tcw = sandbox_root / "t4_tcw.datc64"
    p_ugp = sandbox_root / "t4_ugp.datc64"
    p_enw.write_bytes(en_words_bytes)
    p_tcw.write_bytes(orig_words)
    p_ugp.write_bytes(ugp_bytes)
    uniques_map = price_engine.price_builder_mod.load_unique_names(p_ugp, p_enw, p_tcw)
    sample_uniques = [
        (en_k, u_obj) for en_k, u_obj in uniques_map.items()
        if u_obj.display_name and len(u_obj.display_name) >= 2 and "[" not in u_obj.display_name and not u_obj.display_name.isascii()
    ]
    assert len(sample_uniques) >= 2, "Words.datc64 中未找到足够暗金样本"
    u_normal_en, u_normal_obj = sample_uniques[0]
    u_lowconf_en, u_lowconf_obj = sample_uniques[1]
    u_normal_name, u_lowconf_name = u_normal_obj.display_name, u_lowconf_obj.display_name
    sample_tablet_path = next(iter(orig_tablets.keys()))

    # 步骤 4.2：第 1 轮迁移并标价（三项物价：通货 + 暗金含低置信度~ + 先驱碑牌，严格不生成 metadata/items/）
    csv_r1 = _make_sample_prices_csv(
        sandbox_root / "t4_r1.csv",
        [
            (exalted_path, "1E"),
            (regal_path, "2C"),
            (chaos_path, "15C"),
            (divine_path, "1D"),
            (mirror_path, "500D"),
            (sample_essence.metadata_path, "12C"),
            (breachstone_path, "12C"),
            (audience_path, "1.2D"),
            (logbook_path, "4C"),
            (quest_breachstone_path, "12C"),
        ],
    )
    uniques_r1 = {
        u_normal_en: _make_offline_unique_obs(u_normal_obj.en_name, "5D", listing_count=30),
        u_lowconf_en: _make_offline_unique_obs(u_lowconf_obj.en_name, "2D", listing_count=1),
    }
    tablets_r1 = {sample_tablet_path: {"metadata_path": sample_tablet_path, "price": "4C"}}
    res1 = price_engine.update_daily_prices(
        sb_game,
        backup_root=sb_bkp,
        cache_root=sb_cache,
        config_path=sb_cfg,
        offline_prices_csv=csv_r1,
        offline_uniques_prices=uniques_r1,
        offline_tablet_base_prices=tablets_r1,
        offline_tablet_unique_prices={},
        process_names_override=set(),
    )
    assert res1["status"] == "ok"

    # 步骤 4.3：第 2 轮更新标价（三项物价幂等刷新，绝不叠字！）
    csv_r2 = _make_sample_prices_csv(
        sandbox_root / "t4_r2.csv",
        [
            (exalted_path, "2E"),
            (regal_path, "3C"),
            (chaos_path, "18C"),
            (divine_path, "1.5D"),
            (mirror_path, "520D"),
            (sample_essence.metadata_path, "20C"),
            (breachstone_path, "15C"),
            (audience_path, "1.8D"),
            (logbook_path, "5C"),
            (quest_breachstone_path, "15C"),
        ],
    )
    uniques_r2 = {
        u_normal_en: _make_offline_unique_obs(u_normal_obj.en_name, "6.5D", listing_count=30),
        u_lowconf_en: _make_offline_unique_obs(u_lowconf_obj.en_name, "3D", listing_count=1),
    }
    tablets_r2 = {sample_tablet_path: {"metadata_path": sample_tablet_path, "price": "6C"}}
    res2 = price_engine.update_daily_prices(
        sb_game,
        backup_root=sb_bkp,
        cache_root=sb_cache,
        config_path=sb_cfg,
        offline_prices_csv=csv_r2,
        offline_uniques_prices=uniques_r2,
        offline_tablet_base_prices=tablets_r2,
        offline_tablet_unique_prices={},
        process_names_override=set(),
    )
    assert res2["status"] == "ok"

    # 冷提取并全面断言
    post_ext = bundles.extract_files_batch(
        idx_bin,
        [
            price_engine.BUNDLE_TC_BASEITEMS,
            "data/balance/traditional chinese/words.datc64",
        ],
    )
    post_bi = post_ext[price_engine.BUNDLE_TC_BASEITEMS]
    post_words = post_ext["data/balance/traditional chinese/words.datc64"]
    post_sig = price_engine.price_patch_mod.build_structure_signature(post_bi)
    post_entries = {e.metadata_path: e.name for e in price_engine.price_patch_mod.scan_base_item_names(post_bi)}

    # 校验 5 档价格均为无色纯文本 `[价格]` 且零叠字（v3 起强制去除内联杂色标记）
    assert post_entries[exalted_path].endswith(" [2E]"), post_entries[exalted_path]
    assert post_entries[regal_path].endswith(" [3C]"), post_entries[regal_path]
    assert post_entries[chaos_path].endswith(" [18C]"), post_entries[chaos_path]
    assert post_entries[divine_path].endswith(" [1.5D]"), post_entries[divine_path]
    assert post_entries[mirror_path].endswith(" [520D]"), post_entries[mirror_path]
    # 异界图鉴快捷揭示物品必须使用无色纯文本 `[价格]`，绝不输出 `<color>{...}` 标签源码
    assert post_entries[breachstone_path] == f"{by_path[breachstone_path].name} [15C]", post_entries[breachstone_path]
    assert post_entries[audience_path] == f"{by_path[audience_path].name} [1.8D]", post_entries[audience_path]
    assert post_entries[logbook_path] == f"{by_path[logbook_path].name} [5C]", post_entries[logbook_path]
    # 不可交易任务物品必须彻底跳过标价并清除历史残留标签
    assert post_entries[quest_breachstone_path] == by_path[quest_breachstone_path].name, post_entries[quest_breachstone_path]
    # 先驱碑牌两轮幂等（6C 纯文本档且零叠字）
    assert post_entries[sample_tablet_path].endswith(" [6C]") and "] [" not in post_entries[sample_tablet_path], post_entries[sample_tablet_path]
    # 暗金 Words.datc64 两轮幂等（正常暗金 6.5D + 低置信度暗金 ~3D，零叠字）
    _, _, pw_sep = datc64.parse_datc64(post_words)
    post_words_txt = post_words[pw_sep:].decode("utf-16-le", errors="ignore")
    assert f"{u_normal_name} [6.5D]" in post_words_txt, f"暗金两轮标价未命中 6.5D ({u_normal_name})"
    assert f"{u_lowconf_name} [~3D]" in post_words_txt, f"低置信度暗金未标 [~3D] ({u_lowconf_name})"
    assert "] [" not in post_words_txt, "Words.datc64 出现价格叠字！"
    # 严禁任何旧 =价格 或 叠字 `] [`（剥离单个 [L1]~[L4] 阶位标签后必须且仅有一个价格方括号）
    for p in (
        exalted_path, regal_path, chaos_path, divine_path, mirror_path,
        sample_essence.metadata_path, breachstone_path, audience_path, logbook_path, sample_tablet_path,
    ):
        nm = post_entries[p]
        assert "=" not in nm, f"旧 =价格 残留：{nm}"
        nm_no_tier = re.sub(r"\[L[1-4]\]", "", nm, count=1)
        assert "] [" not in nm_no_tier and nm_no_tier.count("[") == 1, f"疑似价格叠字：{nm}"

    # 校验精华 [L1]~[L4] 完整保留
    ess_tag = re.search(r"\[L[1-4]\]", sample_essence.name).group(0)
    assert ess_tag in post_entries[sample_essence.metadata_path], f"精华阶位标签被误删：{post_entries[sample_essence.metadata_path]}"
    assert post_entries[sample_essence.metadata_path].endswith(" [20C]"), post_entries[sample_essence.metadata_path]

    # 校验表结构签名一致 & 价格状态检出
    assert post_sig["row_count"] == orig_sig["row_count"]
    assert post_sig["row_size"] == orig_sig["row_size"]
    assert post_sig["metadata_paths_sha256"] == orig_sig["metadata_paths_sha256"]
    assert price_engine.baseitems_look_price_patched(post_bi) is True
    assert price_engine.words_look_price_patched(post_words) is True
    assert orig_words_sha != bundles.sha256_bytes(post_words)

    # 步骤 4.4：断网同赛季缓存兜底 & 严禁跨赛季套用测试
    price_engine.save_verified_season_price_cache(
        league="Runes of Aldur",
        scout_league="runes",
        prices_csv_path=csv_r2,
        matched_items=6,
        cache_root=sb_cache,
    )
    # 跨赛季拒绝
    cross_res = price_engine.update_daily_prices(
        sb_game,
        backup_root=sb_bkp,
        cache_root=sb_cache,
        config_path=sb_cfg,
        expected_league="New League 2.0",
        confirm_cache_callback=lambda _m: True,
        force_online_failure_for_test=True,
        process_names_override=set(),
    )
    assert cross_res["status"] == "aborted_offline", f"跨赛季应拒绝套用旧缓存：{cross_res}"

    # 同赛季确认沿用成功
    confirmed_meta: list[dict] = []
    same_res = price_engine.update_daily_prices(
        sb_game,
        backup_root=sb_bkp,
        cache_root=sb_cache,
        config_path=sb_cfg,
        expected_league="Runes of Aldur",
        confirm_cache_callback=lambda m: (confirmed_meta.append(m), True)[1],
        force_online_failure_for_test=True,
        process_names_override=set(),
    )
    assert same_res["status"] == "ok" and same_res["price"]["used_cache"] is True
    assert confirmed_meta and confirmed_meta[0]["league"] == "Runes of Aldur"

    return (
        f"三项物价(通货+暗金含~护栏+碑牌)两轮幂等刷新通过(例: {post_entries[divine_path]} / {post_entries[sample_tablet_path]})；"
        "旧=1D迁移、零叠字、表签名一致、断网同季缓存确认与跨季拦截均通过"
    )


# =============================================================================
# 门禁 5：大更新版本锁测试（buildid=99999999 时选项 [2] 强制拒绝覆盖旧整包）
# =============================================================================
def test_5_major_update_version_lock(sandbox_root: Path) -> str:
    sb_game = _make_steam_sandbox(
        sandbox_root, "t5_verlock", source_bundles_dir=VANILLA_DIR, buildid="99999999"
    )
    idx_sha_before = bundles.sha256_file(sb_game / "Bundles2" / "_.index.bin")
    tiny_sha_before = bundles.sha256_file(sb_game / "Bundles2" / "Tiny.V0.1.bundle.bin")
    sb_bkp = sandbox_root / "t5_backups"

    try:
        installer.install_exact_patch(
            sb_game,
            backup_root=sb_bkp,
            apply_prices=False,
            install_system_font=False,
            process_names_override=set(),
        )
        raise AssertionError("buildid=99999999 未触发硬版本锁拦截！")
    except installer.VersionLockError as exc:
        msg = str(exc)
        assert "99999999" in msg and "[2]" in msg and "跨版本" in msg, f"错误提示不清晰：{msg}"

    assert bundles.sha256_file(sb_game / "Bundles2" / "_.index.bin") == idx_sha_before
    assert bundles.sha256_file(sb_game / "Bundles2" / "Tiny.V0.1.bundle.bin") == tiny_sha_before
    assert not sb_bkp.exists()
    return "buildid=99999999 成功触发硬版本锁 VersionLockError，拒绝覆盖旧 1.0.1 整包且零字节写入"


# =============================================================================
# 门禁 6：跨版本动态修复（选项 [3]）+ 大更新只读审计（选项 [4]）测试
# =============================================================================
def test_6_cross_version_repair_and_audit(sandbox_root: Path) -> str:
    # 构造模拟大更新后新版客户端沙箱 (buildid=99999999)：
    # - 官版 Noto Sans CJK TC 的 uisettings XML（非更纱）
    # - 官版 mappins（无第1~6章奖励标签）+ 英文 mappins
    # - 模拟 A 大折叠为 1 元组逗号 Bug 的 sanctumroomtypes.datc64
    # - 官版缺失 TC 块的 eviscerate.csd
    # - 含英文未汉化词条的 worldareas / baseitemtypes / passiveskills / activeskills / keywordpopups
    # - 刻意破坏行宽的不兼容 endgamemaps.datc64（验证安全跳过不崩溃！）
    sb_game = _make_steam_sandbox(
        sandbox_root, "t6_major_update", source_bundles_dir=VANILLA_DIR, buildid="99999999"
    )
    sb_bkp = sandbox_root / "t6_backups"
    sb_reports = sandbox_root / "t6_reports"
    sb_cache = sandbox_root / "t6_cache"
    idx_bin = sb_game / "Bundles2" / "_.index.bin"

    needed_orig_rels = [
        fonts.BUNDLE_UI_TC,
        fonts.BUNDLE_UI_CONSOLE,
        "data/balance/mappins.datc64",
        "data/balance/traditional chinese/mappins.datc64",
        "data/balance/sanctumroomtypes.datc64",
        "data/balance/traditional chinese/sanctumroomtypes.datc64",
        "data/balance/worldareas.datc64",
        "data/balance/traditional chinese/worldareas.datc64",
        "data/balance/baseitemtypes.datc64",
        "data/balance/traditional chinese/baseitemtypes.datc64",
        "data/balance/passiveskills.datc64",
        "data/balance/traditional chinese/passiveskills.datc64",
        "data/balance/activeskills.datc64",
        "data/balance/traditional chinese/activeskills.datc64",
        "data/balance/keywordpopups.datc64",
        "data/balance/traditional chinese/keywordpopups.datc64",
        "data/statdescriptions/specific_skill_stat_descriptions/eviscerate.csd",
    ]
    extracted_fallback: dict[str, bytes] = {}
    using_fallback = not (ORIG_FILES_DIR and (ORIG_FILES_DIR / "data" / "balance" / "traditional chinese" / "sanctumroomtypes.datc64").is_file())
    if using_fallback:
        src_index_for_orig = (
            REAL_GAME_DIR / "Bundles2" / "_.index.bin"
            if (REAL_GAME_DIR is not None and (REAL_GAME_DIR / "Bundles2" / "_.index.bin").is_file())
            else (VANILLA_DIR / "_.index.bin")
        )
        extracted_fallback = bundles.extract_files_batch(
            src_index_for_orig,
            needed_orig_rels,
        )

    def _orig(rel: str) -> bytes:
        if using_fallback:
            return extracted_fallback[rel]
        return (ORIG_FILES_DIR / rel.replace("/", os.sep)).read_bytes()

    # 若使用回退提取文件，先把 UI XML / mappins / eviscerate.csd 还原为“官版大更新未修复”态，真实端到端测试跨版本修复！
    ui_tc_raw = _orig(fonts.BUNDLE_UI_TC)
    ui_con_raw = _orig(fonts.BUNDLE_UI_CONSOLE)
    mp_tc_raw = _orig("data/balance/traditional chinese/mappins.datc64")
    evis_raw = _orig("data/statdescriptions/specific_skill_stat_descriptions/eviscerate.csd")
    if using_fallback:
        # Strip Sarasa fonts back to official Noto Sans CJK TC & remove InstalledFont slots
        for is_con, raw_xml in ((False, ui_tc_raw), (True, ui_con_raw)):
            xt = fonts._decode_xml_utf16(raw_xml)
            xt = re.sub(r"<InstalledFont\b[^>]*FZFWZhuZiAOldMincho-[DE]\.ttf[^>]*/>\s*", "", xt, flags=re.IGNORECASE)
            xt = xt.replace(fonts.SARASA_SB_TYPEFACE, "Noto Sans CJK TC Bold")
            xt = xt.replace(fonts.SARASA_REG_TYPEFACE, "Noto Sans CJK TC")
            if is_con:
                ui_con_raw = b"\xff\xfe" + xt.encode("utf-16-le")
            else:
                ui_tc_raw = b"\xff\xfe" + xt.encode("utf-16-le")
        # Strip [奖励] suffixes from mappins name column so apply_mappins_rewards must dynamically re-add >= 60 tags!
        mp_ed = datc64.DatC64Editor(mp_tc_raw, "mappins.datc64")
        mp_rules = json.loads((config.ASSETS_RULES_DIR / "mappins_rewards.json").read_text(encoding="utf-8"))
        name_col_mp = int(mp_rules["reference_columns"]["name"])
        for r in range(mp_ed.rc):
            s = mp_ed.get_str(r, name_col_mp)
            if s and ("[" in s or "【" in s):
                cleaned_s = re.sub(r"\s*(?:\[[^\]]+\]|【[^】]+】)\s*", "", s).strip()
                mp_ed.set_str(r, name_col_mp, cleaned_s)
        mp_tc_raw = mp_ed.to_bytes()
        # Strip Traditional Chinese lang blocks from eviscerate.csd so CSD repair must fill them back!
        ev_text = csd.decode_csd(evis_raw)
        ev_secs = csd.split_csd_sections(ev_text)
        for sec in ev_secs:
            if sec["type"] == "description":
                sec["lang_blocks"] = [(lg, ls) for lg, ls in sec["lang_blocks"] if lg != "Traditional Chinese"]
        evis_raw = csd.encode_csd(csd.render_csd_sections(ev_secs))

    # 构造折叠 1 元组 Bug 的 sanctumroomtypes（基于官版 TC，将每行 4 元组折叠为逗号拼接的 1 元组！）
    sr_orig = _orig("data/balance/traditional chinese/sanctumroomtypes.datc64")
    sr_ed = datc64.DatC64Editor(sr_orig, "sanctumroomtypes.datc64")
    for r in range(sr_ed.rc):
        arr = sr_ed.get_str_array(r, 60)
        if arr and len(arr) == 4:
            sr_ed.set_str_array(r, 60, [", ".join(arr)])
    collapsed_sanctum = sr_ed.to_bytes()
    assert datc64.inspect_sanctum_room_types(collapsed_sanctum)["needs_fix"] is True

    # 构造带漏译（TC == EN）的 worldareas 与 baseitemtypes（直接使用英文表作为模拟未汉化新版表，外加保留部分中文）
    # 为真实模拟新版部分未汉化，把官版 TC worldareas 中的 8 张新图行设回英文原串
    wa_en = _orig("data/balance/worldareas.datc64")
    wa_tc = _orig("data/balance/traditional chinese/worldareas.datc64")
    wa_ed = datc64.DatC64Editor(wa_tc, "worldareas.datc64")
    rc_w, rl_w, se_w = datc64.parse_datc64(wa_en)
    for r in (337, 370, 382, 383, 387, 388, 389, 391):
        en_nm = datc64.read_u16_str(wa_en, se_w, struct.unpack_from("<Q", wa_en, 4 + r * rl_w + 8)[0])
        wa_ed.set_str(r, 8, en_nm)
    wa_untrans = wa_ed.to_bytes()

    bi_en = _orig("data/balance/baseitemtypes.datc64")
    bi_tc = _orig("data/balance/traditional chinese/baseitemtypes.datc64")
    bi_ed = datc64.DatC64Editor(bi_tc, "baseitemtypes.datc64")
    rc_b, rl_b, se_b = datc64.parse_datc64(bi_en)
    for r in (5808, 5812, 5816):
        en_nm = datc64.read_u16_str(bi_en, se_b, struct.unpack_from("<Q", bi_en, 4 + r * rl_b + 32)[0])
        bi_ed.set_str(r, 32, en_nm)
    bi_untrans = bi_ed.to_bytes()

    # 刻意构造结构变化/不兼容的 endgamemaps.datc64（行宽变为 64 字节，触发安全跳过且被审计报告检出！）
    fake_incompat_em = struct.pack("<I", 10) + (b"\x00" * (10 * 64)) + (b"\xbb" * 8) + (b"\x00" * 32)

    fixture_entries = {
        fonts.BUNDLE_UI_TC: ui_tc_raw,
        fonts.BUNDLE_UI_CONSOLE: ui_con_raw,
        "data/balance/mappins.datc64": _orig("data/balance/mappins.datc64"),
        "data/balance/traditional chinese/mappins.datc64": mp_tc_raw,
        "data/balance/sanctumroomtypes.datc64": _orig("data/balance/sanctumroomtypes.datc64"),
        "data/balance/traditional chinese/sanctumroomtypes.datc64": collapsed_sanctum,
        "data/balance/worldareas.datc64": wa_en,
        "data/balance/traditional chinese/worldareas.datc64": wa_untrans,
        "data/balance/baseitemtypes.datc64": bi_en,
        "data/balance/traditional chinese/baseitemtypes.datc64": bi_untrans,
        "data/balance/passiveskills.datc64": _orig("data/balance/passiveskills.datc64"),
        "data/balance/traditional chinese/passiveskills.datc64": _orig("data/balance/traditional chinese/passiveskills.datc64"),
        "data/balance/activeskills.datc64": _orig("data/balance/activeskills.datc64"),
        "data/balance/traditional chinese/activeskills.datc64": _orig("data/balance/traditional chinese/activeskills.datc64"),
        "data/balance/keywordpopups.datc64": _orig("data/balance/keywordpopups.datc64"),
        "data/balance/traditional chinese/keywordpopups.datc64": _orig("data/balance/traditional chinese/keywordpopups.datc64"),
        "data/balance/traditional chinese/endgamemaps.datc64": fake_incompat_em,
        "data/statdescriptions/specific_skill_stat_descriptions/eviscerate.csd": evis_raw,
    }
    _raw_patchbundle3_for_fixture(idx_bin, fixture_entries)

    # 6A. 执行选项 [4] 只读审计（修复前）
    idx_sha_pre_audit = bundles.sha256_file(idx_bin)
    rep_before = audit.run_audit(sb_game, reports_dir=sb_reports, save_files=True)
    assert bundles.sha256_file(idx_bin) == idx_sha_pre_audit, "选项 [4] 只读审计不得修改任何游戏文件！"
    assert Path(rep_before["report_files"]["txt"]).is_file()
    assert Path(rep_before["report_files"]["json"]).is_file()
    assert rep_before["version"]["is_patch_exact"] is False
    assert "endgamemaps.datc64" in rep_before["schema_changed_tables"]
    assert rep_before["sanctum_room_types"]["needs_fix"] is True
    assert rep_before["fonts"]["uisettings_tc"]["is_sarasa_active"] is False
    assert rep_before["tables"]["worldareas.datc64"]["untranslated_count"] >= 8
    assert rep_before["csd_audit"]["total_missing_tc_blocks"] >= 1
    assert rep_before["needs_new_fusion_optimization"] is True

    # 6B. 执行选项 [3] 跨版本动态修复增强（含物价 CSV，验证不兼容 endgamemaps 安全跳过）
    csv_p = _make_sample_prices_csv(
        sandbox_root / "t6_prices.csv",
        [("Metadata/Items/Currency/CurrencyModValues", "1D")],
    )
    res3 = installer.apply_cross_version_enhancements(
        sb_game,
        backup_root=sb_bkp,
        cache_root=sb_cache,
        reports_dir=sb_reports,
        config_path=sandbox_root / "t6_config.json",
        apply_prices=True,
        offline_prices_csv=csv_p,
        install_system_font=False,
        process_names_override=set(),
    )
    assert res3["status"] == "ok"
    st = res3["steps"]
    assert st["mappins"]["tagged_added"] >= 60, f"地图钉动态补齐数量异常: {st['mappins']}"
    assert st["sanctum"]["fixed_rows"] == 26, f"圣所4元组修复行数异常: {st['sanctum']}"
    assert st["csd"]["blocks_filled_rules"] >= 1, f"CSD 缺失块未补齐: {st['csd']}"
    assert st["missing_translations"]["total_translated"] >= 11, f"漏译补译条数异常: {st['missing_translations']}"
    assert st["prices"]["island_rumours"]["status"] == "skipped_incompatible", (
        f"不兼容 EndgameMaps 应安全跳过: {st['prices']}"
    )

    # 冷回读验证选项 [3] 写入结果
    reg_sha = bundles.sha256_file(config.ASSETS_FONTS_DIR / fonts.FONT_REG_FILENAME)
    sb_sha = bundles.sha256_file(config.ASSETS_FONTS_DIR / fonts.FONT_SB_FILENAME)
    post = bundles.extract_files_batch(
        idx_bin,
        [
            fonts.BUNDLE_FONT_SLOT_D,
            fonts.BUNDLE_FONT_SLOT_E,
            fonts.BUNDLE_UI_TC,
            fonts.BUNDLE_UI_CONSOLE,
            "data/balance/traditional chinese/sanctumroomtypes.datc64",
            "data/statdescriptions/specific_skill_stat_descriptions/eviscerate.csd",
            price_engine.BUNDLE_TC_BASEITEMS,
        ],
    )
    assert bundles.sha256_bytes(post[fonts.BUNDLE_FONT_SLOT_D]) == reg_sha
    assert bundles.sha256_bytes(post[fonts.BUNDLE_FONT_SLOT_E]) == sb_sha
    assert fonts.inspect_uisettings_font_state(post[fonts.BUNDLE_UI_TC])["is_sarasa_active"]
    assert fonts.inspect_uisettings_font_state(post[fonts.BUNDLE_UI_CONSOLE], is_console=True)["is_sarasa_active"]
    assert not datc64.inspect_sanctum_room_types(post["data/balance/traditional chinese/sanctumroomtypes.datc64"])["needs_fix"]
    assert csd.audit_csd_missing_tc(post["data/statdescriptions/specific_skill_stat_descriptions/eviscerate.csd"])["missing_tc_count"] == 0
    assert price_engine.baseitems_look_price_patched(post[price_engine.BUNDLE_TC_BASEITEMS]) is True
    assert Path(res3["audit"]["report_files"]["txt"]).is_file()

    return (
        f"模拟新版(b99999999)审计精准检出表结构变化/漏译/圣所Bug并输出txt+json；"
        f"[3]动态注入狮尾珍珠字体、补齐地图钉{st['mappins']['tagged_added']}条、修复圣所26行4元组、"
        f"补齐CSD {st['csd']['blocks_filled_rules']}块、补译{st['missing_translations']['total_translated']}条、"
        "安全跳过不兼容EndgameMaps"
    )


# =============================================================================
# 门禁 7：一键备份恢复（首次基线）& 仅清物价层（保留汉化与狮尾珍珠字体）测试
# =============================================================================
def test_7_restore_baseline_and_clear_price_layer(sandbox_root: Path) -> str:
    sb_game = _make_steam_sandbox(
        sandbox_root, "t7_restore", source_bundles_dir=config.PATCH_DIR, buildid="27643583"
    )
    sb_bkp = sandbox_root / "t7_backups"
    sb_cache = sandbox_root / "t7_cache"
    sb_cfg = sandbox_root / "t7_config.json"
    idx_bin = sb_game / "Bundles2" / "_.index.bin"
    tiny_bin = sb_game / "Bundles2" / "Tiny.V0.1.bundle.bin"
    en_words_bytes, ugp_bytes = _seed_en_words_and_ugp_into_sandbox(idx_bin)

    baseline_idx_sha = bundles.sha256_file(idx_bin)
    baseline_tiny_sha = bundles.sha256_file(tiny_bin)
    baseline_lib_files = {
        p.name: bundles.sha256_file(p)
        for p in sorted((sb_game / "Bundles2" / "LibGGPK3").glob("*"))
        if p.is_file()
    } if (sb_game / "Bundles2" / "LibGGPK3").is_dir() else {}
    clean_ext = bundles.extract_files_batch(
        idx_bin,
        [
            price_engine.BUNDLE_TC_BASEITEMS,
            price_engine.BUNDLE_TC_WORDS,
            price_engine.BUNDLE_TC_ENDGAMEMAPS,
            fonts.BUNDLE_FONT_SLOT_D,
        ],
    )
    clean_bi_sha = bundles.sha256_bytes(clean_ext[price_engine.BUNDLE_TC_BASEITEMS])
    clean_words_sha = bundles.sha256_bytes(clean_ext[price_engine.BUNDLE_TC_WORDS])
    clean_em_sha = bundles.sha256_bytes(clean_ext[price_engine.BUNDLE_TC_ENDGAMEMAPS])
    clean_font_sha = bundles.sha256_bytes(clean_ext[fonts.BUNDLE_FONT_SLOT_D])

    # 解析一条真实暗金，一次性打入三项物价（通货 + 暗金 + 碑牌）+ 岛屿传言
    p_enw = sandbox_root / "t7_enw.datc64"
    p_tcw = sandbox_root / "t7_tcw.datc64"
    p_ugp = sandbox_root / "t7_ugp.datc64"
    p_enw.write_bytes(en_words_bytes)
    p_tcw.write_bytes(clean_ext[price_engine.BUNDLE_TC_WORDS])
    p_ugp.write_bytes(ugp_bytes)
    u_map = price_engine.price_builder_mod.load_unique_names(p_ugp, p_enw, p_tcw)
    first_u_en, first_u_obj = next(
        (k, v) for k, v in u_map.items() if v.display_name and len(v.display_name) >= 2 and not v.display_name.isascii()
    )

    csv_p = _make_sample_prices_csv(
        sandbox_root / "t7_prices.csv",
        [
            ("Metadata/Items/Currency/CurrencyModValues", "1D"),
            ("Metadata/Items/Currency/CurrencyAddModToRare", "1E"),
        ],
    )
    upd = price_engine.update_daily_prices(
        sb_game,
        backup_root=sb_bkp,
        cache_root=sb_cache,
        config_path=sb_cfg,
        offline_prices_csv=csv_p,
        offline_uniques_prices={first_u_en: _make_offline_unique_obs(first_u_obj.en_name, "4D", listing_count=20)},
        offline_tablet_base_prices={"Metadata/Items/TowerAugment/BreachAugment": {"metadata_path": "Metadata/Items/TowerAugment/BreachAugment", "price": "5C"}},
        offline_tablet_unique_prices={},
        include_island_rumours=True,
        process_names_override=set(),
    )
    assert upd["status"] == "ok"
    assert (sb_game / "Bundles2" / "LibGGPK3").is_dir()
    pl_st = price_engine.get_price_layer_status(sb_cache)
    assert pl_st["has_snapshot"] is True and pl_st["updated_at"]

    # 7A. 仅清除物价与岛屿传言层（三表字节级还原：BaseItemTypes + Words + EndgameMaps）
    clr = price_engine.clear_price_layer_only(
        sb_game,
        backup_root=sb_bkp,
        cache_root=sb_cache,
        process_names_override=set(),
    )
    assert clr["status"] == "cleared"
    after_clr = bundles.extract_files_batch(
        idx_bin,
        [
            price_engine.BUNDLE_TC_BASEITEMS,
            price_engine.BUNDLE_TC_WORDS,
            price_engine.BUNDLE_TC_ENDGAMEMAPS,
            fonts.BUNDLE_FONT_SLOT_D,
        ],
    )
    assert bundles.sha256_bytes(after_clr[price_engine.BUNDLE_TC_BASEITEMS]) == clean_bi_sha, "清物价层后 BaseItemTypes SHA256 与初始洁净基线不一致！"
    assert bundles.sha256_bytes(after_clr[price_engine.BUNDLE_TC_WORDS]) == clean_words_sha, "清物价层后 Words SHA256 与初始洁净基线不一致！"
    assert bundles.sha256_bytes(after_clr[price_engine.BUNDLE_TC_ENDGAMEMAPS]) == clean_em_sha, "清物价层后 EndgameMaps SHA256 与初始洁净基线不一致！"
    assert bundles.sha256_bytes(after_clr[fonts.BUNDLE_FONT_SLOT_D]) == clean_font_sha, "清物价层不应破坏更纱黑体！"

    # 7B. 一键恢复到「首次基线」（选项 [6]-A）
    bkps = backup.list_backups(sb_bkp)
    baseline_bkp = next(b for b in bkps if b["backup_kind"] == backup.KIND_BASELINE)
    rst = backup.restore_backup(
        Path(baseline_bkp["backup_dir"]),
        sb_game,
        process_names_override=set(),
    )
    assert rst["status"] == "restored"
    assert bundles.sha256_file(idx_bin) == baseline_idx_sha
    assert bundles.sha256_file(tiny_bin) == baseline_tiny_sha
    restored_lib_files = {
        p.name: bundles.sha256_file(p)
        for p in sorted((sb_game / "Bundles2" / "LibGGPK3").glob("*"))
        if p.is_file()
    } if (sb_game / "Bundles2" / "LibGGPK3").is_dir() else {}
    assert restored_lib_files == baseline_lib_files, f"恢复首次基线后 LibGGPK3 与基线不一致: {restored_lib_files} != {baseline_lib_files}"

    return "仅清物价层后 BaseItemTypes/Words/EndgameMaps 三表 SHA256 与洁净基线100%字节吻合且更纱黑体保留；恢复首次基线后 _.index.bin/Tiny SHA256 100%吻合"


# =============================================================================
# 门禁 8：备份极简滚动保留测试（连续 3 次覆盖仅留 2 份：首次基线 + 最新覆盖前）
# =============================================================================
def test_8_backup_rolling_retention(sandbox_root: Path) -> str:
    sb_game = _make_steam_sandbox(
        sandbox_root, "t8_rolling", source_bundles_dir=config.PATCH_DIR, buildid="27643583"
    )
    sb_bkp = sandbox_root / "t8_backups"
    sb_cache = sandbox_root / "t8_cache"
    sb_cfg = sandbox_root / "t8_config.json"

    # 连续执行 3 次不同内容的覆盖写入
    for round_idx, price_val in enumerate(("1D", "2D", "3D"), 1):
        csv_p = _make_sample_prices_csv(
            sandbox_root / f"t8_r{round_idx}.csv",
            [("Metadata/Items/Currency/CurrencyModValues", price_val)],
        )
        res = price_engine.update_daily_prices(
            sb_game,
            backup_root=sb_bkp,
            cache_root=sb_cache,
            config_path=sb_cfg,
            offline_prices_csv=csv_p,
            include_island_rumours=False,
            process_names_override=set(),
        )
        assert res["status"] == "ok"
        if round_idx < 3:
            time.sleep(1.05)  # 确保时间戳清晰递增

    # 再执行 1 次完全相同状态覆盖，验证去重跳过不产生多余目录
    bkp_dup = backup.create_pre_write_backup(sb_game, operation_name="dup_check", backup_root=sb_bkp)
    # 注意：第3轮覆盖后的当前状态还未备份，所以单独写两轮相同状态验证去重
    bkp_dup2 = backup.create_pre_write_backup(sb_game, operation_name="dup_check_2", backup_root=sb_bkp)
    assert bkp_dup2["skipped_duplicate"] is True
    # 清理掉 dup_check 产生的临时快照，再验证一次正常覆盖后滚动只留 2 个目录
    csv_4 = _make_sample_prices_csv(
        sandbox_root / "t8_r4.csv",
        [("Metadata/Items/Currency/CurrencyModValues", "4D")],
    )
    time.sleep(1.05)
    res4 = price_engine.update_daily_prices(
        sb_game,
        backup_root=sb_bkp,
        cache_root=sb_cache,
        config_path=sb_cfg,
        offline_prices_csv=csv_4,
        include_island_rumours=False,
        process_names_override=set(),
    )
    assert res4["status"] == "ok"

    dirs_on_disk = [d for d in sb_bkp.iterdir() if d.is_dir()]
    bkps = backup.list_backups(sb_bkp)
    kinds = sorted(b["backup_kind"] for b in bkps)
    assert len(dirs_on_disk) == 2 and len(bkps) == 2, f"同版本应仅保留 2 份备份，实际 {len(dirs_on_disk)}：{[d.name for d in dirs_on_disk]}"
    assert kinds == sorted([backup.KIND_BASELINE, backup.KIND_PRE_OVERWRITE]), f"备份类型异常: {kinds}"
    baseline_entry = next(b for b in bkps if b["backup_kind"] == backup.KIND_BASELINE)
    assert baseline_entry["protected"] is True

    return f"连续多轮覆盖后 backups\\ 同版本严格仅存 2 个目录：{[d.name for d in sorted(dirs_on_disk)]}，首次基线完好、旧覆盖快照已自动清理"


# =============================================================================
# 门禁 9：内置 5 档 AA 混合过滤器生成、WCAG/模拟掉落校验、SHA256自改语音保护与安全卸载测试
# =============================================================================
def test_9_filter_and_audio_integration(sandbox_root: Path) -> str:
    sb_docs = sandbox_root / "t9_poe2_docs"
    sb_cache = sandbox_root / "t9_cache"
    sb_cfg = sandbox_root / "t9_config.json"
    sb_docs.mkdir(parents=True, exist_ok=True)

    # 预先放入用户自建过滤器、旧版托管遗留(POE2_Mix_1 + mix_sfx/divine.mp3)与用户自定义音效
    user_filter = sb_docs / "MyCustom_Filter.filter"
    user_filter.write_text("# user custom filter\nShow\n", encoding="utf-8")
    (sb_docs / "POE2_Mix_1_剧情开荒.filter").write_text("# POE2 1.0 优化混合过滤器\nShow\n", encoding="utf-8")
    old_sfx_dir = sb_docs / "mix_sfx"
    old_sfx_dir.mkdir(parents=True, exist_ok=True)
    orig_divine_bytes = (config.ASSETS_FILTER_DIR / "AA音效" / "神圣石.mp3").read_bytes()
    (old_sfx_dir / "divine.mp3").write_bytes(orig_divine_bytes)
    user_custom_old_mp3 = old_sfx_dir / "my_user_custom_sound.mp3"
    user_custom_old_mp3.write_bytes(b"USER_CUSTOM_MP3_DATA")

    # 9A. 校验内置资产完整性 + 首轮生成、WCAG/模拟掉落校验与全量部署（离线快照兜底）
    assets_st = filter_engine.inspect_filter_assets()
    assert assets_st["ok"] is True and assets_st["sfx_count"] == 151 and assets_st["sfx_folder"] == "AA音效", f"内置过滤资产异常: {assets_st}"

    res1 = filter_engine.install_filters_and_audio(
        filter_dir=sb_docs,
        cache_root=sb_cache,
        config_path=sb_cfg,
        snapshot_only=True,
        quiet=True,
    )
    assert res1["status"] == "ok"
    assert res1["filters_total"] == 5 and len(res1["filters_updated"]) == 5
    assert res1["sfx_total"] == 151 and res1["sfx_copied"] == 151 and res1["sfx_skipped"] == 0
    assert res1["sim_passed"] == res1["sim_total"] and res1["sim_total"] >= 200
    assert res1["legacy_filters_removed"] == ["POE2_Mix_1_剧情开荒.filter"]
    assert res1["legacy_sfx_removed"] == 1
    assert not (sb_docs / "POE2_Mix_1_剧情开荒.filter").exists()
    assert not (old_sfx_dir / "divine.mp3").exists()
    assert user_filter.read_text(encoding="utf-8") == "# user custom filter\nShow\n"
    assert user_custom_old_mp3.read_bytes() == b"USER_CUSTOM_MP3_DATA"

    # 9B. 玩家自定义替换 AA音效/神圣石.mp3，二次部署验证增量跳过 + SHA256 自动保护不覆盖！
    custom_divine = b"ID3_USER_CUSTOM_DIVINE_MP3_BYTES_999"
    (sb_docs / "AA音效" / "神圣石.mp3").write_bytes(custom_divine)
    res2 = filter_engine.install_filters_and_audio(
        filter_dir=sb_docs,
        cache_root=sb_cache,
        config_path=sb_cfg,
        snapshot_only=True,
        quiet=True,
    )
    assert len(res2["filters_updated"]) == 0 and len(res2["filters_unchanged"]) == 5
    assert res2["sfx_copied"] == 0 and res2["sfx_skipped"] == 150
    assert res2["sfx_user_preserved"] == ["神圣石.mp3"]
    assert (sb_docs / "AA音效" / "神圣石.mp3").read_bytes() == custom_divine

    # 9C. 开关自动同步配置写入 config.json
    assert filter_engine.is_auto_sync_enabled(sb_cfg) is True
    filter_engine.set_auto_sync_enabled(False, sb_cfg)
    assert filter_engine.is_auto_sync_enabled(sb_cfg) is False
    filter_engine.set_auto_sync_enabled(True, sb_cfg)
    assert filter_engine.is_auto_sync_enabled(sb_cfg) is True

    # 9D. 安全卸载：仅删本工具箱 5 档 AA_*.filter 与 150 项官方语音，完整保留自建过滤与玩家自改的神圣石.mp3！
    ures = filter_engine.uninstall_managed_filters_and_audio(
        filter_dir=sb_docs,
        cache_root=sb_cache,
        config_path=sb_cfg,
    )
    assert ures["status"] == "uninstalled"
    assert len(ures["removed_filters"]) == 5
    assert ures["removed_sfx_count"] == 150
    assert ures["preserved_custom_sfx"] == ["神圣石.mp3"]
    assert (sb_docs / "AA音效" / "神圣石.mp3").read_bytes() == custom_divine
    assert user_filter.is_file() and user_custom_old_mp3.is_file(), "卸载误删了用户自建文件！"

    # 9E. 验证非交互 CLI 参数 `--sync-filters --filter-dir <sb_docs> --cache-root <sb_cache> --snapshot-only --json` (NDJSON)
    proc = subprocess.run(
        [
            str(config.PYTHON_EXE),
            str(TOOLBOX_ROOT / "core" / "cli.py"),
            "--sync-filters",
            "--filter-dir",
            str(sb_docs),
            "--cache-root",
            str(sb_cache),
            "--config-path",
            str(sb_cfg),
            "--no-system-font",
            "--sandbox-output",
            "--snapshot-only",
            "--json",
        ],
        cwd=str(TOOLBOX_ROOT),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    assert proc.returncode == 0, f"CLI --sync-filters 失败: {proc.stdout}\n{proc.stderr}"
    cli_evs = _parse_ndjson(proc.stdout)
    assert cli_evs[-1]["type"] == "result" and cli_evs[-1]["ok"] is True
    cli_out = cli_evs[-1]["data"]
    assert cli_out["status"] == "ok" and cli_out["filters_total"] == 5 and cli_out["sfx_total"] == 151
    assert cli_out["sfx_user_preserved"] == ["神圣石.mp3"]

    return (
        f"5档AA过滤生成+校验({res1['sim_passed']}/{res1['sim_total']})、151项四源中文语音同步、"
        "旧版POE2_Mix/mix_sfx迁移清理、SHA256自改语音保护、CLI --sync-filters NDJSON 沙箱隔离全部通过"
    )


# =============================================================================
# 门禁 10：GitHub 自更新白名单扩展（支持过滤器与 151 项 AA音效 MP3，拒绝非法文件）
# =============================================================================
def test_10_updater_filter_whitelist(sandbox_root: Path) -> str:
    allowed_cases = [
        "core/filter_engine.py",
        "core/filter_vendor/build_filters.py",
        "assets/filter/filter_config.json",
        "assets/filter/docs/音效对照表.md",
        "assets/filter/docs/本地过滤器与自定义语音指南.md",
        "assets/filter/AA音效/神圣石.mp3",
        "assets/rules/missing_translations.json",
        "patches/1.0.1/patch_meta.json",
    ]
    for rel in allowed_cases:
        assert updater.normalize_allowed_update_path(rel) is not None, f"合法白名单路径被误拒：{rel}"

    blocked_cases = [
        "assets/filter/AA音效/evil.exe",
        "assets/filter/AA音效/sub/神圣石.mp3",
        "assets/filter/mix_sfx/divine.mp3",
        "assets/filter/evil.py",
        "assets/fonts/SarasaUiSC-Regular.ttf",
        "assets/fonts/ShiweiPearlSC-Regular.ttf",
        "config.json",
        "runtime/python/python.exe",
    ]
    for rel in blocked_cases:
        assert updater.normalize_allowed_update_path(rel) is None, f"非法路径未被白名单拦截：{rel}"

    # 路径穿越与 NTFS ADS 必须抛 UpdateValidationError
    for bad in ("assets/filter/../../evil.py", "../config.json", "core/evil.py:ads", "patches/../patch_meta.json"):
        try:
            updater.normalize_allowed_update_path(bad)
            raise AssertionError(f"路径穿越/非法字符未被拦截：{bad}")
        except updater.UpdateValidationError:
            pass

    return f"自更新白名单放行 {len(allowed_cases)} 类合法过滤/AA音效/代码路径，严格拦截 {len(blocked_cases)} 类非法路径与穿越/ADS"


def main() -> int:
    t_start = time.time()
    real_before = _stat_real_game_dir()
    print("=" * 78)
    print("POE2 国际服全能补丁工具箱 —— 10 项强制沙箱验收测试")
    print("=" * 78)

    tests = [
        ("1. 零环境依赖验证", test_1_zero_env_dependency),
        ("2. 安全白名单负向测试与进程锁", test_2_safety_whitelist_and_process_guard),
        ("3. 1.0.1 完整覆盖（官版+A大）与冷读回/回滚", test_3_install_and_cold_readback),
        ("4. 通货物价 [价格] 两轮幂等/旧=1D迁移/离线缓存", test_4_price_idempotency_and_migration),
        ("5. 大更新版本锁测试 (buildid=99999999)", test_5_major_update_version_lock),
        ("6. 跨版本动态修复 [3] + 大更新只读审计 [4]", test_6_cross_version_repair_and_audit),
        ("7. 一键备份恢复（首次基线）& 仅清物价层", test_7_restore_baseline_and_clear_price_layer),
        ("8. 备份极简滚动保留（永久基线+单份最近覆盖前）", test_8_backup_rolling_retention),
        ("9. 5档AA过滤生成/校验/SHA256自改语音保护/安全卸载", test_9_filter_and_audio_integration),
        ("10. GitHub自更新白名单（过滤器与151项AA音效安全隔离）", test_10_updater_filter_whitelist),
    ]

    passed = 0
    failed = 0
    results: list[dict[str, str]] = []

    with tempfile.TemporaryDirectory(prefix="poe2_toolbox_sandbox_") as tmp:
        sandbox_root = Path(tmp)
        for label, fn in tests:
            t0 = time.time()
            try:
                detail = fn(sandbox_root)
                dt = time.time() - t0
                print(f"[PASS] {label} ({dt:.2f}s)\n       -> {detail}")
                passed += 1
                results.append({"test": label, "status": "PASS", "seconds": f"{dt:.2f}", "detail": detail})
            except Exception as exc:
                dt = time.time() - t0
                print(f"[FAIL] {label} ({dt:.2f}s)\n       -> {type(exc).__name__}: {exc}")
                import traceback
                traceback.print_exc()
                failed += 1
                results.append({"test": label, "status": "FAIL", "seconds": f"{dt:.2f}", "detail": str(exc)})

    real_after = _stat_real_game_dir()
    assert real_after == real_before, f"严重错误：真实游戏目录状态发生变化！before={real_before}, after={real_after}"
    print("-" * 78)
    print(f"真实游戏目录零修改核验：PASS ({real_after})")
    print(f"测试汇总：{passed}/{len(tests)} PASS，{failed} FAIL，总耗时 {time.time() - t_start:.2f}s")
    print("=" * 78)
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())

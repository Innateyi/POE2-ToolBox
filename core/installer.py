"""
补丁安装与跨版本增强核心引擎：
- 主菜单 [2]（1.0.0c 精确匹配）：一键覆盖安装 1.0.0c 终极融合完全版（硬版本锁 + 事务备份 + 完整冷读回校验 + 失败自动回滚 + 可选实时物价）
- 主菜单 [2]（大更新自动分流） / [3]->[6]：跨版本动态修复增强（全量通过 PatchBundle3 增量叠加，绝不覆盖新版索引）
    1. 狮尾珍珠双字重内置注入 + 动态改写 uisettings XML
    2. 第 1~6 章永久奖励地图钉动态补齐（按英文 ID / 英文原名匹配，零硬编码行号）
    3. sanctumroomtypes 4 元组数组自动检测与修复
    4. 缺失 .csd 技能汉化块按 stat key 动态补齐（绝不覆盖已有中文）
    5. 常见漏译词条动态补译（仅当当前值仍等于英文原串时回填）
    6. 实时通货物价 + 岛屿传言（不兼容则安全跳过，保留步骤 5 补译）
    7. 自动附带运行大更新审计摘要
"""
from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Any, Callable, Iterable

from . import audit, backup, bundles, config, csd, datc64, fonts, price_engine, safety


class VersionLockError(RuntimeError):
    """检测到游戏版本不再匹配 1.0.0c 时抛出的硬版本锁异常。"""


def _copy_atomic(src: Path, dst: Path) -> None:
    config.atomic_copy_file(src, dst)


# =============================================================================
# 1.0.0c 终极融合完全版覆盖安装（硬版本锁 + 完整冷读回校验 + 自动回滚）
# =============================================================================
def install_1_0_0c_ultimate(
    game_dir: Path,
    *,
    font_variant: str = "sarasa",
    backup_root: Path = config.BACKUPS_DIR,
    cache_root: Path = config.CACHE_DIR,
    config_path: Path = config.CONFIG_PATH,
    apply_prices: bool = True,
    offline_prices_csv: Path | None = None,
    confirm_cache_callback: Callable[[dict[str, Any]], bool] | None = None,
    install_system_font: bool = True,
    process_names_override: Iterable[str] | None = None,
    version_info: config.GameVersionInfo | None = None,
    force_verify_failure_for_test: bool = False,
    proxy: str | None = None,
    no_proxy: bool = False,
) -> dict[str, Any]:
    """
    一键覆盖安装 1.0.0c(1.0.0.5.3) 终极融合安全版（支持狮尾珍珠完全体 sarasa / 原版字体 original），
    可选随后直接叠加最新三项物价与岛屿传言。
    无论游戏当前是 1.0.0c 官方原版还是已打 A 大 1.0.0c 补丁，均可直接备份并覆盖。
    非 1.0.0c 版本硬锁定拒绝覆盖（采用 fail-closed 原则）！
    """
    fv = (font_variant or "sarasa").strip().lower()
    if fv not in config.VALID_FONT_VARIANTS:
        raise ValueError(f"不支持的字体版本：{font_variant!r}（仅支持 sarasa / original）")

    game_dir = Path(game_dir).resolve()
    bundles2_dir = game_dir / "Bundles2"
    index_bin = bundles2_dir / "_.index.bin"
    tiny_bin = bundles2_dir / "Tiny.V0.1.bundle.bin"

    # 1. 核验工具箱内置 1.0.0c 底板完整性
    patch_dir = config.get_patch_1_0_0c_dir(fv)
    meta = config.load_patch_1_0_0c_meta(fv)
    src_index = patch_dir / "_.index.bin"
    src_tiny = patch_dir / "Tiny.V0.1.bundle.bin"
    for label, fp in (("_.index.bin", src_index), ("Tiny.V0.1.bundle.bin", src_tiny)):
        if not fp.is_file():
            raise FileNotFoundError(f"工具箱缺少 1.0.0c({fv}) 底板文件：{fp}")
        exp_sha = str(meta["files"][label]["sha256"]).lower()
        if bundles.sha256_file(fp).lower() != exp_sha:
            raise RuntimeError(f"工具箱内置 1.0.0c({fv}) 底板 SHA256 异常，已中止：{fp}")

    # 2 & 3. 强制版本锁判定（复用上游已检测的 version_info 避免二次冷解压；解析失败一律 fail-closed！）
    if version_info is not None:
        ver = version_info
    else:
        bi_sig = None
        bi_err: str | None = None
        try:
            extracted_bi = bundles.extract_files_batch(
                index_bin,
                [price_engine.BUNDLE_TC_BASEITEMS],
                allow_missing=True,
            )
            if price_engine.BUNDLE_TC_BASEITEMS in extracted_bi:
                bi_sig = price_engine.price_patch_mod.build_structure_signature(
                    extracted_bi[price_engine.BUNDLE_TC_BASEITEMS]
                )
            else:
                bi_err = f"未能提取 {price_engine.BUNDLE_TC_BASEITEMS}"
        except Exception as exc:
            bi_err = str(exc)

        acf = config.parse_steam_appmanifest(game_dir)
        # 无论是否 Steam 目录，提取失败或缺少结构指纹均强制 fail-closed，严禁跳过 BaseItemTypes 校验
        require_bi = (acf is None) or (bi_err is not None)
        ver = config.detect_game_version(
            game_dir,
            baseitems_sig=bi_sig,
            baseitems_check_error=bi_err,
            require_baseitems_sig=require_bi,
        )
    if not ver.is_1_0_0c_exact:
        reason_lines = "\n".join(f"  - {r}" for r in ver.lock_reasons)
        raise VersionLockError(
            "【硬版本锁已拦截】检测到当前游戏客户端已不再匹配 1.0.0c，严禁覆盖旧版 1.0.0c 整包！\n"
            f"不匹配项：\n{reason_lines}\n"
            "建议操作：\n"
            "  1. 在主菜单 [3] -> [7] 执行大更新差异与漏译审计检测；\n"
            "  2. 在主菜单 [2]（或 [3] -> [6]）执行跨版本动态修复增强（保留新版索引并安全叠加字体、修复与物价）。"
        )

    # 4. 写前门禁：进程退出 + 写权限 + 独占锁
    safety.assert_safe_to_write(
        game_dir,
        check_tiny_lock=True,
        process_names_override=process_names_override,
    )

    # 5. 写前创建版本化备份（首次基线永久保护 / 最近覆盖前）
    bkp_info = backup.create_pre_write_backup(
        game_dir,
        operation_name="install_1_0_0c_ultimate",
        backup_root=backup_root,
        version_info=ver,
    )

    # 6 & 7. 原子替换 Tiny.V0.1.bundle.bin + _.index.bin，清理残留 LibGGPK3，再做完整冷解压回读校验！
    try:
        _copy_atomic(src_tiny, tiny_bin)
        _copy_atomic(src_index, index_bin)
        lib_dir = bundles2_dir / "LibGGPK3"
        if lib_dir.is_dir():
            shutil.rmtree(lib_dir)

        # 冷读回校验 A：核对落盘文件完整 SHA256
        if bundles.sha256_file(index_bin) != meta["files"]["_.index.bin"]["sha256"]:
            raise RuntimeError("冷读回校验失败：写入后 _.index.bin SHA256 不一致")
        if bundles.sha256_file(tiny_bin) != meta["files"]["Tiny.V0.1.bundle.bin"]["sha256"]:
            raise RuntimeError("冷读回校验失败：写入后 Tiny.V0.1.bundle.bin SHA256 不一致")

        # 冷读回校验 B：重新 Oodle 解压 _.index.bin + Tiny.V0.1.bundle.bin，逐条目核对双字体/XML/地图钉/圣所/CSD 等 SHA256！
        verified_entries = bundles.cold_verify_tiny_entries(bundles2_dir, meta["verify_entries"])

        if force_verify_failure_for_test:
            raise RuntimeError("模拟 1.0.0c 覆盖冷读回失败（测试自动回滚）")

    except Exception as exc:
        bkp_dir = Path(bkp_info["backup_dir"])
        try:
            backup.restore_backup(
                bkp_dir,
                game_dir,
                process_names_override=process_names_override,
                allow_version_mismatch=True,
            )
        except Exception as rb_exc:
            raise RuntimeError(
                f"1.0.0c 终极融合版写入或冷读回校验失败（{exc}），且自动回滚失败（{rb_exc}）；请手动从 {bkp_dir} 恢复"
            ) from exc
        raise RuntimeError(f"1.0.0c 终极融合版写入或冷读回校验失败（已自动回滚到覆盖前备份）：{exc}") from exc

    # 8. 游戏底板校验通过后再执行用户级狮尾珍珠静默自检补装（仅 sarasa 版执行，避免游戏写入失败时提前污染系统字体）
    sys_font_info = None
    if install_system_font and fv == "sarasa":
        try:
            sys_font_info = fonts.install_system_sarasa_silent()
        except Exception as exc:
            sys_font_info = {"action": "failed", "error": str(exc)}

    # 9. 成功后再滚动清理同版本更早的旧覆盖快照（永久保留首次基线 + 最新一次覆盖前）
    pruned: list[str] = []
    if bkp_info["backup_kind"] == backup.KIND_PRE_OVERWRITE:
        pruned = backup.prune_old_overwrite_backups(
            backup_root=backup_root,
            buildid_key=bkp_info["buildid_key"],
            keep_dir=Path(bkp_info["backup_dir"]),
        )

    # 10. 缓存 1.0.0c 洁净 BaseItemTypes / EndgameMaps / Words 基线（方便后续仅清除物价层 100% 字节级无损还原）
    buildid_key = bkp_info["buildid_key"]
    try:
        clean_extracted = bundles.extract_files_batch(
            index_bin,
            [
                price_engine.BUNDLE_TC_BASEITEMS,
                price_engine.BUNDLE_TC_ENDGAMEMAPS,
                price_engine.BUNDLE_TC_WORDS,
            ],
            allow_missing=True,
        )
        price_engine.maybe_save_clean_price_baseline(
            buildid_key,
            clean_extracted.get(price_engine.BUNDLE_TC_BASEITEMS),
            clean_extracted.get(price_engine.BUNDLE_TC_ENDGAMEMAPS),
            clean_extracted.get(price_engine.BUNDLE_TC_WORDS),
            cache_root=cache_root,
        )
    except Exception:
        pass

    # 11. 可选叠加实时三项物价 + 岛屿传言（失败不回滚底板，清晰提示）
    price_result: dict[str, Any] | None = None
    if apply_prices:
        try:
            price_result = price_engine.update_daily_prices(
                game_dir,
                backup_root=backup_root,
                cache_root=cache_root,
                config_path=config_path,
                offline_prices_csv=offline_prices_csv,
                confirm_cache_callback=confirm_cache_callback,
                include_island_rumours=True,
                skip_backup=True,  # 本次 [2] 操作开头已经完整备份过覆盖前状态，避免覆盖掉刚生成的覆盖前快照
                process_names_override=process_names_override,
                proxy=proxy,
                no_proxy=no_proxy,
            )
        except Exception as exc:
            price_result = {
                "status": "skipped_error",
                "error": f"1.0.0c 终极融合底板已安装并校验通过，但物价层更新失败（稍后直接回车运行 [1] 即可）：{exc}",
            }

    return {
        "status": "ok",
        "font_variant": fv,
        "patch_id": meta.get("patch_id"),
        "version": ver.to_dict(),
        "verified_entries": verified_entries,
        "backup": bkp_info,
        "pruned_backups": pruned,
        "system_font": sys_font_info,
        "price_result": price_result,
    }


# =============================================================================
# 跨版本动态修复增强（大更新自动分流 / 维护菜单 [3] -> [6]）
# =============================================================================
def apply_cross_version_enhancements(
    game_dir: Path,
    *,
    font_variant: str = "sarasa",
    backup_root: Path = config.BACKUPS_DIR,
    cache_root: Path = config.CACHE_DIR,
    reports_dir: Path = config.REPORTS_DIR,
    config_path: Path = config.CONFIG_PATH,
    apply_prices: bool = True,
    offline_prices_csv: Path | None = None,
    confirm_cache_callback: Callable[[dict[str, Any]], bool] | None = None,
    install_system_font: bool = True,
    allow_font_download: bool = False,
    process_names_override: Iterable[str] | None = None,
    proxy: str | None = None,
    no_proxy: bool = False,
) -> dict[str, Any]:
    """
    跨版本动态修复增强（绝不覆盖新版索引，全量基于当前 Bundles2 实时提取 + PatchBundle3 增量叠加）：
      1. 狮尾珍珠双字重内置注入 + 动态改写 uisettings XML
      2. 第 1~6 章永久奖励地图钉动态补齐（按英文 ID/原名匹配）
      3. sanctumroomtypes 单元素逗号折叠 Bug 检测与 4 元组数组修复
      4. 缺失 .csd 技能汉化块动态补齐（绝不覆盖新版已有中文）
      5. 常见漏译词条动态补译（仅当当前值等于英文原串时回填）
      6. 实时通货物价 + 岛屿传言（不兼容时安全跳过，且在步骤 5 补译结果之上叠加）
      7. 自动附带执行一次只读大更新审计摘要
    """
    game_dir = Path(game_dir).resolve()
    safety.assert_safe_to_write(game_dir, process_names_override=process_names_override)

    index_bin = game_dir / "Bundles2" / "_.index.bin"
    ver = config.detect_game_version(game_dir)
    buildid_key = ver.buildid_key

    mappins_rules = json.loads((config.ASSETS_RULES_DIR / "mappins_rewards.json").read_text(encoding="utf-8"))
    csd_rules = json.loads((config.ASSETS_RULES_DIR / "csd_missing_blocks.json").read_text(encoding="utf-8"))
    missing_trans = json.loads((config.ASSETS_RULES_DIR / "missing_translations.json").read_text(encoding="utf-8"))

    # 一次性批量提取所有需要的当前版本文件（索引只加载一次！）
    req_paths: list[str] = [
        fonts.BUNDLE_UI_TC,
        fonts.BUNDLE_UI_CONSOLE,
        "data/balance/traditional chinese/mappins.datc64",
        "data/balance/mappins.datc64",
        "data/balance/traditional chinese/sanctumroomtypes.datc64",
        "data/balance/sanctumroomtypes.datc64",
    ]
    for tname in missing_trans.get("tables", {}):
        req_paths.append(f"data/balance/traditional chinese/{tname}")
        req_paths.append(f"data/balance/{tname}")
    for cpath in csd_rules.get("files", {}):
        req_paths.append(cpath)

    extracted = bundles.extract_files_batch(index_bin, req_paths, allow_missing=True)

    patch_entries: dict[str, bytes] = {}
    step_report: dict[str, Any] = {
        "fonts": None,
        "mappins": None,
        "sanctum": None,
        "csd": {"files_patched": 0, "blocks_filled_rules": 0, "blocks_filled_sc": 0, "skipped_files": []},
        "missing_translations": {"tables_patched": 0, "total_translated": 0, "details": {}},
        "prices": None,
    }

    # --- 1. 狮尾珍珠双字重 + 动态 XML 改写（仅 font_variant=sarasa 时注入）---
    if (font_variant or "sarasa").strip().lower() == "original":
        step_report["fonts"] = {"status": "skipped_original_font"}
    else:
        try:
            reg_p, sb_p = fonts.ensure_assets_fonts(allow_download=allow_font_download)
            xml_res: dict[str, str] = {}
            xml_patched_any = False
            for xml_p in (fonts.BUNDLE_UI_TC, fonts.BUNDLE_UI_CONSOLE):
                if xml_p in extracted:
                    try:
                        patch_entries[xml_p] = fonts.patch_uisettings_xml_for_sarasa(extracted[xml_p], xml_p)
                        xml_res[xml_p] = "patched"
                        xml_patched_any = True
                    except Exception as xml_exc:
                        xml_res[xml_p] = f"skipped_incompatible: {xml_exc}"
                else:
                    xml_res[xml_p] = "missing_skipped"
            if xml_patched_any:
                patch_entries[fonts.BUNDLE_FONT_SLOT_D] = reg_p.read_bytes()
                patch_entries[fonts.BUNDLE_FONT_SLOT_E] = sb_p.read_bytes()
                step_report["fonts"] = {"status": "ready", "xml": xml_res, "system_font": None}
            else:
                step_report["fonts"] = {"status": "skipped_no_xml", "xml": xml_res, "system_font": None}
        except Exception as exc:
            step_report["fonts"] = {"status": "skipped_error", "error": str(exc)}

    # --- 2. 第 1~6 章永久奖励地图钉动态补齐 ---
    mp_tc = extracted.get("data/balance/traditional chinese/mappins.datc64")
    mp_en = extracted.get("data/balance/mappins.datc64")
    if mp_tc is not None:
        try:
            new_mp, mp_rep = datc64.apply_mappins_rewards(mp_tc, mp_en, mappins_rules)
            if new_mp != mp_tc:
                patch_entries["data/balance/traditional chinese/mappins.datc64"] = new_mp
            step_report["mappins"] = mp_rep
        except Exception as exc:
            step_report["mappins"] = {"status": "skipped_incompatible", "reason": str(exc)}
    else:
        step_report["mappins"] = {"status": "skipped_missing"}

    # --- 3. sanctumroomtypes 4 元组数组修复 ---
    sr_tc = extracted.get("data/balance/traditional chinese/sanctumroomtypes.datc64")
    sr_en = extracted.get("data/balance/sanctumroomtypes.datc64")
    if sr_tc is not None:
        try:
            new_sr, sr_rep = datc64.fix_sanctum_room_types(sr_tc, sr_en)
            if new_sr != sr_tc:
                patch_entries["data/balance/traditional chinese/sanctumroomtypes.datc64"] = new_sr
            step_report["sanctum"] = sr_rep
        except Exception as exc:
            step_report["sanctum"] = {"status": "skipped_incompatible", "reason": str(exc)}
    else:
        step_report["sanctum"] = {"status": "skipped_missing"}

    # --- 4. 缺失 .csd 技能汉化块动态补齐 ---
    copy_sc = bool(csd_rules.get("fallback_copy_embedded_sc_to_tc", True))
    for cpath, block_map in csd_rules.get("files", {}).items():
        raw_c = extracted.get(cpath)
        if raw_c is None:
            step_report["csd"]["skipped_files"].append(cpath)
            continue
        try:
            new_c, crep = csd.patch_csd_missing_blocks(
                raw_c,
                block_map,
                copy_embedded_sc_to_tc=copy_sc,
            )
            if new_c != raw_c:
                patch_entries[cpath] = new_c
                step_report["csd"]["files_patched"] += 1
                step_report["csd"]["blocks_filled_rules"] += crep["filled_from_rules"]
                step_report["csd"]["blocks_filled_sc"] += crep["filled_from_sc"]
        except Exception:
            step_report["csd"]["skipped_files"].append(cpath)

    # --- 5. 常见漏译词条动态补译（仅当当前值 == 英文原串）---
    for tname, trule in missing_trans.get("tables", {}).items():
        tc_key = f"data/balance/traditional chinese/{tname}"
        # 若 mappins 已被步骤 2 编辑，在编辑后字节上叠加（本词典默认不含 mappins，但做安全防御）
        tc_b = patch_entries.get(tc_key) or extracted.get(tc_key)
        en_b = extracted.get(f"data/balance/{tname}")
        if tc_b is None:
            step_report["missing_translations"]["details"][tname] = {"status": "skipped_missing"}
            continue
        try:
            new_b, trep = datc64.apply_missing_translations(tname, tc_b, en_b, trule)
            step_report["missing_translations"]["details"][tname] = trep
            if new_b != tc_b:
                patch_entries[tc_key] = new_b
                step_report["missing_translations"]["tables_patched"] += 1
                step_report["missing_translations"]["total_translated"] += int(trep.get("translated", 0))
        except Exception as exc:
            step_report["missing_translations"]["details"][tname] = {
                "status": "skipped_incompatible",
                "reason": str(exc),
            }

    # --- 6. 实时三项物价 + 岛屿传言（叠加到同一事务中；若离线失败不阻塞前面增强） ---
    clean_bi_to_cache: bytes | None = None
    clean_em_to_cache: bytes | None = None
    clean_words_to_cache: bytes | None = None
    if apply_prices:
        try:
            # 同时透传步骤 5 修改后的 BaseItemTypes 与 EndgameMaps，防止步骤 6 覆写丢失补译！
            tc_bi_base = patch_entries.get(price_engine.BUNDLE_TC_BASEITEMS)
            tc_em_base = patch_entries.get(price_engine.BUNDLE_TC_ENDGAMEMAPS)
            tc_w_base = patch_entries.get(price_engine.BUNDLE_TC_WORDS)
            price_entries, price_meta = price_engine.build_price_and_rumour_entries(
                index_bin,
                buildid_key=buildid_key,
                tc_baseitems_override=tc_bi_base,
                tc_endgamemaps_override=tc_em_base,
                tc_words_override=tc_w_base,
                offline_prices_csv=offline_prices_csv,
                confirm_cache_callback=confirm_cache_callback,
                cache_root=cache_root,
                config_path=config_path,
                include_island_rumours=True,
                save_clean_baseline=False,  # 延迟到事务提交成功后落盘
                proxy=proxy,
                no_proxy=no_proxy,
            )
            clean_bi_to_cache = price_meta.pop("_clean_tc_bi", None)
            clean_em_to_cache = price_meta.pop("_clean_tc_em", None)
            clean_words_to_cache = price_meta.pop("_clean_tc_words", None)
            step_report["prices"] = price_meta
            if price_meta.get("status") == "ready":
                for pkey in (
                    price_engine.BUNDLE_TC_BASEITEMS,
                    price_engine.BUNDLE_TC_ENDGAMEMAPS,
                    price_engine.BUNDLE_TC_WORDS,
                ):
                    if pkey in price_entries:
                        patch_entries[pkey] = price_entries[pkey]
        except Exception as exc:
            step_report["prices"] = {"status": "skipped_error", "reason": str(exc)}
    else:
        step_report["prices"] = {"status": "disabled"}

    # --- 统一事务写入（硬白名单 -> 备份 -> PatchBundle3 -> 冷读回 SHA256 校验 -> 失败自动回滚） ---
    tx_result = bundles.apply_patch_entries_transactional(
        game_dir,
        patch_entries,
        operation_name="cross_version_enhancements",
        backup_root=backup_root,
        process_names_override=process_names_override,
    )

    # 事务成功后再安装用户级系统字体，避免游戏包写入失败时留下孤立系统字体变更
    if (
        install_system_font
        and (font_variant or "sarasa").strip().lower() != "original"
        and isinstance(step_report.get("fonts"), dict)
        and step_report["fonts"].get("status") == "ready"
    ):
        try:
            step_report["fonts"]["system_font"] = fonts.install_system_sarasa_silent(
                assets_fonts_dir=config.ASSETS_FONTS_DIR,
            )
        except Exception as sf_exc:
            step_report["fonts"]["system_font"] = {"status": "failed", "error": str(sf_exc)}

    # 事务成功后再保存洁净无物价基线，避免失败事务污染缓存
    if clean_bi_to_cache is not None or clean_em_to_cache is not None or clean_words_to_cache is not None:
        try:
            price_engine.maybe_save_clean_price_baseline(
                buildid_key,
                clean_bi_to_cache,
                clean_em_to_cache,
                clean_words_to_cache,
                cache_root=cache_root,
            )
        except Exception:
            pass

    # --- 7. 自动附带运行一次大更新只读审计摘要 ---
    audit_report = audit.run_audit(game_dir, reports_dir=reports_dir, save_files=True)

    return {
        "status": "ok",
        "version": ver.to_dict(),
        "steps": step_report,
        "transaction": tx_result,
        "audit": audit_report,
    }

"""
大更新差异与漏译审计检测引擎（严格只读，绝不修改任何游戏文件）。
输出清晰的中文结论，并保存 reports\\audit_YYYY-MM-DD_HHMMSS.txt 与 .json。
"""
from __future__ import annotations

from datetime import datetime
import json
import re
import struct
from pathlib import Path
from typing import Any

from . import bundles, config, csd, datc64, fonts, price_engine

_ENGLISH_WORD_RE = re.compile(r"[A-Za-z]{3,}")
_MARKUP_TAG_RE = re.compile(r"<[^>]+>")
_ROMAN_NUMERAL_RE = re.compile(r"^[IVXLCDM]+$")
# 线性 O(n) 内部占位符剥离（杜绝嵌套量词导致的指数级 ReDoS）
_INTERNAL_STRIP_RE = re.compile(
    r"(?:Metadata/\S*|Art/\S*|Audio/\S*|Shaders/\S*|Data/\S*|<<[^>]+>>|\{\d+\}|\[(?:DNT|UNUSED)[^\]]*\]|\b(?:DNT_|UNUSED|TODO|placeholder)\w*)",
    flags=re.IGNORECASE,
)


def _is_likely_untranslated_english(text: str) -> bool:
    """判断一条文本是否为真实未汉化的英文展示文案（O(n) 线性耗时，排除标签/罗马数字/内部路径/DNT）。"""
    s = (text or "").strip()
    if not s or len(s) < 3 or len(s) > 4000:
        return False
    if config.has_cjk(s):
        return False
    if s.startswith(("Metadata/", "Art/", "Audio/", "Shaders/", "Data/", "WIP ")):
        return False
    upper = s.upper()
    if upper == "DNT" or upper.startswith(("DNT ", "DNT-", "DNT:")) or re.search(r"\[(?:DNT\b|UNUSED\b)", s, flags=re.IGNORECASE):
        return False
    # 排除像 FooBar_Baz_123 这种纯内部代码标识符（无空格且含下划线）
    if " " not in s and "_" in s:
        return False
    # 先线性剥离 POE 富文本标签（如 <white>{100%}）与内部占位符
    cleaned = _INTERNAL_STRIP_RE.sub(" ", _MARKUP_TAG_RE.sub(" ", s)).strip()
    if not cleaned:
        return False
    words = _ENGLISH_WORD_RE.findall(cleaned)
    # 排除纯罗马数字（如 III / VII / VIII）
    real_words = [w for w in words if not _ROMAN_NUMERAL_RE.fullmatch(w)]
    return bool(real_words)


def _scan_table_untranslated(
    tname: str,
    tc_bytes: bytes,
    en_bytes: bytes | None,
    schema_meta: dict[str, Any],
) -> dict[str, Any]:
    base_rc = schema_meta.get("row_count")
    base_rl = schema_meta.get("row_size")
    try:
        rc, rl, sep = datc64.parse_datc64(tc_bytes)
    except Exception as exc:
        return {
            "table": tname,
            "parse_error": str(exc),
            "row_count": None,
            "row_size": None,
            "baseline_row_count": base_rc,
            "baseline_row_size": base_rl,
            "row_count_delta": None,
            "row_size_changed": True,
            "schema_changed": True,
            "untranslated_scan_skipped": True,
            "untranslated_count": None,
            "untranslated_samples": [],
        }

    id_col = schema_meta.get("id_col")
    text_cols = list(schema_meta.get("text_cols") or [])

    en_match = False
    sep_e = 0
    if en_bytes is not None:
        try:
            rc_e, rl_e, sep_e = datc64.parse_datc64(en_bytes)
            en_match = (rc_e == rc and rl_e == rl)
        except Exception:
            en_match = False

    # 校验列偏移仍在当前行宽内且不是空数组游标
    valid_text_cols = [
        c for c in text_cols
        if 0 <= c <= rl - 8 and not datc64.looks_like_empty_array_cursor(tc_bytes, rc, rl, sep, c)
    ]

    row_size_changed = (base_rl is not None and rl != base_rl)
    untranslated_items: list[dict[str, Any]] = []
    untranslated_count: int | None = 0
    untranslated_scan_skipped = False
    if row_size_changed or not valid_text_cols:
        untranslated_scan_skipped = True
        untranslated_count = None
    else:
        for r in range(rc):
            rid = ""
            if id_col is not None and 0 <= id_col <= rl - 8:
                src = en_bytes if en_match else tc_bytes
                s_sep = sep_e if en_match else sep
                rid = datc64.read_u16_str(src, s_sep, struct.unpack_from("<Q", src, 4 + r * rl + id_col)[0]) or ""
            for c in valid_text_cols:
                val = datc64.read_u16_str(tc_bytes, sep, struct.unpack_from("<Q", tc_bytes, 4 + r * rl + c)[0]) or ""
                if not _is_likely_untranslated_english(val):
                    continue
                if en_match:
                    en_val = datc64.read_u16_str(en_bytes, sep_e, struct.unpack_from("<Q", en_bytes, 4 + r * rl + c)[0]) or ""
                    if val != en_val:
                        continue
                untranslated_count += 1
                if len(untranslated_items) < 25:
                    untranslated_items.append({
                        "row": r,
                        "col": c,
                        "id": rid,
                        "text": val[:120],
                    })

    return {
        "table": tname,
        "row_count": rc,
        "row_size": rl,
        "baseline_row_count": base_rc,
        "baseline_row_size": base_rl,
        "row_count_delta": (rc - base_rc) if base_rc is not None else None,
        "row_size_changed": row_size_changed,
        "schema_changed": (base_rc is not None and rc != base_rc) or row_size_changed,
        "untranslated_scan_skipped": untranslated_scan_skipped,
        "untranslated_count": untranslated_count,
        "untranslated_samples": untranslated_items,
    }


def run_audit(
    game_dir: Path,
    *,
    reports_dir: Path = config.REPORTS_DIR,
    save_files: bool = True,
) -> dict[str, Any]:
    """
    执行大更新差异与漏译只读审计（绝不向游戏目录写入任何字节），并生成 .txt 与 .json 报告。
    """
    game_dir = Path(game_dir).resolve()
    index_bin = game_dir / "Bundles2" / "_.index.bin"
    if not index_bin.is_file():
        raise FileNotFoundError(f"找不到 Bundles2\\_.index.bin：{index_bin}")

    baseline = json.loads((config.ASSETS_RULES_DIR / "baseline_1_0_0c_schema.json").read_text(encoding="utf-8"))
    csd_rules = json.loads((config.ASSETS_RULES_DIR / "csd_missing_blocks.json").read_text(encoding="utf-8"))
    core_tables: dict[str, dict[str, Any]] = baseline["tables"]

    # 批量只读提取所需全部文件（索引只加载一次！）
    req_paths: list[str] = [
        fonts.BUNDLE_UI_TC,
        fonts.BUNDLE_UI_CONSOLE,
    ]
    for tname in core_tables:
        req_paths.append(f"data/balance/traditional chinese/{tname}")
        req_paths.append(f"data/balance/{tname}")
    tracked_csds = sorted(csd_rules.get("files", {}).keys())
    req_paths.extend(tracked_csds)

    extracted = bundles.extract_files_batch(index_bin, req_paths, allow_missing=True)

    # 1. 版本与 BaseItemTypes 结构指纹（容错解析，避免新版结构变动导致整份审计崩溃）
    tc_bi = extracted.get(price_engine.BUNDLE_TC_BASEITEMS)
    bi_price_state: dict[str, Any] | None = None
    bi_err: str | None = None
    if tc_bi:
        try:
            bi_price_state = price_engine.inspect_baseitems_price_state(tc_bi)
        except Exception as exc:
            bi_err = str(exc)
            bi_price_state = {"patched": False, "parse_error": bi_err}
    bi_sig = bi_price_state.get("signature") if bi_price_state else None
    ver = config.detect_game_version(game_dir, baseitems_sig=bi_sig, baseitems_check_error=bi_err)

    # 2. 核心表结构变化 & 7 张重点表英文漏译扫描
    focus_untranslated_tables = {
        "activeskills.datc64",
        "worldareas.datc64",
        "baseitemtypes.datc64",
        "keywordpopups.datc64",
        "passiveskills.datc64",
        "mappins.datc64",
        "affinities.datc64",
    }
    table_reports: dict[str, Any] = {}
    schema_changed_tables: list[str] = []
    total_focus_untranslated = 0

    for tname, meta in core_tables.items():
        tc_b = extracted.get(f"data/balance/traditional chinese/{tname}")
        en_b = extracted.get(f"data/balance/{tname}")
        if tc_b is None:
            table_reports[tname] = {"table": tname, "missing_in_bundles": True}
            continue
        rep = _scan_table_untranslated(tname, tc_b, en_b, meta)
        table_reports[tname] = rep
        if rep.get("schema_changed"):
            schema_changed_tables.append(tname)
        if tname in focus_untranslated_tables and isinstance(rep.get("untranslated_count"), int):
            total_focus_untranslated += int(rep["untranslated_count"])

    # 3. 缺失 Traditional Chinese 块的 .csd 统计
    csd_reports: list[dict[str, Any]] = []
    total_csd_missing_tc = 0
    total_csd_missing_but_has_sc = 0
    for cpath in tracked_csds:
        raw_csd = extracted.get(cpath)
        if raw_csd is None:
            continue
        try:
            crep = csd.audit_csd_missing_tc(raw_csd)
            total_csd_missing_tc += crep["missing_tc_count"]
            total_csd_missing_but_has_sc += crep["missing_tc_has_sc_count"]
            if crep["missing_tc_count"] > 0:
                csd_reports.append({"path": cpath, **crep})
        except Exception as exc:
            csd_reports.append({"path": cpath, "parse_error": str(exc), "missing_tc_count": 0, "missing_tc_has_sc_count": 0})

    # 4. sanctumroomtypes 4 元组数组完整性
    tc_sanctum = extracted.get("data/balance/traditional chinese/sanctumroomtypes.datc64")
    en_sanctum = extracted.get("data/balance/sanctumroomtypes.datc64")
    if tc_sanctum is not None:
        try:
            sanctum_status = datc64.inspect_sanctum_room_types(tc_sanctum, en_sanctum)
        except Exception as exc:
            sanctum_status = {"compatible": False, "needs_fix": False, "parse_error": str(exc)}
    else:
        sanctum_status = {"compatible": False, "needs_fix": False, "missing": True}

    # 5. 地图钉永久奖励标签覆盖度（动态定位名称列，避免行宽变动错读偏移）
    tc_mappins = extracted.get("data/balance/traditional chinese/mappins.datc64")
    mappins_tagged_count = 0
    if tc_mappins is not None:
        try:
            rc_m, rl_m, sep_m = datc64.parse_datc64(tc_mappins)
            mappins_meta = core_tables.get("mappins.datc64") or {}
            preferred_m_col = int((mappins_meta.get("text_cols") or [40])[0])
            scan_col: int | None = None
            if (
                mappins_meta.get("row_size") == rl_m
                and 0 <= preferred_m_col <= rl_m - 8
                and not datc64.looks_like_empty_array_cursor(tc_mappins, rc_m, rl_m, sep_m, preferred_m_col)
            ):
                scan_col = preferred_m_col
            else:
                # 若行宽变动，在安全字符串列中定位含 "[<" 标签最多的列
                best_hits = 0
                for c in range(0, rl_m - 7):
                    if datc64.looks_like_empty_array_cursor(tc_mappins, rc_m, rl_m, sep_m, c):
                        continue
                    hits = 0
                    for r in range(rc_m):
                        nm = datc64.read_u16_str(tc_mappins, sep_m, struct.unpack_from("<Q", tc_mappins, 4 + r * rl_m + c)[0]) or ""
                        if "[<" in nm:
                            hits += 1
                    if hits > best_hits:
                        best_hits = hits
                        scan_col = c
            if scan_col is not None:
                for r in range(rc_m):
                    nm = datc64.read_u16_str(tc_mappins, sep_m, struct.unpack_from("<Q", tc_mappins, 4 + r * rl_m + scan_col)[0]) or ""
                    if "[<" in nm:
                        mappins_tagged_count += 1
        except Exception:
            mappins_tagged_count = 0

    # 6. 字体与物价 / 岛屿传言状态
    ui_tc_raw = extracted.get(fonts.BUNDLE_UI_TC)
    ui_con_raw = extracted.get(fonts.BUNDLE_UI_CONSOLE)
    try:
        ui_tc_state = fonts.inspect_uisettings_font_state(ui_tc_raw) if ui_tc_raw else {"missing": True}
    except Exception as exc:
        ui_tc_state = {"is_sarasa_active": False, "parse_error": str(exc)}
    try:
        ui_con_state = fonts.inspect_uisettings_font_state(ui_con_raw, is_console=True) if ui_con_raw else {"missing": True}
    except Exception as exc:
        ui_con_state = {"is_sarasa_active": False, "parse_error": str(exc)}
    font_state = {
        "uisettings_tc": ui_tc_state,
        "uisettings_console": ui_con_state,
        # v3.2.2：附带内置混合字体哈希比对，旧版纯 Sarasa 不再被误判为已安装
        "system_sarasa": fonts.check_system_sarasa_status(assets_fonts_dir=config.ASSETS_FONTS_DIR),
    }
    tc_em = extracted.get(price_engine.BUNDLE_TC_ENDGAMEMAPS)
    if tc_em is not None:
        try:
            rumour_state = price_engine.inspect_endgamemaps_rumour_state(tc_em)
        except Exception as exc:
            rumour_state = {"compatible": False, "patched": False, "parse_error": str(exc)}
    else:
        rumour_state = {"compatible": False, "patched": False, "missing": True}

    # 7. 给出明确结论：是否需要重新做新版融合 / 补译优化
    missing_tables = [t for t, rep in table_reports.items() if isinstance(rep, dict) and rep.get("status") == "missing_in_bundles"]
    reasons: list[str] = []
    if missing_tables:
        reasons.append(f"有 {len(missing_tables)} 张核心表未能从 Bundles2 提取（{', '.join(missing_tables[:6])}）")
    if not ver.is_1_0_0c_exact:
        reasons.append("客户端版本已非 1.0.0c（严禁覆盖旧版 1.0.0c 整包）")
    if schema_changed_tables:
        reasons.append(f"有 {len(schema_changed_tables)} 张核心表结构（行数/行宽）发生变化：{', '.join(schema_changed_tables[:6])}")
    if total_focus_untranslated > 30:
        reasons.append(f"7 张核心展示表检出 {total_focus_untranslated} 条疑似纯英文未汉化词条")
    if total_csd_missing_tc > 0:
        reasons.append(f"跟踪 .csd 中仍有 {total_csd_missing_tc} 个技能描述块缺失 Traditional Chinese（其中 {total_csd_missing_but_has_sc} 个自带官方简体可直补）")
    if sanctum_status.get("needs_fix"):
        reasons.append(f"sanctumroomtypes 存在 {sanctum_status['collapsed_one_tuple_rows']} 行单元素逗号折叠 Bug")
    if not font_state["uisettings_tc"].get("is_sarasa_active"):
        reasons.append("游戏 UI 配置（TC XML）尚未启用狮尾珍珠完全体（Shiwei Pearl SC）")
    if not font_state["uisettings_console"].get("missing") and not font_state["uisettings_console"].get("is_sarasa_active"):
        reasons.append("游戏手柄/控制台 UI 配置（Console XML）尚未启用狮尾珍珠完全体")

    needs_new_fusion = (not ver.is_1_0_0c_exact) and (
        bool(schema_changed_tables) or total_focus_untranslated > 30 or total_csd_missing_tc > 10
    )
    if needs_new_fusion:
        recommendation = (
            "【建议重新做新版融合/补译优化】检测到游戏已更新且存在表结构变化或较多未汉化词条。"
            "现阶段可直接运行主菜单 [2] 一键安装/修复（将自动切换为跨版本动态增量修复，安全注入狮尾珍珠完全体、补齐兼容修复与实时物价），"
            "待新版 A 大汉化发布后再结合本审计清单制作新版终极融合包。"
        )
    elif not ver.is_1_0_0c_exact:
        recommendation = (
            "【无需整包重做，直接用 [2] + [1] 即可】虽然游戏版本号已更新，但核心表结构与汉化完整度良好，"
            "主菜单 [2] 会自动以跨版本增量模式修复增强，日常回车运行 [1] 同步物价与过滤器即可。"
        )
    elif reasons:
        recommendation = (
            "【当前为 1.0.0c，建议补齐优化】检出部分缺失项（见下方清单）。"
            "可直接运行主菜单 [2] 一键覆盖 1.0.0c 终极融合完全版（或在 [3] -> [6] 中执行增量修复）。"
        )
    else:
        recommendation = (
            "【状态完美，无需重新制作融合补丁】1.0.0c 核心表完整、圣所 4 元组正常、狮尾珍珠完全体已生效，"
            "日常只需直接回车运行 [1] 同步实时物价、岛屿传言与过滤器即可。"
        )

    now_iso = datetime.now().isoformat(timespec="seconds")
    report_data: dict[str, Any] = {
        "generated_at": now_iso,
        "read_only": True,
        "version": ver.to_dict(),
        "schema_changed_tables": schema_changed_tables,
        "focus_untranslated_total": total_focus_untranslated,
        "tables": table_reports,
        "csd_audit": {
            "tracked_files": len(tracked_csds),
            "files_with_missing_tc": len(csd_reports),
            "total_missing_tc_blocks": total_csd_missing_tc,
            "total_missing_tc_with_embedded_sc": total_csd_missing_but_has_sc,
            "details": csd_reports,
        },
        "sanctum_room_types": sanctum_status,
        "mappins_tagged_rows": mappins_tagged_count,
        "fonts": font_state,
        "price_layer": bi_price_state,
        "island_rumours": rumour_state,
        "needs_new_fusion_optimization": needs_new_fusion,
        "findings": reasons,
        "recommendation": recommendation,
    }

    txt_content = format_audit_report_text(report_data)
    report_files: dict[str, str] = {}
    if save_files:
        reports_dir = Path(reports_dir)
        reports_dir.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now().strftime("%Y-%m-%d_%H%M%S")
        txt_path = reports_dir / f"audit_{stamp}.txt"
        json_path = reports_dir / f"audit_{stamp}.json"
        seq = 1
        while txt_path.exists() or json_path.exists():
            txt_path = reports_dir / f"audit_{stamp}_{seq:02d}.txt"
            json_path = reports_dir / f"audit_{stamp}_{seq:02d}.json"
            seq += 1
        config.atomic_write_text(txt_path, txt_content, encoding="utf-8", newline="\n")
        config.atomic_write_json(json_path, report_data)
        report_files = {"txt": str(txt_path), "json": str(json_path)}

    report_data["report_files"] = report_files
    report_data["summary_text"] = txt_content
    return report_data


def format_audit_report_text(rep: dict[str, Any]) -> str:
    ver = rep["version"]
    lines: list[str] = [
        "=" * 74,
        "POE2 国际服大更新差异与漏译审计报告（只读检测，未修改任何游戏文件）",
        "=" * 74,
        f"审计时间      ：{rep['generated_at']}",
        f"游戏目录      ：{ver['game_dir']}",
        f"客户端平台    ：{ver['client_platform']}",
        f"Steam BuildID ：{ver['buildid'] or '(未检测到 Steam 清单)'}",
        f"索引文件总数  ：{ver['index_file_count']}（卷数：{ver['index_bundle_count']}）",
        f"1.0.0c 精确锁 ：{'匹配 (1.0.0c)' if ver['is_1_0_0c_exact'] else '不匹配（将自动跳过旧整包覆写，改走跨版本增量修复）'}",
    ]
    if ver.get("lock_reasons"):
        for r in ver["lock_reasons"]:
            lines.append(f"  * 差异原因：{r}")

    lines.extend([
        "",
        "【最终结论】",
        f"  是否需要重新做新版融合/补译优化：{'是' if rep['needs_new_fusion_optimization'] else '否'}",
        f"  建议：{rep['recommendation']}",
        "",
        "【1. 核心表结构变化与英文漏译统计】",
    ])
    for tname, trep in rep["tables"].items():
        if trep.get("missing_in_bundles"):
            lines.append(f"  - {tname}: 未能提取")
            continue
        if trep.get("parse_error"):
            lines.append(f"  - {tname:<28} [解析失败: {trep['parse_error']}]")
            continue
        delta = trep.get("row_count_delta")
        delta_s = f" (Δ行={delta:+d})" if delta else ""
        rs_s = f" [行宽变化 {trep['baseline_row_size']}->{trep['row_size']}]" if trep.get("row_size_changed") else ""
        untrans_s = (
            "已跳过(行宽变化/无安全文本列)"
            if trep.get("untranslated_scan_skipped") or trep.get("untranslated_count") is None
            else str(trep["untranslated_count"])
        )
        lines.append(
            f"  - {tname:<28} 行数={trep['row_count']}{delta_s}, 行宽={trep['row_size']}{rs_s}, "
            f"疑似纯英文={untrans_s}"
        )
        for sample in trep.get("untranslated_samples", [])[:5]:
            lines.append(f"      · [r={sample['row']} id={sample['id']}] {sample['text']}")

    csd_a = rep["csd_audit"]
    lines.extend([
        "",
        "【2. 技能描述 .csd 缺失检查】",
        f"  已扫描跟踪文件：{csd_a['tracked_files']} 个；存在缺失 TC 块的文件：{csd_a['files_with_missing_tc']} 个",
        f"  缺失 Traditional Chinese 块总数：{csd_a['total_missing_tc_blocks']}（其中自带官方简体：{csd_a['total_missing_tc_with_embedded_sc']}）",
    ])
    for d in csd_a["details"][:10]:
        lines.append(f"  - {d['path']}: 缺失 {d['missing_tc_count']} 块 (自带SC={d['missing_tc_has_sc_count']})")

    sr = rep["sanctum_room_types"]
    lines.extend([
        "",
        "【3. 圣所 4 元组 & 第 1~6 章永久奖励地图钉】",
        f"  sanctumroomtypes：健康 4 元组={sr.get('healthy_four_tuple_rows', 0)}，"
        f"折叠 1 元组 Bug={sr.get('collapsed_one_tuple_rows', 0)}（{'需要修复' if sr.get('needs_fix') else '正常'}）",
        f"  mappins 带永久奖励标签行数：{rep['mappins_tagged_rows']}",
    ])

    fs = rep["fonts"]
    ps = rep.get("price_layer") or {}
    rm = rep.get("island_rumours") or {}
    lines.extend([
        "",
        "【4. 字体、实时物价与岛屿传言状态】",
        f"  游戏 UI 狮尾珍珠 (TC XML)     ：{'已启用' if fs['uisettings_tc'].get('is_sarasa_active') else '未启用'}",
        f"  游戏 UI 狮尾珍珠 (Console XML)：{'已启用' if fs['uisettings_console'].get('is_sarasa_active') else '未启用'}",
        f"  当前用户系统狮尾珍珠          ：{'已安装' if fs['system_sarasa'].get('installed') else '缺失或版本过期（可在 [3] -> [8] 静默补装）'}",
        f"  通货物价层                    ：{'已标价' if ps.get('patched') else '未标价'} "
        f"(新[价格]={ps.get('bracket_format_count', 0)}, 旧=价格={ps.get('legacy_equals_count', 0)})",
        f"  岛屿传言层                    ：{'兼容' if rm.get('compatible') else '结构不兼容'} / "
        f"{'已开启 (' + str(rm.get('patched_count', 0)) + '条)' if rm.get('patched') else '未开启'}",
        "=" * 74,
    ])
    return "\n".join(lines) + "\n"

"""
构建 POE2 更纱黑体混合版字体（方案 A）：
- ASCII 0x20-0x7E（数字/字母/半角标点）取自游戏原版 Fontin Smallcaps（2048 UPM，缩放至 1000 UPM）
  保留原版暗黑奇幻旧式数字比例，彻底避免 HUD 血球旁时钟等固定槽位溢出
- CJK 字形、字宽与 name 表保持 Sarasa UI SC / Sarasa UI SC SemiBold 不变
- hhea / OS/2 垂直度量对齐 Fontin Smallcaps 缩放值：
    hhea asc/desc/lineGap = 889 / -254 / 90  (1.233 em)
    OS/2 typo asc/desc/gap = 800 / -200 / 90 (1.090 em)
    OS/2 win asc/desc = 889 / 254
- 导入的 Fontin 字形清空 TrueType 指令（不混入 Fontin 的 fpgm/cvt 指令，避免与 Sarasa 冲突）
- 幂等/可重复：输入必须是纯 Sarasa 1.0.44 TTF（例如 git 历史或 _work 备份），输出覆盖 assets/fonts

用法（开发期构建脚本，依赖系统 Python + fontTools；运行时 Python 无需 fontTools）：
  python scripts/build_hybrid_font.py --sarasa-dir _work/font_probe/pure_sarasa
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import sys
import time
from pathlib import Path

from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables import ttProgram

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from core import bundles, fonts  # noqa: E402

FONTIN_BUNDLE_REL = Path("Bundles2/Folders/art/2dart/npchovers.bundle.bin")
FONTIN_OFFSET = 475952
FONTIN_SIZE = 33460
FONTIN_SHA256 = "0e1ae325886aab548da2c623087cb2e8be7946fe080d5b50f10287ea9e1764d4"

ASCII_LO, ASCII_HI = 0x20, 0x7E
GLYPH_PREFIX = "fontin."

# Fontin Smallcaps 缩放至 1000 UPM 后的目标垂直度量（2048 -> 1000）
TARGET_HHEA_ASC = 889
TARGET_HHEA_DESC = -254
TARGET_HHEA_GAP = 90
TARGET_TYPO_ASC = 800
TARGET_TYPO_DESC = -200
TARGET_TYPO_GAP = 90
TARGET_WIN_ASC = 889
TARGET_WIN_DESC = 254


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def find_game_dir() -> Path:
    try:
        from core import config

        dirs = config.detect_game_directories()
        if dirs:
            return Path(dirs[0]["path"])
    except Exception:
        pass
    raise FileNotFoundError("未能自动检测到游戏目录，请通过 --game-dir 指定 Path of Exile 2 根目录")


def extract_fontin_smallcaps(game_dir: Path) -> bytes:
    bp = Path(game_dir) / FONTIN_BUNDLE_REL
    if not bp.is_file():
        raise FileNotFoundError(f"游戏原版字体 bundle 不存在：{bp}")
    _info, raw = bundles.decompress_bundle_oodle(bp)
    data = raw[FONTIN_OFFSET : FONTIN_OFFSET + FONTIN_SIZE]
    if data[:4] != b"\x00\x01\x00\x00":
        raise ValueError(f"Fontin Smallcaps 提取结果不是 TrueType 文件：{data[:4]!r}")
    got = sha256_bytes(data)
    if got != FONTIN_SHA256:
        raise ValueError(f"Fontin Smallcaps SHA256 不匹配：{got} != {FONTIN_SHA256}")
    return data


def _assert_pure_sarasa(tt: TTFont, label: str) -> None:
    order = tt.getGlyphOrder()
    if any(str(g).startswith(GLYPH_PREFIX) for g in order):
        raise ValueError(
            f"{label} 已包含 {GLYPH_PREFIX}* 混合字形，输入必须是纯 Sarasa UI SC 原版 TTF（可先从 git 历史恢复）。"
        )
    family = tt["name"].getDebugName(1) or ""
    if "sarasa" not in family.lower():
        raise ValueError(f"{label} 字体家族名不是 Sarasa：{family!r}")


def merge_one(pure_sarasa_path: Path, fontin_tt: TTFont, out_path: Path) -> dict:
    t0 = time.time()
    font = TTFont(str(pure_sarasa_path), recalcTimestamp=False)
    _assert_pure_sarasa(font, pure_sarasa_path.name)

    upm = int(font["head"].unitsPerEm)
    f_upm = int(fontin_tt["head"].unitsPerEm)
    if upm != 1000 or f_upm != 2048:
        raise ValueError(f"UPM 非预期：Sarasa={upm} Fontin={f_upm}（预期 1000 / 2048）")
    scale = upm / f_upm
    f_cmap = fontin_tt.getBestCmap()
    f_gs = fontin_tt.getGlyphSet()
    f_hmtx = fontin_tt["hmtx"]

    glyf = font["glyf"]
    hmtx = font["hmtx"]
    glyph_order = list(font.getGlyphOrder())
    newmap: dict[int, str] = {}
    missing = [cp for cp in range(ASCII_LO, ASCII_HI + 1) if cp not in f_cmap]
    if missing:
        raise ValueError(f"Fontin Smallcaps 缺少 ASCII 字符：{[hex(c) for c in missing[:10]]}")

    for cp in range(ASCII_LO, ASCII_HI + 1):
        fg = f_cmap[cp]
        pen = TTGlyphPen(None)
        f_gs[fg].draw(TransformPen(pen, (scale, 0, 0, scale, 0, 0)))
        glyph = pen.glyph()
        glyph.recalcBounds(glyf)
        # 清空 Fontin 原有 TrueType 指令，避免与 Sarasa 的 fpgm/cvt/prep 冲突
        glyph.program = ttProgram.Program()
        glyph.program.fromBytecode(b"")
        newname = f"{GLYPH_PREFIX}{fg}"
        if newname in glyf.glyphs:
            raise ValueError(f"目标字形名冲突：{newname}")
        glyf.glyphs[newname] = glyph
        adv = int(round(f_hmtx[fg][0] * scale))
        lsb = int(glyph.xMin) if getattr(glyph, "numberOfContours", 0) != 0 else 0
        hmtx.metrics[newname] = (adv, lsb)
        # 同步 vmtx（Sarasa 含竖排度量表，拉丁字形 advHeight=1000, vertOriginY=880）
        if "vmtx" in font:
            font["vmtx"].metrics[newname] = (1000, 880 - int(getattr(glyph, "yMax", 0)))
        glyph_order.append(newname)
        newmap[cp] = newname

    font.setGlyphOrder(glyph_order)
    font["maxp"].numGlyphs = len(glyph_order)
    if hasattr(font["maxp"], "recalc"):
        font["maxp"].recalc(font)

    # 所有 Unicode cmap 子表重映射 ASCII 到 Fontin 字形
    mapped_subtables = 0
    for table in font["cmap"].tables:
        if not table.isUnicode():
            continue
        for cp, gname in newmap.items():
            if cp in table.cmap:
                table.cmap[cp] = gname
        mapped_subtables += 1

    # 垂直度量对齐 Fontin Smallcaps 缩放值
    hhea = font["hhea"]
    hhea.ascent = TARGET_HHEA_ASC
    hhea.descent = TARGET_HHEA_DESC
    hhea.lineGap = TARGET_HHEA_GAP
    os2 = font["OS/2"]
    os2.sTypoAscender = TARGET_TYPO_ASC
    os2.sTypoDescender = TARGET_TYPO_DESC
    os2.sTypoLineGap = TARGET_TYPO_GAP
    os2.usWinAscent = TARGET_WIN_ASC
    os2.usWinDescent = TARGET_WIN_DESC

    out_path.parent.mkdir(parents=True, exist_ok=True)
    font.save(str(out_path))
    font.close()

    info = verify_output(out_path, pure_sarasa_path, fontin_tt)
    info["elapsed_s"] = round(time.time() - t0, 1)
    info["mapped_subtables"] = mapped_subtables
    return info


def verify_output(out_path: Path, pure_sarasa_path: Path, fontin_tt: TTFont) -> dict:
    # checkChecksums=2：读取时严格校验各表校验和
    font = TTFont(str(out_path), checkChecksums=2)
    # 强制解编译全部表，确认 glyf/loca/hmtx/cmap/GPOS/GSUB/name 等可完整解析
    table_tags = sorted(font.keys())
    for tag in table_tags:
        _ = font[tag]
    upm = int(font["head"].unitsPerEm)
    hhea = font["hhea"]
    os2 = font["OS/2"]
    cmap = font.getBestCmap()
    hmtx = font["hmtx"]
    glyf = font["glyf"]

    # 新导入字形必须无指令
    instr_nonempty = []
    for cp in range(ASCII_LO, ASCII_HI + 1):
        g = cmap[ord(chr(cp))]
        gl = glyf[g]
        if gl.numberOfContours != 0:
            bc = gl.program.getBytecode() if getattr(gl, "program", None) is not None else b""
            if bc:
                instr_nonempty.append((hex(cp), g, len(bc)))
    if instr_nonempty:
        raise ValueError(f"导入的 Fontin 字形仍带 TrueType 指令：{instr_nonempty[:5]}")

    # CJK 抽样字形与纯 Sarasa 对比（确认未改动）
    pure = TTFont(str(pure_sarasa_path), lazy=True)
    p_cmap = pure.getBestCmap()
    p_glyf = pure["glyf"]
    cjk_samples = "血时间中文游世 界，。：；！？（）【】《》…—"
    cjk_ok = True
    for ch in cjk_samples:
        if ch == " ":
            continue
        g1, g2 = cmap.get(ord(ch)), p_cmap.get(ord(ch))
        if g1 != g2:
            cjk_ok = False
            break
        a, b = glyf[g1], p_glyf[g2]
        if (a.yMin, a.yMax, a.xMin, a.xMax) != (b.yMin, b.yMax, b.xMin, b.xMax):
            cjk_ok = False
            break
    pure.close()
    if not cjk_ok:
        raise ValueError("CJK 抽样字形与纯 Sarasa 不一致")

    # 防裁切扫描：常见 CJK/全角标点 vs usWinAscent/usWinDescent
    def scan_range(lo: int, hi: int) -> dict:
        mx = (-9999, 0)
        mn = (9999, 0)
        over = []
        cnt = 0
        for cp in range(lo, hi + 1):
            g = cmap.get(cp)
            if not g:
                continue
            cnt += 1
            gl = glyf[g]
            if getattr(gl, "numberOfContours", 0) == 0:
                continue
            if gl.yMax > mx[0]:
                mx = (int(gl.yMax), cp)
            if gl.yMin < mn[0]:
                mn = (int(gl.yMin), cp)
            if gl.yMax > os2.usWinAscent or gl.yMin < -os2.usWinDescent:
                over.append([f"U+{cp:04X}", int(gl.yMin), int(gl.yMax)])
        return {
            "mapped": cnt,
            "y_max": mx[0],
            "y_max_cp": f"U+{mx[1]:04X}",
            "y_min": mn[0],
            "y_min_cp": f"U+{mn[1]:04X}",
            "over_win_bounds": len(over),
            "over_samples": over[:8],
        }

    scan = {
        "cjk_unified_4E00_9FFF": scan_range(0x4E00, 0x9FFF),
        "cjk_ext_a_3400_4DBF": scan_range(0x3400, 0x4DBF),
        "cjk_symbols_3000_303F": scan_range(0x3000, 0x303F),
        "fullwidth_FF00_FFEF": scan_range(0xFF00, 0xFFEF),
        "general_punct_2000_206F": scan_range(0x2000, 0x206F),
        "ascii_0020_007E": scan_range(0x20, 0x7E),
    }

    # 关键度量
    d0 = cmap[ord("0")]
    colon = cmap[ord(":")]
    w2213 = 4 * hmtx[d0][0] + hmtx[colon][0]
    g0 = glyf[d0]
    name_tbl = font["name"]
    result = {
        "file": out_path.name,
        "size": out_path.stat().st_size,
        "sha256": sha256_bytes(out_path.read_bytes()),
        "num_glyphs": int(font["maxp"].numGlyphs),
        "upm": upm,
        "name_family": name_tbl.getDebugName(1),
        "name_full": name_tbl.getDebugName(4),
        "name_ps": name_tbl.getDebugName(6),
        "tables": table_tags,
        "has_gpos": "GPOS" in table_tags,
        "has_gsub": "GSUB" in table_tags,
        "has_kern": "kern" in table_tags,
        "hhea": {"ascent": int(hhea.ascent), "descent": int(hhea.descent), "lineGap": int(hhea.lineGap),
                 "line_em": round((hhea.ascent - hhea.descent + hhea.lineGap) / upm, 4)},
        "os2_typo": {"ascender": int(os2.sTypoAscender), "descender": int(os2.sTypoDescender),
                     "lineGap": int(os2.sTypoLineGap),
                     "line_em": round((os2.sTypoAscender - os2.sTypoDescender + os2.sTypoLineGap) / upm, 4)},
        "os2_win": {"ascent": int(os2.usWinAscent), "descent": int(os2.usWinDescent),
                    "line_em": round((os2.usWinAscent + os2.usWinDescent) / upm, 4)},
        "digit0_advance_em": round(hmtx[d0][0] / upm, 4),
        "colon_advance_em": round(hmtx[colon][0] / upm, 4),
        "digit0_bbox_y_em": [round(g0.yMin / upm, 4), round(g0.yMax / upm, 4)],
        "clock_22_13_em": round(w2213 / upm, 4),
        "clock_22_13_px_at36": round(w2213 / upm * 36, 2),
        "clock_22_13_px_at40": round(w2213 / upm * 40, 2),
        "imported_glyphs_with_instructions": len(instr_nonempty),
        "cjk_samples_unchanged": cjk_ok,
        "win_bounds_scan": scan,
    }
    font.close()
    return result


def main() -> int:
    ap = argparse.ArgumentParser(description="构建 Fontin Smallcaps ASCII + Sarasa UI SC CJK 混合字体")
    ap.add_argument("--sarasa-dir", default=str(ROOT / "assets" / "fonts"),
                    help="纯 Sarasa TTF 所在目录（含 SarasaUiSC-Regular.ttf / SarasaUiSC-SemiBold.ttf）")
    ap.add_argument("--out-dir", default=str(ROOT / "assets" / "fonts"), help="混合字体输出目录")
    ap.add_argument("--game-dir", default=None, help="Path of Exile 2 根目录（用于只读提取 Fontin-SmallCaps.ttf）")
    ap.add_argument("--fontin", default=None, help="可选：本地 Fontin-SmallCaps.ttf 路径，替代从游戏 bundle 提取")
    ap.add_argument("--report", default=str(ROOT / "reports" / "hybrid_font_metrics_2026_12_21.json"),
                    help="输出度量报告 JSON 路径")
    args = ap.parse_args()

    sarasa_dir = Path(args.sarasa_dir)
    out_dir = Path(args.out_dir)
    pure_reg = sarasa_dir / fonts.FONT_REG_FILENAME
    pure_sb = sarasa_dir / fonts.FONT_SB_FILENAME
    for p in (pure_reg, pure_sb):
        if not p.is_file():
            raise FileNotFoundError(f"纯 Sarasa 字体不存在：{p}")

    if args.fontin:
        fontin_bytes = Path(args.fontin).read_bytes()
        if sha256_bytes(fontin_bytes) != FONTIN_SHA256:
            raise ValueError("提供的 Fontin-SmallCaps.ttf SHA256 与游戏原版不一致")
    else:
        game_dir = Path(args.game_dir) if args.game_dir else find_game_dir()
        fontin_bytes = extract_fontin_smallcaps(game_dir)
    fontin_tt = TTFont(io.BytesIO(fontin_bytes))

    results = {}
    for key, src, dst in (
        ("regular", pure_reg, out_dir / fonts.FONT_REG_FILENAME),
        ("semibold", pure_sb, out_dir / fonts.FONT_SB_FILENAME),
    ):
        # 先写到临时文件，再原子替换，避免半成品覆盖
        tmp_dst = dst.with_suffix(".ttf.tmp")
        info = merge_one(src, fontin_tt, tmp_dst)
        # 用最终文件名重新验证名称/报告中的 file 字段
        info["file"] = dst.name
        tmp_dst.replace(dst)
        # 最终文件再跑一次完整校验
        final_info = verify_output(dst, src, fontin_tt)
        final_info["elapsed_s"] = info["elapsed_s"]
        final_info["mapped_subtables"] = info["mapped_subtables"]
        # 复用 core.fonts 校验（name 表家族名 + 字重）
        v = fonts.validate_sarasa_ttf(dst, expect_semibold=(key == "semibold"))
        final_info["validate_sarasa_ttf"] = {"ok": True, "families": v["families"]}
        results[key] = final_info
        print(f"[OK] {dst.name}: {final_info['size']} B sha256={final_info['sha256'][:16]} "
              f"glyphs={final_info['num_glyphs']} clock@36={final_info['clock_22_13_px_at36']}px "
              f"hhea={final_info['hhea']['ascent']}/{final_info['hhea']['descent']}/{final_info['hhea']['lineGap']} "
              f"typo={final_info['os2_typo']['ascender']}/{final_info['os2_typo']['descender']}/{final_info['os2_typo']['lineGap']} "
              f"win={final_info['os2_win']['ascent']}/{final_info['os2_win']['descent']}")
    fontin_tt.close()

    report_path = Path(args.report)
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(
        json.dumps({"generated_by": "scripts/build_hybrid_font.py", "fontin_smallcaps_sha256": FONTIN_SHA256,
                    "targets": results}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print(f"report written: {report_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

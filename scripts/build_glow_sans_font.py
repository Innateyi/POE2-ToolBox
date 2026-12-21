"""
构建 POE2 未来荧黑（Glow Sans SC Normal）字体底板（v3.2.3 / 决策 D22）：
- D 槽（正文）：GlowSansSC-Normal-Regular.otf
- E 槽（粗体标题）：源版本不含 SemiBold，按笔画克制程度选用 GlowSansSC-Normal-Medium.otf（OS/2 usWeightClass=600）
- OTF(CFF) -> TrueType(glyf) 转换（fontTools cu2qu 二次贝塞尔近似，UPM=1000）
- 垂直度量收敛到 POE2 已验证安全行高窗口（防上下削边）：
    hhea: ascent=889, descent=-254, lineGap=90
    OS/2: sTypoAscender=800, sTypoDescender=-200, sTypoLineGap=90,
          usWinAscent=889, usWinDescent=254, fsSelection |= USE_TYPO_METRICS(0x80)
- 越界轮廓（yMax>889 或 yMin<-254）做轻微纵向归一化并记录缩放比例
- 方案 B（B2）：ASCII 数字 0-9 与冒号 ':' 横向收窄到 86%（轮廓 X 坐标与 sidebearing 同步缩放，清空 hinting），
  其余 CJK/拉丁/标点保持未来荧黑原始比例；assets/fonts 与 bundle 注入版字节完全一致，防止同名遮蔽
- name 表家族名保持 Sarasa UI SC / Sarasa UI SC SemiBold（与现有 XML/系统字体自检兼容）

用法（开发期构建脚本，依赖系统 Python + fontTools；运行时 Python 无需 fontTools）：
  python scripts/build_glow_sans_font.py --src-dir D:/code/POE2/GlowSansSC-Normal-v0.93
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont, newTable
from fontTools.ttLib.tables import ttProgram
from fontTools.ttLib.tables._n_a_m_e import NameRecord

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from core import bundles, fonts  # noqa: E402

# 垂直度量目标（与 v3.2.1 Fontin Smallcaps 缩放后验证值一致）
TARGET_HHEA_ASC = 889
TARGET_HHEA_DESC = -254
TARGET_HHEA_GAP = 90
TARGET_TYPO_ASC = 800
TARGET_TYPO_DESC = -200
TARGET_TYPO_GAP = 90
TARGET_WIN_ASC = 889
TARGET_WIN_DESC = 254
USE_TYPO_METRICS_BIT = 0x80

# 方案 B：数字 0-9 与冒号横向收窄比例（要求 85%-88%）
NARROW_FACTOR = 0.86
NARROW_CHARS = "0123456789:"

HIGH_SAMPLE = "警鹰馨藏赢囊攀"
PUNCT_SAMPLE = "（）：；【】"
DIGIT_SAMPLE = "0123456789"
COMMON_SAMPLE = (
    "中文游戏时间血球时钟测试设置过滤器音效物价赛季地图天赋技能装备背包仓库"
    "繁體字體龍鷹體驗選擇確認關閉開啟設定過濾器音效物價賽季地圖天賦技能裝備"
    "，。、！？…—《》“”‘’"
)

CU2QU_MAX_ERR = 1.0


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _rewrite_name_table(font: TTFont, *, family: str, family_zh: str, subfamily: str,
                        subfamily_zh: str, full: str, full_zh: str, ps_name: str,
                        typo_family: str, typo_family_zh: str, typo_subfamily: str,
                        version_str: str) -> None:
    """重写 name 表家族名，保留版权/许可等其余记录。"""
    name = font["name"]
    en_map = {
        1: family,
        2: subfamily,
        3: f"{full}; {version_str}",
        4: full,
        5: version_str,
        6: ps_name,
        16: typo_family,
        17: typo_subfamily,
    }
    zh_map = {
        1: family_zh,
        2: subfamily_zh,
        3: f"{full_zh} {subfamily_zh}",
        4: full_zh,
        16: typo_family_zh,
        17: typo_subfamily,
    }
    kept = []
    for rec in name.names:
        if rec.nameID in en_map:
            if rec.langID == 0x804:
                text = zh_map.get(rec.nameID)
                if text is None:
                    continue
            else:
                text = en_map[rec.nameID]
            new_rec = NameRecord()
            new_rec.nameID = rec.nameID
            new_rec.platformID = rec.platformID
            new_rec.platEncID = rec.platEncID
            new_rec.langID = rec.langID
            new_rec.string = text.encode("utf-16-be") if rec.platformID in (0, 3) else text.encode("latin-1")
            kept.append(new_rec)
        else:
            kept.append(rec)
    name.names = kept
    for nid, text in en_map.items():
        name.setName(text, nid, 3, 1, 0x409)
    for nid, text in zh_map.items():
        name.setName(text, nid, 3, 1, 0x804)


def convert_otf_to_ttf(src_path: Path, out_path: Path, *, expect_semibold: bool,
                       label: str, work_dir: Path) -> dict:
    t0 = time.time()
    src_bytes = src_path.read_bytes()
    font = TTFont(str(src_path), recalcTimestamp=False)
    if "CFF " not in font:
        raise ValueError(f"源文件不是 CFF/OTF：{src_path}")
    upm = int(font["head"].unitsPerEm)
    if upm != 1000:
        raise ValueError(f"源字体 UPM 非 1000：{upm}")

    glyph_order = list(font.getGlyphOrder())
    glyph_set = font.getGlyphSet()
    old_cmap = font.getBestCmap()
    hmtx = font["hmtx"]

    print(f"[{label}] CFF -> glyf 转换开始：{src_path.name}，glyphs={len(glyph_order)}", flush=True)
    glyf = newTable("glyf")
    glyf.glyphs = {}
    glyf.glyphOrder = glyph_order

    # 1) cu2qu 轮廓转换
    for idx, gname in enumerate(glyph_order):
        pen = TTGlyphPen(glyph_set)
        cu2qu_pen = Cu2QuPen(pen, max_err=CU2QU_MAX_ERR, reverse_direction=True)
        glyph_set[gname].draw(cu2qu_pen)
        glyph = pen.glyph()
        glyph.recalcBounds(glyf)
        # CFF 转换产物本无 TT 指令，显式清空确保不混入任何 hinting
        glyph.program = ttProgram.Program()
        glyph.program.fromBytecode(b"")
        glyf.glyphs[gname] = glyph
        adv, _lsb = hmtx.metrics[gname]
        lsb = int(glyph.xMin) if getattr(glyph, "numberOfContours", 0) != 0 else 0
        hmtx.metrics[gname] = (int(adv), lsb)
        if (idx + 1) % 4000 == 0:
            print(f"[{label}]   已转换 {idx + 1}/{len(glyph_order)} 字形 ({time.time() - t0:.1f}s)", flush=True)

    # 2) 替换表结构：删除 CFF/VORG/DSIG，写入 glyf/loca，重建 maxp
    for tag in ("CFF ", "VORG", "DSIG"):
        if tag in font:
            del font[tag]
    font["glyf"] = glyf
    font["loca"] = newTable("loca")
    font.sfntVersion = "\x00\x01\x00\x00"
    maxp = font["maxp"]
    maxp.tableVersion = 0x00010000
    maxp.maxZones = 1
    maxp.maxTwilightPoints = 0
    maxp.maxStorage = 0
    maxp.maxFunctionDefs = 0
    maxp.maxInstructionDefs = 0
    maxp.maxStackElements = 0
    maxp.maxSizeOfInstructions = 0
    font["head"].glyphDataFormat = 0
    post = font["post"]
    post.formatType = 3.0

    # 3) 方案 B：数字 0-9 与冒号横向收窄 86%，并清空 hinting
    narrow_glyphs: list[str] = []
    for ch in NARROW_CHARS:
        gname = old_cmap.get(ord(ch))
        if not gname:
            raise ValueError(f"{src_path.name} 缺少字符 {ch!r} (U+{ord(ch):04X})")
        if gname in narrow_glyphs:
            continue
        narrow_glyphs.append(gname)
        glyph = glyf.glyphs[gname]
        if glyph.numberOfContours <= 0:
            raise ValueError(f"数字/冒号字形不是简单轮廓：{ch} -> {gname}")
        coords = glyph.coordinates
        for i in range(len(coords)):
            x, y = coords[i]
            coords[i] = (int(round(x * NARROW_FACTOR)), int(y))
        adv, _lsb = hmtx.metrics[gname]
        new_adv = int(round(adv * NARROW_FACTOR))
        glyph.recalcBounds(glyf)
        hmtx.metrics[gname] = (new_adv, int(glyph.xMin))
        glyph.program = ttProgram.Program()
        glyph.program.fromBytecode(b"")
    # 确保所有数字/冒号字形共享的映射（如 tabular 变体）不遗漏：只收窄 ASCII 映射字形

    # 4) 垂直度量收敛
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
    # USE_TYPO_METRICS(bit 7) 仅 OS/2 v4+ 定义，升级版本避免编译告警/旧解析器忽略
    os2.version = 4
    os2.fsSelection = (int(os2.fsSelection) | USE_TYPO_METRICS_BIT | 0x40) & ~0x20
    # OS/2 v4 附加字段（按字面高度估计，非关键度量）
    x_glyph = glyf.glyphs.get(old_cmap.get(ord("x"), ""))
    h_glyph = glyf.glyphs.get(old_cmap.get(ord("H"), ""))
    os2.sxHeight = int(getattr(x_glyph, "yMax", 500) or 500) if x_glyph is not None else 500
    os2.sCapHeight = int(getattr(h_glyph, "yMax", 700) or 700) if h_glyph is not None else 700
    os2.usDefaultChar = 0
    os2.usBreakChar = 32
    os2.usMaxContext = 0
    if expect_semibold:
        os2.usWeightClass = 600  # Medium 源字重 600，映射到 SemiBold 槽位
    else:
        os2.usWeightClass = 400

    # 5) name 表家族名统一为 Sarasa UI SC / Sarasa UI SC SemiBold
    version_str = "Version 1.0.44; GlowSansSC-Normal-v0.93 TTF"
    if expect_semibold:
        _rewrite_name_table(
            font,
            family="Sarasa UI SC SemiBold", family_zh="更纱黑体 UI SC SemiBold",
            subfamily="Regular", subfamily_zh="Regular",
            full="Sarasa UI SC SemiBold", full_zh="更纱黑体 UI SC SemiBold",
            ps_name="Sarasa-UI-SC-SemiBold",
            typo_family="Sarasa UI SC", typo_family_zh="更纱黑体 UI SC",
            typo_subfamily="SemiBold", version_str=version_str,
        )
    else:
        _rewrite_name_table(
            font,
            family="Sarasa UI SC", family_zh="更纱黑体 UI SC",
            subfamily="Regular", subfamily_zh="Regular",
            full="Sarasa UI SC", full_zh="更纱黑体 UI SC",
            ps_name="Sarasa-UI-SC-Regular",
            typo_family="Sarasa UI SC", typo_family_zh="更纱黑体 UI SC",
            typo_subfamily="Regular", version_str=version_str,
        )

    # 6) 越界轮廓检测 + 轻微纵向归一化
    maxp.recalc(font)
    over = []
    for gname in glyph_order:
        g = glyf.glyphs[gname]
        if g.numberOfContours == 0:
            continue
        if g.yMax > TARGET_WIN_ASC or g.yMin < -TARGET_WIN_DESC:
            over.append((gname, int(g.yMin), int(g.yMax)))
    norm_applied: list[dict] = []
    min_scale = 1.0
    for gname, ymin, ymax in over:
        s = 1.0
        if ymax > TARGET_WIN_ASC:
            s = min(s, TARGET_WIN_ASC / float(ymax))
        if ymin < -TARGET_WIN_DESC:
            s = min(s, TARGET_WIN_DESC / float(-ymin))
        s = s * 0.999  # 留 1‰ 安全余量
        g = glyf.glyphs[gname]
        coords = g.coordinates
        for i in range(len(coords)):
            x, y = coords[i]
            coords[i] = (int(x), int(round(y * s)))
        g.recalcBounds(glyf)
        adv, _lsb = hmtx.metrics[gname]
        hmtx.metrics[gname] = (adv, int(g.xMin))
        min_scale = min(min_scale, s)
        norm_applied.append({"glyph": gname, "yMin": ymin, "yMax": ymax, "scale_y": round(s, 6)})

    # 7) 最终重算 maxp/head bbox 并保存
    maxp.recalc(font)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = out_path.with_suffix(out_path.suffix + ".tmp")
    font.save(str(tmp_path))
    font.close()
    tmp_path.replace(out_path)

    info = verify_output(out_path, src_path, expect_semibold=expect_semibold,
                         norm_applied=norm_applied, min_norm_scale=min_scale,
                         narrow_glyphs=narrow_glyphs, src_bytes=src_bytes)
    info["elapsed_s"] = round(time.time() - t0, 1)
    info["conversion"] = {
        "tool": "fontTools cu2qu (Cu2QuPen -> TTGlyphPen)",
        "cu2qu_max_err": CU2QU_MAX_ERR,
        "upm": upm,
    }
    return info


def verify_output(out_path: Path, src_path: Path, *, expect_semibold: bool,
                  norm_applied: list[dict], min_norm_scale: float,
                  narrow_glyphs: list[str], src_bytes: bytes) -> dict:
    font = TTFont(str(out_path), checkChecksums=2)
    table_tags = sorted(font.keys())
    for tag in table_tags:
        _ = font[tag]
    if "CFF " in table_tags or "glyf" not in table_tags:
        raise ValueError(f"转换结果表结构异常：{table_tags}")
    upm = int(font["head"].unitsPerEm)
    hhea = font["hhea"]
    os2 = font["OS/2"]
    cmap = font.getBestCmap()
    hmtx = font["hmtx"]
    glyf = font["glyf"]
    name_tbl = font["name"]

    if not (os2.fsSelection & USE_TYPO_METRICS_BIT):
        raise ValueError("fsSelection 未启用 USE_TYPO_METRICS(bit 7)")

    # 常用简繁字与标点无缺字
    missing = [ch for ch in (COMMON_SAMPLE + HIGH_SAMPLE + PUNCT_SAMPLE + DIGIT_SAMPLE + ":") if ord(ch) not in cmap]
    if missing:
        raise ValueError(f"缺字：{''.join(missing)}")

    # 数字/冒号 hinting 必须为空（post 3.0 重载后按 cmap 取新字形名）
    reloaded_narrow = [cmap[ord(ch)] for ch in NARROW_CHARS]
    instr_nonempty = []
    for gname in reloaded_narrow:
        gl = glyf[gname]
        bc = gl.program.getBytecode() if getattr(gl, "program", None) is not None else b""
        if bc:
            instr_nonempty.append((gname, len(bc)))
    if instr_nonempty:
        raise ValueError(f"收窄字形仍带 TT 指令：{instr_nonempty[:5]}")

    # 数字/冒号收窄比例校验（与源 OTF advance 对比）
    src_font = TTFont(str(src_path), lazy=True)
    src_cmap = src_font.getBestCmap()
    src_hmtx = src_font["hmtx"]
    for ch in NARROW_CHARS:
        src_adv = int(src_hmtx[src_cmap[ord(ch)]][0])
        got_adv = int(hmtx[cmap[ord(ch)]][0])
        expect_adv = int(round(src_adv * NARROW_FACTOR))
        if got_adv != expect_adv:
            raise ValueError(f"字符 {ch!r} 收窄后 advance 异常：{got_adv} != {expect_adv}")
    src_font.close()

    # 抽样轮廓边界
    def bounds_of(ch: str) -> dict:
        gname = cmap[ord(ch)]
        gl = glyf[gname]
        return {
            "char": ch, "glyph": gname, "advance": int(hmtx[gname][0]),
            "yMin": int(gl.yMin), "yMax": int(gl.yMax),
            "xMin": int(gl.xMin), "xMax": int(gl.xMax),
        }

    samples = {ch: bounds_of(ch) for ch in (HIGH_SAMPLE + PUNCT_SAMPLE + DIGIT_SAMPLE + ":")}
    out_of_window = [
        s for s in samples.values()
        if s["yMax"] > TARGET_WIN_ASC or s["yMin"] < -TARGET_WIN_DESC
    ]
    if out_of_window:
        raise ValueError(f"抽样轮廓仍越界：{out_of_window}")

    # 全字库越界复查
    over_count = 0
    global_y_min = 0
    global_y_max = 0
    for gname in font.getGlyphOrder():
        gl = glyf[gname]
        if gl.numberOfContours == 0:
            continue
        if gl.yMax > global_y_max:
            global_y_max = int(gl.yMax)
        if gl.yMin < global_y_min:
            global_y_min = int(gl.yMin)
        if gl.yMax > TARGET_WIN_ASC or gl.yMin < -TARGET_WIN_DESC:
            over_count += 1
    if over_count:
        raise ValueError(f"转换后仍有 {over_count} 个字形越界")

    # 数字/冒号收窄校验：与源 OTF advance 比例一致
    d0 = cmap[ord("0")]
    colon = cmap[ord(":")]
    clock_22_13 = 2 * hmtx[cmap[ord("2")]][0] + hmtx[cmap[ord("1")]][0] + hmtx[cmap[ord("3")]][0] + hmtx[colon][0]
    w_4digits = 4 * hmtx[d0][0] + hmtx[colon][0]

    result = {
        "file": out_path.name,
        "source_file": src_path.name,
        "source_size": len(src_bytes),
        "source_sha256": sha256_bytes(src_bytes),
        "size": out_path.stat().st_size,
        "sha256": sha256_bytes(out_path.read_bytes()),
        "num_glyphs": int(font["maxp"].numGlyphs),
        "upm": upm,
        "name_family": name_tbl.getDebugName(1),
        "name_subfamily": name_tbl.getDebugName(2),
        "name_full": name_tbl.getDebugName(4),
        "name_ps": name_tbl.getDebugName(6),
        "name_typo_family": name_tbl.getDebugName(16),
        "name_typo_subfamily": name_tbl.getDebugName(17),
        "usWeightClass": int(os2.usWeightClass),
        "fsSelection": hex(int(os2.fsSelection)),
        "use_typo_metrics": bool(os2.fsSelection & USE_TYPO_METRICS_BIT),
        "tables": table_tags,
        "has_glyf": "glyf" in table_tags,
        "has_cff": "CFF " in table_tags,
        "has_gpos": "GPOS" in table_tags,
        "has_gsub": "GSUB" in table_tags,
        "has_vmtx": "vmtx" in table_tags,
        "hhea": {"ascent": int(hhea.ascent), "descent": int(hhea.descent), "lineGap": int(hhea.lineGap),
                 "line_em": round((hhea.ascent - hhea.descent + hhea.lineGap) / upm, 4)},
        "os2_typo": {"ascender": int(os2.sTypoAscender), "descender": int(os2.sTypoDescender),
                     "lineGap": int(os2.sTypoLineGap),
                     "line_em": round((os2.sTypoAscender - os2.sTypoDescender + os2.sTypoLineGap) / upm, 4)},
        "os2_win": {"ascent": int(os2.usWinAscent), "descent": int(os2.usWinDescent),
                    "line_em": round((os2.usWinAscent + os2.usWinDescent) / upm, 4)},
        "digit0_advance": int(hmtx[d0][0]),
        "colon_advance": int(hmtx[colon][0]),
        "digit0_advance_em": round(hmtx[d0][0] / upm, 4),
        "colon_advance_em": round(hmtx[colon][0] / upm, 4),
        "clock_22_13_units": int(clock_22_13),
        "clock_22_13_em": round(clock_22_13 / upm, 4),
        "clock_22_13_px_at36": round(clock_22_13 / upm * 36, 2),
        "clock_22_13_px_at40": round(clock_22_13 / upm * 40, 2),
        "clock_4digits_units": int(w_4digits),
        "narrow_factor": NARROW_FACTOR,
        "narrow_chars": NARROW_CHARS,
        "narrow_glyphs": narrow_glyphs,
        "narrow_glyphs_reloaded": reloaded_narrow,
        "narrow_glyphs_with_instructions": len(instr_nonempty),
        "global_y_min": global_y_min,
        "global_y_max": global_y_max,
        "vertical_norm_applied_count": len(norm_applied),
        "vertical_norm_min_scale": round(min_norm_scale, 6),
        "vertical_norm_samples": norm_applied[:12],
        "samples": samples,
        "samples_out_of_window": 0,
        "cmap_missing_samples": 0,
    }
    font.close()
    return result


def main() -> int:
    ap = argparse.ArgumentParser(description="构建未来荧黑（Glow Sans SC Normal）POE2 字体底板")
    ap.add_argument("--src-dir", default=str(Path("D:/code/POE2/GlowSansSC-Normal-v0.93")),
                    help="未来荧黑 OTF 源目录（只读）")
    ap.add_argument("--out-dir", default=str(ROOT / "assets" / "fonts"), help="输出目录")
    ap.add_argument("--work-dir", default=str(Path("D:/code/POE2/_work/glow_sans_build")),
                    help="中间产物目录（仓库外）")
    ap.add_argument("--report", default=str(ROOT / "reports" / "glow_sans_metrics_2026_12_22.json"))
    ap.add_argument("--only", choices=("regular", "semibold"), default=None,
                    help="仅构建单个字重（调试用）")
    args = ap.parse_args()

    src_dir = Path(args.src_dir)
    out_dir = Path(args.out_dir)
    work_dir = Path(args.work_dir)
    work_dir.mkdir(parents=True, exist_ok=True)

    # 枚举全部 .otf/.ttf（兼容嵌套子目录）
    all_fonts = sorted(list(src_dir.rglob("*.otf")) + list(src_dir.rglob("*.ttf")))
    print(f"源目录 {src_dir} 共发现 {len(all_fonts)} 个 .otf/.ttf：")
    for p in all_fonts:
        print(f"  - {p.relative_to(src_dir)} ({p.stat().st_size} B)")

    reg_src = next((p for p in all_fonts if p.name.lower() == "glowsanssc-normal-regular.otf"), None)
    sb_src = next((p for p in all_fonts if p.name.lower() == "glowsanssc-normal-semibold.otf"), None)
    if sb_src is None:
        # 该版本不含 SemiBold：在 Medium 与 Bold 中按克制程度选用 Medium（usWeightClass=600，2K 暗底小字号更清晰不糊边）
        medium_src = next((p for p in all_fonts if p.name.lower() == "glowsanssc-normal-medium.otf"), None)
        bold_src = next((p for p in all_fonts if p.name.lower() == "glowsanssc-normal-bold.otf"), None)
        if medium_src is None or bold_src is None:
            raise FileNotFoundError("源目录缺少 Medium/Bold，无法确定 E 槽字重")
        sb_src = medium_src
        print("未发现 SemiBold：D 槽=Regular，E 槽选用 Medium（weight=600；对比 Bold weight=700 更克制、暗底小字号不糊边）")
    if reg_src is None:
        raise FileNotFoundError("源目录缺少 GlowSansSC-Normal-Regular.otf")

    jobs = []
    if args.only in (None, "regular"):
        jobs.append(("regular", reg_src, out_dir / fonts.FONT_REG_FILENAME, False))
    if args.only in (None, "semibold"):
        jobs.append(("semibold", sb_src, out_dir / fonts.FONT_SB_FILENAME, True))

    results = {}
    for key, src, dst, expect_sb in jobs:
        info = convert_otf_to_ttf(src, dst, expect_semibold=expect_sb, label=key, work_dir=work_dir)
        v = fonts.validate_sarasa_ttf(dst, expect_semibold=expect_sb)
        info["validate_sarasa_ttf"] = {"ok": True, "families": v["families"]}
        results[key] = info
        print(
            f"[OK] {dst.name}: {info['size']} B sha256={info['sha256'][:16]} glyphs={info['num_glyphs']} "
            f"clock@36={info['clock_22_13_px_at36']}px hhea={info['hhea']['ascent']}/{info['hhea']['descent']}/{info['hhea']['lineGap']} "
            f"typo={info['os2_typo']['ascender']}/{info['os2_typo']['descender']}/{info['os2_typo']['lineGap']} "
            f"win={info['os2_win']['ascent']}/{info['os2_win']['descent']} norm={info['vertical_norm_applied_count']} "
            f"elapsed={info['elapsed_s']}s",
            flush=True,
        )

    report_path = Path(args.report)
    report_path.parent.mkdir(parents=True, exist_ok=True)
    prev = {}
    if report_path.is_file() and args.only is not None:
        try:
            prev = json.loads(report_path.read_text(encoding="utf-8")).get("targets", {})
        except Exception:
            prev = {}
    prev.update(results)
    report_path.write_text(
        json.dumps({
            "generated_by": "scripts/build_glow_sans_font.py",
            "decision": "D22",
            "font_builder": "fontTools " + __import__("fontTools").version + " (cu2qu)",
            "source_dir": str(src_dir),
            "source_files": [str(p.relative_to(src_dir)).replace("\\", "/") for p in all_fonts],
            "slot_selection": {
                "regular_slot_D": reg_src.name,
                "semibold_slot_E": sb_src.name,
                "note": "源版本无 SemiBold，E 槽在 Medium(600)/Bold(700) 中选用更克制的 Medium",
            },
            "narrow_plan": "B2: bundle 注入版与 assets/fonts 字节一致，共用同一份收窄数字字体",
            "targets": prev,
        }, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print(f"report written: {report_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

"""
构建 POE2「狮尾珍珠完全体（Swei XD Pearl CJK SC）」字体底板（v3.3.0）：

源字体：D:\\code\\POE2\\字体\\狮尾珍珠完全体.ttf（只读，绝不覆盖修改源文件）
产物：
  - assets/fonts/ShiweiPearlSC-Regular.ttf    （D 槽 / 正文）
  - assets/fonts/ShiweiPearlSC-SemiBold.ttf   （E 槽 / 标题，同源轮廓 + SemiBold 家族名）

处理内容：
1. 检查原始度量：UPEM / hhea / OS/2 / 汉字样本 yMin,yMax / 数字 0-9 与 ':' advanceWidth。
2. 垂直居中下移：保持总行高 (ascent + |descent|) 不变，按汉字视觉中心与当前 win 行框中心之差
   计算 DELTA（约 UPEM 的 5%~7%，默认 UPEM=1000 时 +57），同步调整：
     hhea.ascent += DELTA, hhea.descent += DELTA
     OS/2.sTypoAscender += DELTA, OS/2.sTypoDescender += DELTA
     OS/2.usWinAscent += DELTA, OS/2.usWinDescent = max(0, usWinDescent - DELTA)
   可用 --y-shift <整数> 覆盖 DELTA 二次微调。
3. 数字保持现有高度，宽度按原始 71% 居中，冒号单独取 60%，为 HUD 末位留出空隙。
   gasp 表为全字号启用灰度平滑与对称平滑，避免小字退回单色。
4. 越界轮廓最小纵向归一化（仅超出 usWin 安全窗口的冷门字形；常用汉字/数字/标点零缩放）。
5. name 表家族名改为 Shiwei Pearl SC / Shiwei Pearl SC SemiBold（XML/系统字体注册一致）。

用法：
  python scripts/build_shiwei_pearl_font.py
  python scripts/build_shiwei_pearl_font.py --y-shift 64 --digit-scale 0.88
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

from fontTools.ttLib import TTFont, newTable
from fontTools.ttLib.tables._n_a_m_e import NameRecord

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from core import fonts  # noqa: E402

DEFAULT_SRC = Path(r"D:\code\POE2\字体\狮尾珍珠完全体.ttf")
DEFAULT_DIGIT_SCALE = 0.71
COLON_SCALE = 0.60
USE_TYPO_METRICS_BIT = 0x80

# 汉字样本：覆盖 UI 常用字、任务/地名与高笔画字
CJK_SAMPLE = (
    "安吉多里亚尼分解台通货宝石符文增幅碎片碑牌药剂遗物精华引路大仓警鹰藏赢"
    "设置过滤器音效物价赛季地图天赋技能装备背包仓库確認關閉開啟"
    "生命魔力混沌闪电火焰冰霜抗性精魂暴击伤害移动速度攻击施法技能等级"
)
LATIN_SAMPLE = "AHxgjpqy"
PUNCT_SAMPLE = "（）：；【】—/"
DIGIT_CHARS = "0123456789:"
CLOCK_SAMPLES = ("00:00", "20:58", "23:58", "22:13")
COMMON_SAMPLE = (
    "中文游戏时间血球时钟测试设置过滤器音效物价赛季地图天赋技能装备背包仓库"
    "繁體字體龍鷹體驗選擇確認關閉開啟設定過濾器音效物價賽季地圖天賦技能裝備"
    "，。、！？…—《》“”‘’"
)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def read_metrics(font: TTFont) -> dict:
    upm = int(font["head"].unitsPerEm)
    hhea = font["hhea"]
    os2 = font["OS/2"]
    return {
        "upm": upm,
        "hhea": {"ascent": int(hhea.ascent), "descent": int(hhea.descent), "lineGap": int(hhea.lineGap)},
        "os2_typo": {
            "ascender": int(os2.sTypoAscender),
            "descender": int(os2.sTypoDescender),
            "lineGap": int(os2.sTypoLineGap),
        },
        "os2_win": {"ascent": int(os2.usWinAscent), "descent": int(os2.usWinDescent)},
        "fsSelection": hex(int(os2.fsSelection)),
        "use_typo_metrics": bool(os2.fsSelection & USE_TYPO_METRICS_BIT),
        "usWeightClass": int(os2.usWeightClass),
        "os2_version": int(os2.version),
    }


def glyph_bounds(font: TTFont, ch: str) -> dict | None:
    cmap = font.getBestCmap()
    gname = cmap.get(ord(ch))
    if not gname or "glyf" not in font:
        return None
    gl = font["glyf"][gname]
    if getattr(gl, "numberOfContours", 0) == 0:
        return None
    adv, lsb = font["hmtx"].metrics[gname]
    return {
        "char": ch, "glyph": gname, "advance": int(adv), "lsb": int(lsb),
        "xMin": int(gl.xMin), "xMax": int(gl.xMax), "yMin": int(gl.yMin), "yMax": int(gl.yMax),
        "center": round((int(gl.yMin) + int(gl.yMax)) / 2.0, 2),
    }


def sample_cjk_stats(font: TTFont) -> dict:
    cmap = font.getBestCmap()
    glyf = font["glyf"]
    centers, ymins, ymaxs = [], [], []
    missing = []
    for ch in CJK_SAMPLE:
        g = cmap.get(ord(ch))
        if not g:
            missing.append(ch)
            continue
        gl = glyf[g]
        if getattr(gl, "numberOfContours", 0) == 0:
            continue
        ymin, ymax = int(gl.yMin), int(gl.yMax)
        centers.append((ymin + ymax) / 2.0)
        ymins.append(ymin)
        ymaxs.append(ymax)
    if not centers:
        raise ValueError("无法计算汉字视觉中心：字体缺少 CJK 样本字形")
    return {
        "count": len(centers),
        "missing": "".join(missing),
        "center_avg": round(sum(centers) / len(centers), 2),
        "center_min": round(min(centers), 2),
        "center_max": round(max(centers), 2),
        "yMin_avg": round(sum(ymins) / len(ymins), 2),
        "yMax_avg": round(sum(ymaxs) / len(ymaxs), 2),
    }


def digit_stats(font: TTFont) -> dict:
    cmap = font.getBestCmap()
    hmtx = font["hmtx"]
    out = {}
    for ch in DIGIT_CHARS:
        g = cmap.get(ord(ch))
        if not g:
            out[ch] = None
            continue
        adv, lsb = hmtx.metrics[g]
        gl = font["glyf"][g]
        out[ch] = {
            "glyph": g, "advance": int(adv), "lsb": int(lsb),
            "xMin": int(gl.xMin), "xMax": int(gl.xMax), "width": int(gl.xMax) - int(gl.xMin),
        }
    clocks = {}
    for text in CLOCK_SAMPLES:
        units = sum(int(hmtx[cmap[ord(c)]][0]) for c in text)
        clocks[text] = {"units": units, "em": round(units / int(font["head"].unitsPerEm), 4)}
    return {"chars": out, "clocks": clocks}


def rewrite_name_table(font: TTFont, *, family: str, family_zh: str, subfamily: str,
                       subfamily_zh: str, full: str, full_zh: str, ps_name: str,
                       typo_family: str, typo_family_zh: str, typo_subfamily: str,
                       version_str: str) -> None:
    name = font["name"]
    en_map = {
        1: family, 2: subfamily, 3: f"{full}; {version_str}", 4: full, 5: version_str,
        6: ps_name, 16: typo_family, 17: typo_subfamily,
    }
    zh_map = {
        1: family_zh, 2: subfamily_zh, 3: f"{full_zh} {subfamily_zh}", 4: full_zh,
        16: typo_family_zh, 17: typo_subfamily,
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


def scale_digit_glyphs(font: TTFont, scale: float) -> dict:
    """收窄 0-9 与 ':' 的水平 advance 与轮廓 X（在新字宽内居中，缩短字高并留出下沿）。"""
    cmap = font.getBestCmap()
    glyf = font["glyf"]
    hmtx = font["hmtx"]
    changed = {}
    for ch in DIGIT_CHARS:
        gname = cmap.get(ord(ch))
        if not gname:
            raise ValueError(f"字体缺少字符 {ch!r}")
        gl = glyf[gname]
        if getattr(gl, "numberOfContours", 0) == -1:
            raise ValueError(f"数字/冒号字形 {gname} 为复合字形，暂不支持水平缩放")
        old_adv, old_lsb = hmtx.metrics[gname]
        x_scale = COLON_SCALE if ch == ":" else scale
        new_adv = max(1, int(round(old_adv * x_scale)))
        coords = gl.coordinates
        cx = (gl.xMin + gl.xMax) / 2.0
        for i in range(len(coords)):
            x, y = coords[i]
            # 旧实现绕原字宽中心缩放，最右轮廓可越过新字宽。
            coords[i] = (round(new_adv / 2 + (x - cx) * x_scale), round(0.84 * y + 85))
        gl.recalcBounds(glyf)
        if gl.xMin < 0 or gl.xMax > new_adv:
            raise ValueError(f"{ch} 超出字宽")
        new_lsb = int(gl.xMin) if getattr(gl, "numberOfContours", 0) != 0 else 0
        hmtx.metrics[gname] = (new_adv, new_lsb)
        changed[ch] = {
            "glyph": gname,
            "old_advance": int(old_adv), "new_advance": int(new_adv),
            "old_lsb": int(old_lsb), "new_lsb": int(new_lsb),
            "old_xMin": int(old_lsb), "new_xMin": int(gl.xMin),
            "new_xMax": int(gl.xMax), "new_width": int(gl.xMax) - int(gl.xMin),
        }
    # 同步 hhea 横向全局度量
    hhea = font["hhea"]
    metrics = list(hmtx.metrics.values())
    hhea.advanceWidthMax = max(int(m[0]) for m in metrics)
    hhea.minLeftSideBearing = min(int(m[1]) for m in metrics)
    hhea.minRightSideBearing = min(int(m[0]) - int(m[1]) for m in metrics)
    return changed


def build_variant(src: Path, out_path: Path, *, expect_semibold: bool, y_shift: int | None,
                  digit_scale: float) -> dict:
    t0 = time.time()
    src_bytes = src.read_bytes()
    font = TTFont(str(src), recalcTimestamp=False)
    if "glyf" not in font:
        raise ValueError(f"源字体不是 TrueType(glyf)：{src}")
    if "CFF " in font:
        raise ValueError(f"源字体不应包含 CFF：{src}")
    if int(font["head"].unitsPerEm) != 1000:
        raise ValueError(f"源字体 UPEM 非 1000：{font['head'].unitsPerEm}")

    before = {
        "metrics": read_metrics(font),
        "cjk": sample_cjk_stats(font),
        "digits": digit_stats(font),
        "glyphs": int(font["maxp"].numGlyphs),
    }
    upm = int(font["head"].unitsPerEm)
    os2 = font["OS/2"]
    hhea = font["hhea"]

    # 精确下移量：汉字视觉中心 - 当前 win 行框中心（POE2 名牌/黑框按 win 行框垂直居中）
    win_center = (int(os2.usWinAscent) - int(os2.usWinDescent)) / 2.0
    computed_delta = int(round(before["cjk"]["center_avg"] - win_center))
    delta = int(y_shift) if y_shift is not None else computed_delta

    # 1) 垂直度量下移（保持 hhea / typo 总行高不变）
    hhea_before = (int(hhea.ascent), int(hhea.descent), int(hhea.lineGap))
    hhea.ascent = hhea_before[0] + delta
    hhea.descent = hhea_before[1] + delta
    typo_before = (int(os2.sTypoAscender), int(os2.sTypoDescender), int(os2.sTypoLineGap))
    os2.sTypoAscender = typo_before[0] + delta
    os2.sTypoDescender = typo_before[1] + delta
    win_asc_before, win_desc_before = int(os2.usWinAscent), int(os2.usWinDescent)
    os2.usWinAscent = win_asc_before + delta
    os2.usWinDescent = max(0, win_desc_before - delta)
    win_asc = int(os2.usWinAscent)
    win_desc = int(os2.usWinDescent)

    # 2) 数字/冒号水平收窄
    digit_change = scale_digit_glyphs(font, digit_scale)

    # 3) 越界轮廓统计（只做诊断，不缩放字形：GDI/DirectWrite 不按 win 度量裁切轮廓，
    #    若强行缩放会把 j/p/q/y 等常用拉丁下伸部与括号/竖线明显压扁）
    glyf = font["glyf"]
    norm_applied = []
    for gname in list(font.getGlyphOrder()):
        gl = glyf[gname]
        if getattr(gl, "numberOfContours", 0) == 0:
            continue
        ymax, ymin = int(gl.yMax), int(gl.yMin)
        if ymax <= win_asc and ymin >= -win_desc:
            continue
        norm_applied.append({
            "glyph": gname, "yMin": ymin, "yMax": ymax,
            "composite": bool(gl.isComposite()),
        })

    # 4) OS/2 升级 v4 + USE_TYPO_METRICS
    cmap = font.getBestCmap()
    x_glyph = glyf.get(cmap.get(ord("x"), "")) if cmap.get(ord("x")) else None
    h_glyph = glyf.get(cmap.get(ord("H"), "")) if cmap.get(ord("H")) else None
    os2.sxHeight = int(getattr(x_glyph, "yMax", 500) or 500) if x_glyph is not None else 500
    os2.sCapHeight = int(getattr(h_glyph, "yMax", 700) or 700) if h_glyph is not None else 700
    os2.version = 4
    os2.fsSelection = (int(os2.fsSelection) | USE_TYPO_METRICS_BIT | 0x40) & ~0x20
    os2.usDefaultChar = 0
    os2.usBreakChar = 32
    os2.usMaxContext = 0
    os2.usWeightClass = 600 if expect_semibold else 500

    # GASP_DOGRAY | GASP_SYMMETRIC_SMOOTHING。无指令字体不强制网格拟合。
    font["gasp"] = gasp = newTable("gasp")
    gasp.version = 1
    gasp.gaspRange = {0xFFFF: 0x000A}

    # 5) name 表家族名
    version_str = "Version 1.0.1; Shiwei Pearl SC (Swei XD Pearl CJK SC) POE2"
    if expect_semibold:
        rewrite_name_table(
            font,
            family="Shiwei Pearl SC SemiBold", family_zh="狮尾珍珠 SC SemiBold",
            subfamily="Regular", subfamily_zh="Regular",
            full="Shiwei Pearl SC SemiBold", full_zh="狮尾珍珠 SC SemiBold",
            ps_name="ShiweiPearlSC-SemiBold",
            typo_family="Shiwei Pearl SC", typo_family_zh="狮尾珍珠 SC",
            typo_subfamily="SemiBold", version_str=version_str,
        )
    else:
        rewrite_name_table(
            font,
            family="Shiwei Pearl SC", family_zh="狮尾珍珠 SC",
            subfamily="Regular", subfamily_zh="Regular",
            full="Shiwei Pearl SC", full_zh="狮尾珍珠 SC",
            ps_name="ShiweiPearlSC-Regular",
            typo_family="Shiwei Pearl SC", typo_family_zh="狮尾珍珠 SC",
            typo_subfamily="Regular", version_str=version_str,
        )

    font["maxp"].recalc(font)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = out_path.with_suffix(out_path.suffix + ".tmp")
    font.save(str(tmp_path))
    font.close()
    tmp_path.replace(out_path)

    out = TTFont(str(out_path), lazy=True)
    after = {
        "metrics": read_metrics(out),
        "cjk": sample_cjk_stats(out),
        "digits": digit_stats(out),
    }
    # 常用字/标点缺字与越界校验
    cmap_out = out.getBestCmap()
    missing = [ch for ch in (COMMON_SAMPLE + CJK_SAMPLE + LATIN_SAMPLE + PUNCT_SAMPLE + DIGIT_CHARS)
               if ord(ch) not in cmap_out]
    if missing:
        out.close()
        raise ValueError(f"产物缺字：{''.join(sorted(set(missing)))}")
    samples = {}
    for ch in "安吉多里亚尼分解台0123456789:AHxgy（）：；【】—/":
        b = glyph_bounds(out, ch)
        if b:
            samples[ch] = b
    # 常用汉字/数字/标点必须在 win 安全窗口内；拉丁下伸部(g/j/p/q/y)允许轻微溢出 win descent
    must_fit = [s for s in samples.values()
                if s["char"] not in "gjpqy|" and (s["yMax"] > win_asc or s["yMin"] < -win_desc)]
    if must_fit:
        out.close()
        raise ValueError(f"产物抽样字形越界：{must_fit}")
    out.close()

    # 产物校验
    v = fonts.validate_sarasa_ttf(out_path, expect_semibold=expect_semibold)
    info = {
        "file": out_path.name,
        "source_file": src.name,
        "source_size": len(src_bytes),
        "source_sha256": sha256_bytes(src_bytes),
        "size": out_path.stat().st_size,
        "sha256": sha256_bytes(out_path.read_bytes()),
        "before": before,
        "after": after,
        "delta": {
            "computed_from_cjk_vs_win_center": computed_delta,
            "applied_y_shift": delta,
            "upm_ratio": round(delta / upm, 4),
            "hhea_center_before": round((hhea_before[0] + hhea_before[1]) / 2.0, 2),
            "hhea_center_after": round((after["metrics"]["hhea"]["ascent"] + after["metrics"]["hhea"]["descent"]) / 2.0, 2),
            "win_center_before": round(win_center, 2),
            "win_center_after": round((after["metrics"]["os2_win"]["ascent"] - after["metrics"]["os2_win"]["descent"]) / 2.0, 2),
            "cjk_center_after_minus_win_center": round(after["cjk"]["center_avg"] - (after["metrics"]["os2_win"]["ascent"] - after["metrics"]["os2_win"]["descent"]) / 2.0, 2),
            "hhea_line_height_before": hhea_before[0] - hhea_before[1],
            "hhea_line_height_after": after["metrics"]["hhea"]["ascent"] - after["metrics"]["hhea"]["descent"],
        },
        "digit_scale": digit_scale,
        "colon_scale": COLON_SCALE,
        "digit_changes": digit_change,
        "clocks_before": before["digits"]["clocks"],
        "clocks_after": after["digits"]["clocks"],
        "out_of_win_glyph_count": len(norm_applied),
        "out_of_win_composite_count": sum(1 for x in norm_applied if x["composite"]),
        "out_of_win_samples": norm_applied[:12],
        "samples": samples,
        "validate_sarasa_ttf": {"ok": True, "families": v["families"]},
        "elapsed_s": round(time.time() - t0, 1),
    }
    return info


def main() -> int:
    ap = argparse.ArgumentParser(description="构建狮尾珍珠完全体 POE2 字体底板")
    ap.add_argument("--src", default=str(DEFAULT_SRC), help="源字体路径（只读）")
    ap.add_argument("--out-dir", default=str(ROOT / "assets" / "fonts"), help="输出目录")
    ap.add_argument("--y-shift", type=int, default=None,
                    help="垂直下移量（字体单位）；不传时按汉字视觉中心与 win 行框中心自动计算（约 +57）")
    ap.add_argument("--digit-scale", type=float, default=DEFAULT_DIGIT_SCALE,
                    help=f"数字 0-9 水平缩放比例（默认 {DEFAULT_DIGIT_SCALE}）")
    ap.add_argument("--report", default=str(ROOT / "reports" / "shiwei_pearl_metrics_2026_12_23.json"))
    ap.add_argument("--only", choices=("regular", "semibold"), default=None)
    args = ap.parse_args()

    src = Path(args.src)
    if not src.is_file():
        raise FileNotFoundError(f"源字体不存在：{src}")
    if not (0.5 <= args.digit_scale <= 1.0):
        raise ValueError("--digit-scale 必须在 0.5 ~ 1.0 之间")

    out_dir = Path(args.out_dir)
    jobs = []
    if args.only in (None, "regular"):
        jobs.append(("regular", out_dir / fonts.FONT_REG_FILENAME, False))
    if args.only in (None, "semibold"):
        jobs.append(("semibold", out_dir / fonts.FONT_SB_FILENAME, True))

    results = {}
    for key, dst, expect_sb in jobs:
        info = build_variant(src, dst, expect_semibold=expect_sb,
                             y_shift=args.y_shift, digit_scale=args.digit_scale)
        results[key] = info
        b, a = info["before"]["metrics"], info["after"]["metrics"]
        print(
            f"[OK] {dst.name}: {info['size']} B sha256={info['sha256']} "
            f"delta={info['delta']['applied_y_shift']} (computed {info['delta']['computed_from_cjk_vs_win_center']}) "
            f"hhea {b['hhea']['ascent']}/{b['hhea']['descent']} -> {a['hhea']['ascent']}/{a['hhea']['descent']} "
            f"typo {b['os2_typo']['ascender']}/{b['os2_typo']['descender']} -> {a['os2_typo']['ascender']}/{a['os2_typo']['descender']} "
            f"win {b['os2_win']['ascent']}/{b['os2_win']['descent']} -> {a['os2_win']['ascent']}/{a['os2_win']['descent']} "
            f"clock00:00 {info['clocks_before']['00:00']['units']} -> {info['clocks_after']['00:00']['units']} "
            f"out_of_win={info['out_of_win_glyph_count']} elapsed={info['elapsed_s']}s",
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
            "generated_by": "scripts/build_shiwei_pearl_font.py",
            "source": str(src),
            "source_sha256": sha256_bytes(src.read_bytes()),
            "y_shift_arg": args.y_shift,
            "digit_scale": args.digit_scale,
            "targets": prev,
        }, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print(f"report written: {report_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

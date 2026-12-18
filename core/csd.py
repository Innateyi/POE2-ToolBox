"""
通用安全 .csd (UTF-16LE + BOM + CRLF) 块解析、动态补齐与审计引擎。
- 严格按 `description` 的 stat key 匹配
- 仅在缺失有效中文 `lang "Traditional Chinese"` 块时才补齐，绝不覆盖新版已有中文
"""
from __future__ import annotations

import re
from typing import Any

from . import config

_DESC_START_RE = re.compile(r"^(?:description|no_description)(?:$|\s)")
_DESC_HEADER_RE = re.compile(r"^description(?:$|\s)")
_NO_DESC_HEADER_RE = re.compile(r"^no_description\s")


def has_cjk(text: str) -> bool:
    return config.has_cjk(text)


def decode_csd(raw: bytes) -> str:
    if raw.startswith(b"\xff\xfe"):
        return raw[2:].decode("utf-16-le")
    if raw.startswith(b"\xfe\xff"):
        return raw[2:].decode("utf-16-be")
    if raw.startswith(b"\xef\xbb\xbf"):
        return raw[3:].decode("utf-8")
    # 无 BOM 时通过空字节密度区分 UTF-16LE 与 UTF-8，避免偶数长度 UTF-8 被误解为乱码 UTF-16LE
    if len(raw) >= 4 and len(raw) % 2 == 0 and raw.count(0) > len(raw) // 6:
        try:
            return raw.decode("utf-16-le")
        except UnicodeDecodeError:
            pass
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("utf-16-le", errors="replace")


def encode_csd(text: str) -> bytes:
    """编码为 POE2 标准 UTF-16LE + BOM + CRLF 格式。"""
    norm = text.replace("\r\n", "\n").replace("\r", "\n").replace("\n", "\r\n")
    return b"\xff\xfe" + norm.encode("utf-16-le")


def split_csd_sections(text: str) -> list[dict[str, Any]]:
    lines = text.splitlines()
    sections: list[dict[str, Any]] = []
    i = 0
    n = len(lines)

    hdr: list[str] = []
    while i < n:
        st = lines[i].strip()
        if _DESC_START_RE.match(st):
            break
        hdr.append(lines[i])
        i += 1
    if hdr:
        sections.append({"type": "header", "lines": hdr})

    while i < n:
        st = lines[i].strip()
        if _NO_DESC_HEADER_RE.match(st):
            sections.append({"type": "no_description", "key": st, "lines": [lines[i]]})
            i += 1
            continue
        if _DESC_HEADER_RE.match(st):
            desc_hdr = lines[i]
            i += 1
            if i >= n:
                # 保留文件末尾孤立的 description 行，避免静默丢弃
                sections.append({"type": "header", "lines": [desc_hdr]})
                break
            key_line = lines[i]
            key = key_line.strip()
            i += 1
            en_lines: list[str] = []
            lang_blocks: list[tuple[str, list[str]]] = []
            cur_lang: str | None = None
            cur_lines: list[str] = []
            while i < n:
                st2 = lines[i].strip()
                if _DESC_START_RE.match(st2):
                    break
                m = re.match(r'^\s*lang\s+"([^"]+)"\s*$', lines[i])
                if m:
                    if cur_lang is not None:
                        lang_blocks.append((cur_lang, cur_lines))
                    cur_lang = m.group(1)
                    cur_lines = []
                else:
                    if cur_lang is None:
                        en_lines.append(lines[i])
                    else:
                        cur_lines.append(lines[i])
                i += 1
            if cur_lang is not None:
                lang_blocks.append((cur_lang, cur_lines))
            sections.append({
                "type": "description",
                "header": desc_hdr,
                "key": key,
                "key_line": key_line,
                "en_lines": en_lines,
                "lang_blocks": lang_blocks,
            })
        else:
            if sections and sections[-1]["type"] in ("no_description", "header"):
                sections[-1]["lines"].append(lines[i])
            else:
                sections.append({"type": "header", "lines": [lines[i]]})
            i += 1
    return sections


def render_csd_sections(sections: list[dict[str, Any]]) -> str:
    out: list[str] = []
    for sec in sections:
        if sec["type"] in ("header", "no_description"):
            out.extend(sec["lines"])
        else:
            out.append(sec["header"])
            out.append(sec["key_line"])
            out.extend(sec["en_lines"])
            for lang_name, llines in sec["lang_blocks"]:
                out.append(f'\tlang "{lang_name}"')
                out.extend(llines)
    return "\n".join(out) + "\n"


def get_lang_lines(sec: dict[str, Any], lang_name: str) -> list[str] | None:
    for ln, ll in sec["lang_blocks"]:
        if ln == lang_name:
            return ll
    return None


def set_lang_lines(sec: dict[str, Any], lang_name: str, new_lines: list[str]) -> None:
    for idx, (ln, old_ll) in enumerate(sec["lang_blocks"]):
        if ln == lang_name:
            # 保留原有末尾空行分隔
            trailing = []
            for tail in reversed(old_ll):
                if tail == "":
                    trailing.append("")
                else:
                    break
            sec["lang_blocks"][idx] = (lang_name, list(new_lines) + trailing)
            return
    # 新增语言块时，将前一个末尾语言块的尾部空行转移到新块末尾，保持块间空行格式一致
    trailing_blanks: list[str] = []
    if sec["lang_blocks"]:
        prev_lang, prev_lines = sec["lang_blocks"][-1]
        trimmed = list(prev_lines)
        while trimmed and trimmed[-1] == "":
            trailing_blanks.append(trimmed.pop())
        sec["lang_blocks"][-1] = (prev_lang, trimmed)
    sec["lang_blocks"].append((lang_name, list(new_lines) + trailing_blanks))


def clean_lang_lines(lines: list[str]) -> list[str]:
    res = [ln.rstrip() for ln in lines]
    while res and res[-1] == "":
        res.pop()
    return res


def patch_csd_missing_blocks(
    csd_bytes: bytes,
    key_to_tc_lines: dict[str, list[str]],
    *,
    copy_embedded_sc_to_tc: bool = True,
) -> tuple[bytes, dict[str, int]]:
    """
    动态补齐缺失的 Traditional Chinese 块：
    - 仅当当前块缺少有效中文 Traditional Chinese 时写入（绝不覆盖已有中文）
    - 优先按 key_to_tc_lines 规则库补齐，其次（可选）从同块内官方 Simplified Chinese 补齐
    """
    sections = split_csd_sections(decode_csd(csd_bytes))
    filled_from_rules = 0
    filled_from_sc = 0
    already_ok = 0

    for sec in sections:
        if sec["type"] != "description":
            continue
        k = sec["key"]
        cur_tc = get_lang_lines(sec, "Traditional Chinese")
        cur_has_cjk = bool(cur_tc) and any(has_cjk(ln) for ln in cur_tc)
        if cur_has_cjk:
            already_ok += 1
            continue

        if k in key_to_tc_lines:
            set_lang_lines(sec, "Traditional Chinese", clean_lang_lines(key_to_tc_lines[k]))
            filled_from_rules += 1
            continue

        if copy_embedded_sc_to_tc:
            osc = get_lang_lines(sec, "Simplified Chinese")
            if osc and any(has_cjk(ln) for ln in osc):
                set_lang_lines(sec, "Traditional Chinese", clean_lang_lines(osc))
                filled_from_sc += 1

    modified = (filled_from_rules + filled_from_sc) > 0
    out_bytes = encode_csd(render_csd_sections(sections)) if modified else csd_bytes
    return out_bytes, {
        "filled_from_rules": filled_from_rules,
        "filled_from_sc": filled_from_sc,
        "already_ok": already_ok,
    }


_QUOTED_STR_RE = re.compile(r'"((?:[^"\\]|\\.)*)"')
_PLACEHOLDER_ONLY_STRIP_RE = re.compile(r"\{\d+[^}]*\}|<<[^>]*>>|<[^>]+>")
_HAS_EN_WORD_RE = re.compile(r"[A-Za-z]{2,}")


def _en_block_needs_translation(en_lines: list[str]) -> bool:
    """判断英文原块是否包含真实可翻译英文文本（排除纯 "{0}" 数值/索引占位块）。"""
    for ln in en_lines:
        for q in _QUOTED_STR_RE.findall(ln):
            cleaned = _PLACEHOLDER_ONLY_STRIP_RE.sub("", q).strip()
            if _HAS_EN_WORD_RE.search(cleaned):
                return True
    return False


def audit_csd_missing_tc(csd_bytes: bytes) -> dict[str, Any]:
    """只读审计单个 .csd 文件中缺失 Traditional Chinese 的 description 块。"""
    sections = split_csd_sections(decode_csd(csd_bytes))
    total = 0
    missing_keys: list[str] = []
    missing_but_has_sc: list[str] = []

    for sec in sections:
        if sec["type"] != "description":
            continue
        if not _en_block_needs_translation(sec["en_lines"]):
            continue
        total += 1
        cur_tc = get_lang_lines(sec, "Traditional Chinese")
        if not (cur_tc and any(has_cjk(ln) for ln in cur_tc)):
            missing_keys.append(sec["key"])
            osc = get_lang_lines(sec, "Simplified Chinese")
            if osc and any(has_cjk(ln) for ln in osc):
                missing_but_has_sc.append(sec["key"])

    return {
        "total_blocks": total,
        "missing_tc_count": len(missing_keys),
        "missing_tc_has_sc_count": len(missing_but_has_sc),
        "missing_keys": missing_keys[:20],
    }

"""
通用安全 .datc64 解析与编辑引擎（跨版本零硬编码行号）：
- 只向字符串堆尾追加 UTF-16LE（2 字节对齐，结尾补 00 00 00 00）并更新行内指针
- 绝不改变 row_count、row_size 或任何非字符串数值/逻辑列
- 严防将空数组游标 (count=0, heap_cursor) 误判为字符串指针
- 支持跨版本动态修复：第1~6章永久奖励地图钉、sanctumroomtypes 4元组数组、常见漏译词条补译
"""
from __future__ import annotations

import re
import struct
from typing import Any

from . import config


def has_cjk(text: str) -> bool:
    return config.has_cjk(text)


def parse_datc64(data: bytes) -> tuple[int, int, int]:
    """返回 (row_count, row_size, separator_offset)，兼容固定行体中偶现 0xBB*8 的情况。"""
    if len(data) < 12:
        raise ValueError("datc64 数据过短")
    rc, = struct.unpack_from("<I", data, 0)
    search_pos = 4
    first_sep = -1
    zero_len_sep = -1
    while True:
        sep = data.find(b"\xbb" * 8, search_pos)
        if sep == -1:
            break
        if first_sep == -1:
            first_sep = sep
        table_bytes = sep - 4
        if rc == 0:
            return 0, 0, sep
        if table_bytes == 0:
            zero_len_sep = sep
        elif table_bytes % rc == 0:
            return rc, table_bytes // rc, sep
        search_pos = sep + 1
    if zero_len_sep != -1:
        return rc, 0, zero_len_sep
    if first_sep == -1:
        raise ValueError("datc64 缺少 0xBB*8 分隔符")
    raise ValueError(f"datc64 表体字节数 {first_sep - 4} 不能被行数 {rc} 整除")


def read_u16_str(data: bytes, sep: int, heap_offset: int, *, max_chars: int = 16384) -> str | None:
    """
    安全读取 datc64 堆中的 UTF-16LE 以空字符结尾的字符串。
    若指针越界、未对齐或包含非法代理项，返回 None（绝不抛异常污染扫描）。
    """
    heap_len = len(data) - sep
    if heap_offset < 8 or heap_offset % 2 != 0 or heap_offset + 2 > heap_len:
        return None
    start = sep + heap_offset
    limit = min(len(data), start + max_chars * 2 + 2)
    pos = start
    while pos + 2 <= limit:
        if data[pos] == 0 and data[pos + 1] == 0:
            raw = data[start:pos]
            try:
                text = raw.decode("utf-16-le")
            except UnicodeDecodeError:
                return None
            if any(0xD800 <= ord(c) <= 0xDFFF for c in text):
                return None
            return text
        pos += 2
    return None


def _is_printable_text(s: str) -> bool:
    return bool(s) and all((ord(ch) >= 0x20 and ord(ch) != 0x7F) or ch in ("\r", "\n", "\t") for ch in s)


def looks_like_empty_array_cursor(data: bytes, rc: int, rl: int, sep: int, col: int) -> bool:
    """
    精确检测列 col 是否其实是前一个 16 字节数组字段 (count=u64 at col-8, ptr=u64 at col) 的高半部：
    - 若存在任意行 (1 <= cnt <= 1024, ptr 指向堆内数组) 且该行 ptr 处并非 >=2 字符的可读文本
      （例如 64 位整数/行键数组的前 8 字节呈 `xx xx 00 00 00 00 00 00`，解成单字或 None），判定为数组列；
    - 若全列均为 (cnt == 0, ptr 指向堆) 且不存在任何 >=2 字符的可读文本，判定为空数组游标列；
    - 若前 8 字节恒为 0 但本列指向真实 >=2 字符的可读字符串（如 gemeffects/queststates/kiosk 等），放行不误杀！
    """
    if col < 8 or col + 8 > rl or rc == 0:
        return False
    heap_len = len(data) - sep
    zero_count_with_cursor = 0
    aliased_zero_cursor = 0
    zero_cursor_non_text = 0
    nonzero_array_like = 0
    readable_multichar_strings = 0
    sample_rows = min(rc, 200)

    for r in range(sample_rows):
        row_start = 4 + r * rl
        base = row_start + (col - 8)
        cnt, ptr = struct.unpack_from("<QQ", data, base)
        s = read_u16_str(data, sep, ptr, max_chars=4096) if (8 <= ptr < heap_len) else None
        is_real_text = (s is not None and len(s) >= 2 and _is_printable_text(s))
        if is_real_text:
            readable_multichar_strings += 1

        if cnt == 0 and 8 <= ptr <= heap_len:
            zero_count_with_cursor += 1
            if ptr > 8 and s != "":
                if not is_real_text:
                    zero_cursor_non_text += 1
                ptr_bytes = data[row_start + col : row_start + col + 8]
                row_slice = data[row_start : row_start + rl]
                first_hit = row_slice.find(ptr_bytes)
                if first_hit != -1 and (first_hit != col or row_slice.find(ptr_bytes, col + 1) != -1):
                    aliased_zero_cursor += 1
        elif 1 <= cnt <= 1024 and 8 <= ptr and ptr + cnt * 8 <= heap_len:
            # 排除两个相邻空字符串列同时指向堆内空串偏移（如 cnt==ptr==166 且 s==""）
            if s == "" and (cnt == ptr or (cnt >= 8 and cnt % 2 == 0 and read_u16_str(data, sep, cnt, max_chars=4) == "")):
                continue
            if not is_real_text:
                nonzero_array_like += 1

    # 1. 存在明确的 (小整数 count >= 1, 指向非文本数组数据)，且该列其他行主要是空数组或数组行 -> 确认为数组列
    if nonzero_array_like >= 1 and (nonzero_array_like + zero_count_with_cursor) >= max(2, sample_rows // 3):
        return True
    # 2. 空数组游标与同行其他列指针高频重叠且至少出现非文本/数组二进制目标（如全空数组列 acts col 69/85）
    #    正常字符串列即便发生同文本指针共享（如 queststates/ritualrunetypes），每行均指向合法文本，绝不会指向二进制数组
    if aliased_zero_cursor >= max(3, sample_rows // 3) and zero_cursor_non_text >= 1:
        return True
    # 3. 全列大量 (count=0, ptr=有效堆偏移) 且完全没有正常多字符文本 -> 纯空数组游标列
    if zero_count_with_cursor >= max(5, sample_rows // 3) and readable_multichar_strings == 0:
        return True
    return False


class DatC64Editor:
    """严格保结构 .datc64 安全编辑器：仅在堆尾追加 UTF-16LE 字符串并更新指针。"""

    def __init__(self, data: bytes, name: str = "table.datc64"):
        self.name = name
        self.rc, self.rl, self.sep = parse_datc64(data)
        self.table = bytearray(data[: self.sep])
        self.heap = bytearray(data[self.sep :])
        if len(self.heap) % 2 == 1:
            self.heap.append(0)
        if len(self.heap) < 12 or self.heap[-4:] != b"\x00\x00\x00\x00":
            self.heap.extend(b"\x00\x00\x00\x00")
        self._str_cache: dict[str, int] = {}
        self.edits_applied = 0

    def get_str(self, row: int, col: int) -> str:
        if not (0 <= row < self.rc and 0 <= col <= self.rl - 8):
            raise IndexError(f"{self.name}: OOB row={row}, col={col}")
        off, = struct.unpack_from("<Q", self.table, 4 + row * self.rl + col)
        val = read_u16_str(self.heap, 0, off)
        return val if val is not None else ""

    def _alloc_str(self, text: str) -> int:
        if text == "" and len(self.heap) >= 12 and self.heap[8:12] == b"\x00\x00\x00\x00":
            return 8
        if text in self._str_cache:
            return self._str_cache[text]
        if len(self.heap) % 2 == 1:
            self.heap.append(0)
        off = len(self.heap)
        self.heap.extend(text.encode("utf-16-le"))
        self.heap.extend(b"\x00\x00\x00\x00")
        self._str_cache[text] = off
        return off

    def set_str(self, row: int, col: int, new_text: str) -> bool:
        if not (0 <= row < self.rc and 0 <= col <= self.rl - 8):
            raise IndexError(f"{self.name}: OOB row={row}, col={col}")
        cur = self.get_str(row, col)
        if cur == new_text:
            return False
        off = self._alloc_str(new_text)
        struct.pack_into("<Q", self.table, 4 + row * self.rl + col, off)
        self.edits_applied += 1
        return True

    def get_str_array(self, row: int, col: int) -> list[str] | None:
        if not (0 <= row < self.rc and 0 <= col <= self.rl - 16):
            return None
        cnt, arr_off = struct.unpack_from("<QQ", self.table, 4 + row * self.rl + col)
        if cnt > 64 or arr_off < 8 or arr_off + cnt * 8 > len(self.heap):
            return None
        items: list[str] = []
        for i in range(cnt):
            s_off, = struct.unpack_from("<Q", self.heap, arr_off + i * 8)
            s = read_u16_str(self.heap, 0, s_off)
            if s is None:
                return None
            items.append(s)
        return items

    def set_str_array(self, row: int, col: int, items: list[str]) -> bool:
        if not (0 <= row < self.rc and 0 <= col <= self.rl - 16):
            raise IndexError(f"{self.name}: OOB array row={row}, col={col}")
        ptrs = [self._alloc_str(s) for s in items]
        while len(self.heap) % 8 != 0:
            self.heap.append(0)
        arr_off = len(self.heap)
        for p in ptrs:
            self.heap.extend(struct.pack("<Q", p))
        self.heap.extend(b"\x00\x00\x00\x00")
        struct.pack_into("<QQ", self.table, 4 + row * self.rl + col, len(items), arr_off)
        self.edits_applied += 1
        return True

    def to_bytes(self) -> bytes:
        out = bytes(self.table) + bytes(self.heap)
        # 严格校验输出结构未变
        rc2, rl2, sep2 = parse_datc64(out)
        if rc2 != self.rc or rl2 != self.rl or sep2 != self.sep:
            raise RuntimeError(f"{self.name}: 写入后表结构发生异常变化！")
        return out


# =============================================================================
# 跨版本动态列定位工具（零硬编码行号）
# =============================================================================
def is_valid_u16_string_start(data: bytes, sep: int, heap_len: int, off: int) -> bool:
    """
    判断指针 off 是否为字符串堆内合法的 UTF-16LE 字符串起始边界：
    - 2 字节对齐、位于堆内且落在 8 字节堆头之后
    - 指向堆开头（off == 8）或紧邻前一个 UTF-16LE 字符串的 `\\x00\\x00` 终止符
    """
    if off < 8 or off % 2 != 0 or off + 2 > heap_len:
        return False
    if off == 8:
        return True
    return data[sep + off - 2] == 0 and data[sep + off - 1] == 0


def find_string_col_by_anchors(
    data: bytes,
    anchors: set[str],
    preferred_col: int | None = None,
    min_hits: int = 1,
    *,
    strict_aligned: bool = False,
) -> int | None:
    """
    通过英文锚点字符串动态定位 .datc64 中的字符串列偏移。
    优先验证 preferred_col，若列偏移在大更新后漂移则扫描全行宽自动重定位。
    strict_aligned=True 时（无 EN 表可交叉校验的 TC 表扫描），回退候选列必须满足
    >= 90% 的行均为合法 UTF-16LE 字符串起始边界指针，杜绝把非对齐字节偏移误判为字符串列。
    """
    rc, rl, sep = parse_datc64(data)
    if rc == 0 or rl < 8 or not anchors:
        return None
    heap_len = len(data) - sep

    def count_hits(col: int) -> int:
        if col < 0 or col + 8 > rl:
            return 0
        if looks_like_empty_array_cursor(data, rc, rl, sep, col):
            return 0
        hits = 0
        for r in range(rc):
            off, = struct.unpack_from("<Q", data, 4 + r * rl + col)
            val = read_u16_str(data, sep, off)
            if val in anchors:
                hits += 1
        return hits

    def aligned_boundary_ratio(col: int) -> float:
        """整列中「合法 UTF-16LE 字符串起始边界指针」的行占比。"""
        valid = 0
        for r in range(rc):
            off, = struct.unpack_from("<Q", data, 4 + r * rl + col)
            if is_valid_u16_string_start(data, sep, heap_len, off):
                valid += 1
        return valid / float(rc)

    if preferred_col is not None and preferred_col + 8 <= rl:
        if (not strict_aligned or aligned_boundary_ratio(preferred_col) >= 0.9) and count_hits(preferred_col) >= min_hits:
            return preferred_col

    # 大表提速：先抽样前 64 行预筛包含合法 UTF-16LE 指针的候选列，避免全行宽 × 万行暴力扫描
    sample_n = min(rc, 64)
    candidate_cols: list[int] = []

    for col in range(0, rl - 7):
        if col == preferred_col:
            continue
        if strict_aligned and aligned_boundary_ratio(col) < 0.9:
            continue
        valid_ptr_seen = False
        for r in range(sample_n):
            off, = struct.unpack_from("<Q", data, 4 + r * rl + col)
            if 8 <= off < heap_len and off % 2 == 0:
                if read_u16_str(data, sep, off, max_chars=256) is not None:
                    valid_ptr_seen = True
                    break
        if valid_ptr_seen:
            candidate_cols.append(col)

    best_col: int | None = None
    best_hits = 0
    for col in candidate_cols:
        h = count_hits(col)
        if h > best_hits:
            best_hits = h
            best_col = col
    return best_col if best_hits >= min_hits else None


def inspect_sanctum_room_types(
    tc_bytes: bytes,
    en_bytes: bytes | None = None,
) -> dict[str, Any]:
    """检测 sanctumroomtypes.datc64 是否存在单元素逗号折叠 Bug。"""
    rc, rl, sep = parse_datc64(tc_bytes)
    candidate_cols: list[int] = []
    if 60 + 16 <= rl:
        candidate_cols.append(60)
    for col in range(0, rl - 15):
        if col not in candidate_cols:
            candidate_cols.append(col)

    detected_col: int | None = None
    collapsed_rows: list[int] = []
    healthy_four_rows: list[int] = []
    ed = DatC64Editor(tc_bytes, "sanctumroomtypes.datc64")

    for col in candidate_cols:
        c_rows: list[int] = []
        h_rows: list[int] = []
        valid_rows = 0
        for r in range(rc):
            arr = ed.get_str_array(r, col)
            if arr is None:
                continue
            if len(arr) == 4 and all(bool(x.strip()) for x in arr):
                h_rows.append(r)
                valid_rows += 1
            elif len(arr) == 1:
                parts = [p.strip() for p in re.split(r"[,，]", arr[0]) if p.strip()]
                if len(parts) == 4:
                    c_rows.append(r)
                    valid_rows += 1
        if valid_rows >= max(4, rc // 2):
            detected_col = col
            collapsed_rows = c_rows
            healthy_four_rows = h_rows
            break

    # 若提供英文原表，交叉校验该列在英文表中确为 4 元组数组
    en_confirmed = False
    if detected_col is not None and en_bytes is not None:
        try:
            en_ed = DatC64Editor(en_bytes, "sanctumroomtypes.en")
            if detected_col + 16 <= en_ed.rl:
                en_four = sum(
                    1 for r in range(en_ed.rc)
                    if (arr := en_ed.get_str_array(r, detected_col)) is not None and len(arr) == 4
                )
                en_confirmed = en_four >= max(4, en_ed.rc // 2)
        except Exception:
            en_confirmed = False

    return {
        "row_count": rc,
        "row_size": rl,
        "array_col": detected_col,
        "healthy_four_tuple_rows": len(healthy_four_rows),
        "collapsed_one_tuple_rows": len(collapsed_rows),
        "collapsed_row_indices": collapsed_rows,
        "needs_fix": len(collapsed_rows) > 0,
        "en_confirmed": en_confirmed,
        "compatible": detected_col is not None,
    }


def fix_sanctum_room_types(
    tc_bytes: bytes,
    en_bytes: bytes | None = None,
) -> tuple[bytes, dict[str, Any]]:
    """自动检测并将 sanctumroomtypes.datc64 中单元素逗号折叠数组修复回 4 元组数组。"""
    info = inspect_sanctum_room_types(tc_bytes, en_bytes)
    if not info["compatible"] or not info["needs_fix"]:
        return tc_bytes, {**info, "fixed_rows": 0}
    if en_bytes is not None and not info.get("en_confirmed"):
        return tc_bytes, {**info, "fixed_rows": 0, "skipped_reason": "英文原表未确认该列为 4 元组数组，已安全跳过"}

    col = int(info["array_col"])
    ed = DatC64Editor(tc_bytes, "sanctumroomtypes.datc64")
    fixed = 0
    for r in info["collapsed_row_indices"]:
        arr = ed.get_str_array(r, col)
        if not arr or len(arr) != 1:
            continue
        parts = [p.strip() for p in re.split(r"[,，]", arr[0]) if p.strip()]
        if len(parts) == 4:
            ed.set_str_array(r, col, parts)
            fixed += 1

    out = ed.to_bytes() if fixed > 0 else tc_bytes
    return out, {**info, "fixed_rows": fixed}


def apply_mappins_rewards(
    tc_bytes: bytes,
    en_bytes: bytes | None,
    rules: dict[str, Any],
) -> tuple[bytes, dict[str, Any]]:
    """
    跨版本动态补齐第 1~6 章永久奖励地图钉：
    - 严禁硬编码行号，全部按英文 ID 或英文原名动态匹配
    - 若目标地图钉已包含 `[<` 标签则跳过不重复叠加
    - 同步修复描述中的已知错字（如 全局护盾 -> 全局护甲）
    """
    rc_tc, rl_tc, sep_tc = parse_datc64(tc_bytes)
    ref_cols = rules.get("reference_columns", {})
    pins = rules.get("pins", [])
    pins_by_id = {p["id"]: p for p in pins if p.get("id")}
    pins_by_en = {}
    for p in pins:
        if p.get("en_name"):
            pins_by_en.setdefault(p["en_name"], p)

    # 确定 ID 列与名称列
    use_en = en_bytes is not None
    if use_en:
        rc_en, rl_en, sep_en = parse_datc64(en_bytes)
        if rc_en != rc_tc or rl_en != rl_tc:
            use_en = False

    scan_data = en_bytes if use_en else tc_bytes
    id_col = find_string_col_by_anchors(
        scan_data,
        set(pins_by_id.keys()),
        preferred_col=ref_cols.get("id", 0),
        min_hits=min(5, len(pins_by_id)),
        strict_aligned=not use_en,
    )
    if id_col is None:
        return tc_bytes, {
            "status": "skipped",
            "reason": "mappins.datc64 结构不兼容：无法定位英文 ID 列",
            "tagged_added": 0,
            "already_tagged": 0,
            "typo_fixed": 0,
        }

    if use_en:
        name_col = find_string_col_by_anchors(
            en_bytes,
            set(pins_by_en.keys()),
            preferred_col=ref_cols.get("name", 40),
            min_hits=min(5, len(pins_by_en)),
        )
    else:
        # 若没有英文表，验证 TC 名称列（优先参考偏移，检查能命中若干基础中文名或已带标签名）
        cn_anchors = {p["cn_base_name"] for p in pins if p.get("cn_base_name")} | {
            p["full_cn_name"] for p in pins if p.get("full_cn_name")
        }
        name_col = find_string_col_by_anchors(
            tc_bytes,
            cn_anchors,
            preferred_col=ref_cols.get("name", 40),
            min_hits=2,
            strict_aligned=True,
        )

    if name_col is None:
        return tc_bytes, {
            "status": "skipped",
            "reason": "mappins.datc64 结构不兼容：无法定位地图钉名称列",
            "tagged_added": 0,
            "already_tagged": 0,
            "typo_fixed": 0,
        }

    ed = DatC64Editor(tc_bytes, "mappins.datc64")
    tagged_added = 0
    already_tagged = 0
    typo_fixed = 0

    for r in range(rc_tc):
        pid = read_u16_str(scan_data, sep_en if use_en else sep_tc,
                           struct.unpack_from("<Q", scan_data, 4 + r * rl_tc + id_col)[0]) or ""
        rule = pins_by_id.get(pid)
        if rule is None and use_en:
            en_name = read_u16_str(en_bytes, sep_en,
                                   struct.unpack_from("<Q", en_bytes, 4 + r * rl_tc + name_col)[0]) or ""
            rule = pins_by_en.get(en_name)
        if rule is None:
            continue

        cur_name = ed.get_str(r, name_col)
        if not cur_name:
            continue
        if "[<" in cur_name:
            already_tagged += 1
            continue
        # 若当前仍是英文原名，使用官方简体全名；否则在现有中文名后追加奖励标签
        if not has_cjk(cur_name) and rule.get("full_cn_name"):
            new_name = rule["full_cn_name"]
        else:
            new_name = f"{cur_name}{rule['reward_tag']}"
        if ed.set_str(r, name_col, new_name):
            tagged_added += 1

    # 描述错字修复（动态定位包含旧错字的列，若行宽变动自动扫描重定位）
    preferred_flavour = int(ref_cols.get("flavour", 48))
    for fix in rules.get("typo_fixes", []):
        old_s = fix.get("old", "")
        new_s = fix.get("new", "")
        if not old_s or not new_s:
            continue
        candidate_fcols: list[int] = []
        if 0 <= preferred_flavour <= rl_tc - 8 and not looks_like_empty_array_cursor(tc_bytes, rc_tc, rl_tc, sep_tc, preferred_flavour):
            candidate_fcols.append(preferred_flavour)
        # 检查首选列是否命中 old_s；若未命中再扫描其他安全文本列
        target_fcol: int | None = None
        for c in candidate_fcols:
            if any(old_s in ed.get_str(r, c) for r in range(rc_tc)):
                target_fcol = c
                break
        if target_fcol is None:
            for c in range(0, rl_tc - 7):
                if c in (id_col, name_col, preferred_flavour):
                    continue
                if looks_like_empty_array_cursor(tc_bytes, rc_tc, rl_tc, sep_tc, c):
                    continue
                if any(old_s in ed.get_str(r, c) for r in range(rc_tc)):
                    target_fcol = c
                    break
        if target_fcol is not None:
            for r in range(rc_tc):
                cur = ed.get_str(r, target_fcol)
                if old_s in cur:
                    if ed.set_str(r, target_fcol, cur.replace(old_s, new_s)):
                        typo_fixed += 1

    out = ed.to_bytes() if ed.edits_applied > 0 else tc_bytes
    return out, {
        "status": "applied" if ed.edits_applied > 0 else "unchanged",
        "id_col": id_col,
        "name_col": name_col,
        "tagged_added": tagged_added,
        "already_tagged": already_tagged,
        "typo_fixed": typo_fixed,
    }


def apply_missing_translations(
    table_name: str,
    tc_bytes: bytes,
    en_bytes: bytes | None,
    table_rule: dict[str, Any],
) -> tuple[bytes, dict[str, Any]]:
    """
    跨版本动态补译常见漏译词条：
    - 仅当当前 TC 单元格值仍严格等于英文原串（且不含中文）时才回填官方简体译文！
    - 绝不覆盖新版游戏或新版汉化补丁已有中文。
    - 零硬编码行号，列偏移通过英文锚点动态确认。
    """
    entries = table_rule.get("entries", [])
    if not entries:
        return tc_bytes, {"status": "unchanged", "translated": 0}

    rc_tc, rl_tc, sep_tc = parse_datc64(tc_bytes)
    use_en = False
    if en_bytes is not None:
        rc_en, rl_en, sep_en = parse_datc64(en_bytes)
        use_en = (rc_en == rc_tc and rl_en == rl_tc)

    # 构建映射：(id, en) -> cn 以及 en -> cn（当 en 唯一对应一个 cn）
    by_id_en: dict[tuple[str, str], str] = {}
    by_en_candidates: dict[str, set[str]] = {}
    for item in entries:
        rid = item.get("id", "")
        en_s = item.get("en", "")
        cn_s = item.get("cn", "")
        if not en_s or not cn_s:
            continue
        if rid:
            by_id_en[(rid, en_s)] = cn_s
        by_en_candidates.setdefault(en_s, set()).add(cn_s)
    by_en_unique = {k: next(iter(v)) for k, v in by_en_candidates.items() if len(v) == 1}
    all_en_strings = set(by_en_candidates.keys())

    # 定位 ID 列（可选）
    ref_id_col = table_rule.get("ref_id_col")
    id_col: int | None = None
    id_anchors = {item["id"] for item in entries if item.get("id")}
    if ref_id_col is not None and id_anchors:
        scan_for_id = en_bytes if use_en else tc_bytes
        id_col = find_string_col_by_anchors(scan_for_id, id_anchors, preferred_col=ref_id_col, min_hits=1, strict_aligned=not use_en)

    # 定位值列：按各条目记录的 ref_col 独立分组锚点进行定位，防止多列表列偏移后全部坍缩到同一列！
    ref_val_cols = table_rule.get("ref_val_cols", [])
    anchors_by_ref_col: dict[int, set[str]] = {}
    for item in entries:
        en_s = item.get("en", "")
        rc_hint = item.get("ref_col")
        if en_s and rc_hint is not None:
            anchors_by_ref_col.setdefault(int(rc_hint), set()).add(en_s)

    scan_for_val = en_bytes if use_en else tc_bytes
    active_val_cols: list[int] = []
    for ref_c in ref_val_cols:
        col_anchors = anchors_by_ref_col.get(int(ref_c)) or all_en_strings
        # P0-1：无 EN 表可交叉校验（use_en == False）时，回退扫描必须满足 >=90% 合法 UTF-16LE 字符串起始边界，
        # 彻底杜绝非对齐字节偏移（如 affinities col=27）被误判为字符串列并写坏数值列。
        found_c = find_string_col_by_anchors(
            scan_for_val, col_anchors, preferred_col=ref_c, min_hits=1, strict_aligned=not use_en
        )
        if found_c is not None and found_c not in active_val_cols:
            active_val_cols.append(found_c)

    if not active_val_cols:
        return tc_bytes, {
            "status": "skipped",
            "reason": f"{table_name} 未命中可验证英文列（可能已全部翻译或结构已变化）",
            "translated": 0,
        }

    ed = DatC64Editor(tc_bytes, table_name)
    translated = 0
    for r in range(rc_tc):
        rid = ""
        if id_col is not None:
            src_d = en_bytes if use_en else tc_bytes
            src_sep = sep_en if use_en else sep_tc
            rid = read_u16_str(src_d, src_sep, struct.unpack_from("<Q", src_d, 4 + r * rl_tc + id_col)[0]) or ""
        for vc in active_val_cols:
            cur_tc = ed.get_str(r, vc)
            if not cur_tc or has_cjk(cur_tc):
                continue
            # 严格校验：若有英文表，确认当前 TC 值与英文表值一致
            if use_en:
                en_val = read_u16_str(en_bytes, sep_en, struct.unpack_from("<Q", en_bytes, 4 + r * rl_tc + vc)[0]) or ""
                if cur_tc != en_val:
                    continue
            cn = by_id_en.get((rid, cur_tc)) if rid else None
            if cn is None:
                cn = by_en_unique.get(cur_tc)
            if cn and ed.set_str(r, vc, cn):
                translated += 1

    out = ed.to_bytes() if translated > 0 else tc_bytes
    return out, {
        "status": "applied" if translated > 0 else "unchanged",
        "id_col": id_col,
        "val_cols": active_val_cols,
        "translated": translated,
    }


def enlarge_map_prompts(data: bytes) -> bytes:
    """Raise atlas reveal hints to the local SmallNormal size without touching quest names."""
    table = DatC64Editor(data, "clientstrings.datc64")
    if table.rl != 52:
        raise ValueError(f"不支持的 ClientStrings 行宽 {table.rl}")
    key = re.compile(
        r"Endgame(?:RevealTooFarFromCompletedNode|OceanRevealNeed(?:ToKillOlroth|QuestLogbook[1-4]|Logbook)"
        r"|ForestRevealNeed(?:ToRevealQuestFirst|QuestAudience|Audience)"
        r"|BreachCityRevealNeed(?:ToRevealQuestFirst|QuestBreachstone|Breachstone|sTwoBreachstones))"
    )
    seen = set()
    for i in range(table.rc):
        name = table.get_str(i, 0)
        if not key.fullmatch(name):
            continue
        seen.add(name)
        text = table.get_str(i, 8)
        if re.fullmatch(r"<size:34>\{[^{}]+\}", text):
            continue
        if not text or any(c in text for c in "<>{}"):
            raise ValueError(f"地图提示格式变化，停止写入 {name}")
        text = text.replace("揭示次内容", "揭示此内容")
        table.set_str(i, 8, f"<size:34>{{{text}}}")
    if len(seen) != 14:
        raise ValueError(f"异界揭示提示不完整，共 {len(seen)} 项")
    return table.to_bytes() if table.edits_applied else data

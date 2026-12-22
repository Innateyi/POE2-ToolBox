"""
Bundles2 读写、Oodle 解压校验、安全白名单打包与事务性冷读回验证模块。
- 所有写入均通过安全白名单硬校验（违禁路径零写入立即抛异常）
- 所有增量写入使用内置便携 .NET 8 + PatchBundle3，不依赖系统 PATH 或系统 .NET
- 写入后强制执行冷读回校验（索引文件数不变 + 逐条目 SHA256 一致），失败自动回滚
"""
from __future__ import annotations

import hashlib
import os
import shutil
import struct
import subprocess
import tempfile
import zipfile
from pathlib import Path
from typing import Any, Iterable

from . import config, safety

EXTRACT_ONE_TIMEOUT = 120
EXTRACT_BATCH_TIMEOUT = 180
PATCH_BUNDLE3_TIMEOUT = 300


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with Path(path).open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def murmur64a(data: bytes, seed: int = 0x1337B33F) -> int:
    m = 0xC6A4A7935BD1E995
    r = 47
    mask = 0xFFFFFFFFFFFFFFFF
    length = len(data)
    h = (seed ^ ((length * m) & mask)) & mask
    nblocks = length // 8
    for i in range(nblocks):
        k = struct.unpack_from("<Q", data, i * 8)[0]
        k = (k * m) & mask
        k ^= k >> r
        k = (k * m) & mask
        h ^= k
        h = (h * m) & mask
    tail = data[nblocks * 8 :]
    for i in range(len(tail) - 1, -1, -1):
        h ^= tail[i] << (8 * i)
    if tail:
        h = (h * m) & mask
    h ^= h >> r
    h = (h * m) & mask
    h ^= h >> r
    return h


def _clean_runtime_env(extra: dict[str, str] | None = None) -> dict[str, str]:
    """构造隔离的便携子进程环境，优先使用内置 .NET / Python / DLL。"""
    env = os.environ.copy()
    env["DOTNET_ROOT"] = str(config.DOTNET_DIR)
    env["DOTNET_MULTILEVEL_LOOKUP"] = "0"
    env["DOTNET_CLI_TELEMETRY_OPTOUT"] = "1"
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    if extra:
        env.update(extra)
    return env


# =============================================================================
# 1. 只读提取 (BundleExtractor.exe)
# =============================================================================
def extract_file(index_bin: Path, bundle_path: str, output_path: Path) -> Path:
    """使用内置 BundleExtractor.exe 从 _.index.bin 冷提取单个文件。"""
    index_bin = Path(index_bin).resolve()
    output_path = Path(output_path).resolve()
    output_path.parent.mkdir(parents=True, exist_ok=True)

    norm = bundle_path.replace("\\", "/").lstrip("/")
    proc = subprocess.run(
        [str(config.BUNDLE_EXTRACTOR_EXE), str(index_bin), norm, str(output_path)],
        cwd=str(config.BUNDLE_EXTRACTOR_DIR),
        env=_clean_runtime_env(),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=EXTRACT_ONE_TIMEOUT,
    )
    if proc.returncode != 0 or not output_path.is_file():
        raise RuntimeError(
            f"BundleExtractor 提取失败 ({norm})，退出码={proc.returncode}\n"
            f"stdout: {proc.stdout[-500:]}\nstderr: {proc.stderr[-500:]}"
        )
    return output_path


def extract_file_bytes(index_bin: Path, bundle_path: str) -> bytes:
    with tempfile.TemporaryDirectory(prefix="poe2_ext_one_") as tmp:
        out = Path(tmp) / "entry.bin"
        extract_file(index_bin, bundle_path, out)
        return out.read_bytes()


def extract_files_batch(
    index_bin: Path,
    bundle_paths: list[str],
    *,
    allow_missing: bool = False,
) -> dict[str, bytes]:
    """
    批量冷提取多个文件（索引只加载一次，极大提升跨版本修复与校验速度）。
    返回 {lowercase_norm_path: bytes}。
    """
    if not bundle_paths:
        return {}
    index_bin = Path(index_bin).resolve()
    ordered: list[str] = []
    seen: set[str] = set()
    for p in bundle_paths:
        norm = p.replace("\\", "/").lstrip("/").lower()
        if norm not in seen:
            seen.add(norm)
            ordered.append(norm)

    with tempfile.TemporaryDirectory(prefix="poe2_ext_batch_") as tmp:
        tmp_dir = Path(tmp)
        req_file = tmp_dir / "requests.txt"
        out_dir = tmp_dir / "out"
        out_dir.mkdir(parents=True, exist_ok=True)
        req_file.write_text("\n".join(ordered) + "\n", encoding="utf-8")

        proc = subprocess.run(
            [
                str(config.BUNDLE_EXTRACTOR_EXE),
                "--extract-list",
                str(index_bin),
                str(req_file),
                str(out_dir),
            ],
            cwd=str(config.BUNDLE_EXTRACTOR_DIR),
            env=_clean_runtime_env(),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=EXTRACT_BATCH_TIMEOUT,
        )

        result: dict[str, bytes] = {}
        missing: list[str] = []
        for idx, norm in enumerate(ordered):
            fp = out_dir / f"{idx:06d}.bin"
            if fp.is_file():
                result[norm] = fp.read_bytes()
            else:
                missing.append(norm)

        if proc.returncode != 0 and (not allow_missing or len(result) == 0):
            raise RuntimeError(
                f"BundleExtractor 批量提取失败（退出码={proc.returncode}，缺失 {len(missing)}/{len(ordered)}）："
                f"{missing[:5]}\n{proc.stdout[-500:]}\n{proc.stderr[-500:]}"
            )
        if missing and not allow_missing:
            raise RuntimeError(f"BundleExtractor 批量提取结果不完整，缺失：{missing[:10]}")
        return result


# =============================================================================
# 2. 纯 Python Oodle 解压与完整冷读回（用于 1.0.0c 整包深度校验）
# =============================================================================
def decompress_bundle_oodle(bundle_path: Path, oodle_dll: Path = config.OODLE_DLL) -> tuple[dict[str, int], bytes]:
    """统一复用 config.decompress_oodle_bundle（带完整 60B 头部与 chunk 越界校验）。"""
    data = Path(bundle_path).read_bytes()
    out = config.decompress_oodle_bundle(data, oodle_dll_path=oodle_dll)
    uncomp_size, total_payload, head_payload = struct.unpack_from("<III", data, 0)
    enc, unk10, _u2, _p2, nchunks, chunk_size = struct.unpack_from("<IIQQII", data, 12)
    meta = {
        "uncomp_size": uncomp_size,
        "total_payload": total_payload,
        "head_payload": head_payload,
        "enc": enc,
        "unk10": unk10,
        "nchunks": nchunks,
        "chunk_size": chunk_size,
    }
    return meta, out


def parse_index_tables(raw: bytes) -> tuple[list[tuple[str, int]], dict[int, tuple[int, int, int]]]:
    """解析解压后的 _.index.bin 卷表与文件记录哈希映射（不解压嵌套路径字符串表，速度快）。"""
    pos = 0
    bundle_count, = struct.unpack_from("<I", raw, pos)
    pos += 4
    bundles: list[tuple[str, int]] = []
    for _ in range(bundle_count):
        nlen, = struct.unpack_from("<I", raw, pos)
        pos += 4
        name = raw[pos : pos + nlen].decode("utf-8")
        pos += nlen
        uncomp_sz, = struct.unpack_from("<I", raw, pos)
        pos += 4
        bundles.append((name, uncomp_sz))

    file_count, = struct.unpack_from("<I", raw, pos)
    pos += 4
    fmap: dict[int, tuple[int, int, int]] = {}
    for _ in range(file_count):
        h, bidx, off, sz = struct.unpack_from("<QIII", raw, pos)
        pos += 20
        fmap[h] = (bidx, off, sz)
    return bundles, fmap


def cold_verify_tiny_entries(
    bundles2_dir: Path,
    expected_entries: dict[str, dict[str, Any]],
) -> dict[str, dict[str, Any]]:
    """
    对 Bundles2 中的 _.index.bin 与 Tiny.V0.1.bundle.bin 进行完整冷解压与条目 SHA256 回读校验。
    """
    index_bin = Path(bundles2_dir) / "_.index.bin"
    tiny_bin = Path(bundles2_dir) / "Tiny.V0.1.bundle.bin"
    _, idx_raw = decompress_bundle_oodle(index_bin)
    _, tiny_raw = decompress_bundle_oodle(tiny_bin)
    bundles, fmap = parse_index_tables(idx_raw)

    verified: dict[str, dict[str, Any]] = {}
    for rel_path, spec in expected_entries.items():
        norm = rel_path.replace("\\", "/").lower()
        h = murmur64a(norm.encode("utf-8"))
        if h not in fmap:
            raise RuntimeError(f"冷读回校验失败：索引中找不到条目 {norm}")
        bidx, off, sz = fmap[h]
        bname = bundles[bidx][0]
        if bname != "Tiny.V0.1":
            raise RuntimeError(f"冷读回校验失败：{norm} 指向了 {bname} 而非 Tiny.V0.1")
        blob = tiny_raw[off : off + sz]
        actual_sha = sha256_bytes(blob)
        exp_sha = spec["sha256"]
        exp_sz = int(spec["size"])
        if sz != exp_sz or actual_sha != exp_sha:
            raise RuntimeError(
                f"冷读回校验失败：{norm} 字节不一致 "
                f"(actual={sz}B/{actual_sha[:12]}, expected={exp_sz}B/{exp_sha[:12]})"
            )
        verified[norm] = {"size": sz, "sha256": actual_sha, "bundle": bname}
    return verified


# =============================================================================
# 3. 安全白名单打包与事务性 PatchBundle3 写入 + 冷读回验证 + 自动回滚
# =============================================================================
def build_safe_patch_zip(entries: dict[str, bytes], output_zip: Path) -> Path:
    """
    先强制执行硬白名单校验（发现任何违禁路径立刻抛异常且零文件写入），
    再原子写出并 CRC 校验补丁 ZIP。
    """
    if not entries:
        raise ValueError("补丁条目为空，拒绝生成 ZIP")

    # 最高优先级：先全量白名单校验，任何违规绝不创建任何文件！
    normalized_entries: dict[str, bytes] = {}
    for raw_path, payload in entries.items():
        norm = safety.assert_path_whitelisted(raw_path)
        if not isinstance(payload, (bytes, bytearray)):
            raise TypeError(f"补丁条目内容必须是 bytes：{norm}")
        normalized_entries[norm] = bytes(payload)

    output_zip = Path(output_zip)
    output_zip.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".poe2_safe_patch_", suffix=".zip", dir=str(output_zip.parent))
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for norm in sorted(normalized_entries.keys()):
                zf.writestr(norm, normalized_entries[norm])
        # 再次独立全量白名单 + CRC 审计
        safety.assert_zip_whitelisted(tmp_path)
        os.replace(tmp_path, output_zip)
        return output_zip
    finally:
        try:
            tmp_path.unlink(missing_ok=True)
        except OSError:
            pass


def run_patch_bundle3(index_bin: Path, patch_zip: Path) -> str:
    """调用便携 .NET 8 Runtime + PatchBundle3.dll 将已审计 ZIP 增量写入 Bundles2。"""
    # 二次强制白名单防线（即使绕过 build_safe_patch_zip 也会在此硬拦截）
    safety.assert_zip_whitelisted(patch_zip)

    index_bin = Path(index_bin).resolve()
    patch_zip = Path(patch_zip).resolve()

    proc = subprocess.run(
        [str(config.DOTNET_EXE), str(config.PATCH_BUNDLE3_DLL), str(index_bin), str(patch_zip)],
        cwd=str(config.PATCH_BUNDLE3_DIR),
        env=_clean_runtime_env(),
        input="\n",
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=PATCH_BUNDLE3_TIMEOUT,
    )
    combined = (proc.stdout or "") + "\n" + (proc.stderr or "")
    if proc.returncode != 0:
        raise RuntimeError(f"PatchBundle3 写入失败（退出码={proc.returncode}）：\n{combined.strip()}")
    for bad_token in (
        "Unhandled exception",
        "FileNotFoundException",
        "FileNotFound:",
        "Could not found file in Index:",
        "Could not load",
        "Error:",
    ):
        if bad_token.lower() in combined.lower():
            raise RuntimeError(f"PatchBundle3 输出异常标记 ({bad_token})：\n{combined.strip()}")
    return combined


def apply_patch_entries_transactional(
    game_dir: Path,
    entries: dict[str, bytes],
    *,
    operation_name: str,
    backup_root: Path = config.BACKUPS_DIR,
    skip_backup: bool = False,
    process_names_override: Iterable[str] | None = None,
    force_verify_failure_for_test: bool = False,
) -> dict[str, Any]:
    """
    事务性增量写入 Bundles2 的统一安全入口：
      1. 硬白名单校验（违禁路径立即抛 SafetyWhitelistViolation，零文件写入）
      2. 进程退出 + 写权限门禁
      3. 创建备份（首次基线永久保护 + 最新覆盖前）
      4. 打包白名单 ZIP -> 调用便携 PatchBundle3 写入
      5. 冷读回校验（索引文件数不变 + 逐条目重新解压校验 SHA256）
      6. 校验失败自动回滚到本次覆盖前备份并二次校验
      7. 成功后自动滚动清理同版本旧覆盖快照
    """
    from . import backup as backup_mod

    # 1. 最高优先级：任何白名单外路径在碰磁盘前立即中止！
    normalized_entries: dict[str, bytes] = {}
    for raw_path, payload in entries.items():
        norm = safety.assert_path_whitelisted(raw_path)
        normalized_entries[norm] = bytes(payload)
    if not normalized_entries:
        return {"status": "noop", "written_files": [], "backup": None}

    # 2. 进程退出 & 写权限检查
    game_dir = Path(game_dir).resolve()
    safety.assert_safe_to_write(
        game_dir,
        check_tiny_lock=False,
        process_names_override=process_names_override,
    )

    index_bin = game_dir / "Bundles2" / "_.index.bin"
    _old_bc, old_file_count = config.read_index_header_counts(index_bin)

    # 3. 写前备份：若 skip_backup=True（如 [2] 刚创建过持久备份后紧接叠加物价），
    # 仍在临时目录创建事务内回滚快照，确保无论任何模式写入失败都能 100% 自动回滚到事务前洁净状态！
    backup_info = None
    if not skip_backup:
        backup_info = backup_mod.create_pre_write_backup(
            game_dir,
            operation_name=operation_name,
            backup_root=backup_root,
        )

    # 4 & 5. 打包 -> 写入 -> 冷读回校验；任何失败自动回滚
    with tempfile.TemporaryDirectory(prefix="poe2_tx_patch_") as tmp:
        tmp_dir = Path(tmp)
        ephemeral_backup_info = None
        if backup_info is None:
            ephemeral_backup_info = backup_mod.create_pre_write_backup(
                game_dir,
                operation_name=f"{operation_name}_tx_ephemeral",
                backup_root=tmp_dir / "tx_rollback",
            )
        rollback_target = backup_info if backup_info is not None else ephemeral_backup_info

        patch_zip = tmp_dir / "safe_patch.zip"
        build_safe_patch_zip(normalized_entries, patch_zip)

        try:
            pb3_log = run_patch_bundle3(index_bin, patch_zip)

            # 冷读回校验 1：索引文件数严禁新增（绝不向 _.index.bin 新增路径哈希！）
            _new_bc, new_file_count = config.read_index_header_counts(index_bin)
            if new_file_count != old_file_count:
                raise RuntimeError(
                    f"冷读回校验失败：_.index.bin 文件总数发生异常变化 ({old_file_count} -> {new_file_count})"
                )

            # 冷读回校验 2：重新冷解压每一条写入的条目，核对字节 SHA256
            extracted = extract_files_batch(index_bin, list(normalized_entries.keys()), allow_missing=False)
            verified_hashes: dict[str, str] = {}
            for norm, exp_bytes in normalized_entries.items():
                actual_bytes = extracted.get(norm)
                if actual_bytes is None:
                    raise RuntimeError(f"冷读回校验失败：未提取到目标条目 {norm}")
                exp_sha = sha256_bytes(exp_bytes)
                act_sha = sha256_bytes(actual_bytes)
                if act_sha != exp_sha:
                    raise RuntimeError(
                        f"冷读回校验失败：{norm} SHA256 不一致 (actual={act_sha[:12]}, expected={exp_sha[:12]})"
                    )
                verified_hashes[norm] = act_sha

            if force_verify_failure_for_test:
                raise RuntimeError("模拟冷读回校验失败（测试自动回滚）")

        except Exception as exc:
            if rollback_target is not None:
                rb_dir = Path(rollback_target["backup_dir"])
                try:
                    backup_mod.restore_backup(
                        rb_dir,
                        game_dir,
                        process_names_override=process_names_override,
                        allow_version_mismatch=True,
                    )
                except Exception as rb_exc:
                    raise RuntimeError(
                        f"写入或冷读回校验失败（{exc}），且自动回滚失败（{rb_exc}）；请手动从 {rb_dir} 恢复"
                    ) from exc
                raise RuntimeError(f"写入或冷读回校验失败（已自动回滚）：{exc}") from exc
            raise RuntimeError(f"写入或冷读回校验失败（无可用回滚点）：{exc}") from exc

    # 7. 成功后再滚动清理同版本旧覆盖快照（即使命中重复快照也清理更早的孤儿旧覆盖快照）
    pruned: list[str] = []
    if backup_info is not None and backup_info["backup_kind"] == backup_mod.KIND_PRE_OVERWRITE:
        pruned = backup_mod.prune_old_overwrite_backups(
            backup_root=backup_root,
            buildid_key=backup_info["buildid_key"],
            keep_dir=Path(backup_info["backup_dir"]),
        )

    return {
        "status": "applied",
        "written_files": sorted(normalized_entries.keys()),
        "verified_hashes": verified_hashes,
        "index_file_count": new_file_count,
        "backup": backup_info,
        "pruned_backups": pruned,
        "patchbundle3_output": pb3_log.strip(),
    }


# =============================================================================
# 4. 纯 Python Oodle 重压缩与 Bundle 写回（离线维护补丁底板，不产生 LibGGPK3 外置卷）
# =============================================================================
_OODLE_COMPRESSOR_KRAKEN = 8
_OODLE_COMPRESSOR_MERMAID = 9
_OODLE_LEVEL_NORMAL = 4
_OODLE_COMPRESS_CTX: dict[str, Any] = {}


def _get_oodle_compress_ctx(oodle_dll_path: Path | None = None) -> tuple[Any, Any, Any]:
    """加载 oo2core.dll 并声明 OodleLZ_Compress / GetCompressedBufferSizeNeeded 签名。"""
    import ctypes

    path = Path(oodle_dll_path) if oodle_dll_path is not None else Path(config.OODLE_DLL)
    key = str(path.resolve()).casefold()
    ctx = _OODLE_COMPRESS_CTX.get(key)
    if ctx is not None:
        return ctx
    dll = ctypes.WinDLL(str(path))
    dll.OodleLZ_Compress.argtypes = [
        ctypes.c_int, ctypes.c_void_p, ctypes.c_ssize_t, ctypes.c_void_p, ctypes.c_int,
        ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_ssize_t,
    ]
    dll.OodleLZ_Compress.restype = ctypes.c_ssize_t
    dll.OodleLZ_GetCompressedBufferSizeNeeded.argtypes = [ctypes.c_int, ctypes.c_ssize_t]
    dll.OodleLZ_GetCompressedBufferSizeNeeded.restype = ctypes.c_ssize_t
    ctx = (ctypes, dll, path)
    _OODLE_COMPRESS_CTX[key] = ctx
    return ctx


def oodle_compress_chunk(
    chunk: bytes,
    compressor: int,
    level: int = _OODLE_LEVEL_NORMAL,
    oodle_dll_path: Path | None = None,
) -> bytes:
    """使用 oo2core.dll 的 OodleLZ_Compress 压缩单个 chunk（与 PatchBundle3/LibBundle3 输出逐字节一致）。"""
    ctypes, dll, _path = _get_oodle_compress_ctx(oodle_dll_path)
    need = int(dll.OodleLZ_GetCompressedBufferSizeNeeded(int(compressor), len(chunk)))
    if need <= 0:
        raise RuntimeError(f"OodleLZ_GetCompressedBufferSizeNeeded 失败：compressor={compressor} size={len(chunk)}")
    out_buf = ctypes.create_string_buffer(need)
    n = int(dll.OodleLZ_Compress(int(compressor), chunk, len(chunk), out_buf, int(level), None, None, None, None, 0))
    if n <= 0 or n > need:
        raise RuntimeError(f"OodleLZ_Compress 失败：n={n} compressor={compressor} size={len(chunk)}")
    return out_buf.raw[:n]


def parse_bundle_header(data: bytes) -> dict[str, int]:
    """解析 60 字节 LibBundle3 Bundle.Header（含 16 字节尾部保留区）。"""
    if len(data) < 60:
        raise ValueError(f"bundle 头部不足 60 字节：{len(data)}")
    (
        uncompressed_size, compressed_size, head_size, compressor, unknown,
        uncompressed_size_long, compressed_size_long, chunk_count, chunk_size,
    ) = struct.unpack_from("<IIIIIQQII", data, 0)
    return {
        "uncompressed_size": uncompressed_size,
        "compressed_size": compressed_size,
        "head_size": head_size,
        "compressor": compressor,
        "unknown": unknown,
        "uncompressed_size_long": uncompressed_size_long,
        "compressed_size_long": compressed_size_long,
        "chunk_count": chunk_count,
        "chunk_size": chunk_size,
    }


def rebuild_bundle_bytes(
    raw: bytes,
    template_bytes: bytes,
    *,
    level: int = _OODLE_LEVEL_NORMAL,
    oodle_dll_path: Path | None = None,
) -> bytes:
    """
    把解压后的 raw 内容按 template 的压缩参数（compressor / chunk_size / unknown）重新压缩为
    完整的 LibBundle3 bundle 字节流（60B 头 + chunk 表 + chunk 数据）。同参数下与原 bundle 逐字节一致。
    """
    hdr = parse_bundle_header(template_bytes)
    compressor = hdr["compressor"]
    chunk_size = hdr["chunk_size"]
    if chunk_size <= 0:
        raise ValueError(f"bundle chunk_size 非法：{chunk_size}")
    if chunk_size != 262144:
        # 极少数存量 bundle 可能使用其它 chunk；仍按模板 chunk 处理，不静默改值
        pass
    nchunks = (len(raw) + chunk_size - 1) // chunk_size
    sizes: list[int] = []
    chunks: list[bytes] = []
    for i in range(nchunks):
        piece = raw[i * chunk_size : (i + 1) * chunk_size]
        comp = oodle_compress_chunk(piece, compressor, level, oodle_dll_path=oodle_dll_path)
        sizes.append(len(comp))
        chunks.append(comp)
    total_payload = sum(sizes)
    head_size = 48 + 4 * nchunks
    out = bytearray()
    out += struct.pack(
        "<IIIIIQQII",
        len(raw), total_payload, head_size, compressor, hdr["unknown"],
        len(raw), total_payload, nchunks, chunk_size,
    )
    out += bytes(template_bytes[44:60])
    out += struct.pack(f"<{nchunks}I", *sizes)
    for c in chunks:
        out += c
    got = parse_bundle_header(bytes(out))
    if got["uncompressed_size"] != len(raw) or got["chunk_count"] != nchunks:
        raise RuntimeError("rebuild_bundle_bytes 头部回读校验失败")
    return bytes(out)


def write_bundle_file_atomic(path: Path, raw: bytes, template_path: Path) -> dict[str, int]:
    """按 template_path 的压缩参数把 raw 写回为 bundle 文件（先写临时文件再原子替换）。"""
    template_bytes = Path(template_path).read_bytes()
    data = rebuild_bundle_bytes(raw, template_bytes)
    path = Path(path)
    fd, tmp_name = tempfile.mkstemp(prefix=".poe2_bundle_", suffix=".tmp", dir=str(path.parent))
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        tmp_path.write_bytes(data)
        # 冷读回校验：解压后必须与 raw 完全一致
        check = config.decompress_oodle_bundle(data)
        if check != raw:
            raise RuntimeError("write_bundle_file_atomic 冷读回校验失败：解压结果不一致")
        os.replace(tmp_path, path)
    finally:
        try:
            tmp_path.unlink(missing_ok=True)
        except OSError:
            pass
    return {"size": len(data), "sha256": sha256_bytes(data)}

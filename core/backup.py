"""
极简省空间、永不丢底板的备份与恢复引擎：
- 命名格式：YYYY-MM-DD_HHMMSS_<游戏版本_buildid>_首次基线 / _最近覆盖前
- 每个游戏版本（按 buildid 区分）严格只保留 2 份：
    1. 首次基线（永久保护，绝不自动删除）
    2. 最近覆盖前（覆盖与冷读回校验成功后，自动清理同版本更早的旧覆盖快照）
- 覆盖前若文件状态 SHA256 与现有备份完全一致，则跳过重复备份
- 完整恢复时逐文件校验 SHA256，确保 100% 吻合
"""
from __future__ import annotations

from datetime import datetime
import hashlib
import json
import os
import shutil
import tempfile
from pathlib import Path
from typing import Any, Iterable

from . import bundles, config, safety

KIND_BASELINE = "首次基线"
KIND_PRE_OVERWRITE = "最近覆盖前"


def _compute_bundles2_snapshot_manifest(bundles2_dir: Path) -> tuple[dict[str, dict[str, Any]], bool, str]:
    """
    扫描游戏 Bundles2 中需要备份的状态文件：
      - _.index.bin
      - Tiny.V0.1.bundle.bin（若存在）
      - LibGGPK3/**（若存在）
    返回 (files_meta, had_libggpk3, combined_state_sha256)。
    """
    bundles2_dir = Path(bundles2_dir)
    files_meta: dict[str, dict[str, Any]] = {}

    for rel in ("_.index.bin", "Tiny.V0.1.bundle.bin"):
        fp = bundles2_dir / rel
        if fp.is_file():
            files_meta[rel] = {
                "size": fp.stat().st_size,
                "sha256": bundles.sha256_file(fp),
            }

    if "_.index.bin" not in files_meta:
        raise FileNotFoundError(f"Bundles2 缺少 _.index.bin：{bundles2_dir}")

    lib_dir = bundles2_dir / "LibGGPK3"
    had_lib = False
    if lib_dir.is_dir():
        for fp in sorted(lib_dir.rglob("*")):
            if fp.is_file():
                had_lib = True
                rel = fp.relative_to(bundles2_dir).as_posix()
                files_meta[rel] = {
                    "size": fp.stat().st_size,
                    "sha256": bundles.sha256_file(fp),
                }

    state_hasher = hashlib.sha256()
    state_hasher.update(f"had_lib={int(had_lib)}\n".encode("ascii"))
    for rel in sorted(files_meta.keys()):
        rec = files_meta[rel]
        state_hasher.update(f"{rel}|{rec['size']}|{rec['sha256']}\n".encode("utf-8"))
    return files_meta, had_lib, state_hasher.hexdigest()


def _copy_file_atomic(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{dst.name}.", suffix=".tmp", dir=str(dst.parent))
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        shutil.copy2(src, tmp_path)
        os.replace(tmp_path, dst)
    finally:
        tmp_path.unlink(missing_ok=True)


def list_backups(backup_root: Path = config.BACKUPS_DIR) -> list[dict[str, Any]]:
    """列出备份根目录下所有有效备份（按创建时间倒序）。"""
    backup_root = Path(backup_root)
    if not backup_root.is_dir():
        return []
    results: list[dict[str, Any]] = []
    for sub in sorted(backup_root.iterdir()):
        if not sub.is_dir():
            continue
        meta_file = sub / "backup_meta.json"
        if not meta_file.is_file():
            continue
        try:
            meta = json.loads(meta_file.read_text(encoding="utf-8"))
            meta["backup_dir"] = str(sub.resolve())
            meta["folder_name"] = sub.name
            results.append(meta)
        except Exception:
            continue
    results.sort(key=lambda x: (x.get("created_at", ""), x.get("folder_name", "")), reverse=True)
    return results


def _buildid_key_from_ver(ver: config.GameVersionInfo) -> str:
    return f"b{ver.buildid}" if ver.buildid else f"f{ver.index_file_count}"


def create_pre_write_backup(
    game_dir: Path,
    *,
    operation_name: str,
    backup_root: Path = config.BACKUPS_DIR,
    version_info: config.GameVersionInfo | None = None,
) -> dict[str, Any]:
    """
    在覆盖/写入前创建快照备份：
    - 若当前游戏版本（按 buildid 区分）尚无「首次基线」，创建「首次基线」（永久保护）
    - 若当前文件状态 SHA256 与同版本现有「首次基线」或「最近覆盖前」完全一致，则跳过重复备份
    - 否则创建新的「最近覆盖前」快照
    """
    game_dir = Path(game_dir).resolve()
    backup_root = Path(backup_root).resolve()
    backup_root.mkdir(parents=True, exist_ok=True)
    bundles2_dir = game_dir / "Bundles2"

    ver = version_info or config.detect_game_version(game_dir)
    buildid_key = _buildid_key_from_ver(ver)
    files_meta, had_lib, state_sha = _compute_bundles2_snapshot_manifest(bundles2_dir)

    existing_for_ver = [b for b in list_backups(backup_root) if b.get("buildid_key") == buildid_key]
    has_baseline = any(b.get("backup_kind") == KIND_BASELINE for b in existing_for_ver)

    if has_baseline:
        # 检查是否与已有首次基线或最近覆盖前状态完全一致（去重省空间）
        for b in existing_for_ver:
            if b.get("state_sha256") == state_sha:
                # 确认备份目录文件仍完整
                bdir = Path(b["backup_dir"])
                if all((bdir / rel).is_file() for rel in b.get("files", {})):
                    return {**b, "skipped_duplicate": True}
        backup_kind = KIND_PRE_OVERWRITE
    else:
        backup_kind = KIND_BASELINE

    stamp = datetime.now().strftime("%Y-%m-%d_%H%M%S")
    base_name = f"{stamp}_{ver.version_tag}_{backup_kind}"
    target_dir = backup_root / base_name
    seq = 1
    while target_dir.exists():
        target_dir = backup_root / f"{stamp}_{seq:02d}_{ver.version_tag}_{backup_kind}"
        seq += 1

    # 先在临时目录写全再原子重命名，避免半成品备份残留
    staging_dir = backup_root / f".staging_{base_name}_{os.getpid()}"
    if staging_dir.exists():
        shutil.rmtree(staging_dir, ignore_errors=True)
    staging_dir.mkdir(parents=True, exist_ok=True)
    try:
        for rel in sorted(files_meta.keys()):
            src = bundles2_dir / rel
            dst = staging_dir / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
            # 核对备份副本哈希
            copied_sha = bundles.sha256_file(dst)
            if copied_sha != files_meta[rel]["sha256"]:
                raise RuntimeError(f"备份复制校验失败：{rel}")

        meta: dict[str, Any] = {
            "schema_version": 1,
            "created_at": datetime.now().isoformat(timespec="seconds"),
            "backup_kind": backup_kind,
            "protected": backup_kind == KIND_BASELINE,
            "operation": operation_name,
            "game_dir": str(game_dir),
            "version_tag": ver.version_tag,
            "buildid": ver.buildid,
            "buildid_key": buildid_key,
            "index_file_count": ver.index_file_count,
            "had_libggpk3": had_lib,
            "state_sha256": state_sha,
            "restore_method": "atomic_copy_and_sha256_verify",
            "files": files_meta,
        }
        config.atomic_write_json(staging_dir / "backup_meta.json", meta)
        staging_dir.rename(target_dir)
    except Exception:
        shutil.rmtree(staging_dir, ignore_errors=True)
        raise

    meta["backup_dir"] = str(target_dir.resolve())
    meta["folder_name"] = target_dir.name
    meta["skipped_duplicate"] = False
    return meta


def prune_old_overwrite_backups(
    backup_root: Path,
    buildid_key: str,
    keep_dir: Path,
) -> list[str]:
    """
    覆盖与读回校验全部成功后，清理同 buildid 更早的「最近覆盖前」旧快照。
    永远保护「首次基线」绝不删除！
    """
    keep_resolved = Path(keep_dir).resolve()
    pruned: list[str] = []
    for b in list_backups(backup_root):
        if b.get("buildid_key") != buildid_key:
            continue
        if b.get("backup_kind") == KIND_BASELINE or b.get("protected"):
            continue
        bdir = Path(b["backup_dir"]).resolve()
        if bdir == keep_resolved:
            continue
        shutil.rmtree(bdir)
        pruned.append(bdir.name)
    return pruned


def restore_backup(
    backup_dir: Path,
    game_dir: Path,
    *,
    process_names_override: Iterable[str] | None = None,
) -> dict[str, Any]:
    """
    从指定备份目录完整恢复游戏 Bundles2，并逐文件冷校验 SHA256。
    """
    backup_dir = Path(backup_dir).resolve()
    game_dir = Path(game_dir).resolve()
    meta_path = backup_dir / "backup_meta.json"
    if not meta_path.is_file():
        raise FileNotFoundError(f"备份目录缺少 backup_meta.json：{backup_dir}")

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    files_meta: dict[str, dict[str, Any]] = meta.get("files", {})
    if not files_meta or "_.index.bin" not in files_meta:
        raise ValueError(f"备份元数据无效：{meta_path}")

    # 1. 恢复前校验进程退出与写权限
    safety.assert_safe_to_write(
        game_dir,
        check_tiny_lock=("Tiny.V0.1.bundle.bin" in files_meta),
        process_names_override=process_names_override,
    )

    # 2. 校验备份源自身完整性（绝不用损坏的备份覆盖游戏）
    for rel, info in files_meta.items():
        src = backup_dir / rel
        if not src.is_file():
            raise FileNotFoundError(f"备份文件缺失：{src}")
        actual_sha = bundles.sha256_file(src)
        if actual_sha != info["sha256"]:
            raise RuntimeError(f"备份源 SHA256 校验失败，拒绝恢复：{rel}")

    bundles2_dir = game_dir / "Bundles2"
    lib_dir = bundles2_dir / "LibGGPK3"

    # 3. 同步 LibGGPK3 目录（若备份时无 LibGGPK3 则清空，若有则精准同步）
    if not meta.get("had_libggpk3", False):
        if lib_dir.is_dir():
            shutil.rmtree(lib_dir)
    else:
        expected_lib_rels = {rel for rel in files_meta if rel.startswith("LibGGPK3/")}
        if lib_dir.is_dir():
            for fp in list(lib_dir.rglob("*")):
                if fp.is_file():
                    rel = fp.relative_to(bundles2_dir).as_posix()
                    if rel not in expected_lib_rels:
                        fp.unlink()

    # 4. 原子覆盖恢复每个文件
    for rel in sorted(files_meta.keys()):
        src = backup_dir / rel
        dst = bundles2_dir / rel
        _copy_file_atomic(src, dst)

    # 5. 恢复后冷回读校验全部文件 SHA256
    verified: dict[str, str] = {}
    for rel, info in files_meta.items():
        dst = bundles2_dir / rel
        if not dst.is_file():
            raise RuntimeError(f"恢复后目标文件不存在：{dst}")
        restored_sha = bundles.sha256_file(dst)
        if restored_sha != info["sha256"]:
            raise RuntimeError(
                f"恢复后 SHA256 校验不匹配：{rel} (actual={restored_sha[:12]}, expected={info['sha256'][:12]})"
            )
        verified[rel] = restored_sha

    return {
        "status": "restored",
        "backup_dir": str(backup_dir),
        "folder_name": backup_dir.name,
        "backup_kind": meta.get("backup_kind"),
        "version_tag": meta.get("version_tag"),
        "verified_files": verified,
        "state_sha256": meta.get("state_sha256"),
    }

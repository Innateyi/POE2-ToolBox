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
import time
from pathlib import Path
from typing import Any, Iterable

from . import bundles, config, safety

KIND_BASELINE = "首次基线"
KIND_PRE_OVERWRITE = "最近覆盖前"


class BackupVersionMismatchError(RuntimeError):
    """备份所属游戏版本/索引结构与当前客户端不匹配时抛出的安全拦截异常。"""


def _safe_resolve_backup_rel(base_dir: Path, rel: str) -> Path:
    """校验 backup_meta.json 中的相对路径，严防路径穿越或盘符写入目录外。"""
    if not isinstance(rel, str) or not rel.strip() or "\x00" in rel:
        raise ValueError(f"备份元数据包含非法路径：{rel!r}")
    norm = rel.replace("\\", "/")
    if norm.startswith("/") or ":" in norm:
        raise ValueError(f"备份元数据包含绝对路径或盘符：{rel!r}")
    parts = norm.split("/")
    if any(p in ("", ".", "..") for p in parts):
        raise ValueError(f"备份元数据包含路径穿越或非法段：{rel!r}")
    base_resolved = base_dir.resolve()
    target = (base_resolved / Path(*parts)).resolve()
    if not target.is_relative_to(base_resolved):
        raise ValueError(f"备份路径越界：{rel!r}")
    return target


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
    config.atomic_copy_file(src, dst)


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
    return ver.buildid_key


def _verify_backup_files_intact(bdir: Path, files_meta: dict[str, dict[str, Any]]) -> bool:
    """校验已有备份目录的全部文件是否真实存在且大小、SHA256 均完整无损。"""
    if not files_meta or "_.index.bin" not in files_meta:
        return False
    for rel, info in files_meta.items():
        try:
            fp = _safe_resolve_backup_rel(bdir, rel)
        except ValueError:
            return False
        if not fp.is_file():
            return False
        exp_size = info.get("size")
        if exp_size is not None and fp.stat().st_size != int(exp_size):
            return False
        exp_sha = str(info.get("sha256") or "").lower()
        if not exp_sha or bundles.sha256_file(fp).lower() != exp_sha:
            return False
    return True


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
        # 检查是否与已有首次基线或最近覆盖前状态完全一致（去重前强制校验备份文件 SHA256 完整）
        for b in existing_for_ver:
            if b.get("state_sha256") == state_sha:
                bdir = Path(b["backup_dir"])
                if _verify_backup_files_intact(bdir, b.get("files", {})):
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
        for attempt in range(5):
            try:
                staging_dir.rename(target_dir)
                break
            except PermissionError:
                if attempt == 4:
                    raise
                time.sleep(0.1 * (2 ** attempt))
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
    allow_version_mismatch: bool = False,
) -> dict[str, Any]:
    """
    从指定备份目录完整恢复游戏 Bundles2，并逐文件冷校验 SHA256：
    - 默认检查备份版本（buildid_key / index_file_count）与当前游戏客户端一致，防止跨版本误恢复损坏新版游戏；
    - 写入顺序采用事务安全顺序：先恢复非索引 bundle -> 再原子替换 _.index.bin -> 最后清理旧版多余 LibGGPK3 文件。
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

    bundles2_dir = game_dir / "Bundles2"
    # 1. 恢复前校验进程退出与写权限（若当前游戏目录存在 Tiny.V0.1.bundle.bin 也需检测锁定，便于原版回滚后清理）
    safety.assert_safe_to_write(
        game_dir,
        check_tiny_lock=("Tiny.V0.1.bundle.bin" in files_meta) or (bundles2_dir / "Tiny.V0.1.bundle.bin").is_file(),
        process_names_override=process_names_override,
    )

    # 1.5 跨版本安全护栏（事务回滚场景会传 allow_version_mismatch=True 跳过）
    if not allow_version_mismatch:
        cur_ver = config.detect_game_version(game_dir)
        bkp_bkey = str(meta.get("buildid_key") or "")
        bkp_fc = meta.get("index_file_count")
        mismatches: list[str] = []
        if bkp_bkey and bkp_bkey != cur_ver.buildid_key:
            mismatches.append(f"版本键不匹配（备份={bkp_bkey}，当前={cur_ver.buildid_key}）")
        if bkp_fc is not None and int(bkp_fc) != cur_ver.index_file_count:
            mismatches.append(f"索引文件总数不匹配（备份={bkp_fc}，当前={cur_ver.index_file_count}）")
        if mismatches:
            raise BackupVersionMismatchError(
                "拒绝跨版本恢复备份（以免将旧版 _.index.bin 覆盖到更新后的客户端导致无法启动）："
                + "；".join(mismatches)
            )

    # 2. 严格校验全部相对路径与备份源自身 SHA256（绝不用越界或损坏备份覆盖游戏）
    validated_pairs: list[tuple[str, Path, Path, str]] = []
    for rel, info in files_meta.items():
        src = _safe_resolve_backup_rel(backup_dir, rel)
        dst = _safe_resolve_backup_rel(bundles2_dir, rel)
        if not src.is_file():
            raise FileNotFoundError(f"备份文件缺失：{src}")
        exp_sha = str(info["sha256"]).lower()
        actual_sha = bundles.sha256_file(src).lower()
        if actual_sha != exp_sha:
            raise RuntimeError(f"备份源 SHA256 校验失败，拒绝恢复：{rel}")
        validated_pairs.append((rel, src, dst, exp_sha))

    # 3. 事务安全顺序：先原子恢复所有数据卷（Tiny.V0.1 / LibGGPK3/**），最后原子切换 _.index.bin
    non_index_pairs = [p for p in validated_pairs if p[0] != "_.index.bin"]
    index_pairs = [p for p in validated_pairs if p[0] == "_.index.bin"]
    for _rel, src, dst, _sha in sorted(non_index_pairs, key=lambda x: x[0]):
        config.atomic_copy_file(src, dst)
    for _rel, src, dst, _sha in index_pairs:
        config.atomic_copy_file(src, dst)

    # 4. 索引已切换完毕后，清理多余的孤立 Tiny.V0.1.bundle.bin（恢复原版基线时）与旧 LibGGPK3
    if "Tiny.V0.1.bundle.bin" not in files_meta:
        orphan_tiny = bundles2_dir / "Tiny.V0.1.bundle.bin"
        if orphan_tiny.is_file():
            try:
                orphan_tiny.unlink()
            except OSError:
                pass
    lib_dir = bundles2_dir / "LibGGPK3"
    if not meta.get("had_libggpk3", False):
        if lib_dir.is_dir():
            shutil.rmtree(lib_dir)
    else:
        expected_lib_rels = {
            rel.replace("\\", "/").casefold()
            for rel in files_meta
            if rel.replace("\\", "/").casefold().startswith("libggpk3/")
        }
        if lib_dir.is_dir():
            for fp in sorted(lib_dir.rglob("*"), reverse=True):
                if fp.is_file():
                    rel_cf = fp.relative_to(bundles2_dir).as_posix().casefold()
                    if rel_cf not in expected_lib_rels:
                        fp.unlink()
                elif fp.is_dir():
                    try:
                        fp.rmdir()
                    except OSError:
                        pass

    # 5. 恢复后冷回读校验全部文件 SHA256
    verified: dict[str, str] = {}
    for rel, _src, dst, exp_sha in validated_pairs:
        if not dst.is_file():
            raise RuntimeError(f"恢复后目标文件不存在：{dst}")
        restored_sha = bundles.sha256_file(dst).lower()
        if restored_sha != exp_sha:
            raise RuntimeError(
                f"恢复后 SHA256 校验不匹配：{rel} (actual={restored_sha[:12]}, expected={exp_sha[:12]})"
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

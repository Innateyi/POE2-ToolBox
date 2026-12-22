"""按当前 Steam 内容清单还原工具箱改过的客户端文件。"""
from __future__ import annotations

import hashlib
import os
from pathlib import Path
import re
import shutil
import time

from . import backup, config, filter_engine, safety

FILES = ("_.index.bin", "Tiny.V0.1.bundle.bin")
# 本机 1.0.0c 两个 Steam 构建共用的内容清单。仅在清单 ID 完全相同时可兜底。
KNOWN_DEPOT = "2694491_4620350677933730975"
KNOWN_HASHES = {
    "_.index.bin": "ac4dee26c8ddfcccaf692904818587e539de0358",
    "Tiny.V0.1.bundle.bin": "dd73e2e21706fcb8839e39bfb2ada4b4daa910ee",
}


def _depot_hashes(data: bytes) -> dict[str, str]:
    """只读取明文文件记录的文件名和内容 SHA-1。未识别的格式不作为还原依据。"""
    if not data.startswith(b"\xd0\x17\xf6\x71"):
        return {}
    result = {}
    for name in FILES:
        path = ("Bundles2\\" + name).encode("ascii")
        # Steam 文件记录依次为路径、大小、标志、路径哈希、内容哈希。
        match = re.search(
            re.escape(bytes([10, len(path)]) + path)
            + rb"\x10[\x80-\xff]{0,9}[\x00-\x7f]\x18[\x80-\xff]{0,4}[\x00-\x7f]"
              rb"\x22\x14.{20}\x2a\x14(.{20})", data, re.DOTALL,
        )
        if not match:
            return {}
        result[name] = match[1].hex()
    return result


def original_hashes(game_dir: Path) -> dict[str, str]:
    acf = config.parse_steam_appmanifest(game_dir)
    if not acf or acf.get("appid") != config.STEAM_POE2_APPID:
        return {}
    manifest = Path(acf["manifest_path"])
    text = manifest.read_text(encoding="utf-8", errors="replace")
    depot = re.search(r'"2694491"\s*\{[^{}]*?"manifest"\s*"(\d+)"', text)
    if not depot:
        return {}
    key = "2694491_" + depot[1]
    roots = [manifest.parent.parent, manifest.parent]
    if config.winreg:
        steam = config._read_registry_str(config.winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam", "SteamPath")
        if steam:
            roots.append(Path(steam))
    for root in roots:
        path = root / "depotcache" / (key + ".manifest")
        if path.is_file():
            hashes = _depot_hashes(path.read_bytes())
            if hashes:
                return hashes
    return KNOWN_HASHES.copy() if key == KNOWN_DEPOT else {}


def matches(folder: Path, hashes: dict[str, str]) -> bool:
    if set(hashes) != set(FILES):
        return False
    try:
        for name in FILES:
            with (folder / name).open("rb") as stream:
                if hashlib.file_digest(stream, "sha1").hexdigest() != hashes[name]:
                    return False
    except OSError:
        return False
    return True


def _find_original(game: Path, root: Path, hashes: dict[str, str]) -> Path | None:
    version = config.detect_game_version(game)
    for directory in (root / "original", root):
        for item in backup.list_backups(directory):
            if (item.get("buildid_key") != version.buildid_key
                    or item.get("index_file_count") != version.index_file_count
                    or set(item.get("files", {})) != set(FILES)
                    or item.get("had_libggpk3")):
                continue
            path = Path(item["backup_dir"])
            if matches(path, hashes):
                return path
    return None


def _steam_validate(game: Path) -> dict[str, str]:
    print("未找到同版本原版备份，正在请求 Steam 验证游戏文件。")
    print("请在 Steam 中确认并保持此窗口打开。按 Ctrl+C 可停止等待。", flush=True)
    os.startfile(f"steam://validate/{config.STEAM_POE2_APPID}")
    deadline = time.monotonic() + 3600
    seen_busy = False
    while time.monotonic() < deadline:
        time.sleep(5)
        acf = config.parse_steam_appmanifest(game)
        if not acf or acf.get("stateflags") != "4":
            seen_busy = True
            continue
        hashes = original_hashes(game)
        if matches(game / "Bundles2", hashes):
            return hashes
        if seen_busy and not hashes:
            break
    raise RuntimeError("尚未核实原版文件。请检查 Steam 验证进度，完成后重新选择 [4]。")


def restore_original(game: Path, *, backup_root: Path, cache_root: Path,
                     config_path: Path, filter_dir: Path | None) -> None:
    safety.assert_safe_to_write(game, check_tiny_lock=True)
    folder = game / "Bundles2"
    lib = folder / "LibGGPK3"
    if lib.is_symlink() or lib.is_junction() or lib.resolve().parent != folder.resolve():
        raise RuntimeError("LibGGPK3 指向其他目录，已停止还原。")
    hashes = original_hashes(game)
    if not hashes:
        raise RuntimeError("缺少当前版本的 Steam 原版清单。请在游戏平台验证文件完整性，未使用未经核实的备份。")
    clean = matches(folder, hashes)
    source = _find_original(game, backup_root, hashes)
    if not clean or lib.exists():
        backup.create_pre_write_backup(game, operation_name="before_restore", backup_root=backup_root)
    if not clean:
        if source:
            print(f"正在恢复已核验的原版文件 {source.name}")
            backup.restore_backup(source, game)
        else:
            hashes = _steam_validate(game)
    safety.assert_safe_to_write(game, check_tiny_lock=True)
    if original_hashes(game) != hashes or not matches(folder, hashes):
        raise RuntimeError("客户端版本变化或文件校验失败，已停止清理。")
    # Steam 会修复官方文件，但保留补丁额外创建的外置卷。保留验证前快照。
    if lib.is_dir():
        shutil.rmtree(lib)
    if not source:
        backup.create_pre_write_backup(game, operation_name="verified_original",
                                       backup_root=backup_root / "original")
    print("客户端原版文件校验通过。")
    (cache_root / "price_layer_state.json").unlink(missing_ok=True)
    result = filter_engine.uninstall_managed_filters_and_audio(
        filter_dir=filter_dir, config_path=config_path, cache_root=cache_root,
    )
    print(f"已移除 {len(result['removed_filters'])} 档过滤器和 {result['removed_sfx_count']} 项音效。")
    kept = result["preserved_custom_filters"] + result["preserved_custom_sfx"]
    if kept:
        print(f"保留 {len(kept)} 个自定义文件。")

"""按当前 Steam 内容清单还原工具箱改过的客户端文件。"""
from __future__ import annotations

import hashlib
import os
from pathlib import Path
import re
import shutil
import time
from typing import Any, Callable

from . import backup, config, fonts, ns_filter_engine, overlay_patch, safety

FILES = ("_.index.bin", "Tiny.V0.1.bundle.bin")
# 仅在 Steam 清单 ID 完全一致且本地清单不可用时兜底。
KNOWN_DEPOTS = {
    "2694491_4620350677933730975": {
        "_.index.bin": "ac4dee26c8ddfcccaf692904818587e539de0358",
        "Tiny.V0.1.bundle.bin": "dd73e2e21706fcb8839e39bfb2ada4b4daa910ee",
    },
    "2694491_929911663210155425": {
        "_.index.bin": "0e145b8f4cfa0b6da249114d1ebe21ce8ff65776",
        "Tiny.V0.1.bundle.bin": "01429eab7ee3f8b8436b8ad2813ca291c8e6e1e8",
    },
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
    return KNOWN_DEPOTS.get(key, {}).copy()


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
    raise RuntimeError("尚未核实原版文件。请检查 Steam 验证进度，完成后重新选择 [2]。")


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


def restore_all_defaults(
    game: Path | None,
    *,
    backup_root: Path,
    cache_root: Path,
    config_path: Path,
    filter_dir: Path | str | None = None,
    overlay_dir: Path | str | None = None,
    user_fonts_dir: Path | None = None,
    unregister_hkcu: bool = True,
    notify_windows: bool = True,
    progress_cb: Callable[[str], None] | None = None,
) -> dict[str, Any]:
    """
    一键恢复到使用工具箱之前的默认状态（4 项安全幂等还原）：
      1. 游戏客户端 Bundles2 原版（卸载汉化/功能/物价）；
      2. 删除工具箱托管的 NeverSink小结巴_*.filter / 旧 POE2_1..5_*.filter 与官方小结巴音效（保护用户自改 MP3）；
      3. 还原 PoE Overlay II 汉化补丁（未装或已原版则跳过；运行中自动关闭→还原→重启）；
      4. 卸载用户级「狮尾珍珠」系统字体（HKCU 注册表 + 用户字体目录文件）。
    """
    def _say(msg: str) -> None:
        if progress_cb is not None:
            progress_cb(msg)

    # 1. 游戏客户端原版
    if game is not None:
        _say("[1/4] 正在还原游戏客户端原版文件…")
        restore_original(
            game,
            backup_root=backup_root,
            cache_root=cache_root,
            config_path=config_path,
            filter_dir=None,
        )
        client_res: dict[str, Any] = {"status": "restored", "game_dir": str(game)}
    else:
        client_res = {"status": "skipped", "reason": "未定位游戏目录"}

    # 2. 托管过滤器与官方小结巴音效（不碰用户自建过滤与自改 MP3）
    _say("[2/4] 正在清理工具箱托管的 NeverSink 过滤器与官方小结巴音效…")
    filter_res = ns_filter_engine.uninstall_ns_filters(
        filter_dir=filter_dir,
        cache_root=cache_root,
        config_path=config_path,
    )

    # 3. PoE Overlay II 汉化还原
    _say("[3/4] 正在检查并还原 POE Overlay 汉化补丁…")
    ov_status = overlay_patch.inspect_overlay_status(
        overlay_dir=overlay_dir,
        backup_root=backup_root,
        config_path=config_path,
    )
    if ov_status.get("detected") and ov_status.get("overlay_dir") and ov_status.get("state") != "not_installed":
        ov_target = Path(str(ov_status["overlay_dir"]))
        relaunch = False
        if overlay_patch.find_overlay_processes():
            stop_res = overlay_patch.stop_overlay_processes()
            relaunch = bool(stop_res.get("stopped"))
        ov_restore = overlay_patch.restore_overlay_patch(ov_target, backup_root=backup_root)
        if relaunch:
            overlay_patch.start_overlay_process(ov_target)
        overlay_res: dict[str, Any] = {"status": "restored", "restarted": relaunch, **ov_restore}
    else:
        overlay_res = {
            "status": "skipped",
            "reason": "未检测到 PoE Overlay II" if not ov_status.get("detected") else "已是原版状态",
        }

    # 4. 卸载用户级狮尾珍珠系统字体
    _say("[4/4] 正在卸载用户级狮尾珍珠系统字体…")
    font_res = fonts.uninstall_system_sarasa_silent(
        user_fonts_dir=user_fonts_dir,
        unregister_hkcu=unregister_hkcu,
        notify_windows=notify_windows,
    )

    return {
        "ok": True,
        "client": client_res,
        "filters": filter_res,
        "overlay": overlay_res,
        "fonts": font_res,
    }

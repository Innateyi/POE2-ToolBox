"""打包 Windows 命令行版（功能补丁、汉化、字体、同源物价、POE Overlay 汉化与每日动态物价过滤器 POE2_1..5）。"""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_STORED

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from core import bundles, config, fonts

_CLI_FILTER_JSON_FILES = (
    "market_filter_config.json",
    "market_filter_snapshot.json",
    "ns_xiaojieba_manifest.json",
)
_CLI_SFX_DIRNAME = "小结巴音效"


def _is_excluded_rel(rel: str) -> bool:
    low = rel.lower()
    if "/__pycache__/" in f"/{low}/":
        return True
    if low in ("core/filter_engine.py", "core/ns_filter_engine.py") or low.startswith("core/filter_vendor/"):
        return True
    if low.startswith("assets/filter/"):
        allowed_json = {f"assets/filter/{name}".lower() for name in _CLI_FILTER_JSON_FILES}
        if low in allowed_json:
            return False
        if rel.startswith(f"assets/filter/{_CLI_SFX_DIRNAME}/") and low.endswith(".mp3"):
            return False
        return True
    return False


def build() -> Path:
    version = json.loads(config.VERSION_PATH.read_text("utf-8"))
    if version.get("edition") != "cli":
        raise ValueError("仅打包命令行版")
    patch = config.PATCH_DIR
    meta = config.load_patch_meta()
    schema = json.loads((config.ASSETS_RULES_DIR / "baseline_schema.json").read_bytes())
    mapping = json.loads((config.ASSETS_PRICE_DIR / "item_metadata_map.json").read_bytes())
    if any(doc["game_version"] != meta["game_version"] for doc in (version, schema, mapping)):
        raise ValueError("工具箱、补丁、表结构与物价映射版本不一致")
    if any(schema[key] != meta[key] for key in ("steam_buildid", "index_file_count", "index_bundle_count", "baseitemtypes_signature")):
        raise ValueError("补丁清单和结构基线不一致")
    for name, spec in meta["files"].items():
        if bundles.sha256_file(patch / name).lower() != str(spec["sha256"]).lower():
            raise ValueError(f"补丁文件校验失败 {name}")
    bundles.cold_verify_tiny_entries(patch, meta["verify_entries"])
    fonts.ensure_assets_fonts()
    price_cfg = json.loads((config.ASSETS_PRICE_DIR / "price_config.json").read_text("utf-8"))
    if price_cfg.get("price_color") != "inherit":
        raise ValueError(f"物价颜色配置异常，应为 inherit，当前为 {price_cfg.get('price_color')!r}")

    required = [
        config.PYTHON_EXE,
        config.DOTNET_EXE,
        config.PATCH_BUNDLE3_DLL,
        config.BUNDLE_EXTRACTOR_EXE,
        config.OODLE_DLL,
        ROOT / "core/cli.py",
        ROOT / "core/price_cli.py",
        ROOT / "core/installer.py",
        ROOT / "core/restore.py",
        ROOT / "core/market_filter_data.py",
        ROOT / "core/market_filter_builder.py",
        ROOT / "core/market_filter_validator.py",
        ROOT / "core/market_filter_engine.py",
        config.ASSETS_PRICE_DIR / "price_config.json",
        config.ASSETS_PRICE_DIR / "item_metadata_map.json",
        config.ASSETS_OVERLAY_DIR / "poe_overlay_zh_dict.json",
        config.ASSETS_OVERLAY_DIR / "poe_overlay_zh_translator.cjs",
        *(config.ASSETS_FILTER_DIR / name for name in _CLI_FILTER_JSON_FILES),
    ]
    for path in required:
        if not path.is_file():
            raise FileNotFoundError(path)

    sfx_dir = config.ASSETS_FILTER_DIR / _CLI_SFX_DIRNAME
    sfx_files = sorted(p for p in sfx_dir.glob("*.mp3") if p.is_file() and p.stat().st_size > 0)
    if len(sfx_files) < 60:
        raise FileNotFoundError(f"小结巴语音资产不完整（仅 {len(sfx_files)} 条）：{sfx_dir}")

    files: list[Path] = [
        ROOT / name
        for name in ("POE2补丁工具箱.bat", "README_使用说明.txt", "README.md", "version.json")
    ]
    files.extend(
        p for p in config.CORE_DIR.rglob("*.py")
        if not _is_excluded_rel(p.relative_to(ROOT).as_posix())
    )
    files.extend(config.ASSETS_PRICE_DIR / name for name in ("price_config.json", "item_metadata_map.json"))
    files.extend(
        config.ASSETS_OVERLAY_DIR / name
        for name in ("poe_overlay_zh_dict.json", "poe_overlay_zh_translator.cjs")
    )
    files.extend(config.ASSETS_FILTER_DIR / name for name in _CLI_FILTER_JSON_FILES)
    files.extend(sfx_files)
    files.extend(config.ASSETS_FONTS_DIR / name for name in fonts.EXPECTED_FONT_SHA256)
    files.extend(patch / name for name in (*meta["files"], "patch_meta.json"))
    for folder in (config.RUNTIME_DIR, config.ASSETS_RULES_DIR):
        files.extend(
            p for p in folder.rglob("*")
            if p.is_file()
            and p.name != "baseline_1_0_0c_schema.json"
            and p.suffix not in (".tmp", ".log", ".bak", ".pyc")
            and not _is_excluded_rel(p.relative_to(ROOT).as_posix())
        )

    unique_files = sorted(set(files))
    output = ROOT / "dist_release" / f"POE2补丁工具箱_v{version['toolbox_version']}.zip"
    output.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        archive = Path(temp) / output.name
        with ZipFile(archive, "w", compresslevel=5) as z:
            for path in unique_files:
                rel = path.relative_to(ROOT).as_posix()
                if _is_excluded_rel(rel):
                    raise ValueError(f"禁止打包已移除的旧过滤器文件: {rel}")
                method = ZIP_STORED if path.suffix in (".bin", ".mp3", ".zip") else ZIP_DEFLATED
                z.write(path, "POE2补丁工具箱/" + rel, compress_type=method)
        with ZipFile(archive) as z:
            bad = z.testzip()
            if bad:
                raise ValueError(f"打包校验失败 {bad}")
            leaked = [
                n for n in z.namelist()
                if any(tok in n.lower() for tok in (
                    "/core/filter_engine.py",
                    "/core/filter_vendor/",
                    "/core/ns_filter_engine.py",
                    "/assets/filter/aa音效/",
                    "/assets/filter/neversink_base/",
                    "/assets/filter/sound_manifest.json",
                    "/assets/filter/filter_config.json",
                    "/assets/filter/price_snapshot.json",
                ))
            ]
            if leaked:
                raise ValueError(f"检测到残留旧过滤器文件: {leaked[:5]}")
            stage = Path(temp) / "check"
            z.extractall(stage)
            root = stage / "POE2补丁工具箱"
            python = root / config.PYTHON_EXE.relative_to(ROOT)
            test_filter_dir = stage / "poe2_filters"
            for command in (
                ["core/cli.py", "--self-check", "--data-dir", str(stage / "data")],
                ["core/cli.py", "--status", "--data-dir", str(stage / "data")],
                ["core/price_cli.py", "--status", "--data-dir", str(stage / "data")],
                [
                    "core/cli.py", "--sync-market-filter", "--market-filter-offline",
                    "--data-dir", str(stage / "data"),
                    "--filter-dir", str(test_filter_dir),
                ],
                ["core/price_vendor/build_poe2scout_price_patch.py", "--help"],
            ):
                subprocess.run([str(python), "-B", *command], cwd=root, check=True, stdout=subprocess.DEVNULL)
            for idx_name in (
                "POE2_1_剧情开荒.filter",
                "POE2_2_异界拓荒.filter",
                "POE2_3_异界进阶.filter",
                "POE2_4_高效速刷.filter",
                "POE2_5_终局打宝.filter",
            ):
                if not (test_filter_dir / idx_name).is_file():
                    raise ValueError(f"打包自检未生成过滤器：{idx_name}")
        archive.replace(output)
    return output


if __name__ == "__main__":
    print(build())

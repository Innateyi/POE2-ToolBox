"""打包 Windows 命令行版，排除桌面程序、扩展及本机数据。"""
import json
from pathlib import Path
import sys
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_STORED

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from core import bundles, config, filter_engine, fonts


def build() -> Path:
    version = json.loads(config.VERSION_PATH.read_text("utf-8"))
    if version.get("edition") != "cli":
        raise ValueError("仅打包命令行版")
    patch = config.PATCHES_1_0_0C_DIR
    for name, spec in config.load_patch_1_0_0c_meta()["files"].items():
        if bundles.sha256_file(patch / name) != spec["sha256"]:
            raise ValueError(f"补丁文件校验失败 {name}")
    fonts.ensure_assets_fonts()
    if not filter_engine.inspect_filter_assets()["ok"]:
        raise ValueError("过滤器资源不完整")
    required = [config.PYTHON_EXE, config.DOTNET_EXE, config.PATCH_BUNDLE3_DLL,
                config.BUNDLE_EXTRACTOR_EXE, config.OODLE_DLL, ROOT / "core/restore.py"]
    for path in required:
        if not path.is_file():
            raise FileNotFoundError(path)
    files = [ROOT / name for name in ("POE2补丁工具箱.bat", "README_使用说明.txt", "README.md", "version.json")]
    files.extend(config.CORE_DIR.rglob("*.py"))
    files.extend(config.ASSETS_FONTS_DIR / name for name in fonts.EXPECTED_FONT_SHA256)
    for folder in (config.RUNTIME_DIR, config.ASSETS_FILTER_DIR, config.ASSETS_RULES_DIR, patch):
        files.extend(p for p in folder.rglob("*") if p.is_file() and p.suffix not in (".tmp", ".log", ".bak"))
    output = ROOT / "dist_release" / f"POE2补丁工具箱_v{version['toolbox_version']}.zip"
    output.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        archive = Path(temp) / output.name
        with ZipFile(archive, "w", compresslevel=5) as z:
            for path in sorted(files):
                method = ZIP_STORED if path.suffix in (".bin", ".mp3", ".zip") else ZIP_DEFLATED
                z.write(path, "POE2补丁工具箱/" + path.relative_to(ROOT).as_posix(), compress_type=method)
        with ZipFile(archive) as z:
            bad = z.testzip()
            if bad:
                raise ValueError(f"打包校验失败 {bad}")
        archive.replace(output)
    return output


if __name__ == "__main__":
    print(build())

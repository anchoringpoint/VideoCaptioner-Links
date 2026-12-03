#!/usr/bin/env python3
"""Build a desktop bundle for the current platform with PyInstaller."""

from __future__ import annotations

import argparse
import base64
import hashlib
import os
import platform
import shutil
import stat
import subprocess
import sys
import tarfile
import zipfile
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent.parent
SPEC_FILE = ROOT / "VideoCaptioner.spec"
BUILD_DIR = ROOT / "build"
DIST_DIR = ROOT / "dist"
ARTIFACT_DIR = ROOT / "artifacts"
RUNTIME_DIR = BUILD_DIR / "desktop-runtime"
DENO_VERSION = "2.9.6"
DENO_PACKAGES = {
    "windows-x64": ("win32-x64", "qRGnmVz/Ea6UWPht/S3xFRK17UZ/ls38DSVfgGB17fpASLxPkksqzWUI/BzL9YYoOknYzfc94mySGyInZu/JXw=="),
    "macos-x64": ("darwin-x64", "tPi3CWPRdjW1MaWlvWjORE7Ass5SADdWdj1BF1Q1PEdzi+5u/mC5YhmZzniMiPr81PpaFeqjXaLAsfb8lFsZ0Q=="),
    "macos-arm64": ("darwin-arm64", "V8uO1Aolrl/yvdMb5lOtgtigs8YuZBjrOrgviVMiYkQ0swymFfzkae1wZak4Xi24t7vf7d/eiMb/7ryjjVm+tg=="),
}


def _run(cmd: list[str], **kwargs) -> subprocess.CompletedProcess:
    print("+ " + " ".join(cmd))
    return subprocess.run(cmd, cwd=str(ROOT), check=True, **kwargs)


def _version() -> str:
    try:
        import importlib.metadata

        return importlib.metadata.version("videocaptioner").lstrip("v")
    except Exception:
        pass
    try:
        result = subprocess.run(
            [sys.executable, "-m", "hatchling", "version"],
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            check=True,
        )
        return result.stdout.strip().lstrip("v")
    except Exception:
        result = subprocess.run(
            ["git", "describe", "--tags", "--always"],
            cwd=str(ROOT),
            capture_output=True,
            text=True,
        )
        if result.returncode == 0 and result.stdout.strip():
            return result.stdout.strip().lstrip("v")
    return "0.0.0-dev"


def ensure_version_file(version: str) -> None:
    version_file = ROOT / "videocaptioner" / "_version.py"
    version_file.write_text(f'__version__ = "{version}"\n', encoding="utf-8")
    print(f"Generated {version_file.relative_to(ROOT)} ({version})")


def clean() -> None:
    for path in [BUILD_DIR, DIST_DIR, ARTIFACT_DIR]:
        if path.exists():
            print(f"Removing {path.relative_to(ROOT)}")
            shutil.rmtree(path)


def prepare_ffmpeg() -> None:
    """Download the current platform's static ffmpeg/ffprobe into runtime resources."""
    try:
        from static_ffmpeg.run import (
            get_or_fetch_platform_executables_else_raise,
            get_platform_key,
        )
    except ImportError as exc:
        raise RuntimeError(
            "static-ffmpeg is required for desktop builds. "
            "Run with: uv run --with pyinstaller --with static-ffmpeg python scripts/build_desktop.py"
        ) from exc

    runtime_bin = RUNTIME_DIR / "resource" / "bin"
    runtime_bin.mkdir(parents=True, exist_ok=True)
    cache_dir = BUILD_DIR / "static-ffmpeg" / get_platform_key()
    ffmpeg, ffprobe = get_or_fetch_platform_executables_else_raise(download_dir=str(cache_dir))
    for src in [Path(ffmpeg), Path(ffprobe)]:
        dst = runtime_bin / src.name
        if dst.exists():
            dst.chmod(dst.stat().st_mode | stat.S_IWUSR)
        shutil.copy2(src, dst)
        if platform.system() != "Windows":
            mode = dst.stat().st_mode
            dst.chmod(mode | stat.S_IRUSR | stat.S_IWUSR | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
        print(f"Bundled {dst.relative_to(ROOT)}")


def prepare_deno() -> None:
    package, integrity = DENO_PACKAGES[_platform_tag()]
    filename = f"{package}-{DENO_VERSION}.tgz"
    cache = BUILD_DIR / "deno" / filename
    cache.parent.mkdir(parents=True, exist_ok=True)
    if not cache.exists():
        url = f"https://registry.npmjs.org/@deno/{package}/-/{filename}"
        with urlopen(url, timeout=60) as response:
            cache.write_bytes(response.read())
    digest = hashlib.sha512(cache.read_bytes()).digest()
    if digest != base64.b64decode(integrity):
        cache.unlink()
        raise RuntimeError(f"Deno package failed integrity verification: {filename}")

    deno_name = "deno.exe" if platform.system() == "Windows" else "deno"
    destination = RUNTIME_DIR / "resource" / "bin" / deno_name
    with tarfile.open(cache, "r:gz") as archive:
        binary = archive.extractfile(f"package/{deno_name}")
        if binary is None:
            raise RuntimeError(f"Missing runtime in Deno package: {deno_name}")
        with binary, destination.open("wb") as target:
            shutil.copyfileobj(binary, target)
    if platform.system() != "Windows":
        destination.chmod(0o755)
    _run([str(destination), "--version"])


def prepare_notices() -> None:
    notices = RUNTIME_DIR / "resource" / "licenses"
    notices.mkdir(parents=True, exist_ok=True)
    shutil.copy2(ROOT / "LICENSE", notices / "VideoCaptioner-GPL-3.0.txt")
    shutil.copy2(ROOT / "docs" / "Deno-MIT.txt", notices)
    shutil.copy2(ROOT / "docs" / "third-party-notices.txt", notices)
    ffmpeg_name = "ffmpeg.exe" if platform.system() == "Windows" else "ffmpeg"
    ffmpeg = RUNTIME_DIR / "resource" / "bin" / ffmpeg_name
    details = _run([str(ffmpeg), "-L"], capture_output=True, text=True)
    (notices / "FFmpeg-build.txt").write_text(details.stdout + details.stderr, encoding="utf-8")


def build_pyinstaller() -> None:
    env = os.environ.copy()
    env["VIDEOCAPTIONER_DESKTOP_RUNTIME_DIR"] = str(RUNTIME_DIR)
    _run([
        sys.executable,
        "-m",
        "PyInstaller",
        str(SPEC_FILE),
        "--noconfirm",
        "--distpath",
        str(DIST_DIR),
        "--workpath",
        str(BUILD_DIR / "pyinstaller"),
    ], env=env)


def _platform_tag() -> str:
    system = platform.system().lower()
    machine = platform.machine().lower().replace("amd64", "x64").replace("x86_64", "x64")
    if system == "darwin":
        system = "macos"
    return f"{system}-{machine}"


def _archive_dir(source: Path, archive: Path) -> None:
    archive.parent.mkdir(parents=True, exist_ok=True)
    if archive.exists():
        archive.unlink()
    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for file in sorted(source.rglob("*")):
            if file.is_file():
                zf.write(file, file.relative_to(source.parent))
    print(f"Created {archive.relative_to(ROOT)}")


def verify_bundle() -> None:
    bundle = DIST_DIR / "VideoCaptioner"
    if platform.system() == "Windows":
        exe = bundle / "VideoCaptioner.exe"
    else:
        exe = bundle / "VideoCaptioner"
    if not exe.exists():
        raise RuntimeError(f"Executable not found: {exe}")

    data_root = bundle / "_internal"
    required = [
        data_root / "resource" / "assets" / "logo.png",
        data_root / "resource" / "fonts" / "NotoSansSC-Regular.ttf",
        data_root / "resource" / "subtitle_style" / "ass-default.json",
        data_root / "resource" / "bin" / ("ffmpeg.exe" if platform.system() == "Windows" else "ffmpeg"),
        data_root / "resource" / "bin" / ("ffprobe.exe" if platform.system() == "Windows" else "ffprobe"),
        data_root / "resource" / "bin" / ("deno.exe" if platform.system() == "Windows" else "deno"),
        data_root / "yt_dlp_ejs" / "yt" / "solver" / "core.min.js",
        data_root / "resource" / "licenses" / "VideoCaptioner-GPL-3.0.txt",
    ]
    missing = [str(path.relative_to(ROOT)) for path in required if not path.exists()]
    if missing:
        raise RuntimeError("Missing bundled resources:\n  - " + "\n  - ".join(missing))
    print(f"Verified desktop bundle: {bundle.relative_to(ROOT)}")


def archive(version: str) -> None:
    bundle = DIST_DIR / "VideoCaptioner"
    tag = _platform_tag()
    if tag == "windows-x64":
        ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
        executable = ARTIFACT_DIR / "VideoCaptioner-Windows-x64.exe"
        shutil.copy2(DIST_DIR / executable.name, executable)
        with executable.open("rb") as file:
            digest = hashlib.file_digest(file, "sha256").hexdigest()
        executable.with_suffix(".exe.sha256").write_text(
            f"{digest}  {executable.name}\n", encoding="ascii"
        )
        print(f"Created {executable.relative_to(ROOT)}")
        return
    _archive_dir(bundle, ARTIFACT_DIR / f"VideoCaptioner-{version}-{tag}.zip")
    app = DIST_DIR / "VideoCaptioner.app"
    if app.exists():
        _archive_dir(app, ARTIFACT_DIR / f"VideoCaptioner-{version}-{tag}-app.zip")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", help="Version to embed in the packaged app")
    parser.add_argument("--clean", action="store_true", help="Remove build/dist/artifacts first")
    parser.add_argument("--no-archive", action="store_true", help="Build and verify without creating zip archives")
    args = parser.parse_args()

    version = args.version or _version()
    if args.clean:
        clean()
    ensure_version_file(version)
    prepare_ffmpeg()
    prepare_deno()
    prepare_notices()
    build_pyinstaller()
    verify_bundle()
    if not args.no_archive:
        archive(version)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

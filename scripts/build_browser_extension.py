"""Package the extension with a pinned browser Sherpa-ONNX runtime and no model weights."""

import hashlib
import json
import shutil
import subprocess
import tarfile
import tempfile
from io import BytesIO
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "browser-extension"
CACHE = ROOT / "build" / "sensevoice"
STAGING = ROOT / "build" / "browser-extension"
RUNTIME = ("https://huggingface.co/spaces/k2-fsa/"
           "web-assembly-vad-asr-sherpa-onnx-zh-zipformer-ctc/resolve/9d5fc71d88ab/")
GLUE = "sherpa-onnx-wasm-main-vad-asr.js"
WASM = "sherpa-onnx-wasm-main-vad-asr.wasm"
ASR = "sherpa-onnx-asr.js"
FILES = {
    GLUE: "8a7f50a3e4e5930749e8aff9ad98f03753b87490e7796c576947611439dae9d0",
    WASM: "e4dead1d159c531282e635069fa9e028175dee71f3f90908186994655425b3ce",
    ASR: "6297ed7520e0b4569486cd89be89045146728605418254fec4172194abc36c8d",
    "LICENSE": "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
}
ORT_LICENSE_ARCHIVE = (
    "https://files.pythonhosted.org/packages/5b/00/"
    "e3946a582f95ee58202129f5e12a509a0859d16d0aebd126c872c31e4fa0/"
    "onnxruntime-1.17.1-cp38-cp38-win32.whl"
)
ORT_LICENSE_SHA256 = "835d38fa1064841679433b1aa8138b5e1218ddf0cfa7a3ae0d056d8fd9cec713"
PROTOBUF_LICENSE_SHA256 = "c04b4216f1cd4c5a4f7fb2f2a1b0ae70d847e9e0cac7c9dee9bf8cc03177c449"
MEDIA_PACKAGES = {
    "m3u8-parser": ("7.2.1", "2266b1859cb4490567f4ce5d99dd442bc0e783d7a9c2f173f56bd1e50b0385c9",
                    "m3u8-parser.min.js"),
    "mpd-parser": ("1.4.1", "a38ed90f5f2db20f1812149e5bffbfcc9257890260f927cef309b1ec9906a967",
                   "mpd-parser.min.js"),
    "mux.js": ("6.3.0", "361f23f7793a546dd63a1047e72a462c39cf1a3b3ec3a1d8b2bd652527d59622",
               "mux-mp4.min.js"),
}


def pinned_download(name, url, digest):
    path = CACHE / name
    if path.is_file():
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() == digest:
            return data
    with urlopen(url, timeout=60) as source:
        data = source.read()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"Checksum mismatch for {name}")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return data


def runtime_file(name):
    url = (RUNTIME + name if name != "LICENSE"
           else "https://raw.githubusercontent.com/k2-fsa/sherpa-onnx/v1.12.15/LICENSE")
    return pinned_download(name, url, FILES[name])


def add_onnxruntime_notices(vendor):
    # The WASM includes ORT 1.17.1. Extract the notices from the matching
    # upstream distribution without shipping any of its native binaries.
    data = pinned_download("onnxruntime-1.17.1-notices.whl", ORT_LICENSE_ARCHIVE, ORT_LICENSE_SHA256)
    with ZipFile(BytesIO(data)) as package:
        for name in ("LICENSE", "ThirdPartyNotices.txt"):
            (vendor / f"ONNX-Runtime-{name}").write_bytes(package.read(f"onnxruntime/{name}"))


def add_media_parsers(vendor):
    for name, (version, digest, script) in MEDIA_PACKAGES.items():
        archive = f"{name}-{version}.tgz"
        data = pinned_download(archive, f"https://registry.npmjs.org/{name}/-/{archive}", digest)
        with tarfile.open(fileobj=BytesIO(data), mode="r:gz") as package:
            (vendor / script).write_bytes(package.extractfile(f"package/dist/{script}").read())
            (vendor / f"{name}-LICENSE").write_bytes(package.extractfile("package/LICENSE").read())
    source = ROOT / "scripts" / "browser-media"
    lock = (source / "package-lock.json").read_bytes()
    tools = CACHE / "browser-media" / hashlib.sha256(lock).hexdigest()[:16]
    tools.mkdir(parents=True, exist_ok=True)
    for name in ("package.json", "package-lock.json", "sabr.mjs"):
        shutil.copy2(source / name, tools / name)
    if not (tools / "node_modules" / ".package-lock.json").is_file():
        npm = shutil.which("npm.cmd") or shutil.which("npm")
        if not npm:
            raise RuntimeError("Building the browser extension requires Node.js and npm.")
        subprocess.run([npm, "ci", "--ignore-scripts", "--no-audit", "--no-fund"], cwd=tools, check=True)
    subprocess.run(["node", str(tools / "sabr.mjs"), str(vendor / "youtube-sabr.js")], check=True)
    shutil.copy2(tools / "node_modules" / "googlevideo" / "LICENSE", vendor / "googlevideo-LICENSE")
    protobuf_license = pinned_download(
        "bufbuild-protobuf-2.17.0-LICENSE",
        "https://raw.githubusercontent.com/bufbuild/protobuf-es/v2.17.0/LICENSE",
        PROTOBUF_LICENSE_SHA256,
    )
    (vendor / "bufbuild-protobuf-LICENSE").write_bytes(protobuf_license)


def main():
    # The official demo prepends its own model bundle loader. The pinned loader
    # below starts at the Emscripten runtime and receives files through MEMFS.
    glue = runtime_file(GLUE).decode("utf-8")
    _, tail = glue.split("var moduleOverrides=", 1)
    assert tail.endswith("run();\n") or tail.endswith("run();")
    loader = ("export default function loadSherpa(Module) {\nvar moduleOverrides="
              + tail.rstrip().removesuffix("run();")
              + "Module.FS = FS;\nrun();\n}\n")
    with tempfile.TemporaryDirectory(dir=ROOT / "build") as directory:
        output = Path(directory)
        for path in [*SOURCE.iterdir(), ROOT / "LICENSE"]:
            if path.is_file():
                if path.suffix in {".onnx", ".data", ".bin"}:
                    raise ValueError(f"Unexpected model file: {path.name}")
                shutil.copy2(path, output)
        vendor = output / "vendor"
        vendor.mkdir()
        (vendor / "sherpa-runtime.js").write_text(loader, encoding="utf-8")
        (vendor / WASM).write_bytes(runtime_file(WASM))
        (vendor / ASR).write_bytes(runtime_file(ASR) + b"\nexport { OfflineRecognizer };\n")
        (vendor / "Sherpa-ONNX-LICENSE").write_bytes(runtime_file("LICENSE"))
        add_onnxruntime_notices(vendor)
        add_media_parsers(vendor)
        version = json.loads((output / "manifest.json").read_text(encoding="utf-8"))["version"]
        filename = f"VideoCaptioner-Links-Chrome-{version}.zip"
        candidate = output / filename
        files = sorted(path for path in output.rglob("*") if path.is_file())
        with ZipFile(candidate, "w", ZIP_DEFLATED, compresslevel=9) as package:
            for path in files:
                package.write(path, path.relative_to(output))
        if candidate.stat().st_size > 5_000_000:
            raise ValueError("Extension ZIP exceeds 5 MB")
        target = ROOT / "artifacts" / filename
        target.parent.mkdir(exist_ok=True)
        candidate.replace(target)
        STAGING.mkdir(parents=True, exist_ok=True)
        # Prior builds may still have model files in the unpacked staging directory.
        for name in ("models", "vendor", "whisper.js", "whisper-model-info.json", "audio-language.js"):
            old = STAGING / name
            if old.is_dir():
                if not old.resolve().is_relative_to(STAGING.resolve()) or old.is_symlink():
                    raise ValueError(f"Unexpected staging path: {old}")
                shutil.rmtree(old)
            else:
                old.unlink(missing_ok=True)
        shutil.copytree(output, STAGING, dirs_exist_ok=True)
        print(f"{target} ({target.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()

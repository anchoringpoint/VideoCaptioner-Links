"""Package the extension with a pinned browser Sherpa-ONNX runtime and no model weights."""

import hashlib
import json
import shutil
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

"""Package the browser extension with a pinned, offline Whisper Base model."""

import base64
import hashlib
import json
import shutil
import tarfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "browser-extension"
CACHE = ROOT / "build" / "browser-extension-tests" / "offline-assets"
STAGING = ROOT / "build" / "browser-extension"
TRANSFORMERS = "https://registry.npmjs.org/@huggingface/transformers/-/transformers-4.3.2.tgz"
ORT = "https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.31.0-dev.20260914-8d85527a0.tgz"
ORT_LICENSES = "https://files.pythonhosted.org/packages/a6/13/0f1699f6de549c9324bc9112a2a85b14c517904cd11b562a654643b755a1/onnxruntime-1.30.0-cp312-cp312-win_amd64.whl"
MODEL = "Xenova/whisper-base"
MODEL_REVISION = "64da57285918e20ea79ea5c88eed7197933abaa8"
MODEL_FILES = {
    "README.md": "dc362c71002d21febf5cd5256713cd9406d0eb5c32631f73a39791af6029ce9d",
    "config.json": "d1d347fdb422e6347c2f843a90d375aa67ea3f4b3e20d2c3075f9a9f6243685b",
    "generation_config.json": "3bba359e33fdd6dc1c10f71846a477d339b0242f462f70ea1dd73274caa38d05",
    "preprocessor_config.json": "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d",
    "tokenizer_config.json": "2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce",
    "tokenizer.json": "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566",
    "onnx/encoder_model_quantized.onnx": "3e345e977b55620a37c0c2b2af0644e019afdfad562dcf71eb929bb7274285f9",
    "onnx/decoder_model_merged_quantized.onnx": "a6beb6baabb66f00b6a686d828c95ffca6146d51900cbad0266cad38f64cf861",
}


def checksum(path, algorithm):
    digest = hashlib.new(algorithm)
    with path.open("rb") as source:
        for data in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(data)
    return digest.digest()


def download(url, path, expected=None, algorithm="sha256"):
    if path.is_file() and (expected is None or checksum(path, algorithm) == expected):
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(3):
        with NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
            temporary = Path(tmp.name)
        try:
            with urlopen(url, timeout=45) as response, temporary.open("wb") as output:
                shutil.copyfileobj(response, output)
            if expected is not None and checksum(temporary, algorithm) != expected:
                raise ValueError(f"Checksum mismatch for {path.name}")
            temporary.replace(path)
            return path
        except (OSError, ValueError):
            if attempt == 2:
                raise
        finally:
            temporary.unlink(missing_ok=True)


def use_files(archive, files):
    with tarfile.open(archive) as tar:
        for member, destination in files.items():
            target = STAGING / destination
            target.parent.mkdir(parents=True, exist_ok=True)
            with tar.extractfile(f"package/{member}") as source, target.open("wb") as output:
                shutil.copyfileobj(source, output)
    return files.values()


def save_model(entry):
    name, digest = entry
    relative = Path("models") / MODEL / name
    url = f"https://huggingface.co/{MODEL}/resolve/{MODEL_REVISION}/{name}"
    cached = download(url, CACHE / relative, bytes.fromhex(digest))
    destination = STAGING / relative
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(cached, destination)
    return relative


def main():
    STAGING.mkdir(parents=True, exist_ok=True)
    files = []
    for file in [*SOURCE.iterdir(), ROOT / "LICENSE"]:
        if file.is_file():
            shutil.copy2(file, STAGING)
            files.append(file.name)

    with ThreadPoolExecutor(max_workers=8) as pool:
        hf = pool.submit(
            download, TRANSFORMERS, CACHE / "transformers-4.3.2.tgz",
            base64.b64decode("V3+dqf3iWlRYJ9I9GreM3zGQd0lAXnnoPeddmkOQYWAEE4l/+Fi6p7tx/qVUJlKQgLXGim2W76rTOzz+eC0i7g=="),
            "sha512",
        )
        ort = pool.submit(
            download, ORT, CACHE / "onnxruntime-web-1.31.0-dev.tgz",
            base64.b64decode("Iy7rtadoBgxS/LLvDr3QW38DB1PNXRnr0GJMcL0TAt7c9qjgVQl83UlGCVyeAnK2InpmW8Uc3PL8XIuqtDeF6g=="),
            "sha512",
        )
        model = pool.map(save_model, MODEL_FILES.items())
        notices = pool.submit(
            download, ORT_LICENSES, CACHE / "onnxruntime-1.30.0-license-source.whl",
            bytes.fromhex("f3501472571f1b1eee50e017851e7929f5ea37312d2d8c2494a19e8fc58b4a38"),
        )
        files.extend(use_files(hf.result(), {
            "dist/transformers.min.js": "vendor/transformers.min.js",
            "LICENSE": "vendor/Transformers.js-LICENSE",
        }))
        files.extend(use_files(ort.result(), {
            f"dist/ort-wasm-simd-threaded.{ext}": f"vendor/ort-wasm-simd-threaded.{ext}"
            for ext in ("mjs", "wasm")
        }))
        with ZipFile(notices.result()) as wheel:
            for name in ("LICENSE", "ThirdPartyNotices.txt"):
                path = next(path for path in wheel.namelist() if Path(path).name == name)
                destination = f"vendor/ONNXRuntime-{name}"
                (STAGING / destination).write_bytes(wheel.read(path))
                files.append(destination)
        model_files = tuple(model)
        files.extend(path.as_posix() for path in model_files)
        model_info = {
            "name": "Whisper Base",
            "weightBytes": sum((STAGING / path).stat().st_size for path in model_files if path.suffix == ".onnx"),
            "files": [path.as_posix() for path in model_files if path.suffix != ".md"],
        }
        (STAGING / "whisper-model-info.json").write_text(json.dumps(model_info), encoding="utf-8")
        files.append("whisper-model-info.json")

    manifest = json.loads((STAGING / "manifest.json").read_text(encoding="utf-8"))
    target = ROOT / "artifacts" / f"VideoCaptioner-Links-Chrome-{manifest['version']}.zip"
    target.parent.mkdir(exist_ok=True)
    with ZipFile(target, "w", ZIP_DEFLATED) as package:
        for name in sorted(files):
            package.write(STAGING / name, name)
    print(target)


if __name__ == "__main__":
    main()

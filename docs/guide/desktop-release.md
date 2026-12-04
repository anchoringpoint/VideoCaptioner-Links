# Windows desktop release build

The [latest release](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/latest) includes the Windows x64 desktop executable and the browser extension ZIP. The browser package is also listed under its own extension release tag.

## Build locally on Windows

```bash
uv sync --frozen
uv run --with pyinstaller --with static-ffmpeg python scripts/build_desktop.py --clean
uv run python scripts/smoke_desktop.py dist/VideoCaptioner
```

The build bundles FFmpeg, FFprobe, and Deno for the desktop app. The smoke test runs the packaged executable and checks subtitle synthesis. The GitHub Actions desktop workflow builds on Windows and publishes the executable and its checksum for desktop version tags.

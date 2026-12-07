# Windows desktop release build

The Windows x64 executable is available from the [desktop download guide](desktop.md). Desktop releases use `v*` tags. The repository's Latest link opens the browser extension release.

## Build locally on Windows

```bash
uv sync --frozen
uv run --with pyinstaller --with static-ffmpeg python scripts/build_desktop.py --clean
uv run python scripts/smoke_desktop.py dist/VideoCaptioner
```

The build bundles FFmpeg, FFprobe, and Deno for the desktop app. The smoke test runs the packaged executable and checks subtitle synthesis. The GitHub Actions desktop workflow builds on Windows and publishes the executable and its checksum for desktop version tags.

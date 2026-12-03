"""download command — download online video via yt-dlp."""

from argparse import Namespace
from pathlib import Path
from typing import Any

from videocaptioner.cli import exit_codes as EXIT
from videocaptioner.cli import output


def run(args: Namespace, config: dict) -> int:
    url = args.url
    out_dir = getattr(args, "output", None) or "."
    quiet = getattr(args, "quiet", False)
    playlist = getattr(args, "playlist", False)

    try:
        import yt_dlp
    except ImportError:
        output.error("yt-dlp is not available")
        output.hint("Install the official package with: pip install videocaptioner")
        return EXIT.DEPENDENCY_MISSING

    Path(out_dir).mkdir(parents=True, exist_ok=True)

    progress = None if quiet else output.ProgressLine(f"Downloading {url}").start()

    try:
        from videocaptioner.config import APPDATA_PATH

        ydl_opts: dict[str, Any] = {
            "format": "bestvideo+bestaudio/best",
            "paths": {"home": str(Path(out_dir).resolve())},
            "outtmpl": (
                "%(title).90B [%(extractor_key)s-%(id)s].%(ext)s"
                if playlist else "%(title)s.%(ext)s"
            ),
            "noplaylist": not playlist,
            "ignoreerrors": playlist,
            "quiet": quiet,
            "no_warnings": quiet,
        }
        cookiefile = APPDATA_PATH / "cookies.txt"
        if cookiefile.is_file():
            ydl_opts["cookiefile"] = str(cookiefile)
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:  # type: ignore[arg-type]
            if ydl.download([url]):
                raise RuntimeError("One or more videos could not be downloaded")

        if progress:
            progress.finish(f"Downloaded to {out_dir}/")
        return EXIT.SUCCESS

    except Exception as e:
        if progress:
            progress.fail(str(e))
        else:
            output.error(str(e))
        return EXIT.RUNTIME_ERROR

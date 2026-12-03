import shutil
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

import yt_dlp
from PyQt5.QtCore import QThread, pyqtSignal
from yt_dlp.postprocessor import PostProcessor
from yt_dlp.utils import DownloadCancelled

from videocaptioner.config import APPDATA_PATH
from videocaptioner.core.asr import transcribe
from videocaptioner.core.entities import TranscribeConfig
from videocaptioner.core.utils.logger import setup_logger
from videocaptioner.core.utils.video_utils import video2audio

logger = setup_logger("link_subtitle_thread")


@dataclass(frozen=True)
class LinkTranscript:
    title: str
    description: str
    text: str


def parse_video_links(text: str) -> list[str]:
    """Read one supported video link per nonblank line, in input order."""
    urls = []
    for line_number, line in enumerate(text.splitlines(), start=1):
        url = line.strip()
        if not url:
            continue
        try:
            parsed = urlsplit(url)
            host = parsed.hostname or ""
            valid = (
                parsed.scheme in ("http", "https")
                and not any(char.isspace() for char in url)
                and (
                    host in ("b23.tv", "youtu.be", "bilibili.com", "youtube.com")
                    or host.endswith((".bilibili.com", ".youtube.com"))
                )
            )
        except ValueError:
            valid = False
        if not valid:
            raise ValueError(f"第 {line_number} 行请输入有效的 B 站或 YouTube 链接。")
        urls.append(url)
    return list(dict.fromkeys(urls))


class DownloadedMediaPP(PostProcessor):
    """Pass each final file to the worker after yt-dlp moves it into place."""

    def __init__(self, downloader, callback):
        super().__init__(downloader)
        self.callback = callback

    def run(self, info):
        self.callback(info)
        return [], info


class DownloadLogger:
    def __init__(self, on_error):
        self.on_error = on_error

    def debug(self, message):
        logger.debug(message)

    def warning(self, message):
        logger.warning(message)

    def error(self, message):
        logger.error(message)
        self.on_error(message)


class LinkSubtitleThread(QThread):
    progress = pyqtSignal(int, str)
    transcript_ready = pyqtSignal(LinkTranscript)
    video_ready = pyqtSignal(str)
    item_failed = pyqtSignal(str)

    def __init__(
        self,
        urls: list[str],
        output_dir: Path,
        *,
        transcribe_config: TranscribeConfig | None,
        expand_list: bool,
    ):
        super().__init__()
        self.urls = urls
        self.output_dir = output_dir
        self.transcribe_config = transcribe_config
        self.subtitles = transcribe_config is not None
        self.expand_list = expand_list
        self.seen_paths: set[Path] = set()
        self.last_progress = None
        self.errors = 0

    def run(self):
        try:
            if not shutil.which("ffmpeg"):
                raise RuntimeError("请先安装 FFmpeg，或将它放在程序的 resource/bin 目录。")
            if self.subtitles:
                with TemporaryDirectory(prefix="videocaptioner-") as temp_dir:
                    self._download(Path(temp_dir))
            else:
                self.output_dir.mkdir(parents=True, exist_ok=True)
                self._download(self.output_dir)
        except DownloadCancelled:
            logger.info("链接任务已停止")
        except Exception as exc:
            logger.exception("链接任务失败")
            self._report_error(str(exc))

    def _download(self, target_dir: Path):
        options = {
            "format": (
                "bestaudio/best"
                if self.subtitles
                else "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best"
            ),
            "paths": {"home": str(target_dir.resolve())},
            "outtmpl": "%(title).90B [%(extractor_key)s-%(id)s].%(ext)s",
            "noplaylist": not self.expand_list,
            "windowsfilenames": True,
            "quiet": True,
            "noprogress": True,
            "ignoreerrors": True,
            "socket_timeout": 20,
            "logger": DownloadLogger(self._report_error),
            "progress_hooks": [self._on_download_progress],
        }
        cookiefile = APPDATA_PATH / "cookies.txt"
        if cookiefile.is_file():
            options["cookiefile"] = str(cookiefile)

        with yt_dlp.YoutubeDL(options) as downloader:
            downloader.add_post_processor(
                DownloadedMediaPP(downloader, self._on_media_downloaded), when="after_move"
            )
            for index, url in enumerate(self.urls, start=1):
                self._check_interruption()
                self.progress.emit(-1, f"正在解析链接 {index}/{len(self.urls)}")
                download_count = len(self.seen_paths)
                error_count = self.errors
                result = downloader.extract_info(url)
                if (
                    len(self.seen_paths) == download_count
                    and self.errors == error_count
                    and (not result or result.get("entries") == [])
                ):
                    self._report_error(f"未找到可下载的视频：{url}")

    def _on_download_progress(self, status):
        self._check_interruption()
        if status["status"] != "downloading":
            return
        info = status.get("info_dict", {})
        size = status.get("total_bytes") or status.get("total_bytes_estimate")
        percent = min(100, int(100 * status.get("downloaded_bytes", 0) / size)) if size else -1
        progress = (percent, f"正在下载 · {info.get('title') or info.get('id') or ''}")
        if progress != self.last_progress:
            self.last_progress = progress
            self.progress.emit(*progress)

    def _on_media_downloaded(self, info):
        self._check_interruption()
        title = info.get("title") or info["id"]
        try:
            path = Path(info["filepath"])
            if path in self.seen_paths:
                return
            if not path.is_file():
                raise FileNotFoundError("下载完成后未找到媒体文件")
            self.seen_paths.add(path)
            if self.subtitles:
                description = info.get("description")
                description = description.strip() if isinstance(description, str) else ""
                if description == "-":
                    description = ""
                try:
                    text = self._get_transcript(path, title)
                finally:
                    path.unlink(missing_ok=True)
                self.transcript_ready.emit(LinkTranscript(title, description, text))
            else:
                self.video_ready.emit(str(path))
        except DownloadCancelled:
            raise
        except Exception as exc:
            logger.exception("处理媒体文件失败")
            self._report_error(f"{title}：{exc}")

    def _get_transcript(self, media_path: Path, title: str) -> str:
        self.progress.emit(-1, f"正在提取音频 · {title}")
        with TemporaryDirectory(prefix="asr-", dir=media_path.parent) as temp_dir:
            audio_path = Path(temp_dir) / "audio.wav"
            if not video2audio(str(media_path), output=str(audio_path)):
                raise RuntimeError("音频转换失败")
            self._check_interruption()

            def on_progress(percent, message):
                self._check_interruption()
                self.progress.emit(percent, f"{title} · {message}")

            self.progress.emit(-1, f"正在转录 · {title}")
            assert self.transcribe_config is not None
            asr_data = transcribe(str(audio_path), self.transcribe_config, callback=on_progress)
        self._check_interruption()
        transcript = asr_data.to_txt().strip()
        if not transcript:
            raise RuntimeError("未识别到字幕文本")
        return transcript

    def _report_error(self, message: str):
        self.errors += 1
        self.item_failed.emit(message)

    def _check_interruption(self):
        if self.isInterruptionRequested():
            raise DownloadCancelled()

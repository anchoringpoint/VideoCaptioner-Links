import re
import shutil
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import SplitResult, parse_qs, urlsplit

import requests
import yt_dlp
from PyQt5.QtCore import QThread, pyqtSignal
from yt_dlp.postprocessor import PostProcessor
from yt_dlp.utils import DownloadCancelled, format_bytes, remove_terminal_sequences

from videocaptioner.config import APPDATA_PATH
from videocaptioner.core.asr import transcribe
from videocaptioner.core.entities import TranscribeConfig, TranscribeModelEnum
from videocaptioner.core.utils.logger import setup_logger
from videocaptioner.core.utils.video_utils import video2audio

logger = setup_logger("link_subtitle_thread")

ASR_PROGRESS = {
    "initializing": "正在初始化转录",
    "converting_audio": "正在转换音频",
    "uploading": "正在上传音频",
    "creating_task": "正在提交转录任务",
    "transcribing": "正在识别语音",
    "processing": "正在处理转录结果",
    "completed": "正在整理字幕",
}


@dataclass(frozen=True)
class LinkTranscript:
    title: str
    description: str
    text: str


def _watch_later_video(parsed: SplitResult) -> str | None:
    if parsed.hostname not in ("www.bilibili.com", "bilibili.com") or parsed.path.rstrip("/") not in (
        "/list/watchlater", "/medialist/play/watchlater", "/watchlater", "/watchlater/list"
    ):
        return None
    params = parse_qs(parsed.query)
    bvid = params.get("bvid", [""])[0]
    aid = (params.get("oid") or params.get("aid") or [""])[0].removeprefix("av")
    legacy = re.match(r"^/?(BV[0-9A-Za-z]+|av[0-9]+)(?:/p([1-9]\d*))?/?(?:\?|$)", parsed.fragment)
    if re.fullmatch(r"BV[0-9A-Za-z]+", bvid):
        video_id = bvid
    elif re.fullmatch(r"[1-9]\d*", aid, flags=re.ASCII):
        video_id = f"av{aid}"
    elif legacy:
        video_id = legacy[1]
    else:
        return None

    part = (params.get("p") or [legacy[2] if legacy else None])[0]
    suffix = f"?p={part}" if part and part != "1" and re.fullmatch(r"[1-9]\d*", part, flags=re.ASCII) else ""
    return f"https://www.bilibili.com/video/{video_id}/{suffix}"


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
        urls.append(_watch_later_video(parsed) or url)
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
        detail = remove_terminal_sequences(message).removeprefix("ERROR: ").strip()
        self.on_error(f"解析或下载失败：{detail}")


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
            self._report_error(str(exc) or type(exc).__name__)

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
            "postprocessor_hooks": [self._on_postprocess_progress],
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
                try:
                    result = downloader.extract_info(url)
                except DownloadCancelled:
                    raise
                except Exception as exc:
                    logger.exception("无法解析或下载链接 %s", url)
                    if self.errors == error_count:
                        self._report_error(f"解析或下载失败 · 第 {index} 个链接：{exc}")
                    continue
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
        received = status.get("downloaded_bytes") or 0
        percent = min(100, int(100 * received / size)) if size else -1
        detail = f"{percent}%" if percent >= 0 else format_bytes(received)
        media = "音频" if self.subtitles or info.get("vcodec") == "none" else "视频"
        progress = (percent, f"正在下载{media} {detail} · {self._item_label(info)}")
        if progress != self.last_progress:
            self.last_progress = progress
            self.progress.emit(*progress)

    def _on_postprocess_progress(self, status):
        self._check_interruption()
        if status.get("status") != "started":
            return
        phase = {"Merger": "正在合并音视频", "MoveFiles": "正在保存媒体文件"}.get(
            status.get("postprocessor")
        )
        if phase:
            self.progress.emit(-1, f"{phase} · {self._item_label(status['info_dict'])}")

    @staticmethod
    def _item_label(info):
        title = info.get("title") or info.get("id") or "视频"
        index = info.get("playlist_index")
        total = info.get("playlist_count") or info.get("n_entries")
        if index:
            return f"第 {index}/{total} 项 · {title}" if total else f"第 {index} 项 · {title}"
        return title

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
                    text = self._get_transcript(path, self._item_label(info))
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

            config = self.transcribe_config
            assert config is not None

            def on_progress(percent, message):
                self._check_interruption()
                section, separator, phase = message.partition(": ")
                phase = phase if separator else section
                label = ASR_PROGRESS.get(phase, phase)
                if separator:
                    label = f"音频段 {section} · {label}"
                if config.transcribe_model == TranscribeModelEnum.BIJIAN:
                    percent = -1
                self.progress.emit(percent, f"{label} · {title}")

            self.progress.emit(-1, f"正在转录 · {title}")
            try:
                asr_data = transcribe(str(audio_path), config, callback=on_progress)
            except DownloadCancelled:
                raise
            except requests.exceptions.Timeout as exc:
                raise RuntimeError("转录网络请求超时，请检查网络后重试。") from exc
            except requests.exceptions.ConnectionError as exc:
                raise RuntimeError("无法连接转录服务，请检查网络后重试。") from exc
            except requests.exceptions.HTTPError as exc:
                status = exc.response.status_code if exc.response is not None else "未知"
                raise RuntimeError(f"转录服务请求失败（HTTP {status}）。") from exc
            except Exception as exc:
                raise RuntimeError(f"语音转录失败：{str(exc) or type(exc).__name__}") from exc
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

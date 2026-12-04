from pathlib import Path
from unittest.mock import Mock

import pytest
import requests
from PyQt5.QtWidgets import QApplication
from yt_dlp import YoutubeDL
from yt_dlp.extractor.common import InfoExtractor

from videocaptioner.core.asr.asr_data import ASRData, ASRDataSeg
from videocaptioner.core.entities import TranscribeConfig, TranscribeModelEnum
from videocaptioner.ui.thread import link_subtitle_thread as link_thread
from videocaptioner.ui.view.link_subtitle_interface import LinkSubtitleInterface


def test_parse_video_links_preserves_order_and_removes_repeats():
    youtube = "https://www.youtube.com/playlist?list=123"
    bilibili = "https://b23.tv/abc"
    assert link_thread.parse_video_links(f"  {youtube}\n\n{bilibili}\n{youtube}") == [
        youtube,
        bilibili,
    ]
    with pytest.raises(ValueError, match="2"):
        link_thread.parse_video_links(f"{youtube}\nhttps://youtube.com.example.net/video")


def test_watch_later_player_links_are_converted_to_original_videos():
    base = "https://www.bilibili.com"
    urls = [
        f"{base}/list/watchlater?bvid=BV1234567890&oid=12345&p=2&spm_id_from=1",
        f"{base}/medialist/play/watchlater?oid=56789",
        f"{base}/watchlater/list#/BV9876543210/p3",
        f"{base}/list/watchlater",
        f"{base}/video/BV1234567890/?p=2",
    ]
    assert link_thread.parse_video_links("\n".join(urls)) == [
        f"{base}/video/BV1234567890/?p=2",
        f"{base}/video/av56789/",
        f"{base}/video/BV9876543210/?p=3",
        f"{base}/list/watchlater",
    ]


@pytest.mark.parametrize("subtitles", [False, True])
def test_playlist_processes_later_items_after_a_download_error(tmp_path, monkeypatch, subtitles):
    source = tmp_path / "source.mp4"
    source.write_bytes(b"media payload")
    playlist_url = "https://www.youtube.com/playlist?list=123"

    class FixturePlaylistIE(InfoExtractor):
        _VALID_URL = r"https://www\.youtube\.com/playlist\?list=(?P<id>\d+)"

        def _real_extract(self, url):
            return self.playlist_result(
                [
                    {
                        "id": str(index),
                        "title": "Same title",
                        "description": description,
                        "url": path.as_uri(),
                    }
                    for index, (path, description) in enumerate(
                        [
                            (source, "  Intro\nMore details\n"),
                            (tmp_path / "missing.mp4", None),
                            (source, None),
                            (source, " - "),
                        ],
                        1,
                    )
                ],
                self._match_id(url),
            )

    def fixture_downloader(options):
        assert not options["noplaylist"]
        downloader = YoutubeDL({**options, "enable_file_urls": True, "retries": 0}, auto_init=False)
        downloader.add_info_extractor(FixturePlaylistIE())
        return downloader

    audio_paths = []

    def extract_audio(input_file, output):
        assert Path(input_file).read_bytes() == b"media payload"
        Path(output).write_bytes(b"audio payload")
        audio_paths.append(Path(output))
        return True

    def fake_transcribe(audio_path, config, callback):
        assert Path(audio_path).read_bytes() == b"audio payload"
        assert config.transcribe_model == TranscribeModelEnum.BIJIAN
        assert not config.need_word_time_stamp
        callback(10, "uploading")
        callback(60, "transcribing")
        return ASRData([ASRDataSeg("Subtitle text", 0, 1000)])

    monkeypatch.setattr(link_thread.yt_dlp, "YoutubeDL", fixture_downloader)
    monkeypatch.setattr(link_thread, "APPDATA_PATH", tmp_path)
    monkeypatch.setattr(link_thread.shutil, "which", lambda name: name)
    monkeypatch.setattr(link_thread, "video2audio", extract_audio)
    monkeypatch.setattr(link_thread, "transcribe", fake_transcribe)
    output = tmp_path / "downloads"
    worker = link_thread.LinkSubtitleThread(
        [playlist_url],
        output,
        transcribe_config=TranscribeConfig(
            transcribe_model=TranscribeModelEnum.BIJIAN,
            need_word_time_stamp=False,
        )
        if subtitles
        else None,
        expand_list=True,
    )
    results = []
    errors = []
    progress = []
    worker.transcript_ready.connect(results.append)
    worker.video_ready.connect(results.append)
    worker.item_failed.connect(errors.append)
    worker.progress.connect(lambda percent, message: progress.append((percent, message)))
    worker.run()

    assert len(errors) == 1
    assert errors[0].startswith("解析或下载失败")
    assert len(results) == 3
    assert any(percent >= 0 and "第 1/4 项" in message for percent, message in progress)
    assert any(percent == -1 and "正在保存媒体文件" in message for percent, message in progress)
    if subtitles:
        assert results == [
            link_thread.LinkTranscript("Same title", "Intro\nMore details", "Subtitle text"),
            link_thread.LinkTranscript("Same title", "", "Subtitle text"),
            link_thread.LinkTranscript("Same title", "", "Subtitle text"),
        ]
        assert len(audio_paths) == 3
        assert all(not path.exists() for path in audio_paths)
        assert (-1, "正在上传音频 · 第 1/4 项 · Same title") in progress
        assert (-1, "正在识别语音 · 第 1/4 项 · Same title") in progress
        assert not output.exists()
    else:
        paths = {Path(path) for path in results}
        assert len(paths) == 3
        assert all(path.read_bytes() == b"media payload" for path in paths)


def test_link_transcription_reports_network_timeout(tmp_path, monkeypatch):
    worker = link_thread.LinkSubtitleThread(
        [],
        tmp_path,
        transcribe_config=TranscribeConfig(transcribe_model=TranscribeModelEnum.BIJIAN),
        expand_list=False,
    )
    transcribe = Mock(side_effect=requests.exceptions.ReadTimeout("fixture timeout"))
    monkeypatch.setattr(link_thread, "video2audio", Mock(return_value=True))
    monkeypatch.setattr(link_thread, "transcribe", transcribe)
    with pytest.raises(RuntimeError, match="转录网络请求超时"):
        worker._get_transcript(tmp_path / "video.mp4", "视频")


def test_copy_subtitles_with_available_metadata(qapp, monkeypatch):
    clipboard = Mock()
    monkeypatch.setattr(QApplication, "clipboard", lambda: clipboard)
    page = LinkSubtitleInterface()
    page._on_transcript_ready(
        link_thread.LinkTranscript("视频一", "简介第一行\n简介第二行", "字幕第一行\n字幕第二行")
    )
    page._on_transcript_ready(link_thread.LinkTranscript("视频二", "", "其他字幕"))

    first = "视频一\n\n简介\n简介第一行\n简介第二行\n\n字幕\n字幕第一行\n字幕第二行"
    second = "视频二\n\n字幕\n其他字幕"
    page.copy_current.click()
    page.video_selector.setCurrentIndex(1)
    page.copy_current.click()
    page.copy_all.click()

    assert [call.args[0] for call in clipboard.setText.call_args_list] == [
        f"{first}\n\n用简体中文回答",
        f"{second}\n\n用简体中文回答",
        f"{first}\n\n{second}\n\n用简体中文回答",
    ]
    page.close()

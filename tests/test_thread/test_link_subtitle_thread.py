from pathlib import Path

import pytest
from yt_dlp import YoutubeDL
from yt_dlp.extractor.common import InfoExtractor

from videocaptioner.core.asr.asr_data import ASRData, ASRDataSeg
from videocaptioner.core.entities import TranscribeConfig, TranscribeModelEnum
from videocaptioner.ui.thread import link_subtitle_thread as link_thread


def test_parse_video_links_preserves_order_and_removes_repeats():
    youtube = "https://www.youtube.com/playlist?list=123"
    bilibili = "https://b23.tv/abc"
    assert link_thread.parse_video_links(f"  {youtube}\n\n{bilibili}\n{youtube}") == [
        youtube,
        bilibili,
    ]
    with pytest.raises(ValueError, match="2"):
        link_thread.parse_video_links(f"{youtube}\nhttps://youtube.com.example.net/video")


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
                        "url": path.as_uri(),
                    }
                    for index, path in enumerate([source, tmp_path / "missing.mp4", source], 1)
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
    worker.item_ready.connect(lambda *args: results.append(args))
    worker.item_failed.connect(errors.append)
    worker.run()

    assert len(errors) == 1
    assert len(results) == 2
    if subtitles:
        assert results == [("Same title", "Subtitle text", "")] * 2
        assert len(audio_paths) == 2
        assert all(not path.exists() for path in audio_paths)
        assert not output.exists()
    else:
        paths = {Path(path) for _, _, path in results}
        assert len(paths) == 2
        assert all(path.read_bytes() == b"media payload" for path in paths)

import subprocess
import sys
from unittest.mock import Mock

import pytest
from pydub import audio_segment, utils

from videocaptioner.ui.main import _hide_pydub_console_windows


@pytest.mark.skipif(sys.platform != "win32", reason="Windows console creation flags")
def test_pydub_starts_ffmpeg_and_ffprobe_without_console(monkeypatch):
    popen = Mock()
    monkeypatch.setattr(subprocess, "Popen", popen)
    monkeypatch.setattr(audio_segment, "subprocess", audio_segment.subprocess)
    monkeypatch.setattr(utils, "Popen", utils.Popen)

    _hide_pydub_console_windows()

    for launcher, command in (
        (audio_segment.subprocess.Popen, ["ffmpeg", "-version"]),
        (utils.Popen, ["ffprobe", "-version"]),
    ):
        launcher(command, stdout=subprocess.PIPE)
        popen.assert_called_once_with(
            command, stdout=subprocess.PIPE, creationflags=subprocess.CREATE_NO_WINDOW
        )
        popen.reset_mock()

    assert subprocess.Popen is popen

import os
from pathlib import Path

from PyQt5.QtCore import Qt, QUrl, pyqtSignal
from PyQt5.QtGui import QDesktopServices
from PyQt5.QtWidgets import QApplication, QHBoxLayout, QVBoxLayout, QWidget
from qfluentwidgets import (
    BodyLabel,
    CheckBox,
    ComboBox,
    IndeterminateProgressBar,
    PlainTextEdit,
    PrimaryPushButton,
    ProgressBar,
    PushButton,
)

from videocaptioner.ui.common.config import cfg
from videocaptioner.ui.task_factory import TaskFactory
from videocaptioner.ui.thread.link_subtitle_thread import (
    LinkSubtitleThread,
    LinkTranscript,
    parse_video_links,
)


def _default_download_dir() -> Path:
    if os.name == "nt" and Path("D:/").is_dir():
        return Path("D:/Download")
    return Path(cfg.work_dir.value) / "链接下载"


class LinkSubtitleInterface(QWidget):
    finished = pyqtSignal()

    def __init__(self, parent=None):
        super().__init__(parent)
        self.worker = None
        self.transcripts: list[LinkTranscript] = []
        self.download_count = 0
        self.output_dir = None
        self.error_count = 0

        self.links = PlainTextEdit(self)
        self.links.setPlaceholderText(self.tr("粘贴 B 站或 YouTube 视频、播放列表链接，每行一个"))
        self.links.setMaximumHeight(112)
        self.expand_list = CheckBox(self.tr("展开播放列表和分 P"), self)
        self.expand_list.setChecked(True)
        self.get_subtitles = PrimaryPushButton(self.tr("获取字幕"), self)
        self.download_videos = PushButton(self.tr("下载视频"), self)
        self.open_folder = PushButton(self.tr("打开下载目录"), self)

        actions = QHBoxLayout()
        actions.addWidget(self.get_subtitles)
        actions.addWidget(self.download_videos)
        actions.addWidget(self.open_folder)
        actions.addStretch()

        self.status = BodyLabel(self)
        self._show_engine()
        self.status.setWordWrap(True)
        self.status.setTextFormat(Qt.PlainText)
        self.progress = ProgressBar(self)
        self.progress.hide()
        self.waiting = IndeterminateProgressBar(self, start=False)
        self.waiting.hide()
        self.counts = BodyLabel(self)
        self.counts.hide()

        self.video_selector = ComboBox(self)
        self.video_selector.setPlaceholderText(self.tr("选择视频"))
        self.video_selector.setMinimumWidth(120)
        self.copy_current = PrimaryPushButton(self.tr("复制字幕"), self)
        self.copy_all = PushButton(self.tr("复制全部字幕"), self)
        self.copy_current.setEnabled(False)
        self.copy_all.setEnabled(False)

        results = QHBoxLayout()
        results.addWidget(self.video_selector, 1)
        results.addWidget(self.copy_current)
        results.addWidget(self.copy_all)

        self.preview = PlainTextEdit(self)
        self.preview.setReadOnly(True)
        self.preview.setPlaceholderText(self.tr("这里显示无时间轴的字幕文本"))
        self.errors = PlainTextEdit(self)
        self.errors.setReadOnly(True)
        self.errors.setMaximumHeight(110)
        self.errors.hide()

        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 16, 0, 0)
        layout.setSpacing(12)
        layout.addWidget(self.links)
        layout.addWidget(self.expand_list)
        layout.addLayout(actions)
        layout.addWidget(self.status)
        layout.addWidget(self.progress)
        layout.addWidget(self.waiting)
        layout.addWidget(self.counts)
        layout.addLayout(results)
        layout.addWidget(self.preview, 1)
        layout.addWidget(self.errors)

        self.get_subtitles.clicked.connect(lambda: self.start(subtitles=True))
        self.download_videos.clicked.connect(lambda: self.start(subtitles=False))
        self.open_folder.clicked.connect(self._open_folder)
        self.video_selector.currentIndexChanged.connect(self._show_transcript)
        self.copy_current.clicked.connect(self._copy_current)
        self.copy_all.clicked.connect(self._copy_all)
        cfg.transcribe_model.valueChanged.connect(self._show_engine)

    def _show_engine(self):
        if self.worker is None:
            self.status.setText(
                self.tr("语音转录使用 %1，可在设置中切换").replace(
                    "%1", cfg.transcribe_model.value.value
                )
            )

    def start(self, *, subtitles: bool):
        if self.worker is not None:
            return
        try:
            urls = parse_video_links(self.links.toPlainText())
            if not urls:
                raise ValueError(self.tr("请先粘贴至少一个视频或播放列表链接。"))
            transcribe_config = TaskFactory.get_transcribe_config() if subtitles else None
        except ValueError as exc:
            self.status.setText(str(exc))
            return

        self.error_count = 0
        self.errors.clear()
        self.errors.hide()
        self.download_count = 0
        if subtitles:
            self.transcripts.clear()
            self.video_selector.clear()
            self._show_transcript(-1)

        self._set_busy(True)
        self._show_progress(-1, self.tr("正在解析链接"))
        self._show_counts(0)
        self.worker = LinkSubtitleThread(
            urls,
            _default_download_dir(),
            transcribe_config=transcribe_config,
            expand_list=self.expand_list.isChecked(),
        )
        self.worker.progress.connect(self._show_progress)
        self.worker.transcript_ready.connect(self._on_transcript_ready)
        self.worker.video_ready.connect(self._on_video_ready)
        self.worker.item_failed.connect(self._on_item_failed)
        self.worker.finished.connect(self._on_finished)
        self.worker.start()

    def _set_busy(self, busy: bool):
        for widget in (self.links, self.expand_list, self.get_subtitles, self.download_videos):
            widget.setEnabled(not busy)

    def _show_progress(self, percent: int, message: str):
        self.status.setText(message)
        self.progress.setVisible(percent >= 0)
        self.waiting.setVisible(percent < 0)
        if percent >= 0:
            self.waiting.stop()
            self.progress.setValue(percent)
        elif not self.waiting.isStarted():
            self.waiting.start()

    def _show_counts(self, completed: int):
        self.counts.setText(self.tr("已完成 %1 项 · 错误 %2 条").replace(
            "%1", str(completed)
        ).replace("%2", str(self.error_count)))
        self.counts.show()

    def _on_video_ready(self, saved_path: str):
        self.download_count += 1
        self.output_dir = Path(saved_path).parent
        if self.worker is not None:
            self._show_counts(self.download_count)

    def _on_transcript_ready(self, transcript: LinkTranscript):
        self.transcripts.append(transcript)
        self.video_selector.addItem(f"{len(self.transcripts)}. {transcript.title}")
        self.copy_all.setEnabled(len(self.transcripts) > 1)
        if self.worker is not None:
            self._show_counts(len(self.transcripts))

    def _on_item_failed(self, message: str):
        self.error_count += 1
        self.errors.appendPlainText(message)
        self.errors.show()
        if self.worker is not None:
            self._show_counts(len(self.transcripts) if self.worker.subtitles else self.download_count)

    def _on_finished(self):
        worker = self.worker
        if worker is None:
            return
        if worker.subtitles:
            completed = len(self.transcripts)
            message = (
                self.tr("已获取 %1 个视频的字幕").replace("%1", str(completed))
                if completed else self.tr("未能获取字幕")
            )
        else:
            message = (
                self.tr("已下载 %1 个视频").replace("%1", str(self.download_count))
                if self.download_count else self.tr("未能下载视频")
            )
        if self.error_count:
            message += self.tr("，有 %1 条错误").replace("%1", str(self.error_count))
        self.status.setText(message)
        self.progress.hide()
        self.waiting.stop()
        self.waiting.hide()
        self.counts.hide()
        self.worker = None
        worker.deleteLater()
        self._set_busy(False)
        self.finished.emit()

    def _show_transcript(self, index: int):
        has_result = 0 <= index < len(self.transcripts)
        self.preview.setPlainText(self.transcripts[index].text if has_result else "")
        self.copy_current.setEnabled(has_result)
        self.copy_all.setEnabled(len(self.transcripts) > 1)

    def _format_transcript(self, transcript: LinkTranscript) -> str:
        blocks = [transcript.title]
        if transcript.description:
            blocks.append(f"{self.tr('简介')}\n{transcript.description}")
        blocks.append(f"{self.tr('字幕')}\n{transcript.text}")
        return "\n\n".join(blocks)

    def _copy_current(self):
        index = self.video_selector.currentIndex()
        if 0 <= index < len(self.transcripts):
            self._copy_transcripts([self.transcripts[index]])
            self.status.setText(self.tr("已复制字幕"))

    def _copy_all(self):
        if self.transcripts:
            self._copy_transcripts(self.transcripts)
            self.status.setText(self.tr("已复制全部字幕"))

    def _copy_transcripts(self, transcripts: list[LinkTranscript]):
        blocks = [self._format_transcript(item) for item in transcripts]
        blocks.append("用简体中文回答")
        QApplication.clipboard().setText("\n\n".join(blocks))

    def _open_folder(self):
        directory = self.output_dir or _default_download_dir()
        try:
            directory.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            self.status.setText(self.tr("无法打开下载目录：%1").replace("%1", str(exc)))
            return
        QDesktopServices.openUrl(QUrl.fromLocalFile(str(directory.resolve())))

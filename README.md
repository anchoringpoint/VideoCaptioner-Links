# VideoCaptioner Links

**Chrome / Edge 扩展，一键把 B 站和 YouTube 的视频字幕交给 AI 总结。**

把 B 站视频加入「稍后再看」，扩展会在后台提前准备字幕。打开视频后，从播放页或工具栏弹窗直达你选的 AI，也可以一次复制标题、可获取的简介和字幕全文。转录由浏览器本机的 SenseVoice-Small 完成，首次使用时按需下载模型。

[观看 38 秒新版演示](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/download/chrome-v0.7.4/promo-video.mp4)

## 选择适合你的版本

浏览器扩展、Windows 桌面版和 CLI 可以分别安装、独立使用。选哪个取决于你在哪里处理视频，以及想得到什么结果。

| 版本 | 主要用途 | 安装入口 |
| --- | --- | --- |
| **Chrome / Edge 扩展** | **在浏览器里看视频、复制字幕或用 AI 总结。** 支持 B 站和 YouTube 播放页一键操作、B 站「稍后再看」后台备字幕，也可在浏览器工作台转录本地文件。 | [下载扩展 ZIP](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/latest) · [扩展安装指南](browser-extension/README.md) |
| **Windows 桌面版** | **在 Windows 图形界面批量处理链接、播放列表和分 P。** 可将完整视频下载到本机，也可提取字幕、优化翻译字幕并合成到视频。 | [下载 Windows x64 EXE](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/download/v1.5.3/VideoCaptioner-Windows-x64.exe) · [桌面版发布页](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/tag/v1.5.3) |
| **CLI** | **在终端或脚本中处理音视频和字幕文件。** 适合自动化转录、字幕优化与翻译、视频字幕合成和配音。 | [本仓库 CLI 安装与命令](docs/cli.md) · [上游 PyPI 包](https://pypi.org/project/videocaptioner/) |

[问题反馈](https://github.com/anchoringpoint/VideoCaptioner-Links/issues)

## 从「稍后再看」到 AI Chat

1. 在手机或电脑的 B 站加入「稍后再看」。电脑上的扩展同步同一账号的列表，新加入的视频优先检查。
2. 有站内字幕就直接读取；确认无字幕后，扩展在本机后台下载音轨、转录并保存文本。关闭视频网页后，浏览器仍能处理队列。
3. 打开视频，从播放页点「直接用 AI 总结」，或从工具栏弹窗点「用 Gemini 总结」等快捷按钮。授权后扩展会自动填入标题、简介、全文和回答语言，默认由你检查后发送。材料同时已复制，随时可以手动粘贴。

## 工具栏弹窗与统一队列

<img src="docs/screenshots/popup-overview.png" alt="0.7.4 工具栏弹窗显示 Gemini 总结按钮、68% 转录进度与两条最近完成记录" width="360">

- **弹窗**可切换默认 AI、后台转录模式和 B 站自动备字幕开关。当前任务显示进度，最近完成的两条结果可一键复制，点标题可打开原视频或本地结果。
- **统一队列**在选项页汇总「稍后再看」、视频页和本地文件任务。本地任务可在当前后台分片结束后优先运行，原任务随后从断点继续。
- **本地工作台**支持拖入 MP3、WAV、M4A、MP4 或 WebM，边转录边显示带时间戳的字幕、设备实时倍速和预计剩余时间。

[查看统一队列](docs/screenshots/unified-queue.png) · [扩展选项](docs/screenshots/options-page.png) · [本地工作台](docs/screenshots/workbench-streaming.png)

YouTube 也支持播放页一键复制，优先使用官方文字稿。扩展会在可直接获取音轨时提供本地转录。[字幕来源与平台限制](browser-extension/README.md#字幕来源)

播放页可将字幕导出为带时间链接的 Markdown 笔记。B 站合集可以批量备字幕并合并导出。工具栏还可打开本地音视频工作台，拖入文件后台转录并导出 SRT。[笔记、合集和本地转录](browser-extension/README.md#笔记合集与本地转录)

## 浏览器扩展的安装与更新

下载扩展 ZIP 并解压。在 `edge://extensions/` 或 `chrome://extensions/` 开启开发者模式，加载包含 `manifest.json` 的目录，再打开或刷新视频页。需要 Chrome 116 或同等 Chromium 版本。

更新时，用新版 ZIP 覆盖原扩展目录并重新加载原条目，可保留字幕缓存和设置。Windows 用户也可以使用 ZIP 更新工具或 PowerShell 脚本。[扩展更新方式](browser-extension/README.md#更新并保留字幕缓存)

## 源码与文档

扩展源码位于 [browser-extension/](browser-extension/)。运行 `python scripts/build_browser_extension.py` 可构建扩展包，用户可在扩展选项按需安装模型。[项目文档索引](docs/README.md)

[桌面版使用指南](docs/guide/desktop.md)

基于 Weifeng 的 [VideoCaptioner](https://github.com/WEIFENG2333/VideoCaptioner)，采用 [GPL-3.0](LICENSE) 许可证。[第三方组件及来源说明](docs/third-party-notices.txt)

## 致谢 / 友链

感谢 [LINUX DO](https://linux.do/) 社区的支持与交流。

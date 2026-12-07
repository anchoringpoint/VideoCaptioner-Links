# VideoCaptioner Links

**Chrome / Edge 扩展，在 B 站和 YouTube 播放页一键复制字幕给 AI。**

把 B 站视频加入「稍后再看」，扩展会在后台提前准备字幕。打开视频后，一次复制标题、可获取的简介和字幕全文，直接粘贴到 AI Chat。免费开源，首次需要本地转录时会自动下载 SenseVoice 模型。

## 下载与使用

| 版本 | 适合场景 | 入口 |
| --- | --- | --- |
| Chrome / Edge 扩展 | 播放页一键复制字幕，后台为 B 站「稍后再看」备字幕 | [下载扩展 ZIP](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/latest) · [安装与更新指南](browser-extension/README.md) |
| Windows 桌面版 | 批量处理链接、播放列表和视频下载 | [下载 Windows x64 EXE](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/download/v1.5.3/VideoCaptioner-Windows-x64.exe) · [桌面版发布页](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/tag/v1.5.3) |
| CLI | 用命令行转录、翻译、合成字幕或配音 | [本仓库 CLI 安装与使用](docs/cli.md) · [上游 PyPI 包](https://pypi.org/project/videocaptioner/) |

[问题反馈](https://github.com/anchoringpoint/VideoCaptioner-Links/issues)

## 从「稍后再看」到 AI Chat

1. 在手机或电脑的 B 站加入「稍后再看」。电脑上的扩展同步同一账号的列表，新加入的视频优先检查。
2. 有站内字幕就直接读取；确认无字幕后，扩展在本机后台下载音轨、转录并保存文本。关闭视频网页后，浏览器仍能处理队列。
3. 打开视频，可以点「复制字幕给 AI」，也可以点「直接用 AI 总结」，把材料填入选定的 AI 网页。回答语言默认是简体中文，可在扩展选项修改。

YouTube 也支持播放页一键复制，优先使用官方文字稿。扩展会在可直接获取音轨时提供本地转录。[字幕来源与平台限制](browser-extension/README.md#字幕来源)

播放页可将字幕导出为带时间链接的 Markdown 笔记。B 站合集可以批量备字幕并合并导出。工具栏还可打开本地音视频工作台，拖入文件后台转录并导出 SRT。[笔记、合集和本地转录](browser-extension/README.md#笔记合集与本地转录)

## 安装与更新

下载扩展 ZIP 并解压。在 `edge://extensions/` 或 `chrome://extensions/` 开启开发者模式，加载包含 `manifest.json` 的目录，再打开或刷新视频页。需要 Chrome 116 或同等 Chromium 版本。

更新时，用新版 ZIP 覆盖原扩展目录并重新加载原条目，可保留字幕缓存和设置。Windows 用户也可以使用 ZIP 更新工具或 PowerShell 脚本。[扩展更新方式](browser-extension/README.md#更新并保留字幕缓存)

## 源码与文档

扩展源码位于 [browser-extension/](browser-extension/)。运行 `python scripts/build_browser_extension.py` 可构建扩展包，用户可在扩展选项按需安装模型。[项目文档索引](docs/README.md)

[桌面版使用指南](docs/guide/desktop.md)

基于 Weifeng 的 [VideoCaptioner](https://github.com/WEIFENG2333/VideoCaptioner)，采用 [GPL-3.0](LICENSE) 许可证。[第三方组件及来源说明](docs/third-party-notices.txt)

## 致谢 / 友链

感谢 [LINUX DO](https://linux.do/) 社区的支持与交流。

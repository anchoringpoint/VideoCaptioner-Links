# VideoCaptioner Links

**Chrome / Edge 扩展，一键把 B 站和 YouTube 的视频字幕交给 AI 总结。**

把 B 站或 YouTube 视频加入「稍后再看」，开启对应平台的自动备字幕后，扩展会在后台提前准备字幕。打开视频后，从播放页或工具栏弹窗直达你选的 AI，也可以一次复制标题、可获取的简介和字幕全文。转录由浏览器本机的 SenseVoice-Small 完成，首次使用时按需下载模型。

## 核心方案对比

| 比较维度 | VideoCaptioner Links | 云端 AI 总结服务（如 BibiGPT） |
| --- | --- | --- |
| 视频没有 CC 字幕 | 音轨可获取时由本地 SenseVoice WASM 识别 | 可提供服务端转录，来源与能力随服务而异 |
| 时长和费用 | 扩展无订阅和计费分钟数，单音轨下载上限 192 MiB，耗时随设备和音轨而变 | 免费额度、升级方案和处理上限因服务而异 |
| 批量工作流 | UP 主空间跨页选片，按勾选顺序复制整组或导出带时间戳的 Markdown | 批量导入、总结及导出范围因产品与方案而异 |
| 安装体积 | 界面和调度用原生 Web API，ZIP 约 3.38 MB，约 240 MB 的识别模型按需下载 | 使用网页或客户端，客户端体积和云端依赖因产品而异 |

[BibiGPT 官方功能页](https://bibigpt.co/?locale=en)

## 下载 Chrome / Edge 扩展

**[下载扩展 ZIP](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/latest)** · [扩展安装指南](browser-extension/README.md) · [观看 38 秒演示](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/download/chrome-v0.7.4/promo-video.mp4)

**可选 · Windows 桌面版**适合快速下载完整视频或尽快拿到字幕。可在图形界面批量处理链接、播放列表和分 P。默认使用必剪在线转录中英文音频，网络良好时可更快拿到字幕，也支持字幕优化、翻译和视频合成。

[下载 Windows x64 EXE](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/download/v1.5.3/VideoCaptioner-Windows-x64.exe) · [桌面版发布页](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/tag/v1.5.3) · [使用指南](docs/guide/desktop.md)

[问题反馈](https://github.com/anchoringpoint/VideoCaptioner-Links/issues)

## 从「稍后再看」到 AI Chat

1. 在手机或电脑上把 B 站或 YouTube 视频加入「稍后再看」，并在电脑浏览器登录对应平台的同一个账号。YouTube 也可从视频封面右上角添加，鼠标移到顶栏时钟可查看列表。
2. B 站自动备字幕默认开启。YouTube 默认关闭，可在 YouTube 页面打开扩展弹窗开启「YouTube 自动备字幕」，并保留至少一个 YouTube 标签页供后台读取。两个开关也可以在扩展选项的「稍后再看」与缓存区分别设置。
3. 扩展优先读取站内字幕或文字稿。没有字幕且可直接获取音轨时，扩展在本机后台转录并保存全文。
4. 打开视频，从播放页点「直接用 AI 总结」，或从工具栏弹窗点「用 Gemini 总结」等快捷按钮。授权后扩展会自动填入标题、简介、全文和回答语言，默认由你检查后发送。材料同时已复制，随时可以手动粘贴。

## 工具栏弹窗与统一队列

<img src="docs/screenshots/popup-overview.png" alt="0.7.4 工具栏弹窗显示 Gemini 总结按钮、68% 转录进度与两条最近完成记录" width="360">

- **弹窗**可切换默认 AI、后台转录模式，以及当前平台的自动备字幕开关。打开 B 站或 YouTube 页面时，弹窗会显示对应平台的开关。当前任务显示进度，最近完成的两条结果可一键复制，点标题可打开原视频或本地结果。
- **统一队列**在选项页汇总「稍后再看」、视频页和本地文件任务。本地任务可在当前后台分片结束后优先运行，原任务随后从断点继续。
- **本地工作台**支持拖入 MP3、WAV、M4A、MP4 或 WebM，边转录边显示带时间戳的字幕、设备实时倍速和预计剩余时间。

[查看统一队列](docs/screenshots/unified-queue.png) · [扩展选项](docs/screenshots/options-page.png) · [本地工作台](docs/screenshots/workbench-streaming.png)

YouTube 也支持播放页一键复制，优先使用官方文字稿。扩展会在可直接获取音轨时提供本地转录。[字幕来源与平台限制](browser-extension/README.md#字幕来源)

播放页可将字幕导出为带时间链接的 Markdown 笔记。B 站合集可以批量备字幕并合并导出。工具栏还可打开本地音视频工作台，拖入文件后台转录并导出 SRT。[笔记、合集和本地转录](browser-extension/README.md#笔记合集与本地转录)

想一起处理同一个 UP 主的多个视频，可以在投稿页点「批量选片成组」，按想要的顺序跨页勾选。字幕会在后台准备，随后可从空间页或扩展弹窗复制整组、交给 AI 总结，或导出带目录的 Markdown 笔记。

## 浏览器扩展的安装与更新

下载扩展 ZIP 并解压。在 `edge://extensions/` 或 `chrome://extensions/` 开启开发者模式，加载包含 `manifest.json` 的目录，再打开或刷新视频页。需要 Chrome 116 或同等 Chromium 版本。

更新时，用新版 ZIP 覆盖原扩展目录并重新加载原条目，可保留字幕缓存和设置。Windows 用户也可以使用 ZIP 更新工具或 PowerShell 脚本。[扩展更新方式](browser-extension/README.md#更新并保留字幕缓存)

## 可选工具

**CLI** 适合在终端或脚本中自动化转录、翻译、合成字幕和配音。[CLI 安装与命令](docs/cli.md) · [上游 PyPI 包](https://pypi.org/project/videocaptioner/)

## 源码与文档

扩展源码位于 [browser-extension/](browser-extension/)。运行 `python scripts/build_browser_extension.py` 可构建扩展包，用户可在扩展选项按需安装模型。[项目文档索引](docs/README.md)

基于 Weifeng 的 [VideoCaptioner](https://github.com/WEIFENG2333/VideoCaptioner)，采用 [GPL-3.0](LICENSE) 许可证。[第三方组件及来源说明](docs/third-party-notices.txt)

## 致谢 / 友链

感谢 [LINUX DO](https://linux.do/) 社区的支持与交流。

## 常见问题 (FAQ)

### B 站视频没有 CC 字幕怎么免费提取并总结？

用 VideoCaptioner Links 打开视频。扩展优先读取站内字幕，缺字幕且音轨可获取时在浏览器内离线转录。首次下载模型需要网络；拿到字幕后可复制到任意 AI，或授权后填入所选 AI 网页。

### 长视频转录免费吗，有长度限制吗？

扩展本身无订阅和计费分钟数。网页音轨下载设有 192 MiB 上限，音轨可用性、浏览器内存和设备速度会影响处理结果。第三方 AI 的额度由该服务决定。

### 可以批量处理一个 B 站 UP 主的视频，再导出 Obsidian 吗？

可以。在 UP 主空间跨页选择视频并成组，可复制整组字幕，或导出含目录和时间链接的 Markdown，供 Obsidian 等编辑器打开。

## 相关 AI 工具

四款工具可独立使用，也可以搭配使用。把视频字幕送给 AI，按需组合提示词、查看 Gemini 额度，最后把 AI 输出整理成 Obsidian 笔记。

| 阶段 | 工具 | 用途 | 安装 |
| --- | --- | --- | --- |
| 1 · 提取字幕 | [VideoCaptioner-Links](https://github.com/anchoringpoint/VideoCaptioner-Links) | 将 B 站或 YouTube 视频变成可复制、可导出的字幕 | [GitHub 发行 ZIP](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/latest) |
| 2 · 组装提示词 | [ai-prompt-atom-combiner](https://github.com/anchoringpoint/ai-prompt-atom-combiner) | 在 AI 网页里组合归纳、语言与输出格式规则 | [Greasy Fork](https://greasyfork.org/zh-CN/scripts/609589) |
| 3 · 查看额度 | [gemini-quota-monitor](https://github.com/anchoringpoint/gemini-quota-monitor) | 在 Gemini 对话页查看额度和重置倒计时 | [GitHub 发行 ZIP](https://github.com/anchoringpoint/gemini-quota-monitor/releases/latest) |
| 4 · 整理笔记 | [Paste AI Notes into Obsidian](https://github.com/anchoringpoint/Paste-AI-Notes-into-Obsidian-Markdown-Cleanup-Hotkey) | 用 Windows 热键清理复制的 AI 答案，再粘贴到 Obsidian | [一键安装 ZIP](https://github.com/anchoringpoint/Paste-AI-Notes-into-Obsidian-Markdown-Cleanup-Hotkey/archive/refs/heads/main.zip) |

# VideoCaptioner Links

在 B 站和 YouTube 播放页一键复制字幕给 AI。也可在 Windows 桌面版粘贴链接，获取字幕或下载视频。

[打开下载页](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/latest) · [下载 Chrome / Edge 扩展 v0.5.9](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/download/chrome-v0.5.9/VideoCaptioner-Links-Chrome-0.5.9.zip) · [下载 Windows 64 位版](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/latest/download/VideoCaptioner-Windows-x64.exe)

## Chrome 和 Edge 扩展

点击播放页的「复制字幕给 AI」，一起复制标题、可获取的简介和字幕，末尾默认附上「用简体中文回答」，可在扩展选项选择其他回答语言。B 站「稍后再看」会在后台从新到旧检查，确认没有站内字幕才在本机转录。主动点击播放页按钮时，当前视频优先处理。

- 首次安装，解压扩展 ZIP 后，在浏览器扩展管理页开启开发者模式，加载包含 `manifest.json` 的目录。
- Windows 上更新，可用下载页提供的 ZIP 更新工具，也可用[开源 PowerShell 脚本](scripts/update_browser_extension.ps1)下载新版并覆盖原安装目录，保留字幕缓存。

[扩展功能与安装指南](browser-extension/README.md) · [开发者更新方式](browser-extension/README.md#开发者更新方式) · [扩展更新记录](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/tag/chrome-v0.5.9)

## Windows 桌面版

1. 双击 `VideoCaptioner-Windows-x64.exe`。
2. 打开「链接字幕」，粘贴 B 站或 YouTube 链接，点击「获取字幕」。
3. 点击「复制字幕」或「复制全部字幕」，结果包含标题、可获取的简介、字幕和「用简体中文回答」。

桌面版支持播放列表和 B 站分 P，也可以点击「下载视频」保存完整视频。发行包内置 FFmpeg、FFprobe 和 Deno，默认用 B 接口（必剪）在线转录中英文音频，无需 API Key。

## 从源码运行

```bash
git clone https://github.com/anchoringpoint/VideoCaptioner-Links.git
cd VideoCaptioner-Links
uv sync
uv run videocaptioner
```

源码运行需要在 PATH 或 `resource/bin` 中提供 FFmpeg 和 FFprobe。处理 YouTube 链接还需要 [Deno](https://docs.deno.com/runtime/getting_started/installation/)。

[文档索引](docs/README.md) · [CLI 命令](docs/cli.md) · [LLM 配置](docs/config/llm.md) · [桌面版打包](docs/guide/desktop-release.md) · [Claude Code Skill](skills/SKILL.md)

基于 Weifeng 的 [VideoCaptioner](https://github.com/WEIFENG2333/VideoCaptioner)，采用 [GPL-3.0](LICENSE) 许可证。[第三方组件及来源说明](docs/third-party-notices.txt)

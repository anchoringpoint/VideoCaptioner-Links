# Windows 桌面版与 CLI

桌面版适用于粘贴一批视频链接、处理播放列表、下载完整视频，或在浏览器读不到音轨时提取字幕。

[下载 Windows 64 位桌面版 v1.5.3](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/download/v1.5.3/VideoCaptioner-Windows-x64.exe) · [桌面版发布记录](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/tag/v1.5.3) · [浏览器扩展指南](../../browser-extension/README.md)

1. 双击 `VideoCaptioner-Windows-x64.exe`。
2. 打开「链接字幕」，粘贴 B 站或 YouTube 链接。选择「获取字幕」或「下载视频」。
3. 点击「复制字幕」或「复制全部字幕」，一并复制标题、可获取的简介和字幕。

桌面版支持播放列表和 B 站分 P。发行包内置 FFmpeg、FFprobe 和 Deno，默认使用 B 接口（必剪）在线转录中英文音频，无需 API Key。

「下载视频」默认保存到 `D:\Download`。没有 D 盘时，保存到工作目录下的「链接下载」。可以直接从「链接字幕」页打开下载目录。

## 从源码运行桌面版

```bash
git clone https://github.com/anchoringpoint/VideoCaptioner-Links.git
cd VideoCaptioner-Links
uv sync
uv run videocaptioner
```

源码运行需要在 PATH 或 `resource/bin` 中提供 FFmpeg 和 FFprobe。处理 YouTube 链接还需要 Deno。[Deno 安装说明](https://docs.deno.com/runtime/getting_started/installation/)

[CLI 命令](../cli.md) · [桌面版打包](desktop-release.md) · [配置说明](configuration.md)

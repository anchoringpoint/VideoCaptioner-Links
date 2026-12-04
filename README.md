<div align="center">
  <img src="./docs/images/logo.png" alt="VideoCaptioner Logo" width="100">
  <h1>VideoCaptioner Links</h1>
  <p>在 B 站和 YouTube 播放页一键复制字幕给 AI，也可在 Windows 桌面版粘贴链接获取字幕。</p>

  [浏览器扩展](browser-extension/README.md) · [下载扩展 v0.5.7](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/tag/chrome-v0.5.7) · [下载 Windows 64 位版](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/latest/download/VideoCaptioner-Windows-x64.exe)
</div>

## Chrome 和 Edge 扩展

在视频播放页点击「复制字幕给 AI」，一次复制标题、可获取的简介和字幕，末尾附上「用简体中文回答」。B 站「稍后再看」会在后台从新到旧检查，确认没有站内字幕才下载音轨进行本地转录。主动点击播放页按钮时，当前视频优先处理。

[扩展产品页与安装指南](browser-extension/README.md) · [Windows ZIP 更新工具](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/download/chrome-v0.5.6/VideoCaptioner-Links-Update-Windows.exe) · [所有发布版本](https://github.com/anchoringpoint/VideoCaptioner-Links/releases)

## 下载即用

1. 下载 **`VideoCaptioner-Windows-x64.exe`**，双击运行，等待程序解包内置组件。
2. 在「链接字幕」粘贴 B 站或 YouTube 链接，点击「获取字幕」。
3. 点击「复制字幕」，一起复制视频标题、可获取的简介和字幕。播放列表也可以「复制全部字幕」。复制文本末尾会加上「用简体中文回答」。

程序自带 Python 运行时、FFmpeg、FFprobe 和 Deno。默认使用 B 接口（必剪）在线转录中英文音频，无需填写 API Key。需要完整视频时，点击「下载视频」。

基于 Weifeng 的 [VideoCaptioner](https://github.com/WEIFENG2333/VideoCaptioner)，保留其 GPL-3.0 许可证。软件包包含 [FFmpeg 等第三方组件及来源说明](docs/third-party-notices.txt)。

## 从源码运行

```bash
git clone https://github.com/anchoringpoint/VideoCaptioner-Links.git
cd VideoCaptioner-Links
uv sync
uv run videocaptioner
```

从源码运行时，需要在 PATH 或 `resource/bin` 中提供 FFmpeg 和 FFprobe，处理 YouTube 链接还需要 [Deno](https://docs.deno.com/runtime/getting_started/installation/)。

## CLI 命令行

```bash
# 语音转录（免费，无需 API Key）
videocaptioner transcribe video.mp4 --asr bijian

# 字幕翻译（免费必应翻译）
videocaptioner subtitle input.srt --translator bing --target-language en

# 全流程：转录 → 优化 → 翻译 → 合成
videocaptioner process video.mp4 --target-language ja

# 字幕烧录到视频
videocaptioner synthesize video.mp4 -s subtitle.srt

# 下载在线视频
videocaptioner download "https://youtube.com/watch?v=xxx"
```

需要 LLM 功能（字幕优化、大模型翻译）时，配置 API Key：

```bash
videocaptioner config set llm.api_key <your-key>
videocaptioner config set llm.api_base https://api.openai.com/v1
videocaptioner config set llm.model gpt-4o-mini
```

配置优先级：`命令行参数 > 环境变量 (VIDEOCAPTIONER_*) > 配置文件 > 默认值`。运行 `videocaptioner config show` 查看当前配置。

<details>
<summary>所有 CLI 命令一览</summary>

| 命令 | 说明 |
|------|------|
| `gui` | 打开桌面版。也可以直接运行 `videocaptioner-gui` |
| `transcribe` | 语音转字幕。引擎：`faster-whisper`、`whisper-api`、`bijian`（免费）、`jianying`（免费）、`whisper-cpp` |
| `subtitle` | 字幕优化/翻译。翻译服务：`llm`、`bing`（免费）、`google`（免费） |
| `dub` | 根据字幕生成配音音轨或配音视频 |
| `synthesize` | 字幕烧录到视频（软字幕/硬字幕） |
| `process` | 全流程处理 |
| `download` | 下载 YouTube、B站等平台视频 |
| `config` | 配置管理（`show`、`set`、`get`、`path`、`init`） |

运行 `videocaptioner <命令> --help` 查看完整参数。完整 CLI 文档见 [docs/cli.md](docs/cli.md)。

</details>

## GUI 桌面版

```bash
uv run videocaptioner-gui
```

### 从链接获取字幕或下载视频

1. 在本项目桌面版打开「主页 → 链接字幕」，粘贴 B 站或 YouTube 链接，每行一个。默认展开播放列表和 B 站分 P。
2. 点击「获取字幕」。程序会下载音轨并转录，默认使用 B 接口（必剪，支持中英文），也可在设置里更换转录引擎。
3. 点击「复制字幕」，复制所选视频的标题、可获取的简介和字幕纯文本。处理多个视频时，可用「复制全部字幕」按视频汇总。

要下载完整视频，点击「下载视频」，完成后可直接打开工作目录下的 `链接下载` 文件夹。

B 站「稍后再看」的播放链接带有 BV 或 AV 号时，桌面版会用原视频地址下载，并保留链接指定的分 P。


## LLM API 配置

LLM 仅用于字幕优化和大模型翻译，免费功能（必剪识别、必应翻译）无需配置。

支持所有 OpenAI 兼容接口的服务商：

| 服务商 | 官网 |
|--------|------|
| **VideoCaptioner 中转站** | [api.videocaptioner.cn](https://api.videocaptioner.cn) — 高并发，性价比高，支持 GPT/Claude/Gemini 等 |
| SiliconCloud | [cloud.siliconflow.cn](https://cloud.siliconflow.cn/i/HF95kaoz) |
| DeepSeek | [platform.deepseek.com](https://platform.deepseek.com) |

在软件设置或 CLI 中填入 API Base URL 和 API Key 即可。[详细配置教程](https://weifeng2333.github.io/VideoCaptioner/config/llm)

## Claude Code Skill

本项目提供了 [Claude Code Skill](https://code.claude.com/docs/en/skills.md)，让 AI 编程助手可以直接调用 VideoCaptioner 处理视频。

安装到 Claude Code：

```bash
mkdir -p ~/.claude/skills/videocaptioner
cp skills/SKILL.md ~/.claude/skills/videocaptioner/SKILL.md
```

然后在 Claude Code 中输入 `/videocaptioner transcribe video.mp4 --asr bijian` 即可使用。

## 工作原理

```
音视频输入 → 语音识别 → 字幕断句 → LLM 优化 → 翻译 → 视频合成
```

- 词级时间戳 + VAD 语音活动检测，识别准确率高
- LLM 语义理解断句，字幕阅读体验自然流畅
- 上下文感知翻译，支持反思优化机制
- 批量并发处理，效率高

## 开发

```bash
uv run videocaptioner --help          # 运行 CLI
uv run pyright                        # 类型检查
uv run pytest tests/test_cli/ -q      # 运行测试
uv run --with pyinstaller --with static-ffmpeg python scripts/build_desktop.py
```

## 许可证

[GPL-3.0](LICENSE)

# VideoCaptioner Links 文档

- [Chrome 和 Edge 扩展下载](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/latest)
- [扩展安装、更新、「稍后再看」与本地转录](../browser-extension/README.md)
- [Windows 桌面版与 CLI](guide/desktop.md) · [桌面版打包](guide/desktop-release.md)
- [ASR 配置](config/asr.md)、[LLM 配置](config/llm.md)和[翻译配置](config/translator.md)
- [桌面功能参考](guide/getting-started.md)和[英文指南](en/index.md)
- [架构设计](dev/architecture.md)和[贡献指南](dev/contributing.md)
- [第三方组件与许可](third-party-notices.txt)

## 项目目录

| 目录 | 内容 |
| --- | --- |
| [browser-extension/](../browser-extension/) | Chrome / Edge 扩展源码和安装说明 |
| [videocaptioner/](../videocaptioner/) | Windows 桌面界面、CLI 和字幕处理逻辑 |
| [resource/](../resource/) | 桌面图标、字体、翻译和字幕样式 |
| [scripts/](../scripts/) | 开发、打包、更新与验证脚本 |
| [tests/](../tests/) | Python 测试和运行说明 |
| `build/`、`dist/` | 本机构建目录，包含工具缓存、扩展解包目录和桌面程序 |
| `artifacts/` | 发布包和本地交付文件 |

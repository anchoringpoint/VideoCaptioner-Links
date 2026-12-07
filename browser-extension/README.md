# VideoCaptioner Links 浏览器扩展

[下载最新 Chrome / Edge 扩展](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/latest) · [Windows ZIP 更新工具](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/download/chrome-v0.5.10/VideoCaptioner-Links-Update-Windows.exe) · [GitHub 项目与源码](https://github.com/anchoringpoint/VideoCaptioner-Links)

扩展使用紫底白色「V」图标。原来的灰底「V」由浏览器根据扩展名生成。[新版 PNG](icon-v-128.png) · [灰底原版 PNG](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/download/chrome-v0.5.17/VideoCaptioner-Links-Classic-V.png) · [Chromium 实现](https://chromium.googlesource.com/chromium/src/+/HEAD/extensions/browser/extension_icon_placeholder.cc)

在 B 站或 YouTube 视频页，点击播放器左侧的「复制字幕给 AI」。左侧空间不足时，按钮会放在播放器下方靠左。复制内容包含视频标题、可获取的简介和字幕，最后一行默认是「用简体中文回答」。点击工具栏里的扩展图标，可在「AI 回答语言」选择 English、繁體中文、日本語等选项，下次复制时就会使用新的提示语。

VideoCaptioner Links 基于 Weifeng 的 [VideoCaptioner](https://github.com/WEIFENG2333/VideoCaptioner)。扩展可以独立于桌面版使用。

从 B 站「稍后再看」打开具体视频后，可以在播放器旁一键复制原视频链接，保留当前分 P。

**v0.5.7** 修复字幕请求中断后按钮卡在「正在读取字幕…」的问题。读取期间可以取消，超时后会恢复按钮并提示重试。

## 提前转录「稍后再看」

1. 登录 B 站。扩展默认开启「稍后再看」自动转录，新加入的视频优先检查。扩展逐个分 P 检查站内字幕，确认没有字幕才下载音轨进行本地转录。主动关闭自动转录后，更新和重新加载会保留这个设置。
2. 平时直接使用播放页的复制按钮。需要管理队列时，点击浏览器工具栏里的扩展图标，打开选项页并展开「查看后台任务」。可以查看进度、暂停或重试，也可以关闭自动转录后手动选择要检查的视频。
3. 显示「已保存全文」后，打开原视频，点击播放器旁的复制按钮。复制内容包含视频标题、可获取的简介和全文。

手机端加入「稍后再看」后，在电脑上登录同一个 B 站账号。打开或切回「稍后再看」标签页会主动同步账号列表，也可以在扩展选项的「稍后再看」页点「同步列表」。

扩展会直接使用可读取的站内字幕。站内字幕暂时读取失败时，后台会稍后复查。切换分 P 会读取对应的字幕。

关闭 B 站标签页后，队列会在浏览器后台继续处理。退出浏览器会暂停处理，重新启动后会从已保存的分片接着转录。

SenseVoice 使用单线程 WASM。「低占用」模式优先下载码率较低的 B 站 AAC 音轨，并在识别窗口之间留出休息时间。切到「优先速度」会立即结束当前转录任务的休息等待，从已有进度继续。实际用时仍取决于音轨下载、模型加载和设备的识别速度。

### 存储管理

- 「稍后再看」列表内的字幕持续保存在本机。列表外字幕（含聚合组）保留 15 天，单条缓存达到 512 KiB 时保留 7 天。视频移出列表后从移出时开始计算；始终在列表外的视频从字幕保存时开始计算。聚合组在字幕过期后仍保留组名和视频列表。
- 处理完成或取消后，扩展会释放临时音轨。缓存里只有字幕文本、标题、简介和匹配原视频所需的资料。
- 扩展「选项」会显示缓存占用。点击「清除列表外字幕」时会先同步 B 站列表，再清除列表外的缓存，保留当前列表内的字幕。未登录或同步失败时，已有的 B 站缓存继续保留。

## 无字幕时使用本地转录

1. 点击「复制字幕给 AI」。确认没有站内字幕时，扩展会优先转录当前视频，播放页会显示提示。正在转录的后台任务会在安全的分段处暂停，之后接着处理。
2. 页面显示分段识别进度，并在识别一段后估算剩余时间。完成后再次点击「复制字幕给 AI」。等待时可以暂停视频，也可以切换到其他标签页。
3. 没有本地模型时，在播放页选择下载源并点击「立即后台下载」。下载校验完成后会自动继续当前视频的转录。默认自动识别中文、英语、日语、韩语和粤语。已有本地转录的播放页可点「重新转录」，选择自动识别、中文、日语或英语。

### 直接用 AI 总结

打开扩展选项，选择 DeepSeek、Gemini、ChatGPT、Claude、豆包或 Kimi。点击播放页「直接用 AI 总结」后，扩展先把材料写到剪贴板，再打开所选网页。首次使用自动填入时，浏览器会请求对应网站的访问权限。拒绝授权或网页没有加载出可识别的输入框时，可以按 `Ctrl+V` 粘贴。

自动发送默认关闭。开启后，扩展可在确认字幕完整填入、且找到可用的发送按钮时触发发送。发送后，字幕会由你选择的 AI 平台处理。

「AI 总结前置提示词」可在扩展选项自定义。留空时，「直接用 AI 总结」从视频标题等材料开始，末尾保留回答语言提示。

工具栏弹窗会根据当前页面显示视频快捷操作或本地转录工作台。视频页可直接总结、复制字幕或下载 Markdown。弹窗里的 AI 平台、后台模式和稍后再看开关与扩展选项实时同步，点击队列状态可打开任务详情。

## 笔记、合集与本地转录

- **导出笔记**。字幕就绪后，展开播放页「导出笔记」。可复制 Markdown、下载 `.md`，或通过 Obsidian URI 创建笔记。长笔记会自动复制到剪贴板并提示粘贴。新提取的网页字幕保留可跳回视频的时间链接，旧缓存缺少时间轴时保留原文。若笔记软件未将剪贴板内容解析成 Markdown，可用 `.md` 文件导入。
- **B 站合集 / 分 P**。点击「批量处理多 P / 合集」，全选或仅选未缓存分集。队列会先检查所选分集的站内字幕，再转录缺字幕的分集。选中已就绪的分集可按原顺序合并导出。超过 24,000 字符时，「串联复制给 AI」会下载 Markdown 附件并复制简短提示词，附件需在对话里手动添加。
- **本地工作台**。从工具栏弹窗或扩展选项打开「本地音视频转录」，拖放 MP3、WAV、M4A、MP4 或 WebM。浏览器会按约 25 秒切窗，逐段显示时间戳、实时倍速和预计剩余时间，可导出 Markdown、TXT 或 SRT。关闭工作台后，任务仍可随浏览器继续运行；结束后清理临时媒体并请求桌面通知。

需要桌面版 Chrome 116 或同等 Chromium 版本。扩展会转录整个音轨，B 站分 P 视频处理当前分 P。从播放页直接开始的任务会在切换视频或关闭播放页时取消。模型和临时音轨留在本机。单条音轨超过 192 MiB 时，可复制原视频链接到桌面版转录。

YouTube 优先读取站内字幕，并支持播放器提供直接下载地址的音轨或带音频的 MP4。只提供 SABR 分段播放流的视频可以复制原视频链接到 VideoCaptioner 桌面版，点击「获取字幕」，由 yt-dlp 下载后转录。

转录按约 25 秒的音量谷底切窗，跳过纯静音。只保存文本草稿及时间范围，断点恢复时跳过已完成的区间。遇到单窗运行错误时，结果会标注异常位置。队列空闲约 105 秒后释放模型内存。

## 初次安装到 Chrome 或 Edge

1. 解压浏览器扩展 ZIP。
2. 打开 `chrome://extensions/`，开启「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择包含 `manifest.json` 的目录。
4. 打开或刷新一个 B 站或 YouTube 视频播放页。

Edge 可以在 `edge://extensions/` 中用同样的方法加载。

## 更新并保留字幕缓存

### Windows ZIP 更新工具（EXE）

1. 下载最新浏览器扩展 ZIP 和 Windows ZIP 更新工具，保留 ZIP 原样。 [GitHub 发布页](https://github.com/anchoringpoint/VideoCaptioner-Links/releases)
2. 双击更新工具，点击「选择新版 ZIP…」，选中刚下载的 ZIP。也可以把 ZIP 拖到 EXE 上。发现多份安装时，按浏览器、用户配置和扩展 ID 选平时使用的那项。
3. 按提示重新加载原条目，再刷新已打开的视频页。从 v0.5.6 或更新版本升级时，浏览器打开且扩展启用，通常约一分钟会自动重载。从 v0.5.5 或更早版本升级时，在扩展管理页对原条目点「重新加载」。

更新会覆盖原扩展目录，沿用原来的扩展 ID、设置和字幕缓存。工具窗口也提供下载新版 ZIP 和打开脚本说明的入口。

手动更新时，可以把 ZIP 解压覆盖到原扩展目录，再对原条目点「重新加载」并刷新视频页。

### 开发者更新方式

**PowerShell 脚本**适合已从 ZIP 安装的用户。下载脚本，运行时填之前加载的目录，也就是现有 `manifest.json` 所在目录。

```powershell
.\VideoCaptioner-Links-Update-Windows.ps1 -ExtensionDir "D:\扩展\VideoCaptioner-Links"
```

脚本从 GitHub 下载最新稳定版扩展 ZIP，检查 SHA-256，在原路径换上新版，并在旁边备份旧目录。完成后在 `edge://extensions` 或 `chrome://extensions` 对原条目点「重新加载」，再刷新视频页。也可以从 Git 检出的仓库在 PowerShell 中运行 `scripts\update_browser_extension.ps1`。

[脚本下载](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/download/v1.5.2/VideoCaptioner-Links-Update-Windows.ps1) · [查看脚本源码](../scripts/update_browser_extension.ps1)

**Git 更新**适合直接使用源码构建的用户，也适用于 PowerShell 执行策略限制脚本的环境。在仓库根目录运行下面两条命令。首次构建后加载 `build/browser-extension`，以后在同一仓库构建并重新加载原条目即可复用缓存。

```powershell
git pull --ff-only
python scripts/build_browser_extension.py
```

## 字幕来源

- YouTube 使用播放页的官方「显示文字稿」功能。结果以页面当前文字稿语言为准。
- B 站读取当前分 P 的字幕轨。部分视频的字幕需要先登录 B 站。
- 浏览器内转录使用本地 SenseVoice-Small。

扩展在这两个网站的播放页显示复制按钮。字幕和简介由用户粘贴到自己的 AI 聊天工具。

## 模型与运行时

扩展 ZIP 包含 sherpa-onnx 单线程 WASM 运行时。首次在播放页转录时可以选择下载源，B 站「稍后再看」的后台任务仍会按需自动下载。下载源失败时会尝试另一个源。可在扩展选项的「本地语音模型」中查看进度、手动下载，或同时导入同版本的 `model.int8.onnx` 和 `tokens.txt`。安装时会校验大小和 SHA-256。

本地模型约 240 MB，优先存放于浏览器的 OPFS，必要时使用 Cache API。同一模型版本可跨扩展升级复用。需要下载新版模型时，校验通过后会清理旧模型。删除模型缓存时，字幕缓存继续保留。

使用 `python scripts/build_browser_extension.py` 构建扩展 ZIP。有站内字幕或已缓存字幕的视频可直接复制。首次需要本地转录的任务会在模型校验通过后继续。

- [SenseVoice-Small 量化模型](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/tree/2365baeacb507f821a0c8120fcee3d484dba7a07)
- [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)

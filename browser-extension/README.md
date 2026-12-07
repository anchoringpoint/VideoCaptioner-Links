# VideoCaptioner Links 浏览器扩展

[下载 Chrome / Edge 扩展 v0.5.18](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/tag/chrome-v0.5.18) · [Windows ZIP 更新工具](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/download/chrome-v0.5.10/VideoCaptioner-Links-Update-Windows.exe) · [GitHub 项目与源码](https://github.com/anchoringpoint/VideoCaptioner-Links)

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

关闭 B 站标签页后，队列会在浏览器后台继续处理。退出浏览器会暂停处理，重新启动后未完成的视频会重新处理。

后台转录默认使用「低占用」模式，优先下载码率较低的 B 站 AAC 音轨。识别在单个 CPU 线程上运行，并在识别窗口之间留出休息时间。可以在扩展选项切换到「优先速度」，从下一项后台任务生效。

### 存储管理

- 「稍后再看」列表内的字幕持续保存在本机。视频移出列表后会退出待处理队列，已完成的字幕保留 30 天。
- 处理完成或取消后，扩展会释放临时音轨。缓存里只有字幕文本、标题、简介和匹配原视频所需的资料。
- 扩展「选项」会显示缓存占用。点击「清除列表外字幕」时会先同步 B 站列表，再清除列表外的缓存，保留当前列表内的字幕。未登录或同步失败时，已有的 B 站缓存继续保留。

## 无字幕时使用本地转录

1. 点击「复制字幕给 AI」。确认没有站内字幕时，扩展会优先转录当前视频，播放页会显示提示。正在转录的后台任务会在安全的分段处暂停，之后接着处理。
2. 页面显示分段识别进度，并在识别一段后估算剩余时间。完成后再次点击「复制字幕给 AI」。等待时可以暂停视频，也可以切换到其他标签页。
3. B 站默认中文，YouTube 默认英语。可以在扩展「选项」中选择中文、日语或英语。已有本地转录的播放页可点「重新转录」，为当前视频单独选择音轨语言。

需要桌面版 Chrome 116 或同等 Chromium 版本。扩展会转录整个音轨，B 站分 P 视频处理当前分 P。从播放页直接开始的任务会在切换视频或关闭播放页时取消。模型和临时音轨留在本机。单条音轨超过 192 MiB 时，可复制原视频链接到桌面版转录。

YouTube 优先读取站内字幕，并支持播放器提供直接下载地址的音轨或带音频的 MP4。只提供 SABR 分段播放流的视频可以复制原视频链接到 VideoCaptioner 桌面版，点击「获取字幕」，由 yt-dlp 下载后转录。

从播放页主动开始的转录和后台的「优先速度」模式支持最多四个 CPU 线程，并优先下载码率较高的 B 站 AAC 音轨。检测到字幕陷入重复时，扩展会缩短窗口重识别，并提示仍可能漏句的段落。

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

[脚本下载](https://github.com/anchoringpoint/VideoCaptioner-Links/releases/latest/download/VideoCaptioner-Links-Update-Windows.ps1) · [查看脚本源码](../scripts/update_browser_extension.ps1)

**Git 更新**适合直接使用源码构建的用户，也适用于 PowerShell 执行策略限制脚本的环境。在仓库根目录运行下面两条命令。首次构建后加载 `build/browser-extension`，以后在同一仓库构建并重新加载原条目即可复用缓存。

```powershell
git pull --ff-only
python scripts/build_browser_extension.py
```

## 字幕来源

- YouTube 使用播放页的官方「显示文字稿」功能。结果以页面当前文字稿语言为准。
- B 站读取当前分 P 的字幕轨。部分视频的字幕需要先登录 B 站。
- 浏览器内转录使用本地 Whisper Base，提供中文、日语和英语选项。

扩展在这两个网站的播放页显示复制按钮。字幕和简介由用户粘贴到自己的 AI 聊天工具。

## 模型与运行时

扩展包内含 Whisper Base 多语言量化模型，通过 Transformers.js 和 ONNX Runtime Web 在本地运行。源码目录可用仓库根目录的 `python scripts/build_browser_extension.py` 生成含模型的 ZIP。

- [Whisper Base ONNX 模型](https://huggingface.co/Xenova/whisper-base)
- [Transformers.js](https://github.com/huggingface/transformers.js)
- [ONNX Runtime](https://github.com/microsoft/onnxruntime)

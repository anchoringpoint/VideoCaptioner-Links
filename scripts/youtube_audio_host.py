import argparse
import base64
import json
import os
import re
import shutil
import struct
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

HOST = "com.anchoringpoint.videocaptioner.youtube"
MAX_BYTES = 192 * 1024 * 1024
CHUNK_BYTES = 256 * 1024
BROWSERS = {"Edge": r"Microsoft\Edge", "Chrome": r"Google\Chrome"}
MIME_TYPES = {"webm": "audio/webm", "m4a": "audio/mp4", "mp4": "video/mp4"}


def send(**message):
    body = json.dumps(message, ensure_ascii=False).encode()
    sys.stdout.buffer.write(struct.pack("<I", len(body)) + body)
    sys.stdout.buffer.flush()


class DownloadLog:
    def debug(self, _message):
        pass

    def warning(self, _message):
        pass

    def error(self, _message):
        pass


def download(video_id):
    import yt_dlp

    if not isinstance(video_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
        send(error="YouTube 视频 ID 无效。")
        return
    bundled_deno = Path(getattr(sys, "_MEIPASS", Path(__file__).parent)) / "deno.exe"
    runtimes = {"deno": {"path": str(bundled_deno)}} if bundled_deno.is_file() else {
        name: {} for name in ("deno", "node") if shutil.which(name)
    }
    with TemporaryDirectory(prefix="videocaptioner-youtube-") as directory:
        root = Path(directory)
        options = {
            "format": "bestaudio[ext=webm]/bestaudio[ext=m4a]/best[ext=mp4]",
            "outtmpl": str(root / "audio.%(ext)s"),
            "noplaylist": True,
            "max_filesize": MAX_BYTES,
            "socket_timeout": 15,
            "retries": 1,
            "fragment_retries": 1,
            "extractor_retries": 1,
            "http_chunk_size": 8 * 1024 * 1024,
            "js_runtimes": runtimes,
            "quiet": True,
            "noprogress": True,
            "logger": DownloadLog(),
        }
        try:
            with yt_dlp.YoutubeDL(options) as downloader:
                downloader.extract_info(f"https://www.youtube.com/watch?v={video_id}")
        except yt_dlp.utils.DownloadError as error:
            detail = str(error).lower()
            if "403" in detail or "sign in" in detail or "available" in detail:
                send(error="YouTube 拒绝下载该视频，或当前网络无法访问该视频。")
            else:
                send(error="本机 yt-dlp 下载失败。请检查网络和连接工具版本。")
            return
        media = next((file for file in root.glob("audio.*") if file.suffix[1:] in MIME_TYPES), None)
        if not media or not 0 < media.stat().st_size <= MAX_BYTES:
            send(error="yt-dlp 未取得可转录的音轨，或文件超过 192 MB。")
            return
        with media.open("rb") as data:
            while chunk := data.read(CHUNK_BYTES):
                send(chunk=base64.b64encode(chunk).decode("ascii"))
            send(done=True, mime=MIME_TYPES[media.suffix[1:]])


def serve():
    from yt_dlp.version import __version__

    header = sys.stdin.buffer.read(4)
    if len(header) != 4:
        return
    length, = struct.unpack("<I", header)
    if not 0 < length <= 4096:
        return
    request = json.loads(sys.stdin.buffer.read(length))
    if not isinstance(request, dict):
        return
    if request.get("type") == "ping":
        send(ok=True, version=__version__)
    elif request.get("type") == "download":
        download(request.get("videoId"))


def install(browser, extension_id):
    import winreg

    if not re.fullmatch(r"[a-p]{32}", extension_id):
        raise ValueError("扩展 ID 格式无效。")
    root = Path(os.environ["LOCALAPPDATA"]) / "VideoCaptioner" / "YouTubeAudio"
    root.mkdir(parents=True, exist_ok=True)
    binary = root / "VideoCaptioner-YouTube-Audio-Windows.exe"
    if binary != Path(sys.executable).resolve():
        staged = binary.with_suffix(".new")
        shutil.copyfile(sys.executable, staged)
        staged.replace(binary)
    manifest = root / f"{browser.lower()}.json"
    manifest.write_text(json.dumps({
        "name": HOST,
        "description": "VideoCaptioner Links YouTube audio",
        "path": str(binary),
        "type": "stdio",
        "allowed_origins": [f"chrome-extension://{extension_id}/"],
    }), encoding="utf-8")
    key = rf"Software\{BROWSERS[browser]}\NativeMessagingHosts\{HOST}"
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, key) as registration:
        winreg.SetValueEx(registration, "", 0, winreg.REG_SZ, str(manifest))


def main():
    if len(sys.argv) > 1 and sys.argv[1].startswith("chrome-extension://"):
        try:
            serve()
        except (BrokenPipeError, OSError):
            return
        except Exception:
            send(error="本机 yt-dlp 连接工具处理失败。")
        return
    if not getattr(sys, "frozen", False):
        raise SystemExit("请用打包后的连接工具安装。")
    if len(sys.argv) > 1:
        parser = argparse.ArgumentParser()
        parser.add_argument("--browser", choices=BROWSERS.keys(), required=True)
        parser.add_argument("--extension-id", required=True)
        args = parser.parse_args()
        install(args.browser, args.extension_id)
        return

    from tkinter import Tk, messagebox, simpledialog

    window = Tk()
    window.withdraw()
    choice = messagebox.askyesnocancel("选择浏览器", "安装到 Edge？选择「否」安装到 Chrome。")
    if choice is None:
        return
    browser = "Edge" if choice else "Chrome"
    extension_id = simpledialog.askstring("VideoCaptioner Links", f"输入 {browser} 中的扩展 ID。")
    if extension_id:
        try:
            install(browser, extension_id.strip())
            messagebox.showinfo("安装完成", "打开扩展设置，点击「允许连接并测试」。")
        except (OSError, ValueError) as error:
            messagebox.showerror("安装失败", str(error))


if __name__ == "__main__":
    main()

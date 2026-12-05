"""Choose a release ZIP and update an existing unpacked Windows installation."""

from __future__ import annotations

import json
import msvcrt
import os
import re
import sys
import tkinter as tk
import webbrowser
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path, PureWindowsPath
from tempfile import NamedTemporaryFile
from tkinter import filedialog, messagebox, ttk
from zipfile import ZIP_DEFLATED, BadZipFile, ZipFile

APP_NAME = "VideoCaptioner Links · 复制字幕给 AI"
UPDATE_MARKER = "local-update.json"
BROWSERS = {"Edge": "Microsoft/Edge", "Chrome": "Google/Chrome"}
MAX_PACKAGE_BYTES = 512 * 1024 * 1024
REQUIRED_FILES = {"manifest.json", "bilibili.js", "content.js", "options.html", "offscreen.html"}
RELEASES_URL = "https://github.com/anchoringpoint/VideoCaptioner-Links/releases"
SCRIPT_GUIDE_URL = (
    "https://github.com/anchoringpoint/VideoCaptioner-Links/blob/main/browser-extension/README.md"
    "#开发者更新方式"
)


@dataclass(frozen=True)
class Installation:
    browser: str
    profile: str
    extension_id: str
    path: Path
    version: str
    enabled: bool


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def find_installations(local_app_data: Path) -> list[Installation]:
    found = []
    for browser, folder in BROWSERS.items():
        user_data = local_app_data / folder / "User Data"
        if not user_data.is_dir():
            continue
        for profile in sorted(user_data.iterdir()):
            settings = {}
            for filename in ("Preferences", "Secure Preferences"):
                try:
                    config = read_json(profile / filename)
                    for extension_id, item in config.get("extensions", {}).get("settings", {}).items():
                        if isinstance(item, dict):
                            settings.setdefault(extension_id, {}).update(item)
                except (OSError, ValueError):
                    continue
            for extension_id, item in settings.items():
                if not re.fullmatch(r"[a-p]{32}", extension_id) or item.get("location") != 4:
                    continue
                path = Path(item.get("path") or "")
                if not path.is_absolute():
                    continue
                try:
                    manifest = read_json(path / "manifest.json")
                except (OSError, ValueError):
                    continue
                if manifest.get("name") == APP_NAME:
                    enabled = not item.get("disable_reasons") and item.get("state") != 0
                    found.append(Installation(browser, profile.name, extension_id,
                                              path, manifest["version"], enabled))
    return found


def package_members(package: ZipFile) -> list[str]:
    names = []
    seen = set()
    size = 0
    for info in package.infolist():
        name = info.filename.rstrip("/")
        parts = name.split("/")
        if any(not part or part in (".", "..") or part.endswith((".", " "))
               or PureWindowsPath(part).is_reserved() for part in parts):
            raise ValueError("ZIP 包含无效的文件路径。")
        if re.search(r'[\\:<>"|?*\x00-\x1f]', name) or name.casefold() in seen:
            raise ValueError("ZIP 包含无效或重复的文件名。")
        seen.add(name.casefold())
        if not info.is_dir():
            size += info.file_size
            if size > MAX_PACKAGE_BYTES:
                raise ValueError("ZIP 解压体积超出更新工具支持的范围。")
            names.append(name)
    if not REQUIRED_FILES.issubset(names):
        raise ValueError("请选择从 VideoCaptioner Links 发布页下载的浏览器扩展 ZIP。")
    return names


def version_number(value: str) -> tuple[int, ...]:
    if not re.fullmatch(r"\d{1,5}(\.\d{1,5}){0,3}", value):
        raise ValueError("扩展版本号无效。")
    parts = tuple(map(int, value.split(".")))
    return parts + (0,) * (4 - len(parts))


def replace_file(path: Path, contents: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, prefix=".vcl-update-", delete=False) as stream:
        temporary = Path(stream.name)
    try:
        temporary.write_bytes(contents)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def install_zip(zip_path: Path, target: Installation, backup_dir: Path) -> tuple[str, bool]:
    root = target.path.resolve(strict=True)
    backup_dir.mkdir(parents=True, exist_ok=True)
    with (backup_dir / f"{target.extension_id}.lock").open("a+b") as lock:
        lock.seek(0)
        try:
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as error:
            raise RuntimeError("该扩展已有一个更新正在进行。") from error
        with ZipFile(zip_path) as package:
            names = package_members(package)
            old = read_json(root / "manifest.json")
            new = json.loads(package.read("manifest.json"))
            if (new.get("name") != APP_NAME or old.get("name") != APP_NAME
                    or new.get("manifest_version") != 3 or new.get("key") != old.get("key")):
                raise ValueError("安装包与当前扩展不匹配。")
            if version_number(new.get("version", "")) <= version_number(old["version"]):
                raise ValueError(f"当前目录已是 {old['version']}，请选择更高版本的 ZIP。")
            auto_reload = (root / "local-update.js").is_file() and "local-update.js" in names
            paths = {name: root / name for name in [*names, UPDATE_MARKER]}
            if any(not path.resolve().is_relative_to(root) for path in paths.values()):
                raise ValueError("扩展目录里存在指向外部位置的文件。")
            broken = package.testzip()
            if broken:
                raise ValueError(f"ZIP 校验失败：{broken}")

            ordered = [name for name in names if name not in ("manifest.json", UPDATE_MARKER)]
            ordered.append("manifest.json")
            changed = [name for name in ordered
                       if not paths[name].is_file() or paths[name].read_bytes() != package.read(name)]
            marker = json.dumps({"id": target.extension_id, "version": new["version"]}).encode("utf-8")
            existing = [name for name in [*changed, UPDATE_MARKER] if paths[name].is_file()]
            stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S-%f")
            backup = backup_dir / f"{target.extension_id}-{old['version']}-{stamp}.zip"
            with ZipFile(backup, "x", ZIP_DEFLATED) as saved:
                for name in existing:
                    saved.write(paths[name], name)
            touched = []
            try:
                for name in changed:
                    replace_file(paths[name], package.read(name))
                    touched.append(name)
                replace_file(paths[UPDATE_MARKER], marker)
            except OSError:
                with ZipFile(backup) as saved:
                    for name in reversed(touched):
                        if name in existing:
                            replace_file(paths[name], saved.read(name))
                        else:
                            paths[name].unlink(missing_ok=True)
                raise
    return new["version"], auto_reload


def choose_installation(root: tk.Tk, installs: list[Installation]) -> Installation | None:
    enabled = [item for item in installs if item.enabled]
    candidates = enabled or installs
    if len(candidates) == 1:
        return candidates[0]

    dialog = tk.Toplevel(root)
    dialog.title("选择要保留缓存的扩展")
    frame = ttk.Frame(dialog, padding=16)
    frame.grid()
    ttk.Label(frame, text="选中你一直使用的那一条。").grid(sticky="w")
    items = tk.Listbox(frame, width=64, height=min(9, len(installs)), exportselection=False)
    items.grid(pady=10)
    for item in installs:
        items.insert("end", f"{item.browser} · {item.profile} · {item.version} · {item.extension_id[:8]}")
    selected = []

    def choose(_event=None):
        if items.curselection():
            selected.append(installs[items.curselection()[0]])
            dialog.destroy()

    ttk.Button(frame, text="更新所选扩展", command=choose).grid(sticky="e")
    items.bind("<Double-Button-1>", choose)
    dialog.grab_set()
    root.wait_window(dialog)
    return selected[0] if selected else None


def choose_zip(root: tk.Tk) -> str:
    dialog = tk.Toplevel(root)
    dialog.title("VideoCaptioner Links ZIP 更新工具")
    dialog.resizable(False, False)
    frame = ttk.Frame(dialog, padding=18)
    frame.grid()
    ttk.Label(frame, text="更新已安装的 Chrome 或 Edge 扩展").grid(sticky="w")
    instructions = (
        "1. 从 GitHub 下载最新版浏览器扩展 ZIP，保留 ZIP 原样。\n"
        "2. 选择新版 ZIP。如果检测到多份安装，选平时使用的那项。\n"
        "3. 更新完成后按提示重新加载扩展，再刷新视频页。\n\n"
        "更新会覆盖原扩展目录，保留设置和字幕缓存。"
    )
    ttk.Label(frame, text=instructions, wraplength=440, justify="left").grid(sticky="w", pady=(10, 14))
    links = ttk.Frame(frame)
    links.grid(sticky="w", pady=(0, 16))
    ttk.Button(links, text="下载新版 ZIP", command=lambda: webbrowser.open(RELEASES_URL)).pack(
        side="left", padx=(0, 8)
    )
    ttk.Button(links, text="PowerShell 脚本与说明",
               command=lambda: webbrowser.open(SCRIPT_GUIDE_URL)).pack(side="left")
    selected = ""

    def select():
        nonlocal selected
        selected = filedialog.askopenfilename(
            parent=dialog, title="选择新版 VideoCaptioner Links ZIP", filetypes=[("扩展 ZIP", "*.zip")]
        )
        if selected:
            dialog.destroy()

    ttk.Button(frame, text="选择新版 ZIP…", command=select).grid(sticky="e")
    root.wait_window(dialog)
    return selected


def main() -> None:
    root = tk.Tk()
    root.withdraw()
    local_app_data = Path(os.environ["LOCALAPPDATA"])
    title = "VideoCaptioner Links ZIP 更新"
    try:
        path = sys.argv[1] if len(sys.argv) > 1 else choose_zip(root)
        if not path:
            return
        installs = find_installations(local_app_data)
        if not installs:
            raise ValueError("未找到已加载的 VideoCaptioner Links。请先按发布页说明安装一次。")
        target = choose_installation(root, installs)
        if target is None:
            return
        version, auto_reload = install_zip(
            Path(path), target, local_app_data / "VideoCaptionerLinks" / "UpdateBackups"
        )
        if auto_reload and target.enabled:
            next_step = "浏览器打开时会自动重载，通常约一分钟。请刷新已打开的视频页。"
        elif target.enabled:
            next_step = "请在扩展管理页对原条目点一次「重新加载」，再刷新视频页。"
        else:
            next_step = "请在扩展管理页启用原条目，再刷新视频页。"
        messagebox.showinfo(title, f"{target.browser} 扩展已原地更新到 {version}，原字幕缓存会保留。\n\n{next_step}",
                            parent=root)
    except (OSError, ValueError, RuntimeError, BadZipFile) as error:
        messagebox.showerror(title, str(error), parent=root)
    finally:
        root.destroy()


if __name__ == "__main__":
    main()

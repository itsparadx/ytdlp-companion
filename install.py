"""Install, update or remove yt-dlp Companion for the current user.

    python install.py              install or update
    python install.py --uninstall  remove

Copies the extension and helper to a permanent folder and tells Chromium-based
browsers where the helper is. No administrator rights needed.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

HOST_NAME = "com.ytdlp_companion.host"
HOST_SCRIPT = "ytdlp_companion_host.py"
SOURCE = Path(__file__).resolve().parent

# Brave reads Chrome's entry on Windows.
WINDOWS_KEYS = [
    r"Software\Google\Chrome\NativeMessagingHosts",
    r"Software\Microsoft\Edge\NativeMessagingHosts",
    r"Software\Chromium\NativeMessagingHosts",
]
MAC_DIRS = ["Google/Chrome", "Microsoft Edge", "Chromium", "BraveSoftware/Brave-Browser"]
LINUX_DIRS = ["google-chrome", "microsoft-edge", "chromium", "BraveSoftware/Brave-Browser"]


# In this order: the first one brings the others along.
WINGET_PACKAGES = {"yt-dlp": "yt-dlp.yt-dlp", "ffmpeg": "yt-dlp.FFmpeg", "Deno": "DenoLand.Deno"}
TOOLS_MISSING = 3  # exit code of --get-tools; windows/setup.iss knows it too


def default_base_dir() -> Path:
    if os.name == "nt":
        return Path(os.environ["LOCALAPPDATA"]) / "ytdlp-companion"
    if sys.platform == "darwin":
        return Path.home() / "Library/Application Support/ytdlp-companion"
    return Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share") / "ytdlp-companion"


def extension_id(manifest_path: Path) -> str:
    """Chromium derives the id from the public key pinned in manifest.json."""
    key = json.loads(manifest_path.read_text(encoding="utf-8"))["key"]
    digest = hashlib.sha256(base64.b64decode(key)).hexdigest()[:32]
    return "".join(chr(ord("a") + int(char, 16)) for char in digest)


def browser_manifest_paths() -> list[Path]:
    """Browsers' per-user manifest folders on macOS and Linux."""
    if sys.platform == "darwin":
        root, names = Path.home() / "Library/Application Support", MAC_DIRS
    else:
        root, names = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config"), LINUX_DIRS
    return [root / name / "NativeMessagingHosts" / f"{HOST_NAME}.json" for name in names]


def write_launcher(host_dir: Path) -> Path:
    if os.name == "nt":
        launcher = host_dir / "host.bat"
        # chcp lets cmd read a Python path with non-English characters.
        text = f'@echo off\r\nchcp 65001 >nul\r\n"{sys.executable}" -u "%~dp0{HOST_SCRIPT}"\r\n'
        launcher.write_bytes(text.encode("utf-8"))
    else:
        launcher = host_dir / "host.sh"
        python = sys.executable.replace("'", "'\\''")
        launcher.write_text(
            f"#!/bin/sh\nexec '{python}' -u \"$(dirname \"$0\")/{HOST_SCRIPT}\"\n", encoding="utf-8"
        )
        launcher.chmod(0o755)
    return launcher


def install(base: Path, extra_ids: list[str]) -> str:
    host_dir, extension_dir = base / "host", base / "extension"
    host_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(SOURCE / "host" / HOST_SCRIPT, host_dir / HOST_SCRIPT)
    if extension_dir.exists():
        shutil.rmtree(extension_dir)
    shutil.copytree(SOURCE / "extension", extension_dir)

    pinned_id = extension_id(extension_dir / "manifest.json")
    manifest = {
        "name": HOST_NAME,
        "description": "Runs yt-dlp for the yt-dlp Companion extension",
        "path": str(write_launcher(host_dir)),
        "type": "stdio",
        "allowed_origins": [
            f"chrome-extension://{id_}/" for id_ in dict.fromkeys([pinned_id, *extra_ids])
        ],
    }
    text = json.dumps(manifest, indent=2)

    if os.name == "nt":
        import winreg

        path = host_dir / f"{HOST_NAME}.json"
        path.write_text(text, encoding="utf-8")
        for key in WINDOWS_KEYS:
            with winreg.CreateKey(winreg.HKEY_CURRENT_USER, rf"{key}\{HOST_NAME}") as handle:
                winreg.SetValueEx(handle, "", 0, winreg.REG_SZ, str(path))
    else:
        for path in browser_manifest_paths():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
    return pinned_id


def uninstall(base: Path) -> None:
    if os.name == "nt":
        import winreg

        for key in WINDOWS_KEYS:
            try:
                winreg.DeleteKey(winreg.HKEY_CURRENT_USER, rf"{key}\{HOST_NAME}")
            except FileNotFoundError:
                pass
    else:
        for path in browser_manifest_paths():
            path.unlink(missing_ok=True)
    # Only remove what install() created. config.json is the user's own.
    for name in ("host", "extension"):
        shutil.rmtree(base / name, ignore_errors=True)
    if base.is_dir() and not any(base.iterdir()):
        base.rmdir()


def missing_tools() -> list[str]:
    sys.path.insert(0, str(SOURCE / "host"))
    import ytdlp_companion_host as host

    found = {
        "yt-dlp": host.find_ytdlp(host.load_config()),
        "ffmpeg": host.find_tool("ffmpeg"),
        "Deno": host.find_tool("deno") or host.find_tool("node"),
    }
    return [name for name, path in found.items() if not path]


def get_tools() -> None:
    """Install what is missing with winget, which comes with Windows."""
    winget = shutil.which("winget") or shutil.which(
        "winget", path=str(Path(os.environ["LOCALAPPDATA"]) / "Microsoft/WindowsApps")
    )
    if not winget:
        return
    for name, package in WINGET_PACKAGES.items():
        # Look again each time: yt-dlp's package brings the other two along.
        if name in missing_tools():
            print(f"Installing {name}...", flush=True)
            command = [winget, "install", "--id", package, "--exact", "--source", "winget"]
            command += ["--silent", "--disable-interactivity"]
            command += ["--accept-package-agreements", "--accept-source-agreements"]
            subprocess.run(command, stdin=subprocess.DEVNULL)


def report_tools(missing: list[str]) -> None:
    needed_for = {"yt-dlp": "required", "ffmpeg": "for HD video and audio", "Deno": "for YouTube"}
    print()
    for name, reason in needed_for.items():
        print(f"  {name:<8} {f'MISSING ({reason})' if name in missing else 'found'}")
    if missing:
        if os.name == "nt":
            hint = " and ".join(f"winget install {WINGET_PACKAGES[name]}" for name in missing)
            if "yt-dlp" in missing:
                hint = "winget install yt-dlp.yt-dlp"
        elif sys.platform == "darwin":
            hint = "brew install yt-dlp ffmpeg deno"
        else:
            hint = "see https://github.com/yt-dlp/yt-dlp/wiki/Installation"
        print(f"\n  To install what is missing: {hint}")


def main() -> None:
    if sys.version_info < (3, 10):
        sys.exit("Python 3.10 or newer is required.")
    parser = argparse.ArgumentParser(description="Install yt-dlp Companion for the current user.")
    parser.add_argument("--uninstall", action="store_true", help="remove yt-dlp Companion")
    parser.add_argument("--base-dir", type=Path, default=None, help="install somewhere else")
    parser.add_argument(
        "--extension-id",
        action="append",
        default=[],
        help="also allow this extension id (for a store build); can be repeated",
    )
    parser.add_argument(
        "--get-tools",
        action="store_true",
        help="on Windows, also install yt-dlp, ffmpeg and Deno where missing",
    )
    options = parser.parse_args()
    # Paths may hold characters that a redirected output cannot show.
    sys.stdout.reconfigure(errors="replace")
    base = (options.base_dir or default_base_dir()).expanduser().resolve()

    if options.uninstall:
        uninstall(base)
        print("Removed. Also remove the extension on your browser's extensions page.")
        return

    pinned_id = install(base, options.extension_id)
    print(f"Installed to {base}")
    if options.get_tools and os.name == "nt":
        get_tools()
    missing = missing_tools()
    report_tools(missing)
    print(
        "\nLast step, in Chrome, Edge or Brave:\n"
        "  1. Open chrome://extensions and turn on Developer mode.\n"
        "  2. Choose Load unpacked and paste this folder:\n"
        f"     {base / 'extension'}\n"
        "  Updating? Press the reload arrow on the extension's card instead.\n"
        f"\n  Extension id: {pinned_id}"
    )
    if options.get_tools and missing:
        sys.exit(TOOLS_MISSING)


if __name__ == "__main__":
    main()

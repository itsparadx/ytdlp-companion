"""Installs the built Windows setup file, uses the helper, and removes it again.

    npm run setup
    python tests/check_setup.py [--tools]

With --tools it also installs yt-dlp, ffmpeg and Deno where missing, and leaves them.

It removes yt-dlp Companion for the current user, so run the setup file afterwards
if you use the extension.
"""

import json
import os
import struct
import subprocess
import sys
import tempfile
import time
import winreg
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import install  # noqa: E402

SILENT = ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"]


def registered(key: str) -> str | None:
    try:
        return winreg.QueryValue(winreg.HKEY_CURRENT_USER, rf"{key}\{install.HOST_NAME}")
    except FileNotFoundError:
        return None


def start_helper(launcher: str) -> subprocess.Popen:
    """Starts it like a browser does, on a PATH without Python."""
    windows = os.environ["SystemRoot"]
    env = dict(os.environ, PATH=rf"{windows}\System32;{windows}")
    command = [rf"{windows}\System32\cmd.exe", "/d", "/c", launcher]
    return subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env)


def ask(helper: subprocess.Popen, message: dict) -> dict:
    body = json.dumps(message).encode()
    helper.stdin.write(struct.pack("=I", len(body)) + body)
    helper.stdin.flush()
    (length,) = struct.unpack("=I", helper.stdout.read(4))
    return json.loads(helper.stdout.read(length))


def main() -> None:
    tools = "--tools" in sys.argv
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    setup = ROOT / f"dist/ytdlp-companion-setup-{version}.exe"
    with tempfile.TemporaryDirectory(prefix="ytc setup é ") as folder:
        base, log = Path(folder) / "app", Path(folder) / "setup.log"

        def run_setup() -> None:
            tasks = "tools" if tools else "!tools"
            options = [*SILENT, f"/MERGETASKS={tasks}", f"/DIR={base}", f"/LOG={log}"]
            code = subprocess.run([setup, *options], timeout=600 if tools else 120).returncode
            assert code == 0, log.read_text(encoding="utf-8-sig", errors="replace")[-3000:]

        run_setup()
        manifests = {registered(key) for key in install.WINDOWS_KEYS}
        assert len(manifests) == 1 and None not in manifests, manifests
        manifest = json.loads(Path(manifests.pop()).read_text(encoding="utf-8"))
        launcher = Path(manifest["path"])
        assert str(base / "python/python.exe") in launcher.read_text(encoding="utf-8")
        print("ok  installs and registers the helper with its own Python")

        helper = start_helper(str(launcher))
        reply = ask(helper, {"type": "hello", "requestId": 1})
        assert reply["result"]["hostVersion"] == version, reply
        print("ok  the helper answers without Python on the PATH")
        if tools:
            found = reply["result"]
            assert found["ytDlpVersion"] and found["ffmpeg"] and found["jsRuntime"], reply
            print("ok  yt-dlp, ffmpeg and Deno are there")

        (base / "config.json").write_text("{}", encoding="utf-8")
        run_setup()  # while the helper runs, which locks its Python
        helper.wait(timeout=10)
        helper = start_helper(str(launcher))
        assert ask(helper, {"type": "hello", "requestId": 2})["result"]["hostVersion"] == version
        print("ok  updates while the helper is running")

        subprocess.run([base / "unins000.exe", *SILENT], timeout=60, check=True)
        for _ in range(50):  # its own file goes last, just after it ends
            if not (base / "unins000.exe").exists():
                break
            time.sleep(0.2)
        helper.wait(timeout=10)
        assert not any(registered(key) for key in install.WINDOWS_KEYS)
        assert [path.name for path in base.iterdir()] == ["config.json"], list(base.iterdir())
        print("ok  removes everything except the user's config.json")


if __name__ == "__main__":
    main()

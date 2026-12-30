"""Builds dist/ytdlp-companion-setup-<version>.exe, the Windows setup file.

Needs Windows and Inno Setup 6: winget install JRSoftware.InnoSetup
"""

import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

# The Python that the setup file brings along. To update it, change both values. The
# checksum is in the .spdx.json file next to the download on python.org.
PYTHON_VERSION = "3.14.11"
PYTHON_SHA256 = "52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964"

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / "build"


def find_compiler() -> str:
    places = [
        shutil.which("iscc"),
        Path(os.environ["LOCALAPPDATA"]) / "Programs/Inno Setup 6/ISCC.exe",
        Path(os.environ["ProgramFiles(x86)"]) / "Inno Setup 6/ISCC.exe",
    ]
    for place in places:
        if place and Path(place).is_file():
            return str(place)
    sys.exit("Inno Setup is missing. Run: winget install JRSoftware.InnoSetup")


def checksum(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def unpack_python() -> None:
    name = f"python-{PYTHON_VERSION}-embed-amd64.zip"
    archive = BUILD / name
    if not archive.exists() or checksum(archive) != PYTHON_SHA256:
        url = f"https://www.python.org/ftp/python/{PYTHON_VERSION}/{name}"
        with urllib.request.urlopen(url, timeout=60) as response:
            archive.write_bytes(response.read())
        if checksum(archive) != PYTHON_SHA256:
            archive.unlink()
            sys.exit(f"{url} does not have the expected checksum.")
    shutil.rmtree(BUILD / "python", ignore_errors=True)
    with zipfile.ZipFile(archive) as files:
        files.extractall(BUILD / "python")


def write_icon() -> None:
    """An .ico file is a small table followed by the PNG files themselves."""
    sizes = (16, 32, 48, 128)
    images = [(ROOT / f"extension/icons/{size}.png").read_bytes() for size in sizes]
    offset = 6 + 16 * len(images)
    header = struct.pack("<HHH", 0, 1, len(images))
    for size, image in zip(sizes, images):
        header += struct.pack("<BBBBHHII", size, size, 0, 0, 1, 32, len(image), offset)
        offset += len(image)
    (BUILD / "icon.ico").write_bytes(header + b"".join(images))


def build() -> Path:
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    compiler = find_compiler()
    BUILD.mkdir(exist_ok=True)
    unpack_python()
    write_icon()
    defines = [f"/DVersion={version}", f"/DRoot={ROOT}", f"/DBuild={BUILD}"]
    subprocess.run([compiler, "/Qp", *defines, str(ROOT / "windows/setup.iss")], check=True)
    return ROOT / "dist" / f"ytdlp-companion-setup-{version}.exe"


if __name__ == "__main__":
    print(build())

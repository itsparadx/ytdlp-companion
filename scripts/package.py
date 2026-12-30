"""Builds dist/ytdlp-companion-<version>.zip, the file users download."""

import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FILES = ["install.py", "install.bat", "README.md", "LICENSE", "host/ytdlp_companion_host.py"]


def build() -> Path:
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    name = f"ytdlp-companion-{version}"
    target = ROOT / "dist" / f"{name}.zip"
    target.parent.mkdir(exist_ok=True)
    extension = sorted(path for path in (ROOT / "extension").rglob("*") if path.is_file())
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in [*(ROOT / file for file in FILES), *extension]:
            archive.write(path, f"{name}/{path.relative_to(ROOT).as_posix()}")
    return target


if __name__ == "__main__":
    print(build())

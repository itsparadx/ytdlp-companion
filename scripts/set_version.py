"""Sets the version everywhere it appears: python scripts/set_version.py 1.2.3"""

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLACES = {
    "package.json": r'("version": ")[^"]+',
    "extension/manifest.json": r'("version": ")[^"]+',
    "host/ytdlp_companion_host.py": r'(?m)(^VERSION = ")[^"]+',
}

if __name__ == "__main__":
    if len(sys.argv) != 2 or not re.fullmatch(r"\d+\.\d+\.\d+", sys.argv[1]):
        sys.exit("Usage: python scripts/set_version.py 1.2.3")
    for name, pattern in PLACES.items():
        path = ROOT / name
        text, count = re.subn(
            pattern, rf"\g<1>{sys.argv[1]}", path.read_text(encoding="utf-8"), count=1
        )
        if not count:
            sys.exit(f"No version found in {name}")
        path.write_text(text, encoding="utf-8", newline="\n")

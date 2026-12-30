"""Stands in for yt-dlp in tests. The URL's path picks the behavior."""

import json
import sys
import time

args = sys.argv[1:]
if args == ["--version"]:
    print("2025.12.08")
elif args == ["-U"]:
    print("yt-dlp is up to date")
else:
    url = args[-1]
    print('[ytc-title]"A \\u00e9 title"', flush=True)
    progress = {"status": "downloading", "downloaded_bytes": 50, "total_bytes": 200, "speed": 10}
    print("[ytc-progress]" + json.dumps(progress), flush=True)
    if url.endswith("/slow"):
        time.sleep(60)
    if url.endswith("/fail"):
        print("ERROR: Video unavailable; please report this issue on GitHub", flush=True)
        sys.exit(1)
    if url.endswith("/blocked"):
        print("ERROR: [youtube] x: Sign in to confirm you\u2019re not a bot. Use --cookies", flush=True)
        sys.exit(1)
    print("[ytc-processing]", flush=True)
    print("[ytc-file]" + json.dumps("/videos/a.mp4"), flush=True)

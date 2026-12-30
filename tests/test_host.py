import json
import os
import re
import struct
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / "host"), str(ROOT)]

import install  # noqa: E402
import ytdlp_companion_host as host  # noqa: E402


def request(**changes):
    return host.parse_request(
        {"url": "https://example.com/v", "mode": "video", "outputDir": tempfile.gettempdir()} | changes
    )


class ParseRequest(unittest.TestCase):
    def test_accepts_a_normal_request(self):
        self.assertEqual(request().url, "https://example.com/v")
        self.assertFalse(request().playlist)

    def test_old_background_code_is_told_to_reload(self):
        with self.assertRaisesRegex(host.RequestError, "reload"):
            host.parse_request({"url": "https://example.com/v", "preset": "best"})

    def test_rejects_bad_input(self):
        bad = [
            {"url": "file:///etc/passwd"},
            {"url": "--exec=calc"},
            {"url": "https://"},
            {"url": "https://example.com/\n--exec"},
            {"url": "ytsearch:cats"},
            {"url": None},
            {"mode": "--exec"},
            {"quality": ["best"]},
            {"quality": 1080},
            {"subtitleLang": "all"},
            {"rateLimit": "1M --exec"},
            {"clipStart": "0"},
            {"clipStart": -1},
            {"clipStart": True},
            {"clipStart": 60, "clipEnd": 60},
            {"cookiesFrom": "firefox:/some/path"},
            {"outputDir": "relative/folder"},
            {"outputDir": str(Path(tempfile.gettempdir()) / "does-not-exist-ytc")},
        ]
        for changes in bad:
            with self.subTest(changes), self.assertRaises(host.RequestError):
                request(**changes)


class BuildArgs(unittest.TestCase):
    def test_url_comes_last_after_separator(self):
        args = host.build_args(request(), extra=["--no-mtime"])
        self.assertEqual(args[-3:], ["--no-mtime", "--", "https://example.com/v"])

    def test_one_video_unless_playlist_is_on(self):
        self.assertIn("--playlist-items", host.build_args(request()))
        args = host.build_args(request(playlist=True))
        self.assertIn("--yes-playlist", args)
        self.assertIn("--sleep-interval", args)
        self.assertNotIn("--playlist-items", args)

    def args(self, **changes):
        return " ".join(host.build_args(request(**changes)))

    def test_video_choices(self):
        args = self.args(quality="1080", container="mp4")
        self.assertIn("-S res:1080,ext:mp4:m4a", args)
        self.assertIn("--remux-video mp4", args)
        self.assertNotIn("-S", self.args())

    def test_muted_video_never_keeps_sound(self):
        args = self.args(mode="muted")
        self.assertIn("-f bv/bv*/b", args)
        self.assertIn("Metadata+ffmpeg_o:-an", args)

    def test_audio_choices(self):
        self.assertIn("--audio-format mp3 --audio-quality 192K", self.args(mode="audio", audioBitrate="192"))
        self.assertIn("-S abr:128", self.args(mode="audio", audioFormat="opus", audioBitrate="128"))
        self.assertNotIn("abr", self.args(mode="audio", audioFormat="flac", audioBitrate="128"))
        # Leftover video choices must not leak into an audio download.
        self.assertNotIn("subs", self.args(mode="audio", subtitles="embed"))

    def test_extras(self):
        self.assertIn("--embed-subs", self.args(subtitles="embed"))
        self.assertIn("--convert-subs srt", self.args(subtitles="file"))
        self.assertIn("--embed-thumbnail", self.args(embed=True))
        self.assertNotIn("--embed-thumbnail", self.args(embed=True, mode="audio", audioFormat="wav"))
        self.assertIn("--limit-rate 2M", self.args(rateLimit="2M"))
        self.assertIn("--sponsorblock-remove", self.args(sponsorblock=True))

    def test_clip(self):
        self.assertIn("--download-sections *90-120", self.args(clipStart=90, clipEnd=120))
        self.assertIn("--download-sections *90-inf", self.args(clipStart=90))
        self.assertIn("--download-sections *0-5", self.args(clipEnd=5))
        self.assertNotIn("--sponsorblock-remove", self.args(clipEnd=5, sponsorblock=True))

    def test_versions_of_one_video_get_different_names(self):
        versions = [
            {},
            {"mode": "muted"},
            {"clipStart": 1},
            {"clipStart": 1, "clipEnd": 2},
            {"sponsorblock": True},
            {"mode": "audio"},
            {"mode": "audio", "audioBitrate": "128"},
        ]
        names = {host.output_template(request(**version)) for version in versions}
        self.assertEqual(len(names), len(versions))

    def test_node_only_for_versions_that_know_the_option(self):
        old = host.build_args(request(), version="2025.10.22", node="/bin/node")
        new = host.build_args(request(), version="2025.11.12", node="/bin/node")
        self.assertNotIn("--js-runtimes", old)
        self.assertIn("node:/bin/node", new)


class Helpers(unittest.TestCase):
    def test_percent(self):
        self.assertEqual(host.percent_of({"downloaded_bytes": 1, "total_bytes": 4}), 25.0)
        self.assertEqual(host.percent_of({"downloaded_bytes": 9, "total_bytes_estimate": 4}), 100.0)
        self.assertIsNone(host.percent_of({"downloaded_bytes": 9, "total_bytes": None}))

    def test_clean_error(self):
        lines = ["noise", "ERROR: Gone; please report this issue on x", "more"]
        self.assertEqual(host.clean_error(lines), "Gone")
        self.assertTrue(host.clean_error([]))
        bot = "ERROR: [youtube] x: Sign in to confirm you\u2019re not a bot. Use --cookies-from-browser"
        self.assertIn("YouTube is refusing", host.explain_error(host.clean_error([bot]))[1])
        self.assertIn("This site", host.explain_error("[generic] x: HTTP Error 429: Too Many Requests")[1])
        for text in (
            "Could not copy Chrome cookie database. See https://example.com",
            "could not find brave cookies database in \"C:/x\"",
            "Failed to decrypt with DPAPI",
        ):
            self.assertEqual(host.explain_error(text)[0], "cookies", text)
        self.assertIsNone(host.explain_error("[youtube] x: Video unavailable"))


class FindTool(unittest.TestCase):
    @unittest.skipUnless(os.name == "nt", "Windows only")
    def test_uses_the_current_path_not_the_browsers_old_one(self):
        with tempfile.TemporaryDirectory() as folder:
            tool = Path(folder) / "ytc-new-tool.exe"
            tool.touch()
            with mock.patch.object(host, "windows_path_dirs", return_value=[folder]):
                self.assertEqual(Path(host.find_tool("ytc-new-tool")), tool)
        self.assertTrue(host.windows_path_dirs())


class Consistency(unittest.TestCase):
    """Things that live in two places must agree."""

    def read(self, name):
        return (ROOT / name).read_text(encoding="utf-8")

    def test_versions(self):
        self.assertEqual(json.loads(self.read("package.json"))["version"], host.VERSION)
        self.assertEqual(json.loads(self.read("extension/manifest.json"))["version"], host.VERSION)

    def test_choices(self):
        url = (ROOT / "extension/lib/formats.js").as_uri()
        code = f"import {{ CHOICES }} from {json.dumps(url)}; console.log(JSON.stringify(CHOICES))"
        result = subprocess.run(
            ["node", "--input-type=module", "-e", code], capture_output=True, check=True, encoding="utf-8"
        )
        choices = {name: [item["id"] for item in items] for name, items in json.loads(result.stdout).items()}
        self.assertEqual(choices, host.CHOICES)

    def test_protocol_and_host_name(self):
        native = self.read("extension/lib/native.js")
        self.assertIn(f"PROTOCOL = {host.PROTOCOL};", native)
        self.assertIn(f'HOST_NAME = "{install.HOST_NAME}"', native)


class HostProcess(unittest.TestCase):
    """Runs the real host as the browser does, with a fake yt-dlp."""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        config = Path(self.dir.name) / "config.json"
        config.write_text(json.dumps({"ytDlpPath": str(ROOT / "tests/fake_ytdlp.py")}), "utf-8")
        self.process = subprocess.Popen(
            [sys.executable, "-u", str(ROOT / "host/ytdlp_companion_host.py")],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            env=dict(os.environ, YTDLP_COMPANION_CONFIG=str(config)),
        )
        self.addCleanup(self.stop)

    def stop(self):
        self.process.stdin.close()
        self.process.wait(20)
        self.process.stdout.close()

    def send(self, **message):
        body = json.dumps(message).encode()
        self.process.stdin.write(struct.pack("=I", len(body)) + body)
        self.process.stdin.flush()

    def read_until(self, *statuses):
        messages = []
        while not messages or messages[-1].get("status") not in statuses:
            message = host.read_message(self.process.stdout)
            self.assertIsNotNone(message, "the host stopped")
            messages.append(message)
        return messages

    def download(self, path, job_id="1"):
        self.send(
            type="download",
            id=job_id,
            url=f"https://example.com/{path}",
            mode="video",
            outputDir=self.dir.name,
        )

    def test_hello(self):
        self.send(type="hello", requestId=7)
        reply = host.read_message(self.process.stdout)
        self.assertEqual(reply["requestId"], 7)
        self.assertEqual(reply["result"]["ytDlpVersion"], "2025.12.08")

    def test_unknown_message(self):
        self.send(type="shutdown", requestId=1)
        self.assertIn("Unknown", host.read_message(self.process.stdout)["error"])

    def test_successful_download(self):
        self.download("ok")
        messages = self.read_until("done", "error")
        self.assertEqual(messages[0]["status"], "queued")
        self.assertIn("A é title", [m.get("title") for m in messages])
        self.assertIn(25.0, [m.get("percent") for m in messages])
        self.assertEqual(messages[-1]["file"], "/videos/a.mp4")

    def test_failed_download(self):
        self.download("fail")
        self.assertEqual(self.read_until("done", "error")[-1]["error"], "Video unavailable")

    def test_blocked_download(self):
        self.download("blocked")
        last = self.read_until("done", "error")[-1]
        self.assertEqual(last["code"], "blocked")

    def test_cancel(self):
        self.download("slow")
        while self.read_until("running")[-1].get("percent") is None:
            pass
        started = time.monotonic()
        self.send(type="cancel", id="1")
        self.read_until("canceled")
        self.assertLess(time.monotonic() - started, 15)

    def test_exits_when_the_browser_goes_away(self):
        self.download("slow")
        self.read_until("running")
        self.process.stdin.close()
        self.assertEqual(self.process.wait(20), 0)


class Install(unittest.TestCase):
    def winget_calls(self, *missing_each_time):
        """The packages get_tools installs, given what is missing at each look."""
        with (
            mock.patch.object(install, "missing_tools", side_effect=missing_each_time),
            mock.patch.object(install.shutil, "which", return_value="winget"),
            mock.patch.object(install.subprocess, "run") as run,
            mock.patch("builtins.print"),
        ):
            install.get_tools()
        return [call.args[0][call.args[0].index("--id") + 1] for call in run.call_args_list]

    def test_installs_only_missing_tools(self):
        everything = ["yt-dlp", "ffmpeg", "Deno"]
        self.assertEqual(self.winget_calls([], [], []), [])
        self.assertEqual(self.winget_calls(everything, [], []), ["yt-dlp.yt-dlp"])
        self.assertEqual(self.winget_calls(["ffmpeg"], ["ffmpeg"], []), ["yt-dlp.FFmpeg"])
        self.assertEqual(
            self.winget_calls(everything, everything, everything),
            ["yt-dlp.yt-dlp", "yt-dlp.FFmpeg", "DenoLand.Deno"],
        )

    def test_setup_file_knows_the_exit_code(self):
        script = (ROOT / "windows/setup.iss").read_text(encoding="utf-8")
        self.assertIn(f"ToolsMissing = {install.TOOLS_MISSING};", script)

    def test_extension_id_shape(self):
        self.assertRegex(install.extension_id(ROOT / "extension/manifest.json"), r"^[a-p]{32}$")

    def test_launcher_starts_the_host(self):
        with tempfile.TemporaryDirectory(prefix="ytc é ") as folder:
            target = Path(folder) / install.HOST_SCRIPT
            target.write_bytes((ROOT / "host" / install.HOST_SCRIPT).read_bytes())
            launcher = install.write_launcher(Path(folder))
            body = json.dumps({"type": "nope", "requestId": 3}).encode()
            result = subprocess.run(
                [str(launcher), "chrome-extension://abc/"],
                input=struct.pack("=I", len(body)) + body,
                capture_output=True,
                timeout=30,
            )
            (length,) = struct.unpack("=I", result.stdout[:4])
            self.assertEqual(json.loads(result.stdout[4 : 4 + length])["requestId"], 3)


if __name__ == "__main__":
    unittest.main()

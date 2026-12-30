"""Native messaging host for yt-dlp Companion.

The browser starts this process and exchanges length-prefixed JSON with it over
stdin/stdout. The protocol is documented in docs/ARCHITECTURE.md.

Security boundary: the extension may only choose from the fixed options checked
in `parse_request`. It can never supply raw yt-dlp arguments, because some of
them (such as --exec) run arbitrary commands. Free-form arguments come only from
config.json, which the user edits by hand.

Standard library only, Python 3.10+.
"""

from __future__ import annotations

import importlib.util
import json
import logging
import logging.handlers
import os
import re
import shutil
import signal
import struct
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

VERSION = "1.1.2"
PROTOCOL = 2

MAX_MESSAGE_BYTES = 1024 * 1024
MAX_PARALLEL_JOBS = 2
PROGRESS_INTERVAL = 0.25  # seconds between progress messages for one job
IS_WINDOWS = os.name == "nt"

# Every option with a fixed list of values; the first one is the default.
# Must match CHOICES in extension/lib/formats.js (a test enforces this).
CHOICES: dict[str, list[str]] = {
    "mode": ["video", "muted", "audio"],
    "quality": ["best", "2160", "1440", "1080", "720", "480", "360"],
    "container": ["auto", "mp4", "mkv"],
    "audioFormat": ["mp3", "m4a", "opus", "flac", "wav", "original"],
    "audioBitrate": ["best", "320", "256", "192", "128", "64"],
    "subtitles": ["off", "embed", "file"],
    "subtitleLang": [
        *["en", "ar", "bn", "zh-Hans", "zh-Hant", "fr", "de", "hi", "id", "it"],
        *["ja", "ko", "mr", "pt", "ru", "es", "ta", "te", "tr", "ur"],
    ],
    "rateLimit": ["", "1M", "2M", "5M", "10M"],
    "cookiesFrom": ["", "firefox", "chrome", "edge", "brave"],
}

# Markers that let us pick our own lines out of yt-dlp's output.
MARK_PROGRESS = "[ytc-progress]"
MARK_PROCESSING = "[ytc-processing]"
MARK_TITLE = "[ytc-title]"
MARK_FILE = "[ytc-file]"

log = logging.getLogger("ytdlp-companion")


class RequestError(Exception):
    """A request was refused. The message is shown to the user."""


# --- Requests -----------------------------------------------------------------


@dataclass(frozen=True)
class Request:
    url: str
    output_dir: Path
    choices: dict[str, str]  # one value for every key of CHOICES
    playlist: bool = False
    embed: bool = False
    sponsorblock: bool = False
    clip: tuple[int, int | None] | None = None  # start and end in seconds


def default_output_dir() -> Path:
    downloads = Path.home() / "Downloads"
    return downloads if downloads.is_dir() else Path.home()


def parse_clip(start, end) -> tuple[int, int | None] | None:
    if start is None and end is None:
        return None
    start = 0 if start is None else start
    # `type` rather than isinstance, because True is an int too.
    if type(start) is not int or start < 0 or (end is not None and type(end) is not int):
        raise RequestError("The start or end time is not valid.")
    if end is not None and end <= start:
        raise RequestError("The end time must be after the start time.")
    return start, end


def parse_request(message: dict) -> Request:
    url = message.get("url")
    if not isinstance(url, str) or len(url) > 8192 or re.search(r"[\x00-\x20]", url):
        raise RequestError("That is not a valid web address.")
    try:
        parts = urlsplit(url)
        valid = parts.scheme in ("http", "https") and bool(parts.hostname)
    except ValueError:
        valid = False
    if not valid:
        raise RequestError("Only http and https addresses can be downloaded.")

    if "mode" not in message:
        # Sent by background code from before 1.1.0. Guessing would save a video when
        # the user asked for audio.
        raise RequestError(
            "The extension was updated but not reloaded. Press the reload arrow on its card "
            "in chrome://extensions, then try again."
        )
    choices = {}
    for name, allowed in CHOICES.items():
        value = message.get(name, allowed[0])
        if not isinstance(value, str) or value not in allowed:
            raise RequestError(f"Unknown value for {name}: {value!r}")
        choices[name] = value

    raw_dir = message.get("outputDir") or ""
    if not isinstance(raw_dir, str):
        raise RequestError("The download folder is not valid.")
    output_dir = Path(raw_dir).expanduser() if raw_dir else default_output_dir()
    if not output_dir.is_absolute() or not output_dir.is_dir():
        raise RequestError(f"Download folder not found: {output_dir}")

    return Request(
        url,
        output_dir,
        choices,
        playlist=message.get("playlist") is True,
        embed=message.get("embed") is True,
        sponsorblock=message.get("sponsorblock") is True,
        clip=parse_clip(message.get("clipStart"), message.get("clipEnd")),
    )


# --- Finding yt-dlp and its helpers -------------------------------------------


def load_config() -> dict:
    default = Path(__file__).resolve().parent.parent / "config.json"
    path = Path(os.environ.get("YTDLP_COMPANION_CONFIG") or default)
    try:
        config = json.loads(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as error:
        raise RequestError(f"Cannot read {path}: {error}") from error
    if not isinstance(config, dict):
        raise RequestError(f"{path} must contain a JSON object.")
    args = config.get("extraArgs", [])
    if not isinstance(args, list) or not all(isinstance(arg, str) for arg in args):
        raise RequestError(f"extraArgs in {path} must be a list of strings.")
    return config


def windows_path_dirs() -> list[str]:
    """The PATH as it is now. A running browser still has the one it started with,
    so without this a freshly installed yt-dlp is not found until it restarts."""
    import winreg

    dirs: list[str] = []
    for root, key in (
        (winreg.HKEY_CURRENT_USER, "Environment"),
        (winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
    ):
        try:
            with winreg.OpenKey(root, key) as handle:
                value = str(winreg.QueryValueEx(handle, "Path")[0])
        except OSError:
            continue
        dirs += [os.path.expandvars(part.strip()) for part in value.split(";") if part.strip()]
    return dirs


def extra_search_dirs() -> list[str]:
    """Places browsers often do not have on PATH."""
    home = Path.home()
    if IS_WINDOWS:
        local = Path(os.environ.get("LOCALAPPDATA", home / "AppData/Local"))
        program_data = Path(os.environ.get("ProgramData", "C:/ProgramData"))
        dirs = [
            *windows_path_dirs(),
            local / "Microsoft/WinGet/Links",
            home / "scoop/shims",
            program_data / "chocolatey/bin",
        ]
    else:
        dirs = [
            home / ".local/bin",
            home / ".deno/bin",
            Path("/opt/homebrew/bin"),
            Path("/usr/local/bin"),
        ]
    return [str(path) for path in dirs]


def find_tool(name: str) -> str | None:
    search = os.pathsep.join([os.environ.get("PATH", ""), *extra_search_dirs()])
    return shutil.which(name, path=search)


def find_ytdlp(config: dict) -> list[str] | None:
    configured = config.get("ytDlpPath")
    if configured:
        path = Path(configured).expanduser()
        if not path.is_file():
            raise RequestError(f"ytDlpPath in config.json does not exist: {path}")
        return [sys.executable, str(path)] if path.suffix == ".py" else [str(path)]
    found = find_tool("yt-dlp")
    if found:
        return [found]
    if importlib.util.find_spec("yt_dlp"):
        return [sys.executable, "-m", "yt_dlp"]
    return None


def child_env() -> dict[str, str]:
    env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUTF8="1")
    env["PATH"] = os.pathsep.join([env.get("PATH", ""), *extra_search_dirs()])
    return env


def popen_options() -> dict:
    # stdin must not be inherited: it is the browser's message pipe.
    options: dict = {
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.PIPE,
        "stderr": subprocess.STDOUT,
        "text": True,
        "encoding": "utf-8",
        "errors": "replace",
        "env": child_env(),
    }
    if IS_WINDOWS:
        options["creationflags"] = subprocess.CREATE_NO_WINDOW
    else:
        options["start_new_session"] = True  # lets us stop ffmpeg children too
    return options


def ytdlp_version(command: list[str]) -> str:
    try:
        result = subprocess.run([*command, "--version"], timeout=60, **popen_options())
    except (OSError, subprocess.TimeoutExpired) as error:
        raise RequestError(f"yt-dlp could not be started: {error}") from error
    lines = result.stdout.strip().splitlines()
    if result.returncode or not lines:
        raise RequestError(f"yt-dlp could not be started: {result.stdout.strip()[-300:]}")
    return lines[-1]


def version_tuple(version: str) -> tuple[int, ...]:
    return tuple(int(part) for part in re.findall(r"\d+", version)[:3])


# --- Running yt-dlp -----------------------------------------------------------


def video_args(request: Request) -> list[str]:
    quality, container = request.choices["quality"], request.choices["container"]
    muted = request.choices["mode"] == "muted"
    args = ["-f", "bv/bv*/b" if muted else "bv*+ba/b"]

    sort = [] if quality == "best" else [f"res:{quality}"]
    if container == "mp4":
        sort += ["res", "ext:mp4:m4a"] if not sort else ["ext:mp4:m4a"]
    if sort:
        args += ["-S", ",".join(sort)]
    if container != "auto":
        args += ["--merge-output-format", container, "--remux-video", container]
    elif request.embed:
        args += ["--remux-video", "webm>mkv"]  # WebM cannot hold a cover image

    if muted:
        # Some sites only offer video with sound. The metadata step rewrites the
        # file anyway, so have ffmpeg drop the sound (-an) there.
        args += ["--embed-metadata", "--ppa", "Metadata+ffmpeg_o:-an"]

    if request.choices["subtitles"] != "off":
        lang = request.choices["subtitleLang"]
        # Also regional variants (en-GB) and the original automatic captions, but
        # not the many automatic translations.
        args += ["--write-subs", "--write-auto-subs"]
        args += ["--sub-langs", f"{lang}(-[A-Z][A-Z]|-orig)?"]
        if request.choices["subtitles"] == "embed":
            args += ["--embed-subs", "--compat-options", "no-keep-subs"]
        else:
            args += ["--convert-subs", "srt"]
    return args


def audio_args(request: Request) -> list[str]:
    audio_format, bitrate = request.choices["audioFormat"], request.choices["audioBitrate"]
    source = {"m4a": "ba[ext=m4a]/ba/b", "opus": "ba[acodec=opus]/ba/b"}.get(audio_format, "ba/b")
    args = ["-f", source, "-x"]
    args += ["--audio-format", "best" if audio_format == "original" else audio_format]
    if audio_format == "mp3":
        args += ["--audio-quality", "0" if bitrate == "best" else f"{bitrate}K"]
    elif bitrate != "best" and audio_format not in ("flac", "wav"):
        # yt-dlp copies these without converting where it can, which is better and
        # faster. So pick a source up to this bitrate, and use it if converting.
        args += ["-S", f"abr:{bitrate}", "--audio-quality", f"{bitrate}K"]
    return args


def output_template(request: Request) -> str:
    """Different versions of one video need different names: yt-dlp skips a
    download when the file is already there."""
    choices = request.choices
    if choices["mode"] == "audio":
        lossless = choices["audioFormat"] in ("flac", "wav")
        bitrate = choices["audioBitrate"]
        suffix = "" if lossless or bitrate == "best" else f" {bitrate}k"
    else:
        suffix = "%(resolution& {}|)s" + (" no sound" if choices["mode"] == "muted" else "")
    if request.clip:
        start, end = request.clip
        suffix += f" {start}s-{end}s" if end is not None else f" from {start}s"
    elif request.sponsorblock:
        suffix += " no sponsors"
    return f"%(playlist_index&{{}} - |)s%(title).150B [%(id)s]{suffix}.%(ext)s"


def build_args(
    request: Request,
    *,
    version: str = "",
    node: str | None = None,
    ffmpeg: str | None = None,
    extra: list[str] | None = None,
) -> list[str]:
    args = [
        "--ignore-config",
        "--encoding",  # yt-dlp.exe ignores the PYTHONUTF8 we set
        "utf-8",
        "--newline",
        "--progress",
        "--no-colors",
        "--progress-template",
        f"download:{MARK_PROGRESS}%(progress.{{status,downloaded_bytes,total_bytes,"
        "total_bytes_estimate,speed,eta})j",
        "--progress-template",
        f"postprocess:{MARK_PROCESSING}",
        "--print",
        f"before_dl:{MARK_TITLE}%(title)j",
        "--print",
        f"after_move:{MARK_FILE}%(filepath)j",
        "-P",
        str(request.output_dir),
        "-o",
        output_template(request),
    ]
    audio = request.choices["mode"] == "audio"
    args += audio_args(request) if audio else video_args(request)
    # Without the playlist option one click must never fetch a whole channel.
    if request.playlist:
        # Pauses, because sites block connections that ask for too much at once.
        args += ["--yes-playlist", "--sleep-requests", "0.75"]
        args += ["--sleep-interval", "5", "--max-sleep-interval", "15", "--sleep-subtitles", "5"]
    else:
        args += ["--no-playlist", "--playlist-items", "1"]
    if request.embed:
        args += ["--embed-metadata", "--embed-chapters"]
        if not (audio and request.choices["audioFormat"] == "wav"):  # WAV has no covers
            args += ["--embed-thumbnail"]
    if request.clip:
        start, end = request.clip
        args += ["--download-sections", f"*{start}-{'inf' if end is None else end}"]
        # Re-encodes, which is slower, but otherwise clips start seconds too early.
        args += ["--force-keyframes-at-cuts"]
    elif request.sponsorblock:  # would shift the times of a clip
        args += ["--sponsorblock-remove", "sponsor,selfpromo,interaction"]
    if request.choices["rateLimit"]:
        args += ["--limit-rate", request.choices["rateLimit"]]
    if request.choices["cookiesFrom"]:
        args += ["--cookies-from-browser", request.choices["cookiesFrom"]]
    if ffmpeg:
        args += ["--ffmpeg-location", ffmpeg]
    # YouTube needs a JavaScript runtime. yt-dlp enables only Deno by itself.
    if node and version_tuple(version) >= (2025, 11, 12):
        args += ["--js-runtimes", f"node:{node}"]
    return [*args, *(extra or []), "--", request.url]


def percent_of(progress: dict) -> float | None:
    total = progress.get("total_bytes") or progress.get("total_bytes_estimate")
    done = progress.get("downloaded_bytes")
    if not total or done is None:
        return None
    return round(max(0.0, min(100.0, done / total * 100)), 1)


def clean_error(lines: list[str]) -> str:
    errors = [line for line in lines if line.startswith("ERROR:")]
    text = errors[-1].removeprefix("ERROR:").strip() if errors else "\n".join(lines[-3:])
    # Drop yt-dlp's "report this issue" boilerplate.
    return text.split("; please report this issue")[0][:600] or "yt-dlp stopped unexpectedly."


def explain_error(error: str) -> tuple[str, str] | None:
    """A code and advice for errors that users can do something about. The popup
    shows a notice with a button for each code."""
    lower = error.lower()
    if "not a bot" in lower or "http error 429" in lower:
        site = "YouTube" if error.startswith("[youtube") else "This site"
        return "blocked", (
            f"{site} is refusing your connection, usually after too many downloads. Turn off any "
            "VPN and wait a few hours. Trying sooner can make it last longer."
        )
    if "cookie database" in lower or "cookies database" in lower or "dpapi" in lower:
        return "cookies", (
            "The browser chosen in Settings does not let yt-dlp read its cookies. On Windows, "
            "usually only Firefox does. Most videos download fine without cookies."
        )
    return None


def kill_tree(process: subprocess.Popen) -> None:
    if process.poll() is not None:
        return
    try:
        if IS_WINDOWS:
            subprocess.run(
                ["taskkill", "/PID", str(process.pid), "/T", "/F"],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=subprocess.CREATE_NO_WINDOW,
                timeout=10,
            )
        else:
            os.killpg(process.pid, signal.SIGKILL)
    except (OSError, subprocess.TimeoutExpired):
        process.kill()


@dataclass
class Job:
    id: str
    request: Request
    process: subprocess.Popen | None = None
    canceled: bool = False
    lock: threading.Lock = field(default_factory=threading.Lock)

    def cancel(self) -> None:
        with self.lock:
            self.canceled = True
            process = self.process
        if process:
            kill_tree(process)


class Host:
    def __init__(self, send) -> None:
        self.send = send
        self.jobs: dict[str, Job] = {}
        self.jobs_lock = threading.Lock()
        self.downloads = ThreadPoolExecutor(MAX_PARALLEL_JOBS, "download")
        self.requests = ThreadPoolExecutor(2, "request")
        self.version_lock = threading.Lock()
        self.versions: dict[tuple[str, ...], str] = {}

    # Dispatch

    def handle(self, message: dict) -> None:
        kind = message.get("type")
        if kind == "download":
            self.start_download(message)
        elif kind == "cancel":
            self.cancel(message.get("id"))
        elif kind in ("hello", "reveal", "update"):
            self.requests.submit(self.respond, kind, message)
        else:
            self.reply(message, error=f"Unknown message type: {kind!r}")

    def reply(self, message: dict, result: dict | None = None, error: str | None = None) -> None:
        payload = {"type": "reply", "requestId": message.get("requestId")}
        self.send({**payload, "error": error} if error else {**payload, "result": result or {}})

    def respond(self, kind: str, message: dict) -> None:
        try:
            self.reply(message, result=getattr(self, kind)(message))
        except RequestError as error:
            self.reply(message, error=str(error))
        except Exception:
            log.exception("%s failed", kind)
            self.reply(message, error="The helper hit an unexpected error. See host.log.")

    # Requests that get exactly one reply

    def hello(self, _message: dict) -> dict:
        config = load_config()
        command = find_ytdlp(config)
        return {
            "protocol": PROTOCOL,
            "hostVersion": VERSION,
            "ytDlpVersion": self.version_of(command) if command else None,
            "ffmpeg": bool(find_tool("ffmpeg")),
            "jsRuntime": bool(find_tool("deno") or find_tool("node")),
            "defaultOutputDir": str(default_output_dir()),
        }

    def reveal(self, message: dict) -> dict:
        raw = message.get("path")
        path = Path(raw) if isinstance(raw, str) else Path()
        if not path.is_absolute() or not path.exists():
            raise RequestError("The file has been moved or deleted.")
        # Only ever show the file in its folder; never open it.
        if IS_WINDOWS:
            subprocess.Popen(f'explorer.exe /select,"{path}"')
        elif sys.platform == "darwin":
            subprocess.Popen(["open", "-R", str(path)], stdin=subprocess.DEVNULL)
        else:
            subprocess.Popen(
                ["xdg-open", str(path.parent)],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        return {}

    def update(self, _message: dict) -> dict:
        with self.jobs_lock:
            if self.jobs:
                raise RequestError("Wait for the running downloads to finish first.")
        command = find_ytdlp(load_config())
        if not command:
            raise RequestError("yt-dlp is not installed.")
        try:
            result = subprocess.run([*command, "-U"], timeout=280, **popen_options())
        except (OSError, subprocess.TimeoutExpired) as error:
            raise RequestError(f"The update did not finish: {error}") from error
        with self.version_lock:
            self.versions.clear()
        lines = [line.strip() for line in result.stdout.splitlines() if line.strip()]
        if result.returncode:
            raise RequestError(clean_error(lines))
        return {"message": lines[-1] if lines else "Done."}

    def version_of(self, command: list[str]) -> str:
        with self.version_lock:
            key = tuple(command)
            if key not in self.versions:
                self.versions[key] = ytdlp_version(command)
            return self.versions[key]

    # Downloads

    def job_update(self, job_id: str, status: str, **fields) -> None:
        self.send({"type": "job", "id": job_id, "status": status, **fields})

    def start_download(self, message: dict) -> None:
        job_id = message.get("id")
        if not isinstance(job_id, str) or not job_id:
            return self.reply(message, error="A download needs an id.")
        try:
            job = Job(job_id, parse_request(message))
        except RequestError as error:
            return self.job_update(job_id, "error", error=str(error))
        with self.jobs_lock:
            if job_id in self.jobs:
                return
            self.jobs[job_id] = job
        self.job_update(job_id, "queued")
        self.downloads.submit(self.run_job, job)

    def cancel(self, job_id) -> None:
        with self.jobs_lock:
            job = self.jobs.get(job_id)
        if job:
            # taskkill can take a moment; do not hold up incoming messages.
            threading.Thread(target=job.cancel, daemon=True).start()

    def run_job(self, job: Job) -> None:
        try:
            status, fields = self.download(job)
        except RequestError as error:
            status, fields = "error", {"error": str(error)}
        except Exception:
            log.exception("download failed")
            status, fields = "error", {"error": "The helper hit an unexpected error. See host.log."}
        with self.jobs_lock:
            self.jobs.pop(job.id, None)
        if job.canceled:
            status, fields = "canceled", {}
        self.job_update(job.id, status, **fields)

    def download(self, job: Job) -> tuple[str, dict]:
        if job.canceled:
            return "canceled", {}
        config = load_config()
        command = find_ytdlp(config)
        if not command:
            raise RequestError("yt-dlp is not installed.")
        args = build_args(
            job.request,
            version=self.version_of(command),
            node=find_tool("node"),
            ffmpeg=find_tool("ffmpeg"),
            extra=config.get("extraArgs"),
        )
        with job.lock:
            if job.canceled:
                return "canceled", {}
            job.process = subprocess.Popen([*command, *args], **popen_options())
        self.job_update(job.id, "running")

        files: list[str] = []
        other: list[str] = []
        last_sent = 0.0
        with job.process as process:
            for line in process.stdout:
                line = line.strip()
                if line.startswith(MARK_PROGRESS):
                    now = time.monotonic()
                    if now - last_sent < PROGRESS_INTERVAL:
                        continue
                    last_sent = now
                    progress = json.loads(line.removeprefix(MARK_PROGRESS))
                    self.job_update(
                        job.id,
                        "running",
                        percent=percent_of(progress),
                        speed=progress.get("speed"),
                        eta=progress.get("eta"),
                    )
                elif line.startswith(MARK_PROCESSING):
                    self.job_update(job.id, "processing")
                elif line.startswith(MARK_TITLE):
                    title = json.loads(line.removeprefix(MARK_TITLE))
                    self.job_update(job.id, "running", title=title)
                elif line.startswith(MARK_FILE):
                    files.append(json.loads(line.removeprefix(MARK_FILE)))
                elif line:
                    other = [*other[-49:], line]

        result = {"file": files[-1] if files else None, "fileCount": len(files)}
        if process.returncode == 0:
            return "done", result
        if job.canceled:
            return "canceled", {}
        log.error("yt-dlp exited with %s: %s", process.returncode, " | ".join(other[-5:]))
        error = clean_error(other)
        if explained := explain_error(error):
            result["code"], error = explained
        if files:
            error = f"{len(files)} saved, but not everything worked: {error}"
        return "error", {**result, "error": error}

    def shutdown(self) -> None:
        """The browser went away: stop every download."""
        with self.jobs_lock:
            jobs = list(self.jobs.values())
        for job in jobs:
            job.cancel()


# --- Message pipe -------------------------------------------------------------


def read_message(stream) -> dict | None:
    header = stream.read(4)
    if len(header) < 4:
        return None
    (length,) = struct.unpack("=I", header)
    if length > MAX_MESSAGE_BYTES:
        raise ValueError(f"message of {length} bytes is too large")
    body = stream.read(length)
    if len(body) < length:
        return None
    message = json.loads(body)
    if not isinstance(message, dict):
        raise ValueError("message is not an object")
    return message


def make_sender(stream):
    lock = threading.Lock()

    def send(message: dict) -> None:
        body = json.dumps(message).encode("utf-8")
        try:
            with lock:
                stream.write(struct.pack("=I", len(body)) + body)
                stream.flush()
        except (OSError, ValueError):
            pass  # The browser closed the pipe; the read loop ends the process.

    return send


def setup_logging() -> None:
    try:
        handler: logging.Handler = logging.handlers.RotatingFileHandler(
            Path(__file__).resolve().parent / "host.log",
            maxBytes=256 * 1024,
            backupCount=1,
            encoding="utf-8",
            delay=True,
        )
    except OSError:
        handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    log.addHandler(handler)


def main() -> None:
    setup_logging()
    stdin, stdout = sys.stdin.buffer, sys.stdout.buffer
    sys.stdout = sys.stderr  # A stray print must not corrupt the message pipe.
    host = Host(make_sender(stdout))
    try:
        while (message := read_message(stdin)) is not None:
            host.handle(message)
    except Exception:
        log.exception("message loop failed")
    finally:
        host.shutdown()
        os._exit(0)  # Do not wait for worker threads.


if __name__ == "__main__":
    main()

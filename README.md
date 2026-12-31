# yt-dlp Companion

A Chrome, Edge and Brave extension that sends the page you are on, or a link you
right-click, to [yt-dlp](https://github.com/yt-dlp/yt-dlp) on your own computer.
It shows progress and lets you cancel, retry and find the file.

**[Download the latest version](https://github.com/itsparadx/ytdlp-companion/releases/latest)**

![A long yt-dlp command turns around and becomes the popup, which then saves a video as an MP3](https://raw.githubusercontent.com/itsparadx/ytdlp-companion/main/docs/images/explainer.webp)

![The popup in light mode with three downloads, and in dark mode with subtitles, start and end time and other options](https://raw.githubusercontent.com/itsparadx/ytdlp-companion/main/docs/images/popup.png)

- **Video**, with or without sound, from 360p up to 4K and beyond, as MP4 or MKV
- **Audio** as MP3, M4A, Opus, FLAC, WAV or in its original format, with a choice of bitrate
- **Subtitles** in 20 languages, inside the video or as a separate file
- **Part of a video**, from one time to another
- Cover image, details and chapters; sponsor segments cut out; playlists; a speed limit

It is an independent project, not affiliated with yt-dlp. Download only what you
have the right to download.

## Install

### Windows

1. Download **`ytdlp-companion-setup-….exe`** from the
   [latest release](https://github.com/itsparadx/ytdlp-companion/releases/latest) and run it.
   It also gets yt-dlp, ffmpeg and Deno if you do not have them.
2. Follow the last page of the setup to add the extension to your browser.

Windows may say that it protected your PC, because the file is not signed. If you
downloaded it from the link above, choose **More info**, then **Run anyway**.

To update, run the newer setup file. To remove it, uninstall **yt-dlp Companion** in
Windows' settings and remove the extension in the browser.

### macOS and Linux

You need [Python](https://www.python.org/downloads/) 3.10 or newer, and yt-dlp with
ffmpeg and Deno: `brew install yt-dlp ffmpeg deno` on macOS, or see the
[yt-dlp wiki](https://github.com/yt-dlp/yt-dlp/wiki/Installation) for Linux.

1. Unzip `ytdlp-companion-….zip` from the
   [latest release](https://github.com/itsparadx/ytdlp-companion/releases/latest) and run
   `python3 install.py`.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and paste the folder the installer printed.

To update, do step 1 again and press the reload arrow on the extension's card. To
remove it, run `python3 install.py --uninstall` and remove the extension in the browser.
The zip works on Windows too, with `install.bat`.

## Good to know

- The popup remembers your last format, and the right-click menu uses it too.
- A bitrate converts MP3s to exactly that. For M4A, Opus and the original format it
  picks the best version the site offers up to that bitrate, without converting.
- A bitrate or quality above what the site offers does not improve anything.
- Clips are cut exactly, which means re-encoding them. Long or 4K clips take a while.

## When something fails

- **Downloads suddenly fail:** sites change often. Update yt-dlp, either with the
  button in Settings or the way you installed it.
- **"Downloads are blocked for now":** the popup explains what to do.
- **"Not connected":** run the setup file or `install.py` again.
- **Anything else:** look at `host/host.log` in the install folder.

## Advanced settings

Create `config.json` in the install folder (`%LOCALAPPDATA%\ytdlp-companion`,
`~/Library/Application Support/ytdlp-companion` or `~/.local/share/ytdlp-companion`):

```json
{
  "ytDlpPath": "C:\\Tools\\yt-dlp.exe",
  "extraArgs": ["--embed-metadata", "--limit-rate", "5M"]
}
```

Both are optional. yt-dlp's own config files are ignored so that they cannot
break progress reporting; put your options in `extraArgs`.

## Privacy

Nothing is collected. The extension sees a tab's address only when you click it or
its menu item, and talks only to the helper on your computer. If you turn on **Cut out
sponsor segments**, yt-dlp asks the [SponsorBlock](https://sponsor.ajax.pw) service
about the video.

## License

[MIT](LICENSE)

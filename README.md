# yt-dlp Companion

A Chrome, Edge and Brave extension that sends the page you are on, or a link you
right-click, to [yt-dlp](https://github.com/yt-dlp/yt-dlp) on your own computer.
It shows progress and lets you cancel, retry and find the file.

It is an independent project, not affiliated with yt-dlp. Download only what you
have the right to download.

## Install

You need [Python](https://www.python.org/downloads/) 3.10 or newer, and yt-dlp with
ffmpeg and Deno:

- Windows: `winget install yt-dlp.yt-dlp` (brings ffmpeg and Deno along)
- macOS: `brew install yt-dlp ffmpeg deno`
- Linux: see the [yt-dlp wiki](https://github.com/yt-dlp/yt-dlp/wiki/Installation)

Then:

1. Unzip the release and run `install.bat` (Windows) or `python3 install.py`.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and paste the folder the installer printed.

To update, run the new release's installer and press the reload arrow on the
extension's card. To remove it, run `python install.py --uninstall` and remove the
extension in the browser.

## When something fails

- **Downloads suddenly fail:** sites change often. Update yt-dlp, either with the
  button in Settings or the way you installed it.
- **"Not connected":** run the installer again, for example after moving or
  upgrading Python.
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
its menu item, and talks only to the helper on your computer.

## License

[MIT](LICENSE)

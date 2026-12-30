# Architecture

```
popup.js / options.js --runtime messages--> background.js --native messaging--> ytdlp_companion_host.py --> yt-dlp
        ^------------ session storage (job list) -----------'
```

- **`extension/`** loads into the browser as is; there is no build step and there
  are no dependencies. `background.js` owns the job list and the connection. Pages
  only send actions and render what is in session storage.
- **`host/ytdlp_companion_host.py`** runs yt-dlp. Standard library only.
- **`install.py`** copies both to a permanent folder and registers the helper.
- **`windows/setup.iss`** is the Windows setup file. It brings its own copy of Python and
  runs `install.py` with it, so keep install steps in `install.py`.

## Rules worth keeping

- **The extension never sends raw yt-dlp arguments.** Some of them run commands, so
  that would turn any extension bug into code execution. New options are validated
  in `parse_request` and translated in `build_args`.
- **The connection stays open while downloads run.** It keeps the service worker
  alive. When it closes, the helper stops all downloads and exits.
- **Do not change `key` in `manifest.json`.** It fixes the extension id, which the
  helper's allow list depends on.

## Protocol

Extension to helper:

| Message | Answer |
| --- | --- |
| `{type: "hello", requestId}` | one `reply` with versions and tools found |
| `{type: "reveal", requestId, path}` | one `reply` |
| `{type: "update", requestId}` | one `reply` with `message` |
| `{type: "download", id, url, outputDir, playlist, embed, sponsorblock, clipStart, clipEnd, ...one value per CHOICES key}` | `job` messages |
| `{type: "cancel", id}` | a final `job` message with status `canceled` |

Helper to extension:

- `{type: "reply", requestId, result}` or `{type: "reply", requestId, error}`
- `{type: "job", id, status, title?, percent?, speed?, eta?, file?, fileCount?, error?, code?}`
  with status `queued`, `running`, `processing`, `done`, `error` or `canceled`
- `code` marks errors the user can solve. The helper sets it in `explain_error`, and
  `PROBLEMS` in `popup.js` holds the title and button for each code.

After an update, Chrome shows the new popup but keeps running the old background code
until the extension is reloaded. The popup therefore compares the helper's version
with the running manifest and offers a reload button.

Users update the two halves separately. If a change would break an older other
half, raise `PROTOCOL` in both `native.js` and the helper; the popup then asks the
user to run the installer again.

## Common changes

- **Add a value** (a format, quality or language): add it to `CHOICES` in the helper
  and in `lib/formats.js`, then handle it in `video_args` or `audio_args`.
- **Add an option:** as above, plus a field in `popup.html` whose id is the option's
  name, and a default in `DEFAULT_FORMAT`. The popup saves and sends it by itself.
- If two versions of one video can differ by it, add it to `output_template`. yt-dlp
  skips a download when a file of that name is already there.
- **Test:** `npm test`. Before a release also run
  `npm run test:e2e -- --ytdlp path/to/yt-dlp`, which drives a real browser.
- **Test the setup file** (Windows): `winget install JRSoftware.InnoSetup`, then
  `npm run setup` and `python tests/check_setup.py`.
- **Update the setup's Python:** change the version and checksum in
  `scripts/build_setup.py`. Do this when Python has a security release.
- **Release:** `npm run set-version 1.2.3`, commit, tag `v1.2.3`, push the tag. The
  release workflow tests, packages and publishes the setup file and the zip.

## Browser stores

The Chrome Web Store does not allow extensions that help download YouTube videos,
so releases are meant for Load unpacked. For a private or enterprise listing,
remove `key` from the manifest and have users run
`install.py --extension-id <id from the store>`.

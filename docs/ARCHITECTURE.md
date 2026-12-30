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
| `{type: "download", id, url, preset, playlist, outputDir, cookiesFrom}` | `job` messages |
| `{type: "cancel", id}` | a final `job` message with status `canceled` |

Helper to extension:

- `{type: "reply", requestId, result}` or `{type: "reply", requestId, error}`
- `{type: "job", id, status, title?, percent?, speed?, eta?, file?, fileCount?, error?}`
  with status `queued`, `running`, `processing`, `done`, `error` or `canceled`

Users update the two halves separately. If a change would break an older other
half, raise `PROTOCOL` in both `native.js` and the helper; the popup then asks the
user to run the installer again.

## Common changes

- **Add a format:** add it to `PRESETS` in the helper and in `lib/presets.js`.
- **Test:** `npm test`. Before a release also run
  `npm run test:e2e -- --ytdlp path/to/yt-dlp`, which drives a real browser.
- **Release:** `npm run set-version 1.2.3`, commit, tag `v1.2.3`, push the tag. The
  release workflow tests, packages and publishes the zip.

## Browser stores

The Chrome Web Store does not allow extensions that help download YouTube videos,
so releases are meant for Load unpacked. For a private or enterprise listing,
remove `key` from the manifest and have users run
`install.py --extension-id <id from the store>`.

// Renders the explainer video with Chrome and ffmpeg; nothing to install.
//
//   node video/render.mjs                         dist/ytdlp-companion-explainer.mp4
//   node video/render.mjs --stills 2,9,16 --out folder   single frames, to check the look

import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { addSound } from "./sound.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FPS = 30;
const { values: options } = parseArgs({
  options: {
    out: { type: "string" },
    stills: { type: "string" },
    browser: { type: "string", default: "C:/Program Files/Google/Chrome/Application/chrome.exe" },
  },
});
const { version } = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));

// Stands in for the extension API, so that the real popup runs in an ordinary page.
const STUB = `<style>*, *::before, *::after { transition: none !important; animation: none !important; }</style><script>
  const listeners = [];
  const format = { mode: "video", audioFormat: "mp3", audioBitrate: "320" };
  window.setJobs = (jobs) => listeners.forEach((listen) => listen({ jobs: { newValue: jobs } }));
  window.chrome = {
    runtime: {
      getManifest: () => ({ version: "${version}" }),
      sendMessage: async () => ({ result: { hostVersion: "${version}", protocol: 2, ytDlpVersion: "2026.12.12", ffmpeg: true, jsRuntime: true } }),
    },
    storage: {
      local: { get: async (defaults) => ({ ...defaults, format }), set: async () => {} },
      session: { get: async (defaults) => defaults, onChanged: { addListener: (listen) => listeners.push(listen) } },
    },
    tabs: { query: async () => [{ url: "https://example.com/holiday-in-goa", title: "Holiday in Goa" }] },
  };
</script>`;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png" };
const server = http.createServer((req, res) => {
  const name = path.normalize(path.join(ROOT, new URL(req.url, "http://x").pathname));
  if (!name.startsWith(ROOT + path.sep) || !TYPES[path.extname(name)] || !existsSync(name)) return res.writeHead(404).end();
  let body = readFileSync(name);
  if (name.endsWith("popup.html")) body = body.toString().replace("<head>", `<head>${STUB}`);
  res.writeHead(200, { "Content-Type": TYPES[path.extname(name)] }).end(body);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

const profile = mkdtempSync(path.join(tmpdir(), "ytc-video-"));
const browser = spawn(options.browser, [
  "--headless=new", "--remote-debugging-pipe", `--user-data-dir=${profile}`, "--no-first-run",
  "--hide-scrollbars", "--force-color-profile=srgb", "about:blank",
], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
const waiting = new Map();
let buffer = "";
let lastId = 0;
browser.stdio[4].setEncoding("utf8").on("data", (chunk) => {
  buffer += chunk;
  if (!chunk.includes("\0")) return;
  const parts = buffer.split("\0");
  buffer = parts.pop();
  for (const message of parts.map((part) => JSON.parse(part))) {
    if (message.method === "Runtime.exceptionThrown") console.error(message.params.exceptionDetails.exception?.description);
    const waiter = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) waiter?.reject(new Error(message.error.message));
    else waiter?.resolve(message.result);
  }
});
const cdp = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    waiting.set(++lastId, { resolve, reject });
    browser.stdio[3].write(JSON.stringify({ id: lastId, method, params, sessionId }) + "\0");
  });

try {
  const { targetId } = await cdp("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp("Target.attachToTarget", { targetId, flatten: true });
  const page = (method, params) => cdp(method, params, sessionId);
  const evaluate = async (expression) => {
    const answer = await page("Runtime.evaluate", { expression, returnByValue: true });
    if (answer.exceptionDetails) throw new Error(answer.exceptionDetails.exception?.description);
    return answer.result.value;
  };
  await page("Runtime.enable");
  await page("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await page("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await page("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/video/index.html` });
  let ready;
  for (let i = 0; i < 200 && !ready; i++) {
    await sleep(100);
    ready = await evaluate("window.ready");
  }
  if (!ready) throw new Error("The scene did not load.");
  const draw = async (t, format) => {
    await evaluate(`seek(${t})`);
    const { data } = await page("Page.captureScreenshot", { ...format, optimizeForSpeed: true });
    return Buffer.from(data, "base64");
  };

  if (options.stills) {
    mkdirSync(options.out, { recursive: true });
    for (const t of options.stills.split(",")) {
      writeFileSync(path.join(options.out, `t${Number(t).toFixed(1).padStart(4, "0")}.jpg`), await draw(Number(t), { format: "jpeg", quality: 90 }));
    }
  } else {
    const out = path.resolve(options.out ?? path.join(ROOT, "dist/ytdlp-companion-explainer.mp4"));
    mkdirSync(path.dirname(out), { recursive: true });
    const ffmpeg = spawn("ffmpeg", [
      "-v", "error", "-y", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-",
      "-vf", "scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p",
      "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-color_primaries", "bt709", "-color_trc", "bt709",
      "-colorspace", "bt709", "-movflags", "+faststart", out,
    ], { stdio: ["pipe", "inherit", "inherit"] });
    const frames = Math.round(ready.duration * FPS);
    for (let i = 0; i < frames; i++) {
      if (!ffmpeg.stdin.write(await draw(i / FPS, { format: "jpeg", quality: 97 }))) await once(ffmpeg.stdin, "drain");
      if (i % 150 === 0) console.log(`${i}/${frames}`);
    }
    ffmpeg.stdin.end();
    const [code] = await once(ffmpeg, "close");
    if (code) throw new Error(`ffmpeg failed with ${code}`);
    addSound(out);
    console.log(out);
  }
} finally {
  await cdp("Browser.close").catch(() => {});
  server.close();
  await sleep(500);
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

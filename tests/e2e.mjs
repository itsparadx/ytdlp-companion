// End-to-end check: real browser, real helper, real yt-dlp, local video files.
//
//   node tests/e2e.mjs [--browser path] [--ytdlp path] [--python path] [--out folder]
//
// Needs ffmpeg, Python and yt-dlp. It registers the helper for the current user
// and removes it again, so run the installer afterwards if you use the extension.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { values: options } = parseArgs({
  options: {
    browser: { type: "string" },
    ytdlp: { type: "string" },
    python: { type: "string" },
    out: { type: "string" },
  },
});
const browserPath =
  options.browser ??
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].find(existsSync);

const work = mkdtempSync(path.join(tmpdir(), "ytc-e2e-"));
const shots = path.resolve(options.out ?? path.join(work, "shots"));
const videos = path.join(work, "videos");
const base = path.join(work, "app");

const python = options.python ?? (process.platform === "win32" ? "python" : "python3");
const installer = (...args) =>
  execFileSync(python, [path.join(ROOT, "install.py"), "--base-dir", base, ...args], { encoding: "utf8" });
installer("--uninstall"); // start without a registered helper; installed files are not touched

for (const dir of [shots, videos, base]) mkdirSync(dir, { recursive: true });

// --- Local site ---------------------------------------------------------------

const clip = path.join(work, "clip.mp4");
execFileSync("ffmpeg", [
  "-v", "error", "-f", "lavfi", "-i", "testsrc=s=320x180:d=4", "-f", "lavfi", "-i", "sine=d=4",
  "-b:v", "1M", "-minrate", "1M", "-maxrate", "1M", "-bufsize", "1M", "-pix_fmt", "yuv420p",
  "-shortest", "-movflags", "+faststart", clip,
]);
const bytes = readFileSync(clip);
const server = http.createServer(async (req, res) => {
  if (req.url === "/page") {
    res.writeHead(200, { "Content-Type": "text/html" });
    return res.end(`<title>Page</title><video src="/page-clip.mp4"><track kind="subtitles" srclang="en" src="/subs.vtt"></video>`);
  }
  if (req.url.startsWith("/subs.vtt")) {
    res.writeHead(200, { "Content-Type": "text/vtt" });
    return res.end("WEBVTT\n\n00:00.000 --> 00:02.000\nHello\n");
  }
  if (req.url.startsWith("/busy")) return res.writeHead(429).end();
  if (req.url.startsWith("/missing")) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": bytes.length });
  if (req.method === "HEAD") return res.end();
  const delay = req.url.startsWith("/slow") ? 400 : 40;
  for (let i = 0; i < bytes.length && !res.destroyed; i += 16384) {
    res.write(bytes.subarray(i, i + 16384));
    await sleep(delay);
  }
  res.end();
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const site = `http://127.0.0.1:${server.address().port}`;

// --- Browser over the DevTools pipe -------------------------------------------

const browser = spawn(
  browserPath,
  [
    "--headless=new", "--remote-debugging-pipe", "--enable-unsafe-extension-debugging",
    `--user-data-dir=${path.join(work, "profile")}`, "--no-first-run", "--no-default-browser-check",
    "about:blank",
  ],
  { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
);
const waiting = new Map();
const problems = [];
let buffer = "";
let lastId = 0;
browser.stdio[4].setEncoding("utf8").on("data", (chunk) => {
  const parts = (buffer + chunk).split("\0");
  buffer = parts.pop();
  for (const message of parts.map((part) => JSON.parse(part))) {
    if (message.method === "Runtime.exceptionThrown") {
      const details = message.params.exceptionDetails;
      problems.push(details.exception?.description ?? details.text);
    }
    const waiter = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) waiter?.reject(new Error(message.error.message));
    else waiter?.resolve(message.result);
  }
});
function cdp(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++lastId;
    waiting.set(id, { resolve, reject });
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
  });
}

async function attach(targetId) {
  const { sessionId } = await cdp("Target.attachToTarget", { targetId, flatten: true });
  await cdp("Runtime.enable", {}, sessionId);
  const evaluate = async (expression) => {
    const answer = await cdp(
      "Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId,
    );
    if (answer.exceptionDetails) throw new Error(answer.exceptionDetails.exception?.description);
    return answer.result.value;
  };
  const waitFor = async (expression, what, timeout = 40_000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await evaluate(expression)) return;
      await sleep(50);
    }
    throw new Error(`Timed out: ${what}. Page says: ${await evaluate("document.body?.innerText")}`);
  };
  const shoot = async (name, width, scheme = "light") => {
    const emulate = (method, params) => cdp(`Emulation.${method}`, params, sessionId);
    await emulate("setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
    await emulate("setScrollbarsHidden", { hidden: true });
    await emulate("setDeviceMetricsOverride", { width, height: 100, deviceScaleFactor: 2, mobile: false });
    const height = await evaluate("document.body.scrollHeight");
    await emulate("setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
    await sleep(300); // let color transitions finish
    const { data } = await cdp("Page.captureScreenshot", { format: "png" }, sessionId);
    writeFileSync(path.join(shots, `${name}.png`), Buffer.from(data, "base64"));
  };
  return { evaluate, waitFor, shoot };
}

async function open(url) {
  const { targetId } = await cdp("Target.createTarget", { url });
  const page = await attach(targetId);
  await page.waitFor(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`, `load ${url}`);
  return page;
}

const step = (name) => console.log(`ok  ${name}`);

try {
  // Without developer mode, Chrome disables unpacked extensions when they reload.
  const extensionsPage = await open("chrome://extensions/");
  await extensionsPage.evaluate("chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true })");

  // Loaded as an older version first, to test what happens after an update.
  const loaded = path.join(work, "extension");
  cpSync(path.join(ROOT, "extension"), loaded, { recursive: true });
  const manifest = readFileSync(path.join(loaded, "manifest.json"), "utf8");
  writeFileSync(path.join(loaded, "manifest.json"), manifest.replace(/"version": "[^"]+"/, '"version": "0.0.1"'));
  const { id } = await cdp("Extensions.loadUnpacked", { path: loaded });
  let popup = await open(`chrome-extension://${id}/popup.html`);
  await popup.waitFor("!document.getElementById('setup').hidden", "setup help");
  await popup.shoot("setup", 380);
  step("shows setup help while the helper is missing");

  if (options.ytdlp) {
    writeFileSync(path.join(base, "config.json"), JSON.stringify({ ytDlpPath: path.resolve(options.ytdlp) }));
  }
  assert.match(installer(), new RegExp(id));
  step("installer registers the id the browser gave the extension");

  await popup.evaluate(`chrome.storage.local.set({ outputDir: ${JSON.stringify(videos)} })`);
  await popup.evaluate("document.getElementById('recheck').click()");
  await popup.waitFor("!document.getElementById('reload').hidden && document.getElementById('download').disabled", "reload prompt");
  await popup.shoot("reload", 380);
  writeFileSync(path.join(loaded, "manifest.json"), manifest); // what the installer does
  await popup.evaluate("document.getElementById('reload').click()").catch(() => {}); // closes the page
  await sleep(2000);
  popup = await open(`chrome-extension://${id}/popup.html`);
  await popup.waitFor("document.getElementById('status').textContent.startsWith('yt-dlp 2')", "helper connection");
  step("asks for a reload after an update, and the button does it");
  step("connects to the helper");

  // Sets the given fields as a user would; everything else goes back to normal.
  const DEFAULTS = {
    mode: "video", quality: "best", container: "auto", audioFormat: "mp3", audioBitrate: "best",
    subtitles: "off", clipStart: "", clipEnd: "", embed: false, playlist: false,
  };
  const start = (name, fields = {}) =>
    popup.evaluate(`(() => {
      const form = document.getElementById("form");
      const fields = ${JSON.stringify({ ...DEFAULTS, ...fields, url: `${site}/${name}` })};
      for (const [name, value] of Object.entries(fields)) {
        const field = form.elements[name];
        if (typeof value === "boolean") field.checked = value;
        else field.value = value;
      }
      form.dispatchEvent(new Event("input", { bubbles: true }));
      form.dispatchEvent(new Event("change", { bubbles: true }));
      document.getElementById("download").click();
    })()`);
  const row = (name) =>
    `[...document.querySelectorAll('#jobs li')].find((li) => li.innerText.includes(${JSON.stringify(name)}))`;
  const state = (name, text, timeout) =>
    popup.waitFor(`${row(name)}?.querySelector('.state').textContent.includes(${JSON.stringify(text)})`, `${name}: ${text}`, timeout);

  await start("first.mp4");
  await state("first", "Saved");
  await start("song.mp4", { mode: "audio", audioBitrate: "128" });
  await start("missing.mp4");
  await state("song", "Saved");
  await state("missing", "404");
  const files = readdirSync(videos);
  assert.ok(files.some((f) => f.startsWith("first") && f.endsWith(".mp4")), files.join());
  assert.ok(files.some((f) => f.startsWith("song") && f.endsWith(".mp3")), files.join());
  step("downloads video, converts to MP3, reports a failure");

  await start("silent.mp4", { mode: "muted" });
  await start("part.mp4", { clipStart: "0:01", clipEnd: "0:03", container: "mkv" });
  await start("page", { subtitles: "embed", embed: true, container: "mp4" });
  await start("lossless.mp4", { mode: "audio", audioFormat: "flac", embed: true });
  await start("small.mp4", { quality: "720", container: "mp4" });
  for (const name of ["silent", "part", "Page", "lossless", "small"]) await state(name, "Saved");
  const probe = (prefix) => {
    const found = readdirSync(videos).filter((f) => f.startsWith(prefix));
    assert.equal(found.length, 1, `${prefix}: ${found}`);
    const output = execFileSync("ffprobe", [
      "-v", "error", "-show_entries", "stream=codec_type,codec_name:format=duration,bit_rate", "-of", "json",
      path.join(videos, found[0]),
    ]);
    const { streams, format } = JSON.parse(output);
    const types = streams.map((stream) => stream.codec_type).sort().join();
    return { name: found[0], types, codec: streams[0].codec_name, seconds: +format.duration, kbps: format.bit_rate / 1000 };
  };
  const results = Object.fromEntries(["song", "silent", "part", "Page", "lossless", "small"].map((n) => [n, probe(n)]));
  console.table(results);
  assert.ok(Math.abs(results.song.kbps - 128) < 12, "MP3 bitrate");
  assert.equal(results.silent.types, "video");
  assert.match(results.silent.name, /no sound\.mp4$/);
  assert.ok(Math.abs(results.part.seconds - 2) < 0.2 && results.part.name.endsWith(".mkv"), "clip");
  assert.equal(results.Page.types, "audio,subtitle,video");
  assert.equal(results.lossless.codec, "flac");
  assert.equal(results.small.types, "audio,video");
  step("no sound, clip, subtitles, details, bitrate and FLAC give the right files");

  await start("busy.mp4");
  await state("busy", "Blocked for now");
  await popup.waitFor("!document.getElementById('problem').hidden", "blocked notice");
  await popup.shoot("blocked", 380);
  await popup.shoot("blocked-dark", 380, "dark");
  step("explains when a site blocks downloads");

  // Shown from a made-up job, so that the test never reads a real browser's cookies.
  await popup.evaluate(`(async () => {
    const { jobs } = await chrome.storage.session.get("jobs");
    await chrome.storage.local.set({ cookiesFrom: "chrome" });
    await chrome.storage.session.set({ jobs: [{ ...jobs[0], code: "cookies", error: "Advice from the helper." }, ...jobs.slice(1)] });
  })()`);
  await popup.waitFor("document.getElementById('problem-title').textContent.includes('cookies')", "cookies notice");
  await popup.shoot("cookies", 380);
  await popup.evaluate("document.getElementById('problem-action').click()");
  await popup.waitFor("chrome.storage.local.get('cookiesFrom').then((s) => s.cookiesFrom === '')", "cookies turned off");
  await state("busy", "Blocked for now"); // it really tried again
  step("offers to go on without cookies");

  await start("wrong.mp4", { clipStart: "5", clipEnd: "2" });
  await popup.waitFor("document.getElementById('message').textContent.includes('after the start')", "clip check");
  step("rejects an impossible clip");

  await popup.evaluate(`document.querySelector("[value=video]").click(); document.getElementById("more").open = true;
    document.getElementById("clipEnd").value = ""; document.getElementById("clipStart").value = "";
    document.getElementById("message").hidden = true;
    document.getElementById("subtitles").value = "embed"; document.getElementById("embed").click()`);
  await popup.shoot("options-light", 380);
  await popup.shoot("options-dark", 380, "dark");
  await popup.evaluate('document.getElementById("more").open = false; document.querySelector("[value=audio]").click()');

  await start("slow.mp4");
  await state("slow", "%");
  await sleep(1500);
  await popup.shoot("popup-light", 380);
  await popup.shoot("popup-dark", 380, "dark");
  await popup.evaluate(`${row("slow")}.querySelector('.action').click()`);
  await state("slow", "Canceled", 15_000);
  step("shows progress and cancels");

  const { targetInfos } = await cdp("Target.getTargets");
  const worker = await attach(targetInfos.find((t) => t.type === "service_worker" && t.url.includes(id)).targetId);
  await worker.evaluate(
    `chrome.contextMenus.onClicked.dispatch({ linkUrl: "${site}/menu.mp4", pageUrl: "${site}/" }, { title: "Page" })`,
  );
  await state("menu", "Saved");
  step("downloads from the right-click menu handler");

  await popup.evaluate("document.getElementById('clear').click()");
  await popup.waitFor("document.getElementById('downloads').hidden", "cleared list");
  step("clears finished downloads");

  const settings = await open(`chrome-extension://${id}/options.html`);
  await settings.waitFor("document.getElementById('version').textContent.startsWith('Version')", "version");
  await settings.shoot("settings-light", 720);
  await settings.shoot("settings-dark", 720, "dark");
  step("settings page shows the yt-dlp version");

  assert.deepEqual(problems, []);
  step("no uncaught errors");
} catch (error) {
  console.error(error, problems);
  process.exitCode = 1;
} finally {
  await Promise.race([cdp("Browser.close").catch(() => {}), sleep(3000)]);
  browser.kill();
  server.close();
  server.closeAllConnections();
  await sleep(1500);
  console.log(installer("--uninstall").trim());
  if (process.exitCode) console.log(`Work folder kept: ${work}`);
  else rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}

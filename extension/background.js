import { describeFormat } from "./lib/formats.js";
import { addJob, applyUpdate, failActive, isActive, isDownloadable, removeFinished } from "./lib/jobs.js";
import { NativeClient } from "./lib/native.js";
import { loadSettings } from "./lib/settings.js";

const IDLE_CLOSE_MS = 30_000;
const MENU_ID = "download";

// --- Job list -----------------------------------------------------------------
// Lives in memory and is mirrored to session storage, where the popup reads it.

let jobs = [];
const ready = chrome.storage.session.get({ jobs: [] }).then((stored) => {
  // A fresh worker has no connection, so nothing can still be running.
  jobs = failActive(stored.jobs, "The download was interrupted.");
  publish();
});

function publish() {
  const active = jobs.filter(isActive).length;
  chrome.storage.session.set({ jobs });
  chrome.action.setBadgeText({ text: active ? String(active) : "" });
}

function setJobs(next) {
  jobs = next;
  publish();
  scheduleIdleClose();
}

// --- Helper connection --------------------------------------------------------

const host = new NativeClient({
  connect: (name) => chrome.runtime.connectNative(name),
  onJob: (message) => {
    const before = jobs.find((job) => job.id === message.id);
    setJobs(applyUpdate(jobs, message));
    const after = jobs.find((job) => job.id === message.id);
    if (before && isActive(before) && !isActive(after)) notifyFinished(after);
  },
  onDisconnect: (reason) => {
    const interrupted = jobs.filter(isActive);
    if (!interrupted.length) return;
    setJobs(failActive(jobs, `The connection to the helper was lost. ${reason}`));
    notifyFinished(jobs.find((job) => job.id === interrupted[0].id));
  },
});

let idleTimer;
function scheduleIdleClose() {
  clearTimeout(idleTimer);
  if (!host.connected) return;
  idleTimer = setTimeout(() => {
    if (jobs.some(isActive) || host.busy) scheduleIdleClose();
    else host.close();
  }, IDLE_CLOSE_MS);
}

async function request(message, timeoutMs) {
  try {
    return await host.request(message, timeoutMs);
  } finally {
    scheduleIdleClose();
  }
}

// --- Actions ------------------------------------------------------------------

async function startDownload({ url, title, format, playlist = false, clipStart = null, clipEnd = null }) {
  if (!isDownloadable(url)) throw new Error("Only web pages can be downloaded.");
  const settings = await loadSettings();
  const chosen = format ?? settings.format;
  const job = {
    id: crypto.randomUUID(),
    url,
    title: title || url,
    format: chosen,
    label: describeFormat(chosen),
    playlist,
    clipStart,
    clipEnd,
    status: "queued",
  };
  setJobs(addJob(jobs, job));
  host.post({
    type: "download",
    id: job.id,
    url,
    ...chosen,
    playlist,
    clipStart,
    clipEnd,
    outputDir: settings.outputDir,
    rateLimit: settings.rateLimit,
    cookiesFrom: settings.cookiesFrom,
  });
  scheduleIdleClose();
}

const findJob = (id) => jobs.find((job) => job.id === id);

// Messages from the popup and options page.
const actions = {
  start: (message) => startDownload(message),
  retry: ({ id }) => {
    const job = findJob(id);
    if (!job || isActive(job)) return;
    jobs = jobs.filter((other) => other.id !== id);
    return startDownload(job);
  },
  cancel: ({ id }) => {
    const job = findJob(id);
    if (job && isActive(job)) host.post({ type: "cancel", id });
  },
  reveal: ({ id }) => {
    const file = findJob(id)?.file;
    if (file) return request({ type: "reveal", path: file });
  },
  clear: () => setJobs(removeFinished(jobs)),
  status: () => request({ type: "hello" }),
  update: () => request({ type: "update" }, 300_000),
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const action = Object.hasOwn(actions, message.type) ? actions[message.type] : null;
  if (!action) return;
  ready
    .then(() => action(message))
    .then(
      (result) => sendResponse({ result }),
      (error) => sendResponse({ error: error.message, kind: error.kind }),
    );
  return true; // the answer comes later
});

// --- Context menu and notifications -------------------------------------------

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: "Download with yt-dlp",
      contexts: ["page", "link", "video", "audio"],
      documentUrlPatterns: ["http://*/*", "https://*/*"],
    });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  await ready;
  const url = info.linkUrl || info.pageUrl;
  const title = info.linkUrl ? info.linkUrl : tab?.title;
  startDownload({ url, title }).catch((error) => notify("Download failed", error.message));
});

function notify(title, message, id = "") {
  chrome.notifications.create(id, { type: "basic", iconUrl: "icons/128.png", title, message });
}

async function notifyFinished(job) {
  if (job.status === "canceled" || !(await loadSettings()).notify) return;
  if (job.status === "done") notify("Download finished", job.title, job.id);
  else notify("Download failed", `${job.title}\n${job.error}`, job.id);
}

chrome.notifications.onClicked.addListener(async (id) => {
  await ready;
  chrome.notifications.clear(id);
  await actions.reveal({ id })?.catch(() => {});
});

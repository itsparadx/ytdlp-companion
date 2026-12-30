import { DEFAULT_FORMAT, fillSelect, isLossless, parseTime } from "./lib/formats.js";
import { describeJob, isActive, isDownloadable } from "./lib/jobs.js";
import { PROTOCOL } from "./lib/native.js";
import { send } from "./lib/send.js";
import { loadSettings, saveSettings } from "./lib/settings.js";

const $ = (id) => document.getElementById(id);
let page = { url: "", title: "" };

function showError(error) {
  $("message").textContent = error?.message ?? "";
  $("message").hidden = !error;
}

const run = (type, data) => send(type, data).then(() => showError(null), showError);

// --- Format -------------------------------------------------------------------

const form = $("form");
const FORMAT_FIELDS = Object.keys(DEFAULT_FORMAT); // each is also a field's id or name

function showFormat(format) {
  for (const name of FORMAT_FIELDS) {
    const field = form.elements[name];
    if (field.type === "checkbox") field.checked = format[name];
    else if (field.type === "select-one") fillSelect(field, name, format[name]);
    else field.value = format[name];
  }
}

function readFormat() {
  const value = (field) => (field.type === "checkbox" ? field.checked : field.value);
  return Object.fromEntries(FORMAT_FIELDS.map((name) => [name, value(form.elements[name])]));
}

/** Shows only the fields that matter for the current choices. */
function updateForm() {
  const format = readFormat();
  const audio = format.mode === "audio";
  for (const item of form.querySelectorAll(".for-video")) item.hidden = audio;
  for (const item of form.querySelectorAll(".for-audio")) item.hidden = !audio;
  $("bitrate").hidden = isLossless(format.audioFormat);
  $("lang").hidden = format.subtitles === "off";

  const clip = Boolean($("clipStart").value.trim() || $("clipEnd").value.trim());
  $("sponsorblock").disabled = clip; // cutting segments would shift the clip's times
  const active = [
    !audio && format.subtitles !== "off",
    clip,
    format.embed,
    format.sponsorblock && !clip,
    $("playlist").checked,
  ].filter(Boolean).length;
  $("more-count").textContent = active ? `${active} on` : "";
}

// --- Helper status ------------------------------------------------------------

function showStatus(text, state) {
  $("status").textContent = text;
  $("status").dataset.state = state;
}

function showSetup(text, { title = "Finish setting up", reload = false } = {}) {
  $("setup-title").textContent = title;
  $("setup-text").textContent = text;
  $("recheck").hidden = reload;
  $("reload").hidden = !reload;
  $("setup").hidden = !text;
  $("download").disabled = Boolean(text);
}

async function checkHost() {
  showStatus("Connecting", "busy");
  try {
    const info = await send("status");
    // Chrome reads this page from disk each time, but keeps running the old
    // background code and manifest until the extension is reloaded.
    if (info.hostVersion !== chrome.runtime.getManifest().version) {
      showStatus("Reload needed", "warn");
      showSetup(
        "The extension was updated. Reload it to start using the new version. Running downloads will stop. If this message comes back, run the installer again.",
        { title: "Almost done", reload: true },
      );
    } else if (info.protocol !== PROTOCOL) {
      showStatus("Update needed", "bad");
      showSetup("The extension and the helper are different versions. Run the installer again, then reload the extension.");
    } else if (!info.ytDlpVersion) {
      showStatus("yt-dlp not found", "bad");
      showSetup("yt-dlp is not installed. On Windows, run “winget install yt-dlp.yt-dlp” in a terminal, then check again.");
    } else {
      showSetup("");
      const missing = [!info.ffmpeg && "ffmpeg", !info.jsRuntime && "Deno"].filter(Boolean);
      if (missing.length) showStatus(`Missing ${missing.join(" and ")}: some formats won't work`, "warn");
      else showStatus(`yt-dlp ${info.ytDlpVersion}`, "ok");
    }
  } catch (error) {
    showStatus("Not connected", "bad");
    showSetup(
      error.kind === "missing"
        ? "The helper program is not running. Run install.bat (Windows) or install.py from the yt-dlp Companion download, then check again."
        : error.message,
    );
  }
}

// --- Downloads ----------------------------------------------------------------

function actionFor(job) {
  if (isActive(job)) return ["Cancel", "cancel"];
  if (job.status === "done") return job.file ? ["Show in folder", "reveal"] : null;
  return ["Try again", "retry"];
}

function fillJob(item, job) {
  item.dataset.status = job.status;
  item.querySelector(".title").textContent = job.title;
  item.querySelector(".title").title = job.title;

  const progress = item.querySelector("progress");
  progress.hidden = !isActive(job);
  if (job.status === "running" && job.percent != null) progress.value = job.percent;
  else progress.removeAttribute("value");
  progress.setAttribute("aria-label", `Progress of ${job.title}`);

  const state = item.querySelector(".state");
  state.textContent = describeJob(job);
  state.title = job.error ?? ""; // long errors are cut off in the list
  state.classList.toggle("bad", job.status === "error");
  state.classList.toggle("muted", job.status !== "error");

  const action = actionFor(job);
  const button = item.querySelector(".action");
  button.hidden = !action;
  if (action) {
    button.textContent = action[0];
    button.onclick = () => run(action[1], { id: job.id });
  }
}

// What the popup offers for each error code of the helper.
const PROBLEMS = {
  blocked: {
    title: "Downloads are blocked for now",
    button: "Use my account instead",
    action: () => chrome.tabs.create({ url: "options.html#cookiesFrom" }),
  },
  cookies: {
    title: "Couldn't read your cookies",
    button: "Try again without cookies",
    action: async (job) => {
      await saveSettings({ cookiesFrom: "" });
      await run("retry", { id: job.id });
    },
  },
};

/** Explains the newest download's problem, if it is one the user can solve. */
function showProblem(job) {
  const problem = job?.status === "error" ? PROBLEMS[job.code] : null;
  $("problem").hidden = !problem;
  if (!problem) return;
  $("problem-title").textContent = problem.title;
  $("problem-text").textContent = job.error;
  $("problem-action").textContent = problem.button;
  $("problem-action").onclick = () => problem.action(job);
}

function render(jobs) {
  // Reuse rows so that keyboard focus survives progress updates.
  const rows = new Map([...$("jobs").children].map((item) => [item.dataset.id, item]));
  const next = jobs.map((job) => {
    const item = rows.get(job.id) ?? $("job-template").content.firstElementChild.cloneNode(true);
    item.dataset.id = job.id;
    fillJob(item, job);
    return item;
  });
  const current = [...$("jobs").children];
  if (next.length !== current.length || next.some((item, i) => item !== current[i])) {
    $("jobs").replaceChildren(...next);
  }
  showProblem(jobs[0]);
  $("downloads").hidden = !jobs.length;
  $("clear").hidden = jobs.every(isActive);
}

// --- Start --------------------------------------------------------------------

form.addEventListener("input", updateForm);
form.addEventListener("change", () => saveSettings({ format: readFormat() }));
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const clipStart = parseTime($("clipStart").value);
  const clipEnd = parseTime($("clipEnd").value);
  if (Number.isNaN(clipStart) || Number.isNaN(clipEnd)) {
    return showError(new Error("Write times like 1:30 or 1:02:03."));
  }
  if (clipEnd !== null && clipEnd <= (clipStart ?? 0)) {
    return showError(new Error("The end time must be after the start time."));
  }
  const url = $("url").value.trim();
  const title = url === page.url ? page.title : url;
  $("more").open = false; // makes room for the download list
  run("start", { url, title, format: readFormat(), playlist: $("playlist").checked, clipStart, clipEnd });
});
$("clear").addEventListener("click", () => run("clear"));
$("settings").addEventListener("click", () => chrome.runtime.openOptionsPage());
$("recheck").addEventListener("click", checkHost);
$("reload").addEventListener("click", () => chrome.runtime.reload());
chrome.storage.session.onChanged.addListener(({ jobs }) => jobs && render(jobs.newValue ?? []));

checkHost();
const [settings, { jobs }, [tab]] = await Promise.all([
  loadSettings(),
  chrome.storage.session.get({ jobs: [] }),
  chrome.tabs.query({ active: true, currentWindow: true }),
]);
showFormat(settings.format);
updateForm();
render(jobs);
if (isDownloadable(tab?.url)) {
  page = { url: tab.url, title: tab.title };
  $("url").value = tab.url;
  $("page-title").textContent = tab.title;
}

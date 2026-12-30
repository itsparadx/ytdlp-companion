import { COOKIE_BROWSERS, PRESETS, fillSelect } from "./lib/presets.js";
import { send } from "./lib/send.js";
import { loadSettings, saveSettings } from "./lib/settings.js";

const $ = (id) => document.getElementById(id);

const settings = await loadSettings();
fillSelect($("preset"), PRESETS, settings.preset);
fillSelect($("cookiesFrom"), COOKIE_BROWSERS, settings.cookiesFrom);
$("outputDir").value = settings.outputDir;
$("notify").checked = settings.notify;

for (const id of ["preset", "cookiesFrom", "outputDir", "notify"]) {
  $(id).addEventListener("change", async ({ target }) => {
    // Windows' "Copy as path" adds quotes.
    const value = target.type === "checkbox" ? target.checked : target.value.trim().replace(/^"|"$/g, "");
    await saveSettings({ [id]: value });
    $("saved").textContent = "Saved";
  });
}

async function showVersion() {
  try {
    const info = await send("status");
    $("version").textContent = info.ytDlpVersion
      ? `Version ${info.ytDlpVersion}`
      : "yt-dlp is not installed.";
    if (!settings.outputDir) $("outputDir").placeholder = info.defaultOutputDir;
  } catch (error) {
    $("version").textContent = `Could not reach the helper: ${error.message}`;
  }
}

$("update").addEventListener("click", async () => {
  $("update").disabled = true;
  $("update-result").textContent = "Updating";
  try {
    $("update-result").textContent = (await send("update")).message;
    await showVersion();
  } catch (error) {
    $("update-result").textContent = error.message;
  } finally {
    $("update").disabled = false;
  }
});

showVersion();

import { fillSelect } from "./lib/formats.js";
import { send } from "./lib/send.js";
import { loadSettings, saveSettings } from "./lib/settings.js";

const $ = (id) => document.getElementById(id);

const settings = await loadSettings();
fillSelect($("rateLimit"), "rateLimit", settings.rateLimit);
fillSelect($("cookiesFrom"), "cookiesFrom", settings.cookiesFrom);
$("outputDir").value = settings.outputDir;
$("notify").checked = settings.notify;

for (const id of ["rateLimit", "cookiesFrom", "outputDir", "notify"]) {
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

if (location.hash === "#cookiesFrom") $("cookiesFrom").focus();
showVersion();

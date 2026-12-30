export const DEFAULT_SETTINGS = {
  preset: "best",
  outputDir: "", // empty means the helper's default, the Downloads folder
  cookiesFrom: "",
  notify: true,
};

export async function loadSettings() {
  return { ...DEFAULT_SETTINGS, ...(await chrome.storage.local.get(DEFAULT_SETTINGS)) };
}

export function saveSettings(changes) {
  return chrome.storage.local.set(changes);
}

import { DEFAULT_FORMAT } from "./formats.js";

export const DEFAULT_SETTINGS = {
  format: DEFAULT_FORMAT, // what was last chosen in the popup
  outputDir: "", // empty means the helper's default, the Downloads folder
  rateLimit: "",
  cookiesFrom: "",
  notify: true,
};

export async function loadSettings() {
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  return { ...stored, format: { ...DEFAULT_FORMAT, ...stored.format } };
}

export function saveSettings(changes) {
  return chrome.storage.local.set(changes);
}

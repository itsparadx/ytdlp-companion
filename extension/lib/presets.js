// Keep the ids in step with PRESETS in host/ytdlp_companion_host.py
// (a test enforces this).
export const PRESETS = [
  { id: "best", label: "Best quality video" },
  { id: "1080p", label: "Video up to 1080p (MP4)" },
  { id: "720p", label: "Video up to 720p (MP4)" },
  { id: "mp3", label: "Audio only (MP3)" },
  { id: "m4a", label: "Audio only (M4A)" },
];

export const COOKIE_BROWSERS = [
  { id: "", label: "Don't use cookies" },
  { id: "firefox", label: "Firefox" },
  { id: "chrome", label: "Chrome" },
  { id: "edge", label: "Edge" },
  { id: "brave", label: "Brave" },
];

export function fillSelect(select, choices, value) {
  select.replaceChildren(...choices.map(({ id, label }) => new Option(label, id)));
  select.value = value;
}

// Everything the user can choose for a download. The ids must match CHOICES in
// host/ytdlp_companion_host.py (a test enforces this).

const choice = (id, label) => ({ id, label });

export const CHOICES = {
  mode: [choice("video", "Video"), choice("muted", "No sound"), choice("audio", "Audio")],
  quality: [
    choice("best", "Best quality"),
    choice("2160", "Up to 4K"),
    choice("1440", "Up to 1440p"),
    choice("1080", "Up to 1080p"),
    choice("720", "Up to 720p"),
    choice("480", "Up to 480p"),
    choice("360", "Up to 360p"),
  ],
  container: [choice("auto", "Any file type"), choice("mp4", "MP4"), choice("mkv", "MKV")],
  audioFormat: [
    choice("mp3", "MP3"),
    choice("m4a", "M4A (AAC)"),
    choice("opus", "Opus"),
    choice("flac", "FLAC"),
    choice("wav", "WAV"),
    choice("original", "Original format"),
  ],
  audioBitrate: [
    choice("best", "Best quality"),
    choice("320", "320 kbps"),
    choice("256", "256 kbps"),
    choice("192", "192 kbps"),
    choice("128", "128 kbps"),
    choice("64", "64 kbps"),
  ],
  subtitles: [choice("off", "None"), choice("embed", "Inside the video"), choice("file", "Separate file")],
  subtitleLang: [
    choice("en", "English"),
    choice("ar", "Arabic"),
    choice("bn", "Bengali"),
    choice("zh-Hans", "Chinese (Simplified)"),
    choice("zh-Hant", "Chinese (Traditional)"),
    choice("fr", "French"),
    choice("de", "German"),
    choice("hi", "Hindi"),
    choice("id", "Indonesian"),
    choice("it", "Italian"),
    choice("ja", "Japanese"),
    choice("ko", "Korean"),
    choice("mr", "Marathi"),
    choice("pt", "Portuguese"),
    choice("ru", "Russian"),
    choice("es", "Spanish"),
    choice("ta", "Tamil"),
    choice("te", "Telugu"),
    choice("tr", "Turkish"),
    choice("ur", "Urdu"),
  ],
  rateLimit: [
    choice("", "No limit"),
    choice("1M", "1 MB/s"),
    choice("2M", "2 MB/s"),
    choice("5M", "5 MB/s"),
    choice("10M", "10 MB/s"),
  ],
  cookiesFrom: [
    choice("", "Don't use cookies"),
    choice("firefox", "Firefox"),
    choice("chrome", "Chrome"),
    choice("edge", "Edge"),
    choice("brave", "Brave"),
  ],
};

/** The part of a download the popup remembers for next time. */
export const DEFAULT_FORMAT = {
  mode: "video",
  quality: "best",
  container: "auto",
  audioFormat: "mp3",
  audioBitrate: "best",
  subtitles: "off",
  subtitleLang: "en",
  embed: false,
  sponsorblock: false,
};

// These formats keep everything, so a bitrate makes no sense.
export const isLossless = (audioFormat) => audioFormat === "flac" || audioFormat === "wav";

const labelOf = (field, id) => CHOICES[field].find((item) => item.id === id)?.label ?? id;

export function describeFormat(format) {
  if (format.mode === "audio") {
    const bitrate = !isLossless(format.audioFormat) && format.audioBitrate !== "best";
    return labelOf("audioFormat", format.audioFormat) + (bitrate ? ` ${format.audioBitrate} kbps` : "");
  }
  return [
    labelOf("quality", format.quality),
    format.container !== "auto" && labelOf("container", format.container),
    format.mode === "muted" && "no sound",
  ]
    .filter(Boolean)
    .join(", ");
}

/** "90", "1:30" or "1:02:03" to seconds; null when empty, NaN when wrong. */
export function parseTime(text) {
  const value = text.trim();
  if (!value) return null;
  if (!/^\d+(:[0-5]?\d){0,2}$/.test(value)) return NaN;
  return value.split(":").reduce((total, part) => total * 60 + Number(part), 0);
}

export function fillSelect(select, field, value) {
  select.replaceChildren(...CHOICES[field].map(({ id, label }) => new Option(label, id)));
  select.value = value;
}

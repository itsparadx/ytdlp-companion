// Pure functions over the job list. A job is a plain object:
// { id, url, title, format, label, playlist, clipStart, clipEnd, status, percent, speed, eta, file, fileCount, error, code }

export const MAX_JOBS = 30;
const ACTIVE = new Set(["queued", "running", "processing"]);
const FIELDS = ["status", "title", "percent", "speed", "eta", "file", "fileCount", "error", "code"];

export const isActive = (job) => ACTIVE.has(job.status);

/** Adds a job at the top, dropping the oldest finished ones beyond the limit. */
export function addJob(jobs, job) {
  const next = [job, ...jobs];
  let excess = next.length - MAX_JOBS;
  for (let i = next.length - 1; i > 0 && excess > 0; i--) {
    if (!isActive(next[i])) {
      next.splice(i, 1);
      excess--;
    }
  }
  return next;
}

/** Applies a message from the helper. Finished jobs never change again. */
export function applyUpdate(jobs, message) {
  return jobs.map((job) => {
    if (job.id !== message.id || !isActive(job)) return job;
    const next = { ...job };
    for (const field of FIELDS) if (message[field] !== undefined) next[field] = message[field];
    return next;
  });
}

export function failActive(jobs, error) {
  return jobs.map((job) => (isActive(job) ? { ...job, status: "error", error } : job));
}

export const removeFinished = (jobs) => jobs.filter(isActive);

export function isDownloadable(url) {
  try {
    return ["http:", "https:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

export function formatSpeed(bytesPerSecond) {
  if (!bytesPerSecond) return "";
  const units = ["B/s", "KB/s", "MB/s", "GB/s"];
  let value = bytesPerSecond;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${value.toFixed(value < 10 && unit > 0 ? 1 : 0)} ${units[unit]}`;
}

export function formatEta(seconds) {
  if (seconds == null || seconds < 0) return "";
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s} left` : `${m}:${s} left`;
}

export function describeJob(job) {
  switch (job.status) {
    case "queued":
      return "Waiting";
    case "running": {
      if (job.percent == null) return "Downloading";
      return [`${Math.floor(job.percent)}%`, formatSpeed(job.speed), formatEta(job.eta)]
        .filter(Boolean)
        .join(" · ");
    }
    case "processing":
      return "Finishing up";
    case "done":
      return [job.fileCount > 1 ? `Saved ${job.fileCount} files` : "Saved", job.label].filter(Boolean).join(" · ");
    case "canceled":
      return "Canceled";
    default:
      // The popup explains these above the list.
      if (job.code === "blocked") return "Blocked for now";
      if (job.code === "cookies") return "Couldn't read cookies";
      return job.error || "Failed";
  }
}

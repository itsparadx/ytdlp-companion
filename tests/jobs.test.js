import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_JOBS,
  addJob,
  applyUpdate,
  describeJob,
  failActive,
  formatEta,
  formatSpeed,
  isDownloadable,
  removeFinished,
} from "../extension/lib/jobs.js";

const job = (id, status = "running") => ({ id, status, title: id });

test("updates change only the matching job and known fields", () => {
  const [a, b] = applyUpdate([job("a"), job("b")], { type: "job", id: "a", status: "running", percent: 5, x: 1 });
  assert.deepEqual(a, { id: "a", status: "running", title: "a", percent: 5 });
  assert.deepEqual(b, job("b"));
});

test("late updates cannot revive a finished job", () => {
  const jobs = [job("a", "canceled")];
  assert.deepEqual(applyUpdate(jobs, { id: "a", status: "running" }), jobs);
});

test("the list is limited, but running jobs are never dropped", () => {
  const full = [...Array(MAX_JOBS - 1)].map((_, i) => job(`done${i}`, "done"));
  const next = addJob([...full, job("old-running")], job("new"));
  assert.equal(next.length, MAX_JOBS);
  assert.equal(next[0].id, "new");
  assert.ok(next.some((j) => j.id === "old-running"));
});

test("failActive and removeFinished", () => {
  const jobs = failActive([job("a"), job("b", "done")], "gone");
  assert.deepEqual(jobs.map((j) => j.status), ["error", "done"]);
  assert.deepEqual(removeFinished([job("a"), job("b", "done")]), [job("a")]);
});

test("only web addresses can be downloaded", () => {
  assert.ok(isDownloadable("https://example.com"));
  for (const url of ["chrome://extensions", "file:///a", "", undefined]) assert.ok(!isDownloadable(url));
});

test("formatting", () => {
  assert.equal(formatSpeed(1_500_000), "1.5 MB/s");
  assert.equal(formatSpeed(null), "");
  assert.equal(formatEta(65), "1:05 left");
  assert.equal(formatEta(3725), "1:02:05 left");
  assert.equal(describeJob({ status: "running", percent: 42.9, speed: 2e6, eta: 9 }), "42% · 2.0 MB/s · 0:09 left");
  assert.equal(describeJob({ status: "done", fileCount: 3, label: "MP3" }), "Saved 3 files · MP3");
});

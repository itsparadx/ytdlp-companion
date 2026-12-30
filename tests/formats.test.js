import assert from "node:assert/strict";
import { test } from "node:test";
import { CHOICES, DEFAULT_FORMAT, describeFormat, parseTime } from "../extension/lib/formats.js";

test("defaults are valid choices", () => {
  for (const [name, value] of Object.entries(DEFAULT_FORMAT)) {
    if (typeof value === "string") assert.ok(CHOICES[name].some(({ id }) => id === value), name);
  }
});

test("times", () => {
  assert.equal(parseTime(" "), null);
  assert.equal(parseTime("90"), 90);
  assert.equal(parseTime("1:30"), 90);
  assert.equal(parseTime("1:02:03"), 3723);
  for (const text of ["1:75", "abc", "-5", "1:2:3:4", "1.5"]) assert.ok(Number.isNaN(parseTime(text)), text);
});

test("descriptions", () => {
  const describe = (changes) => describeFormat({ ...DEFAULT_FORMAT, ...changes });
  assert.equal(describe({}), "Best quality");
  assert.equal(describe({ mode: "muted", quality: "720", container: "mp4" }), "Up to 720p, MP4, no sound");
  assert.equal(describe({ mode: "audio", audioBitrate: "192" }), "MP3 192 kbps");
  assert.equal(describe({ mode: "audio", audioFormat: "flac", audioBitrate: "192" }), "FLAC");
});

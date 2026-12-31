// Composes the video's music and sound effects and adds them to the MP4.
// Everything is calculated here, so there are no recordings and no licenses.
//
//   node video/sound.mjs [video.mp4]     replaces any sound the video already has

import { execFileSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RATE = 48000;
const SECONDS = 50; // DURATION in scene.js
const BAR = 1.911; // makes the popup's turn (7.65 s) and the final logo (46 s) land on a bar
const BEAT = BAR / 4;
const TAU = Math.PI * 2;

const track = () => [new Float32Array(SECONDS * RATE), new Float32Array(SECONDS * RATE)];
const hertz = (note) => 440 * 2 ** ((note - 69) / 12);
let seed = 7;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1; // same every time

/** Adds wave(time since start) to a track; pan runs from -1 (left) to 1 (right). */
function add([left, right], start, length, volume, pan, wave) {
  const first = Math.round(start * RATE);
  const l = volume * Math.cos(((pan + 1) * Math.PI) / 4);
  const r = volume * Math.sin(((pan + 1) * Math.PI) / 4);
  for (let i = 0; i < length * RATE; i++) {
    const at = first + i;
    if (at < 0 || at >= left.length) continue;
    const value = wave(i / RATE);
    left[at] += value * l;
    right[at] += value * r;
  }
}

// --- Instruments --------------------------------------------------------------

function mallet(out, start, note, volume, pan = 0) {
  const f = hertz(note) * TAU;
  add(out, start, 1.6, volume, pan, (t) =>
    Math.min(1, t / 0.003) *
    (Math.sin(f * t) * Math.exp(-t * 4) + 0.28 * Math.sin(f * 3.99 * t) * Math.exp(-t * 13) + 0.1 * Math.sin(f * 2 * t) * Math.exp(-t * 6)));
}
function pad(out, start, length, note, volume) {
  for (const [detune, pan] of [[-0.06, -0.7], [0.05, 0.7]]) {
    const f = hertz(note + detune) * TAU;
    add(out, start, length + 1.2, volume, pan, (t) => {
      const level = Math.min(1, t / 0.7) * Math.min(1, Math.max(0, (length + 1.2 - t) / 1.2));
      return level * (Math.sin(f * t) + 0.3 * Math.sin(2 * f * t) + 0.12 * Math.sin(3 * f * t) + 0.05 * Math.sin(4 * f * t));
    });
  }
}
function bass(out, start, length, note) {
  const f = hertz(note) * TAU;
  add(out, start, length, 0.16, 0, (t) =>
    Math.min(1, t / 0.008) * Math.min(1, (length - t) / 0.04) * Math.exp(-t * 1.6) *
    Math.tanh(1.5 * Math.sin(f * t) + 0.45 * Math.sin(2 * f * t)));
}
function kick(out, start, volume = 0.34) {
  add(out, start, 0.3, volume, 0, (t) => Math.sin(TAU * (48 * t + 3.2 * (1 - Math.exp(-t * 32)))) * Math.exp(-t * 13));
}
/** Noise with the low end removed; higher `cut` is thinner. */
function hiss(out, start, length, volume, pan, cut, level) {
  let low = 0;
  add(out, start, length, volume, pan, (t) => {
    const x = noise();
    low += cut * (x - low);
    return (x - low) * level(t);
  });
}
const hat = (out, start, volume) => hiss(out, start, 0.06, volume, 0.25, 0.75, (t) => Math.exp(-t * 75));
const snap = (out, start) => hiss(out, start, 0.16, 0.24, -0.12, 0.3, (t) => Math.exp(-t * 26));

// --- Music --------------------------------------------------------------------

const CHORDS = {
  C: { root: 48, notes: [60, 64, 67, 74] },
  Am: { root: 45, notes: [57, 64, 67, 72] },
  F: { root: 41, notes: [57, 60, 65, 69] },
  G: { root: 43, notes: [59, 62, 67, 71] },
};
// One chord per bar. The scenes: intro 0, popup 4, features 11, setup 15, ending 24.
const SONG = "F F G G C C Am Am F F G C C Am Am F F C C Am Am F G G".split(" ");
const ENDING = SONG.length * BAR;
const PATTERN = [0, 2, 1, 3, 2, 1, 3, 2]; // the order of a chord's notes, in half beats

function compose() {
  const soft = track(); // ducks a little under each kick
  const dry = track();
  const kicks = [];
  SONG.forEach((name, bar) => {
    const start = bar * BAR;
    const { root, notes } = CHORDS[name];
    const intro = bar < 4;
    const full = bar >= 11 && bar < 15;
    const lastBar = bar === SONG.length - 1;
    for (const note of notes) pad(soft, start, BAR - 0.35, note, 0.026);
    PATTERN.forEach((index, i) => {
      if (intro && i % 2) return;
      const accent = i % 4 === 0 ? 1 : 0.72;
      mallet(soft, start + (i * BEAT) / 2, notes[index] + 12, (intro ? 0.17 : 0.15) * accent, (intro ? i / 2 : i) % 2 ? 0.4 : -0.4);
      if (full && i % 2 === 0) mallet(soft, start + (i * BEAT) / 2, notes[(index + 1) % 4] + 24, 0.075, 0.1);
    });
    if (intro) return;
    for (const beat of [0, 1.5, 2.5]) bass(soft, start + beat * BEAT, BEAT * 0.95, root);
    for (let beat = 0; beat < 4; beat++) {
      if (lastBar && beat > 1) break; // a breath before the ending
      if (full || beat % 2 === 0) kicks.push(start + beat * BEAT);
      if (beat % 2) snap(dry, start + beat * BEAT);
      hat(dry, start + (beat + 0.5) * BEAT, full ? 0.24 : 0.17);
    }
  });
  kicks.push(ENDING);
  for (const start of kicks) kick(dry, start);
  bass(soft, ENDING, 3, 48);
  for (const note of [48, ...CHORDS.C.notes]) pad(soft, ENDING, 2.6, note, 0.034);
  [60, 67, 72, 76, 79, 84].forEach((note, i) => mallet(soft, ENDING + i * 0.085, note, 0.13, (i - 2.5) / 4));
  for (const start of kicks) {
    for (const side of soft) {
      const first = Math.round(start * RATE);
      for (let i = 0; i < 0.22 * RATE; i++) side[first + i] *= 1 - 0.38 * (1 - i / (0.22 * RATE));
    }
  }
  return [soft, dry];
}

// --- Effects ------------------------------------------------------------------

// These times come from window.seek in scene.js.
const CLICKS = [12.9, 14.8, 29.9, 32.7, 36, 39, 41.5];
const TYPING = [4.6, 6.7];
const WHOOSHES = [[0.1, 1.2], [3.7, 0.9], [7.15, 0.9], [10.3, 0.9], [20.5, 0.9], [26.9, 0.9], [33.2, 1], [39.2, 0.7], [44.7, 1.2]];
const CHIMES = [17.5, 42.1];

function effects() {
  const out = track();
  for (const start of CLICKS) {
    hiss(out, start, 0.03, 0.3, 0.3, 0.35, (t) => Math.exp(-t * 260));
    add(out, start, 0.05, 0.2, 0.3, (t) => Math.sin(TAU * 1500 * t) * Math.exp(-t * 130));
    hiss(out, start + 0.085, 0.03, 0.13, 0.3, 0.5, (t) => Math.exp(-t * 300));
  }
  for (let t = TYPING[0]; t < TYPING[1]; t += 0.062 + 0.02 * noise()) {
    hiss(out, t, 0.03, 0.17 + 0.05 * noise(), 0.3, 0.3, (x) => Math.exp(-x * 210));
  }
  for (const [start, length] of WHOOSHES) {
    // Noise through a filter that opens and closes again.
    let [a, b] = [0, 0];
    add(out, start, length, 0.95, 0.15, (t) => {
      const shape = Math.sin((Math.PI * t) / length) ** 2;
      const k = 0.015 + 0.11 * shape;
      a += k * (noise() - a);
      b += k * (a - b);
      return b * shape;
    });
  }
  for (const start of CHIMES) [79, 84, 88].forEach((note, i) => mallet(out, start + i * 0.09, note, 0.15, 0.2));
  return out;
}

// --- Mix ----------------------------------------------------------------------

/** A small room: a few echoes of different lengths, darker each time around. */
function room(source) {
  const out = track();
  source.forEach((input, side) => {
    for (const delay of [0.0297, 0.0371, 0.0411, 0.0437, 0.0533, 0.0617]) {
      const size = Math.round((delay + side * 0.0011) * RATE);
      const line = new Float32Array(size);
      let dark = 0;
      for (let i = 0; i < input.length; i++) {
        const echo = line[i % size];
        dark += 0.42 * (echo - dark);
        line[i % size] = input[i] + dark * 0.8;
        out[side][i] += echo / 6;
      }
    }
  });
  return out;
}

export function makeSound() {
  const [soft, dry] = compose();
  const fx = effects();
  const send = track();
  for (const side of [0, 1]) {
    for (let i = 0; i < send[side].length; i++) send[side][i] = soft[side][i] * 0.55 + dry[side][i] * 0.12 + fx[side][i] * 0.3;
  }
  const wet = room(send);
  const samples = new Int16Array(SECONDS * RATE * 2);
  for (const side of [0, 1]) {
    for (let i = 0; i < SECONDS * RATE; i++) {
      const fade = Math.min(1, (SECONDS - i / RATE) / 1.2);
      const value = Math.tanh((soft[side][i] + dry[side][i] + fx[side][i] + wet[side][i] * 0.6) * 1.1) * fade;
      samples[i * 2 + side] = Math.round(value * 0.89 * 32767);
    }
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + samples.byteLength, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples.byteLength, 40);
  return Buffer.concat([header, Buffer.from(samples.buffer)]);
}

export function addSound(video) {
  const folder = mkdtempSync(path.join(tmpdir(), "ytc-sound-"));
  const wav = path.join(folder, "sound.wav");
  const next = video.replace(/\.mp4$/, ".new.mp4");
  try {
    writeFileSync(wav, makeSound());
    execFileSync("ffmpeg", [
      "-v", "error", "-y", "-i", video, "-i", wav, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy",
      "-af", "loudnorm=I=-15:TP=-1.5:LRA=9", "-ar", String(RATE), "-c:a", "aac", "-b:a", "192k",
      "-movflags", "+faststart", next,
    ], { stdio: "inherit" });
    renameSync(next, video);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const video = path.resolve(process.argv[2] ?? path.join(root, "dist/ytdlp-companion-explainer.mp4"));
  addSound(video);
  console.log(video);
}

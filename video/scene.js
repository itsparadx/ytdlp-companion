// The whole film as a function of time: window.seek(seconds) draws one frame.
// Slabs only move and turn. They never fade, because opacity flattens 3D in CSS.

export const DURATION = 50;
const $ = (id) => document.getElementById(id);

// --- Time ---------------------------------------------------------------------

const clamp = (x) => Math.min(1, Math.max(0, x));
const ease = {
  io: (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2),
  out: (x) => 1 - (1 - x) ** 4,
  in: (x) => x ** 3,
  line: (x) => x,
};
/** Value at t from keys [time, value, how to get there]. Values are numbers or arrays. */
function at(t, keys) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [end, to, how = "io"] = keys[i];
    const [start, from] = keys[i - 1];
    if (t < end) {
      const k = ease[how](clamp((t - start) / (end - start)));
      return Array.isArray(to) ? to.map((v, j) => from[j] + (v - from[j]) * k) : from + (to - from) * k;
    }
  }
  return keys.at(-1)[1];
}

// --- Things -------------------------------------------------------------------

function buildSlab(slab) {
  const depth = Number(slab.style.getPropertyValue("--depth"));
  const shadow = Object.assign(document.createElement("div"), { className: "shadow" });
  const lift = slab.id === "dialog" ? 110 : 190; // it hangs closer to what is behind it
  shadow.style.transform = `translate3d(26px, ${lift * 0.4}px, ${-lift}px) scale(.97)`;
  slab.prepend(shadow);
  for (let z = 2; z <= depth; z += 2) {
    const edge = Object.assign(document.createElement("div"), { className: "edge" });
    edge.style.transform = `translateZ(${-z}px)`;
    slab.prepend(edge);
  }
}

/** Places a slab from keys of [x, y, z, turn x, turn y, turn z]; hidden outside them. */
function place(id, t, keys) {
  const visible = t >= keys[0][0] && t <= keys.at(-1)[0];
  $(id).style.visibility = visible ? "visible" : "hidden";
  if (!visible) return;
  const [x, y, z, rx, ry, rz] = at(t, keys);
  const float = Math.sin(t * 1.1) * 7; // a slight drift, so that nothing stands dead still
  $(id).style.transform =
    `translate3d(${x}px, ${y + float}px, ${z}px) rotateX(${rx}deg) rotateY(${ry + Math.sin(t * 0.8) * 1.2}deg) rotateZ(${rz}deg)`;
}

const ARROW = `<svg viewBox="0 0 46 46"><path d="M3 2v35l9-8 6 14 7-3-6-13h12z" fill="#14201b" stroke="#fff" stroke-width="3" stroke-linejoin="round"/></svg><i></i>`;
/** The middle of an element, measured in its slab's own flat coordinates. */
function spot(element) {
  let [x, y] = [element.offsetWidth / 2, element.offsetHeight / 2];
  for (let e = element; !e.classList.contains("slab"); e = e.offsetParent) {
    x += e.offsetLeft;
    y += e.offsetTop;
  }
  return [x, y];
}
function popupSpot(selector) {
  const { left, top, width, height } = frame.contentDocument.querySelector(selector).getBoundingClientRect();
  return [(left + width / 2) * 1.6, (top + height / 2) * 1.6];
}

/** Moves a slab's cursor along keys of [x, y] and shows a ring at each click. */
function cursor(id, t, keys, clicks) {
  const element = $(id).querySelector(".cursor");
  const visible = t >= keys[0][0] && t <= keys.at(-1)[0];
  element.style.visibility = visible ? "inherit" : "hidden";
  const [x, y] = at(t, keys);
  const since = Math.min(...clicks.map((c) => (t >= c ? t - c : 9)));
  const press = since < 0.25 ? 1 - since / 0.25 : 0;
  element.style.transform = `translate3d(${x}px, ${y}px, ${46 - press * 26}px)`;
  const ring = element.querySelector("i");
  ring.style.visibility = visible && since < 0.5 ? "inherit" : "hidden";
  ring.style.opacity = 1 - since / 0.5;
  ring.style.transform = `scale(${0.3 + since * 2})`;
}

for (const element of document.querySelectorAll(".cursor")) element.innerHTML = ARROW;

const FEATURES = [
  ["Video, up to 4K", "MP4 or MKV, with or without sound"],
  ["MP3, FLAC and more", "Pick the audio quality", true],
  ["Subtitles", "Choose from 20 languages"],
  ["Just one part", "From 1:30 to 2:45, for example", true],
  ["Whole playlists", "With pauses, to avoid blocks"],
  ["Private", "Runs on your PC, no tracking", true],
];
FEATURES.forEach(([title, text, dark], i) => {
  const tile = Object.assign(document.createElement("div"), { className: "slab", id: `tile-${i}` });
  tile.style.cssText = `--w:500px;--h:236px;--r:26px;--edge:${dark ? "#084f40" : "#8fa69c"};--depth:40`;
  tile.innerHTML = `<div class="face feature${dark ? " dark" : ""}"><b>${title}</b><small>${text}</small></div>`;
  $("tiles").append(tile);
});
for (const slab of document.querySelectorAll(".slab")) buildSlab(slab);

// The icon's arrow and bar, raised above the tile. Same shapes as scripts/make_icons.py.
const piece = (shapes, z) => {
  const element = Object.assign(document.createElement("div"), { className: "piece" });
  element.innerHTML = `<svg viewBox="0 0 100 100" width="340" height="340">${shapes}</svg>`;
  element.style.transform = `translateZ(${z}px)`;
  $("logo").append(element);
};
for (let z = 2; z <= 34; z += 2) {
  const top = z === 34;
  const [white, pale] = top ? ["#fff", "#8fd0bf"] : ["#c3d6cf", "#5fa794"];
  piece(
    `<path fill="${white}" d="M43 18q0-2 2-2h10q2 0 2 2v20h6L50 63 25 38h18z"/>
     <path fill="${white}" d="M58 73H25.500a5.500 5.500 0 0 0 0 11H58z"/><path fill="${pale}" d="M58 73h16.500a5.500 5.500 0 0 1 0 11H58z"/>`, z);
}

// --- Words --------------------------------------------------------------------

const CAPTIONS = [
  { from: 1.1, to: 3.7, where: "center", top: 770, title: "yt-dlp Companion", text: "A download button for yt-dlp" },
  { from: 4.2, to: 7.4, title: "Tired of typing this?", text: "yt-dlp is great at saving videos, but every download starts with a command." },
  { from: 7.7, to: 10.3, title: "Click this instead", text: "The same yt-dlp, right in your browser." },
  { from: 10.7, to: 13.9, title: "Pick what you want", text: "Open a video, click the icon, then choose video or audio." },
  { from: 14.2, to: 17.3, title: "Press Download", text: "You can watch the progress, or keep browsing." },
  { from: 17.6, to: 20.6, title: "It's on your PC", text: "Saved straight to your Downloads folder." },
  { from: 21.1, to: 27.2, where: "center", top: 76, title: "What it can do" },
  { from: 27.8, to: 33.4, step: "Set up on Windows, step 1 of 3", title: "Run the setup file", text: "Get it from the GitHub page. If Windows warns you, choose More info, then Run anyway." },
  { from: 33.8, to: 38, step: "Step 2 of 3", title: "Turn on Developer mode", text: "Open chrome://extensions. The switch is at the top right." },
  { from: 38.4, to: 41.9, step: "Step 3 of 3", title: "Load the extension", text: "Click Load unpacked and paste the folder. Setup's last page has a Copy button for it." },
  { from: 42.3, to: 44.6, step: "Ready", title: "That's it", text: "Open a video, click the icon and press Download." },
  { from: 45.7, to: 99, where: "center", top: 600, title: "Free and open source" },
  { from: 46, to: 99, where: "center link", top: 722, text: "github.com/itsparadx/ytdlp-companion" },
  { from: 46.5, to: 99, where: "center fine", top: 850, text: "Tested in Chrome on Windows. For macOS and Linux, see the GitHub page.<br>Not affiliated with yt-dlp. Download only what you have the right to download." },
];
for (const caption of CAPTIONS) {
  const element = Object.assign(document.createElement("div"), { className: `caption ${caption.where ?? "left"}` });
  const { step, title, text } = caption;
  element.innerHTML =
    (step ? `<span class="step">${step}</span>` : "") + (title ? `<h1>${title}</h1>` : "") + (text ? `<p>${text}</p>` : "");
  if (caption.top) element.style.top = `${caption.top}px`;
  $("captions").append(element);
  caption.element = element;
}

function drawCaptions(t) {
  for (const { from, to, element, where } of CAPTIONS) {
    const enter = ease.out(clamp((t - from) / 0.7));
    const leave = ease.in(clamp((t - to) / 0.3));
    element.style.opacity = enter * (1 - leave);
    const shift = (1 - enter) * 46 - leave * 30;
    element.style.transform = where ? `translateY(${shift}px)` : `translateY(calc(-50% + ${shift}px))`;
  }
}

// --- The real popup, with made-up data ----------------------------------------

const frame = $("popup-frame");
let popupState = "";
function drawPopup(t) {
  const { document: page, setJobs } = frame.contentWindow;
  const mode = t < 12.9 ? "video" : "audio";
  const percent = at(t, [[15.3, 0], [17.1, 100, "line"]]);
  const status = t < 14.9 ? null : t < 15.2 ? "queued" : t < 17.1 ? "running" : t < 17.5 ? "processing" : "done";
  const state = [mode, status, Math.floor(percent)].join();
  if (state !== popupState) {
    popupState = state;
    page.querySelector(`[name=mode][value=${mode}]`).checked = true;
    page.getElementById("form").dispatchEvent(new Event("input"));
    const eta = Math.ceil((100 - percent) / 14);
    setJobs(status ? [{ id: "1", title: "Holiday in Goa", label: "MP3 320 kbps", status, percent, speed: 4.2e6, eta, file: "x", fileCount: 1 }] : []);
  }
  // The popup grows when its download list appears.
  const [small, large] = popupHeights;
  $("popup").style.setProperty("--h", `${at(t, [[14.9, small], [15.3, large, "out"]])}px`);
}
let popupHeights;

// --- The film -----------------------------------------------------------------

const COMMAND = 'yt-dlp -x --audio-format mp3 --audio-quality 320K --no-playlist "https://example.com/holiday-in-goa"';
const FOLDER = "C:\\Users\\you\\AppData\\Local\\ytdlp-companion\\extension";

const copyFolder = document.querySelectorAll("#wiz-2 .copy em")[1];

window.seek = (t) => {
  drawCaptions(t);

  // The camera sways a little.
  $("world").style.transform = `rotateY(${Math.sin(t * 0.33) * 2.2}deg) rotateX(${Math.cos(t * 0.27) * 1.2}deg)`;

  if (t < 20) {
    place("logo", t, [
      [0, [0, 900, -900, 50, -250, 0]],
      [1.5, [0, -90, 0, 12, -24, 0], "out"],
      [3.5, [0, -90, 0, 6, 22, 0]],
      [4.2, [-1500, -200, 300, 0, 120, 0], "in"],
    ]);
  } else {
    place("logo", t, [
      [44.7, [0, -1000, -700, -40, -300, 0]],
      [46.1, [0, -190, 0, 10, -26, 0], "out"],
      [DURATION, [0, -190, 0, 8, 26, 0]],
    ]);
  }

  place("terminal", t, [
    [3.7, [1700, 0, 200, 4, -70, 0]],
    [4.7, [370, 0, 0, 5, -20, 0], "out"],
    [7.1, [360, 0, 40, 4, -13, 0]],
    [7.65, [330, 0, 160, 0, 90, 0], "in"],
  ]);
  const typed = Math.floor(at(t, [[4.6, 0], [6.7, COMMAND.length, "line"]]));
  $("typed").textContent = `> ${COMMAND.slice(0, typed)}${t % 0.8 < 0.5 ? "▌" : ""}`;

  place("popup", t, [
    [7.65, [330, 0, 160, 0, -90, 0]],
    [8.5, [330, 0, 180, 4, -14, 0], "out"],
    [10.2, [340, 0, 180, 3, -9, 0]],
    [11.2, [500, 40, 150, 4, -17, 0]],
    [17.5, [485, 20, 170, 3, -11, 0]],
    [20.5, [485, 20, 170, 3, -8, 0]],
    [21.2, [1700, 200, 600, 10, 60, 10], "in"],
  ]);
  drawPopup(t);
  cursor("popup", t, [
    [11.6, [560, 620]],
    [12.7, popupSpot("[name=mode][value=audio]")],
    [13.7, popupSpot("[name=mode][value=audio]")],
    [14.6, popupSpot("#download")],
    [15.6, popupSpot("#download")],
    [16.4, [600, 720], "in"],
  ], [12.9, 14.8]);

  place("browser", t, [
    [10.2, [1900, -40, -700, 0, -60, 0]],
    [11.3, [330, -10, -210, 4, -20, 0], "out"],
    [20.5, [320, -10, -200, 3, -12, 0]],
    [21.3, [1900, 300, -500, 10, 50, 0], "in"],
  ]);

  place("file", t, [
    [17.5, [480, 230, 60, 0, 0, 0]],
    [18.4, [15, 345, 290, 2, 18, -3], "out"],
    [20.4, [10, 340, 300, 2, 10, -2]],
    [21, [-300, 1100, 600, 40, 0, -20], "in"],
  ]);

  FEATURES.forEach((_, i) => {
    const [column, row] = [i % 3, Math.floor(i / 3)];
    const [x, y] = [(column - 1) * 556, row * 290 - 70];
    const start = 21.2 + i * 0.22;
    place(`tile-${i}`, t, [
      [start, [x, y + 900, -700, -80, column * 40 - 40, 0]],
      [start + 1.1, [x, y, 0, 6, 12 - column * 6, 0], "out"],
      [26.9 + i * 0.05, [x, y, 40, 3, -4 - column * 5, 0]],
      [27.6 + i * 0.05, [x - 400, y - 1100, 300, 70, 0, 0], "in"],
    ]);
  });

  place("wizard", t, [
    [27.5, [1800, 100, -300, 0, -70, 0]],
    [28.6, [360, 0, 0, 5, -17, 0], "out"],
    [33.2, [350, 0, 30, 3, -9, 0]],
    [33.9, [330, -1300, 200, 55, -4, 0], "in"],
  ]);
  $("wiz-progress").style.visibility = t >= 30 ? "inherit" : "hidden";
  $("wiz-progress").firstElementChild.style.width = `${at(t, [[30, 0], [31.2, 100]])}%`;
  $("wiz-2").style.visibility = t >= 31.4 ? "inherit" : "hidden";
  $("wiz-button").textContent = t >= 31.4 ? "Finish" : "Install";
  cursor("wizard", t, [
    [28.8, [700, 420]],
    [29.7, spot($("wiz-button"))],
    [31.6, spot($("wiz-button"))],
    [32.5, spot(copyFolder)],
    [33.6, spot(copyFolder)],
  ], [29.9, 32.7]);
  copyFolder.textContent = t >= 32.7 ? "Copied" : "Copy";

  place("extensions", t, [
    [33.5, [1900, 60, -300, 0, -70, 0]],
    [34.6, [345, 0, -70, 5, -19, 0], "out"],
    [38, [340, 0, -60, 4, -12, 0]],
    [44.6, [340, 0, -60, 3, -9, 0]],
    [45.3, [1900, 200, -300, 0, 60, 0], "in"],
  ]);
  const developer = t >= 36;
  $("dev-toggle").classList.toggle("on", developer);
  $("dev-row").style.visibility = developer ? "inherit" : "hidden";
  $("ext-card").style.visibility = t >= 42 ? "inherit" : "hidden";
  cursor("extensions", t, [
    [34.8, [640, 560]],
    [35.8, spot($("dev-toggle"))],
    [37.6, spot($("dev-toggle"))],
    [38.7, spot($("load"))],
    [39.4, spot($("load"))],
  ], [36, 39]);

  place("dialog", t, [
    [39.2, [420, 900, 200, -60, -10, 0]],
    [40, [330, 120, 130, 4, -14, 0], "out"],
    [41.8, [330, 120, 130, 3, -11, 0]],
    [42.4, [420, 1000, 260, -50, -5, 0], "in"],
  ]);
  $("folder").textContent = t >= 40.4 ? FOLDER : "";
  cursor("dialog", t, [
    [40.5, [400, 130]],
    [41.3, spot(document.querySelector("#dialog .main"))],
    [42.4, spot(document.querySelector("#dialog .main"))],
  ], [41.5]);
};

// --- Get ready ----------------------------------------------------------------

const manifest = await (await fetch("/extension/manifest.json")).json();
$("version").textContent = manifest.version;
$("description").textContent = manifest.description;
await document.fonts.ready;
while (!frame.contentWindow?.setJobs || !frame.contentDocument.getElementById("url")?.value) {
  await new Promise((resolve) => setTimeout(resolve, 50));
}
const measure = () => Math.ceil(frame.contentDocument.querySelector("footer").getBoundingClientRect().bottom + 6) * 1.6;
frame.contentWindow.setJobs([]);
const small = measure();
frame.contentWindow.setJobs([{ id: "1", title: "Holiday in Goa", label: "", status: "running", percent: 5 }]);
popupHeights = [small, measure()];
window.seek(0);
window.ready = { duration: DURATION, popupHeights };

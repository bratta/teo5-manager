/**
 * Records the promo video's picture (and the TEO-5's live audio) by driving
 * the real app in headless Chrome against a connected synth.
 *
 *   npx vite --port 5179 &            # the app and stage must be served
 *   npx tsx tools/video/record.ts     # writes tools/video/out/{frames,live.wav,timeline.json}
 *
 * WRITES TO THE SYNTH: the "safe writes" scene stores the featured program in
 * G16. Run tools/video/prepare.ts first and tools/video/restore.ts afterwards
 * to put G16 and the edit buffer back. Run tools/video/pages.ts for the
 * booklet pages the booklet scene shows. REHEARSE=1 stops before the write
 * scene, so nothing is stored on the synth.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Output } from "@julusian/midi";
import { splitSysex } from "../../src/library/syx";
import { buildEditBufferDump, parseProgramDump } from "../../src/protocol/teo5";
import { parseSlotLabel, slotIndex } from "../../src/slots";
import { SEQ_PLAN } from "./seq-plan";

const ORIGIN = "http://localhost:5179";
const OUT = new URL("./out/", import.meta.url).pathname;
const FEATURED = "906"; // OB-Xa Brass PWM
const PAGES = ["/tools/video/out/pages/p-1.png", "/tools/video/out/pages/p-2.png", "/tools/video/out/pages/p-3.png", "/tools/video/out/pages/p-7.png"];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now() / 1000;

/* ------------------------------------------------------------ chrome */

rmSync(`${OUT}frames`, { recursive: true, force: true });
mkdirSync(`${OUT}frames`, { recursive: true });
mkdirSync(`${OUT}downloads`, { recursive: true });
const profile = mkdtempSync("/private/tmp/claude-501/s/995185877115/scratchpad/chrome-video-");
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new", "--remote-debugging-port=9335", `--user-data-dir=${profile}`, "--window-size=1920,1080",
  "--hide-scrollbars", "--force-color-profile=srgb", "about:blank",
], { stdio: "ignore" });

type Msg = { id?: number; method?: string; params?: any; result?: any; error?: any; sessionId?: string };
async function connect(url: string) {
  const ws = new WebSocket(url);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0;
  const waiting = new Map<number, (m: Msg) => void>();
  const listeners: ((m: Msg) => void)[] = [];
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(String(e.data)) as Msg;
    if (m.id && waiting.has(m.id)) {
      waiting.get(m.id)!(m);
      waiting.delete(m.id);
    } else listeners.forEach((l) => l(m));
  });
  return {
    send: (method: string, params: object = {}) =>
      new Promise<any>((resolve, reject) => {
        const i = ++id;
        waiting.set(i, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
        ws.send(JSON.stringify({ id: i, method, params }));
      }),
    on: (l: (m: Msg) => void) => listeners.push(l),
    close: () => ws.close(),
  };
}

let version: any;
let pageInfo: any;
for (let i = 0; i < 50 && !pageInfo; i++) {
  try {
    version = await (await fetch("http://127.0.0.1:9335/json/version")).json();
    pageInfo = ((await (await fetch("http://127.0.0.1:9335/json")).json()) as any[]).find((t) => t.type === "page");
  } catch {
    /* not up yet */
  }
  await sleep(200);
}
const browser = await connect(version.webSocketDebuggerUrl);
await browser.send("Browser.grantPermissions", { origin: ORIGIN, permissions: ["midi", "midiSysex"] });
await browser.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: `${OUT}downloads` });
const page = await connect(pageInfo.webSocketDebuggerUrl);
await page.send("Page.enable");
await page.send("Runtime.enable");
await page.send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
page.on((m) => {
  if (m.method === "Runtime.exceptionThrown") console.error("page error:", m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text);
});

async function js<T = unknown>(expression: string): Promise<T> {
  const r = await page.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`${expression}\n${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value as T;
}
const q = (s: unknown) => JSON.stringify(s);

/* ------------------------------------------------------- MIDI & audio */

const midi = new Output();
midi.openPort(Array.from({ length: midi.getPortCount() }, (_, i) => midi.getPortName(i)).findIndex((n) => /teo/i.test(n)));
const noteOn = (notes: number[], vel = 100) => notes.forEach((n) => midi.sendMessage([0x90, n, vel]));
const noteOff = (notes: number[]) => notes.forEach((n) => midi.sendMessage([0x80, n, 0]));
const allOff = () => midi.sendMessage([0xb0, 123, 0]);

let audio: ChildProcess | null = null;
let audioStarted = 0;
let firstBuffer = 0;
function startAudio() {
  audioStarted = now();
  // Core Audio capture of UltraLite-mk5 inputs 9/10 (ffmpeg's avfoundation input drops buffers)
  audio = spawn(new URL("./out/capture", import.meta.url).pathname, [`${OUT}live.wav`, "9"], { stdio: ["pipe", "inherit", "pipe"] });
  audio.stderr!.on("data", (d: Buffer) => {
    const m = /first-buffer ([\d.]+)/.exec(String(d));
    if (m) firstBuffer = Number(m[1]);
  });
}
async function stopAudio() {
  if (!audio) return;
  audio.stdin?.write("q\n");
  await new Promise((r) => audio!.on("exit", r));
}

/* ------------------------------------------------------------ frames */

const frames: { file: string; t: number }[] = [];
let frameNo = 0;
page.on((m) => {
  if (m.method !== "Page.screencastFrame") return;
  const file = `${String(++frameNo).padStart(6, "0")}.jpg`;
  writeFileSync(`${OUT}frames/${file}`, Buffer.from(m.params.data, "base64"));
  frames.push({ file, t: m.params.metadata.timestamp });
  void page.send("Page.screencastFrameAck", { sessionId: m.params.sessionId });
});

/* ----------------------------------------------------------- director */

const marks: Record<string, number> = {};
const mark = (name: string) => {
  marks[name] = now();
  console.log(`${(marks[name]! - (marks.start ?? marks[name]!)).toFixed(1).padStart(5)}s  ${name}`);
};

interface Target {
  sel: string;
  text?: string;
  fx?: number;
  fy?: number;
  nth?: number;
}
let cur = { x: 1500, y: 980 };

async function locate(t: Target) {
  for (let i = 0; i < 40; i++) {
    const p = await js<{ x: number; y: number } | null>(`stage.locate(${q(t.sel)}, ${q(t.text ?? "")}, ${t.fx ?? 0.5}, ${t.fy ?? 0.5}, ${t.nth ?? 0})`);
    if (p) return p;
    await sleep(100);
  }
  throw new Error(`not found: ${t.sel} ${t.text ?? ""}`);
}

async function moveTo(t: Target | { x: number; y: number }, ms = 700) {
  const p = "sel" in t ? await locate(t) : t;
  await js(`stage.cursorTo(${p.x}, ${p.y}, ${ms})`);
  const from = { ...cur };
  const steps = Math.max(1, Math.round(ms / 40));
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x + (p.x - from.x) * e, y: from.y + (p.y - from.y) * e });
    await sleep(ms / steps);
  }
  cur = p;
}

async function click(t: Target, opts: { moveMs?: number; double?: boolean } = {}) {
  await moveTo(t, opts.moveMs ?? 700);
  await sleep(140);
  await js("stage.ring()");
  for (const count of opts.double ? [1, 2] : [1]) {
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: cur.x, y: cur.y, button: "left", clickCount: count });
    await sleep(60);
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: cur.x, y: cur.y, button: "left", clickCount: count });
    await sleep(80);
  }
}

/** Press, move through the y offsets (relative to the start), release. */
async function drag(path: { dy: number; ms: number }[]) {
  const start = { ...cur };
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: start.x, y: start.y, button: "left", clickCount: 1 });
  let y = start.y;
  for (const seg of path) {
    const target = start.y + seg.dy;
    const steps = Math.max(1, Math.round(seg.ms / 30));
    const from = y;
    await js(`stage.cursorTo(${start.x}, ${target}, ${seg.ms})`);
    for (let i = 1; i <= steps; i++) {
      const k = i / steps;
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      y = from + (target - from) * e;
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: start.x, y, button: "left", buttons: 1 });
      await sleep(seg.ms / steps);
    }
  }
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: start.x, y, button: "left", clickCount: 1 });
  cur = { x: start.x, y };
}

/** Stage point of a cell in the sequence editor's piano roll. */
const cell = (step: number, note: number) =>
  js<{ x: number; y: number }>(`(() => {
    const g = stage.doc().querySelector(".sq-grid").getBoundingClientRect();
    const f = document.getElementById("frame").getBoundingClientRect();
    const s = f.width / 1600;
    return { x: f.left + (g.left + g.width * (${step} + 0.5) / 64) * s, y: f.top + (g.top + (127 - ${note}) * 12 + 6) * s };
  })()`);

/** Press at the cursor, glide sideways to x, release (drawing a tie). */
async function dragX(x: number, ms: number) {
  const start = { ...cur };
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: start.x, y: start.y, button: "left", clickCount: 1 });
  await js(`stage.cursorTo(${x}, ${start.y}, ${ms})`);
  const steps = Math.max(1, Math.round(ms / 30));
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: start.x + (x - start.x) * e, y: start.y, button: "left", buttons: 1 });
    await sleep(ms / steps);
  }
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y: start.y, button: "left", clickCount: 1 });
  cur = { x, y: start.y };
}

const caption = (title: string | null, sub = "") => js(`stage.caption(${q(title)}, ${q(sub)})`);
async function waitFor(expr: string, timeoutMs = 30000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await js<boolean>(`(() => { const d = stage.doc(); return !!(${expr}); })()`)) return;
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${expr}`);
}

/* ---------------------------------------------------------------- run */

const all = splitSysex(new Uint8Array(readFileSync(new URL("../probe/out/all.syx", import.meta.url)))).map((m) => parseProgramDump(m)!);
const featured = all[slotIndex(parseSlotLabel(FEATURED)!)]!.data;

await page.send("Page.navigate", { url: `${ORIGIN}/tools/video/stage.html` });
await sleep(1500);
await js(`stage.frameVisible(false)`);
await js(`stage.load(${q(`${ORIGIN}/#synth`)})`);
await sleep(1200);

// a few library patches with tags, so the Library scene has something in it
const seed = [
  ["103", ["pad", "classic"], "Read from 103"],
  ["405", ["pad", "glide"], "Read from 405"],
  ["212", ["pluck"], "Read from 212"],
  ["F15", ["bass", "favourite"], "Read from F15"],
].map(([label, tags, source]) => ({ b64: Buffer.from(all[slotIndex(parseSlotLabel(label as string)!)]!.data).toString("base64"), tags, source }));
await js(`(async () => {
  const w = stage.doc().defaultView;
  const db = await w.eval('import("/src/library/db.ts")');
  const t0 = Date.now() - 5 * 86400000;
  let i = 0;
  for (const s of ${q(seed)}) {
    const data = Uint8Array.from(atob(s.b64), (c) => c.charCodeAt(0));
    await db.putPatch(db.makePatch(data, s.source, { tags: s.tags, created: t0 + i * 3600000, updated: t0 + i++ * 3600000 }));
  }
})()`);

// audio, with a sync blip on the featured sound before the picture starts
startAudio();
await sleep(1500);
midi.sendMessage(Array.from(buildEditBufferDump(featured)));
await sleep(400);
const syncAt = now();
noteOn([84], 127);
await sleep(150);
noteOff([84]);
await sleep(1500);
allOff();

await page.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
await sleep(400);

try {
  mark("start");
  await js(`stage.card("title", true)`);
  await sleep(4600);
  await js(`stage.card("title", false); stage.frameVisible(true)`);
  await sleep(900);

  mark("connect");
  await caption("Connects over USB in one click", "Chrome, Edge or Opera. No drivers, nothing to install.");
  await sleep(700);
  await click({ sel: "#connect" }, { moveMs: 1100 });
  await waitFor(`d.querySelector("#device-chip").dataset.state === "on"`, 10000);
  await sleep(1700);

  mark("backup");
  await caption("Back up all 256 programs", "Saved in your library and downloaded as a .syx file");
  await sleep(500);
  await click({ sel: "button", text: "Back up all 256" });
  await sleep(2600);
  mark("cut-out");
  await waitFor(`Number(d.querySelector("#task-bar").getAttribute("aria-valuenow")) >= 93 || d.querySelector("#task").hidden`, 60000);
  mark("cut-in");
  await waitFor(`d.querySelector("#task").hidden`, 20000);
  await sleep(2000);

  mark("banks");
  await caption("Every bank, named like the panel", "Banks 1–9 and A–G, each program with its name");
  for (const b of ["4", "B", "9"]) {
    await click({ sel: ".bank-tab", text: b }, { moveMs: 600 });
    await sleep(1000);
  }
  await click({ sel: ".slot", text: FEATURED });
  await sleep(1300);

  mark("open");
  await caption("See any program on the panel", "Every knob, switch and LED where it sits on the TEO-5");
  await click({ sel: ".slot", text: FEATURED }, { moveMs: 200, double: true });
  await sleep(1200);
  await moveTo({ sel: '[data-param="osc1Pw"]' }, 1200);
  await sleep(500);
  await moveTo({ sel: '[data-param="env2Attack"]' }, 1200);
  await sleep(700);

  mark("live-start");
  await caption("Hear it without saving", "Sent to the synth’s edit buffer. Nothing is stored.");
  await click({ sel: "button", text: "Hear on synth" }, { moveMs: 900 });
  await sleep(350);
  const dm7 = [50, 57, 60, 65];
  const bb = [46, 57, 62, 65];
  const f = [53, 57, 60, 64];
  noteOn(dm7, 105);
  await sleep(950);
  noteOff(dm7);
  await sleep(120);
  noteOn(bb, 100);
  await sleep(950);
  noteOff(bb);
  await sleep(120);
  noteOn(f, 110);
  await sleep(1500);
  noteOff(f);
  await sleep(500);

  mark("edit");
  await caption("Edit live on the synth", "Turn a knob on screen and hear the TEO-5 follow");
  await click({ sel: "button", text: "Edit" }, { moveMs: 800 });
  await sleep(300);
  const knob = await js<{ x: number; y: number }>(`(() => { const r = stage.doc().querySelector('[data-param="cutoff"] svg').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await js(`stage.zoom(1.7, ${knob.x}, ${knob.y}, 960, 440)`);
  await sleep(1300);
  await moveTo({ sel: '[data-param="cutoff"] svg' }, 700);
  await sleep(200);
  noteOn(dm7, 105);
  await sleep(500);
  await drag([
    { dy: 70, ms: 1700 },
    { dy: 0, ms: 1700 },
  ]);
  await sleep(500);
  noteOff(dm7);
  await sleep(700);
  mark("live-end");
  await js("stage.unzoom()");
  await sleep(1200);

  mark("matrix");
  await caption("The mod matrix and hidden settings", "All 16 slots, plus every PROGRAM menu value");
  await click({ sel: ".panel-btn", text: "Matrix" });
  await sleep(2300);
  await click({ sel: "dialog button", text: "Close" });
  await sleep(300);
  await click({ sel: ".panel-btn", text: "Program settings" });
  await sleep(2300);
  await click({ sel: "dialog button", text: "Close" });
  await sleep(400);

  mark("seq");
  await caption("The step sequencer, on screen", "Chords, ties and rests, read straight from the program");
  await click({ sel: ".panel-btn", text: "Steps" });
  await sleep(1500);
  mark("seq-live-start");
  await click({ sel: "#sequence button", text: "Play on synth" }, { moveMs: 900 });
  const playAt = Date.now();
  await sleep(900);
  await caption("Draw notes and ties while it plays", "Click to add a note, drag to tie it. It plays when the playhead gets there.");
  await sleep(300);
  for (const p of SEQ_PLAN) {
    await moveTo(await cell(p.step, p.note), 650);
    await sleep(120);
    await js("stage.ring()");
    await dragX((await cell(p.step + p.span - 1, p.note)).x, 260 * p.span);
    await sleep(250);
  }
  // let the loop reach its end (32 steps at 100 BPM, 1/8 = 9.6 s), then stop
  await sleep(Math.max(0, playAt + 150 + 9600 + 350 - Date.now()));
  await click({ sel: "#sequence button", text: "Stop" }, { moveMs: 500 });
  await sleep(500);
  mark("seq-live-end");
  // back to the top, so the patch buttons aren't under the sticky top bar
  await js(`stage.doc().defaultView.scrollTo({ top: 0, behavior: "smooth" })`);
  await sleep(1100);
  if (process.env.REHEARSE) throw new Error("REHEARSE: stopped before the write scene (nothing was written)");

  mark("write");
  await caption("Writes you can undo", "The old program is saved first, and every write is read back to verify it");
  await click({ sel: "button", text: "Write to slot" });
  await sleep(600);
  await click({ sel: "dialog input[type=search]" }, { moveMs: 500 });
  await page.send("Input.insertText", { text: "G16" });
  await sleep(700);
  await click({ sel: "dialog .choice", text: "G16" }, { moveMs: 600 });
  await sleep(1600);
  await click({ sel: "dialog button", text: "Write program" }, { moveMs: 700 });
  await waitFor(`d.querySelector("#notice.good")`, 15000);
  await sleep(2200);

  mark("library");
  await caption("A library in your browser", "Patches with tags and notes, snapshots, and .syx import and export");
  await click({ sel: ".tabs a", text: "Library" });
  await sleep(1500);
  await moveTo({ sel: ".lib-row", text: "Before writing" }, 900);
  await sleep(1300);
  await moveTo({ sel: ".lib-row", text: "Full backup" }, 700);
  await sleep(1200);

  mark("booklet");
  await caption("Patch booklets you can print", "Step by step from the Basic Program, in the words on the panel");
  await click({ sel: ".tabs a", text: "Patch" });
  await sleep(900);
  await click({ sel: "button", text: "Booklet PDF" });
  await sleep(500);
  await js("stage.cursorHide()");
  await js(`stage.showPages(${q(PAGES)})`);
  await sleep(5600);
  await js("stage.hidePages()");

  mark("end");
  await caption(null);
  await js(`stage.frameVisible(false); stage.card("end", true)`);
  await sleep(6000);
  mark("stop");
} finally {
  allOff();
  await page.send("Page.stopScreencast").catch(() => {});
  await sleep(300);
  await stopAudio();
  writeFileSync(`${OUT}timeline.json`, JSON.stringify({ marks, frames, audioStarted, firstBuffer, syncAt }, null, 1));
  midi.closePort();
  page.close();
  browser.close();
  chrome.kill();
  console.log(`${frames.length} frames; timeline written`);
}

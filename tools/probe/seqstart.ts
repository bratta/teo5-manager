/**
 * Remote sequencer start probe (edit buffer only; it is restored afterwards).
 *
 * Loads a loud 16-step sequence, records the synth's audio (UltraLite
 * inputs 9/10) and tries each way of starting the sequencer over MIDI:
 * MIDI Start, Start + 24 ppqn clock, Continue, NRPN 4188 and CC 90. A MIDI
 * note-on comes first as a check that the audio path works. Prints the audio
 * level and any MIDI the synth sent back for each window.
 *
 *   npx tsx tools/probe/seqstart.ts
 *
 * On OS 1.0.0 (2026-12-06) only the note-on was heard, with MIDI Param
 * Receive set to NRPN and to CC. Re-run after an OS update. See seq.ts.
 */
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { Input } from "@julusian/midi";
import { BASIC_PROGRAM } from "../../src/booklet/basic-program";
import { request } from "../../src/midi/link";
import { buildEditBufferDump, CMD, kind, nrpn, parseProgramDump, requestEditBuffer } from "../../src/protocol/teo5";
import { clearSequence, setSeqLength, setStepNotes } from "../../src/sequence";
import { openNodeLink } from "./node-link";

const out = (name: string) => new URL(`./out/${name}`, import.meta.url).pathname;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const link = openNodeLink();

// second input: log everything the synth sends except sysex/active sensing
const mon = new Input();
for (let i = 0; i < mon.getPortCount(); i++) if (/teo-?5/i.test(mon.getPortName(i))) { mon.openPort(i); break; }
mon.ignoreTypes(true, false, true);
const t0 = performance.now();
const events: { t: number; msg: number[] }[] = [];
mon.on("message", (_dt: number, msg: number[]) => events.push({ t: performance.now() - t0, msg }));

const read = async () => {
  const m = await request(link, requestEditBuffer(), (x: Uint8Array) => kind(x) === CMD.editBufferData, 3000);
  if (!m) throw new Error("no edit buffer reply");
  return parseProgramDump(m)!.data as Uint8Array;
};
const original = await read();
writeFileSync(out("editbuffer-before-seqstart.syx"), buildEditBufferDump(original));

const marks: { t: number; label: string }[] = [];
const mark = (label: string) => { marks.push({ t: performance.now() - t0, label }); console.log(`${((performance.now() - t0) / 1000).toFixed(2)} s  ${label}`); };
const send = (b: number[] | Uint8Array) => link.send(Uint8Array.from(b));
let clockTimer: NodeJS.Timeout | null = null;
const clockOn = () => { clockTimer = setInterval(() => send([0xf8]), 60000 / 120 / 24); };
const clockOff = () => { if (clockTimer) clearInterval(clockTimer); clockTimer = null; };

const wav = out("seqstart.wav");
try {
  const d = BASIC_PROGRAM.slice();
  clearSequence(d);
  setSeqLength(d, 16);
  for (let s = 0; s < 16; s += 2) setStepNotes(d, s, [{ note: 60 + (s % 8), vel: 120 }]);
  Object.assign(d, { 157: 120, 158: 4, 82: 0, 84: 0, 86: 127, 88: 0, 183: 0 });
  send(buildEditBufferDump(d));
  await sleep(400);
  const back = await read();
  console.log("test sequence loaded:", d.subarray(188, 910).every((b: number, i: number) => b === back[188 + i]));

  const cap = spawn(new URL("../video/out/capture", import.meta.url).pathname, [wav, "9"], { stdio: ["pipe", "ignore", "pipe"] });
  await new Promise<void>((r) => cap.stderr!.on("data", (b: Buffer) => b.toString().includes("first-buffer") && r()));
  mark("capture start");
  const capStart = performance.now() - t0;

  mark("baseline"); await sleep(2000);
  mark("CONTROL: note on C4"); send([0x90, 60, 110]); await sleep(1000);
  mark("note off"); send([0x80, 60, 0]); await sleep(1500);
  mark("MIDI Start (FA)"); send([0xfa]); await sleep(3000);
  mark("MIDI Stop (FC)"); send([0xfc]); await sleep(1500);
  mark("MIDI Start + clock 120 BPM"); clockOn(); send([0xfa]); await sleep(3000);
  mark("MIDI Stop (clock continues)"); send([0xfc]); await sleep(1500);
  mark("clock off"); clockOff(); await sleep(1000);
  mark("MIDI Continue (FB)"); send([0xfb]); await sleep(2500);
  mark("MIDI Stop"); send([0xfc]); await sleep(1500);
  mark("NRPN 4188 = 1"); send(nrpn(0, 4188, 1)); await sleep(3000);
  mark("NRPN 4188 = 0"); send(nrpn(0, 4188, 0)); await sleep(1500);
  mark("CC 90 = 127"); send([0xb0, 90, 127]); await sleep(3000);
  mark("CC 90 = 0"); send([0xb0, 90, 0]); await sleep(1500);
  mark("CC 90 = 1"); send([0xb0, 90, 1]); await sleep(3000);
  mark("CC 90 = 0"); send([0xb0, 90, 0]); await sleep(1500);
  mark("end");
  cap.stdin!.end("q\n");
  await new Promise((r) => cap.on("exit", r));
  writeFileSync(out("seqstart-marks.json"), JSON.stringify({ capStart, marks, events }));
} finally {
  clockOff();
  send([0xfc]);
  send(nrpn(0, 4188, 0));
  send(buildEditBufferDump(original));
  await sleep(400);
  console.log("edit buffer restored:", (await read()).every((b, i) => b === original[i]));
  mon.closePort();
  link.close();
}

// analysis: RMS per marked window
const buf = readFileSync(wav);
let o = 12, rate = 48000, ch = 2, data: Float32Array | null = null;
while (o + 8 <= buf.length) {
  const id = buf.toString("ascii", o, o + 4), size = buf.readUInt32LE(o + 4);
  if (id === "fmt ") (ch = buf.readUInt16LE(o + 10)), (rate = buf.readUInt32LE(o + 12));
  if (id === "data") data = new Float32Array(buf.buffer.slice(buf.byteOffset + o + 8, buf.byteOffset + o + 8 + size));
  o += 8 + size + (size & 1);
}
const { capStart, marks: M, events: E } = JSON.parse(readFileSync(out("seqstart-marks.json"), "utf8"));
const n = data!.length / ch;
const rms = (a: number, b: number) => {
  const i0 = Math.max(0, Math.round(((a - capStart) / 1000) * rate)), i1 = Math.min(n, Math.round(((b - capStart) / 1000) * rate));
  let e = 0;
  for (let i = i0; i < i1; i++) e += (data![i * ch]! + data![i * ch + 1]!) ** 2;
  return Math.sqrt(e / Math.max(1, i1 - i0));
};
console.log("\nwindow                          audio RMS   MIDI from synth");
for (let k = 1; k < M.length - 1; k++) {
  const a = M[k].t, b = M[k + 1].t;
  const ev = E.filter((x: { t: number }) => x.t >= a && x.t < b);
  const summary: Record<string, number> = {};
  for (const x of ev) { const key = x.msg[0] === 0xf8 ? "clock" : x.msg.map((v: number) => v.toString(16).padStart(2, "0")).join(" ").slice(0, 8); summary[key] = (summary[key] ?? 0) + 1; }
  console.log(`${M[k].label.padEnd(32)}${rms(a, b).toFixed(4).padStart(8)}   ${JSON.stringify(summary)}`);
}

/**
 * Sequencer probe (edit buffer only; it is restored afterwards).
 *
 * Loads a test sequence on a plain Basic Program sound, then records the
 * synth's audio (UltraLite inputs 9/10) while you press PLAY on the TEO-5,
 * and prints level and pitch per 50 ms. Used to check how the synth's own
 * sequencer plays ties and the odd cases found in factory programs.
 *
 *   npx tsx tools/probe/seq.ts [seconds=8] [ties|drone]
 *
 * "drone" holds C3 on voice 1 for steps 1-8 while voice 0 plays a melody on
 * every other step, then repeats the melody with an untied C3 as a control.
 *
 * On OS 1.0.0 the sequencer could not be started remotely: NRPN 4188
 * ("Seq Play/Stop"), CC 90 and MIDI Start all did nothing (MIDI Param
 * Receive = NRPN, default clock settings). Hence the PLAY button.
 * Re-checked 2026-12-06 after the clock globals were changed so the
 * sequencer plays from the panel: MIDI Start, Start + 24 ppqn clock,
 * Continue, NRPN 4188 and CC 90 (127 and 1) still gave silence, while a
 * MIDI note-on in the same run was heard. The synth sent no MIDI back.
 * Repeated with MIDI Param Receive = CC (CC 63 and CC 24 did change the
 * edit buffer): CC 90 still did nothing, and CC 90/91 change no stored byte.
 * The re-test is tools/probe/seqstart.ts.
 */
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { BASIC_PROGRAM } from "../../src/booklet/basic-program";
import { request } from "../../src/midi/link";
import { buildEditBufferDump, CMD, kind, parseProgramDump, requestEditBuffer } from "../../src/protocol/teo5";
import { clearSequence, setSeqLength, setStepNotes, VOICES } from "../../src/sequence";
import { openNodeLink } from "./node-link";

const TIE = 230;
const setTie = (d: Uint8Array, s: number, voices: boolean[]) =>
  voices.forEach((on, v) => {
    const i = TIE + v * 8 + (s >> 3);
    d[i] = on ? d[i]! | (1 << (s & 7)) : d[i]! & ~(1 << (s & 7));
  });
const ALL = Array<boolean>(VOICES).fill(true);
const V0 = [true, false, false, false, false];

/** 16 steps at 60 BPM, 1/16 = 250 ms a step. */
function testProgram(which: string): Uint8Array {
  const d = BASIC_PROGRAM.slice();
  clearSequence(d);
  setSeqLength(d, 16);
  const n = (note: number, vel = 100) => ({ note, vel });
  setStepNotes(d, 0, [n(60)]); setTie(d, 0, ALL); //   0-1  C4 tied (expect 500 ms)
  setStepNotes(d, 2, [n(62)]); //                       2    D4, then 3 is a rest
  setStepNotes(d, 4, [n(64), n(67)]); setTie(d, 4, V0); // 4-5 E4+G4, only voice 0 tied: does G4 stop after one step?
  setStepNotes(d, 6, [n(65)]); setTie(d, 6, ALL); //    6    F4 tied into...
  setStepNotes(d, 7, [n(0)]); //                        7    ...an active note 0 (as in "CollapseArp TSG")
  setStepNotes(d, 8, [n(69)]); setTie(d, 8, ALL); //    8    A4 tied into a new note B4: legato or retrigger?
  setStepNotes(d, 9, [n(71)]);
  setTie(d, 10, ALL); //                                10   a tie bit on a rest
  setStepNotes(d, 12, [n(72, 30)]); //                  12-13 C5 soft, then loud
  setStepNotes(d, 13, [n(72, 120)]);
  setStepNotes(d, 14, [n(74)]); setTie(d, 15, ALL); //  15   tie bit on the last step: wraps to step 0?
  if (which === "drone") {
    clearSequence(d);
    const melody = [64, 67, 69, 72];
    for (const half of [0, 8]) {
      melody.forEach((m, i) => setStepNotes(d, half + i * 2, half + i * 2 === half ? [n(m), n(48)] : [n(m)])); // C3 on voice 1 at the start
    }
    for (let s = 0; s < 7; s++) setTie(d, s, [false, true, false, false, false]); // voice 1 holds steps 0-7
  }
  // dry sound, fast amp envelope, 60 BPM at 1/16, no glide/unison/arp
  Object.assign(d, { 157: 60, 158: 4, 82: 0, 84: 0, 86: 127, 88: 0, 42: 0, 50: 0, 31: 0, 97: 0, 183: 0 });
  return d;
}

/** Level of one frequency (Goertzel), for following a note under others. */
function tone(x: Float32Array, start: number, len: number, freq: number, rate: number) {
  const k = 2 * Math.cos((2 * Math.PI * freq) / rate);
  let s1 = 0, s2 = 0;
  for (let i = 0; i < len; i++) {
    const s0 = x[start + i]! + k * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return Math.sqrt(s1 * s1 + s2 * s2 - k * s1 * s2) / len;
}

function analyse(path: string) {
  const buf = readFileSync(path);
  let o = 12, rate = 48000, ch = 2, data: Float32Array | null = null;
  while (o + 8 <= buf.length) {
    const id = buf.toString("ascii", o, o + 4), size = buf.readUInt32LE(o + 4);
    if (id === "fmt ") (ch = buf.readUInt16LE(o + 10)), (rate = buf.readUInt32LE(o + 12));
    if (id === "data") data = new Float32Array(buf.buffer.slice(buf.byteOffset + o + 8, buf.byteOffset + o + 8 + size));
    o += 8 + size + (size & 1);
  }
  if (!data) return console.log("no audio data");
  const mono = new Float32Array(data.length / ch);
  for (let i = 0; i < mono.length; i++) mono[i] = data[i * ch]! + data[i * ch + 1]!;
  const frame = Math.round(rate * 0.05);
  let first = -1;
  for (let f = 0; f + frame * 2 < mono.length; f += frame) {
    let e = 0;
    for (let i = 0; i < frame; i++) e += mono[f + i]! ** 2;
    const rms = Math.sqrt(e / frame);
    if (first < 0 && rms > 0.01) first = f;
    if (first < 0) continue;
    let pitch = "";
    if (rms > 0.01) {
      let best = 0, lag = 0;
      for (let L = Math.floor(rate / 1000); L < rate / 40; L++) {
        let c = 0;
        for (let i = 0; i < frame; i++) c += mono[f + i]! * mono[f + i + L]!;
        if (c > best) (best = c), (lag = L);
      }
      pitch = (69 + 12 * Math.log2(rate / lag / 440)).toFixed(1);
    }
    const ms = ((f - first) / rate) * 1000;
    const c3 = tone(mono, f, frame, 130.81, rate);
    console.log(`${ms.toFixed(0).padStart(6)} ms  step ${String(Math.floor(ms / 250) % 16).padStart(2)}  ${"#".repeat(Math.min(40, Math.round(rms * 200))).padEnd(40)} ${pitch.padStart(5)}  C3 ${"=".repeat(Math.min(30, Math.round(c3 * 300)))}`);
  }
}

const seconds = +(process.argv[2] ?? 8);
const which = process.argv[3] ?? "ties";
const link = openNodeLink();
const read = async () => {
  const msg = await request(link, requestEditBuffer(), (m) => kind(m) === CMD.editBufferData, 3000);
  if (!msg) throw new Error("no edit buffer reply");
  return parseProgramDump(msg)!.data;
};
const original = await read();
writeFileSync(new URL("./out/editbuffer-before-seq.syx", import.meta.url), buildEditBufferDump(original));
const wav = new URL("./out/seq-probe.wav", import.meta.url).pathname;
try {
  const test = testProgram(which);
  link.send(buildEditBufferDump(test));
  await new Promise((r) => setTimeout(r, 400));
  const back = await read();
  console.log("test sequence loaded:", test.subarray(188, 910).every((b, i) => b === back[188 + i]));
  const cap = spawn(new URL("../video/out/capture", import.meta.url).pathname, [wav, "9"], { stdio: ["pipe", "ignore", "pipe"] });
  await new Promise<void>((r) => cap.stderr!.on("data", (b: Buffer) => b.toString().includes("first-buffer") && r()));
  console.log(`Press PLAY on the TEO-5 now. Recording for ${seconds} s…`);
  await new Promise((r) => setTimeout(r, seconds * 1000));
  cap.stdin!.end("q\n");
  await new Promise((r) => cap.on("exit", r));
  console.log("Press PLAY again to stop the sequencer.");
} finally {
  link.send(buildEditBufferDump(original));
  await new Promise((r) => setTimeout(r, 400));
  console.log("edit buffer restored:", (await read()).every((b, i) => b === original[i]));
  link.close();
}
analyse(wav);

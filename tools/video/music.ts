/** Records the music bed: slow chords on 103 OB-X Pad, from the UltraLite-mk5 inputs 9/10. */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { Output } from "@julusian/midi";
import { splitSysex } from "../../src/library/syx";
import { buildEditBufferDump, parseProgramDump } from "../../src/protocol/teo5";
import { parseSlotLabel, slotIndex } from "../../src/slots";

const OUT = new URL("./out/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const all = splitSysex(new Uint8Array(readFileSync(new URL("../probe/out/all.syx", import.meta.url)))).map((m) => parseProgramDump(m)!);
const midi = new Output();
midi.openPort(Array.from({ length: midi.getPortCount() }, (_, i) => midi.getPortName(i)).findIndex((n) => /teo/i.test(n)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

midi.sendMessage(Array.from(buildEditBufferDump(all[slotIndex(parseSlotLabel("103")!)]!.data)));
await sleep(500);

const bar = (4 * 60000) / 95;
// Dm9, Bbmaj7, Fmaj7/A, Csus2 ... Dm(add9): at most 5 voices, a gap before each change
const chords = [
  [38, 57, 60, 64, 65],
  [34, 53, 57, 62, 65],
  [33, 53, 57, 60, 64],
  [36, 55, 60, 62, 67],
  [38, 53, 57, 62, 64],
];
const rec = spawn(`${OUT}capture`, [`${OUT}music.wav`, "9"], { stdio: ["pipe", "inherit", "inherit"] });
await sleep(1000);
for (const [i, c] of chords.entries()) {
  c.forEach((n, k) => setTimeout(() => midi.sendMessage([0x90, n, 84 + k * 4]), k * 70));
  await sleep(i === chords.length - 1 ? 3 * bar : 2 * bar - 60);
  c.forEach((n) => midi.sendMessage([0x80, n, 0]));
  await sleep(60);
}
await sleep(4000);
midi.sendMessage([0xb0, 123, 0]);
rec.stdin!.write("q\n");
await new Promise((r) => rec.on("exit", r));
midi.closePort();
console.log(`${OUT}music.wav`);

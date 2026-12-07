/**
 * After recording: put G16 and the edit buffer back as prepare.ts saved them
 * (falling back to the 2026-12-05 probe backup and the checked-in edit
 * buffer if prepare.ts wasn't run), and verify G16 by reading it back.
 */
import { existsSync, readFileSync } from "node:fs";
import { openNodeLink } from "../probe/node-link";
import { splitSysex } from "../../src/library/syx";
import { parseProgramDump } from "../../src/protocol/teo5";
import { readSlot, sendEditBuffer, writeSlot } from "../../src/transfer";
import { readName } from "../../src/patch";
import { slotIndex } from "../../src/slots";

const first = (url: URL) => parseProgramDump(splitSysex(new Uint8Array(readFileSync(url)))[0]!)!.data;
const saved = (name: string) => new URL(`./out/${name}`, import.meta.url);
const g16 = { bank: 15, program: 15 };
const original = existsSync(saved("g16-before-video.syx"))
  ? first(saved("g16-before-video.syx"))
  : splitSysex(new Uint8Array(readFileSync(new URL("../probe/out/all.syx", import.meta.url)))).map((m) => parseProgramDump(m)!)[slotIndex(g16)]!.data;
const eb = first(existsSync(saved("editbuffer-before-video.syx")) ? saved("editbuffer-before-video.syx") : new URL("./editbuffer-before-video.syx", import.meta.url));

const link = openNodeLink();
try {
  await writeSlot(link, g16, original);
  const back = await readSlot(link, g16);
  const same = back.length === original.length && back.every((b, i) => b === original[i]);
  console.log(`G16 ${same ? "restored and verified" : "MISMATCH"}: ${readName(back)}`);
  sendEditBuffer(link, eb);
  console.log(`edit buffer restored: ${readName(eb)}`);
} finally {
  link.close();
}

/**
 * Before recording: save what record.ts will change on the synth, so
 * restore.ts can put it back exactly as it was today.
 *   out/editbuffer-before-video.syx   the current sound
 *   out/g16-before-video.syx          program G16 (the "safe writes" scene writes there)
 * Read-only on the synth.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { openNodeLink } from "../probe/node-link";
import { readName } from "../../src/patch";
import { buildEditBufferDump, buildProgramDump } from "../../src/protocol/teo5";
import { readEditBuffer, readSlot } from "../../src/transfer";

const OUT = new URL("./out/", import.meta.url);
mkdirSync(OUT, { recursive: true });
const link = openNodeLink();
try {
  const eb = await readEditBuffer(link);
  writeFileSync(new URL("editbuffer-before-video.syx", OUT), buildEditBufferDump(eb));
  console.log(`edit buffer saved: ${readName(eb)}`);
  const g16 = await readSlot(link, { bank: 15, program: 15 });
  writeFileSync(new URL("g16-before-video.syx", OUT), buildProgramDump(15, 15, g16));
  console.log(`G16 saved: ${readName(g16)}`);
} finally {
  link.close();
}

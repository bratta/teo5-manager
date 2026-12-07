/**
 * Renders the booklet pages the video fans out: the featured program with the
 * sequencer scene's edits, as tools/video/out/pages/p-N.png (110 dpi).
 *   npx tsx tools/video/pages.ts
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { buildBooklet } from "../../src/booklet/booklet";
import { splitSysex } from "../../src/library/syx";
import { parseProgramDump } from "../../src/protocol/teo5";
import { parseSlotLabel, slotIndex } from "../../src/slots";
import { applyPlan } from "./seq-plan";

const OUT = new URL("./out/pages/", import.meta.url).pathname;
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const all = splitSysex(new Uint8Array(readFileSync(new URL("../probe/out/all.syx", import.meta.url)))).map((m) => parseProgramDump(m)!);
const data = all[slotIndex(parseSlotLabel("906")!)]!.data.slice();
applyPlan(data);
const pdf = await buildBooklet(data, { source: "Read from synth", slot: { bank: 15, program: 15 } });
writeFileSync(`${OUT}booklet.pdf`, pdf);
execFileSync("pdftoppm", ["-r", "110", "-png", `${OUT}booklet.pdf`, `${OUT}p`]);
console.log(execFileSync("ls", [OUT], { encoding: "utf8" }));

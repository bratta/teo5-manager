/** Write booklet PDFs for a few programs in out/all.syx: npx tsx tools/probe/booklet.ts [index…] */
import { readFileSync, writeFileSync } from "node:fs";
import { buildBooklet } from "../../src/booklet/booklet";
import { splitSysex } from "../../src/library/syx";
import { parseProgramDump } from "../../src/protocol/teo5";

const all = splitSysex(new Uint8Array(readFileSync(new URL("./out/all.syx", import.meta.url)))).map((m) => parseProgramDump(m)!);
for (const i of (process.argv.slice(2).length ? process.argv.slice(2) : ["0"]).map(Number)) {
  const p = all[i]!;
  const pdf = await buildBooklet(p.data, { source: "Read from synth", slot: p.slot });
  writeFileSync(new URL(`./out/booklet-${i}.pdf`, import.meta.url), pdf);
  console.log(`out/booklet-${i}.pdf`);
}

/** Offline analysis of out/all.syx. Usage: npx tsx tools/probe/analyze.ts <command> */
import { readFileSync } from "node:fs";
import { parseProgramDump } from "../../src/protocol/teo5";
import { splitSysex } from "../../src/library/syx";

const progs = splitSysex(new Uint8Array(readFileSync(new URL("./out/all.syx", import.meta.url)))).map((m) => parseProgramDump(m)!);
const cmd = process.argv[2] ?? "ascii";

if (cmd === "ascii") {
  // printable runs of length >= 4 in each program
  const offsets = new Map<number, number>();
  progs.slice(0, 256).forEach((p, i) => {
    const runs: string[] = [];
    let s = -1;
    for (let k = 0; k <= p.data.length; k++) {
      const b = p.data[k] ?? 0;
      const printable = b >= 0x20 && b < 0x7f;
      if (printable && s < 0) s = k;
      if (!printable && s >= 0) {
        if (k - s >= 4) {
          runs.push(`@${s}:"${String.fromCharCode(...p.data.subarray(s, k))}"`);
          offsets.set(s, (offsets.get(s) ?? 0) + 1);
        }
        s = -1;
      }
    }
    if (i < 20) console.log(`${p.slot!.bank}/${p.slot!.program}: ${runs.join(" ").slice(0, 200)}`);
  });
  console.log("most common run offsets:", [...offsets].sort((a, b) => b[1] - a[1]).slice(0, 10));
}

if (cmd === "variance") {
  // how many distinct values each byte offset takes across all programs
  const n = progs[0]!.data.length;
  const distinct: number[] = [];
  for (let o = 0; o < n; o++) distinct.push(new Set(progs.map((p) => p.data[o])).size);
  const used = distinct.map((d, o) => [o, d] as const).filter(([, d]) => d > 1);
  console.log(`${used.length} of ${n} offsets vary; last varying offset ${used.at(-1)?.[0]}`);
  console.log(used.filter(([o]) => o < 400).map(([o, d]) => `${o}:${d}`).join(" "));
}

if (cmd === "ranges") {
  const { PARAMS } = await import("../../src/protocol/params");
  const { readParam } = await import("../../src/patch");
  for (const def of PARAMS) {
    const vals = progs.map((p) => readParam(p.data, def));
    const max = Math.max(...vals);
    const min = Math.min(...vals);
    if (max > def.max || def.kind === "enum" || def.nrpn === 0) {
      const hist = [...new Set(vals)].sort((a, b) => a - b);
      console.log(`${def.nrpn} ${def.id}: ${min}..${max} (doc max ${def.max})${def.kind === "enum" ? ` used: ${hist.join(",")}` : ""}`);
    }
  }
}

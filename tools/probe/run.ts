/**
 * Probe scripts against a connected TEO-5. Usage: npm run probe -- <command> [args]
 * Read-only unless a command says otherwise.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { hex } from "../../src/protocol/bytes";
import { pack } from "../../src/protocol/pack";
import { buildEditBufferDump, buildProgramDump, CMD, kind, nrpn, parseGlobals, parseProgramDump, requestEditBuffer, requestGlobals, requestProgram } from "../../src/protocol/teo5";
import { PARAMS } from "../../src/protocol/params";
import { handshake, request, type SysexLink } from "../../src/midi/link";
import { openNodeLink } from "./node-link";

const OUT = new URL("./out/", import.meta.url);
mkdirSync(OUT, { recursive: true });
const save = (name: string, data: Uint8Array | string) => writeFileSync(new URL(name, OUT), data);

async function editBuffer(link: SysexLink) {
  const t0 = performance.now();
  const msg = await request(link, requestEditBuffer(), (m) => kind(m) === CMD.editBufferData, 3000);
  return { msg, ms: performance.now() - t0 };
}

const commands: Record<string, (link: SysexLink, args: string[]) => Promise<void>> = {
  async identify(link) {
    const id = await handshake(link);
    console.log("identity:", id);
    const g = await request(link, requestGlobals(), (m) => kind(m) === CMD.globalData);
    if (!g) return console.log("no globals reply (check MIDI SysEx = On, SysEx Cable = USB)");
    save("globals.syx", g);
    console.log(`globals: ${g.length} bytes`, parseGlobals(g));
  },

  async codec(link) {
    const { msg, ms } = await editBuffer(link);
    if (!msg) return console.log("no edit buffer reply");
    save("editbuffer.syx", msg);
    const dump = parseProgramDump(msg)!;
    const body = msg.subarray(4, -1);
    const repacked = pack(dump.data);
    console.log(`edit buffer: ${msg.length} bytes total, ${body.length} packed, ${dump.data.length} unpacked, ${ms.toFixed(0)} ms`);
    console.log("repack identical:", repacked.length === body.length && repacked.every((b, i) => b === body[i]));
    console.log("first 64 unpacked:", hex(dump.data.subarray(0, 64)));
  },

  async sweep(link) {
    const progs = [0, 1, 15, 16, 31, 32, 63, 64, 99, 100, 127];
    for (let bank = 0; bank < 16; bank++) {
      const row: string[] = [];
      for (const p of progs) {
        const msg = await request(link, requestProgram(bank, p), (m) => kind(m) === CMD.programData, 700);
        const d = msg && parseProgramDump(msg);
        row.push(d ? `${p}:ok(${d.slot!.bank}/${d.slot!.program},${d.data.length})` : `${p}:-`);
      }
      console.log(`bank ${bank}: ${row.join(" ")}`);
    }
  },

  /** Read all 256 slots into out/all.syx (one Program Data message per slot). */
  async all(link) {
    const parts: Uint8Array[] = [];
    const t0 = performance.now();
    for (let bank = 0; bank < 16; bank++)
      for (let p = 0; p < 16; p++) {
        const msg = await request(link, requestProgram(bank, p), (m) => kind(m) === CMD.programData, 2000);
        if (!msg) throw new Error(`no reply for ${bank}/${p}`);
        parts.push(msg);
      }
    save("all.syx", Uint8Array.from(parts.flatMap((m) => [...m])));
    console.log(`read ${parts.length} programs in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  },

  /** Edit buffer only: set NRPN <param> to each value and report which bytes change. */
  async nrpn(link, [param = "15", ...values]) {
    const base = (await editBuffer(link)).msg;
    if (!base) return console.log("no edit buffer reply");
    const before = parseProgramDump(base)!.data;
    for (const v of values.length ? values : ["0", "127"]) {
      link.send(nrpn(0, +param, +v));
      await new Promise((r) => setTimeout(r, 40));
      const after = parseProgramDump((await editBuffer(link)).msg!)!.data;
      const diffs = [...after].flatMap((b, i) => (b !== before[i] ? [`${i}:${before[i]}->${b}`] : []));
      console.log(`NRPN ${param}=${v}: ${diffs.join(" ") || "no change"}`);
    }
    link.send(buildEditBufferDump(before));
    await new Promise((r) => setTimeout(r, 100));
    const restored = parseProgramDump((await editBuffer(link)).msg!)!.data;
    console.log("edit buffer restored:", restored.every((b, i) => b === before[i]));
  },

  /**
   * Edit buffer only: for every program parameter, set 0, max and a mid value by
   * NRPN and record which bytes change. Restores the edit buffer after each one.
   */
  async layout(link) {
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const read = async () => parseProgramDump((await editBuffer(link)).msg!)!.data;
    const before = await read();
    const result: { nrpn: number; id: string; values: Record<number, Record<number, number>> }[] = [];
    for (const def of PARAMS) {
      const values: Record<number, Record<number, number>> = {};
      for (const v of [...new Set([0, def.max, Math.floor(def.max * 0.55)])]) {
        link.send(nrpn(0, def.nrpn, v));
        await sleep(30);
        const after = await read();
        const diff: Record<number, number> = {};
        after.forEach((b, i) => {
          if (b !== before[i]) diff[i] = b;
        });
        values[v] = diff;
      }
      result.push({ nrpn: def.nrpn, id: def.id, values });
      const offsets = [...new Set(Object.values(values).flatMap((d) => Object.keys(d).map(Number)))];
      console.log(`${def.nrpn} ${def.id}: offsets [${offsets.join(",")}] ${JSON.stringify(values)}`);
      link.send(buildEditBufferDump(before));
      await sleep(60);
    }
    save("layout.json", JSON.stringify({ baseline: [...before], result }, null, 1));
    const restored = await read();
    console.log("edit buffer restored:", restored.every((b, i) => b === before[i]));
  },

  /** Read the edit buffer as the Basic Program baseline (user loads it first). */
  async basic(link) {
    const { msg } = await editBuffer(link);
    if (!msg) return console.log("no edit buffer reply");
    save("basic.syx", msg);
    const data = parseProgramDump(msg)!.data;
    console.log(`basic program saved; name "${String.fromCharCode(...data.subarray(159, 179)).trimEnd()}"`);
  },

  /**
   * WRITES TO MEMORY (only with Tim's OK): copy program <src> into slot <bank/prog>,
   * verify by reading back, then restore the slot's original contents.
   */
  async writetest(link, [srcBank = "0", srcProg = "0", bank = "15", prog = "15"]) {
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const read = async (b: number, p: number) => {
      const m = await request(link, requestProgram(b, p), (x) => kind(x) === CMD.programData, 3000);
      return m && parseProgramDump(m)!.data;
    };
    const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
    const original = await read(+bank, +prog);
    const source = await read(+srcBank, +srcProg);
    if (!original || !source) return console.log("could not read slots");
    save(`writetest-original-${bank}-${prog}.syx`, buildProgramDump(+bank, +prog, original));
    for (const [label, data] of [["copy", source], ["restore", original]] as const) {
      const t0 = performance.now();
      link.send(buildProgramDump(+bank, +prog, data));
      let ok = false;
      for (let i = 0; i < 20 && !ok; i++) {
        await sleep(i === 0 ? 50 : 100);
        const back = await read(+bank, +prog);
        ok = !!back && same(back, data);
      }
      console.log(`${label}: ${ok ? "verified" : "NOT verified"} after ${(performance.now() - t0).toFixed(0)} ms`);
      if (!ok) return;
    }
  },

  async slot(link, [bank = "0", prog = "0"]) {
    const t0 = performance.now();
    const msg = await request(link, requestProgram(+bank, +prog), (m) => kind(m) === CMD.programData, 3000);
    if (!msg) return console.log(`no reply for bank ${bank} program ${prog}`);
    const dump = parseProgramDump(msg)!;
    save(`prog-${bank}-${prog}.syx`, msg);
    console.log(`bank ${bank} prog ${prog}: ${msg.length} bytes, header slot`, dump.slot, `${(performance.now() - t0).toFixed(0)} ms`);
  },
};

const [cmd = "identify", ...args] = process.argv.slice(2);
const run = commands[cmd];
if (!run) {
  console.log(`commands: ${Object.keys(commands).join(", ")}`);
  process.exit(1);
}
const link = openNodeLink();
console.log(`port: ${link.name}`);
try {
  await run(link, args);
} finally {
  link.close();
}

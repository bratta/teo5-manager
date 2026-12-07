import type { SysexLink } from "../src/midi/link";
import { buildEditBufferDump, buildProgramDump, CMD, IDENTITY_QUERY, kind, parseProgramDump } from "../src/protocol/teo5";

/** In-memory TEO-5 that answers requests like the real one (OS 1.0.0). */
export class FakeTeo5 implements SysexLink {
  readonly name = "Fake TEO-5";
  slots: Uint8Array<ArrayBufferLike>[] = Array.from({ length: 256 }, (_, i) => Uint8Array.from({ length: 4102 }, (_, k) => (i + k) & 0xff));
  editBuffer: Uint8Array<ArrayBufferLike> = new Uint8Array(4102);
  sent: Uint8Array[] = [];
  /** Requests to ignore before answering again (simulates a dropped reply). */
  dropNext = 0;
  /** Writes are only visible after this many read requests (simulates flash latency). */
  writeLatencyReads = 0;
  failWrites = false;
  private pending: { index: number; data: Uint8Array; reads: number }[] = [];
  private outbox: Uint8Array[] = [];

  send(msg: Uint8Array) {
    this.sent.push(msg);
    if (msg.length === IDENTITY_QUERY.length && msg.every((b, i) => b === IDENTITY_QUERY[i])) {
      this.outbox.push(Uint8Array.of(0xf0, 0x7e, 0, 6, 2, 0x10, 0x5a, 1, 0, 0, 1, 0, 0, 0xf7));
      return;
    }
    const k = kind(msg);
    if (k === CMD.requestProgram) {
      if (this.dropNext > 0) return void this.dropNext--;
      const index = (msg[4] ?? 0) * 16 + (msg[5] ?? 0);
      for (const p of this.pending) p.reads++;
      this.pending = this.pending.filter((p) => {
        if (p.reads <= this.writeLatencyReads) return true;
        this.slots[p.index] = p.data;
        return false;
      });
      this.outbox.push(buildProgramDump(msg[4] ?? 0, msg[5] ?? 0, this.slots[index]!));
    } else if (k === CMD.requestEditBuffer) {
      this.outbox.push(buildEditBufferDump(this.editBuffer));
    } else if (k === CMD.programData && !this.failWrites) {
      const d = parseProgramDump(msg)!;
      this.pending.push({ index: d.slot!.bank * 16 + d.slot!.program, data: d.data, reads: 0 });
      if (this.writeLatencyReads === 0) this.pending.forEach((p) => (p.reads = 1));
    } else if (k === CMD.editBufferData) {
      this.editBuffer = parseProgramDump(msg)!.data;
    }
  }

  async receive() {
    return this.outbox.shift() ?? null;
  }

  drain() {
    this.outbox = [];
  }

  close() {}
}

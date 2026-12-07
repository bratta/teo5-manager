import { describe, expect, it } from "vitest";
import { readSlot, readSlots, safeWrite, sendEditBuffer, readEditBuffer, TransferError } from "../src/transfer";
import { bankSlots } from "../src/slots";
import { FakeTeo5 } from "./fake-teo5";

const FAST = { timeoutMs: 5, pollMs: 0, retries: 2, verifyAttempts: 5 };

describe("transfer", () => {
  it("reads a whole bank in order with progress", async () => {
    const synth = new FakeTeo5();
    const seen: number[] = [];
    const out = await readSlots(synth, bankSlots(2), { ...FAST, onProgress: (d) => seen.push(d) });
    expect(out.map((o) => o.data)).toEqual(synth.slots.slice(32, 48));
    expect(seen).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
  });

  it("retries a dropped reply", async () => {
    const synth = new FakeTeo5();
    synth.dropNext = 2;
    expect(await readSlot(synth, { bank: 0, program: 3 }, FAST)).toEqual(synth.slots[3]);
  });

  it("gives up with a helpful error when the synth stays silent", async () => {
    const synth = new FakeTeo5();
    synth.dropNext = 99;
    await expect(readSlot(synth, { bank: 0, program: 0 }, FAST)).rejects.toThrow(/SysEx/);
  });

  it("keeps the previous contents before writing, then verifies", async () => {
    const synth = new FakeTeo5();
    synth.writeLatencyReads = 2;
    const original = synth.slots[255]!;
    const data = new Uint8Array(4102).fill(7);
    let kept: Uint8Array | undefined;
    await safeWrite(synth, [{ slot: { bank: 15, program: 15 }, data }], async (prev) => void (kept = prev[0]!.data), FAST);
    expect(kept).toEqual(original);
    expect(synth.slots[255]).toEqual(data);
  });

  it("writes nothing if the undo snapshot cannot be stored", async () => {
    const synth = new FakeTeo5();
    const before = synth.slots[0];
    await expect(
      safeWrite(synth, [{ slot: { bank: 0, program: 0 }, data: new Uint8Array(4102) }], async () => {
        throw new Error("storage full");
      }, FAST),
    ).rejects.toThrow("storage full");
    expect(synth.slots[0]).toBe(before);
  });

  it("reports a write that never reads back", async () => {
    const synth = new FakeTeo5();
    synth.failWrites = true;
    await expect(
      safeWrite(synth, [{ slot: { bank: 0, program: 0 }, data: new Uint8Array(4102) }], async () => {}, FAST),
    ).rejects.toBeInstanceOf(TransferError);
  });

  it("stops when aborted", async () => {
    const synth = new FakeTeo5();
    const ctl = new AbortController();
    ctl.abort();
    await expect(readSlots(synth, bankSlots(0), { ...FAST, signal: ctl.signal })).rejects.toThrow("Stopped");
  });

  it("auditions through the edit buffer", async () => {
    const synth = new FakeTeo5();
    const data = new Uint8Array(4102).fill(3);
    sendEditBuffer(synth, data);
    expect(await readEditBuffer(synth, 5)).toEqual(data);
  });
});

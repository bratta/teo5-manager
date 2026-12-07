/** Moving programs between the app and a TEO-5 over a SysexLink. */
import { request, type SysexLink } from "./midi/link";
import { buildEditBufferDump, buildProgramDump, CMD, kind, parseProgramDump, requestEditBuffer, requestProgram } from "./protocol/teo5";
import { slotLabel, type Slot } from "./slots";

export interface SlotData {
  slot: Slot;
  data: Uint8Array;
}

export interface TransferOptions {
  /** How long to wait for one reply. A real TEO-5 answers in under 100 ms. */
  timeoutMs: number;
  retries: number;
  /** Pause between writes and read-back polls. */
  pollMs: number;
  /** Read-back attempts after a write before giving up. */
  verifyAttempts: number;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number, slot: Slot) => void;
}

export const DEFAULTS: TransferOptions = { timeoutMs: 1500, retries: 2, pollMs: 60, verifyAttempts: 15 };

export class TransferError extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const checkAbort = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new TransferError("Stopped.");
};

export async function readSlot(link: SysexLink, slot: Slot, opts: Partial<TransferOptions> = {}): Promise<Uint8Array> {
  const o = { ...DEFAULTS, ...opts };
  for (let attempt = 0; attempt <= o.retries; attempt++) {
    checkAbort(o.signal);
    const reply = await request(
      link,
      requestProgram(slot.bank, slot.program),
      (m) => kind(m) === CMD.programData && m[4] === slot.bank && m[5] === slot.program,
      o.timeoutMs,
    );
    const dump = reply && parseProgramDump(reply);
    if (dump) return dump.data;
  }
  throw new TransferError(`The TEO-5 did not send program ${slotLabel(slot)}. Check that MIDI SysEx is On and SysEx Cable is set to USB.`);
}

export async function readSlots(link: SysexLink, slots: Slot[], opts: Partial<TransferOptions> = {}): Promise<SlotData[]> {
  const out: SlotData[] = [];
  for (const [i, slot] of slots.entries()) {
    out.push({ slot, data: await readSlot(link, slot, opts) });
    opts.onProgress?.(i + 1, slots.length, slot);
  }
  return out;
}

/** Store data in a slot and read it back until it matches. */
export async function writeSlot(link: SysexLink, slot: Slot, data: Uint8Array, opts: Partial<TransferOptions> = {}): Promise<void> {
  const o = { ...DEFAULTS, ...opts };
  checkAbort(o.signal);
  link.send(buildProgramDump(slot.bank, slot.program, data));
  for (let i = 0; i < o.verifyAttempts; i++) {
    await sleep(o.pollMs);
    const back = await readSlot(link, slot, { ...o, retries: 0 }).catch(() => null);
    if (back && sameBytes(back, data)) return;
  }
  throw new TransferError(`Program ${slotLabel(slot)} did not read back the same after writing.`);
}

export interface SafeWriteResult {
  previous: SlotData[];
  written: Slot[];
}

/**
 * The write path every UI action uses: read what is in the target slots,
 * hand it to keepPrevious (which stores an undo snapshot), then write and
 * verify each slot. Nothing is written if reading or keepPrevious fails.
 */
export async function safeWrite(
  link: SysexLink,
  items: SlotData[],
  keepPrevious: (previous: SlotData[]) => Promise<void>,
  opts: Partial<TransferOptions> = {},
): Promise<SafeWriteResult> {
  const total = items.length * 2;
  const previous = await readSlots(link, items.map((i) => i.slot), {
    ...opts,
    onProgress: (done, _t, slot) => opts.onProgress?.(done, total, slot),
  });
  await keepPrevious(previous);
  const written: Slot[] = [];
  for (const [i, item] of items.entries()) {
    await writeSlot(link, item.slot, item.data, opts);
    written.push(item.slot);
    opts.onProgress?.(items.length + i + 1, total, item.slot);
  }
  return { previous, written };
}

export async function readEditBuffer(link: SysexLink, timeoutMs = 2000): Promise<Uint8Array> {
  const reply = await request(link, requestEditBuffer(), (m) => kind(m) === CMD.editBufferData, timeoutMs);
  const dump = reply && parseProgramDump(reply);
  if (!dump) throw new TransferError("The TEO-5 did not send its current sound.");
  return dump.data;
}

/** Load a sound into the edit buffer to hear it, without storing it. */
export const sendEditBuffer = (link: SysexLink, data: Uint8Array) => link.send(buildEditBufferDump(data));

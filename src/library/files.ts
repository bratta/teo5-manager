/** .syx import and export, compatible with SysEx Librarian and the synth's own Dump Preset / Dump Bank. */
import { readName } from "../patch";
import { buildProgramDump, parseProgramDump } from "../protocol/teo5";
import { slotIndex, slotLabel, type Slot } from "../slots";
import type { SlotData } from "../transfer";
import { joinSysex, splitSysex } from "./syx";

export interface ImportedSyx {
  /** Program dumps that carry a slot (from Dump Preset / Dump Bank or this app). */
  programs: SlotData[];
  /** Edit-buffer dumps (no slot). */
  sounds: Uint8Array[];
  skipped: number;
}

export function readSyx(bytes: Uint8Array): ImportedSyx {
  const out: ImportedSyx = { programs: [], sounds: [], skipped: 0 };
  for (const msg of splitSysex(bytes)) {
    const dump = parseProgramDump(msg);
    if (!dump || dump.data.length !== 4102) out.skipped++;
    else if (dump.slot) out.programs.push({ slot: dump.slot, data: dump.data });
    else out.sounds.push(dump.data);
  }
  return out;
}

export const programsToSyx = (programs: SlotData[]) =>
  joinSysex([...programs].sort((a, b) => slotIndex(a.slot) - slotIndex(b.slot)).map((p) => buildProgramDump(p.slot.bank, p.slot.program, p.data)));

export const programToSyx = (slot: Slot, data: Uint8Array) => buildProgramDump(slot.bank, slot.program, data);

const safeFile = (s: string) => s.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-") || "program";
export const programFileName = (slot: Slot | null, data: Uint8Array) =>
  `teo5-${slot ? `${slotLabel(slot)}-` : ""}${safeFile(readName(data))}.syx`;

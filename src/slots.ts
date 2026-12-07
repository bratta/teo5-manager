/** The TEO-5's 256 user programs: 16 banks x 16 slots, shown on the panel as e.g. 101, A16, G16. */
export interface Slot {
  bank: number; // 0-15
  program: number; // 0-15
}

export const BANKS = 16;
export const PER_BANK = 16;
const BANK_CHARS = "123456789ABCDEFG";

export const bankLabel = (bank: number) => BANK_CHARS[bank] ?? "?";
export const slotLabel = (s: Slot) => `${bankLabel(s.bank)}${String(s.program + 1).padStart(2, "0")}`;
export const slotIndex = (s: Slot) => s.bank * PER_BANK + s.program;
export const slotAt = (index: number): Slot => ({ bank: Math.floor(index / PER_BANK), program: index % PER_BANK });
export const bankSlots = (bank: number): Slot[] => Array.from({ length: PER_BANK }, (_, program) => ({ bank, program }));
export const allSlots = (): Slot[] => Array.from({ length: BANKS * PER_BANK }, (_, i) => slotAt(i));

export function parseSlotLabel(text: string): Slot | null {
  const m = /^([1-9a-g])(\d{2})$/i.exec(text.trim());
  if (!m) return null;
  const bank = BANK_CHARS.indexOf(m[1]!.toUpperCase());
  const program = Number(m[2]) - 1;
  return program >= 0 && program < PER_BANK ? { bank, program } : null;
}

export function rangeLabel(slots: Slot[]): string {
  if (slots.length === 0) return "no slots";
  if (slots.length === 1) return slotLabel(slots[0]!);
  const sorted = [...slots].sort((a, b) => slotIndex(a) - slotIndex(b));
  return `${slotLabel(sorted[0]!)}–${slotLabel(sorted[sorted.length - 1]!)} (${slots.length} programs)`;
}

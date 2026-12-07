/** Human-readable values for the panel view and the booklet. */
import type { ParamDef } from "./protocol/params";
import { PARAM_BY_ID } from "./protocol/params";

const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const noteName = (n: number) => `${NOTES[n % 12]}${Math.floor(n / 12) - 1}`;

/** Highest value the synth accepts: bipolar 0..255 amounts stop at 254 (+127). */
export const topValue = (def: ParamDef) => (def.kind === "bipolar" && def.max === 255 ? 254 : def.max);
/** Lowest value the synth accepts. */
export const bottomValue = (def: ParamDef) => (def.id === "bpm" ? 30 : 0);

/** Centre value for bipolar controls (0..254 amounts use 127). */
export function centre(def: ParamDef): number {
  if (def.kind === "bipolar" && def.max === 255) return 127;
  if (def.id === "filterState") return 256;
  if (def.max === 63) return 31; // osc detune: the Basic Program stores 31 for "no detune"
  return Math.round(def.max / 2);
}

/** Position of a value on its knob, 0..1. */
export function fraction(def: ParamDef, v: number): number {
  const max = topValue(def);
  return max ? Math.max(0, Math.min(1, v / max)) : 0;
}

/** "about 2 o'clock": where to turn a knob, 7:30 (min) through 12 (mid) to 4:30 (max). */
export function clockPosition(f: number): string {
  const hours = 7.5 + f * 9; // 7.5 .. 16.5
  const half = Math.round(hours * 2) / 2;
  const h = ((Math.floor(half) - 1) % 12) + 1;
  const label = half % 1 ? `${h}:30` : `${h} o'clock`;
  if (f <= 0.001) return "fully counter-clockwise (7:30)";
  if (f >= 0.999) return "fully clockwise (4:30)";
  if (Math.abs(f - 0.5) < 0.02) return "straight up (12 o'clock)";
  return `about ${label}`;
}

export function formatValue(def: ParamDef, v: number): string {
  if (def.kind === "toggle") return v ? "On" : "Off";
  if (def.kind === "enum") return def.options?.[v] ?? `#${v}`;
  if (def.id.startsWith("unisonNote")) return v >= 127 ? "—" : noteName(v);
  if (def.id === "keySplitNote") return noteName(v + 36);
  if (def.id === "bpm") return `${v} BPM`;
  if (def.id === "bendUp" || def.id === "bendDown") return `${v} semitones`;
  if (def.id === "filterState") return v < 64 ? `LP (${v})` : v > 448 ? `HP (${v})` : Math.abs(v - 256) < 32 ? `Notch (${v})` : `${v < 256 ? "LP–Notch" : "Notch–HP"} (${v})`;
  if (def.kind === "bipolar") {
    const d = v - centre(def);
    return d > 0 ? `+${d}` : String(d);
  }
  return String(v);
}

export const fmt = (id: string, v: number) => formatValue(PARAM_BY_ID.get(id)!, v);

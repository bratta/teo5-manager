/**
 * A TEO-5 program: the 4102 unpacked bytes from a dump. Probes on OS 1.0.0
 * showed that program parameter N lives at byte offset N (the NRPN number),
 * with two 16-bit little-endian values (cutoff 34/35, filter state 38/39).
 * Everything else (the sequence from ~188 on) is carried untouched.
 */
import { NAME_LENGTH, NAME_OFFSET, PARAMS, PARAM_BY_ID, type ParamDef } from "./protocol/params";

export const PROGRAM_BYTES = 4102;
const WIDE = new Set([34, 38]);

export function readParam(data: Uint8Array, def: ParamDef): number {
  const lo = data[def.nrpn] ?? 0;
  return WIDE.has(def.nrpn) ? lo | ((data[def.nrpn + 1] ?? 0) << 8) : lo;
}

export function writeParam(data: Uint8Array, def: ParamDef, value: number): void {
  const v = Math.max(0, Math.min(def.max, Math.round(value)));
  data[def.nrpn] = v & 0xff;
  if (WIDE.has(def.nrpn)) data[def.nrpn + 1] = v >> 8;
}

export type Values = Record<string, number>;

export function decode(data: Uint8Array): Values {
  const out: Values = {};
  for (const def of PARAMS) out[def.id] = readParam(data, def);
  return out;
}

export function get(data: Uint8Array, id: string): number {
  const def = PARAM_BY_ID.get(id);
  if (!def) throw new Error(`unknown parameter ${id}`);
  return readParam(data, def);
}

export function readName(data: Uint8Array): string {
  return String.fromCharCode(...data.subarray(NAME_OFFSET, NAME_OFFSET + NAME_LENGTH)).replace(/[^\x20-\x7e]/g, " ").trimEnd();
}

/** Returns a copy with the name set (printable ASCII, truncated, space padded). */
export function withName(data: Uint8Array, name: string): Uint8Array {
  const out = data.slice();
  const clean = name.replace(/[^\x20-\x7e]/g, "?").slice(0, NAME_LENGTH).padEnd(NAME_LENGTH, " ");
  for (let i = 0; i < NAME_LENGTH; i++) out[NAME_OFFSET + i] = clean.charCodeAt(i);
  return out;
}


/** TEO-5 SysEx frames, from the TEO-5 MIDI Implementation document (v2). */
import { pack, unpack } from "./pack";

// The MIDI doc prints 0x02, but a real TEO-5 (OS 1.0.0) identifies and answers as 0x10, Oberheim's registered ID.
export const OBERHEIM_ID = 0x10;
export const TEO5_ID = 0x5a;
const HEADER = [0xf0, OBERHEIM_ID, TEO5_ID] as const;

export const CMD = {
  programData: 0x02,
  editBufferData: 0x03,
  requestProgram: 0x05,
  requestEditBuffer: 0x06,
  requestGlobals: 0x0e,
  globalData: 0x0f,
} as const;

/** Universal Device Inquiry, answered on any MIDI channel setting. */
export const IDENTITY_QUERY = Uint8Array.of(0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7);

export interface Identity {
  channel: number; // 0x7f when the synth's MIDI channel is ALL
  os: string; // e.g. "1.2.3"
}

const isTeo5 = (msg: Uint8Array) => msg[0] === 0xf0 && msg[1] === OBERHEIM_ID && msg[2] === TEO5_ID;

export function parseIdentity(msg: Uint8Array): Identity | null {
  // F0 7E cc 06 02 02 5A 01 00 00 hi mid lo F7
  if (msg.length < 14 || msg[0] !== 0xf0 || msg[1] !== 0x7e || msg[3] !== 0x06 || msg[4] !== 0x02) return null;
  if (msg[5] !== OBERHEIM_ID || msg[6] !== TEO5_ID || msg[7] !== 0x01) return null;
  return { channel: msg[2] ?? 0x7f, os: [msg[10], msg[11], msg[12]].join(".") };
}

export const requestProgram = (bank: number, program: number) =>
  Uint8Array.of(...HEADER, CMD.requestProgram, bank & 0x0f, program & 0x7f, 0xf7);
export const requestEditBuffer = () => Uint8Array.of(...HEADER, CMD.requestEditBuffer, 0xf7);
export const requestGlobals = () => Uint8Array.of(...HEADER, CMD.requestGlobals, 0xf7);

/** A program as it travels over MIDI: slot (null for the edit buffer) plus unpacked bytes. */
export interface ProgramDump {
  slot: { bank: number; program: number } | null;
  data: Uint8Array;
}

export function parseProgramDump(msg: Uint8Array): ProgramDump | null {
  if (!isTeo5(msg) || msg[msg.length - 1] !== 0xf7) return null;
  if (msg[3] === CMD.programData && msg.length > 7) {
    return { slot: { bank: msg[4] ?? 0, program: msg[5] ?? 0 }, data: unpack(msg.subarray(6, -1)) };
  }
  if (msg[3] === CMD.editBufferData && msg.length > 5) {
    return { slot: null, data: unpack(msg.subarray(4, -1)) };
  }
  return null;
}

/** Program Data dump: the synth stores it in the slot named in the header. */
export function buildProgramDump(bank: number, program: number, data: Uint8Array): Uint8Array {
  const body = pack(data);
  return Uint8Array.from([...HEADER, CMD.programData, bank & 0x0f, program & 0x7f, ...body, 0xf7]);
}

/** Edit Buffer dump: loads the sound without storing it. */
export function buildEditBufferDump(data: Uint8Array): Uint8Array {
  return Uint8Array.from([...HEADER, CMD.editBufferData, ...pack(data), 0xf7]);
}

/** Global Parameters dump: nibble pairs, LS then MS. */
export function parseGlobals(msg: Uint8Array): number[] | null {
  if (!isTeo5(msg) || msg[3] !== CMD.globalData) return null;
  const body = msg.subarray(4, -1);
  const values: number[] = [];
  for (let i = 0; i + 1 < body.length; i += 2) values.push(((body[i] ?? 0) & 0x0f) | (((body[i + 1] ?? 0) & 0x0f) << 4));
  return values;
}

/** NRPN as four Control Change messages on channel (0-15). Values are 14-bit. */
export function nrpn(channel: number, param: number, value: number): Uint8Array {
  const st = 0xb0 | (channel & 0x0f);
  return Uint8Array.of(
    st, 99, (param >> 7) & 0x7f,
    st, 98, param & 0x7f,
    st, 6, (value >> 7) & 0x7f,
    st, 38, value & 0x7f,
  );
}

export const kind = (msg: Uint8Array): number | null => (isTeo5(msg) ? (msg[3] ?? null) : null);

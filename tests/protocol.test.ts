import { describe, expect, it } from "vitest";
import { pack, packedLength, unpack } from "../src/protocol/pack";
import {
  buildEditBufferDump, buildProgramDump, IDENTITY_QUERY, nrpn, parseIdentity, parseProgramDump,
  requestEditBuffer, requestGlobals, requestProgram,
} from "../src/protocol/teo5";
import { fixture, fixtureMessages } from "./helpers";

describe("packing", () => {
  it("follows the MS-bit-first example from the MIDI doc", () => {
    const data = [0x81, 0x02, 0x83, 0x04, 0x05, 0x06, 0xff];
    expect([...pack(data)]).toEqual([0b1000101, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x7f]);
    expect([...unpack(pack(data))]).toEqual(data);
  });

  it("packs a short final group with its own header byte", () => {
    expect(packedLength(4102)).toBe(4688);
    const data = Uint8Array.from({ length: 10 }, (_, i) => i * 29);
    expect(unpack(pack(data))).toEqual(data);
  });

  it("round-trips a real edit buffer dump byte for byte", () => {
    const msg = fixture("editbuffer.syx");
    const dump = parseProgramDump(msg)!;
    expect(dump.slot).toBeNull();
    expect(dump.data.length).toBe(4102);
    expect(buildEditBufferDump(dump.data)).toEqual(msg);
  });

  it("round-trips real program dumps, keeping their slot", () => {
    for (const msg of fixtureMessages("programs-0-0_0-2_1-1.syx")) {
      const dump = parseProgramDump(msg)!;
      expect(buildProgramDump(dump.slot!.bank, dump.slot!.program, dump.data)).toEqual(msg);
    }
  });
});

describe("frames", () => {
  it("uses Oberheim's ID 0x10 (the doc's 0x02 is wrong)", () => {
    expect([...requestProgram(3, 15)]).toEqual([0xf0, 0x10, 0x5a, 0x05, 3, 15, 0xf7]);
    expect([...requestEditBuffer()]).toEqual([0xf0, 0x10, 0x5a, 0x06, 0xf7]);
    expect([...requestGlobals()]).toEqual([0xf0, 0x10, 0x5a, 0x0e, 0xf7]);
    expect([...IDENTITY_QUERY]).toEqual([0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7]);
  });

  it("parses the identity reply of a real TEO-5", () => {
    const reply = Uint8Array.of(0xf0, 0x7e, 0x00, 0x06, 0x02, 0x10, 0x5a, 0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0xf7);
    expect(parseIdentity(reply)).toEqual({ channel: 0, os: "1.0.0" });
  });

  it("encodes NRPN as four CCs", () => {
    expect([...nrpn(0, 34, 1023)]).toEqual([0xb0, 99, 0, 0xb0, 98, 34, 0xb0, 6, 7, 0xb0, 38, 127]);
  });
});

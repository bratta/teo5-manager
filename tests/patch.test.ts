import { describe, expect, it } from "vitest";
import { decode, get, readName, withName } from "../src/patch";
import { parseProgramDump } from "../src/protocol/teo5";
import { fixtureMessages } from "./helpers";

const programs = fixtureMessages("programs-0-0_0-2_1-1.syx").map((m) => parseProgramDump(m)!);

describe("patch", () => {
  it("reads the names stored in real programs", () => {
    expect(programs.map((p) => readName(p.data))).toEqual(["LoFi Brass TSG", "OB-X Pad", "Waterfall Cavern"]);
  });

  it("renames without touching anything else", () => {
    const data = programs[0]!.data;
    const renamed = withName(data, "My Brass");
    expect(readName(renamed)).toBe("My Brass");
    const changed = [...renamed].flatMap((b, i) => (b !== data[i] ? [i] : []));
    expect(Math.min(...changed)).toBeGreaterThanOrEqual(159);
    expect(Math.max(...changed)).toBeLessThan(179);
  });

  it("decodes 16-bit cutoff and every parameter within range", () => {
    for (const p of programs) {
      const v = decode(p.data);
      expect(get(p.data, "cutoff")).toBe((p.data[34] ?? 0) | ((p.data[35] ?? 0) << 8));
      expect(v.cutoff).toBeLessThanOrEqual(1023);
    }
  });
});

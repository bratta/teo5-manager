import { describe, expect, it } from "vitest";
import { BASIC_PROGRAM } from "../src/booklet/basic-program";
import { buildChapters } from "../src/booklet/steps";
import { readName, writeParam } from "../src/patch";
import { PARAM_BY_ID } from "../src/protocol/params";
import { parseProgramDump } from "../src/protocol/teo5";
import { fixtureMessages } from "./helpers";

const set = (data: Uint8Array, id: string, v: number) => writeParam(data, PARAM_BY_ID.get(id)!, v);

describe("booklet steps", () => {
  it("has nothing to do for the Basic Program itself", () => {
    expect(readName(BASIC_PROGRAM)).toBe("Basic Program");
    expect(buildChapters(BASIC_PROGRAM).flatMap((c) => c.steps)).toEqual([]);
  });

  it("describes knobs, buttons, menu items and mod slots in panel terms", () => {
    const d = BASIC_PROGRAM.slice();
    set(d, "cutoff", 512);
    set(d, "osc1Pulse", 1);
    set(d, "unisonDetune", 3);
    set(d, "mod3Source", 14);
    set(d, "mod3Amt", 167);
    set(d, "mod3Dest", 15);
    set(d, "lfo1Shape", 3);
    const steps = buildChapters(d).flatMap((c) => c.steps.map((s) => s.text));
    expect(steps).toContain("Turn CUTOFF to straight up (12 o'clock) (512 of 1023).");
    expect(steps).toContain("Turn on Osc 1 pulse (LED lit).");
    expect(steps).toContain("Press PROGRAM, turn SELECT to “Unison Detune” and turn VALUE to 3.");
    expect(steps).toContain("Press an LFO 1 shape button so the Square LED lights.");
    expect(steps.find((s) => s.startsWith("Mod slot 3"))).toMatch(/Velocity.*\+40.*Cutoff/);
  });

  it("produces steps for real programs", () => {
    for (const msg of fixtureMessages("programs-0-0_0-2_1-1.syx")) {
      const chapters = buildChapters(parseProgramDump(msg)!.data);
      expect(chapters.flatMap((c) => c.steps).length).toBeGreaterThan(5);
    }
  });
});

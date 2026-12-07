import { describe, expect, it } from "vitest";
import { clockPosition, fmt } from "../src/format";

describe("format", () => {
  it("describes knob positions as clock hours", () => {
    expect(clockPosition(0)).toMatch(/7:30/);
    expect(clockPosition(0.5)).toMatch(/12/);
    expect(clockPosition(1)).toMatch(/4:30/);
    expect(clockPosition(0.75)).toBe("about 2:30");
    expect(clockPosition(0.25)).toBe("about 10 o'clock");
  });

  it("formats bipolar amounts and enums", () => {
    expect(fmt("mod1Amt", 147)).toBe("+20");
    expect(fmt("lfo1Amt", 127)).toBe("0");
    expect(fmt("mod1Source", 10)).toBe("Pressure");
    expect(fmt("mod2Dest", 29)).toBe("LFO 1 Amt");
    expect(fmt("osc1Detune", 31)).toBe("0");
  });
});

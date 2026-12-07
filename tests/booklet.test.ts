import { describe, expect, it } from "vitest";
import { BASIC_PROGRAM } from "../src/booklet/basic-program";
import { buildBooklet } from "../src/booklet/booklet";
import { parseProgramDump } from "../src/protocol/teo5";
import { clearSequence } from "../src/sequence";
import { fixtureMessages } from "./helpers";

describe("booklet", () => {
  it("renders a multi-page PDF for a real program", async () => {
    const dump = parseProgramDump(fixtureMessages("programs-0-0_0-2_1-1.syx")[0]!)!;
    const pdf = await buildBooklet(dump.data, { source: "test", slot: dump.slot });
    const head = new TextDecoder().decode(pdf.subarray(0, 5));
    expect(head).toBe("%PDF-");
    const pages = new TextDecoder("latin1").decode(pdf).match(/\/Type \/Page\b/g)?.length ?? 0;
    expect(pages).toBeGreaterThanOrEqual(6);
  });

  it("adds a step sequence page when the program has a sequence", async () => {
    const programs = fixtureMessages("programs-0-0_0-2_1-1.syx").map((m) => parseProgramDump(m)!.data);
    const text = new TextDecoder("latin1").decode(await buildBooklet(programs[1]!, { source: "test", slot: null }));
    expect(text).toContain("Step sequence");
    expect(text).toContain("Tie: write");
    const silent = BASIC_PROGRAM.slice();
    clearSequence(silent);
    expect(new TextDecoder("latin1").decode(await buildBooklet(silent, { source: "test", slot: null }))).not.toContain("Step sequence");
  });
});

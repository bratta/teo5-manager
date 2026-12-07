import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import {
  deletePatch, exportLibrary, importLibrary, listPatches, listSnapshots, makePatch, makeSnapshot, putPatch, putSnapshot,
} from "../src/library/db";
import { programsToSyx, readSyx } from "../src/library/files";
import { readName } from "../src/patch";
import { fixture } from "./helpers";

describe(".syx files", () => {
  it("reads program dumps with their slots and writes them back identically", () => {
    const bytes = fixture("programs-0-0_0-2_1-1.syx");
    const syx = readSyx(bytes);
    expect(syx.programs.map((p) => p.slot)).toEqual([{ bank: 0, program: 0 }, { bank: 0, program: 2 }, { bank: 1, program: 1 }]);
    expect(programsToSyx(syx.programs)).toEqual(bytes);
  });

  it("reads edit-buffer dumps as sounds without a slot", () => {
    const syx = readSyx(fixture("basic-program.syx"));
    expect(syx.programs).toHaveLength(0);
    expect(readName(syx.sounds[0]!)).toBe("Basic Program");
  });

  it("skips foreign SysEx", () => {
    expect(readSyx(Uint8Array.of(0xf0, 0x43, 0, 0xf7)).skipped).toBe(1);
  });
});

describe("library database", () => {
  it("stores patches and snapshots and round-trips an export", async () => {
    const data = readSyx(fixture("programs-0-0_0-2_1-1.syx")).programs[0]!.data;
    const p = await putPatch(makePatch(data, "test", { tags: ["brass"] }));
    await putSnapshot(makeSnapshot("Bank 1", "backup", [{ slot: { bank: 0, program: 0 }, data }]));
    const file = JSON.parse(JSON.stringify(await exportLibrary()));
    await deletePatch(p.id);
    expect(await listPatches()).toHaveLength(0);
    await importLibrary(file);
    const [back] = await listPatches();
    expect(back!.data).toEqual(data);
    expect(back!.tags).toEqual(["brass"]);
    expect((await listSnapshots())[0]!.programs[0]!.data).toEqual(data);
  });
});

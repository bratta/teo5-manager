import { describe, expect, it } from "vitest";
import { BASIC_PROGRAM } from "../src/booklet/basic-program";
import { readName } from "../src/patch";
import { parseProgramDump } from "../src/protocol/teo5";
import {
  addNote, clearSequence, clearStep, duplicate, freeVoices, maxNoteSpan, moveNote, noteName, noteSpan, removeNote, rotate, SEQ_END,
  SEQ_START, seqLength, recordable, recordEntries, setNoteSpan, setStepNotes, setStepVelocity, spans, stepKinds, stepNotes, stepSeconds, tieInto, transpose,
} from "../src/sequence";
import { fixtureMessages } from "./helpers";

const programs = fixtureMessages("programs-0-0_0-2_1-1.syx").map((m) => parseProgramDump(m)!.data);
const byName = (name: string) => programs.find((d) => readName(d) === name)!;
/** A blank 16-step sequence on the Basic Program. */
function blank(): Uint8Array {
  const d = BASIC_PROGRAM.slice();
  clearSequence(d);
  d[189] = 16;
  return d;
}
const n = (note: number, vel = 100) => ({ note, vel });
const shape = (d: Uint8Array) => spans(d).map((s) => [s.start, s.notes.map((x) => `${noteName(x.note)}x${x.steps}`).join(" ")]);
const add = (d: Uint8Array, s: number, note: number) => {
  const r = addNote(d, s, note);
  if (!r.ok) throw new Error(r.why);
  return r.voice;
};

describe("sequence decoding", () => {
  it("reads a chord pad with ties (OB-X Pad)", () => {
    const d = byName("OB-X Pad");
    expect(seqLength(d)).toBe(32);
    const sp = spans(d);
    expect(sp.map((s) => [s.start, s.steps])).toEqual([[0, 4], [4, 4], [8, 4], [12, 4], [16, 4], [20, 4], [24, 4], [28, 3]]);
    expect(sp[0]!.notes.map((x) => x.note)).toEqual([33, 45, 69, 60, 64]);
    expect(stepKinds(d).slice(0, 5)).toEqual(["notes", "tie", "tie", "tie", "notes"]);
  });

  it("reads a one-note-per-step line with chords (LoFi Brass)", () => {
    const d = byName("LoFi Brass TSG");
    expect(stepKinds(d).slice(0, 32).every((k) => k === "notes")).toBe(true);
    expect(stepNotes(d, 2).map((x) => x.note)).toEqual([40, 68, 71, 64]);
    expect(stepNotes(d, 0)[0]).toEqual({ voice: 0, note: 40, vel: 108 });
  });

  it("ties are per voice, as the synth plays them", () => {
    const d = blank();
    setStepNotes(d, 4, [n(64), n(67)]);
    d[230]! |= 1 << 4; // only voice 0 ties step 4 into step 5
    expect(shape(d)).toEqual([[4, "E4x2 G4x1"]]);
    // a tie into a step where that voice has a note doesn't hold: the new note plays
    setStepNotes(d, 8, [n(69)]);
    setStepNotes(d, 9, [n(71)]);
    d[231]! |= 1 << 0; // voice 0 tie on step 8
    expect(noteSpan(d, 0, 8)).toBe(1);
  });

  it("a voice can drone while other voices play (checked on the synth)", () => {
    const d = blank();
    setStepNotes(d, 0, [n(64), n(48)]);
    for (let s = 0; s < 7; s++) d[238]! |= 1 << s; // voice 1 ties steps 0-6
    for (const s of [2, 4, 6]) add(d, s, 67);
    expect(shape(d)[0]).toEqual([0, "E4x1 C3x8"]);
    expect(stepKinds(d).slice(0, 8)).toEqual(["notes", "tie", "notes", "tie", "notes", "tie", "notes", "tie"]);
  });
});

describe("sequence editing", () => {
  it("adds notes in free voices, up to five sounding at once", () => {
    const d = blank();
    for (const x of [60, 64, 67, 71, 74]) add(d, 0, x);
    expect(addNote(d, 0, 77)).toEqual({ ok: false, why: "full" });
    expect(addNote(d, 0, 60)).toEqual({ ok: false, why: "exists" });
    expect(d[190]! & 1).toBe(0); // voice 0 not empty on step 0
    expect(d[270]).toBe(60);
    removeNote(d, 1, 0);
    expect(stepNotes(d, 0).map((x) => x.note)).toEqual([60, 67, 71, 74]);
    expect(d[198]! & 1).toBe(1); // voice 1 empty again, with the synth's spare values
    expect(d[270 + 64]).toBe(60);
    expect(d[590 + 64]).toBe(100);
  });

  it("long notes keep their voice busy, so new notes go on top", () => {
    const d = blank();
    const drone = add(d, 0, 48);
    setNoteSpan(d, drone, 0, 8);
    expect(freeVoices(d, 3)).toEqual([1, 2, 3, 4]);
    add(d, 3, 67);
    expect(shape(d)).toEqual([[0, "C3x8"], [3, "G4x1"]]);
    for (const x of [60, 62, 64, 65]) add(d, 5, x);
    expect(addNote(d, 5, 70)).toEqual({ ok: false, why: "full" });
  });

  it("ties set bits on every step but the last, and stop before the voice's next note", () => {
    const d = blank();
    const v = add(d, 0, 60);
    setStepNotes(d, 4, [n(62)]); // also voice 0
    setNoteSpan(d, v, 0, 10);
    expect(shape(d)).toEqual([[0, "C4x4"], [4, "D4x1"]]);
    expect(d[230]! & 0b1111).toBe(0b0111);
    setNoteSpan(d, v, 0, 2);
    expect(d[230]! & 0b1111).toBe(0b0001);
    expect(maxNoteSpan(d, 0, 4)).toBe(12);
  });

  it("removing a note removes its ties", () => {
    const d = blank();
    const v = add(d, 0, 60);
    setNoteSpan(d, v, 0, 4);
    removeNote(d, v, 0);
    expect(stepKinds(d).slice(0, 5)).toEqual(["rest", "rest", "rest", "rest", "rest"]);
    expect(d[230]).toBe(0);
  });

  it("step-records notes, ties and rests", () => {
    const d = blank();
    setStepNotes(d, 0, [n(48), n(55, 80)]);
    expect(tieInto(d, 1)).toBe(true);
    expect(tieInto(d, 2)).toBe(true);
    clearStep(d, 3);
    expect(tieInto(d, 4)).toBe(false); // nothing to tie after a rest
    setStepNotes(d, 4, [n(50)]);
    expect(stepKinds(d).slice(0, 5)).toEqual(["notes", "tie", "tie", "rest", "notes"]);
    clearStep(d, 2); // cuts the held chord
    expect(shape(d)[0]).toEqual([0, "C3x2 G3x2"]);
  });

  it("moves, re-velocities, transposes, rotates and duplicates", () => {
    const d = blank();
    add(d, 0, 60);
    const e = add(d, 0, 64);
    expect(moveNote(d, e, 0, 60)).toBe(false);
    expect(moveNote(d, e, 0, 63)).toBe(true);
    setStepVelocity(d, 0, 40);
    expect(stepNotes(d, 0)).toEqual([{ voice: 0, note: 60, vel: 40 }, { voice: 1, note: 63, vel: 40 }]);
    expect(transpose(d, 12)).toBe(true);
    expect(stepNotes(d, 0).map((x) => x.note)).toEqual([72, 75]);
    expect(transpose(d, 60)).toBe(false);
    rotate(d, 1);
    expect(stepNotes(d, 1)).toHaveLength(2);
    rotate(d, -1);
    setNoteSpan(d, 0, 0, 16); // held to the end: must not run into the copy
    expect(duplicate(d)).toBe(true);
    expect(seqLength(d)).toBe(32);
    expect(shape(d)).toEqual([[0, "C5x16 D#5x1"], [16, "C5x16 D#5x1"]]);
  });

  it("writing nothing changes nothing, and edits never touch bytes outside the sequence", () => {
    for (const p of programs) {
      const d = p.slice();
      for (let s = 0; s < 64; s++) {
        const ns = stepNotes(d, s);
        for (const x of ns) moveNote(d, x.voice, s, x.note);
        if (ns.length && ns.every((x) => x.vel === ns[0]!.vel)) setStepVelocity(d, s, ns[0]!.vel);
      }
      expect(d).toEqual(p);
    }
    const d = byName("OB-X Pad").slice();
    const before = d.slice();
    expect(addNote(d, 1, 70)).toEqual({ ok: false, why: "full" }); // the chord holds all five voices
    setNoteSpan(d, 0, 4, 2);
    add(d, 6, 70);
    removeNote(d, 2, 8);
    setStepNotes(d, 12, [n(50)]);
    transpose(d, -3);
    rotate(d, 1);
    d.forEach((b, i) => {
      if (i < SEQ_START || i >= SEQ_END) expect(b).toBe(before[i]);
    });
  });

  it("lists REC-mode entries and spots what REC mode can't enter", () => {
    const d = blank();
    d[189] = 8;
    setStepNotes(d, 0, [n(55), n(48)]);
    tieInto(d, 1);
    tieInto(d, 2);
    setStepNotes(d, 4, [n(50)]);
    expect(recordEntries(d)).toEqual([
      { kind: "notes", step: 0, notes: [{ voice: 1, note: 48, vel: 100 }, { voice: 0, note: 55, vel: 100 }] },
      { kind: "tie", step: 1, count: 2 },
      { kind: "rest", step: 3, count: 1 },
      { kind: "notes", step: 4, notes: [{ voice: 0, note: 50, vel: 100 }] },
      { kind: "rest", step: 5, count: 3 },
    ]);
    expect(recordable(d)).toBe(true);
    expect(recordable(byName("OB-X Pad"))).toBe(true);
    setNoteSpan(d, 0, 4, 3);
    add(d, 5, 62); // starts while D3 is held: a drone
    expect(recordable(d)).toBe(false);
    const e = blank();
    setStepNotes(e, 0, [n(64), n(67)]);
    setNoteSpan(e, 0, 0, 2); // only one note of the chord tied
    expect(recordable(e)).toBe(false);
  });

  it("names notes with middle C as C4 and times steps from BPM and clock divide", () => {
    expect([noteName(60), noteName(61), noteName(0)]).toEqual(["C4", "C#4", "C-1"]);
    expect(stepSeconds(120, 4)).toBeCloseTo(0.125);
    expect(stepSeconds(60, 1)).toBeCloseTo(1);
  });
});

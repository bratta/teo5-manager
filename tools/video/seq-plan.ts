/** The notes the video's sequencer scene draws into 906's sequence (0-based steps), shared with pages.ts. */
import { addNote, setNoteSpan } from "../../src/sequence";

export const SEQ_PLAN = [
  { step: 24, note: 57, span: 3 }, // A3 under the D chords
  { step: 28, note: 59, span: 2 }, // B3
  { step: 30, note: 61, span: 2 }, // C#4, leading back to E
];

/** What the scene does through the UI, applied directly (velocity as the editor picks it: the step's first note). */
export function applyPlan(d: Uint8Array) {
  for (const p of SEQ_PLAN) {
    const vel = d[590 + p.step] ?? 100;
    const r = addNote(d, p.step, p.note, vel);
    if (!r.ok) throw new Error(`can't add ${p.note} on step ${p.step + 1}: ${r.why}`);
    setNoteSpan(d, r.voice, p.step, p.span);
  }
}

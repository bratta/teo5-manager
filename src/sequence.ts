/**
 * The step sequence stored in every TEO-5 program (bytes 188-909), decoded
 * from 256 real programs on OS 1.0.0 (see README):
 *
 *   189        length in steps, 1-64
 *   190-229    "empty" masks: 8 bytes per voice (5 voices), bit s = voice has no note on step s
 *   230-269    "tie" masks: 8 bytes per voice, bit s = the voice's note holds into step s+1
 *   270-589    note numbers, 64 per voice (voice v, step s at 270 + 64v + s)
 *   590-909    velocities, laid out the same way
 *
 * Bits are least-significant first. A rest is a step where nothing sounds.
 * Ties are per voice: a voice holds into the next step while its tie bit is
 * set and it has no note of its own there. Other voices keep playing, so one
 * voice can drone under a melody. All of this was checked by ear on the
 * synth (tools/probe/seq.ts). The synth's REC mode sets tie bits on all five
 * voices, so a recorded chord holds together.
 *
 * Unused voice slots hold note 60 and velocity 100, as the synth leaves them.
 * Every function here changes only the bytes it has to, so steps the user
 * doesn't touch stay byte for byte as the synth wrote them.
 */

export const MAX_STEPS = 64;
export const VOICES = 5;
const LENGTH = 189;
const EMPTY = 190;
const TIE = 230;
const NOTE = 270;
const VEL = 590;
const SPARE_NOTE = 60;
const SPARE_VEL = 100;
export const SEQ_START = 188;
export const SEQ_END = 910;

export interface SeqNote {
  note: number;
  vel: number;
}

export interface VoiceNote extends SeqNote {
  voice: number;
}

/* ------------------------------------------------------------ raw bits */

const bit = (d: Uint8Array, base: number, v: number, s: number) => ((d[base + v * 8 + (s >> 3)]! >> (s & 7)) & 1) === 1;
function setBit(d: Uint8Array, base: number, v: number, s: number, on: boolean) {
  const i = base + v * 8 + (s >> 3);
  const next = on ? d[i]! | (1 << (s & 7)) : d[i]! & ~(1 << (s & 7));
  if (next !== d[i]) d[i] = next;
}
const clamp7 = (n: number) => Math.max(0, Math.min(127, Math.round(n)));
const inRange = (s: number) => s >= 0 && s < MAX_STEPS;

/** Voice v has a note starting on step s. */
export const active = (d: Uint8Array, v: number, s: number) => inRange(s) && !bit(d, EMPTY, v, s);
const tied = (d: Uint8Array, v: number, s: number) => inRange(s) && bit(d, TIE, v, s);
const setTie = (d: Uint8Array, v: number, s: number, on: boolean) => inRange(s) && setBit(d, TIE, v, s, on);

function setVoice(d: Uint8Array, v: number, s: number, n: SeqNote | null) {
  setBit(d, EMPTY, v, s, !n);
  const note = n ? clamp7(n.note) : SPARE_NOTE;
  const vel = n ? Math.max(1, clamp7(n.vel)) : SPARE_VEL;
  if (d[NOTE + v * 64 + s] !== note) d[NOTE + v * 64 + s] = note;
  if (d[VEL + v * 64 + s] !== vel) d[VEL + v * 64 + s] = vel;
}

export const seqLength = (d: Uint8Array) => Math.max(1, Math.min(MAX_STEPS, d[LENGTH] || MAX_STEPS));

export function setSeqLength(d: Uint8Array, n: number) {
  d[LENGTH] = Math.max(1, Math.min(MAX_STEPS, Math.round(n)));
}

/** Notes that start on step s, by voice. */
export function stepNotes(d: Uint8Array, s: number): VoiceNote[] {
  const out: VoiceNote[] = [];
  for (let v = 0; v < VOICES; v++) if (active(d, v, s)) out.push({ voice: v, note: d[NOTE + v * 64 + s]!, vel: d[VEL + v * 64 + s]! });
  return out;
}

/** The step where the note holding voice v through step s started, or -1 (s itself if a note starts there). */
export function heldFrom(d: Uint8Array, v: number, s: number): number {
  let t = s;
  while (t >= 0 && !active(d, v, t)) {
    if (!tied(d, v, t - 1)) return -1;
    t--;
  }
  return t;
}

/** Steps the note starting on (s, voice v) sounds for, within the sequence length. */
export function noteSpan(d: Uint8Array, v: number, s: number): number {
  if (!active(d, v, s)) return 0;
  const length = Math.max(seqLength(d), s + 1);
  let n = 1;
  while (s + n < length && tied(d, v, s + n - 1) && !active(d, v, s + n)) n++;
  return n;
}

/** A voice is busy on step s if a note starts there or holds through it. */
function busy(d: Uint8Array, v: number, s: number) {
  const start = heldFrom(d, v, s);
  return start >= 0 && start + noteSpan(d, v, start) > s;
}

export const freeVoices = (d: Uint8Array, s: number) => Array.from({ length: VOICES }, (_, v) => v).filter((v) => !busy(d, v, s));

/* ------------------------------------------------------------ the shape */

export interface HeldNote extends VoiceNote {
  /** Steps this note sounds for, its ties included. */
  steps: number;
}

export interface Span {
  start: number;
  /** Steps the longest note sounds for. */
  steps: number;
  notes: HeldNote[];
}

/** Notes as they play: one span per step that starts notes, each note with its own length. */
export function spans(d: Uint8Array): Span[] {
  const out: Span[] = [];
  for (let s = 0; s < MAX_STEPS; s++) {
    const notes = stepNotes(d, s).map((n) => ({ ...n, steps: noteSpan(d, n.voice, s) }));
    if (notes.length) out.push({ start: s, steps: Math.max(...notes.map((x) => x.steps)), notes });
  }
  return out;
}

export type StepKind = "notes" | "tie" | "rest";

/** Per step: notes start there, notes from earlier steps hold through it, or nothing sounds. */
export function stepKinds(d: Uint8Array): StepKind[] {
  return Array.from({ length: MAX_STEPS }, (_, s) =>
    stepNotes(d, s).length ? "notes" : Array.from({ length: VOICES }, (_, v) => busy(d, v, s)).some(Boolean) ? "tie" : "rest");
}

export const hasSequence = (d: Uint8Array) => spans(d).some((sp) => sp.start < seqLength(d));

/** Voices sounding on step s (starting there or held into it). */
export const sounding = (d: Uint8Array, s: number) => Array.from({ length: VOICES }, (_, v) => v).filter((v) => busy(d, v, s));

/** One thing to do in the synth's REC mode: play a chord, or press WRITE (tie) or PROGRAM SETTINGS (rest) some times. */
export type Entry =
  | { kind: "notes"; step: number; notes: VoiceNote[] }
  | { kind: "tie" | "rest"; step: number; count: number };

/** The sequence as REC-mode entries, in order, up to its length. */
export function recordEntries(d: Uint8Array): Entry[] {
  const kinds = stepKinds(d);
  const out: Entry[] = [];
  for (let s = 0; s < seqLength(d); s++) {
    const k = kinds[s]!;
    const last = out[out.length - 1];
    if (k === "notes") out.push({ kind: "notes", step: s, notes: stepNotes(d, s).sort((a, b) => a.note - b.note) });
    else if (last && last.kind === k) last.count++;
    else out.push({ kind: k, step: s, count: 1 });
  }
  return out;
}

/**
 * True if REC mode can enter the sequence exactly: it ties whole steps, so
 * every tie must hold everything that was sounding, and no note may start
 * while another is held (a drone).
 */
export function recordable(d: Uint8Array): boolean {
  for (let s = 0; s < seqLength(d); s++) {
    const now = sounding(d, s);
    const starts = stepNotes(d, s).length;
    const held = now.length - starts;
    if (starts && held) return false;
    if (!starts && held && s > 0 && sounding(d, s - 1).join() !== now.join()) return false;
  }
  return true;
}

/* --------------------------------------------------------------- edits */

/** Clears voice v's tie chain from step s on (the note keeps sounding on s only). */
function untie(d: Uint8Array, v: number, s: number) {
  let t = s;
  while (tied(d, v, t)) {
    setTie(d, v, t, false);
    t++;
    if (active(d, v, t)) break;
  }
}

/** Longest the note on (s, voice v) can be before its voice is needed again or the sequence ends. */
export function maxNoteSpan(d: Uint8Array, v: number, s: number): number {
  const length = Math.max(seqLength(d), s + 1);
  let n = 1;
  while (s + n < length && !active(d, v, s + n)) n++;
  return n;
}

/** Sets how many steps the note on (s, voice v) sounds for (1 = no tie). */
export function setNoteSpan(d: Uint8Array, v: number, s: number, steps: number) {
  if (!active(d, v, s)) return;
  const n = Math.max(1, Math.min(maxNoteSpan(d, v, s), Math.round(steps)));
  untie(d, v, s);
  for (let t = s; t < s + n - 1; t++) setTie(d, v, t, true);
}

export type AddResult = { ok: true; voice: number } | { ok: false; why: "full" | "exists" };

/**
 * Adds a one-step note on step s. It goes in the free voice that stays free
 * longest, so it can be tied on later; notes held from earlier keep sounding.
 */
export function addNote(d: Uint8Array, s: number, note: number, vel = SPARE_VEL): AddResult {
  if (stepNotes(d, s).some((n) => n.note === note)) return { ok: false, why: "exists" };
  const free = freeVoices(d, s);
  if (!free.length) return { ok: false, why: "full" };
  const room = (v: number) => {
    let n = 1;
    while (s + n < MAX_STEPS && !active(d, v, s + n)) n++;
    return n;
  };
  const v = free.reduce((best, x) => (room(x) > room(best) ? x : best));
  setVoice(d, v, s, { note, vel });
  setTie(d, v, s, false);
  return { ok: true, voice: v };
}

/** Removes the note on (s, voice v) and its ties. */
export function removeNote(d: Uint8Array, v: number, s: number) {
  if (!active(d, v, s)) return;
  untie(d, v, s);
  setVoice(d, v, s, null);
}

export function moveNote(d: Uint8Array, v: number, s: number, to: number): boolean {
  to = clamp7(to);
  const cur = stepNotes(d, s).find((n) => n.voice === v);
  if (!cur || cur.note === to || stepNotes(d, s).some((n) => n.note === to)) return false;
  setVoice(d, v, s, { note: to, vel: cur.vel });
  return true;
}

/** Sets every note starting on step s to one velocity (1-127). */
export function setStepVelocity(d: Uint8Array, s: number, vel: number) {
  for (const n of stepNotes(d, s)) setVoice(d, n.voice, s, { note: n.note, vel });
}

/** Makes step s silent: removes its notes and cuts notes held into it. */
export function clearStep(d: Uint8Array, s: number) {
  for (let v = 0; v < VOICES; v++) {
    if (active(d, v, s)) removeNote(d, v, s);
    else if (busy(d, v, s)) untie(d, v, s - 1);
  }
}

/** Step record's tie: whatever sounds on s - 1 holds through s. Returns false if nothing does. */
export function tieInto(d: Uint8Array, s: number): boolean {
  if (s < 1) return false;
  const voices = Array.from({ length: VOICES }, (_, v) => v).filter((v) => busy(d, v, s - 1));
  if (!voices.length) return false;
  for (const n of stepNotes(d, s)) removeNote(d, n.voice, s);
  for (const v of voices) setTie(d, v, s - 1, true);
  if (s >= seqLength(d)) setSeqLength(d, s + 1);
  return true;
}

/** Step record's chord: step s plays exactly these notes (anything held into it is cut). */
export function setStepNotes(d: Uint8Array, s: number, notes: SeqNote[]) {
  clearStep(d, s);
  for (const n of notes.slice(0, VOICES)) addNote(d, s, n.note, n.vel);
}

export function clearSequence(d: Uint8Array) {
  for (let s = 0; s < MAX_STEPS; s++)
    for (let v = 0; v < VOICES; v++) {
      setVoice(d, v, s, null);
      setTie(d, v, s, false);
    }
}

/** Moves every note; returns false (and changes nothing) if one would leave 0-127. */
export function transpose(d: Uint8Array, semitones: number): boolean {
  const all = Array.from({ length: MAX_STEPS }, (_, s) => stepNotes(d, s));
  if (all.some((ns) => ns.some((n) => n.note + semitones < 0 || n.note + semitones > 127))) return false;
  all.forEach((ns, s) => ns.forEach((n) => setVoice(d, n.voice, s, { note: n.note + semitones, vel: n.vel })));
  return true;
}

interface RawStep {
  notes: (SeqNote | null)[];
  ties: boolean[];
}
const readRaw = (d: Uint8Array, s: number): RawStep => ({
  notes: Array.from({ length: VOICES }, (_, v) => (active(d, v, s) ? { note: d[NOTE + v * 64 + s]!, vel: d[VEL + v * 64 + s]! } : null)),
  ties: Array.from({ length: VOICES }, (_, v) => tied(d, v, s)),
});
function writeRaw(d: Uint8Array, s: number, r: RawStep) {
  for (let v = 0; v < VOICES; v++) {
    setVoice(d, v, s, r.notes[v] ?? null);
    setTie(d, v, s, r.ties[v]!);
  }
}

/** Rotates the first `length` steps by one (+1 = later, -1 = earlier). */
export function rotate(d: Uint8Array, dir: 1 | -1) {
  const length = seqLength(d);
  const steps = Array.from({ length }, (_, s) => readRaw(d, s));
  const moved = dir > 0 ? [steps[length - 1]!, ...steps.slice(0, -1)] : [...steps.slice(1), steps[0]!];
  moved.forEach((r, s) => writeRaw(d, s, r));
}

/** Copies steps 0..length-1 after themselves and doubles the length (up to 64). */
export function duplicate(d: Uint8Array): boolean {
  const length = seqLength(d);
  if (length * 2 > MAX_STEPS) return false;
  const steps = Array.from({ length }, (_, s) => readRaw(d, s));
  steps.forEach((r, s) => writeRaw(d, s + length, r));
  // a note held over the end of the first copy must stop there, as it did before
  for (let v = 0; v < VOICES; v++) setTie(d, v, length - 1, false);
  setSeqLength(d, length * 2);
  return true;
}

/* ------------------------------------------------------------- timing */

/** Steps per quarter note for each Clock Divide setting (1/2 … 1/64). */
const STEPS_PER_BEAT = [0.5, 1, 2, 3, 4, 6, 8, 16];

export function stepSeconds(bpm: number, clockDiv: number): number {
  return 60 / Math.max(30, bpm || 120) / (STEPS_PER_BEAT[clockDiv] ?? 4);
}

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
/** MIDI note name with middle C (60) as C4. */
export const noteName = (n: number) => `${NAMES[n % 12]}${Math.floor(n / 12) - 1}`;
export const isBlackKey = (n: number) => [1, 3, 6, 8, 10].includes(n % 12);

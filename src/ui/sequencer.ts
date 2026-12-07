/**
 * Step sequence editor: a piano roll over the program's 64 steps.
 *
 *   click an empty cell        add a note (and drag right to tie it on)
 *   drag a note's right edge   lengthen or shorten its tie
 *   drag a note up or down     change its pitch
 *   click a note               remove it
 *   velocity lane              drag to set the velocity of each step
 *   end handle on the ruler    sequence length
 *
 * Step record takes notes from the TEO-5's own keyboard (or a controller),
 * the way the synth's REC mode does: a chord is everything held together,
 * Space adds a rest, T a tie, Backspace steps back.
 *
 * Play sends the notes to the synth from the browser at the program's BPM
 * and clock divide, so edits are heard on the next pass.
 */
import { get } from "../patch";
import type { SysexLink } from "../midi/link";
import { buildEditBufferDump } from "../protocol/teo5";
import { CLOCK_DIVIDE } from "../protocol/params";
import {
  addNote, clearSequence, clearStep, duplicate, hasSequence, isBlackKey, MAX_STEPS, moveNote, noteName, noteSpan, removeNote, rotate,
  SEQ_END, SEQ_START, seqLength, setNoteSpan, setSeqLength, setStepNotes, setStepVelocity, spans, stepNotes, stepSeconds,
  tieInto, transpose, VOICES, type SeqNote,
} from "../sequence";
import { h, replace } from "./dom";

export interface SequencerHost {
  /** The open program; a new object means a different patch. */
  current(): { data: Uint8Array } | null;
  editable(): boolean;
  /** Called after every change to the program bytes. */
  changed(): void;
  link(): SysexLink | null;
  channel(): number;
  notify(text: string, kind?: "" | "good" | "bad"): void;
}

const ROW = 12;
const LOW = 0;
const HIGH = 127;
const ROWS = HIGH - LOW + 1;
const LANE = 56;
const pct = (steps: number) => `${(steps / MAX_STEPS) * 100}%`;
const rowTop = (note: number) => (HIGH - note) * ROW;

/** One octave of row shading, top row = note 127, repeated down the grid. */
const ROW_SHADING = (() => {
  const stops: string[] = [];
  for (let i = 0; i < 12; i++) {
    const n = HIGH - i;
    const c = isBlackKey(n) ? "rgba(0,0,0,0.38)" : "rgba(255,255,255,0.018)";
    stops.push(`${c} ${i * ROW}px ${(i + 1) * ROW - 1}px`, `${n % 12 === 0 ? "rgba(93,147,245,0.22)" : "rgba(255,255,255,0.04)"} ${(i + 1) * ROW - 1}px ${(i + 1) * ROW}px`);
  }
  return `linear-gradient(180deg, ${stops.join(", ")})`;
})();

export function createSequencer(host: SequencerHost) {
  let doc: { data: Uint8Array } | null = null;
  let undo: Uint8Array[] = [];
  let redo: Uint8Array[] = [];
  let recording = false;
  let cursor = 0;
  let audition = true;

  /* -------------------------------------------------------------- DOM */
  const summary = h("span", { class: "muted small mono" });
  const lengthInput = h("input", { class: "input num", type: "number", min: 1, max: MAX_STEPS, "aria-label": "Sequence length in steps" });
  const playBtn = h("button", { class: "btn btn-primary", onclick: () => (player.playing ? player.stop() : player.start()) }, "▶ Play on synth");
  const recBtn = h("button", { class: "btn", "aria-pressed": "false", onclick: () => setRecording(!recording) }, "● Step record");
  const undoBtn = h("button", { class: "btn btn-sm", onclick: () => doUndo(), title: "Undo (⌘Z)" }, "Undo");
  const redoBtn = h("button", { class: "btn btn-sm", onclick: () => doRedo(), title: "Redo (⇧⌘Z)" }, "Redo");
  const auditionBox = h("input", { type: "checkbox", checked: true, onchange: () => (audition = auditionBox.checked) });
  lengthInput.addEventListener("change", () => edit(() => setSeqLength(data(), +lengthInput.value)));

  const tool = (label: string, title: string, fn: () => boolean | void) =>
    h("button", { class: "btn btn-sm", title, onclick: () => edit(fn) }, label);
  const editTools = h("div", { class: "row sq-tools" },
    h("label", { class: "row tight small muted" }, "Length", lengthInput),
    h("span", { class: "sq-sep" }),
    h("span", { class: "small muted" }, "Transpose"),
    tool("−12", "Down an octave", () => shift(-12)),
    tool("−1", "Down a semitone", () => shift(-1)),
    tool("+1", "Up a semitone", () => shift(1)),
    tool("+12", "Up an octave", () => shift(12)),
    h("span", { class: "sq-sep" }),
    tool("◀ Shift", "Move every step one earlier (wraps around)", () => rotate(data(), -1)),
    tool("Shift ▶", "Move every step one later (wraps around)", () => rotate(data(), 1)),
    tool("Duplicate", "Copy the steps after themselves and double the length", () => {
      if (!duplicate(data())) return void host.notify("Duplicate needs a length of 32 steps or fewer.", "bad");
    }),
    tool("Clear", "Remove every note", () => clearSequence(data())),
    h("span", { class: "sq-sep" }),
    undoBtn, redoBtn,
  );

  const recTools = h("div", { class: "row sq-rec-tools" },
    h("span", { class: "sq-rec-dot" }),
    h("span", { class: "small" }, "Play notes on the TEO-5 (or a controller). Hold keys together for a chord."),
    h("button", { class: "btn btn-sm", onclick: () => recRest() }, "Rest (Space)"),
    h("button", { class: "btn btn-sm", onclick: () => recTie() }, "Tie (T)"),
    h("button", { class: "btn btn-sm", onclick: () => recBack() }, "Back (⌫)"),
    h("button", { class: "btn btn-sm", onclick: () => setRecording(false) }, "Done (Esc)"),
  );

  const ruler = h("div", { class: "sq-ruler" });
  const keys = h("div", { class: "sq-keys" });
  const grid = h("div", { class: "sq-grid" });
  grid.style.backgroundImage = `${ROW_SHADING}`;
  grid.style.height = `${ROWS * ROW}px`;
  keys.style.height = `${ROWS * ROW}px`;
  const notesLayer = h("div", { class: "sq-notes" });
  const beyond = h("div", { class: "sq-beyond" });
  const playhead = h("div", { class: "sq-playhead", hidden: true });
  const recCursor = h("div", { class: "sq-cursor", hidden: true });
  grid.append(beyond, notesLayer, recCursor, playhead);
  const body = h("div", { class: "sq-body" }, keys, grid);
  const lane = h("div", { class: "sq-lane" });
  const laneWrap = h("div", { class: "sq-lane-wrap" }, h("div", { class: "sq-lane-label small muted" }, "Vel"), lane);
  const rulerWrap = h("div", { class: "sq-ruler-wrap" }, h("div", { class: "sq-ruler-label" }), ruler);
  const roll = h("div", { class: "sq-roll" }, rulerWrap, body, laneWrap);
  const hint = h("p", { class: "small muted" });
  const el = h("section", { class: "card sq", id: "sequence", "aria-label": "Step sequence" },
    h("div", { class: "section-head" },
      h("div", { class: "row" }, h("h2", {}, "Sequence"), summary),
      h("div", { class: "row" },
        h("label", { class: "row tight small muted", title: "Play notes on the synth as you add or move them" }, auditionBox, "Hear notes"),
        recBtn, playBtn),
    ),
    editTools, recTools,
    h("div", { class: "sq-scroll" }, roll),
    hint,
  );

  for (let n = HIGH; n >= LOW; n--) {
    const key = h("button", { class: `sq-key${isBlackKey(n) ? " black" : ""}`, tabindex: -1, "data-note": n, title: noteName(n) }, n % 12 === 0 ? noteName(n) : "");
    key.addEventListener("pointerdown", (e) => onKey(n, e.shiftKey));
    keys.append(key);
  }

  /* ------------------------------------------------------------ state */
  const data = () => doc!.data;
  const snapshot = () => data().slice(SEQ_START, SEQ_END);
  const restore = (b: Uint8Array) => data().set(b, SEQ_START);

  /** Runs one change with an undo point; a callback returning false made no change. */
  function edit(fn: () => boolean | void) {
    if (!doc || !host.editable()) return;
    const before = snapshot();
    if (fn() === false) return;
    const after = snapshot();
    if (after.every((b, i) => b === before[i])) return;
    undo.push(before);
    if (undo.length > 200) undo.shift();
    redo = [];
    host.changed();
    draw();
  }
  let gestureStart: Uint8Array | null = null;
  const beginGesture = () => (gestureStart = snapshot());
  function endGesture() {
    if (!gestureStart) return;
    const after = snapshot();
    if (!after.every((b, i) => b === gestureStart![i])) {
      undo.push(gestureStart);
      redo = [];
      host.changed();
    }
    gestureStart = null;
    draw();
  }
  function doUndo() {
    const b = undo.pop();
    if (!b || !doc) return;
    redo.push(snapshot());
    restore(b);
    host.changed();
    draw();
  }
  function doRedo() {
    const b = redo.pop();
    if (!b || !doc) return;
    undo.push(snapshot());
    restore(b);
    host.changed();
    draw();
  }
  function shift(semis: number) {
    if (!transpose(data(), semis)) {
      host.notify("That would move a note out of the MIDI range (C-1 to G9).", "bad");
      return false;
    }
    return true;
  }

  /* ----------------------------------------------------------- render */
  function draw() {
    if (!doc) return;
    const d = data();
    const length = seqLength(d);
    const editable = host.editable();
    el.dataset.editable = String(editable);
    lengthInput.value = String(length);
    const div = CLOCK_DIVIDE[get(d, "clockDiv")] ?? "1/16";
    summary.textContent = hasSequence(d) ? `${length} steps · ${div} at ${get(d, "bpm")} BPM` : `empty · ${length} steps · ${div} at ${get(d, "bpm")} BPM`;
    editTools.hidden = !editable || recording;
    recTools.hidden = !recording;
    recBtn.hidden = !editable;
    recBtn.setAttribute("aria-pressed", String(recording));
    undoBtn.disabled = !undo.length;
    redoBtn.disabled = !redo.length;
    const link = host.link();
    playBtn.disabled = !link && !player.playing;
    playBtn.textContent = player.playing ? "■ Stop" : "▶ Play on synth";
    hint.textContent = editable
      ? "Click to add a note; drag right to tie it over the next steps. Drag a note's right edge to change its length (a chord's notes move together; hold Option to change one), drag it up or down to change pitch, click it to remove it. Empty steps are rests. Notes can overlap, so a long note can drone under others, up to 5 sounding at once. Click a key on the left to hear it (in step record, to enter it; Shift adds to the chord)."
      : "Turn on Edit (above) to change the sequence. Play sends the notes to the synth from this page; to hear the synth's own sequencer, press Hear on synth and then the TEO-5's play button.";

    beyond.style.left = pct(length);
    beyond.style.width = pct(MAX_STEPS - length);
    recCursor.hidden = !recording;
    recCursor.style.left = pct(cursor);
    recCursor.style.width = pct(1);

    // ruler
    const marks = Array.from({ length: MAX_STEPS }, (_, s) =>
      h("span", { class: `sq-tick${s % 4 === 0 ? " beat" : ""}${s >= length ? " off" : ""}`, style: `left:${pct(s)};width:${pct(1)}` }, s % 4 === 0 ? String(s + 1) : ""));
    const handle = h("div", { class: "sq-end", style: `left:${pct(length)}`, title: "Drag to set the length" });
    handle.addEventListener("pointerdown", (e) => dragLength(e, handle));
    replace(ruler, marks, handle);

    // notes
    const blocks: HTMLElement[] = [];
    for (const sp of spans(d)) {
      for (const n of sp.notes) {
        const b = h("div", {
          class: `sq-note${sp.start >= length ? " off" : ""}`,
          style: `left:${pct(sp.start)};width:${pct(n.steps)};top:${rowTop(n.note)}px;--vel:${(n.vel / 127).toFixed(2)};--steps:${n.steps}`,
          title: `${noteName(n.note)} · velocity ${n.vel}${n.steps > 1 ? ` · ${n.steps} steps` : ""} · step ${sp.start + 1}`,
          "data-start": sp.start, "data-voice": n.voice,
        }, h("span", { class: "sq-note-name" }, noteName(n.note)));
        blocks.push(b);
      }
    }
    replace(notesLayer, blocks);

    // velocity lane
    const bars: HTMLElement[] = [];
    spans(d).forEach(({ start: s, notes }) => {
      const w = 1 / notes.length;
      notes.forEach((n, i) =>
        bars.push(h("div", { class: `sq-vel${s >= length ? " off" : ""}`, style: `left:calc(${pct(s)} + ${pct(1)} * ${i * w} + 1px);width:calc(${pct(1)} * ${w} - 2px);height:${(n.vel / 127) * 100}%`, title: `Step ${s + 1} ${noteName(n.note)}: ${n.vel}` })));
    });
    replace(lane, bars);
  }

  /** Scroll so the notes (or middle C) are in view. */
  function centre() {
    const notes = spans(data()).flatMap((s) => s.notes.map((n) => n.note));
    const mid = notes.length ? (Math.min(...notes) + Math.max(...notes)) / 2 : 60;
    requestAnimationFrame(() => (body.scrollTop = rowTop(Math.round(mid)) - body.clientHeight / 2));
  }

  /* --------------------------------------------------------- pointers */
  const cellAt = (e: PointerEvent) => {
    const r = grid.getBoundingClientRect();
    const step = Math.max(0, Math.min(MAX_STEPS - 1, Math.floor(((e.clientX - r.left) / r.width) * MAX_STEPS)));
    const note = Math.max(LOW, Math.min(HIGH, HIGH - Math.floor((e.clientY - r.top) / ROW)));
    return { step, note };
  };

  grid.addEventListener("pointerdown", (e) => {
    if (!doc || !host.editable() || e.button !== 0) return;
    e.preventDefault();
    const d = data();
    const block = (e.target as HTMLElement).closest<HTMLElement>(".sq-note");
    const { step, note } = cellAt(e);
    beginGesture();
    let move: (ev: PointerEvent) => void;
    let up: (moved: boolean) => void = () => {};
    if (block) {
      const start = +block.dataset.start!;
      const voice = +block.dataset.voice!;
      const r = block.getBoundingClientRect();
      if (e.clientX > r.right - 8) {
        // a chord's notes of the same length move together; Alt (Option) changes just this note
        const len = noteSpan(d, voice, start);
        const group = e.altKey ? [voice] : stepNotes(d, start).filter((n) => noteSpan(d, n.voice, start) === len).map((n) => n.voice);
        move = (ev) => group.forEach((v) => setNoteSpan(d, v, start, cellAt(ev).step - start + 1));
      } else {
        move = (ev) => {
          const to = cellAt(ev).note;
          if (moveNote(d, voice, start, to)) hear([{ note: to, vel: 100 }]);
        };
        up = (moved) => {
          if (!moved) removeNote(d, voice, start);
        };
      }
    } else {
      if (step >= seqLength(d)) setSeqLength(d, step + 1);
      const res = addNote(d, step, note, lastVel(step));
      if (!res.ok) {
        if (res.why === "full") host.notify(`All ${VOICES} voices are already sounding on step ${step + 1} (held notes count). Shorten or remove one first.`, "bad");
        return endGesture();
      }
      hear([{ note, vel: 100 }]);
      move = (ev) => setNoteSpan(d, res.voice, step, cellAt(ev).step - step + 1);
    }
    draw();
    const x0 = e.clientX, y0 = e.clientY;
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      moved = true;
      move(ev);
      draw();
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      up(moved);
      endGesture();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  });

  /** New notes take the velocity of the notes already on the step, else 100. */
  const lastVel = (s: number) => stepNotes(data(), s)[0]?.vel ?? 100;

  grid.addEventListener("pointermove", (e) => {
    if (!host.editable()) return;
    const block = (e.target as HTMLElement).closest<HTMLElement>(".sq-note");
    grid.style.cursor = block ? (e.clientX > block.getBoundingClientRect().right - 8 ? "ew-resize" : "grab") : "crosshair";
  });

  lane.addEventListener("pointerdown", (e) => {
    if (!doc || !host.editable() || e.button !== 0) return;
    e.preventDefault();
    beginGesture();
    const set = (ev: PointerEvent) => {
      const r = lane.getBoundingClientRect();
      const s = Math.floor(((ev.clientX - r.left) / r.width) * MAX_STEPS);
      if (s < 0 || s >= MAX_STEPS) return;
      const vel = Math.max(1, Math.min(127, Math.round((1 - (ev.clientY - r.top) / r.height) * 127)));
      setStepVelocity(data(), s, vel);
      draw();
    };
    set(e);
    const onUp = () => {
      window.removeEventListener("pointermove", set);
      window.removeEventListener("pointerup", onUp);
      endGesture();
    };
    window.addEventListener("pointermove", set);
    window.addEventListener("pointerup", onUp);
  });

  function dragLength(e: PointerEvent, handle: HTMLElement) {
    if (!doc || !host.editable()) return;
    e.preventDefault();
    e.stopPropagation();
    beginGesture();
    const onMove = (ev: PointerEvent) => {
      const r = ruler.getBoundingClientRect();
      setSeqLength(data(), Math.round(((ev.clientX - r.left) / r.width) * MAX_STEPS));
      handle.style.left = pct(seqLength(data()));
      draw();
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      endGesture();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  ruler.addEventListener("pointerdown", (e) => {
    if (!recording || (e.target as HTMLElement).classList.contains("sq-end")) return;
    const r = ruler.getBoundingClientRect();
    cursor = Math.max(0, Math.min(MAX_STEPS - 1, Math.floor(((e.clientX - r.left) / r.width) * MAX_STEPS)));
    draw();
  });

  /* ------------------------------------------------------- audition */
  function hear(notes: SeqNote[], ms = 220) {
    const link = host.link();
    if (!audition || !link || player.playing) return;
    const ch = host.channel();
    const now = performance.now();
    try {
      for (const n of notes) {
        link.send(Uint8Array.of(0x90 | ch, n.note, Math.max(1, n.vel)), now);
        link.send(Uint8Array.of(0x80 | ch, n.note, 0), now + ms);
      }
    } catch {
      /* disconnected */
    }
  }

  /** On-screen keys: a click enters a note and moves on; Shift-click builds a chord first. */
  let keyChord: SeqNote[] = [];
  function onKey(note: number, shift: boolean) {
    if (recording) {
      if (!keyChord.some((n) => n.note === note) && keyChord.length < VOICES) keyChord.push({ note, vel: 100 });
      const notes = keyChord.slice();
      if (!shift) keyChord = [];
      edit(() => {
        setStepNotes(data(), cursor, notes);
        if (cursor >= seqLength(data())) setSeqLength(data(), cursor + 1);
        if (!shift) advance();
      });
    }
    hear([{ note, vel: 100 }]);
  }

  /* -------------------------------------------------------- recording */
  const held = new Set<number>();
  let chord: SeqNote[] = [];

  function setRecording(on: boolean) {
    if (on && !host.editable()) return;
    recording = on;
    held.clear();
    chord = [];
    if (on) {
      cursor = 0;
      if (player.playing) player.stop();
      host.notify("Step record: play notes on the TEO-5. Space = rest, T = tie, Backspace = back, Esc = done.");
    } else host.notify("");
    draw();
  }

  function advance() {
    keyChord = [];
    cursor++;
    if (cursor >= MAX_STEPS) {
      cursor = MAX_STEPS - 1;
      setRecording(false);
      host.notify("Recorded up to step 64, the most the TEO-5 holds.", "good");
    }
  }

  function recRest() {
    edit(() => {
      clearStep(data(), cursor);
      if (cursor >= seqLength(data())) setSeqLength(data(), cursor + 1);
      advance();
    });
  }
  function recTie() {
    edit(() => {
      if (!tieInto(data(), cursor)) return void host.notify("There's no note before this step to tie.", "bad");
      advance();
    });
  }
  function recBack() {
    keyChord = [];
    if (cursor === 0) return;
    cursor--;
    draw();
  }

  /** Notes from the TEO-5's keyboard or a controller. */
  function feed(msg: Uint8Array) {
    if (!recording || !doc || !host.editable()) return;
    const type = msg[0]! & 0xf0;
    const note = msg[1] ?? 0;
    const vel = msg[2] ?? 0;
    if (type === 0x90 && vel > 0) {
      if (!held.size) chord = [];
      held.add(note);
      if (chord.length < VOICES && !chord.some((n) => n.note === note)) chord.push({ note, vel });
      const notes = chord.slice();
      edit(() => {
        setStepNotes(data(), cursor, notes);
        if (cursor >= seqLength(data())) setSeqLength(data(), cursor + 1);
      });
    } else if (type === 0x80 || (type === 0x90 && vel === 0)) {
      if (!held.delete(note)) return;
      if (!held.size) {
        advance();
        draw();
      }
    }
  }

  window.addEventListener("keydown", (e) => {
    if (!el.isConnected || !doc) return;
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, select, dialog")) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "z" && host.editable()) {
      e.preventDefault();
      return e.shiftKey ? doRedo() : doUndo();
    }
    if (!recording || mod) return;
    if (e.key === " ") (e.preventDefault(), recRest());
    else if (e.key.toLowerCase() === "t") (e.preventDefault(), recTie());
    else if (e.key === "Backspace") (e.preventDefault(), recBack());
    else if (e.key === "Escape") (e.preventDefault(), setRecording(false));
    else if (e.key === "ArrowRight") (e.preventDefault(), (cursor = Math.min(MAX_STEPS - 1, cursor + 1)), draw());
    else if (e.key === "ArrowLeft") (e.preventDefault(), recBack());
  });

  /* ----------------------------------------------------------- player */
  const player = (() => {
    let timer = 0;
    let raf = 0;
    let step = 0;
    let next = 0;
    const timeline: { step: number; at: number }[] = [];
    const sounding = new Map<number, number>(); // note -> off time
    const LOOKAHEAD = 120;

    function schedule(link: SysexLink, s: number, at: number, stepMs: number) {
      const d = data();
      const ch = host.channel();
      const sp = spans(d).find((x) => x.start === s);
      if (sp) {
        for (const n of sp.notes) {
          // the synth gates for the whole step; end just before the next one so repeats retrigger
          const off = at + n.steps * stepMs - Math.min(8, stepMs * 0.05);
          link.send(Uint8Array.of(0x90 | ch, n.note, Math.max(1, Math.min(127, n.vel))), at);
          link.send(Uint8Array.of(0x80 | ch, n.note, 0), off);
          sounding.set(n.note, off);
        }
      }
      timeline.push({ step: s, at });
    }

    function tick() {
      const link = host.link();
      if (!link || !doc || !el.isConnected) return stop();
      const d = data();
      const stepMs = stepSeconds(get(d, "bpm"), get(d, "clockDiv")) * 1000;
      const now = performance.now();
      try {
        while (next < now + LOOKAHEAD) {
          if (step >= seqLength(d)) step = 0;
          schedule(link, step, next, stepMs);
          next += stepMs;
          step++;
        }
      } catch {
        stop();
      }
    }

    function frame() {
      const now = performance.now();
      while (timeline.length > 1 && timeline[1]!.at <= now) timeline.shift();
      const cur = timeline[0];
      if (cur && cur.at <= now) {
        playhead.hidden = false;
        playhead.style.left = pct(cur.step);
        playhead.style.width = pct(1);
      }
      raf = requestAnimationFrame(frame);
    }

    function start() {
      const link = host.link();
      if (!link || !doc) return;
      if (recording) setRecording(false);
      try {
        link.send(buildEditBufferDump(data())); // so the sound matches this patch
      } catch {
        return;
      }
      if (get(data(), "arpOn")) host.notify("The arpeggiator is on in this patch, so the synth will arpeggiate these notes.");
      step = 0;
      next = performance.now() + 150;
      timeline.length = 0;
      api.playing = true;
      timer = window.setInterval(tick, 25);
      tick();
      raf = requestAnimationFrame(frame);
      draw();
    }

    function stop() {
      clearInterval(timer);
      cancelAnimationFrame(raf);
      playhead.hidden = true;
      const was = api.playing;
      api.playing = false;
      const link = host.link();
      if (link && was) {
        const ch = host.channel();
        const silence = () => {
          try {
            for (const n of sounding.keys()) link.send(Uint8Array.of(0x80 | ch, n, 0));
            link.send(Uint8Array.of(0xb0 | ch, 123, 0));
          } catch {
            /* gone */
          }
        };
        silence();
        setTimeout(() => (silence(), sounding.clear()), LOOKAHEAD + 30); // catch notes already queued
      }
      if (doc) draw();
    }

    const api = { playing: false, start, stop };
    return api;
  })();

  /* -------------------------------------------------------------- API */
  return {
    el,
    feed,
    /** Re-read the open program (call when it changes or Edit is toggled). */
    update() {
      const next = host.current();
      if (next !== doc) {
        if (player.playing) player.stop();
        recording = false;
        doc = next;
        undo = [];
        redo = [];
        if (doc) centre();
      }
      if (recording && !host.editable()) recording = false;
      if (doc) draw();
    },
    stop() {
      if (player.playing) player.stop();
      if (recording) setRecording(false);
    },
  };
}

export type Sequencer = ReturnType<typeof createSequencer>;

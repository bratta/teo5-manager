/**
 * The "how to recreate this patch" booklet: a vector PDF, US Letter landscape.
 * Page 1 is the whole panel at a glance; the following pages walk through
 * the panel section by section with the steps from steps.ts.
 */
import { jsPDF } from "jspdf";
import { centre, formatValue, fraction } from "../format";
import { readName, readParam } from "../patch";
import { CLOCK_DIVIDE, MOD_DESTS, MOD_SOURCES, PARAMS, PARAM_BY_ID, type ParamDef, type Section } from "../protocol/params";
import { hasSequence, isBlackKey, noteName, recordable, recordEntries, seqLength, spans, type Entry } from "../sequence";
import { slotLabel, type Slot } from "../slots";
import { matrixRows } from "../ui/details";
import { buildChapters, changedIds, type Chapter } from "./steps";

export interface BookletOptions {
  source: string;
  slot: Slot | null;
  paper?: "letter" | "a4";
}

type RGB = [number, number, number];
const INK: RGB = [20, 21, 25];
const MUTED: RGB = [110, 115, 125];
const LINE: RGB = [210, 213, 220];
const BLUE: RGB = [47, 111, 224];
const RED: RGB = [230, 45, 35];
const PANEL: RGB = [24, 25, 30];
const WHITE: RGB = [255, 255, 255];

/** Standard PDF fonts are WinAnsi: replace characters they can't show. */
const clean = (s: string) => s.replace(/→/g, "->").replace(/[^\x20-\x7e -ÿ–—‘’“”•·]/g, "");

export async function buildBooklet(data: Uint8Array, opts: BookletOptions): Promise<Uint8Array> {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: opts.paper ?? "letter" });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 36;
  const name = readName(data) || "Untitled";
  const changed = changedIds(data);
  const chapters = buildChapters(data);
  const v = (id: string) => readParam(data, PARAM_BY_ID.get(id)!);

  const color = (c: RGB, what: "fill" | "draw" | "text") =>
    what === "fill" ? doc.setFillColor(...c) : what === "draw" ? doc.setDrawColor(...c) : doc.setTextColor(...c);
  const text = (s: string | string[], x: number, y: number, o: { size?: number; bold?: boolean; c?: RGB; align?: "left" | "center" | "right"; maxWidth?: number } = {}) => {
    doc.setFont("helvetica", o.bold ? "bold" : "normal");
    doc.setFontSize(o.size ?? 9);
    color(o.c ?? INK, "text");
    doc.text(Array.isArray(s) ? s.map(clean) : clean(s), x, y, { align: o.align ?? "left", ...(o.maxWidth ? { maxWidth: o.maxWidth } : {}) });
  };
  const wrap = (s: string, width: number, size: number) => {
    doc.setFontSize(size);
    return doc.splitTextToSize(clean(s), width) as string[];
  };

  function arc(cx: number, cy: number, r: number, fromDeg: number, toDeg: number) {
    const a = Math.min(fromDeg, toDeg);
    const b = Math.max(fromDeg, toDeg);
    if (b - a < 0.5) return;
    const n = Math.max(2, Math.ceil((b - a) / 6));
    const pt = (deg: number) => [cx + r * Math.sin((deg * Math.PI) / 180), cy - r * Math.cos((deg * Math.PI) / 180)] as const;
    const [x0, y0] = pt(a);
    doc.moveTo(x0, y0);
    for (let i = 1; i <= n; i++) {
      const [x, y] = pt(a + ((b - a) * i) / n);
      doc.lineTo(x, y);
    }
    doc.stroke();
  }

  /** A knob drawing: track, value arc, pointer. */
  function knob(d: ParamDef, value: number, cx: number, cy: number, r: number, label: string, highlight: boolean) {
    const f = fraction(d, value);
    const deg = -135 + 270 * f;
    doc.setLineCap("round");
    doc.setLineWidth(r * 0.16);
    color(LINE, "draw");
    arc(cx, cy, r, -135, 135);
    color(highlight ? RED : BLUE, "draw");
    const zero = d.kind === "bipolar" ? -135 + 270 * fraction(d, centre(d)) : -135;
    arc(cx, cy, r, zero, deg);
    color(PANEL, "fill");
    doc.circle(cx, cy, r * 0.68, "F");
    doc.setLineWidth(r * 0.12);
    color(WHITE, "draw");
    const rad = (deg * Math.PI) / 180;
    doc.line(cx, cy, cx + Math.sin(rad) * r * 0.62, cy - Math.cos(rad) * r * 0.62);
    doc.setLineCap("butt");
    text(label.toUpperCase(), cx, cy + r + 8, { size: Math.max(5.5, r * 0.42), bold: true, align: "center", c: highlight ? RED : INK });
    text(formatValue(d, value), cx, cy + r + 8 + Math.max(6.5, r * 0.5), { size: Math.max(5.5, r * 0.42), align: "center", c: MUTED });
  }

  function led(on: boolean, x: number, y: number, label: string, highlight: boolean, size = 7) {
    color(on ? RED : [235, 230, 230], "fill");
    color(on ? [170, 20, 15] : LINE, "draw");
    doc.setLineWidth(0.6);
    doc.roundedRect(x, y, size * 1.7, size, 1.2, 1.2, "FD");
    text(label.toUpperCase(), x + size * 1.7 + 4, y + size * 0.8, { size: size * 0.95, bold: true, c: highlight ? RED : INK });
  }

  function header(title: string, sub: string, page: number) {
    color(PANEL, "fill");
    doc.rect(0, 0, W, 64, "F");
    color(BLUE, "draw");
    doc.setLineWidth(0.6);
    for (let y = 8; y < 64; y += 7) doc.line(0, y, W, y);
    color(PANEL, "fill");
    doc.rect(M - 8, 10, W - 2 * M + 16, 46, "F");
    doc.setLineWidth(1.3);
    color(WHITE, "draw");
    doc.roundedRect(M, 20, 52, 24, 3, 3, "S");
    text("TEO-5", M + 26, 36.5, { size: 12, bold: true, c: WHITE, align: "center" });
    text(title, M + 66, 31, { size: 16, bold: true, c: WHITE });
    text(sub, M + 66, 46, { size: 9, c: [190, 196, 210] });
    text(String(page), W - M, 36.5, { size: 10, c: [190, 196, 210], align: "right" });
    text(`${name}  ·  TEO-5 Manager`, M, H - 18, { size: 7.5, c: MUTED });
    text(`Page ${page}`, W - M, H - 18, { size: 7.5, c: MUTED, align: "right" });
  }

  function sectionBox(title: string, x: number, y: number, w: number, h: number) {
    color([246, 247, 249], "fill");
    color(LINE, "draw");
    doc.setLineWidth(0.6);
    doc.roundedRect(x, y, w, h, 4, 4, "FD");
    color(PANEL, "fill");
    doc.roundedRect(x, y, w, 14, 4, 4, "F");
    doc.rect(x, y + 8, w, 6, "F");
    text(title.toUpperCase(), x + w / 2, y + 10, { size: 7, bold: true, c: WHITE, align: "center" });
  }

  /** Lay out knobs, LEDs and readouts for some parameters in a box; returns used height. */
  function controls(ids: string[], x: number, y: number, w: number, r: number, dryRun = false): number {
    const label = shortLabel;
    const cellW = r * 3.6;
    const knobH = r * 2 + 26;
    let cx = x;
    let cy = y;
    let rowH = 0;
    const place = (cw: number, ch: number, draw: (px: number, py: number) => void) => {
      if (cx + cw > x + w && cx > x) {
        cx = x;
        cy += rowH + 6;
        rowH = 0;
      }
      if (!dryRun) draw(cx, cy);
      cx += cw;
      rowH = Math.max(rowH, ch);
    };
    for (const id of ids) {
      const d = PARAM_BY_ID.get(id)!;
      const value = v(id);
      const hl = changed.has(id);
      if (d.kind === "knob" || d.kind === "bipolar") {
        place(cellW, knobH, (px, py) => knob(d, value, px + cellW / 2, py + r + 2, r, label(d), hl));
      } else if (d.kind === "toggle") {
        place(cellW * 1.25, 16, (px, py) => led(value > 0, px + 4, py + 4, label(d), hl, r * 0.5));
      } else {
        const cw = Math.min(w, cellW * 2.2);
        place(cw, 26, (px, py) => {
          text(label(d).toUpperCase(), px + 4, py + 9, { size: r * 0.42, bold: true, c: hl ? RED : INK });
          text(formatValue(d, value), px + 4, py + 19, { size: r * 0.5, c: MUTED, maxWidth: cw - 8 });
        });
      }
    }
    return cy + rowH - y;
  }

  /* ---------------------------------------------------------- page 1 */

  const subline = [opts.slot ? `Program ${slotLabel(opts.slot)}` : null, opts.source, new Date().toLocaleDateString()].filter(Boolean).join("  ·  ");
  header(name, subline, 1);

  const OVERVIEW: [string, Section[], number][][] = [
    [["LFO 1", ["lfo1"], 1.3], ["LFO 2", ["lfo2"], 1.3], ["Clock", ["clock"], 0.7], ["Arpeggiator", ["arp"], 1], ["Effect", ["effect"], 1.6], ["Reverb", ["reverb"], 1.4]],
    [["Pitch · Mod", ["pitch"], 0.9], ["Oscillator 1", ["osc1"], 1.1], ["Oscillator 2", ["osc2"], 1.3], ["Osc mod", ["oscmod"], 0.5], ["Filter", ["filter"], 1.2], ["Mixer", ["mixer"], 1.7]],
    [["Envelope 1", ["env1"], 2], ["Envelope 2", ["env2"], 2], ["Env routing", ["envs"], 1], ["Master", ["master"], 0.6]],
  ];
  const panelIds = (sections: Section[]) =>
    PARAMS.filter((d) => sections.includes(d.section) && !MENU_ONLY.has(d.id)).map((d) => d.id);

  let y = 80;
  const r = 9.5;
  for (const row of OVERVIEW) {
    const total = row.reduce((n, [, , f]) => n + f, 0);
    const gap = 6;
    const avail = W - 2 * M - gap * (row.length - 1);
    const heights = row.map(([, s, f]) => controls(panelIds(s), 0, 0, (avail * f) / total - 8, r, true));
    const hRow = Math.max(...heights) + 20;
    let x = M;
    for (const [title, sections, f] of row) {
      const w = (avail * f) / total;
      sectionBox(title, x, y, w, hRow);
      controls(panelIds(sections), x + 4, y + 18, w - 8, r);
      x += w + gap;
    }
    y += hRow + 6;
  }

  // mod matrix summary + how to use
  const colW = (W - 2 * M - 16) / 2;
  const boxTop = y + 4;
  sectionBox("Mod matrix", M, boxTop, colW, H - 40 - boxTop);
  const active = matrixRows(data).filter((m) => m.active);
  let my = boxTop + 26;
  if (!active.length) text("No modulation routings.", M + 10, my, { c: MUTED });
  for (const m of active.slice(0, 9)) {
    text(`${m.n}.`, M + 10, my, { bold: true, c: RED });
    text(`${MOD_SOURCES[m.source]} -> ${MOD_DESTS[m.dest]}`, M + 26, my, { size: 9 });
    text(formatValue(PARAM_BY_ID.get(`mod${m.n}Amt`)!, m.amount), M + colW - 10, my, { size: 9, align: "right", c: MUTED });
    my += 11.5;
  }
  if (active.length > 9) text(`…and ${active.length - 9} more (see page ${chapters.findIndex((c) => c.sections.includes("matrix")) + 2}).`, M + 10, my, { c: MUTED });

  const hx = M + colW + 16;
  const total = chapters.reduce((n, c) => n + c.steps.length, 0);
  sectionBox(`How to use this booklet  ·  ${total} step${total === 1 ? "" : "s"} in all`, hx, boxTop, colW, H - 40 - boxTop);
  const howTo = [
    "Start from the Basic Program: press GLOBAL, turn SELECT to “Basic Program” and press WRITE once. (Pressing WRITE a second time would store it over the current program.)",
    "Work through the following pages in order. Each lists only what differs from the Basic Program; red labels on the drawings mark those controls.",
    "Knob positions are given as clock hours, with the exact value in brackets. Watch the display while turning to land on the exact value.",
    `When it sounds right, store it: press WRITE, choose a slot, press WRITE again.`,
    ...(hasSequence(data) ? ["The last page shows the program's step sequence and how to enter it with the sequencer's record button."] : []),
  ];
  let hy = boxTop + 26;
  howTo.forEach((s, i) => {
    text(`${i + 1}`, hx + 12, hy, { bold: true, c: BLUE, size: 9 });
    const lines = wrap(s, colW - 40, 8);
    doc.setLineHeightFactor(1.2);
    text(lines, hx + 26, hy, { size: 8 });
    hy += lines.length * 9.6 + 4;
  });

  /* ------------------------------------------------------ chapter pages */

  let page = 1;
  for (const chapter of chapters) {
    page++;
    doc.addPage();
    header(chapter.title, name, page);
    page = drawChapter(chapter, page);
  }

  function drawChapter(chapter: Chapter, startPage: number): number {
    let pg = startPage;
    const leftW = 330;
    const lx = M;
    let ly = 80;
    text(chapter.intro, M, ly, { size: 10, c: MUTED, maxWidth: W - 2 * M });
    ly += 18;

    // left: drawings of the sections in this chapter
    for (const section of chapter.sections) {
      if (section === "matrix") {
        const rows = matrixRows(data).filter((m) => m.active || ["Source", "Amt", "Dest"].some((k) => changed.has(`mod${m.n}${k}`)));
        if (!rows.length) continue;
        const hBox = 18 + rows.length * 11 + 8;
        sectionBox("Mod matrix", lx, ly, leftW, hBox);
        let ty = ly + 26;
        for (const m of rows) {
          const c: RGB = m.active ? INK : [175, 178, 186];
          text(String(m.n), lx + 10, ty, { size: 7.5, bold: true, c: m.active ? RED : c });
          text(MOD_SOURCES[m.source] ?? "", lx + 28, ty, { size: 7.5, c });
          text(formatValue(PARAM_BY_ID.get(`mod${m.n}Amt`)!, m.amount), lx + 140, ty, { size: 7.5, c, align: "right" });
          text(MOD_DESTS[m.dest] ?? "", lx + 152, ty, { size: 7.5, c });
          ty += 11;
        }
        ly += hBox + 8;
        continue;
      }
      const ids = PARAMS.filter((d) => d.section === section).map((d) => d.id);
      if (!ids.length) continue;
      const menu = ids.filter((id) => MENU_ONLY.has(id));
      const panelControls = ids.filter((id) => !MENU_ONLY.has(id));
      const hControls = panelControls.length ? controls(panelControls, 0, 0, leftW - 8, 13, true) : 0;
      const hMenu = menu.length * 11;
      const hBox = 20 + hControls + (menu.length ? hMenu + 10 : 0) + 6;
      if (ly + hBox > H - 40) break; // drawings are a guide; the steps carry on regardless
      sectionBox(SECTION_TITLES[section] ?? section, lx, ly, leftW, hBox);
      if (panelControls.length) controls(panelControls, lx + 4, ly + 20, leftW - 8, 13);
      let my2 = ly + 20 + hControls + (panelControls.length ? 10 : 4);
      for (const id of menu) {
        const d = PARAM_BY_ID.get(id)!;
        text(d.label, lx + 10, my2, { size: 7.5, c: changed.has(id) ? RED : INK, bold: changed.has(id) });
        text(formatValue(d, v(id)), lx + leftW - 10, my2, { size: 7.5, c: MUTED, align: "right" });
        my2 += 11;
      }
      if (section === "env1" || section === "env2") envelope(section === "env1" ? 1 : 2, lx + leftW - 120, ly + 3, 110, 10);
      ly += hBox + 8;
    }

    // right: numbered steps
    const sx = M + leftW + 24;
    const sw = W - M - sx;
    let sy = 104;
    if (!chapter.steps.length) {
      text("Nothing to change here: leave this part as in the Basic Program.", sx, sy, { size: 10, c: MUTED });
      return pg;
    }
    chapter.steps.forEach((step, i) => {
      const lines = wrap(step.text, sw - 30, 10);
      const h = lines.length * 12.5 + 8;
      if (sy + h > H - 36) {
        pg++;
        doc.addPage();
        header(`${chapter.title} (continued)`, name, pg);
        sy = 90;
      }
      color(BLUE, "fill");
      doc.circle(sx + 8, sy - 3.5, 8, "F");
      text(String(i + 1), sx + 8, sy, { size: 8.5, bold: true, c: WHITE, align: "center" });
      text(lines, sx + 24, sy, { size: 10 });
      sy += h;
    });
    return pg;
  }

  /* ------------------------------------------------------ sequence page */

  if (hasSequence(data)) {
    page++;
    doc.addPage();
    sequencePage(page);
  }

  function sequencePage(startPage: number) {
    let pg = startPage;
    const length = seqLength(data);
    const sub = `${name}  ·  ${length} steps  ·  ${CLOCK_DIVIDE[v("clockDiv")] ?? ""} at ${v("bpm")} BPM`;
    header("Step sequence", sub, pg);
    text("The notes the sequencer plays, step by step. Brighter notes are played harder; long bars are tied notes.", M, 80, { size: 10, c: MUTED });

    // piano roll
    const sp = spans(data).filter((x) => x.start < length);
    const notes = sp.flatMap((x) => x.notes.map((n) => n.note));
    let lo = Math.min(...notes) - 2;
    let hi = Math.max(...notes) + 2;
    while (hi - lo + 1 < 24) (lo -= 1), (hi += 1);
    const rows = hi - lo + 1;
    const keysW = 30;
    const gx = M + keysW;
    const gy = 100;
    const gw = W - M - gx;
    const rowH = Math.min(8, 200 / rows);
    const gh = rows * rowH;
    const colW = gw / length;
    const rowY = (n: number) => gy + (hi - n) * rowH;
    color([250, 250, 252], "fill");
    color(LINE, "draw");
    doc.setLineWidth(0.6);
    doc.rect(gx, gy, gw, gh, "FD");
    for (let n = lo; n <= hi; n++) {
      const y0 = rowY(n);
      if (isBlackKey(n)) {
        color([236, 238, 242], "fill");
        doc.rect(gx, y0, gw, rowH, "F");
        color(PANEL, "fill");
        doc.rect(M, y0, keysW * 0.62, rowH, "F");
      } else {
        color(WHITE, "fill");
        color(LINE, "draw");
        doc.setLineWidth(0.3);
        doc.rect(M, y0, keysW, rowH, "FD");
      }
    }
    for (let n = lo; n <= hi; n++) {
      if (n % 12 !== 0) continue;
      color(BLUE, "draw");
      doc.setLineWidth(0.4);
      doc.line(gx, rowY(n) + rowH, gx + gw, rowY(n) + rowH);
      text(noteName(n), M - 3, rowY(n) + rowH - 0.5, { size: 6, align: "right", c: MUTED });
    }
    for (let s = 0; s <= length; s++) {
      color(s % 4 === 0 ? [180, 185, 196] : [228, 230, 235], "draw");
      doc.setLineWidth(s % 16 === 0 ? 0.9 : 0.4);
      doc.line(gx + s * colW, gy, gx + s * colW, gy + gh);
      if (s % 4 === 0 && s < length) text(String(s + 1), gx + s * colW + 2, gy - 3, { size: 6.5, c: MUTED });
    }
    for (const x of sp)
      for (const n of x.notes) {
        const k = 0.35 + 0.65 * (n.vel / 127);
        const fill: RGB = [255 - (255 - RED[0]) * k, 255 - (255 - RED[1]) * k, 255 - (255 - RED[2]) * k];
        color(fill, "fill");
        color([150, 25, 20], "draw");
        doc.setLineWidth(0.4);
        doc.roundedRect(gx + x.start * colW + 0.6, rowY(n.note) + 0.5, Math.min(n.steps, length - x.start) * colW - 1.2, rowH - 1, 1, 1, "FD");
      }

    // how to enter it
    let y = gy + gh + 22;
    const exact = recordable(data);
    const how = [
      "Set the BPM and clock divide as on the Performance page, then press the sequencer's record button.",
      "Enter the steps below in order. Hold a chord's keys together; let go before the next step. A tie is the write button, a rest the program settings button.",
      "Press play to hear it. Store the program (WRITE, slot, WRITE) to keep the sequence with it.",
    ];
    const colGap = 18;
    const howW = (W - 2 * M - colGap) * 0.36;
    let hy = y;
    sectionBox("Recording it on the synth", M, y - 12, howW, 14 + how.length * 34 + (exact ? 0 : 40));
    hy += 14;
    how.forEach((line, i) => {
      text(String(i + 1), M + 10, hy, { bold: true, c: BLUE, size: 9 });
      const lines = wrap(line, howW - 34, 8.5);
      doc.setLineHeightFactor(1.2);
      text(lines, M + 24, hy, { size: 8.5 });
      hy += Math.max(34, lines.length * 10.5 + 6);
    });
    if (!exact) {
      const warn = wrap("Some notes here hold while others play, or only part of a chord is tied. Record mode ties whole steps, so it can only get close: send the program from TEO-5 Manager for the exact sequence.", howW - 24, 8);
      text(warn, M + 10, hy - 4, { size: 8, c: RED });
    }

    // entries in columns
    const ex = M + howW + colGap;
    const ew = W - M - ex;
    const cols = 3;
    const cw = ew / cols;
    const lineH = 11;
    const entries = recordEntries(data);
    const label = (e: Entry) => {
      const last = e.kind === "notes" ? e.step : e.step + e.count - 1;
      return last === e.step ? String(e.step + 1) : `${e.step + 1}–${last + 1}`;
    };
    const describe = (e: Entry) => {
      if (e.kind !== "notes") return e.kind === "tie" ? { main: `Tie: write ×${e.count}`, c: BLUE } : { main: `Rest: program settings ×${e.count}`, c: MUTED };
      const vels = e.notes.map((n) => n.vel);
      const vel = Math.min(...vels) === Math.max(...vels) ? `vel ${vels[0]}` : `vel ${Math.min(...vels)}–${Math.max(...vels)}`;
      return { main: e.notes.map((n) => noteName(n.note)).join("  "), c: INK, vel };
    };
    const top = y - 12;
    let col = 0;
    let ey = top + 6;
    const bottom = H - 34;
    text("STEP", ex, top, { size: 6.5, bold: true, c: MUTED });
    for (const e of entries) {
      if (ey + lineH > bottom) {
        col++;
        ey = top + 6;
        if (col >= cols) {
          pg++;
          doc.addPage();
          header("Step sequence (continued)", sub, pg);
          col = 0;
          ey = 96;
        }
      }
      const x0 = ex + col * cw;
      const d = describe(e);
      doc.setFont("helvetica", e.kind === "notes" ? "bold" : "normal");
      doc.setFontSize(8.5);
      const mainW = doc.getTextWidth(clean(d.main));
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7);
      const velW = "vel" in d && d.vel ? doc.getTextWidth(d.vel) : 0;
      const below = velW > 0 && 30 + mainW + 6 + velW > cw - 10; // no room beside the notes: velocity goes under them
      text(label(e), x0, ey + 8, { size: 8, bold: true, c: RED });
      text(d.main, x0 + 30, ey + 8, { size: 8.5, c: d.c, bold: e.kind === "notes" });
      if (velW) text(d.vel!, below ? x0 + 30 : x0 + cw - 10, below ? ey + 16.5 : ey + 8, { size: 7, c: MUTED, align: below ? "left" : "right" });
      ey += below ? lineH + 8 : lineH;
    }
  }

  /** A small DADSR drawing for an envelope. */
  function envelope(n: 1 | 2, x: number, y: number, w: number, h: number) {
    const g = (id: string) => v(`env${n}${id}`);
    const dl = g("Delay") / 127;
    const a = g("Attack") / 255;
    const d = g("Decay") / 255;
    const s = g("Sustain") / 127;
    const r2 = g("Release") / 255;
    const seg = (w - 8) / (dl + a + d + 0.6 + r2 || 1);
    const pts: [number, number][] = [];
    let px = x;
    const base = y + h;
    pts.push([px, base]);
    px += dl * seg;
    pts.push([px, base]);
    px += a * seg;
    pts.push([px, y]);
    px += d * seg;
    pts.push([px, base - s * h]);
    px += 0.6 * seg;
    pts.push([px, base - s * h]);
    px += r2 * seg;
    pts.push([px, base]);
    doc.setLineWidth(1);
    color(WHITE, "draw");
    doc.moveTo(pts[0]![0], pts[0]![1]);
    for (const [qx, qy] of pts.slice(1)) doc.lineTo(qx, qy);
    doc.stroke();
  }

  return new Uint8Array(doc.output("arraybuffer"));
}

const MIXER_LABELS: Record<string, string> = {
  osc1On: "Osc 1", osc2On: "Osc 2", subOn: "Sub", noiseOn: "Noise",
  osc1Level: "Osc 1 lvl", osc2Level: "Osc 2 lvl", subLevel: "Sub lvl", noiseLevel: "Noise lvl", noiseType: "Noise type",
};

/** Short labels for drawings (the box title says which oscillator, LFO or envelope). */
function shortLabel(d: ParamDef): string {
  if (MIXER_LABELS[d.id]) return MIXER_LABELS[d.id]!;
  return d.label
    .replace(/^(Osc [12]|LFO [12]|Env [12]) /, "")
    .replace("Frequency", "Freq")
    .replace("Pulse Width", "PW")
    .replace("Triangle", "Tri")
    .replace(" (LP-Notch-HP)", "");
}

const SECTION_TITLES: Partial<Record<Section, string>> = {
  osc1: "Oscillator 1", osc2: "Oscillator 2", oscmod: "Osc mod", mixer: "Mixer (Filter section buttons)", filter: "Filter",
  env1: "Envelope 1", env2: "Envelope 2", envs: "Envelope routing", lfo1: "LFO 1", lfo2: "LFO 2", master: "Master",
  effect: "Effect", reverb: "Reverb", pitch: "Pitch · Mod", unison: "Unison", program: "Program menu", clock: "Clock",
  arp: "Arpeggiator", split: "Key split",
};

/** Parameters with no panel control: listed as text, not drawn as knobs. */
const MENU_ONLY = new Set(
  PARAMS.filter(
    (d) =>
      ["program", "unison", "split"].includes(d.section) ||
      ["osc1Detune", "osc2Glide", "lfo1SyncRate", "lfo2SyncRate", "lfo1Reset", "lfo2Reset", "lfo1Slew", "lfo2Slew", "env1Delay", "env2Delay", "env1Dest", "fxSyncRate", "arpRelatch", "noiseType"].includes(d.id),
  ).map((d) => d.id),
);

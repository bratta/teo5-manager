/**
 * The TEO-5 front panel, section by section as in doc/teo5-interface.jpg.
 * Shows a program's values; when editable, knobs drag, LEDs click and
 * onChange reports each change (used for live NRPN editing).
 */
import { bottomValue, centre, formatValue, fraction, topValue } from "../format";
import { readName, readParam } from "../patch";
import { FX_KNOBS, FX_TYPES, PARAM_BY_ID, type ParamDef } from "../protocol/params";
import { hasSequence, seqLength } from "../sequence";
import { h } from "./dom";

export interface PanelOptions {
  onOpenMatrix: () => void;
  onOpenSettings: () => void;
  onChange?: (def: ParamDef, value: number) => void;
}

export interface PanelHandle {
  el: HTMLElement;
  update(data: Uint8Array): void;
  setEditable(on: boolean): void;
}

const SVG = "http://www.w3.org/2000/svg";
const svg = (tag: string, attrs: Record<string, string | number>) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
};

const polar = (r: number, deg: number) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [24 + r * Math.cos(a), 24 + r * Math.sin(a)] as const;
};
function arc(r: number, from: number, to: number) {
  if (Math.abs(to - from) < 0.5) return "";
  const [x1, y1] = polar(r, Math.min(from, to));
  const [x2, y2] = polar(r, Math.max(from, to));
  return `M ${x1} ${y1} A ${r} ${r} 0 ${Math.abs(to - from) > 180 ? 1 : 0} 1 ${x2} ${y2}`;
}

/** Ids that appear on the panel itself; everything else goes in the Program settings drawer. */
export const PANEL_IDS = new Set<string>();

export function createPanel(opts: PanelOptions): PanelHandle {
  let data: Uint8Array = new Uint8Array(4102);
  let editable = false;
  const updaters: (() => void)[] = [];
  const val = (id: string) => readParam(data, PARAM_BY_ID.get(id)!);
  const def = (id: string) => {
    const d = PARAM_BY_ID.get(id);
    if (!d) throw new Error(`no parameter ${id}`);
    PANEL_IDS.add(id);
    return d;
  };
  const change = (d: ParamDef, v: number) => {
    const clamped = Math.max(bottomValue(d), Math.min(topValue(d), Math.round(v)));
    if (clamped === readParam(data, d)) return;
    opts.onChange?.(d, clamped);
  };

  /* ---------------------------------------------------------- controls */

  function knob(id: string, label?: string, size: "sm" | "md" | "lg" = "md") {
    const d = def(id);
    const s = svg("svg", { viewBox: "0 0 48 48", class: `knob-svg ${size}`, "aria-hidden": "true" });
    const track = svg("path", { class: "knob-track", d: arc(20, -135, 135) });
    const fill = svg("path", { class: "knob-fill" });
    const body = svg("circle", { class: "knob-body", cx: 24, cy: 24, r: 14 });
    const pointer = svg("line", { class: "knob-pointer", x1: 24, y1: 24, x2: 24, y2: 12 });
    s.append(track, fill, body, pointer);
    const value = h("span", { class: "knob-value mono" });
    const name = h("span", { class: "knob-label" }, label ?? d.label);
    const el = h("div", { class: `knob ${size}`, tabindex: 0, role: "slider", "aria-label": d.label, "data-param": id });
    el.append(s, name, value);
    const bip = d.kind === "bipolar";
    updaters.push(() => {
      const v = val(id);
      const f = fraction(d, v);
      const deg = -135 + 270 * f;
      const zero = bip ? -135 + 270 * fraction(d, centre(d)) : -135;
      fill.setAttribute("d", arc(20, zero, deg));
      pointer.setAttribute("transform", `rotate(${deg} 24 24)`);
      const text = formatValue(d, v);
      value.textContent = text;
      el.setAttribute("aria-valuenow", String(v));
      el.setAttribute("aria-valuetext", text);
      el.title = `${d.label}: ${text}`;
    });
    // editing: vertical drag, wheel, arrow keys
    let dragY = 0;
    let dragV = 0;
    const step = Math.max(1, Math.round(d.max / 127));
    el.addEventListener("pointerdown", (e) => {
      if (!editable) return;
      el.setPointerCapture(e.pointerId);
      dragY = e.clientY;
      dragV = val(id);
    });
    el.addEventListener("pointermove", (e) => {
      if (!editable || !el.hasPointerCapture(e.pointerId)) return;
      const span = e.shiftKey ? 600 : 160;
      change(d, dragV + ((dragY - e.clientY) / span) * d.max);
    });
    el.addEventListener("wheel", (e) => {
      if (!editable) return;
      e.preventDefault();
      change(d, val(id) + (e.deltaY < 0 ? step : -step));
    });
    el.addEventListener("keydown", (e) => {
      if (!editable) return;
      const delta = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step, PageUp: step * 10, PageDown: -step * 10 }[e.key];
      if (delta) {
        e.preventDefault();
        change(d, val(id) + delta);
      }
    });
    return el;
  }

  /** A lit/unlit button bound to a toggle parameter. */
  function led(id: string, label?: string) {
    const d = def(id);
    const el = h("button", { class: "led-btn", type: "button", "data-param": id, "aria-pressed": "false" }, h("span", { class: "led" }), h("span", { class: "led-label" }, label ?? d.label));
    el.addEventListener("click", () => editable && change(d, val(id) ? 0 : 1));
    updaters.push(() => {
      const on = val(id) > 0;
      el.setAttribute("aria-pressed", String(on));
      el.title = `${d.label}: ${on ? "On" : "Off"}`;
    });
    return el;
  }

  /** A row of LEDs, one per option of an enum parameter (LFO shapes, arp octave…). */
  function ledGroup(id: string, labels: (string | Node)[], valueFor: (i: number) => number = (i) => i, vertical = false) {
    const d = def(id);
    const items = labels.map((label, i) => {
      const b = h("button", { class: "led-btn small", type: "button", "aria-pressed": "false" }, h("span", { class: "led" }), h("span", { class: "led-label" }, label));
      b.addEventListener("click", () => editable && change(d, valueFor(i)));
      return b;
    });
    updaters.push(() => {
      const v = val(id);
      items.forEach((b, i) => b.setAttribute("aria-pressed", String(valueFor(i) === v)));
    });
    return h("div", { class: `led-group${vertical ? " vertical" : ""}`, role: "group", "aria-label": d.label, "data-param": id }, items);
  }

  /** Text readout for a value with no dedicated control (LFO destination etc.). */
  function readout(id: string, label: string, onClick?: () => void) {
    const d = def(id);
    const v = h("span", { class: "readout-value" });
    const el = h(onClick ? "button" : "div", { class: "readout", type: onClick ? "button" : null, "data-param": id }, h("span", { class: "readout-label" }, label), v);
    if (onClick) el.addEventListener("click", onClick);
    updaters.push(() => {
      v.textContent = formatValue(d, val(id));
    });
    return el;
  }

  const section = (title: string, cls: string, ...children: (Node | null)[]) =>
    h("section", { class: `psec ${cls}` }, h("h3", { class: "psec-title" }, title), h("div", { class: "psec-body" }, children));
  const col = (...c: Node[]) => h("div", { class: "pcol" }, c);
  const row = (...c: Node[]) => h("div", { class: "prow" }, c);

  const wave = (kind: "tri" | "saw" | "rsaw" | "sq" | "sh" | "pulse") => {
    const paths: Record<string, string> = {
      tri: "M1 9 L5 2 L9 9 L13 2", saw: "M1 9 L7 2 L7 9 L13 2 L13 9", rsaw: "M1 2 L7 9 L7 2 L13 9 L13 2",
      sq: "M1 9 L1 2 L7 2 L7 9 L13 9 L13 2", pulse: "M1 9 L1 2 L4 2 L4 9 L10 9 L10 2 L13 2", sh: "M1 7 L4 7 L4 3 L7 3 L7 9 L10 9 L10 5 L13 5",
    };
    const s = svg("svg", { viewBox: "0 0 14 11", class: "wave", "aria-label": kind });
    s.append(svg("path", { d: paths[kind]!, fill: "none", stroke: "currentColor", "stroke-width": 1.4 }));
    return s;
  };
  const lfoShapes = () => [wave("tri"), wave("saw"), wave("rsaw"), wave("sq"), h("span", {}, "S/H")];

  /* ---------------------------------------------------------- sections */

  const lcdName = h("div", { class: "lcd-name" });
  const lcdTL = h("span", {});
  const lcdTR = h("span", {});
  const lcdBL = h("span", {});
  const lcdBR = h("span", {});
  updaters.push(() => {
    lcdName.textContent = readName(data) || "(no name)";
    lcdTL.textContent = `${val("bpm")} BPM`;
    lcdTR.textContent = formatValue(PARAM_BY_ID.get("clockDiv")!, val("clockDiv"));
    lcdBL.textContent = formatValue(PARAM_BY_ID.get("arpMode")!, val("arpMode"));
    lcdBR.textContent = val("fxOn") ? (FX_TYPES[val("fxType")] ?? "") : "FX off";
  });

  const seqCount = h("span", { class: "matrix-count" });
  const seqButton = h("button", {
    class: "btn btn-sm panel-btn", type: "button", title: "Show the step sequence",
    onclick: () => document.getElementById("sequence")?.scrollIntoView({ behavior: "smooth", block: "start" }),
  }, "Steps", seqCount);
  updaters.push(() => {
    seqCount.textContent = hasSequence(data) ? `${seqLength(data)} steps` : "empty";
  });

  const matrixCount = h("span", { class: "matrix-count" });
  updaters.push(() => {
    let n = 0;
    for (let i = 1; i <= 16; i++) if (val(`mod${i}Source`) && val(`mod${i}Dest`) && val(`mod${i}Amt`) !== 127) n++;
    matrixCount.textContent = `${n} active`;
  });
  // the mod matrix ids are shown in the modal, not the drawer
  for (let i = 1; i <= 16; i++) for (const k of ["Source", "Amt", "Dest"]) PANEL_IDS.add(`mod${i}${k}`);

  const fxLabels = [h("span", {}), h("span", {}), h("span", {})];
  updaters.push(() => {
    const names = FX_KNOBS[FX_TYPES[val("fxType")] ?? ""] ?? ["Time", "Depth/Mix", "Fback/Misc"];
    fxLabels.forEach((l, i) => (l.textContent = names[i]!));
  });
  const fxKnob = (id: string, i: number) => {
    const k = knob(id);
    k.querySelector(".knob-label")!.replaceChildren(fxLabels[i]!);
    return k;
  };

  const envRouteLeds = (env: 1 | 2) => {
    const d = def("envRoute");
    const opts1 = [["Filter", [0]], ["Aux", [1, 2]]] as const;
    const opts2 = [["Amp", [0]], ["Filter+Amp", [1]], ["Filter+Gate", [2]]] as const;
    const list = env === 1 ? opts1 : opts2;
    const items = list.map(([label, values]) => {
      const b = h("button", { class: "led-btn small", type: "button", "aria-pressed": "false" }, h("span", { class: "led" }), h("span", { class: "led-label" }, label));
      b.addEventListener("click", () => editable && change(d, values[0]!));
      updaters.push(() => b.setAttribute("aria-pressed", String((values as readonly number[]).includes(val("envRoute")))));
      return b;
    });
    return h("div", { class: "led-group vertical env-route" }, h("span", { class: "env-name" }, `ENV ${env}`), items);
  };

  const envRow = (n: 1 | 2) =>
    h("div", { class: "env-row" },
      envRouteLeds(n),
      knob(`env${n}Attack`, "Attack"),
      knob(`env${n}Decay`, "Decay"),
      knob(`env${n}Sustain`, "Sustain"),
      knob(`env${n}Release`, "Release"),
      knob(`env${n}Amt`, "Amount"),
      led(`env${n}Vel`, "Velocity"),
    );

  const level = (id: string) => {
    const d = def(id);
    const bar = h("div", { class: "level" }, h("div", {}));
    updaters.push(() => {
      (bar.firstChild as HTMLElement).style.width = `${fraction(d, val(id)) * 100}%`;
      bar.title = `${d.label}: ${val(id)}`;
    });
    return bar;
  };
  const mixer = (onId: string, levelId: string, label: string) => h("div", { class: "mixer" }, led(onId, label), level(levelId));

  const top = h("div", { class: "panel-row top" },
    section("Master", "s-master", col(knob("overdrive", "Overdrive"))),
    section("LFO 1: Mono", "s-lfo",
      row(led("lfo1Sync", "Sync"), readout("lfo1Dest", "Dest")),
      ledGroup("lfo1Shape", lfoShapes()),
      row(knob("lfo1Freq", "Freq"), knob("lfo1Amt", "Amount"))),
    section("LFO 2: Poly", "s-lfo",
      row(led("lfo2Sync", "Sync"), readout("lfo2Dest", "Dest")),
      ledGroup("lfo2Shape", lfoShapes()),
      row(knob("lfo2Freq", "Freq"), knob("lfo2Amt", "Amount"))),
    section("Mod", "s-mod",
      h("button", { class: "btn btn-sm panel-btn", type: "button", onclick: () => opts.onOpenMatrix() }, "Matrix", matrixCount)),
    section("Program", "s-display",
      h("div", { class: "oled" }, h("div", { class: "oled-row" }, lcdTL, lcdTR), lcdName, h("div", { class: "oled-row" }, lcdBL, lcdBR)),
      h("button", { class: "btn btn-sm panel-btn", type: "button", onclick: () => opts.onOpenSettings() }, "Program settings")),
    section("Clock", "s-clock", row(knob("bpm", "BPM"), knob("clockDiv", "Clk Divide"))),
    section("Arpeggiator", "s-arp",
      row(led("arpOn", "On"), ledGroup("arpRange", ["1", "2", "3"], (i) => i, true)),
      row(knob("arpMode", "Mode"), ledGroup("arpRepeat", ["1", "2", "3"], (i) => i + 1, true))),
    section("Seq", "s-seq", seqButton),
    h("div", { class: "fx-stack" },
      section("Effect", "s-fx",
        row(led("fxOn", "On"), knob("fxType", "Type"), fxKnob("fxTime", 0), fxKnob("fxMix", 1), fxKnob("fxMisc", 2), led("fxSync", "Clk Sync"))),
      section("Reverb", "s-reverb",
        row(led("reverbOn", "On"), knob("reverbMix", "Mix"), knob("reverbSize", "Size"), knob("reverbPredelay", "Predelay"), knob("reverbDecay", "Decay"), knob("reverbTone", "Tone")))),
  );

  const bottom = h("div", { class: "panel-row bottom" },
    section("Pitch · Mod", "s-pitch",
      row(knob("osc1Glide", "Rate"), knob("vintage", "Vintage")),
      row(led("glideOn", "Portamento"), led("unisonOn", "Unison"))),
    section("Oscillators", "s-osc",
      row(knob("osc1Freq", "Frequency 1"), knob("osc1Pw", "PW 1", "sm"), knob("osc2Pw", "PW 2", "sm"), knob("osc2Freq", "Frequency 2")),
      row(
        h("div", { class: "shapes" }, led("osc1Tri", ""), led("osc1Saw", ""), led("osc1Pulse", "")),
        knob("osc2Detune", "Osc 2 Detune"),
        h("div", { class: "shapes" }, led("osc2Tri", ""), led("osc2Saw", ""), led("osc2Pulse", "")),
      )),
    section("Osc Mod", "s-oscmod", col(knob("xmod", "X-Mod"), led("sync", "Sync"))),
    section("Filter", "s-filter",
      row(knob("resonance", "Resonance"), knob("cutoff", "Cutoff", "lg"), col(knob("filterState", "State"), led("bandpass", "BP"))),
      row(mixer("osc1On", "osc1Level", "Osc 1"), mixer("subOn", "subLevel", "Sub"), mixer("osc2On", "osc2Level", "Osc 2"), mixer("noiseOn", "noiseLevel", "Noise"))),
    section("Envelopes", "s-env", envRow(1), envRow(2)),
  );

  // waveform icons under the oscillator shape LEDs
  bottom.querySelectorAll(".shapes").forEach((g) => {
    const icons = [wave("tri"), wave("saw"), wave("pulse")];
    g.querySelectorAll(".led-label").forEach((l, i) => l.replaceChildren(icons[i]!));
  });

  const el = h("div", { class: "panel", "data-editable": "false" }, top, bottom);
  return {
    el,
    update(next) {
      data = next;
      for (const u of updaters) u();
    },
    setEditable(on) {
      editable = on;
      el.dataset.editable = String(on);
    },
  };
}

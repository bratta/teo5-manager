/**
 * "How to recreate this patch" steps: what to change, starting from the
 * Basic Program, in the words printed on the TEO-5's front panel.
 */
import { clockPosition, formatValue, fraction, topValue } from "../format";
import { readParam } from "../patch";
import { ENV_ROUTES, MOD_DESTS, MOD_SOURCES, PARAMS, PARAM_BY_ID, type ParamDef, type Section } from "../protocol/params";
import { BASIC_PROGRAM } from "./basic-program";

export interface Step {
  text: string;
  /** Parameters this step sets (for highlighting). */
  ids: string[];
}

export interface Chapter {
  title: string;
  intro: string;
  /** Panel sections drawn on the page. */
  sections: Section[];
  steps: Step[];
}

type How =
  | { kind: "knob"; name: string }
  | { kind: "holdKnob"; button: string; name: string }
  | { kind: "button"; name: string }
  | { kind: "enumKnob"; name: string }
  | { kind: "hold"; button: string }
  | { kind: "pick"; button: string }
  | { kind: "menu" };

/** How each parameter is set on the synth. Anything not listed lives in the PROGRAM menu. */
const HOW: Record<string, How> = {
  osc1Freq: { kind: "knob", name: "FREQUENCY 1" },
  osc2Freq: { kind: "knob", name: "FREQUENCY 2" },
  osc2Detune: { kind: "knob", name: "OSC 2 DETUNE" },
  osc1Pw: { kind: "holdKnob", button: "Osc 1's pulse button", name: "PULSE WIDTH" },
  osc2Pw: { kind: "holdKnob", button: "Osc 2's pulse button", name: "PULSE WIDTH" },
  osc1Tri: { kind: "button", name: "Osc 1 triangle" },
  osc1Saw: { kind: "button", name: "Osc 1 saw" },
  osc1Pulse: { kind: "button", name: "Osc 1 pulse" },
  osc2Tri: { kind: "button", name: "Osc 2 triangle" },
  osc2Saw: { kind: "button", name: "Osc 2 saw" },
  osc2Pulse: { kind: "button", name: "Osc 2 pulse" },
  xmod: { kind: "knob", name: "X-MOD" },
  sync: { kind: "button", name: "SYNC (Osc Mod)" },
  osc1On: { kind: "button", name: "OSC 1 (Filter section)" },
  osc2On: { kind: "button", name: "OSC 2 (Filter section)" },
  subOn: { kind: "button", name: "SUB" },
  noiseOn: { kind: "button", name: "NOISE" },
  osc1Level: { kind: "hold", button: "OSC 1" },
  osc2Level: { kind: "hold", button: "OSC 2" },
  subLevel: { kind: "hold", button: "SUB" },
  noiseLevel: { kind: "hold", button: "NOISE" },
  cutoff: { kind: "knob", name: "CUTOFF" },
  resonance: { kind: "knob", name: "RESONANCE" },
  filterState: { kind: "knob", name: "STATE" },
  bandpass: { kind: "button", name: "BP" },
  env1Attack: { kind: "knob", name: "ENV 1 ATTACK" },
  env1Decay: { kind: "knob", name: "ENV 1 DECAY" },
  env1Sustain: { kind: "knob", name: "ENV 1 SUSTAIN" },
  env1Release: { kind: "knob", name: "ENV 1 RELEASE" },
  env1Amt: { kind: "knob", name: "ENV 1 AMOUNT" },
  env1Vel: { kind: "button", name: "ENV 1 VELOCITY" },
  env2Attack: { kind: "knob", name: "ENV 2 ATTACK" },
  env2Decay: { kind: "knob", name: "ENV 2 DECAY" },
  env2Sustain: { kind: "knob", name: "ENV 2 SUSTAIN" },
  env2Release: { kind: "knob", name: "ENV 2 RELEASE" },
  env2Amt: { kind: "knob", name: "ENV 2 AMOUNT" },
  env2Vel: { kind: "button", name: "ENV 2 VELOCITY" },
  lfo1Freq: { kind: "knob", name: "LFO 1 FREQ" },
  lfo1Amt: { kind: "knob", name: "LFO 1 AMOUNT" },
  lfo1Sync: { kind: "button", name: "LFO 1 SYNC" },
  lfo1Dest: { kind: "pick", button: "LFO 1 DEST" },
  lfo2Freq: { kind: "knob", name: "LFO 2 FREQ" },
  lfo2Amt: { kind: "knob", name: "LFO 2 AMOUNT" },
  lfo2Sync: { kind: "button", name: "LFO 2 SYNC" },
  lfo2Dest: { kind: "pick", button: "LFO 2 DEST" },
  overdrive: { kind: "knob", name: "OVERDRIVE" },
  vintage: { kind: "knob", name: "VINTAGE" },
  osc1Glide: { kind: "knob", name: "RATE (Pitch · Mod)" },
  glideOn: { kind: "button", name: "PORTAMENTO" },
  unisonOn: { kind: "button", name: "UNISON" },
  fxOn: { kind: "button", name: "EFFECT ON" },
  fxType: { kind: "enumKnob", name: "EFFECT TYPE" },
  fxTime: { kind: "knob", name: "EFFECT TIME" },
  fxMix: { kind: "knob", name: "EFFECT DEPTH/MIX" },
  fxMisc: { kind: "knob", name: "EFFECT FBACK/MISC" },
  fxSync: { kind: "button", name: "CLK SYNC (Effect)" },
  reverbOn: { kind: "button", name: "REVERB ON" },
  reverbMix: { kind: "knob", name: "REVERB MIX" },
  reverbSize: { kind: "knob", name: "REVERB SIZE" },
  reverbPredelay: { kind: "knob", name: "REVERB PREDELAY" },
  reverbDecay: { kind: "knob", name: "REVERB DECAY" },
  reverbTone: { kind: "knob", name: "REVERB TONE" },
  bpm: { kind: "knob", name: "BPM" },
  clockDiv: { kind: "enumKnob", name: "CLK DIVIDE" },
  arpOn: { kind: "button", name: "ARPEGGIATOR ON" },
  arpMode: { kind: "enumKnob", name: "ARP MODE" },
};

const p = (id: string) => PARAM_BY_ID.get(id)!;

export function knobText(d: ParamDef, v: number): string {
  const where = clockPosition(fraction(d, v));
  const exact = d.kind === "bipolar" ? formatValue(d, v) : d.id === "bpm" ? formatValue(d, v) : `${v} of ${topValue(d)}`;
  return `${where} (${exact})`;
}

function stepFor(d: ParamDef, v: number): Step | null {
  const how = HOW[d.id] ?? { kind: "menu" };
  const value = formatValue(d, v);
  const ids = [d.id];
  switch (how.kind) {
    case "knob":
      return { text: `Turn ${how.name} to ${knobText(d, v)}.`, ids };
    case "holdKnob":
      return { text: `Hold ${how.button} and turn ${how.name} to ${knobText(d, v)}.`, ids };
    case "enumKnob":
      return { text: `Turn ${how.name} until the display shows ${value}.`, ids };
    case "button":
      return { text: `${v ? "Turn on" : "Turn off"} ${how.name}${v ? " (LED lit)" : " (LED dark)"}.`, ids };
    case "hold":
      return { text: `Hold ${how.button} and turn VALUE to set its level to ${v} (of ${d.max}).`, ids };
    case "pick":
      return { text: `Press ${how.button} and turn VALUE to choose ${value}.`, ids };
    case "menu":
      return { text: `Press PROGRAM, turn SELECT to “${d.label}” and turn VALUE to ${value}.`, ids };
  }
}

const LFO_SHAPE_STEP = (n: 1 | 2, v: number): Step => ({
  text: `Press an LFO ${n} shape button so the ${formatValue(p(`lfo${n}Shape`), v)} LED lights.`,
  ids: [`lfo${n}Shape`],
});

export const differs = (data: Uint8Array, base: Uint8Array, id: string) => readParam(data, p(id)) !== readParam(base, p(id));

/** Steps for one group of panel sections, in panel order. */
function sectionSteps(data: Uint8Array, base: Uint8Array, sections: Section[]): Step[] {
  const steps: Step[] = [];
  const ordered = sections.flatMap((sec) => PARAMS.filter((d) => d.section === sec));
  for (const d of ordered) {
    if (d.section === "matrix") continue;
    if (!differs(data, base, d.id)) continue;
    const v = readParam(data, d);
    if (d.id === "lfo1Shape" || d.id === "lfo2Shape") steps.push(LFO_SHAPE_STEP(d.id === "lfo1Shape" ? 1 : 2, v));
    else if (d.id === "envRoute") steps.push({ text: `Press the envelope routing button until the LEDs show ${ENV_ROUTES[v] ?? v}.`, ids: [d.id] });
    else if (d.id === "arpRange") steps.push({ text: `Press OCTAVE until the ${v + 1} LED lights.`, ids: [d.id] });
    else if (d.id === "arpRepeat") steps.push({ text: v ? `Press REPEAT until the ${v} LED lights.` : "Press REPEAT until no LED is lit.", ids: [d.id] });
    else {
      const s = stepFor(d, v);
      if (s) steps.push(s);
    }
  }
  return steps;
}

export function matrixSteps(data: Uint8Array, base: Uint8Array): Step[] {
  const steps: Step[] = [];
  for (let n = 1; n <= 16; n++) {
    const ids = [`mod${n}Source`, `mod${n}Amt`, `mod${n}Dest`];
    if (!ids.some((id) => differs(data, base, id))) continue;
    const [src, amt, dst] = ids.map((id) => readParam(data, p(id))) as [number, number, number];
    if (src === 0 || dst === 0) {
      steps.push({ text: `Mod slot ${n}: set the source to Off (clear the slot).`, ids });
      continue;
    }
    steps.push({
      text: `Mod slot ${n}: press SOURCE, turn SELECT to slot ${n} and VALUE to ${MOD_SOURCES[src] ?? src}; set the amount to ${formatValue(p(`mod${n}Amt`), amt)}; press DESTINATION and turn VALUE to ${MOD_DESTS[dst] ?? dst}.`,
      ids,
    });
  }
  return steps;
}

export const CHAPTERS: { title: string; intro: string; sections: Section[] }[] = [
  { title: "Oscillators & mixer", intro: "Start with the raw sound: pitch, waveforms, oscillator modulation and the source levels.", sections: ["osc1", "osc2", "oscmod", "mixer"] },
  { title: "Filter & envelopes", intro: "Shape the tone with the SEM-style filter, then set how it moves over time.", sections: ["filter", "env1", "env2", "envs"] },
  { title: "LFOs & modulation", intro: "Movement: the two LFOs, then the mod matrix slots.", sections: ["lfo1", "lfo2", "matrix"] },
  { title: "Effects", intro: "Overdrive, the effect slot and the reverb.", sections: ["master", "effect", "reverb"] },
  { title: "Performance & program settings", intro: "Glide, unison, the hidden PROGRAM menu settings, and the clock and arpeggiator.", sections: ["pitch", "unison", "program", "clock", "arp", "split"] },
];

export function buildChapters(data: Uint8Array, base: Uint8Array = BASIC_PROGRAM): Chapter[] {
  return CHAPTERS.map((c) => ({
    ...c,
    steps: [...sectionSteps(data, base, c.sections), ...(c.sections.includes("matrix") ? matrixSteps(data, base) : [])],
  }));
}

export const changedIds = (data: Uint8Array, base: Uint8Array = BASIC_PROGRAM) =>
  new Set(PARAMS.filter((d) => differs(data, base, d.id)).map((d) => d.id));

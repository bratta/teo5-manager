/**
 * TEO-5 program parameters, from the NRPN table in the MIDI Implementation
 * document (pp. 8-10) and the value lists in the User Manual. Parameter N is
 * stored at byte N of the program. Ranges are the ones probed on OS 1.0.0,
 * where they differ from the doc (FX time/misc, reverb size/predelay/decay/tone
 * and LFO rates are 0-255; unison notes are MIDI notes).
 */

export type Section =
  | "master" | "lfo1" | "lfo2" | "mod" | "clock" | "arp" | "effect" | "reverb"
  | "pitch" | "osc1" | "osc2" | "oscmod" | "mixer" | "filter" | "env1" | "env2" | "envs"
  | "program" | "unison" | "split" | "matrix";

export type Kind = "knob" | "bipolar" | "toggle" | "enum";

export interface ParamDef {
  nrpn: number;
  id: string;
  label: string;
  max: number;
  section: Section;
  kind: Kind;
  options?: readonly string[];
}

export const LFO_SHAPES = ["Triangle", "Sawtooth", "Reverse Saw", "Square", "S&H"] as const;
export const GLIDE_MODES = ["Fixed Rate", "Fixed Rate A", "Fixed Time", "Fixed Time A"] as const;
export const ENV_ROUTES = ["Env 1 Filter · Env 2 Amp", "Env 1 Aux · Env 2 Filter+Amp", "Env 1 Aux · Env 2 Filter+Gate"] as const;
export const ENV_REPEAT = ["Off", "Env 1", "Env 2", "Env 1 + Env 2"] as const;
export const KEY_MODES = ["Low", "High", "Last"] as const;
export const ARP_MODES = ["Up", "Down", "Up+Down", "Random", "Assign"] as const;
export const ARP_RANGE = ["1 Octave", "2 Octaves", "3 Octaves"] as const;
export const ARP_REPEAT = ["Off", "1", "2", "3"] as const;
export const CLOCK_DIVIDE = ["1/2", "1/4", "1/8", "1/8 T", "1/16", "1/16 T", "1/32", "1/64"] as const;
export const TRANSPOSE = ["-2 octaves", "-1 octave", "None", "+1 octave", "+2 octaves"] as const;
export const NOISE_TYPES = ["White", "Pink"] as const;
export const FX_TYPES = [
  "Delay", "BBD", "Tape Delay 1", "Tape Delay 2", "Chorus", "Flanger", "Phaser",
  "HP Filter", "Distortion", "Ring Mod", "Rotating Speaker", "Lo-Fi", "FX 13",
] as const;
/** Knob roles per FX type (manual p.41): [Time, Depth/Mix, Fback/Misc]. */
export const FX_KNOBS: Record<string, readonly [string, string, string]> = {
  Delay: ["Time", "Mix", "Feedback"],
  BBD: ["Time", "Mix", "Feedback"],
  "Tape Delay 1": ["Time", "Mix", "Feedback"],
  "Tape Delay 2": ["Time", "Mix", "Feedback"],
  Chorus: ["Rate", "Depth", "LPF Cutoff"],
  Flanger: ["Rate", "Depth", "Feedback"],
  Phaser: ["Rate", "Depth", "Feedback"],
  "HP Filter": ["Frequency", "Mix", "Resonance"],
  Distortion: ["Gain", "Output Level", "Tone"],
  "Ring Mod": ["Carrier Freq", "Mix", "Pitch Track"],
  "Rotating Speaker": ["Speed", "Drive", "Mic Distance"],
  "Lo-Fi": ["Frequency", "Wow & Flutter", "Drive"],
};

/** Manual Appendix A. */
export const MOD_SOURCES = [
  "Off", "Osc 2", "Noise", "LFO 1", "LFO 2", "Env 1", "Env 2", "Voice Spread", "Pitch Bend",
  "Mod Wheel", "Pressure", "Breath", "Foot Pedal", "Expression Pedal", "Velocity", "Note Number",
  "Filter Out", "Random", "DC", "Audio Out",
] as const;

/** Manual Appendix B, read column by column. */
export const MOD_DESTS = [
  "No Dest", "Osc 1 Frequency", "Osc 2 Frequency", "Osc All Frequency", "Osc 1 Detune", "Osc 2 Detune",
  "Osc All Detune", "Osc 1 Pulse Width", "Osc 2 Pulse Width", "Osc All Pulse Width", "Osc 1 Level",
  "Osc 2 Level", "Sub Level", "Noise", "X-Mod Level", "Cutoff", "Resonance", "Filter State", "FX Mix",
  "FX Time", "FX Misc", "Reverb Mix", "Reverb Size", "Reverb PreDelay", "Reverb Decay", "Reverb Tone",
  "LFO 1 Freq", "LFO 2 Freq", "LFO All Freq", "LFO 1 Amt", "LFO 2 Amt", "LFO All Amt", "Env 1 Amt",
  "Env 2 Amt", "Env 1 Delay", "Env 2 Delay", "Env 1 Attack", "Env 2 Attack", "Env 1 Decay", "Env 2 Decay",
  "Env 1 Sustain", "Env 2 Sustain", "Env 1 Release", "Env 2 Release", "Voice Volume", "Panning",
  "Overdrive", "Vintage Amount",
  "Unison Detune",
  ...Array.from({ length: 16 }, (_, i) => `Mod ${i + 1} Amount`),
] as const;

const P = (nrpn: number, id: string, label: string, max: number, section: Section, kind: Kind = "knob", options?: readonly string[]): ParamDef =>
  ({ nrpn, id, label, max, section, kind, ...(options ? { options } : {}) });
const T = (nrpn: number, id: string, label: string, section: Section) => P(nrpn, id, label, 1, section, "toggle");
const E = (nrpn: number, id: string, label: string, section: Section, options: readonly string[]) =>
  P(nrpn, id, label, options.length - 1, section, "enum", options);

export const PARAMS: readonly ParamDef[] = [
  P(1, "osc1Freq", "Frequency 1", 63, "osc1"),
  P(2, "osc2Freq", "Frequency 2", 63, "osc2"),
  P(3, "osc1Detune", "Osc 1 Detune", 63, "osc1", "bipolar"),
  P(4, "osc2Detune", "Osc 2 Detune", 63, "osc2", "bipolar"),
  P(5, "osc1Pw", "Osc 1 Pulse Width", 127, "osc1"),
  P(6, "osc2Pw", "Osc 2 Pulse Width", 127, "osc2"),
  T(7, "osc1Tri", "Osc 1 Triangle", "osc1"),
  T(8, "osc2Tri", "Osc 2 Triangle", "osc2"),
  T(9, "osc1Saw", "Osc 1 Saw", "osc1"),
  T(10, "osc2Saw", "Osc 2 Saw", "osc2"),
  T(11, "osc1Pulse", "Osc 1 Pulse", "osc1"),
  T(12, "osc2Pulse", "Osc 2 Pulse", "osc2"),
  T(13, "osc1On", "Osc 1 On", "mixer"),
  T(14, "osc2On", "Osc 2 On", "mixer"),
  P(15, "osc1Level", "Osc 1 Level", 127, "mixer"),
  P(16, "osc2Level", "Osc 2 Level", 127, "mixer"),
  T(17, "subOn", "Sub On", "mixer"),
  P(18, "subLevel", "Sub Level", 127, "mixer"),
  T(19, "noiseOn", "Noise On", "mixer"),
  E(20, "noiseType", "Noise Type", "mixer", NOISE_TYPES),
  P(21, "noiseLevel", "Noise Level", 127, "mixer"),
  P(22, "osc1Glide", "Osc 1 Glide", 127, "pitch"),
  P(23, "osc2Glide", "Osc 2 Glide", 127, "pitch"),
  T(24, "osc1KeyOn", "Osc 1 Key Tracking", "program"),
  T(25, "osc2KeyOn", "Osc 2 Key Tracking", "program"),
  P(26, "xmod", "X-Mod", 127, "oscmod"),
  T(27, "sync", "Sync", "oscmod"),
  T(28, "osc2FilterBypass", "Osc 2 Filter Bypass", "program"),
  E(30, "glideMode", "Glide Mode", "program", GLIDE_MODES),
  T(31, "glideOn", "Portamento", "pitch"),
  P(32, "bendUp", "Pitch Bend Up", 12, "program"),
  P(33, "bendDown", "Pitch Bend Down", 24, "program"),
  P(34, "cutoff", "Cutoff", 1023, "filter"),
  P(36, "resonance", "Resonance", 255, "filter"),
  T(37, "bandpass", "Band Pass", "filter"),
  P(38, "filterState", "State (LP-Notch-HP)", 511, "filter", "bipolar"),
  P(40, "filterKeyAmt", "Filter Key Amount", 127, "program"),
  T(42, "fxOn", "Effect On", "effect"),
  E(43, "fxType", "Effect Type", "effect", FX_TYPES),
  P(44, "fxMix", "Depth/Mix", 127, "effect"),
  P(45, "fxTime", "Time", 255, "effect"),
  P(46, "fxMisc", "Fback/Misc", 255, "effect"),
  T(47, "fxSync", "Clock Sync", "effect"),
  P(48, "fxSyncRate", "FX Sync Rate", 10, "effect"),
  T(50, "reverbOn", "Reverb On", "reverb"),
  P(52, "reverbMix", "Mix", 127, "reverb"),
  P(53, "reverbSize", "Size", 255, "reverb"),
  P(54, "reverbPredelay", "Predelay", 255, "reverb"),
  P(55, "reverbDecay", "Decay", 255, "reverb"),
  P(56, "reverbTone", "Tone", 255, "reverb", "bipolar"),
  P(58, "lfo1Freq", "LFO 1 Freq", 255, "lfo1"),
  P(59, "lfo2Freq", "LFO 2 Freq", 255, "lfo2"),
  P(60, "lfo1Amt", "LFO 1 Amount", 255, "lfo1", "bipolar"),
  P(61, "lfo2Amt", "LFO 2 Amount", 255, "lfo2", "bipolar"),
  E(62, "lfo1Shape", "LFO 1 Shape", "lfo1", LFO_SHAPES),
  E(63, "lfo2Shape", "LFO 2 Shape", "lfo2", LFO_SHAPES),
  T(64, "lfo1Sync", "LFO 1 Sync", "lfo1"),
  T(65, "lfo2Sync", "LFO 2 Sync", "lfo2"),
  E(66, "lfo1Dest", "LFO 1 Dest", "lfo1", MOD_DESTS.slice(0, 62)),
  E(67, "lfo2Dest", "LFO 2 Dest", "lfo2", MOD_DESTS.slice(0, 62)),
  P(68, "lfo1SyncRate", "LFO 1 Sync Rate", 15, "lfo1"),
  P(69, "lfo2SyncRate", "LFO 2 Sync Rate", 15, "lfo2"),
  T(70, "lfo1Reset", "LFO 1 Note Reset", "lfo1"),
  T(71, "lfo2Reset", "LFO 2 Note Reset", "lfo2"),
  P(72, "lfo1Slew", "LFO 1 Slew", 127, "lfo1"),
  P(73, "lfo2Slew", "LFO 2 Slew", 127, "lfo2"),
  P(75, "env1Amt", "Env 1 Amount", 255, "env1", "bipolar"),
  P(76, "env2Amt", "Env 2 Amount", 255, "env2", "bipolar"),
  T(77, "env1Vel", "Env 1 Velocity", "env1"),
  T(78, "env2Vel", "Env 2 Velocity", "env2"),
  P(79, "env1Delay", "Env 1 Delay", 127, "env1"),
  P(80, "env2Delay", "Env 2 Delay", 127, "env2"),
  P(81, "env1Attack", "Env 1 Attack", 255, "env1"),
  P(82, "env2Attack", "Env 2 Attack", 255, "env2"),
  P(83, "env1Decay", "Env 1 Decay", 255, "env1"),
  P(84, "env2Decay", "Env 2 Decay", 255, "env2"),
  P(85, "env1Sustain", "Env 1 Sustain", 127, "env1"),
  P(86, "env2Sustain", "Env 2 Sustain", 127, "env2"),
  P(87, "env1Release", "Env 1 Release", 255, "env1"),
  P(88, "env2Release", "Env 2 Release", 255, "env2"),
  E(89, "envRoute", "Env Routing", "envs", ENV_ROUTES),
  E(90, "env1Dest", "Env 1 Aux Dest", "env1", MOD_DESTS.slice(0, 62)),
  E(91, "envRepeat", "Env Repeat", "program", ENV_REPEAT),
  P(93, "voiceVolume", "Voice Volume", 127, "program"),
  P(95, "overdrive", "Overdrive", 127, "master"),
  P(96, "vintage", "Vintage", 127, "pitch"),
  T(97, "unisonOn", "Unison", "pitch"),
  P(98, "unisonVoices", "Unison Voices", 5, "unison"),
  P(99, "unisonDetune", "Unison Detune", 7, "unison"),
  ...[1, 2, 3, 4, 5].map((n) => P(99 + n, `unisonNote${n}`, `Unison Note ${n}`, 127, "unison")),
  ...Array.from({ length: 16 }, (_, i) => E(105 + i, `mod${i + 1}Source`, `Mod ${i + 1} Source`, "matrix", MOD_SOURCES)),
  ...Array.from({ length: 16 }, (_, i) => P(121 + i, `mod${i + 1}Amt`, `Mod ${i + 1} Amount`, 255, "matrix", "bipolar")),
  ...Array.from({ length: 16 }, (_, i) => E(137 + i, `mod${i + 1}Dest`, `Mod ${i + 1} Destination`, "matrix", MOD_DESTS)),
  E(153, "keyMode", "Unison Key Mode", "unison", KEY_MODES),
  T(154, "envRetrig", "Env Retrigger", "program"),
  P(155, "scale", "Scale", 64, "program"),
  E(156, "transpose", "Transpose", "program", TRANSPOSE),
  P(157, "bpm", "BPM", 250, "clock"),
  E(158, "clockDiv", "Clock Divide", "clock", CLOCK_DIVIDE),
  T(180, "keySplit", "Key Split", "split"),
  T(181, "keySplit2", "Key Split 2", "split"),
  P(182, "keySplitNote", "Key Split Note", 43, "split"),
  T(183, "arpOn", "Arp On", "arp"),
  E(184, "arpMode", "Arp Mode", "arp", ARP_MODES),
  E(185, "arpRange", "Arp Octave", "arp", ARP_RANGE),
  E(186, "arpRepeat", "Arp Repeat", "arp", ARP_REPEAT),
  T(187, "arpRelatch", "Arp Relatch", "arp"),
];

export const PARAM_BY_ID = new Map(PARAMS.map((p) => [p.id, p]));
export const PARAM_BY_NRPN = new Map(PARAMS.map((p) => [p.nrpn, p]));

/** Program name: 20 ASCII characters, space padded (found by probe in real dumps). */
export const NAME_OFFSET = 159;
export const NAME_LENGTH = 20;

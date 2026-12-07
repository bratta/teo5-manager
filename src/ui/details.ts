/** Mod matrix and Program settings: the values that live behind the TEO-5's display. */
import { bottomValue, centre, formatValue, topValue } from "../format";
import { readParam } from "../patch";
import { MOD_DESTS, MOD_SOURCES, PARAMS, PARAM_BY_ID, type ParamDef, type Section } from "../protocol/params";
import { h } from "./dom";
import { PANEL_IDS } from "./panel";

type OnChange = ((def: ParamDef, value: number) => void) | undefined;

const p = (id: string) => PARAM_BY_ID.get(id)!;

export function matrixRows(data: Uint8Array) {
  return Array.from({ length: 16 }, (_, i) => {
    const n = i + 1;
    const source = readParam(data, p(`mod${n}Source`));
    const amount = readParam(data, p(`mod${n}Amt`));
    const dest = readParam(data, p(`mod${n}Dest`));
    return { n, source, amount, dest, active: source !== 0 && dest !== 0 && amount !== 127 };
  });
}

function select(def: ParamDef, value: number, options: readonly string[], editable: boolean, onChange: OnChange) {
  const el = h("select", { class: "input", disabled: !editable, "aria-label": def.label });
  options.forEach((o, i) => el.append(h("option", { value: i, selected: i === value }, o)));
  el.addEventListener("change", () => onChange?.(def, Number(el.value)));
  return el;
}

function number(def: ParamDef, value: number, editable: boolean, onChange: OnChange) {
  // bipolar values are typed as signed amounts around their centre (e.g. -127..+127)
  const offset = def.kind === "bipolar" ? centre(def) : 0;
  const min = bottomValue(def) - offset;
  const max = topValue(def) - offset;
  const el = h("input", { class: "input num", type: "number", min, max, value: value - offset, disabled: !editable, "aria-label": def.label });
  const shown = h("span", { class: "muted mono" }, def.kind === "bipolar" ? "" : formatValue(def, value));
  el.addEventListener("change", () => {
    const v = Math.max(min, Math.min(max, Math.round(Number(el.value) || 0)));
    el.value = String(v);
    if (def.kind !== "bipolar") shown.textContent = formatValue(def, v + offset);
    onChange?.(def, v + offset);
  });
  return h("span", { class: "row tight" }, el, shown);
}

export function renderMatrix(data: Uint8Array, editable: boolean, onChange: OnChange) {
  const rows = matrixRows(data);
  const tbody = h("tbody", {},
    rows.map((r) =>
      h("tr", { class: r.active ? "active" : "idle" },
        h("td", { class: "mono" }, r.n),
        h("td", {}, editable ? select(p(`mod${r.n}Source`), r.source, MOD_SOURCES, true, onChange) : MOD_SOURCES[r.source] ?? `#${r.source}`),
        h("td", { class: "mono" }, editable ? number(p(`mod${r.n}Amt`), r.amount, true, onChange) : formatValue(p(`mod${r.n}Amt`), r.amount)),
        h("td", {}, editable ? select(p(`mod${r.n}Dest`), r.dest, MOD_DESTS, true, onChange) : MOD_DESTS[r.dest] ?? `#${r.dest}`),
      ),
    ),
  );
  return h("table", { class: "matrix" }, h("thead", {}, h("tr", {}, h("th", {}, "#"), h("th", {}, "Source"), h("th", {}, "Amount"), h("th", {}, "Destination"))), tbody);
}

export const SETTINGS_GROUPS: [string, Section[]][] = [
  ["Oscillators", ["osc1", "osc2", "mixer", "oscmod"]],
  ["Glide & pitch", ["pitch"]],
  ["Filter", ["filter"]],
  ["LFOs", ["lfo1", "lfo2"]],
  ["Envelopes", ["env1", "env2", "envs"]],
  ["Unison", ["unison"]],
  ["Voice", ["program"]],
  ["Effect", ["effect", "reverb"]],
  ["Clock & arpeggiator", ["clock", "arp"]],
  ["Key split", ["split"]],
];

/** Parameters that have no control on the panel, grouped for the settings drawer. */
export function settingsParams(): [string, ParamDef[]][] {
  return SETTINGS_GROUPS.map(([title, sections]) => [title, PARAMS.filter((d) => sections.includes(d.section) && !PANEL_IDS.has(d.id))] as [string, ParamDef[]]).filter(
    ([, list]) => list.length > 0,
  );
}

export function renderSettings(data: Uint8Array, editable: boolean, onChange: OnChange) {
  return h("div", { class: "settings-grid" },
    settingsParams().map(([title, defs]) =>
      h("section", { class: "settings-group" },
        h("h3", {}, title),
        h("dl", {},
          defs.flatMap((d) => {
            const v = readParam(data, d);
            const control = !editable
              ? h("span", { class: "mono" }, formatValue(d, v))
              : d.kind === "enum" || d.kind === "toggle"
                ? select(d, v, d.options ?? ["Off", "On"], true, onChange)
                : number(d, v, true, onChange);
            return [h("dt", {}, d.label), h("dd", {}, control)];
          }),
        ),
      ),
    ),
  );
}

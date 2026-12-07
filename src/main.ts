import "./style.css";
import { readName, withName, writeParam } from "./patch";
import { nrpn } from "./protocol/teo5";
import type { ParamDef } from "./protocol/params";
import type { Connection } from "./midi/link";
import { controllerInputs, midiSupport, openMidi, watchDisconnect, webMidiConnector } from "./midi/webmidi";
import {
  deletePatch, deleteSnapshot, exportLibrary, importLibrary, listPatches, listSnapshots, makePatch, makeSnapshot, putPatch, putSnapshot,
  type Patch, type Snapshot,
} from "./library/db";
import { programFileName, programToSyx, programsToSyx, readSyx } from "./library/files";
import { allSlots, bankLabel, bankSlots, BANKS, rangeLabel, slotAt, slotIndex, slotLabel, type Slot } from "./slots";
import { readEditBuffer, readSlot, readSlots, safeWrite, sendEditBuffer, type SlotData, type TransferOptions } from "./transfer";
import { $, dateStamp, download, h, pickFiles, replace, when } from "./ui/dom";
import { alertDialog, chooseDialog, confirmDialog, textDialog } from "./ui/dialogs";
import { createPanel } from "./ui/panel";
import { createSequencer } from "./ui/sequencer";
import { renderMatrix, renderSettings } from "./ui/details";
import { NAME_LENGTH } from "./protocol/params";
import { BASIC_PROGRAM } from "./booklet/basic-program";

/* ================================================================ state */

type View = "synth" | "library" | "patch";

interface Current {
  data: Uint8Array;
  slot: Slot | null;
  patchId: string | null;
  source: string;
  dirty: boolean;
}

let access: MIDIAccess | null = null;
let conn: Connection | null = null;
let unwatch: (() => void) | null = null;
let busy: AbortController | null = null;
const synth: (Uint8Array | undefined)[] = new Array(BANKS * 16);
let bank = 0;
let selected: Slot | null = null;
let current: Current | null = null;
let editing = false;
let view: View = "synth";

/* ======================================================= notices & tasks */

function notify(text: string, kind: "" | "good" | "bad" = "") {
  const el = $("notice");
  el.textContent = text;
  el.className = `notice ${kind}`;
  el.hidden = !text;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Run one synth job at a time with a progress bar and a Stop button. */
async function runTask<T>(label: string, job: (opts: Partial<TransferOptions>) => Promise<T>): Promise<T | undefined> {
  if (busy) {
    notify("Wait for the current job to finish (or stop it) first.", "bad");
    return undefined;
  }
  if (!conn) {
    notify("Connect the TEO-5 first.", "bad");
    return undefined;
  }
  busy = new AbortController();
  $("task").hidden = false;
  $("task-label").textContent = label;
  const bar = $("task-bar");
  const setProgress = (done: number, total: number) => {
    const pct = total ? Math.round((done / total) * 100) : 0;
    (bar.firstElementChild as HTMLElement).style.width = `${pct}%`;
    bar.setAttribute("aria-valuenow", String(pct));
    $("task-count").textContent = total ? `${done} / ${total}` : "";
  };
  setProgress(0, 0);
  refresh();
  try {
    return await job({ signal: busy.signal, onProgress: (d, t) => setProgress(d, t) });
  } catch (e) {
    notify(errorText(e), "bad");
    return undefined;
  } finally {
    busy = null;
    $("task").hidden = true;
    refresh();
  }
}
$("task-stop").onclick = () => busy?.abort();

/* =========================================================== connection */

function renderDevice() {
  const chip = $("device-chip");
  chip.dataset.state = conn ? "on" : "off";
  $("device-model").textContent = conn ? "TEO-5" : "Not connected";
  $("device-detail").textContent = conn ? `OS ${conn.identity.os} · ${conn.link.name}` : "";
  $<HTMLButtonElement>("connect").textContent = conn ? "Disconnect" : "Connect";
}

function dropConnection(message?: string) {
  seq.stop();
  unlisten?.();
  unlisten = null;
  setThru(null);
  unwatch?.();
  unwatch = null;
  conn?.link.close();
  conn = null;
  busy?.abort();
  renderDevice();
  refresh();
  if (message) notify(message, "bad");
}

async function connect() {
  if (conn) return dropConnection();
  const button = $<HTMLButtonElement>("connect");
  button.disabled = true;
  notify("Looking for the TEO-5…");
  try {
    access ??= await openMidi();
    conn = await webMidiConnector(access)(4000);
    if (!conn) {
      notify(
        "No TEO-5 answered. Check the USB cable, close other apps using its MIDI port, and on the synth set GLOBAL › MIDI SysEx to On and SysEx Cable to USB.",
        "bad",
      );
      return;
    }
    unwatch = watchDisconnect(access, conn.link, () => dropConnection("The TEO-5 was disconnected."));
    unlisten = conn.link.listen?.((m) => seq.feed(m)) ?? null; // the synth's keys, for step record
    notify("");
  } catch (e) {
    notify(errorText(e), "bad");
  } finally {
    button.disabled = false;
    renderDevice();
    refresh();
  }
}
$("connect").onclick = () => void connect();

function showSupport() {
  const support = midiSupport();
  const el = $("support");
  if (support === "ok") return;
  el.hidden = false;
  replace(el,
    h("div", { class: "warning" },
      h("strong", {}, support === "insecure" ? "This page must be opened over https or from localhost." : "This browser can't talk to MIDI devices."),
      h("span", {},
        "Open TEO-5 Manager in Google Chrome, Microsoft Edge or Opera on a desktop computer. Safari and Firefox don't support Web MIDI with SysEx. ",
        "You can still browse and edit your library here, but nothing can be sent to or read from the synth."),
    ),
  );
  $<HTMLButtonElement>("connect").disabled = true;
}

/* ============================================================== routing */

function showView(next: View) {
  view = next;
  document.querySelectorAll<HTMLAnchorElement>(".tabs a").forEach((a) => {
    if (a.dataset.view === next) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  refresh();
}

window.addEventListener("hashchange", () => showView(viewFromHash()));
const viewFromHash = (): View => {
  const v = location.hash.slice(1);
  return v === "library" || v === "patch" ? v : "synth";
};

/** Re-render the visible view from state. */
function refresh() {
  const root = $("view");
  if (view === "synth") replace(root, renderSynth());
  else if (view === "library") void renderLibrary().then((el) => view === "library" && replace(root, el));
  else replace(root, renderPatch());
}

/* ============================================================= helpers */

const synthName = (s: Slot) => {
  const d = synth[slotIndex(s)];
  return d ? readName(d) || "(no name)" : null;
};

function open(data: Uint8Array, source: string, slot: Slot | null, patchId: string | null = null) {
  current = { data: data.slice(), slot, patchId, source, dirty: false };
  editing = false;
  location.hash = "#patch";
  if (view === "patch") refresh();
}

/** Every write goes through here: confirm, keep an undo snapshot, write, verify. */
async function writePrograms(items: SlotData[]) {
  if (!conn) return notify("Connect the TEO-5 first.", "bad");
  const list = h("ul", { class: "write-list" },
    items.map((i) =>
      h("li", {},
        h("span", { class: "mono slot-tag" }, slotLabel(i.slot)),
        h("span", { class: "muted" }, synthName(i.slot) ?? "(not read yet)"),
        h("span", { "aria-hidden": "true" }, "→"),
        h("strong", {}, readName(i.data) || "(no name)"),
      ),
    ),
  );
  const ok = await confirmDialog({
    title: items.length === 1 ? `Write to ${slotLabel(items[0]!.slot)}?` : `Write ${items.length} programs to the TEO-5?`,
    body: [
      list,
      "This replaces what is stored in those slots. Before writing, the app reads the current contents and saves them in the Library as an undo snapshot.",
    ],
    confirm: items.length === 1 ? "Write program" : `Write ${items.length} programs`,
    danger: true,
  });
  if (!ok) return;
  const range = rangeLabel(items.map((i) => i.slot));
  const result = await runTask(`Writing ${range}`, (opts) =>
    safeWrite(conn!.link, items, async (previous) => void (await putSnapshot(makeSnapshot(`Before writing ${range}`, "undo", previous))), opts),
  );
  if (!result) return;
  for (const i of items) synth[slotIndex(i.slot)] = i.data.slice();
  notify(`Wrote and verified ${range}. The previous contents are saved in the Library under “Before writing ${range}”.`, "good");
  refresh();
}

async function importFiles(files: File[]) {
  let patches = 0;
  let snapshots = 0;
  let skipped = 0;
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (file.name.toLowerCase().endsWith(".json")) {
      try {
        const r = await importLibrary(JSON.parse(new TextDecoder().decode(bytes)));
        patches += r.patches;
        snapshots += r.snapshots;
      } catch (e) {
        notify(`${file.name}: ${errorText(e)}`, "bad");
      }
      continue;
    }
    const syx = readSyx(bytes);
    skipped += syx.skipped;
    for (const s of syx.sounds) {
      await putPatch(makePatch(s, `Imported ${file.name}`));
      patches++;
    }
    if (syx.programs.length === 1) {
      const p = syx.programs[0]!;
      await putPatch(makePatch(p.data, `Imported ${file.name} (${slotLabel(p.slot)})`));
      patches++;
    } else if (syx.programs.length > 1) {
      await putSnapshot(makeSnapshot(file.name.replace(/\.syx$/i, ""), "import", syx.programs));
      snapshots++;
    }
  }
  const parts = [patches && `${patches} patch${patches === 1 ? "" : "es"}`, snapshots && `${snapshots} snapshot${snapshots === 1 ? "" : "s"}`].filter(Boolean);
  notify(
    parts.length ? `Imported ${parts.join(" and ")}.${skipped ? ` Skipped ${skipped} message(s) that weren't TEO-5 programs.` : ""}` : "No TEO-5 programs found in that file.",
    parts.length ? "good" : "bad",
  );
  refresh();
}

/* ========================================================== synth view */

function renderSynth(): HTMLElement {
  const head = h("div", { class: "page-head" },
    h("h1", {}, "Programs on the TEO-5"),
    h("p", { class: "muted" }, "256 user programs in 16 banks. Read a bank to see its names, then open, save or replace programs. Factory programs aren't reachable over MIDI."),
  );
  if (!conn) {
    return h("div", { class: "stack-lg" }, head,
      h("section", { class: "card connect-card" },
        h("h2", {}, "Connect your TEO-5"),
        h("ol", { class: "steps-list" },
          h("li", {}, "Connect the TEO-5 to this computer with a USB cable."),
          h("li", {}, "On the synth, press ", h("b", {}, "GLOBAL"), " and set ", h("b", {}, "MIDI SysEx"), " to On and ", h("b", {}, "SysEx Cable"), " to USB."),
          h("li", {}, "For live editing, also set ", h("b", {}, "MIDI Param Receive"), " to NRPN."),
          h("li", {}, "Click ", h("b", {}, "Connect"), " and allow MIDI access when the browser asks."),
        ),
        h("div", { class: "row" }, h("button", { class: "btn btn-primary", disabled: midiSupport() !== "ok", onclick: () => void connect() }, "Connect")),
      ),
    );
  }

  const slots = bankSlots(bank);
  const bankRead = slots.every((s) => synth[slotIndex(s)]);
  const allRead = allSlots().every((s) => synth[slotIndex(s)]);

  const toolbar = h("div", { class: "row" },
    h("button", { class: "btn btn-primary", disabled: !!busy, onclick: () => void backupAll() }, "Back up all 256 programs"),
    h("span", { class: "muted small" }, allRead ? "All banks read." : "About 20 seconds. Saves a snapshot in the Library and downloads a .syx file."),
  );

  const tabs = h("div", { class: "bank-tabs", role: "tablist", "aria-label": "Banks" },
    Array.from({ length: BANKS }, (_, b) =>
      h("button", {
        class: "bank-tab",
        role: "tab",
        "aria-selected": String(b === bank),
        "data-read": String(bankSlots(b).every((s) => synth[slotIndex(s)])),
        onclick: () => {
          bank = b;
          selected = null;
          refresh();
        },
      }, bankLabel(b)),
    ),
  );

  const grid = h("div", { class: "slot-grid" },
    slots.map((s) => {
      const name = synthName(s);
      const isSel = selected && slotIndex(selected) === slotIndex(s);
      return h("button", {
        class: `slot${isSel ? " selected" : ""}${name ? "" : " unread"}`,
        onclick: () => {
          selected = s;
          refresh();
        },
        ondblclick: () => {
          const d = synth[slotIndex(s)];
          if (d) open(d, `Read from ${slotLabel(s)}`, s);
        },
      },
        h("span", { class: "slot-num mono" }, slotLabel(s)),
        h("span", { class: "slot-name" }, name ?? "—"),
      );
    }),
  );

  const bankBar = h("div", { class: "row" },
    h("h2", { class: "bank-title" }, `Bank ${bankLabel(bank)}`),
    h("button", { class: "btn", disabled: !!busy, onclick: () => void readBank(bank) }, bankRead ? "Read again" : "Read bank"),
    h("button", { class: "btn", disabled: !bankRead || !!busy, onclick: () => void saveBankSnapshot(bank) }, "Save bank to Library"),
    h("button", { class: "btn", disabled: !bankRead, onclick: () => downloadBank(bank) }, "Download bank .syx"),
  );

  return h("div", { class: "stack-lg" }, head, toolbar,
    h("div", { class: "synth-layout" },
      h("section", { class: "card" }, bankBar, tabs, grid, h("p", { class: "muted small" }, "Double-click a program to open it.")),
      renderSlotDetails(),
    ),
  );
}

function renderSlotDetails(): HTMLElement {
  if (!selected) return h("aside", { class: "card side" }, h("p", { class: "muted" }, "Select a program to see what you can do with it."));
  const s = selected;
  const data = synth[slotIndex(s)];
  return h("aside", { class: "card side" },
    h("div", { class: "lcd" }, h("span", { class: "lcd-small" }, `Program ${slotLabel(s)}`), h("span", { class: "lcd-mid" }, data ? readName(data) || "(no name)" : "Not read yet")),
    data
      ? h("div", { class: "stack" },
        h("button", { class: "btn btn-primary", onclick: () => open(data, `Read from ${slotLabel(s)}`, s) }, "Open"),
        h("button", { class: "btn", onclick: () => void saveToLibrary(data, `Read from ${slotLabel(s)}`) }, "Save to Library"),
        h("button", { class: "btn", onclick: () => download(programFileName(s, data), programToSyx(s, data)) }, "Download .syx"),
      )
      : h("button", { class: "btn btn-primary", disabled: !!busy, onclick: () => void readOne(s) }, "Read program"),
    h("hr", {}),
    h("button", { class: "btn btn-outline", disabled: !!busy, onclick: () => void replaceSlot(s) }, `Replace ${slotLabel(s)} with…`),
  );
}

async function readOne(s: Slot) {
  const data = await runTask(`Reading ${slotLabel(s)}`, (o) => readSlot(conn!.link, s, o));
  if (data) synth[slotIndex(s)] = data;
  refresh();
}

async function readBank(b: number) {
  const got = await runTask(`Reading bank ${bankLabel(b)}`, (o) => readSlots(conn!.link, bankSlots(b), o));
  for (const g of got ?? []) synth[slotIndex(g.slot)] = g.data;
  refresh();
}

const bankData = (b: number): SlotData[] => bankSlots(b).map((slot) => ({ slot, data: synth[slotIndex(slot)]! }));

async function saveBankSnapshot(b: number) {
  await putSnapshot(makeSnapshot(`Bank ${bankLabel(b)} · ${dateStamp()}`, "backup", bankData(b)));
  notify(`Saved bank ${bankLabel(b)} in the Library.`, "good");
}

function downloadBank(b: number) {
  download(`teo5-bank-${bankLabel(b)}-${dateStamp()}.syx`, programsToSyx(bankData(b)));
}

async function backupAll() {
  const got = await runTask("Backing up all 256 programs", (o) => readSlots(conn!.link, allSlots(), o));
  if (!got) return;
  for (const g of got) synth[slotIndex(g.slot)] = g.data;
  await putSnapshot(makeSnapshot(`Full backup · ${dateStamp()}`, "backup", got));
  download(`teo5-all-programs-${dateStamp()}.syx`, programsToSyx(got));
  notify("Backed up all 256 programs: saved as a snapshot in the Library and downloaded as a .syx file.", "good");
  refresh();
}

async function saveToLibrary(data: Uint8Array, source: string) {
  await putPatch(makePatch(data.slice(), source));
  notify(`Saved “${readName(data)}” to the Library.`, "good");
}

async function replaceSlot(s: Slot) {
  const patches = await listPatches();
  const FILE = "__file__";
  const choice = await chooseDialog<string>(
    `Replace ${slotLabel(s)}`,
    "Choose a patch from your Library, or a .syx file.",
    [
      { value: FILE, label: "From a .syx file…", detail: "A single program or edit-buffer dump" },
      ...patches.map((p) => ({ value: p.id, label: readName(p.data) || "(no name)", detail: [p.tags.join(", "), p.source].filter(Boolean).join(" · ") })),
    ],
  );
  if (!choice) return;
  let data: Uint8Array | undefined;
  if (choice === FILE) {
    const [file] = await pickFiles(".syx", false);
    if (!file) return;
    const syx = readSyx(new Uint8Array(await file.arrayBuffer()));
    data = syx.sounds[0] ?? syx.programs[0]?.data;
    if (!data) return notify("That file has no TEO-5 program in it.", "bad");
    if (syx.programs.length + syx.sounds.length > 1) notify("That file has several programs; using the first. To restore a whole bank, import it in the Library.");
  } else data = patches.find((p) => p.id === choice)?.data;
  if (data) await writePrograms([{ slot: s, data }]);
}

/* ======================================================== library view */

let librarySearch = "";

async function renderLibrary(): Promise<HTMLElement> {
  const [patches, snapshots] = await Promise.all([listPatches(), listSnapshots()]);
  const q = librarySearch.trim().toLowerCase();
  const shown = patches.filter((p) => !q || `${readName(p.data)} ${p.tags.join(" ")} ${p.notes} ${p.source}`.toLowerCase().includes(q));

  const search = h("input", { class: "input", type: "search", placeholder: "Search names, tags, notes", value: librarySearch, "aria-label": "Search patches" });
  search.addEventListener("input", () => {
    librarySearch = search.value;
    void renderLibrary().then((el) => {
      replace($("view"), el);
      const s = $("view").querySelector<HTMLInputElement>("input[type=search]");
      s?.focus();
      s?.setSelectionRange(s.value.length, s.value.length);
    });
  });

  const patchRows = shown.map((p) =>
    h("li", { class: "lib-row" },
      h("button", { class: "lib-main", onclick: () => open(p.data, p.source, null, p.id) },
        h("span", { class: "lib-name" }, readName(p.data) || "(no name)"),
        h("span", { class: "lib-meta muted small" }, [p.source, `updated ${when(p.updated)}`].join(" · ")),
        p.tags.length ? h("span", { class: "tags" }, p.tags.map((t) => h("span", { class: "tag" }, t))) : null,
      ),
      h("div", { class: "row tight" },
        h("button", { class: "btn btn-sm", disabled: !conn || !!busy, onclick: () => void sendPatchToSlot(p) }, "Write to synth…"),
        h("button", { class: "btn btn-sm", onclick: () => download(programFileName(null, p.data), programToSyx({ bank: 0, program: 0 }, p.data)) }, ".syx"),
        h("button", {
          class: "btn btn-sm btn-quiet", "aria-label": `Delete ${readName(p.data)}`,
          onclick: async () => {
            if (await confirmDialog({ title: `Delete “${readName(p.data)}”?`, body: ["This removes the patch from the Library. It doesn't change the synth."], confirm: "Delete", danger: true })) {
              await deletePatch(p.id);
              refresh();
            }
          },
        }, "Delete"),
      ),
    ),
  );

  const snapRows = snapshots.map((s) =>
    h("li", { class: "lib-row" },
      h("div", { class: "lib-main static" },
        h("span", { class: "lib-name" }, s.label, " ", h("span", { class: `badge ${s.kind}` }, s.kind === "undo" ? "undo" : s.kind === "import" ? "imported" : "backup")),
        h("span", { class: "lib-meta muted small" }, `${rangeLabel(s.programs.map((x) => x.slot))} · ${when(s.created)}`),
      ),
      h("div", { class: "row tight" },
        h("button", { class: "btn btn-sm", disabled: !conn || !!busy, onclick: () => void restoreSnapshot(s) }, "Write to synth…"),
        h("button", { class: "btn btn-sm", onclick: () => void browseSnapshot(s) }, "Open…"),
        h("button", { class: "btn btn-sm", onclick: () => download(`teo5-${s.label.replace(/[^\w-]+/g, "-")}.syx`, programsToSyx(s.programs)) }, ".syx"),
        h("button", {
          class: "btn btn-sm btn-quiet",
          onclick: async () => {
            if (await confirmDialog({ title: `Delete “${s.label}”?`, body: ["This removes the snapshot from the Library. It doesn't change the synth."], confirm: "Delete", danger: true })) {
              await deleteSnapshot(s.id);
              refresh();
            }
          },
        }, "Delete"),
      ),
    ),
  );

  const page = h("div", { class: "stack-lg" },
    h("div", { class: "page-head row" },
      h("div", {}, h("h1", {}, "Library"), h("p", { class: "muted" }, "Patches and snapshots are kept in this browser. Import .syx files from SysEx Librarian or the synth's own Dump Preset / Dump Bank.")),
      h("div", { class: "row push" },
        h("button", { class: "btn btn-primary", onclick: async () => void importFiles(await pickFiles(".syx,.json")) }, "Import files…"),
        h("button", {
          class: "btn",
          onclick: async () => download(`teo5-library-${dateStamp()}.json`, JSON.stringify(await exportLibrary()), "application/json"),
        }, "Export library"),
      ),
    ),
    h("div", { class: "lib-layout" },
      h("section", { class: "card" },
        h("div", { class: "section-head" }, h("h2", {}, `Patches (${patches.length})`), search),
        shown.length ? h("ul", { class: "lib-list" }, patchRows) : h("p", { class: "muted" }, patches.length ? "No patches match." : "No patches yet. Save programs from the Synth tab or import .syx files."),
      ),
      h("section", { class: "card" },
        h("div", { class: "section-head" }, h("h2", {}, `Snapshots (${snapshots.length})`)),
        h("p", { class: "muted small" }, "A snapshot is a set of programs with their slot numbers: a bank or full backup, an imported bank file, or the undo copy taken before each write."),
        snapshots.length ? h("ul", { class: "lib-list" }, snapRows) : h("p", { class: "muted" }, "No snapshots yet."),
      ),
    ),
  );
  page.addEventListener("dragover", (e) => e.preventDefault());
  page.addEventListener("drop", (e) => {
    e.preventDefault();
    void importFiles([...(e.dataTransfer?.files ?? [])]);
  });
  return page;
}

async function sendPatchToSlot(p: Patch) {
  const slot = await chooseDialog<number>(
    `Write “${readName(p.data)}” to…`,
    "Pick the slot to replace.",
    allSlots().map((s) => ({ value: slotIndex(s), label: slotLabel(s), detail: synthName(s) ?? "not read yet" })),
  );
  if (slot != null) await writePrograms([{ slot: slotAt(slot), data: p.data }]);
}

async function restoreSnapshot(s: Snapshot) {
  const banks = [...new Set(s.programs.map((p) => p.slot.bank))];
  let programs = s.programs;
  if (banks.length === 1 && s.programs.length <= 16) {
    const target = await chooseDialog<number>(
      `Write “${s.label}”`,
      `These programs come from bank ${bankLabel(banks[0]!)}. Choose the bank to write them to.`,
      Array.from({ length: BANKS }, (_, b) => ({ value: b, label: `Bank ${bankLabel(b)}`, detail: b === banks[0] ? "original bank" : undefined })),
    );
    if (target == null) return;
    programs = s.programs.map((p) => ({ slot: { bank: target, program: p.slot.program }, data: p.data }));
  }
  await writePrograms(programs);
}

async function browseSnapshot(s: Snapshot) {
  const pick = await chooseDialog<number>(
    s.label,
    "Open a program from this snapshot, or add them all to your patches.",
    [
      { value: -1, label: "Add all to patches", detail: `${s.programs.length} programs` },
      ...s.programs.map((p, i) => ({ value: i, label: `${slotLabel(p.slot)}  ${readName(p.data)}` })),
    ],
  );
  if (pick == null) return;
  if (pick === -1) {
    for (const p of s.programs) await putPatch(makePatch(p.data, `${s.label} (${slotLabel(p.slot)})`));
    notify(`Added ${s.programs.length} patches.`, "good");
    refresh();
  } else {
    const p = s.programs[pick]!;
    open(p.data, `${s.label} (${slotLabel(p.slot)})`, p.slot);
  }
}

/* ===================================================== controller thru */

let thruInput: MIDIInput | null = null;
const thruHandler = (e: MIDIMessageEvent) => {
  const d = e.data;
  if (!d || !conn || d[0]! < 0x80 || d[0]! >= 0xf0) return;
  // re-channel notes, CCs, bends and pressure to the synth's channel
  const channel = conn.identity.channel < 16 ? conn.identity.channel : 0;
  const msg = new Uint8Array(d);
  msg[0] = (d[0]! & 0xf0) | channel;
  seq.feed(msg);
  try {
    conn.link.send(msg);
  } catch {
    /* synth went away; the disconnect watcher reports it */
  }
};

function setThru(input: MIDIInput | null) {
  thruInput?.removeEventListener("midimessage", thruHandler);
  thruInput = input;
  thruInput?.addEventListener("midimessage", thruHandler);
}

function thruPicker(): HTMLElement | null {
  if (!access || !conn) return null;
  const inputs = controllerInputs(access);
  if (!inputs.length) return null;
  const sel = h("select", { class: "input", "aria-label": "Play the TEO-5 from a MIDI controller" },
    h("option", { value: "" }, "Controller: none"),
    inputs.map((i) => h("option", { value: i.id, selected: thruInput?.id === i.id }, `Play from ${i.name}`)),
  );
  sel.addEventListener("change", () => setThru(inputs.find((i) => i.id === sel.value) ?? null));
  return sel;
}

/* ========================================================== patch view */

const pending = new Map<number, number>();
let flushTimer = 0;

/** Live edit: update the bytes, and send NRPN (throttled) when connected. */
function onParamChange(def: ParamDef, value: number) {
  if (!current) return;
  writeParam(current.data, def, value);
  current.dirty = true;
  panel.update(current.data);
  markDirty();
  if (def.id === "bpm" || def.id === "clockDiv") seq.update();
  if (conn) {
    pending.set(def.nrpn, value);
    if (!flushTimer)
      flushTimer = window.setTimeout(() => {
        flushTimer = 0;
        const channel = conn && conn.identity.channel < 16 ? conn.identity.channel : 0;
        for (const [n, v] of pending) conn?.link.send(nrpn(channel, n, v));
        pending.clear();
      }, 25);
  }
}

const panel = createPanel({
  onOpenMatrix: () => void openDetails("matrix"),
  onOpenSettings: () => void openDetails("settings"),
  onChange: onParamChange,
});

const seq = createSequencer({
  current: () => current,
  editable: () => editing,
  changed: () => {
    if (!current) return;
    current.dirty = true;
    panel.update(current.data);
    markDirty();
  },
  link: () => conn?.link ?? null,
  channel: () => (conn && conn.identity.channel < 16 ? conn.identity.channel : 0),
  notify,
});
let unlisten: (() => void) | null = null;

function markDirty() {
  document.querySelector(".dirty-flag")?.toggleAttribute("hidden", !current?.dirty);
}

async function openDetails(kind: "matrix" | "settings") {
  if (!current) return;
  const dlg = h("dialog", { class: "modal modal-wide" });
  const body = h("div", { class: "modal-scroll" });
  const draw = () => replace(body, kind === "matrix" ? renderMatrix(current!.data, editing, (d, v) => (onParamChange(d, v), draw())) : renderSettings(current!.data, editing, (d, v) => (onParamChange(d, v), draw())));
  draw();
  dlg.append(
    h("div", { class: "modal-body" },
      h("div", { class: "section-head" },
        h("h2", {}, kind === "matrix" ? "Mod matrix" : "Program settings"),
        h("button", { class: "btn btn-sm", onclick: () => dlg.close() }, "Close"),
      ),
      kind === "settings" ? h("p", { class: "muted small" }, "Settings without a knob on the panel. On the synth, find them under PROGRAM with the Select knob.") : null,
      body,
    ),
  );
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

function renderPatch(): HTMLElement {
  if (!current) {
    return h("div", { class: "stack-lg" },
      h("div", { class: "page-head" }, h("h1", {}, "Patch"), h("p", { class: "muted" }, "Open a program from the Synth or Library tab, or load the sound that's on the synth right now.")),
      h("div", { class: "row" },
        h("button", { class: "btn btn-primary", disabled: !conn || !!busy, onclick: () => void loadCurrentSound() }, "Load current sound from synth"),
        h("button", { class: "btn", onclick: () => open(withName(BASIC_PROGRAM, "New Patch"), "New, from the Basic Program", null) }, "Start from the Basic Program"),
        h("button", { class: "btn", onclick: async () => void openFile() }, "Open a .syx file…"),
      ),
    );
  }
  const c = current;
  const name = h("input", { class: "lcd-input", value: readName(c.data), maxlength: NAME_LENGTH, "aria-label": "Program name", spellcheck: "false" });
  name.addEventListener("change", () => {
    c.data = withName(c.data, name.value);
    c.dirty = true;
    panel.update(c.data);
    markDirty();
  });
  panel.update(c.data);
  panel.setEditable(editing);
  seq.update();

  const editToggle = h("button", {
    class: "btn", "aria-pressed": String(editing),
    onclick: () => {
      editing = !editing;
      panel.setEditable(editing);
      seq.update();
      editToggle.setAttribute("aria-pressed", String(editing));
      if (editing && conn) {
        sendEditBuffer(conn.link, c.data);
        notify("Editing: changes play on the synth's current sound (MIDI Param Receive must be NRPN). Nothing is stored until you write it.");
      } else if (editing) notify("Editing offline. Connect the synth to hear changes.");
    },
  }, "Edit");

  return h("div", { class: "stack-lg" },
    h("div", { class: "patch-head" },
      h("div", { class: "lcd patch-lcd" },
        h("span", { class: "lcd-small" }, [c.slot ? `Program ${slotLabel(c.slot)}` : "Sound", c.source].filter(Boolean).join(" · "), " ", h("span", { class: "dirty-flag", hidden: !c.dirty }, "· edited")),
        name,
      ),
      h("div", { class: "patch-actions" },
        h("div", { class: "row" },
          editToggle,
          h("button", { class: "btn", disabled: !conn || !!busy, onclick: () => conn && (sendEditBuffer(conn.link, c.data), notify("Sent to the synth's current sound. Play it; nothing has been stored.")) }, "Hear on synth"),
          h("button", { class: "btn", disabled: !conn || !!busy, onclick: () => void loadCurrentSound() }, "Load current sound"),
          h("button", { class: "btn", onclick: () => void openFile() }, "Open .syx…"),
          thruPicker(),
        ),
        h("div", { class: "row" },
          h("button", { class: "btn btn-primary", onclick: () => void savePatch() }, c.patchId ? "Save" : "Save to Library"),
          h("button", { class: "btn", onclick: () => void editMeta() , disabled: !c.patchId }, "Notes & tags"),
          h("button", { class: "btn", onclick: () => download(programFileName(c.slot, c.data), programToSyx(c.slot ?? { bank: 0, program: 0 }, c.data)) }, "Download .syx"),
          h("button", { class: "btn btn-outline", disabled: !conn || !!busy, onclick: () => void writeCurrent() }, "Write to slot…"),
          h("button", { class: "btn btn-outline", onclick: () => void exportBooklet() }, "Booklet PDF"),
        ),
      ),
    ),
    h("div", { class: "panel-scroll" }, panel.el),
    seq.el,
  );
}

async function loadCurrentSound() {
  const data = await runTask("Reading the current sound", () => readEditBuffer(conn!.link));
  if (data) open(data, "Current sound on the synth", null);
}

async function openFile() {
  const [file] = await pickFiles(".syx", false);
  if (!file) return;
  const syx = readSyx(new Uint8Array(await file.arrayBuffer()));
  const first = syx.programs[0];
  if (first) open(first.data, file.name, first.slot);
  else if (syx.sounds[0]) open(syx.sounds[0], file.name, null);
  else notify("That file has no TEO-5 program in it.", "bad");
}

async function savePatch() {
  if (!current) return;
  if (current.patchId) {
    const existing = (await listPatches()).find((p) => p.id === current!.patchId);
    if (existing) {
      await putPatch({ ...existing, data: current.data.slice(), updated: Date.now() });
      current.dirty = false;
      markDirty();
      return notify("Saved.", "good");
    }
  }
  const p = await putPatch(makePatch(current.data.slice(), current.source));
  current.patchId = p.id;
  current.dirty = false;
  notify(`Saved “${readName(p.data)}” to the Library.`, "good");
  refresh();
}

async function editMeta() {
  if (!current?.patchId) return;
  const p = (await listPatches()).find((x) => x.id === current!.patchId);
  if (!p) return;
  const tags = await textDialog("Tags", "Comma-separated, e.g. pad, warm, live set", p.tags.join(", "));
  if (tags == null) return;
  const notes = await textDialog("Notes", "Anything you want to remember about this patch", p.notes);
  if (notes == null) return;
  await putPatch({ ...p, tags: tags.split(",").map((t) => t.trim()).filter(Boolean), notes, updated: Date.now() });
  notify("Saved notes and tags.", "good");
}

async function writeCurrent() {
  if (!current) return;
  const slot = await chooseDialog<number>(
    `Write “${readName(current.data)}” to…`,
    "Pick the slot to replace.",
    allSlots().map((s) => ({ value: slotIndex(s), label: slotLabel(s), detail: synthName(s) ?? "not read yet" })),
  );
  if (slot == null) return;
  await writePrograms([{ slot: slotAt(slot), data: current.data.slice() }]);
  current.slot = slotAt(slot);
  refresh();
}

async function exportBooklet() {
  if (!current) return;
  const { buildBooklet } = await import("./booklet/booklet");
  try {
    const pdf = await buildBooklet(current.data, { source: current.source, slot: current.slot });
    download(`${programFileName(current.slot, current.data).replace(/\.syx$/, "")}-booklet.pdf`, pdf, "application/pdf");
  } catch (e) {
    await alertDialog("Couldn't make the booklet", errorText(e));
  }
}

/* ================================================================ start */

showSupport();
renderDevice();
showView(viewFromHash());

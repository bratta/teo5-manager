/** The browser library: patches and snapshots in IndexedDB. */
import type { SlotData } from "../transfer";

export interface Patch {
  id: string;
  /** Unpacked program bytes; the name lives inside (see patch.ts readName). */
  data: Uint8Array;
  notes: string;
  tags: string[];
  /** Where it came from, e.g. "Read from 101" or "Imported pads.syx". */
  source: string;
  created: number;
  updated: number;
}

export type SnapshotKind = "backup" | "undo" | "import";

export interface Snapshot {
  id: string;
  label: string;
  kind: SnapshotKind;
  created: number;
  programs: SlotData[];
}

const DB_NAME = "teo5-manager";
const VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("patches")) db.createObjectStore("patches", { keyPath: "id" });
      if (!db.objectStoreNames.contains("snapshots")) db.createObjectStore("snapshots", { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open the library database."));
  });
  return dbPromise;
}

async function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error ?? new Error("Library storage failed."));
    tx.onabort = () => reject(tx.error ?? new Error("Library storage was aborted (is the disk full?)."));
  });
}

export const newId = () => crypto.randomUUID();

export const listPatches = async () => (await run<Patch[]>("patches", "readonly", (s) => s.getAll())).sort((a, b) => b.updated - a.updated);
export const getPatch = (id: string) => run<Patch | undefined>("patches", "readonly", (s) => s.get(id));
export const putPatch = (p: Patch) => run("patches", "readwrite", (s) => s.put(p)).then(() => p);
export const deletePatch = (id: string) => run("patches", "readwrite", (s) => s.delete(id)).then(() => undefined);

export const listSnapshots = async () =>
  (await run<Snapshot[]>("snapshots", "readonly", (s) => s.getAll())).sort((a, b) => b.created - a.created);
export const putSnapshot = (s: Snapshot) => run("snapshots", "readwrite", (st) => st.put(s)).then(() => s);
export const deleteSnapshot = (id: string) => run("snapshots", "readwrite", (s) => s.delete(id)).then(() => undefined);

export function makePatch(data: Uint8Array, source: string, extra: Partial<Patch> = {}): Patch {
  const now = Date.now();
  return { id: newId(), data, notes: "", tags: [], source, created: now, updated: now, ...extra };
}

export function makeSnapshot(label: string, kind: SnapshotKind, programs: SlotData[]): Snapshot {
  return { id: newId(), label, kind, created: Date.now(), programs };
}

/* ------------------------------------------------- whole-library export */

const b64 = (d: Uint8Array) => btoa(String.fromCharCode(...d));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export interface LibraryFile {
  format: "teo5-manager-library";
  version: 1;
  exported: string;
  patches: (Omit<Patch, "data"> & { data: string })[];
  snapshots: (Omit<Snapshot, "programs"> & { programs: { bank: number; program: number; data: string }[] })[];
}

export async function exportLibrary(): Promise<LibraryFile> {
  const [patches, snapshots] = await Promise.all([listPatches(), listSnapshots()]);
  return {
    format: "teo5-manager-library",
    version: 1,
    exported: new Date().toISOString(),
    patches: patches.map((p) => ({ ...p, data: b64(p.data) })),
    snapshots: snapshots.map((s) => ({ ...s, programs: s.programs.map((x) => ({ ...x.slot, data: b64(x.data) })) })),
  };
}

/** Adds everything in the file; entries with an id already present are replaced. */
export async function importLibrary(file: LibraryFile): Promise<{ patches: number; snapshots: number }> {
  if (file.format !== "teo5-manager-library") throw new Error("This is not a TEO-5 Manager library file.");
  for (const p of file.patches) await putPatch({ ...p, data: unb64(p.data) });
  for (const s of file.snapshots)
    await putSnapshot({ ...s, programs: s.programs.map((x) => ({ slot: { bank: x.bank, program: x.program }, data: unb64(x.data) })) });
  return { patches: file.patches.length, snapshots: file.snapshots.length };
}

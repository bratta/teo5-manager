import { handshake, type Connection, type Connector, type SysexLink } from "./link";

const TEO5_PORT_HINT = /teo-?5|oberheim/i;

// Windows prefixes duplicate names with "2 - ", macOS sometimes appends " Port 1".
const portKey = (name: string | null) => (name ?? "").replace(/^\d+\s*-\s*/, "").trim().toLowerCase();

export type MidiSupport = "ok" | "no-webmidi" | "insecure";

export function midiSupport(): MidiSupport {
  if (!window.isSecureContext) return "insecure";
  return "requestMIDIAccess" in navigator ? "ok" : "no-webmidi";
}

export async function openMidi(): Promise<MIDIAccess> {
  if (!navigator.requestMIDIAccess) {
    throw new Error("This browser has no Web MIDI. Use Chrome, Edge or Opera on a desktop computer.");
  }
  try {
    return await navigator.requestMIDIAccess({ sysex: true });
  } catch {
    throw new Error("MIDI access was refused. Allow MIDI (with SysEx) for this page in the browser's site settings, then try again.");
  }
}

class WebMidiLink implements SysexLink {
  private queue: Uint8Array[] = [];
  private waiter: ((m: Uint8Array | null) => void) | null = null;
  private listeners = new Set<(msg: Uint8Array) => void>();
  private readonly onMessage = (e: MIDIMessageEvent) => {
    const data = e.data;
    if (!data) return;
    if (data[0] !== 0xf0) {
      if (data[0]! < 0xf0) for (const fn of this.listeners) fn(new Uint8Array(data));
      return;
    }
    const msg = new Uint8Array(data);
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w(msg);
    } else this.queue.push(msg);
  };

  constructor(
    readonly input: MIDIInput,
    readonly output: MIDIOutput,
  ) {
    input.addEventListener("midimessage", this.onMessage);
  }

  get name() {
    return this.output.name ?? "MIDI port";
  }

  send(msg: Uint8Array, at?: number) {
    if (this.output.state !== "connected") throw new Error("The TEO-5 was disconnected.");
    this.output.send(msg, at);
  }

  listen(fn: (msg: Uint8Array) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  receive(timeoutMs: number): Promise<Uint8Array | null> {
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiter = null;
        resolve(null);
      }, Math.max(0, timeoutMs));
      this.waiter = (m) => {
        clearTimeout(timer);
        resolve(m);
      };
    });
  }

  drain() {
    this.queue = [];
  }

  close() {
    this.input.removeEventListener("midimessage", this.onMessage);
    this.listeners.clear();
    this.waiter?.(null);
    this.waiter = null;
  }
}

/** Input/output pairs that belong to the same device, likeliest TEO-5 first. */
export function portPairs(access: MIDIAccess): [MIDIInput, MIDIOutput][] {
  const outputs = [...access.outputs.values()].filter((o) => o.state === "connected");
  const pairs: [MIDIInput, MIDIOutput][] = [];
  for (const input of access.inputs.values()) {
    if (input.state !== "connected") continue;
    const output = outputs.find((o) => portKey(o.name) === portKey(input.name));
    if (output) pairs.push([input, output]);
  }
  return pairs.sort((a, b) => Number(TEO5_PORT_HINT.test(b[0].name ?? "")) - Number(TEO5_PORT_HINT.test(a[0].name ?? "")));
}

/** Connector that asks every paired port "who are you?" until a TEO-5 answers. */
export function webMidiConnector(access: MIDIAccess): Connector {
  return async (timeoutMs) => {
    const deadline = Date.now() + timeoutMs;
    do {
      for (const [input, output] of portPairs(access)) {
        const link = new WebMidiLink(input, output);
        try {
          const identity = await handshake(link, 2, 700);
          if (identity) return { link, identity } satisfies Connection;
        } catch {
          // port went away mid-handshake; keep looking
        }
        link.close();
      }
      await new Promise((r) => setTimeout(r, 400));
    } while (Date.now() < deadline);
    return null;
  };
}

/** Calls onGone when the connected device's ports disappear (cable pulled, power off). */
export function watchDisconnect(access: MIDIAccess, link: SysexLink, onGone: () => void): () => void {
  const handler = () => {
    const l = link as WebMidiLink;
    if (l.output?.state === "disconnected" || l.input?.state === "disconnected") onGone();
  };
  access.addEventListener("statechange", handler);
  return () => access.removeEventListener("statechange", handler);
}

/** Other MIDI inputs (keyboards/controllers) for note pass-through. */
export const controllerInputs = (access: MIDIAccess) =>
  [...access.inputs.values()].filter((i) => i.state === "connected" && !TEO5_PORT_HINT.test(i.name ?? ""));

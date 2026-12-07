import { IDENTITY_QUERY, parseIdentity, type Identity } from "../protocol/teo5";

/** A two-way MIDI connection to one device; receive() yields SysEx only. */
export interface SysexLink {
  readonly name: string;
  /** Send any MIDI message (SysEx, CC/NRPN, notes), now or at a performance.now() time. */
  send(msg: Uint8Array, at?: number): void;
  /** Hear the device's other messages (notes from its keyboard). Returns a function that stops listening. */
  listen?(fn: (msg: Uint8Array) => void): () => void;
  /** Next complete SysEx message, or null after timeoutMs. */
  receive(timeoutMs: number): Promise<Uint8Array | null>;
  /** Drop anything already received. */
  drain(): void;
  close(): void;
}

export interface Connection {
  link: SysexLink;
  identity: Identity;
}

/** Find a TEO-5, waiting up to timeoutMs. */
export type Connector = (timeoutMs: number) => Promise<Connection | null>;

/** Ask a device who it is. Returns null if it never answers like a TEO-5. */
export async function handshake(link: SysexLink, attempts = 3, timeoutMs = 1000): Promise<Identity | null> {
  link.drain();
  for (let attempt = 0; attempt < attempts; attempt++) {
    link.send(IDENTITY_QUERY);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const msg = await link.receive(deadline - Date.now());
      if (!msg) break;
      const id = parseIdentity(msg);
      if (id) return id;
    }
  }
  return null;
}

/** Send a request and wait for the first reply that passes match. */
export async function request(
  link: SysexLink,
  msg: Uint8Array,
  match: (reply: Uint8Array) => boolean,
  timeoutMs = 2000,
): Promise<Uint8Array | null> {
  link.drain();
  link.send(msg);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const reply = await link.receive(deadline - Date.now());
    if (!reply) return null;
    if (match(reply)) return reply;
  }
  return null;
}

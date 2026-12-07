/** SysexLink over node-midi, for probe scripts run on the dev machine. */
import { Input, Output } from "@julusian/midi";
import type { SysexLink } from "../../src/midi/link";

export function openNodeLink(portHint = /teo-?5/i): SysexLink {
  const input = new Input();
  const output = new Output();
  const find = (io: { getPortCount(): number; getPortName(i: number): string }) => {
    for (let i = 0; i < io.getPortCount(); i++) if (portHint.test(io.getPortName(i))) return i;
    throw new Error(`no MIDI port matching ${portHint}`);
  };
  const inPort = find(input);
  const outPort = find(output);
  input.ignoreTypes(false, true, true); // keep SysEx, drop clock and active sensing
  let queue: Uint8Array[] = [];
  let waiter: ((m: Uint8Array | null) => void) | null = null;
  input.on("sysex", (bytes: Buffer) => {
    const msg = new Uint8Array(bytes);
    if (waiter) {
      const w = waiter;
      waiter = null;
      w(msg);
    } else queue.push(msg);
  });
  input.openPort(inPort);
  output.openPort(outPort);
  const name = output.getPortName(outPort);
  return {
    name,
    send: (msg) => output.sendMessage(Array.from(msg)),
    receive: (timeoutMs) => {
      const q = queue.shift();
      if (q) return Promise.resolve(q);
      return new Promise((resolve) => {
        const t = setTimeout(() => {
          waiter = null;
          resolve(null);
        }, Math.max(0, timeoutMs));
        waiter = (m) => {
          clearTimeout(t);
          resolve(m);
        };
      });
    },
    drain: () => {
      queue = [];
    },
    close: () => {
      waiter?.(null);
      input.closePort();
      output.closePort();
      input.destroy();
    },
  };
}

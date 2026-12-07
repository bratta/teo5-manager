/** Split a .syx file (or any byte stream) into complete F0…F7 messages. */
export function splitSysex(buf: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  let start = -1;
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b === 0xf0) start = i;
    else if (b === 0xf7 && start >= 0) {
      out.push(buf.slice(start, i + 1));
      start = -1;
    }
  }
  return out;
}

export const joinSysex = (msgs: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(msgs.reduce((n, m) => n + m.length, 0));
  let o = 0;
  for (const m of msgs) {
    out.set(m, o);
    o += m.length;
  }
  return out;
};

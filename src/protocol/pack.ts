/**
 * Oberheim/Sequential "packed MS bit" format (MIDI doc p.15): every 7 data
 * bytes become an 8-byte packet. The packet's first byte carries the top bit
 * of each of the 7 bytes (bit 0 = first byte), followed by the 7 bytes with
 * their top bit cleared. A short final group packs the same way.
 */

export function packedLength(dataLength: number): number {
  const full = Math.floor(dataLength / 7);
  const rest = dataLength % 7;
  return full * 8 + (rest ? rest + 1 : 0);
}

export function unpackedLength(packedLength: number): number {
  const full = Math.floor(packedLength / 8);
  const rest = packedLength % 8;
  return full * 7 + (rest ? rest - 1 : 0);
}

export function pack(data: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(packedLength(data.length));
  let o = 0;
  for (let i = 0; i < data.length; i += 7) {
    const n = Math.min(7, data.length - i);
    let msbs = 0;
    for (let j = 0; j < n; j++) {
      const b = data[i + j] ?? 0;
      if (b & 0x80) msbs |= 1 << j;
      out[o + 1 + j] = b & 0x7f;
    }
    out[o] = msbs;
    o += n + 1;
  }
  return out;
}

export function unpack(packed: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(unpackedLength(packed.length));
  let o = 0;
  for (let i = 0; i < packed.length; i += 8) {
    const n = Math.min(7, packed.length - i - 1);
    const msbs = packed[i] ?? 0;
    for (let j = 0; j < n; j++) {
      out[o++] = ((packed[i + 1 + j] ?? 0) & 0x7f) | ((msbs >> j) & 1 ? 0x80 : 0);
    }
  }
  return out;
}

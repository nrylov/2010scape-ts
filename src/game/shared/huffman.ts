/** Adapted from project-authored 2010scape, AGPL-3.0-only. */
/** Jagex Huffman text codec; code lengths come from cache index 10, group "huffman". */
export class Huffman {
  private readonly masks: Int32Array;
  private keys: Int32Array;

  constructor(private readonly sizes: Uint8Array) {
    const n = sizes.length;
    this.masks = new Int32Array(n);
    const values = new Int32Array(33);
    let keys = new Int32Array(8);
    let next = 0;
    for (let symbol = 0; symbol < n; symbol++) {
      const size = sizes[symbol];
      if (!size) continue;
      const bit = 1 << (32 - size);
      const mask = values[size];
      this.masks[symbol] = mask;
      let replacement: number;
      if (mask & bit) replacement = values[size - 1];
      else {
        replacement = mask | bit;
        for (let j = size - 1; j >= 1; j--) {
          const v = values[j];
          if (v !== mask) break;
          const b = 1 << (32 - j);
          if (v & b) { values[j] = values[j - 1]; break; }
          values[j] = v | b;
        }
      }
      values[size] = replacement;
      for (let j = size + 1; j <= 32; j++) if (values[j] === mask) values[j] = replacement;
      let key = 0;
      for (let j = 0; j < size; j++) {
        if (mask & (0x80000000 >>> j)) {
          if (!keys[key]) keys[key] = next;
          key = keys[key];
        } else key++;
        if (key >= keys.length) { const grown = new Int32Array(keys.length * 2); grown.set(keys); keys = grown; }
      }
      keys[key] = ~symbol;
      if (key >= next) next = key + 1;
    }
    this.keys = keys;
  }

  /** Encode text bytes; returns the packed bits. */
  compress(text: Uint8Array): Uint8Array {
    const out: number[] = [];
    let bitPos = 0;
    for (const c of text) {
      const size = this.sizes[c], mask = this.masks[c];
      if (!size) throw new Error(`Character ${c} has no Huffman code`);
      for (let i = 0; i < size; i++, bitPos++) {
        const byte = bitPos >>> 3;
        if (byte >= out.length) out.push(0);
        if (mask & (0x80000000 >>> i)) out[byte] |= 0x80 >>> (bitPos & 7);
      }
    }
    return Uint8Array.from(out);
  }

  /** Decode `length` symbols from data starting at offset; returns the text and bytes consumed. */
  decompress(data: Uint8Array, offset: number, length: number): { text: Uint8Array; read: number } {
    const out = new Uint8Array(length);
    if (!length) return { text: out, read: 0 };
    let key = 0, n = 0, pos = offset;
    outer: for (;;) {
      if (pos >= data.length) throw new Error('Huffman data truncated');
      const b = data[pos];
      for (let bit = 0x80; bit; bit >>>= 1) {
        key = b & bit ? this.keys[key] : key + 1;
        const value = this.keys[key];
        if (value < 0) {
          out[n++] = ~value;
          if (n >= length) break outer;
          key = 0;
        }
      }
      pos++;
    }
    return { text: out, read: pos + 1 - offset };
  }
}

/** Windows-1252 text as used by the client's string encoding. */
export function encodeText(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out[i] = c < 256 ? c : 63; // '?'
  }
  return out;
}

export function decodeText(b: Uint8Array): string {
  return new TextDecoder('windows-1252').decode(b);
}

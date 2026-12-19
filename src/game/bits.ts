/**
 * Adapted from 2010scape revision-623 client protocol code.
 * Copyright (C) 2026 Nikolai Rylov. AGPL-3.0-only; derived work.
 */
/** MSB-first bit reader over a byte array (client dc.k). */
export class BitReader {
  private bit: number;
  constructor(private readonly data: Uint8Array, byteOffset = 0) { this.bit = byteOffset * 8; }
  get remaining() { return this.data.length * 8 - this.bit; }
  read(n: number): number {
    if (n > this.remaining) throw new Error('Bit stream truncated');
    let v = 0;
    for (let i = 0; i < n; i++, this.bit++) v = (v << 1) | ((this.data[this.bit >> 3] >> (7 - (this.bit & 7))) & 1);
    return v >>> 0;
  }
  align() { this.bit = (this.bit + 7) & ~7; }
  bytePosition() { return (this.bit + 7) >> 3; }
}

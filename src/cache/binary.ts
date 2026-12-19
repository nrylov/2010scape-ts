/** Minimal bounds-checked big-endian reader for browser cache formats. */
export class CacheReader {
  pos = 0;
  constructor(readonly data: Uint8Array) {}
  get remaining(): number { return this.data.length - this.pos; }
  take(n: number): Uint8Array {
    if (!Number.isSafeInteger(n) || n < 0 || n > this.remaining) {
      throw new Error(`Truncated cache data at ${this.pos}: need ${n}, have ${this.remaining}`);
    }
    const out = this.data.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  u8(): number { return this.take(1)[0]; }
  u16(): number { return (this.u8() << 8) | this.u8(); }
  i32(): number { return (this.u16() << 16) | this.u16(); }
}

/** Scene-local bounds reader for revision-623 cache definitions and map data. */
export class SceneReader {
  pos = 0;
  constructor(readonly data: Uint8Array) {}
  get remaining() { return this.data.length - this.pos; }
  take(n: number) {
    if (!Number.isSafeInteger(n) || n < 0 || n > this.remaining) throw new Error(`Truncated scene data at ${this.pos}: need ${n}, have ${this.remaining}`);
    const b = this.data.subarray(this.pos, this.pos + n); this.pos += n; return b;
  }
  u8() { return this.take(1)[0]; }
  i8() { const x = this.u8(); return x > 127 ? x - 256 : x; }
  u16() { return (this.u8() << 8) | this.u8(); }
  i16() { const x = this.u16(); return x > 32767 ? x - 65536 : x; }
  i32() { return (this.u16() << 16) | this.u16(); }
  medium() { return (this.u8() << 16) | (this.u8() << 8) | this.u8(); }
  smart() { if (!this.remaining) throw new Error('Truncated scene smart'); return this.data[this.pos] < 128 ? this.u8() : this.u16() - 32768; }
  signedSmart() { if (!this.remaining) throw new Error('Truncated scene signed smart'); return this.data[this.pos] < 128 ? this.u8() - 64 : this.u16() - 49152; }
  text() {
    const start = this.pos;
    while (this.u8() !== 0) { /* required terminator */ }
    return new TextDecoder('windows-1252').decode(this.data.subarray(start, this.pos - 1));
  }
}

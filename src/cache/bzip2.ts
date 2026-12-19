/**
 * Adapted from project-authored 2010scape/src/cache/bzip2.ts (AGPL-3.0-only).
 *
 * Minimal BZIP2 decoder for Jagex cache containers. The cache stores streams
 * without the leading "BZh" magic and block-size digit, so callers pass the
 * raw payload and the expected decompressed length.
 */

class BitReader {
  private pos = 0;
  private bitBuf = 0;
  private bitCount = 0;
  constructor(private readonly data: Uint8Array) {}

  bits(n: number): number {
    while (this.bitCount < n) {
      if (this.pos >= this.data.length) throw new Error('BZIP2 stream truncated');
      this.bitBuf = ((this.bitBuf << 8) | this.data[this.pos++]) >>> 0;
      this.bitCount += 8;
    }
    this.bitCount -= n;
    return (this.bitBuf >>> this.bitCount) & ((1 << n) - 1);
  }

  bit(): number { return this.bits(1); }
}

const MAX_GROUPS = 6;
const MAX_ALPHA = 258;
const MAX_CODE_LEN = 23;
const RUNA = 0;
const RUNB = 1;

export function bunzip2(payload: Uint8Array, expectedLength: number): Uint8Array {
  const r = new BitReader(payload);
  const out = new Uint8Array(expectedLength);
  let outPos = 0;
  // Jagex uses block size 1 (100k); allocate for the largest possible anyway.
  const tt = new Uint32Array(900000);

  for (;;) {
    const magic1 = r.bits(24), magic2 = r.bits(24);
    if (magic1 === 0x177245 && magic2 === 0x385090) break; // end of stream
    if (magic1 !== 0x314159 || magic2 !== 0x265359) throw new Error('Invalid BZIP2 block header');
    r.bits(32); // block CRC (not verified; container length checks catch corruption)
    if (r.bit()) throw new Error('Randomised BZIP2 blocks are unsupported');
    const origPtr = r.bits(24);

    // Symbol map.
    const used = r.bits(16);
    const seqToUnseq: number[] = [];
    for (let i = 0; i < 16; i++) {
      if (used & (0x8000 >>> i)) {
        const bits = r.bits(16);
        for (let j = 0; j < 16; j++) if (bits & (0x8000 >>> j)) seqToUnseq.push(i * 16 + j);
      }
    }
    if (!seqToUnseq.length) throw new Error('BZIP2 block has no symbols');
    const alphaSize = seqToUnseq.length + 2;

    const nGroups = r.bits(3);
    if (nGroups < 2 || nGroups > MAX_GROUPS) throw new Error('Invalid BZIP2 Huffman group count');
    const nSelectors = r.bits(15);
    if (!nSelectors) throw new Error('Invalid BZIP2 selector count');
    const mtfGroups = [0, 1, 2, 3, 4, 5].slice(0, nGroups);
    const selectors = new Uint8Array(nSelectors);
    for (let i = 0; i < nSelectors; i++) {
      let j = 0;
      while (r.bit()) if (++j >= nGroups) throw new Error('Invalid BZIP2 selector');
      const v = mtfGroups[j];
      mtfGroups.splice(j, 1);
      mtfGroups.unshift(v);
      selectors[i] = v;
    }

    // Huffman tables, as canonical (limit/base/perm) decoding tables.
    const limits: Int32Array[] = [], bases: Int32Array[] = [], perms: Int32Array[] = [], minLens: number[] = [];
    for (let t = 0; t < nGroups; t++) {
      const lens = new Uint8Array(alphaSize);
      let len = r.bits(5);
      for (let i = 0; i < alphaSize; i++) {
        for (;;) {
          if (len < 1 || len > 20) throw new Error('Invalid BZIP2 code length');
          if (!r.bit()) break;
          len += r.bit() ? -1 : 1;
        }
        lens[i] = len;
      }
      let minLen = 32, maxLen = 0;
      for (const l of lens) { if (l > maxLen) maxLen = l; if (l < minLen) minLen = l; }
      const limit = new Int32Array(MAX_CODE_LEN + 1).fill(-1);
      const base = new Int32Array(MAX_CODE_LEN + 2);
      const perm = new Int32Array(MAX_ALPHA);
      let pp = 0;
      for (let l = minLen; l <= maxLen; l++) for (let s = 0; s < alphaSize; s++) if (lens[s] === l) perm[pp++] = s;
      const count = new Int32Array(MAX_CODE_LEN + 2);
      for (const l of lens) count[l + 1]++;
      for (let i = 1; i < count.length; i++) count[i] += count[i - 1];
      let vec = 0;
      for (let l = minLen; l <= maxLen; l++) {
        vec += count[l + 1] - count[l];
        limit[l] = vec - 1;
        vec <<= 1;
      }
      for (let l = minLen + 1; l <= maxLen; l++) base[l] = ((limit[l - 1] + 1) << 1) - count[l];
      limits.push(limit); bases.push(base); perms.push(perm); minLens.push(minLen);
    }

    // MTF/RLE2 symbol decoding into tt.
    const mtf = Array.from({ length: 256 }, (_, i) => i);
    const unzftab = new Int32Array(256);
    const eob = alphaSize - 1;
    let groupIndex = -1, groupLeft = 0;
    let count = 0;
    let runPos = 0, runLength = 0;
    let group = 0;
    const nextSymbol = () => {
      if (groupLeft === 0) {
        if (++groupIndex >= nSelectors) throw new Error('BZIP2 selectors exhausted');
        group = selectors[groupIndex];
        groupLeft = 50;
      }
      groupLeft--;
      const limit = limits[group], base = bases[group], perm = perms[group];
      let l = minLens[group];
      let code = r.bits(l);
      while (l <= 20 && code > limit[l]) { l++; code = (code << 1) | r.bit(); }
      if (l > 20) throw new Error('Invalid BZIP2 Huffman code');
      return perm[code - base[l]];
    };
    for (;;) {
      const sym = nextSymbol();
      if (sym === RUNA || sym === RUNB) {
        if (runPos === 0) { runPos = 1; runLength = 0; }
        runLength += (sym === RUNA ? 1 : 2) * runPos;
        runPos <<= 1;
        continue;
      }
      if (runPos) {
        runPos = 0;
        const b = seqToUnseq[mtf[0]];
        if (count + runLength > tt.length) throw new Error('BZIP2 block overflow');
        unzftab[b] += runLength;
        while (runLength--) tt[count++] = b;
      }
      if (sym === eob) break;
      if (count >= tt.length) throw new Error('BZIP2 block overflow');
      const idx = sym - 1;
      const v = mtf[idx];
      mtf.splice(idx, 1);
      mtf.unshift(v);
      const b = seqToUnseq[v];
      unzftab[b]++;
      tt[count++] = b;
    }
    if (origPtr >= count) throw new Error('Invalid BZIP2 origin pointer');

    // Inverse BWT.
    const cftab = new Int32Array(257);
    for (let i = 0; i < 256; i++) cftab[i + 1] = cftab[i] + unzftab[i];
    for (let i = 0; i < count; i++) {
      const b = tt[i] & 0xff;
      tt[cftab[b]++] |= i << 8;
    }

    // Undo the initial RLE1 while emitting.
    let pos = tt[origPtr] >>> 8;
    let last = -1, run = 0;
    for (let i = 0; i < count; i++) {
      const entry = tt[pos];
      const b = entry & 0xff;
      pos = entry >>> 8;
      if (run === 4) {
        if (outPos + b > out.length) throw new Error('BZIP2 output exceeds expected length');
        out.fill(last, outPos, outPos + b);
        outPos += b;
        run = 0;
        last = -1;
        continue;
      }
      if (b === last) run++; else { run = 1; last = b; }
      if (outPos >= out.length) throw new Error('BZIP2 output exceeds expected length');
      out[outPos++] = b;
    }
  }
  if (outPos !== expectedLength) throw new Error(`BZIP2 length mismatch: ${outPos} != ${expectedLength}`);
  return out;
}

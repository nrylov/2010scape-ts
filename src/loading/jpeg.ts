/**
 * Minimal baseline/extended-sequential Huffman JPEG decoder returning the raw (un-colour-converted) component planes.
 *
 * Why it exists: the loading-screen images in cache archive 32 are 4-component JPEGs (YCbCr plus a fourth plane, no Adobe
 * marker; sampling 2x2 on planes 1 and 4). Browsers treat 4-component JPEGs as CMYK and show wrong colours, whereas the
 * original client shows them as YCbCr + alpha (verified against the original client's screenshot: mean error < 1.5 / 255).
 */
export interface RawJpeg {
  width: number; height: number; components: number;
  /** Interleaved component samples (level shifted, clamped to 0..255), `components` bytes per pixel, chroma upsampled. */
  data: Uint8Array;
}

const ZIGZAG = Uint8Array.from([0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63]);
const COS = (() => { const t = new Float64Array(64); for (let x = 0; x < 8; x++) for (let u = 0; u < 8; u++) t[x * 8 + u] = (u === 0 ? Math.SQRT1_2 : 1) * Math.cos((2 * x + 1) * u * Math.PI / 16) / 2; return t; })();

interface Huffman { lookup: Map<number, number> /* (length << 16 | code) -> symbol */; maxLength: number }
interface Component { id: number; h: number; v: number; tq: number; blocksW: number; blocksH: number; coeffs: Int16Array; pred: number; dc: Huffman | null; ac: Huffman | null; width: number; height: number }

function buildHuffman(counts: Uint8Array, symbols: Uint8Array): Huffman {
  const lookup = new Map<number, number>(); let code = 0, k = 0, maxLength = 0;
  for (let len = 1; len <= 16; len++) {
    for (let i = 0; i < counts[len - 1]; i++) lookup.set((len << 16) | code++, symbols[k++]);
    if (counts[len - 1]) maxLength = len;
    code <<= 1;
  }
  return { lookup, maxLength };
}

export function decodeJpeg(bytes: Uint8Array): RawJpeg {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('Not a JPEG');
  const quant: Uint16Array[] = [], dcTables: Huffman[] = [], acTables: Huffman[] = [];
  let width = 0, height = 0, comps: Component[] = [], restart = 0, hmax = 1, vmax = 1;
  let pos = 2;
  const u16 = (p: number) => (bytes[p] << 8) | bytes[p + 1];
  while (pos < bytes.length) {
    if (bytes[pos] !== 0xff) { pos++; continue; }
    const marker = bytes[pos + 1];
    if (marker === 0xff) { pos++; continue; }
    pos += 2;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9) break;
    const length = u16(pos), end = pos + length; let p = pos + 2;
    switch (marker) {
      case 0xdb:
        while (p < end) {
          const pq = bytes[p] >> 4, tq = bytes[p] & 15; p++;
          const table = new Uint16Array(64);
          for (let i = 0; i < 64; i++) { table[ZIGZAG[i]] = pq ? u16(p) : bytes[p]; p += pq ? 2 : 1; }
          quant[tq] = table;
        }
        break;
      case 0xc0: case 0xc1: {
        if (bytes[p] !== 8) throw new Error('Unsupported JPEG precision');
        height = u16(p + 1); width = u16(p + 3);
        const n = bytes[p + 5]; p += 6; comps = [];
        for (let i = 0; i < n; i++, p += 3) comps.push({ id: bytes[p], h: bytes[p + 1] >> 4, v: bytes[p + 1] & 15, tq: bytes[p + 2], blocksW: 0, blocksH: 0, coeffs: new Int16Array(0), pred: 0, dc: null, ac: null, width: 0, height: 0 });
        hmax = Math.max(...comps.map(c => c.h)); vmax = Math.max(...comps.map(c => c.v));
        const mcusX = Math.ceil(width / (8 * hmax)), mcusY = Math.ceil(height / (8 * vmax));
        for (const c of comps) {
          c.blocksW = mcusX * c.h; c.blocksH = mcusY * c.v; c.coeffs = new Int16Array(c.blocksW * c.blocksH * 64);
          c.width = Math.ceil(width * c.h / hmax); c.height = Math.ceil(height * c.v / vmax);
        }
        break;
      }
      case 0xc2: case 0xc3: case 0xc5: case 0xc6: case 0xc7: case 0xc9: case 0xca: case 0xcb: case 0xcd: case 0xce: case 0xcf:
        throw new Error('Unsupported JPEG coding process');
      case 0xc4:
        while (p < end) {
          const tc = bytes[p] >> 4, th = bytes[p] & 15; p++;
          const counts = bytes.subarray(p, p + 16); p += 16;
          let total = 0; for (const c of counts) total += c;
          const table = buildHuffman(counts, bytes.subarray(p, p + total)); p += total;
          (tc === 0 ? dcTables : acTables)[th] = table;
        }
        break;
      case 0xdd: restart = u16(p); break;
      case 0xda: {
        const n = bytes[p++], scan: Component[] = [];
        for (let i = 0; i < n; i++, p += 2) {
          const c = comps.find(x => x.id === bytes[p]); if (!c) throw new Error('JPEG scan references an unknown component');
          c.dc = dcTables[bytes[p + 1] >> 4] ?? null; c.ac = acTables[bytes[p + 1] & 15] ?? null; scan.push(c);
        }
        pos = decodeScan(bytes, end, scan, comps, width, height, hmax, vmax, restart);
        continue;
      }
      default: break;
    }
    pos = end;
  }
  if (!width || !height || !comps.length) throw new Error('JPEG has no image');
  // inverse DCT + upsample to full resolution
  const out = new Uint8Array(width * height * comps.length);
  comps.forEach((c, ci) => {
    const q = quant[c.tq]; if (!q) throw new Error('JPEG is missing a quantisation table');
    const stride = c.blocksW * 8, plane = new Uint8Array(stride * c.blocksH * 8);
    const tmp = new Float64Array(64), block = new Float64Array(64);
    for (let by = 0; by < c.blocksH; by++) for (let bx = 0; bx < c.blocksW; bx++) {
      const o = (by * c.blocksW + bx) * 64;
      for (let i = 0; i < 64; i++) block[i] = c.coeffs[o + i] * q[i];
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { let s = 0; for (let u = 0; u < 8; u++) s += COS[x * 8 + u] * block[y * 8 + u]; tmp[y * 8 + x] = s; }
      for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) {
        let s = 0; for (let v = 0; v < 8; v++) s += COS[y * 8 + v] * tmp[v * 8 + x];
        const value = Math.round(s + 128);
        plane[(by * 8 + y) * stride + bx * 8 + x] = value < 0 ? 0 : value > 255 ? 255 : value;
      }
    }
    upsample(plane, stride, c, hmax, vmax, out, ci, comps.length, width, height);
  });
  return { width, height, components: comps.length, data: out };
}

function decodeScan(bytes: Uint8Array, start: number, scan: Component[], all: Component[], width: number, height: number, hmax: number, vmax: number, restart: number): number {
  let pos = start, bitBuf = 0, bitCnt = 0, hitMarker = false;
  const readBit = (): number => {
    if (bitCnt === 0) {
      if (hitMarker || pos >= bytes.length) { bitBuf = 0; }
      else {
        let b = bytes[pos++];
        if (b === 0xff) { const n = bytes[pos]; if (n === 0) pos++; else { hitMarker = true; pos--; b = 0; } }
        bitBuf = b;
      }
      bitCnt = 8;
    }
    bitCnt--; return (bitBuf >> bitCnt) & 1;
  };
  const receive = (n: number) => { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | readBit(); return v; };
  const extend = (v: number, n: number) => (n === 0 ? 0 : v < (1 << (n - 1)) ? v - (1 << n) + 1 : v);
  const decodeSymbol = (t: Huffman | null): number => {
    if (!t) throw new Error('JPEG scan is missing a Huffman table');
    let code = 0;
    for (let len = 1; len <= t.maxLength; len++) { code = (code << 1) | readBit(); const s = t.lookup.get((len << 16) | code); if (s !== undefined) return s; }
    throw new Error('Bad JPEG Huffman code');
  };
  const decodeBlock = (c: Component, offset: number) => {
    const t = decodeSymbol(c.dc); c.pred += extend(receive(t), t);
    c.coeffs[offset] = c.pred;
    for (let k = 1; k < 64;) {
      const rs = decodeSymbol(c.ac), s = rs & 15, r = rs >> 4;
      if (s === 0) { if (r < 15) break; k += 16; continue; }
      k += r; if (k > 63) break;
      c.coeffs[offset + ZIGZAG[k]] = extend(receive(s), s); k++;
    }
  };
  const interleaved = scan.length > 1;
  const mcusX = interleaved ? Math.ceil(width / (8 * hmax)) : Math.ceil(Math.ceil(width * scan[0].h / hmax) / 8);
  const mcusY = interleaved ? Math.ceil(height / (8 * vmax)) : Math.ceil(Math.ceil(height * scan[0].v / vmax) / 8);
  const total = mcusX * mcusY;
  let sinceRestart = 0;
  for (const c of all) c.pred = 0;
  for (let mcu = 0; mcu < total; mcu++) {
    if (restart && sinceRestart === restart) {
      bitCnt = 0; hitMarker = false;
      while (pos + 1 < bytes.length && !(bytes[pos] === 0xff && bytes[pos + 1] >= 0xd0 && bytes[pos + 1] <= 0xd7)) pos++;
      pos += 2; for (const c of all) c.pred = 0; sinceRestart = 0;
    }
    const mx = mcu % mcusX, my = (mcu / mcusX) | 0;
    if (interleaved) {
      for (const c of scan) for (let v = 0; v < c.v; v++) for (let h = 0; h < c.h; h++)
        decodeBlock(c, ((my * c.v + v) * c.blocksW + mx * c.h + h) * 64);
    } else decodeBlock(scan[0], (my * scan[0].blocksW + mx) * 64);
    sinceRestart++;
  }
  // skip to the next marker
  bitCnt = 0;
  while (pos + 1 < bytes.length && !(bytes[pos] === 0xff && bytes[pos + 1] !== 0 && !(bytes[pos + 1] >= 0xd0 && bytes[pos + 1] <= 0xd7))) pos++;
  return pos;
}

/** libjpeg's "fancy" (triangle) upsampling for h2v1/h2v2 chroma, replication otherwise; writes plane `ci` of `n` into `out`. */
function upsample(plane: Uint8Array, stride: number, c: Component, hmax: number, vmax: number, out: Uint8Array, ci: number, n: number, width: number, height: number): void {
  const fx = hmax / c.h, fy = vmax / c.v;
  if (fx === 1 && fy === 1) {
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[(y * width + x) * n + ci] = plane[y * stride + x];
    return;
  }
  if (fx === 2 && (fy === 1 || fy === 2)) {
    const cw = c.width, ch = c.height, row = new Int32Array(cw);
    for (let y = 0; y < height; y++) {
      if (fy === 2) {
        const sy = y >> 1, near = Math.min(sy, ch - 1), far = Math.min(Math.max((y & 1) ? sy + 1 : sy - 1, 0), ch - 1);
        for (let x = 0; x < cw; x++) row[x] = 3 * plane[near * stride + x] + plane[far * stride + x];
      } else {
        const sy = Math.min(y, ch - 1);
        for (let x = 0; x < cw; x++) row[x] = 4 * plane[sy * stride + x];
      }
      for (let x = 0; x < width; x++) {
        const sx = x >> 1; let v: number;
        if (cw === 1) v = (row[0] * 4 + (x & 1 ? 7 : 8)) >> 4;
        else if (!(x & 1)) v = sx === 0 ? (row[0] * 4 + 8) >> 4 : (row[sx] * 3 + row[sx - 1] + 8) >> 4;
        else v = sx >= cw - 1 ? (row[cw - 1] * 4 + 7) >> 4 : (row[sx] * 3 + row[sx + 1] + 7) >> 4;
        out[(y * width + x) * n + ci] = v;
      }
    }
    return;
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[(y * width + x) * n + ci] = plane[Math.min(Math.floor(y / fy), c.height - 1) * stride + Math.min(Math.floor(x / fx), c.width - 1)];
}

/**
 * RGBA bytes of a loading-screen JPEG. 3 components = JFIF YCbCr, 1 = grey, 4 = YCbCr plus an alpha plane (the cache's
 * images; the logo uses it for transparency).
 */
export function jpegToRgba(raw: RawJpeg): Uint8ClampedArray {
  const { width, height, components: n, data } = raw, out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, o = 0; i < width * height; i++, o += 4) {
    const s = i * n;
    if (n === 1) { out[o] = out[o + 1] = out[o + 2] = data[s]; out[o + 3] = 255; continue; }
    const y = data[s], cb = data[s + 1] - 128, cr = data[s + 2] - 128;
    let r = y + 1.402 * cr, g = y - 0.344136 * cb - 0.714136 * cr, b = y + 1.772 * cb;
    r = Math.min(255, Math.max(0, r)); g = Math.min(255, Math.max(0, g)); b = Math.min(255, Math.max(0, b));
    out[o] = Math.round(r); out[o + 1] = Math.round(g); out[o + 2] = Math.round(b); out[o + 3] = n === 4 ? data[s + 3] : 255;
  }
  return out;
}

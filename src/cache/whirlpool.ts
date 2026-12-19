/**
 * Adapted from project-authored 2010scape/src/shared/whirlpool.ts (AGPL-3.0-only).
 *
 * Whirlpool (final, 2003) hash, used by JS5 to validate reference tables and
 * the signed master checksum table. 64-bit lanes are held as hi/lo uint32 pairs.
 */

const SBOX_STRING =
  'ᠣ웨螸ŏ㚦틵祯酒悼鮎ꌌ笵ᷠퟂ⹋﹗ᕷ㟥鿰䫚壉⤊놠殅뵝ჴ쬾է䆋Ᵹ闘ﯮ籦\udd17䞞쨭뼇굚茳挂ꩱ젙䧙守騦㊰햀뻍㑈ｺ遟⁨᪮둔錢擱猒䀈쏬\udba1贽需켫皂혛떯橐䗳ワ㽕ꋪ斺⿀\ude1c﵍鉵ڊ닦ฟ拔ꢖ暈╙葲㥌幸㢌톥댡鰞䏇ﰄ写洍﫟縤㮫츑轎럫㲁铷뤓ⳓ쐃噄義⪻셓\udc0b鵬ㅴ겉ᓡᘺ椉炶탭챂颤⡜';

const ROUNDS = 10;
const CH = Array.from({ length: 8 }, () => new Uint32Array(256));
const CL = Array.from({ length: 8 }, () => new Uint32Array(256));
const RCH = new Uint32Array(ROUNDS + 1);
const RCL = new Uint32Array(ROUNDS + 1);

(function init() {
  const sbox = new Uint8Array(256);
  for (let i = 0; i < 128; i++) {
    const c = SBOX_STRING.charCodeAt(i);
    sbox[i * 2] = c >>> 8;
    sbox[i * 2 + 1] = c & 0xff;
  }
  const mul2 = (v: number) => { v <<= 1; return v >= 0x100 ? v ^ 0x11d : v; };
  for (let x = 0; x < 256; x++) {
    const s1 = sbox[x], s2 = mul2(s1), s4 = mul2(s2), s5 = s4 ^ s1, s8 = mul2(s4), s9 = s8 ^ s1;
    const bytes = [s1, s1, s4, s1, s8, s5, s2, s9];
    for (let t = 0; t < 8; t++) {
      // C[t] is C[0] rotated right by 8t bits.
      const r = bytes.map((_, i) => bytes[(i - t + 8) & 7]);
      CH[t][x] = ((r[0] << 24) | (r[1] << 16) | (r[2] << 8) | r[3]) >>> 0;
      CL[t][x] = ((r[4] << 24) | (r[5] << 16) | (r[6] << 8) | r[7]) >>> 0;
    }
  }
  for (let r = 1; r <= ROUNDS; r++) {
    const i = 8 * (r - 1);
    RCH[r] = ((CH[0][i] & 0xff000000) ^ (CH[1][i + 1] & 0x00ff0000) ^ (CH[2][i + 2] & 0x0000ff00) ^ (CH[3][i + 3] & 0xff)) >>> 0;
    RCL[r] = ((CL[4][i + 4] & 0xff000000) ^ (CL[5][i + 5] & 0x00ff0000) ^ (CL[6][i + 6] & 0x0000ff00) ^ (CL[7][i + 7] & 0xff)) >>> 0;
  }
})();

/** Byte t (0 = most significant) of a 64-bit lane. */
function byteOf(hi: number, lo: number, t: number) {
  return t < 4 ? (hi >>> (24 - 8 * t)) & 0xff : (lo >>> (56 - 8 * t)) & 0xff;
}

function round(inH: Uint32Array, inL: Uint32Array, outH: Uint32Array, outL: Uint32Array) {
  for (let i = 0; i < 8; i++) {
    let h = 0, l = 0;
    for (let t = 0; t < 8; t++) {
      const j = (i - t) & 7;
      const b = byteOf(inH[j], inL[j], t);
      h ^= CH[t][b];
      l ^= CL[t][b];
    }
    outH[i] = h >>> 0;
    outL[i] = l >>> 0;
  }
}

export function whirlpool(data: Uint8Array): Uint8Array {
  // Pad: 0x80, zeros to 32 mod 64, then the 256-bit big-endian bit length.
  const bitLength = BigInt(data.length) * 8n;
  const padded = new Uint8Array(Math.ceil((data.length + 33) / 64) * 64);
  padded.set(data);
  padded[data.length] = 0x80;
  for (let i = 0; i < 32; i++) padded[padded.length - 1 - i] = Number((bitLength >> BigInt(8 * i)) & 0xffn);

  const hashH = new Uint32Array(8), hashL = new Uint32Array(8);
  const kH = new Uint32Array(8), kL = new Uint32Array(8);
  const sH = new Uint32Array(8), sL = new Uint32Array(8);
  const tH = new Uint32Array(8), tL = new Uint32Array(8);
  const bH = new Uint32Array(8), bL = new Uint32Array(8);
  const view = new DataView(padded.buffer);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 8; i++) {
      bH[i] = view.getUint32(off + i * 8);
      bL[i] = view.getUint32(off + i * 8 + 4);
      kH[i] = hashH[i]; kL[i] = hashL[i];
      sH[i] = (bH[i] ^ kH[i]) >>> 0; sL[i] = (bL[i] ^ kL[i]) >>> 0;
    }
    for (let r = 1; r <= ROUNDS; r++) {
      round(kH, kL, tH, tL);
      tH[0] ^= RCH[r]; tL[0] ^= RCL[r];
      kH.set(tH); kL.set(tL);
      round(sH, sL, tH, tL);
      for (let i = 0; i < 8; i++) { sH[i] = (tH[i] ^ kH[i]) >>> 0; sL[i] = (tL[i] ^ kL[i]) >>> 0; }
    }
    for (let i = 0; i < 8; i++) {
      hashH[i] = (hashH[i] ^ sH[i] ^ bH[i]) >>> 0;
      hashL[i] = (hashL[i] ^ sL[i] ^ bL[i]) >>> 0;
    }
  }
  const out = new Uint8Array(64);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) { ov.setUint32(i * 8, hashH[i]); ov.setUint32(i * 8 + 4, hashL[i]); }
  return out;
}

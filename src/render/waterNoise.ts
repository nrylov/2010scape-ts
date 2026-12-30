/**
 * Exact port of the revision-623 client's procedural water noise volumes.
 *
 * Java classes (CFR-obfuscated names): bf (3D tiling gradient noise core, fractal octaves),
 * fv (fractal-sum sink) + bs (writes luminance/alpha bytes) -> hi.A (lq.java ~311), and
 * wm (alternative sink) + vd -> hc.h. Integer maths mirrors Java int32 semantics; shift
 * counts are masked with `& 31` exactly as the JVM does (all obfuscated counts reduce to
 * 12, except bs's output shift (5), wm's (12/4/1)).
 */
import { slice } from '../scene/sched.ts';
import { JavaRandom } from './texgen/JavaRandom';

const W = 128;   // x samples (n2 in bf.a)
const H = 128;   // y samples (n5)
const D = 16;    // z slices (n3)

/** ol.D: smoothstep-like fade curve table, hr.a(-121, i), i in 0..4095. */
const FADE: Int32Array = (() => {
  const t = new Int32Array(4096);
  for (let n3 = 0; n3 < 4096; n3++) {
    const n5 = Math.imul(n3, Math.imul(n3, n3) >> 12) >> 12;
    const n6 = Math.imul(6, n3) - 61440;
    const n7 = 40960 + (Math.imul(n6, n3) >> 12);
    t[n3] = Math.imul(n7, n5) >> 12;
  }
  return t;
})();

/** cs.a: gradient dot-product (16-way hash). */
function grad(n2: number, n3: number, n4: number, n5: number): number {
  const n7 = n2 & 15;
  const n6 = n7 < 8 ? n5 : n3;
  const n9 = n7 < 4 ? n3 : (n7 === 12 || n7 === 14 ? n5 : n4);
  return ((n7 & 1) !== 0 ? -n6 : n6) + ((n7 & 2) === 0 ? n9 : -n9);
}

/** po.a(Random, n): bounded random exactly as the client (not java.util.Random.nextInt(bound)). */
export function boundedRandom(rnd: JavaRandom, n3: number): number {
  if ((n3 & -n3) === n3) {
    // (int)((long)n3 * (nextInt() & 0xFFFFFFFFL) >> 32)
    const u = rnd.nextInt() >>> 0;
    return Math.floor((n3 * u) / 4294967296) | 0;
  }
  const lim = (-2147483648 - (4294967296 % n3)) | 0;
  let n4: number;
  do { n4 = rnd.nextInt(); } while (lim <= n4);
  // rba.a(112, n4, n3)
  const n5 = (n3 - 1) & (n4 >> 31);
  return (n5 + (((n4 >>> 31) + n4) | 0) % n3) | 0;
}

/** bf constructor tables: permutation (512 shorts, f) and octave periods (b). */
function permutation(seed: number): Int16Array {
  const f = new Int16Array(512);
  const rnd = new JavaRandom(seed);
  for (let i = 0; i < 255; i++) f[i] = i; // f[255] stays 0, as in the client
  for (let i = 0; i < 255; i++) {
    const n5 = 255 - i;
    const n6 = boundedRandom(rnd, n5);
    const s2 = f[n6];
    f[n6] = f[n5];
    f[n5 + 256] = s2;
    f[n5] = s2;
  }
  return f;
}

interface Core {
  seed: number; octaves: number; g: number; n: number; k: number;
}

/**
 * bf.a(128, 16, 0, 128): iterate z (16 slices) -> y (128) -> x (128) -> octaves.
 * `a` receives (octave, noise) (fv.a / wm.a), `c` ends a sample (fv.c / wm.c).
 */
function* run(core: Core, a: (oct: number, noise: number) => void, c: () => void): Generator<void, void> {
  const { octaves: j, g, n, k } = core;
  const f = permutation(core.seed);
  const b = new Int16Array(j);
  for (let i = 0; i < j; i++) b[i] = Math.pow(2, i);
  const xs = new Int32Array(W), ys = new Int32Array(H), zs = new Int32Array(D);
  for (let i = 0; i < W; i++) xs[i] = Math.trunc((i << 12) / W);
  for (let i = 0; i < H; i++) ys[i] = Math.trunc((i << 12) / H);
  for (let i = 0; i < D; i++) zs[i] = Math.trunc((i << 12) / D);
  for (let n9 = 0; n9 < D; n9++) {
    for (let n10 = 0; n10 < H; n10++) {
      for (let n11 = 0; n11 < W; n11++) {
        for (let n12 = 0; n12 < j; n12++) {
          const n24 = b[n12] << 12;
          let n21 = Math.imul(ys[n10], n24) >> 12;
          const n22 = Math.imul(n24, k) >> 12;
          const n23 = Math.imul(g, n24) >> 12;
          const n25 = Math.imul(n24, n) >> 12;
          let n20 = Math.imul(zs[n9], n24) >> 12;
          let n19 = Math.imul(n24, xs[n11]) >> 12;
          n20 = Math.imul(n20, k);
          n19 = Math.imul(n19, g);
          let n18 = n19 >> 12;
          let n17 = n18 + 1;
          n21 = Math.imul(n21, n);
          let n16 = n21 >> 12;
          n18 &= 0xff;
          let n15 = n16 + 1;
          n16 &= 0xff;
          let n14 = n20 >> 12;
          let n13 = 1 + n14;
          n15 = n25 <= n15 ? 0 : n15 & 0xff;
          n20 &= 0xfff;
          n14 &= 0xff;
          n17 = n17 < n23 ? n17 & 0xff : 0;
          n19 &= 0xfff;
          n13 = n22 <= n13 ? 0 : n13 & 0xff;
          const n26 = FADE[n20];
          const s2 = f[n13];
          n21 &= 0xfff;
          const n27 = FADE[n21];
          const n28 = n20 - 4096;
          const n29 = FADE[n19];
          const n30 = n19 - 4096;
          const s3 = f[n14];
          const n31 = n21 - 4096;
          const s4 = f[n16 + s2];
          const s5 = f[n15 + s3];
          const s6 = f[s2 + n15];
          const s7 = f[s3 + n16];
          let n32 = grad(f[n18 + s7], n21, n20, n19);
          let n33 = grad(f[s7 + n17], n21, n20, n30);
          let n34 = n32 + (Math.imul(n29, n33 - n32) >> 12);
          n32 = grad(f[s5 + n18], n31, n20, n19);
          n33 = grad(f[s5 + n17], n31, n20, n30);
          let n35 = n32 + (Math.imul(n29, n33 - n32) >> 12);
          n32 = grad(f[n18 + s4], n21, n28, n19);
          const n36 = (Math.imul(n35 - n34, n27) >> 12) + n34;
          n33 = grad(f[n17 + s4], n21, n28, n30);
          n34 = (Math.imul(n29, n33 - n32) >> 12) + n32;
          n32 = grad(f[n18 + s6], n31, n28, n19);
          n33 = grad(f[s6 + n17], n31, n28, n30);
          n35 = n32 + (Math.imul(n33 - n32, n29) >> 12);
          const n37 = n34 + (Math.imul(n35 - n34, n27) >> 12);
          a(n12, n36 + (Math.imul(n26, n37 - n36) >> 12));
        }
        c();
      }
    }
    yield; // one z slice done: a caller may hand the main thread back
  }
}

/**
 * bs (hi.A): `new bs().b(128,128,16,0)`. Output length 128*128*16*2, byte index
 * = 2 * ((z * 128 + y) * 128 + x) + {0,1}; z = slice 0..15 (outermost), y = row 0..127, x = column
 * 0..127 (innermost). Sample (x,y,z) = noise at (x/128, y/128, z/16) of the unit cube scaled by
 * octave periods (x*8, y*8, z*2), wrapping. Both bytes of each pair (luminance, alpha) are written
 * by bs.a and are equal: (v*3)>>5 where v in 0..255 is the clamped fractal sum.
 */
export function waterLumVolume(): Uint8Array {
  const g = lumVolume();
  for (;;) { const r = g.next(); if (r.done) return r.value; }
}

let sliced: Promise<Uint8Array> | undefined;
/** The same bytes, computed one z slice per time slice (~100 ms of noise in one piece was a dropped-frame hitch at world entry) and once per page. */
export function waterLumVolumeSliced(): Promise<Uint8Array> {
  return sliced ??= (async () => {
    const g = lumVolume();
    for (;;) { await slice(); const r = g.next(); if (r.done) return r.value; }
  })();
}

function* lumVolume(): Generator<void, Uint8Array> {
  const out = new Uint8Array(W * H * D * 2);
  // fv(8, 5, 8, 8, 2, 0.1f, 0.55f, 3.0f)
  const s = Math.trunc(Math.fround(4096 * Math.fround(0.55)));
  const t = Math.trunc(Math.fround(4096 * 3.0));
  const D0 = Math.trunc(4096.0 * Math.pow(0.5, -Math.fround(0.1)));
  let p = 0, B = 0, w = D0, x = 0, v = 0;
  yield* run({ seed: 8, octaves: 5, g: 8, n: 8, k: 2 }, (oct, n4) => {
    const ab = n4 < 0 ? -n4 : n4;
    if (oct === 0) {
      p = s - ab;
      B = 4096;
      p = Math.imul(p, p) >> 12;
      x = p;
    } else {
      B = Math.imul(p, t) >> 12;
      p = s - ab;
      if (B < 0) B = 0; else if (B > 4096) B = 4096;
      p = Math.imul(p, p) >> 12;
      p = Math.imul(p, B) >> 12;
      x = (x + (Math.imul(w, p) >> 12)) | 0;
      w = Math.imul(w, D0) >> 12;
    }
  }, () => {
    w = D0;
    x >>= 4;
    if (x < 0) x = 0; else if (x > 255) x = 255;
    const n5 = x & 0xff; // (byte)x & 0xFF
    const idx = v++ * 2;
    out[idx] = (n5 * 3) >> 5;
    out[idx + 1] = (n5 * 3) >> 5;
    x = 0;
  });
  return out;
}

/**
 * vd (hc.h): `new vd().a(128,128,-118,16)`; same layout/size as waterLumVolume. wm sink with
 * octave weights (short)(4096*0.45f^i); both bytes of each pair equal ((|sum|>>4 clamped) >> 1 & 0x7f) + 127.
 */
export function waterLumVolume2(): Uint8Array {
  const out = new Uint8Array(W * H * D * 2);
  const f2 = Math.fround(0.45);
  const r = new Int32Array(5);
  for (let i = 0; i < 5; i++) r[i] = (Math.trunc(4096.0 * Math.pow(f2, i)) << 16) >> 16;
  let s = 0, p = 0;
  for (const _ of run({ seed: 12, octaves: 5, g: 16, n: 2, k: 2 }, (oct, n4) => {
    s = (s + (Math.imul(r[oct], n4) >> 12)) | 0;
  }, () => {
    s = Math.abs(s);
    if (s >= 4096) s = 4095;
    let by = (s >> 4) << 24 >> 24;
    by = ((0x7f & (by >> 1)) + 127) << 24 >> 24;
    out[p * 2] = by & 0xff;
    out[p * 2 + 1] = by & 0xff;
    p++;
    s = 0;
  })) { /* all slices at once */ }
  return out;
}

/**
 * Map point lights of the GL toolkit (client `jq`): records after the terrain of an `m<x>_<y>` file (js.a opcode 1), registered on up to four
 * light slots per tile (qc.a) and animated by a waveform (jq.a). Lengths here are scene units (128 per tile): the record's u16 values are
 * shifted left by 2 into the client's 512-per-tile units, so they already are scene units.
 */
import { JavaRandom } from '../render/texgen/JavaRandom.ts';
import { boundedRandom } from '../render/waterNoise.ts';
import { hslPalette } from './color.ts';
import type { SceneReader } from './binary.ts';

export interface LightWave { wave: number; speed: number; amplitude: number; offset: number; }
export interface MapLight {
  /** position inside its square (scene units, east / north), and height above the ground of its tile */
  x: number; z: number; lift: number;
  /** map plane, and the range of planes whose tiles it lights */
  plane: number; from: number; to: number;
  /** half width of the lit span table, in tiles */
  reach: number;
  /** per row (south to north): first column << 8 | column count */
  spans: Uint16Array;
  hsl: number;
  /** waveform of the type byte, or of light config `config` (type 31) */
  wave: LightWave; config?: number;
  /** phase offset in 2048ths of a period */
  phase: number;
}

/** radius of attenuation (jq: n8 << 9 + 256 client units) */
export const lightRadius = (l: MapLight) => l.reach * 128 + 64;

/** jq.b: the built-in waveforms of types 0..30. */
export function lightWave(type: number): LightWave {
  const w = (wave: number, speed: number, amplitude: number, offset: number) => ({ wave, speed, amplitude, offset });
  switch (type) {
    case 2: return w(1, 2048, 2048, 0);
    case 3: return w(1, 4096, 2048, 0);
    case 4: return w(4, 2048, 2048, 0);
    case 5: return w(4, 8192, 2048, 0);
    case 12: return w(2, 2048, 2048, 0);
    case 13: return w(2, 8192, 2048, 0);
    case 10: return w(3, 2048, 512, 1536);
    case 11: return w(3, 4096, 512, 1536);
    case 6: return w(3, 2048, 768, 1280);
    case 7: return w(3, 4096, 768, 1280);
    case 8: return w(3, 2048, 1024, 1024);
    case 9: return w(3, 4096, 1024, 1024);
    case 14: return w(1, 2048, 768, 1280);
    case 15: return w(1, 4096, 512, 1536);
    case 16: return w(1, 8192, 256, 1792);
    default: return w(0, 2048, 2048, 0);
  }
}

/** gf: light config (archive 2 group 31), used by type 31. */
export function decodeLightConfig(data: Uint8Array): LightWave {
  const out = { wave: 0, speed: 2048, amplitude: 2048, offset: 0 };
  let i = 0;
  const u8 = () => data[i++], u16 = () => (u8() << 8) | u8();
  while (i < data.length) {
    const op = u8();
    if (op === 0) break;
    if (op === 1) out.wave = u8();
    else if (op === 2) out.speed = u16();
    else if (op === 3) out.amplitude = u16();
    else if (op === 4) { const v = u16() * 65536 + u16(); out.offset = v | 0; }
  }
  return out;
}

/** One light record of opcode 1 (jq.<init>). */
export function readLight(r: SceneReader): MapLight {
  const flags = r.u8(), x = r.u16(), z = r.u16(), lift = r.u16(), reach = r.u8(), size = reach * 2 + 1;
  const spans = new Uint16Array(size);
  for (let i = 0; i < size; i++) {
    const v = r.u16(), start = Math.min(v >>> 8, size - 1), len = Math.min(v & 255, size - start);
    spans[i] = (start << 8) | len;
  }
  const hsl = r.u16(), t = r.u8(), type = t & 31;
  const plane = flags & 7;
  const light: MapLight = { x, z, lift, plane, from: flags & 0x10 ? 0 : plane, to: flags & 8 ? 3 : Math.min(3, plane), reach, spans, hsl, wave: lightWave(type), phase: (t & 0xe0) << 3 };
  if (type === 31) light.config = r.u16();
  return light;
}

/** Waveform 3's table (io.a(8, 8, 35, 2048, 0.4, 4, 5, true) -> bq): one row of 4-octave gradient noise. */
let noise: Int32Array | undefined;
export function lightNoise(): Int32Array {
  if (noise) return noise;
  // paa.a(35): the permutation of java.util.Random(35)
  const perm = new Uint8Array(512), rnd = new JavaRandom(35);
  for (let i = 0; i < 255; i++) perm[i] = i;
  for (let i = 0; i < 255; i++) {
    const last = 255 - i, j = boundedRandom(rnd, last), v = perm[j];
    perm[j] = perm[last]; perm[511 - i] = perm[last] = v;
  }
  // ol.D (hr.a): the smoothstep table
  const fade = (t: number) => (((40960 + (((6 * t - 61440) * t) >> 12)) * ((t * ((t * t) >> 12)) >> 12)) >> 12);
  const octaves = [0, 1, 2, 3].map(i => Math.trunc(4096 * Math.pow(Math.trunc(4096 * Math.fround(0.4)) / 4096, i)));
  const out = new Int32Array(2048);
  for (let o = 0; o < 4; o++) {
    const scale = 1 << o, freq = scale << 12, period = (8 * freq) >> 12;
    for (let i = 0; i < 2048; i++) {
      const p = ((8 * ((i << 12) / 2048)) * freq) >> 12;
      const cell = p >> 12 & 255, next = (p >> 12) + 1 >= period ? 0 : ((p >> 12) + 1) & 255, f = p & 4095;
      // the second coordinate is row 0 (frac and fade 0), so only the two lower gradients of the cell count
      const grad = (h: number, x: number) => { const g = perm[h] & 3; return g <= 1 ? (g !== 0 ? -x : x) : g === 2 ? x : -x; };
      const y0 = perm[0]; // perm[row 0]
      const a = grad(cell + y0, f), b = grad(next + y0, f - 4096);
      const v = ((fade(f) * (b - a)) >> 12) + a;
      out[i] += (octaves[o] * v) >> 12;
    }
  }
  for (let i = 0; i < 2048; i++) out[i] = (out[i] >> 1) + 2048;
  return noise = out;
}

/** jq.a: intensity (1 = full) at client cycle `cycle` (20 ms); with flickering off every light holds the waveform's full value. */
export function lightIntensity(w: LightWave, phase: number, cycle: number, flicker: boolean): number {
  let v = 2048;
  if (flicker) {
    const p = (Math.trunc((w.speed * cycle) / 50) + phase) & 2047;
    switch (w.wave) {
      case 1: v = (Math.trunc(Math.sin((p * 8 * Math.PI) / 8192) * 16384) >> 4) + 1024; break;
      case 2: v = p; break;
      case 3: v = lightNoise()[p] >> 1; break;
      case 4: v = (p >> 10) << 11; break;
      case 5: v = (p < 1024 ? p : 2048 - p) << 1; break;
    }
  }
  return (w.offset + ((v * w.amplitude) >> 11)) / 2048;
}

/** the light's colour 0xRRGGBB (aj.n, the 0.7-gamma palette) */
export const lightColour = (l: MapLight) => hslPalette(0.7)[l.hsl & 0xffff];

/** Calls `fn(tileX, tileY)` (absolute) for every tile the light's span table covers; `ox`, `oy` = the light's square origin in tiles. */
export function lightTiles(l: MapLight, ox: number, oy: number, fn: (x: number, y: number) => void) {
  const radius = lightRadius(l), x0 = ox + ((l.x - radius + 64) >> 7), z0 = oy + ((l.z - radius + 64) >> 7);
  for (let row = 0; row < l.spans.length; row++) {
    const s = l.spans[row], from = x0 + (s >>> 8), len = s & 255;
    for (let i = 0; i < len; i++) fn(from + i, z0 + row);
  }
}

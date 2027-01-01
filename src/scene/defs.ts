/**
 * Revision-623 map and config decoders: terrain squares, floor types, loc types, loc placements, region lighting.
 * Opcode tables are taken from the decompiled client as recorded in 2010scape-tsps (BSD 2-Clause,
 * Copyright (c) 2022-2026 dennisdev, xrsps) and 2010scape-client (AGPL-3.0): `fga` (loc types), `qm` (floors),
 * `ks`/`js` (map squares). Nothing here is guessed.
 */
import { SceneReader } from './binary.ts';
import { readLight, type MapLight } from './lights.ts';
import { rgbToHsl, splitRgb } from './color.ts';

export const tileIndex = (plane: number, x: number, y: number) => (plane << 12) | (x << 6) | y;

export interface Terrain {
  heights: Int32Array; explicit: Uint8Array; underlays: Uint8Array; overlays: Uint8Array;
  shapes: Uint8Array; rotations: Uint8Array; settings: Uint8Array;
  env?: RegionEnvironment;
  /** point lights of the square (opcode 1), undefined when it has none */
  lights?: MapLight[];
}

export interface RegionEnvironment {
  sunColor: number; ambient: number; sun: number; back: number; direction: [number, number, number];
  fogColor: number; fogDensity: number; sky: number[] | null;
}
export const DEFAULT_ENV: Readonly<RegionEnvironment> = Object.freeze({
  sunColor: 0xffffff, ambient: 1.1523438, sun: 0.69921875, back: 1.2, direction: [-200, -240, -200] as [number, number, number],
  fogColor: 0xc8c0a8, fogDensity: 0, sky: null, // gba defaults: fog wj.O = 13156520
});

/** Decode one 64x64x4 terrain square (`m<x>_<y>`); overlays are unsigned bytes in 623. */
export function decodeTerrain(data: Uint8Array): Terrain {
  const r = new SceneReader(data), n = 4 * 64 * 64;
  const t: Terrain = { heights: new Int32Array(n), explicit: new Uint8Array(n), underlays: new Uint8Array(n), overlays: new Uint8Array(n), shapes: new Uint8Array(n), rotations: new Uint8Array(n), settings: new Uint8Array(n) };
  for (let p = 0; p < 4; p++) for (let x = 0; x < 64; x++) for (let y = 0; y < 64; y++) {
    const i = tileIndex(p, x, y);
    for (;;) {
      const op = r.u8();
      if (op === 0) break;
      if (op === 1) {
        // Client: an upper plane is measured from the plane below, whose height may itself be implicit (ground, or 240 above the next one down).
        const h = r.u8(); let q = p - 1;
        while (q >= 0 && !t.explicit[tileIndex(q, x, y)]) q--;
        const base = q >= 0 ? t.heights[tileIndex(q, x, y)] - 240 * (p - 1 - q) : p === 0 ? 0 : -240 * (p - 1);
        t.explicit[i] = q >= 0 ? t.explicit[tileIndex(q, x, y)] : p === 0 ? 1 : 2; // 2: relative to the generated ground
        t.heights[i] = base - (h === 1 ? 0 : h) * 8; break;
      }
      if (op <= 49) { t.overlays[i] = r.u8(); t.shapes[i] = (op - 2) >> 2; t.rotations[i] = (op - 2) & 3; }
      else if (op <= 81) t.settings[i] = op - 49;
      else t.underlays[i] = op - 81;
    }
  }
  const lights: MapLight[] = [];
  t.env = decodeEnvironment(r, lights);
  if (lights.length) t.lights = lights;
  return t;
}

/**
 * Underwater landscape `um<x>_<y>` (ks.a with h = true, one plane; js(1, ..) in vr): the river / sea bed. Same tile opcodes as `m`, but
 * opcode 1 is a depth BELOW the surface plane (+h * 8 here, client h * 8 << 2; no "1 = 0" rule), a tile without opcode 1 has depth 0
 * (no procedural height), settings opcodes are ignored and there are no records after the tiles. Plane 0 of the returned terrain only.
 */
export function decodeUnderwaterTerrain(data: Uint8Array): Terrain {
  const r = new SceneReader(data), n = 4 * 64 * 64;
  const t: Terrain = { heights: new Int32Array(n), explicit: new Uint8Array(n), underlays: new Uint8Array(n), overlays: new Uint8Array(n), shapes: new Uint8Array(n), rotations: new Uint8Array(n), settings: new Uint8Array(n) };
  t.explicit.fill(1);
  for (let x = 0; x < 64; x++) for (let y = 0; y < 64; y++) {
    const i = tileIndex(0, x, y);
    for (;;) {
      const op = r.u8();
      if (op === 0) break;
      if (op === 1) { t.heights[i] = r.u8() * 8; break; }
      if (op <= 49) { t.overlays[i] = r.u8(); t.shapes[i] = (op - 2) >> 2; t.rotations[i] = (op - 2) & 3; }
      else if (op <= 81) { /* settings: not read for the underwater scene */ }
      else t.underlays[i] = op - 81;
    }
  }
  return t;
}

/** Records after the tile data (js.a): 0 the lighting record `gba`, 1 point lights (`jq`), 2 / 128 / 129 other scene data. */
function decodeEnvironment(r: SceneReader, lights: MapLight[]): RegionEnvironment | undefined {
  const env: RegionEnvironment = { ...DEFAULT_ENV, direction: [...DEFAULT_ENV.direction] };
  let found = false;
  try {
    while (r.remaining) {
      const op = r.u8();
      if (op === 0) {
        const flags = r.u8();
        if (flags & 1) env.sunColor = r.i32() & 0xffffff;
        if (flags & 2) env.ambient = r.u16() / 256;
        if (flags & 4) env.sun = r.u16() / 256;
        if (flags & 8) env.back = r.u16() / 256;
        env.direction = flags & 0x10 ? [r.i16() << 2, r.i16() << 2, r.i16() << 2] : [-200, -240, -200];
        if (flags & 0x20) env.fogColor = r.i32() & 0xffffff;
        if (flags & 0x40) env.fogDensity = r.u16();
        if (flags & 0x80) env.sky = [0, 1, 2, 3, 4, 5].map(() => r.u16());
        found = true;
      }
      else if (op === 1) for (let n = r.u8(); n > 0; n--) lights.push(readLight(r));
      else if (op === 2) r.take(3);
      else if (op === 128) r.take(10);
      else if (op === 129) for (let p = 0; p < 4; p++) { if (r.u8() === 1) r.take(256); }
      else break;
    }
  } catch { /* truncated tail keeps what was read */ }
  return found ? env : undefined;
}

/**
 * Native revision-623 procedural base height at an absolute tile corner: `sj.a` (heights), `vr.a` (interpolated noise), `jt.a` (smoothing),
 * `fba.a` (noise hash), `ha.a` (cosine interpolation through the 16384-entry `li.y` table). All integer arithmetic, exactly as the client.
 */
const COS = new Int32Array(16384);
for (let i = 0; i < 16384; i++) COS[i] = Math.trunc(16384 * Math.cos(i * 3.834951969714103E-4));
/** fba.a */
function noise(x: number, y: number) { let n = x + y * 57; n = (n << 13) ^ n; return ((Math.imul(Math.imul(15731, Math.imul(n, n)) + 789221, n) + 1376312589) & 0x7fffffff & 0x7ff25be) >> 19; }
/** jt.a: integer divisions truncate toward zero like Java (sums are non-negative) */
const smooth = (x: number, y: number) => {
  const corners = noise(x - 1, y - 1) + noise(x + 1, y - 1) + noise(x - 1, y + 1) + noise(x + 1, y + 1);
  const sides = noise(x - 1, y) + noise(x + 1, y) + noise(x, y - 1) + noise(x, y + 1);
  return Math.trunc(noise(x, y) / 4) + Math.trunc(sides / 8) + Math.trunc(corners / 16);
};
/** ha.a(frac, b, a, scale) */
function cosInterp(frac: number, b: number, a: number, scale: number) {
  const w = (65536 - COS[Math.trunc(8192 * frac / scale)]) >> 1;
  return ((w * b) >> 16) + ((a * (65536 - w)) >> 16);
}
/** vr.a(x, scale, y) */
function interpolated(x: number, scale: number, y: number) {
  const gx = Math.trunc(x / scale), fx = (scale - 1) & x, gy = Math.trunc(y / scale), fy = (scale - 1) & y;
  const lo = cosInterp(fx, smooth(gx + 1, gy), smooth(gx, gy), scale);
  const hi = cosInterp(fx, smooth(gx + 1, gy + 1), smooth(gx, gy + 1), scale);
  return cosInterp(fy, hi, lo, scale);
}
/** sj.a returns the tile-height magnitude (10..60); the stored height is -value * 8 tile-height units. */
export function generatedHeight(x: number, y: number): number {
  const X = x + 932731, Y = y + 556238;
  let v = interpolated(X + 45365, 4, Y + 91923) - 128 + ((interpolated(X + 10294, 2, Y + 37821) - 128) >> 1) + ((interpolated(X, 1, Y) - 128) >> 2);
  v = 35 + Math.trunc(0.3 * v);
  return -Math.max(10, Math.min(60, v)) * 8;
}

// ---- floors -------------------------------------------------------------------------------------------------

/** `textureScale`: world size of one texture repeat in scene units (1 tile = 128); opcode 3 (rl.a = u16 << 2 client units, default 512 = 1 tile). */
export interface Underlay { rgb: number; textureId: number; textureScale: number; hue: number; saturation: number; lightness: number; hueMultiplier: number; }
export interface Overlay {
  rgb: number; textureId: number; secondaryRgb: number; hideUnderlay: boolean; name?: string;
  waterColor: number; waterOpacity: number; /** qm op 16 (r, default 127): base underwater tint (sda fogParams.w = r / 255) */ waterBias: number; hsl: number; /** packed colour; -2 when the magenta "hidden" colour */ hidden: boolean;
  /** qm opcode 9 (s = u16 << 2 client units, default 512 = 1 tile), in scene units (1 tile = 128) */
  textureScale: number;
  /** qm opcode 12 (m): the overlay blends into neighbouring tiles; opcode 11 (p, default 8): blend priority */
  blend: boolean; priority: number;
}

export function decodeUnderlay(bytes: Uint8Array): Underlay {
  const r = new SceneReader(bytes); let rgb = 0, textureId = -1, textureScale = 128;
  for (;;) {
    const op = r.u8(); if (!op) break;
    if (op === 1) rgb = r.medium(); else if (op === 2) { textureId = r.u16(); if (textureId === 0xffff) textureId = -1; }
    else if (op === 3) textureScale = r.u16(); else if (op === 4 || op === 5) { /* flags */ } else throw new Error(`underlay opcode ${op}`);
  }
  const h = splitRgb(rgb);
  return { rgb, textureId, textureScale, hue: h.hue, saturation: h.saturation, lightness: h.lightness, hueMultiplier: h.hueMultiplier };
}

export function decodeOverlay(bytes: Uint8Array): Overlay {
  const r = new SceneReader(bytes);
  const o: Overlay = { rgb: 0, textureId: -1, secondaryRgb: -1, hideUnderlay: true, waterColor: 0x122b3d, waterOpacity: 16, waterBias: 127, hsl: 0, hidden: false, textureScale: 128, blend: false, priority: 8 };
  for (;;) {
    const op = r.u8(); if (!op) break;
    if (op === 1) o.rgb = r.medium();
    else if (op === 2) { o.textureId = r.u8(); if (o.textureId === 255) o.textureId = -1; }
    else if (op === 3) { o.textureId = r.u16(); if (o.textureId === 0xffff) o.textureId = -1; }
    else if (op === 5) o.hideUnderlay = false;
    else if (op === 6) o.name = r.text();
    else if (op === 7) o.secondaryRgb = r.medium();
    else if (op === 9) o.textureScale = r.u16(); // (u16 << 2) client units / 4
    else if (op === 15) r.u16();
    else if (op === 11) o.priority = r.u8();
    else if (op === 16) o.waterBias = r.u8();
    else if (op === 13) o.waterColor = r.medium();
    else if (op === 14) o.waterOpacity = r.u8();
    else if (op === 12) o.blend = true;
    else if (op === 8 || op === 10) { /* flags */ } else throw new Error(`overlay opcode ${op}`);
  }
  o.hidden = o.rgb === 0xff00ff && o.textureId === -1;
  o.hsl = rgbToHsl(o.rgb);
  return o;
}

// ---- locs ---------------------------------------------------------------------------------------------------

export interface LocType {
  id: number; name: string; types: number[] | null; models: number[][]; sizeX: number; sizeY: number;
  ambient: number; contrast: number; mergeNormals: boolean; isRotated: boolean; clipped: boolean;
  contourType: number; contourParam: number; decorDisplacement: number;
  recolorFrom: number[]; recolorTo: number[]; retextureFrom: number[]; retextureTo: number[];
  scaleX: number; scaleY: number; scaleZ: number; offsetX: number; offsetY: number; offsetZ: number;
  /** Visible right-click options 1-5 (null when absent or hidden). */
  actions: (string | null)[];
  /** Opcode 19 interact type (fga.q): -1 = derived from model types and options, 0 = not clickable. */
  interactType: number;
  seqId: number; transformVarbit: number; transformVarp: number; transforms: number[] | null; solid: boolean; nonSolidClip: boolean;
  /** Opcode 27 (fga.d = 1): as a floor decoration it blocks its tile. */
  lowClip?: boolean;
  /** opcode 73 (fga.lb): kept when the ground decoration option is off */
  keepsDecoration?: boolean;
  /** Opcode 74 (fga.o): left out of the client's route-finding flags. */
  breaksRoutes?: boolean;
  /** fga.Gb: casts a ground shadow in the GL scenery-shadow pass (default true, opcode 88 clears it; see ufa/rca constructors). */
  castsShadow: boolean;
  /** fga.fb (opcode 107): map-function id drawn as an icon on the minimap, -1 = none. */
  mapFunction: number;
  /** fga.pb (opcode 102): map-scene id drawn on the minimap instead of wall lines, -1 = none; fga.Sb (opcode 97) rotates it by fga.k (opcode 101). */
  mapScene: number; mapSceneRotates: boolean; mapSceneRotation: number;
  /** fga.Nb (opcode 105): the map-scene sprite is flipped top to bottom before it is rotated. */
  mapSceneFlipped: boolean;
  /** Ambient sound (opcodes 78 / 79 / 104 / 168 / 169 / 173), null = the type has none of its own; see LocSound. */
  sound: LocSound | null;
}

/** Ambient sound fields of a loc type (client `fga`, consumed by `cc.a` / `qn.b` / `kga.a`; src/audio/ambient.ts). */
export interface LocSound {
  /** Opcode 78 (Tb): sound that loops while the player is in range, -1 = none. */
  loop: number;
  /** Opcodes 78 / 79 (ob): audible range in tiles. */
  range: number;
  /** Opcode 79 (nb, Kb, v): sounds played one at a time at random intervals of [minDelay, maxDelay) client cycles; null = none. */
  random: number[] | null; minDelay: number; maxDelay: number;
  /** Opcode 104 (yb): volume 0..255, default 255. */
  volume: number;
  /** Opcodes 168 (Ab) / 169 (X): the loop / the random sounds are Vorbis samples (archive 14) instead of synthesised effects (archive 4). */
  loopVorbis: boolean; randomVorbis: boolean;
  /** Opcode 173 (Ib, sb): playback rate range, 256 = normal. */
  rateMin: number; rateMax: number;
}

/** Revision-623 loc decoder (`fga`): the opcode table of tsps `LocType.decodeOpcode623`. */
export function decodeLocType(id: number, data: Uint8Array): LocType {
  const r = new SceneReader(data);
  const t: LocType = { id, name: 'null', types: null, models: [], sizeX: 1, sizeY: 1, ambient: 0, contrast: 0, mergeNormals: false, isRotated: false, clipped: true,
    contourType: 0, contourParam: 0, decorDisplacement: 16, recolorFrom: [], recolorTo: [], retextureFrom: [], retextureTo: [],
    scaleX: 128, scaleY: 128, scaleZ: 128, offsetX: 0, offsetY: 0, offsetZ: 0, interactType: -1, seqId: -1, transformVarbit: -1, transformVarp: -1, transforms: null, solid: true, nonSolidClip: false, actions: [null, null, null, null, null], castsShadow: true, mapFunction: -1, mapScene: -1, mapSceneRotates: false, mapSceneRotation: 0, mapSceneFlipped: false, sound: null };
  const sound: LocSound = { loop: -1, range: 0, random: null, minDelay: 0, maxDelay: 0, volume: 255, loopVorbis: false, randomVorbis: false, rateMin: 256, rateMax: 256 };
  const u16 = () => r.u16();
  const bank = (keep: boolean) => {
    const n = r.u8(), types: number[] = [], models: number[][] = [];
    for (let i = 0; i < n; i++) { types.push(r.u8()); const m = r.u8(), list: number[] = []; for (let j = 0; j < m; j++) list.push(u16()); models.push(list); }
    if (keep) { t.types = types; t.models = models; }
  };
  for (;;) {
    const op = r.u8();
    if (op === 0) { if (sound.loop !== -1 || sound.random) t.sound = sound; return t; }
    if (op === 1) bank(true);
    else if (op === 5) { bank(true); bank(false); }
    else if (op === 2) t.name = r.text();
    else if (op === 14) t.sizeX = r.u8(); else if (op === 15) t.sizeY = r.u8();
    else if (op === 17 || op === 18 || op === 19 || op === 27) { if (op === 19) t.interactType = r.u8(); if (op === 17) t.solid = false; if (op === 27) t.lowClip = true; }
    else if (op === 21) { t.contourType = 1; }
    else if (op === 22) t.mergeNormals = true;
    else if (op === 23) { /* model clipped */ }
    else if (op === 24) { t.seqId = u16(); if (t.seqId === 65535) t.seqId = -1; }
    else if (op === 28) t.decorDisplacement = r.u8();
    else if (op === 29) t.ambient = r.i8();
    else if ((op >= 30 && op < 35) || (op >= 150 && op < 155)) { const a = r.text(); t.actions[op < 35 ? op - 30 : op - 150] = !a || a.toLowerCase() === 'hidden' ? null : a; }
    else if (op === 39) t.contrast = r.i8() * 5;
    else if (op === 40 || op === 41) {
      const n = r.u8(), from: number[] = [], to: number[] = [];
      for (let i = 0; i < n; i++) { from.push(u16()); to.push(u16()); }
      if (op === 40) { t.recolorFrom = from; t.recolorTo = to; } else { t.retextureFrom = from; t.retextureTo = to; }
    }
    else if (op === 42) { const n = r.u8(); r.take(n); }
    else if (op === 97) t.mapSceneRotates = true; else if (op === 105) t.mapSceneFlipped = true;
    else if (op === 62) t.isRotated = true;
    else if (op === 64) t.clipped = false;
    else if (op === 65) t.scaleX = u16(); else if (op === 66) t.scaleY = u16(); else if (op === 67) t.scaleZ = u16();
    else if (op === 69) r.u8();
    else if (op === 70) t.offsetX = r.i16(); else if (op === 71) t.offsetY = r.i16(); else if (op === 72) t.offsetZ = r.i16();
    else if (op === 73) t.keepsDecoration = true; else if (op === 74) t.breaksRoutes = true;
    else if (op === 75) r.u8();
    else if (op === 77 || op === 92) {
      t.transformVarbit = u16(); if (t.transformVarbit === 65535) t.transformVarbit = -1;
      t.transformVarp = u16(); if (t.transformVarp === 65535) t.transformVarp = -1;
      let fallback = -1; if (op === 92) { fallback = u16(); if (fallback === 65535) fallback = -1; }
      const n = r.u8(); t.transforms = [];
      for (let i = 0; i <= n; i++) { const v = u16(); t.transforms.push(v === 65535 ? -1 : v); }
      t.transforms.push(fallback);
    }
    else if (op === 78) { sound.loop = u16(); sound.range = r.u8(); }
    else if (op === 79) { sound.minDelay = u16(); sound.maxDelay = u16(); sound.range = r.u8(); sound.random = []; for (let n = r.u8(); n > 0; n--) sound.random.push(u16()); }
    else if (op === 81) { t.contourType = 2; t.contourParam = r.u8() * 256; } // fga.tb = 2, fga.V = u8 * 256
    else if (op === 88) t.castsShadow = false;
    else if (op === 82 || op === 91 || op === 89 || op === 98 || op === 103) { /* flags */ }
    else if (op === 93) { t.contourType = 3; t.contourParam = r.u16(); } // fga.V = u16: footprint/clamp bytes of the tilt contour
    else if (op === 94) t.contourType = 4;
    else if (op === 95) { t.contourType = 5; t.contourParam = r.i16(); }
    else if (op === 99 || op === 100) r.take(3);
    else if (op === 101) t.mapSceneRotation = r.u8(); else if (op === 104) sound.volume = r.u8();
    else if (op === 168) sound.loopVorbis = true; else if (op === 169) sound.randomVorbis = true;
    else if (op === 107) { t.mapFunction = r.u16(); if (t.mapFunction === 65535) t.mapFunction = -1; }
    else if (op === 102) { t.mapScene = r.u16(); if (t.mapScene === 65535) t.mapScene = -1; }
    else if (op === 106) r.take(r.u8() * 3);
    else if (op === 160) r.take(r.u8() * 2);
    else if (op === 162) { t.contourType = 3; t.contourParam = r.i32(); }
    else if (op === 163) r.take(4);
    else if (op === 164 || op === 165 || op === 166 || op === 167) r.take(2);
    else if (op === 170 || op === 171) r.smart();
    else if (op === 173) { sound.rateMin = u16(); sound.rateMax = u16(); }
    else if (op === 249) { for (let n = r.u8(); n--;) { const str = r.u8(); r.take(3); if (str) r.text(); else r.take(4); } }
    else throw new Error(`loc ${id}: unsupported opcode ${op}`);
  }
}

export interface Placement { id: number; x: number; y: number; plane: number; shape: number; rotation: number; }

export function decodePlacements(data: Uint8Array, squareX: number, squareY: number): Placement[] {
  const r = new SceneReader(data), out: Placement[] = [];
  let id = -1;
  for (;;) {
    let delta = 0, step: number;
    do { step = r.smart(); delta += step; } while (step === 32767);
    if (!delta) return out;
    id += delta; let tile = 0;
    for (;;) {
      const packed = r.smart(); if (!packed) break;
      tile += packed - 1;
      const attr = r.u8(), plane = tile >>> 12;
      if (plane > 3) throw new Error('Placement outside planes (wrong XTEA key?)');
      out.push({ id, x: squareX * 64 + ((tile >>> 6) & 63), y: squareY * 64 + (tile & 63), plane, shape: attr >>> 2, rotation: attr & 3 });
    }
  }
}

/** fga.a(int): interact type q (explicit opcode 19, else 1 for a single type-10 model or any option) must be non-zero. */
export function isInteractive(t: Pick<LocType, 'interactType' | 'types' | 'actions'>): boolean {
  if (t.interactType !== -1) return t.interactType !== 0;
  return (t.types?.length === 1 && t.types[0] === 10) || t.actions.some(Boolean);
}

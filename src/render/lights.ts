/**
 * Point lights of one map square (scene/lights.ts) turned into render data, following the two ways the GL client draws them:
 *  - ground (ag.a / np): per light an extra pass over the ground triangles of its span table, per-vertex colour
 *    light * min(1, 2 * N.L * (1 - (d/r)^2)), blended DST_COLOR, ONE with alpha-replicated intensity: screen *= 1 + colour * flicker.
 *  - models (kga.s): up to four fixed-function lights of the tile, diffuse colour * flicker, attenuation r^2 / d^2, added to the vertex colour.
 * Everything static is baked once; only the colour table (one entry per distinct colour / waveform / phase) changes per frame.
 */
import { FLAG_GROUND, FLAG_UNDERWATER, FLAG_WATER, TAG_TILE, VERTEX_STRIDE } from '../scene/mesh.ts';
import { decodeLightConfig, lightColour, lightIntensity, lightRadius, lightTiles, type LightWave, type MapLight } from '../scene/lights.ts';

/** distinct colour / waveform / phase sets per square (the cache has at most 53; neighbours add a few). Entry 0 of the table is "no light". */
export const MAX_LIGHT_KINDS = 63;
/** tile light slots per model (qc.a packs four 16-bit indices into a tile's long) */
export const LIGHT_SLOTS = 4;
/** bytes per ground light vertex: float32 x3 position (batch local, GL), unorm8 rgb colour, u8 kind */
export const GROUND_LIGHT_STRIDE = 16;

export interface LightKind { r: number; g: number; b: number; wave: LightWave; phase: number; }
/** a light placed in the world: absolute scene x / north, RS height (down positive) */
export interface PlacedLight { x: number; north: number; h: number; radius: number; kind: number; light: MapLight; }

export interface LightWorld {
  height(plane: number, x: number, y: number): number;
  /** lights of one square, undefined when it has none */
  lights(sx: number, sy: number): readonly MapLight[] | undefined;
}

export class SquareLights {
  readonly placed: PlacedLight[] = [];
  readonly kinds: LightKind[] = [];
  /** colour table for the shader (vec3 per kind, entry 0 black), written by `animate` */
  readonly colours = new Float32Array((MAX_LIGHT_KINDS + 1) * 3);
  /** per plane: local tile (x | y << 6) -> indices into `placed` */
  private readonly tiles: (Map<number, number[]> | undefined)[] = [undefined, undefined, undefined, undefined];
  private cycle = -1; private flickering?: boolean;

  /** `configs`: light config records (archive 2 group 31) by id */
  static build(world: LightWorld, sx: number, sy: number, configs: ReadonlyMap<number, Uint8Array> | undefined): SquareLights | undefined {
    const out = new SquareLights(), ox = sx * 64, oy = sy * 64, keys = new Map<string, number>();
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const l of world.lights(sx + dx, sy + dy) ?? []) {
        const lx = (sx + dx) * 64, ly = (sy + dy) * 64, covered: number[] = [];
        lightTiles(l, lx, ly, (x, y) => { if (x >= ox && x < ox + 64 && y >= oy && y < oy + 64) covered.push((x - ox) | ((y - oy) << 6)); });
        if (!covered.length) continue;
        const config = l.config === undefined ? undefined : configs?.get(l.config);
        const wave = config ? decodeLightConfig(config) : l.wave, rgb = lightColour(l);
        const key = `${rgb},${wave.wave},${wave.speed},${wave.amplitude},${wave.offset},${l.phase}`;
        let kind = keys.get(key);
        if (kind === undefined) {
          if (out.kinds.length >= MAX_LIGHT_KINDS) continue;
          out.kinds.push({ r: ((rgb >> 16) & 255) / 255, g: ((rgb >> 8) & 255) / 255, b: (rgb & 255) / 255, wave, phase: l.phase });
          keys.set(key, kind = out.kinds.length);
        }
        const index = out.placed.length;
        out.placed.push({ x: lx * 128 + l.x, north: ly * 128 + l.z, h: world.height(l.plane, lx + (l.x >> 7), ly + (l.z >> 7)) - l.lift, radius: lightRadius(l), kind, light: l });
        for (let p = l.from; p <= l.to && p < 4; p++) {
          if (p < 0) continue;
          const map = out.tiles[p] ??= new Map();
          for (const t of covered) { const list = map.get(t); if (list) list.push(index); else map.set(t, [index]); }
        }
      }
    }
    return out.placed.length ? out : undefined;
  }

  /** every light covering a tile (the ground draws them all; models take the first LIGHT_SLOTS) */
  at(plane: number, tile: number): readonly number[] | undefined { return this.tiles[plane]?.get(tile); }
  litPlane(plane: number): boolean { return this.tiles[plane] !== undefined; }

  /** Updates the colour table for client cycle `cycle`. */
  animate(cycle: number, flicker: boolean): Float32Array {
    if (cycle === this.cycle && flicker === this.flickering) return this.colours;
    this.cycle = cycle; this.flickering = flicker;
    for (let i = 0; i < this.kinds.length; i++) {
      const k = this.kinds[i], v = lightIntensity(k.wave, k.phase, cycle, flicker), o = (i + 1) * 3;
      this.colours[o] = k.r * v; this.colours[o + 1] = k.g * v; this.colours[o + 2] = k.b * v;
    }
    return this.colours;
  }
}

export interface BakedLights {
  /** ground pass vertices (GROUND_LIGHT_STRIDE) */
  ground: Uint8Array;
  groundVertices: number;
  /** per mesh vertex `slots` x u16 `kind << 10 | factor * 64`, undefined when no model vertex is lit */
  models?: Uint16Array;
  /** components per vertex in `models`: as many as the busiest vertex needs */
  slots: number;
}

/**
 * Bakes a level's cell-ordered vertex buffer (scene/mesh.ts layout; `triTags` per triangle). `originX/Y` in tiles. A generator so the
 * caller can spread a dense square over several tasks.
 */
export function* bakeLights(lights: SquareLights, world: LightWorld, data: Uint8Array, triTags: Uint16Array, originX: number, originY: number, level: number): Generator<void, BakedLights> {
  const f = new Float32Array(data.buffer, data.byteOffset, data.byteLength >> 2), i8 = new Int8Array(data.buffer, data.byteOffset, data.byteLength);
  const u16 = new Uint16Array(data.buffer, data.byteOffset, data.byteLength >> 1);
  const ox = originX * 128, oy = originY * 128, words = VERTEX_STRIDE / 4, vertices = data.byteLength / VERTEX_STRIDE;
  let ground = new ArrayBuffer(GROUND_LIGHT_STRIDE * 3 * 1024), gf = new Float32Array(ground), gb = new Uint8Array(ground), count = 0;
  let models: Uint16Array | undefined, slots = 1;
  /** ground normals (np.<init>, client heights = 4 x ours) by corner */
  const normals = new Map<number, [number, number, number]>();
  const normal = (x: number, y: number) => {
    const key = (x - originX + 1) * 67 + (y - originY + 1);
    let n = normals.get(key);
    if (!n) {
      const hx = 4 * (world.height(level, x + 1, y) - world.height(level, x - 1, y)), hz = 4 * (world.height(level, x, y + 1) - world.height(level, x, y - 1));
      const s = 1 / Math.sqrt(65536 + hx * hx + hz * hz);
      normals.set(key, n = [hx * s, -256 * s, hz * s]);
    }
    return n;
  };
  for (let t = 0; t * 3 < vertices; t++) {
    if ((t & 4095) === 4095) yield;
    const first = t * 3, flags = u16[first * (VERTEX_STRIDE / 2) + 17];
    if (flags & FLAG_UNDERWATER) continue;
    const tag = triTags[t] & TAG_TILE, list = lights.at(level, tag);
    if (flags & FLAG_GROUND) {
      if (!list || flags & FLAG_WATER) continue;
      const tx = originX + (tag & 63), ty = originY + (tag >> 6);
      for (const index of list) {
        const l = lights.placed[index];
        const start = count;
        let any = false;
        if ((count + 3) * GROUND_LIGHT_STRIDE > ground.byteLength) {
          const next = new ArrayBuffer(ground.byteLength * 2); new Uint8Array(next).set(gb);
          ground = next; gf = new Float32Array(ground); gb = new Uint8Array(ground);
        }
        for (let v = first; v < first + 3; v++) {
          const w = v * words, x = ox + f[w], up = f[w + 1], north = oy - f[w + 2];
          const fx = Math.max(0, Math.min(1, x / 128 - tx)), fz = Math.max(0, Math.min(1, north / 128 - ty));
          const a = normal(tx, ty), b = normal(tx + 1, ty), c = normal(tx, ty + 1), d = normal(tx + 1, ty + 1);
          const lerp = (i: 0 | 1 | 2) => { const west = a[i] + (c[i] - a[i]) * fz, east = b[i] + (d[i] - b[i]) * fz; return west + (east - west) * fx; };
          const dx = l.x - x, dy = l.h + up, dz = l.north - north, dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
          const reach = dist / l.radius, fall = Math.max(0, 1 - reach * reach);
          const dot = Math.max(0, (lerp(0) * dx + lerp(1) * dy + lerp(2) * dz) / dist);
          const k = Math.min(1, dot * fall * 2);
          const o = count * GROUND_LIGHT_STRIDE, g = o >> 2;
          gf[g] = f[w]; gf[g + 1] = up; gf[g + 2] = f[w + 2];
          const kind = lights.kinds[l.kind - 1];
          const r = Math.trunc(kind.r * 255 * k), gg = Math.trunc(kind.g * 255 * k), bb = Math.trunc(kind.b * 255 * k);
          gb[o + 12] = r; gb[o + 13] = gg; gb[o + 14] = bb; gb[o + 15] = l.kind;
          if (r | gg | bb) any = true;
          count++;
        }
        if (!any) count = start; // the triangle gets nothing from this light
      }
      continue;
    }
    for (let v = first; v < first + 3; v++) {
      const w = v * words, x = ox + f[w], up = f[w + 1], north = oy - f[w + 2];
      // the loc's own tile first, then the tile the vertex stands on (a footprint wider than one tile)
      const tx = Math.floor(x / 128) - originX, ty = Math.floor(north / 128) - originY;
      const here = tx >= 0 && tx < 64 && ty >= 0 && ty < 64 && (tx | (ty << 6)) !== tag ? lights.at(level, tx | (ty << 6)) : undefined;
      if (!list && !here) continue;
      const nb = w * 4 + 12;
      const nx = i8[nb] / 127, ny = i8[nb + 1] / 127, nz = i8[nb + 2] / 127;
      let slot = 0;
      for (let pass = 0; pass < 2 && slot < LIGHT_SLOTS; pass++) {
        const from = pass ? here : list;
        if (!from) continue;
        for (let i = 0; i < from.length && slot < LIGHT_SLOTS; i++) {
          if (pass && list?.includes(from[i])) continue;
          const l = lights.placed[from[i]];
          const dx = l.x - x, dy = -l.h - up, dz = -(l.north - north), d2 = dx * dx + dy * dy + dz * dz || 1;
          const dot = (nx * dx + ny * dy + nz * dz) / Math.sqrt(d2);
          const q = dot > 0 ? Math.min(1023, Math.round(dot * ((l.radius * l.radius) / d2) * 64)) : 0;
          if (!q) continue;
          models ??= new Uint16Array(vertices * LIGHT_SLOTS);
          models[v * LIGHT_SLOTS + slot++] = (l.kind << 10) | q;
        }
      }
      if (slot > slots) slots = slot;
    }
  }
  if (models && slots < LIGHT_SLOTS) {
    const packed = new Uint16Array(vertices * slots);
    for (let v = 0; v < vertices; v++) for (let i = 0; i < slots; i++) packed[v * slots + i] = models[v * LIGHT_SLOTS + i];
    models = packed;
  }
  return { ground: gb.subarray(0, count * GROUND_LIGHT_STRIDE), groundVertices: count, models, slots };
}

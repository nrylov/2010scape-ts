/**
 * Loc ground contouring, the client's `da.ba(type, param, floor, ceiling, x, y, z)` as implemented by the GL model class `nk.ba`
 * (loc definition `fga.tb` / `fga.V`). One shared implementation for the baked meshes (`SceneData.emitLoc`), picking bounds and
 * animated locs so they cannot drift. Vertices are RS model-local (x east, y down = negative up, z north); the model origin sits at
 * (px, py, pz) in scene units (1 tile = 128).
 *
 *   1 (op 21)   every vertex follows the ground: y += floor(px + x, pz + z) - py
 *   2 (op 81)   the follow fades out from the base: with f = (y << 16) / minY, y += (V - f) * (floor - py) / V while f < V (V = u8 << 8)
 *   3 (op 93 u16, op 162 i32)  area tilt: V packs footprint x (byte0 * 4), footprint z (byte1 * 4), max pitch (byte2 << 6) and max roll
 *               (byte3 << 6); the model is pitched (MA) / rolled (W) to the slope of the four footprint corners (clamped, 0 = unclamped),
 *               then dropped to the lower diagonal's mean height. Vertex normals are not rotated by the client either.
 *   4 (op 94)   hangs from the ceiling: y += (maxY - minY) + ceiling(x, z) - py
 *   5 (op 95 i16) stretched between floor and ceiling: y = ((y << 8) / (maxY - minY) * (floor - ceiling - V) >> 8) - (py - floor)
 * The floor is the heightmap of the loc's own plane; the ceiling the one of plane + 1 (none on plane 3: types 4/5 then leave the model alone).
 */

export interface ContourHeights {
  /** Heightmap of the loc's plane, integer ground height at a world position (client `i.a(true, x, z)`). */
  floor(x: number, z: number): number;
  /** Heightmap of the plane above (null when there is none). */
  ceiling: ((x: number, z: number) => number) | null;
}
export interface ContourSpec { type: number; param: number; px: number; py: number; pz: number; heights: ContourHeights }
export interface ContourBounds { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }
/** Moves one model-local vertex in place. */
export type Contour = (v: number[]) => void;

/** Client `i.a(true, x, z)`: integer bilinear ground height over tile corner heights (scene units, 1 tile = 128). */
export function bilinearGround(corner: (tx: number, ty: number) => number, x: number, z: number): number {
  x |= 0; z |= 0;
  const tx = x >> 7, ty = z >> 7, fx = x & 127, fz = z & 127;
  const a = (corner(tx + 1, ty) * fx + (128 - fx) * corner(tx, ty)) >> 7;
  const b = (fx * corner(tx + 1, ty + 1) + corner(tx, ty + 1) * (128 - fx)) >> 7;
  return (b * fz + (128 - fz) * a) >> 7;
}

export function spec(lt: { contourType: number; contourParam: number }, heights: ContourHeights, px: number, py: number, pz: number): ContourSpec | null {
  return lt.contourType >= 1 && lt.contourType <= 5 ? { type: lt.contourType, param: lt.contourParam, px, py, pz, heights } : null;
}

export function boundsOf(x: ArrayLike<number>, y: ArrayLike<number>, z: ArrayLike<number>, n = x.length): ContourBounds {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    if (x[i] < minX) minX = x[i]; if (x[i] > maxX) maxX = x[i];
    if (y[i] < minY) minY = y[i]; if (y[i] > maxY) maxY = y[i];
    if (z[i] < minZ) minZ = z[i]; if (z[i] > maxZ) maxZ = z[i];
  }
  return n ? { minX, maxX, minY, maxY, minZ, maxZ } : { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0 };
}

/** Client `li.v` / `li.y`: sin / cos of an angle in 1/16384 turns, scaled by 16384. */
const D = 3.834951969714103E-4;
const sin = (a: number) => Math.trunc(Math.sin(a * D) * 16384), cos = (a: number) => Math.trunc(16384 * Math.cos(a * D));
const ANGLE = 2607.5945876176133;

/** `da.a`: tilt the model to the slope of the four footprint corners, then lower it to the lower diagonal. */
function tilt(s: ContourSpec): Contour | null {
  const V = s.param | 0, fx = 4 * (V & 0xff), fz = 4 * ((V >> 8) & 0xff), maxPitch = (V >> 16 << 6) & 0x3fc0, maxRoll = ((V >> 24) & 0xff) << 6;
  const f = s.heights.floor, hx = Math.trunc(fx / 2), hz = Math.trunc(fz / 2);
  const h00 = f(s.px - hx, s.pz - hz), h10 = f(s.px + hx, s.pz - hz), h01 = f(s.px - hx, s.pz + hz), h11 = f(s.px + hx, s.pz + hz);
  let pitch = 0, roll = 0;
  if (fz !== 0 && (pitch = Math.trunc(ANGLE * Math.atan2(Math.min(h00, h10) - Math.min(h11, h01), fz)) & 0x3fff) !== 0 && maxPitch !== 0) {
    if (pitch > 8192) { const lo = 16384 - maxPitch; if (lo > pitch) pitch = lo; } else if (pitch > maxPitch) pitch = maxPitch;
  }
  if (fx !== 0 && (roll = Math.trunc(Math.atan2(Math.min(h00, h01) - Math.min(h11, h10), fx) * ANGLE) & 0x3fff) !== 0 && maxRoll !== 0) {
    if (roll > 8192) { const lo = 16384 - maxRoll; if (roll < lo) roll = lo; } else if (maxRoll < roll) roll = maxRoll;
  }
  let drop = h11 + h00; if (drop > h01 + h10) drop = h01 + h10;
  drop = (drop >> 1) - s.py;
  if (!pitch && !roll && !drop) return null;
  const ps = sin(pitch), pc = cos(pitch), rs = sin(roll), rc = cos(roll);
  return v => {
    let x = v[0], y = v[1], z = v[2];
    if (pitch) { const ny = (y * pc - ps * z) >> 14; z = (pc * z + ps * y) >> 14; y = ny; }
    if (roll) { const nx = (rs * y + rc * x) >> 14; y = (y * rc - x * rs) >> 14; x = nx; }
    v[0] = x; v[1] = y + drop; v[2] = z;
  };
}

/** Builds the per-vertex mover of a placed loc from its model bounds (null when it leaves the model untouched). */
export function makeContour(s: ContourSpec, b: ContourBounds): Contour | null {
  const { px, py, pz } = s, floor = s.heights.floor, ceil = s.heights.ceiling, V = s.param;
  switch (s.type) {
    case 1: return v => { v[1] += floor(px + v[0], pz + v[2]) - py; };
    case 2: {
      const minY = b.minY;
      if (minY === 0 || !Number.isFinite(minY)) return null;
      return v => { const f = Math.trunc(v[1] * 65536 / minY); if (V > f) v[1] += Math.trunc((V - f) * (floor(px + v[0], pz + v[2]) - py) / V); };
    }
    case 3: return tilt(s);
    case 4: {
      if (!ceil) return null;
      const h = b.maxY - b.minY;
      return v => { v[1] += h + ceil(px + v[0], pz + v[2]) - py; };
    }
    case 5: {
      if (!ceil) return null;
      const h = b.maxY - b.minY;
      if (h === 0) return null;
      return v => {
        const wx = px + v[0], wz = pz + v[2], fl = floor(wx, wz), ce = ceil(wx, wz);
        v[1] = ((Math.trunc((v[1] * 256) / h) * (fl - ce - V)) >> 8) - (py - fl);
      };
    }
  }
  return null;
}

/** Contoured copies of model vertex arrays (null when nothing moves): the single entry point for pick bounds and tests. */
export function contourVertices(s: ContourSpec, x: ArrayLike<number>, y: ArrayLike<number>, z: ArrayLike<number>, n = x.length): { x: Float64Array; y: Float64Array; z: Float64Array } | null {
  const c = makeContour(s, boundsOf(x, y, z, n));
  if (!c) return null;
  const ox = new Float64Array(n), oy = new Float64Array(n), oz = new Float64Array(n), v = [0, 0, 0];
  for (let i = 0; i < n; i++) { v[0] = x[i]; v[1] = y[i]; v[2] = z[i]; c(v); ox[i] = v[0]; oy[i] = v[1]; oz[i] = v[2]; }
  return { x: ox, y: oy, z: oz };
}

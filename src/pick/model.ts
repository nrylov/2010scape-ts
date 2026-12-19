/**
 * Model-accurate entity picking, derived from the decompiled 623 client (not a triangle test: the client tests bounds).
 *
 * Each entity drawn in a frame gets two screen-space tests against the pointer (`ji.a(q,mj,int,int)` / `nk.CA` fill the
 * `mj` capsule while drawing; `lt.a(r,int,int,int)` then calls the entity's `ub.a(r,x,y,..)` which ends in `ji.GB`/`nk.GB`
 * with `bl2 = true`, i.e. the bounding-box branch):
 *   1. capsule `mj.a(x,y)`: the model's local vertical axis, from the centre of its X/Z extent at min Y to the same at
 *      max Y, projected; hit when the pointer is closer than `pc` (the largest horizontal vertex distance from the model
 *      origin, +0.99) projected at the first end's depth;
 *   2. the 8 corners of the model's bounding box projected (corners nearer than the near plane are skipped, no corner in
 *      front = miss); hit when the pointer is strictly inside the screen-space min/max of those corners.
 * Hits are ordered by the depth of the entity centre (`hba.a`: `ub.x`), farthest first, so the nearest entity's menu
 * entries end up on top (`qs.a(ub,ul[])` inserts before the first node with smaller or equal depth, `uv.a` walks the list).
 * There is no occlusion test: walls, roofs and terrain never hide an entity that was drawn.
 */

/** Matrices of a rendered frame. Column-major, GL clip space; `focal` = proj[5] * height / 2 (pixels per unit at depth 1). */
export interface PickView { viewProj: ArrayLike<number>; width: number; height: number; near: number; focal: number }

/** A model-space bounding box (GL axes: x east, y up, z south), placed by a yaw rotation about y and a translation. */
export interface Body {
  minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number;
  /** horizontal bounding radius (client `pc`) */
  pc: number;
  yaw: number; ox: number; oy: number; oz: number;
}

export interface BodyHit { depth: number }

const hyp = Math.hypot;

/** Model-local point -> world (the world vertex shader: x' = x cos + z sin, z' = -x sin + z cos). */
function toWorld(b: Body, x: number, y: number, z: number, cy: number, sy: number, out: Float64Array) {
  out[0] = x * cy + z * sy + b.ox; out[1] = y + b.oy; out[2] = -x * sy + z * cy + b.oz;
}

const P = new Float64Array(3), Q = new Float64Array(4);
function clip(v: PickView, x: number, y: number, z: number, out: Float64Array) {
  const m = v.viewProj;
  out[0] = m[0] * x + m[4] * y + m[8] * z + m[12]; out[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
  out[2] = m[2] * x + m[6] * y + m[10] * z + m[14]; out[3] = m[3] * x + m[7] * y + m[11] * z + m[15];
}

/** Client capsule distance test `mj.a`: (n,p)-(s,r) segment, radius o, strict. */
export function capsuleHit(ax: number, ay: number, bx: number, by: number, radius: number, mx: number, my: number): boolean {
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
  const t = (mx - ax) * dx + (my - ay) * dy;
  if (t <= 0 || len2 === 0) { const ex = ax - mx, ey = ay - my; return ex * ex + ey * ey < radius * radius; }
  if (t > len2) { const ex = bx - mx, ey = by - my; return ex * ex + ey * ey < radius * radius; }
  const ex = ax + dx * t / len2 - mx, ey = ay + dy * t / len2 - my;
  return ex * ex + ey * ey < radius * radius;
}

/** Tests one body against the pointer (canvas CSS pixels). Returns the depth of the body centre when hit, else undefined. */
export function hitBody(v: PickView, b: Body, mx: number, my: number): number | undefined {
  const cy = Math.cos(b.yaw), sy = Math.sin(b.yaw);
  const cxm = (b.minX + b.maxX) / 2, czm = (b.minZ + b.maxZ) / 2, cym = (b.minY + b.maxY) / 2;
  // ---- coarse reject: bounding sphere of the box projected at its centre
  toWorld(b, cxm, cym, czm, cy, sy, P);
  clip(v, P[0], P[1], P[2], Q);
  const w = Q[3];
  const rb = 0.5 * hyp(b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ);
  if (w - rb > v.near) {
    const sx = (Q[0] / w * 0.5 + 0.5) * v.width, sy2 = (0.5 - Q[1] / w * 0.5) * v.height;
    const sr = rb * v.focal / (w - rb) + 2;
    if (Math.abs(mx - sx) > sr || Math.abs(my - sy2) > sr) return undefined;
  } else if (w + rb < v.near) return undefined; // wholly behind the near plane
  const centreDepth = w;
  // ---- 1. capsule along the local vertical axis
  toWorld(b, cxm, b.minY, czm, cy, sy, P); const x0 = P[0], y0 = P[1], z0 = P[2];
  toWorld(b, cxm, b.maxY, czm, cy, sy, P); const x1 = P[0], y1 = P[1], z1 = P[2];
  clip(v, x0, y0, z0, Q); const wa = Q[3], ca0 = Q[0], ca1 = Q[1];
  clip(v, x1, y1, z1, Q); const wb = Q[3], cb0 = Q[0], cb1 = Q[1];
  if (wa < v.near && wb < v.near) return undefined;
  let ax = 0, ay = 0, bx = 0, by = 0, wr = wa;
  const toPx = (cx: number, cyy: number, ww: number): [number, number] => [(cx / ww * 0.5 + 0.5) * v.width, (0.5 - cyy / ww * 0.5) * v.height];
  if (wa >= v.near && wb >= v.near) { [ax, ay] = toPx(ca0, ca1, wa); [bx, by] = toPx(cb0, cb1, wb); }
  else { // clip the axis to the near plane so a model straddling it keeps a finite capsule
    const t = (v.near - wa) / (wb - wa);
    const c0 = ca0 + (cb0 - ca0) * t, c1 = ca1 + (cb1 - ca1) * t;
    if (wa < v.near) { [ax, ay] = toPx(c0, c1, v.near); [bx, by] = toPx(cb0, cb1, wb); wr = v.near; }
    else { [ax, ay] = toPx(ca0, ca1, wa); [bx, by] = toPx(c0, c1, v.near); }
  }
  if (!capsuleHit(ax, ay, bx, by, b.pc * v.focal / Math.max(wr, v.near), mx, my)) return undefined;
  // ---- 2. projected bounding box (8 corners)
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, any = false;
  for (let i = 0; i < 8; i++) {
    toWorld(b, i & 1 ? b.maxX : b.minX, i & 2 ? b.maxY : b.minY, i & 4 ? b.maxZ : b.minZ, cy, sy, P);
    clip(v, P[0], P[1], P[2], Q);
    if (Q[3] < v.near) continue;
    const px = (Q[0] / Q[3] * 0.5 + 0.5) * v.width, py = (0.5 - Q[1] / Q[3] * 0.5) * v.height;
    if (px < minX) minX = px; if (px > maxX) maxX = px; if (py < minY) minY = py; if (py > maxY) maxY = py; any = true;
  }
  if (!any || !(mx > minX && mx < maxX && my > minY && my < maxY)) return undefined;
  return centreDepth;
}

/** Bounds of RS-axis vertex arrays converted to GL axes (x, -y, -z); also `pc`. */
export function bodyFromVertices(x: ArrayLike<number>, y: ArrayLike<number>, z: ArrayLike<number>, n = x.length): Pick<Body, 'minX' | 'maxX' | 'minY' | 'maxY' | 'minZ' | 'maxZ' | 'pc'> {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity, r2 = 0;
  for (let i = 0; i < n; i++) {
    const vx = x[i], vy = 0 - y[i], vz = 0 - z[i];
    if (vx < minX) minX = vx; if (vx > maxX) maxX = vx; if (vy < minY) minY = vy; if (vy > maxY) maxY = vy; if (vz < minZ) minZ = vz; if (vz > maxZ) maxZ = vz;
    const d = vx * vx + vz * vz; if (d > r2) r2 = d;
  }
  if (!n) { minX = maxX = minY = maxY = minZ = maxZ = 0; }
  return { minX, maxX, minY, maxY, minZ, maxZ, pc: Math.sqrt(r2) + 0.99 };
}

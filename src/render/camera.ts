/** Orbit/follow camera for the world renderer. World units: 1 tile = 128 units; x east, z north (tile y), height up. */
export interface CameraState {
  /** focus point in tile coordinates (fractional) */
  x: number; y: number;
  /** focus height above the ground in scene units; the ground height is added automatically */
  height: number;
  /** radians, 0 = looking north, increasing clockwise (towards east) */
  yaw: number;
  /** radians above the horizon the camera sits at, clamped to [0.1, 1.45] */
  pitch: number;
  /** distance from the focus in scene units */
  distance: number;
  /** vertical field of view in radians */
  fov: number;
}

export const DEFAULT_CAMERA: Readonly<CameraState> = Object.freeze({ x: 3222.5, y: 3218.5, height: 60, yaw: 0.0, pitch: 0.75, distance: 1300, fov: 0.9 });

export type Mat4 = Float32Array;

export function perspective(fov: number, aspect: number, near: number, far: number, out = new Float32Array(16)): Mat4 {
  const f = 1 / Math.tan(fov / 2), nf = 1 / (near - far);
  out.fill(0);
  out[0] = f / aspect; out[5] = f; out[10] = (far + near) * nf; out[11] = -1; out[14] = 2 * far * near * nf;
  return out;
}
export function lookAt(ex: number, ey: number, ez: number, cx: number, cy: number, cz: number, out = new Float32Array(16)): Mat4 {
  let zx = ex - cx, zy = ey - cy, zz = ez - cz; const zl = Math.hypot(zx, zy, zz) || 1; zx /= zl; zy /= zl; zz /= zl;
  let xx = zz, xy = 0, xz = -zx; const xl = Math.hypot(xx, xz) || 1; xx /= xl; xz /= xl; // up = +y
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
  out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
  out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
  out[12] = -(xx * ex + xy * ey + xz * ez); out[13] = -(yx * ex + yy * ey + yz * ez); out[14] = -(zx * ex + zy * ey + zz * ez); out[15] = 1;
  return out;
}
export function multiply(a: Mat4, b: Mat4, out = new Float32Array(16)): Mat4 {
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return out;
}

/** Camera position in GL space (x east, y up, z south) for a state and the ground height at its focus. */
export function cameraEye(s: CameraState, groundHeight: number): { eye: [number, number, number]; target: [number, number, number] } {
  const tx = s.x * 128, ty = groundHeight + s.height, tz = -s.y * 128;
  const cp = Math.cos(s.pitch), sp = Math.sin(s.pitch);
  // yaw 0 = camera south of the focus looking north (-z); positive yaw rotates the camera clockwise seen from above.
  const ex = tx - Math.sin(s.yaw) * cp * s.distance, ez = tz + Math.cos(s.yaw) * cp * s.distance, ey = ty + sp * s.distance;
  return { eye: [ex, ey, ez], target: [tx, ty, tz] };
}

export function invert(m: Mat4, out = new Float32Array(16)): Mat4 | undefined {
  const a = m, b = new Float64Array(32);
  for (let i = 0; i < 16; i++) b[i] = a[i];
  const inv = new Float64Array(16); for (let i = 0; i < 4; i++) inv[i * 5] = 1;
  const A = new Float64Array(16); A.set(b.subarray(0, 16));
  for (let c = 0; c < 4; c++) {
    let p = c; for (let r = c + 1; r < 4; r++) if (Math.abs(A[c * 4 + r]) > Math.abs(A[c * 4 + p])) p = r;
    if (Math.abs(A[c * 4 + p]) < 1e-12) return undefined;
    if (p !== c) for (let k = 0; k < 4; k++) { let t = A[k * 4 + c]; A[k * 4 + c] = A[k * 4 + p]; A[k * 4 + p] = t; t = inv[k * 4 + c]; inv[k * 4 + c] = inv[k * 4 + p]; inv[k * 4 + p] = t; }
    const d = A[c * 4 + c];
    for (let k = 0; k < 4; k++) { A[k * 4 + c] /= d; inv[k * 4 + c] /= d; }
    for (let r = 0; r < 4; r++) if (r !== c) { const f = A[c * 4 + r]; if (f) for (let k = 0; k < 4; k++) { A[k * 4 + r] -= f * A[k * 4 + c]; inv[k * 4 + r] -= f * inv[k * 4 + c]; } }
  }
  for (let i = 0; i < 16; i++) out[i] = inv[i];
  return out;
}

/** Rolls a view matrix about the view axis (camera roll `rm.y`, radians; positive rotates the image clockwise on screen (the horizon's right side goes down); sign confirmed by matching original-client frames (house/fence at the same tilt)). Pre-multiplies a z-rotation in view space. */
export function rollView(view: Mat4, roll: number): Mat4 {
  if (!roll) return view;
  const c = Math.cos(roll), s = Math.sin(roll);
  for (let col = 0; col < 4; col++) {
    const x = view[col * 4], y = view[col * 4 + 1];
    view[col * 4] = c * x + s * y; view[col * 4 + 1] = -s * x + c * y;
  }
  return view;
}

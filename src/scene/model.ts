/*
 * Geometry decoder adapted from tsps/client/rs/model/ModelData.ts.
 * Source: https://github.com/RSPSApp/tsps, revision a22aeb013928e4fe9ce89285428fb9df6ad83056.
 * Copyright (c) 2022-2026, dennisdev, xrsps. BSD 2-Clause; see docs/TSPS-LICENSE.txt.
 */

export interface DecodedModel {
  x: Int32Array; y: Int32Array; z: Int32Array;
  a: Int32Array; b: Int32Array; c: Int32Array;
  colors: Uint16Array;
  vertexSkins?: Uint8Array | Int16Array;
  faceSkins?: Uint8Array | Int16Array;
  alphas?: Int8Array;
  /** per face material id (idx26 / archive 9 texture id), -1 for none */
  textures?: Int16Array;
  /** per face index into the texture triangles (-1: map to the face itself). A signed byte as in the client (kk.K): indices >= 128 are negative, read them with `texMapIndex` */
  texCoords?: Int8Array;
  texP?: Uint16Array; texM?: Uint16Array; texN?: Uint16Array;
  /** per texture-mapping entry: the client's mapping type (0 = triangle P/M/N, 1..3 = projected cylinder/cube/sphere) and its raw parameters */
  texMaps?: TextureMapping[];
  /**
   * Exact per-face texture coordinates (u0,v0,u1,v1,u2,v2) of faces whose mapping is a projected type (1..3), computed as the client's
   * model builder does (ji.java); NaN for faces using the triangle mapping or no mapping. Such faces have texCoords = -1.
   */
  faceUv?: Float32Array;
  /** faces whose projected mapping parameters are degenerate (zero scale: the client computes non-finite coordinates); their faceUv is zeroed */
  degenerateUv?: number[];
  /** per face render type: bit 0 = flat shaded */
  renderTypes?: Int8Array;
  priorities?: Int8Array;
  /** Merged chat heads only: the first n faces are headgear, drawn over hair that pokes slightly through it. */
  headgearFaces?: number;
  /** particle emitters attached to faces (Type 1 flag 2): emitter type (archive 27 group 0) and the face whose triangle spawns them; force fields: field type (archive 27 group 1) and vertex */
  emitters?: { type: number; face: number }[];
  fields?: { type: number; vertex: number }[];
}

/** One entry of the model's texture-mapping table (kk.c/N/q/i/J/w/v/F/Y/d/u/C). For type 0, a/b/c are the vertices P, M, N; otherwise a signed 16-bit direction vector. */
export interface TextureMapping {
  type: number; a: number; b: number; c: number;
  /** scale parameters (J, w, v) */
  j: number; w: number; v: number;
  /** F (rotation, 0..255), Y (orientation), d (speed/offset, signed byte), u / C (type 2 offsets, signed bytes) */
  rotation: number; orientation: number; offset: number; u: number; cc: number;
}

/** Unsigned mapping index of a texCoords entry (the client reads kk.K with `& 0xFF`; -1 means none). */
export function texMapIndex(v: number): number { return v === -1 ? -1 : v & 255; }

class Reader {
  offset = 0;
  constructor(readonly data: Uint8Array, offset = 0, readonly limit = data.length) { this.offset = offset; }
  require(n: number) {
    if (!Number.isInteger(n) || n < 0 || this.offset + n > this.limit) throw new Error('Truncated or invalid model buffer');
  }
  u8() { this.require(1); return this.data[this.offset++]; }
  i8() { const n = this.u8(); return n > 127 ? n - 256 : n; }
  u16() { return (this.u8() << 8) | this.u8(); }
  u24() { return (this.u8() << 16) | (this.u8() << 8) | this.u8(); }
  smart() {
    this.require(1);
    return this.data[this.offset] < 128 ? this.u8() - 64 : this.u16() - 49152;
  }
  at(offset: number) {
    if (!Number.isInteger(offset) || offset < 0 || offset > this.limit) throw new Error('Invalid model section offset');
    this.offset = offset;
  }
}

function countOK(n: number, name: string) {
  if (n < 0 || n > 65_535) throw new Error(`Invalid ${name} count`);
}

function decodeOld(data: Uint8Array): DecodedModel {
  if (data.length < 18) throw new Error('Truncated legacy model footer');
  const footer = new Reader(data, data.length - 18);
  const vertices = footer.u16(), faces = footer.u16(), texCount = footer.u8();
  const usesTextures = footer.u8(), priorityFlag = footer.u8(), hasAlpha = footer.u8();
  const hasFaceSkin = footer.u8(), hasVertexSkin = footer.u8();
  const xLen = footer.u16(), yLen = footer.u16(), zLen = footer.u16(), indexLen = footer.u16();
  countOK(vertices, 'vertex'); countOK(faces, 'face'); countOK(texCount, 'texture triangle');
  if (usesTextures > 1 || hasAlpha > 1 || hasFaceSkin > 1 || hasVertexSkin > 1) throw new Error('Unsupported legacy model flags');
  // kk.a(int, byte[]): vertex flags, face topology, priorities, face skins, face texture/render flags, vertex skins, alphas, indices, ...
  const vertexFlags = 0, faceTypes = vertices, priorities = faceTypes + faces;
  const faceSkins = priorities + (priorityFlag === 255 ? faces : 0);
  const faceTextureFlags = faceSkins + (hasFaceSkin ? faces : 0);
  const vertexSkins = faceTextureFlags + (usesTextures ? faces : 0);
  const alphas = vertexSkins + (hasVertexSkin ? vertices : 0);
  const indices = alphas + (hasAlpha ? faces : 0);
  const colors = indices + indexLen;
  const texTriangles = colors + faces * 2;
  const xData = texTriangles + texCount * 6;
  const yData = xData + xLen;
  const zData = yData + yLen;
  if (zData + zLen !== data.length - 18) throw new Error('Legacy model sections do not match footer');

  const vr = new Reader(data, vertexFlags, vertexFlags + vertices), xr = new Reader(data, xData, xData + xLen);
  const yr = new Reader(data, yData, yData + yLen), zr = new Reader(data, zData, zData + zLen);
  const x = new Int32Array(vertices), y = new Int32Array(vertices), z = new Int32Array(vertices);
  let px = 0, py = 0, pz = 0;
  for (let i = 0; i < vertices; i++) {
    const flags = vr.u8();
    if (flags & ~7) throw new Error('Unsupported legacy vertex flags');
    px += flags & 1 ? xr.smart() : 0; py += flags & 2 ? yr.smart() : 0; pz += flags & 4 ? zr.smart() : 0;
    x[i] = px; y[i] = py; z[i] = pz;
  }

  const facePriorities = new Int8Array(faces);
  const colorReader = new Reader(data, colors, colors + faces * 2);
  const priorityReader = new Reader(data, priorities, priorities + (priorityFlag === 255 ? faces : 0));
  const alphaReader = new Reader(data, alphas, alphas + (hasAlpha ? faces : 0));
  const textureFlagReader = new Reader(data, faceTextureFlags, faceTextureFlags + (usesTextures ? faces : 0));
  const faceColors = new Uint16Array(faces), faceAlpha = hasAlpha ? new Int8Array(faces) : undefined;
  const faceTextures = usesTextures ? new Int16Array(faces).fill(-1) : undefined;
  const faceTexCoords = usesTextures ? new Int8Array(faces).fill(-1) : undefined;
  const faceRender = usesTextures ? new Int8Array(faces) : undefined;
  const faceSkinValues = hasFaceSkin ? new Uint8Array(faces) : undefined;
  const vertexSkinValues = hasVertexSkin ? new Uint8Array(vertices) : undefined;
  const faceSkinReader = new Reader(data, faceSkins, faceSkins + (hasFaceSkin ? faces : 0));
  const vertexSkinReader = new Reader(data, vertexSkins, vertexSkins + (hasVertexSkin ? vertices : 0));
  for (let i = 0; i < faces; i++) {
    faceColors[i] = colorReader.u16();
    if (usesTextures) {
      const flag = textureFlagReader.u8();
      if (flag & 1) faceRender![i] = 1;
      if (flag & 2) { faceTextures![i] = faceColors[i]; faceTexCoords![i] = flag >> 2; faceColors[i] = 127; }
    }
    facePriorities[i] = priorityFlag === 255 ? priorityReader.i8() : priorityFlag;
    if (hasFaceSkin) faceSkinValues![i] = faceSkinReader.u8();
    if (hasAlpha) faceAlpha![i] = alphaReader.i8();
  }
  if (hasVertexSkin) for (let i = 0; i < vertices; i++) vertexSkinValues![i] = vertexSkinReader.u8();

  const indexReader = new Reader(data, indices, indices + indexLen), topology = new Reader(data, faceTypes, faceTypes + faces);
  const a = new Int32Array(faces), b = new Int32Array(faces), c = new Int32Array(faces);
  let i1 = 0, i2 = 0, i3 = 0, last = 0;
  for (let i = 0; i < faces; i++) {
    const type = topology.u8();
    if (type === 1) { i1 = last + indexReader.smart(); i2 = i1 + indexReader.smart(); i3 = i2 + indexReader.smart(); last = i3; }
    else if (type === 2) { i2 = i3; i3 = last + indexReader.smart(); last = i3; }
    else if (type === 3) { i1 = i3; i3 = last + indexReader.smart(); last = i3; }
    else if (type === 4) { [i1, i2] = [i2, i1]; i3 = last + indexReader.smart(); last = i3; }
    else throw new Error(`Unsupported legacy face topology ${type}`);
    a[i] = i1; b[i] = i2; c[i] = i3;
  }
  validateIndices(a, b, c, vertices);
  const texP = new Uint16Array(texCount), texM = new Uint16Array(texCount), texN = new Uint16Array(texCount);
  const tr = new Reader(data, texTriangles, texTriangles + texCount * 6);
  for (let i = 0; i < texCount; i++) { texP[i] = tr.u16(); texM[i] = tr.u16(); texN[i] = tr.u16(); }
  const texMaps: TextureMapping[] = Array.from({ length: texCount }, (_, i) => ({ type: 0, a: texP[i], b: texM[i], c: texN[i], j: 0, w: 0, v: 0, rotation: 0, orientation: 0, offset: 0, u: 0, cc: 0 }));
  return { x, y, z, a, b, c, colors: faceColors, texCoords: faceTexCoords, texP, texM, texN, texMaps, renderTypes: faceRender, priorities: facePriorities, ...(faceAlpha ? { alphas: faceAlpha } : {}), ...(faceTextures ? { textures: faceTextures } : {}), ...(faceSkinValues ? { faceSkins: faceSkinValues } : {}), ...(vertexSkinValues ? { vertexSkins: vertexSkinValues } : {}) };
}

function validateIndices(a: Int32Array, b: Int32Array, c: Int32Array, vertices: number) {
  for (let i = 0; i < a.length; i++) if (a[i] < 0 || b[i] < 0 || c[i] < 0 || a[i] >= vertices || b[i] >= vertices || c[i] >= vertices) throw new Error('Model face index out of range');
}

/** kk.<init> texture-mapping tables: types at offset 0; triangles (type 0) and projected mappings (1..3) in separate streams. */
function readTextureMappings(data: Uint8Array, texCount: number, version: number, base: number, simpleCount: number, complexCount: number, cubeCount: number, scaleBytes: number): TextureMapping[] {
  const types = new Reader(data, 0, texCount);
  const simple = new Reader(data, base, base + simpleCount * 6);
  const pmn = base + simpleCount * 6;
  const complex = new Reader(data, pmn, pmn + complexCount * 6);
  const scale = new Reader(data, pmn + complexCount * 6, pmn + complexCount * (6 + scaleBytes));
  const rotation = new Reader(data, pmn + complexCount * (6 + scaleBytes), pmn + complexCount * (7 + scaleBytes));
  const orientation = new Reader(data, pmn + complexCount * (7 + scaleBytes), pmn + complexCount * (8 + scaleBytes));
  const offsets = new Reader(data, pmn + complexCount * (8 + scaleBytes), pmn + complexCount * (9 + scaleBytes) + cubeCount * 2);
  const s8 = (r: Reader) => r.i8();
  const out: TextureMapping[] = [];
  for (let i = 0; i < texCount; i++) {
    const type = types.u8();
    if (type === 0) { out.push({ type, a: simple.u16(), b: simple.u16(), c: simple.u16(), j: 0, w: 0, v: 0, rotation: 0, orientation: 0, offset: 0, u: 0, cc: 0 }); continue; }
    const i16 = (n: number) => (n << 16) >> 16;
    const a = i16(complex.u16()), b = i16(complex.u16()), c = i16(complex.u16());
    let j: number, w: number, v: number;
    if (version >= 15) { j = scale.u24(); w = scale.u24(); v = scale.u24(); }
    else { j = scale.u16(); w = version >= 14 ? scale.u24() : scale.u16(); v = scale.u16(); }
    const m: TextureMapping = { type, a, b, c, j, w, v, rotation: rotation.u8(), orientation: s8(orientation), offset: s8(offsets), u: 0, cc: 0 };
    if (type === 2) { m.u = s8(offsets); m.cc = s8(offsets); }
    out.push(m);
  }
  return out;
}

const f32 = Math.fround;

/** ho.a: the projection basis (9 floats) of a mapping: a rotation about Y by F, tilted by the direction vector (N, q, i), scaled per row. */
function projectionMatrix(sx: number, sy: number, sz: number, rotation: number, dirI: number, dirN: number, dirQ: number): Float64Array {
  const c0 = f32(Math.cos(f32(rotation * 0.024543693))), s0 = f32(Math.sin(f32(rotation * 0.024543693)));
  const r = [c0, 0, s0, 0, 1, 0, -s0, 0, c0];
  let f: number[];
  const tilt = f32(dirQ / 32767), tiltSin = -f32(Math.sqrt(f32(1 - f32(tilt * tilt)))), inv = f32(1 - tilt);
  const len = f32(Math.sqrt(dirN * dirN + dirI * dirI));
  if (len === 0 && tilt === 0) f = r;
  else {
    let ax = 0, ay = 1;
    if (len !== 0) { ax = f32(dirN / len); ay = f32(-dirI / len); }
    const t = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    t[4] = tilt; t[5] = f32(tiltSin * ay); t[8] = f32(f32(ax * ax * inv) + tilt); t[2] = f32(ay * ax * inv); t[3] = f32(-ax * tiltSin);
    t[7] = f32(-ay * tiltSin); t[6] = f32(inv * f32(ax * ay)); t[1] = f32(ax * tiltSin); t[0] = f32(tilt + f32(ay * ay * inv));
    f = [
      r[2] * t[6] + (r[0] * t[0] + t[3] * r[1]),
      r[2] * t[7] + (t[4] * r[1] + t[1] * r[0]),
      r[0] * t[2] + t[5] * r[1] + t[8] * r[2],
      r[3] * t[0] + t[3] * r[4] + t[6] * r[5],
      t[1] * r[3] + r[4] * t[4] + t[7] * r[5],
      r[3] * t[2] + r[4] * t[5] + r[5] * t[8],
      t[6] * r[8] + (t[0] * r[6] + r[7] * t[3]),
      t[1] * r[6] + t[4] * r[7] + r[8] * t[7],
      r[8] * t[8] + (r[6] * t[2] + t[5] * r[7]),
    ].map(f32);
  }
  const g = Float64Array.from(f);
  g[6] *= sy; g[2] *= sx; g[1] *= sx; g[0] *= sx; g[4] *= sz; g[3] *= sz; g[8] *= sy; g[7] *= sy; g[5] *= sz;
  for (let i = 0; i < 9; i++) g[i] = f32(g[i]);
  return g;
}

/** The client's ji.java per-face texture coordinates for mapping types 1 (cylinder), 2 (cube) and 3 (sphere). Positions and scales are in the client's 4x units for versions < 13. */
function complexFaceUv(maps: TextureMapping[], faceMap: Int8Array, fa: Int32Array, fb: Int32Array, fc: Int32Array, vx: Int32Array, vy: Int32Array, vz: Int32Array, unit: number): { uv: Float32Array; degenerate: number[] } {
  const faces = fa.length, uv = new Float32Array(faces * 6).fill(NaN), degenerate: number[] = [];
  const lo = maps.map(() => [Infinity, Infinity, Infinity]), hi = maps.map(() => [-Infinity, -Infinity, -Infinity]);
  for (let f = 0; f < faces; f++) {
    const k = texMapIndex(faceMap[f]); if (k < 0 || k >= maps.length) continue;
    for (const q of [fa[f], fb[f], fc[f]]) {
      const p = [vx[q] * unit, vy[q] * unit, vz[q] * unit];
      for (let n = 0; n < 3; n++) { if (p[n] < lo[k][n]) lo[k][n] = p[n]; if (p[n] > hi[k][n]) hi[k][n] = p[n]; }
    }
  }
  const mats = maps.map((m, k) => {
    if (m.type === 0) return null;
    const j = m.j * unit, w = m.w * unit, v = m.type === 1 ? m.v : m.v * unit;
    let sx: number, sy: number, sz: number;
    if (m.type === 1) {
      if (j === 0) { sx = 1; sy = 1; } else if (j > 0) { sx = 1; sy = f32(j / 1024); } else { sy = 1; sx = f32(-j / 1024); }
      sz = f32(64 / w);
    } else if (m.type === 2) { sx = f32(64 / j); sy = f32(64 / v); sz = f32(64 / w); }
    else { sx = f32(j / 1024); sy = f32(v / 1024); sz = f32(w / 1024); }
    // rows 0-2 scale by sx, 3-5 by sz, 6-8 by sy (the caller's f4 / f3 / f2)
    return { mat: projectionMatrix(sx, sy, sz, m.rotation & 255, m.c, m.a, m.b), j, w, v, centre: [0, 1, 2].map(n => Math.trunc((lo[k][n] + hi[k][n]) / 2)) };
  });
  for (let f = 0; f < faces; f++) {
    const k = texMapIndex(faceMap[f]); if (k < 0 || k >= maps.length || maps[k].type === 0) continue;
    const m = maps[k], pre = mats[k]!, g = pre.mat, [cx, cy, cz] = pre.centre;
    const vs = [fa[f], fb[f], fc[f]];
    const pos = vs.map(q => [vx[q] * unit, vy[q] * unit, vz[q] * unit]);
    const orient = m.orientation, d = m.offset / 256;
    const coords: number[][] = [];
    if (m.type === 1) {
      const period = f32(pre.v / 1024);
      for (const [x, y, z] of pos) {
        const dx = x - cx, dy = y - cy, dz = z - cz;
        const fx = g[2] * dz + g[1] * dy + dx * g[0], fy = dx * g[3] + dy * g[4] + g[5] * dz, fz = g[7] * dy + g[6] * dx + dz * g[8];
        let u = f32(f32(Math.atan2(fx, fz) / (Math.PI * 2)) + 0.5);
        if (period !== 1) u = f32(u * period);
        let t = f32(f32(fy + 0.5) + d), s: number;
        if (orient === 1) { s = u; u = -t; t = s; } else if (orient === 2) { t = -t; u = -u; } else if (orient === 3) { s = u; u = t; t = -s; }
        coords.push([t, u]); // (cd.b -> f9/v-slot, me.c -> f10/u-slot)
      }
    } else if (m.type === 3) {
      for (const [x, y, z] of pos) {
        const dx = x - cx, dy = y - cy, dz = z - cz;
        const fx = g[2] * dz + g[0] * dx + dy * g[1], fy = g[3] * dx + dy * g[4] + dz * g[5], fz = g[6] * dx + dy * g[7] + dz * g[8];
        const len = Math.sqrt(fz * fz + (fy * fy + fx * fx));
        let u = f32(f32(Math.atan2(fx, fz) / (Math.PI * 2)) + 0.5), t = f32(f32(f32(Math.asin(fy / len) / Math.PI) + 0.5) + d), s: number;
        if (orient === 1) { s = u; u = -t; t = s; } else if (orient === 2) { t = -t; u = -u; } else if (orient === 3) { s = u; u = t; t = -s; }
        coords.push([t, u]);
      }
    } else {
      const e1 = [pos[1][0] - pos[0][0], pos[1][1] - pos[0][1], pos[1][2] - pos[0][2]], e2 = [pos[2][0] - pos[0][0], pos[2][1] - pos[0][1], pos[2][2] - pos[0][2]];
      const n49 = e2[2] * e1[1] - e2[1] * e1[2], n50 = e2[0] * e1[2] - e1[0] * e2[2], n51 = e1[0] * e2[1] - e1[1] * e2[0];
      // ws.a(f2, f3, _, f4): dominant axis of the face normal in mapping space
      const q2 = (n50 * g[4] + n49 * g[3] + g[5] * n51) / f32(64 / pre.w), q3 = (g[6] * n49 + g[7] * n50 + n51 * g[8]) / f32(64 / pre.v), q4 = (g[1] * n50 + n49 * g[0] + n51 * g[2]) / f32(64 / pre.j);
      const a2 = Math.abs(q2), a3 = Math.abs(q3), a4 = Math.abs(q4);
      let dir: number;
      if (a2 > a4 && a2 > a3) dir = q2 > 0 ? 0 : 1; else if (a4 < a3 && a3 > a2) dir = q3 > 0 ? 2 : 3; else dir = q4 > 0 ? 4 : 5;
      const f16 = m.u / 256, f15 = m.cc / 256;
      for (const [x, y, z] of pos) {
        const dx = x - cx, dy = y - cy, dz = z - cz;
        const fa9 = g[1] * dy + g[0] * dx + g[2] * dz, fa8 = g[5] * dz + (dx * g[3] + dy * g[4]), fa10 = dy * g[7] + g[6] * dx + dz * g[8];
        let u: number, t: number;
        switch (dir) {
          case 0: t = 0.5 + (-fa10 + f15); u = 0.5 + (d + fa9); break;
          case 1: t = f15 + fa10 + 0.5; u = d + fa9 + 0.5; break;
          case 2: t = 0.5 + (-fa8 + f16); u = d - fa9 + 0.5; break;
          case 3: u = d + fa9 + 0.5; t = 0.5 + (f16 - fa8); break;
          case 4: t = 0.5 + (-fa8 + f16); u = fa10 + f15 + 0.5; break;
          default: u = 0.5 + (f15 - fa10); t = -fa8 + f16 + 0.5; break;
        }
        let s: number;
        if (orient === 1) { s = u; u = -t; t = s; } else if (orient === 2) { t = -t; u = -u; } else if (orient === 3) { s = u; u = t; t = -s; }
        coords.push([t, u]);
      }
    }
    // wrap fix-ups across the 0/1 seam (client lines 5740+): vertices 1 and 2 are moved by one period towards vertex 0
    const [c0, c1, c2] = coords;
    if (m.type === 2) { /* no wrap adjustment */ }
    else if (m.type === 1) {
      const period = f32(pre.v / 1024), half = period / 2;
      const ax = orient & 1 ? 0 : 1; // axis index in [v, u]: even orientation wraps u (slot 1), odd wraps v (slot 0)
      for (const c of [c1, c2]) {
        if (c[ax] - c0[ax] > half) c[ax] -= period; else if (c0[ax] - c[ax] > half) c[ax] += period;
      }
    } else {
      const ax = orient & 1 ? 0 : 1;
      for (const c of [c1, c2]) {
        if (c[ax] - c0[ax] > 0.5) c[ax] -= 1; else if (c0[ax] - c[ax] > 0.5) c[ax] += 1;
      }
    }
    for (let q = 0; q < 3; q++) { uv[f * 6 + q * 2] = f32(coords[q][1]); uv[f * 6 + q * 2 + 1] = f32(coords[q][0]); }
    if (!uv.subarray(f * 6, f * 6 + 6).every(Number.isFinite)) { degenerate.push(f); uv.fill(0, f * 6, f * 6 + 6); }
  }
  return { uv, degenerate };
}

function decodeType1(data: Uint8Array): DecodedModel {
  if (data.length < 23 || data[data.length - 1] !== 255 || data[data.length - 2] !== 255) throw new Error('Invalid Type 1 model footer');
  const footer = new Reader(data, data.length - 23);
  const vertices = footer.u16(), faces = footer.u16(), texCount = footer.u8();
  const flags = footer.u8(), modelPriority = footer.u8(), hasAlpha = footer.u8(), hasFaceSkin = footer.u8();
  const hasFaceTextures = footer.u8(), hasVertexSkin = footer.u8();
  const xLen = footer.u16(), yLen = footer.u16(), zLen = footer.u16(), indexLen = footer.u16(), textureIndexLen = footer.u16();
  countOK(vertices, 'vertex'); countOK(faces, 'face'); countOK(texCount, 'texture triangle');
  if (flags & ~15 || [hasAlpha, hasFaceSkin, hasFaceTextures, hasVertexSkin].some(v => v > 1)) throw new Error('Unsupported Type 1 model flags');
  const vertexFlags = texCount;
  const renderTypes = vertexFlags + vertices;
  const faceTypes = renderTypes + (flags & 1 ? faces : 0);
  const priorities = faceTypes + faces;
  const faceSkins = priorities + (modelPriority === 255 ? faces : 0);
  const vertexSkins = faceSkins + (hasFaceSkin ? faces : 0);
  const alphas = vertexSkins + (hasVertexSkin ? vertices : 0);
  const faceIndexDeltas = alphas + (hasAlpha ? faces : 0);
  const materials = faceIndexDeltas + indexLen;
  const textureCoords = materials + (hasFaceTextures ? faces * 2 : 0);
  const faceColors = textureCoords + textureIndexLen;
  const xData = faceColors + faces * 2;
  const yData = xData + xLen, zData = yData + yLen;
  const hasVersion = (flags & 8) !== 0;
  const version = hasVersion ? data[data.length - 24] : 0;
  let simpleTextures = 0, complexTextures = 0, cubeTextures = 0;
  const textureTypes = new Reader(data, 0, texCount);
  for (let i = 0; i < texCount; i++) {
    const type = textureTypes.u8();
    if (type === 0) simpleTextures++;
    else if (type >= 1 && type <= 3) { complexTextures++; if (type === 2) cubeTextures++; }
    else throw new Error(`Unsupported Type 1 texture mapping type ${type}`);
  }
  const scaleBytes = version >= 15 ? 9 : version === 14 ? 7 : 6;
  const textureBytes = simpleTextures * 6 + complexTextures * (6 + scaleBytes + 3) + cubeTextures * 2;
  // flag 2 (particle emitters) and flag 4 (billboards) append blocks after the texture-triangle data
  const tail = zData + zLen + textureBytes, end = data.length - (hasVersion ? 24 : 23);
  if (flags & 6 ? tail > end : tail !== end) throw new Error('Type 1 model sections do not match footer');
  let emitters: DecodedModel['emitters'], fields: DecodedModel['fields'];
  if (flags & 2) {
    const er = new Reader(data, tail, end);
    emitters = []; fields = [];
    for (let n = er.u8(), i = 0; i < n; i++) emitters.push({ type: er.u16(), face: er.u16() });
    for (let n = er.u8(), i = 0; i < n; i++) fields.push({ type: er.u16(), vertex: er.u16() });
  }

  const vr = new Reader(data, vertexFlags, vertexFlags + vertices), xr = new Reader(data, xData, xData + xLen);
  const yr = new Reader(data, yData, yData + yLen), zr = new Reader(data, zData, zData + zLen);
  const x = new Int32Array(vertices), y = new Int32Array(vertices), z = new Int32Array(vertices);
  let px = 0, py = 0, pz = 0;
  for (let i = 0; i < vertices; i++) {
    const f = vr.u8(); if (f & ~7) throw new Error('Unsupported Type 1 vertex flags');
    px += f & 1 ? xr.smart() : 0; py += f & 2 ? yr.smart() : 0; pz += f & 4 ? zr.smart() : 0;
    x[i] = px; y[i] = py; z[i] = pz;
  }
  const facePriorities = new Int8Array(faces).fill(modelPriority === 255 ? 0 : modelPriority);
  if (modelPriority === 255) facePriorities.set(new Int8Array(data.buffer, data.byteOffset + priorities, faces));
  const colorsReader = new Reader(data, faceColors, faceColors + faces * 2);
  const alphaReader = new Reader(data, alphas, alphas + (hasAlpha ? faces : 0));
  const materialReader = new Reader(data, materials, materials + (hasFaceTextures ? faces * 2 : 0));
  const colors = new Uint16Array(faces), textures = hasFaceTextures ? new Int16Array(faces) : undefined;
  const renderOut = flags & 1 ? new Int8Array(faces) : undefined;
  const renderReader = new Reader(data, renderTypes, renderTypes + (flags & 1 ? faces : 0));
  const coordReader = new Reader(data, textureCoords, textureCoords + textureIndexLen);
  const texCoordsOut = hasFaceTextures && texCount > 0 ? new Int8Array(faces).fill(-1) : undefined;
  const alphasOut = hasAlpha ? new Int8Array(faces) : undefined;
  const faceSkinValues = hasFaceSkin ? new Uint8Array(faces) : undefined;
  const vertexSkinValues = hasVertexSkin ? new Uint8Array(vertices) : undefined;
  const faceSkinReader = new Reader(data, faceSkins, faceSkins + (hasFaceSkin ? faces : 0));
  const vertexSkinReader = new Reader(data, vertexSkins, vertexSkins + (hasVertexSkin ? vertices : 0));
  for (let i = 0; i < faces; i++) {
    colors[i] = colorsReader.u16();
    if (hasFaceSkin) faceSkinValues![i] = faceSkinReader.u8();
    if (hasFaceTextures) { const material = materialReader.u16() - 1; if (material < -1 || material > 32767) throw new Error('Invalid face material'); textures![i] = material; }
    if (hasAlpha) alphasOut![i] = alphaReader.i8();
    if (renderOut) renderOut[i] = renderReader.i8();
    if (texCoordsOut && textures![i] !== -1) texCoordsOut[i] = coordReader.u8() - 1;
  }
  if (hasVertexSkin) for (let i = 0; i < vertices; i++) vertexSkinValues![i] = vertexSkinReader.u8();
  const topology = new Reader(data, faceTypes, faceTypes + faces), deltas = new Reader(data, faceIndexDeltas, faceIndexDeltas + indexLen);
  const a = new Int32Array(faces), b = new Int32Array(faces), c = new Int32Array(faces);
  let i1 = 0, i2 = 0, i3 = 0, last = 0;
  for (let i = 0; i < faces; i++) {
    const t = topology.u8();
    if (t === 1) { i1 = last + deltas.smart(); i2 = i1 + deltas.smart(); i3 = i2 + deltas.smart(); last = i3; }
    else if (t === 2) { i2 = i3; i3 = last + deltas.smart(); last = i3; }
    else if (t === 3) { i1 = i3; i3 = last + deltas.smart(); last = i3; }
    else if (t === 4) { [i1, i2] = [i2, i1]; i3 = last + deltas.smart(); last = i3; }
    else throw new Error(`Unsupported Type 1 face topology ${t}`);
    a[i] = i1; b[i] = i2; c[i] = i3;
  }
  validateIndices(a, b, c, vertices);
  const texP = new Uint16Array(texCount), texM = new Uint16Array(texCount), texN = new Uint16Array(texCount);
  const texMaps = readTextureMappings(data, texCount, version, zData + zLen, simpleTextures, complexTextures, cubeTextures, scaleBytes);
  for (let i = 0; i < texCount; i++) if (texMaps[i].type === 0) { texP[i] = texMaps[i].a; texM[i] = texMaps[i].b; texN[i] = texMaps[i].c; }
  // the client works in 4x units for versions below 13 (kk.a(2): x/y/z and the J/w/v scales are shifted up); versions 13+ are stored in them
  const unit = version < 13 ? 4 : 1;
  const projected = texCount > 0 && texMaps.some(m => m.type !== 0) && texCoordsOut ? complexFaceUv(texMaps, texCoordsOut, a, b, c, x, y, z, unit) : undefined;
  const faceUv = projected?.uv, degenerateUv = projected?.degenerate.length ? projected.degenerate : undefined;
  if (faceUv) for (let i = 0; i < faces; i++) if (!Number.isNaN(faceUv[i * 6]) && texCoordsOut) texCoordsOut[i] = -1;
  if (version >= 13) for (let i = 0; i < vertices; i++) { x[i] >>= 2; y[i] >>= 2; z[i] >>= 2; }
  return { x, y, z, a, b, c, colors, ...(emitters?.length ? { emitters } : {}), ...(fields?.length ? { fields } : {}), texCoords: texCoordsOut, texP, texM, texN, texMaps, ...(faceUv ? { faceUv } : {}), ...(degenerateUv ? { degenerateUv } : {}), renderTypes: renderOut, priorities: facePriorities, ...(alphasOut ? { alphas: alphasOut } : {}), ...(textures ? { textures } : {}), ...(faceSkinValues ? { faceSkins: faceSkinValues } : {}), ...(vertexSkinValues ? { vertexSkins: vertexSkinValues } : {}) };
}

/** Decode the revision-623 legacy and Type 1 cache model geometry subset. */
export function decodeModel(input: Uint8Array | Int8Array): DecodedModel {
  const data = input instanceof Uint8Array ? input : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (data.length >= 2 && data[data.length - 1] === 254 && data[data.length - 2] === 255) throw new Error('Type 2 models are not supported');
  if (data.length >= 2 && data[data.length - 1] === 253 && data[data.length - 2] === 255) throw new Error('Type 3 models are not supported');
  if (data.length >= 2 && data[data.length - 1] === 255 && data[data.length - 2] === 255) return decodeType1(data);
  return decodeOld(data);
}

/** Texture-mapping consistency problems of a decoded model (empty when every face's mapping is usable). */
export function validateTextureMappings(m: DecodedModel): string[] {
  const problems: string[] = [], faces = m.a.length, vertices = m.x.length, maps = m.texMaps ?? [];
  if ((m.texP?.length ?? 0) !== maps.length && m.texP) problems.push('texP length differs from the mapping table');
  maps.forEach((t, i) => {
    if (t.type < 0 || t.type > 3) problems.push(`mapping ${i}: unknown type ${t.type}`);
    else if (t.type === 0 && (t.a >= vertices || t.b >= vertices || t.c >= vertices)) problems.push(`mapping ${i}: triangle vertex out of range`);
  });
  for (let f = 0; f < faces; f++) {
    const tex = m.textures ? m.textures[f] : -1, k = m.texCoords ? texMapIndex(m.texCoords[f]) : -1;
    if (k < -1 || k >= maps.length) { problems.push(`face ${f}: mapping ${k} out of range`); continue; }
    if (tex < 0 && k >= 0) problems.push(`face ${f}: mapping without a texture`);
  }
  for (const f of m.degenerateUv ?? []) problems.push(`face ${f}: degenerate projected mapping (zero scale)`);
  return problems;
}

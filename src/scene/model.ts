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
  /** per face index into the texture triangles (-1: map to the face itself) */
  texCoords?: Int8Array;
  texP?: Uint16Array; texM?: Uint16Array; texN?: Uint16Array;
  /** per face render type: bit 0 = flat shaded */
  renderTypes?: Int8Array;
  priorities?: Int8Array;
  /** particle emitters attached to faces (Type 1 flag 2): emitter type (archive 27 group 0) and the face whose triangle spawns them; force fields: field type (archive 27 group 1) and vertex */
  emitters?: { type: number; face: number }[];
  fields?: { type: number; vertex: number }[];
}

class Reader {
  offset = 0;
  constructor(readonly data: Uint8Array, offset = 0, readonly limit = data.length) { this.offset = offset; }
  require(n: number) {
    if (!Number.isInteger(n) || n < 0 || this.offset + n > this.limit) throw new Error('Truncated or invalid model buffer');
  }
  u8() { this.require(1); return this.data[this.offset++]; }
  i8() { const n = this.u8(); return n > 127 ? n - 256 : n; }
  u16() { return (this.u8() << 8) | this.u8(); }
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
  const vertexFlags = 0, renderTypes = vertices, faceTypes = renderTypes + (usesTextures ? faces : 0), priorities = faceTypes + faces;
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
    if (priorityFlag === 255) priorityReader.i8();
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
  return { x, y, z, a, b, c, colors: faceColors, texCoords: faceTexCoords, texP, texM, texN, renderTypes: faceRender, ...(faceAlpha ? { alphas: faceAlpha } : {}), ...(faceTextures ? { textures: faceTextures } : {}), ...(faceSkinValues ? { faceSkins: faceSkinValues } : {}), ...(vertexSkinValues ? { vertexSkins: vertexSkinValues } : {}) };
}

function validateIndices(a: Int32Array, b: Int32Array, c: Int32Array, vertices: number) {
  for (let i = 0; i < a.length; i++) if (a[i] < 0 || b[i] < 0 || c[i] < 0 || a[i] >= vertices || b[i] >= vertices || c[i] >= vertices) throw new Error('Model face index out of range');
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
  if (version >= 13) for (let i = 0; i < vertices; i++) { x[i] >>= 2; y[i] >>= 2; z[i] >>= 2; }
  const texP = new Uint16Array(texCount), texM = new Uint16Array(texCount), texN = new Uint16Array(texCount);
  const simple = new Reader(data, zData + zLen, zData + zLen + simpleTextures * 6);
  const complex = new Reader(data, zData + zLen + simpleTextures * 6, zData + zLen + simpleTextures * 6 + complexTextures * 6);
  const tt = new Reader(data, 0, texCount);
  for (let i = 0; i < texCount; i++) {
    const rd = tt.u8() === 0 ? simple : complex;
    texP[i] = rd.u16(); texM[i] = rd.u16(); texN[i] = rd.u16();
  }
  return { x, y, z, a, b, c, colors, ...(emitters?.length ? { emitters } : {}), ...(fields?.length ? { fields } : {}), texCoords: texCoordsOut, texP, texM, texN, renderTypes: renderOut, ...(alphasOut ? { alphas: alphasOut } : {}), ...(textures ? { textures } : {}), ...(faceSkinValues ? { faceSkins: faceSkinValues } : {}), ...(vertexSkinValues ? { vertexSkins: vertexSkinValues } : {}) };
}

/** Decode the revision-623 legacy and Type 1 cache model geometry subset. */
export function decodeModel(input: Uint8Array | Int8Array): DecodedModel {
  const data = input instanceof Uint8Array ? input : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (data.length >= 2 && data[data.length - 1] === 254 && data[data.length - 2] === 255) throw new Error('Type 2 models are not supported');
  if (data.length >= 2 && data[data.length - 1] === 253 && data[data.length - 2] === 255) throw new Error('Type 3 models are not supported');
  if (data.length >= 2 && data[data.length - 1] === 255 && data[data.length - 2] === 255) return decodeType1(data);
  return decodeOld(data);
}

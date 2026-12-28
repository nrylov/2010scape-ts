/**
 * Small dynamic models for effects (spot animations, projectiles, ground items, animated locs): the same vertex layout, lighting and
 * texture path as actors (src/render/actors), one VAO per instance so every instance can be posed on its own frame.
 */
import { cachedPose, storePose, freePoses, bindPositions, type PoseBuffer, type PoseOwner } from '../render/poseCache.ts';
import { litMesh, type LocMesh } from '../scene/region.ts';
import { VERTEX_STRIDE, VertexWriter } from '../scene/mesh.ts';
import type { DecodedModel } from '../scene/model.ts';
import type { MaterialTable } from '../scene/materials.ts';
import type { TextureAtlas } from '../render/textures.ts';
import { faceLabelsOf, skinLabels } from '../render/actors/anim.ts';

export interface TemplateSource {
  mesh: DecodedModel;
  /** the model's sequence animates face transparency: every face goes in the blended pass so its alpha byte can change */
  animAlpha?: boolean;
  ambient: number; contrast: number;
  /** directional light vector, RS axes; actors use (-30, -50, -30) */
  light?: number[];
  /** override the vertex positions used for lighting / rest pose (same vertex count as `mesh`) */
  pos?: { x: ArrayLike<number>; y: ArrayLike<number>; z: ArrayLike<number> };
}

/** Lit geometry of one model: faces ordered opaque first, then alpha blended; shared by every instance of it. */
export class ModelTemplate {
  constructor(
    /** vertex bytes in the world-shader layout (positions in GL axes: x, -y, -z of the RS model) */
    readonly data: Uint8Array, readonly vertexCount: number, readonly opaqueCount: number,
    /** RS-model vertex index of each emitted corner */
    readonly corner: Int32Array,
    readonly base: DecodedModel, readonly labels: number[][],
    /** face drawn at each corner triple, face groups and the model's own transparency bytes (animated-alpha templates only) */
    readonly faceOf?: Int32Array, readonly faceLabels?: number[][], readonly baseAlpha?: Uint8Array,
  ) {}

  static async build(textures: TextureAtlas, src: TemplateSource, materials?: MaterialTable): Promise<ModelTemplate | undefined> {
    const mesh = src.mesh, nf = mesh.a.length;
    if (!nf) return undefined;
    const alphas = new Uint8Array(nf); if (mesh.alphas) for (let i = 0; i < nf; i++) alphas[i] = mesh.alphas[i] & 255;
    const p = src.pos ?? mesh;
    const lit: LocMesh = litMesh({ x: p.x, y: p.y, z: p.z, a: mesh.a, b: mesh.b, c: mesh.c, colors: mesh.colors, alphas, tex: mesh.textures ?? new Int16Array(nf).fill(-1), texCoord: mesh.texCoords ?? new Int8Array(nf).fill(-1), render: mesh.renderTypes ?? new Int8Array(nf), texP: mesh.texP ?? [], texM: mesh.texM ?? [], texN: mesh.texN ?? [], faceUv: mesh.faceUv }, src.ambient, src.contrast, src.light ?? [-30, -50, -30], materials);
    const w = new VertexWriter(), opaque: number[] = [], blended: number[] = [];
    for (let f = 0; f < lit.faces; f++) (lit.alpha[f] < 255 || src.animAlpha ? blended : opaque).push(f);
    const order = [...opaque, ...blended];
    for (const f of order) for (let k = 0; k < 3; k++) {
      const i = f * 3 + k;
      w.vertex(lit.x[i], -lit.y[i], -lit.z[i], lit.nx[i], -lit.ny[i], -lit.nz[i], lit.unlit[i], lit.baked[i], lit.alpha[f], 255, lit.u[i], lit.v[i], lit.material[f], 0);
    }
    const corner = new Int32Array(order.length * 3);
    order.forEach((f, o) => { for (let k = 0; k < 3; k++) corner[o * 3 + k] = lit.corner[f * 3 + k]; });
    const data = w.finish(); await textures.prepare(data); textures.remap(data);
    if (!src.animAlpha) return new ModelTemplate(new Uint8Array(data), w.count, opaque.length * 3, corner, mesh, skinLabels(mesh));
    return new ModelTemplate(new Uint8Array(data), w.count, 0, corner, mesh, skinLabels(mesh), Int32Array.from(order), faceLabelsOf(mesh), alphas);
  }
}

/** Rotation about the GL x axis taking the model's front (+z) up by `pitch` radians. */
export function pitchMatrix(pitch: number): number[] { const c = Math.cos(pitch), s = Math.sin(pitch); return [1, 0, 0, 0, c, s, 0, -s, c]; }
/** Tilt of a flat model onto sloping ground: rotation about the east axis (north end up by `rise`) then about the north axis (east end up by `roll`). */
export function groundMatrix(rise: number, roll: number): number[] {
  const a = Math.cos(rise), b = Math.sin(rise), c = Math.cos(roll), d = Math.sin(roll);
  // Rx: y' = y a - z b, z' = y b + z a;  Rz: x' = x c - y d, y' = x d + y c   (Rz after Rx)
  return [c, -d * a, d * b, d, c * a, -c * b, 0, b, a];
}

export interface Pose { x: ArrayLike<number>; y: ArrayLike<number>; z: ArrayLike<number> }

/** One drawable copy of a template with its own vertex buffer. */
export class ModelInstance implements PoseOwner {
  /** cached pose buffers (render/poseCache.ts) by the caller's frame key; the VAO's position attribute points at `bound` */
  readonly poses = new Map<number, PoseBuffer>(); private bound?: WebGLBuffer;
  readonly vao: WebGLVertexArrayObject; private readonly vbo: WebGLBuffer;
  /** positions only (attribute 0, 12 bytes per vertex): a pose re-uploads this third of the vertex, the interleaved rest only when normals
   *  (`mat`) or the animated alpha byte change */
  private readonly posVbo: WebGLBuffer; private readonly pos: Float32Array;
  private readonly data: Uint8Array; private readonly f32: Float32Array; private readonly i8: Int8Array;
  private disposed = false;
  constructor(readonly gl: WebGL2RenderingContext, readonly tpl: ModelTemplate) {
    this.data = new Uint8Array(tpl.data);
    this.f32 = new Float32Array(this.data.buffer, this.data.byteOffset, this.data.byteLength >> 2);
    this.i8 = new Int8Array(this.data.buffer, this.data.byteOffset, this.data.byteLength);
    this.vao = gl.createVertexArray()!; this.vbo = gl.createBuffer()!;
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo); gl.bufferData(gl.ARRAY_BUFFER, this.data, gl.DYNAMIC_DRAW);
    const S = VERTEX_STRIDE;
    this.pos = new Float32Array(tpl.vertexCount * 3);
    for (let i = 0; i < tpl.vertexCount; i++) { this.pos[i * 3] = this.f32[i * 9]; this.pos[i * 3 + 1] = this.f32[i * 9 + 1]; this.pos[i * 3 + 2] = this.f32[i * 9 + 2]; }
    this.posVbo = gl.createBuffer()!; this.bound = this.posVbo;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posVbo); gl.bufferData(gl.ARRAY_BUFFER, this.pos, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.BYTE, true, S, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, S, 16);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, S, 20);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 2, gl.FLOAT, false, S, 24);
    gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 2, gl.UNSIGNED_SHORT, false, S, 32);
    gl.bindVertexArray(null);
  }

  /**
   * Re-uploads vertex positions. `pose` = RS-axis vertex arrays (x east, y down, z north) of the whole model (rest pose when omitted);
   * `mat` = row-major 3x3 rotation applied in GL axes (x east, y up, z south) to positions and normals (projectile pitch, ground tilt);
   * `post` adjusts a GL-axis position in place (terrain contouring of animated locs).
   */
  /** Re-points the positions at the cached pose `key`; false when it is not cached (call upload with that key). */
  useCached(key: number, owner: PoseOwner = this): boolean { const b = cachedPose(owner, key); if (!b) return false; if (b !== this.bound) { bindPositions(this.gl, this.vao, b); this.bound = b; } return true; }
  /** `cacheKey`: store this pose for useCached (positions only: not with `mat` or an animated-alpha template). */
  /** `owner`: whose pose cache (default this instance; locs without terrain contouring share one per loc type / shape / rotation). */
  upload(pose?: Pose, mat?: ArrayLike<number>, post?: (out: number[], v: number) => void, faceAlpha?: ArrayLike<number>, cacheKey?: number, owner: PoseOwner = this) {
    const t = this.tpl, c = t.corner, base = t.base;
    const px = pose?.x ?? base.x, py = pose?.y ?? base.y, pz = pose?.z ?? base.z;
    const out = [0, 0, 0];
    for (let i = 0; i < c.length; i++) {
      const v = c[i], w = i * 9;
      let x = px[v], y = -py[v], z = -pz[v];
      if (mat) { const nx = mat[0] * x + mat[1] * y + mat[2] * z, ny = mat[3] * x + mat[4] * y + mat[5] * z, nz = mat[6] * x + mat[7] * y + mat[8] * z; x = nx; y = ny; z = nz; }
      if (post) { out[0] = x; out[1] = y; out[2] = z; post(out, v); x = out[0]; y = out[1]; z = out[2]; }
      const q = i * 3; this.pos[q] = x; this.pos[q + 1] = y; this.pos[q + 2] = z;
      if (mat) {
        const b = (w + 3) * 4, ox = t.data[b] << 24 >> 24, oy = t.data[b + 1] << 24 >> 24, oz = t.data[b + 2] << 24 >> 24;
        this.i8[b] = Math.round(mat[0] * ox + mat[1] * oy + mat[2] * oz); this.i8[b + 1] = Math.round(mat[3] * ox + mat[4] * oy + mat[5] * oz); this.i8[b + 2] = Math.round(mat[6] * ox + mat[7] * oy + mat[8] * oz);
      }
    }
    // the interleaved buffer holds normals and alpha: `this.data` mirrors it, so an animated-alpha pose re-uploads it only when a byte changed
    const fo = t.faceOf; let dirty = !!mat;
    if (fo) for (let o = 0; o < fo.length; o++) { const f = fo[o], tr = faceAlpha ? faceAlpha[f] : t.baseAlpha![f], a = tr === 0 ? 255 : 255 - tr; for (let k = 0; k < 3; k++) { const i = (o * 3 + k) * 36 + 19; if (this.data[i] !== a) { this.data[i] = a; dirty = true; } } }
    const gl = this.gl;
    if (cacheKey !== undefined && !mat && !fo) { const b = storePose(owner, cacheKey, this.pos); if (b) { bindPositions(gl, this.vao, b); this.bound = b; return; } }
    if (this.bound !== this.posVbo) { bindPositions(gl, this.vao, this.posVbo); this.bound = this.posVbo; }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posVbo); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.pos);
    if (dirty) { gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data); } // normals / alpha byte changed
  }

  /**
   * Animated-alpha templates (`faceOf` set) keep every face in one range whose alpha changes per frame, so that range is drawn in BOTH passes:
   * the world shader keeps alpha >= 0.999 fragments only in pass 0 and the rest only in pass 1, so a face that the sequence makes opaque
   * (e.g. Turmoil's lightning, spot animation 2226, whose frames switch the bolts from 255 to 0 transparency) is not discarded in both.
   */
  draw(pass: number) {
    const gl = this.gl, t = this.tpl;
    gl.bindVertexArray(this.vao);
    if (t.faceOf) { gl.drawArrays(gl.TRIANGLES, 0, t.vertexCount); return; }
    if (pass === 0) { if (t.opaqueCount) gl.drawArrays(gl.TRIANGLES, 0, t.opaqueCount); }
    else if (t.vertexCount > t.opaqueCount) gl.drawArrays(gl.TRIANGLES, t.opaqueCount, t.vertexCount - t.opaqueCount);
  }
  hasPass(pass: number) { return this.tpl.faceOf ? this.tpl.vertexCount > 0 : pass === 0 ? this.tpl.opaqueCount > 0 : this.tpl.vertexCount > this.tpl.opaqueCount; }

  free() { if (this.disposed) return; this.disposed = true; freePoses(this); this.gl.deleteVertexArray(this.vao); this.gl.deleteBuffer(this.vbo); this.gl.deleteBuffer(this.posVbo); }
}

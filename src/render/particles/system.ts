/**
 * Particle systems of static locs (623 GL particle path: kea emitter types, wh spawn, a.a update, cm draw). Emitter triangles come with the
 * map square meshes (scene/model.ts footer flag 2); every 20 ms game tick spawns particles at random points of the face, shoots them along
 * (face normal +- the emitter's yaw/pitch window) and integrates constant forces, colour / alpha / size ramps; the survivors are drawn as
 * depth-sorted camera-facing squares (SRC_ALPHA, no depth write, scene fog) with the emitter's material.
 * Units: the client works in 512 units per tile with 1/4096 fixed point; this file is in scene units (128 per tile, x east, y down, z north).
 */
import type { SceneCache } from '../../scene/region.ts';
import type { TextureAtlas } from '../textures.ts';
import { hostHidden } from '../../scene/roofs.ts';
import { decodeEmitter, decodeForce, type EmitterDef, type ForceDef } from './defs.ts';

const TICK_MS = 20, MAX_PARTICLES = 4096, ACTIVE_RANGE = 40 * 128;
const SPEED_K = 1 / (2097152 * 16384), SIZE_K = 1 / 16384;
const TWO_PI_16384 = (2 * Math.PI) / 16384;

interface Particle { x: number; y: number; z: number; dx: number; dy: number; dz: number; speed: number; life: number; age: number; size: number; r: number; g: number; b: number; a: number; sr: number; sg: number; sb: number; sa: number; }
interface Emitter { def: EmitterDef; tri: number[]; acc: number; ticks: number; particles: Particle[]; cx: number; cy: number; cz: number; owner: number; level: number; tile?: number; hidden: boolean;
  /** moving emitters (client wh of an au owned by an actor / spot animation / projectile): the triangle at the previous tick (wh.C) and the frame it was last refreshed */
  prev?: number[]; seen?: number; stopped?: boolean;
  /** wh.K: the three vertices coincide (a face the sequence scales away), no spawning; the trail restarts from the triangle when it reopens */
  collapsed?: boolean; }

const VERT = `#version 300 es
precision highp float;
// one instance per particle (centre, half size, colour, material: 24 bytes); the six billboard corners come from gl_VertexID and the camera's
// right / up axes, as the CPU path built them (corner order 0 1 2 0 2 3 of (-1,-1) (1,-1) (1,1) (-1,1))
layout(location=0) in vec3 a_center; layout(location=1) in float a_size; layout(location=2) in vec4 a_color; layout(location=3) in float a_mat;
uniform mat4 u_viewProj; uniform vec3 u_eye; uniform vec3 u_forward; uniform vec3 u_right; uniform vec3 u_up;
out vec2 v_uv; out vec4 v_color; out float v_mat; out float v_depth;
const vec2 C[4] = vec2[4](vec2(-1.0, -1.0), vec2(1.0, -1.0), vec2(1.0, 1.0), vec2(-1.0, 1.0));
const int Q[6] = int[6](0, 1, 2, 0, 2, 3);
void main() {
  vec2 c = C[Q[gl_VertexID]];
  vec3 pos = a_center + a_size * (c.x * u_right + c.y * u_up);
  v_uv = c * 0.5 + 0.5; v_color = a_color; v_mat = a_mat; v_depth = dot(pos - u_eye, u_forward); gl_Position = u_viewProj * vec4(pos, 1.0);
}`;
const FRAG = `#version 300 es
precision highp float; precision highp sampler2DArray;
in vec2 v_uv; in vec4 v_color; in float v_mat; in float v_depth;
uniform sampler2DArray u_tex; uniform sampler2D u_layerMap; uniform vec3 u_fogColor; uniform float u_fogNear, u_fogFar; uniform int u_fogCurve;
out vec4 o_color;
void main() {
  vec4 t = vec4(1.0);
  int id = int(v_mat + 0.5) - 1;
  if (id >= 0) { int layer = int(texelFetch(u_layerMap, ivec2(id, 0), 0).r + 0.5) - 1; if (layer < 0) discard; t = texture(u_tex, vec3(v_uv, float(layer))); }
  vec4 c = v_color * t;
  if (c.a <= 0.003) discard;
  float f = clamp((v_depth - u_fogNear) / max(u_fogFar - u_fogNear, 1.0), 0.0, 1.0);
  if (u_fogCurve == 1) f = f * f * (3.0 - 2.0 * f); else if (u_fogCurve == 2) f = (1.0 - exp(-4.0 * f)) / (1.0 - exp(-4.0));
  o_color = vec4(mix(c.rgb, u_fogColor, f), c.a);
}`;

const INSTANCE_BYTES = 24;
type SquareEmitters = readonly { type: number; tri: number[]; tile?: number }[];
export class ParticleSystem {
  private emitters: Emitter[] = [];
  private defs?: Promise<{ emitters: Map<number, EmitterDef>; forces: Map<number, ForceDef> }>;
  private readonly program: WebGLProgram;
  private readonly u: Record<string, WebGLUniformLocation | null> = {};
  private readonly vao: WebGLVertexArrayObject; private readonly vbo: WebGLBuffer;
  private buf = new ArrayBuffer(MAX_PARTICLES * INSTANCE_BYTES);
  private readonly f32 = new Float32Array(this.buf); private readonly u8 = new Uint8Array(this.buf);
  private lastTick = -1; private total = 0;
  stats = { emitters: 0, particles: 0, drawn: 0 };
  /** Particle detail 0 low .. 2 high (Options > Particles, ig.c / iq.K): an emitter whose definition asks for more detail (kea opcode 19, wh.a `y.y <= iq.K`) does not run. */
  detail = 2;

  constructor(private readonly gl: WebGL2RenderingContext, private readonly cache: SceneCache, private readonly atlas: TextureAtlas) {
    const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('particle shader: ' + gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram()!; gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('particle link: ' + gl.getProgramInfoLog(p));
    this.program = p;
    for (const n of ['u_viewProj', 'u_eye', 'u_forward', 'u_right', 'u_up', 'u_tex', 'u_layerMap', 'u_fogColor', 'u_fogNear', 'u_fogFar', 'u_fogCurve']) this.u[n] = gl.getUniformLocation(p, n);
    this.vao = gl.createVertexArray()!; this.vbo = gl.createBuffer()!;
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo); gl.bufferData(gl.ARRAY_BUFFER, this.buf.byteLength, gl.DYNAMIC_DRAW);
    const S = INSTANCE_BYTES;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, S, 0); gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, S, 12); gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, S, 16); gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, S, 20); gl.vertexAttribDivisor(3, 1);
    gl.bindVertexArray(null);
  }

  private load() {
    return this.defs ??= (async () => {
      const emitters = new Map<number, EmitterDef>(), forces = new Map<number, ForceDef>();
      try {
        for (const [id, b] of await this.cache.files(27, 0)) try { emitters.set(id, decodeEmitter(b)); } catch (e) { console.warn('emitter', id, e); }
        for (const [id, b] of await this.cache.files(27, 1)) try { forces.set(id, decodeForce(b)); } catch (e) { console.warn('force', id, e); }
      } catch (e) { console.warn('particle definitions', e); }
      return { emitters, forces };
    })();
  }

  private forces = new Map<number, ForceDef>();
  /** level-0 terrain height (scene y, down positive) at a scene x / z: particles below it die (client a.a, kea.c) */
  ground?: (x: number, z: number) => number;
  /** terrain height of `plane` (0..3) at a scene x / z, for the per-plane kill limits of ops 12 / 13 (client a.a: `i.b` = the tile's corner height) */
  planeHeight?: (plane: number, x: number, z: number) => number;
  /** the player's plane (host of moving emitters: actors, spot animations and projectiles are drawn on it) */
  private plane = 0;
  private loaded?: { emitters: Map<number, EmitterDef>; forces: Map<number, ForceDef> };
  private readonly moving = new Map<string, Emitter>();
  private frame = 0;

  /**
   * Moving emitters of animated models (client `au` systems of actors `ec`, projectiles `kh`, tile graphics `vr`): the owner calls this every
   * rendered frame with the emitter face of its posed, placed model in scene coordinates; `key` identifies the emitter (owner + emitter index).
   * A new key starts an emitter without warm-up (wh constructor); an emitter that is not refreshed in a frame stops spawning (wh.q) and is dropped
   * once its live particles have died (au.a: wh.t == 0). Spawn points lie between the previous tick's and the current triangle (wh.C / wh.n).
   */
  moveEmitter(key: string, type: number, tri: number[]) {
    const defs = this.loaded; if (!defs) { void this.load().then(d => { this.loaded = d; this.forces = d.forces; }); return; }
    let em = this.moving.get(key);
    if (!em || em.def !== defs.emitters.get(type)) {
      const def = defs.emitters.get(type); if (!def) return;
      if (em) this.total -= em.particles.length;
      em = { def, tri: tri.slice(), prev: tri.slice(), acc: Math.random() * 64, ticks: 0, particles: [], cx: 0, cy: 0, cz: 0, owner: -1, level: 0, hidden: false };
      this.moving.set(key, em); this.emitters.push(em);
      if (def.texture >= 0) void this.atlas.prepareIds([def.texture], 'particles:moving');
    }
    for (let i = 0; i < 9; i++) em.tri[i] = tri[i];
    const collapsed = tri[0] === tri[3] && tri[0] === tri[6] && tri[1] === tri[4] && tri[1] === tri[7] && tri[2] === tri[5] && tri[2] === tri[8];
    if (em.collapsed && !collapsed) for (let i = 0; i < 9; i++) em.prev![i] = tri[i];
    em.collapsed = collapsed;
    em.cx = (tri[0] + tri[3] + tri[6]) / 3; em.cy = (tri[1] + tri[4] + tri[7]) / 3; em.cz = (tri[2] + tri[5] + tri[8]) / 3;
    em.seen = this.frame; em.stopped = false;
  }
  /** Ends a frame of moveEmitter calls: emitters not refreshed since the previous call stop spawning. */
  endMovingFrame() {
    for (const [k, em] of this.moving) if (em.seen !== this.frame) { em.stopped = true; if (!em.particles.length) { this.moving.delete(k); const i = this.emitters.indexOf(em); if (i >= 0) this.emitters.splice(i, 1); } }
    this.frame++;
  }
  /** Registers the emitters of a map square batch (replacing the previous set of the same `owner`). */
  async setSquare(owner: number, list: SquareEmitters | undefined, level = 0) {
    this.removeSquare(owner);
    if (list?.length) await this.addEmitters(owner, list, level);
  }
  /** Replaces the emitters hosted on one tile (roofs.ts tileKey) of a square batch: its loc changed. */
  async setTile(owner: number, tile: number, list: SquareEmitters, level = 0) {
    if (!list.length && !this.emitters.some(e => e.owner === owner && e.tile === tile)) return;
    await this.load(); // after a setSquare still waiting for the definitions
    this.drop(e => e.owner === owner && e.tile === tile);
    await this.addEmitters(owner, list, level);
  }
  private async addEmitters(owner: number, list: SquareEmitters, level: number) {
    const { emitters, forces } = await this.load(); this.forces = forces;
    for (const e of list) {
      const def = emitters.get(e.type); if (!def) continue;
      const t = e.tri;
      const em: Emitter = { def, tri: t, acc: Math.random() * 64, ticks: 0, particles: [], cx: (t[0] + t[3] + t[6]) / 3, cy: (t[1] + t[4] + t[7]) / 3, cz: (t[2] + t[5] + t[8]) / 3, owner, level, tile: e.tile, hidden: false };
      for (let i = 0; i < Math.min(def.warmup, 600); i++) this.stepEmitter(em);
      this.emitters.push(em);
    }
    const ids = this.emitters.filter(e => e.owner === owner && e.def.texture >= 0).map(e => e.def.texture);
    if (ids.length) void this.atlas.prepareIds(ids, 'particles:' + owner);
  }
  private drop(gone: (e: Emitter) => boolean) { this.emitters = this.emitters.filter(e => { if (!gone(e)) return true; this.total -= e.particles.length; return false; }); }
  removeSquare(owner: number) { this.drop(e => e.owner === owner); this.atlas.release('particles:' + owner); }
  clear() { for (const o of new Set(this.emitters.map(e => e.owner))) this.atlas.release('particles:' + o); this.drop(() => true); this.moving.clear(); }

  /** Host visibility (roof removal): an emitter of a plane above `plane` on a hidden roof tile is dropped with its live particles and restarts (warm-up) when the roof returns. */
  setRoofState(plane: number, hiddenTiles: ReadonlySet<number> | undefined) {
    this.plane = plane;
    for (const em of this.emitters) {
      const hide = hostHidden(em.level, plane, em.tile, hiddenTiles);
      if (hide === em.hidden) continue;
      em.hidden = hide;
      if (hide) { this.total -= em.particles.length; em.particles = []; }
      else { em.acc = Math.random() * 64; em.ticks = 0; for (let i = 0; i < Math.min(em.def.warmup, 600); i++) this.stepEmitter(em); }
    }
  }

  private spawn(em: Emitter, n: number) {
    const d = em.def, t = em.tri;
    for (let k = 0; k < n && this.total < MAX_PARTICLES; k++) {
      let f2 = Math.random(), f3 = Math.random(); if (f2 + f3 > 1) { f2 = 1 - f2; f3 = 1 - f3; }
      let x = t[0] + f2 * (t[3] - t[0]) + f3 * (t[6] - t[0]), y = t[1] + f2 * (t[4] - t[1]) + f3 * (t[7] - t[1]), z = t[2] + f2 * (t[5] - t[2]) + f3 * (t[8] - t[2]);
      const q = em.prev;
      if (q) { // wh: per axis a random point between the same barycentric point of the previous tick's triangle and the current one
        const qx = q[0] + f2 * (q[3] - q[0]) + f3 * (q[6] - q[0]), qy = q[1] + f2 * (q[4] - q[1]) + f3 * (q[7] - q[1]), qz = q[2] + f2 * (q[5] - q[2]) + f3 * (q[8] - q[2]);
        x = qx + Math.random() * (x - qx); y = qy + Math.random() * (y - qy); z = qz + Math.random() * (z - qz);
      }
      // face normal (halved into range, then normalised to 32767)
      let nx = (t[4] - t[1]) * (t[8] - t[2]) - (t[7] - t[1]) * (t[5] - t[2]), ny = (t[5] - t[2]) * (t[6] - t[0]) - (t[8] - t[2]) * (t[3] - t[0]), nz = (t[3] - t[0]) * (t[7] - t[1]) - (t[6] - t[0]) * (t[4] - t[1]);
      const nl = Math.hypot(nx, ny, nz) || 1; nx = nx / nl * 32767; ny = ny / nl * 32767; nz = nz / nl * 32767;
      let dx = nx, dy = ny, dz = nz;
      if (!(d.yawMax <= 0 && d.pitchMax <= 0)) {
        const n5 = Math.trunc(Math.atan2(nz, nx) * 2607.5946), n4 = Math.trunc(Math.atan2(ny, Math.hypot(nx, nz)) * 2607.5946);
        const D = d.yawMax - d.yawMin, J = n5 + d.yawMin - (D >> 1), F = d.pitchMax - d.pitchMin, E = n4 + d.pitchMin - (F >> 1);
        const yaw = (J + Math.trunc(Math.random() * D)) & 0x3fff, pitch = (E + Math.trunc(F * Math.random())) & 0x1fff;
        const sp = Math.sin(pitch * TWO_PI_16384);
        dx = Math.cos(yaw * TWO_PI_16384) * sp * 32768; dy = -Math.cos(pitch * TWO_PI_16384) * 32768; dz = Math.sin(yaw * TWO_PI_16384) * sp * 32768;
      }
      const ch = (c: number, s: number) => (c >>> s) & 255, mix = (a: number, b: number, r: number) => a + (b - a) * r;
      const r0 = Math.random(), rs = d.independentChannels ? [Math.random(), Math.random(), Math.random(), Math.random()] : [r0, r0, r0, r0];
      const sa = mix(ch(d.colorMin, 24), ch(d.colorMax, 24), rs[0]), sr = mix(ch(d.colorMin, 16), ch(d.colorMax, 16), rs[1]), sg = mix(ch(d.colorMin, 8), ch(d.colorMax, 8), rs[2]), sb = mix(ch(d.colorMin, 0), ch(d.colorMax, 0), rs[3]);
      const life = d.lifeMin + Math.trunc(Math.random() * (d.lifeMax - d.lifeMin));
      em.particles.push({ x, y, z, dx, dy, dz, speed: d.speedMin + Math.random() * (d.speedMax - d.speedMin), life, age: 0, size: d.sizeMin + Math.random() * (d.sizeMax - d.sizeMin), r: sr, g: sg, b: sb, a: sa, sr, sg, sb, sa });
      this.total++;
    }
  }

  private stepEmitter(em: Emitter) {
    const d = em.def, ticks = em.ticks++;
    let on = !em.stopped && !em.collapsed;
    if (on && d.window) { const w = d.window; let t = ticks; if (w.period !== 65535 && w.period !== -1) { if (w.repeat || w.period >= t) t %= Math.max(1, w.period); else on = false; } if (on) on = w.active ? t < w.from : t >= w.from; }
    if (on) {
      em.acc += Math.trunc(Math.random() * (d.rateMax - d.rateMin) + d.rateMin);
      if (em.acc > 63) { const n = em.acc >> 6; em.acc &= 63; this.spawn(em, n); }
    }
    const lifeMax = Math.max(1, d.lifeMax), bb = Math.max(1, lifeMax * d.colorPct / 100), F = Math.max(1, lifeMax * d.alphaPct / 100), ob = Math.max(1, lifeMax * d.speedPct / 100), X = Math.max(1, lifeMax * d.sizePct / 100);
    const ec = d.endColor, endA = ec >>> 24, endR = (ec >>> 16) & 255, endG = (ec >>> 8) & 255, endB = ec & 255;
    const midC = (a: number, b: number, s: number) => (((a >>> s) & 255) + ((b >>> s) & 255)) / 2;
    const forces: ForceDef[] = d.forces.map(i => this.forces.get(i)).filter((f): f is ForceDef => !!f && f.kind === 2);
    const list = em.particles; let w = 0;
    const ground = d.groundKill ? this.ground : undefined;
    // a.a, kea.k (ops 12 / 13 > -2): -1 = below the floor of the emitter's own plane / above the floor of the plane above (8 tiles above the top plane)
    const ph = this.planeHeight, limits = ph && (d.floorPlane > -2 || d.ceilingPlane > -2), own = em.prev ? this.plane : em.level;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (++p.age >= p.life) { this.total--; continue; }
      if (ec !== 0 && p.age <= bb) { const k = Math.min(p.age, bb) / bb; p.r = p.sr + (endR - midC(d.colorMin, d.colorMax, 16)) * k; p.g = p.sg + (endG - midC(d.colorMin, d.colorMax, 8)) * k; p.b = p.sb + (endB - midC(d.colorMin, d.colorMax, 0)) * k; }
      if (ec !== 0 && p.age <= F) p.a = p.sa + (endA - midC(d.colorMin, d.colorMax, 24)) * (Math.min(p.age, F) / F);
      if (d.endSpeed !== -1 && p.age <= ob) p.speed += (d.endSpeed - (d.speedMin + d.speedMax) / 2) / ob;
      if (d.endSize !== -1 && p.age <= X) p.size += (d.endSize - d.sizeMin - (d.sizeMax - d.sizeMin) / 2) / X;
      for (const f of forces) { p.dx += f.x; p.dy += f.y; p.dz += f.z; }
      if (d.drag) p.speed = ParticleSystem.drag(d.drag, p.speed, p.x - em.cx, p.y - em.cy, p.z - em.cz);
      const k = p.speed * SPEED_K;
      p.x += p.dx * k; p.y += p.dy * k; p.z += p.dz * k;
      if (limits && this.outsidePlanes(d, own, p, ph!)) { this.total--; continue; }
      if (ground && p.y > ground(p.x, p.z)) { this.total--; continue; } // a.a: below the level-0 ground (kea.c) = removed
      list[w++] = p;
    }
    list.length = w;
    if (em.prev) for (let i = 0; i < 9; i++) em.prev[i] = em.tri[i];
  }

  private outsidePlanes(d: EmitterDef, own: number, p: Particle, ph: (plane: number, x: number, z: number) => number) {
    const floor = ph(own, p.x, p.z), above = own < 3 ? ph(own + 1, p.x, p.z) : floor - 8 * 128;
    if (d.floorPlane === -1 && p.y > floor) return true;
    if (d.floorPlane >= 0 && p.y > ph(d.floorPlane, p.x, p.z)) return true;
    if (d.ceilingPlane === -1 && p.y < above) return true;
    if (d.ceilingPlane >= 0 && d.ceilingPlane < 3 && p.y < ph(d.ceilingPlane + 1, p.x, p.z)) return true;
    return false;
  }

  /** Advances the simulation to `timeMs` (20 ms ticks); emitters farther than 40 tiles from the eye are paused. */
  update(timeMs: number, eye: [number, number, number]) {
    const tick = Math.floor(timeMs / TICK_MS);
    if (this.lastTick < 0) this.lastTick = tick;
    const steps = Math.min(tick - this.lastTick, 6); this.lastTick = tick;
    if (steps <= 0) return;
    const ex = eye[0], ez = -eye[2];
    for (const em of this.emitters) {
      if (em.def.minDetail > this.detail) { if (em.particles.length) { this.total -= em.particles.length; em.particles = []; } continue; }
      if (em.hidden || Math.hypot(em.cx - ex, em.cz - ez) > ACTIVE_RANGE) continue;
      for (let s = 0; s < steps; s++) this.stepEmitter(em);
    }
  }

  /**
   * Drag of kea op 4 (a.a): the speed loses a share that grows with the distance from the emitter face's centre. The client measures in its
   * own units (4 per scene unit): mode 1 takes (distance >> 2) * k / 2^18 per tick, mode 2 distance^2 * k / 2^28.
   */
  static drag(d: { mode: number; k: number }, speed: number, x: number, y: number, z: number): number {
    const sq = x * x + y * y + z * z;
    if (d.mode === 1) return speed - speed * d.k * Math.floor(Math.sqrt(sq)) / 262144;
    if (d.mode === 2) return speed - speed * d.k * (16 * sq) / 268435456;
    return speed;
  }

  /**
   * Colour scale of an emitter's particles under the GL state cm.a draws them with: lighting stays enabled with lights 0 and 1 disabled, so the
   * colour is the light-model ambient (kga.k: sun colour x kga.mf) times the vertex colour (glColorMaterial AMBIENT_AND_DIFFUSE); mf is the scene
   * ambient (vi.I) when the emitter keeps kea.Q (mca.E) and 1.0 after op 32. Material shader 6 (cv: sparkles, flames) turns lighting off
   * (kga.a(true, true) -> kg), leaving the plain vertex colour.
   */
  static lightScale(def: EmitterDef, shaderId: number | undefined, light: { sun: [number, number, number]; ambient: number } | undefined): [number, number, number] {
    if (!light || shaderId === 6) return [1, 1, 1];
    const a = def.sceneAmbient ? light.ambient : 1;
    return [Math.min(1, light.sun[0] * a), Math.min(1, light.sun[1] * a), Math.min(1, light.sun[2] * a)];
  }

  draw(viewProj: Float32Array, view: Float32Array, eye: [number, number, number], forward: [number, number, number], fog: { color: [number, number, number]; near: number; far: number; curve?: number }, light?: { sun: [number, number, number]; ambient: number }) {
    const gl = this.gl, rx = view[0], ry = view[4], rz = view[8], ux = view[1], uy = view[5], uz = view[9];
    const items: { p: Particle; depth: number; mat: number; k: [number, number, number] }[] = [];
    let live = 0;
    const mats = (this.atlas as { materials?: { get(id: number): { shaderId: number } | undefined } }).materials;
    for (const em of this.emitters) {
      if (!em.particles.length) continue;
      const tex = em.def.texture, k = ParticleSystem.lightScale(em.def, tex >= 0 ? mats?.get(tex)?.shaderId : undefined, light);
      for (const p of em.particles) {
        live++;
        const gx = p.x, gy = -p.y, gz = -p.z, depth = (gx - eye[0]) * forward[0] + (gy - eye[1]) * forward[1] + (gz - eye[2]) * forward[2];
        if (depth > 0) items.push({ p, depth, mat: tex >= 0 ? tex + 1 : 0, k });
      }
    }
    this.stats = { emitters: this.emitters.length, particles: live, drawn: items.length };
    if (!items.length) return;
    items.sort((a, b) => b.depth - a.depth);
    const f = this.f32, u8 = this.u8; // views of `buf`, made once
    let o = 0;
    for (const it of items) { // one 24-byte instance per particle (was six 28-byte vertices)
      const p = it.p, w = o * 6, b = o * INSTANCE_BYTES + 16;
      const k = it.k, ca = Math.max(0, Math.min(255, p.a));
      f[w] = p.x; f[w + 1] = -p.y; f[w + 2] = -p.z; f[w + 3] = Math.max(0, p.size) * SIZE_K;
      u8[b] = Math.max(0, Math.min(255, p.r)) * k[0]; u8[b + 1] = Math.max(0, Math.min(255, p.g)) * k[1]; u8[b + 2] = Math.max(0, Math.min(255, p.b)) * k[2]; u8[b + 3] = ca;
      f[w + 5] = it.mat; o++;
    }
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(this.u.u_viewProj, false, viewProj);
    gl.uniform3f(this.u.u_eye, eye[0], eye[1], eye[2]); gl.uniform3f(this.u.u_forward, forward[0], forward[1], forward[2]);
    gl.uniform3f(this.u.u_right, rx, ry, rz); gl.uniform3f(this.u.u_up, ux, uy, uz);
    gl.uniform3f(this.u.u_fogColor, fog.color[0], fog.color[1], fog.color[2]); gl.uniform1f(this.u.u_fogNear, fog.near); gl.uniform1f(this.u.u_fogFar, fog.far); gl.uniform1i(this.u.u_fogCurve, fog.curve ?? 0);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.atlas.texture); gl.uniform1i(this.u.u_tex, 0);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.atlas.mapTexture); gl.uniform1i(this.u.u_layerMap, 3);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo); gl.bufferSubData(gl.ARRAY_BUFFER, 0, u8, 0, o * INSTANCE_BYTES);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(false); gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, o);
    gl.depthMask(true); gl.enable(gl.CULL_FACE); gl.bindVertexArray(null);
  }
}

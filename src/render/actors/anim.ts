/**
 * Revision-623 animations: sequence definitions (archive 20, class `wt`), frame sets (archive 0: group = frame map,
 * file = frame), frame bases (archive 1) and BAS render-animation sets (archive 2 group 32).
 * Formats follow 2010scape-tsps rs/config/seqtype, rs/model/seq (BSD 2-Clause, Copyright (c) 2022-2026 dennisdev, xrsps),
 * which decode the 623 cache; the 623 frame variant (leading byte, >>2 / >>4 scaling) is the revision >= 610 branch.
 */
import type { SceneCache } from '../../scene/region.ts';
import { SceneReader } from '../../scene/binary.ts';
import type { DecodedModel } from '../../scene/model.ts';

const ORIGIN = 0, TRANSLATE = 1, ROTATE = 2, SCALE = 3, ALPHA = 5;

/** leftHand / rightHand: client wt.w (op 6) / wt.t (op 7): -1 none, 65535 hide the shield / weapon, else the item id worn instead while the sequence plays */
export interface Seq { id: number; frameLengths: number[]; frameIds: number[]; loopOffset: number; maxLoops: number; leftHand: number; rightHand: number;
  /** op 5 (wt.i): animation priority, default 5; op 9 (wt.k) / op 10 (wt.v): movement / stand precedence (-1 = default); op 11 (wt.n): replay mode, default 2 (1 restart, 2 reset loop count, 0 ignore) */
  priority: number; walkPrecedence: number; standPrecedence: number; replayMode: number;
  /** Per-frame sound entries (wt.r, op 13): [packed id<<8|repeat<<5|range, alternative ids...] or null; consumed by src/audio/frameSound.ts */
  sounds?: (number[] | null)[]; /** op 18 (wt.d): Vorbis (archive 14) samples instead of synthesised effects */ soundVorbis?: boolean;
  /** op 19 (wt.F): per-frame volume (255 default) */ soundVolume?: number[]; /** op 20 (wt.B/wt.A): per-frame random playback-rate range (256 default) */ soundRateMin?: number[]; soundRateMax?: number[]; }
export interface Base { count: number; types: number[]; labels: number[][]; }
export interface Frame { base: Base; groups: number[]; x: number[]; y: number[]; z: number[]; resetOrigin: number[]; }
/** Render animation (client `tl`, cache 2/32). `hpBar` / `timerBar` = sprite group ids (opcodes 43 / 44, tl.r / tl.j), `height` = overhead height override (opcode 45, tl.G); -1 = none. */
export interface Bas { idle: number; walk: number; run: number; hpBar: number; timerBar: number; height: number; }

export function decodeSeq(id: number, data: Uint8Array): Seq {
  const r = new SceneReader(data);
  const s: Seq = { id, frameLengths: [], frameIds: [], loopOffset: -1, maxLoops: 99, leftHand: -1, rightHand: -1, priority: 5, walkPrecedence: -1, standPrecedence: -1, replayMode: 2 };
  for (;;) {
    const op = r.u8(); if (!op) break;
    if (op === 1) {
      const n = r.u16(); s.frameLengths = []; s.frameIds = [];
      for (let i = 0; i < n; i++) s.frameLengths.push(r.u16());
      for (let i = 0; i < n; i++) s.frameIds.push(r.u16());
      for (let i = 0; i < n; i++) s.frameIds[i] += r.u16() << 16;
    } else if (op === 2) s.loopOffset = r.u16();
    else if (op === 3) r.take(r.u8());
    else if (op === 5) s.priority = r.u8();
    else if (op === 9) s.walkPrecedence = r.u8();
    else if (op === 10) s.standPrecedence = r.u8();
    else if (op === 11) s.replayMode = r.u8();
    else if (op === 6) s.leftHand = r.u16();
    else if (op === 7) s.rightHand = r.u16();
    else if (op === 8) s.maxLoops = r.u8();
    else if (op === 12) r.take(r.u8() * 4);
    else if (op === 13) {
      const n = r.u16(); s.sounds = [];
      for (let i = 0; i < n; i++) {
        const k = r.u8();
        if (k > 0) { const e = [(r.u8() << 16) | (r.u8() << 8) | r.u8()]; for (let j = 1; j < k; j++) e.push(r.u16()); s.sounds.push(e); } else s.sounds.push(null);
      }
    }
    else if (op === 18) s.soundVorbis = true;
    else if (op === 14 || op === 15 || op === 16) { /* flags */ }
    else if (op === 19) { const n = s.sounds?.length ?? 0; if (!s.soundVolume) s.soundVolume = new Array(n).fill(255); const f = r.u8(); s.soundVolume[f] = r.u8(); }
    else if (op === 20) {
      const n = s.sounds?.length ?? 0;
      if (!s.soundRateMin || !s.soundRateMax) { s.soundRateMin = new Array(n).fill(256); s.soundRateMax = new Array(n).fill(256); }
      const f = r.u8(); s.soundRateMin[f] = r.u16(); s.soundRateMax[f] = r.u16();
    }
    else throw new Error(`seq ${id}: opcode ${op}`);
  }
  return s;
}

function decodeBase(data: Uint8Array): Base {
  const r = new SceneReader(data), count = r.u8();
  const types: number[] = [];
  for (let i = 0; i < count; i++) { let t = r.u8(); if (t === 6) t = ROTATE; types.push(t); }
  r.take(count); // transformActor flags (rev >= 481)
  r.take(count * 2); // masks (rev >= 530)
  const sizes: number[] = []; for (let i = 0; i < count; i++) sizes.push(r.u8());
  const labels = sizes.map(n => { const l: number[] = []; for (let j = 0; j < n; j++) l.push(r.u8()); return l; });
  return { count, types, labels };
}

function decodeFrame(base: Base, data: Uint8Array): Frame {
  const r = new SceneReader(data); r.u8(); r.u16(); const count = r.u8();
  const flags = r.take(count); const d = new SceneReader(data); d.pos = r.pos;
  const f: Frame = { base, groups: [], x: [], y: [], z: [], resetOrigin: [] };
  let resetGroup = -1, lastReset = -1;
  const sm = () => d.signedSmart();
  for (let i = 0; i < count; i++) {
    const type = base.types[i];
    if (type === ORIGIN) resetGroup = i;
    const flag = flags[i]; if (!flag) continue;
    if (type === ORIGIN) lastReset = i;
    const def = type === SCALE || type === 10 ? 128 : 0;
    let x = flag & 1 ? sm() : def, y = flag & 2 ? sm() : def, z = flag & 4 ? sm() : def;
    if (type === ORIGIN || type === TRANSLATE) { x >>= 2; y >>= 2; z >>= 2; } else if (type === ROTATE) { x >>= 4; y >>= 4; z >>= 4; }
    let reset = -1;
    if (type === TRANSLATE || type === ROTATE || type === SCALE) { if (resetGroup > lastReset) { reset = resetGroup; lastReset = resetGroup; } }
    f.groups.push(i); f.x.push(x); f.y.push(y); f.z.push(z); f.resetOrigin.push(reset);
  }
  return f;
}

export class Animations {
  private seqs = new Map<number, Promise<Seq | undefined>>();
  private bases = new Map<number, Promise<Base | undefined>>();
  private frameMaps = new Map<number, Promise<Map<number, Frame> | undefined>>();
  private bas = new Map<number, Promise<Bas | undefined>>();
  private frameSync = new Map<number, Map<number, Frame>>();
  private seqSync = new Map<number, Seq>();
  constructor(private readonly cache: SceneCache) {}

  seq(id: number) {
    let p = this.seqs.get(id);
    if (!p) { p = (async () => { try { const d = (await this.cache.files(20, id >>> 7)).get(id & 127); return d ? decodeSeq(id, d) : undefined; } catch (e) { console.warn('seq', id, e); return undefined; } })(); this.seqs.set(id, p); }
    return p;
  }
  private base(id: number) {
    let p = this.bases.get(id);
    if (!p) { p = (async () => { const d = (await this.cache.files(1, id)).get(0); return d ? decodeBase(d) : undefined; })(); this.bases.set(id, p); }
    return p;
  }
  private frameMap(id: number) {
    let p = this.frameMaps.get(id);
    if (!p) {
      p = (async () => {
        try {
          const files = await this.cache.files(0, id), out = new Map<number, Frame>();
          for (const [fid, data] of files) {
            const baseId = (data[1] << 8) | data[2]; const base = await this.base(baseId); if (!base) continue;
            out.set(fid, decodeFrame(base, data));
          }
          this.frameSync.set(id, out); return out;
        } catch (e) { console.warn('frames', id, e); return undefined; }
      })();
      this.frameMaps.set(id, p);
    }
    return p;
  }
  /** Loads a sequence and its frame sets; afterwards `frame()`/`seqSync()` are synchronous. */
  async ensure(id: number): Promise<Seq | undefined> {
    if (id < 0) return undefined;
    const s = await this.seq(id); if (!s) return undefined;
    await Promise.all([...new Set(s.frameIds.map(f => f >>> 16))].map(m => this.frameMap(m)));
    this.seqSync.set(id, s);
    return s;
  }
  seqIfLoaded(id: number) { return this.seqSync.get(id); }
  frame(frameId: number): Frame | undefined { return this.frameSync.get(frameId >>> 16)?.get(frameId & 0xffff); }
  basFor(id: number): Promise<Bas | undefined> {
    let p = this.bas.get(id);
    if (!p) {
      p = (async () => {
        try {
          const d = (await this.cache.files(2, 32)).get(id); if (!d) return undefined;
          const r = new SceneReader(d); const b: Bas = { idle: -1, walk: -1, run: -1, hpBar: -1, timerBar: -1, height: -1 };
          const opt = (v: number) => (v === 0xffff ? -1 : v);
          for (;;) {
            const op = r.u8(); if (!op) break;
            if (op === 1) { b.idle = opt(r.u16()); b.walk = opt(r.u16()); }
            else if (op >= 2 && op <= 9) { const v = opt(r.u16()); if (op === 6) b.run = v; }
            else if (op === 26) r.take(2); else if (op === 27) r.take(13); else if (op === 29 || op === 31 || op === 34 || op === 37 || op === 53) { if (op !== 53) r.u8(); }
            else if (op === 43) b.hpBar = r.u16(); else if (op === 44) b.timerBar = r.u16(); else if (op === 45) b.height = r.u16();
            else if (op === 30 || op === 32 || op === 33 || op === 35 || op === 36 || (op >= 38 && op <= 51)) r.u16();
            else if (op === 52) r.take(r.u8() * 3); else if (op === 54) r.take(2); else if (op === 55) r.take(3); else if (op === 56) r.take(7);
            else break; // unknown tail: the leading idle/walk/run fields are all that is used
          }
          return b;
        } catch { return undefined; }
      })();
      this.bas.set(id, p);
    }
    return p;
  }
}

/** Frame index and cycle-accurate position for a sequence at `elapsedMs` (20 ms client cycles). looping=false clamps on the last frame. */
export function seqFrameAt(s: Seq, elapsedMs: number, looping: boolean): { frame: number; done: boolean; loop: number } {
  const n = s.frameIds.length; if (!n) return { frame: 0, done: true, loop: 0 };
  let cycles = Math.floor(elapsedMs / 20); const total = s.frameLengths.reduce((a, b) => a + Math.max(b, 1), 0);
  let done = false, loop = 0;
  if (cycles >= total) { if (looping) { loop = Math.floor(cycles / total); cycles %= total; } else { cycles = total - 1; done = true; } }
  let f = 0;
  while (f < n - 1 && cycles >= Math.max(s.frameLengths[f], 1)) { cycles -= Math.max(s.frameLengths[f], 1); f++; }
  return { frame: f, done, loop };
}

/**
 * Server (action) animation timeline, ported from the client's per-cycle advance (il.java: `++vc; if (z[yb] < vc) { ++yb; vc = 1 }`,
 * then at the end `yb -= loopOffset; if (++loops >= maxLoops || yb out of range) stop`). `loopOffset` is the number of trailing frames
 * (n - loopOffset = restart frame; -1 or 0 = no loop), `maxLoops` the number of passes (the first pass counts). Cycles are 20 ms.
 */
function frameCycles(s: Seq, f: number) { return Math.max(s.frameLengths[f] ?? 0, 1); }
function loopStart(s: Seq): number { const n = s.frameIds.length, r = n - s.loopOffset; return s.loopOffset > 0 && r >= 0 && r < n ? r : -1; }
/** Cycles of the whole first pass, of one loop pass (0 = the sequence cannot loop) and the total before the action stops. */
export function actionCycles(s: Seq): { first: number; loop: number; total: number } {
  const n = s.frameIds.length; let first = 0; for (let f = 0; f < n; f++) first += frameCycles(s, f);
  const r = loopStart(s); let loop = 0; if (r >= 0) for (let f = r; f < n; f++) loop += frameCycles(s, f);
  return { first, loop, total: loop > 0 ? first + Math.max(0, s.maxLoops - 1) * loop : first };
}
/** Frame of an action sequence `elapsedMs` after it started (past the delay); `done` once the client would clear it. `loop` = completed loop passes. */
export function actionFrameAt(s: Seq, elapsedMs: number): { frame: number; done: boolean; loop: number } {
  const n = s.frameIds.length; if (!n) return { frame: 0, done: true, loop: 0 };
  const c = actionCycles(s); let cycles = Math.floor(Math.max(0, elapsedMs) / 20), loops = 0, base = 0;
  if (cycles >= c.total) return { frame: n - 1, done: true, loop: Math.max(0, Math.min(s.maxLoops, c.loop > 0 ? s.maxLoops : 1) - 1) };
  if (cycles >= c.first) { cycles -= c.first; loops = 1 + Math.floor(cycles / c.loop); cycles %= c.loop; base = loopStart(s); }
  let f = base;
  while (f < n - 1 && cycles >= frameCycles(s, f)) { cycles -= frameCycles(s, f); f++; }
  return { frame: f, done: false, loop: loops };
}
/**
 * A server animation id arrives for an actor already playing the same id (client jfa.a): replay mode 1 restarts it (frame 0, loops 0,
 * new delay), mode 2 (default) only resets the loop counter - the frame keeps advancing, mode 0 ignores it. Returns the new start
 * time in ms, or null to keep the running one. A sequence that already stopped is simply started again by the caller.
 */
export function replayStart(s: Seq, start: number, now: number, delayCycles: number): number | null {
  if (s.replayMode === 1) return now + delayCycles * 20;
  if (s.replayMode !== 2) return null;
  const c = actionCycles(s), cycles = Math.floor(Math.max(0, now - start) / 20);
  if (cycles < c.first || c.loop <= 0) return null;
  const k = 1 + Math.floor((cycles - c.first) / c.loop);
  return start + k * c.loop * 20;
}

/** Poses a skinned model: returns new vertex arrays (RS units) after applying one frame (transform0, rev-623 integer rotation). */
/** Face groups of a model (face skin value -> face indices), the label sets transform type 5 (face transparency) works on. */
export function faceLabelsOf(model: DecodedModel): number[][] {
  const out: number[][] = [], skins = model.faceSkins; if (!skins) return out;
  for (let f = 0; f < skins.length; f++) { const s = skins[f] & 255; if (s === 255) continue; (out[s] ??= []).push(f); }
  return out;
}
/** True when a frame carries a face-transparency group (client daa.a type 5). */
export function frameHasAlpha(frame: Frame): boolean { for (const g of frame.groups) if (frame.base.types[g] === ALPHA) return true; return false; }

/** Face transparency state posed alongside the vertices: `alpha` (0 opaque .. 255 clear, the model's own byte) is reset to `base` then animated. */
export interface AlphaPose { base: ArrayLike<number>; faceLabels: number[][]; alpha: Uint8Array }

export function poseModel(model: DecodedModel, frame: Frame, labelsOf: number[][], out: { x: Int32Array; y: Int32Array; z: Int32Array }, ap?: AlphaPose) {
  if (ap) for (let f = 0; f < ap.alpha.length; f++) ap.alpha[f] = ap.base[f] & 255;
  out.x.set(model.x); out.y.set(model.y); out.z.set(model.z);
  let ox = 0, oy = 0, oz = 0;
  const { x: X, y: Y, z: Z } = out;
  const transform = (type: number, labels: number[], tx: number, ty: number, tz: number) => {
    if (type === ORIGIN) {
      let n = 0, sx = 0, sy = 0, sz = 0;
      for (const l of labels) for (const v of labelsOf[l] ?? []) { sx += X[v]; sy += Y[v]; sz += Z[v]; n++; }
      if (n) { ox = tx + ((sx / n) | 0); oy = ty + ((sy / n) | 0); oz = tz + ((sz / n) | 0); } else { ox = tx; oy = ty; oz = tz; }
    } else if (type === TRANSLATE) {
      for (const l of labels) for (const v of labelsOf[l] ?? []) { X[v] += tx; Y[v] += ty; Z[v] += tz; }
    } else if (type === ROTATE) {
      const ax = (tx & 255) * 8, ay = (ty & 255) * 8, az = (tz & 255) * 8;
      const S = (a: number) => Math.sin(a * Math.PI / 1024) * 65536, C = (a: number) => Math.cos(a * Math.PI / 1024) * 65536;
      for (const l of labels) for (const v of labelsOf[l] ?? []) {
        let x = X[v] - ox, y = Y[v] - oy, z = Z[v] - oz;
        if (az) { const s = S(az), c = C(az); const t = (s * y + c * x) / 65536; y = (c * y - s * x) / 65536; x = t; }
        if (ax) { const s = S(ax), c = C(ax); const t = (c * y - s * z) / 65536; z = (s * y + c * z) / 65536; y = t; }
        if (ay) { const s = S(ay), c = C(ay); const t = (s * z + c * x) / 65536; z = (c * z - s * x) / 65536; x = t; }
        X[v] = Math.trunc(x + ox); Y[v] = Math.trunc(y + oy); Z[v] = Math.trunc(z + oz);
      }
    } else if (type === ALPHA) {
      // client daa.a: transparency byte += x * 8, clamped to 0..255, over the faces of each face label
      if (ap) for (const l of labels) for (const f of ap.faceLabels[l] ?? []) ap.alpha[f] = Math.max(0, Math.min(255, ap.alpha[f] + tx * 8));
    } else if (type === SCALE) {
      for (const l of labels) for (const v of labelsOf[l] ?? []) {
        X[v] = Math.trunc((X[v] - ox) * tx / 128 + ox); Y[v] = Math.trunc((Y[v] - oy) * ty / 128 + oy); Z[v] = Math.trunc((Z[v] - oz) * tz / 128 + oz);
      }
    }
  };
  for (let i = 0; i < frame.groups.length; i++) {
    const g = frame.groups[i];
    if (frame.resetOrigin[i] !== -1) transform(ORIGIN, frame.base.labels[frame.resetOrigin[i]], 0, 0, 0);
    transform(frame.base.types[g], frame.base.labels[g], frame.x[i], frame.y[i], frame.z[i]);
  }
}

/** vertex skin value -> vertex indices (255 = unskinned) */
export function skinLabels(model: DecodedModel): number[][] {
  const out: number[][] = [];
  const skins = model.vertexSkins; if (!skins) return out;
  for (let v = 0; v < skins.length; v++) { const s = skins[v]; if (s === 255) continue; (out[s] ??= []).push(v); }
  return out;
}

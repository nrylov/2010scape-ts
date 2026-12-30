/**
 * Revision-623 particle definitions (decompiled client `kea` emitter type, `mp` force type). Cache archive 27: group 0 = emitter types (203 files),
 * group 1 = force / field types (16 files). Emitters are attached to model faces (model footer flag 2, see scene/model.ts).
 * Angles are 16384 per turn; colours are ARGB ints; speeds / sizes are fixed point as stored.
 */
export interface EmitterDef {
  yawMin: number; yawMax: number; pitchMin: number; pitchMax: number;
  speedMin: number; speedMax: number; endSpeed: number; speedPct: number;
  sizeMin: number; sizeMax: number; endSize: number; sizePct: number;
  colorMin: number; colorMax: number; endColor: number; colorPct: number; alphaPct: number; independentChannels: boolean;
  lifeMin: number; lifeMax: number; rateMin: number; rateMax: number;
  forces: number[]; texture: number; warmup: number;
  /** op 4 (kea.z / kea.n): speed loses this share with the distance (mode 1) or its square (mode 2) from the emitter */
  drag: { mode: number; k: number } | null; localForces: number[]; idForces: number[];
  /** op16: [startsActive, startTick, period, repeats] window */
  window: { active: boolean; from: number; period: number; repeat: boolean } | null;
  minDetail: number;
  /** kea.Q -> mca.E (default true, op 32 clears it): cm.a draws the particle with the scene's light-model ambient (vi.I); false = ambient 1.0 */
  sceneAmbient: boolean; lowDetailTexture: boolean;
  /** ops 12 / 13 (kea.lb / kea.x, default -2; kea.k when either is > -2): per-plane kill limits checked in a.a (-1 = the emitter's own plane / the plane above) */
  floorPlane: number; ceilingPlane: number;
  /** kea.c (default true, op 34 clears it): a particle below the level-0 terrain dies (a.a) */
  groundKill: boolean;
}
export interface ForceDef { x: number; y: number; z: number; kind: number; }

class R {
  o = 0; constructor(readonly d: Uint8Array) {}
  u8() { return this.d[this.o++]; } i8() { return (this.u8() << 24) >> 24; }
  u16() { return (this.d[this.o++] << 8) | this.d[this.o++]; } i16() { return (this.u16() << 16) >> 16; }
  i32() { return (this.d[this.o++] << 24) | (this.d[this.o++] << 16) | (this.d[this.o++] << 8) | this.d[this.o++]; }
}

export function decodeEmitter(bytes: Uint8Array): EmitterDef {
  const r = new R(bytes);
  const e: EmitterDef = { yawMin: 0, yawMax: 0, pitchMin: 0, pitchMax: 0, speedMin: 0, speedMax: 0, endSpeed: -1, speedPct: 100, sizeMin: 0, sizeMax: 0, endSize: -1, sizePct: 100,
    colorMin: 0, colorMax: 0, endColor: 0, colorPct: 100, alphaPct: 100, independentChannels: false, lifeMin: 1, lifeMax: 1, rateMin: 0, rateMax: 0, forces: [], texture: -1, warmup: 0, drag: null, localForces: [], idForces: [],
    window: null, minDetail: 0, sceneAmbient: true, lowDetailTexture: false, groundKill: true, floorPlane: -2, ceilingPlane: -2 };
  for (;;) {
    const op = r.u8(); if (op === 0) break;
    switch (op) {
      case 1: e.yawMin = (r.u16() << 3) << 16 >> 16; e.yawMax = (r.u16() << 3) << 16 >> 16; e.pitchMin = (r.u16() << 3) << 16 >> 16; e.pitchMax = (r.u16() << 3) << 16 >> 16; break;
      case 2: r.u8(); break;
      case 3: e.speedMin = r.i32(); e.speedMax = r.i32(); break;
      case 4: e.drag = { mode: r.u8(), k: r.i8() }; break;
      case 5: e.sizeMin = e.sizeMax = r.u16() << 14; break;
      case 31: e.sizeMin = r.u16() << 14; e.sizeMax = r.u16() << 14; break;
      case 6: e.colorMin = r.i32(); e.colorMax = r.i32(); break;
      case 7: e.lifeMin = r.u16(); e.lifeMax = r.u16(); break;
      case 8: e.rateMin = r.u16(); e.rateMax = r.u16(); break;
      case 9: { const n = r.u8(); for (let i = 0; i < n; i++) e.localForces.push(r.u16()); break; } // local fields (positional, not simulated)
      case 10: { const n = r.u8(); for (let i = 0; i < n; i++) e.forces.push(r.u16()); break; }
      case 25: { const n = r.u8(); for (let i = 0; i < n; i++) e.idForces.push(r.u16()); break; }
      case 12: e.floorPlane = r.i8(); break;
      case 13: e.ceilingPlane = r.i8(); break;
      case 14: e.warmup = r.u16(); break;
      case 15: e.texture = r.u16(); if (e.texture === 65535) e.texture = -1; break;
      case 16: { const g = r.u8() === 1, from = r.u16(), period = r.u16(), repeat = r.u8() === 1; e.window = { active: g, from, period, repeat }; break; }
      case 17: r.u16(); break;
      case 18: e.endColor = r.i32(); break;
      case 19: e.minDetail = r.u8(); break;
      case 20: e.colorPct = r.u8(); break;
      case 21: e.alphaPct = r.u8(); break;
      case 22: e.endSpeed = r.i32(); break;
      case 23: e.speedPct = r.u8(); break;
      case 24: e.independentChannels = true; break;
      case 27: e.endSize = r.u16() << 14; break;
      case 28: e.sizePct = r.u8(); break;
      case 29: r.i16(); break;
      case 30: e.lowDetailTexture = true; break;
      case 32: e.sceneAmbient = false; break;
      case 34: e.groundKill = false; break;
      case 26: case 33: break;
      default: throw new Error('particle emitter opcode ' + op);
    }
  }
  return e;
}

export function decodeForce(bytes: Uint8Array): ForceDef {
  const r = new R(bytes), f: ForceDef = { x: 0, y: 0, z: 0, kind: 0 };
  for (;;) {
    const op = r.u8(); if (op === 0) break;
    if (op === 1) r.u16(); else if (op === 2 || op === 5) r.u8();
    else if (op === 3) { f.x = r.i32(); f.y = r.i32(); f.z = r.i32(); }
    else if (op === 4) { r.u8(); r.i32(); }
    else if (op === 6) f.kind = r.u8();
    else if (op === 7) r.u8(); else if (op === 8 || op === 9 || op === 10) { /* mp: flags without a value */ }
    else throw new Error('particle force opcode ' + op);
  }
  return f;
}

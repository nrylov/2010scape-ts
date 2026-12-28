/*
 * The in-game camera of the original 623 client, ported from the decompiled sources (623-clean-cfr):
 *   hf.a(byte,long)  follow smoothing + per-frame yaw/pitch integration     no.f(int)  pitch/yaw limits and terrain pitch floor
 *   ch.a(...)        mode-1 placement, shake                                 taa.a(...) orbit -> eye position
 *   tg.a(...)        viewport -> focal length and distance multiplier        uba/jc/vl/tn/qp  key velocity model (20 ms cycles)
 *   vb.a(II)         mode-5 smooth return                                    km.a / vj.a / os.a  scripted modes (CutsceneCamera)
 * Client units: 512 per tile, angles 1/16384 turn (pitch 1024..3072 = 22.5..67.5 deg, plugin units are these / 8),
 * heights down-positive. Scene units (renderer): 128 per tile, y up. 1 scene unit = 4 client units.
 * Left out: the +-50 unit random focus drift (qg.x/la.w) and +-40 yaw drift (me.b) the original rolls per login, and the
 * per-tile loc-height term of the pitch floor (fca.d.l), which the web scene does not expose.
 */
import { CutsceneCamera } from '../login/cutsceneCamera.ts';

export const TURN = 16384;
export const PITCH_MIN = 1024;
export const PITCH_MAX = 3072;
/** Plugin/CS2 angle units (2048 per turn) -> client units. */
export const API_TO_CLIENT = 8;
const CYCLE_MS = 20;
const TO_RAD = (Math.PI * 2) / TURN;

export type CameraMode = 1 | 2 | 4 | 5;
export type CameraKey = keyof CameraInputs;
export interface Shake { active: boolean; jitter: number; amplitude: number; rate: number; phase: number }
/** Final eye pose in renderer units (x east, y up, z south), angles in radians in the client's convention. */
export interface EyePose { x: number; y: number; z: number; yaw: number; pitch: number; tanHalfFov: number }
export interface CameraInputs { left: boolean; right: boolean; up: boolean; down: boolean }
export interface CameraWorld {
  /** Ground height (scene units, up positive) at fractional absolute tile coordinates. */
  heightAt(tileX: number, tileY: number): number;
  /** Absolute tile coordinate of the loaded scene origin; the floor scan is skipped within 4 tiles of the scene edge. */
  baseX: number; baseY: number; sceneSize: number;
}

const wrap = (v: number) => ((v % TURN) + TURN) % TURN;

/** tg.a: focal length scale n7 for a viewport of this height (fixed frame 334 -> 256; resizable >= 434 -> 205). */
export function viewportScale(height: number, lo = 256, hi = 205): number {
  const n8 = Math.min(100, Math.max(0, height - 334));
  return Math.trunc(n8 * (hi - lo) / 100) + lo;
}
/** tan(vertical fov / 2): the original focal length is 2*wm.A = 2*n7*H/334 pixels, wm.A = n7*H/334. */
export function tanHalfFov(height: number): number { return (height / 2) / (2 * viewportScale(height) * height / 334); }
/** taa.a distance multiplier n11 (mr.k 256 -> eh.c 320 as the viewport grows from 334 to 434 pixels). */
export function distanceScale(height: number, lo = 256, hi = 320): number {
  const n10 = Math.min(100, Math.max(0, height - 334));
  return Math.trunc(n10 * (hi - lo) / 100) + lo;
}

export class GameCamera {
  /** Cb / hu.g: requested pitch and yaw (floats, client units). */
  pitch = PITCH_MIN;
  yaw = 0;
  /** rc.f: terrain pitch floor state (pitch = floor >> 8). */
  private floor = 0;
  /** qk.t / qr.k: yaw and pitch velocities, units per 6 ms. */
  private yawVel = 0; private pitchVel = 0;
  /** ce.r / vfa.d: smoothed follow focus (client units). */
  private focusX = 0; private focusY = 0; private focusInit = false;
  mode: CameraMode = 1;
  readonly shakes: Shake[] = Array.from({ length: 5 }, () => ({ active: false, jitter: 0, amplitude: 0, rate: 0, phase: 0 }));
  readonly script = new CutsceneCamera();
  private cycleAcc = 0; private cycles = 0;
  /** Scripted pose one client cycle ago: frames between two cycles show the pose between them, so a pan does not stutter at 60 Hz. */
  private readonly scriptPrev = { ...this.script.pose };
  private returnStart?: { x: number; y: number; z: number; pitch: number; yaw: number }; private returnCycle = 0;
  /** CS2 5511 focus (client units), used in mode 4. */
  private lookX = 0; private lookY = 0;
  /** CS2 5507-5510: client cycles for which a script holds a camera key (uh.e / hj.e: at most one impulse per axis and cycle). */
  private readonly held = { left: 0, right: 0, up: 0, down: 0 };
  /** Camera zoom multiplier from the plugin API (1 = the original distance). */
  zoom = 1;
  private lastPose: EyePose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, tanHalfFov: 0.3262 };
  random: () => number = Math.random;

  // ---- plugin/CS2 view of the angles (2048 units per turn) ----
  get apiYaw() { return wrap(-this.yaw) / API_TO_CLIENT; }
  get apiPitch() { return this.pitch / API_TO_CLIENT; }
  /** Plugins write the plugin-unit pose back after their update; the yaw is kept in the same sense as before (ours = -original). */
  setFromApi(yaw: number, pitch: number) {
    if (this.mode !== 1 && this.mode !== 4) return;
    this.yaw = wrap(-yaw * API_TO_CLIENT);
    this.pitch = Math.min(PITCH_MAX, Math.max(PITCH_MIN, pitch * API_TO_CLIENT));
  }
  /** CS2 5504 / packet 96 (rs.b): set pitch and yaw, arguments in 2048-unit angles. */
  setAngle(pitch2048: number, yaw2048: number) {
    this.pitch = pitch2048 << 3; this.yaw = yaw2048 << 3;
    if (this.mode === 2) { this.script.pose.yaw = this.yaw; this.script.pose.pitch = this.pitch; this.scriptCut(); }
    this.clampAngles();
  }

  /** CS2 5505 / 5506 (ifa.Cb >> 3, hu.g >> 3): pitch and yaw in 2048-unit angles. */
  get scriptPitch() { return Math.trunc(this.pitch) >> 3; }
  get scriptYaw() { return (Math.trunc(this.yaw) & 0x3fff) >> 3; }
  /** CS2 5507-5510 (tn.b / qp.b / vl.b / jc.e): one cycle of an arrow key. */
  holdKey(key: CameraKey) { this.held[key] = Math.min(3, this.held[key] + 1); }
  /** CS2 5511: the camera orbits a fixed tile (mode gj.h = 4), clamped to the scene. */
  lookAtTile(coord: number, baseX: number, baseY: number, sceneSize: number) {
    const clamp = (v: number) => Math.min(sceneSize, Math.max(0, v));
    this.lookX = (baseX + clamp(((coord >> 14) & 0x3fff) - baseX)) * 512 + 256;
    this.lookY = (baseY + clamp((coord & 0x3fff) - baseY)) * 512 + 256;
    this.script.reset(); this.returnStart = undefined; this.mode = 4;
  }
  /** CS2 5500 / 5501 (os.a / vj.a) with absolute packed coordinates. */
  scriptMoveCoord(look: boolean, coord: number, height: number, constant: number, proportional: number) {
    this.beginScript(); this.script.baseTileX = 0; this.script.baseTileZ = 0;
    if (look) this.script.lookAt(coord, height, constant, proportional); else this.script.moveTo(coord, height, constant, proportional);
    if (proportional >= 100) this.scriptCut();
  }

  /** Server packet 0: start a shake on one axis (ii.java ur.x). */
  startShake(axis: number, jitter: number, amplitude: number, rate: number, phase: number) {
    const s = this.shakes[axis]; if (!s) return;
    s.active = true; s.jitter = jitter; s.amplitude = amplitude; s.rate = rate; s.phase = phase;
  }
  /** qj.a(false) (packet 21): end shakes and scripted control. */
  reset() {
    for (const s of this.shakes) s.active = false;
    this.script.reset(); this.mode = 1; this.returnStart = undefined;
  }
  /** oo.a (packet 54): blend from the current scripted pose back to the follow camera over 100 cycles. */
  resetSmooth() {
    for (const s of this.shakes) s.active = false;
    const p = this.lastPose;
    this.returnStart = { x: p.x * 4, y: -p.y * 4, z: -p.z * 4, pitch: p.pitch / TO_RAD, yaw: p.yaw / TO_RAD };
    this.returnCycle = this.cycles; this.script.reset(); this.mode = 5;
  }
  /** Packet 24 (os.a) with scene-relative tile coordinates; `baseX/baseY` is the scene origin. */
  scriptMove(baseX: number, baseY: number, sx: number, sy: number, height4: number, constant: number, proportional: number) {
    this.beginScript(); this.script.baseTileX = 0; this.script.baseTileZ = 0;
    this.script.moveTo(((baseX + sx) << 14) | (baseY + sy), height4 >> 2, constant, proportional);
    if (proportional >= 100) this.scriptCut();
  }
  /** Packet 67 (vj.a). */
  scriptLook(baseX: number, baseY: number, sx: number, sy: number, height4: number, constant: number, proportional: number) {
    this.beginScript(); this.script.baseTileX = 0; this.script.baseTileZ = 0;
    this.script.lookAt(((baseX + sx) << 14) | (baseY + sy), height4 >> 2, constant, proportional);
    if (proportional >= 100) this.scriptCut();
  }
  /** The scripted camera takes over from wherever the camera is now (before the packet's own cut, if it makes one). */
  private beginScript() {
    if (this.mode === 2) return;
    const p = this.lastPose;
    Object.assign(this.script.pose, { x: p.x * 4, y: -p.y * 4, z: -p.z * 4, pitch: Math.round(p.pitch / TO_RAD), yaw: Math.round(p.yaw / TO_RAD) & 0x3fff, roll: 0 });
    this.scriptCut(); this.mode = 2;
  }
  private scriptCut() { Object.assign(this.scriptPrev, this.script.pose); }

  // ---- per-frame update ----
  /** Advance by `dtMs` of real time. `self` is the interpolated player position in absolute tiles (centre of the tile = +0.5). */
  update(dtMs: number, keys: CameraInputs, self: { x: number; y: number }, world: CameraWorld, viewHeight: number): EyePose {
    this.script.groundHeight = (x, z) => -world.heightAt(x / 512, z / 512) * 4;
    // client cycles (20 ms): key velocity model, scripted modes, shake phases
    this.cycleAcc += dtMs;
    while (this.cycleAcc >= CYCLE_MS) { this.cycleAcc -= CYCLE_MS; this.cycle(keys); }

    // hf.a / ks.a: smooth the focus towards the player (mode 4: the scripted tile), then integrate angles
    const look = this.mode === 4, target = look ? { x: this.lookX / 512, y: this.lookY / 512 } : self;
    const tx = target.x * 512, ty = target.y * 512;
    if (!this.focusInit || (!look && (Math.abs(this.focusX - tx) > 2000 || Math.abs(this.focusY - ty) > 2000))) { this.focusX = tx; this.focusY = ty; this.focusInit = true; }
    this.focusX += follow(tx - this.focusX, dtMs); this.focusY += follow(ty - this.focusY, dtMs);
    this.pitch += this.pitchVel * dtMs / 6;
    this.yaw += this.yawVel * dtMs / 6;
    this.clampAngles();
    this.updateFloor(world);

    // ch.a mode 1 / vb.a mode 5: eye from the orbit parameters
    let pose: { x: number; y: number; z: number; pitch: number; yaw: number };
    const placed = this.orbit(target, world, viewHeight);
    if (this.mode === 2) {
      const p = this.script.pose, o = this.scriptPrev, f = this.cycleAcc / CYCLE_MS;
      let turn = p.yaw - o.yaw; if (turn > 8192) turn -= TURN; else if (turn < -8192) turn += TURN;
      pose = { x: o.x + (p.x - o.x) * f, y: o.y + (p.y - o.y) * f, z: o.z + (p.z - o.z) * f, pitch: o.pitch + (p.pitch - o.pitch) * f, yaw: wrap(o.yaw + turn * f) };
    } else if (this.mode === 5 && this.returnStart) {
      const n4 = this.cycles - this.returnCycle;
      if (n4 >= 100) { this.mode = 1; this.returnStart = undefined; pose = placed; }
      else {
        const f = 1 - ((100 - n4) ** 3) / 1e6, s = this.returnStart;
        let dy = placed.yaw - s.yaw; if (dy > 8192) dy -= TURN; else if (dy < -8192) dy += TURN;
        pose = { x: s.x + (placed.x - s.x) * f, y: s.y + (placed.y - s.y) * f, z: s.z + (placed.z - s.z) * f, pitch: s.pitch + (placed.pitch - s.pitch) * f, yaw: wrap(s.yaw + dy * f) };
      }
    } else pose = placed;

    pose = this.applyShake({ ...pose });
    const out: EyePose = { x: pose.x / 4, y: -pose.y / 4, z: -pose.z / 4, yaw: pose.yaw * TO_RAD, pitch: pose.pitch * TO_RAD, tanHalfFov: tanHalfFov(viewHeight) };
    // never let the eye sink into the terrain (the original relies on the pitch floor; loc heights are not available here)
    const ground = world.heightAt(out.x / 128, -out.z / 128);
    if ((this.mode === 1 || this.mode === 4) && out.y < ground + 40) out.y = ground + 40;
    this.lastPose = out;
    return out;
  }

  /** One 20 ms client cycle: uba.java ends each cycle with the velocity decay, jc/vl/tn/qp apply the key impulses. */
  private cycle(k: CameraInputs) {
    this.cycles++;
    const h = this.held;
    k = { left: k.left || h.left > 0, right: k.right || h.right > 0, up: k.up || h.up > 0, down: k.down || h.down > 0 };
    for (const key of ['left', 'right', 'up', 'down'] as const) if (h[key] > 0) h[key]--;
    if (k.left !== k.right) this.yawVel += ((k.left ? -24 : 24) - this.yawVel) / 2; else this.yawVel /= 2;
    if (k.up !== k.down) this.pitchVel += ((k.up ? 12 : -12) - this.pitchVel) / 2; else this.pitchVel /= 2;
    if (Math.abs(this.yawVel) < 1e-3) this.yawVel = 0;
    if (Math.abs(this.pitchVel) < 1e-3) this.pitchVel = 0;
    for (const s of this.shakes) s.phase++;
    if (this.mode === 2) { this.scriptCut(); this.script.cycle(); }
  }

  private clampAngles() {
    this.pitch = Math.min(PITCH_MAX, Math.max(PITCH_MIN, this.pitch));
    this.yaw = wrap(this.yaw);
  }

  /** no.f: raise the minimum pitch (floor >> 8) when terrain within 4 tiles rises well above the focus. */
  private updateFloor(w: CameraWorld) {
    const tileX = Math.floor(this.focusX / 512) - w.baseX, tileY = Math.floor(this.focusY / 512) - w.baseY;
    let rise = 0;
    if (tileX > 3 && tileY > 3 && tileX < w.sceneSize - 4 && tileY < w.sceneSize - 4) {
      const here = w.heightAt(this.focusX / 512, this.focusY / 512);
      for (let x = tileX - 4; x <= tileX + 4; x++) for (let y = tileY - 4; y <= tileY + 4; y++) {
        const d = Math.trunc(w.heightAt(x + w.baseX, y + w.baseY) - here) * 4; // client units
        if (d > rise) rise = d;
      }
    }
    let n3 = (rise >> 2) * 1536;
    if (n3 > 786432) n3 = 786432;
    if (n3 < 262144) n3 = 262144;
    if (n3 > this.floor) this.floor += Math.trunc((n3 - this.floor) / 24);
    else if (n3 < this.floor) this.floor += Math.trunc((n3 - this.floor) / 80);
  }

  /** ch.a mode 1 + taa.a: eye position/angles (client units, y down-positive) for the current orbit parameters. */
  private orbit(self: { x: number; y: number }, world: CameraWorld, viewHeight: number) {
    let pitch = Math.trunc(this.pitch);
    if (this.floor >> 8 > pitch) pitch = this.floor >> 8;
    const s4 = this.shakes[4];
    if (s4.active && pitch < 128 + s4.amplitude) pitch = 128 + s4.amplitude;
    const yaw = Math.trunc(this.yaw) & 0x3fff;
    const dist = ((((600 + 3 * (pitch >> 3)) << 2) * distanceScale(viewHeight)) >> 8) / this.zoom;
    const targetH = -world.heightAt(self.x, self.y) * 4 - 200; // down-positive client height
    const sinP = Math.sin(pitch * TO_RAD), cosP = Math.cos(pitch * TO_RAD);
    const sinY = Math.sin(yaw * TO_RAD), cosY = Math.cos(yaw * TO_RAD);
    const flat = dist * cosP;
    return {
      x: this.focusX + sinY * flat,
      z: this.focusY - cosY * flat,
      y: targetH - sinP * dist,
      pitch, yaw,
    };
  }

  /** ch.a: per-axis shake added to the final pose (x, height, z, yaw, pitch), pitch clamped to 1024..3072. */
  private applyShake(p: { x: number; y: number; z: number; pitch: number; yaw: number }) {
    this.shakes.forEach((s, i) => {
      if (!s.active) return;
      const n6 = Math.trunc(-s.jitter + this.random() * (1 + s.jitter * 2) + Math.sin(s.phase * (s.rate / 100)) * s.amplitude);
      if (i === 0) p.x += n6 << 2;
      else if (i === 1) p.y += n6 << 2;
      else if (i === 2) p.z += n6 << 2;
      else if (i === 3) p.yaw = (p.yaw + n6) & 0x3fff;
      else p.pitch = Math.min(PITCH_MAX, Math.max(PITCH_MIN, p.pitch + n6));
    });
    return p;
  }
}

/** hf.a: per-frame step of a follow coordinate: l2 * diff / 320, at least one unit while not there. */
export function follow(diff: number, dtMs: number): number {
  if (diff === 0) return 0;
  let step = Math.trunc(dtMs * diff / 320);
  if (diff > 0) { if (step === 0) step = 1; else if (step > diff) step = diff; }
  else if (step !== 0) { if (diff > step) step = diff; }
  else step = -1;
  return step;
}

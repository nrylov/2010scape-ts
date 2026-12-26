/**
 * Frame pacing with virtual time: the 20 ms client cycles (camera key velocity) and the time-based interpolation (follow focus, walking)
 * are sampled at 60 / 120 / 144 Hz and with jittered frame intervals. After the same elapsed time the camera must be in the same state,
 * and while rotating or walking steadily the per-frame motion must be proportional to the frame interval (no tick/render aliasing judder).
 */
import { test, expect } from 'bun:test';
import { GameCamera } from '../src/camera/gameCamera.ts';

const flat = { heightAt: () => 0, baseX: 3136, baseY: 3136, sceneSize: 104 };
const none = { left: false, right: false, up: false, down: false };
const rates: [string, () => number][] = [
  ['60 Hz', () => 1000 / 60], ['120 Hz', () => 1000 / 120], ['144 Hz', () => 1000 / 144],
  ['jittered 60 Hz', (() => { let s = 7; return () => { s = (s * 16807) % 2147483647; return 1000 / 60 + ((s % 1000) / 1000 - 0.5) * 6; }; })()],
];
const unwrap = (a: number, b: number) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };

/** Runs `ms` of virtual time; returns per-frame (t, dt, yaw, eye x) samples. */
function run(dt: () => number, ms: number, keys = none, walk = 0) {
  const c = new GameCamera(), out: { t: number; dt: number; yaw: number; x: number }[] = [];
  c.update(20, none, { x: 3222.5, y: 3218.5 }, flat, 334);
  for (let t = 0; t + 1 < ms;) {
    const d = dt(); t += d;
    const self = { x: 3222.5 + walk * t / 600, y: 3218.5 }; // walk: tiles per 600 ms tick, interpolated continuously
    const p = c.update(d, keys, self, flat, 334);
    out.push({ t, dt: d, yaw: p.yaw, x: p.x });
  }
  return out;
}

test('camera rotation: same angle after the same time at every refresh rate, motion proportional to the frame interval', () => {
  const ref = run(rates[0][1], 2000, { ...none, left: true });
  const total = (s: typeof ref) => s.reduce((a, f, i) => a + (i ? unwrap(s[i - 1].yaw, f.yaw) : 0), 0);
  const refTotal = total(ref);
  expect(Math.abs(refTotal)).toBeGreaterThan(1);
  for (const [name, dt] of rates) {
    const s = run(dt, 2000, { ...none, left: true });
    expect(Math.abs(total(s) - refTotal) / Math.abs(refTotal), name).toBeLessThan(0.01);
    // steady state (velocity settled after ~0.3 s): angular speed per frame within 1 % of the mean, whatever the frame interval
    // (the pose yaw is whole client units, 2 pi / 16384: a frame's step may deviate from the exact one by up to one unit)
    const steady = s.filter(f => f.t > 400), unit = 2 * Math.PI / 16384;
    const mean = steady.reduce((a, f, i) => a + (i ? unwrap(steady[i - 1].yaw, f.yaw) : 0), 0) / (steady[steady.length - 1].t - steady[0].t);
    steady.forEach((f, i, a) => { if (i) expect(Math.abs(unwrap(a[i - 1].yaw, f.yaw) - mean * f.dt), name).toBeLessThanOrEqual(unit * 1.01); });
  }
});

test('walking follow: eye speed tracks the interpolated player without per-frame judder', () => {
  for (const [name, dt] of rates) {
    const s = run(dt, 6000, none, 1);
    const v = s.filter(f => f.t > 3000).map((f, i, a) => (i ? (f.x - a[i - 1].x) / f.dt : NaN)).filter(x => !Number.isNaN(x));
    const want = 128 / 600; // scene units per ms (one tile per tick)
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    expect(Math.abs(mean - want) / want, name).toBeLessThan(0.03);
    // the follow step (hf.a) is whole client units per frame (1/4 scene unit): the per-frame eye step deviates from the player's by
    // at most one such unit (1/512 tile), at any refresh rate
    s.filter(f => f.t > 3000).forEach((f, i, a) => { if (i) expect(Math.abs((f.x - a[i - 1].x) - want * f.dt), name).toBeLessThanOrEqual(0.25 + 1e-6); });
  }
});

test('scripted camera: a constant glide moves in proportion to the frame interval, and a cut shows at once', () => {
  for (const [name, dt] of rates) {
    const c = new GameCamera(), self = { x: 3222.5, y: 3218.5 };
    c.update(20, none, self, flat, 334);
    c.scriptMove(3136, 3136, 80, 80, 1000, 232, 232); c.scriptLook(3136, 3136, 80, 90, 0, 232, 232); // cut, also straight from the follow camera
    let p = c.update(1, none, self, flat, 334);
    expect([p.x / 128, -p.z / 128, p.y * 4], name).toEqual([3216.5, 3216.5, 1000]);
    c.scriptMove(3136, 3136, 80, 100, 1000, 17, 0); c.scriptLook(3136, 3136, 80, 110, 0, 0, 0);
    const pitch = p.pitch;
    for (let i = 0; i < 200; i++) {
      const d = dt(), z = p.z; p = c.update(d, none, self, flat, 334);
      if (i > 5) expect(Math.abs((z - p.z) * 4 / d - 17 / 20), `${name} frame ${i}`).toBeLessThan(1e-6);
      expect(Math.abs(p.pitch - pitch), name).toBeLessThan(1e-9);
    }
  }
});

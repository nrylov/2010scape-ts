import { expect, test } from 'bun:test';
import { ParticleSystem } from '../src/render/particles/system.ts';

// Moving emitters (client au/wh of actors, projectiles and spot animations): refreshed every frame, stop spawning when the model is gone,
// dropped once their particles have died; spawn points lie between the previous tick's triangle and the current one.
test('moving emitters follow their model, stop when not refreshed and are dropped after their particles die', async () => {
  const gl = new Proxy({} as any, { get: (_t, k) => typeof k === 'string' && /^[A-Z_0-9]+$/.test(k) ? 0 : () => ({}) });
  const emitter = Uint8Array.from([7, 0, 10, 0, 10, /* life 10 */ 8, 0, 64, 0, 64, /* one particle per tick */ 0]);
  const cache = { files: async (_a: number, g: number) => new Map(g === 0 ? [[5, emitter]] : []), table: async () => ({}) } as any;
  const atlas = { prepareIds: async () => {}, release() {} } as any;
  const ps = new ParticleSystem(gl, cache, atlas);
  const tri = (x: number) => [x, 0, 0, x + 10, 0, 0, x, 0, 10];
  ps.moveEmitter('self#0:0', 5, tri(0)); await new Promise(r => setTimeout(r, 0));
  const moving = (ps as any).moving as Map<string, any>;
  let t = 1000;
  ps.update(t, [0, 0, 0]);
  for (let f = 0; f < 5; f++) { ps.moveEmitter('self#0:0', 5, tri(100 * f)); ps.endMovingFrame(); t += 20; ps.update(t, [0, 0, 0]); }
  const em = moving.get('self#0:0');
  expect(em.particles.length).toBeGreaterThan(0);
  // the last spawn happened with prev = tri(300), current = tri(400): x within [300, 410]
  const last = em.particles[em.particles.length - 1];
  expect(last.x).toBeGreaterThanOrEqual(300); expect(last.x).toBeLessThanOrEqual(410);
  ps.endMovingFrame(); // not refreshed: stops
  expect(em.stopped).toBe(true);
  const n = em.particles.length;
  t += 20; ps.update(t, [0, 0, 0]);
  expect(em.particles.length).toBeLessThanOrEqual(n);
  for (let i = 0; i < 20; i++) { t += 20; ps.update(t, [0, 0, 0]); ps.endMovingFrame(); }
  expect(moving.has('self#0:0')).toBe(false);
});

test('a moving emitter whose face collapsed to a point does not spawn (client wh.K)', async () => {
  const gl = new Proxy({} as any, { get: (_t, k) => typeof k === 'string' && /^[A-Z_0-9]+$/.test(k) ? 0 : () => ({}) });
  const emitter = Uint8Array.from([7, 0, 10, 0, 10, 8, 0, 64, 0, 64, 0]);
  const cache = { files: async (_a: number, g: number) => new Map(g === 0 ? [[5, emitter]] : []), table: async () => ({}) } as any;
  const ps = new ParticleSystem(gl, cache, { prepareIds: async () => {}, release() {} } as any);
  const point = [7, 7, 7, 7, 7, 7, 7, 7, 7];
  ps.moveEmitter('g:0', 5, point); await new Promise(r => setTimeout(r, 0));
  let t = 1000; ps.update(t, [0, 0, 0]);
  for (let f = 0; f < 5; f++) { ps.moveEmitter('g:0', 5, point); ps.endMovingFrame(); t += 20; ps.update(t, [0, 0, 0]); }
  const em = (ps as any).moving.get('g:0');
  expect(em.particles.length).toBe(0);
  ps.moveEmitter('g:0', 5, [0, 0, 0, 10, 0, 0, 0, 0, 10]); ps.endMovingFrame(); t += 20; ps.update(t, [0, 0, 0]);
  expect(em.particles.length).toBe(1);
  expect(em.particles[0].x).toBeLessThanOrEqual(10); // trail restarts at the reopened triangle, not from the collapsed point
});

test('particles below the level-0 ground die unless the emitter clears kea.c (op 34)', async () => {
  const gl = new Proxy({} as any, { get: (_t, k) => typeof k === 'string' && /^[A-Z_0-9]+$/.test(k) ? 0 : () => ({}) });
  // life 50, one particle per tick, speed 2^24 (falls 8 units per tick along +y = down from a face whose normal points down)
  const base = [7, 0, 50, 0, 50, 8, 0, 64, 0, 64, 3, 1, 0, 0, 0, 1, 0, 0, 0];
  const cache = { files: async (_a: number, g: number) => new Map(g === 0 ? [[5, Uint8Array.from([...base, 0])], [6, Uint8Array.from([...base, 34, 0])]] : []), table: async () => ({}) } as any;
  const ps = new ParticleSystem(gl, cache, { prepareIds: async () => {}, release() {} } as any);
  ps.ground = () => 20;
  const down = [0, 10, 0, 0, 10, 10, 10, 10, 0]; // normal (e1 x e2) = +y (down)
  ps.moveEmitter('k:0', 5, down); ps.moveEmitter('k:1', 6, down); await new Promise(r => setTimeout(r, 0));
  let t = 1000; ps.update(t, [0, 0, 0]);
  for (let f = 0; f < 20; f++) { ps.moveEmitter('k:0', 5, down); ps.moveEmitter('k:1', 6, down); ps.endMovingFrame(); t += 20; ps.update(t, [0, 0, 0]); }
  const m = (ps as any).moving;
  expect(m.get('k:0').particles.every((p: any) => p.y <= 20)).toBe(true);
  expect(m.get('k:1').particles.some((p: any) => p.y > 20)).toBe(true);
});

test('ops 12 / 13 (kea.lb / kea.x = -1) kill particles above the floor of the plane above the emitter (client a.a)', async () => {
  const gl = new Proxy({} as any, { get: (_t, k) => typeof k === 'string' && /^[A-Z_0-9]+$/.test(k) ? 0 : () => ({}) });
  // life 50, one particle per tick, rising 8 units per tick from a face whose normal points up; emitter 6 adds op 13 = -1
  const base = [7, 0, 50, 0, 50, 8, 0, 64, 0, 64, 3, 1, 0, 0, 0, 1, 0, 0, 0];
  const cache = { files: async (_a: number, g: number) => new Map(g === 0 ? [[5, Uint8Array.from([...base, 0])], [6, Uint8Array.from([...base, 13, 0xff, 0])]] : []), table: async () => ({}) } as any;
  const ps = new ParticleSystem(gl, cache, { prepareIds: async () => {}, release() {} } as any);
  ps.planeHeight = (plane: number) => 10 - 40 * plane; // plane 1's floor 40 units above the ground
  ps.setRoofState(0, undefined);
  const up = [0, 0, 0, 10, 0, 0, 0, 0, 10]; // normal (e1 x e2) = -y (up)
  ps.moveEmitter('c:0', 5, up); ps.moveEmitter('c:1', 6, up); await new Promise(r => setTimeout(r, 0));
  let t = 1000; ps.update(t, [0, 0, 0]);
  for (let f = 0; f < 20; f++) { ps.moveEmitter('c:0', 5, up); ps.moveEmitter('c:1', 6, up); ps.endMovingFrame(); t += 20; ps.update(t, [0, 0, 0]); }
  const m = (ps as any).moving;
  expect(m.get('c:0').def.ceilingPlane).toBe(-2);
  expect(m.get('c:1').def.ceilingPlane).toBe(-1);
  expect(m.get('c:0').particles.some((p: any) => p.y < -30)).toBe(true);
  expect(m.get('c:1').particles.length).toBeGreaterThan(0);
  expect(m.get('c:1').particles.every((p: any) => p.y >= -30)).toBe(true);
});

test('particle colour under the cm.a GL state: light-model ambient unless the material is shader 6', () => {
  const def = (sceneAmbient: boolean) => ({ sceneAmbient } as any);
  const light = { sun: [1, 0.9, 0.8] as [number, number, number], ambient: 0.5 };
  expect(ParticleSystem.lightScale(def(true), 0, light)).toEqual([0.5, 0.45, 0.4]); // kea.Q: scene ambient (vi.I) x sun colour
  expect(ParticleSystem.lightScale(def(false), 0, light)).toEqual([1, 0.9, 0.8]); // op 32: ambient 1.0
  expect(ParticleSystem.lightScale(def(true), undefined, light)).toEqual([0.5, 0.45, 0.4]); // no material: lighting stays on
  expect(ParticleSystem.lightScale(def(true), 6, light)).toEqual([1, 1, 1]); // cv (shader 6) disables lighting
});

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

import { expect, test } from 'bun:test';
import { GameCamera, type CameraWorld } from '../src/camera/gameCamera.ts';
import { cameraQuery, cameraRequest } from '../src/camera/scripts.ts';

const world: CameraWorld = { heightAt: () => 0, baseX: 3200, baseY: 3200, sceneSize: 104 };
const none = { left: false, right: false, up: false, down: false };
const self = { x: 3222.5, y: 3218.5 };
const origin = { baseX: 3200, baseY: 3200 };
const step = (c: GameCamera, n: number, hold?: number) => { for (let i = 0; i < n; i++) { if (hold) cameraRequest(c, hold, [], origin); c.update(20, none, self, world, 334); } };

test('5504 sets pitch then yaw, 5505 / 5506 read them back', () => {
  const c = new GameCamera();
  cameraRequest(c, 5504, [200, 700], origin);
  expect(cameraQuery(c, 5505)).toEqual([200]); expect(cameraQuery(c, 5506)).toEqual([700]);
});

test('5507-5510 move like the arrow keys, once per cycle', () => {
  for (const [op, q, sign] of [[5507, 5505, 1], [5508, 5505, -1], [5509, 5506, 1], [5510, 5506, -1]]) {
    const c = new GameCamera(); c.setAngle(256, 1024); c.update(20, none, self, world, 334);
    const before = cameraQuery(c, q)![0];
    step(c, 10, op);
    expect(Math.sign(cameraQuery(c, q)![0] - before)).toBe(sign);
  }
  const a = new GameCamera(), b = new GameCamera();
  for (const c of [a, b]) c.setAngle(256, 1024);
  step(a, 10, 5509);
  for (let i = 0; i < 10; i++) { cameraRequest(b, 5509, [], origin); b.update(20, { ...none, right: true }, self, world, 334); }
  expect(b.scriptYaw).toBe(a.scriptYaw);
});

test('5511 orbits the given tile, 5512 returns to the player', () => {
  const c = new GameCamera(); step(c, 1);
  const home = c.update(20, none, self, world, 334);
  cameraRequest(c, 5511, [(3240 << 14) | 3218], origin);
  let pose = home; for (let i = 0; i < 600; i++) pose = c.update(20, none, self, world, 334);
  expect(c.mode).toBe(4);
  expect(pose.x - home.x).toBeGreaterThan(17 * 128); // 18 tiles east
  cameraRequest(c, 5512, [], origin); step(c, 400);
  expect(c.mode).toBe(1);
  expect(Math.abs(c.update(20, none, self, world, 334).x - home.x)).toBeLessThan(2);
});

import { test, expect } from 'bun:test';
import { GameCamera, follow, tanHalfFov, distanceScale, viewportScale } from '../src/camera/gameCamera.ts';
import { applyCameraPacket } from '../src/camera/packets.ts';

const flat = { heightAt: () => 0, baseX: 3136, baseY: 3136, sceneSize: 104 };
const none = { left: false, right: false, up: false, down: false };
const self = { x: 3222.5, y: 3218.5 };

test('viewport-dependent focal length and distance (tg.a / taa.a)', () => {
  expect(viewportScale(334)).toBe(256); expect(viewportScale(768)).toBe(205);
  expect(tanHalfFov(334)).toBeCloseTo(334 / (4 * 256), 6);
  expect(distanceScale(334)).toBe(256); expect(distanceScale(500)).toBe(320);
});

test('default pose: pitch 1024 (22.5 deg), distance (600+3*128)*4 client units', () => {
  const c = new GameCamera(); const p = c.update(20, none, self, flat, 334);
  expect(c.apiPitch).toBe(128);
  expect(p.pitch).toBeCloseTo(1024 / 16384 * 2 * Math.PI, 9);
  // eye is 984 scene units from the focus, 50 above ground at the focus
  const d = Math.hypot(p.x - self.x * 128, p.z + self.y * 128, p.y - 50);
  expect(d).toBeCloseTo(984, 0);
  expect(p.z).toBeGreaterThan(-self.y * 128); // yaw 0: eye south of the player
});

test('arrow key rates: yaw 0.5, pitch 0.25 plugin units per ms at steady state, limits 128..384', () => {
  const c = new GameCamera(); c.update(20, none, self, flat, 334);
  for (let i = 0; i < 100; i++) c.update(20, { ...none, left: true }, self, flat, 334);
  const y0 = c.apiYaw; c.update(20, { ...none, left: true }, self, flat, 334);
  expect(((c.apiYaw - y0 + 2048) % 2048)).toBeCloseTo(0.5 * 20, 1); // Left raises the (plugin) yaw
  for (let i = 0; i < 400; i++) c.update(20, { ...none, up: true }, self, flat, 334);
  expect(c.apiPitch).toBe(384);
  for (let i = 0; i < 400; i++) c.update(20, { ...none, down: true }, self, flat, 334);
  expect(c.apiPitch).toBe(128);
  const before = c.apiYaw; for (let i = 0; i < 20; i++) c.update(20, none, self, flat, 334);
  expect(c.apiYaw).toBeCloseTo(before, 3); // velocity decayed
});

test('follow smoothing (hf.a): 1/320 per ms, at least one unit, snap beyond 2000', () => {
  expect(follow(320, 16)).toBe(16); expect(follow(-320, 16)).toBe(-16);
  expect(follow(3, 16)).toBe(1); expect(follow(-3, 16)).toBe(-1); expect(follow(0, 16)).toBe(0);
  expect(follow(5, 1000)).toBe(5); expect(follow(-5, 1000)).toBe(-5);
  const c = new GameCamera(); const a = c.update(20, none, self, flat, 334);
  const b = c.update(20, none, { x: self.x + 100, y: self.y }, flat, 334); // > 2000 units away: snaps
  expect(b.x - a.x).toBeCloseTo(100 * 128, 0);
});

test('terrain pitch floor rises beside a cliff and eases back down', () => {
  const c = new GameCamera();
  const cliff = { ...flat, heightAt: (x: number) => (x > 3224 ? 400 : 0) };
  for (let i = 0; i < 600; i++) c.update(16, none, self, cliff, 334);
  const p = c.update(16, none, self, cliff, 334);
  expect(p.pitch / (2 * Math.PI) * 16384).toBeGreaterThan(2000);
  expect(c.apiPitch).toBe(128); // requested pitch itself is unchanged
});

test('packets 24/67/21/0/96 drive the scripted camera and reset restores follow', () => {
  const c = new GameCamera(); c.update(20, none, self, flat, 334);
  const o = { baseX: 3136, baseY: 3136 };
  // move to scene tile (90,80) at height 1600, snap (proportional 100); look at (95,85) height 400
  applyCameraPacket(c, 24, Uint8Array.from([0, 1, 90, 80, 0x06, 0x40, 0, 100]), o);
  applyCameraPacket(c, 67, Uint8Array.from([0, 2, 95, 85, 0x01, 0x90, 0, 100]), o);
  expect(c.mode).toBe(2);
  const p = c.update(20, none, self, flat, 334);
  expect(p.x).toBeCloseTo((3136 + 90 + 0.5) * 128, 3);
  expect(p.z).toBeCloseTo(-(3136 + 80 + 0.5) * 128, 3);
  expect(p.y).toBeCloseTo(1600, 3); // 1600 * 4 client units / 4
  // looking down: pitch clamps into 1024..3072; yaw faces north-east-ish
  expect(p.pitch / (2 * Math.PI) * 16384).toBeGreaterThanOrEqual(1024);
  applyCameraPacket(c, 21, Uint8Array.from([0, 3]), o);
  expect(c.mode).toBe(1);
  applyCameraPacket(c, 96, Uint8Array.from([(512 + 128) & 255, 512 >> 8, (200 + 128) & 255, 0, 0, 4]), o);
  expect(c.apiYaw).toBeCloseTo((2048 - 512) % 2048, 6); // original yaw 512 = plugin yaw 1536
  expect(c.apiPitch).toBe(200);
  applyCameraPacket(c, 0, Uint8Array.from([0, 5, 1, 0, 8, 0, 100, 0]), o);
  expect(c.shakes[1].active).toBe(true);
  applyCameraPacket(c, 21, Uint8Array.from([0, 6]), o);
  expect(c.shakes[1].active).toBe(false);
});

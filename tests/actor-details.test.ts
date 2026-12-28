import { expect, test } from 'bun:test';
import { decodeBas, tweenFrame, type Base, type Frame } from '../src/render/actors/anim.ts';
import { ActorMotion, NO_BAS } from '../src/render/actors/motion.ts';
import { decodeSpotAnim } from '../src/effects/defs.ts';
import { PLAYER_SHADOW, shadowMesh } from '../src/render/actors/shadow.ts';
import type { Seq } from '../src/render/actors/anim.ts';

test('render animation opcodes 26 / 54 give the ground-tilt box and limits', () => {
  const b = decodeBas(Uint8Array.from([26, 128, 200, 54, 8, 4, 0]));
  expect([b.tiltW, b.tiltD, b.tiltPitch, b.tiltRoll]).toEqual([128, 200, 512, 256]);
});

const base: Base = { count: 3, types: [1, 2, 3], labels: [[0], [0], [0]] };
const frame = (groups: number[], x: number[], flags: number[] = groups.map(() => 0)): Frame => ({ base, groups, x, y: x.map(() => 0), z: x.map(() => 0), resetOrigin: x.map(() => -1), flags });

test('tweening: linear translation, short way round for rotation, missing groups at their neutral value', () => {
  const t = tweenFrame(frame([0, 1], [10, 250]), frame([1, 2], [6, 192]), 1, 2);
  expect(t.groups).toEqual([0, 1, 2]);
  expect(t.x).toEqual([5, 256, 160]);
});
test('tweening keeps the current values where a frame flag forbids it', () => {
  expect(tweenFrame(frame([0], [10], [2]), frame([0], [20]), 1, 2).x).toEqual([10]);
  expect(tweenFrame(frame([0], [10]), frame([0], [20], [1]), 1, 2).x).toEqual([10]);
});

test('spot animation opcode 10 holds the path while a precedence-0 sequence plays', () => {
  expect(decodeSpotAnim(1, Uint8Array.from([10, 0])).holds).toBe(true);
  const seq = { id: 5, frameLengths: [3], frameIds: [0], loopOffset: -1, maxLoops: 1, leftHand: -1, rightHand: -1, priority: 5, walkPrecedence: 0, standPrecedence: 0, replayMode: 2 } as Seq;
  const env = { seq: () => seq };
  const m = new ActorMotion(10, 10); m.setBas({ ...NO_BAS, idles: [] });
  m.spots[0] = { seq: 5, start: 0, end: 3 };
  m.move({ x: 11, y: 10, type: 1 }, 0, env.seq);
  m.step(1, env); m.step(2, env);
  expect(m.r).toBe(10 * 512 + 256);
  m.step(3, env);
  expect(m.r).toBeGreaterThan(10 * 512 + 256);
});

test('character shadow: three rings scaled to the footprint, transparency from the inner to the outer value', () => {
  const m = shadowMesh({ x: Int32Array.from([-40, 40]), z: Int32Array.from([-20, 60]) }, 1, PLAYER_SHADOW);
  expect([m.x.length, m.a.length]).toEqual([28, 45]);
  expect([m.x[0], m.z[0]]).toEqual([0, 20]);
  expect(Math.max(...m.z)).toBe(60); // outer ring: radius 128 = the half depth
  expect([m.alphas![0] & 255, m.alphas![44] & 255]).toEqual([173, 226]);
  expect(decodeBas(Uint8Array.from([53, 0])).noShadow).toBe(true);
});

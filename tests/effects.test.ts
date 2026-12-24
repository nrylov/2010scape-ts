import { describe, expect, test } from 'bun:test';
import { Flight, seqLoopFrame, seqOnceFrame } from '../src/effects/motion.ts';
import { decodeGroundItem, decodeSpotAnim, stackVariant } from '../src/effects/defs.ts';
import type { Seq } from '../src/render/actors/anim.ts';

const flat = () => 0;
const seq = (lengths: number[], loopOffset = -1): Seq => ({ id: 0, frameLengths: lengths, frameIds: lengths.map((_, i) => i), loopOffset, maxLoops: 99, leftHand: -1, rightHand: -1, priority: 5, walkPrecedence: -1, standPrecedence: -1, replayMode: 2 });

describe('projectile flight (client kh)', () => {
  test('straight flight (no slope) reaches the target height and tile at the arrival cycle', () => {
    const f = new Flight({ x: 0, z: 0, startHeight: 40, groundAtStart: 0, startCycle: 100, endCycle: 130, slope: -1, offset: 0, groundFollow: false });
    f.aim(640, 0, 20, 100, flat);
    for (let c = 100; c < 130; c++) { f.aim(640, 0, 20, c, flat); f.step(1, flat); }
    expect(Math.abs(f.x - 640)).toBeLessThan(25); expect(Math.abs(f.h - 20)).toBeLessThan(2);
    expect(f.yaw).toBeCloseTo(Math.atan2(1, -0), 5); // heading east = actor yaw pi/2
  });
  test('curved flight with a slope rises first and lands on the target', () => {
    const f = new Flight({ x: 0, z: 0, startHeight: 0, groundAtStart: 0, startCycle: 0, endCycle: 20, slope: 16, offset: 64, groundFollow: false });
    f.aim(0, 1280, 0, 0, flat);
    let peak = 0;
    for (let c = 0; c <= 20; c++) { f.aim(0, 1280, 0, c, flat); f.step(1, flat); peak = Math.max(peak, f.h); }
    expect(peak).toBeGreaterThan(50);
    expect(Math.abs(f.z - 1280)).toBeLessThan(80); expect(Math.abs(f.h)).toBeLessThan(10);
    expect(f.x).toBe(0);
  });
  test('start offset moves the start towards the target', () => {
    const f = new Flight({ x: 0, z: 0, startHeight: 0, groundAtStart: 0, startCycle: 0, endCycle: 10, slope: -1, offset: 64, groundFollow: false });
    f.aim(0, 640, 0, 0, flat); expect(f.z).toBeCloseTo(64);
  });
});

describe('sequence timing', () => {
  test('once: ends after the sum of the frame lengths', () => {
    const s = seq([5, 5, 5]);
    expect(seqOnceFrame(s, 0)).toEqual({ frame: 0, done: false });
    expect(seqOnceFrame(s, 5 * 20)).toEqual({ frame: 1, done: false });
    expect(seqOnceFrame(s, 15 * 20).done).toBe(true);
  });
  test('loop returns to length - loopOffset when set, else frame 0', () => {
    const s = seq([2, 2, 2, 2], 2);
    expect(seqLoopFrame(s, 8 * 20)).toBe(2); // wrapped past the end -> frame 2
    expect(seqLoopFrame(seq([2, 2, 2, 2]), 8 * 20)).toBe(0);
    expect(seqLoopFrame(s, 12 * 20)).toBe(2); expect(seqLoopFrame(s, 10 * 20)).toBe(3);
  });
});

describe('definition decoders', () => {
  test('spot animation opcodes', () => {
    const b = Uint8Array.of(1, 0x12, 0x34, 2, 0x01, 0x02, 4, 0, 64, 5, 0, 96, 6, 0, 90, 7, 10, 8, 20, 40, 1, 0, 1, 0, 2, 0);
    const d = decodeSpotAnim(7, b);
    expect(d).toMatchObject({ model: 0x1234, seq: 0x102, scaleXZ: 64, scaleY: 96, rotation: 90, ambient: 10, contrast: 20, recolor: [[1, 2]] });
  });
  test('item ground model fields and stack variants', () => {
    const b = Uint8Array.of(1, 0, 5, 11, 12, 0, 0, 0, 9, 100, 0, 10, 0, 3, 101, 0, 11, 0, 50, 110, 0, 64, 113, 0xfe, 114, 2, 0);
    const d = decodeGroundItem(1, b);
    expect(d).toMatchObject({ model: 5, stackable: true, value: 9, resizeX: 64, ambient: -2, contrast: 10 });
    expect(stackVariant(d, 1)).toBe(-1); expect(stackVariant(d, 3)).toBe(10); expect(stackVariant(d, 60)).toBe(11);
  });
});

describe('face transparency frames (client daa.a type 5)', () => {
  const base = { count: 2, types: [5, 1], labels: [[1], [0]] };
  const model = { x: new Int32Array(3), y: new Int32Array(3), z: new Int32Array(3), faceSkins: Uint8Array.from([1, 255, 1]) } as any;
  test('groups faces by skin and detects alpha frames', async () => {
    const { faceLabelsOf, frameHasAlpha } = await import('../src/render/actors/anim.ts');
    expect(faceLabelsOf(model)[1]).toEqual([0, 2]);
    expect(frameHasAlpha({ base, groups: [0], x: [32], y: [0], z: [0], resetOrigin: [-1] })).toBe(true);
    expect(frameHasAlpha({ base, groups: [1], x: [0], y: [0], z: [0], resetOrigin: [-1] })).toBe(false);
  });
  test('adds x * 8 to the transparency of the labelled faces, clamped, from the model base each frame', async () => {
    const { poseModel, faceLabelsOf } = await import('../src/render/actors/anim.ts');
    const out = { x: new Int32Array(3), y: new Int32Array(3), z: new Int32Array(3) };
    const ap = { base: Uint8Array.from([0, 10, 200]), faceLabels: faceLabelsOf(model), alpha: new Uint8Array(3) };
    poseModel(model, { base, groups: [0], x: [32], y: [0], z: [0], resetOrigin: [-1] }, [], out, ap);
    expect([...ap.alpha]).toEqual([255, 10, 255]);
    poseModel(model, { base, groups: [0], x: [-1], y: [0], z: [0], resetOrigin: [-1] }, [], out, ap);
    expect([...ap.alpha]).toEqual([0, 10, 192]);
  });
});

describe('animated-alpha spot models are drawn in both passes (Turmoil lightning, spot animation 2226)', () => {
  test('the whole face range is submitted to the opaque and the blended pass; static templates keep their split', async () => {
    const { ModelInstance, ModelTemplate } = await import('../src/effects/gpu.ts');
    const calls: [number, number][] = [];
    const gl = new Proxy({} as any, { get: (_t, k) => k === 'drawArrays' ? (_m: number, first: number, n: number) => calls.push([first, n]) : typeof k === 'string' && /^[A-Z_]+$/.test(k) ? 0 : () => ({}) });
    const mesh = { x: new Int32Array(3), y: new Int32Array(3), z: new Int32Array(3) } as any;
    const animated = new ModelTemplate(new Uint8Array(36 * 6), 6, 0, new Int32Array(6), mesh, [], Int32Array.from([0, 1]), [], new Uint8Array(2));
    const inst = new ModelInstance(gl, animated);
    expect([inst.hasPass(0), inst.hasPass(1)]).toEqual([true, true]);
    inst.draw(0); inst.draw(1);
    expect(calls).toEqual([[0, 6], [0, 6]]);
    calls.length = 0;
    const split = new ModelInstance(gl, new ModelTemplate(new Uint8Array(36 * 6), 6, 3, new Int32Array(6), mesh, []));
    split.draw(0); split.draw(1);
    expect(calls).toEqual([[0, 3], [3, 3]]);
  });
});

describe('spot-animation asset prefetch', () => {
  test('stores each model once, taking spot ids alternately from both ends, and stops when told', async () => {
    const { prefetchSpotAssets } = await import('../src/effects/prefetch.ts');
    // uncompressed containers: [0, u32 length, payload]
    const container = (payload: number[]) => Uint8Array.from([0, 0, 0, 0, payload.length, ...payload]);
    const spot = (model: number) => [1, model >> 8, model & 255, 0];
    const asked: string[] = [];
    const run = async (stopAfter: number) => {
      asked.length = 0;
      const cache = {
        table: async (a: number) => ({ groups: new Map<number, any>(a === 21 ? [1, 2, 3, 4].map(g => [g, { files: [0] }]) : [10, 11, 12, 13].map(g => [g, { files: [0] }])) }) as any,
        raw: async (a: number, g: number) => { asked.push(`${a}:${g}`); return a === 21 ? container(spot(9 + g)) : undefined; },
      };
      let taken = 0;
      const stats = await prefetchSpotAssets(cache, () => taken++ >= stopAfter, 1);
      return { stats, models: asked.filter(k => k.startsWith('7:')) };
    };
    const all = await run(99);
    expect(all.models).toEqual(['7:10', '7:13', '7:11', '7:12']);
    expect(all.stats.spots).toBe(4);
    expect((await run(1)).models).toEqual(['7:10']);
  });
});

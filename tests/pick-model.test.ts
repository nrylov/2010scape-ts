import { expect, test } from 'bun:test';
import { bodyFromVertices, capsuleHit, hitBody, pickCandidates, type Body, type PickView } from '../src/pick/index.ts';
import { lookAt, multiply, perspective } from '../src/render/camera.ts';

const W = 800, H = 600, near = 20;
function view(eye: [number, number, number], target: [number, number, number]): PickView {
  const proj = perspective(0.9, W / H, near, 5000), vw = lookAt(...eye, ...target), vp = multiply(proj, vw);
  return { viewProj: vp, width: W, height: H, near, focal: proj[5] * H / 2 };
}
const box = (o: Partial<Body> = {}): Body => ({ minX: -20, maxX: 20, minY: 0, maxY: 180, minZ: -20, maxZ: 20, pc: 28.3 + 0.99, yaw: 0, ox: 0, oy: 0, oz: 0, ...o });
const v = view([0, 100, 600], [0, 90, 0]);
// project a world point for assertions
const scr = (p: [number, number, number]) => { const m = v.viewProj; const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]; return [(x / w * 0.5 + 0.5) * W, (0.5 - y / w * 0.5) * H]; };

test('capsule: strict distance to segment, ends and middle', () => {
  expect(capsuleHit(0, 0, 0, 100, 10, 5, 50)).toBe(true);
  expect(capsuleHit(0, 0, 0, 100, 10, 11, 50)).toBe(false);
  expect(capsuleHit(0, 0, 0, 100, 10, 0, 109)).toBe(true);
  expect(capsuleHit(0, 0, 0, 100, 10, 0, 111)).toBe(false);
  expect(capsuleHit(0, 0, 0, 100, 10, 0, -9)).toBe(true);
});

test('box hit centre, miss beside / above / behind camera', () => {
  const [cx, cy] = scr([0, 90, 0]);
  expect(hitBody(v, box(), cx, cy)).toBeCloseTo(600, 0);
  expect(hitBody(v, box(), cx + 80, cy)).toBeUndefined();
  expect(hitBody(v, box(), cx, cy - 200)).toBeUndefined();
  expect(hitBody(v, box({ oz: 2000 }), cx, cy)).toBeUndefined(); // behind the camera
});

test('yaw rotation moves an off-centre box', () => {
  const b = box({ minX: 100, maxX: 140, yaw: 0 }); // right of the origin
  const [x0, y0] = scr([120, 90, 0]);
  expect(hitBody(v, b, x0, y0)).toBeDefined();
  const rot = { ...b, yaw: Math.PI }; // now at x = -120
  expect(hitBody(v, rot, x0, y0)).toBeUndefined();
  const [x1, y1] = scr([-120, 90, 0]);
  expect(hitBody(v, rot, x1, y1)).toBeDefined();
});

test('box corners behind the near plane are skipped, model in front still hits', () => {
  const near1 = view([0, 90, 30], [0, 90, -500]);
  const b = box({ minZ: -200, maxZ: 40, minY: 0, maxY: 180 }); // near corners are behind the eye
  const hit = hitBody(near1, b, W / 2, H / 2);
  expect(hit).toBeDefined();
});

test('depth ordering: farthest first, overlapping entities both listed', () => {
  const [cx, cy] = scr([0, 90, 0]);
  const hits = pickCandidates(v, [
    { hit: { kind: 'npc', index: 1 }, body: box({ oz: 0 }) },
    { hit: { kind: 'npc', index: 2 }, body: box({ oz: 200 }) }, // nearer to the camera at z=600
    { hit: { kind: 'npc', index: 3 }, body: box({ oz: -300 }) },
    { hit: { kind: 'npc', index: 4 }, body: box({ ox: 600 }) }, // elsewhere
  ], cx, cy);
  expect(hits.map(h => (h.hit as { index: number }).index)).toEqual([3, 1, 2]);
  expect(hits[2].depth).toBeLessThan(hits[0].depth);
});

test('keyed parts of one entity are reported once', () => {
  const [cx, cy] = scr([0, 90, 0]);
  const hits = pickCandidates(v, [{ hit: { kind: 'loc', id: 9, x: 0, y: 0, plane: 0 }, body: box(), key: 'a' }, { hit: { kind: 'loc', id: 9, x: 0, y: 0, plane: 0 }, body: box({ oz: 10 }), key: 'a' }], cx, cy);
  expect(hits.length).toBe(1);
});

test('bodyFromVertices converts RS axes to GL and computes pc', () => {
  const b = bodyFromVertices([-30, 40], [0, -100], [10, -20]); // RS y negative = up
  expect([b.minX, b.maxX, b.minY, b.maxY, b.minZ, b.maxZ]).toEqual([-30, 40, 0, 100, -10, 20]);
  expect(b.pc).toBeCloseTo(Math.hypot(40, 20) + 0.99, 5);
});

test('posed bounds change the hit region (skinned pose, not rest pose)', () => {
  const rest = bodyFromVertices([-20, 20, 0], [0, 0, -180], [0, 0, 0]);
  const posed = bodyFromVertices([-20, 20, 150], [0, 0, -180], [0, 0, 0]); // arm raised sideways
  const [x, y] = scr([140, 90, 0]);
  expect(hitBody(v, { ...rest, yaw: 0, ox: 0, oy: 0, oz: 0 }, x, y)).toBeUndefined();
  expect(hitBody(v, { ...posed, yaw: 0, ox: 0, oy: 0, oz: 0 }, x, y)).toBeDefined();
});

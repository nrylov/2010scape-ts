import { expect, test } from 'bun:test';
import { ModelInstance, type ModelTemplate } from '../src/effects/gpu.ts';

/** Records buffer contents: what the GPU holds after the uploads. */
function fakeGl() {
  const held = new Map<object, Uint8Array>(); let bound: any; let uploads = 0;
  const gl: any = new Proxy({
    ARRAY_BUFFER: 1, createBuffer: () => ({}), createVertexArray: () => ({}),
    bindBuffer: (_: number, b: object) => { bound = b; },
    bufferData: (_: number, d: ArrayBufferView) => { held.set(bound, new Uint8Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength))); },
    bufferSubData: (_: number, o: number, d: ArrayBufferView) => { uploads++; held.get(bound)!.set(new Uint8Array(d.buffer, d.byteOffset, d.byteLength), o); },
  }, { get: (t: any, k) => k in t ? t[k] : () => {} });
  return { gl, held, count: () => uploads };
}

test('animated-alpha pose re-uploads the interleaved buffer only when an alpha byte changes, and it stays current', () => {
  const tpl = { data: new ArrayBuffer(2 * 3 * 36), vertexCount: 6, opaqueCount: 0, corner: new Int32Array([0, 1, 2, 2, 1, 0]), base: { x: [0, 1, 2], y: [0, 1, 2], z: [0, 1, 2] }, faceOf: new Int32Array([0, 1]), baseAlpha: new Uint8Array([0, 40]) } as unknown as ModelTemplate;
  const { gl, held, count } = fakeGl();
  const m = new ModelInstance(gl, tpl) as any;
  const vbo = () => held.get(m.vbo)!;
  for (const [alpha, expected] of [[[0, 40], 2], [[0, 40], 1], [[100, 40], 2], [[100, 40], 1], [[0, 255], 2]] as const) {
    const before = count();
    m.upload(undefined, undefined, undefined, new Uint8Array(alpha));
    expect(count() - before).toBe(expected);
    expect(vbo()).toEqual(new Uint8Array(m.data.buffer));
    expect(vbo()[19]).toBe(255 - alpha[0]);
    expect(vbo()[3 * 36 + 19]).toBe(255 - alpha[1]);
  }
});
